//! The customer pole display built into many POS terminals: a red 8-digit LED price display
//! ("LED8") or a 2×20 VFD, on a serial (COM) port. Both speak the CD5220 command family:
//! `ESC @` reset, `0x0C` clear, `ESC Q A <text> CR` (line 1 / the number), `ESC Q B <text> CR`
//! (line 2), and on LED price displays `ESC s n` lights a label: 1 Price, 2 Total, 3 Collect,
//! 4 Change, 0 none. Settings are per computer (`pole.json`); the House's POS drives it through
//! the customer-display relay (src/display/relay.ts).

use std::io::Write;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::state::AppState;

const ESC: u8 = 0x1b;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PoleSettings {
    pub enabled: bool,
    /// COM3 on Windows, /dev/ttyS1 or /dev/ttyUSB0 on Linux.
    pub port: String,
    pub baud: u32,
    /// "led8" — numeric LED price display; "vfd" — 2-line text display.
    pub kind: String,
}

impl Default for PoleSettings {
    fn default() -> Self {
        PoleSettings { enabled: false, port: if cfg!(windows) { "COM2".into() } else { "/dev/ttyS1".into() }, baud: 2400, kind: "led8".into() }
    }
}

fn path(st: &AppState) -> std::path::PathBuf {
    st.dir.join("pole.json")
}

