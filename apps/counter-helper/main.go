// Reberon Counter Helper: for POS terminals that can't run The House Desktop (Windows 7).
//
// It opens the House (the PWA) in the terminal's browser as an app window, starts with Windows,
// and drives the terminal's built-in LED/VFD customer display on its COM port with what the House's
// POS sends it (apps/admin/lib/counter-link.ts). It listens on this computer only and answers only
// the House's own address. Settings: http://127.0.0.1:17361 (Start menu shortcut or --settings).
package main

import (
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	version = "1.2.0"
	addr    = "127.0.0.1:17361"
	self    = "http://" + addr
)

//go:embed page.html
var page []byte

//go:embed winres/icon.ico
var icon []byte

type PoleCfg struct {
	Enabled bool   `json:"enabled"`
	Port    string `json:"port"`
	Baud    int    `json:"baud"`
	Kind    string `json:"kind"` // led8 | vfd
}

type Config struct {
	HouseURL    string  `json:"houseUrl"`
	Browser     string  `json:"browser"` // "" = the best one found
	AppWindow   bool    `json:"appWindow"`
	Kiosk       bool    `json:"kiosk"`
	OpenOnStart bool    `json:"openOnStart"`
	Autostart   bool    `json:"autostart"`
	Pole        PoleCfg `json:"pole"`
	Idle        IdleCfg `json:"idle"`
}

func defaults() Config {
	return Config{
		HouseURL: "https://reberonhotel.com:8443/pos", AppWindow: true, OpenOnStart: true, Autostart: true,
		Pole: PoleCfg{Enabled: true, Port: "COM3", Baud: 2400, Kind: "led8"}, // COM3: Reberon's tills
		Idle: defaultIdle(),
	}
}

var (
	mu       sync.Mutex
	cfg      Config
	port     *serialPort
	portKey  string
	lastErr  string
	lastShow = Show{What: "idle", Amount: "0"}
)

func cfgPath() string { return filepath.Join(dataDir(), "config.json") }

func loadConfig() (Config, bool) {
	c := defaults()
	b, err := os.ReadFile(cfgPath())
	if err != nil {
		return c, false
	}
	_ = json.Unmarshal(b, &c)
	return c, true
}

func saveConfig(c Config) error {
	if err := os.MkdirAll(dataDir(), 0o755); err != nil {
		return err
	}
	b, _ := json.MarshalIndent(c, "", "  ")
	return os.WriteFile(cfgPath(), b, 0o644)
}

func validate(c Config) error {
	u, err := url.Parse(c.HouseURL)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
		return errors.New("The House address must start with https://")
	}
	ok := false
	for _, b := range []int{1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200} {
		ok = ok || b == c.Pole.Baud
	}
	if !ok {
		return errors.New("That speed isn't one a customer display uses")
	}
	if c.Idle.Mode != "menu" && c.Idle.Mode != "clock" && c.Idle.Mode != "still" {
		return errors.New("Choose what the display does when no bill is open")
	}
	if c.Pole.Kind != "led8" && c.Pole.Kind != "vfd" {
		return errors.New("Choose the kind of display")
	}
	if c.Pole.Enabled && strings.TrimSpace(c.Pole.Port) == "" {
		return errors.New("Choose the COM port the customer display is on")
	}
	return nil
}

// send writes to the display, keeping the port open between updates (some displays blank when it
// is reopened). One retry with a fresh port if the write fails. Caller holds mu.
func send(pc PoleCfg, s Show) error { return sendRaw(pc, Frame(pc.Kind, s)) }

// sendRaw writes bytes as they are (the idle loop sends partial frames). Caller holds mu.
func sendRaw(pc PoleCfg, frame []byte) error {
	key := fmt.Sprintf("%s@%d", pc.Port, pc.Baud)
	for attempt := 0; attempt < 2; attempt++ {
		if port == nil || portKey != key {
			if port != nil {
				port.Close()
			}
			p, err := openSerial(pc.Port, pc.Baud)
			if err != nil {
				port = nil
				return err
			}
			port, portKey = p, key
		}
		if err := port.Write(frame); err != nil {
			port.Close()
			port = nil
			if attempt == 1 {
				return fmt.Errorf("%s stopped answering: %v", pc.Port, err)
			}
			continue
		}
		return nil
	}
	return nil
}

// portName tidies "com3 " to "COM3"; other names (a device path in development) stay as typed.
func portName(p string) string {
	p = strings.TrimSpace(p)
	if strings.HasPrefix(strings.ToUpper(p), "COM") {
		return strings.ToUpper(p)
	}
	return p
}

