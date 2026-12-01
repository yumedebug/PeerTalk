package config

import (
	"os"
	"path/filepath"
	"testing"
)

func TestLoadDotEnv(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, ".env")

	content := "" +
		"# comment line\n" +
		"\n" +
		"PEERTALK_TEST_FILE=\"hello world\"\n" +
		"export PEERTALK_TEST_EXPORT=debug\n" +
		"PEERTALK_TEST_PRESET=from-file\n"
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatalf("write .env: %v", err)
	}

	// 既存の環境変数がファイルより優先されることを確認する。
	t.Setenv("PEERTALK_TEST_PRESET", "from-env")
	t.Cleanup(func() {
		_ = os.Unsetenv("PEERTALK_TEST_FILE")
		_ = os.Unsetenv("PEERTALK_TEST_EXPORT")
	})

	if err := LoadDotEnv(path); err != nil {
		t.Fatalf("LoadDotEnv: %v", err)
	}

	if got := os.Getenv("PEERTALK_TEST_FILE"); got != "hello world" {
		t.Errorf("PEERTALK_TEST_FILE = %q, want %q", got, "hello world")
	}
	if got := os.Getenv("PEERTALK_TEST_EXPORT"); got != "debug" {
		t.Errorf("PEERTALK_TEST_EXPORT = %q, want %q", got, "debug")
	}
	if got := os.Getenv("PEERTALK_TEST_PRESET"); got != "from-env" {
		t.Errorf("PEERTALK_TEST_PRESET = %q, want %q", got, "from-env")
	}
}

func TestLoadDotEnvMissingFile(t *testing.T) {
	err := LoadDotEnv(filepath.Join(t.TempDir(), "missing.env"))
	if !os.IsNotExist(err) {
		t.Fatalf("LoadDotEnv error = %v, want os.ErrNotExist", err)
	}
}
