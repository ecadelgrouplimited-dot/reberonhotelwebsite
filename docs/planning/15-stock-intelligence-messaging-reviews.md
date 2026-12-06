# 15 · Stock intelligence, guest messaging, reviews & "Accommodation"

Status: **planned 2026-12-06, implementation started the same day — see Progress at the end.**
Owner's brief (Denis, 6 Dec 2026), in his words:

> We are renaming rooms to accommodation … make the requisition module extremely powerful, it is the one feature the boss needs more than anything … we have a stock in of 2 bags of Irish, he needs reports to be easily understandable, so he understands how stock compares, the pricing and the rest … a module that automatically tries to reconcile how items are being used, the pricing, and the revenue based on the stock item … intelligent reporting, interactive, using our AI module … prints powerful reports … message templates completely changed … booking confirmation should include special requests, how they can reach us quickly, our location … where the client is coming from (Kampala, Mbale) … ratings module: at check-out we ask for the rating and experience, we approve them in the system, and a powerful, creative public reviews page.

This document is the plan. Decisions that change the data model or behaviour are recorded as ADRs in [12-decisions-log.md](12-decisions-log.md) as each part lands.

The work has five parts:

| # | Part | Why it matters | Order |
|---|---|---|---|
| A | "Rooms" becomes **Accommodation** on the public site | Brand language | 1 (small) |
| B | **Stock intelligence**: costed stock, recipes, automatic reconciliation, price watch, revenue per stock item, AI analyst, printable reports | The owner's top need | 2 (largest) |
| C | **Guest messaging** rebuilt: where the guest comes from, special requests, quick contact, location and route, rich confirmation | First impression | 3 |
| D | **Ratings & reviews**: star ratings by category at check-out, moderation, hotel replies, public reviews page | Trust and sales | 4 |
| E | Cross-cutting: permissions, audit, offline, desktop, seed, tests | Quality | throughout |

