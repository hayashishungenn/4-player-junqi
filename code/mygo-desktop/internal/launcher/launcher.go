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
	"strings"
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

	// startInFlight lets CancelStart distinguish an in-progress Start from a
	// previous, already finished attempt. startCanceled is consumed by Start's
	// checks immediately before and after cmd.Start().
	startInFlight bool
	startCanceled bool

	// 测试钩子挂在实例上，避免并发测试之间互相覆盖全局 seam。
	startHook   func()
	spawnedHook func() error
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

// failStart records a preflight failure as a terminal state, so callers never
// see a "new"/"starting" status for a Start that never spawned a child.
func (l *Launcher) failStart(err error) error {
	l.mu.Lock()
	l.state = StateFailed
	l.lastError = err.Error()
	l.stopResult = ""
	l.mu.Unlock()
	log.Printf("[desktop] %s", err)
	return err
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

	l.mu.Lock()
	if l.startCanceled {
		l.startCanceled = false
		l.startInFlight = false
		l.mu.Unlock()
		return fmt.Errorf("服务启动已取消")
	}
	l.startCanceled = false
	l.startInFlight = true
	l.stopping = false
	l.mu.Unlock()
	defer func() {
		l.mu.Lock()
		l.startInFlight = false
		// CancelStart 可能在最后一次取消检查之后才落地；不能让它的标记泄漏到
		// 下一次 Start/Restart，否则新的合法启动会在 preflight 被误判为已取消。
		l.startCanceled = false
		l.mu.Unlock()
	}()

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
		return l.failStart(err)
	}
	// The built UI is embedded in this executable and materialised in the
	// private data dir. The adapter only overrides document/assets routes, so
	// /api, /secure.js and /socket.io keep their original same-origin path.
	if err := desktopfrontend.Ensure(l.cfg.FrontendDir); err != nil {
		return l.failStart(fmt.Errorf("准备内置前端失败: %w", err))
	}
	for _, dir := range []string{"data", "history", "pictures", "avatars"} {
		if err := os.MkdirAll(filepath.Join(l.cfg.DataDir, dir), 0o700); err != nil {
			return l.failStart(fmt.Errorf("创建隔离目录失败: %w", err))
		}
	}
	if err := checkPort(l.cfg.Port); err != nil {
		return l.failStart(err)
	}
	if err := checkPort(l.cfg.ShutdownPort); err != nil {
		return l.failStart(err)
	}
	if _, err := os.Stat(filepath.Join(l.cfg.ServerDir, "server", "server.js")); err != nil {
		return l.failStart(fmt.Errorf("缺少服务入口: %w", err))
	}
	if _, err := os.Stat(l.cfg.AdapterPath); err != nil {
		return l.failStart(fmt.Errorf("缺少适配器: %w", err))
	}
	node, err := exec.LookPath("node")
	if err != nil {
		return l.failStart(fmt.Errorf("PATH 中找不到 node: %w", err))
	}

	logPath := filepath.Join(l.cfg.DataDir, "service.log")
	logFile, err := os.OpenFile(logPath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return l.failStart(fmt.Errorf("打开服务日志失败: %w", err))
	}
	cmd := exec.Command(node, "-r", l.cfg.AdapterPath, "server/server.js")
	cmd.Dir = l.cfg.ServerDir
	// 父进程的 TLS 证书路径与代理开关不能渗进隔离服务，显式剔除后再注入自有变量。
	env := make([]string, 0, len(os.Environ())+14)
	for _, entry := range os.Environ() {
		key, _, found := strings.Cut(entry, "=")
		if found && (key == "SIGUO_TLS_CERT" || key == "SIGUO_TLS_KEY" || key == "TRUST_PROXY") {
			continue
		}
		env = append(env, entry)
	}
	cmd.Env = append(env,
		"PORT="+l.cfg.Port,
		"SIGUO_DATA_DIR="+filepath.Join(l.cfg.DataDir, "data"),
		"ACCOUNTS_FILE="+filepath.Join(l.cfg.DataDir, "data", "accounts.json"),
		"SIGUO_HISTORY_DIR="+filepath.Join(l.cfg.DataDir, "history"),
		"SIGUO_ROOMS_FILE="+filepath.Join(l.cfg.DataDir, "history", "rooms.json"),
		"SIGUO_PICTURES_DIR="+filepath.Join(l.cfg.DataDir, "pictures"),
		"SIGUO_AVATARS_DIR="+filepath.Join(l.cfg.DataDir, "avatars"),
		"SIGUO_PROGRAMS_FILE="+filepath.Join(l.cfg.DataDir, "data", "bot-programs.json"),
		"ADMIN_KEY="+l.cfg.AdminKey,
		"ALLOWED_ORIGINS="+l.cfg.Origin,
		"SIGUO_DESKTOP_FRONTEND_DIR="+l.cfg.FrontendDir,
		"SIGUO_DESKTOP_ADAPTER=1",
		"SIGUO_DESKTOP_SHUTDOWN_PORT="+l.cfg.ShutdownPort,
		"SIGUO_DESKTOP_SHUTDOWN_TOKEN="+l.cfg.Token,
	)
	cmd.Stdout = logFile
	cmd.Stderr = logFile
	if l.startHook != nil {
		l.startHook()
	}
	l.mu.Lock()
	if l.startCanceled {
		l.startCanceled = false
		l.mu.Unlock()
		logFile.Close()
		return fmt.Errorf("服务启动已取消")
	}
	l.mu.Unlock()
	if err := cmd.Start(); err != nil {
		logFile.Close()
		return l.failStart(fmt.Errorf("启动服务失败: %w", err))
	}

	// A cancellation that landed while the OS was spawning the child must still
	// be honoured: otherwise the process survives the canceled request and can
	// later be mistaken for a healthy service.
	l.mu.Lock()
	if l.startCanceled {
		l.startCanceled = false
		l.mu.Unlock()
		_ = cmd.Process.Kill()
		_, _ = cmd.Process.Wait()
		logFile.Close()
		return fmt.Errorf("服务启动已取消")
	}
	l.mu.Unlock()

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
	if l.spawnedHook != nil {
		if err := l.spawnedHook(); err != nil {
			return err
		}
	}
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

