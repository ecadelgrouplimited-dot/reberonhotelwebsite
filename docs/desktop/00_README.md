# The House Desktop — plan index and decisions

Status: **Phase 1–3 complete — Windows `.exe` / `.msi`, macOS and Linux installers live** · Written 2026-11-30 · Built 2026-12-02 (ADR-050..053) · Owner: Ecadel Group (Sisi Labs engineering)

> **What exists now** (`apps/desktop`): every House screen in a native window; sign-in, lock and PIN
> switching with tokens in the OS keyring + sleep auto-lock; a full encrypted SQLCipher offline store
> with an outbox that syncs by itself (with `"Edited elsewhere"` conflict detection, delta sync with
> tombstones, batch push, and encrypted 6-hour rolling backups); print windows, automatic filing into
> `Documents/Reberon/…` (or native Save dialog when filing is off), and one-click **Open in Excel**;
> drag-and-drop photo/document uploads on Media, HR dossiers and Maintenance work orders; pop-out
> windows; native notifications, tray with live hotel pulse & walk-in shortcut, global shortcut,
> kiosk mode, autostart, support diagnostics, signed auto-updates; ESC/POS receipt & kitchen printers,
> audited cash drawer, and a guest-facing second screen for both POS bills and Front Desk check-in /
> check-out folios — [08](08_Offline_and_Sync.md), [09](09_Receipt_Printers.md). Remaining later:
> OS code-signing certificates (Phase 4) and hotel door-lock/fiscal hardware (Phase 5).

A desktop app for Reberon Hotel's staff: **The House** (today at `house.reberonhotel.com`) as a real
Windows, macOS and Linux application, built with **Tauri 2** the same way we built **SBB Desktop**
(`~/Projects/SBB/desktop`). It runs every House screen, and adds what a browser tab can't do at a
hotel front desk, a bar or a manager's office: receipt printers and cash drawers, native alerts, a
tray icon, kiosk terminals, auto-filed documents, deep links and auto-updates.

## Documents

| # | Document | What it covers |
|---|----------|----------------|
| 01 | [Architecture](01_Architecture.md) | Stack, repo layout, how the House's pages run inside the app, process model, security |
| 02 | [Porting the House](02_Porting_the_House.md) | Exactly what changes for the House to run in a desktop window: auth, the `/v1` bridge, shims, printing, offline, PWA bits |
| 03 | [Native features](03_Native_Features.md) | What the desktop adds for a hotel: counter hardware, alerts, kiosk terminals, filing, deep links… and what stays web-only |
| 04 | [Roadmap](04_Roadmap.md) | Phases, exit criteria, effort, risks |
| 05 | [Release and updates](05_Release_and_Updates.md) | Building installers for all three systems, the update key, signing, publishing |
| 06 | [Developer setup](06_Developer_Setup.md) | Getting a dev window open on Linux, Windows and macOS; troubleshooting |
| 07 | [Lessons from SBB Desktop](07_Lessons_from_SBB.md) | How SBB Desktop is built, file by file, and what we copy, adapt or skip |
| 08 | [How offline and sync work](08_Offline_and_Sync.md) | As built: the store, the outbox, why there are no duplicates, offline unlock, tests |
| 09 | [Receipt printers and the cash drawer](09_Receipt_Printers.md) | As built: setting up a till, what prints when, the audited drawer, offline behaviour |
| 10 | [Installing on the hotel's computers](10_Installing_on_hotel_PCs.md) | Step by step for whoever sets up the PCs: which Windows (10/11, 64-bit), drivers, The House, printers, customer display, till mode, kitchen screens, checks |

Start with 01 and 02. 07 is the study of SBB that this plan is based on.

## Why a desktop app (the case in one paragraph)

The House already works in a browser and as an installable web app (PWA). That is enough for a
manager on a phone. It is not enough at the counter: a browser can't print a receipt without a print
dialog, can't open a cash drawer, can't stay full-screen and locked on a shared PC, can't put a
"3 arrivals waiting" icon in the system tray, and its offline mode is limited by what service workers
are allowed to do. Tauri gives us all of that with a small installer (single-digit MB, not Electron's
~150 MB), the operating system's own browser engine, and a Rust core we have already proven in SBB.

## Proposed decisions (to confirm)

1. **Name: The House** (window title "The House · Reberon Hotel"). Bundle id `com.reberonhotel.house`.
2. **Platforms: Windows, macOS and Linux** from the first pilot. Front-desk PCs in Uganda are mostly
   Windows; development happens on Linux; GitHub builds Windows and macOS.
3. **Framework: Tauri 2** (2.12 line at the time of writing), Vite + React 19 + Tailwind 4 — the same
   versions the House uses, so its code compiles unchanged.
4. **One UI codebase.** The desktop loads the House's own pages from `apps/admin` at build time
   (SBB's `import.meta.glob` pattern). A new House screen appears in the desktop with no desktop
   change. We do **not** fork the House UI.
5. **Keep the House's own shell.** Unlike SBB (which swapped the web frame for an OS frame), the
   House already has a desktop-style shell: dock, Navigator, lock screen, PIN switching. The app adds
   a native title bar and tray around it.
6. **The API stays the source of truth.** No business rules move into Rust. Money, availability,
   folios, receipt numbers and audit stay server-side, exactly as today.
7. **Auth in "desktop mode":** tokens instead of cookies, held in the OS credential store
   (Windows Credential Manager / macOS Keychain / Linux Secret Service). Small API change (02 §2).
8. **Offline in tiers.** Phase 1 is online-first with the House's existing offline queue adapted
   (02 §6). A full encrypted local copy (SQLCipher, SBB's design) is Phase 3, and only for what a
   front desk and POS need when the internet drops.
9. **Its own update key.** The House gets a new Tauri updater key. **Never reuse SBB's key**
   (`~/.tauri/sbb-desktop-updater.key`) — the two products must not be able to update each other.
10. **Unsigned pilot, signed release.** Windows/macOS certificates are bought before the app goes to
    every computer in the hotel (05 §6).
11. **The web and PWA stay.** Phones and tablets keep using the House in the browser. The desktop app
    is for fixed workstations and counters.

## Where we are

| Thing | State (2026-11-30) |
|---|---|
| The House (`apps/admin`) | Next.js 16, React 19, Tailwind 4, TanStack Query. **61 screens, every one a client component**, using only `next/link`, `next/navigation` and `next/font`. Its own offline outbox (IndexedDB + service worker), PWA, PIN lock screen, terminals. |
| The API (`apps/api`) | NestJS. Cookie auth, but the guard **already accepts `Authorization: Bearer`**. Mutations require `x-reberon-client: admin`. Documents are HTML pages at `/v1/admin/**/print`. |
| SBB Desktop | Tauri 2 in production (v2.0.6), three platforms, auto-update, ESC/POS printing, encrypted SQLite, PIN lock, filing, backups. Our proven template. |
| This machine | Ready: Rust 1.95, WebKitGTK 4.1 dev libraries, Node 24, pnpm 10. |

The House is an **easier** port than SBB was: SBB's pages needed a shell swap and three Next.js
shims; the House needs the same three shims and no shell swap.
