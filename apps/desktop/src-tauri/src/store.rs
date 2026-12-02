//! The encrypted local store (SQLCipher). Its key is a random 256-bit value kept in the OS
//! credential store; the file on disk is unreadable without it.
//!
//! Tables
//! - `cache`     the last good answer to every GET a person has opened (per person), so screens
//!               open offline. Bounded and pruned.
//! - `outbox`    writes made offline, replayed oldest-first with their Idempotency-Key = `id`
//!               (the server applies each exactly once, however many times it is sent).
//! - `people`    the `me` record of everyone who has signed in here (for offline PIN switching).
//! - `verifiers` PBKDF2 hashes of PINs/passwords that unlocked online, for offline unlock.
//! - `meta`      small key/value facts (last sync time, …).

use std::path::Path;

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

use crate::secrets::Secrets;

const MIGRATIONS: &[&str] = &[
    // 1
    r#"
    CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS cache (
        user_id TEXT NOT NULL,
        key TEXT NOT NULL,
        status INTEGER NOT NULL,
        content_type TEXT NOT NULL,
        body BLOB NOT NULL,
        fetched_at TEXT NOT NULL,
        used_at TEXT NOT NULL,
        PRIMARY KEY (user_id, key)
    );
    CREATE INDEX IF NOT EXISTS cache_used ON cache(user_id, used_at);
    CREATE TABLE IF NOT EXISTS outbox (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        user_name TEXT,
        method TEXT NOT NULL,
        path TEXT NOT NULL,
        content_type TEXT,
        body BLOB,
        fingerprint TEXT NOT NULL,
        label TEXT NOT NULL,
        route TEXT,
        created_at TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending',
        error TEXT,
        failed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS outbox_order ON outbox(status, created_at);
    CREATE TABLE IF NOT EXISTS people (
        user_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        me TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS verifiers (
        user_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        salt BLOB NOT NULL,
        hash BLOB NOT NULL,
        rounds INTEGER NOT NULL,
        failures INTEGER NOT NULL DEFAULT 0,
        blocked_until TEXT,
        PRIMARY KEY (user_id, kind)
    );
    "#,
    // 2 — "edited elsewhere": a refused stale offline edit, and the person's choice to apply it anyway.
    r#"
    ALTER TABLE outbox ADD COLUMN conflict INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE outbox ADD COLUMN overwrite INTEGER NOT NULL DEFAULT 0;
    "#,
];

pub fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Opens (or creates) the store. If the key was lost (credential store reset), the old file is
/// set aside, never deleted, and a fresh store is made — the app still starts.
pub fn open(dir: &Path, secrets: &Secrets) -> Result<Connection, String> {
    let path = dir.join("house.db");
    let key = match secrets.get("db-key") {
        Some(k) => k,
        None => {
            let mut raw = [0u8; 32];
            getrandom::getrandom(&mut raw).map_err(|e| e.to_string())?;
            let k = hex(&raw);
            if path.exists() {
                let aside = dir.join(format!("house-unreadable-{}.db", chrono::Utc::now().format("%Y%m%d%H%M%S")));
                log::error!("store key missing; setting the old store aside as {}", aside.display());
                let _ = std::fs::rename(&path, aside);
            }
            secrets.set("db-key", &k);
            k
        }
    };
    let conn = Connection::open(&path).map_err(|e| format!("Couldn't open the offline store: {e}"))?;
    conn.pragma_update(None, "key", format!("x'{key}'")).map_err(|e| e.to_string())?;
    // Fails here (not later) if the key doesn't match.
    if conn.query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get::<_, i64>(0)).is_err() {
        drop(conn);
        let aside = dir.join(format!("house-unreadable-{}.db", chrono::Utc::now().format("%Y%m%d%H%M%S")));
        log::error!("store key doesn't match; setting the old store aside as {}", aside.display());
        std::fs::rename(&path, &aside).map_err(|e| e.to_string())?;
        let conn = Connection::open(&path).map_err(|e| e.to_string())?;
        conn.pragma_update(None, "key", format!("x'{key}'")).map_err(|e| e.to_string())?;
        return migrate(conn);
    }
    migrate(conn)
}

fn migrate(conn: Connection) -> Result<Connection, String> {
    conn.pragma_update(None, "journal_mode", "WAL").map_err(|e| e.to_string())?;
    conn.pragma_update(None, "synchronous", "NORMAL").map_err(|e| e.to_string())?;
    conn.busy_timeout(std::time::Duration::from_secs(5)).map_err(|e| e.to_string())?;
    let version: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0)).map_err(|e| e.to_string())?;
    for (i, sql) in MIGRATIONS.iter().enumerate().skip(version as usize) {
        conn.execute_batch(&format!("BEGIN; {sql}; PRAGMA user_version = {}; COMMIT;", i + 1)).map_err(|e| format!("Store upgrade {} failed: {e}", i + 1))?;
    }
    Ok(conn)
}

