//! Everything the app holds while running: config, secrets, the open store, who is signed in,
//! their short-lived access passes (memory only), and whether the server can be reached.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex, MutexGuard, OnceLock};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use crate::secrets::Secrets;
use crate::store;

#[cfg(debug_assertions)]
pub const DEFAULT_SERVER: &str = "http://localhost:4000";
#[cfg(not(debug_assertions))]
pub const DEFAULT_SERVER: &str = "https://reberonhotel.com";

/// Where a fresh installation may find the API (see sync::fallback_server).
pub const SERVER_CANDIDATES: &[&str] = &["https://reberonhotel.com", "https://api.reberonhotel.com"];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecentFile {
    pub path: String,
    pub at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Config {
    pub server: String,
    pub device_id: String,
    pub device_name: String,
    /// Shared front-desk / bar terminal: full screen, starts with the computer, can't be closed while locked.
    pub kiosk: bool,
    /// Save downloads and exports straight into the filing folder (off: ask where, each time).
    pub filing: bool,
    /// Where files go; empty = Documents/Reberon.
    pub filing_folder: Option<String>,
    /// Where “Save as…” last saved, so the next one starts there.
    pub last_save_folder: Option<String>,
    /// Sub-folders per month (Receipts/2026-12/…).
    pub filing_by_month: bool,
    /// Printed documents that also get a PDF copy in the filing folder: receipts, invoices,
    /// quotations, folios, pos, reports, other (empty = none).
    pub filing_kinds: Vec<String>,
    pub current_user: Option<String>,
    pub locked: bool,
    /// The guest-facing customer display: open it when The House starts, on this screen.
    pub display_auto: bool,
    /// Till mode (the POS, full screen and locked): the window can't be closed while it's on.
    pub till: bool,
    pub display_monitor: Option<String>,
    /// What a manager set for this computer from the House (ADR-063), as last applied: its keys
    /// are the managed settings, which This computer shows as managed and doesn't let you change.
    pub managed: serde_json::Value,
    pub managed_version: u32,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            server: DEFAULT_SERVER.into(),
            device_id: uuid::Uuid::new_v4().to_string(),
            device_name: default_device_name(),
            kiosk: false,
            filing: true,
            filing_folder: None,
            last_save_folder: None,
            filing_by_month: true,
            filing_kinds: ["receipts", "invoices", "quotations", "folios", "pos", "reports", "other"].iter().map(|s| s.to_string()).collect(),
            current_user: None,
            locked: false,
            display_auto: false,
            till: false,
            display_monitor: None,
            managed: serde_json::Value::Null,
            managed_version: 0,
        }
    }
}

