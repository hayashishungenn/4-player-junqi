package launcher

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"time"

	"mygo-desktop/internal/desktopfrontend"
)

type State string

const (
	StateNew      State = "new"
	StateStarting State = "starting"
	StateReady    State = "ready"
	StateFailed   State = "failed"
	StateStopping State = "stopping"
	StateStopped  State = "stopped"
)

// checkHealth is replaceable in tests. A healthy answer must be a 200 response
// whose body contains the service's own ok:true marker.
var checkHealth = func(url string) error {
	client := &http.Client{Timeout: 1500 * time.Millisecond}
	resp, err := client.Get(url)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("health status=%d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 512))
	if err != nil {
		return err
	}
	if !bytes.Contains(body, []byte(`"ok":true`)) {
		return fmt.Errorf("health body missing ok:true")
	}
	return nil
}

// checkIdentity verifies that the shutdown port belongs to the exact child we
// spawned and that this child has actually bound the HTTP service port.
// A healthy response on the service port alone is not enough: the port check
// before spawn is only a preflight, not an ownership proof.
var checkIdentity = func(url, token string, pid int, port string) error {
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("X-Shutdown-Token", token)
	resp, err := (&http.Client{Timeout: 1500 * time.Millisecond}).Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("identity status=%d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 512))
	if err != nil {
		return err
	}
	var identity struct {
		PID         int    `json:"pid"`
		ServicePort string `json:"servicePort"`
		Bound       bool   `json:"serviceBound"`
	}
	if err := json.Unmarshal(body, &identity); err != nil {
		return fmt.Errorf("identity body invalid: %w", err)
	}
	if identity.PID != pid {
		return fmt.Errorf("identity pid=%d, expected %d", identity.PID, pid)
	}
	if identity.ServicePort != port {
		return fmt.Errorf("identity port=%q, expected %q", identity.ServicePort, port)
	}
	if !identity.Bound {
		return fmt.Errorf("identity serviceBound=false")
	}
	return nil
}

type Launcher struct {
	cfg Config

	mu         sync.Mutex
	state      State
	generation uint64
	cmd        *exec.Cmd
	logFile    *os.File
	done       chan struct{}
	readyDone  chan struct{}
	readyErr   error
	lastError  string
	childExit  string
	exitCode   int
	stopResult string
	stopping   bool
}

func New(cfg Config) *Launcher {
	if cfg.ReadyTimeout <= 0 {
		cfg.ReadyTimeout = 30 * time.Second
	}
	return &Launcher{cfg: cfg, state: StateNew}
}

type Status struct {
	State      State  `json:"state"`
	URL        string `json:"url"`
	Port       string `json:"port"`
	PID        int    `json:"pid"`
	Ready      bool   `json:"ready"`
	Error      string `json:"error"`
	ChildExit  string `json:"childExit"`
	ExitCode   int    `json:"exitCode"`
	StopResult string `json:"stopResult"`
}

func (l *Launcher) Status() Status {
	l.mu.Lock()
	defer l.mu.Unlock()
	s := Status{
		State:      l.state,
		URL:        l.cfg.WindowURL,
		Port:       l.cfg.Port,
		Error:      l.lastError,
		ChildExit:  l.childExit,
		ExitCode:   l.exitCode,
		StopResult: l.stopResult,
		Ready:      l.state == StateReady,
	}
	if l.cmd != nil && l.cmd.Process != nil {
		s.PID = l.cmd.Process.Pid
	}
	return s
}

func (l *Launcher) setError(message string) {
	l.mu.Lock()
	l.lastError = message
	l.state = StateFailed
	l.mu.Unlock()
	log.Printf("[desktop] %s", message)
}

func checkPort(port string) error {
	ln, err := net.Listen("tcp", "127.0.0.1:"+port)
	if err != nil {
		return fmt.Errorf("端口 %s 已被占用，不抢占现有进程: %w", port, err)
	}
	return ln.Close()
}

// Start launches the isolated Node service. It never changes the window URL
// when SIGUO_DESKTOP_URL is set: that override is for the Vite dev entry only.
func (l *Launcher) Start() error {
	l.mu.Lock()
	switch l.state {
	case StateStarting, StateReady, StateStopping:
		l.mu.Unlock()
		return fmt.Errorf("服务已启动或正在停止，不能重复 Start")
	}
	l.mu.Unlock()

	if l.cfg.SkipService {
		l.mu.Lock()
		l.generation++
		l.state = StateReady
		l.readyDone = make(chan struct{})
		close(l.readyDone)
		l.readyErr = nil
		l.lastError = ""
		l.mu.Unlock()
		return nil
	}

	if err := l.cfg.PrepareAdapter(); err != nil {
		return err
	}
	// The built UI is embedded in this executable and materialised in the
	// private data dir. The adapter only overrides document/assets routes, so
	// /api, /secure.js and /socket.io keep their original same-origin path.
	if err := desktopfrontend.Ensure(l.cfg.FrontendDir); err != nil {
		return fmt.Errorf("准备内置前端失败: %w", err)
	}
	for _, dir := range []string{"data", "history", "pictures", "avatars"} {
		if err := os.MkdirAll(filepath.Join(l.cfg.DataDir, dir), 0o700); err != nil {
			return fmt.Errorf("创建隔离目录失败: %w", err)
		}
	}
	if err := checkPort(l.cfg.Port); err != nil {
		return err
	}
	if err := checkPort(l.cfg.ShutdownPort); err != nil {
		return err
	}
	if _, err := os.Stat(filepath.Join(l.cfg.ServerDir, "server", "server.js")); err != nil {
		return fmt.Errorf("缺少服务入口: %w", err)
	}
	if _, err := os.Stat(l.cfg.AdapterPath); err != nil {
		return fmt.Errorf("缺少适配器: %w", err)
	}
	node, err := exec.LookPath("node")
	if err != nil {
		return fmt.Errorf("PATH 中找不到 node: %w", err)
	}

	logPath := filepath.Join(l.cfg.DataDir, "service.log")
	logFile, err := os.OpenFile(logPath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return fmt.Errorf("打开服务日志失败: %w", err)
	}
	cmd := exec.Command(node, "-r", l.cfg.AdapterPath, "server/server.js")
	cmd.Dir = l.cfg.ServerDir
	cmd.Env = append(os.Environ(),
		"PORT="+l.cfg.Port,
		"SIGUO_DATA_DIR="+filepath.Join(l.cfg.DataDir, "data"),
		"ACCOUNTS_FILE="+filepath.Join(l.cfg.DataDir, "data", "accounts.json"),
		"SIGUO_HISTORY_DIR="+filepath.Join(l.cfg.DataDir, "history"),
		"SIGUO_ROOMS_FILE="+filepath.Join(l.cfg.DataDir, "history", "rooms.json"),
		"SIGUO_PICTURES_DIR="+filepath.Join(l.cfg.DataDir, "pictures"),
		"SIGUO_AVATARS_DIR="+filepath.Join(l.cfg.DataDir, "avatars"),
		"SIGUO_PROGRAMS_FILE="+filepath.Join(l.cfg.DataDir, "data", "bot-programs.json"),
		"ADMIN_KEY="+l.cfg.Token+"-isolated-admin-key",
		"ALLOWED_ORIGINS="+l.cfg.Origin,
		"SIGUO_DESKTOP_FRONTEND_DIR="+l.cfg.FrontendDir,
		"SIGUO_DESKTOP_ADAPTER=1",
		"SIGUO_DESKTOP_SHUTDOWN_PORT="+l.cfg.ShutdownPort,
		"SIGUO_DESKTOP_SHUTDOWN_TOKEN="+l.cfg.Token,
	)
	cmd.Stdout = logFile
	cmd.Stderr = logFile
	if err := cmd.Start(); err != nil {
		logFile.Close()
		return fmt.Errorf("启动服务失败: %w", err)
	}

	l.mu.Lock()
	l.generation++
	gen := l.generation
	l.cmd = cmd
	l.logFile = logFile
	l.done = make(chan struct{})
	l.readyDone = make(chan struct{})
	l.readyErr = nil
	l.state = StateStarting
	l.lastError = ""
	l.childExit = ""
	l.exitCode = 0
	l.stopResult = ""
	l.stopping = false
	l.mu.Unlock()

	log.Printf("[desktop] node pid=%d url=%s", cmd.Process.Pid, l.cfg.Origin)
	done := l.done
	go func() {
		err := cmd.Wait()
		l.mu.Lock()
		if err != nil {
			l.childExit = err.Error()
		}
		if exitErr, ok := err.(*exec.ExitError); ok {
			l.exitCode = exitErr.ExitCode()
		} else if err == nil {
			l.exitCode = 0
		}
		if l.generation == gen && !l.stopping && (l.state == StateStarting || l.state == StateReady) {
			l.state = StateFailed
			l.lastError = "服务进程提前退出"
		}
		l.mu.Unlock()
		close(done)
	}()
	go l.pollReady(gen, done)
	return nil
}

func (l *Launcher) pollReady(gen uint64, done chan struct{}) {
	timeout := l.cfg.ReadyTimeout
	if timeout <= 0 {
		timeout = 30 * time.Second
	}
	deadline := time.Now().Add(timeout)
	identityURL := "http://127.0.0.1:" + l.cfg.ShutdownPort + "/identity"
	for {
		select {
		case <-done:
			l.finishReady(gen, fmt.Errorf("服务进程提前退出"))
			return
		default:
		}
		identityErr := checkIdentity(identityURL, l.cfg.Token, l.pid(), l.cfg.Port)
		if identityErr != nil {
			if time.Now().After(deadline) {
				l.finishReady(gen, fmt.Errorf("%s 内未确认子进程: %v", timeout, identityErr))
				return
			}
			time.Sleep(250 * time.Millisecond)
			continue
		}
		healthErr := checkHealth(l.cfg.Origin + "/health")
		if healthErr == nil {
			l.finishReady(gen, nil)
			return
		}
		if time.Now().After(deadline) {
			l.finishReady(gen, fmt.Errorf("%s 内服务未就绪: %v", timeout, healthErr))
			return
		}
		time.Sleep(250 * time.Millisecond)
	}
}

// pid reads the current generation's child PID without taking the ready path.
func (l *Launcher) pid() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.cmd == nil || l.cmd.Process == nil {
		return -1
	}
	return l.cmd.Process.Pid
}

func (l *Launcher) finishReady(gen uint64, err error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.generation != gen {
		return
	}
	// Stopping/stopping states are newer than any readiness probe. A late error
	// must not turn a deliberate shutdown into "service exited early".
	if l.stopping || l.state == StateStopping || l.state == StateStopped {
		l.readyErr = fmt.Errorf("服务已停止，忽略迟到的就绪结果")
		if l.readyDone != nil {
			select {
			case <-l.readyDone:
			default:
				close(l.readyDone)
			}
		}
		return
	}
	// A child that exited, or a retry that moved the state on, must never be
	// overwritten by a late success from the readiness poller. Keep the newer
	// state, but make WaitReady report the discarded result.
	if err == nil && l.state != StateStarting {
		l.readyErr = fmt.Errorf("服务状态已变为 %s，忽略迟到的就绪结果", l.state)
		if l.readyDone != nil {
			select {
			case <-l.readyDone:
			default:
				close(l.readyDone)
			}
		}
		return
	}
	l.readyErr = err
	if err != nil {
		l.lastError = err.Error()
		l.state = StateFailed
	} else {
		l.state = StateReady
	}
	if l.readyDone != nil {
		select {
		case <-l.readyDone:
		default:
			close(l.readyDone)
		}
	}
}

func (l *Launcher) WaitReady(ctx context.Context) error {
	l.mu.Lock()
	readyDone := l.readyDone
	l.mu.Unlock()
	if readyDone == nil {
		return fmt.Errorf("服务尚未启动")
	}
	select {
	case <-readyDone:
		l.mu.Lock()
		defer l.mu.Unlock()
		return l.readyErr
	case <-ctx.Done():
		return ctx.Err()
	}
}

// Stop requests the service's own shutdown path, then waits for the exact child
// to exit. A forced kill is recorded separately and never called "graceful".
func (l *Launcher) Stop() {
	l.mu.Lock()
	if l.stopping || l.state == StateStopped || l.stopResult != "" {
		l.mu.Unlock()
		return
	}
	cmd, done, logFile := l.cmd, l.done, l.logFile
	if cmd == nil || cmd.Process == nil {
		l.state = StateStopped
		l.mu.Unlock()
		if logFile != nil {
			logFile.Close()
		}
		return
	}
	l.stopping = true
	l.state = StateStopping
	l.mu.Unlock()

	result := "graceful"
	url := "http://127.0.0.1:" + l.cfg.ShutdownPort + "/shutdown"
	req, err := http.NewRequest(http.MethodPost, url, nil)
	if err != nil {
		result = "shutdown-request-failed"
	} else {
		req.Header.Set("X-Shutdown-Token", l.cfg.Token)
		resp, err := (&http.Client{Timeout: 2 * time.Second}).Do(req)
		if err != nil {
			result = "shutdown-request-failed"
			log.Printf("[desktop] shutdown request failed: %v", err)
		} else {
			resp.Body.Close()
		}
	}

	select {
	case <-done:
	case <-time.After(5 * time.Second):
		result = "timeout-killed"
		_ = cmd.Process.Kill()
		select {
		case <-done:
		case <-time.After(2 * time.Second):
			result = "kill-failed"
		}
	}

	l.mu.Lock()
	if result == "graceful" && l.exitCode != 0 {
		result = fmt.Sprintf("exit-%d", l.exitCode)
	}
	l.stopResult = result
	l.state = StateStopped
	l.stopping = false
	l.mu.Unlock()
	if logFile != nil {
		logFile.Close()
	}
	log.Printf("[desktop] child exited: %s", result)
}

// Restart is the single retry path used by the error page. It always stops the
// previous child before starting a new one, so retries cannot stack processes.
func (l *Launcher) Restart() error {
	l.Stop()
	return l.Start()
}
