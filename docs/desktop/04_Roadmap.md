# 04 — Roadmap

Effort is for one developer who knows the codebase, with Claude Code pairing. Each phase ends with
something a person at the hotel can use.

## Phase 0 — Spike (≈ 1 week)

Prove the three risky things before committing.

1. `apps/desktop` scaffold (Tauri 2 + Vite + React 19), `tauri dev` opens a window on Linux.
2. The House's pages load through `import.meta.glob` + the shims, with `<Shell>` and the dock, and
   navigation works (Navigator, back, deep pages like `/reservations/[id]`).
3. Desktop token sign-in end to end (API change §2.1 behind the `desktop` client header), bridge
   routes `/v1` through Rust, refresh on 401.
4. CI builds an unsigned Windows `.exe` and macOS `.dmg` and they open.

**Exit:** a manager can sign in on Linux, Windows and a Mac and use the Front Desk, Bookings and POS
screens online. **Kill criterion:** if more than ~10 House screens need desktop-specific rewrites,
stop and reassess (SBB's experience says it will be a handful).

## Phase 1 — Pilot: "the House, installed" (≈ 2–3 weeks)

- Custom title bar (decorations off) matching the House theme, light/dark.
- Every House screen at parity online; the `(auth)` flows replaced by a desktop sign-in.
- PIN lock + terminals via the keyring; auto-lock with the OS; device name.
- Print window for every document (folio, invoice, receipt, quotation, end-of-day, tags) +
  auto-filing in `Documents/Reberon/…`; downloads and CSV exports save properly.
- Native notifications from the live alerts, tray with today's numbers, global shortcut, badges.
- Deep links `reberon://…`, single instance, window state.
- Offline queue replayed from the page (02 §6, Phase 1 form).
- Updater with the House's own key; GitHub release workflow; installers on
  `https://house.reberonhotel.com/desktop/`.

**Exit:** installed on the front-desk PC and the manager's laptop for two weeks; staff prefer it to
the browser; an update installs itself.

## Phase 2 — The counter (Completed 2026-12-02)

- [x] ESC/POS receipts and kitchen/bar dockets (port SBB `core/src/print`), printer settings screen,
  test page, cash drawer with audited "No sale".
- [x] Kiosk mode + start with Windows for shared terminals + OS sleep auto-lock.
- [x] Guest-facing second screen (Front Desk check-in/check-out folio and POS bar/restaurant bill).
- [x] Drag-and-drop uploads (Media, HR dossiers, Maintenance work orders); open lists straight in Excel; pop-out windows; support diagnostics.

**Exit:** the bar till and the front desk print receipts without dialogs for a week; the drawer opens
only on cash or with a PIN.

## Phase 3 — Offline that survives the internet (Completed 2026-12-02)

- [x] Rust SQLCipher store (key in the keyring), migrations, mirrored front-desk + POS
  data, outbox with idempotency keys, background sync loop.
- [x] API sync endpoints: `GET /v1/admin/sync/changes?since=&area=` with
  `deleted` tombstones, and `POST /v1/admin/sync/outbox` to push queued writes in one batch.
- [x] "Offline 14 min · 3 waiting" indicator; conflict sheet ("edited elsewhere" — Apply mine anyway / Keep server's) — no silent loss.
- [x] Encrypted scheduled backups of the local store every 6 hours, with restore and USB export.

**Exit:** pull the network cable for an hour of service: check-ins, POS sales and room status
changes all reach the server, in order, once it's back.

## Phase 4 — Signed release and fleet (≈ 1–2 weeks + vendor time)

- Windows signing (Azure Trusted Signing or an OV certificate with cloud signing) and Apple
  Developer ID + notarisation (05 §6).
- Device list for the owner (version, last seen, sign out remotely), update channels (stable/beta).

## Phase 5 — Hotel hardware (as the hotel buys it)

Key-card encoder integration for the chosen door-lock brand; ID/passport scanner; fiscal device
(EFRIS e-receipts) if the hotel is registered for it.

## Risks and how we handle them

| Risk | Mitigation |
|---|---|
| A House screen relies on something web-only we haven't spotted | Phase 0 opens every route automatically (route table + smoke script); the kill criterion. |
| Silent A4 printing isn't possible through the webview on all systems | A4 uses the print window with the OS dialog (one click); only 80 mm receipts are silent (ESC/POS). Documented, not promised. |
| WebKitGTK (Linux) quirks vs WebView2 (Windows, the real front-desk PCs) | CI builds and smoke-tests Windows every change; a Windows VM or the real PC for printers. |
| Losing the updater key strands every installed copy | Back it up twice before the first release (05 §1.1). |
| Two code paths for auth | Additive API change, one shared test suite for both client types. |
| Offline double-selling a room | Availability stays server-side; offline walk-ins are provisional until sync (03 §5). |
| SmartScreen / Gatekeeper warnings scare staff | Pilot on our own machines; buy signing before rollout (Phase 4). |

## What we build first

Phase 0, step 1–3, on Linux — the spike that proves the House runs in a Tauri window. Everything else
builds on that.
