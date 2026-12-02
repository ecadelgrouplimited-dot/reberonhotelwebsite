//! The API transport. Every `/v1/...` call from the House screens arrives here (bridge.ts →
//! `api_request`): Rust adds the access pass, refreshes it when it runs out, answers GETs from
//! the encrypted copy when the server can't be reached, and handles signing in, locking and
//! PIN switching — offline too.

use std::time::Duration;

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::state::{lock, Access, AppState};
use crate::store;

pub const AUTH: &str = "/v1/admin/auth/";
const DEVICE_KEY: &str = "_device";
const PUBLIC_KEY: &str = "_public";
/// Headers never handed to the webview.
const PRIVATE_HEADERS: &[&str] = &["x-reberon-access", "x-reberon-refresh", "x-reberon-terminal", "x-reberon-access-expires", "set-cookie"];
/// Headers the webview may not set: Rust owns identity.
const BLOCKED_HEADERS: &[&str] = &["cookie", "authorization", "x-reberon-client", "x-reberon-refresh", "x-reberon-terminal", "host", "origin", "referer", "content-length", "connection", "user-agent"];

#[derive(Deserialize)]
pub struct Req {
    pub method: String,
    pub path: String,
    #[serde(default)]
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Resp {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    /// base64
    pub body: String,
}

/// What came back from the wire, before the webview sees it.
pub struct Raw {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl Raw {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }
    fn ok(&self) -> bool {
        (200..300).contains(&self.status)
    }
}

fn b64(b: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(b)
}

pub fn unb64(s: &str) -> Result<Vec<u8>, String> {
    base64::engine::general_purpose::STANDARD.decode(s).map_err(|e| e.to_string())
}

fn to_resp(raw: Raw) -> Resp {
    let headers = raw.headers.into_iter().filter(|(k, _)| !PRIVATE_HEADERS.iter().any(|p| k.eq_ignore_ascii_case(p))).collect();
    Resp { status: raw.status, headers, body: b64(&raw.body) }
}

fn json_resp(status: u16, v: serde_json::Value, extra: &[(&str, String)]) -> Resp {
    let mut headers = vec![("content-type".to_string(), "application/json".to_string())];
    headers.extend(extra.iter().map(|(k, v)| (k.to_string(), v.clone())));
    Resp { status, headers, body: b64(v.to_string().as_bytes()) }
}

fn problem(status: u16, code: &str, detail: &str) -> Resp {
    json_resp(status, json!({ "code": code, "detail": detail }), &[])
}

/// The network is the problem (not the server's answer).
pub struct Offline(pub String);

/// One HTTP exchange. `bearer` signs it; auth paths also carry this device's terminal pass.
pub fn send(st: &AppState, method: &str, path: &str, headers: &[(String, String)], body: Option<Vec<u8>>, bearer: Option<&str>) -> Result<Raw, Offline> {
    let url = format!("{}{}", st.server(), path);
    let m = reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| Offline(e.to_string()))?;
    let cfg = st.config();
    let mut rb = st.http.request(m, &url).header("x-reberon-client", "desktop").header("x-reberon-device", sanitize(&cfg.device_name)).header("x-reberon-device-id", &cfg.device_id);
    let big = body.as_ref().map(|b| b.len() > 2_000_000).unwrap_or(false);
    if big {
        rb = rb.timeout(Duration::from_secs(300));
    }
    for (k, v) in headers {
        rb = rb.header(k.as_str(), v.as_str());
    }
    if let Some(t) = bearer {
        rb = rb.bearer_auth(t);
    }
    if path.starts_with(AUTH) {
        if let Some(term) = st.secrets.get("terminal") {
            rb = rb.header("x-reberon-terminal", term);
        }
    }
    if let Some(b) = body {
        rb = rb.body(b);
    }
    match rb.send() {
        Ok(res) => {
            let status = res.status().as_u16();
            let headers = res.headers().iter().filter_map(|(k, v)| v.to_str().ok().map(|v| (k.as_str().to_string(), v.to_string()))).collect();
            let body = res.bytes().map_err(|e| {
                st.set_online(false);
                Offline(e.to_string())
            })?;
            // A proxy answering "bad gateway" means the API itself is down: offline for our purposes.
            st.set_online(!matches!(status, 502 | 503 | 504) || path == "/v1/health");
            let raw = Raw { status, headers, body: body.to_vec() };
            capture_terminal(st, &raw);
            Ok(raw)
        }
        Err(e) => {
            st.set_online(false);
            Err(Offline(e.to_string()))
        }
    }
}

