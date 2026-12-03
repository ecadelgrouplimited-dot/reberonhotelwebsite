//! The hotel's computers, managed from the House (ADR-063).
//!
//! Enrolment: the first time someone is signed in here, the computer asks the server for its own
//! credential (`POST /v1/admin/computers/enroll`, as that person) and keeps it in the keyring.
//! Check-in: every 20 seconds (5 while a manager is waiting on something), signed in or not, it
//! tells the server what it has — who's signed in, kiosk/till, printers, displays, the printers
//! installed in the system, serial ports, screens — and gets back what a manager set for it and
//! anything they asked it to do. Managed settings are applied with the same checks as This
//! computer; each answer goes back at the next check-in.

use std::net::{IpAddr, SocketAddr, TcpStream, UdpSocket};
use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_autostart::ManagerExt;

use crate::state::{lock, AppState};
use crate::{net, pole, print, store};

const TOKEN_KEY: &str = "device-credential";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Reply {
    managed: Value,
    managed_version: u32,
    #[serde(default)]
    commands: Vec<Command>,
    #[serde(default = "twenty")]
    next: u64,
}
fn twenty() -> u64 {
    20
}

#[derive(Deserialize, Clone)]
struct Command {
    id: String,
    kind: String,
    #[serde(default)]
    args: Value,
}

/// Answers waiting for the next check-in.
static RESULTS: Mutex<Vec<Value>> = Mutex::new(Vec::new());
static APPLY_ERROR: Mutex<Option<String>> = Mutex::new(None);

pub fn start(app: AppHandle) {
    std::thread::Builder::new()
        .name("house-fleet".into())
        .spawn(move || {
            std::thread::sleep(Duration::from_secs(8));
            loop {
                let st = app.state::<Arc<AppState>>();
                let wait = if st.is_online() { round(&app, &st) } else { 20 };
                std::thread::sleep(Duration::from_secs(wait.clamp(3, 120)));
            }
        })
        .expect("spawn fleet thread");
}

fn round(app: &AppHandle, st: &AppState) -> u64 {
    let Some(token) = st.secrets.get(TOKEN_KEY).or_else(|| enroll(st)) else { return 30 };
    let c = st.config();
    let body = json!({
        "name": c.device_name,
        "version": env!("CARGO_PKG_VERSION"),
        "platform": std::env::consts::OS,
        "localIps": local_ip().map(|i| vec![i.to_string()]).unwrap_or_default(),
        "state": report(app, st),
        "appliedVersion": c.managed_version,
        "appliedError": lock(&APPLY_ERROR).clone(),
        "results": std::mem::take(&mut *lock(&RESULTS)),
    });
    let res = st
        .http
        .post(format!("{}/v1/device/checkin", st.server()))
        .header("x-reberon-client", "desktop")
        .header("x-reberon-device-id", &c.device_id)
        .header("authorization", format!("Device {token}"))
        .timeout(Duration::from_secs(12))
        .json(&body)
        .send();
    let Ok(res) = res else { return 20 };
    match res.status().as_u16() {
        200 => {}
        // Unknown credential: enrol again next time someone is signed in. Removed: stop until then.
        401 | 403 => {
            st.secrets.delete(TOKEN_KEY);
            return 60;
        }
        _ => return 30,
    }
    let Ok(reply) = res.json::<Reply>() else { return 30 };
    if reply.managed_version > c.managed_version {
        apply(app, st, &reply.managed, reply.managed_version);
    }
    for cmd in reply.commands {
        let (a, s) = (app.clone(), cmd.clone());
        // Each on its own, so a slow network search doesn't hold up "identify".
        std::thread::spawn(move || {
            let st = a.state::<Arc<AppState>>();
            let out = run(&a, &st, &s);
            lock(&RESULTS).push(match out {
                Ok(v) => json!({ "id": s.id, "ok": true, "result": v }),
                Err(e) => json!({ "id": s.id, "ok": false, "result": { "error": e } }),
            });
        });
    }
    reply.next
}

fn enroll(st: &AppState) -> Option<String> {
    let c = st.config();
    let user = c.current_user.clone()?;
    if c.locked {
        return None;
    }
    let body = json!({ "deviceId": c.device_id, "name": c.device_name, "platform": std::env::consts::OS, "version": env!("CARGO_PKG_VERSION") });
    let raw = net::authed(st, &user, "POST", "/v1/admin/computers/enroll", &[("content-type".into(), "application/json".into())], Some(body.to_string().into_bytes())).ok()?;
    if raw.status != 200 {
        return None;
    }
    let token = serde_json::from_slice::<Value>(&raw.body).ok()?.get("token")?.as_str()?.to_string();
    st.secrets.set(TOKEN_KEY, &token);
    Some(token)
}

