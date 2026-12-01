package launcher

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func envMap(values map[string]string) func(string) string {
	return func(key string) string { return values[key] }
}

func writeServerFixture(t *testing.T, root string) {
	t.Helper()
	dir := filepath.Join(root, "code", "siguo-junqi", "server")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "server.js"), []byte("// fixture"), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestLoadConfigResolvesServerDirFromCwd(t *testing.T) {
	root := t.TempDir()
	writeServerFixture(t, root)
	nested := filepath.Join(root, "a", "b")
	if err := os.MkdirAll(nested, 0o755); err != nil {
		t.Fatal(err)
	}
	cfg, err := LoadConfig(filepath.Join(root, "elsewhere"), nested, envMap(map[string]string{
		"SIGUO_DESKTOP_DATA_DIR": filepath.Join(root, "data"),
	}))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.ServerDir != filepath.Join(root, "code", "siguo-junqi") {
		t.Fatalf("server dir = %q", cfg.ServerDir)
	}
	if cfg.Port != "3107" || cfg.ShutdownPort != "3108" {
		t.Fatalf("ports = %q/%q", cfg.Port, cfg.ShutdownPort)
	}
	if cfg.WindowURL != "http://127.0.0.1:3107/" {
		t.Fatalf("url = %q", cfg.WindowURL)
	}
	if cfg.FrontendDir != filepath.Join(root, "data", "frontend") {
		t.Fatalf("frontend dir = %q", cfg.FrontendDir)
	}
}

func TestLoadConfigRejectsBadPorts(t *testing.T) {
	root := t.TempDir()
	writeServerFixture(t, root)
	for _, tc := range []struct{ port, shutdown string }{{"0", "3108"}, {"3107", "70000"}, {"3107", "3107"}} {
		_, err := LoadConfig(root, root, envMap(map[string]string{
			"SIGUO_DESKTOP_PORT":          tc.port,
			"SIGUO_DESKTOP_SHUTDOWN_PORT": tc.shutdown,
			"SIGUO_DESKTOP_DATA_DIR":      filepath.Join(root, "data"),
		}))
		if err == nil {
			t.Fatalf("expected error for %+v", tc)
		}
	}
}

func TestLoadConfigNormalizesPorts(t *testing.T) {
	root := t.TempDir()
	writeServerFixture(t, root)
	cfg, err := LoadConfig(root, root, envMap(map[string]string{
		"SIGUO_DESKTOP_PORT":          " 03107 ",
		"SIGUO_DESKTOP_SHUTDOWN_PORT": "+3108",
		"SIGUO_DESKTOP_DATA_DIR":      filepath.Join(root, "data"),
	}))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Port != "3107" || cfg.ShutdownPort != "3108" ||
		cfg.Origin != "http://127.0.0.1:3107" || cfg.WindowURL != "http://127.0.0.1:3107/" {
		t.Fatalf("ports were not canonicalised: %+v", cfg)
	}
	for _, bad := range []string{"3107x", "+0", "-1", "3.14"} {
		if ok := validPort(bad); ok {
			t.Fatalf("validPort accepted %q", bad)
		}
	}
}

func TestLoadConfigTokenAndDevOverride(t *testing.T) {
	root := t.TempDir()
	writeServerFixture(t, root)
	cfg, err := LoadConfig(root, root, envMap(map[string]string{
		"SIGUO_DESKTOP_DATA_DIR":     filepath.Join(root, "data"),
		"SIGUO_DESKTOP_URL":          "http://127.0.0.1:5173/",
		"SIGUO_DESKTOP_SKIP_SERVICE": "1",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if len(cfg.Token) != 64 {
		t.Fatalf("token length = %d", len(cfg.Token))
	}
	if len(cfg.AdminKey) != 64 || cfg.AdminKey == cfg.Token {
		t.Fatalf("admin key is not independent: %q", cfg.AdminKey)
	}
	if cfg.WindowURL != "http://127.0.0.1:5173/" || !cfg.SkipService {
		t.Fatalf("dev override not applied: %+v", cfg)
	}
	if len(cfg.TrustedOrigins) != 2 || cfg.TrustedOrigins[1] != "http://127.0.0.1:5173" {
		t.Fatalf("trusted origins = %v", cfg.TrustedOrigins)
	}
	_, err = LoadConfig(root, root, envMap(map[string]string{
		"SIGUO_DESKTOP_DATA_DIR": filepath.Join(root, "data"),
		"SIGUO_DESKTOP_URL":      "http://127.0.0.1:5173/",
	}))
	if err == nil {
		t.Fatal("dev URL accepted without skip-service")
	}
	fixedToken := strings.Repeat("a", 40)
	cfg2, err := LoadConfig(root, root, envMap(map[string]string{
		"SIGUO_DESKTOP_DATA_DIR":       filepath.Join(root, "data"),
		"SIGUO_DESKTOP_SHUTDOWN_TOKEN": fixedToken,
	}))
	if err != nil {
		t.Fatal(err)
	}
	if cfg2.Token != fixedToken {
		t.Fatalf("token override = %q", cfg2.Token)
	}
	if cfg2.AdminKey == fixedToken || strings.Contains(cfg2.AdminKey, fixedToken) {
		t.Fatalf("admin key derived from shutdown token: %q", cfg2.AdminKey)
	}
	for _, short := range []string{"fixed-token", strings.Repeat("b", 31)} {
		if _, err := LoadConfig(root, root, envMap(map[string]string{
			"SIGUO_DESKTOP_DATA_DIR":       filepath.Join(root, "data"),
			"SIGUO_DESKTOP_SHUTDOWN_TOKEN": short,
		})); err == nil {
			t.Fatalf("short shutdown token accepted: %q", short)
		}
	}
}

func TestPrepareAdapterUsesEmbeddedSource(t *testing.T) {
	root := t.TempDir()
	cfg := Config{DataDir: filepath.Join(root, "private"), AdapterPath: filepath.Join(root, "private", adapterName)}
	if err := cfg.PrepareAdapter(); err != nil {
		t.Fatal(err)
	}
	content, err := os.ReadFile(cfg.AdapterPath)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(content), "SIGUO_DESKTOP_ADAPTER") {
		t.Fatal("adapter content missing launcher marker")
	}
	if !strings.Contains(string(content), "/identity") || !strings.Contains(string(content), "serviceBound") {
		t.Fatal("adapter content missing child identity proof")
	}
	info, err := os.Stat(cfg.AdapterPath)
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS != "windows" && info.Mode().Perm()&0o077 != 0 {
		t.Fatalf("adapter permissions too open: %v", info.Mode().Perm())
	}
}