fn sanitize(s: &str) -> String {
    s.chars().filter(|c| !c.is_control()).take(80).collect()
}

fn capture_terminal(st: &AppState, raw: &Raw) {
    if let Some(t) = raw.header("x-reberon-terminal") {
        if st.secrets.get("terminal").as_deref() != Some(t) {
            st.secrets.set("terminal", t);
        }
    }
}

/// Keeps the passes the server handed to this desktop. Returns the person's id.
fn capture_tokens(st: &AppState, raw: &Raw) -> Option<String> {
    let access = raw.header("x-reberon-access")?.to_string();
    let refresh = raw.header("x-reberon-refresh")?.to_string();
    let expires = raw.header("x-reberon-access-expires").and_then(|e| chrono::DateTime::parse_from_rfc3339(e).ok()).map(|d| d.timestamp()).unwrap_or_else(|| chrono::Utc::now().timestamp() + 600);
    let me = String::from_utf8_lossy(&raw.body).to_string();
    let id = store::person_put(&st.db(), &me)?;
    st.secrets.set(&format!("refresh:{id}"), &refresh);
    lock(&st.access).insert(id.clone(), Access { token: access, expires });
    Some(id)
}

pub enum Pass {
    Token(String),
    /// Signed out on the server (expired, revoked, password changed): sign in again.
    Expired,
}

/// A valid access pass for this person, refreshing it if it runs out within a minute.
pub fn access_for(st: &AppState, user: &str) -> Result<Pass, Offline> {
    if let Some(a) = lock(&st.access).get(user) {
        if a.expires > chrono::Utc::now().timestamp() + 60 {
            return Ok(Pass::Token(a.token.clone()));
        }
    }
    refresh(st, user, None)
}

/// Renews the pass. `stale`: the token the server just refused — if another thread already
/// replaced it, use theirs instead of rotating again.
pub fn refresh(st: &AppState, user: &str, stale: Option<&str>) -> Result<Pass, Offline> {
    let gate = st.refresh_gate(user);
    let _g = lock(&gate);
    if let Some(a) = lock(&st.access).get(user) {
        let fresh = a.expires > chrono::Utc::now().timestamp() + 60;
        if fresh && stale.map(|s| s != a.token).unwrap_or(true) {
            return Ok(Pass::Token(a.token.clone()));
        }
    }
    let Some(rt) = st.secrets.get(&format!("refresh:{user}")) else { return Ok(Pass::Expired) };
    let raw = send(st, "POST", "/v1/admin/auth/refresh", &[("x-reberon-refresh".into(), rt)], None, None)?;
    if raw.ok() {
        if let Some(id) = capture_tokens(st, &raw) {
            if id == user {
                return Ok(Pass::Token(lock(&st.access).get(user).map(|a| a.token.clone()).unwrap_or_default()));
            }
        }
        return Ok(Pass::Expired);
    }
    if raw.status == 401 || raw.status == 403 {
        log::info!("session for {user} ended on the server ({})", raw.status);
        st.secrets.delete(&format!("refresh:{user}"));
        lock(&st.access).remove(user);
        return Ok(Pass::Expired);
    }
    Err(Offline(format!("refresh: server said {}", raw.status)))
}

/// A signed request for `user`, retried once with a fresh pass on 401.
pub fn authed(st: &AppState, user: &str, method: &str, path: &str, headers: &[(String, String)], body: Option<Vec<u8>>) -> Result<Raw, Offline> {
    let token = match access_for(st, user)? {
        Pass::Token(t) => t,
        Pass::Expired => return Ok(expired_raw()),
    };
    let raw = send(st, method, path, headers, body.clone(), Some(&token))?;
    if raw.status != 401 {
        return Ok(raw);
    }
    match refresh(st, user, Some(&token))? {
        Pass::Token(t) => send(st, method, path, headers, body, Some(&t)),
        Pass::Expired => Ok(expired_raw()),
    }
}