// ───────────────────────── meta ─────────────────────────

pub fn meta_get(c: &Connection, k: &str) -> Option<String> {
    c.query_row("SELECT v FROM meta WHERE k = ?1", [k], |r| r.get(0)).optional().ok().flatten()
}

pub fn meta_set(c: &Connection, k: &str, v: &str) {
    let _ = c.execute("INSERT INTO meta(k, v) VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v = excluded.v", params![k, v]);
}

// ───────────────────────── cache ─────────────────────────

/// Big answers (exports, images) are not worth keeping.
const CACHE_MAX_BODY: usize = 6 * 1024 * 1024;

pub struct Cached {
    pub content_type: String,
    pub body: Vec<u8>,
    pub fetched_at: String,
}

pub fn cache_put(c: &Connection, user: &str, key: &str, status: u16, content_type: &str, body: &[u8]) {
    if body.len() > CACHE_MAX_BODY {
        return;
    }
    let t = now();
    let _ = c.execute(
        "INSERT INTO cache(user_id, key, status, content_type, body, fetched_at, used_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)
         ON CONFLICT(user_id, key) DO UPDATE SET status = excluded.status, content_type = excluded.content_type, body = excluded.body, fetched_at = excluded.fetched_at, used_at = excluded.used_at",
        params![user, key, status, content_type, body, t],
    );
}

pub fn cache_get(c: &Connection, user: &str, key: &str) -> Option<Cached> {
    let row = c
        .query_row("SELECT content_type, body, fetched_at FROM cache WHERE user_id = ?1 AND key = ?2", params![user, key], |r| {
            Ok(Cached { content_type: r.get(0)?, body: r.get(1)?, fetched_at: r.get(2)? })
        })
        .optional()
        .ok()
        .flatten()?;
    let _ = c.execute("UPDATE cache SET used_at = ?3 WHERE user_id = ?1 AND key = ?2", params![user, key, now()]);
    Some(row)
}

/// The GETs a person used most recently: kept fresh in the background while online.
pub fn cache_recent(c: &Connection, user: &str, limit: i64) -> Vec<String> {
    let mut st = match c.prepare("SELECT key FROM cache WHERE user_id = ?1 AND used_at > ?2 ORDER BY used_at DESC LIMIT ?3") {
        Ok(s) => s,
        Err(_) => return vec![],
    };
    let since = (chrono::Utc::now() - chrono::Duration::days(3)).to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    st.query_map(params![user, since, limit], |r| r.get::<_, String>(0)).map(|it| it.flatten().collect()).unwrap_or_default()
}

#[derive(Serialize)]
pub struct CacheStats {
    pub entries: i64,
    pub bytes: i64,
    pub newest: Option<String>,
}

pub fn cache_stats(c: &Connection, user: &str) -> CacheStats {
    c.query_row("SELECT count(*), coalesce(sum(length(body)), 0), max(fetched_at) FROM cache WHERE user_id = ?1", [user], |r| {
        Ok(CacheStats { entries: r.get(0)?, bytes: r.get(1)?, newest: r.get(2)? })
    })
    .unwrap_or(CacheStats { entries: 0, bytes: 0, newest: None })
}

