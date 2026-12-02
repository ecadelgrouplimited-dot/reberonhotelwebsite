//! Background work: send the outbox, watch the connection, keep the offline copy fresh.
//!
//! The outbox is replayed oldest-first, one item at a time, each with its own Idempotency-Key
//! (the item id, fixed when the change was made). The server stores the answer to every key for
//! 7 days, so a change sent twice — a dropped connection after the server saved it, a crash
//! mid-sync, two windows — is applied once. Each change is sent as the person who made it.

use std::collections::HashSet;
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

use serde_json::json;
use tauri::{AppHandle, Manager};

use crate::net::{self, Pass};
use crate::state::{lock, AppState};
use crate::store;

const SYNC_EVERY: Duration = Duration::from_secs(20);
const HEARTBEAT: Duration = Duration::from_secs(15);
const WARM_EVERY: Duration = Duration::from_secs(10 * 60);
const CHANGES_EVERY: Duration = Duration::from_secs(60);

pub fn start(app: AppHandle) {
    let (tx, rx) = mpsc::channel::<()>();
    *lock(&app.state::<Arc<AppState>>().kick) = Some(tx);

    let a = app.clone();
    std::thread::Builder::new()
        .name("house-sync".into())
        .spawn(move || loop {
            match rx.recv_timeout(SYNC_EVERY) {
                Ok(()) | Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => return,
            }
            // A burst of changes becomes one pass.
            std::thread::sleep(Duration::from_millis(300));
            while rx.try_recv().is_ok() {}
            let st = a.state::<Arc<AppState>>();
            run(&st);
        })
        .expect("spawn sync thread");

    let a = app.clone();
    std::thread::Builder::new()
        .name("house-heartbeat".into())
        .spawn(move || {
            let mut last_warm = Instant::now() - WARM_EVERY + Duration::from_secs(30);
            let mut last_changes = Instant::now();
            loop {
                let st = a.state::<Arc<AppState>>();
                let ok = st.http.get(format!("{}/v1/health", st.server())).timeout(Duration::from_secs(6)).send().map(|r| r.status().is_success()).unwrap_or(false);
                st.set_online(ok);
                if !ok {
                    fallback_server(&st);
                }
                if ok && last_warm.elapsed() >= WARM_EVERY {
                    last_warm = Instant::now();
                    last_changes = Instant::now();
                    warm(&st);
                } else if ok && last_changes.elapsed() >= CHANGES_EVERY {
                    last_changes = Instant::now();
                    refresh_changed(&st);
                }
                std::thread::sleep(HEARTBEAT);
            }
        })
        .expect("spawn heartbeat thread");
}

fn has_uuid(s: &str) -> bool {
    s.split(|c: char| c == '/' || c == '?' || c == '&' || c == '=').any(|p| p.len() == 36 && p.chars().filter(|c| *c == '-').count() == 4)
}

/// Every minute: what changed on the server since last time (`GET /v1/admin/sync/changes`), and
/// re-fetch only the saved answers that are now out of date — those about a changed record, and
/// the lists this person used most recently.
fn refresh_changed(st: &AppState) {
    let Some(user) = st.current_user() else { return };
    if st.locked() {
        return;
    }
    let key = format!("changes:{user}");
    let Some(since) = store::meta_get(&st.db(), &key) else {
        store::meta_set(&st.db(), &key, &store::now());
        return;
    };
    let path = format!("/v1/admin/sync/changes?since={}", since.replace('+', "%2B"));
    let Ok(raw) = net::authed(st, &user, "GET", &path, &[], None) else { return };
    if raw.status != 200 {
        return;
    }
    let v: serde_json::Value = serde_json::from_slice(&raw.body).unwrap_or_default();
    let changes = v.get("changes").and_then(|c| c.as_array()).cloned().unwrap_or_default();
    let mut ids: Vec<String> = Vec::new();
    let mut deleted_ids: Vec<String> = Vec::new();
    for x in &changes {
        if let Some(id) = x.get("id").and_then(|i| i.as_str()).map(str::to_lowercase) {
            if x.get("deleted").and_then(|d| d.as_bool()).unwrap_or(false) {
                deleted_ids.push(id.clone());
            }
            ids.push(id);
        }
    }
    if let Some(now) = v.get("now").and_then(|n| n.as_str()) {
        store::meta_set(&st.db(), &key, now);
    }
    if ids.is_empty() {
        return;
    }
    if !deleted_ids.is_empty() {
        let db = st.db();
        for did in &deleted_ids {
            let _ = db.execute("DELETE FROM cache WHERE owner = ?1 AND lower(key) LIKE ?2", rusqlite::params![&user, format!("%{did}%")]);
        }
    }
    let recent = store::cache_recent(&st.db(), &user, 200);
    let mut lists = 0;
    let stale: Vec<String> = recent
        .into_iter()
        .filter(|k| k.starts_with("/v1/admin/") && !k.starts_with("/v1/admin/sync/"))
        .filter(|k| {
            let low = k.to_lowercase();
            if ids.iter().any(|id| low.contains(id.as_str())) {
                return true;
            }
            if !has_uuid(k) && lists < 25 {
                lists += 1;
                return true;
            }
            false
        })
        .collect();
    for k in stale {
        if !st.is_online() || st.current_user().as_deref() != Some(user.as_str()) {
            return;
        }
        if let Ok(raw) = net::authed(st, &user, "GET", &k, &[], None) {
            if raw.status == 200 {
                let ct = raw.header("content-type").unwrap_or("application/json").to_string();
                store::cache_put(&st.db(), &user, &k, 200, &ct, &raw.body);
            }
        }
    }
    st.emit("rb-data-changed", serde_json::json!({ "count": ids.len() }));
    crate::tray::refresh(st);
}

