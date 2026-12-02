# 09 — Receipt printers and the cash drawer (as built)

Phase 2's counter hardware (ADR-052). Bills, receipts and kitchen/bar tickets print on thermal
(ESC/POS) printers with no dialog; the cash drawer opens for cash, and every opening is audited.

## Setting up a till (This computer → Receipt printers and cash drawer)

| Field | Meaning |
|---|---|
| Connected by | **Network** (IP, port 9100 — most Epson/Xprinter/Star LAN printers), **Installed printer** (CUPS on Linux/macOS, the Windows spooler in RAW mode — USB printers on Windows), **USB or serial port** (`/dev/usb/lp0`, `/dev/ttyUSB0`… on Linux/macOS) |
| Paper | 80 mm (48 columns) or 58 mm (32) |
| Prints bills and receipts | POS bills, receipts after payment, issued receipts not asked for on A4 |
| Prints kitchen and bar tickets | For the listed **stations** (the outlet's "device station" in POS settings), or every station when empty; 1–5 copies |
| Cash drawer is plugged in | The drawer's RJ11 cable goes into this printer |
| Logo | The hotel's mark at the top of receipts (replaces the printed name) |

"Print a test page" and "Test the drawer" check each printer. Three switches decide what happens by
itself: tickets for new orders and added items, the receipt when a bill is paid, the drawer on cash.
Settings are per computer (`printers.json` in the app data folder).

## What prints when

| In the House | Desktop does |
|---|---|
| A new open POS order | Kitchen/bar ticket on the printer for that outlet's station |
| Items added to an open order | A ticket headed **ADDED TO ORDER** with only the new items |
| A bill settled (or a quick sale settled at once) | The receipt (number, verify QR) on the receipt printer; the drawer opens if paid in cash |
| "Print bill" / "KOT" / "Print" on a receipt | Straight to the thermal printer; A4 documents and everything else still use the print window. If the printer fails: an error with **Print here instead** |
| **No sale** (title bar) | Asks why and for the person's PIN or password; opens the drawer; recorded |

Offline: the drawer still opens for a cash payment (the printer is on this computer). Anything that
needs the server's answer — a new order's ticket, the receipt number — prints the moment that change
syncs (the outbox's sync event carries the server's reply).

## How it works

- The server describes each slip as printer-neutral lines (`GET /v1/admin/pos/orders/:id/slip?kind=KOT|BILL[&last=N]`,
  `GET /v1/admin/documents/:id/slip`, contracts `SlipDTO`), built from the same data as the HTML
  documents (`apps/api/src/modules/documents/slip.ts`). UGX and USD stay in their own currency.
- Rust turns them into ESC/POS (`src-tauri/src/print/`, SBB Desktop's writer, transports and logo
  rasteriser with their tests): text is folded to ASCII, so no character in a guest's name can reach
  the printer as a command; device paths and queue names are validated.
- **The drawer is audited by Rust, not the page:** every kick queues `POST /v1/admin/pos/drawer`
  (reason SALE / NO_SALE / TEST, order, device, printer, how a No sale was confirmed) in the outbox,
  so it reaches the audit log exactly once, offline too. A No sale is checked against the person's
  PIN/password verifier on this computer (5 wrong tries → 15-minute pause).

## Tested (2026-12-02)

`cargo test` (31): ESC/POS bytes, drawer kick only when asked and attached, logo replaces the name,
station routing, settings validation, transports. In the window, against two fake network printers
(port 9100 till, 9101 kitchen): open order → kitchen ticket; added items → ADDED TO ORDER with only
those; cash settle → receipt with logo, number and QR plus one drawer kick; a bar order → no ticket
(no bar printer); No sale refused with a wrong password and a too-short reason, then opened; cash
settled **offline** → drawer at once, receipt after sync with no second kick; manual bill and receipt
prints → till, no kick. Four openings → exactly four `pos.drawer_*` audit rows.
Not yet tried on a physical printer and drawer — do that on the front-desk PC before relying on it.
