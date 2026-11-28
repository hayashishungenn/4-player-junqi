package launcher

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"math/big"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func randomHexID(t *testing.T) string {
	t.Helper()
	buf := make([]byte, 16)
	if _, err := rand.Read(buf); err != nil {
		t.Fatal(err)
	}
	return base64.RawURLEncoding.EncodeToString(buf)
}

// secureRegister speaks the same RSA-OAEP/AES-GCM envelope as public/secure.js.
// It is test-only and uses a fresh channel against the isolated service.
func secureRegister(t *testing.T, origin, username, password string) int {
	t.Helper()
	client := &http.Client{Timeout: 5 * time.Second}
	key, err := rsa.GenerateKey(rand.Reader, 3072)
	if err != nil {
		t.Fatal(err)
	}
	pub := map[string]string{
		"kty": "RSA",
		"n":   base64.RawURLEncoding.EncodeToString(key.PublicKey.N.Bytes()),
		"e":   base64.RawURLEncoding.EncodeToString(big.NewInt(int64(key.PublicKey.E)).Bytes()),
	}
	jwkBody, _ := json.Marshal(map[string]any{"publicKey": pub})
	resp, err := client.Post(origin+"/api/crypto", "application/json", bytes.NewReader(jwkBody))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var handshake struct {
		ID  string `json:"id"`
		Key string `json:"key"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&handshake); err != nil || handshake.ID == "" {
		t.Fatalf("crypto handshake: %v %+v", err, handshake)
	}
	wrapped, err := base64.StdEncoding.DecodeString(handshake.Key)
	if err != nil {
		t.Fatal(err)
	}
	aesKey, err := rsa.DecryptOAEP(sha256.New(), rand.Reader, key, wrapped, nil)
	if err != nil || len(aesKey) != 32 {
		t.Fatalf("unwrap: %v len=%d", err, len(aesKey))
	}
	block, err := aes.NewCipher(aesKey)
	if err != nil {
		t.Fatal(err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		t.Fatal(err)
	}
	iv := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(iv); err != nil {
		t.Fatal(err)
	}
	packet := map[string]any{
		"kind":          "http",
		"url":           "/api/register",
		"method":        "POST",
		"body":          map[string]string{"username": username, "password": password},
		"authorization": "",
		"adminKey":      "",
		"time":          time.Now().UnixMilli(),
		"nonce":         randomHexID(t),
	}
	plain, _ := json.Marshal(packet)
	sealed := gcm.Seal(nil, iv, plain, []byte("client-v1"))
	request, _ := json.Marshal(map[string]string{
		"id":   handshake.ID,
		"iv":   base64.StdEncoding.EncodeToString(iv),
		"data": base64.StdEncoding.EncodeToString(sealed),
	})
	resp2, err := client.Post(origin+"/api/secure", "application/json", bytes.NewReader(request))
	if err != nil {
		t.Fatal(err)
	}
	defer resp2.Body.Close()
	return resp2.StatusCode
}

// CR-03: close-window path must let the service flush its own files, and a
// restart must see the same accounts file. Uses the real isolated server with
// fresh loopback ports and a throwaway data directory; no online service.
func TestCR03GracefulFlushAndRestart(t *testing.T) {
	serverDir, err := filepath.Abs(filepath.Join("..", "..", "..", "siguo-junqi"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(serverDir, "server", "server.js")); err != nil {
		t.Skipf("real server not available: %v", err)
	}
	dataDir := t.TempDir()
	port, shutdownPort := freeTestPort(t), freeTestPort(t)
	for port == shutdownPort {
		shutdownPort = freeTestPort(t)
	}
	cfg := Config{
		Port:         port,
		ShutdownPort: shutdownPort,
		Token:        "cr03-token",
		ServerDir:    serverDir,
		DataDir:      dataDir,
		Origin:       "http://127.0.0.1:" + port,
		WindowURL:    "http://127.0.0.1:" + port + "/",
		AdapterPath:  filepath.Join(dataDir, adapterName),
		ReadyTimeout: 15 * time.Second,
	}
	l := New(cfg)
	accountsFile := filepath.Join(dataDir, "data", "accounts.json")

	launch := func() {
		t.Helper()
		if err := l.Start(); err != nil {
			t.Fatal(err)
		}
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		if err := l.WaitReady(ctx); err != nil {
			t.Fatal(err)
		}
	}
	launch()

	status := secureRegister(t, cfg.Origin, "cr03probe", "cr03pass123")
	if status != http.StatusCreated {
		t.Fatalf("register status = %d", status)
	}
	content, err := os.ReadFile(accountsFile)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(content, []byte("cr03probe")) {
		t.Fatal("account not written before shutdown")
	}

	l.Stop()
	if s := l.Status(); s.State != StateStopped || s.StopResult != "graceful" || s.ExitCode != 0 {
		t.Fatalf("graceful stop status = %+v", s)
	}
	content, err = os.ReadFile(accountsFile)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(content, []byte("cr03probe")) {
		t.Fatal("account lost after graceful flush")
	}
	if entries, _ := filepath.Glob(accountsFile + ".*"); len(entries) != 0 {
		t.Fatalf("leftover temp files: %v", entries)
	}
	ln, err := net.Listen("tcp", "127.0.0.1:"+port)
	if err != nil {
		t.Fatalf("service port not released: %v", err)
	}
	_ = ln.Close()

	launch()
	content, err = os.ReadFile(accountsFile)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(content, []byte("cr03probe")) {
		t.Fatal("account lost after restart")
	}
	status = secureRegister(t, cfg.Origin, "cr03probe", "cr03pass123")
	if status != http.StatusConflict {
		t.Fatalf("duplicate register status = %d, want 409", status)
	}
	l.Stop()
	if s := l.Status(); s.State != StateStopped || s.StopResult != "graceful" {
		t.Fatalf("second stop status = %+v", s)
	}
}
