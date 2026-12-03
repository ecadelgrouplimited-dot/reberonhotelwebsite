# 10 — Installing The House on the hotel's computers

For whoever sets up the computers at Reberon Hotel: the POS terminals at the bar and restaurant,
the mini PCs in the kitchen and bar, and the front-desk and office PCs. Follow it once per
computer. Allow about an hour for a POS terminal (most of it is Windows installing).

> **Windows 7 cannot run The House.** Every computer needs 64-bit Windows 10 or 11 (§1).

---

## 1. Which Windows

| Computer | Install | Why |
|---|---|---|
| POS terminals (all-in-one touch screens) and kitchen/bar mini PCs | **Windows 10 IoT Enterprise LTSC 2021** (64-bit) | Security updates until **January 2032**; no feature updates that change things under staff; light enough for terminal hardware |
| …newer terminals/mini PCs (Intel 8th gen or later) | or **Windows 11 IoT Enterprise LTSC 2024** (64-bit) | Supported even longer; doesn't need TPM 2.0 |
| Front-desk and office PCs | Windows 11 Pro, or Windows 10/11 IoT Enterprise LTSC | Normal office PCs |

- **Always 64-bit (x64).** The House is a 64-bit app; 32-bit Windows can't run it.
- **Not plain Windows 10 Home or Pro:** their security updates ended in October 2025.
- LTSC ("Long-Term Servicing Channel") is sold through Microsoft partners and POS hardware
  suppliers with a licence per device — ask the terminal supplier first; many sell terminals
  with it. Keep each licence key with the computer's records (§10).
- Minimum hardware: 64-bit Intel/AMD processor, 4 GB RAM, 64 GB storage (SSD). Most all-in-one
  POS terminals and mini PCs meet this.

## 2. Before you start

- [ ] A USB stick (8 GB or more) with the Windows installer, made with Microsoft's tools or
      supplied with the licence. **Installing Windows wipes the computer** — copy off anything
      needed from the old Windows 7 first.
- [ ] The **drivers** for each terminal from its supplier: touch screen, built-in receipt printer,
      the customer display (often "LED8" / COM port), Wi-Fi/network. Put them on a second USB stick.
- [ ] Internet at the hotel (Wi-Fi password or a network cable).
- [ ] For each person who will use the computer: their House **email and password** (and a 4-digit
      PIN, set in The House under Your account).
- [ ] This guide, and a pen to fill in §10.

## 3. Install Windows

1. Plug in the USB stick, switch the computer on and open its boot menu (usually **F7, F11, F12 or
   Esc** while it starts — the supplier's manual says which).
2. Choose the USB stick, then **Custom: install Windows only**, delete the old partitions, and
   install on the empty drive.
3. When asked:
   - **Region:** Uganda. **Keyboard:** US.
   - **Account:** a local account (not a Microsoft account), e.g. `Till Bar` / `Kitchen` / `Front Desk 1`.
     Give it a password and write it in §10.
   - **Privacy questions:** answer "No" to everything optional.
4. After the desktop appears:
   - **Settings → Time & language → Time zone: (UTC+03:00) Nairobi**, "Set time automatically" on.
     (East Africa Time — receipts and reports depend on the correct time.)
   - **Settings → Windows Update:** install everything, restart, repeat until it says you're up to date.
   - Install the supplier's **drivers** (touch, printer, customer display, network). Restart.
   - **Activate** Windows with the licence key.

## 4. Settings for a computer that serves all day

On POS terminals and kitchen/bar mini PCs:

- **Power:** Settings → System → Power: screen off **Never** (or 30 min on office PCs), sleep **Never**.
  Control Panel → Power Options → "Choose what the power buttons do": **Shut down** on power button.
- **Windows Update active hours:** Settings → Windows Update → Active hours: **6:00 to 23:59**, so it
  never restarts during service.
- **Touch keyboard** (touch terminals without a keyboard): Settings → Devices → Typing → "Show the
  touch keyboard when not in tablet mode and there's no keyboard attached": On.
- **Sign in automatically** (optional, shared terminals only): The House has its own sign-in and
  PIN lock, so Windows can start straight to the desktop: run `netplwiz`, untick "Users must enter a
  user name and password", enter the Windows account's password. Only on computers in staff-only areas.
- **Remove what isn't needed:** uninstall leftover programs from the old system; no browser games,
  no personal accounts.

## 5. Install The House

1. On the computer, open **https://reberonhotel.com/desktop/** (or the newest *The House Desktop*
   release on GitHub) and download **`The-House-<version>-windows-x64-setup.exe`**.
