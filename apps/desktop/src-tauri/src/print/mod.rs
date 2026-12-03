//! Receipt printers and the cash drawer (Phase 2).
//!
//! The server describes each slip (kitchen ticket, POS bill, receipt) as printer-neutral lines
//! (`GET …/slip`, contracts `SlipDTO`); here they become ESC/POS bytes and go to the printer
//! over the network (port 9100), a USB/serial device, or the system's printer (CUPS / Windows
//! spooler, RAW). Settings are per computer (`printers.json`). The ESC/POS writer, transports and
//! logo rasteriser are SBB Desktop's (core/src/print), with their tests.
//!
//! The cash drawer hangs off a receipt printer. Every opening is recorded on the server
//! (`POST /pos/drawer`) — queued in the outbox by Rust itself, so it is never skipped and reaches
//! the server even when the till is offline. A "No sale" needs a reason and the person's PIN or
//! password, checked on this computer (works offline; 5 wrong tries pause them for 15 minutes).

pub mod escpos;
pub mod raster;
pub mod transport;

use std::path::Path;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Manager};

use crate::state::AppState;
use crate::store;
use escpos::{Align, Paper, Writer};
use raster::Raster;
use transport::Target;

const SEND_TIMEOUT: Duration = Duration::from_secs(6);

// ───────────────────────── settings ─────────────────────────