pub fn load(st: &AppState) -> PoleSettings {
    std::fs::read_to_string(path(st)).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

/// What to show, from the POS (amount already in major units: "63000", "12.50").
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PoleShow {
    /// "idle" | "total" | "collect" | "change" | "price"
    pub what: String,
    pub amount: String,
    pub currency: String,
}

/// Bytes for one update. Pure, so it's tested without a device.
pub fn frame(kind: &str, s: &PoleShow) -> Vec<u8> {
    let mut b = vec![ESC, b'@', 0x0c];
    let digits: String = s.amount.chars().filter(|c| c.is_ascii_digit() || *c == '.').collect();
    let number = if digits.is_empty() { "0".to_string() } else { digits };
    if kind == "vfd" {
        let label = match s.what.as_str() {
            "idle" => "WELCOME",
            "collect" => "CASH",
            "change" => "CHANGE",
            "price" => "PRICE",
            _ => "TOTAL",
        };
        let pretty = pretty_amount(&number, &s.currency);
        let line2 = if s.what == "idle" { String::new() } else { format!("{pretty:>20}") };
        b.extend_from_slice(&[ESC, b'Q', b'A']);
        b.extend_from_slice(ascii20(label).as_bytes());
        b.push(0x0d);
        b.extend_from_slice(&[ESC, b'Q', b'B']);
        b.extend_from_slice(ascii20(&line2).as_bytes());
        b.push(0x0d);
    } else {
        let light = match s.what.as_str() {
            "price" => b'1',
            "total" => b'2',
            "collect" => b'3',
            "change" => b'4',
            _ => b'0',
        };
        b.extend_from_slice(&[ESC, b's', light]);
        // 8 digits at most (plus the point). A longer amount shows dashes — a cut-off number
        // would be a wrong number in front of a guest.
        let n = if number.chars().filter(|c| c.is_ascii_digit()).count() > 8 { "--------".to_string() } else { number };
        b.extend_from_slice(&[ESC, b'Q', b'A']);
        b.extend_from_slice(n.as_bytes());
        b.push(0x0d);
    }
    b
}

fn ascii20(s: &str) -> String {
    s.chars().filter(|c| c.is_ascii() && !c.is_ascii_control()).take(20).collect()
}

fn pretty_amount(number: &str, currency: &str) -> String {
    let (int, frac) = number.split_once('.').unwrap_or((number, ""));
    let mut grouped = String::new();
    for (i, ch) in int.chars().rev().enumerate() {
        if i > 0 && i % 3 == 0 {
            grouped.insert(0, ',');
        }
        grouped.insert(0, ch);
    }
    if frac.is_empty() { format!("{currency} {grouped}") } else { format!("{currency} {grouped}.{frac}") }
}

/// The open port, kept between updates (some displays blank when the port is reopened).
type Open = Option<(String, u32, Box<dyn serialport::SerialPort>)>;
static PORT: Mutex<Open> = Mutex::new(None);

fn send(cfg: &PoleSettings, bytes: &[u8]) -> Result<(), String> {
    let mut guard = PORT.lock().unwrap_or_else(|p| p.into_inner());
    let reuse = matches!(&*guard, Some((p, b, _)) if *p == cfg.port && *b == cfg.baud);
    if !reuse {
        *guard = None;
        let port = serialport::new(&cfg.port, cfg.baud).timeout(Duration::from_millis(800)).open().map_err(|e| format!("The customer display on {} didn’t answer: {e}", cfg.port))?;
        *guard = Some((cfg.port.clone(), cfg.baud, port));
    }
    let (_, _, port) = guard.as_mut().expect("opened above");
    if let Err(e) = port.write_all(bytes).and_then(|_| port.flush()) {
        *guard = None;
        return Err(format!("The customer display on {} stopped answering: {e}", cfg.port));
    }
    Ok(())
}

type St<'a> = tauri::State<'a, Arc<AppState>>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PoleInfo {
    settings: PoleSettings,
    ports: Vec<String>,
}

#[tauri::command]
pub async fn pole_get(st: St<'_>) -> Result<PoleInfo, String> {
    let ports = serialport::available_ports().map(|v| v.into_iter().map(|p| p.port_name).collect()).unwrap_or_default();
    Ok(PoleInfo { settings: load(&st), ports })
}

#[tauri::command]
pub async fn pole_save(st: St<'_>, settings: PoleSettings) -> Result<(), String> {
    apply_managed(&st, &settings)
}

/// The customer pole display, set here or by a manager from the House (fleet.rs).
pub fn apply_managed(st: &AppState, settings: &PoleSettings) -> Result<(), String> {
    if settings.enabled && settings.port.trim().is_empty() {
        return Err("Choose the COM port the customer display is on.".into());
    }
    if ![1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200].contains(&settings.baud) {
        return Err("That speed isn’t one a customer display uses.".into());
    }
    *PORT.lock().unwrap_or_else(|p| p.into_inner()) = None;
    std::fs::write(path(st), serde_json::to_vec_pretty(settings).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

/// Shows 8888.88 (LED) or a test line (VFD) — to find the right port and speed.
#[tauri::command]
pub async fn pole_test(settings: PoleSettings) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let show = PoleShow { what: "total".into(), amount: if settings.kind == "vfd" { "12345".into() } else { "8888.88".into() }, currency: "UGX".into() };
        send(&settings, &frame(&settings.kind, &show))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// An update from the POS. Quiet when the display isn't set up or switched off.
#[tauri::command]
pub async fn pole_show(app: AppHandle, show: PoleShow) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let st = app.state::<Arc<AppState>>();
        let cfg = load(&st);
        if !cfg.enabled {
            return Ok(());
        }
        send(&cfg, &frame(&cfg.kind, &show))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn show(what: &str, amount: &str) -> PoleShow {
        PoleShow { what: what.into(), amount: amount.into(), currency: "UGX".into() }
    }

    #[test]
    fn led_shows_the_number_and_lights_the_label() {
        let b = frame("led8", &show("change", "UGX 37,000"));
        assert_eq!(&b[..3], &[ESC, b'@', 0x0c]);
        assert!(b.windows(3).any(|w| w == [ESC, b's', b'4']), "Change light");
        let at = b.windows(3).position(|w| w == [ESC, b'Q', b'A']).unwrap();
        assert_eq!(&b[at + 3..], b"37000\r");
    }

    #[test]
    fn led_never_shows_a_cut_number() {
        let b = frame("led8", &show("total", "123456789"));
        assert!(String::from_utf8_lossy(&b).contains("--------"));
        let idle = frame("led8", &show("idle", ""));
        assert!(idle.windows(3).any(|w| w == [ESC, b's', b'0']));
        assert!(String::from_utf8_lossy(&idle).ends_with("0\r"));
    }

    #[test]
    fn vfd_writes_two_lines() {
        let b = String::from_utf8_lossy(&frame("vfd", &show("total", "1250000"))).to_string();
        assert!(b.contains("\x1bQATOTAL\r"));
        assert!(b.contains("     UGX 1,250,000\r"), "{b:?}");
        let usd = String::from_utf8_lossy(&frame("vfd", &PoleShow { what: "collect".into(), amount: "12.50".into(), currency: "USD".into() })).to_string();
        assert!(usd.contains("CASH") && usd.contains("USD 12.50"));
    }
}
