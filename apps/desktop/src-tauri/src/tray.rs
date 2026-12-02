//! The tray: open, sync now, lock, quit — and a tooltip that says whether we're online and how
//! much is waiting to be sent.

use std::sync::Arc;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

use crate::state::AppState;
use crate::store;

pub const ID: &str = "house";

pub fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open The House", true, None::<&str>)?;
    let walkin = MenuItem::with_id(app, "walkin", "New walk-in", true, None::<&str>)?;
    let desk = MenuItem::with_id(app, "desk", "Front Desk", true, None::<&str>)?;
    let sync = MenuItem::with_id(app, "sync", "Sync now", true, None::<&str>)?;
    let lock = MenuItem::with_id(app, "lock", "Lock now", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &walkin, &desk, &PredefinedMenuItem::separator(app)?, &sync, &lock, &PredefinedMenuItem::separator(app)?, &quit])?;
    let mut b = TrayIconBuilder::with_id(ID).menu(&menu).show_menu_on_left_click(false).tooltip("The House");
    if let Some(icon) = app.default_window_icon() {
        b = b.icon(icon.clone());
    }
    b.on_menu_event(|app, e| match e.id().as_ref() {
        "open" => show_main(app),
        "walkin" => {
            show_main(app);
            let _ = app.emit("rb-navigate", "/reservations/new?walkin=1");
        }
        "desk" => {
            show_main(app);
            let _ = app.emit("rb-navigate", "/desk");
        }
        "sync" => app.state::<Arc<AppState>>().kick_sync(),
        "lock" => {
            show_main(app);
            let _ = app.emit("rb-lock", ());
        }
        "quit" => {
            let c = app.state::<Arc<AppState>>().config();
            if !(c.kiosk && c.locked) {
                app.exit(0);
            }
        }
        _ => {}
    })
    .on_tray_icon_event(|tray, e| {
        if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
            show_main(tray.app_handle());
        }
    })
    .build(app)?;
    Ok(())
}

pub fn refresh(st: &AppState) {
    let Some(app) = st.app.get() else { return };
    let Some(tray) = app.tray_by_id(ID) else { return };
    let db = st.db();
    let (waiting, failed) = store::outbox_counts(&db);
    let mut text = format!("The House — {}", if st.is_online() { "online" } else { "offline" });
    if let Some(user) = st.current_user() {
        if let Some(pulse) = store::cache_get(&db, &user, "/v1/admin/pulse").and_then(|c| serde_json::from_slice::<serde_json::Value>(&c.body).ok()) {
            let arr = pulse.pointer("/today/arrivals").or_else(|| pulse.get("arrivalsToday")).and_then(|v| v.as_i64());
            let inh = pulse.pointer("/today/inHouse").or_else(|| pulse.get("inHouse")).and_then(|v| v.as_i64());
            let dep = pulse.pointer("/today/departures").or_else(|| pulse.get("departuresToday")).and_then(|v| v.as_i64());
            if let (Some(a), Some(i)) = (arr, inh) {
                text.push_str(&format!(" · {a} arrivals · {i} in house"));
                if let Some(d) = dep {
                    text.push_str(&format!(" · {d} departures"));
                }
            }
        }
    }
    if waiting > 0 {
        text.push_str(&format!(" · {waiting} waiting to sync"));
    }
    if failed > 0 {
        text.push_str(&format!(" · {failed} need attention"));
    }
    if st.locked() {
        text.push_str(" · locked");
    }
    let _ = tray.set_tooltip(Some(text));
    if let Some(w) = app.get_webview_window("main") {
        let badge = waiting + failed;
        let _ = w.set_badge_count(if badge > 0 { Some(badge) } else { None });
    }
}
