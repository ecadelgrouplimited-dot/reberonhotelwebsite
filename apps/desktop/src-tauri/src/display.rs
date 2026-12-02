//! The customer display: a second window, full screen on the guest-facing monitor, showing the
//! bill as the cashier builds it, the amount due and change, and a welcome screen in between.
//! It receives events only (capabilities/display.json): no network, no commands, no data store.

use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::state::AppState;

pub const LABEL: &str = "display";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    name: String,
    width: u32,
    height: u32,
    /// The House's own window is on this one.
    main: bool,
}

fn monitors(app: &AppHandle) -> Vec<(String, tauri::Monitor)> {
    let list = app.get_webview_window("main").and_then(|w| w.available_monitors().ok()).unwrap_or_default();
    list.into_iter().enumerate().map(|(i, m)| (m.name().cloned().unwrap_or_else(|| format!("Screen {}", i + 1)), m)).collect()
}

#[tauri::command]
pub async fn display_monitors(app: AppHandle) -> Result<Vec<MonitorInfo>, String> {
    let main_mon = app.get_webview_window("main").and_then(|w| w.current_monitor().ok().flatten()).and_then(|m| m.name().cloned());
    Ok(monitors(&app).into_iter().map(|(name, m)| MonitorInfo { main: main_mon.as_deref() == Some(name.as_str()), width: m.size().width, height: m.size().height, name }).collect())
}

/// Opens (or brings forward) the display on `monitor` — by default a screen other than the House's.
pub fn open(app: &AppHandle, monitor: Option<String>) -> Result<(), String> {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.set_focus();
        return Ok(());
    }
    let list = monitors(app);
    let main_mon = app.get_webview_window("main").and_then(|w| w.current_monitor().ok().flatten()).and_then(|m| m.name().cloned());
    let target = monitor
        .as_deref()
        .and_then(|name| list.iter().find(|(n, _)| n == name))
        .or_else(|| list.iter().find(|(n, _)| Some(n) != main_mon.as_ref()))
        .or_else(|| list.first())
        .map(|(_, m)| m.clone());
    let alone = list.len() <= 1;
    let mut b = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html?display=1".into())).title("The House · Customer display").decorations(false).inner_size(1024.0, 640.0);
    if let Some(m) = &target {
        let scale = m.scale_factor();
        b = b.position(m.position().x as f64 / scale, m.position().y as f64 / scale);
    }
    let w = b.build().map_err(|e| format!("Couldn’t open the customer display: {e}"))?;
    // One screen only (testing at a desk): a normal window, not full screen over the House.
    if !alone {
        let _ = w.set_fullscreen(true);
    }
    Ok(())
}

#[tauri::command]
pub async fn display_open(app: AppHandle, monitor: Option<String>, remember: Option<bool>) -> Result<(), String> {
    if remember.unwrap_or(false) {
        app.state::<Arc<AppState>>().update_config(|c| c.display_monitor = monitor.clone());
    }
    open(&app, monitor)
}

#[tauri::command]
pub async fn display_close(app: AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window(LABEL) {
        w.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn display_auto(app: AppHandle, on: bool) -> Result<(), String> {
    app.state::<Arc<AppState>>().update_config(|c| c.display_auto = on);
    Ok(())
}

/// "Open in a new tab": a second House window on the same session (a pop-out).
#[tauri::command]
pub async fn open_window(app: AppHandle, path: String) -> Result<(), String> {
    if !path.starts_with('/') || path.starts_with("//") || path.contains("..") {
        return Err("Not a House screen.".into());
    }
    static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(1);
    let label = format!("house-{}", N.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
    WebviewWindowBuilder::new(&app, &label, WebviewUrl::App(path.trim_start_matches('/').to_string().into()))
        .title("The House · Reberon Hotel")
        .decorations(false)
        .disable_drag_drop_handler()
        .inner_size(1280.0, 860.0)
        .min_inner_size(900.0, 600.0)
        .build()
        .map_err(|e| format!("Couldn’t open a new window: {e}"))?;
    Ok(())
}