fn yes() -> bool {
    true
}
fn one() -> u8 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Printer {
    pub id: String,
    pub name: String,
    pub target: Target,
    #[serde(default)]
    pub paper: Paper,
    /// Bills, receipts and other documents.
    #[serde(default)]
    pub receipts: bool,
    /// Kitchen and bar tickets.
    #[serde(default)]
    pub tickets: bool,
    /// The outlet stations whose tickets it prints ("Kitchen", "Bar"); empty = every station.
    #[serde(default)]
    pub stations: Vec<String>,
    /// A cash drawer is plugged into this printer.
    #[serde(default)]
    pub drawer: bool,
    #[serde(default = "yes")]
    pub logo: bool,
    #[serde(default = "one")]
    pub ticket_copies: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintSettings {
    #[serde(default)]
    pub printers: Vec<Printer>,
    /// A new order (or items added to one) prints its kitchen/bar ticket.
    #[serde(default = "yes")]
    pub auto_tickets: bool,
    /// A settled bill prints its receipt.
    #[serde(default = "yes")]
    pub receipt_on_settle: bool,
    /// A cash payment opens the drawer.
    #[serde(default = "yes")]
    pub drawer_on_cash: bool,
}

impl Default for PrintSettings {
    fn default() -> Self {
        PrintSettings { printers: vec![], auto_tickets: true, receipt_on_settle: true, drawer_on_cash: true }
    }
}

fn settings_path(dir: &Path) -> std::path::PathBuf {
    dir.join("printers.json")
}

pub fn load(dir: &Path) -> PrintSettings {
    std::fs::read_to_string(settings_path(dir)).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

fn save(dir: &Path, s: &PrintSettings) -> Result<(), String> {
    let p = settings_path(dir);
    let tmp = p.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(s).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    std::fs::rename(tmp, p).map_err(|e| e.to_string())
}

fn validate(s: &PrintSettings) -> Result<(), String> {
    let mut ids = std::collections::HashSet::new();
    for p in &s.printers {
        if p.name.trim().is_empty() || p.name.len() > 60 {
            return Err("Give each printer a name (up to 60 characters).".into());
        }
        if !ids.insert(p.id.clone()) {
            return Err("Two printers have the same id.".into());
        }
        match &p.target {
            Target::Network { host, port } if host.trim().is_empty() || *port == 0 => return Err(format!("{}: enter the printer’s network address.", p.name)),
            Target::Device { path } if path.trim().is_empty() => return Err(format!("{}: choose the printer’s port.", p.name)),
            Target::Cups { queue } if queue.trim().is_empty() => return Err(format!("{}: choose the system printer.", p.name)),
            _ => {}
        }
        if !p.receipts && !p.tickets && !p.drawer {
            return Err(format!("{}: choose what it prints (receipts, kitchen tickets) or that it has the cash drawer.", p.name));
        }
    }
    Ok(())
}

// ───────────────────────── slips ─────────────────────────

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
pub enum Line {
    Text {
        text: String,
        #[serde(default)]
        align: Option<String>,
        #[serde(default)]
        bold: bool,
        #[serde(default)]
        big: bool,
        #[serde(default, rename = "withoutLogo")]
        without_logo: bool,
    },
    Row {
        left: String,
        right: String,
        #[serde(default)]
        bold: bool,
        #[serde(default)]
        big: bool,
    },
    Rule,
    Blank,
    Qr {
        data: String,
    },
    Logo,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Slip {
    pub kind: String,
    pub station: Option<String>,
    pub lines: Vec<Line>,
}

/// The hotel's mark (apps/admin/public/brand), as a 1-bit image for the printer.
fn logo() -> Option<&'static Raster> {
    static LOGO: OnceLock<Option<Raster>> = OnceLock::new();
    LOGO.get_or_init(|| Raster::from_png(include_bytes!("../../../../admin/public/brand/logo-horizontal-light.png"), raster::DEFAULT_WIDTH_PX).map_err(|e| log::warn!("logo: {e}")).ok()).as_ref()
}

fn align_of(a: &Option<String>) -> Align {
    match a.as_deref() {
        Some("center") => Align::Center,
        Some("right") => Align::Right,
        _ => Align::Left,
    }
}

/// ESC/POS bytes for one slip on one printer.
pub fn render(slip: &Slip, p: &Printer, kick: bool) -> Vec<u8> {
    let mut w = Writer::new(p.paper);
    if kick && p.drawer {
        // First, so the drawer opens while the receipt prints.
        w.drawer_kick();
    }
    let mut logo_printed = false;
    for line in &slip.lines {
        match line {
            Line::Text { text, align, bold, big, without_logo } => {
                if *without_logo && logo_printed {
                    continue;
                }
                w.align(align_of(align)).bold(*bold).double(*big).line(text).double(false).bold(false).align(Align::Left);
            }
            Line::Row { left, right, bold, big } => {
                w.bold(*bold).double(*big).row(left, right).double(false).bold(false);
            }
            Line::Rule => {
                w.rule();
            }
            Line::Blank => {
                w.blank();
            }
            Line::Qr { data } => {
                w.align(Align::Center).qr(data, if p.paper == Paper::Mm58 { 5 } else { 6 }).blank().align(Align::Left);
            }
            Line::Logo => {
                if p.logo {
                    if let Some(img) = logo() {
                        w.align(Align::Center).image(img).align(Align::Left);
                        logo_printed = true;
                    }
                }
            }
        }
    }
    w.blank().blank().blank().cut();
    w.finish()
}

/// A printer's station matches the outlet's when either name contains the other, ignoring case —
/// so "Kitchen" still matches a till set up as "KDS-KITCHEN-01 · 80mm Ticket Printer" (and back).
fn same_station(configured: &str, station: &str) -> bool {
    let a = configured.trim().to_lowercase();
    let b = station.trim().to_lowercase();
    !a.is_empty() && !b.is_empty() && (a == b || a.contains(&b) || b.contains(&a))
}

fn pick<'a>(s: &'a PrintSettings, slip: &Slip) -> Option<&'a Printer> {
    if slip.kind == "KOT" {
        let station = slip.station.as_deref().unwrap_or("").trim().to_lowercase();
        let tickets: Vec<&Printer> = s.printers.iter().filter(|p| p.tickets).collect();
        return tickets
            .iter()
            .find(|p| !station.is_empty() && p.stations.iter().any(|x| same_station(x, &station)))
            .or_else(|| tickets.iter().find(|p| p.stations.is_empty()))
            .copied();
    }
    s.printers.iter().find(|p| p.receipts)
}

fn send(p: &Printer, bytes: &[u8]) -> Result<(), String> {
    transport::send(bytes, &p.target, SEND_TIMEOUT).map_err(|e| {
        let s = e.to_string();
        let mut c = s.chars();
        format!("{}: {}{}", p.name, c.next().map(|f| f.to_uppercase().collect::<String>()).unwrap_or_default(), c.as_str())
    })
}

