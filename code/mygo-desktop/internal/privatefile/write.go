// Package privatefile writes launcher-owned files without following a planted
// symlink or inheriting permissive modes from a previous run.
package privatefile

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
)

// Write replaces path atomically with data. An existing symlink, directory or
// group/world-writable file is rejected instead of being followed or reused.
// 父目录链中任意一级符号链接同样会被拒绝，避免写入被重定向到私有目录之外。
func Write(path string, data []byte, mode os.FileMode) error {
	if mode == 0 {
		mode = 0o600
	}
	if mode.Perm()&0o022 != 0 {
		return fmt.Errorf("私有文件权限过宽: %s", path)
	}
	// 逐段检查父目录链：目录符号链接会把后续 MkdirAll/重命名重定向到私有目录外。
	// 即使中间某级尚不存在也要继续向上检查，否则会漏掉其父级的符号链接。
	for current := filepath.Dir(path); ; {
		info, err := os.Lstat(current)
		if err == nil {
			if info.Mode()&os.ModeSymlink != 0 {
				return fmt.Errorf("拒绝写入符号链接目录: %s", current)
			}
		} else if !os.IsNotExist(err) {
			return err
		}
		parent := filepath.Dir(current)
		if parent == current {
			break
		}
		current = parent
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	if info, err := os.Lstat(path); err == nil {
		if info.Mode()&os.ModeSymlink != 0 {
			return fmt.Errorf("拒绝写入符号链接: %s", path)
		}
		if !info.Mode().IsRegular() {
			return fmt.Errorf("拒绝写入非普通文件: %s", path)
		}
		// Windows 的 FileMode 不反映 ACL，0666 是所有普通文件的固定值；
		// 权限位检查只在能表达 group/world 位的平台上有效。
		if runtime.GOOS != "windows" && info.Mode().Perm()&0o022 != 0 {
			return fmt.Errorf("私有文件权限过宽: %s", path)
		}
	} else if !os.IsNotExist(err) {
		return err
	}

	tmp, err := os.CreateTemp(dir, ".private-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName)
	if err := tmp.Chmod(mode); err != nil {
		tmp.Close()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmpName, path)
}