fn default_device_name() -> String {
    let host = std::env::var("COMPUTERNAME").or_else(|_| std::env::var("HOSTNAME")).ok().or_else(|| std::fs::read_to_string("/etc/hostname").ok()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    host.unwrap_or_else(|| "This computer".into())
}

#[derive(Clone)]
pub struct Access {
    pub token: String,
    /// Unix seconds.
    pub expires: i64,
}

#[derive(Clone, Serialize)]
pub struct PrintJob {
    pub html: String,
    pub title: String,
    pub auto_print: bool,
}

pub struct AppState {
    pub dir: PathBuf,
    pub secrets: Secrets,
    db: Mutex<Connection>,
    config: Mutex<Config>,
    pub http: reqwest::blocking::Client,
    pub access: Mutex<HashMap<String, Access>>,
    /// One refresh at a time per person (rotation: a second concurrent refresh would reuse a dead token).
    pub refresh_gates: Mutex<HashMap<String, Arc<Mutex<()>>>>,
    pub online: AtomicBool,
    /// When the connection was lost (for "Offline 14 min · 3 waiting").
    pub offline_at: Mutex<Option<String>>,
    pub kick: Mutex<Option<mpsc::Sender<()>>>,
    pub sync_gate: Mutex<()>,
    pub print_jobs: Mutex<HashMap<String, PrintJob>>,
    /// The files The House saved on this computer, newest first (recent-files.json).
    pub recent: Mutex<Vec<RecentFile>>,
    pub app: OnceLock<AppHandle>,
}

pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

impl AppState {
    pub fn new(dir: PathBuf) -> Result<Self, String> {
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let secrets = Secrets::new(&dir);
        let config: Config = std::fs::read_to_string(dir.join("config.json")).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
        let db = store::open(&dir, &secrets)?;
        let http = reqwest::blocking::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(6))
            .timeout(std::time::Duration::from_secs(45))
            .user_agent(format!("TheHouseDesktop/{} ({})", env!("CARGO_PKG_VERSION"), std::env::consts::OS))
            .build()
            .map_err(|e| e.to_string())?;
        let recent = std::fs::read_to_string(dir.join("recent-files.json")).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
        let st = AppState {
            dir,
            secrets,
            db: Mutex::new(db),
            config: Mutex::new(config),
            http,
            access: Mutex::new(HashMap::new()),
            refresh_gates: Mutex::new(HashMap::new()),
            online: AtomicBool::new(true),
            offline_at: Mutex::new(None),
            kick: Mutex::new(None),
            sync_gate: Mutex::new(()),
            print_jobs: Mutex::new(HashMap::new()),
            recent: Mutex::new(recent),
            app: OnceLock::new(),
        };
        st.save_config();
        Ok(st)
    }

    pub fn db(&self) -> MutexGuard<'_, Connection> {
        lock(&self.db)
    }

    /// For swapping the store itself (restore).
    pub fn db_mut(&self) -> MutexGuard<'_, Connection> {
        lock(&self.db)
    }

    pub fn config(&self) -> Config {
        lock(&self.config).clone()
    }

    pub fn update_config(&self, f: impl FnOnce(&mut Config)) {
        f(&mut lock(&self.config));
        self.save_config();
    }

    fn save_config(&self) {
        let c = lock(&self.config).clone();
        let path = self.dir.join("config.json");
        let tmp = path.with_extension("json.tmp");
        if std::fs::write(&tmp, serde_json::to_vec_pretty(&c).unwrap_or_default()).is_ok() {
            let _ = std::fs::rename(tmp, path);
        }
    }

    /// Remembers a saved file, so it can be found, opened and shown again (after a restart too).
    pub fn remember_file(&self, path: &std::path::Path) {
        let path = path.to_string_lossy().to_string();
        let mut list = lock(&self.recent);
        list.retain(|f| f.path != path);
        list.insert(0, RecentFile { path, at: store::now() });
        list.truncate(60);
        let _ = std::fs::write(self.dir.join("recent-files.json"), serde_json::to_vec(&*list).unwrap_or_default());
    }

    pub fn server(&self) -> String {
        lock(&self.config).server.trim_end_matches('/').to_string()
    }

    pub fn current_user(&self) -> Option<String> {
        lock(&self.config).current_user.clone()
    }

    pub fn locked(&self) -> bool {
        lock(&self.config).locked
    }

    pub fn emit<S: Serialize + Clone>(&self, event: &str, payload: S) {
        if let Some(app) = self.app.get() {
            let _ = app.emit(event, payload);
        }
    }

    pub fn is_online(&self) -> bool {
        self.online.load(Ordering::Relaxed)
    }

    pub fn set_online(&self, on: bool) {
        let was = self.online.swap(on, Ordering::Relaxed);
        if was != on {
            *lock(&self.offline_at) = if on { None } else { Some(store::now()) };
            log::info!("network: {}", if on { "online" } else { "offline" });
            self.emit("rb-net", serde_json::json!({ "online": on }));
            if on {
                self.kick_sync();
            }
            crate::tray::refresh(self);
        }
    }

    pub fn offline_since(&self) -> Option<String> {
        lock(&self.offline_at).clone()
    }

    pub fn kick_sync(&self) {
        if let Some(tx) = lock(&self.kick).as_ref() {
            let _ = tx.send(());
        }
    }

    pub fn refresh_gate(&self, user: &str) -> Arc<Mutex<()>> {
        lock(&self.refresh_gates).entry(user.to_string()).or_default().clone()
    }

    pub fn session_changed(&self) {
        let c = self.config();
        self.emit("rb-session", serde_json::json!({ "userId": c.current_user, "locked": c.locked }));
        crate::tray::refresh(self);
    }
}