/// Records a drawer opening on the server, through the outbox (exactly once, offline too).
fn record_drawer(st: &AppState, reason: &str, order_id: Option<&str>, note: Option<&str>, confirmed: Option<&str>, printer: &str) {
    let Some(user) = st.current_user() else { return };
    let device = st.config().device_name;
    let mut body = json!({ "reason": reason, "device": device, "printer": printer, "openedAt": store::now() });
    if let Some(o) = order_id {
        body["orderId"] = json!(o);
    }
    if let Some(n) = note {
        body["note"] = json!(n);
    }
    if let Some(c) = confirmed {
        body["confirmedWith"] = json!(c);
    }
    let bytes = body.to_string().into_bytes();
    let id = uuid::Uuid::new_v4().to_string();
    let added = {
        let db = st.db();
        let name = store::person_get(&db, &user).map(|(n, _)| n);
        store::outbox_add(&db, &store::NewItem { id: &id, user_id: &user, user_name: name.as_deref(), method: "POST", path: "/pos/drawer", content_type: Some("application/json"), body: Some(&bytes), label: if reason == "NO_SALE" { "No sale (cash drawer)" } else { "Cash drawer opened" }, route: None })
    };
    if let Err(e) = added {
        log::error!("couldn't record the drawer opening: {e}");
    }
    st.kick_sync();
}

// ───────────────────────── commands ─────────────────────────

type St<'a> = tauri::State<'a, Arc<AppState>>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintersInfo {
    settings: PrintSettings,
    system_printers: Vec<String>,
    devices: Vec<String>,
}

fn devices() -> Vec<String> {
    let mut out = vec![];
    for dir in ["/dev/usb", "/dev"] {
        if let Ok(rd) = std::fs::read_dir(dir) {
            for e in rd.flatten() {
                let p = e.path().to_string_lossy().to_string();
                if p.starts_with("/dev/usb/lp") || p.starts_with("/dev/ttyUSB") || p.starts_with("/dev/ttyACM") || p.starts_with("/dev/cu.usb") {
                    out.push(p);
                }
            }
        }
    }
    out.sort();
    out
}

