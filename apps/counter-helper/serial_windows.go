//go:build windows

package main

import (
	"fmt"
	"syscall"
	"unsafe"
)

// The COM port through kernel32 directly (present on every Windows since XP): no drivers or
// libraries to install on the terminal.

var (
	kernel32            = syscall.NewLazyDLL("kernel32.dll")
	procGetCommState    = kernel32.NewProc("GetCommState")
	procSetCommState    = kernel32.NewProc("SetCommState")
	procSetCommTimeouts = kernel32.NewProc("SetCommTimeouts")
)

// DCB as Windows lays it out (28 bytes).
type dcb struct {
	DCBlength  uint32
	BaudRate   uint32
	Flags      uint32
	wReserved  uint16
	XonLim     uint16
	XoffLim    uint16
	ByteSize   byte
	Parity     byte
	StopBits   byte
	XonChar    byte
	XoffChar   byte
	ErrorChar  byte
	EofChar    byte
	EvtChar    byte
	wReserved1 uint16
}

type commTimeouts struct {
	ReadIntervalTimeout         uint32
	ReadTotalTimeoutMultiplier  uint32
	ReadTotalTimeoutConstant    uint32
	WriteTotalTimeoutMultiplier uint32
	WriteTotalTimeoutConstant   uint32
}

type serialPort struct{ h syscall.Handle }

func openSerial(name string, baud int) (*serialPort, error) {
	// \\.\COM10 and above only open with the device prefix; it works for COM1–9 too.
	path, err := syscall.UTF16PtrFromString(`\\.\` + name)
	if err != nil {
		return nil, err
	}
	h, err := syscall.CreateFile(path, syscall.GENERIC_READ|syscall.GENERIC_WRITE, 0, nil, syscall.OPEN_EXISTING, 0, 0)
	if err != nil {
		return nil, fmt.Errorf("%s couldn't be opened (%v). Is another program using it?", name, err)
	}
	var d dcb
	d.DCBlength = uint32(unsafe.Sizeof(d))
	if r, _, e := procGetCommState.Call(uintptr(h), uintptr(unsafe.Pointer(&d))); r == 0 {
		syscall.CloseHandle(h)
		return nil, fmt.Errorf("%s: reading its settings failed: %v", name, e)
	}
	d.BaudRate = uint32(baud)
	d.ByteSize = 8
	d.Parity = 0   // none
	d.StopBits = 0 // one
	// fBinary | fDtrControl=ENABLE | fRtsControl=ENABLE: some displays only listen with DTR/RTS up.
	d.Flags = 1 | 1<<4 | 1<<12
	if r, _, e := procSetCommState.Call(uintptr(h), uintptr(unsafe.Pointer(&d))); r == 0 {
		syscall.CloseHandle(h)
		return nil, fmt.Errorf("%s: setting %d baud failed: %v", name, baud, e)
	}
	t := commTimeouts{WriteTotalTimeoutMultiplier: 10, WriteTotalTimeoutConstant: 800}
	procSetCommTimeouts.Call(uintptr(h), uintptr(unsafe.Pointer(&t)))
	return &serialPort{h: h}, nil
}

func (p *serialPort) Write(b []byte) error {
	var done uint32
	if err := syscall.WriteFile(p.h, b, &done, nil); err != nil {
		return err
	}
	if int(done) != len(b) {
		return fmt.Errorf("only %d of %d bytes went out", done, len(b))
	}
	return nil
}

func (p *serialPort) Close() { syscall.CloseHandle(p.h) }
