//go:build windows

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
)

const createNoWindow = 0x08000000

func hidden(name string, args ...string) *exec.Cmd {
	c := exec.Command(name, args...)
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
	return c
}

// listPorts reads the COM ports Windows knows about (HKLM\HARDWARE\DEVICEMAP\SERIALCOMM).
func listPorts() []string {
	out, err := hidden("reg", "query", `HKLM\HARDWARE\DEVICEMAP\SERIALCOMM`).Output()
	if err != nil {
		return nil
	}
	var ports []string
	for _, line := range strings.Split(string(out), "\n") {
		f := strings.Fields(line)
		if len(f) >= 3 && strings.HasPrefix(strings.ToUpper(f[len(f)-1]), "COM") {
			ports = append(ports, strings.ToUpper(f[len(f)-1]))
		}
	}
	return ports
}

// Browsers that can run the House, best first. Supermium is a current Chromium that still runs
// on Windows 7; Chrome and Edge stopped at version 109 there.
var browserCandidates = []struct{ Name, Rel string }{
	{"Supermium", `supermium\chrome.exe`},
	{"Google Chrome", `Google\Chrome\Application\chrome.exe`},
	{"Microsoft Edge", `Microsoft\Edge\Application\msedge.exe`},
	{"Thorium", `Thorium\Application\thorium.exe`},
	{"Firefox", `Mozilla Firefox\firefox.exe`},
}

type browser struct{ Name, Path string }

func findBrowsers() []browser {
	roots := []string{os.Getenv("ProgramFiles"), os.Getenv("ProgramFiles(x86)"), os.Getenv("ProgramW6432"), os.Getenv("LOCALAPPDATA")}
	var found []browser
	seen := map[string]bool{}
	for _, c := range browserCandidates {
		for _, r := range roots {
			if r == "" {
				continue
			}
			p := filepath.Join(r, c.Rel)
			if _, err := os.Stat(p); err == nil && !seen[strings.ToLower(p)] {
				seen[strings.ToLower(p)] = true
				found = append(found, browser{c.Name, p})
				break
			}
		}
	}
	return found
}

func openURL(cfg Config, url string, appWindow bool) error {
	path := cfg.Browser
	if path == "" {
		if b := findBrowsers(); len(b) > 0 {
			path = b[0].Path
		}
	}
	if path == "" {
		return exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
	}
	var args []string
	if strings.Contains(strings.ToLower(filepath.Base(path)), "firefox") {
		if appWindow && cfg.Kiosk {
			args = []string{"--kiosk", url}
		} else {
			args = []string{"-new-window", url}
		}
	} else if appWindow {
		args = []string{"--app=" + url, "--start-maximized"}
		if cfg.Kiosk {
			args = append(args, "--kiosk")
		}
	} else {
		args = []string{url}
	}
	return exec.Command(path, args...).Start()
}

const runKey = `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`

func setAutostart(on bool) error {
	if !on {
		hidden("reg", "delete", runKey, "/v", "ReberonCounterHelper", "/f").Run()
		return nil
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	return hidden("reg", "add", runKey, "/v", "ReberonCounterHelper", "/t", "REG_SZ", "/d", `"`+exe+`" --startup`, "/f").Run()
}

func dataDir() string {
	d := os.Getenv("APPDATA")
	if d == "" {
		d = os.TempDir()
	}
	return filepath.Join(d, "Reberon Counter Helper")
}