#[tauri::command]
pub async fn printers_get(st: St<'_>) -> Result<PrintersInfo, String> {
    let dir = st.dir.clone();
    tauri::async_runtime::spawn_blocking(move || PrintersInfo { settings: load(&dir), system_printers: transport::list_cups_queues(), devices: devices() }).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn printers_save(st: St<'_>, settings: PrintSettings) -> Result<(), String> {
    validate(&settings)?;
    save(&st.dir, &settings)
}

/// Printers set by a manager from the House (fleet.rs): the same checks as This computer.
pub fn apply_managed(dir: &Path, settings: &PrintSettings) -> Result<(), String> {
    validate(settings)?;
    save(dir, settings)
}

/// What this computer can print to, for the manager's screen: installed printers and USB/serial devices.
pub fn inventory() -> (Vec<String>, Vec<String>) {
    (transport::list_cups_queues(), devices())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Printed {
    printer: String,
    drawer: bool,
}

/// Prints a slip on the right printer. `Err("NO_PRINTER")` when none is set up for it — the
/// screen then falls back to the print window. `kick`: open the drawer (cash taken).
#[tauri::command]
pub async fn print_slip(app: AppHandle, slip: Slip, kick: Option<bool>, order_id: Option<String>) -> Result<Printed, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let st = app.state::<Arc<AppState>>();
        let s = load(&st.dir);
        let p = pick(&s, &slip).ok_or("NO_PRINTER")?.clone();
        let kick = kick.unwrap_or(false) && p.drawer;
        let copies = if slip.kind == "KOT" { p.ticket_copies.clamp(1, 5) } else { 1 };
        for i in 0..copies {
            send(&p, &render(&slip, &p, kick && i == 0))?;
        }
        if kick {
            record_drawer(&st, "SALE", order_id.as_deref(), None, None, &p.name);
        }
        Ok(Printed { printer: p.name, drawer: kick })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A test page (and, with `drawer`, a drawer test — recorded like any opening).
#[tauri::command]
pub async fn print_test(app: AppHandle, printer: Printer, drawer: Option<bool>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let st = app.state::<Arc<AppState>>();
        let cols = printer.paper.columns();
        let ruler: String = (0..cols).map(|i| char::from(b'0' + (i % 10) as u8)).collect();
        let t = |s: &str, bold: bool| Line::Text { text: s.into(), align: Some("center".into()), bold, big: false, without_logo: false };
        let slip = Slip {
            kind: "TEST".into(),
            station: None,
            lines: vec![
                Line::Logo,
                Line::Text { text: "The House".into(), align: Some("center".into()), bold: true, big: true, without_logo: false },
                t("Printer test", true),
                t(&printer.name, false),
                t(&st.config().device_name, false),
                t(&chrono::Utc::now().format("%Y-%m-%d %H:%M UTC").to_string(), false),
                Line::Rule,
                Line::Text { text: ruler, align: None, bold: false, big: false, without_logo: false },
                Line::Row { left: format!("{} mm paper, {} columns", if printer.paper == Paper::Mm58 { 58 } else { 80 }, cols), right: "OK".into(), bold: false, big: false },
                Line::Row { left: "2 x Bell Lager 500ml".into(), right: "UGX 14,000".into(), bold: false, big: false },
                Line::Row { left: "TOTAL".into(), right: "UGX 14,000".into(), bold: true, big: true },
                Line::Rule,
                Line::Qr { data: "https://reberonhotel.com".into() },
                t(if drawer.unwrap_or(false) && printer.drawer { "The cash drawer should open now." } else { "If you can read this, it works." }, false),
            ],
        };
        let kick = drawer.unwrap_or(false) && printer.drawer;
        send(&printer, &render(&slip, &printer, kick))?;
        if kick {
            record_drawer(&st, "TEST", None, Some("Printer test from This computer settings"), None, &printer.name);
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A cash payment with no receipt printed: just open the drawer (recorded as a cash sale).
#[tauri::command]
pub async fn drawer_sale(app: AppHandle, order_id: Option<String>) -> Result<Printed, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let st = app.state::<Arc<AppState>>();
        let p = load(&st.dir).printers.into_iter().find(|p| p.drawer).ok_or("NO_PRINTER")?;
        let mut w = Writer::new(p.paper);
        w.drawer_kick();
        send(&p, &w.finish())?;
        record_drawer(&st, "SALE", order_id.as_deref(), None, None, &p.name);
        Ok(Printed { printer: p.name, drawer: true })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DrawerOpened {
    printer: String,
    confirmed_with: String,
}

/// "No sale": opens the drawer for a reason, confirmed with the signed-in person's PIN or password.
#[tauri::command]
pub async fn drawer_no_sale(app: AppHandle, note: String, secret: String) -> Result<DrawerOpened, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let st = app.state::<Arc<AppState>>();
        let note = note.trim().to_string();
        if note.chars().count() < 3 || note.chars().count() > 200 {
            return Err("Say why the drawer is being opened (3 to 200 characters).".into());
        }
        let user = st.current_user().ok_or("Please sign in.")?;
        if st.locked() {
            return Err("The screen is locked.".into());
        }
        let p = load(&st.dir).printers.into_iter().find(|p| p.drawer).ok_or("No printer on this computer has a cash drawer. Set one up under This computer → Printers.")?;
        // A 4-digit answer is tried as the PIN; anything else as the password.
        let kind = if secret.len() == 4 && secret.chars().all(|c| c.is_ascii_digit()) { "pin" } else { "password" };
        let verdict = store::verifier_check(&st.db(), &user, kind, &secret);
        match verdict {
            store::Verdict::Ok => {}
            store::Verdict::Wrong { left } => return Err(format!("That {} isn’t right.{}", if kind == "pin" { "PIN" } else { "password" }, if left <= 2 { format!(" {left} more tr{} before a 15-minute pause.", if left == 1 { "y" } else { "ies" }) } else { String::new() })),
            store::Verdict::Blocked => return Err("Too many wrong tries. Wait 15 minutes.".into()),
            store::Verdict::Unknown => return Err(if kind == "pin" { "Your PIN hasn’t been used on this computer yet — use your password, or unlock once with your PIN.".into() } else { "Sign in again on this computer first.".into() }),
        }
        let mut w = Writer::new(p.paper);
        w.drawer_kick();
        send(&p, &w.finish())?;
        let confirmed = if kind == "pin" { "PIN" } else { "PASSWORD" };
        record_drawer(&st, "NO_SALE", None, Some(&note), Some(confirmed), &p.name);
        Ok(DrawerOpened { printer: p.name, confirmed_with: confirmed.into() })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn printer(drawer: bool) -> Printer {
        Printer { id: "p".into(), name: "Bar".into(), target: Target::Network { host: "127.0.0.1".into(), port: 9 }, paper: Paper::Mm80, receipts: true, tickets: false, stations: vec![], drawer, logo: false, ticket_copies: 1 }
    }

    fn slip(json: &str) -> Slip {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn slip_json_from_the_server_parses() {
        let s = slip(r#"{"kind":"BILL","title":"T","station":null,"outletId":null,"cash":true,"lines":[{"t":"logo"},{"t":"text","text":"Reberon","align":"center","bold":true,"big":true,"withoutLogo":true},{"t":"row","left":"2 x Tea","right":"UGX 6,000"},{"t":"rule"},{"t":"blank"},{"t":"qr","data":"https://x"}]}"#);
        assert_eq!(s.lines.len(), 6);
    }

    #[test]
    fn drawer_kick_only_when_asked_and_attached() {
        let s = slip(r#"{"kind":"BILL","title":"T","station":null,"cash":true,"lines":[{"t":"text","text":"x"}]}"#);
        let kick = escpos::drawer_kick();
        assert!(render(&s, &printer(true), true).windows(kick.len()).any(|w| w == kick));
        assert!(!render(&s, &printer(false), true).windows(kick.len()).any(|w| w == kick));
        assert!(!render(&s, &printer(true), false).windows(kick.len()).any(|w| w == kick));
    }

    #[test]
    fn logo_replaces_the_name_line() {
        let s = slip(r#"{"kind":"BILL","title":"T","station":null,"lines":[{"t":"logo"},{"t":"text","text":"HOTELNAME","withoutLogo":true}]}"#);
        let mut p = printer(false);
        p.logo = true;
        let with = render(&s, &p, false);
        assert!(!String::from_utf8_lossy(&with).contains("HOTELNAME"), "name printed under the logo");
        p.logo = false;
        assert!(String::from_utf8_lossy(&render(&s, &p, false)).contains("HOTELNAME"));
    }

    #[test]
    fn tickets_go_to_their_station() {
        let mut kitchen = printer(false);
        kitchen.id = "k".into();
        kitchen.receipts = false;
        kitchen.tickets = true;
        kitchen.stations = vec!["Kitchen".into()];
        let mut bar = kitchen.clone();
        bar.id = "b".into();
        bar.stations = vec!["Bar".into()];
        let till = printer(true);
        let s = PrintSettings { printers: vec![till, kitchen, bar], ..Default::default() };
        let kot = |st: &str| slip(&format!(r#"{{"kind":"KOT","title":"T","station":"{st}","lines":[]}}"#));
        assert_eq!(pick(&s, &kot("bar")).unwrap().id, "b");
        assert_eq!(pick(&s, &kot("Kitchen")).unwrap().id, "k");
        assert!(pick(&s, &kot("Pool")).is_none(), "no printer serves that station");
        // Renamed stations still route: a printer set up for the old long name, and back.
        assert!(same_station("KDS-KITCHEN-01 · 80mm Ticket Printer", "kitchen"));
        assert!(same_station("Kitchen", "kds-kitchen-01 · 80mm ticket printer"));
        assert!(!same_station("Kitchen", "bar"));
        assert_eq!(pick(&s, &slip(r#"{"kind":"BILL","title":"T","station":"Bar","lines":[]}"#)).unwrap().id, "p");
    }

    #[test]
    fn settings_need_a_purpose_and_an_address() {
        let mut p = printer(false);
        p.receipts = false;
        assert!(validate(&PrintSettings { printers: vec![p], ..Default::default() }).is_err());
        let mut p = printer(false);
        p.target = Target::Network { host: " ".into(), port: 9100 };
        assert!(validate(&PrintSettings { printers: vec![p], ..Default::default() }).is_err());
        assert!(validate(&PrintSettings { printers: vec![printer(true)], ..Default::default() }).is_ok());
    }

    #[test]
    fn the_logo_rasterises() {
        let l = logo().expect("logo");
        assert_eq!(l.width(), raster::DEFAULT_WIDTH_PX);
        assert!(l.bits().iter().any(|b| *b != 0));
    }
}
