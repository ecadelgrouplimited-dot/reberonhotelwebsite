//! The House Desktop — Reberon Hotel's staff app (Tauri 2).
//!
//! The House's own screens (apps/admin) run in the window. This Rust side owns everything that
//! must not live in a webview or must keep working without the internet:
//! - `net`     the API transport: passes in the OS keyring, refresh, offline answers, offline unlock
//! - `store`   the encrypted local store (SQLCipher): offline copies, the outbox, PIN verifiers
//! - `sync`    replays the outbox (exactly once, thanks to idempotency keys), heartbeat, warm-up
//! - `files`   print windows and automatic filing into Documents/Reberon
//! - `tray`    tray menu and status
//! See docs/desktop/.

mod backup;
mod devctl;
mod display;
#[cfg(test)]
mod e2e;
mod files;
mod fleet;
mod net;
mod pole;
mod print;
mod secrets;
mod state;
mod store;
mod sync;
mod tray;

use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, State};

use state::AppState;

type St<'a> = State<'a, Arc<AppState>>;

async fn blocking<T: Send + 'static>(st: &Arc<AppState>, f: impl FnOnce(&AppState) -> T + Send + 'static) -> Result<T, String> {
    let st = st.clone();
    tauri::async_runtime::spawn_blocking(move || f(&st)).await.map_err(|e| e.to_string())
}

