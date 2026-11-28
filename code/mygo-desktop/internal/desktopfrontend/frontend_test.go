package desktopfrontend

import (
	"os"
	"path/filepath"
	"testing"
)

func TestEnsureMaterialisesBuiltFrontend(t *testing.T) {
	if !HasIndex() {
		t.Skip("frontend not built into this test binary")
	}
	dir := t.TempDir()
	if err := Ensure(dir); err != nil {
		t.Fatal(err)
	}
	index := filepath.Join(dir, "index.html")
	content, err := os.ReadFile(index)
	if err != nil {
		t.Fatal(err)
	}
	if len(content) == 0 {
		t.Fatal("empty index.html")
	}
	assets, err := os.ReadDir(filepath.Join(dir, "assets"))
	if err != nil || len(assets) == 0 {
		t.Fatalf("assets not materialised: %v %v", assets, err)
	}
	if _, err := os.Stat(filepath.Join(dir, ".gitignore")); !os.IsNotExist(err) {
		t.Fatalf("hidden embed file leaked: %v", err)
	}
}