fn expired_raw() -> Raw {
    Raw {
        status: 401,
        headers: vec![("content-type".into(), "application/json".into())],
        body: json!({ "code": "UNAUTHORIZED", "detail": "Your session ended. Please sign in again." }).to_string().into_bytes(),
    }
}

fn cacheable(path: &str, raw: &Raw) -> bool {
    let ct = raw.header("content-type").unwrap_or("");
    raw.status == 200
        && (ct.contains("json") || ct.contains("text/html") || ct.contains("text/csv") || (ct.starts_with("image/") && path.starts_with("/media/")))
        && !path.starts_with("/v1/health")
        && !path.starts_with("/v1/admin/auth/pin")
        && !path.contains("/stream")
}

fn from_cache(st: &AppState, owner: &str, key: &str) -> Resp {
    match store::cache_get(&st.db(), owner, key) {
        Some(c) => Resp { status: 200, headers: vec![("content-type".into(), c.content_type), ("x-rb-cache".into(), c.fetched_at)], body: b64(&c.body) },
        None => problem(503, "OFFLINE_NO_DATA", "You’re offline, and this hasn’t been opened on this computer yet."),
    }
}

/// A GET: from the server, kept for offline; from the saved copy when the server can't be reached.
fn get_through(st: &AppState, owner: &str, path: &str, headers: &[(String, String)], user: Option<&str>) -> Resp {
    let res = match user {
        Some(u) => authed(st, u, "GET", path, headers, None),
        None => send(st, "GET", path, headers, None, None),
    };
    match res {
        Ok(raw) if matches!(raw.status, 502 | 503 | 504) => {
            let cached = from_cache(st, owner, path);
            if cached.status == 200 { cached } else { to_resp(raw) }
        }
        Ok(raw) => {
            if cacheable(path, &raw) {
                store::cache_put(&st.db(), owner, path, 200, raw.header("content-type").unwrap_or("application/json"), &raw.body);
            }
            to_resp(raw)
        }
        Err(_) => from_cache(st, owner, path),
    }
}

/// The bridge: one request from a House screen. `Err` = no network for a write — the House
/// then keeps the write in the outbox (its own offline path), exactly as in the browser.
pub fn handle(st: &AppState, mut req: Req) -> Result<Resp, String> {
    let method = req.method.to_ascii_uppercase();
    let path = req.path.clone();
    // Identity is Rust's: the webview can't set passes, cookies or the client name.
    req.headers.retain(|(k, _)| !BLOCKED_HEADERS.iter().any(|b| k.eq_ignore_ascii_case(b)));
    let body = match &req.body {
        Some(b) => Some(unb64(b)?),
        None => None,
    };
    if path.starts_with("/media/") && method == "GET" {
        // Logos and photos inside documents: kept for offline like any other answer.
        return Ok(get_through(st, PUBLIC_KEY, &path, &req.headers, None));
    }
    if !path.starts_with("/v1/") {
        return Ok(problem(404, "NOT_FOUND", "Not an API path."));
    }
    if path.starts_with(AUTH) {
        return auth(st, &method, &path, &req.headers, body);
    }
    if !path.starts_with("/v1/admin/") {
        // Public site data (brand, typography) and health: no pass needed.
        if method == "GET" {
            return Ok(get_through(st, PUBLIC_KEY, &path, &req.headers, None));
        }
        return send(st, &method, &path, &req.headers, body, None).map(to_resp).map_err(|e| e.0);
    }
    let Some(user) = st.current_user() else {
        return Ok(problem(401, "UNAUTHORIZED", "Please sign in."));
    };
    if st.locked() {
        return Ok(problem(401, "LOCKED", "The screen is locked."));
    }
    if method == "GET" {
        return Ok(get_through(st, &user, &path, &req.headers, Some(&user)));
    }
    authed(st, &user, &method, &path, &req.headers, body).map(to_resp).map_err(|e| e.0)
}

