package cmd

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/spicetify/cli/src/utils"
)

func SpotifyKill() error {
	switch runtime.GOOS {
	case "windows":
		isRunning := exec.Command("tasklist", "/FI", "ImageName eq spotify.exe")
		result, _ := isRunning.Output()
		if !bytes.Contains(result, []byte("No tasks are running")) {
			exec.Command("taskkill", "/F", "/IM", "spotify.exe").Run()
		}
	case "linux":
		isRunning := exec.Command("pgrep", "-x", "spotify")
		_, err := isRunning.Output()
		if err == nil {
			exec.Command("pkill", "-x", "spotify").Run()
		}
	case "darwin":
		return killSpotifyDarwin(func(name string, args ...string) error {
			return exec.Command(name, args...).Run()
		})
	}
	return nil
}

func killSpotifyDarwin(run func(string, ...string) error) error {
	match := []string{"-x", "-u", strconv.Itoa(os.Geteuid()), "Spotify"}
	for _, signal := range []string{"-TERM", "-KILL"} {
		err := run("pkill", append([]string{signal}, match...)...)
		if err != nil && !noProcessMatch(err) {
			return fmt.Errorf("could not stop Spotify: %w", err)
		}

		deadline := time.Now().Add(5 * time.Second)
		for {
			err := run("pgrep", match...)
			if noProcessMatch(err) {
				return nil
			}
			if err != nil {
				return fmt.Errorf("could not check whether Spotify exited: %w", err)
			}
			if !time.Now().Before(deadline) {
				break
			}
			time.Sleep(100 * time.Millisecond)
		}
	}
	return errors.New("timed out waiting for Spotify to exit after force quit")
}

func noProcessMatch(err error) bool {
	var exitError *exec.ExitError
	return errors.As(err, &exitError) && exitError.ExitCode() == 1
}

func SpotifyStart(flags ...string) {
	enableDevtools := settingSection.Key("always_enable_devtools").MustBool(false)
	if enableDevtools {
		EnableDevTools()
	}

	launchFlag := settingSection.Key("spotify_launch_flags").Strings("|")
	if len(launchFlag) > 0 {
		flags = append(flags, launchFlag...)
	}

	switch runtime.GOOS {
	case "windows":
		if isAppX {
			ps, _ := exec.LookPath("powershell.exe")
			exe := filepath.Join(os.Getenv("LOCALAPPDATA"), "Microsoft", "WindowsApps", "Spotify.exe")
			cmd := `& "` + exe + `" --app-directory="` + appDestPath + `"`
			if len(flags) > 0 {
				cmd += " " + strings.Join(flags, " ")
			}
			exec.Command(ps, "-NoProfile", "-NonInteractive", "-Command", cmd).Start()
		} else {
			exec.Command(filepath.Join(spotifyPath, "spotify.exe"), flags...).Start()
		}
	case "linux":
		exec.Command(filepath.Join(spotifyPath, "spotify"), flags...).Start()
	case "darwin":
		// spotifyPath points to the app bundle's Contents/Resources directory.
		resolvedPath, err := filepath.EvalSymlinks(spotifyPath)
		if err != nil {
			utils.Fatal(fmt.Errorf("could not resolve Spotify bundle: %w", err))
		}
		bundle, err := filepath.Abs(filepath.Join(resolvedPath, "..", ".."))
		if err != nil {
			utils.Fatal(fmt.Errorf("could not resolve Spotify bundle: %w", err))
		}
		args := []string{"-n", "-a", bundle}
		if len(flags) > 0 {
			args = append(args, "--args")
			args = append(args, flags...)
		}
		launch := exec.Command("open", args...)
		launch.Stderr = os.Stderr
		if err := launch.Run(); err != nil {
			utils.Fatal(fmt.Errorf("could not open Spotify at %q: %w", bundle, err))
		}
	}
}

func SpotifyRestart(flags ...string) {
	if err := SpotifyKill(); err != nil {
		utils.Fatal(fmt.Errorf("could not restart Spotify: %w", err))
	}
	SpotifyStart(flags...)
}
