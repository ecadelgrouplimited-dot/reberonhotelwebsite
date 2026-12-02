//! Encrypted backups of the offline store (`backups/house-YYYYMMDD-HHMMSS.db`).
//!
//! Made every 6 hours (and on demand) with `sqlcipher_export` — the copy is encrypted with the
//! same key, which lives only in this computer's credential store. The newest 10 are kept.
//! Restoring never loses work: changes still waiting in the outbox are carried over into the
//! restored store (and sending them twice is harmless — the server answers each key once).

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::state::AppState;
use crate::store;

const KEEP: usize = 10;
pub const EVERY: Duration = Duration::from_secs(6 * 3600);

fn dir(st: &AppState) -> PathBuf {
    st.dir.join("backups")
}

fn sql_str(p: &Path) -> String {
    p.to_string_lossy().replace('\'', "''")
}

/// Makes one backup now. Returns its path.
pub fn make(st: &AppState) -> Result<PathBuf, String> {
    let d = dir(st);
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    let stamp = chrono::Utc::now().format("%Y%m%d-%H%M%S").to_string();
    let mut path = d.join(format!("house-{stamp}.db"));
    let mut n = 2;
    while path.exists() {
        path = d.join(format!("house-{stamp}-{n}.db"));
        n += 1;
    }
    let key = st.secrets.get("db-key").ok_or("The store’s key is missing.")?;
    {
        let db = st.db();
        db.execute_batch(&format!("ATTACH DATABASE '{}' AS bk KEY \"x'{key}'\"; SELECT sqlcipher_export('bk'); DETACH DATABASE bk;", sql_str(&path))).map_err(|e| {
            let _ = std::fs::remove_file(&path);
            format!("The backup failed: {e}")
        })?;
        let v: i64 = db.pragma_query_value(None, "user_version", |r| r.get(0)).unwrap_or(0);
        // sqlcipher_export doesn't copy the schema version; the restored store must know it.
        if let Ok(c) = rusqlite::Connection::open(&path) {
            let _ = c.pragma_update(None, "key", format!("x'{key}'"));
            let _ = c.pragma_update(None, "user_version", v);
        }
    }
    prune(&d);
    store::meta_set(&st.db(), "backupAt", &store::now());
    Ok(path)
}

fn prune(d: &Path) {
    let mut files: Vec<PathBuf> = std::fs::read_dir(d).map(|rd| rd.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "db")).collect()).unwrap_or_default();
    files.sort();
    while files.len() > KEEP {
        let _ = std::fs::remove_file(files.remove(0));
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    name: String,
    bytes: u64,
    made_at: String,
}

fn list(st: &AppState) -> Vec<BackupInfo> {
    let mut out: Vec<BackupInfo> = std::fs::read_dir(dir(st))
        .map(|rd| {
            rd.flatten()
                .filter(|e| e.path().extension().is_some_and(|x| x == "db"))
                .map(|e| {
                    let name = e.file_name().to_string_lossy().to_string();
                    let made_at = chrono::NaiveDateTime::parse_from_str(name.trim_start_matches("house-").trim_end_matches(".db").get(..15).unwrap_or(""), "%Y%m%d-%H%M%S").map(|t| t.and_utc().to_rfc3339()).unwrap_or_default();
                    BackupInfo { bytes: e.metadata().map(|m| m.len()).unwrap_or(0), name, made_at }
                })
                .collect()
        })
        .unwrap_or_default();
    out.sort_by(|a, b| b.name.cmp(&a.name));
    out
}

/// Replaces the store with a backup, carrying over every change still waiting to be sent.
pub fn restore(st: &AppState, name: &str) -> Result<(), String> {
    if name.contains('/') || name.contains('\\') || name.contains("..") || !name.ends_with(".db") {
        return Err("Not a backup of this computer.".into());
    }
    let src = dir(st).join(name);
    if !src.exists() {
        return Err("That backup is no longer there.".into());
    }
    let key = st.secrets.get("db-key").ok_or("The store’s key is missing.")?;
    // A safety copy of how things are now, first.
    make(st)?;
    let live = st.dir.join("house.db");
    let staged = st.dir.join("house.restoring.db");
    let _ = std::fs::remove_file(&staged);
    std::fs::copy(&src, &staged).map_err(|e| format!("Couldn’t read the backup: {e}"))?;
    {
        let mut db = st.db_mut();
        // Unsent changes from the current store go into the restored one.
        db.execute_batch(&format!(
            "ATTACH DATABASE '{}' AS r KEY \"x'{key}'\"; INSERT OR IGNORE INTO r.outbox SELECT * FROM main.outbox; DETACH DATABASE r;",
            sql_str(&staged)
        ))
        .map_err(|e| {
            let _ = std::fs::remove_file(&staged);
            format!("That backup can’t be opened on this computer: {e}")
        })?;
        // Swap files under the lock, then reopen.
        let placeholder = rusqlite::Connection::open_in_memory().map_err(|e| e.to_string())?;
        drop(std::mem::replace(&mut *db, placeholder));
        for ext in ["-wal", "-shm"] {
            let _ = std::fs::remove_file(st.dir.join(format!("house.db{ext}")));
        }
        std::fs::rename(&staged, &live).map_err(|e| format!("Couldn’t restore: {e}"))?;
        *db = store::open(&st.dir, &st.secrets)?;
    }
    log::warn!("offline store restored from {name}");
    st.kick_sync();
    Ok(())
}