fn body_json(body: &Option<Vec<u8>>) -> serde_json::Value {
    body.as_ref().and_then(|b| serde_json::from_slice(b).ok()).unwrap_or(serde_json::Value::Null)
}

fn sign_in_as(st: &AppState, id: &str) {
    st.update_config(|c| {
        c.current_user = Some(id.to_string());
        c.locked = false;
    });
    st.session_changed();
    st.kick_sync();
}

/// The `/v1/admin/auth/*` paths: tokens stay in Rust; lock and unlock work without a network.
fn auth(st: &AppState, method: &str, path: &str, headers: &[(String, String)], body: Option<Vec<u8>>) -> Result<Resp, String> {
    let sub = path.trim_start_matches(AUTH).split('?').next().unwrap_or("").to_string();
    let input = body_json(&body);
    let s = |k: &str| input.get(k).and_then(|v| v.as_str()).map(str::to_string);
    match (method, sub.as_str()) {
        ("POST", "login") => {
            let email = s("email").unwrap_or_default().trim().to_lowercase();
            let password = s("password").unwrap_or_default();
            match send(st, method, path, headers, body, None) {
                Ok(raw) if raw.ok() => {
                    let Some(id) = capture_tokens(st, &raw) else {
                        return Ok(problem(502, "DESKTOP_UNSUPPORTED", "This server doesn’t support The House desktop app yet. Ask for the API to be updated."));
                    };
                    store::verifier_set(&st.db(), &id, "password", &password);
                    sign_in_as(st, &id);
                    Ok(to_resp(raw))
                }
                Ok(raw) => Ok(to_resp(raw)),
                Err(_) => Ok(offline_login(st, &email, &password)),
            }
        }
        ("POST", "refresh") => {
            let Some(user) = st.current_user() else { return Ok(problem(401, "UNAUTHORIZED", "Please sign in.")) };
            let stale = lock(&st.access).get(&user).map(|a| a.token.clone());
            match refresh(st, &user, stale.as_deref()) {
                Ok(Pass::Token(_)) => Ok(json_resp(200, person_me(st, &user).unwrap_or(json!({})), &[])),
                Ok(Pass::Expired) => Ok(problem(401, "UNAUTHORIZED", "Your session ended. Please sign in again.")),
                Err(e) => Err(e.0),
            }
        }
        ("POST", "lock") => {
            // The lock is this computer's: the person's session stays in the keyring so they
            // (or a colleague with a PIN) can come back even with no internet.
            st.update_config(|c| c.locked = true);
            st.session_changed();
            Ok(Resp { status: 204, headers: vec![], body: String::new() })
        }
        ("POST", "logout") => {
            let Some(user) = st.current_user() else { return Ok(Resp { status: 204, headers: vec![], body: String::new() }) };
            let waiting = store::outbox_pending_for(&st.db(), &user);
            if waiting > 0 {
                return Ok(problem(409, "PENDING_SYNC", &format!("{waiting} change{} made offline still need{} to be sent. Connect to the internet and let them sync before signing out.", if waiting == 1 { "" } else { "s" }, if waiting == 1 { "s" } else { "" })));
            }
            if let Some(rt) = st.secrets.get(&format!("refresh:{user}")) {
                let _ = send(st, "POST", path, &[("x-reberon-refresh".into(), rt)], None, None);
            }
            st.secrets.delete(&format!("refresh:{user}"));
            lock(&st.access).remove(&user);
            {
                let db = st.db();
                store::cache_clear(&db, Some(&user));
                store::verifier_delete(&db, &user, "pin");
                store::verifier_delete(&db, &user, "password");
            }
            st.update_config(|c| {
                c.current_user = None;
                c.locked = false;
            });
            st.session_changed();
            Ok(Resp { status: 204, headers: vec![], body: String::new() })
        }
        ("POST", "unlock") => {
            let user = s("userId").unwrap_or_default();
            let (kind, secret) = match (s("pin"), s("password")) {
                (Some(p), _) => ("pin", p),
                (None, Some(p)) => ("password", p),
                _ => ("pin", String::new()),
            };
            match send(st, method, path, headers, body, None) {
                Ok(raw) if raw.ok() => {
                    let Some(id) = capture_tokens(st, &raw) else {
                        return Ok(problem(502, "DESKTOP_UNSUPPORTED", "This server doesn’t support The House desktop app yet."));
                    };
                    store::verifier_set(&st.db(), &id, kind, &secret);
                    sign_in_as(st, &id);
                    Ok(to_resp(raw))
                }
                Ok(raw) if matches!(raw.status, 502 | 503 | 504) => Ok(offline_unlock(st, &user, kind, &secret)),
                Ok(raw) => Ok(to_resp(raw)),
                Err(_) => Ok(offline_unlock(st, &user, kind, &secret)),
            }
        }
        ("GET", "terminal") => Ok(get_through(st, DEVICE_KEY, path, headers, None)),
        ("POST", "terminal/forget") => {
            let raw = send(st, method, path, headers, body, None).map_err(|e| e.0)?;
            if raw.ok() {
                if let Some(u) = s("userId") {
                    if st.current_user().as_deref() != Some(u.as_str()) && store::outbox_pending_for(&st.db(), &u) == 0 {
                        st.secrets.delete(&format!("refresh:{u}"));
                        lock(&st.access).remove(&u);
                        store::person_forget(&st.db(), &u);
                    }
                }
            }
            Ok(to_resp(raw))
        }
        // Public PIN-reset and forgot-password flows: straight through.
        (_, "forgot" | "reset" | "accept-invite" | "pin/forgot" | "pin/reset" | "pin/check") => send(st, method, path, headers, body, None).map(to_resp).map_err(|e| e.0),
        _ => {
            // Signed-in auth calls: me, preferences, PIN, password.
            let Some(user) = st.current_user() else { return Ok(problem(401, "UNAUTHORIZED", "Please sign in.")) };
            if method == "GET" {
                if sub == "me" {
                    let r = get_through(st, &user, path, headers, Some(&user));
                    if r.status == 200 {
                        if let Ok(b) = unb64(&r.body) {
                            store::person_put(&st.db(), &String::from_utf8_lossy(&b));
                        }
                    } else if r.status == 503 {
                        // Never opened offline yet but signed in here before: the saved profile.
                        if let Some(me) = person_me(st, &user) {
                            return Ok(json_resp(200, me, &[("x-rb-cache", store::now())]));
                        }
                    }
                    return Ok(r);
                }
                return Ok(get_through(st, &user, path, headers, Some(&user)));
            }
            let raw = match authed(st, &user, method, path, headers, body) {
                Ok(raw) => raw,
                // "Is it really you?" (e.g. leaving till mode) works offline too, against the
                // PIN/password verifiers kept on this computer.
                Err(_) if method == "POST" && sub == "me/verify" => {
                    let secret = s("secret").unwrap_or_default();
                    let kind = if secret.len() == 4 && secret.chars().all(|c| c.is_ascii_digit()) { "pin" } else { "password" };
                    let what = if kind == "pin" { "PIN" } else { "password" };
                    return Ok(match store::verifier_check(&st.db(), &user, kind, &secret) {
                        store::Verdict::Ok => json_resp(200, json!({ "ok": true, "with": what.to_uppercase(), "offline": true }), &[]),
                        store::Verdict::Wrong { .. } => problem(400, "VALIDATION_FAILED", &format!("That {what} is not right.")),
                        store::Verdict::Blocked => problem(429, "RATE_LIMITED", "Too many wrong tries on this computer. Wait 15 minutes."),
                        store::Verdict::Unknown => problem(400, "VALIDATION_FAILED", &format!("You’re offline, and your {what} hasn’t been used on this computer yet.")),
                    });
                }
                Err(e) => return Err(e.0),
            };
            if raw.ok() {
                let db = st.db();
                match (method, sub.as_str()) {
                    ("PUT", "me/pin") => {
                        if let Some(pin) = s("pin") {
                            store::verifier_set(&db, &user, "pin", &pin);
                        }
                    }
                    ("DELETE", "me/pin") => store::verifier_delete(&db, &user, "pin"),
                    ("POST", "password") => {
                        if let Some(p) = s("newPassword") {
                            store::verifier_set(&db, &user, "password", &p);
                        }
                    }
                    ("PATCH", "me/preferences") => {
                        store::person_put(&db, &String::from_utf8_lossy(&raw.body));
                    }
                    _ => {}
                }
            }
            Ok(to_resp(raw))
        }
    }
}

