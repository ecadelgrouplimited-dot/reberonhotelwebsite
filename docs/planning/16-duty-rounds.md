# 16 · Duty Rounds (M23): Q-Tap's job, done inside the House

Status: **Approved** by the client on 14 December 2026, marked urgent. **Stage 1 built on 15 December 2026** (see §0.1). Recorded as ADR-095 in the decisions log.
Module name: **Duty Rounds**. In the House it appears as the **Rounds** app.
In code: API module `rounds`, permissions `rounds:*`, tables `Checkpoint…` / `RoundScan…`.

Sources: `qtap/Q-Tap_Manager_Manual.pdf` (v1.0, December 2026), and the client's voice note of 14 December 2026 (`docs/audio/`, transcript in `docs/audio/2026-12-14-duty-rounds-call.txt`).

---

## 0. The client's direction (voice note, 14 December 2026)

**Where §0 and the design below disagree, §0 wins.** The design sections are being updated to match.

### Decided
1. **Build it in the House, not as a second app.** Approved and **urgent**.
2. **Two levels: staff do, the manager confirms.**
   - Staff scan and tick what they did.
   - **Nothing counts as done until a manager has gone to the place, checked it and pressed Confirm.**
   - *"Someone can just scan yet they didn't do anything."*
   - Managers must leave the office and check. Their confirmations are themselves tracked, so a manager who approves work that wasn't done is answerable.
3. **Fixed rhythms.**
   - **Public toilets: every 30 minutes.**
   - Other areas: every 30 minutes or hourly.
   - *"By this time I must do this"*: every duty has a time it is due.
4. **Not only places: every daily duty of every role.**
   - Beyond cleaning, each role's routine duties are on the list. Examples the client gave: the bar has **taken stock**; **requisitions are done on time**; the **kitchen** is clean and delivering.
   - Where the House already records the work (a stock count, a requisition), the duty is ticked from that record. It still goes to the manager for confirmation.
5. **Any issue must be reported.**
   - A broken light, a missing item, a fault: reported from the checklist.
   - This is the "Report it → work order / requisition" path in §4.4.
6. **Performance reports on everything.** Per person and per department, accountable at the end of each day.
   - Each report shows **done on time / late / missed** and, separately, **confirmed / rejected by the manager**.

### Checklists the client named

