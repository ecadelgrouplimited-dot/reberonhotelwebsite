//! Printing and saving documents.
//!
//! Every House document (folio, invoice, receipt, quotation, end of day, tags) is an HTML page
//! from the API. It opens in its own print window (OS print dialog, one click), and copies are
//! filed automatically into Documents/Reberon/<area>/ when filing is on.

use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use crate::net::unb64;
use crate::state::{lock, AppState, PrintJob};

/// The filing folder: chosen in settings, or Documents/Reberon.
fn root(app: &AppHandle) -> PathBuf {
    if let Some(f) = app.state::<Arc<AppState>>().config().filing_folder.filter(|f| !f.trim().is_empty()) {
        return PathBuf::from(f);
    }
    app.path().document_dir().or_else(|_| app.path().home_dir()).unwrap_or_else(|_| std::env::temp_dir()).join("Reberon")
}

fn clean(name: &str) -> String {
    let s: String = name.chars().map(|c| if c.is_alphanumeric() || " -_.()&,".contains(c) { c } else { '-' }).collect();
    let s = s.trim().trim_matches('.').to_string();
    if s.is_empty() { "document".into() } else { s.chars().take(120).collect() }
}

/// Saves bytes into Documents/Reberon/<folder>/<name> when auto-filing is on (or `auto_file` is
/// forced, e.g. "Open in Excel"), or prompts with a native Save dialog when auto-filing is off.
/// Returns `"CANCELLED"` if the user cancels the Save dialog.
#[tauri::command]
pub async fn save_file(app: AppHandle, folder: String, name: String, data: String, auto_file: Option<bool>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = unb64(&data)?;
        let st = app.state::<Arc<AppState>>();
        let name = clean(&name);
        if !auto_file.unwrap_or_else(|| st.config().filing) {
            let Some(chosen) = app.dialog().file().set_file_name(&name).blocking_save_file() else {
                return Ok("CANCELLED".to_string());
            };
            let path = chosen.into_path().map_err(|e| format!("Couldn’t save there: {e}"))?;
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent).map_err(|e| format!("Couldn’t make the folder {}: {e}", parent.display()))?;
            }
            std::fs::write(&path, bytes).map_err(|e| format!("Couldn’t save {}: {e}", path.display()))?;
            if let Ok(canon) = path.canonicalize() {
                lock(&st.saved_paths).insert(canon);
            }
            return Ok(path.to_string_lossy().to_string());
        }
        let mut dir = root(&app).join(clean(&folder));
        if st.config().filing_by_month {
            dir = dir.join(chrono::Local::now().format("%Y-%m").to_string());
        }
        std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn’t make the folder {}: {e}", dir.display()))?;
        let (stem, ext) = match name.rsplit_once('.') {
            Some((s, e)) if !s.is_empty() => (s.to_string(), format!(".{e}")),
            _ => (name.clone(), String::new()),
        };
        let mut path = dir.join(&name);
        let mut n = 2;
        while path.exists() {
            path = dir.join(format!("{stem} ({n}){ext}"));
            n += 1;
        }
        std::fs::write(&path, bytes).map_err(|e| format!("Couldn’t save {}: {e}", path.display()))?;
        Ok(path.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Only files this app saved (under Documents/Reberon or chosen via Save dialog) can be opened here.
fn inside(app: &AppHandle, path: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(path);
    let r = root(app);
    let canon = p.canonicalize().map_err(|_| "That file is no longer there.".to_string())?;
    let base = r.canonicalize().unwrap_or(r);
    let st = app.state::<Arc<AppState>>();
    if canon.starts_with(&base) || lock(&st.saved_paths).contains(&canon) {
        Ok(canon)
    } else {
        Err("Only documents saved by The House can be opened here.".into())
    }
}

#[tauri::command]
pub async fn open_saved(app: AppHandle, path: String, reveal: Option<bool>) -> Result<(), String> {
    let p = if path.is_empty() { root(&app) } else { inside(&app, &path)? };
    if path.is_empty() {
        std::fs::create_dir_all(&p).ok();
    }
    if reveal.unwrap_or(false) {
        app.opener().reveal_item_in_dir(&p).map_err(|e| e.to_string())
    } else {
        app.opener().open_path(p.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
    }
}

#[tauri::command]
pub fn documents_folder(app: AppHandle) -> String {
    root(&app).to_string_lossy().to_string()
}

/// Opens a print window for a document (async: building a window from the main thread deadlocks). The window asks for its job by id, renders it, and
/// opens the OS print dialog.
#[tauri::command]
pub async fn open_print(app: AppHandle, html: String, title: String, auto_print: Option<bool>) -> Result<String, String> {
    let st = app.state::<Arc<AppState>>();
    let id = uuid::Uuid::new_v4().simple().to_string();
    lock(&st.print_jobs).insert(id.clone(), PrintJob { html, title: title.clone(), auto_print: auto_print.unwrap_or(true) });
    let label = format!("print-{}", &id[..12]);
    let w = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App(format!("index.html?print={id}").into()))
        .title(if title.is_empty() { "Print".to_string() } else { title })
        .inner_size(900.0, 1000.0)
        .min_inner_size(500.0, 500.0)
        .build()
        .map_err(|e| format!("Couldn’t open the print window: {e}"))?;
    // Forget the job when the window goes, however it was closed (× included).
    let (h, job) = (app.clone(), id.clone());
    w.on_window_event(move |e| {
        if let tauri::WindowEvent::Destroyed = e {
            lock(&h.state::<Arc<AppState>>().print_jobs).remove(&job);
        }
    });
    Ok(id)
}

#[tauri::command]
pub fn print_job(app: AppHandle, id: String) -> Option<PrintJob> {
    let st = app.state::<Arc<AppState>>();
    let job = lock(&st.print_jobs).get(&id).cloned();
    job
}

#[tauri::command]
pub fn print_done(app: AppHandle, id: String) {
    lock(&app.state::<Arc<AppState>>().print_jobs).remove(&id);
}

/// Close (from the window's Close button or Esc). Destroyed from Rust: nothing in the page can
/// keep it open. The job is forgotten when the window is gone (see open_print).
#[tauri::command]
pub async fn print_close(window: tauri::WebviewWindow) -> Result<(), String> {
    window.destroy().map_err(|e| e.to_string())
}

/// The OS print dialog for the window that asks. Async on purpose: a synchronous command runs on
/// the main thread, and printing (like creating a window) waits for the main thread — a deadlock.
#[tauri::command]
pub async fn print_window(window: tauri::WebviewWindow) -> Result<(), String> {
    window.print().map_err(|e| format!("Couldn’t open the print dialog: {e}"))
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Filing {
    on: bool,
    folder: String,
    custom: bool,
    by_month: bool,
    kinds: Vec<String>,
}

#[tauri::command]
pub fn filing_get(app: AppHandle) -> Filing {
    let c = app.state::<Arc<AppState>>().config();
    Filing { on: c.filing, custom: c.filing_folder.as_deref().is_some_and(|f| !f.trim().is_empty()), folder: root(&app).to_string_lossy().to_string(), by_month: c.filing_by_month, kinds: c.filing_kinds }
}

/// `folder`: a folder the person picked (empty = back to Documents/Reberon).
#[tauri::command]
pub fn filing_set(app: AppHandle, on: bool, folder: Option<String>, by_month: bool, kinds: Vec<String>) -> Result<(), String> {
    if let Some(f) = folder.as_deref().filter(|f| !f.trim().is_empty()) {
        let p = PathBuf::from(f);
        std::fs::create_dir_all(&p).map_err(|e| format!("That folder can’t be used: {e}"))?;
        let probe = p.join(".house-write-test");
        std::fs::write(&probe, b"ok").map_err(|_| "The House can’t save into that folder. Choose another.".to_string())?;
        let _ = std::fs::remove_file(probe);
    }
    app.state::<Arc<AppState>>().update_config(|c| {
        c.filing = on;
        c.filing_folder = folder.filter(|f| !f.trim().is_empty());
        c.filing_by_month = by_month;
        c.filing_kinds = kinds;
    });
    Ok(())
}