pub fn start(app: AppHandle) {
    std::thread::Builder::new()
        .name("house-backup".into())
        .spawn(move || loop {
            std::thread::sleep(Duration::from_secs(120));
            let st = app.state::<Arc<AppState>>();
            let due = store::meta_get(&st.db(), "backupAt").and_then(|t| chrono::DateTime::parse_from_rfc3339(&t).ok()).map(|t| chrono::Utc::now().signed_duration_since(t).num_seconds() >= EVERY.as_secs() as i64).unwrap_or(true);
            if due {
                if let Err(e) = make(&st) {
                    log::warn!("backup: {e}");
                }
            }
            std::thread::sleep(Duration::from_secs(3600));
        })
        .expect("spawn backup thread");
}

type St<'a> = tauri::State<'a, Arc<AppState>>;

#[tauri::command]
pub async fn backups_list(st: St<'_>) -> Result<Vec<BackupInfo>, String> {
    Ok(list(&st))
}

#[tauri::command]
pub async fn backup_now(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || make(&app.state::<Arc<AppState>>()).map(|p| p.file_name().unwrap_or_default().to_string_lossy().to_string())).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn backup_restore(app: AppHandle, name: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || restore(&app.state::<Arc<AppState>>(), &name)).await.map_err(|e| e.to_string())?
}

/// A copy into Documents/Reberon/Backups — to put on a USB stick. Still encrypted: it opens only
/// on this computer (the key stays in its credential store).
#[tauri::command]
pub async fn backup_export(app: AppHandle, name: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let st = app.state::<Arc<AppState>>();
        if name.contains('/') || name.contains('\\') || name.contains("..") {
            return Err("Not a backup of this computer.".to_string());
        }
        let src = dir(&st).join(&name);
        let docs = app.path().document_dir().map_err(|e| e.to_string())?.join("Reberon").join("Backups");
        std::fs::create_dir_all(&docs).map_err(|e| e.to_string())?;
        let dest = docs.join(&name);
        std::fs::copy(&src, &dest).map_err(|e| format!("Couldn’t copy the backup: {e}"))?;
        Ok(dest.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backup_and_restore_keep_unsent_changes() {
        let tmp = std::env::temp_dir().join(format!("house-backup-test-{}", uuid::Uuid::new_v4().simple()));
        std::env::set_var("REBERON_HOUSE_KEYRING_SERVICE", "com.reberonhotel.house.test");
        let st = AppState::new(tmp.clone()).unwrap();
        let add = |id: &str| {
            store::outbox_add(&st.db(), &store::NewItem { id, user_id: "u", user_name: None, method: "POST", path: "/x", content_type: None, body: Some(id.as_bytes()), label: "t", route: None }).unwrap();
        };
        add("before");
        let b = make(&st).unwrap();
        add("after");
        store::cache_put(&st.db(), "u", "/v1/admin/x", 200, "application/json", b"{}");
        restore(&st, &b.file_name().unwrap().to_string_lossy()).unwrap();
        let ids: Vec<String> = store::outbox_list(&st.db()).into_iter().map(|r| r.id).collect();
        assert!(ids.contains(&"before".to_string()) && ids.contains(&"after".to_string()), "lost an unsent change: {ids:?}");
        assert!(store::cache_get(&st.db(), "u", "/v1/admin/x").is_none(), "store wasn't replaced");
        assert!(list(&st).len() >= 2, "the safety copy is kept");
        st.secrets.delete("db-key");
        let _ = std::fs::remove_dir_all(tmp);
    }
}