2. Run it. Windows may say **"Windows protected your PC"** — choose **More info → Run anyway**
   (the app isn't code-signed yet; the update files are signed, see 05 §6).
3. The installer needs no administrator password. If the computer has never had it, it installs
   Microsoft **WebView2** first (it needs internet for that, about a minute).
4. The House opens. Check the server: the title bar's **This computer** icon (top right) →
   **Server** should be `https://api.reberonhotel.com` (it finds `https://reberonhotel.com` by itself
   if the first can't be reached).
5. **Name this computer** (This computer → Name and kiosk), e.g. *Bar Till*, *Kitchen Screen*,
   *Front Desk 1*. The name shows in the audit log and in People & Access.
6. Sign in with a House email and password. From then on The House works without internet too, and
   **updates itself** (within an hour of a new version, installed when nobody is using it).

## 6. POS terminals (bar, restaurant)

In The House on the terminal, **This computer** (title bar icon):

1. **Receipt printers and cash drawer → Add a printer**
   - **Built-in printer:** Connected by **Installed printer**, choose the terminal's printer (the
     name its driver installed), 80 mm, tick **Prints bills and receipts**, tick **The cash drawer
     is plugged into this printer** if a drawer is connected (RJ11 cable into the printer).
   - **Print a test page**, then **Test the drawer**. Save.
2. **Customer pole display** (the red number on the back):
   - Port: try **COM2** first, then COM1/COM3… (the terminal's "LED8" test tool or manual says
     which); speed **2400** (else 9600); kind **Number display (LED, 8 digits)**.
   - **Test** — it should show **8888.88**. Tick "Use the customer pole display", **Save**.
3. **Start with the computer:** Name and kiosk → "Start with the computer" on.
4. **Till mode:** sign in as the cashier, open **POS**, choose the outlet (e.g. Bar & Coffee
   Lounge), press **Till mode**. The screen becomes the till: full screen, nothing else reachable.
   - Changing cashier: **Switch person** → the next person taps their name and enters their PIN.
   - Leaving till mode: **Leave till mode** + PIN or password.
   - It stays in till mode after a restart or power cut.

## 7. Kitchen and bar mini PCs (order screens)

1. Install as in §3–§5. Name it *Kitchen Screen* / *Bar Screen*. Start with the computer: on.
2. If an **Xprinter** is attached for tickets: This computer → Receipt printers → Add a printer:
   - On the network: **Network**, the printer's IP address (hold the printer's feed button while
     switching it on to print its settings page), port 9100.
   - By USB: install the Xprinter driver, then **Installed printer**.
   - Tick **Prints kitchen and bar tickets**, stations **Kitchen** (or **Bar**). Print a test page. Save.
3. Sign in, open **POS**, choose the outlet (Kitchen & Dining or Bar & Coffee Lounge), press
   **Kitchen screen**. New orders appear within 10 seconds with a chime; tap **Ready** when done.
   Turn the speakers on.

Kitchen tickets print on the printer whose **stations** match the outlet (POS settings → outlet →
station: Kitchen, Bar, …).

## 7a. Barcode scanners

Any USB or Bluetooth barcode scanner works — The House needs no driver or setting for it. Plug it
in (or pair it), and check it once:

1. Open Notepad and scan a product. The number must appear **in full** and the cursor must jump
   to the **next line**. If not, scan the setup codes in the scanner's manual:
   - **USB keyboard (HID) mode** — not "virtual COM" / serial mode.
   - **Keyboard language: US** — with another layout the digits come out as symbols.
   - **Suffix: Enter (CR)** — usually the factory setting. (Tab works too.)
2. In The House, POS → any outlet: scan a product that's on the menu — it beeps and goes on the bill.

Scanning works wherever the cursor is; nothing needs to be clicked first.

**Giving products their barcodes** (once per product, by whoever manages stock):

- **Inventory → Add SKU / Edit**: scan into **Barcodes**. A crate or carton usually has its own
  barcode: add it too and set **one scan = 24 units** (or however many it holds).
- The POS menu item for it: **Manage menu → the item → Deduct from stock item**. Its barcodes
  then sell it at every outlet that links that stock item. A product sold but not stocked (or a
  different barcode) can have its own: **Barcodes** in the menu item.
- A barcode can belong to only one product; The House says which product already has it.

**Using it:**