func houseOrigin(c Config) string {
	u, err := url.Parse(c.HouseURL)
	if err != nil {
		return ""
	}
	return u.Scheme + "://" + u.Host
}

// guard: only this computer's own pages (Host) and, for the display, only the House's origin.
// Pages of other websites can't drive the display or read or change the settings.
func guard(w http.ResponseWriter, r *http.Request, allowHouse bool) bool {
	host := strings.ToLower(r.Host)
	if host != addr && host != "localhost:17361" {
		http.Error(w, "forbidden", http.StatusForbidden)
		return false
	}
	origin := r.Header.Get("Origin")
	mu.Lock()
	house := houseOrigin(cfg)
	mu.Unlock()
	allowed := origin == "" || origin == self || origin == "http://localhost:17361" || (allowHouse && strings.EqualFold(origin, house))
	if !allowed {
		http.Error(w, "forbidden", http.StatusForbidden)
		return false
	}
	if origin != "" {
		w.Header().Set("Access-Control-Allow-Origin", origin)
		w.Header().Set("Vary", "Origin")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		// Chrome's check before an internet page talks to this computer.
		w.Header().Set("Access-Control-Allow-Private-Network", "true")
		w.Header().Set("Access-Control-Max-Age", "600")
	}
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return false
	}
	return true
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, code int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

func readJSON(r *http.Request, v any) error {
	b, err := io.ReadAll(io.LimitReader(r.Body, 64<<10))
	if err != nil {
		return err
	}
	return json.Unmarshal(b, v)
}

func status() map[string]any {
	mu.Lock()
	defer mu.Unlock()
	return map[string]any{"app": "reberon-counter-helper", "version": version, "pole": map[string]any{"enabled": cfg.Pole.Enabled, "port": cfg.Pole.Port, "kind": cfg.Pole.Kind, "ok": lastErr == "", "error": lastErr}, "showing": lastShow, "idle": map[string]any{"mode": cfg.Idle.Mode, "letters": cfg.Idle.Letters, "playing": idleOn, "menuItems": len(feed.Items), "outlet": feed.Outlet}}
}