pub fn cache_clear(c: &Connection, user: Option<&str>) {
    match user {
        Some(u) => {
            let _ = c.execute("DELETE FROM cache WHERE user_id = ?1", [u]);
        }
        None => {
            let _ = c.execute("DELETE FROM cache", []);
        }
    }
}

/// Drops copies nobody has opened for 30 days, and keeps each person under ~250 MB.
pub fn cache_prune(c: &Connection) {
    let old = (chrono::Utc::now() - chrono::Duration::days(30)).to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let _ = c.execute("DELETE FROM cache WHERE used_at < ?1", [old]);
    let _ = c.execute(
        "DELETE FROM cache WHERE rowid IN (
            SELECT rowid FROM (
                SELECT rowid, sum(length(body)) OVER (PARTITION BY user_id ORDER BY used_at DESC) AS running FROM cache
            ) WHERE running > 262144000
        )",
        [],
    );
}

// ───────────────────────── people ─────────────────────────

pub fn person_put(c: &Connection, me_json: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(me_json).ok()?;
    let id = v.get("id")?.as_str()?.to_string();
    let name = v.get("name").and_then(|n| n.as_str()).unwrap_or("").to_string();
    let _ = c.execute(
        "INSERT INTO people(user_id, name, me, updated_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(user_id) DO UPDATE SET name = excluded.name, me = excluded.me, updated_at = excluded.updated_at",
        params![id, name, me_json, now()],
    );
    Some(id)
}

pub fn person_get(c: &Connection, user: &str) -> Option<(String, String)> {
    c.query_row("SELECT name, me FROM people WHERE user_id = ?1", [user], |r| Ok((r.get(0)?, r.get(1)?))).optional().ok().flatten()
}

pub fn person_forget(c: &Connection, user: &str) {
    let _ = c.execute("DELETE FROM people WHERE user_id = ?1", [user]);
    let _ = c.execute("DELETE FROM verifiers WHERE user_id = ?1", [user]);
    let _ = c.execute("DELETE FROM cache WHERE user_id = ?1", [user]);
}

// ───────────────────────── verifiers ─────────────────────────

const ROUNDS: u32 = 210_000;
const MAX_FAILURES: i64 = 5;
const BLOCK_MINUTES: i64 = 15;

fn derive(secret: &str, salt: &[u8], rounds: u32) -> Vec<u8> {
    let mut out = [0u8; 32];
    pbkdf2::pbkdf2_hmac::<sha2::Sha256>(secret.as_bytes(), salt, rounds, &mut out);
    out.to_vec()
}

pub fn verifier_set(c: &Connection, user: &str, kind: &str, secret: &str) {
    let mut salt = [0u8; 16];
    if getrandom::getrandom(&mut salt).is_err() {
        return;
    }
    let hash = derive(secret, &salt, ROUNDS);
    let _ = c.execute(
        "INSERT INTO verifiers(user_id, kind, salt, hash, rounds, failures, blocked_until) VALUES (?1, ?2, ?3, ?4, ?5, 0, NULL)
         ON CONFLICT(user_id, kind) DO UPDATE SET salt = excluded.salt, hash = excluded.hash, rounds = excluded.rounds, failures = 0, blocked_until = NULL",
        params![user, kind, salt.to_vec(), hash, ROUNDS],
    );
}

pub fn verifier_delete(c: &Connection, user: &str, kind: &str) {
    let _ = c.execute("DELETE FROM verifiers WHERE user_id = ?1 AND kind = ?2", params![user, kind]);
}

pub enum Verdict {
    Ok,
    Wrong { left: i64 },
    Blocked,
    Unknown,
}