// signalReadyLocked closes the current readiness channel exactly once.
// The caller must hold l.mu.
func (l *Launcher) signalReadyLocked() {
	if l.readyDone != nil {
		select {
		case <-l.readyDone:
		default:
			close(l.readyDone)
		}
	}
}

func (l *Launcher) finishReady(gen uint64, err error) {
	l.mu.Lock()
	if l.generation != gen {
		l.mu.Unlock()
		return
	}
	// Stopping/stopping states are newer than any readiness probe. A late error
	// must not turn a deliberate shutdown into "service exited early".
	if l.stopping || l.state == StateStopping || l.state == StateStopped {
		l.readyErr = fmt.Errorf("服务已停止，忽略迟到的就绪结果")
		l.signalReadyLocked()
		l.mu.Unlock()
		return
	}
	// A child that exited, or a retry that moved the state on, must never be
	// overwritten by a late success from the readiness poller. Keep the newer
	// state, but make WaitReady report the discarded result.
	if err == nil && l.state != StateStarting {
		l.readyErr = fmt.Errorf("服务状态已变为 %s，忽略迟到的就绪结果", l.state)
		l.signalReadyLocked()
		l.mu.Unlock()
		return
	}
	l.readyErr = err
	reclaim := false
	if err != nil {
		l.lastError = err.Error()
		l.state = StateFailed
		// 终态失败时子进程可能仍活着；在锁外异步回收，避免阻塞就绪通知。
		// 没有子进程（或子进程已退出）时无需再 Stop。
		reclaim = l.cmd != nil && l.cmd.Process != nil
		if reclaim && l.done != nil {
			select {
			case <-l.done:
				reclaim = false
			default:
			}
		}
	} else {
		l.state = StateReady
	}
	l.signalReadyLocked()
	l.mu.Unlock()
	if reclaim {
		go func() {
			l.CancelStart()
			l.Stop()
		}()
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
	// Stop 与尚未结束的 Start 并发时必须一并取消后者，避免 Stop 返回后
	// 又冒出一个子进程；此时也唤醒可能正在等待就绪的调用方。
	if l.startInFlight {
		l.startCanceled = true
		l.readyErr = fmt.Errorf("服务已停止，忽略迟到的就绪结果")
		l.signalReadyLocked()
	}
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

	// 身份探测失败可能是短暂的（事件循环忙、连接重置），不代表子进程已失去
	// 优雅落盘的机会；保留完整宽限期，避免 SIGKILL 打断存档。
	result := l.requestShutdown(cmd.Process.Pid)
	waitTimeout := 5 * time.Second

	select {
	case <-done:
	case <-time.After(waitTimeout):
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

// requestShutdown re-verifies the shutdown listener's ownership before POSTing.
// The start-time port check is only a preflight, not a proof of identity.
func (l *Launcher) requestShutdown(pid int) string {
	base := "http://127.0.0.1:" + l.cfg.ShutdownPort
	if err := checkIdentity(base+"/identity", l.cfg.Token, pid, l.cfg.Port); err != nil {
		log.Printf("[desktop] shutdown identity check failed: %v", err)
		return "shutdown-identity-failed"
	}
	req, err := http.NewRequest(http.MethodPost, base+"/shutdown", nil)
	if err != nil {
		return "shutdown-request-failed"
	}
	req.Header.Set("X-Shutdown-Token", l.cfg.Token)
	resp, err := (&http.Client{Timeout: 2 * time.Second}).Do(req)
	if err != nil {
		log.Printf("[desktop] shutdown request failed: %v", err)
		return "shutdown-request-failed"
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		log.Printf("[desktop] shutdown status=%d", resp.StatusCode)
		return fmt.Sprintf("shutdown-status-%d", resp.StatusCode)
	}
	return "graceful"
}

// CancelStart aborts an in-flight Start and reaps any child that was already
// spawned. It never touches a service that finished starting: use Stop for that.
func (l *Launcher) CancelStart() {
	l.mu.Lock()
	if !l.startInFlight {
		l.mu.Unlock()
		return
	}
	l.startCanceled = true
	l.state = StateStopped
	l.stopResult = "canceled"
	l.lastError = "启动已取消"
	l.stopping = true
	l.readyErr = fmt.Errorf("启动已取消")
	l.signalReadyLocked()
	cmd, done, logFile := l.cmd, l.done, l.logFile
	l.mu.Unlock()

	if cmd != nil && cmd.Process != nil {
		_ = cmd.Process.Kill()
	}
	if done != nil {
		select {
		case <-done:
		case <-time.After(2 * time.Second):
			log.Printf("[desktop] canceled child did not exit within 2s")
		}
	}
	if logFile != nil {
		logFile.Close()
	}
}

// Restart is the single retry path used by the error page. It always stops the
// previous child before starting a new one, so retries cannot stack processes.
func (l *Launcher) Restart() error {
	l.Stop()
	return l.Start()
}
