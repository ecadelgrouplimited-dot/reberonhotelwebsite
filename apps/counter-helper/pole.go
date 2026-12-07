package main

import (
	"strings"
)

// Show is what the House's POS asks the display to show (amount in major units: "63000", "12.50").
type Show struct {
	What     string `json:"what"` // idle | total | collect | change | price
	Amount   string `json:"amount"`
	Currency string `json:"currency"`
}

const esc = 0x1b

// Frame builds the bytes for one update, in the CD5220 command family most built-in POS customer
// displays speak: ESC @ reset, 0x0C clear, ESC s n lights a label on LED price displays
// (1 Price, 2 Total, 3 Collect, 4 Change, 0 none), ESC Q A <text> CR writes the number (line 1),
// ESC Q B <text> CR line 2 on a 2x20 VFD. Same as The House Desktop (src-tauri/src/pole.rs).
func Frame(kind string, s Show) []byte {
	b := []byte{esc, '@', 0x0c}
	var digits strings.Builder
	for _, c := range s.Amount {
		if (c >= '0' && c <= '9') || c == '.' {
			digits.WriteRune(c)
		}
	}
	number := digits.String()
	if number == "" {
		number = "0"
	}
	if kind == "vfd" {
		label := map[string]string{"idle": "WELCOME", "collect": "CASH", "change": "CHANGE", "price": "PRICE"}[s.What]
		if label == "" {
			label = "TOTAL"
		}
		line2 := ""
		if s.What != "idle" {
			line2 = pretty(number, s.Currency)
			if len(line2) < 20 {
				line2 = strings.Repeat(" ", 20-len(line2)) + line2
			}
		}
		b = append(b, esc, 'Q', 'A')
		b = append(b, ascii20(label)...)
		b = append(b, 0x0d, esc, 'Q', 'B')
		b = append(b, ascii20(line2)...)
		b = append(b, 0x0d)
		return b
	}
	light := map[string]byte{"price": '1', "total": '2', "collect": '3', "change": '4'}[s.What]
	if light == 0 {
		light = '0'
	}
	b = append(b, esc, 's', light)
	// 8 digits at most. A longer amount shows dashes: a cut-off number would be a wrong number
	// in front of a guest.
	n := 0
	for _, c := range number {
		if c >= '0' && c <= '9' {
			n++
		}
	}
	if n > 8 {
		number = "--------"
	}
	b = append(b, esc, 'Q', 'A')
	b = append(b, number...)
	b = append(b, 0x0d)
	return b
}

func ascii20(s string) string {
	var out strings.Builder
	for _, c := range s {
		if c >= 0x20 && c < 0x7f && out.Len() < 20 {
			out.WriteRune(c)
		}
	}
	return out.String()
}

func pretty(number, currency string) string {
	intPart, frac, _ := strings.Cut(number, ".")
	var g []byte
	for i := 0; i < len(intPart); i++ {
		if i > 0 && (len(intPart)-i)%3 == 0 {
			g = append(g, ',')
		}
		g = append(g, intPart[i])
	}
	if frac == "" {
		return currency + " " + string(g)
	}
	return currency + " " + string(g) + "." + frac
}