/// Offline unlock. Five wrong tries block that person here for 15 minutes.
pub fn verifier_check(c: &Connection, user: &str, kind: &str, secret: &str) -> Verdict {
    let row: Option<(Vec<u8>, Vec<u8>, u32, i64, Option<String>)> = c
        .query_row("SELECT salt, hash, rounds, failures, blocked_until FROM verifiers WHERE user_id = ?1 AND kind = ?2", params![user, kind], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
        })
        .optional()
        .ok()
        .flatten();
    let Some((salt, hash, rounds, failures, blocked)) = row else { return Verdict::Unknown };
    if let Some(b) = blocked {
        if b > now() {
            return Verdict::Blocked;
        }
    }
    let got = derive(secret, &salt, rounds);
    // Constant-time compare.
    let same = got.len() == hash.len() && got.iter().zip(&hash).fold(0u8, |a, (x, y)| a | (x ^ y)) == 0;
    if same {
        let _ = c.execute("UPDATE verifiers SET failures = 0, blocked_until = NULL WHERE user_id = ?1 AND kind = ?2", params![user, kind]);
        return Verdict::Ok;
    }
    let failures = failures + 1;
    let blocked_until = if failures >= MAX_FAILURES {
        Some((chrono::Utc::now() + chrono::Duration::minutes(BLOCK_MINUTES)).to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
    } else {
        None
    };
    let _ = c.execute(
        "UPDATE verifiers SET failures = ?3, blocked_until = ?4 WHERE user_id = ?1 AND kind = ?2",
        params![user, kind, if blocked_until.is_some() { 0 } else { failures }, blocked_until],
    );
    if blocked_until.is_some() {
        Verdict::Blocked
    } else {
        Verdict::Wrong { left: MAX_FAILURES - failures }
    }
}

// ───────────────────────── outbox ─────────────────────────

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OutboxRow {
    pub id: String,
    pub user_id: String,
    pub user_name: Option<String>,
    pub method: String,
    pub path: String,
    pub content_type: Option<String>,
    /// base64 — the UI decodes JSON bodies for its optimistic overlay.
    pub body: Option<String>,
    pub label: String,
    pub route: Option<String>,
    pub created_at: String,
    pub attempts: i64,
    pub status: String,
    pub error: Option<String>,
    pub failed_at: Option<String>,
    /// Refused because someone else changed the record meanwhile.
    pub conflict: bool,
    /// The person chose "apply mine anyway".
    pub overwrite: bool,
}

pub struct NewItem<'a> {
    pub id: &'a str,
    pub user_id: &'a str,
    pub user_name: Option<&'a str>,
    pub method: &'a str,
    pub path: &'a str,
    pub content_type: Option<&'a str>,
    pub body: Option<&'a [u8]>,
    pub label: &'a str,
    pub route: Option<&'a str>,
}

fn fingerprint(user: &str, method: &str, path: &str, body: Option<&[u8]>) -> String {
    use sha2::Digest;
    let mut h = sha2::Sha256::new();
    h.update(user.as_bytes());
    h.update([0]);
    h.update(method.as_bytes());
    h.update([0]);
    h.update(path.as_bytes());
    h.update([0]);
    if let Some(b) = body {
        h.update(b);
    }
    hex(&h.finalize())
}

fn row_of(r: &rusqlite::Row) -> rusqlite::Result<OutboxRow> {
    use base64::Engine;
    let body: Option<Vec<u8>> = r.get(6)?;
    Ok(OutboxRow {
        id: r.get(0)?,
        user_id: r.get(1)?,
        user_name: r.get(2)?,
        method: r.get(3)?,
        path: r.get(4)?,
        content_type: r.get(5)?,
        body: body.map(|b| base64::engine::general_purpose::STANDARD.encode(b)),
        label: r.get(7)?,
        route: r.get(8)?,
        created_at: r.get(9)?,
        attempts: r.get(10)?,
        status: r.get(11)?,
        error: r.get(12)?,
        failed_at: r.get(13)?,
        conflict: r.get::<_, i64>(14)? != 0,
        overwrite: r.get::<_, i64>(15)? != 0,
    })
}

const DOUBLE_CLICK_SECS: i64 = 8;
const COLS: &str = "id, user_id, user_name, method, path, content_type, body, label, route, created_at, attempts, status, error, failed_at, conflict, overwrite";