func routes() *http.ServeMux {
	m := http.NewServeMux()
	m.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r, false) {
			return
		}
		if r.URL.Path != "/" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.Write(page)
	})
	m.HandleFunc("/v1/status", func(w http.ResponseWriter, r *http.Request) {
		if guard(w, r, true) {
			writeJSON(w, status())
		}
	})
	// From the House's POS: what to show. Quiet (200) when the display is switched off.
	m.HandleFunc("/v1/pole", func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r, true) {
			return
		}
		if r.Method != http.MethodPost {
			fail(w, 405, "POST")
			return
		}
		var s Show
		if err := readJSON(r, &s); err != nil {
			fail(w, 400, "bad show")
			return
		}
		mu.Lock()
		defer mu.Unlock()
		if s.What == "idle" && lastShow.What != "idle" {
			idleSince = time.Now()
		}
		lastShow = s
		if s.What == "idle" && idleOn {
			// Already playing the idle loop: nothing to change.
			writeJSON(w, map[string]bool{"ok": true})
			return
		}
		if !cfg.Pole.Enabled {
			writeJSON(w, map[string]bool{"ok": true})
			return
		}
		if err := send(cfg.Pole, s); err != nil {
			lastErr = err.Error()
			log.Printf("display: %v", err)
			fail(w, 502, lastErr)
			return
		}
		lastErr = ""
		writeJSON(w, map[string]bool{"ok": true})
	})
	// From the House's POS: this till's menu, for the loop shown while no bill is open.
	m.HandleFunc("/v1/idle", func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r, true) {
			return
		}
		if r.Method != http.MethodPost {
			fail(w, 405, "POST")
			return
		}
		var f MenuFeed
		if err := readJSON(r, &f); err != nil {
			fail(w, 400, "bad menu")
			return
		}
		if len(f.Items) > 300 {
			f.Items = f.Items[:300]
		}
		clip := func(s string, n int) string { s = strings.TrimSpace(s); if len(s) > n { return s[:n] }; return s }
		f.Hotel, f.Outlet = clip(f.Hotel, 60), clip(f.Outlet, 60)
		for i := range f.Items {
			f.Items[i].Name, f.Items[i].Price, f.Items[i].Currency = clip(f.Items[i].Name, 60), clip(f.Items[i].Price, 16), clip(f.Items[i].Currency, 3)
		}
		mu.Lock()
		feed = f
		anim.slides = nil
		mu.Unlock()
		saveFeed(f)
		writeJSON(w, map[string]any{"ok": true, "items": len(f.Items)})
	})
	m.HandleFunc("/v1/settings", func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r, false) {
			return
		}
		if r.Method == http.MethodGet {
			mu.Lock()
			c := cfg
			mu.Unlock()
			writeJSON(w, map[string]any{"config": c, "ports": listPorts(), "browsers": findBrowsers(), "version": version, "installedAt": installDir()})
			return
		}
		var c Config
		if err := readJSON(r, &c); err != nil {
			fail(w, 400, "bad settings")
			return
		}
		c.HouseURL = strings.TrimSpace(c.HouseURL)
		c.Pole.Port = portName(c.Pole.Port)
		var msgs []string
		for _, m := range c.Idle.Messages {
			if m = strings.TrimSpace(m); m != "" && len(msgs) < 30 {
				if len(m) > 80 {
					m = m[:80]
				}
				msgs = append(msgs, m)
			}
		}
		c.Idle.Messages = msgs
		if err := validate(c); err != nil {
			fail(w, 400, err.Error())
			return
		}
		if err := saveConfig(c); err != nil {
			fail(w, 500, err.Error())
			return
		}
		if err := setAutostart(c.Autostart); err != nil {
			log.Printf("autostart: %v", err)
		}
		mu.Lock()
		cfg = c
		anim.reset()
		if port != nil {
			port.Close()
			port = nil
		}
		lastErr = ""
		mu.Unlock()
		log.Printf("settings saved: %s, display %v on %s @%d (%s)", c.HouseURL, c.Pole.Enabled, c.Pole.Port, c.Pole.Baud, c.Pole.Kind)
		writeJSON(w, map[string]bool{"ok": true})
	})
	// Test a port and speed before saving: 8888.88 (LED) or a test line (VFD), or "0.00".
	m.HandleFunc("/v1/test", func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r, false) {
			return
		}
		var t struct {
			Pole    PoleCfg `json:"pole"`
			Clear   bool    `json:"clear"`
			Letters bool    `json:"letters"`
		}
		if err := readJSON(r, &t); err != nil || t.Pole.Port == "" {
			fail(w, 400, "Choose a port")
			return
		}
		t.Pole.Port = portName(t.Pole.Port)
		s := Show{What: "total", Amount: "8888.88", Currency: "UGX"}
		if t.Pole.Kind == "vfd" {
			s.Amount = "12345"
		}
		if t.Clear {
			s = Show{What: "idle", Amount: "0"}
		}
		frame := Frame(t.Pole.Kind, s)
		if t.Letters {
			// Does this number display know letters? HELLO shows plainly if it does.
			frame = append([]byte{esc, '@', 0x0c, esc, 's', '0', esc, 'Q', 'A'}, []byte("HELLO")...)
			frame = append(frame, 0x0d)
		}
		mu.Lock()
		idleSince = time.Now().Add(6 * time.Second) // hold the test on the display for a moment
		anim.reset()
		idleOn = false
		err := sendRaw(t.Pole, frame)
		mu.Unlock()
		if err != nil {
			fail(w, 502, err.Error())
			return
		}
		writeJSON(w, map[string]bool{"ok": true})
	})
	m.HandleFunc("/v1/open", func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r, false) {
			return
		}
		mu.Lock()
		c := cfg
		mu.Unlock()
		if err := openURL(c, c.HouseURL, c.AppWindow); err != nil {
			fail(w, 500, err.Error())
			return
		}
		writeJSON(w, map[string]bool{"ok": true})
	})
	m.HandleFunc("/favicon.ico", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/x-icon")
		w.Header().Set("Cache-Control", "max-age=86400")
		w.Write(icon)
	})
	// Updates: GET checks reberonhotel.com, POST downloads, checks and swaps in the new version.
	m.HandleFunc("/v1/update", func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r, false) {
			return
		}
		rel, err := latestRelease()
		if err != nil {
			fail(w, 502, err.Error())
			return
		}
		if r.Method == http.MethodGet {
			writeJSON(w, map[string]any{"current": version, "latest": rel.Version, "available": newer(rel.Version, version)})
			return
		}
		if !newer(rel.Version, version) {
			writeJSON(w, map[string]any{"ok": true, "current": version})
			return
		}
		if err := update(rel, "--settings"); err != nil {
			fail(w, 500, err.Error())
			return
		}
		writeJSON(w, map[string]any{"ok": true, "version": rel.Version})
		go func() { time.Sleep(300 * time.Millisecond); os.Exit(0) }()
	})
	m.HandleFunc("/v1/uninstall", func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r, false) || r.Method != http.MethodPost {
			return
		}
		log.Printf("uninstalling")
		uninstall()
		writeJSON(w, map[string]bool{"ok": true})
		go func() { time.Sleep(300 * time.Millisecond); os.Exit(0) }()
	})
	m.HandleFunc("/v1/quit", func(w http.ResponseWriter, r *http.Request) {
		if !guard(w, r, false) || r.Method != http.MethodPost {
			return
		}
		writeJSON(w, map[string]bool{"ok": true})
		go func() { time.Sleep(300 * time.Millisecond); os.Exit(0) }()
	})
	return m
}

