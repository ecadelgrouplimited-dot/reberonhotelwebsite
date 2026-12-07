//go:build !windows

package main

// Development stand-ins: the helper is for Windows terminals, but builds and runs here for tests.

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
)

type serialPort struct{ f *os.File }

func openSerial(name string, baud int) (*serialPort, error) {
	f, err := os.OpenFile(name, os.O_WRONLY, 0)
	if err != nil {
		return nil, err
	}
	return &serialPort{f}, nil
}
func (p *serialPort) Write(b []byte) error { _, err := p.f.Write(b); return err }
func (p *serialPort) Close()               { p.f.Close() }

type browser struct{ Name, Path string }

func listPorts() []string                         { return nil }
func findBrowsers() []browser                     { return nil }
func setAutostart(on bool) error                  { return errors.New("only on Windows") }
func openURL(cfg Config, url string, _ bool) error { return exec.Command("xdg-open", url).Start() }
func dataDir() string                             { return filepath.Join(os.TempDir(), "reberon-counter-helper") }

func installDir() string               { return filepath.Join(os.TempDir(), "reberon-counter-helper-app") }
func installedExe() string             { return filepath.Join(installDir(), "helper") }
func cleanupOld()                      {}
func selfInstall(args []string) bool   { return false }
func applyUpdate(newFile, then string) error { return errors.New("only on Windows") }
func uninstall()                       {}