/// Release builds start on api.reberonhotel.com. Until someone signs in on this computer, if that
/// address can't be reached but the website's own `/v1` (which proxies to the same API) can, use
/// that instead — premises PCs then work with no setup even while a certificate is being fixed.
fn fallback_server(st: &AppState) {
    if st.current_user().is_some() || cfg!(debug_assertions) {
        return;
    }
    let current = st.server();
    for candidate in crate::state::SERVER_CANDIDATES {
        if *candidate == current {
            continue;
        }
        let ok = st.http.get(format!("{candidate}/v1/health")).timeout(Duration::from_secs(6)).send().map(|r| r.status().is_success()).unwrap_or(false);
        if ok {
            log::warn!("{current} can't be reached; using {candidate}");
            st.update_config(|c| c.server = candidate.to_string());
            st.session_changed();
            return;
        }
    }
}

/// Re-fetches the screens' data this person used recently, so the offline copy is never old.
fn warm(st: &AppState) {
    store::cache_prune(&st.db());
    let Some(user) = st.current_user() else { return };
    if st.locked() {
        return;
    }
    let keys = store::cache_recent(&st.db(), &user, 80);
    for key in keys {
        if !st.is_online() || st.current_user().as_deref() != Some(user.as_str()) || st.locked() {
            return;
        }
        if !key.starts_with("/v1/admin/") {
            continue;
        }
        match net::authed(st, &user, "GET", &key, &[], None) {
            Ok(raw) if raw.status == 200 => {
                let ct = raw.header("content-type").unwrap_or("application/json").to_string();
                store::cache_put(&st.db(), &user, &key, 200, &ct, &raw.body);
            }
            Ok(raw) if raw.status == 401 => return,
            Ok(_) => {}
            Err(_) => return,
        }
        std::thread::sleep(Duration::from_millis(120));
    }
    store::meta_set(&st.db(), "warmedAt", &store::now());
}

fn code(body: &[u8]) -> Option<String> {
    serde_json::from_slice::<serde_json::Value>(body).ok().and_then(|v| v.get("code").and_then(|c| c.as_str()).map(str::to_string))
}

fn detail(body: &[u8], status: u16) -> String {
    serde_json::from_slice::<serde_json::Value>(body).ok().and_then(|v| v.get("detail").and_then(|d| d.as_str()).map(str::to_string)).unwrap_or_else(|| format!("The server said {status}"))
}