/// What this computer has, as the manager's screen shows it.
fn report(app: &AppHandle, st: &AppState) -> Value {
    let c = st.config();
    let db = st.db();
    let (waiting, failed) = store::outbox_counts(&db);
    let signed_in = c.current_user.as_deref().and_then(|u| store::person_get(&db, u)).map(|(n, _)| n);
    drop(db);
    let (system_printers, devices) = print::inventory();
    let monitors: Vec<String> = app.get_webview_window("main").and_then(|w| w.available_monitors().ok()).unwrap_or_default().into_iter().filter_map(|m| m.name().cloned()).collect();
    json!({
        "signedIn": signed_in,
        "locked": c.locked,
        "kiosk": c.kiosk,
        "till": if c.till { lock(&TILL).clone() } else { Value::Null },
        "autostart": app.autolaunch().is_enabled().unwrap_or(false),
        "printers": print::load(&st.dir),
        "pole": pole::load(st),
        "display": { "auto": c.display_auto, "monitor": c.display_monitor },
        "systemPrinters": system_printers.into_iter().chain(devices).collect::<Vec<_>>(),
        "serialPorts": serialport::available_ports().map(|v| v.into_iter().map(|p| p.port_name).collect::<Vec<_>>()).unwrap_or_default(),
        "monitors": monitors,
        "waiting": waiting,
        "failed": failed,
        "online": st.is_online(),
    })
}

/// The till the House last reported (outlet, screen), for the report.
pub static TILL: Mutex<Value> = Mutex::new(Value::Null);

/// Called by the House when it enters or leaves till mode (bridge → `fleet_till`).
#[tauri::command]
pub fn fleet_till(till: Value) {
    *lock(&TILL) = till;
}

/// Apply what a manager set: every key present is managed, the rest is left alone.
fn apply(app: &AppHandle, st: &AppState, m: &Value, version: u32) {
    let mut errors: Vec<String> = vec![];
    if let Some(name) = m.get("name").and_then(|v| v.as_str()) {
        st.update_config(|c| c.device_name = name.trim().to_string());
    }
    if let Some(p) = m.get("printers") {
        match serde_json::from_value::<print::PrintSettings>(p.clone()) {
            Ok(s) => {
                if let Err(e) = print::apply_managed(&st.dir, &s) {
                    errors.push(format!("Printers: {e}"));
                }
            }
            Err(e) => errors.push(format!("Printers: {e}")),
        }
    }
    if let Some(p) = m.get("pole") {
        match serde_json::from_value::<pole::PoleSettings>(p.clone()) {
            Ok(s) => {
                if let Err(e) = pole::apply_managed(st, &s) {
                    errors.push(format!("Pole display: {e}"));
                }
            }
            Err(e) => errors.push(format!("Pole display: {e}")),
        }
    }
    if let Some(d) = m.get("display") {
        let auto = d.get("auto").and_then(|v| v.as_bool()).unwrap_or(false);
        let monitor = d.get("monitor").and_then(|v| v.as_str()).map(str::to_string);
        st.update_config(|c| {
            c.display_auto = auto;
            c.display_monitor = monitor;
        });
    }
    if let Some(on) = m.get("autostart").and_then(|v| v.as_bool()) {
        let al = app.autolaunch();
        let r = if on { al.enable() } else { al.disable() };
        if let Err(e) = r {
            errors.push(format!("Start with the computer: {e}"));
        }
    }
    if let Some(k) = m.get("kiosk").and_then(|v| v.as_bool()) {
        st.update_config(|c| c.kiosk = k);
        let till = st.config().till;
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.set_fullscreen(k || till);
        }
    }
    st.update_config(|c| {
        c.managed = m.clone();
        c.managed_version = version;
    });
    *lock(&APPLY_ERROR) = if errors.is_empty() { None } else { Some(errors.join(" · ")) };
    // The screens: This computer refreshes; the House enters or leaves till mode if it's managed.
    let _ = app.emit("rb-managed", m.clone());
}

fn run(app: &AppHandle, st: &AppState, cmd: &Command) -> Result<Value, String> {
    match cmd.kind.as_str() {
        "identify" => {
            crate::tray::show_main(app);
            let _ = app.emit("rb-identify", st.config().device_name);
            Ok(json!({ "shown": true }))
        }
        "message" => {
            crate::tray::show_main(app);
            let _ = app.emit("rb-remote-message", cmd.args.get("text").and_then(|v| v.as_str()).unwrap_or(""));
            Ok(json!({ "shown": true }))
        }
        "lock" => {
            let _ = app.emit("rb-lock", ());
            Ok(json!({ "locked": true }))
        }
        "check_update" | "install_update" => {
            let _ = app.emit("rb-remote-update", cmd.kind == "install_update");
            Ok(json!({ "asked": true }))
        }
        "test_print" => {
            let printer: print::Printer = serde_json::from_value(cmd.args.get("printer").cloned().unwrap_or(Value::Null)).map_err(|e| format!("That printer isn't set up right: {e}"))?;
            let name = printer.name.clone();
            tauri::async_runtime::block_on(print::print_test(app.clone(), printer, Some(false)))?;
            Ok(json!({ "printed": name }))
        }
        "scan_printers" => Ok(serde_json::to_value(scan()).unwrap_or(Value::Null)),
        other => Err(format!("This version doesn't know “{other}” — update The House on this computer")),
    }
}

