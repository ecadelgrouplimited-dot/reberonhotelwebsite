//go:build windows

package main

import (
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
)

// The helper puts itself in one place on first run (no administrator needed), so the start-with-
// Windows entry and the shortcuts don't point into Downloads.

func installDir() string {
	base := os.Getenv("LOCALAPPDATA")
	if base == "" {
		base = os.Getenv("APPDATA")
	}
	return filepath.Join(base, "Programs", "Reberon Counter Helper")
}

func installedExe() string { return filepath.Join(installDir(), "ReberonCounterHelper.exe") }

func samePath(a, b string) bool {
	a, _ = filepath.Abs(a)
	b, _ = filepath.Abs(b)
	return strings.EqualFold(filepath.Clean(a), filepath.Clean(b))
}

func copyFile(from, to string) error {
	in, err := os.Open(from)
	if err != nil {
		return err
	}
	defer in.Close()
	tmp := to + ".new"
	out, err := os.Create(tmp)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		os.Remove(tmp)
		return err
	}
	out.Close()
	return swapIn(tmp, to)
}

// swapIn replaces `to` with `tmp`. A running program can't be overwritten on Windows but it can be
// renamed, so the old one steps aside as .old (removed at the next start).
func swapIn(tmp, to string) error {
	if _, err := os.Stat(to); err == nil {
		os.Remove(to + ".old")
		if err := os.Rename(to, to+".old"); err != nil {
			os.Remove(tmp)
			return err
		}
	}
	if err := os.Rename(tmp, to); err != nil {
		os.Rename(to+".old", to)
		return err
	}
	return nil
}

func cleanupOld() { os.Remove(installedExe() + ".old"); os.Remove(filepath.Join(installDir(), "update.download")) }

// shortcut writes a .lnk with Windows' own scripting host (on every Windows since XP).
func shortcut(lnk, target, args, desc string) error {
	if err := os.MkdirAll(filepath.Dir(lnk), 0o755); err != nil {
		return err
	}
	q := func(s string) string { return strings.ReplaceAll(s, `"`, `""`) }
	vbs := fmt.Sprintf("Set s = CreateObject(\"WScript.Shell\").CreateShortcut(\"%s\")\r\ns.TargetPath = \"%s\"\r\ns.Arguments = \"%s\"\r\ns.WorkingDirectory = \"%s\"\r\ns.IconLocation = \"%s,0\"\r\ns.Description = \"%s\"\r\ns.Save\r\n",
		q(lnk), q(target), q(args), q(filepath.Dir(target)), q(target), q(desc))
	f := filepath.Join(os.TempDir(), "reberon-shortcut.vbs")
	if err := os.WriteFile(f, []byte(vbs), 0o644); err != nil {
		return err
	}
	defer os.Remove(f)
	return hidden("cscript", "//nologo", "//B", f).Run()
}

func shortcutPaths() (desktop, menu string) {
	return filepath.Join(os.Getenv("USERPROFILE"), "Desktop", "Reberon POS.lnk"),
		filepath.Join(os.Getenv("APPDATA"), "Microsoft", "Windows", "Start Menu", "Programs", "Reberon")
}

func makeShortcuts() {
	exe := installedExe()
	desktop, menu := shortcutPaths()
	for _, s := range []struct{ lnk, args, desc string }{
		{desktop, "", "Open the House with the customer display"},
		{filepath.Join(menu, "Reberon POS.lnk"), "", "Open the House with the customer display"},
		{filepath.Join(menu, "Reberon Counter Helper settings.lnk"), "--settings", "Customer display port, browser and updates"},
	} {
		if err := shortcut(s.lnk, exe, s.args, s.desc); err != nil {
			log.Printf("shortcut %s: %v", s.lnk, err)
		}
	}
}

// selfInstall: run from anywhere else (Downloads), copy into place, make the shortcuts and hand
// over to the installed copy. Returns true when the installed copy has taken over.
func selfInstall(args []string) bool {
	me, err := os.Executable()
	if err != nil || samePath(me, installedExe()) {
		return false
	}
	if err := os.MkdirAll(installDir(), 0o755); err != nil {
		log.Printf("install: %v", err)
		return false
	}
	quitRunning() // an older copy may be running: this one replaces it
	if err := copyFile(me, installedExe()); err != nil {
		log.Printf("install: %v (keeps running from %s)", err, me)
		return false
	}
	makeShortcuts()
	log.Printf("installed to %s", installedExe())
	if err := exec.Command(installedExe(), append(args, "--restart")...).Start(); err != nil {
		log.Printf("install: starting the installed copy: %v", err)
		return false
	}
	return true
}

func applyUpdate(newFile, then string) error {
	if err := swapIn(newFile, installedExe()); err != nil {
		return err
	}
	makeShortcuts()
	return exec.Command(installedExe(), "--restart", then).Start()
}

// uninstall: off the start-up list, shortcuts and settings gone; the folder is removed a few seconds
// after the helper has stopped (a running program can't delete itself).
func uninstall() {
	setAutostart(false)
	desktop, menu := shortcutPaths()
	os.Remove(desktop)
	os.RemoveAll(menu)
	os.RemoveAll(dataDir())
	c := exec.Command("cmd", "/c", "ping 127.0.0.1 -n 4 >nul & rmdir /s /q \""+installDir()+"\"")
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
	c.Start()
}