/// One pass over the outbox. Returns (sent, failed, still waiting).
pub fn run(st: &AppState) -> (u32, u32, i64) {
    let Ok(_g) = st.sync_gate.try_lock() else { return (0, 0, store::outbox_counts(&st.db()).0) };
    let mut done = 0u32;
    let mut failed = 0u32;
    let mut skip: Vec<String> = vec![];
    let mut blocked_users: HashSet<String> = HashSet::new();
    let mut started = false;
    loop {
        let next = store::outbox_next(&st.db(), &skip);
        let Some((item, body)) = next else { break };
        if blocked_users.contains(&item.user_id) {
            skip.push(item.id);
            continue;
        }
        if !started {
            started = true;
            let total = store::outbox_counts(&st.db()).0;
            st.emit("rb-outbox", json!({ "type": "sync-start", "total": total }));
        }
        store::outbox_mark(&st.db(), &item.id, "syncing", None);
        let mut headers = vec![("idempotency-key".to_string(), item.id.clone()), ("x-offline-queued-at".to_string(), item.created_at.clone())];
        if let Some(ct) = &item.content_type {
            headers.push(("content-type".into(), ct.clone()));
        }
        if item.overwrite {
            headers.push(("x-offline-overwrite".into(), "1".into()));
        }
        let path = format!("/v1/admin{}", item.path);
        let request: serde_json::Value = body.as_deref().filter(|b| b.len() <= 256 * 1024).and_then(|b| serde_json::from_slice(b).ok()).unwrap_or(serde_json::Value::Null);
        // Signed as the person who made the change, whoever is at the screen now.
        let res = match net::access_for(st, &item.user_id) {
            Ok(Pass::Expired) => {
                store::outbox_mark(&st.db(), &item.id, "pending", Some("Waiting for its author to sign in again"));
                blocked_users.insert(item.user_id.clone());
                skip.push(item.id.clone());
                st.emit("rb-outbox", json!({ "type": "auth-required", "userId": item.user_id, "userName": item.user_name }));
                continue;
            }
            Ok(Pass::Token(_)) => net::authed(st, &item.user_id, &item.method, &path, &headers, body),
            Err(e) => Err(e),
        };
        match res {
            Err(e) => {
                log::info!("sync paused, no connection: {}", e.0);
                store::outbox_mark(&st.db(), &item.id, "pending", None);
                break;
            }
            Ok(raw) if (200..300).contains(&raw.status) => {
                store::outbox_delete(&st.db(), &item.id);
                done += 1;
                // The server's answer travels with the event (small ones), so the desktop can act on
                // what it created — e.g. print the kitchen ticket of an order taken offline.
                let response: serde_json::Value = if raw.body.len() <= 256 * 1024 { serde_json::from_slice(&raw.body).unwrap_or(serde_json::Value::Null) } else { serde_json::Value::Null };
                st.emit("rb-outbox", json!({ "type": "item-synced", "id": item.id, "label": item.label, "method": item.method, "path": item.path, "request": request, "response": response }));
            }
            Ok(raw) if raw.status == 401 => {
                store::outbox_mark(&st.db(), &item.id, "pending", Some("Waiting for its author to sign in again"));
                blocked_users.insert(item.user_id.clone());
                skip.push(item.id.clone());
                st.emit("rb-outbox", json!({ "type": "auth-required", "userId": item.user_id, "userName": item.user_name }));
            }
            Ok(raw) if raw.status >= 500 || raw.status == 429 || raw.status == 408 => {
                store::outbox_mark(&st.db(), &item.id, "pending", Some(&format!("The server said {} — will try again", raw.status)));
                break;
            }
            Ok(raw) if raw.status == 409 && code(&raw.body).as_deref() == Some("EDITED_ELSEWHERE") => {
                let why = detail(&raw.body, raw.status);
                log::info!("outbox item {} conflicts: {}", item.id, why);
                store::outbox_mark_conflict(&st.db(), &item.id, &why);
                failed += 1;
                st.emit("rb-outbox", json!({ "type": "item-failed", "id": item.id, "label": item.label, "error": why, "conflict": true }));
            }
            Ok(raw) => {
                let why = detail(&raw.body, raw.status);
                log::warn!("outbox item {} refused: {} {}", item.id, raw.status, why);
                store::outbox_mark(&st.db(), &item.id, "failed", Some(&why));
                failed += 1;
                st.emit("rb-outbox", json!({ "type": "item-failed", "id": item.id, "label": item.label, "error": why }));
            }
        }
    }
    let left = store::outbox_counts(&st.db()).0;
    if done > 0 {
        store::meta_set(&st.db(), "lastSyncAt", &store::now());
    }
    if started {
        st.emit("rb-outbox", json!({ "type": "sync-done", "done": done, "failed": failed, "left": left }));
        if done > 0 {
            crate::notify(st, "Offline changes sent", &format!("{done} change{} reached the server{}.", if done == 1 { "" } else { "s" }, if failed > 0 { format!(", {failed} need attention") } else { String::new() }));
        }
    }
    crate::tray::refresh(st);
    (done, failed, left)
}