| Area | Items to check (client's words, tidied) |
|---|---|
| **Guest room** (room attendant) | Floors · toilet and bathroom ("everything in the toilet") · glass · door · balcony · sheets changed · towels changed · toilet paper · shower gel refilled · lights working · any issue reported |
| **Public toilets** (every 30 min) | Toilet clean · toilet paper refilled · hand-wash soap refilled · sink area clean · floor dry (not wet) |
| **Health club** (gym, spa and sauna) | Enough towels · enough water* · floors clean · toilets clean · shower gel · slippers · locker keys* |
| **Laundry** | Laundry done on time |
| **Kitchen** | Clean · delivering (orders out) |
| **Bar** | Stock taken |
| **Department heads** | Requisitions raised on time |

Confirmed with the client's side (14 December 2026): it is *glass*, not "grass"; "London" is *laundry*; the health club is the **gym, spa and sauna**.

\* Still unsure in the transcription: "workers" (possibly *water*) and "a key" (probably *locker keys*).

### 0.1 Stage 1 as built (15 December 2026)
- **Tables:** `Checkpoint`, `ChecklistTemplate`, `RoundScan`, `RoundMissNote`.
- **Permissions:** `rounds:scan` (every staff role), `rounds:confirm` and `rounds:manage` (owner and manager; grantable).
- **API:** `/v1/admin/rounds/*`.
- **House app:** **Rounds** (`/rounds`): *Today*, *Scan & confirm*, *Checkpoints*, *Scan log*. Stickers link to `/r/<token>`.
- **Scanning:**
  - The camera scanner reads the QR raw (case-sensitive).
  - Position (high accuracy) and a 320 px front-camera JPEG go inside the JSON, so the offline outbox carries them.
  - Photos are stored at `private/rounds/…` and served only through `GET rounds/scans/:id/photo` (`rounds:confirm`, audited).
- **Confirmation:**
  - `POST rounds/confirm` needs the current sticker token: the manager scans it at the place.
  - It is refused when the manager's GPS is beyond twice the radius, and refused for one's own work.
  - It is refused when the visit is already decided. Rejecting needs a reason.
- **Due times:**
  - Worked out from the schedule, never stored.
  - Night rounds belong to the day they start.
  - Due times before the checkpoint existed are not counted.
  - One scan per due time; a second is *extra*.
- **Problems:** a failed item needs a reason; *Report to maintenance* creates a work order (at the room if the checkpoint has one).
- **Ready lists:** from the client's lists (public toilet every 30 min, guest room, health club = gym/spa/sauna, kitchen, laundry, bar stock, requisitions).

**Stage 2 as built (16 December 2026):**
- **Room checkpoints** (`POST rounds/checkpoints/rooms`, one per guest room): the scan moves the housekeeping task to *done*; a confirmation is the *inspection*; a rejection puts it back to *to do*.
- **Duties from records:** `autoSource` STOCK_COUNT | REQUISITION with an optional department; checked every 10 minutes and before a report; one scan per record (`sourceRef`), only records made after the duty was set up; still confirmed by a manager.
- **Clock in / out** (`kind: CLOCK`): fills `StaffShift.actualCheckIn/Out` and PRESENT / LATE (10-minute grace).
- **Performance** (`GET rounds/performance`, up to three months): totals, day by day, people, departments, managers (with median delay), checkpoints, most frequent failures; print / PDF.
- **Close the Day** has a *rounds* check; the **Owner Brief** shows today's figures when under 90% or something was missed.
- **Alerts:** rule *DUTY_ROUNDS* (managers, owner) for a missed round (one per checkpoint per run) and for a reported problem.

**Stage 3 as built (17 December 2026, ADR-096):**
- **Employee number + PIN** (`/staff`, `POST /v1/staff/login`): a narrow session (cookie `rb_staff`, 12 h, issuer `reberon-staff`) that can call only `/v1/staff/*`; the House guard is unchanged. PINs are keyed HMACs in `StaffPin`; five wrong tries lock the number 15 minutes; the login is throttled per person and address. Staff with a linked House account are recorded under that account.
- **Phones** (`StaffPhone`, cookie `rb_phone`): first trusted, later ones wait (alert); approve / block / forget by HR or `rounds:manage`; never your own.
- **Numbers:** `REB-EMP-nnn`, next = highest ever + 1 (deleted staff included).
- **NFC** (`Checkpoint.nfcSerial`, `requireTap`): Web NFC on Android; the tag's factory serial must match, sent by the in-app read.
- **Photo retention** (`rounds.photoDays`, 30): nightly deletion, scans kept and flagged `PHOTO_DELETED`.
- **Offline** on the PIN page: scans queued on the phone with a client reference, recorded once; the last checklist of each sticker is kept so a known sticker opens without signal.

**Not built:** hotel-network check.

### Still open from §7
The photo at every scan, flag or refuse off-radius scans, photo retention, and who gets a PIN-only sign-in. The call didn't cover these, so the recommendations stand until the client says otherwise.

### What this changes in the design
- **Manager confirmation is a step for every scan, not only for problems.**
  - `RoundScan.review` becomes `PENDING_CONFIRMATION → CONFIRMED | REJECTED`, with the manager's own scan of the same checkpoint (time, position, photo) as proof they were there.
  - A confirmation without the manager's scan at the place is not allowed.
  - Compliance shows two numbers: **done** (staff) and **confirmed** (manager).
- **Guest rooms use the existing housekeeping task.**
  - A room's checklist completes the `HousekeepingTask`.
  - The manager's Confirm is its existing **inspect** step (dirty → clean → inspected).
  - So the room rack shows the room as inspected only after the manager's check.
- **Duties without a place** (`kind: DUTY`): a checkpoint with no sticker, due by a time, done by a person or role.
  - It is ticked by hand, or automatically from a House record. The bar's stock count is a `StockCountSession` closed; requisitions are `Requisition` rows raised by the due time.
  - The manager then confirms it.
- **The 30-minute rhythm.** Schedules already allow `everyMin: 30`. Public-toilet checkpoints default to it, with an on-time window of ±5 minutes and a late limit of 10.
- **Performance report.** Per person, per department and per day:
  - due · done on time · late · missed;
  - confirmed · rejected;
  - issues reported.

  For managers there is a second line: **confirmations made, and how soon after the work**.

## 1. What Q-Tap does, in one paragraph

A QR sticker goes at every place that must be visited: a toilet, a gate, a kitchen, the boiler room.
Staff scan it with an Android app. Each scan records:
- **who** (signed in with company code, Staff ID and PIN);
- **where** (GPS, checked against the point's pin and radius);
- **when** (compared with a schedule: on time, late or missed);
- a **front-camera photo** of the person;
- the answers to a short **checklist** ("Floor mopped: Yes", "Fridge 3 °C").

Managers see a dashboard, a queue of **exceptions** (failed items, scans away from the point, fake GPS, new phone, missed slots) to resolve or reject, and **compliance reports** by point, by hour and by person.

## 2. Why not run Q-Tap next to the House

| Q-Tap as a second app | Duty Rounds in the House |
|---|---|
| A second list of staff, Staff IDs and PINs to keep in step with HR. Leavers must be switched off twice. | The people are the HR staff list (`StaffProfile` ↔ `User`). Terminating someone in HR stops their scans at once. |
| "Teams" and "sites" typed in again. | Teams are our **departments** (`HotelDepartment`). The site is the hotel. Areas are our floors, rooms and outlets. |
| A side-loaded APK ("Install without scanning", Play Protect warnings) and its own updates. | The House already installs on phones as an app (PWA, `sw.js`) and updates itself. No APK, no Play Store. |
| A failed item ("No soap", "Tap leaking") is a note someone has to retype somewhere. | A failed item becomes a **maintenance work order** or a **requisition** in one tap, already linked to the place and the person. |
| Its own web admin, logins, audit trail and photo storage. | Our sign-in, roles, audit log, private storage, push alerts and offline outbox. |
| Compliance reports on their own. | Rounds show up where managers already look: the Owner Brief, Close the Day, the staff member's HR file and attendance. |
| Data held by a third party (photos of our staff, their movements). | Data stays on our server, under our retention rules. |
| A subscription. | No extra cost; same server. |

**What we keep from Q-Tap:** the idea is good and the manual is a clear specification. Points, schedules with an on-time window and a late limit, checklists with alert rules, the review flow, excuse/follow-up of missed slots, sticker re-issue, and offline scans that keep their real time.

## 3. What the House already has (reuse, don't rebuild)

| Q-Tap needs | Already in the House |
|---|---|
| Staff, roles, teams | `StaffProfile` (HR), `User` with role presets and per-person grants, `HotelDepartment` |
| Staff ID + PIN sign-in | `StaffProfile.employeeNumber` + `User.pinDigest` (keyed HMAC, 5-try lockout), used today for till quick-switch |
| Phone app, offline | Admin PWA (`apps/admin/public/sw.js`), offline outbox (`lib/offline`) that replays queued writes with their original time |
| QR scanning with the camera | `components/ui/camera-scan.tsx` (native `BarcodeDetector`, ZXing WASM fallback, torch), already reads `qr_code` |
| QR generation and printing | `renderQrSvg` (documents), the print path with 80 mm and A4 (`docShell`, `printDoc`) |
| Photos in private storage | `createStorage()` with `private/…` keys, never served publicly (as the Launch safety copies, `private/launch/…`) |
| Places | `Room` (number, floor), POS outlets, store locations, departments |
| Follow-up of problems | `WorkOrder` (maintenance), `Requisition`, `HousekeepingTask` (with inspect step) |
| Attendance | `StaffShift.actualCheckIn / actualCheckOut / attendanceStatus` |
| Daily oversight | Close the Day checks, Owner Brief, Alerts / push (`PushSubscription`) |
| Who did what | `AuditService` on every change |
| Nightly jobs | `@nestjs/schedule` crons in Africa/Kampala (rack, stock, careers) |

## 4. Design

### 4.1 Words

| Q-Tap | Duty Rounds |
|---|---|
| Organisation, company code | Not needed: one hotel, one sign-in |
| Site / Area | The hotel / **zone** (free text such as "Ground floor", "Back of house", "Grounds") or a link to a room, outlet or store |
| Scan point | **Checkpoint** |
| Checklist template | **Checklist** (reusable), copied onto a checkpoint |
| Slot | **Due time** |
| Team | **Department** |
| Exception | **Needs review** |

### 4.2 Data (new tables only; everything else is linked)

```prisma
model Checkpoint {
  id             String   @id @default(uuid(7)) @db.Uuid
  code           String   @unique          // printed on the sticker: "GF-WC-GENTS"
  name           String                    // what staff see: "Gents toilet · Ground floor"
  zone           String?
  departmentCode String?                   // who scans it; null = anyone on duty
  roomId         String?  @db.Uuid         // optional links to what it is
  outletId       String?  @db.Uuid
  kind           String   @default("SCAN") // SCAN | CHECKLIST
  items          Json     @default("[]")   // checklist items (types below), copied from a template
  schedule       Json     @default("{}")   // see 4.3
  /// Secret in the QR. Re-issue = new token; old stickers stop working at once.
  token          String   @unique
  tokenIssuedAt  DateTime @default(now())
  lat            Float?
  lng            Float?
  radiusM        Int      @default(40)
  offRadius      String   @default("FLAG") // FLAG | REFUSE
  isActive       Boolean  @default(true)
  isSeed         Boolean  @default(false)
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  scans RoundScan[]
}

model ChecklistTemplate { id, name, items Json, createdAt, updatedAt }

model RoundScan {
  id            String   @id @default(uuid(7)) @db.Uuid
  checkpointId  String   @db.Uuid
  userId        String   @db.Uuid          // the House account that scanned
  staffId       String?  @db.Uuid          // their HR record
  scannedAt     DateTime                   // the phone's moment of scanning (kept when sent later)
  receivedAt    DateTime @default(now())   // when the server got it
  dueAt         DateTime?                  // the due time it counts for
  timing        String                     // ON_TIME | LATE | EXTRA (no due time) 
  lat           Float?
  lng           Float?
  accuracyM     Int?
  distanceM     Int?
  photoKey      String?                    // private storage; deleted after N days, the scan stays
  answers       Json     @default("[]")    // [{ itemId, value, alert, reason }]
  flags         String[] @default([])      // ITEM_FAILED, OFF_RADIUS, NO_GPS, WEAK_GPS, CLOCK, NEW_PHONE, OFF_NETWORK, NO_PHOTO
  review        String   @default("NONE")  // NONE | OPEN | RESOLVED | REJECTED
  reviewNote    String?
  reviewedById  String?  @db.Uuid
  reviewedAt    DateTime?
  workOrderId   String?  @db.Uuid          // follow-up raised from this scan
  requisitionId String?  @db.Uuid
  deviceId      String?                    // the phone (4.6)
  isSeed        Boolean  @default(false)
  @@index([checkpointId, scannedAt])
  @@index([userId, scannedAt])
  @@index([review])
}

/// A due time nobody scanned, once someone has dealt with it.
model RoundMissNote {
  id String @id; checkpointId String; dueAt DateTime
  action String            // EXCUSED (doesn't count against compliance) | FOLLOWED_UP
  reason String; byId String; createdAt DateTime
  @@unique([checkpointId, dueAt])
}

/// Phones people scan from (first one trusted automatically, others wait for approval).
model StaffPhone {
  id String @id; userId String; fingerprint String; label String?
  status String           // TRUSTED | WAITING | BLOCKED
  firstSeenAt DateTime; lastSeenAt DateTime; approvedById String?
  @@unique([userId, fingerprint])
}
```

Missed due times are **worked out, not stored**: from each checkpoint's schedule and the scans, the API knows every due time of a day and which have no scan by the late limit. Only an excuse or a follow-up is written down. This is what Q-Tap does too, and it means changing a schedule needs no migration of slots.

### 4.3 Schedules (same as Q-Tap)

```json
{ "mode": "EVERY", "everyMin": 60, "from": "07:00", "to": "19:00",
  "days": [1,2,3,4,5,6,0], "onTimeMin": 10, "lateMin": 20 }
{ "mode": "AT", "times": ["07:00","12:30","17:00"], "days": [...], "onTimeMin": 10, "lateMin": 20 }
{ "mode": "ANY" }
```

Times are Kampala time. A night round has `to` earlier than `from` (18:00 → 06:00) and belongs to the business date it starts on, like Close the Day.

### 4.4 Checklist items (same types as Q-Tap)

| Type | Staff see | Alert when |
|---|---|---|
| Yes / No | two big buttons | the answer you choose ("No" usually) |
| Number | a number box (with unit) | outside min–max (fridge 0–5 °C) |
| Choice | one button per option | one of the options you mark (e.g. "Bad") |
| Text | a note | never |
| Photo of the area | the back camera | never; kept with the scan |

An answer that raises an alert asks **Why?** before the scan can be sent, and offers **Report it**:
- **Maintenance:** creates a `WorkOrder` at that place (room or zone), with the photo and the staff member's words.
- **Ask for stock:** opens a requisition line for the department ("Liquid soap × 2").

That is the main thing a separate app can't do.

### 4.5 Scanning on the phone

The scanner lives in the House PWA at `/rounds/scan`. It's one tap from the dock, and a home-screen shortcut can open it straight away.

1. The camera opens (`camera-scan.tsx`). The QR holds `https://suite.reberonhotel.com/r/<token>`. Scanned with the phone's own camera app, that link opens the House on the right checkpoint too, so the sticker works even without opening the app first.
2. The phone reads its position with `navigator.geolocation`: high accuracy, 8 s timeout, and the accuracy is kept.
3. **Photo:** the front camera takes one still frame. Two differences from Q-Tap, on purpose:
   - A browser can't hide its camera indicator, and we shouldn't try.
   - We tell staff plainly that the photo is taken, and why.

   It is still never shown in the phone's gallery or kept on the phone after sending. Only reviewers see it, in the House.
4. The checklist, if any, then **Send**.
5. A receipt: on time or late, the distance, the next checkpoint due.

**Offline:** the scan, its position and the photo (as a blob in IndexedDB) go into the existing outbox. They are sent when the phone is back online, with `scannedAt` kept. The server compares `scannedAt` with `receivedAt` and the phone's clock offset (sent with every request) and flags `CLOCK` if they disagree.

**Sign-in:** two ways, both already in the House.
- Staff who have a House login sign in as usual.
- Cleaners and guards without one sign in with their **employee number + PIN**. This needs a new, limited sign-in: it opens only Rounds (and their own shifts). It is the same PIN as the till quick-switch, and it is set in HR.

### 4.6 Checks against cheating (honest about what a web app can do)

| Q-Tap check | Duty Rounds |
|---|---|
| GPS radius | Same: distance to the checkpoint's pin, `FLAG` (default) or `REFUSE`. The first scan with accuracy ≤ 30 m sets an empty pin. |
| Fake-GPS app detection | **A web app cannot see this.** Instead: (a) `OFF_NETWORK` when the scan didn't come over the hotel's network (the server knows the hotel's public IP, set in Settings), (b) GPS accuracy and jumps between scans, and (c) optionally **NFC tags** at critical points (Android Chrome reads them with Web NFC; a photo of a sticker can't be scanned from the car park). |
| New phone | `StaffPhone`: a random id kept on the phone (IndexedDB + cookie). The first phone is trusted; another waits for approval in HR → the person's page. Scans from it are flagged `NEW_PHONE` for 24 h. |
| Copied sticker | **Re-issue**: a new token, and the old QR stops at once. Each scan's token must be current. |
| Photo | Reviewers see who scanned. Repeated `NO_PHOTO` shows on the person. |

### 4.7 The House screens

**Rounds** (new app in the House; Operations group):
- **Today:** scans today vs. yesterday by now; compliance % (due times done, excused ones left out); missed; needs review; who is scanning; a compliance-by-hour bar (green ≥ 90 %); latest scans with photo and result.
- **Checkpoints:** list, filter by zone or department. **New checkpoint**: details, checklist (load a template), schedule, location (a pin on a map; the House has no map library yet, so either a small OpenStreetMap tile view, or simply "set by the first good scan" plus a radius), checks. Tick several and **Print stickers**: an A4 sheet or one per page; the 80 mm receipt printer also works for small stickers.
- **Needs review:** photo, map (where the phone was vs. the checkpoint's circle), answers and reasons. **Resolve** (with a note), **Reject** (note required; the scan stops counting) or **Report it** (work order / requisition).
- **Missed:** each due time nobody scanned: **Excuse** (reason: "Pool closed for repair") or **Followed up**.
- **Scan log:** filters, CSV and Excel through the existing `ExportMenu`.
- **Compliance:** a day grid of checkpoints × hours (✓ on time, ◐ late, ! failed item, ✕ missed, • due now), a date range per checkpoint, by staff, and the most common failures. Print / PDF through the existing print path.
- **Checklists:** templates.

**Staff on their phones:** *My rounds* (what's due now, next, overdue; today's progress), the scanner, and *My scans* (7 days: OK, issue, late, flagged, rejected).

### 4.8 Joined to the rest of the House

- **HR:** each person's page gets a Rounds tab: their scans, on-time %, failed items and flags. Their phones (approve or block) sit next to the PIN. A leaver's sign-in and scans stop when HR terminates them; nothing else to switch off.
- **Attendance:** an optional checkpoint of kind `CLOCK` (staff entrance). The first scan of the day fills `StaffShift.actualCheckIn` and sets attendance to Present or Late against the shift's start; the last scan fills check-out. The roster's attendance column then fills itself.
- **Housekeeping:** a room's checkpoint (`roomId`) can count as the *inspection* of that room's task, and a cleaning checklist on it replaces paper.
- **Maintenance:** failed items → work orders (4.4). A checkpoint inside a room links the order to the room, so a long job can block the room as now.
- **Close the Day:** a *worth a look* check: "7 missed rounds, 3 scans need review".
- **Owner Brief:** one line with today's compliance and the worst checkpoint.
- **Alerts:** a missed security round, or a "Fake/off-network" scan at night, pushes to the duty manager (existing push and alert rules).
- **Audit:** checkpoints, re-issues, reviews, excuses and phone approvals all go through `AuditService`.

### 4.9 Permissions

| Permission | Who by default | Can |
|---|---|---|
| `rounds:scan` | every staff role, and PIN-only staff | scan; see own rounds and history |
| `rounds:review` | managers, heads of department (their department only) | dashboard, review, excuse, reports |
| `rounds:manage` | owner, manager | checkpoints, checklists, stickers, re-issue, settings |
| (read-only) | owner, accountant | dashboard and reports |

Photos are visible with `rounds:review` only. The API enforces all of this; the House only hides buttons.

### 4.10 Privacy (Uganda Data Protection and Privacy Act, 2019)

- Staff are told in writing, at onboarding (HR → documents), that scans record their position and a photo, why, and for how long. Their acknowledgement is kept in their HR file.
- The phone sends its position **only at the moment of a scan**. There is no tracking in between.
- Photos are kept **30 days** by default (Settings → Rounds); a nightly job deletes older ones and keeps the scan. The scan record is kept like other operational records.
- Photos are private files (`private/rounds/<scanId>.jpg`), served only through an authorised API route, never as public URLs; viewing one is audited.

## 5. Build plan

| Phase | What | Rough size |
|---|---|---|
| **1. Core** | Tables; checkpoints, checklists and schedules; QR stickers and re-issue; the scanner (QR, GPS, photo, checklist, offline); due times on time / late / missed; Today dashboard; Needs review; Missed; scan log; `rounds:*` permissions; employee number + PIN sign-in limited to Rounds | 6–8 days |
| **2. Joined up** | Report it → work order / requisition; HR Rounds tab and phone approval; CLOCK checkpoints → attendance; Close the Day and Owner Brief lines; alerts; compliance reports (grid, range, by staff, top failures) with print and CSV | 4–5 days |
| **3. Extras** | Hotel-network check; NFC tags; photo retention setting and nightly clean-up; stickers on the 80 mm printer; desktop wall display of today's rounds; manual chapter | 2–3 days |

Tests (API, as for every module): a scan inside and outside the radius; on time, late and missed around the window; a night schedule across midnight; an offline scan arriving later with its real time; an old token after re-issue refused; a second phone waiting; Reject removing a scan from compliance; Excuse leaving a due time out of compliance; a failed item raising a work order; a PIN-only user unable to open anything but Rounds.

## 6. First checkpoints to set up (suggestion)

| Zone | Checkpoints | Schedule | Department |
|---|---|---|---|
| Public toilets | Gents / Ladies · Ground floor, Restaurant | every 60 min, 07:00–22:00 | Housekeeping |
| Kitchen | Cold room (temperature), Dish area, Grease trap | 07:00, 12:00, 17:00, 21:00 | Kitchen |
| Security | Main gate, Back gate, Car park, Generator house, Perimeter north | every 2 h, 19:00–07:00 | Security |
| Health club | Steam room, Sauna, Changing rooms | every 2 h, 06:00–21:00 | Health club |
| Plant | Boiler / water heater, Water tank, Generator (fuel, hours) | 08:00, 20:00 | Maintenance |
| Staff entrance | Clock in / out (`CLOCK`) | any time | everyone |

## 7. Decision needed from the owner

1. **Photo at every scan:** yes as in Q-Tap, with staff told, or only at security and clock-in checkpoints?
2. **Off-radius scans:** flag (recommended) or refuse?
3. **Photo retention:** 30 days (proposed) or longer?
4. **Who gets a PIN-only Rounds sign-in:** cleaners, guards, gardeners and kitchen porters?
