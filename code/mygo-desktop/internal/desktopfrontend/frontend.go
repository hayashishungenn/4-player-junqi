// Package desktopfrontend carries the built desktop UI into the isolated
// Node service. The service keeps serving /api, /secure.js and /socket.io; only
// the document and its /assets files are overridden, so the page stays on the
// service origin and the encrypted channel is unchanged.
package desktopfrontend

import (
	"embed"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"mygo-desktop/internal/privatefile"
)

//go:embed all:embedded
var embedded embed.FS

const root = "embedded"

// HasIndex reports whether a built frontend was embedded at compile time.
func HasIndex() bool {
	info, err := fs.Stat(embedded, root+"/index.html")
	return err == nil && !info.IsDir()
}

// Ensure writes the embedded frontend into a private runtime directory. It
// never writes hidden files such as .gitignore and never follows symlinks from
// the embedded tree (embed.FS contains none).
func Ensure(dir string) error {
	if dir == "" || !HasIndex() {
		return nil
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	return fs.WalkDir(embedded, root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel := strings.TrimPrefix(path, root+"/")
		if rel == "" || rel == path {
			return nil
		}
		if strings.HasPrefix(filepath.Base(rel), ".") {
			if entry.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		target := filepath.Join(dir, filepath.FromSlash(rel))
		if entry.IsDir() {
			return os.MkdirAll(target, 0o700)
		}
		data, err := fs.ReadFile(embedded, path)
		if err != nil {
			return err
		}
		info, _ := entry.Info()
		mode := os.FileMode(0o600)
		if info != nil && info.Mode().Perm()&0o100 != 0 {
			mode = 0o700
		}
		return privatefile.Write(target, data, mode)
	})
}
