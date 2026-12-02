# 01 — Architecture

## 1. Stack

| Layer | Choice | Why |
|-------|--------|-----|
| Shell | **Tauri 2** | Uses the OS webview (WebView2 on Windows, WKWebView on macOS, WebKitGTK 4.1 on Linux). Installers of a few MB, fast start, low idle memory. Per-window permission lists ("capabilities"). Official plugins for updates, tray, notifications, deep links, single instance, autostart, global shortcuts, window state, dialogs, files, HTTP. |
| UI | **Vite 6 + React 19 + TypeScript + Tailwind 4 + TanStack Query 5** | The House's exact stack, so its components and pages compile unchanged. |
| Routing | A small history-API router (SBB's `navigation.ts` shim) | The House only uses `useRouter`, `usePathname`, `useSearchParams`, `useParams` and `<Link>`. |
| Native core | **Rust**: `reqwest` (rustls), `serde`, `keyring`, `rusqlite` with bundled SQLCipher (Phase 3), raw ESC/POS bytes, `pbkdf2`/`sha2` | Session, API transport, printers, filing, backups, offline store. |
| Server | The existing NestJS API | Unchanged contract plus a token mode for desktop sign-in (02 §2). |

## 2. Repository layout

```
reberon_hotel_web/
├── apps/
│   ├── admin/            ← The House (Next.js). Unchanged; the desktop imports its pages.
│   ├── api/              ← NestJS. Small additions for desktop auth (02 §2).
│   ├── web/              ← public site (not in the desktop)
│   └── desktop/          ← NEW — The House Desktop (Tauri 2)
│       ├── index.html
│       ├── vite.config.ts        ← aliases that let apps/admin pages run here
│       ├── package.json          ← @reberon/desktop
│       ├── src/
│       │   ├── main.tsx          ← boot: install the bridge BEFORE any House module loads
│       │   ├── App.tsx           ← session gate → House Shell → page
│       │   ├── bridge.ts         ← /v1 fetch → Rust HTTP with Bearer; window.open/print/download handling
│       │   ├── routes.tsx        ← import.meta.glob of apps/admin/app/(house)/**/page.tsx
│       │   ├── shims/            ← next/link, next/navigation, next/font (or packages/platform)
│       │   ├── native.ts         ← typed wrappers around invoke()
│       │   ├── titlebar/         ← custom title bar (decorations: false)
│       │   ├── print/            ← the print preview window
│       │   └── display/          ← guest-facing second-screen window (Phase 2)
│       ├── src-tauri/
│       │   ├── tauri.conf.json
│       │   ├── Cargo.toml
│       │   ├── capabilities/     ← main.json, print.json, display.json
│       │   ├── icons/            ← generated with `tauri icon` from the Reberon mark
│       │   └── src/
│       │       ├── lib.rs        ← plugins, tray, setup, invoke handler
│       │       ├── session.rs    ← sign-in, tokens in the keyring, refresh
│       │       ├── http.rs       ← the API transport used by the bridge
│       │       ├── print.rs      ← print window jobs; ESC/POS (Phase 2)
│       │       ├── filing.rs     ← auto-save PDFs into Documents/Reberon/…
│       │       ├── tray.rs       ← tray menu + live counts
│       │       └── kiosk.rs      ← kiosk mode, autostart (Phase 2)
│       └── core/                 ← (Phase 2–3) Rust crate with no Tauri dependency: escpos, store, sync
├── packages/
│   ├── contracts/  ui/  utils/  db/  config/   ← existing
│   └── platform/   ← NEW (optional): the shims + a Platform interface (web vs desktop)
└── docs/desktop/   ← this plan
```

`apps/desktop` joins the pnpm workspace and Turborepo like every other app.

## 3. How the House runs inside the app

This is SBB's central trick, and the reason the desktop costs weeks, not months.

1. **Pages are found at build time.**
   ```ts
   const PAGES = import.meta.glob('../../admin/app/(house)/**/page.tsx');
   ```
   Each file becomes a lazy route (`/reservations/[id]` → params). Static routes win over dynamic.
   New House screens appear automatically.
2. **Next.js is replaced by three small shims**, wired with Vite aliases:
   - `next/link` → an `<a>` that navigates in place (right-click and Ctrl+click still work);
   - `next/navigation` → a history-API store with `useRouter`, `usePathname`, `useSearchParams`, `useParams`;
   - `next/font/google` → `@fontsource` packages (fonts bundled in the installer, no Google request).
3. **`@/…` points at `apps/admin/`**, so `@/lib/api`, `@/components/shell/shell` and the rest resolve
   to the House's real code. Any file the desktop must replace gets a more specific alias *before*
   the catch-all (anchored regexes; Vite matches string keys as prefixes — an SBB lesson).
4. **The bridge goes in first.** `main.tsx` installs `bridge.ts` before importing anything from
   the House: it patches `fetch` so `/v1/...` goes through Rust to the API with the signed-in token,
   and sets `process.env.NEXT_PUBLIC_*` values that `next.config.ts` normally injects.
5. **The House's `(house)/layout.tsx` is the House `Shell`.** The desktop renders
   `<Shell><Page/></Shell>` itself, inside its own title bar. The `(auth)` screens (login, reset) are
   replaced by a desktop sign-in screen that talks to Rust.

## 4. Process model

```
┌──────────────────────── The House Desktop (Tauri) ─────────────────────────┐
│ main window (webview)                       Rust                             │
│  House Shell + 61 pages  ── fetch /v1 ──▶  http.rs ──HTTPS(Bearer)──▶ API   │
│  title bar, sign-in       ◀── events ────  session.rs (keyring: tokens)     │
│                            ── invoke ──▶   print.rs · filing.rs · tray.rs   │
│                                            notifications · updater          │
│ print window   ← printable HTML from /v1/admin/**/print → OS print dialog    │
│ display window ← guest-facing screen (folio / POS total), events only       │
└──────────────────────────────────────────────────────────────────────────────┘
```

- **The webview never holds a password or a refresh token.** Rust signs in, keeps tokens in the
  OS credential store, attaches the access token to each API call, and refreshes it.
- **Every API call goes through Rust** (`tauri-plugin-http` or our own command). The app is served
  from `tauri://localhost` / `http://tauri.localhost`, which the API's CORS rightly doesn't list;
  Rust has no CORS, and dev and release behave the same.
- **Long work runs off the UI thread** (`spawn_blocking`), and errors come back as plain sentences.

## 5. Windows (OS windows, not Microsoft Windows)

| Label | What | Capabilities |
|---|---|---|
| `main` | The House | Full app set: http (API origins only), dialog, fs (scoped), notification, shell (open URLs), updater, process, window controls |
| `print` | Print preview of a document | Listen for its job, print, close, save a copy |
| `display` | Guest-facing screen at the POS / check-in (Phase 2) | Listen to events and close. No commands, no network, no data |

## 6. Security

- **Capabilities** allow-list every command per window (`src-tauri/capabilities/*.json`).
- **HTTP scope:** only the API (`https://api.reberonhotel.com/*`, per `docs/planning/13-deployment.md`),
  the media host, and `http://localhost:*` in dev.
- **CSP** in `tauri.conf.json`: `default-src 'self'`; `connect-src` adds `ipc:`, `http://ipc.localhost`
  and the API; `img-src` adds the media host and `data: blob:`; no remote scripts.
- **Secrets** in the OS credential store via `keyring` (service `com.reberonhotel.house`). On disk
  only a `config.json` with the server URL and which user was last signed in.
- **Audit:** every request from the desktop carries `x-reberon-client: desktop` and a device name, so
  People & Access → Active devices and the audit log show "Front Desk PC 1 (desktop)".
- **The PIN lock and terminals** work as they do on the web; the device's "who has signed in here"
  list moves from the `rb_term` cookie to the keyring (02 §2.4).
- **Updates** are signed with the House's own updater key and verified before install.

## 7. Testing

- Rust unit tests for session/refresh, the HTTP bridge, ESC/POS byte output (golden files), filing.
- The House's existing Playwright scripts keep testing the web. For the desktop, `tauri-driver`
  (WebDriver) runs the same flows in the real window on Linux and Windows CI.
- A per-release checklist on a real front-desk PC: sign-in, PIN switch, print a folio, print a
  receipt, open the drawer, alerts, update from the previous version.
