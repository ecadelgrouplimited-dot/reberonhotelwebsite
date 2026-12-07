package main

import (
	"bytes"
	"strings"
	"testing"
)

func TestLedNumberAndLight(t *testing.T) {
	b := Frame("led8", Show{What: "change", Amount: "UGX 37,000", Currency: "UGX"})
	if !bytes.HasPrefix(b, []byte{esc, '@', 0x0c}) {
		t.Fatal("reset and clear first")
	}
	if !bytes.Contains(b, []byte{esc, 's', '4'}) {
		t.Fatal("Change light")
	}
	if !bytes.HasSuffix(b, []byte("\x1bQA37000\r")) {
		t.Fatalf("number: %q", b)
	}
}

func TestLedNeverCut(t *testing.T) {
	if !strings.Contains(string(Frame("led8", Show{What: "total", Amount: "123456789"})), "--------") {
		t.Fatal("dashes for 9 digits")
	}
	idle := Frame("led8", Show{What: "idle"})
	if !bytes.Contains(idle, []byte{esc, 's', '0'}) || !bytes.HasSuffix(idle, []byte("0\r")) {
		t.Fatalf("idle: %q", idle)
	}
}

func TestVfdTwoLines(t *testing.T) {
	b := string(Frame("vfd", Show{What: "total", Amount: "1250000", Currency: "UGX"}))
	if !strings.Contains(b, "\x1bQATOTAL\r") || !strings.Contains(b, "     UGX 1,250,000\r") {
		t.Fatalf("%q", b)
	}
	usd := string(Frame("vfd", Show{What: "collect", Amount: "12.50", Currency: "USD"}))
	if !strings.Contains(usd, "CASH") || !strings.Contains(usd, "USD 12.50") {
		t.Fatalf("%q", usd)
	}
}