// update downloads a release, checks it and swaps it in; the new copy starts with `then`.
func update(rel release, then string) error {
	log.Printf("updating %s -> %s", version, rel.Version)
	f, err := download(rel, installDir())
	if err != nil {
		return err
	}
	if err := applyUpdate(f, then); err != nil {
		return fmt.Errorf("couldn't put the new version in place: %v", err)
	}
	return nil
}

// listen takes the helper's address; after an install or update the old copy may still be letting go.
func listen(wait bool) (net.Listener, error) {
	for i := 0; ; i++ {
		ln, err := net.Listen("tcp", addr)
		if err == nil || !wait || i >= 40 {
			return ln, err
		}
		time.Sleep(250 * time.Millisecond)
	}
}

// quitRunning asks a helper that is already running (an older copy) to stop, so a new one can take over.
func quitRunning() {
	req, _ := http.NewRequest(http.MethodPost, self+"/v1/quit", nil)
	req.Header.Set("Origin", self)
	if res, err := (&http.Client{Timeout: 2 * time.Second}).Do(req); err == nil {
		res.Body.Close()
		time.Sleep(600 * time.Millisecond)
	}
}

func setupLog() {
	_ = os.MkdirAll(dataDir(), 0o755)
	p := filepath.Join(dataDir(), "helper.log")
	if st, err := os.Stat(p); err == nil && st.Size() > 1<<20 {
		_ = os.Rename(p, p+".old")
	}
	if f, err := os.OpenFile(p, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644); err == nil {
		log.SetOutput(f)
	}
}

func main() {
	setupLog()
	startup, settings, restart := false, false, false
	var pass []string
	for _, a := range os.Args[1:] {
		startup = startup || a == "--startup"
		settings = settings || a == "--settings"
		restart = restart || a == "--restart"
		if a != "--restart" {
			pass = append(pass, a)
		}
	}
	cleanupOld()
	// First run from Downloads: put it in place with its shortcuts, and let that copy carry on.
	if !restart && selfInstall(pass) {
		return
	}
	c, existed := loadConfig()
	cfg = c

	ln, err := listen(restart)
	if err != nil {
		// Already running: just open what was asked for.
		if settings || !existed {
			_ = openURL(c, self, false)
		} else if !startup {
			_ = openURL(c, c.HouseURL, c.AppWindow)
		}
		return
	}
	log.Printf("Reberon Counter Helper %s on %s", version, addr)
	loadFeed()
	go idleLoop()
	// At Windows start-up nobody is mid-sale: take a published update before opening the House.
	if startup {
		if rel, err := latestRelease(); err == nil && newer(rel.Version, version) {
			ln.Close()
			if err := update(rel, "--startup"); err == nil {
				return
			} else {
				log.Printf("update: %v", err)
			}
			if ln, err = listen(true); err != nil {
				log.Fatal(err)
			}
		}
	}
	if !existed {
		_ = saveConfig(c)
	}
	if c.Autostart {
		if err := setAutostart(true); err != nil {
			log.Printf("autostart: %v", err)
		}
	}
	if c.Pole.Enabled {
		mu.Lock()
		if err := send(c.Pole, Show{What: "idle", Amount: "0"}); err != nil {
			lastErr = err.Error()
			log.Printf("display: %v", err)
		}
		mu.Unlock()
	}
	go func() {
		time.Sleep(400 * time.Millisecond)
		switch {
		case settings || !existed:
			_ = openURL(c, self, false) // first run: choose the port and test it
		case c.OpenOnStart:
			_ = openURL(c, c.HouseURL, c.AppWindow)
		}
	}()
	srv := &http.Server{Handler: routes(), ReadHeaderTimeout: 5 * time.Second}
	log.Fatal(srv.Serve(ln))
}
