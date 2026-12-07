package main

// When no bill is open the display isn't left on a dead "0.00": it plays a loop — a welcome, items
// from this till's own menu in a random order (sent by the House's POS), the till's sweet messages
// and a credit to Ecadel Group Limited — or, on a display that can only show numbers, the time.
// The moment the POS puts something on the bill (any show that isn't "idle"), the loop stops.

import (
	"encoding/json"
	"math/rand"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode"
)

// IdleCfg: what the display does when no bill is open (per till, in the settings page).
type IdleCfg struct {
	Mode     string   `json:"mode"`     // menu | clock | still
	Letters  bool     `json:"letters"`  // a number (LED) display that can also show letters
	Messages []string `json:"messages"` // the till's sweet messages, one per line
}

func defaultIdle() IdleCfg {
	return IdleCfg{Mode: "menu", Messages: []string{
		"Thank you for choosing Reberon",
		"Made with love in Kapchorwa",
		"Fresh from Mount Elgon",
		"You are always welcome here",
		"Have a lovely day",
	}}
}

const credit = "Powered by Ecadel Group Limited"

// MenuFeed is what the House's POS sends: this till's name and what it sells.
type MenuFeed struct {
	Hotel  string     `json:"hotel"`
	Outlet string     `json:"outlet"`
	Items  []MenuItem `json:"items"`
}

type MenuItem struct {
	Name     string `json:"name"`
	Price    string `json:"price"` // major units: "25000", "12.50"
	Currency string `json:"currency"`
}

var (
	feed      MenuFeed
	idleSince = time.Now()
	idleOn    bool // the loop owns the display right now
)

const idleDelay = 4 * time.Second // after a bill clears (the change shows first, from the House)

func feedPath() string { return filepath.Join(dataDir(), "menu.json") }

func loadFeed() {
	if b, err := os.ReadFile(feedPath()); err == nil {
		_ = json.Unmarshal(b, &feed)
	}
}

func saveFeed(f MenuFeed) {
	if b, err := json.Marshal(f); err == nil {
		_ = os.WriteFile(feedPath(), b, 0o644)
	}
}

// One thing to show: a title (scrolls) and, on a two-line display, a second line.
type slide struct{ Title, Sub string }

// playlist: welcome, then the menu at random with a sweet message every few items, then the credit.
func playlist(f MenuFeed, ic IdleCfg) []slide {
	welcome := "Welcome"
	if f.Hotel != "" {
		welcome = "Welcome to " + f.Hotel
	}
	out := []slide{{welcome, f.Outlet}}
	items := append([]MenuItem(nil), f.Items...)
	rand.Shuffle(len(items), func(i, j int) { items[i], items[j] = items[j], items[i] })
	if len(items) > 8 {
		items = items[:8]
	}
	msgs := append([]string(nil), ic.Messages...)
	rand.Shuffle(len(msgs), func(i, j int) { msgs[i], msgs[j] = msgs[j], msgs[i] })
	for i, it := range items {
		sub := ""
		if it.Price != "" {
			sub = pretty(it.Price, it.Currency)
		}
		out = append(out, slide{it.Name, sub})
		if (i+1)%3 == 0 && len(msgs) > 0 {
			out = append(out, slide{msgs[0], ""})
			msgs = msgs[1:]
		}
	}
	if len(msgs) > 0 {
		out = append(out, slide{msgs[0], ""})
	}
	return append(out, slide{credit, ""})
}

// segText: what a 7-segment display can try to show — capitals, digits, spaces and dashes.
func segText(s string) string {
	var b strings.Builder
	for _, r := range strings.ToUpper(s) {
		switch {
		case r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '-':
			b.WriteRune(r)
		case unicode.IsSpace(r), r == '·', r == ',', r == '.', r == '&', r == '/':
			b.WriteRune(' ')
		}
	}
	return strings.Join(strings.Fields(b.String()), " ")
}

// The animator: one step per tick; returns the bytes to send (nil = nothing changed).
type animator struct {
	slides  []slide
	slide   int
	pos     int
	hold    int
	last    string
	started bool
}

const tick = 320 * time.Millisecond

func (a *animator) reset() { *a = animator{} }

