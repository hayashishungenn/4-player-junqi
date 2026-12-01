package main

import (
	"errors"
	"strings"
	"testing"

	"mygo-desktop/internal/launcher"
)

func TestSafeErrorSkipsEmptyPaths(t *testing.T) {
	err := errors.New("冲突: /tmp/a")
	got := safeError(err, launcher.Config{})
	if got != "冲突: /tmp/a" {
		t.Fatalf("empty config paths mangled the message: %q", got)
	}

	got = safeError(err, launcher.Config{DataDir: "/tmp"})
	if strings.Contains(got, "/tmp") || strings.Count(got, "冲") != 1 {
		t.Fatalf("private path not redacted exactly once: %q", got)
	}
}
