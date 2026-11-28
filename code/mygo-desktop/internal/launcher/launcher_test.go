package launcher

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestWaitReadyUsesHealthMarker(t *testing.T) {
	original := checkHealth
	checkHealth = func(string) error { return nil }
	t.Cleanup(func() { checkHealth = original })

	l := New(Config{SkipService: true, Port: "3107", WindowURL: "http://127.0.0.1:3107/"})
	if err := l.Start(); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if err := l.WaitReady(ctx); err != nil {
		t.Fatal(err)
	}
	if s := l.Status(); s.State != StateReady || !s.Ready {
		t.Fatalf("status = %+v", s)
	}
}

func TestWaitReadyReportsFailure(t *testing.T) {
	l := New(Config{Port: "3107"})
	l.mu.Lock()
	l.generation = 1
	l.state = StateStarting
	l.readyDone = make(chan struct{})
	l.mu.Unlock()
	go l.finishReady(1, errors.New("health failed"))
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if err := l.WaitReady(ctx); err == nil {
		t.Fatal("expected readiness error")
	}
	if s := l.Status(); s.State != StateFailed || s.Error == "" {
		t.Fatalf("status = %+v", s)
	}
}

func TestStopWithoutChildSetsStopped(t *testing.T) {
	l := New(Config{})
	l.Stop()
	if s := l.Status(); s.State != StateStopped {
		t.Fatalf("status = %+v", s)
	}
}

func TestStopIsIdempotent(t *testing.T) {
	l := New(Config{})
	l.mu.Lock()
	l.state = StateStopped
	l.stopResult = "graceful"
	l.mu.Unlock()
	l.Stop()
	if s := l.Status(); s.StopResult != "graceful" {
		t.Fatalf("stop result changed: %+v", s)
	}
}

func TestRestartKeepsSingleState(t *testing.T) {
	original := checkHealth
	checkHealth = func(string) error { return nil }
	t.Cleanup(func() { checkHealth = original })

	l := New(Config{SkipService: true, Port: "3107", WindowURL: "http://127.0.0.1:3107/"})
	if err := l.Start(); err != nil {
		t.Fatal(err)
	}
	if err := l.Restart(); err != nil {
		t.Fatal(err)
	}
	if s := l.Status(); s.State != StateReady {
		t.Fatalf("status = %+v", s)
	}
}

func TestFinishReadyIgnoresOldGeneration(t *testing.T) {
	l := New(Config{})
	l.mu.Lock()
	l.generation = 2
	l.state = StateStarting
	l.readyDone = make(chan struct{})
	l.mu.Unlock()
	l.finishReady(1, errors.New("stale"))
	if s := l.Status(); s.State != StateStarting {
		t.Fatalf("stale generation changed state: %+v", s)
	}
	select {
	case <-l.readyDone:
		t.Fatal("stale generation closed ready channel")
	default:
	}
}

func TestFinishReadyRejectsLateSuccess(t *testing.T) {
	for _, state := range []State{StateStopping, StateStopped} {
		l := New(Config{})
		l.mu.Lock()
		l.generation = 4
		l.state = state
		l.readyDone = make(chan struct{})
		l.mu.Unlock()
		l.finishReady(4, nil)
		if s := l.Status(); s.State != state || s.Ready {
			t.Fatalf("late success changed %s state: %+v", state, s)
		}
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		err := l.WaitReady(ctx)
		cancel()
		if err == nil || !strings.Contains(err.Error(), "忽略迟到") {
			t.Fatalf("late success not reported to WaitReady: %v", err)
		}
	}
}

func TestFinishReadyRejectsLateFailureAfterStop(t *testing.T) {
	for _, state := range []State{StateStopping, StateStopped} {
		l := New(Config{})
		l.mu.Lock()
		l.generation = 5
		l.state = state
		l.stopping = true
		l.readyDone = make(chan struct{})
		l.mu.Unlock()
		l.finishReady(5, errors.New("服务进程提前退出"))
		if s := l.Status(); s.State != state || s.Ready {
			t.Fatalf("late failure changed %s state: %+v", state, s)
		}
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		err := l.WaitReady(ctx)
		cancel()
		if err == nil || !strings.Contains(err.Error(), "忽略迟到") {
			t.Fatalf("late failure not reported to WaitReady: %v", err)
		}
	}
}

