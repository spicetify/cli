package utils

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestParseConfigKeepsFileItCannotParse(t *testing.T) {
	if path := os.Getenv("TEST_BROKEN_CONFIG"); path != "" {
		ParseConfig(path)
		return
	}

	path := filepath.Join(t.TempDir(), "config-xpui.ini")
	content := "[Setting]\ncurrent_theme = Dribbblish\ncustom_apps\n"
	if err := os.WriteFile(path, []byte(content), 0600); err != nil {
		t.Fatal(err)
	}

	cmd := exec.Command(os.Args[0], "-test.run=^TestParseConfigKeepsFileItCannotParse$")
	cmd.Env = append(os.Environ(), "TEST_BROKEN_CONFIG="+path)
	if err := cmd.Run(); err == nil {
		t.Error("ParseConfig did not stop on a config that cannot be parsed")
	}

	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != content {
		t.Errorf("config was overwritten:\n%s", got)
	}
}
