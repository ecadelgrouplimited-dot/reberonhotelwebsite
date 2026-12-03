//! A small ESC/POS writer. Every command the SBB's first till sent is here, plus
//! native QR codes (GS ( k) for fiscal receipts.

use serde::{Deserialize, Serialize};

use super::raster::Raster;

const ESC: u8 = 0x1b;
const GS: u8 = 0x1d;
const LF: u8 = 0x0a;

/// Paper width decides characters per line in Font A.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Paper {
    /// 58 mm: 32 columns. SBB's default, and safe on 80 mm too.
    #[default]
    Mm58,
    /// 80 mm: 48 columns.
    Mm80,
}

impl Paper {
    pub fn columns(self) -> usize {
        match self {
            Paper::Mm58 => 32,
            Paper::Mm80 => 48,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Align {
    Left,
    Center,
    Right,
}

/// Builds one print job. Text is folded to printable ASCII on the way in:
/// thermal printers read a single-byte code page, not UTF-8, and a stray ESC
/// in a customer name must never reach the printer as a command.
pub struct Writer {
    buf: Vec<u8>,
    paper: Paper,
    double: bool,
}

impl Writer {
    pub fn new(paper: Paper) -> Self {
        let mut w = Writer { buf: Vec::with_capacity(1024), paper, double: false };
        w.raw(&[ESC, b'@']); // initialise
        w
    }

    /// Columns available at the current text size.
    pub fn columns(&self) -> usize {
        if self.double {
            self.paper.columns() / 2
        } else {
            self.paper.columns()
        }
    }

    pub fn raw(&mut self, bytes: &[u8]) -> &mut Self {
        self.buf.extend_from_slice(bytes);
        self
    }

    pub fn align(&mut self, a: Align) -> &mut Self {
        let n = match a {
            Align::Left => 0,
            Align::Center => 1,
            Align::Right => 2,
        };
        self.raw(&[ESC, b'a', n])
    }

    pub fn bold(&mut self, on: bool) -> &mut Self {
        self.raw(&[ESC, b'E', on as u8])
    }

    /// Double width and height.
    pub fn double(&mut self, on: bool) -> &mut Self {
        self.double = on;
        self.raw(&[GS, b'!', if on { 0x11 } else { 0x00 }])
    }

    /// Text, word-wrapped to the line width. Nothing is lost: a shop's long
    /// footer prints in full. (`row` is the one that cuts, so amounts align.)
    pub fn line(&mut self, text: &str) -> &mut Self {
        let cols = self.columns();
        for l in wrap(&fold(text), cols) {
            self.buf.extend_from_slice(l.as_bytes());
            self.buf.push(LF);
        }
        self
    }

    pub fn blank(&mut self) -> &mut Self {
        self.buf.push(LF);
        self
    }

    /// A full-width hairline of dashes.
    pub fn rule(&mut self) -> &mut Self {
        let dashes = "-".repeat(self.columns());
        self.line(&dashes)
    }

    /// `left ......... right` on one line. The right side (an amount) always
    /// survives whole, and the left is cut to make room. SBB's first till cut the name
    /// first and then appended the amount, which wrapped long names.
    /// Left text and a right-aligned amount. A long left side wraps onto the lines below (never
    /// cut off), the amount staying whole on the first line (ADR-064).
    pub fn row(&mut self, left: &str, right: &str) -> &mut Self {
        let cols = self.columns();
        let right = truncate(&fold(right), cols);
        let room = cols.saturating_sub(right.len() + 1).max(1);
        let lines = wrap(&fold(left), room);
        let first = lines.first().cloned().unwrap_or_default();
        let pad = cols.saturating_sub(first.len() + right.len()).max(1);
        let text = format!("{first}{}{right}", " ".repeat(pad));
        self.buf.extend_from_slice(text.as_bytes());
        self.buf.push(LF);
        for more in lines.iter().skip(1) {
            self.buf.extend_from_slice(more.as_bytes());
            self.buf.push(LF);
        }
        self
    }

    /// Native QR (GS ( k, model 2, error level M). `module` is the dot size
    /// 1–16. Data over the printer's limit is skipped rather than truncated:
    /// a half QR that scans to the wrong URL is worse than none.
    pub fn qr(&mut self, data: &str, module: u8) -> &mut Self {
        let bytes = fold(data).into_bytes();
        // Store-data length is pL pH and covers the data plus 3 header bytes.
        if bytes.is_empty() || bytes.len() + 3 > u16::MAX as usize || bytes.len() > 7089 {
            return self;
        }
        let module = module.clamp(1, 16);
        self.raw(&[GS, b'(', b'k', 4, 0, 49, 65, 50, 0]); // model 2
        self.raw(&[GS, b'(', b'k', 3, 0, 49, 67, module]); // module size
        self.raw(&[GS, b'(', b'k', 3, 0, 49, 69, 49]); // error correction M
        let len = (bytes.len() + 3) as u16;
        self.raw(&[GS, b'(', b'k', (len & 0xff) as u8, (len >> 8) as u8, 49, 80, 48]);
        self.raw(&bytes);
        self.raw(&[GS, b'(', b'k', 3, 0, 49, 81, 48]) // print
    }

    /// A monochrome image (GS v 0).
    pub fn image(&mut self, img: &Raster) -> &mut Self {
        let x = img.row_bytes() as u16;
        let y = img.height() as u16;
        self.raw(&[GS, b'v', b'0', 0, (x & 0xff) as u8, (x >> 8) as u8, (y & 0xff) as u8, (y >> 8) as u8]);
        self.raw(img.bits())
    }

    /// Two pulses, one per drawer pin. Wiring varies by printer, and sending
    /// both is harmless.
    pub fn drawer_kick(&mut self) -> &mut Self {
        self.raw(&drawer_kick())
    }

    /// Feed and partial cut.
    pub fn cut(&mut self) -> &mut Self {
        self.raw(&[GS, b'V', 0x42, 0x00])
    }

    pub fn finish(self) -> Vec<u8> {
        self.buf
    }
}

/// The drawer pulse on its own, which opens the drawer without printing.
pub fn drawer_kick() -> [u8; 10] {
    [ESC, b'p', 0x00, 0x19, 0xfa, ESC, b'p', 0x01, 0x19, 0xfa]
}

/// Folds text to printable ASCII. Common accented letters lose their accent,
/// typographic punctuation becomes its plain form, control characters are
/// dropped, and anything else becomes `?`.
pub fn fold(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        match ch {
            ' '..='~' => out.push(ch),
            '\t' => out.push(' '),
            c if c.is_control() => {}
            'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' => out.push('a'),
            'À' | 'Á' | 'Â' | 'Ã' | 'Ä' | 'Å' => out.push('A'),
            'è' | 'é' | 'ê' | 'ë' => out.push('e'),
            'È' | 'É' | 'Ê' | 'Ë' => out.push('E'),
            'ì' | 'í' | 'î' | 'ï' => out.push('i'),
            'Ì' | 'Í' | 'Î' | 'Ï' => out.push('I'),
            'ò' | 'ó' | 'ô' | 'õ' | 'ö' => out.push('o'),
            'Ò' | 'Ó' | 'Ô' | 'Õ' | 'Ö' => out.push('O'),
            'ù' | 'ú' | 'û' | 'ü' => out.push('u'),
            'Ù' | 'Ú' | 'Û' | 'Ü' => out.push('U'),
            'ç' => out.push('c'),
            'Ç' => out.push('C'),
            'ñ' => out.push('n'),
            'Ñ' => out.push('N'),
            'ß' => out.push_str("ss"),
            '×' => out.push('x'),
            '‘' | '’' | '´' => out.push('\''),
            '“' | '”' => out.push('"'),
            '–' | '—' | '−' => out.push('-'),
            '…' => out.push_str("..."),
            '•' | '·' => out.push('*'),
            '\u{a0}' | '\u{2009}' | '\u{202f}' => out.push(' '),
            '€' => out.push_str("EUR"),
            '£' => out.push_str("GBP"),
            _ => out.push('?'),
        }
    }
    out
}

/// Greedy word wrap of folded ASCII. A word longer than the line is split.
/// Empty text still gives one (blank) line.
fn wrap(s: &str, cols: usize) -> Vec<String> {
    let cols = cols.max(1);
    // Text that fits prints exactly as given, deliberate spacing included.
    if s.len() <= cols {
        return vec![s.to_string()];
    }
    let mut lines = Vec::new();
    let mut cur = String::new();
    for word in s.split(' ').filter(|w| !w.is_empty()) {
        let mut word = word;
        while word.len() > cols {
            if !cur.is_empty() {
                lines.push(std::mem::take(&mut cur));
            }
            lines.push(word[..cols].to_string());
            word = &word[cols..];
        }
        if word.is_empty() {
            continue;
        }
        if !cur.is_empty() && cur.len() + 1 + word.len() > cols {
            lines.push(std::mem::take(&mut cur));
        }
        if !cur.is_empty() {
            cur.push(' ');
        }
        cur.push_str(word);
    }
    if !cur.is_empty() || lines.is_empty() {
        lines.push(cur);
    }
    lines
}

/// Cut ASCII text to `max` characters. Input is already folded, so a byte
/// is a character.
fn truncate(s: &str, max: usize) -> String {
    if s.len() <= max {
        s.to_string()
    } else {
        s[..max].to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text_lines(bytes: &[u8]) -> Vec<String> {
        // Strip ESC/GS command triples well enough for layout assertions:
        // keep only printable ASCII and newlines.
        String::from_utf8_lossy(bytes)
            .split('\n')
            .map(|l| l.chars().filter(|c| (' '..='~').contains(c)).collect())
            .collect()
    }

    #[test]
    fn starts_with_init_and_cut_is_exact() {
        let mut w = Writer::new(Paper::Mm58);
        w.cut();
        assert_eq!(w.finish(), vec![ESC, b'@', GS, b'V', 0x42, 0x00]);
    }

    #[test]
    fn drawer_kick_bytes() {
        assert_eq!(drawer_kick(), [0x1b, 0x70, 0, 0x19, 0xfa, 0x1b, 0x70, 1, 0x19, 0xfa]);
    }

    #[test]
    fn row_keeps_the_amount_whole_and_fills_the_line_exactly() {
        let mut w = Writer::new(Paper::Mm58);
        w.row("2x Bell Lager 500ml with a very long description", "9,000");
        let bytes = w.finish();
        // The first line (after ESC @): exactly the width, ending with the whole amount; the rest
        // of the description follows on the next line instead of being cut.
        let first = bytes[2..].split(|b| *b == LF).next().unwrap();
        assert_eq!(first.len(), 32);
        assert!(first.ends_with(b" 9,000"));
        assert!(String::from_utf8_lossy(&bytes).contains("description"));
    }

    #[test]
    fn a_long_name_wraps_instead_of_being_cut() {
        let mut w = Writer::new(Paper::Mm58);
        w.row("1x Kapchorwa Smoked Beef Stew Set Lunch", "UGX 45,000");
        let text = String::from_utf8_lossy(&w.finish()).to_string();
        assert!(text.contains("UGX 45,000"));
        assert!(text.contains("Lunch"), "the end of the name is printed: {text:?}");
        for line in text.trim_start_matches("\u{1b}@").lines() {
            assert!(line.len() <= 32, "line too long: {line:?}");
        }
    }

    #[test]
    fn row_widens_on_80mm() {
        let mut w = Writer::new(Paper::Mm80);
        w.row("TOTAL", "36,000");
        let bytes = w.finish();
        assert_eq!(bytes.len() - 3, 48);
    }

    #[test]
    fn double_size_halves_the_columns() {
        let mut w = Writer::new(Paper::Mm58);
        w.double(true);
        assert_eq!(w.columns(), 16);
        w.line("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
        let lines = text_lines(&w.finish());
        assert!(lines.iter().any(|l| l.ends_with("ABCDEFGHIJKLMNOP")));
        assert!(lines.iter().any(|l| l == "QRSTUVWXYZ"));
    }

    #[test]
    fn long_text_wraps_at_words_and_loses_nothing() {
        assert_eq!(
            wrap("Thank you for shopping with us, please come again!", 32),
            vec!["Thank you for shopping with us,", "please come again!"]
        );
        assert_eq!(wrap("", 32), vec![""]);
        assert_eq!(wrap("FDN:  1", 32), vec!["FDN:  1"], "fitting text keeps its spacing");
        assert_eq!(wrap("   > no onion", 32), vec!["   > no onion"]);
        assert_eq!(wrap("abcdefgh xy", 4), vec!["abcd", "efgh", "xy"]);
    }

    #[test]
    fn control_characters_never_reach_the_printer() {
        let mut w = Writer::new(Paper::Mm58);
        w.line("Evil\u{1b}p\u{0}\u{19}name\u{1d}V");
        let bytes = w.finish();
        assert_eq!(bytes.iter().filter(|b| **b == ESC).count(), 1, "only the init ESC");
        assert!(!bytes.contains(&GS));
    }

    #[test]
    fn fold_handles_accents_and_punctuation() {
        assert_eq!(fold("Café — 2×“Mocha” …"), "Cafe - 2x\"Mocha\" ...");
        assert_eq!(fold("日本"), "??");
    }

    #[test]
    fn qr_header_lengths_are_correct() {
        let mut w = Writer::new(Paper::Mm58);
        w.qr("https://efris.ura.go.ug/x?y=1", 6);
        let b = w.finish();
        let store = b.windows(3).position(|s| s == [49, 80, 48]).expect("store command");
        let (pl, ph) = (b[store - 2] as usize, b[store - 1] as usize);
        assert_eq!(pl + (ph << 8), "https://efris.ura.go.ug/x?y=1".len() + 3);
        assert!(b.ends_with(&[GS, b'(', b'k', 3, 0, 49, 81, 48]));
    }

    #[test]
    fn empty_qr_writes_nothing() {
        let mut w = Writer::new(Paper::Mm58);
        w.qr("", 6);
        assert_eq!(w.finish(), vec![ESC, b'@']);
    }
}