The desktop app is rebuilt **after** the web parts land (owner's instruction).

---

## A · Rooms → Accommodation

**Goal:** guests see "Accommodation" everywhere. Old links keep working.

1. **URL.** The public route becomes `/accommodation` (list) and `/accommodation/[slug]` (one room type). `/rooms` and `/rooms/:slug` return a **301 redirect** to the new URLs (next.config `redirects`). That keeps search rankings, printed QR codes and shared links working.
2. **Data, not code.** The navigation, the page title, the hero and the CTAs live in the database (`NavigationItem`, CMS `Page` blocks). A **data migration** updates the live rows:
   - A header, mobile or footer nav label of exactly "Rooms" becomes "Accommodation", and its URL `/rooms…` becomes `/accommodation…`.
   - The CMS page with slug `rooms` keeps its slug internally. It is served at `/accommodation`, and its title and eyebrow become "Accommodation".
   - Block CTAs that link to `/rooms` are rewritten to `/accommodation`. Their labels change only when they are exactly "Explore rooms" or "Rooms", so text the owner wrote is not lost.
3. **Seed** (`packages/db/seed/demo/navigation.ts`, `pages.ts`) is updated so fresh installs match.
4. **Hard-coded strings** in apps/web are updated: booking flow "Rooms for …", the concierge USSD menu "Rooms & prices", the widget and the coming-soon gate. Routes, links and the sitemap point at `/accommodation`. Concierge tool texts that guests see say "accommodation". Internal names (models, the API, the admin "Room Rack") are **unchanged**: staff still say rooms.
5. **Admin labels.** The website editor's "Rooms" item becomes "Accommodation"; the operational screens keep "rooms".

**Done when:** every guest-visible "Rooms" heading or link says Accommodation, `/rooms` redirects, and a search of apps/web finds no guest-visible "Rooms" string.

---

## B · Stock intelligence (requisitions, stock, cost, usage, revenue)

### B.1 What exists today (2026-12-06)

- `InventoryItem` stores one `unitCostMinor`, which each receipt **overwrites**. There is no cost history and no average.
- `StockMovement` records quantity and balance but **no cost, no supplier and no requisition link**.
- A requisition goes PENDING → MANAGER_APPROVED → DIRECTOR_APPROVED → DISBURSED. Disbursing **adds** the approved quantity to stock: it acts as a purchase requisition. It does not record the actual price paid, the supplier or the quantity actually received.
- A POS item can link 1:1 to one stock item (a bottle of beer). Each sale takes off one unit. There are **no recipes**, so a plate of chips cannot use 250 g of Irish potatoes.
- Cost of sales in the reports comes only from Expenses in a COGS category. Stock plays no part.
- Counts overwrite `onHand`. The difference is not explained.
- The AI module (DeepSeek, via the vault integration) only powers the public Sipi Concierge. **There is no admin AI.**

So today the owner cannot answer: *"We bought 2 bags of Irish potatoes for UGX 260,000. How much did we use, how many plates did that make, what did we earn from them, and is anything missing?"* Part B makes that question answerable in one screen, in plain words, and printable.

### B.2 Concepts (plain language, used in the UI)

| Term | Meaning |
|---|---|
| **Stock unit** | The unit the store counts in, e.g. kg for potatoes, bottle for beer. Quantities are whole numbers in this unit. |
| **Pack** | How it is bought: 1 bag = 100 kg, 1 crate = 24 bottles. Receiving "2 bags" adds 200 kg. |
| **Recipe** | What one sale of a menu item uses: Chips (portion) = 0.25 kg Irish potatoes + 0.05 L cooking oil + 1 sachet salt. |
| **Should have used** (theoretical) | Sales × recipes, for the period. |
| **Did use** (actual) | Opening stock + received − closing count − recorded waste. |
| **Gap** (variance) | Did use − should have used. A positive gap is unexplained loss (waste, theft, over-portioning, a missing recipe). |
| **Average cost** | Weighted average purchase cost per stock unit, kept as each receipt arrives. |
| **Food cost %** | Recipe cost ÷ selling price. |
| **Earned from** | Revenue of the menu items that use the stock item, apportioned by each item's share of the recipe cost. |
| **Days of cover** | Stock on hand ÷ average daily use. |

### B.3 Data model changes (one migration, additive, nothing dropped)

- `InventoryItem` gains:
  - `packUnit String?` and `packSize Int?` (1 BAG = 100 KG)
  - `avgCostMinor BigInt` (weighted average per stock unit, rounded) and `currency` (default UGX)
  - `lastPurchaseMinor BigInt?` and `lastPurchasedAt DateTime?`
  - `supplierId` (preferred supplier, optional)
- `StockMovement` gains:
  - `costMinor BigInt?` (total value of the line at its cost: the purchase price for receipts, the average cost for issues and waste)
  - `currency`
  - `supplierId`, `requisitionId` and `expenseId`
  - `reason` (for waste and adjustments: spoiled, expired, broken, staff meal, complimentary, theft suspected, count correction)
  - `posOrderId`, when a sale caused the movement
- New `RecipeLine` model:
  - Fields: `posItemId`, `inventoryItemId`, `quantity Decimal(12,3)` in stock units, `note`.
  - A menu item can have many lines. The existing 1:1 `PosItem.inventoryItemId` is treated as an implied recipe of 1 unit and migrated into `RecipeLine` (kept for compatibility).
- New `StockCountSession` model (one stock-take):
  - Fields: department or store, started and closed by/at, status, notes.
  - Lines live on `StockMovement` (type ADJUSTMENT, with `countSessionId`) so the counted and expected figures are both kept.
- `RequisitionItem` gains:
  - `quantityReceived Int?`, `actualUnitMinor BigInt?` and `actualTotalMinor BigInt?`
  - `supplierId`, `receivedAt`
- `Requisition` gains `supplierId`, `purchasedAt`, `receivedAt`, `receiptMediaId` (photo of the supplier's receipt) and `expenseId`.
- New `StockInsight` model (automatic findings, shown and acknowledged):
  - Fields: `kind` (VARIANCE, PRICE_JUMP, LOW_STOCK, DEAD_STOCK, NO_RECIPE, MARGIN_DROP, OVER_ORDER), `itemId`, `periodFrom/To`, `severity`, `title`, `detail`, `data Json`, `acknowledgedBy/At`.
  - Unique on (kind, item, period) so the nightly job is idempotent.

Money stays bigint minor units with a currency. UGX and USD are never added together. Costs are kept as **line totals**: UGX has no minor unit, and a per-gram cost of UGX 1.3 would lose precision. Unit costs are derived when shown.

### B.4 Behaviour changes

1. **Receiving stock** (store screen and requisition):
   - Staff enter the quantity in packs or units, the total paid and the supplier, with an optional receipt photo.
   - Writes a STOCK_IN with `costMinor`, updates the weighted average cost and the last purchase price and date.
   - A price more than 15% above the 90-day average raises a PRICE_JUMP insight immediately.
2. **Requisition lifecycle**, extended and backwards-compatible:
   - PENDING → MANAGER_APPROVED → DIRECTOR_APPROVED → **PURCHASED** (actual prices and supplier entered, optional receipt) → **RECEIVED** (quantity actually received per line; stock-in with cost).
   - DISBURSED stays as the existing "done" state for old records, and as the step for non-stock requisitions (cash for a service).
   - When received:
     - The actual total can create an **Expense** automatically (category from the item category, supplier linked, paid or unpaid). Cash and expense reports then agree with stock.
     - The estimate-vs-actual price and the approved-vs-received quantity are shown on the requisition and in the reports.
   - Every step is audited and permission-checked:
     - Requesting: `requisitions:request`.
     - The manager approval step: `requisitions:approve`. The director approval step and purchasing: `requisitions:approve`. Receiving: `inventory:manage`.
3. **Issuing stock to the kitchen or bar** (optional, for stores that issue): STOCK_OUT with reason ISSUE, at average cost, with the receiving department.
4. **Waste and staff meals:** a quick "Record waste" with a reason and a photo. It is valued at average cost.
5. **Sales:**
   - A settled POS bill takes off stock for menu items whose recipe is a whole number of stock units (bottles), as today.
   - Fractional recipes (0.25 kg) are **not** deducted live, so `onHand` never goes fractional. Their use is computed in the reconciliation from sales × recipe.
   - That is the industry-standard "theoretical vs actual" method and needs only a regular count.
6. **Stock-take** (count session):
   - Staff count per store or department, and the screen shows the expected figure next to each line.
   - Closing the session writes the adjustments with values and creates VARIANCE insights where the gap is over the threshold (default 5% of usage or UGX 20,000).

### B.5 The reconciliation engine (API: `StockIntelligenceService`)

`reconcile(from, to, { department?, itemIds? })` returns, **per stock item**:

| Group | Values |
|---|---|
| Opening | qty and value |
| Received | qty, value, average price paid, suppliers |
| Issued / wasted | qty and value, by reason |
| Should have used | qty and value from sales × recipes, with the list of menu items and qty sold |
| Expected closing | qty |
| Counted closing | qty, if counted in or near the period; otherwise estimated, and flagged |
| Gap | qty, value and % of use |
| Price | first / last / min / max / average purchase price in the period, change vs the previous period |
| Revenue earned from | menu items using it, apportioned by recipe cost share |
| Cost and margin | recipe cost of sales, gross margin, food cost % |
| Cover | days of cover at the current rate of use, and when to reorder (par level) |
| Status | one plain sentence, e.g. *"Used 196 kg, sales explain 180 kg — 16 kg (UGX 20,800) unaccounted for"* |

Per **menu item**, it returns: qty sold, revenue, recipe cost, margin, food cost %, and missing-recipe flags.

Totals by department and category: purchases, cost of sales (stock based), waste, gap value, revenue and margin.

It is pure computation over movements, sales and recipes, so it is testable with fixtures. The nightly job (00:30 Kampala) runs it for yesterday, then the month to date, upserting `StockInsight` rows:
- VARIANCE (gap over the threshold)
- PRICE_JUMP
- LOW_STOCK (below par; days of cover under 3)
- DEAD_STOCK (no movement in 30 days, value over a threshold)
- NO_RECIPE (a selling menu item with no recipe)
- MARGIN_DROP (food cost % up by more than 5 points vs the previous period)
- OVER_ORDER (received more than requested)

Insights feed the Owner Brief's "Needs your attention" list and push notifications to the owner.

### B.6 Screens (admin)

New **Stock Intelligence** app (`/stock-intelligence`, permission `reports:read`; kitchen and bar staff, who have `inventory:manage`, edit recipes and record waste but do not see gaps or margins — ADR-076). The tabs are:

1. **Overview.** KPI tiles:
   - Stock value now; purchases in the period; cost of sales; waste; unexplained gap.
   - Food cost %; items to reorder.
   - Insight cards in plain language, with actions (open item, record a count, add a recipe).
2. **Reconciliation.** One row per item: opening → bought → should use → did use → gap, with red/amber/green. Click a row for the item story:
   - A timeline of purchases, issues, waste and counts.
   - The price chart and the menu items using it.
   - The revenue earned and the sentence explaining it.
3. **Prices.** Purchase price trend per item and supplier comparison (who sold it cheapest; the latest vs average). Flags jumps.
4. **Menu margins.** Each menu item's revenue, cost, margin and food cost %. Sort by the money it makes or loses. A missing recipe is shown as a to-do.
5. **Recipes.** Build or edit recipes per menu item:
   - Search stock items and set the quantity per portion (stock units, with a helper for packs and grams).
   - The live cost per portion and food cost % as you type.
6. **Ask.** The AI analyst (B.7).
7. **Reports.** Print or export (PDF via the existing print pipeline, CSV/XLSX via export):
   - Stock reconciliation, price watch, menu margins, purchases by supplier.
   - Waste register, requisition register (estimate vs actual), stock-take sheet (blank or expected).
   - Each report has a plain-language summary at the top, written by the AI when it is configured and by templates otherwise.

The Requisitions and Inventory screens gain: purchase and receive steps with actual prices, the pack helper, record waste, count sessions, and the item story drawer.

### B.7 The AI analyst ("Ask about stock")

- It uses the **existing AI integration** (vault `DEEPSEEK`; base URL and model configurable) through a new admin-side service. The public concierge is untouched.
- **Numbers come from the engine, never from the model.** The service sends the model the reconciliation JSON for the chosen period (compacted), the insights and the question. The model only explains, compares, ranks and suggests.
- It answers in short plain English with figures quoted from the data, and says "not in the data" rather than guessing.
- Tools the model may call (read-only), sketched as:
  - reconcile(period, item?)
  - price_history(item)
  - menu_margins(period)
  - movements(item, period)
  - suppliers(item)
- Interactive chat on the Ask tab, with suggested questions:
  - "Where did the Irish potatoes go this month?"
  - "Which supplier is cheapest for cooking oil?"
  - "What is our food cost on chips?"
  - "What should we buy this week?"
- "Explain this" buttons on rows and insights open Ask with the question filled in.
- "Write the summary" produces the narrative paragraph for printed reports. It is stored with the report so the print is reproducible.
- Each question is logged (who, when, question, model, tokens) in the audit log. No guest personal data is sent: stock and sales aggregates only.
- If no AI key is configured, the tab says so and the rest of the module works fully.

### B.8 Permissions & audit

- Recipes, receiving, waste and counts each produce audit rows. Insights record who acknowledged them.
- The API enforces roles:
  - `inventory:manage` (store), `requisitions:approve` (approvers), `reports:read` (view).
  - AI questions need `reports:read`.

---

## C · Guest messaging rebuilt

### C.1 New information captured

- `Reservation.comingFrom String?`: where the guest is travelling from (free text with suggestions such as Kampala, Mbale, Jinja, Soroti, Kapchorwa town, Nairobi, Entebbe airport).
  - Asked on the website booking form ("Travelling from"), the desk booking and walk-in forms, and the Stay portal. The concierge can set it too.
- The website booking form also gets **country** (the schema already allows it), plus clearer "Special requests" options: chips for airport pickup, early check-in, late check-out, cot, dietary needs and celebration, plus free text.
- New setting `travel.routes` (DB, editable in Settings → Travel & directions). One entry per origin:
  - Fields: name, aliases, distance km, typical drive time, the best time to leave, route advice, road notes, fuel/lunch stops, and an optional public transport note.
  - Seeded for Kampala, Mbale, Jinja, Soroti, Kapchorwa town, Sipi and Entebbe airport, and editable by the owner. Nothing is hard-coded.
- Location comes from the existing settings `contact.geo`, `contact.address`, `contact.phones`, `contact.whatsapp` and `contact.email`:
  - A Google Maps directions link built from the geo pin, plus `?origin=` when comingFrom is known.

### C.2 Templates

- New template variables:
  - Guest and stay: `comingFrom`, `routeAdvice`, `driveTime`, `distanceKm`, `bestTimeToLeave`, `specialRequests`, `eta`, `guests`, `roomType`.
  - Contact and location: `mapLink`, `callLink`, `whatsappLink`, `email`, `address`, `phone`.
  - Times and actions: `checkInTime`, `checkOutTime`, `cancellationPolicy`, `depositDue`, `payLink`, `stayLink`, `feedbackLink`, `reviewLink`.
- **Booking confirmation, email**, rebuilt as sections:
  1. Header with the hotel's brand colour, logo and "You're booked, {{guestFirstName}}".
  2. Stay card: dates with weekday, nights, accommodation, guests, check-in and check-out times, booking code.
  3. Money: total, paid and balance, with a pay link if a balance is due and the deposit due date.
  4. **Your requests:** special requests and ETA, echoed back so the guest sees they were heard ("not set" with a link to add).
  5. **Getting here from {{comingFrom}}:** distance, drive time, when to leave, route advice and a map button. If comingFrom is unknown, a general route section with a link to say where you are coming from.
  6. **Reach us fast:** one-tap WhatsApp, call and email buttons, plus the hours.
  7. What to bring (mountain weather, from settings) and house notes.
  8. Manage your stay (Stay portal), and the cancellation policy in one line.
  9. Footer with the address, the map link and social links.
- The SMS and WhatsApp versions are short and link-first.
- The same treatment applies to: pre-arrival (the day before, with weather and the route), running late, check-in welcome (Wi-Fi, breakfast hours, request link), thank-you with review request (C.3), payment received, cancellation and document issued.
- The **email renderer** gets block support (stay card, request list, route card, contact buttons, map button). Templates stay editable in Settings → Message templates as text with variables: the blocks are placed by the template's key, and their text comes from data. The admin page shows a **live preview** rendered with a real recent booking (or a sample) and a "Send me a test" button (exists).

### C.3 Review requests

At check-out, after the thank-you, the guest gets the review request (D) by email and WhatsApp, with one-tap stars (`/review/{token}?r=5`). If no review arrives, one reminder goes 48 h later; never more.

---

## D · Ratings & reviews

### D.1 Data

`Feedback` is extended. It is kept, not replaced, so old feedback and reports keep working. It gains:
- `rating SmallInt` (1–5 overall). It is backfilled from score: GOOD = 5, OK = 3, BAD = 1, and score stays derived for old code.
- `ratings Json`, per category 1–5: cleanliness, comfort, staff and service, food and drink, location, value, and Wi-Fi. Each is optional.
- `title`, `comment`, `wouldRecommend Boolean?`, `travelType` (couple, family, business, friends, solo), `displayName` (how the guest wants to be shown: first name and initial by default), `comingFrom`, `stayMonth`.
- `status` (PENDING, APPROVED, REJECTED, HIDDEN), `moderatedById`, `moderatedAt`, `rejectionReason`.
- `reply`, `repliedById`, `repliedAt` (the hotel's public reply).
- `source` (DESK_TABLET, EMAIL_LINK, WHATSAPP_LINK, STAY_PORTAL, CONCIERGE), `token` (unguessable, single stay), `submittedAt`.
- `allowPublic` (the guest's consent) stays. **Only APPROVED + allowPublic reviews are ever shown publicly.**

### D.2 Collecting

- **Desk check-out**: the check-out dialog has a "Hand the tablet to the guest" step:
  - A full-screen, friendly rating card (big stars, categories, comment, consent), which the guest fills and returns.
  - Or "Send the link instead".
- **Link**: `/review/{token}` on the public site. It is mobile-first, takes under a minute and can't be submitted twice (it edits until approved).
- **Stay portal**: the existing feedback card becomes the same rating form.
- **Low scores** (overall ≤ 3) alert the owner and manager immediately: push and email. They show in Needs attention as "Unhappy guest — call before they post elsewhere".

### D.3 Moderating (admin `/feedback`, renamed "Ratings & Reviews")

- Tabs: To approve, Published, Hidden/rejected, All. The KPIs are average rating, number of reviews, response rate, category averages and trend.
- Each card shows the stars, categories, comment, stay details and guest.
- Actions:
  - **Approve** (publishes if the guest consented)
  - **Reject** (with a reason, not public)
  - **Hide**
  - **Reply publicly** (shown under the review)
  - Mark handled
  - Call or WhatsApp the guest
- Every action is audited. The API enforces `guests:read` to view and a moderation permission (`reviews:moderate`) to approve, reply or hide.

### D.4 Public page `/reviews` (and blocks)

- A creative, fast and accessible page:
  - Hero: the average score as a large "4.8" with stars, the count, a "Guests from Kampala, Mbale, Nairobi…" ticker, and a mountain backdrop from the CMS.
  - Category score bars, the rating distribution and a "% would recommend" ring.
  - Filters: travel type, score and keyword. Sort: newest, highest, most helpful.
  - Review cards: stars, title, text, first name and initial, where from, month of stay, accommodation, and the hotel's reply.
  - Highlights: "What guests mention most" chips (from approved review text; AI-assisted when configured, keyword counts otherwise).
- `schema.org` `Hotel` + `AggregateRating` + `Review` JSON-LD, for search stars.
- The page is a CMS page (blocks: reviews hero, reviews list, score summary), so the owner can arrange it. A nav link "Reviews" is added via the DB.
- The existing "Guest voices" block reads approved reviews.

---

## E · Cross-cutting checklist (do not miss)

- [ ] Every admin mutation is audited; the API enforces roles (UI hides only).
- [ ] Money as bigint minor units + currency; UGX/USD never mixed; costs as line totals.
- [ ] Business dates in Africa/Kampala; timestamps UTC.
- [ ] Nothing guest-facing hard-coded: labels, routes text, travel routes, policies and templates come from the DB or settings.
- [ ] Migrations are additive and backfilled; old data keeps working (DISBURSED requisitions, GOOD/OK/BAD feedback, 1:1 stock links).
- [ ] Demo seed rows carry `isSeed=true` (recipes, routes, sample reviews) and are purgeable.
- [ ] Offline: new admin mutations go through the outbox where it makes sense (waste, counts). Reports are online-only.
- [ ] Contracts (Zod) for every new input and DTO; the admin and desktop share them.
- [ ] Printing via the existing print pipeline; exports via `lib/export`.
- [ ] Search (command palette) and the launcher get the new apps: Stock Intelligence, Recipes, Ratings & Reviews.
- [ ] Owner Brief and Today Board pick up the new insights and low-score alerts.
- [ ] Tests run on a cloned database only; clean up after.
- [ ] ADRs for: the Accommodation rename and redirects; stock costing and recipes; the requisition lifecycle; reconciliation; the AI analyst data policy; messaging variables and comingFrom; the reviews model and moderation.
- [ ] Desktop app rebuilt and released **after** the web parts (owner's instruction).

## Progress

| Part | State (2026-12-06) |
|---|---|
| A · Accommodation | Done — ADR-075. Tested on a cloned database (migration, redirects). |
| B1–B2 · Costing, packs, requisition Bought/Received, waste | Done — ADR-076. Requisitions, Inventory (pack, supplier, Record waste) and Stock Intelligence screens. |
| B3 · Reconciliation + screens | Done — Overview, Item by item (+ item story drawer), Prices paid, Menu & recipes. Counts close the period at the moment they were taken. |
| B4 · AI analyst, printed report, nightly findings | Done — ADR-077. Findings also reach the Owner Brief. |
| B · not yet | Count *sessions* (blind count sheets; model exists, counts today use Inventory → Stock count); waste register and requisition register as separate printed reports (both are in the export and the item story); "Explain this" buttons on single rows (the item drawer has "Ask the analyst about …"); offline queueing of waste. |
| C · Messaging | Done — ADR-078. Travelling from + request chips on the web form and the desk; travel routes in Settings; rebuilt confirmation and day-before (email, SMS, WhatsApp); live preview in Settings → Messages. Not yet: stay-portal requests in the confirmation list. |
| D · Reviews | Done — ADR-079. Star form (link, stay page, desk tablet), reminder, low-score alerts, Ratings & Reviews in the House, `/reviews` page + strip block with JSON-LD. Deviations: the stay token is reused instead of a stored review token; `feedback:manage` instead of a new `reviews:moderate`; "most helpful" sort and AI-written highlights left out (themes are keyword-based). |
| Desktop | Not yet — build after the web features are accepted. |

## Delivery order

1. **A** Accommodation rename (code, data migration, redirects).
2. **B1** Data model: costed movements, packs, recipes, requisition purchase/receive, insights.
3. **B2** Receiving with prices and the weighted average; requisition PURCHASED/RECEIVED steps; record waste.
4. **B3** Reconciliation engine + Stock Intelligence screens (Overview, Reconciliation, Prices, Menu margins, Recipes).
5. **B4** AI analyst (Ask, Explain this, report summaries) + printable reports + nightly insights.
6. **C** Messaging: comingFrom, travel routes, new variables, block email, rebuilt templates, preview.
7. **D** Reviews: model, collection (desk tablet, link, portal), moderation, public page, JSON-LD, alerts.
8. Desktop release.

- 2026-12-06 · ADR-080: auto SKU from name, units & store locations (tables, pages, pick-lists), offline creates shown at once, Reberon Intelligence naming. Needs migration `20261208090000_units_locations`.
