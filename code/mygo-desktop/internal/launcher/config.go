package launcher

import (
	"crypto/rand"
	"embed"
	"encoding/hex"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"mygo-desktop/internal/privatefile"
)

//go:embed adapter.cjs
var adapterFS embed.FS

const adapterName = "desktop-adapter.cjs"

// Config is the complete, non-secret-by-default configuration of the desktop shell.
// Paths are resolved from the executable or the current directory; no repository
// absolute path is compiled into the binary.
type Config struct {
	Port         string
	ShutdownPort string
	Token        string
	// AdminKey 与停止令牌相互独立，每次加载配置时随机生成，不从令牌派生。
	AdminKey     string
	ServerDir    string
	DataDir      string
	Origin       string
	WindowURL    string
	AdapterPath  string
	FrontendDir  string
	SkipService  bool
	ReadyTimeout time.Duration
	// TrustedOrigins contains the service origin plus the dev window origin when
	// SIGUO_DESKTOP_URL points at a separate Vite server.
	TrustedOrigins []string
}

func firstEnv(getenv func(string) string, keys ...string) string {
	for _, key := range keys {
		if value := getenv(key); value != "" {
			return value
		}
	}
	return ""
}

func normalizePort(value string) (string, bool) {
	value = strings.TrimSpace(value)
	value = strings.TrimPrefix(value, "+")
	if value == "" {
		return "", false
	}
	n, err := strconv.Atoi(value)
	if err != nil || n <= 0 || n > 65535 {
		return "", false
	}
	return strconv.Itoa(n), true
}

func validPort(value string) bool {
	_, ok := normalizePort(value)
	return ok
}

func findServerDir(execDir, cwd string, getenv func(string) string) (string, error) {
	if explicit := firstEnv(getenv, "SIGUO_DESKTOP_SERVER_DIR", "MYGO_DESKTOP_SERVER_DIR"); explicit != "" {
		if _, err := os.Stat(filepath.Join(explicit, "server", "server.js")); err == nil {
			return filepath.Clean(explicit), nil
		}
		return "", fmt.Errorf("显式服务目录缺少 server/server.js: %s", explicit)
	}
	roots := []string{cwd, execDir}
	for _, root := range roots {
		dir := root
		for i := 0; i < 8; i++ {
			for _, candidate := range []string{filepath.Join(dir, "code", "siguo-junqi"), filepath.Join(dir, "siguo-junqi")} {
				if _, err := os.Stat(filepath.Join(candidate, "server", "server.js")); err == nil {
					return filepath.Clean(candidate), nil
				}
			}
			parent := filepath.Dir(dir)
			if parent == dir {
				break
			}
			dir = parent
		}
	}
	return "", fmt.Errorf("未找到 server/server.js；请用 SIGUO_DESKTOP_SERVER_DIR 指定服务目录")
}

func randomToken() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

// LoadConfig builds a config without starting any process. getenv is injectable
// so tests can cover environment variations without mutating the process.
func LoadConfig(execDir, cwd string, getenv func(string) string) (Config, error) {
	port := firstEnv(getenv, "SIGUO_DESKTOP_PORT", "MYGO_DESKTOP_PORT")
	if port == "" {
		port = "3107"
	}
	shutdownPort := firstEnv(getenv, "SIGUO_DESKTOP_SHUTDOWN_PORT", "MYGO_DESKTOP_SHUTDOWN_PORT")
	if shutdownPort == "" {
		shutdownPort = "3108"
	}
	if !validPort(port) {
		return Config{}, fmt.Errorf("无效服务端口: %s", port)
	}
	if !validPort(shutdownPort) {
		return Config{}, fmt.Errorf("无效停止端口: %s", shutdownPort)
	}
	port, _ = normalizePort(port)
	shutdownPort, _ = normalizePort(shutdownPort)
	if port == shutdownPort {
		return Config{}, fmt.Errorf("服务端口与停止端口不能相同: %s", port)
	}

	serverDir, err := findServerDir(execDir, cwd, getenv)
	if err != nil {
		return Config{}, err
	}
	dataDir := firstEnv(getenv, "SIGUO_DESKTOP_DATA_DIR", "MYGO_DESKTOP_DATA_DIR")
	if dataDir == "" {
		base, err := os.UserConfigDir()
		if err != nil {
			return Config{}, fmt.Errorf("无法解析用户数据目录: %w", err)
		}
		dataDir = filepath.Join(base, "siguo-junqi-desktop")
	}
	token := firstEnv(getenv, "SIGUO_DESKTOP_SHUTDOWN_TOKEN", "MYGO_DESKTOP_SHUTDOWN_TOKEN")
	if token != "" && len(token) < 32 {
		return Config{}, fmt.Errorf("停止令牌长度不足 32 字符")
	}
	if token == "" {
		token, err = randomToken()
		if err != nil {
			return Config{}, fmt.Errorf("生成停止令牌失败: %w", err)
		}
	}
	// 管理密钥独立随机生成，绝不复用或派生停止令牌。
	adminKey, err := randomToken()
	if err != nil {
		return Config{}, fmt.Errorf("生成管理密钥失败: %w", err)
	}

	origin := "http://127.0.0.1:" + port
	skipService := strings.EqualFold(getenv("SIGUO_DESKTOP_SKIP_SERVICE"), "1")
	windowURL := firstEnv(getenv, "SIGUO_DESKTOP_URL")
	if windowURL != "" && !skipService {
		return Config{}, fmt.Errorf("SIGUO_DESKTOP_URL 仅用于 SIGUO_DESKTOP_SKIP_SERVICE=1 开发模式，不能覆盖正式窗口地址")
	}
	if windowURL == "" {
		windowURL = origin + "/"
	}
	trustedOrigins := []string{origin}
	if parsed, err := url.Parse(windowURL); err == nil && parsed.Scheme != "" && parsed.Host != "" {
		devOrigin := parsed.Scheme + "://" + parsed.Host
		found := false
		for _, existing := range trustedOrigins {
			if existing == devOrigin {
				found = true
				break
			}
		}
		if !found {
			trustedOrigins = append(trustedOrigins, devOrigin)
		}
	}
	return Config{
		Port:           port,
		ShutdownPort:   shutdownPort,
		Token:          token,
		AdminKey:       adminKey,
		ServerDir:      serverDir,
		DataDir:        filepath.Clean(dataDir),
		Origin:         origin,
		WindowURL:      windowURL,
		AdapterPath:    filepath.Join(filepath.Clean(dataDir), adapterName),
		FrontendDir:    filepath.Join(filepath.Clean(dataDir), "frontend"),
		SkipService:    skipService,
		TrustedOrigins: trustedOrigins,
	}, nil
}

// PrepareAdapter materialises the embedded adapter into the private data dir.
// The adapter only activates when the launcher marker and token are present.
func (c Config) PrepareAdapter() error {
	content, err := adapterFS.ReadFile("adapter.cjs")
	if err != nil {
		return fmt.Errorf("读取内嵌适配器失败: %w", err)
	}
	if err := privatefile.Write(c.AdapterPath, content, 0o600); err != nil {
		return fmt.Errorf("写入适配器失败: %w", err)
	}
	return nil
}
