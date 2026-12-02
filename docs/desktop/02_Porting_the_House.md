# 02 — Porting the House into the desktop

What has to change, and where, for `apps/admin` to run unchanged inside a Tauri window. Measured
against the code on 2026-11-30.

## 1. What already fits

| Fact | Consequence |
|---|---|
| All 61 House screens are `'use client'` | They run in a plain React SPA. No server components to rewrite. |
| Next.js imports: `next/navigation` (48 files), `next/link` (47), `next/font/google` (1) | Three shims cover everything (§3). |
| No WebSockets / EventSource; live data is polling (`/pulse`, TanStack Query) | Works unchanged through the bridge. |
| Only five env values (`NEXT_PUBLIC_APP_VERSION`, `_APP_ROUTES`, `_WEB_URL`, `_MEDIA_URL`, `NODE_ENV`) | Defined in `vite.config.ts` (§4). |
| The API guard already accepts `Authorization: Bearer` | Token auth needs only login/refresh changes (§2). |
| Images use absolute media URLs (`MEDIA_URL`) | Allowed by CSP `img-src`; no change. |

## 2. Sign-in: cookies → tokens in the OS keyring

The House signs in with httpOnly cookies (`rb_at`, `rb_rt`, hint `rb_session`) on its own origin.
A desktop window is a different origin (`tauri://localhost` / `http://tauri.localhost`) and its
calls go through Rust, so cookies are the wrong tool.

### 2.1 API changes (apps/api)

