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

fn root(app: &AppHandle) -> PathBuf {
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
        let dir = root(&app).join(clean(&folder));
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
    WebviewWindowBuilder::new(&app, &label, WebviewUrl::App(format!("index.html?print={id}").into()))
        .title(if title.is_empty() { "Print".to_string() } else { title })
        .inner_size(900.0, 1000.0)
        .min_inner_size(500.0, 500.0)
        .build()
        .map_err(|e| format!("Couldn’t open the print window: {e}"))?;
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

/// The OS print dialog for the window that asks. Async on purpose: a synchronous command runs on
/// the main thread, and printing (like creating a window) waits for the main thread — a deadlock.
#[tauri::command]
pub async fn print_window(window: tauri::WebviewWindow) -> Result<(), String> {
    window.print().map_err(|e| format!("Couldn’t open the print dialog: {e}"))
}
