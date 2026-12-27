//! Printing and saving documents.
//!
//! Every House document (folio, invoice, receipt, quotation, end of day, tags) is an HTML page
//! from the API. It opens in its own print window (OS print dialog, one click), and copies are
//! filed automatically into Documents/Reberon/<area>/ when filing is on.

use std::path::{Path, PathBuf};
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

/// A free name in `dir`: "Report.xlsx", then "Report (2).xlsx". Nothing is ever overwritten.
fn free_path(dir: &Path, name: &str) -> PathBuf {
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s.to_string(), format!(".{e}")),
        _ => (name.to_string(), String::new()),
    };
    let mut path = dir.join(name);
    let mut n = 2;
    while path.exists() {
        path = dir.join(format!("{stem} ({n}){ext}"));
        n += 1;
    }
    path
}

/// The system's Save dialog, starting in the folder used last time. None = cancelled.
fn ask_where(app: &AppHandle, name: &str) -> Result<Option<PathBuf>, String> {
    let st = app.state::<Arc<AppState>>();
    let start = st.config().last_save_folder.map(PathBuf::from).filter(|p| p.is_dir()).unwrap_or_else(|| {
        let r = root(app);
        let _ = std::fs::create_dir_all(&r);
        r
    });
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_string()).filter(|e| !e.is_empty());
    let mut dialog = app.dialog().file().set_title("Where should this be saved?").set_directory(start).set_file_name(name);
    if let Some(e) = &ext {
        dialog = dialog.add_filter(e.to_uppercase(), &[e.as_str()]);
    }
    let Some(chosen) = dialog.blocking_save_file() else { return Ok(None) };
    let path = with_extension(chosen.into_path().map_err(|e| format!("Couldn’t save there: {e}"))?, ext.as_deref());
    if let Some(dir) = path.parent() {
        let dir = dir.to_string_lossy().to_string();
        st.update_config(|c| c.last_save_folder = Some(dir));
    }
    Ok(Some(path))
}

/// A name typed without its ending still opens in the right program.
fn with_extension(path: PathBuf, ext: Option<&str>) -> PathBuf {
    match ext {
        Some(e) if !path.extension().is_some_and(|x| x.eq_ignore_ascii_case(e)) => {
            let mut s = path.into_os_string();
            s.push(format!(".{e}"));
            // The dialog only asked about the name as typed: don't replace another file under this one.
            let p = PathBuf::from(s);
            let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
            p.parent().map(|d| free_path(d, &name)).unwrap_or(p)
        }
        _ => path,
    }
}

/// Saves bytes into the filing folder › `folder`, or where the person chooses: always with `ask`
/// ("Save as…"), otherwise when saving without asking is off (`auto_file` overrides that).
/// Returns the path, or `"CANCELLED"` when the Save dialog was cancelled.
#[tauri::command]
pub async fn save_file(app: AppHandle, folder: String, name: String, data: String, auto_file: Option<bool>, ask: Option<bool>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = unb64(&data)?;
        let st = app.state::<Arc<AppState>>();
        let name = clean(&name);
        let path = if ask.unwrap_or(false) || !auto_file.unwrap_or_else(|| st.config().filing) {
            match ask_where(&app, &name)? {
                Some(p) => p,
                None => return Ok("CANCELLED".to_string()),
            }
        } else {
            let mut dir = root(&app).join(clean(&folder));
            if st.config().filing_by_month {
                dir = dir.join(chrono::Local::now().format("%Y-%m").to_string());
            }
            std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn’t make the folder {}: {e}", dir.display()))?;
            free_path(&dir, &name)
        };
        std::fs::write(&path, bytes).map_err(|e| format!("Couldn’t save {}: {e}", path.display()))?;
        st.remember_file(&path);
        Ok(path.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// "Save a copy…": an already saved file, also kept where the person chooses.
#[tauri::command]
pub async fn copy_saved(app: AppHandle, path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let from = inside(&app, &path)?;
        let name = from.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "document".into());
        let Some(to) = ask_where(&app, &name)? else { return Ok("CANCELLED".to_string()) };
        // Copying a file onto itself would empty it.
        if to.canonicalize().ok().as_deref() != Some(from.as_path()) {
            std::fs::copy(&from, &to).map_err(|e| format!("Couldn’t save {}: {e}", to.display()))?;
        }
        app.state::<Arc<AppState>>().remember_file(&to);
        Ok(to.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(serde::Serialize)]
pub struct Recent {
    path: String,
    at: String,
    /// Still where it was saved (not moved or deleted since).
    there: bool,
}

/// The last files saved on this computer, newest first.
#[tauri::command]
pub async fn recent_files(app: AppHandle) -> Vec<Recent> {
    let list = lock(&app.state::<Arc<AppState>>().recent).clone();
    list.into_iter().map(|f| Recent { there: Path::new(&f.path).is_file(), path: f.path, at: f.at }).collect()
}

/// Only files this app saved (in the filing folder, or chosen in a Save dialog) can be opened here.
fn inside(app: &AppHandle, path: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(path);
    let r = root(app);
    let canon = p.canonicalize().map_err(|_| "That file is no longer there. It was moved or deleted.".to_string())?;
    let base = r.canonicalize().unwrap_or(r);
    let saved = canon.starts_with(&base) || lock(&app.state::<Arc<AppState>>().recent).iter().any(|f| Path::new(&f.path).canonicalize().is_ok_and(|c| c == canon));
    if saved {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saved_names_never_overwrite() {
        let dir = std::env::temp_dir().join(format!("house-files-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(free_path(&dir, "Sales.xlsx"), dir.join("Sales.xlsx"));
        std::fs::write(dir.join("Sales.xlsx"), b"1").unwrap();
        assert_eq!(free_path(&dir, "Sales.xlsx"), dir.join("Sales (2).xlsx"));
        // Typed without the ending: it is added, and still doesn't replace the first file.
        assert_eq!(with_extension(dir.join("Sales"), Some("xlsx")), dir.join("Sales (2).xlsx"));
        assert_eq!(with_extension(dir.join("Sales.XLSX"), Some("xlsx")), dir.join("Sales.XLSX"));
        assert_eq!(with_extension(dir.join("Dec 27.12"), Some("pdf")), dir.join("Dec 27.12.pdf"));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