| Endpoint | Change |
|---|---|
| `AdminGuard` | Accept `x-reberon-client: desktop` as well as `admin` for mutations (same CSRF purpose: a custom header can't be sent cross-site). |
| `POST /v1/admin/auth/login` | When `x-reberon-client: desktop`: also return `{ accessToken, refreshToken, accessExpiresAt }` in the JSON body (cookies still set for the web). |
| `POST /v1/admin/auth/refresh` | Accept the refresh token from the body `{ refreshToken }` (desktop) as well as the cookie (web). Same rotation and reuse detection. |
| `POST /v1/admin/auth/logout`, `/lock` | Accept the refresh token from the body. |
| `POST /v1/admin/auth/unlock`, `GET /auth/terminal`, `POST /auth/terminal/forget` | Read the device list from header `x-reberon-terminal` when there is no `rb_term` cookie, and return the updated token in the same header. |
| Sessions | Record `client = desktop` and a device name (`x-reberon-device: Front Desk PC 1`) on the `Session` row, shown in People & Access → Active devices. |

All of this is additive: the web keeps working exactly as today.

### 2.2 Desktop side (Rust, `session.rs`)

- `sign_in(email, password, server)` → calls login with `x-reberon-client: desktop`, stores
  `refreshToken` and the terminal token in the keyring (service `com.reberonhotel.house`,
  account = user id), keeps the access token in memory.
- Every bridged request gets `Authorization: Bearer <access>`. On 401, Rust refreshes once (single
  flight) and retries — the same contract `apps/admin/lib/api.ts` follows today.
- `sign_out` / `lock` call the API, then clear the access token; lock keeps the terminal token so the
  PIN screen lists the people who have used this PC.
- `config.json` (app data dir) holds the server URL, device name and last user id — never a secret.

### 2.3 The House's own auth code

`lib/api.ts` already handles a 401 by calling `/v1/admin/auth/refresh` and, if that fails, sends the
person to `/login`. In the desktop:

- the bridge answers `/v1/admin/auth/refresh` itself (Rust refresh) instead of sending a cookie request;
- `location.href = '/login?...'` is intercepted by the navigation shim and shows the desktop sign-in;
- `(auth)/login`, `forgot-password`, `reset-password`, `accept-invite`, `reset-pin` are not loaded.
  The desktop has its own sign-in screen; "Forgot password" opens the web page in the browser.

### 2.4 PIN lock and terminals

The House's lock screen (`components/os/lock-screen.tsx`) calls `/auth/lock`, `/auth/terminal` and
`/auth/unlock`. Through the bridge plus §2.1's terminal header, it works unchanged. Bonus on desktop:
lock automatically when the OS locks or sleeps (Tauri window events), and in kiosk mode the window
cannot be closed without a manager PIN (03).

## 3. The Next.js shims

Copy SBB's three (`packages/sbb-platform/src/shims/*`), already proven with React 19:

| Import | Desktop replacement |
|---|---|
| `next/link` | `<a>` whose plain left-click calls `navigate()`; modified clicks, external URLs and `target` behave normally. |
| `next/navigation` | `useSyncExternalStore` over `history` with `useRouter().push/replace/back/refresh`, `usePathname`, `useSearchParams`, `useParams` (params resolved by the route table), `redirect`, `notFound`. |
| `next/font/google` | `apps/admin/lib/fonts.ts` is aliased to a desktop `fonts.ts` that imports `@fontsource-variable/*` and exports the same `FONT_CLASSES`. |

`router.refresh()` remounts the current page (SBB's `sbb:refresh` event).

## 4. `vite.config.ts` essentials

```ts
define: {
  'process.env.NEXT_PUBLIC_APP_VERSION': JSON.stringify(pkg.version),
  'process.env.NEXT_PUBLIC_APP_ROUTES': JSON.stringify('[]'),       // no service-worker precache
  'process.env.NEXT_PUBLIC_WEB_URL': 'globalThis.__RB_WEB_URL__',
  'process.env.NEXT_PUBLIC_MEDIA_URL': 'globalThis.__RB_MEDIA_URL__',
},
resolve: {
  dedupe: ['react', 'react-dom', '@tanstack/react-query'],   // one React, or hooks break
  alias: [
    // desktop replacements first (anchored regexes, most specific first)
    { find: /^@\/lib\/documents$/, replacement: r('./src/replace/documents.ts') },
    { find: /^@\/lib\/fonts$/, replacement: r('./src/replace/fonts.ts') },
    { find: /^@\/components\/pwa\/pwa-provider$/, replacement: r('./src/replace/pwa-provider.tsx') },
    { find: /^@\/lib\/offline\/outbox$/, replacement: r('./src/replace/outbox.ts') },
    // then the House's own code
    { find: /^@\//, replacement: r('../admin/') },
    { find: /^@reberon\/contracts$/, replacement: r('../../packages/contracts/src/index.ts') },
    { find: /^next\/link$/, replacement: r('./src/shims/link.tsx') },
    { find: /^next\/navigation$/, replacement: r('./src/shims/navigation.ts') },
  ],
},
server: { port: 1430, strictPort: true, fs: { allow: [r('../..')] } },
build: { target: process.env.TAURI_ENV_PLATFORM === 'windows' ? 'chrome105' : 'safari15' },
```

Port 1430 keeps clear of SBB's 1420, the website (3000), the House (3001) and the API (4000).

## 5. The bridge (`src/bridge.ts`)

Installed in `main.tsx` before any House module is imported. Modelled on SBB's `src/web/bridge.ts`.

| Web behaviour | Desktop handling |
|---|---|
| `fetch('/v1/...')` (all of `lib/api.ts`) | Routed to Rust with the token; response handed back as a normal `Response` (status, headers, body). |
| `fetch('/v1/admin/auth/refresh')` | Answered by Rust's refresh. |
| `<a href="/v1/...csv" download>` and CV/CSV/PDF links (3 direct links + careers CV download) | A capture-phase click handler fetches through Rust and saves the file via filing (03 §3) or a Save dialog. |
| `<iframe src="/v1/...">` (the CV preview in Careers) | Replaced with a `blob:` URL fetched through Rust (small change in that component, or a desktop `ReplaceIframeSrc` helper). |
| `window.open('', '_blank')` + `document.write` (print pop-ups) | SBB's popup proxy: the written HTML goes to the `print` window. |
| `window.open('https://wa.me/…')`, `mailto:`, `tel:` | Opened in the OS (default browser, WhatsApp, mail app). |
| Notifications (`new Notification`, Web Push) | Native notifications through `tauri-plugin-notification`. |

## 6. Offline

The House has its own offline layer: an IndexedDB outbox of writes with idempotency keys
(`lib/offline/outbox.ts`), optimistic overlays (`optimistic.ts`), and a **service worker** that
caches screens and data and replays the outbox.

**Service workers can't be relied on inside a Tauri window** (custom schemes on WebKit — macOS and
Linux — don't support them, and the app's own pages are bundled locally anyway). So:

- **Phase 1:** the desktop's `outbox.ts` replacement keeps the House's IndexedDB queue and the same
  `QUEUED_MESSAGE` contract, but replays from the page (on `online`, every 20 s, and on demand)
  instead of asking a service worker. Screens are bundled, so they always open. Reads offline show
  the last TanStack Query cache.
- **Phase 3:** a Rust store (SQLCipher, key in the keyring — SBB's `core/src/db.rs`) mirrors what the
  front desk and POS need with no internet: today's arrivals/departures and in-house guests, rooms
  and their status, POS menu and open bills. The outbox moves into Rust so a crash or restart never
  loses a queued write, and a background loop syncs every 20 s and after each write (SBB's
  `start_sync_loop`). The server stays the source of truth (00, decision 6).

## 7. Printing

| Document | Web today | Desktop |
|---|---|---|
| Folios, invoices, receipts (A4), quotations, end-of-day report, lost-and-found tags, vouchers | `printDoc(url)` loads `/v1/admin/**/print` in a hidden iframe, then `print()` | `replace/documents.ts` fetches the HTML through Rust and opens the `print` window (SBB's PrintWindow), which calls the OS print dialog. "Save as PDF" + **auto-filing** into `Documents/Reberon/<kind>/` (03). |
| POS receipts and kitchen/bar dockets (80 mm) | Same HTML route, printed through the browser dialog | Phase 2: **ESC/POS bytes from Rust**, no dialog, to a USB/network (TCP 9100)/CUPS printer, with cash-drawer kick. Port SBB `core/src/print`. |
| Day close, shift reports | HTML | Both: A4 via print window, 80 mm via ESC/POS. |

## 8. PWA pieces

| Web piece | Desktop |
|---|---|
| Service worker, install prompt, "Update available" bar | Replaced: `replace/pwa-provider.tsx` provides the same context shape with the Tauri **updater** behind it ("Restart to update"). |
| Web Push subscription | Off. The app polls `/pulse` and raises native notifications; the API's push still serves phones. |
| `manifest.ts`, icons | Not used; the app has its own icons. |

## 9. What does not move

Public website, guest stay pages, the coming-soon gate, `apps/web` entirely. The desktop is the
staff House only.
