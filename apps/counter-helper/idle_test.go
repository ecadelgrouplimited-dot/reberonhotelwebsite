package main

import (
	"strings"
	"testing"
	"time"
)

var testFeed = MenuFeed{Hotel: "Reberon Hotel", Outlet: "Bar", Items: []MenuItem{
	{"Nile Special", "6000", "UGX"}, {"Passion juice", "5000", "UGX"}, {"Espresso", "7000", "UGX"},
	{"Jameson", "12000", "UGX"}, {"Club", "6000", "UGX"}, {"Water", "2000", "UGX"},
}}

func TestPlaylistOrder(t *testing.T) {
	p := playlist(testFeed, defaultIdle())
	if p[0].Title != "Welcome to Reberon Hotel" || p[0].Sub != "Bar" {
		t.Fatalf("welcome first: %+v", p[0])
	}
	if p[len(p)-1].Title != credit {
		t.Fatalf("credit last: %+v", p[len(p)-1])
	}
	items, msgs := 0, 0
	for _, s := range p[1 : len(p)-1] {
		if s.Sub != "" {
			items++
			if !strings.HasPrefix(s.Sub, "UGX ") {
				t.Fatalf("price: %q", s.Sub)
			}
		} else {
			msgs++
		}
	}
	if items != 6 || msgs < 2 {
		t.Fatalf("items %d msgs %d", items, msgs)
	}
}

func TestPlaylistWithoutMenu(t *testing.T) {
	p := playlist(MenuFeed{}, IdleCfg{Mode: "menu"})
	if len(p) != 2 || p[0].Title != "Welcome" || p[1].Title != credit {
		t.Fatalf("%+v", p)
	}
}

func TestSegText(t *testing.T) {
	if got := segText("Café & Bar · 1,900 m!"); got != "CAF BAR 1 900 M" {
		t.Fatalf("%q", got)
	}
}

func TestMarqueeScrollsEightAtATime(t *testing.T) {
	var a animator
	ic := IdleCfg{Mode: "menu", Letters: true}
	feed = MenuFeed{Hotel: "Reberon"}
	first := string(a.next(PoleCfg{Kind: "led8"}, ic, time.Now()))
	if !strings.HasPrefix(first, "\x1b@\x0c\x1bs0") {
		t.Fatalf("reset and labels off first: %q", first)
	}
	var seen []string
	for i := 0; i < 12; i++ {
		f := string(a.next(PoleCfg{Kind: "led8"}, ic, time.Now()))
		win := strings.TrimSuffix(strings.TrimPrefix(f, "\x1bQA"), "\r")
		if len(win) != 8 {
			t.Fatalf("window %q", win)
		}
		seen = append(seen, win)
	}
	if seen[6] != " WELCOME" || seen[7] != "WELCOME " {
		t.Fatalf("scrolls in from the right: %q", seen)
	}
}

func TestNumbersOnlyShowsTheClock(t *testing.T) {
	var a animator
	at := time.Date(2026, 12, 7, 13, 45, 2, 0, time.Local)
	f := string(a.next(PoleCfg{Kind: "led8"}, IdleCfg{Mode: "menu", Letters: false}, at))
	if !strings.HasSuffix(f, "\x1bQA13.45\r") {
		t.Fatalf("%q", f)
	}
	if f2 := string(a.next(PoleCfg{Kind: "led8"}, IdleCfg{Mode: "menu"}, at.Add(time.Second))); !strings.HasSuffix(f2, "\x1bQA1345\r") {
		t.Fatalf("blink: %q", f2)
	}
}

func TestVfdWrapsLongMessages(t *testing.T) {
	l1, l2 := wrap2("Thank you for choosing Reberon")
	if l1 != "Thank you for" || l2 != "choosing Reberon" {
		t.Fatalf("%q / %q", l1, l2)
	}
}
