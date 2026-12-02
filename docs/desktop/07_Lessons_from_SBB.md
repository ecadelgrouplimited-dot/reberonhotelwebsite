# 07 — Lessons from SBB Desktop

A study of how SBB Desktop (`~/Projects/SBB/desktop`, v2.0.6, Tauri 2) is built, and what The House
Desktop copies, adapts or skips. Read against `SBB/docs/desktop-v2/`.

## 1. The shape of SBB Desktop

```
SBB/
├── desktop/
│   ├── src/                 React 19 + Vite (port 1420)
│   │   ├── main.tsx         boots by window label: "print" → print window, "display" → customer display,
│   │   │                    else installs the web bridge FIRST, then imports App
│   │   ├── App.tsx          session gate → sign-in or the OS-style Desktop; till/receipts/settings are
│   │   │                    desktop screens, every other path renders a web page
│   │   ├── web/bridge.ts    the heart: API base, token in localStorage for the web code, fetch via
│   │   │                    tauri-plugin-http, window.open proxy → print window, downloads → filing
│   │   ├── web/routes.tsx   import.meta.glob("../../../web_app/src/app/light/**/page.tsx") → route table
│   │   ├── web/LightShell.tsx  replaces the web frame; portals page actions into the title bar
│   │   ├── shell/AppShell.tsx  title bar (decorations: false), sidebar, sync status
│   │   ├── os/…             lock screen, palette, launchpad, shortcuts
│   │   ├── screens/…        Till, Receipts, Settings, SignIn, Backup, Updates, Filing (desktop-only)
│   │   └── print/PrintWindow.ts  the dedicated print preview window
│   ├── src-tauri/           thin Tauri layer
│   │   ├── src/lib.rs       plugins, setup, sync loop thread, backup loop, global shortcut, ~55 commands
│   │   ├── src/state.rs     session: tokens + DB key in the OS keyring, config.json, open DB
│   │   ├── src/commands.rs  sign-in, sync, catalog, till; each on spawn_blocking; errors as sentences
│   │   ├── src/lock.rs      screen-lock PIN: PBKDF2 (120k rounds), throttled guesses
│   │   ├── src/print.rs     ESC/POS jobs + print-preview window jobs
│   │   ├── src/filing.rs    auto-save documents into activity folders
│   │   ├── src/backup.rs    live .sql backups
│   │   └── capabilities/    default.json (main), print.json, display.json (tiny)
│   └── core/                crate with NO Tauri dependency (`cargo test` anywhere)
│       ├── db.rs            SQLCipher, key in keyring, versioned migrations
│       ├── api.rs           blocking reqwest client, server errors as plain sentences
│       ├── catalog.rs       mirror of products/customers/money accounts
│       ├── till.rs          offline sale + outbox row + provisional P-0001 numbers
│       ├── sync.rs          push outbox oldest-first (idempotent client_ref), then pull
│       ├── print/           ESC/POS receipts, dockets, X/Z, logo, QR, drawer; TCP 9100 / USB / CUPS
│       └── backup.rs, filing.rs, legacy.rs (imports the old Electron DB), money.rs
├── packages/sbb-platform/   shims for next/link, next/navigation, next/image + Platform interface
├── packages/sbb-ui, sbb-core  shared with web_app
└── .github/workflows/desktop-v2-release.yml   3-OS matrix, signs updates, GitHub release
```

## 2. The decisions that made it work

1. **Reuse the web's pages, don't rewrite them.** `import.meta.glob` + three Next shims + an `@/`
   alias to `web_app/src/`. A new web page is a new desktop page.
2. **Install the bridge before importing web code.** The web API client fixes its base URL at import
   time, so `main.tsx` awaits the bridge, then dynamically imports `App`.
3. **All HTTP through Rust.** The app's origin (`tauri://localhost`) isn't in the server's CORS, and
   shouldn't be. Same behaviour in dev and release.
4. **Secrets only in the OS keyring.** `config.json` holds just enough to reopen the right database
   offline.
5. **A webview-free Rust core.** Logic that must be correct (DB, sync, money, printing) is a plain
   crate with unit tests, independent of WebKitGTK.
6. **Windows by label.** One bundle, several windows (`main`, `print`, `display`), each with its own
   capability file. The customer display can only listen to events.