func TestCheckIdentityRequiresExactChild(t *testing.T) {
	body := `{"pid":4242,"servicePort":"34107","serviceBound":true}`
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Shutdown-Token") != "token" {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		_, _ = w.Write([]byte(body))
	}))
	defer srv.Close()
	if err := checkIdentity(srv.URL, "token", 4242, "34107"); err != nil {
		t.Fatal(err)
	}
	if err := checkIdentity(srv.URL, "token", 4243, "34107"); err == nil {
		t.Fatal("foreign pid accepted")
	}
	if err := checkIdentity(srv.URL, "wrong", 4242, "34107"); err == nil {
		t.Fatal("wrong token accepted")
	}
	if err := checkIdentity(srv.URL, "token", 4242, "9999"); err == nil {
		t.Fatal("foreign port accepted")
	}
	body = `{"pid":4242,"servicePort":"34107","serviceBound":false}`
	if err := checkIdentity(srv.URL, "token", 4242, "34107"); err == nil {
		t.Fatal("unbound service accepted")
	}
}

const fixtureServerJS = `const fs = require('fs');
const http = require('http');
const port = Number(process.env.PORT);
const pidFile = process.env.PID_FILE;
const mode = process.env.FIXTURE_MODE || 'ready';
fs.writeFileSync(pidFile, String(process.pid));
if (mode === 'early-exit') process.exit(7);
if (mode === 'ready' || mode === 'no-health' || mode === 'ignore-sigint') {
  http.createServer((req, res) => {
    if (mode === 'no-health') { res.writeHead(503); res.end('not ready'); return; }
    res.writeHead(200, {'content-type': 'application/json'});
    res.end('{"ok":true}');
  }).listen(port, '127.0.0.1');
}
process.on('SIGINT', () => {
  if (mode === 'ignore-sigint') return;
  try { fs.writeFileSync(pidFile + '.exited', String(process.pid)); } catch (e) {}
  process.exit(0);
});
setInterval(() => {}, 1000);
`

func freeTestPort(t *testing.T) string {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	return strconv.Itoa(ln.Addr().(*net.TCPAddr).Port)
}

