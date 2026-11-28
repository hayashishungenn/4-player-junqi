package launcher

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"testing"
	"time"
)

// CR-11: the built EXE must show the desktop UI, not the old public/index.html.
// The embedded frontend is materialised in a private dir and interleaved by the
// adapter, while encrypted-channel endpoints stay with the original service.
func TestCR11EmbeddedFrontendServedFromServiceOrigin(t *testing.T) {
	serverDir, err := filepath.Abs(filepath.Join("..", "..", "..", "siguo-junqi"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(serverDir, "server", "server.js")); err != nil {
		t.Skipf("real server not available: %v", err)
	}
	if _, err := os.Stat(filepath.Join("..", "desktopfrontend", "embedded", "index.html")); err != nil {
		t.Skip("frontend not built into this checkout")
	}
	dataDir := t.TempDir()
	port, shutdownPort := freeTestPort(t), freeTestPort(t)
	for port == shutdownPort {
		shutdownPort = freeTestPort(t)
	}
	cfg := Config{
		Port:         port,
		ShutdownPort: shutdownPort,
		Token:        "cr11-token",
		ServerDir:    serverDir,
		DataDir:      dataDir,
		Origin:       "http://127.0.0.1:" + port,
		WindowURL:    "http://127.0.0.1:" + port + "/",
		AdapterPath:  filepath.Join(dataDir, adapterName),
		FrontendDir:  filepath.Join(dataDir, "frontend"),
		ReadyTimeout: 15 * time.Second,
	}
	l := New(cfg)
	if err := l.Start(); err != nil {
		t.Fatal(err)
	}
	defer l.Stop()
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if err := l.WaitReady(ctx); err != nil {
		t.Fatal(err)
	}

	client := &http.Client{Timeout: 5 * time.Second}
	get := func(path string) (int, string) {
		t.Helper()
		resp, err := client.Get(cfg.Origin + path)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		body, err := io.ReadAll(resp.Body)
		if err != nil {
			t.Fatal(err)
		}
		return resp.StatusCode, string(body)
	}

	status, index := get("/")
	if status != http.StatusOK || !bytes.Contains([]byte(index), []byte("四国军棋 · 桌面客户端")) {
		t.Fatalf("root page is not the desktop UI: status=%d head=%q", status, index[:minLen(len(index), 200)])
	}
	if bytes.Contains([]byte(index), []byte("大厅聊天")) {
		t.Fatal("old public UI still served")
	}
	match := regexp.MustCompile(`/assets/[A-Za-z0-9._-]+\.js`).FindString(index)
	if match == "" {
		t.Fatalf("no JS asset in index: %q", index)
	}
	status, script := get(match)
	if status != http.StatusOK || len(script) < 1000 {
		t.Fatalf("asset status=%d len=%d", status, len(script))
	}
	status, secure := get("/secure.js")
	if status != http.StatusOK || !bytes.Contains([]byte(secure), []byte("secureFetch")) {
		t.Fatalf("secure.js was replaced: status=%d", status)
	}
	status, health := get("/health")
	if status != http.StatusOK || !bytes.Contains([]byte(health), []byte(`"ok":true`)) {
		t.Fatalf("health endpoint was replaced: status=%d", status)
	}
	status, traversal := get("/assets/%2e%2e/data/accounts.json")
	if status == http.StatusOK && bytes.Contains([]byte(traversal), []byte("password")) {
		t.Fatal("asset route allowed traversal")
	}
	// The short-circuit must not drop or weaken the service's security headers.
	expected := map[string]string{
		"Content-Security-Policy": "default-src 'self' blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https: http:; " +
			"img-src 'self' blob: data: https: http:; font-src 'self' data: https: http:; connect-src 'self' ws: wss: https: http:; " +
			"object-src 'none'; base-uri 'self'; frame-ancestors 'self';",
		"X-Content-Type-Options": "nosniff",
		"X-Frame-Options":        "SAMEORIGIN",
		"Referrer-Policy":        "strict-origin-when-cross-origin",
		"Permissions-Policy":     "camera=(), microphone=(), geolocation=()",
	}
	for _, path := range []string{"/", match} {
		resp, err := client.Get(cfg.Origin + path)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		for header, value := range expected {
			if got := resp.Header.Get(header); got != value {
				t.Fatalf("%s on %s: got %q, want %q", header, path, got, value)
			}
		}
	}
}

func minLen(a, b int) int {
	if a < b {
		return a
	}
	return b
}