/// This computer's address on the local network (no packet is sent: a UDP "connect" only picks
/// the route).
pub fn local_ip() -> Option<IpAddr> {
    let s = UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect("8.8.8.8:80").ok()?;
    let ip = s.local_addr().ok()?.ip();
    (!ip.is_loopback()).then_some(ip)
}

#[derive(serde::Serialize)]
struct Found {
    host: String,
    port: u16,
    model: Option<String>,
}

/// Search this computer's network (its /24) for receipt printers: anything listening on the raw
/// printing port 9100, then ask each one its model (ESC/POS `GS I`), which Xprinter, Epson and
/// most thermal printers answer. About two seconds for a whole office network.
fn scan() -> Vec<Found> {
    let Some(IpAddr::V4(me)) = local_ip() else { return vec![] };
    let [a, b, c, _] = me.octets();
    let hosts: Vec<std::net::Ipv4Addr> = (1..=254u8).map(|d| std::net::Ipv4Addr::new(a, b, c, d)).filter(|ip| *ip != me).collect();
    let found = Arc::new(Mutex::new(Vec::new()));
    let mut handles = vec![];
    for chunk in hosts.chunks(16) {
        let chunk = chunk.to_vec();
        let found = found.clone();
        handles.push(std::thread::spawn(move || {
            for ip in chunk {
                let addr = SocketAddr::new(IpAddr::V4(ip), 9100);
                if let Ok(stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(350)) {
                    let model = ask_model(stream);
                    lock(&found).push(Found { host: ip.to_string(), port: 9100, model });
                }
            }
        }));
    }
    for h in handles {
        let _ = h.join();
    }
    let mut out = std::mem::take(&mut *lock(&found));
    out.sort_by_key(|f| f.host.split('.').next_back().and_then(|x| x.parse::<u8>().ok()).unwrap_or(0));
    out
}

/// `GS I 67` (model name) then `GS I 66` (maker); answers come as `_<text>\0`.
fn ask_model(mut s: TcpStream) -> Option<String> {
    let _ = s.set_read_timeout(Some(Duration::from_millis(700)));
    let _ = s.set_write_timeout(Some(Duration::from_millis(500)));
    let mut ask = |n: u8| -> Option<String> {
        s.write_all(&[0x1d, 0x49, n]).ok()?;
        let mut buf = [0u8; 80];
        let k = s.read(&mut buf).ok()?;
        let text: String = buf[..k].iter().filter(|b| b.is_ascii_graphic() || **b == b' ').map(|b| *b as char).collect();
        let t = text.trim_start_matches('_').trim().to_string();
        (!t.is_empty()).then_some(t)
    };
    let model = ask(67);
    let maker = ask(66);
    match (maker, model) {
        (Some(mk), Some(md)) if !md.to_lowercase().contains(&mk.to_lowercase()) => Some(format!("{mk} {md}")),
        (_, Some(md)) => Some(md),
        (Some(mk), None) => Some(mk),
        _ => None,
    }
}

/// Forget this computer's credential (signed out for good, or the server removed it).
#[allow(dead_code)]
pub fn forget(st: &AppState) {
    st.secrets.delete(TOKEN_KEY);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    /// A pretend Xprinter: answers GS I 67 (model) and GS I 66 (maker) the ESC/POS way.
    fn fake_printer(model: Option<&'static str>, maker: Option<&'static str>) -> SocketAddr {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = l.local_addr().unwrap();
        std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let mut q = [0u8; 3];
            while s.read_exact(&mut q).is_ok() {
                let reply = match (q, model, maker) {
                    ([0x1d, 0x49, 67], Some(m), _) => format!("_{m}\0"),
                    ([0x1d, 0x49, 66], _, Some(m)) => format!("_{m}\0"),
                    _ => continue, // a printer that doesn't answer
                };
                let _ = s.write_all(reply.as_bytes());
            }
        });
        addr
    }

    #[test]
    fn asks_the_model_and_maker() {
        let a = fake_printer(Some("XP-80C"), Some("Xprinter"));
        assert_eq!(ask_model(TcpStream::connect(a).unwrap()).as_deref(), Some("Xprinter XP-80C"));
    }

    #[test]
    fn maker_not_repeated_and_silent_printers() {
        let a = fake_printer(Some("EPSON TM-T20II"), Some("EPSON"));
        assert_eq!(ask_model(TcpStream::connect(a).unwrap()).as_deref(), Some("EPSON TM-T20II"));
        let b = fake_printer(None, None);
        assert_eq!(ask_model(TcpStream::connect(b).unwrap()), None);
    }

    #[test]
    fn has_a_local_address() {
        // Any machine with a network route has one; it is never loopback.
        if let Some(ip) = local_ip() {
            assert!(!ip.is_loopback());
        }
    }
}