func fixtureConfig(t *testing.T, mode string) (Config, string) {
	t.Helper()
	root := t.TempDir()
	serverDir := filepath.Join(root, "code", "siguo-junqi")
	if err := os.MkdirAll(filepath.Join(serverDir, "server"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(serverDir, "server", "server.js"), []byte(fixtureServerJS), 0o600); err != nil {
		t.Fatal(err)
	}
	port, shutdownPort := freeTestPort(t), freeTestPort(t)
	for port == shutdownPort {
		shutdownPort = freeTestPort(t)
	}
	dataDir := filepath.Join(root, "data")
	pidFile := filepath.Join(root, "pid.txt")
	t.Setenv("PID_FILE", pidFile)
	t.Setenv("FIXTURE_MODE", mode)
	return Config{
		Port:         port,
		ShutdownPort: shutdownPort,
		Token:        "fixture-token",
		ServerDir:    serverDir,
		DataDir:      dataDir,
		Origin:       "http://127.0.0.1:" + port,
		WindowURL:    "http://127.0.0.1:" + port + "/",
		AdapterPath:  filepath.Join(dataDir, adapterName),
		ReadyTimeout: 400 * time.Millisecond,
	}, pidFile
}

func waitState(t *testing.T, l *Launcher, want State) Status {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for {
		s := l.Status()
		if s.State == want {
			return s
		}
		if time.Now().After(deadline) {
			t.Fatalf("state = %+v, want %s", s, want)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func TestStartRejectsOccupiedPort(t *testing.T) {
	cfg, _ := fixtureConfig(t, "ready")
	ln, err := net.Listen("tcp", "127.0.0.1:"+cfg.Port)
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	l := New(cfg)
	if err := l.Start(); err == nil || !strings.Contains(err.Error(), "已被占用") {
		t.Fatalf("start error = %v", err)
	}
	if s := l.Status(); s.PID != 0 || s.Ready {
		t.Fatalf("occupied port spawned child: %+v", s)
	}
}

func TestStartReportsEarlyExit(t *testing.T) {
	cfg, pidFile := fixtureConfig(t, "early-exit")
	l := New(cfg)
	if err := l.Start(); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := l.WaitReady(ctx); err == nil {
		t.Fatal("early exit was reported ready")
	}
	s := waitState(t, l, StateFailed)
	if s.Ready || s.ChildExit == "" || s.ExitCode != 7 {
		t.Fatalf("early exit status = %+v", s)
	}
	if _, err := os.Stat(pidFile); err != nil {
		t.Fatalf("child never started: %v", err)
	}
	l.Stop()
}

func TestStartTimesOutWithoutHealth(t *testing.T) {
	cfg, _ := fixtureConfig(t, "no-health")
	l := New(cfg)
	defer l.Stop()
	if err := l.Start(); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	err := l.WaitReady(ctx)
	if err == nil || !strings.Contains(err.Error(), "未就绪") {
		t.Fatalf("timeout error = %v", err)
	}
	if s := l.Status(); s.State != StateFailed || s.Ready {
		t.Fatalf("timeout status = %+v", s)
	}
}

func TestStartRequiresOwnedChildAndHealth(t *testing.T) {
	cfg, pidFile := fixtureConfig(t, "ready")
	l := New(cfg)
	defer l.Stop()
	if err := l.Start(); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := l.WaitReady(ctx); err != nil {
		t.Fatal(err)
	}
	s := l.Status()
	if !s.Ready || s.State != StateReady || s.PID <= 0 {
		t.Fatalf("status = %+v", s)
	}
	content, err := os.ReadFile(pidFile)
	if err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(string(content)) != fmt.Sprint(s.PID) {
		t.Fatalf("pid file = %q, status pid = %d", content, s.PID)
	}
}

func TestRestartStopsPreviousChild(t *testing.T) {
	cfg, pidFile := fixtureConfig(t, "ready")
	l := New(cfg)
	defer l.Stop()
	if err := l.Start(); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := l.WaitReady(ctx); err != nil {
		t.Fatal(err)
	}
	first := l.Status().PID
	if err := l.Restart(); err != nil {
		t.Fatal(err)
	}
	if err := l.WaitReady(ctx); err != nil {
		t.Fatal(err)
	}
	second := l.Status().PID
	if second <= 0 || second == first {
		t.Fatalf("restart pid = %d, first = %d", second, first)
	}
	exited, err := os.ReadFile(pidFile + ".exited")
	if err != nil || strings.TrimSpace(string(exited)) != fmt.Sprint(first) {
		t.Fatalf("previous child not stopped cleanly: %q, %v", exited, err)
	}
	if s := l.Status(); s.StopResult != "" || s.State != StateReady {
		t.Fatalf("restart status = %+v", s)
	}
}

func TestUnexpectedExitAfterReadyResetsStatus(t *testing.T) {
	cfg, _ := fixtureConfig(t, "ready")
	l := New(cfg)
	defer l.Stop()
	if err := l.Start(); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := l.WaitReady(ctx); err != nil {
		t.Fatal(err)
	}
	l.mu.Lock()
	cmd := l.cmd
	l.mu.Unlock()
	if cmd == nil || cmd.Process == nil {
		t.Fatal("no child process")
	}
	if err := cmd.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	s := waitState(t, l, StateFailed)
	if s.Ready || s.ChildExit == "" {
		t.Fatalf("status after unexpected exit = %+v", s)
	}
}

func TestStopRecordsTimeoutKillSeparately(t *testing.T) {
	cfg, _ := fixtureConfig(t, "ignore-sigint")
	l := New(cfg)
	if err := l.Start(); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := l.WaitReady(ctx); err != nil {
		t.Fatal(err)
	}
	l.Stop()
	s := l.Status()
	if s.State != StateStopped || s.StopResult != "timeout-killed" {
		t.Fatalf("forced stop status = %+v", s)
	}
	if s.ChildExit == "" || s.ExitCode == 0 {
		t.Fatalf("forced stop did not record child exit: %+v", s)
	}
	l.Stop()
	if l.Status().StopResult != "timeout-killed" {
		t.Fatal("second Stop changed forced stop result")
	}
}
