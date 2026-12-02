# 08 — How offline and sync work (as built)

The House Desktop keeps working when the internet goes, and every change made meanwhile reaches the
server **once**, in order, under the name of the person who made it. This is how (ADR-051).

## 1. Where things live

| What | Where | Protected by |
|---|---|---|
| Access pass (15 min) | Rust memory only | — |
| Refresh token, per person who signed in here | OS credential store (`com.reberonhotel.house`, key `refresh:<userId>`) | The OS (Credential Manager / Keychain / Secret Service) |
| Terminal pass ("who uses this computer") | OS credential store (`terminal`) | The OS |
| Offline store `house.db` | App data folder | SQLCipher, 256-bit key in the OS credential store (`db-key`) |
| `config.json` | App data folder | Not secret: server, device name/id, kiosk, filing, who is signed in, locked or not |

If Secret Service isn't running (a bare Linux kiosk), secrets fall back to `secrets.json` (mode 600)
and the log says so. If the store's key is ever lost, the old file is set aside (never deleted) and a
new store is made — the app still starts.

The webview never sees a token: Rust strips `x-reberon-access/refresh/terminal` and `set-cookie` from
every answer, and drops `authorization`, `cookie` and `x-reberon-*` from every request the page makes.

## 2. Reading offline

Every GET the screens make is answered by the server when it can be reached, and the answer is kept
**per person** (`cache(user_id, key)`). When it can't be reached (no network, or 502/503/504 from the
proxy), the saved answer is returned with `x-rb-cache: <when it was saved>` — the House shows its
"saved copy" banner. Never opened → `503 OFFLINE_NO_DATA`, which the House already explains.

Kept fresh: the 80 most recently used answers are re-fetched every 10 minutes while online, and
"Download for offline" (Account → Offline) opens every screen once in hidden frames. Answers over 6 MB
aren't kept; copies unused for 30 days are dropped; each person's copy is capped at ~250 MB.
Logos and photos in documents (`/media/…`) go through the same path, so PDFs work offline too.

## 3. Writing offline — the outbox

The House's own `api.ts` is unchanged: every write already carries an `Idempotency-Key`, and when
`fetch` fails it calls `enqueue()`. On the desktop, `enqueue()` hands the write to Rust:

```
outbox(id = the Idempotency-Key, user_id, method, path, content_type, body, fingerprint, label,
       route, created_at, attempts, status pending|syncing|failed, error)
```

**Why there are no duplicates**

1. **Same key, stored once.** `id` is the primary key; adding the same id again returns the existing row.
2. **A double click isn't two changes.** The same person, method, path and body queued again within
   8 seconds returns the first item (a genuine repeat later — a second coffee on the same bill — is
   kept: it has its own key).
3. **Sent once, even if sent twice.** The server's idempotency layer stores the answer for every key
   for **7 days** (`apps/api/src/common/idempotency.ts`). A change whose first send reached the server
   but whose answer was lost, a crash mid-sync (`syncing` rows are resent), two sync passes at once —
   all get the first answer back; nothing is applied twice.
4. **One sync at a time.** A single gate around the sync pass; the loop and "Sync now" can't race.

**Order and identity.** One Rust thread replays oldest-first, every 20 s and the moment the
connection returns. Each change is signed **as the person who made it** (their own refresh token), so
a colleague unlocking the screen doesn't take over — or block — someone else's changes.

| Server answer | What happens |
|---|---|
| 2xx | Removed from the outbox; "item-synced" |
| 401 after a refresh | Kept; "<Name> needs to sign in again" — that person's items wait, others continue |
| 408, 429, 5xx, no network | Kept; the pass stops and tries again later (order preserved) |
| Other 4xx (refused) | Marked **failed** with the server's reason; shown in the sync centre to retry or discard — never retried forever, never silently dropped |

Signing out is refused while that person still has changes waiting.

## 4. Locking and unlocking offline

Locking is local: the person's session stays in the keyring, so they — or a colleague with a PIN —
can come back without the internet. On every successful online sign-in, unlock or PIN change, a
PBKDF2-SHA256 verifier (210,000 rounds, random salt) of that PIN or password is kept in the encrypted
store. Offline, unlock and sign-in check against it: 5 wrong tries block that person on this
computer for 15 minutes. The server's own checks always win when it can be reached. Restarting while
locked comes back locked (kiosk safety).

## 5. Tests

- `cargo test` (in `src-tauri`): outbox de-duplication, order, failed items, verifier lockout, cache.
- End-to-end against a running API (creates and must clean up "TEST e2e" Lost & Found items):
  ```bash
  cd apps/desktop/src-tauri
  RB_E2E_SERVER=http://localhost:4000 RB_E2E_EMAIL=… RB_E2E_PASSWORD=… \
  REBERON_HOUSE_KEYRING_SERVICE=com.reberonhotel.house.e2e cargo test e2e -- --ignored --nocapture
  ```
  It signs in, reads offline, queues (with a retry and a double click), locks and unlocks offline,
  simulates a lost response plus two concurrent sync passes, and checks the server has each change
  exactly once; a refused change is kept for review; the pass refresh works; sign-out clears secrets.
- In the window (2026-12-02, Linux): offline reload served from the store, a double submit queued once,
  automatic sync on reconnect → one database row; print window; PDF filed into Documents/Reberon;
  restart while locked comes back locked; offline unlock (wrong password refused); all 61 House routes
  open with no errors.