| Where | Do | What happens |
|---|---|---|
| POS | Scan | The item goes on the bill (a crate's barcode adds the whole crate). Unknown → *Add it to the menu* (not in till mode) |
| POS | Type the number under the barcode in **Search** + Enter | Same as a scan, for a label that won't read |
| Inventory → **Scan stock** → *Receive a delivery* | Scan everything that came; fill in supplier and delivery note; **Record delivery** | Stock goes up; one movement per item; optional new unit cost |
| Inventory → **Scan stock** → *Count stock* | Scan every item on the shelf (or type the count); **Save count** | Each listed item is set to what was counted; items not scanned are left alone |
| Inventory → Scan stock | Scan something new | It waits under *A barcode we don't know yet*: **New item** or **It's an item we have** |

The list in *Scan stock* is kept on the computer until it's recorded, so a half-done count
survives closing the window or a power cut. Offline, a delivery or count is saved on the computer
and sent when the connection is back.

On a **phone or tablet** (The House in the browser), the **Camera** button scans with the camera
instead.

## 7b. Setting computers up from the office (version 1.0.8 and newer)

Once The House is installed and someone has signed in on a computer once, it appears in the House
under **Hotel settings → Computers & Printers** (managers and the owner). From there, without
walking to it:

- **Show its name** — its screen shows its name in big letters, so you know which box is which.
- **Printers → Search the network** — it looks for receipt printers on its own network and lists
  them with their model (e.g. *Xprinter XP-80C*); **Add** one, tick what it prints, **Send**.
  **Test** prints a test page on it.
- **Displays** — the pole display's port and speed, the customer display.
- **Mode** — till mode for an outlet, the kitchen screen, kiosk, start with the computer.
- **Copy to other computers** — the same printers on every bar till at once.

What you set there is *managed*: the computer applies it within seconds and its own This computer
screen shows it as managed. Anything you leave alone stays as set on the computer.

## 8. Front desk and office PCs

Install as in §5. Add the A4 printer as a normal Windows printer (documents print through the
print window). Optional: a receipt printer as in §6, and **Customer display** (This computer) on a
second, guest-facing screen.

## 9. Check before handing over

On every computer:

- [ ] Signs in; the title bar says **Online**.
- [ ] Pull the network cable (or turn Wi-Fi off): it says **Offline**, a sale/change can still be
      made, and after reconnecting it says **Synced** and the change is on another computer.
- [ ] Printers: test page; a POS bill prints on the receipt printer; a kitchen ticket prints in the kitchen.
- [ ] Cash drawer opens on a cash payment and with **No sale** (PIN).
- [ ] Customer display shows the total, the cash given and the change.
- [ ] Barcode scanner (if any): scanning a product puts it on the bill.
- [ ] Till mode / Kitchen screen comes back after a restart.
- [ ] This computer → Updates → **Check for updates** says it's the latest version.

## 10. Record for each computer

| | |
|---|---|
| Computer name (in The House) | |
| Where | |
| Windows edition and licence key | |
| Windows account and password | |
| Printer(s) and IP address / port | |
| Customer display port and speed | |
| Installed by, date | |

Keep this page in the office file. If a computer is replaced, sign out of The House on the old one
first (Your account → Sign out) so its offline changes are sent.

## 11. If something goes wrong

| Problem | What to do |
|---|---|
| "Windows protected your PC" | More info → Run anyway (expected until code signing, 05 §6) |
| Installer stops at WebView2 | Connect to the internet, run the installer again |
| The House says Offline but the internet works | This computer → Server → Test and save; check `https://reberonhotel.com` opens in Edge |
| A printer doesn't print | Test page from This computer; for network printers check the IP; for Installed printers print a Windows test page first |
| Customer display shows nothing | Try the other COM ports and 9600 baud; check its cable |
| A scan does nothing, or types odd symbols | Scanner in USB keyboard mode, US layout, Enter suffix (§7a); test in Notepad |
| A scan says "No product has the barcode …" | Give that product its barcode (Inventory → Edit → Barcodes) |
| No sound on the kitchen screen | Turn the speakers on and the Windows volume up; click the screen once after starting |
| Kiosk mode is on and you need printers, updates or to turn kiosk off | Click **This computer** in the title bar (or search "This computer", "printers", "kiosk"). Updates and sync work for anyone; for the rest press **Unlock settings** — a manager enters their own PIN or password. Version 1.0.5 and earlier hid the title bar in kiosk mode: quit from the tray icon, or update first |
| A print window won't close (version 1.0.0 only) | Quit The House from the tray (or Task Manager); it updates itself to a fixed version |
| Anything else | This computer → Diagnostics → Copy report, and send it to Ecadel Group support |
