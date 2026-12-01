package privatefile

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestWriteReplacesFileWithPrivateMode(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "adapter.cjs")
	if err := Write(path, []byte("first"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := Write(path, []byte("second"), 0o600); err != nil {
		t.Fatal(err)
	}
	content, err := os.ReadFile(path)
	if err != nil || string(content) != "second" {
		t.Fatalf("content = %q, err = %v", content, err)
	}
	info, err := os.Lstat(path)
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS != "windows" && info.Mode()&0o077 != 0 {
		t.Fatalf("private file mode = %v", info.Mode())
	}
	matches, _ := filepath.Glob(filepath.Join(dir, ".private-*"))
	if len(matches) != 0 {
		t.Fatalf("temp files left behind: %v", matches)
	}
}

func TestWriteRejectsOverlyPermissiveTarget(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Windows FileMode does not expose ACL permissions")
	}
	dir := t.TempDir()
	path := filepath.Join(dir, "public.cjs")
	if err := os.WriteFile(path, []byte("old"), 0o666); err != nil {
		t.Fatal(err)
	}
	if err := Write(path, []byte("new"), 0o600); err == nil {
		t.Fatal("permissive target was overwritten")
	}
	content, _ := os.ReadFile(path)
	if string(content) != "old" {
		t.Fatalf("target changed: %q", content)
	}
}

func TestWriteRejectsSymlinkTarget(t *testing.T) {
	dir := t.TempDir()
	outside := filepath.Join(dir, "outside.txt")
	if err := os.WriteFile(outside, []byte("keep"), 0o600); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(dir, "link.cjs")
	if err := os.Symlink(outside, link); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	if err := Write(link, []byte("overwritten"), 0o600); err == nil {
		t.Fatal("symlink target was written")
	}
	content, _ := os.ReadFile(outside)
	if string(content) != "keep" {
		t.Fatalf("symlink was followed: %q", content)
	}
}

func TestWriteRejectsSymlinkParent(t *testing.T) {
	root := t.TempDir()
	outside := filepath.Join(root, "outside")
	if err := os.MkdirAll(outside, 0o700); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(root, "linked")
	if err := os.Symlink(outside, link); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	// 中间目录尚不存在时，也必须识别其父级符号链接。
	path := filepath.Join(link, "nested", "adapter.cjs")
	if err := Write(path, []byte("overwritten"), 0o600); err == nil {
		t.Fatal("symlink parent was accepted")
	}
	if _, err := os.Lstat(filepath.Join(outside, "nested", "adapter.cjs")); !os.IsNotExist(err) {
		t.Fatalf("write escaped through symlink parent: %v", err)
	}
}