fn person_me(st: &AppState, user: &str) -> Option<serde_json::Value> {
    store::person_get(&st.db(), user).and_then(|(_, me)| serde_json::from_str(&me).ok())
}

fn verdict_resp(st: &AppState, user: &str, verdict: store::Verdict, what: &str) -> Resp {
    match verdict {
        store::Verdict::Ok => {
            if st.secrets.get(&format!("refresh:{user}")).is_none() {
                return problem(503, "OFFLINE_NO_DATA", "You’re offline. Connect to the internet to sign in this time.");
            }
            sign_in_as(st, user);
            match person_me(st, user) {
                Some(me) => json_resp(200, me, &[("x-rb-cache", store::now())]),
                None => problem(503, "OFFLINE_NO_DATA", "You’re offline. Connect to the internet to sign in this time."),
            }
        }
        store::Verdict::Wrong { left } => problem(401, "INVALID_CREDENTIALS", &format!("That {what} isn’t right.{}", if left <= 2 { format!(" {left} more tr{} before a 15-minute pause.", if left == 1 { "y" } else { "ies" }) } else { String::new() })),
        store::Verdict::Blocked => problem(429, "TOO_MANY_ATTEMPTS", "Too many wrong tries on this computer. Wait 15 minutes, or connect to the internet."),
        store::Verdict::Unknown => problem(503, "OFFLINE_NO_DATA", "You’re offline, and this person hasn’t unlocked this computer with it before. Connect to the internet first."),
    }
}