/// Adds a write. Never a duplicate: the same id is ignored, and the identical change (same person,
/// method, path and body) made again within a few seconds — a double click, a double tap on a
/// slow screen — is returned instead of being queued twice. A genuine repeat later (a second
/// coffee on the same bill) is kept: it has its own key and the server applies both.
pub fn outbox_add(c: &Connection, it: &NewItem) -> Result<OutboxRow, String> {
    let fp = fingerprint(it.user_id, it.method, it.path, it.body);
    let recent = (chrono::Utc::now() - chrono::Duration::seconds(DOUBLE_CLICK_SECS)).to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    if let Some(existing) = c
        .query_row(&format!("SELECT {COLS} FROM outbox WHERE id = ?1 OR (fingerprint = ?2 AND status != 'failed' AND created_at > ?3) LIMIT 1"), params![it.id, fp, recent], row_of)
        .optional()
        .map_err(|e| e.to_string())?
    {
        return Ok(existing);
    }
    c.execute(
        "INSERT OR IGNORE INTO outbox(id, user_id, user_name, method, path, content_type, body, fingerprint, label, route, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![it.id, it.user_id, it.user_name, it.method, it.path, it.content_type, it.body, fp, it.label, it.route, now()],
    )
    .map_err(|e| format!("Couldn't keep the change on this computer: {e}"))?;
    outbox_get(c, it.id).ok_or_else(|| "Couldn't keep the change on this computer.".into())
}

pub fn outbox_get(c: &Connection, id: &str) -> Option<OutboxRow> {
    c.query_row(&format!("SELECT {COLS} FROM outbox WHERE id = ?1"), [id], row_of).optional().ok().flatten()
}

pub fn outbox_list(c: &Connection) -> Vec<OutboxRow> {
    let Ok(mut st) = c.prepare(&format!("SELECT {COLS} FROM outbox ORDER BY created_at, rowid")) else { return vec![] };
    st.query_map([], row_of).map(|it| it.flatten().collect()).unwrap_or_default()
}

/// Oldest first; `syncing` rows are ones a crash interrupted — the key makes resending safe.
pub fn outbox_next(c: &Connection, after: &[String]) -> Option<(OutboxRow, Option<Vec<u8>>)> {
    let Ok(mut st) = c.prepare(&format!("SELECT {COLS} FROM outbox WHERE status IN ('pending', 'syncing') ORDER BY created_at, rowid")) else { return None };
    let rows: Vec<OutboxRow> = st.query_map([], row_of).map(|it| it.flatten().collect()).unwrap_or_default();
    let row = rows.into_iter().find(|r| !after.contains(&r.id))?;
    let body: Option<Vec<u8>> = c.query_row("SELECT body FROM outbox WHERE id = ?1", [&row.id], |r| r.get(0)).ok().flatten();
    Some((row, body))
}

pub fn outbox_mark(c: &Connection, id: &str, status: &str, error: Option<&str>) {
    let failed_at = if status == "failed" { Some(now()) } else { None };
    let bump = if status == "syncing" { 1 } else { 0 };
    let _ = c.execute(
        "UPDATE outbox SET status = ?2, error = ?3, failed_at = coalesce(?4, failed_at), attempts = attempts + ?5 WHERE id = ?1",
        params![id, status, error, failed_at, bump],
    );
}

pub fn outbox_delete(c: &Connection, id: &str) {
    let _ = c.execute("DELETE FROM outbox WHERE id = ?1", [id]);
}

/// Sends a refused change again. For an "edited elsewhere" conflict, retrying is the person's
/// explicit choice to apply theirs over the colleague's — the next send says so.
pub fn outbox_retry(c: &Connection, id: Option<&str>) {
    match id {
        Some(id) => {
            let _ = c.execute("UPDATE outbox SET status = 'pending', error = NULL, failed_at = NULL, overwrite = conflict WHERE id = ?1", [id]);
        }
        None => {
            let _ = c.execute("UPDATE outbox SET status = 'pending', error = NULL, failed_at = NULL, overwrite = conflict WHERE status = 'failed'", []);
        }
    }
}

pub fn outbox_mark_conflict(c: &Connection, id: &str, error: &str) {
    let _ = c.execute("UPDATE outbox SET status = 'failed', conflict = 1, overwrite = 0, error = ?2, failed_at = ?3 WHERE id = ?1", params![id, error, now()]);
}

