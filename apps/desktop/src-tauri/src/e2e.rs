//! End-to-end against a running API (not part of the normal test run):
//!
//!   RB_E2E_SERVER=http://localhost:4000 RB_E2E_EMAIL=… RB_E2E_PASSWORD=… \
//!   REBERON_HOUSE_KEYRING_SERVICE=com.reberonhotel.house.e2e cargo test e2e -- --ignored --nocapture
//!
//! Signs in, goes offline, keeps writes in the outbox (no duplicates), locks and unlocks with
//! no network, comes back online and checks every change reached the server exactly once —
//! including one whose first send "lost its response".
//! Creates Lost & Found items described "TEST e2e …" — remove them afterwards.

use base64::Engine;
use serde_json::{json, Value};

use crate::net::{self, Req};
use crate::state::AppState;
use crate::store;
use crate::sync;

const DEAD: &str = "http://127.0.0.1:9";

fn call(st: &AppState, method: &str, path: &str, body: Option<Value>, headers: Vec<(String, String)>) -> Result<(u16, Vec<(String, String)>, Value), String> {
    let mut headers = headers;
    if body.is_some() {
        headers.push(("content-type".into(), "application/json".into()));
    }
    let r = net::handle(st, Req { method: method.into(), path: path.into(), headers, body: body.map(|b| base64::engine::general_purpose::STANDARD.encode(b.to_string())) })?;
    let raw = base64::engine::general_purpose::STANDARD.decode(&r.body).unwrap_or_default();
    Ok((r.status, r.headers, serde_json::from_slice(&raw).unwrap_or(Value::Null)))
}

fn set_server(st: &AppState, s: &str) {
    st.update_config(|c| c.server = s.to_string());
}

fn count(st: &AppState, needle: &str) -> usize {
    let (status, _, v) = call(st, "GET", "/v1/admin/lost-found", None, vec![]).unwrap();
    assert_eq!(status, 200, "list lost-found: {v}");
    let list = v.get("items").and_then(|i| i.as_array()).cloned().or_else(|| v.as_array().cloned()).unwrap_or_default();
    list.iter().filter(|i| i.get("description").and_then(|d| d.as_str()).map(|d| d.contains(needle)).unwrap_or(false)).count()
}

