# 03 — Native features (what the desktop adds for a hotel)

**Rule: everything the House does in a browser, the desktop does.** These are the extras that only
an installed app can do. Phase numbers refer to 04.

## 1. At the counter (front desk, bar, restaurant)

| Feature | What it means for staff | How | Phase |
|---|---|---|---|
| **Receipt printing without a dialog** | Settle a bill → the receipt prints. No "Print… OK" box. | ESC/POS bytes from Rust: logo, QR (receipt verification link), cut. USB, network (TCP 9100) or CUPS/Windows spooler. Ported from SBB `core/src/print`. | 2 |
| **Cash drawer** | Opens on cash settlement, or with a manager PIN for "No sale" (audited). | ESC/POS drawer-kick through the receipt printer. | 2 |
| **Kitchen and bar dockets** | An order fires to the kitchen printer and the bar printer by item. | Print stations by outlet (`pos` config), TCP 9100. | 2 |
| **Guest-facing screen** | A second monitor at check-in shows the guest their folio, total and (later) a signature pad; at the bar it shows the running bill. | The `display` window: events only, no data access. | 2 |
| **Kiosk terminal** | A front-desk PC that starts with Windows, opens full-screen on the House lock screen, and can't be closed or minimised without a manager PIN. | `tauri-plugin-autostart`, fullscreen, intercepted close, PIN check. | 2 |
| **Auto-lock with the computer** | When the PC locks, sleeps or is idle, the House locks too; the next person uses their PIN. | Window/OS events + the House's existing lock. | 1 |
| **Barcode & QR scanners** | Already work (they type like keyboards). Desktop adds scanning a receipt's QR to open it. | Keyboard wedge. | 1 |
| **Key-card encoders** (later) | Cut room key cards from the reservation. | Vendor SDK (Salto/Onity/ZKTeco/…) through a Rust module, per the lock brand the hotel buys. | 5 |
| **ID / passport scanners** (later) | Fill guest ID details from a scan at check-in. | Vendor SDK or a document-scanner folder watch. | 5 |

## 2. Knowing what's happening

| Feature | What staff see | How | Phase |
|---|---|---|---|
| **Native notifications** | "New booking — RB-9XCSC, 2 nights", "Room 204 checked out — to clean", "Urgent fault in Room 202". Clicking opens the record. Respects the owner's alert rules (Settings → Notifications & Alerts). | Poll `/pulse` + the live-alerts feed; `tauri-plugin-notification`. | 1 |
| **Tray / menu-bar icon** | Today's arrivals, departures, in-house, occupancy; "Lock now", "New walk-in", "Open the House". A dot when something needs attention. | Tauri tray API, menu rebuilt from `/pulse`. | 1 |
| **Global shortcut** | `Ctrl+Shift+Space` from any program brings the House forward with search open. | `tauri-plugin-global-shortcut` (registration may fail if another app owns it; the app still starts). | 1 |
| **Badges** | Unread count on the taskbar/dock icon. | Window badge API (Windows overlay, macOS badge). | 1 |

## 3. Documents and files

| Feature | What it means | How | Phase |
|---|---|---|---|
| **Auto-filing** | Every printed or downloaded document is also saved, sorted: `Documents/Reberon/Folios/2026-11/RB-9XCSC.pdf`, `…/Receipts/…`, `…/End of day/…`, `…/Payroll/…`. One click to open the folder. Can be switched off. | SBB `filing.rs` pattern, route → folder map. | 1 |
| **Downloads that just work** | CSV exports, CVs, reports save straight to the right folder (or ask, if filing is off). | Bridge download handling (02 §5). | 1 |
| **Drag and drop** | Drop a photo onto a work order, a document onto an HR file, a CV onto a job. | Tauri file-drop events → existing upload endpoints. | 2 |
| **Open in Excel** | Open a list (guests, stock, guest list) in Excel/LibreOffice directly. | Save CSV/XLSX to a temp folder, open with the OS. | 2 |

## 4. Getting around

| Feature | How | Phase |
|---|---|---|
| **Deep links** `reberon://reservation/RB-9XCSC`, `reberon://maintenance/WO-0001`, `reberon://careers/AP-…` from emails, WhatsApp and the web | `tauri-plugin-deep-link` + `tauri-plugin-single-instance` (registered first, with its `deep-link` feature) so a second launch hands the link to the running app | 1 |
| **One window only** | `tauri-plugin-single-instance`: opening the app again focuses it | 1 |
| **Remembers size and position** | `tauri-plugin-window-state` | 1 |
| **Pop-out windows** | Room rack or the Today board on a second monitor; two reservations side by side | 2 |
| **Starts where you left off** | Last screen restored after an update or restart | 1 |

## 5. Working without internet (Phase 3)

Kapchorwa connections drop. What keeps working, and how it's shown ("Offline 14 min · 3 waiting"):

| Area | Offline |
|---|---|
| Front desk: arrivals, departures, in-house list, room status, check-in/out, payments taken | Full — queued, synced in order with idempotency keys |
| POS: menu, open bills, orders, settle (cash/MoMo reference), receipts, dockets | Full |
| Housekeeping: board, status changes | Full |
| Maintenance & lost-and-found: report, log | Full |
| Reports, finance, HR, website editor, careers, settings | Last-viewed copy, read-only; changes need the connection |
| Online booking engine, payments by link, emails | Online only (they're server work) |

Room availability for new bookings stays a server decision: offline walk-ins are taken as
"provisional" and confirmed on sync, so the hotel can never double-sell a room.

## 6. Keeping the app healthy

| Feature | Phase |
|---|---|
| Auto-update in the background, "Restart to update" (never forced mid-shift) | 1 |
| Device name ("Front Desk PC 1") in Settings, shown in Active devices and the audit log | 1 |
| Diagnostics: "Copy a report for support" (version, OS, last errors, queue size — no guest data) | 1 |
| Encrypted local backup of the offline store, scheduled, with restore | 3 |
| Remote device list for the owner: version, last seen, sign out a device | 4 |

## 7. Deliberately not in the desktop

- The public website, guest booking/stay pages, Sipi Concierge (guest-facing).
- Server-side jobs: night audit maths, availability, payments, emails, payroll calculation.
- Anything that needs a guest's own device (stay page, feedback links).