/// A system notification, only when the window isn't in front (otherwise the House shows its own toast).
pub fn notify(st: &AppState, title: &str, body: &str) {
    use tauri_plugin_notification::NotificationExt;
    let Some(app) = st.app.get() else { return };
    let focused = app.get_webview_window("main").and_then(|w| w.is_focused().ok()).unwrap_or(false);
    if !focused {
        let _ = app.notification().builder().title(title).body(body).show();
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Info {
    version: &'static str,
    platform: &'static str,
    server: String,
    device_id: String,
    device_name: String,
    kiosk: bool,
    filing: bool,
    online: bool,
    user_id: Option<String>,
    user_name: Option<String>,
    locked: bool,
    waiting: i64,
    failed: i64,
    last_sync_at: Option<String>,
    warmed_at: Option<String>,
    cache: store::CacheStats,
    data_folder: String,
    display_auto: bool,
    display_monitor: Option<String>,
    offline_since: Option<String>,
    /// What the hotel manages on this computer (ADR-063); its keys are locked on This computer.
    managed: serde_json::Value,
}

#[tauri::command]
async fn desktop_info(st: St<'_>) -> Result<Info, String> {
    blocking(&st, |st| {
        let c = st.config();
        let db = st.db();
        let (waiting, failed) = store::outbox_counts(&db);
        let user_name = c.current_user.as_deref().and_then(|u| store::person_get(&db, u)).map(|(n, _)| n);
        Info {
            version: env!("CARGO_PKG_VERSION"),
            platform: std::env::consts::OS,
            server: c.server.clone(),
            device_id: c.device_id.clone(),
            device_name: c.device_name.clone(),
            kiosk: c.kiosk,
            filing: c.filing,
            online: st.is_online(),
            user_id: c.current_user.clone(),
            user_name,
            locked: c.locked,
            waiting,
            failed,
            last_sync_at: store::meta_get(&db, "lastSyncAt"),
            warmed_at: store::meta_get(&db, "warmedAt"),
            cache: store::cache_stats(&db, c.current_user.as_deref().unwrap_or("")),
            data_folder: st.dir.to_string_lossy().to_string(),
            display_auto: c.display_auto,
            display_monitor: c.display_monitor.clone(),
            offline_since: st.offline_since(),
            managed: c.managed.clone(),
        }
    })
    .await
}

/// Every `/v1/...` call from the screens.
#[tauri::command]
async fn api_request(st: St<'_>, req: net::Req) -> Result<net::Resp, String> {
    blocking(&st, move |st| net::handle(st, req)).await?
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NewOutboxItem {
    id: String,
    method: String,
    path: String,
    content_type: Option<String>,
    body: Option<String>,
    label: String,
    route: Option<String>,
}

#[tauri::command]
async fn outbox_add(st: St<'_>, item: NewOutboxItem) -> Result<store::OutboxRow, String> {
    blocking(&st, move |st| {
        let user = st.current_user().ok_or("Please sign in.")?;
        if !matches!(item.method.as_str(), "POST" | "PATCH" | "PUT" | "DELETE") || !item.path.starts_with('/') || item.path.starts_with("/auth/") {
            return Err("That change can’t be kept for later.".to_string());
        }
        let body = match &item.body {
            Some(b) => Some(net::unb64(b)?),
            None => None,
        };
        let row = {
            let db = st.db();
            let name = store::person_get(&db, &user).map(|(n, _)| n);
            store::outbox_add(
                &db,
                &store::NewItem { id: &item.id, user_id: &user, user_name: name.as_deref(), method: &item.method, path: &item.path, content_type: item.content_type.as_deref(), body: body.as_deref(), label: &item.label, route: item.route.as_deref() },
            )?
        };
        st.emit("rb-outbox", json!({ "type": "queued", "id": row.id, "label": row.label }));
        tray::refresh(st);
        st.kick_sync();
        Ok(row)
    })
    .await?
}

#[tauri::command]
async fn outbox_list(st: St<'_>) -> Result<Vec<store::OutboxRow>, String> {
    blocking(&st, |st| store::outbox_list(&st.db())).await
}

#[tauri::command]
async fn outbox_retry(st: St<'_>, id: Option<String>) -> Result<(), String> {
    blocking(&st, move |st| {
        store::outbox_retry(&st.db(), id.as_deref());
        st.emit("rb-outbox", json!({ "type": "changed" }));
        st.kick_sync();
    })
    .await
}

#[tauri::command]
async fn outbox_discard(st: St<'_>, id: String) -> Result<(), String> {
    blocking(&st, move |st| {
        store::outbox_delete(&st.db(), &id);
        st.emit("rb-outbox", json!({ "type": "changed" }));
        tray::refresh(st);
    })
    .await
}

/// Runs a sync pass now and waits for it.
#[tauri::command]
async fn sync_now(st: St<'_>) -> Result<serde_json::Value, String> {
    blocking(&st, |st| {
        let (done, failed, left) = sync::run(st);
        json!({ "done": done, "failed": failed, "left": left })
    })
    .await
}

#[tauri::command]
async fn cache_clear(st: St<'_>, everyone: Option<bool>) -> Result<(), String> {
    blocking(&st, move |st| {
        let user = st.current_user();
        store::cache_clear(&st.db(), if everyone.unwrap_or(false) { None } else { user.as_deref() });
    })
    .await
}

#[tauri::command]
async fn set_server(st: St<'_>, server: String) -> Result<String, String> {
    blocking(&st, move |st| {
        let s = server.trim().trim_end_matches('/').to_string();
        let local = s.starts_with("http://localhost") || s.starts_with("http://127.0.0.1");
        if !s.starts_with("https://") && !local {
            return Err("The server address must start with https://".into());
        }
        if store::outbox_counts(&st.db()).0 > 0 {
            return Err("Changes made offline are still waiting to be sent. Let them sync before changing the server.".into());
        }
        net::probe(st, &s)?;
        if s != st.server() {
            // Another server is another hotel: nothing of this one may carry over.
            let people: Vec<String> = {
                let db = st.db();
                let mut q = db.prepare("SELECT user_id FROM people").map_err(|e| e.to_string())?;
                let ids = q.query_map([], |r| r.get::<_, String>(0)).map(|it| it.flatten().collect()).unwrap_or_default();
                ids
            };
            for u in people.iter().chain(st.config().current_user.iter()) {
                st.secrets.delete(&format!("refresh:{u}"));
            }
            st.secrets.delete("terminal");
            st.access.lock().unwrap_or_else(|p| p.into_inner()).clear();
            {
                let db = st.db();
                let _ = db.execute_batch("DELETE FROM cache; DELETE FROM people; DELETE FROM verifiers; DELETE FROM outbox;");
            }
            st.update_config(|c| {
                c.server = s.clone();
                c.current_user = None;
                c.locked = false;
            });
            st.session_changed();
        }
        Ok(s)
    })
    .await?
}

#[tauri::command]
async fn set_device(st: St<'_>, app: AppHandle, name: Option<String>, kiosk: Option<bool>, filing: Option<bool>) -> Result<(), String> {
    if let Some(n) = &name {
        if n.trim().is_empty() || n.len() > 60 {
            return Err("Give this computer a name of up to 60 characters.".into());
        }
    }
    st.update_config(|c| {
        if let Some(n) = name {
            c.device_name = n.trim().to_string();
        }
        if let Some(k) = kiosk {
            c.kiosk = k;
        }
        if let Some(f) = filing {
            c.filing = f;
        }
    });
    if let Some(k) = kiosk {
        apply_kiosk(&app, k);
    }
    Ok(())
}

/// Till mode on this computer: the window goes full screen and can't be closed until the
/// person leaves till mode (PIN or password, checked in the House).
#[tauri::command]
async fn set_till(st: St<'_>, app: AppHandle, on: bool) -> Result<(), String> {
    st.update_config(|c| c.till = on);
    let kiosk = st.config().kiosk;
    apply_kiosk(&app, on || kiosk);
    Ok(())
}

fn apply_kiosk(app: &AppHandle, on: bool) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.set_fullscreen(on);
    }
}

/// `reberon://reservations/abc?x=1` → `/reservations/abc?x=1`
fn deep_path(url: &str) -> Option<String> {
    let rest = url.strip_prefix("reberon://")?;
    let p = format!("/{}", rest.trim_start_matches('/'));
    if p.contains("..") || p.starts_with("//") { None } else { Some(p) }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // First: a second launch (or a reberon:// link) goes to the window already open.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| tray::show_main(app)))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_log::Builder::default().level(log::LevelFilter::Info).build())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        tray::show_main(app);
                        let _ = app.emit("rb-palette", ());
                    }
                })
                .build(),
        )
        .setup(|app| {
            let dir = app.path().app_data_dir().expect("an app data folder");
            let st = Arc::new(AppState::new(dir).map_err(|e| Box::<dyn std::error::Error>::from(e))?);
            let _ = st.app.set(app.handle().clone());
            app.manage(st.clone());
            if let Err(e) = tray::build(app.handle()) {
                log::warn!("tray unavailable: {e}");
            }
            {
                use tauri_plugin_global_shortcut::GlobalShortcutExt;
                if let Err(e) = app.global_shortcut().register("CommandOrControl+Shift+Space") {
                    log::warn!("global shortcut unavailable (another app owns it): {e}");
                }
            }
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                #[cfg(any(target_os = "linux", all(debug_assertions, windows)))]
                if let Err(e) = app.deep_link().register_all() {
                    log::warn!("reberon:// links not registered: {e}");
                }
                let h = app.handle().clone();
                app.deep_link().on_open_url(move |ev| {
                    for url in ev.urls() {
                        if let Some(p) = deep_path(url.as_str()) {
                            tray::show_main(&h);
                            let _ = h.emit("rb-navigate", p);
                        }
                    }
                });
            }
            if st.config().kiosk || st.config().till {
                apply_kiosk(app.handle(), true);
            }
            // A kiosk can't be closed from the window (Alt+F4 / X): turn kiosk off in This computer first.
            if let Some(w) = app.get_webview_window("main") {
                let s = st.clone();
                let app_h = app.handle().clone();
                w.on_window_event(move |e| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                        let c = s.config();
                        if c.kiosk {
                            api.prevent_close();
                        }
                    }
                    // Closing The House closes everything with it (customer display, print windows).
                    if let tauri::WindowEvent::Destroyed = e {
                        app_h.exit(0);
                    }
                });
            }
            devctl::start(app.handle().clone());
            sync::start(app.handle().clone());
            fleet::start(app.handle().clone());
            backup::start(app.handle().clone());
            st.kick_sync();
            if st.config().display_auto {
                let h = app.handle().clone();
                let mon = st.config().display_monitor;
                // After the main window has found its monitor.
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(1500));
                    let h2 = h.clone();
                    let _ = h.run_on_main_thread(move || {
                        if let Err(e) = display::open(&h2, mon) {
                            log::warn!("customer display: {e}");
                        }
                    });
                });
            }
            tray::refresh(&st);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            desktop_info,
            fleet::fleet_till,
            api_request,
            outbox_add,
            outbox_list,
            outbox_retry,
            outbox_discard,
            sync_now,
            cache_clear,
            set_server,
            set_device,
            set_till,
            files::save_file,
            files::copy_saved,
            files::recent_files,
            files::open_saved,
            files::documents_folder,
            files::open_print,
            files::print_job,
            files::print_done,
            files::print_window,
            files::print_close,
            files::filing_get,
            files::filing_set,
            print::printers_get,
            print::printers_save,
            print::print_slip,
            print::print_test,
            print::drawer_no_sale,
            print::drawer_sale,
            pole::pole_get,
            pole::pole_save,
            pole::pole_test,
            pole::pole_show,
            display::display_monitors,
            display::display_open,
            display::display_close,
            display::display_auto,
            display::open_window,
            backup::backups_list,
            backup::backup_now,
            backup::backup_restore,
            backup::backup_export,
            devctl::dev_log,
        ])
        .build(tauri::generate_context!())
        .expect("error while building The House")
        .run(|app, event| {
            // Closing the print windows mustn't end the app; closing the main window does.
            if let tauri::RunEvent::ExitRequested { .. } = event {
                let st = app.state::<Arc<AppState>>();
                let _ = st.db().execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
            }
        });
}

#[cfg(test)]
mod tests {
    use super::deep_path;

    #[test]
    fn deep_links() {
        assert_eq!(deep_path("reberon://reservations/abc?x=1").as_deref(), Some("/reservations/abc?x=1"));
        assert_eq!(deep_path("reberon:///desk").as_deref(), Some("/desk"));
        assert_eq!(deep_path("reberon://../etc"), None);
        assert_eq!(deep_path("https://x"), None);
    }
}