fn offline_unlock(st: &AppState, user: &str, kind: &str, secret: &str) -> Resp {
    let v = store::verifier_check(&st.db(), user, kind, secret);
    verdict_resp(st, user, v, if kind == "pin" { "PIN" } else { "password" })
}

fn offline_login(st: &AppState, email: &str, password: &str) -> Resp {
    let id = {
        let db = st.db();
        let mut q = match db.prepare("SELECT user_id, me FROM people") {
            Ok(q) => q,
            Err(_) => return problem(503, "OFFLINE", "You’re offline. Connect to the internet to sign in."),
        };
        let rows: Vec<(String, String)> = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).map(|it| it.flatten().collect()).unwrap_or_default();
        rows.into_iter().find(|(_, me)| serde_json::from_str::<serde_json::Value>(me).ok().and_then(|v| v.get("email").and_then(|e| e.as_str()).map(|e| e.trim().to_lowercase())).as_deref() == Some(email)).map(|(id, _)| id)
    };
    let Some(id) = id else { return problem(503, "OFFLINE", "You’re offline, and this account hasn’t signed in on this computer before. Connect to the internet to sign in.") };
    let v = store::verifier_check(&st.db(), &id, "password", password);
    verdict_resp(st, &id, v, "password")
}

/// Checked when the server address is changed in settings.
pub fn probe(st: &AppState, server: &str) -> Result<(), String> {
    let url = format!("{}/v1/health", server.trim_end_matches('/'));
    let res = st.http.get(url).timeout(Duration::from_secs(8)).send().map_err(|e| format!("Couldn’t reach {server}: {e}"))?;
    let v: serde_json::Value = res.json().map_err(|_| format!("{server} answered, but it isn’t The House’s server."))?;
    if v.get("status").is_none() {
        return Err(format!("{server} answered, but it isn’t The House’s server."));
    }
    Ok(())
}