#[test]
#[ignore]
fn e2e_offline_sync_no_duplicates() {
    let server = std::env::var("RB_E2E_SERVER").expect("RB_E2E_SERVER");
    let email = std::env::var("RB_E2E_EMAIL").expect("RB_E2E_EMAIL");
    let password = std::env::var("RB_E2E_PASSWORD").expect("RB_E2E_PASSWORD");
    let run = uuid::Uuid::new_v4().simple().to_string()[..8].to_string();
    let dir = std::env::temp_dir().join(format!("house-e2e-{run}"));
    let st = AppState::new(dir.clone()).expect("state");
    set_server(&st, &server);

    // 1. Sign in: tokens stay in Rust, never in the response the webview sees.
    let (s, h, me) = call(&st, "POST", "/v1/admin/auth/login", Some(json!({ "email": email, "password": password })), vec![]).unwrap();
    assert_eq!(s, 200, "login: {me}");
    assert!(!h.iter().any(|(k, _)| k.starts_with("x-reberon-")), "token headers leaked to the webview");
    let user = me["id"].as_str().unwrap().to_string();
    assert_eq!(st.current_user().as_deref(), Some(user.as_str()));
    println!("✓ signed in as {}", me["name"]);

    // 2. Online read, kept for offline.
    let before_a = count(&st, &format!("TEST e2e A {run}"));
    assert_eq!(before_a, 0);
    let (s, _, _) = call(&st, "GET", "/v1/admin/auth/me", None, vec![]).unwrap();
    assert_eq!(s, 200);

    // 3. Offline: the same read comes from the encrypted copy; an unseen one says so.
    set_server(&st, DEAD);
    let (s, h, _) = call(&st, "GET", "/v1/admin/lost-found", None, vec![]).unwrap();
    assert_eq!(s, 200);
    assert!(h.iter().any(|(k, _)| k == "x-rb-cache"), "offline answer not marked as saved copy");
    assert!(!st.is_online());
    let (s, _, v) = call(&st, "GET", "/v1/admin/lost-found/likely-owners?x=never-opened", None, vec![]).unwrap();
    assert_eq!(s, 503);
    assert_eq!(v["code"], "OFFLINE_NO_DATA");
    println!("✓ offline reads from the saved copy");

    // 4. Offline write: the network error reaches the webview, which keeps it in the outbox.
    let body_a = json!({ "description": format!("TEST e2e A {run}"), "category": "OTHER", "foundWhere": "TEST lobby", "storedAt": "TEST office" });
    let body_b = json!({ "description": format!("TEST e2e B {run}"), "category": "OTHER", "foundWhere": "TEST lobby", "storedAt": "TEST office" });
    assert!(call(&st, "POST", "/v1/admin/lost-found", Some(body_a.clone()), vec![]).is_err(), "an offline write must fail like a browser fetch");
    let key_a = uuid::Uuid::new_v4().to_string();
    let key_b = uuid::Uuid::new_v4().to_string();
    let add = |id: &str, b: &Value| {
        let bytes = b.to_string().into_bytes();
        store::outbox_add(&st.db(), &store::NewItem { id, user_id: &user, user_name: Some("TEST"), method: "POST", path: "/lost-found", content_type: Some("application/json"), body: Some(&bytes), label: "Lost & found", route: None }).unwrap()
    };
    add(&key_a, &body_a);
    add(&key_a, &body_a); // the same change again (a retry)
    let dup = add(&uuid::Uuid::new_v4().to_string(), &body_a); // a double click: new key, same change
    assert_eq!(dup.id, key_a, "double click was queued twice");
    add(&key_b, &body_b);
    assert_eq!(store::outbox_counts(&st.db()), (2, 0));
    println!("✓ outbox holds 2 changes (a retry and a double click were not added)");

    // 5. Still offline: a sync pass sends nothing and loses nothing.
    let (done, failed, left) = sync::run(&st);
    assert_eq!((done, failed, left), (0, 0, 2));

    // 6. Lock, then unlock with no network.
    let (s, _, _) = call(&st, "POST", "/v1/admin/auth/lock", None, vec![]).unwrap();
    assert_eq!(s, 204);
    let (s, _, v) = call(&st, "GET", "/v1/admin/lost-found", None, vec![]).unwrap();
    assert_eq!((s, v["code"].as_str()), (401, Some("LOCKED")));
    let (s, _, v) = call(&st, "POST", "/v1/admin/auth/unlock", Some(json!({ "userId": user, "password": "wrong-password" })), vec![]).unwrap();
    assert_eq!(s, 401, "wrong password offline: {v}");
    let (s, h, v) = call(&st, "POST", "/v1/admin/auth/unlock", Some(json!({ "userId": user, "password": password })), vec![]).unwrap();
    assert_eq!(s, 200, "offline unlock: {v}");
    assert_eq!(v["id"].as_str(), Some(user.as_str()));
    assert!(h.iter().any(|(k, _)| k == "x-rb-cache"));
    assert!(!st.locked());
    println!("✓ locked, and unlocked offline (wrong password refused)");

    // 7. Back online. Change A "already reached the server but the answer was lost":
    //    send it once by hand with its key, then let sync replay it. It must not double.
    set_server(&st, &server);
    let raw = net::authed(&st, &user, "POST", "/v1/admin/lost-found", &[("idempotency-key".into(), key_a.clone()), ("content-type".into(), "application/json".into())], Some(body_a.to_string().into_bytes())).map_err(|e| e.0).unwrap();
    assert!((200..300).contains(&raw.status), "first send: {}", String::from_utf8_lossy(&raw.body));

    // Two sync passes at once (the loop and a "Sync now" click) must not race.
    let (r1, r2) = std::thread::scope(|sc| {
        let a = sc.spawn(|| sync::run(&st));
        let b = sc.spawn(|| sync::run(&st));
        (a.join().unwrap(), b.join().unwrap())
    });
    let sent = r1.0 + r2.0;
    assert_eq!(sent, 2, "sync results {r1:?} {r2:?}");
    assert_eq!(store::outbox_counts(&st.db()), (0, 0));
    assert_eq!(count(&st, &format!("TEST e2e A {run}")), 1, "change A is on the server more than once");
    assert_eq!(count(&st, &format!("TEST e2e B {run}")), 1);
    println!("✓ back online: both changes on the server exactly once");

    // 8. A refused change is kept for review, not retried forever and not lost.
    let bad = uuid::Uuid::new_v4().to_string();
    let bytes = json!({ "description": "x" }).to_string().into_bytes();
    store::outbox_add(&st.db(), &store::NewItem { id: &bad, user_id: &user, user_name: None, method: "POST", path: "/lost-found", content_type: Some("application/json"), body: Some(&bytes), label: "Lost & found", route: None }).unwrap();
    let (done, failed, left) = sync::run(&st);
    assert_eq!((done, failed, left), (0, 1, 0));
    assert_eq!(store::outbox_counts(&st.db()), (0, 1));
    store::outbox_delete(&st.db(), &bad);
    println!("✓ a refused change is kept for review");

    // 9. The access pass is refreshed transparently.
    st.access.lock().unwrap().get_mut(&user).unwrap().expires = 0;
    let (s, _, _) = call(&st, "GET", "/v1/admin/auth/me", None, vec![]).unwrap();
    assert_eq!(s, 200);
    println!("✓ expired pass refreshed");

    // 10. Sign out: refuses while changes wait, then clears this person's secrets.
    let (s, _, _) = call(&st, "POST", "/v1/admin/auth/logout", None, vec![]).unwrap();
    assert_eq!(s, 204);
    assert!(st.current_user().is_none());
    assert!(st.secrets.get(&format!("refresh:{user}")).is_none());
    st.secrets.delete("db-key");
    st.secrets.delete("terminal");
    let _ = std::fs::remove_dir_all(dir);
    println!("✓ signed out, secrets removed — run {run}");
}