pub fn outbox_counts(c: &Connection) -> (i64, i64) {
    c.query_row("SELECT coalesce(sum(status != 'failed'), 0), coalesce(sum(status = 'failed'), 0) FROM outbox", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap_or((0, 0))
}

pub fn outbox_pending_for(c: &Connection, user: &str) -> i64 {
    c.query_row("SELECT count(*) FROM outbox WHERE user_id = ?1 AND status != 'failed'", [user], |r| r.get(0)).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem() -> Connection {
        migrate(Connection::open_in_memory().unwrap()).unwrap()
    }

    fn item<'a>(id: &'a str, body: &'a [u8]) -> NewItem<'a> {
        NewItem { id, user_id: "u1", user_name: Some("Test"), method: "POST", path: "/x", content_type: Some("application/json"), body: Some(body), label: "Test", route: None }
    }

    #[test]
    fn same_id_is_never_queued_twice() {
        let c = mem();
        outbox_add(&c, &item("a", b"{}")).unwrap();
        outbox_add(&c, &item("a", b"{\"other\":1}")).unwrap();
        assert_eq!(outbox_list(&c).len(), 1);
    }

    #[test]
    fn same_change_is_deduplicated() {
        let c = mem();
        let first = outbox_add(&c, &item("a", b"{\"n\":1}")).unwrap();
        let second = outbox_add(&c, &item("b", b"{\"n\":1}")).unwrap();
        assert_eq!(first.id, second.id);
        assert_eq!(outbox_list(&c).len(), 1);
        outbox_add(&c, &item("c", b"{\"n\":2}")).unwrap();
        assert_eq!(outbox_list(&c).len(), 2);
    }

    #[test]
    fn order_is_oldest_first_and_failed_skipped() {
        let c = mem();
        outbox_add(&c, &item("a", b"1")).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(3));
        outbox_add(&c, &item("b", b"2")).unwrap();
        outbox_mark(&c, "a", "failed", Some("no"));
        assert_eq!(outbox_next(&c, &[]).unwrap().0.id, "b");
        assert_eq!(outbox_counts(&c), (1, 1));
        outbox_retry(&c, None);
        assert_eq!(outbox_next(&c, &[]).unwrap().0.id, "a");
    }

    #[test]
    fn retrying_a_conflict_means_apply_mine() {
        let c = mem();
        outbox_add(&c, &item("a", b"1")).unwrap();
        outbox_add(&c, &item("b", b"2")).unwrap();
        outbox_mark_conflict(&c, "a", "Denis changed this");
        outbox_mark(&c, "b", "failed", Some("refused"));
        let a = outbox_get(&c, "a").unwrap();
        assert!(a.conflict && !a.overwrite && a.status == "failed");
        outbox_retry(&c, None);
        assert!(outbox_get(&c, "a").unwrap().overwrite, "a conflict retried = overwrite");
        assert!(!outbox_get(&c, "b").unwrap().overwrite, "an ordinary refusal is just resent");
    }

    #[test]
    fn verifier_blocks_after_five() {
        let c = mem();
        verifier_set(&c, "u1", "pin", "1234");
        assert!(matches!(verifier_check(&c, "u1", "pin", "1234"), Verdict::Ok));
        for _ in 0..4 {
            assert!(matches!(verifier_check(&c, "u1", "pin", "0000"), Verdict::Wrong { .. }));
        }
        assert!(matches!(verifier_check(&c, "u1", "pin", "0000"), Verdict::Blocked));
        assert!(matches!(verifier_check(&c, "u1", "pin", "1234"), Verdict::Blocked));
        assert!(matches!(verifier_check(&c, "u2", "pin", "1234"), Verdict::Unknown));
    }

    #[test]
    fn cache_round_trip() {
        let c = mem();
        cache_put(&c, "u1", "/v1/admin/x", 200, "application/json", b"{\"a\":1}");
        assert_eq!(cache_get(&c, "u1", "/v1/admin/x").unwrap().body, b"{\"a\":1}");
        assert!(cache_get(&c, "u2", "/v1/admin/x").is_none());
    }
}