func (a *animator) next(pc PoleCfg, ic IdleCfg, now time.Time) []byte {
	var b []byte
	if !a.started {
		// Labels off and a clean slate, once, when the loop takes over.
		b = append(b, esc, '@', 0x0c, esc, 's', '0')
		a.started = true
	}
	var frame []byte
	if pc.Kind == "vfd" {
		frame = a.vfd(ic)
	} else if ic.Mode == "menu" && ic.Letters {
		frame = a.marquee(ic)
	} else {
		frame = clockFrame(now)
	}
	if frame == nil || string(frame) == a.last {
		if len(b) > 0 {
			return b
		}
		return nil
	}
	a.last = string(frame)
	return append(b, frame...)
}

func (a *animator) ensure(ic IdleCfg) {
	if len(a.slides) == 0 || a.slide >= len(a.slides) {
		a.slides = playlist(feed, ic)
		a.slide, a.pos, a.hold = 0, 0, 0
	}
}

// LED with letters: each slide scrolls through the 8 digits, right to left.
func (a *animator) marquee(ic IdleCfg) []byte {
	a.ensure(ic)
	s := a.slides[a.slide]
	text := segText(s.Title)
	if s.Sub != "" {
		text += "  " + segText(s.Sub)
	}
	pad := strings.Repeat(" ", 8)
	run := pad + text + pad
	if a.pos+8 > len(run) {
		a.slide++
		a.pos = 0
		return a.marquee(ic)
	}
	win := run[a.pos : a.pos+8]
	a.pos++
	return append(append([]byte{esc, 'Q', 'A'}, win...), 0x0d)
}

// Two-line display: title on line 1 (scrolling when longer than 20), price or more words on line 2.
func (a *animator) vfd(ic IdleCfg) []byte {
	if ic.Mode == "still" {
		return nil
	}
	if ic.Mode == "clock" {
		return vfdLines("", strings.Repeat(" ", 15)+time.Now().Format("15:04"))
	}
	a.ensure(ic)
	s := a.slides[a.slide]
	l1, l2 := ascii20(s.Title), ascii20(s.Sub)
	if s.Sub == "" && len(s.Title) > 20 {
		l1, l2 = wrap2(s.Title)
	}
	l2 = strings.Repeat(" ", 20-len(l2)) + l2
	// ~4 seconds a slide
	a.hold++
	if a.hold > int(4*time.Second/tick) {
		a.hold = 0
		a.slide++
	}
	return vfdLines(centre(l1), l2)
}

func vfdLines(l1, l2 string) []byte {
	b := []byte{esc, 'Q', 'A'}
	b = append(b, ascii20(l1)...)
	b = append(b, 0x0d, esc, 'Q', 'B')
	b = append(b, ascii20(l2)...)
	return append(b, 0x0d)
}

func centre(s string) string {
	if len(s) >= 20 {
		return s
	}
	return strings.Repeat(" ", (20-len(s))/2) + s
}

// wrap2 splits a long message over the two lines at a space.
func wrap2(s string) (string, string) {
	words := strings.Fields(s)
	var l1, l2 string
	for _, w := range words {
		if l2 == "" && (l1 == "" || len(l1)+1+len(w) <= 20) {
			l1 = strings.TrimSpace(l1 + " " + w)
		} else {
			l2 = strings.TrimSpace(l2 + " " + w)
		}
	}
	return ascii20(l1), ascii20(l2)
}

// The time on a number-only display: 13.45, the point blinking every second.
func clockFrame(now time.Time) []byte {
	t := now.Format("1504")
	if now.Second()%2 == 0 {
		t = t[:2] + "." + t[2:]
	}
	return append(append([]byte{esc, 'Q', 'A'}, t...), 0x0d)
}

var anim animator

// idleLoop runs for the life of the helper.
func idleLoop() {
	for range time.Tick(tick) {
		mu.Lock()
		pc, ic := cfg.Pole, cfg.Idle
		quiet := !pc.Enabled || ic.Mode == "still" || lastShow.What != "idle" || time.Since(idleSince) < idleDelay
		if quiet {
			if idleOn {
				anim.reset()
				idleOn = false
			}
			mu.Unlock()
			continue
		}
		idleOn = true
		if b := anim.next(pc, ic, time.Now()); b != nil {
			if err := sendRaw(pc, b); err != nil {
				lastErr = err.Error()
			}
		}
		mu.Unlock()
	}
}