7. **Updates from day one,** with a separate updater key, backed up twice, and a publish script that
   checks SHA-256 before anything goes live.
8. **Errors as sentences** ("You're signed out.", "The server address must start with https://") —
   shown as-is in the UI.

## 3. Copy / adapt / skip for The House

| SBB piece | For The House | Notes |
|---|---|---|
| `vite.config.ts` aliases, dedupe, build targets | **Copy, adapt** | `@/` → `apps/admin/`; replacements for `lib/documents`, `lib/fonts`, `pwa-provider`, `lib/offline/outbox` (02 §4). |
| `packages/sbb-platform/src/shims/*` (link, navigation, image) | **Copy** | House doesn't use `next/image`; add a `next/font` replacement. |
| `web/routes.tsx` | **Copy, adapt** | Glob `apps/admin/app/(house)/**/page.tsx`; skip `(auth)`. |
| `web/bridge.ts` | **Copy, adapt** | Cookies → Bearer via Rust; answer `/auth/refresh`; terminal header; same popup/download/print handling. |
| `web/LightShell.tsx` (shell swap) | **Skip** | The House's own `Shell` stays; add only a title bar. |
| `shell/AppShell.tsx` title bar | **Adapt** | House colours (navy #1A1E43, copper #D76E1B), light/dark. |
| `os/LockScreen`, `lock.rs` | **Skip mostly** | The House has its own PIN lock tied to server accounts and terminals; desktop adds OS-lock triggers and kiosk close-protection. |
| `state.rs` keyring + config | **Copy, adapt** | Service `com.reberonhotel.house`; refresh token + terminal token. |
| `commands.rs` patterns (`blocking`, `announce`) | **Copy** | |
| `print.rs`, `core/src/print/` (ESC/POS) | **Copy (Phase 2)** | Hotel POS receipts, dockets, drawer. |
| `print/PrintWindow.ts` + `capabilities/print.json` | **Copy (Phase 1)** | All House documents are HTML letterhead pages — a perfect fit. |
| `filing.rs` | **Copy, adapt** | Folder map for hotel documents (folios, receipts, end of day, payroll, quotations, careers). |
| `core/db.rs`, `sync.rs`, `catalog.rs`, `till.rs` | **Adapt (Phase 3)** | Mirror front-desk + POS data instead of a shop catalogue. |
| `backup.rs` | **Adapt (Phase 3)** | Backs up the offline store. |
| `legacy.rs` (Electron importer) | **Skip** | No previous desktop app. |
| `screenshot.rs` (tour capture) | **Skip** | Not needed. |
| Global shortcut, autostart, updater, process, notification plugins | **Copy** | Plus deep-link, single-instance, window-state. |
| Release workflow + `pull_desktop2.py` | **Copy, adapt** | Tag `house-v*`, files `The-House-…`, publish to `/srv/desktop` behind Caddy. |

## 4. Gotchas SBB already paid for

- `npx tauri build --bundles …`, never through `npm run`/`pnpm run`.
- Version in **three** files; the workflow refuses a tag that doesn't match.
- Versions are numbers only (MSI rejects `1.0.0-beta`).
- Updater key lost = no updates ever; back it up first.
- WebKitGTK **4.1**, not 4.0.
- First Rust build 5–8 minutes; IPv4 for slow npm installs.
- OS webviews block `window.open('', '_blank')` and detached `<a download>` clicks — the bridge must
  handle printing and downloads itself, and keep blobs alive briefly after `revokeObjectURL`.
- Strip inline `<script>window.print()</script>` from printable HTML (strict CSP) and trigger print
  from the print window instead.
- Optimise hashing crates in dev (`[profile.dev.package.sha2] opt-level = 3`) or PIN checks crawl.
- A global shortcut may already be taken by another app — log it, don't fail startup. (On the dev
  machine SBB Desktop owns `Ctrl+Shift+Space`; The House logs it and carries on.)
- **Learned building The House:** never do window work (print, create a window, fullscreen) in a
  synchronous `#[tauri::command]` — it runs on the main thread and deadlocks. Use `async fn`.
- `import.meta.glob('…/(house)/**')` matches nothing: parentheses are glob syntax. Glob wide and filter.
- Filter the webview's headers at the bridge boundary only; filtering inside the shared `send()` also
  stripped Rust's own `x-reberon-refresh` (refresh and sign-out silently failed until the e2e test caught it).
