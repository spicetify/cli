package cmd

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestReapplyAfterUpdate(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("uses a shell script as the fake binary")
	}

	dir := t.TempDir()
	logPath := filepath.Join(dir, "log")
	exe := filepath.Join(dir, "spicetify")
	script := "#!/bin/sh\nfor a in \"$@\"; do printf '[%s]' \"$a\"; done >> '" + logPath + "'\necho >> '" + logPath + "'\n"
	if err := os.WriteFile(exe, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}

	if err := ReapplyAfterUpdate(exe, []string{"-n"}, []string{"update", "apply"}, true); err != nil {
		t.Fatal(err)
	}

	got, err := os.ReadFile(logPath)
	if err != nil {
		t.Fatal(err)
	}
	want := "[-n][restore][backup][apply]\n[-n][update][apply]\n"
	if string(got) != want {
		t.Errorf("got %q, want %q", got, want)
	}
}

func TestReapplyAfterUpdateReportsMissingBinary(t *testing.T) {
	exe := filepath.Join(t.TempDir(), "spicetify.old")
	if err := ReapplyAfterUpdate(exe, nil, []string{"update"}, false); err == nil {
		t.Error("expected an error when the binary does not exist")
	}
}
