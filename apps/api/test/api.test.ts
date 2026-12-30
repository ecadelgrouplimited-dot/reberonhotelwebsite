/**
 * Integration tests against a running API (pnpm dev, or node dist/main.js)
 * with the demo seed loaded. Every test cleans up what it creates.
 *
 *   API_URL=http://localhost:4000 pnpm --filter @reberon/api test
 */
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { readMoneyMessage } from '@reberon/contracts';

const API = process.env.API_URL ?? 'http://localhost:4000';
const PASSWORD = process.env.SEED_PASSWORD ?? 'Reberon@Elgon1900';
const RUN_IP = `10.${(process.pid >> 8) & 255}.${process.pid & 255}.${Math.floor(Math.random() * 250) + 1}`;

class Client {
  cookies = new Map<string, string>();
  async req(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(`${API}/v1${path}`, {
      method,
      headers: {
        'x-forwarded-for': RUN_IP,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(method !== 'GET' ? { 'x-reberon-client': 'admin' } : {}),
        cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const [k, v] = pair!.split('=');
      if (!v || /Expires=Thu, 01 Jan 1970/.test(c)) this.cookies.delete(k!);
      else this.cookies.set(k!, v);
    }
    const text = await res.text();
    // Printed documents come back as HTML: the body is then the text.
    return { status: res.status, body: text ? ((res.headers.get('content-type') ?? '').match(/html|svg/) ? text : JSON.parse(text)) : undefined };
  }
  get = (p: string) => this.req('GET', p);
  post = (p: string, b?: unknown, h?: Record<string, string>) => this.req('POST', p, b ?? {}, h);
  patch = (p: string, b: unknown, h?: Record<string, string>) => this.req('PATCH', p, b, h);
  del = (p: string, h?: Record<string, string>) => this.req('DELETE', p, undefined, h);
  async login(email: string, password = PASSWORD) {
    return this.post('/admin/auth/login', { email, password });
  }
}

const sessions = new Map<string, Client>();
/** One signed-in client per account, reused across tests (logins are rate-limited). */
const as = async (email: string) => {
  const cached = sessions.get(email);
  if (cached) return cached;
  const c = new Client();
  const r = await c.login(email);
  assert.equal(r.status, 200, `login ${email}: ${JSON.stringify(r.body)}`);
  sessions.set(email, c);
  return c;
};

describe('public API', () => {
  test('site settings and navigation', async () => {
    const r = await new Client().get('/public/site');
    assert.equal(r.status, 200);
    assert.equal(r.body.name, 'Reberon Hotel');
    assert.ok(r.body.nav.HEADER.length > 0);
  });

  test('home page resolves blocks and media', async () => {
    const r = await new Client().get('/public/page?slug=');
    assert.equal(r.status, 200);
    assert.equal(r.body.blocks[0].type, 'hero');
    const grid = r.body.blocks.find((b: { type: string }) => b.type === 'roomGrid');
    assert.ok(grid.resolved.roomTypes.length >= 1);
    assert.ok(Object.keys(r.body.media).length > 0);
  });

  test('unknown pages are problem+json 404s', async () => {
    const r = await new Client().get('/public/page?slug=does-not-exist');
    assert.equal(r.status, 404);
    assert.equal(r.body.code, 'NOT_FOUND');
  });

  test('money is serialised as strings, both currencies, never converted', async () => {
    const r = await new Client().get('/public/room-types');
    for (const room of r.body) {
      assert.equal(typeof room.fromPrice.ugx, 'string');
      assert.ok(room.fromPrice.usd === null || typeof room.fromPrice.usd === 'string');
    }
  });

  test('enquiry validation returns field errors', async () => {
    const r = await new Client().post('/public/enquiries', { name: 'A' });
    assert.equal(r.status, 422);
    assert.equal(r.body.code, 'VALIDATION_FAILED');
    const paths = r.body.errors.map((e: { path: string }) => e.path);
    assert.ok(paths.includes('name') && paths.includes('consent'));
  });

  test('a repeated Idempotency-Key replays the first result', async () => {
    const key = `test-${Date.now()}`;
    const body = { name: 'Idempotency Test', phone: '0772000111', message: 'Testing idempotency', consent: true };
    const a = await new Client().post('/public/enquiries', body, { 'idempotency-key': key });
    const b = await new Client().post('/public/enquiries', body, { 'idempotency-key': key });
    assert.equal(a.status, 201);
    assert.equal(a.body.reference, b.body.reference);
  });

  test('WhatsApp intent carries the room and a reference', async () => {
    const r = await new Client().post('/public/whatsapp-intent', { roomTypeSlug: 'summit-suite', pagePath: '/rooms/summit-suite' });
    assert.equal(r.status, 200);
    assert.match(r.body.waUrl, /^https:\/\/wa\.me\/\d+\?text=/);
    assert.match(decodeURIComponent(r.body.waUrl), /Summit Suite/);
  });
});

describe('auth', () => {
  test('wrong password is rejected with a generic message', async () => {
    const r = await new Client().login('unknown.staff@reberonhotel.com', 'wrong-password-123');
    assert.equal(r.status, 401);
    assert.doesNotMatch(r.body.detail, /unknown\.staff@/);
  });

  test('admin routes need a session', async () => {
    const r = await new Client().get('/admin/dashboard');
    assert.equal(r.status, 401);
  });

  test('mutations without the client header are refused (CSRF wall)', async () => {
    const c = await as('manager@reberonhotel.com');
    const r = await c.req('PATCH', '/admin/settings', {}, { 'x-reberon-client': '' });
    assert.equal(r.status, 403);
  });

  test('refresh rotates; a replaced token is tolerated only for a racing tab, never after sign-out', async () => {
    const c = new Client();
    assert.equal((await c.login('desk@reberonhotel.com')).status, 200);
    const old = c.cookies.get('rb_rt')!;
    const r1 = await c.post('/admin/auth/refresh');
    assert.equal(r1.status, 200);
    assert.notEqual(c.cookies.get('rb_rt'), old);
    // Presented again within seconds it is two tabs renewing at once (ADR-044): carried on.
    const tab = new Client();
    tab.cookies.set('rb_rt', old);
    assert.equal((await tab.post('/admin/auth/refresh')).status, 200);
    // Once the sign-in is ended, the old token is refused, and so is every renewed one.
    assert.equal((await c.post('/admin/auth/logout')).status < 300, true);
    const thief = new Client();
    thief.cookies.set('rb_rt', old);
    assert.equal((await thief.post('/admin/auth/refresh')).status, 401);
    assert.equal((await tab.post('/admin/auth/refresh')).status, 401);
  });
});

describe('role walls (the API is the wall)', () => {
  let desk: Client;
  let hk: Client;
  let manager: Client;
  before(async () => {
    [desk, hk, manager] = await Promise.all([as('desk@reberonhotel.com'), as('housekeeping@reberonhotel.com'), as('manager@reberonhotel.com')]);
  });

  test('housekeeping cannot see the inbox, content or payments-adjacent data', async () => {
    for (const p of ['/admin/conversations', '/admin/pages', '/admin/waitlist', '/admin/audit']) {
      assert.equal((await hk.get(p)).status, 403, p);
    }
    // Everyone has a dashboard; it only carries what their role may read.
    const dash = await hk.get('/admin/dashboard');
    assert.equal(dash.status, 200);
    assert.deepEqual([dash.body.latestConversations, dash.body.latestWaitlist, dash.body.recentActivity], [[], [], []]);
    assert.equal(dash.body.counts.openConversations, 0);
  });

  test('desk can work the inbox but not edit the website or read director audit logs', async () => {
    assert.equal((await desk.get('/admin/conversations')).status, 200);
    assert.equal((await desk.get('/admin/pages')).status, 403);
    assert.equal((await desk.get('/admin/audit')).status, 403);
    const dash = await desk.get('/admin/dashboard');
    assert.equal(dash.status, 200);
    assert.deepEqual(dash.body.recentActivity, []);
    assert.equal((await desk.patch('/admin/settings', { 'hotel.name': 'X' })).status, 403);
  });

  test('manager cannot flip feature flags or manage people', async () => {
    assert.equal((await manager.patch('/admin/settings', { 'features.bookingEnabled': true })).status, 403);
    assert.equal((await manager.post('/admin/users/invite', { email: 'x@example.com', name: 'X Y', role: 'DESK' })).status, 403);
  });

  test('the timezone is locked', async () => {
    const owner = await as('owner@reberonhotel.com');
    const r = await owner.patch('/admin/settings', { 'hotel.timezone': 'Europe/London' });
    assert.equal(r.status, 400);
  });
});

describe('pages: draft → publish', () => {
  test('drafts are private; publish validates strictly; versions are kept', async () => {
    const m = await as('manager@reberonhotel.com');
    const slug = `test-page-${Date.now()}`;
    const created = await m.post('/admin/pages', { title: { en: 'Test page' }, slug });
    assert.equal(created.status, 201);
    const id = created.body.id;
    try {
      // Not public while a draft.
      assert.equal((await new Client().get(`/public/page?slug=${slug}`)).status, 404);

      // Incomplete block: draft save allowed, publish refused with a named field.
      let r = await m.patch(`/admin/pages/${id}`, { blocks: [{ id: 'q1', type: 'quote', data: {} }] }, { 'if-match': String(created.body.version) });
      assert.equal(r.status, 200);
      const bad = await m.post(`/admin/pages/${id}/publish`, {});
      assert.equal(bad.status, 422);
      assert.match(bad.body.errors[0].message, /Quote \(#1\): “Quote” is required/);

      // Stale version is a conflict.
      const stale = await m.patch(`/admin/pages/${id}`, { blocks: [] }, { 'if-match': String(created.body.version) });
      assert.equal(stale.status, 409);
      assert.equal(stale.body.code, 'CONFLICT_VERSION');

      // Fix and publish.
      r = await m.patch(`/admin/pages/${id}`, { blocks: [{ id: 'q1', type: 'quote', data: { text: { en: 'Hello from the test.' } } }] }, { 'if-match': String(r.body.version) });
      const ok = await m.post(`/admin/pages/${id}/publish`, {});
      assert.equal(ok.status, 201);
      const pub = await new Client().get(`/public/page?slug=${slug}`);
      assert.equal(pub.status, 200);
      assert.equal(pub.body.blocks[0].data.text.en, 'Hello from the test.');

      // Renaming a published page leaves a redirect behind.
      await m.patch(`/admin/pages/${id}`, { slug: `${slug}-moved` }, { 'if-match': String(r.body.version) });
      const redirects = await new Client().get('/public/redirects');
      assert.ok(redirects.body.some((x: { fromPath: string; toPath: string }) => x.fromPath === `/${slug}` && x.toPath === `/${slug}-moved`));

      const versions = await m.get(`/admin/pages/${id}/versions`);
      assert.equal(versions.body.length, 1);
    } finally {
      await m.del(`/admin/pages/${id}`);
      const reds = await m.get('/admin/redirects');
      for (const x of reds.body.filter((x: { fromPath: string }) => x.fromPath.startsWith('/test-page-'))) await m.del(`/admin/redirects/${x.id}`);
    }
  });

  test('home and system pages cannot be deleted', async () => {
    const m = await as('manager@reberonhotel.com');
    const home = (await m.get('/admin/pages')).body.find((p: { slug: string }) => p.slug === '');
    assert.equal((await m.del(`/admin/pages/${home.id}`)).status, 400);
  });
});

describe('media', () => {
  test('an image in use cannot be deleted', async () => {
    const m = await as('manager@reberonhotel.com');
    const room = (await m.get('/admin/room-types')).body[0];
    const heroId = room.hero.id;
    const r = await m.del(`/admin/media/${heroId}`);
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'IN_USE');
  });
});

describe('lockout', () => {
  test('five failures lock the account for a while', async () => {
    const email = 'wilson@ecadelgroup.com';
    const c = new Client();
    for (let i = 0; i < 5; i++) await c.login(email, `nope-${i}-password`);
    const locked = await c.login(email, PASSWORD);
    assert.equal(locked.status, 429);
  });
});

describe('the house (Movement IV)', () => {
  const OWNER = 'owner@reberonhotel.com';
  const DESK = 'desk@reberonhotel.com';
  const HK = 'housekeeping@reberonhotel.com';

  test('the desk board adds up', async () => {
    const r = await (await as(DESK)).get('/admin/desk');
    assert.equal(r.status, 200);
    const b = r.body;
    assert.match(b.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(b.counts.inHouse, b.inHouse.length);
    assert.ok(b.inHouse.every((s: { status: string }) => s.status === 'IN_HOUSE'));
    assert.ok(b.arrivals.every((s: { arrival: string }) => s.arrival === b.date));
    // Every guest in the house sits in exactly one occupied room.
    const occupied = b.rooms.filter((x: { occupant: unknown }) => x.occupant);
    const assigned = b.inHouse.flatMap((s: { rooms: { assigned: unknown[] }[] }) => s.rooms.flatMap((x) => x.assigned));
    assert.equal(occupied.length, assigned.length);
  });

  test('housekeeping sees rooms, never money or phone numbers', async () => {
    const hk = await as(HK);
    const r = await hk.get('/admin/housekeeping');
    assert.equal(r.status, 200);
    const text = JSON.stringify(r.body);
    assert.doesNotMatch(text, /Minor|phone|email/i);
    for (const path of ['/admin/desk', '/admin/guests', '/admin/reservations', '/admin/feedback', `/admin/reports/house?from=2026-01-01&to=2026-01-31`]) {
      assert.equal((await hk.get(path)).status, 403, path);
    }
  });

  test('desk cannot block rooms, credit bills or read the owner reports', async () => {
    const desk = await as(DESK);
    const board = (await desk.get('/admin/desk')).body;
    const room = board.rooms[0];
    assert.equal((await desk.post('/admin/room-blocks', { roomId: room.id, fromDate: '2030-01-01', toDate: '2030-01-02', reason: 'STAFF' })).status, 403);
    const guest = board.inHouse[0];
    if (guest) assert.equal((await desk.post(`/admin/desk/reservations/${guest.id}/charges`, { kind: 'ADJUSTMENT', description: 'Goodwill', amount: '1000', credit: true })).status, 403);
    assert.equal((await desk.get('/admin/reports/house?from=2026-01-01&to=2026-01-31')).status, 403);
  });

  test('a room with a guest in it cannot be blocked', async () => {
    const owner = await as(OWNER);
    const board = (await owner.get('/admin/desk')).body;
    const busy = board.rooms.find((x: { occupant: { departsToday: boolean } | null }) => x.occupant && !x.occupant.departsToday);
    if (!busy) return;
    const next = new Date(Date.parse(`${board.date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const r = await owner.post('/admin/room-blocks', { roomId: busy.id, fromDate: board.date, toDate: next, reason: 'MAINTENANCE' });
    assert.equal(r.status, 409);
  });

  test('check-in and no-show wait for the arrival day', async () => {
    const desk = await as(DESK);
    const future = (await desk.get('/admin/reservations?status=CONFIRMED')).body.data.find((x: { arrival: string }) => x.arrival > new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10));
    assert.ok(future, 'a future confirmed booking in the seed');
    const ci = await desk.post(`/admin/desk/reservations/${future.id}/check-in`, {});
    assert.equal(ci.status, 400);
    assert.match(ci.body.detail, /arrives on/);
    assert.equal((await desk.post(`/admin/desk/reservations/${future.id}/no-show`, {})).status, 400);
    assert.equal((await desk.post(`/admin/desk/reservations/${future.id}/check-out`, {})).status, 400);
  });

  test('guest profiles keep ID numbers sealed', async () => {
    const desk = await as(DESK);
    const list = await desk.get('/admin/guests?filter=returning');
    assert.equal(list.status, 200);
    assert.ok(list.body.data.length > 0);
    const p = await desk.get(`/admin/guests/${list.body.data[0].id}`);
    assert.equal(p.status, 200);
    assert.ok(Array.isArray(p.body.reservations));
    assert.doesNotMatch(JSON.stringify(p.body), /idDocNumber/);
  });

  test('guest feedback needs the stay link', async () => {
    const desk = await as(DESK);
    const r = (await desk.get('/admin/reservations?status=CHECKED_OUT')).body.data[0];
    const res = await new Client().post(`/public/bookings/${r.code}/feedback`, { t: 'x'.repeat(32), score: 'GOOD' });
    assert.equal(res.status, 404);
  });

  test('the owner report is internally consistent', async () => {
    const owner = await as(OWNER);
    const today = (await owner.get('/admin/desk')).body.date as string;
    const from = new Date(Date.parse(`${today}T00:00:00Z`) - 60 * 86_400_000).toISOString().slice(0, 10);
    const r = await owner.get(`/admin/reports/house?from=${from}&to=${today}`);
    assert.equal(r.status, 200);
    const t = r.body.totals;
    assert.equal(r.body.days.length, 61);
    assert.equal(t.roomNightsSold, r.body.days.reduce((a: number, d: { sold: number }) => a + d.sold, 0));
    assert.ok(r.body.days.every((d: { sold: number; available: number }) => d.sold <= d.available));
    assert.ok(BigInt(t.roomRevenue.UGX) > 0n);
    assert.equal((await owner.get(`/admin/reports/house?from=${today}&to=${from}`)).status, 422);
  });

  test('the sales ledger lists every item sold and agrees with the money', async () => {
    const owner = await as(OWNER);
    const desk = await as(DESK);
    const today = (await owner.get('/admin/desk')).body.date as string;
    const from = new Date(Date.parse(`${today}T00:00:00Z`) - 30 * 86_400_000).toISOString().slice(0, 10);
    const url = `/admin/reports/sales?from=${from}&to=${today}`;
    type Row = { state: string; ref: string; dept: string; item: string; quantity: number; currency: string; netMinor: string; discountMinor: string; billedAt: string | null; pay: string };
    const before = (await owner.get(url)).body;

    // A bar bill with a dish on it, and an awkward discount that can't be split evenly
    const outlets = (await owner.get('/admin/pos/outlets')).body as { id: string; type: string; categories: { items: { id: string; priceMinorUGX: string; isAvailable: boolean; clubService?: string | null }[] }[] }[];
    const bar = outlets.find((o) => o.type === 'BAR')!;
    const kitchen = outlets.find((o) => o.type === 'KITCHEN')!;
    const pick = (o: typeof bar) => o.categories.flatMap((c) => c.items).find((i) => i.isAvailable && BigInt(i.priceMinorUGX) > 5000n)!;
    const drink = pick(bar), dish = pick(kitchen);
    const made = await owner.post('/admin/pos/orders', { outletId: bar.id, currency: 'UGX', paymentMethod: 'CASH', settleNow: true, discountMinor: '1001', items: [{ itemId: drink.id, quantity: 3 }, { itemId: dish.id, quantity: 1 }] });
    assert.ok(made.status < 300, JSON.stringify(made.body));

    const r = await owner.get(url);
    assert.equal(r.status, 200);
    const mine = (r.body.rows as Row[]).filter((x) => x.ref === made.body.orderNumber);
    assert.equal(mine.length, 2, 'one line per item');
    assert.equal(mine.reduce((a, x) => a + BigInt(x.netMinor), 0n).toString(), made.body.totalMinor, 'the lines add up to the bill, to the shilling');
    assert.equal(mine.reduce((a, x) => a + BigInt(x.discountMinor), 0n), 1001n);
    assert.equal(mine.find((x) => x.dept === 'BAR')?.quantity, 3);
    assert.ok(mine.find((x) => x.dept === 'KITCHEN')?.billedAt, 'the dish is the kitchen’s, though the bar rang it up');

    const rec = r.body.reconciliation;
    assert.deepEqual(rec.departments.filter((d: { ok: boolean }) => !d.ok), [], 'every department agrees with the report');
    for (const k of ['departments', 'paid', 'collected']) assert.ok(rec.checks.find((c: { key: string }) => c.key === k).ok, `${k} agrees: ${JSON.stringify(rec)}`);
    const f = (await owner.get(`/admin/reports/finance?from=${from}&to=${today}`)).body;
    assert.equal(rec.gross.UGX, f.kpis.grossRevenue.UGX);
    assert.equal(rec.net.UGX, f.kpis.netRevenue.UGX);
    assert.equal(rec.collected.UGX, f.kpis.collected.UGX);
    assert.equal(BigInt(rec.gross.UGX) - BigInt(before.reconciliation.gross.UGX), BigInt(made.body.totalMinor), 'only the new bill moved the total');

    // An unpaid bill is listed but never counted as sold
    const tab = await owner.post('/admin/pos/orders', { outletId: bar.id, currency: 'UGX', paymentMethod: 'CASH', settleNow: false, items: [{ itemId: drink.id, quantity: 1 }] });
    assert.ok(tab.status < 300);
    const again = (await owner.get(url)).body;
    assert.equal((again.rows as Row[]).find((x) => x.ref === tab.body.orderNumber)?.state, 'OPEN');
    assert.equal(again.reconciliation.gross.UGX, rec.gross.UGX);
    assert.equal((await desk.get(url)).status, 403);
  });

  test('the finance report adds up and the desk cannot read it', async () => {
    const owner = await as(OWNER);
    const desk = await as(DESK);
    const today = (await owner.get('/admin/desk')).body.date as string;
    const from = new Date(Date.parse(`${today}T00:00:00Z`) - 30 * 86_400_000).toISOString().slice(0, 10);
    const r = await owner.get(`/admin/reports/finance?from=${from}&to=${today}&compare=yoy`);
    assert.equal(r.status, 200);
    const f = r.body;
    const sum = (k: string) => f.daily.reduce((a: bigint, d: Record<string, string>) => a + BigInt(d[k]!), 0n);
    assert.equal(sum('roomUGX').toString(), f.kpis.roomRevenue.UGX, 'daily room revenue = total');
    assert.equal(sum('collectedUGX').toString(), f.kpis.collected.UGX, 'daily collections = total');
    const railsIn = f.cash.rails.reduce((a: bigint, x: { inflow: { UGX: string } }) => a + BigInt(x.inflow.UGX), 0n);
    assert.equal(railsIn.toString(), f.cash.totals.inflow.UGX, 'rails add up');
    const owed = f.receivables.debtors.filter((d: { currency: string }) => d.currency === 'UGX').reduce((a: bigint, d: { balanceMinor: string }) => a + BigInt(d.balanceMinor), 0n);
    assert.equal(owed.toString(), f.receivables.total.UGX, 'debtors add up');
    assert.equal(f.compareFrom.slice(0, 4), String(Number(from.slice(0, 4)) - 1));
    assert.equal((await desk.get(`/admin/reports/finance?from=${from}&to=${today}`)).status, 403);
    const b = await owner.get(`/admin/owner/brief/insights?date=${today}`);
    assert.equal(b.status, 200);
    assert.equal(b.body.forecast30.length, 30);
  });
});

describe('the walk (Movement III) and messaging', () => {
  test('tours stay off the website until switched on', async () => {
    const owner = await as('owner@reberonhotel.com');
    const settings = (await owner.get('/admin/settings')).body as Record<string, { value: unknown }>;
    const prev = settings?.['features.toursEnabled']?.value;
    await owner.patch('/admin/settings', { 'features.toursEnabled': false });
    try {
      const r = await new Client().get('/public/tours');
      assert.equal(r.status, 200);
      assert.deepEqual(r.body, []);
      const room = await new Client().get('/public/room-types/elgon-view-king');
      assert.equal(room.body.tour, null);
    } finally {
      if (prev !== undefined && prev !== false) {
        await owner.patch('/admin/settings', { 'features.toursEnabled': prev });
      }
    }
  });

  test('tour links are checked and the desk cannot edit tours', async () => {
    const owner = await as('owner@reberonhotel.com');
    const bad = await owner.post('/admin/tours', { slug: 'test-bad-link', title: { en: 'TEST' }, space: 'LOBBY', provider: 'MATTERPORT', embedUrl: 'https://example.com/x', stage: 'LIVE', status: 'PUBLISHED' });
    assert.equal(bad.status, 422);
    assert.equal((await (await as('desk@reberonhotel.com')).post('/admin/tours', {})).status, 403);
    assert.equal((await new Client().post('/public/tours/00000000-0000-7000-8000-000000000000/events', { sessionId: 'x', event: 'OPENED', context: 'PAGE' })).status, 422);
  });

  test('only the owner holds the keys; templates refuse unknown fields', async () => {
    assert.equal((await (await as('manager@reberonhotel.com')).get('/admin/integrations')).status, 403);
    const owner = await as('owner@reberonhotel.com');
    const list = await owner.get('/admin/integrations');
    assert.equal(list.status, 200);
    assert.doesNotMatch(JSON.stringify(list.body), /secretsEnc|consumerSecret":"[^"n]/);
    const tpls = (await owner.get('/admin/message-templates')).body as { id: string; key: string; channel: string }[];
    const sms = tpls.find((x) => x.key === 'booking.confirmed' && x.channel === 'SMS')!;
    const r = await owner.req('PUT', `/admin/message-templates/${sms.id}`, { body: 'Hello {{notAField}}' });
    assert.equal(r.status, 422);
  });
});

describe('people, access and receipts', () => {
  test('staff records without sign-in are on the list and can be given cleaning', async () => {
    const owner = await as('owner@reberonhotel.com');
    const people = (await owner.get('/admin/users')).body as { id: string; name: string; canSignIn: boolean; email: string | null }[];
    const esther = people.find((p) => p.name === 'Esther Chebet');
    assert.ok(esther && !esther.canSignIn && esther.email === null);
    const staff = (await owner.get('/admin/housekeeping')).body.staff as { id: string }[];
    assert.ok(staff.some((s) => s.id === esther!.id));
  });

  test('per-person access: owner-only powers cannot be granted; changes are reversible', async () => {
    const owner = await as('owner@reberonhotel.com');
    const people = (await owner.get('/admin/users')).body as { id: string; email: string | null; grants: string[]; revokes: string[] }[];
    const joan = people.find((p) => p.email === 'relief.desk@reberonhotel.com')!;
    const r = await owner.patch(`/admin/users/${joan.id}`, { grants: ['reports:read', 'vault:manage'] });
    assert.equal(r.status, 200);
    assert.ok(r.body.permissions.includes('reports:read'));
    assert.ok(!r.body.permissions.includes('vault:manage'));
    assert.ok(!r.body.permissions.includes('payments:record'), 'her removed permission stays removed');
    const back = await owner.patch(`/admin/users/${joan.id}`, { grants: joan.grants });
    assert.deepEqual(back.body.grants, joan.grants);
    const self = (await owner.get('/admin/auth/me')).body.id as string;
    assert.equal((await owner.patch(`/admin/users/${self}`, { revokes: ['reports:read'] })).status, 400);
    assert.equal((await (await as('manager@reberonhotel.com')).patch(`/admin/users/${joan.id}`, { grants: [] })).status, 403);

    // Super admin (owner) can directly set another user's password and send credentials to their official email
    const newPass = 'Reberon#AdminSet2026!';
    const setPw = await owner.post(`/admin/users/${joan.id}/password`, { password: newPass, sendCredentials: true });
    assert.equal(setPw.status, 200);
    assert.equal(setPw.body.emailed, true);
    assert.equal(setPw.body.user.hasPassword, true);

    // Non-owner cannot set another user's password
    assert.equal((await (await as('manager@reberonhotel.com')).post(`/admin/users/${joan.id}/password`, { password: newPass, sendCredentials: false })).status, 403);

    // Restore Joan's password to SEED_PASSWORD
    const restorePw = await owner.post(`/admin/users/${joan.id}/password`, { password: PASSWORD, sendCredentials: false });
    assert.equal(restorePw.status, 200);
  });

  test('receipts are numbered, verifiable and walled', async () => {
    const owner = await as('owner@reberonhotel.com');
    // A paid till sale issues a receipt (the register is empty on a fresh seed).
    const outlet = ((await owner.get('/admin/pos/outlets')).body as { id: string; categories: { items: { id: string }[] }[] }[]).find((o) => o.categories[0]?.items[0])!;
    const sale = await owner.post('/admin/pos/orders', { outletId: outlet.id, paymentMethod: 'CASH', currency: 'UGX', settleNow: true, items: [{ itemId: outlet.categories[0]!.items[0]!.id, quantity: 1 }] });
    assert.equal(sale.status, 201);
    assert.ok(sale.body.documentId);
    const reg = await owner.get('/admin/documents?kind=RECEIPT');
    assert.equal(reg.status, 200);
    const docs = reg.body.data as { number: string; checkCode: string; amountMinor: string }[];
    assert.ok(docs.length > 0);
    assert.ok(docs.every((d) => /^RCT-\d{4}-\d{5}$/.test(d.number)));
    const v = await new Client().get(`/public/documents/verify?number=${docs[0]!.number}&check=${docs[0]!.checkCode}`);
    assert.equal(v.body.valid, true);
    assert.equal(v.body.amountMinor, docs[0]!.amountMinor);
    assert.deepEqual((await new Client().get(`/public/documents/verify?number=${docs[0]!.number}&check=0000-0000`)).body, { valid: false });
    assert.equal((await (await as('housekeeping@reberonhotel.com')).get('/admin/documents')).status, 403);
    assert.equal((await (await as('desk@reberonhotel.com')).post(`/admin/documents/00000000-0000-7000-8000-000000000000/void`, { reason: 'test' })).status, 403);
  });
});

describe('movement V: POS, health club, quotations, inventory & requisitions', () => {
  test('POS outlets, orders, KDS queue and auto-issued receipts', async () => {
    const owner = await as('owner@reberonhotel.com');
    const outletsRes = await owner.get('/admin/pos/outlets');
    assert.equal(outletsRes.status, 200);
    const outlets = outletsRes.body as { id: string; code: string; categories: { items: { id: string }[] }[] }[];
    assert.ok(outlets.length >= 4);
    const bar = outlets.find((o) => o.code === 'BAR') ?? outlets[0]!;
    const item = bar.categories[0]!.items[0]!;

    const orderRes = await owner.post('/admin/pos/orders', {
      outletId: bar.id,
      customerName: 'POS Test Guest',
      tableOrRoom: 'Terrace 2',
      paymentMethod: 'CASH',
      currency: 'UGX',
      settleNow: true,
      items: [{ itemId: item.id, quantity: 2, notes: 'Extra hot' }],
    });
    assert.equal(orderRes.status, 201);
    assert.match(orderRes.body.orderNumber, /^ORD-\d{4}-\d{5}$/);
    assert.ok(orderRes.body.documentId, 'a cash POS order paid now auto-issues a receipt');

    // Without settleNow it opens as an unpaid bill: no receipt yet.
    const tab = await owner.post('/admin/pos/orders', { outletId: bar.id, paymentMethod: 'CASH', currency: 'UGX', items: [{ itemId: item.id, quantity: 1 }] });
    assert.equal(tab.status, 201);
    assert.equal(tab.body.documentId, null);
    assert.equal((await owner.patch(`/admin/pos/orders/${tab.body.id}/status`, { status: 'CANCELLED' })).status, 200);

    const kds = await owner.patch(`/admin/pos/orders/${orderRes.body.id}/status`, { status: 'COMPLETED' });
    assert.equal(kds.status, 200);
    assert.equal(kds.body.status, 'COMPLETED');
  });

  test('health club check-in, gym towel issuance and return reconciliation', async () => {
    const owner = await as('owner@reberonhotel.com');
    const dash = await owner.get('/admin/healthclub');
    assert.equal(dash.status, 200);
    assert.ok(dash.body.stats.activeMembers >= 1);

    const checkIn = await owner.post('/admin/healthclub/checkin', {
      guestName: 'Altitude Runner',
      guestPhone: '+256772000111',
      service: 'FULL_COMBO',
      tier: 'DAILY_PASS',
      currency: 'UGX',
      amountPaidMinor: '60000',
      paymentMethod: 'CASH',
      gymTowelsIssued: 2,
      sandalsIssued: true,
      showerCapIssued: true,
      ropeIssued: true,
      lockerNumber: 'L-09',
    });
    assert.equal(checkIn.status, 201);
    assert.equal(checkIn.body.gymTowelsIssued, 2);
    assert.ok(checkIn.body.documentId, 'walk-in daily pass issues an official receipt');

    const checkOut = await owner.patch(`/admin/healthclub/access/${checkIn.body.id}/checkout`, {
      gymTowelsReturned: 2,
    });
    assert.equal(checkOut.status, 200);
    assert.equal(checkOut.body.gymTowelsReturned, 2);
    assert.ok(checkOut.body.checkedOutAt);
  });

  test('quotation creation, QR verification, and conversion to invoice & receipt', async () => {
    const owner = await as('owner@reberonhotel.com');
    const created = await owner.post('/admin/quotations', {
      clientName: 'Kapchorwa Coffee Union',
      clientOrganization: 'KCU Co-op',
      clientPhone: '+256772123999',
      clientEmail: 'events@kcu.ug',
      eventType: 'CONFERENCE',
      eventTitle: 'Annual Highland Growers Symposium',
      attendees: 40,
      hallSetup: 'Banquet',
      validDays: 14,
      currency: 'UGX',
      discountMinor: '0',
      lines: [
        {
          category: 'CONFERENCE',
          description: 'Sipi Grand Hall Full Day Package',
          quantity: 40,
          unit: 'PAX',
          unitPriceMinor: '85000',
        },
      ],
    });
    assert.equal(created.status, 201);
    assert.match(created.body.number, /^QUO-\d{4}-\d{5}$/);

    // Public verification of Quotation number + checkCode (used by QR code)
    const verifyQuo = await new Client().get(
      `/public/documents/verify?number=${created.body.number}&check=${created.body.checkCode}`,
    );
    assert.equal(verifyQuo.status, 200);
    assert.equal(verifyQuo.body.valid, true);
    assert.equal(verifyQuo.body.amountMinor, '3400000');

    // Convert quotation -> official Invoice + Payment Receipt
    const conv = await owner.post(`/admin/quotations/${created.body.id}/convert`, {
      recordPaymentNow: true,
      paymentMethod: 'MOBILE_MONEY',
      paymentReference: 'MOMO-TEST-991',
    });
    assert.equal(conv.status, 200);
    assert.equal(conv.body.quotation.status, 'CONVERTED');
    assert.ok(conv.body.invoiceId);
    assert.ok(conv.body.receiptId);
  });

  test('segregated linen inventory (gym vs room towels) and departmental requisitions', async () => {
    const owner = await as('owner@reberonhotel.com');
    const inv = await owner.get('/admin/inventory');
    assert.equal(inv.status, 200);
    assert.ok(inv.body.summary.gymTowelsClean > 0, 'gym towels tracked separately');
    assert.ok(inv.body.summary.roomTowelsClean > 0, 'room bathroom towels tracked separately');

    const reqRes = await owner.post('/admin/requisitions', {
      department: 'HEALTH_CLUB',
      title: 'Steam Bath Eucalyptus Oil Restock',
      priority: 'NORMAL',
      items: [
        {
          itemName: 'Organic Eucalyptus Steam Oil (Litres)',
          unit: 'LITRE',
          quantityRequested: 5,
          estimatedUnitMinor: '45000',
        },
      ],
    });
    assert.equal(reqRes.status, 201);
    assert.match(reqRes.body.number, /^REQ-\d{4}-\d{5}$/);

    const mgr = await owner.post(`/admin/requisitions/${reqRes.body.id}/review`, { action: 'MANAGER_APPROVE' });
    assert.equal(mgr.status, 200);
    assert.equal(mgr.body.status, 'MANAGER_APPROVED');

    const dir = await owner.post(`/admin/requisitions/${reqRes.body.id}/review`, { action: 'DIRECTOR_APPROVE' });
    assert.equal(dir.status, 200);
    assert.equal(dir.body.status, 'DIRECTOR_APPROVED');

    const disb = await owner.post(`/admin/requisitions/${reqRes.body.id}/review`, { action: 'DISBURSE' });
    assert.equal(disb.status, 200);
    assert.equal(disb.body.status, 'DISBURSED');
  });

  test('inbox: desk can delete a message, delete a conversation, and clear spam', async () => {
    const d = await as('desk@reberonhotel.com');
    const createRes = await d.post('/admin/conversations', {
      name: 'Spam Sender Test',
      phone: '+256700000999',
      channel: 'WHATSAPP',
      intent: 'GENERAL',
      message: 'Buy cheap watches spam message',
    });
    assert.equal(createRes.status, 201);
    const convId = createRes.body.id;
    assert.ok(convId);

    // Add a note
    const noteRes = await d.post(`/admin/conversations/${convId}/messages`, {
      body: 'This looks like spam, will delete',
      kind: 'NOTE',
    });
    assert.equal(noteRes.status, 201);
    const noteId = noteRes.body.message.id;

    // Delete the note message
    const delMsgRes = await d.del(`/admin/conversations/${convId}/messages/${noteId}`);
    assert.equal(delMsgRes.status, 200);
    assert.equal(delMsgRes.body.deleted, true);

    // Verify note is gone
    const convDetail = await d.get(`/admin/conversations/${convId}`);
    assert.equal(convDetail.status, 200);
    assert.equal(convDetail.body.messages.some((m: { id: string }) => m.id === noteId), false);

    // Delete the whole conversation
    const delConvRes = await d.del(`/admin/conversations/${convId}`);
    assert.equal(delConvRes.status, 200);
    assert.equal(delConvRes.body.deleted, true);

    // Verify conversation is gone
    const checkConv = await d.get(`/admin/conversations/${convId}`);
    assert.equal(checkConv.status, 404);

    // Test clear spam
    const spamConv = await d.post('/admin/conversations', {
      name: 'Clear Spam Test',
      email: 'cleartest@example.com',
      channel: 'EMAIL',
      intent: 'GENERAL',
      message: 'Automated test spam message',
    });
    assert.equal(spamConv.status, 201);
    await d.patch(`/admin/conversations/${spamConv.body.id}`, { status: 'SPAM' });

    const clearRes = await d.del('/admin/conversations/spam');
    assert.equal(clearRes.status, 200);
    assert.ok(clearRes.body.count >= 1);

    const checkSpam = await d.get(`/admin/conversations/${spamConv.body.id}`);
    assert.equal(checkSpam.status, 404);
  });
});

describe('barcodes: scan and sell, scan to receive and count (ADR-057)', () => {
  test('barcodes are normalised, unique, inherited by the menu, and drive receive/count batches', async () => {
    const owner = await as('owner@reberonhotel.com');
    const sku = `TEST-BC-${Date.now().toString(36).toUpperCase()}`;
    // 12-digit UPC-A is stored as its EAN-13; a typo in the check digit is refused.
    const bad = await owner.post('/admin/inventory/items', {
      sku, name: 'TEST Soda 500ml', category: 'BEVERAGE', department: 'BAR', unit: 'BOTTLE', onHand: 10, parLevel: 5,
      barcodes: [{ code: '5449000000997', packQuantity: 1 }],
    });
    assert.equal(bad.status, 422, 'wrong check digit');
    const inv = await owner.post('/admin/inventory/items', {
      sku, name: 'TEST Soda 500ml', category: 'BEVERAGE', department: 'BAR', unit: 'BOTTLE', onHand: 10, parLevel: 5,
      barcodes: [
        { code: ' 036000291452 ', packQuantity: 1 },
        { code: '5449000000996', packQuantity: 24, label: 'TEST crate' },
      ],
    });
    assert.equal(inv.status, 201, JSON.stringify(inv.body));
    assert.deepEqual(inv.body.barcodes.map((b: { code: string }) => b.code).sort(), ['0036000291452', '5449000000996']);
    let posItemId: string | null = null;
    let inv2Id: string | null = null;
    try {
      // The same code on a second item is refused, naming the first.
      const dup = await owner.post('/admin/inventory/items', {
        sku: `${sku}-2`, name: 'TEST Other', category: 'BEVERAGE', department: 'BAR', barcodes: [{ code: '0036000291452' }],
      });
      assert.equal(dup.status, 400);
      assert.match(dup.body.detail, /TEST Soda 500ml/);

      // A menu item linked to the stock item sells by its barcodes; its own code is kept too.
      const outlets = (await owner.get('/admin/pos/outlets')).body as { id: string; code: string; categories: { id: string }[] }[];
      const bar = outlets.find((o) => o.code === 'BAR') ?? outlets[0]!;
      const pos = await owner.post('/admin/pos/items', {
        categoryId: bar.categories[0]!.id, sku: `${sku}-POS`, name: 'TEST Soda', priceMinorUGX: '3000',
        inventoryItemId: inv.body.id, barcodes: ['5449000000996', '96385074'],
      });
      assert.equal(pos.status, 201, JSON.stringify(pos.body));
      posItemId = pos.body.id;
      const menu = (await owner.get('/admin/pos/outlets')).body as { categories: { items: { id: string; barcodes: { code: string; fromStock: boolean; packQuantity: number }[] }[] }[] }[];
      const sold = menu.flatMap((o) => o.categories.flatMap((c) => c.items)).find((i) => i.id === posItemId)!;
      // The crate code wasn't stored twice: it comes from the stock item.
      assert.deepEqual(
        sold.barcodes.map((b) => `${b.code}:${b.fromStock ? 'stock' : 'own'}:${b.packQuantity}`).sort(),
        ['0036000291452:stock:1', '5449000000996:stock:24', '96385074:own:1'],
      );
      // A stock item can't take the menu item's own code from another product…
      const inv2 = await owner.post('/admin/inventory/items', { sku: `${sku}-3`, name: 'TEST Third', category: 'BEVERAGE', department: 'BAR' });
      inv2Id = inv2.body.id;
      const steal = await owner.patch(`/admin/inventory/items/${inv2Id}`, { barcodes: [{ code: '96385074' }] });
      assert.equal(steal.status, 400);
      // …but its own stock item can (the code moves to where both use it).
      const move = await owner.patch(`/admin/inventory/items/${inv.body.id}`, {
        barcodes: [...inv.body.barcodes, { code: '96385074', packQuantity: 1 }],
      });
      assert.equal(move.status, 200, JSON.stringify(move.body));
      assert.equal(move.body.barcodes.length, 3);

      // Receive: two lines for the same item add up; unit cost updates.
      const rec = await owner.post('/admin/inventory/receive', {
        reference: 'TEST-DN-1', supplier: 'TEST Supplier',
        lines: [{ itemId: inv.body.id, quantity: 24, unitCostMinor: '2100' }, { itemId: inv.body.id, quantity: 2 }],
      });
      assert.equal(rec.status, 201, JSON.stringify(rec.body));
      assert.deepEqual(rec.body.lines.map((l: { before: number; after: number; quantity: number }) => [l.before, l.quantity, l.after]), [[10, 26, 36]]);

      // Count: set to what's on the shelf, one adjustment movement.
      const cnt = await owner.post('/admin/inventory/count', { lines: [{ itemId: inv.body.id, actualCount: 33 }, { itemId: inv2Id, actualCount: 0 }] });
      assert.equal(cnt.status, 201, JSON.stringify(cnt.body));
      const after = (await owner.get('/admin/inventory')).body.items.find((i: { id: string }) => i.id === inv.body.id);
      assert.equal(after.onHand, 33);
      assert.equal(after.unitCostMinor, '2100');
      const moves = (await owner.get(`/admin/inventory/items/${inv.body.id}/movements`)).body as { type: string; quantity: number; balanceAfter: number }[];
      assert.deepEqual(moves.slice(0, 2).map((m) => [m.type, m.quantity, m.balanceAfter]), [['ADJUSTMENT', 3, 33], ['STOCK_IN', 26, 36]]);

      // Front desk can't receive stock (the API enforces roles).
      const desk = await as('desk@reberonhotel.com');
      assert.equal((await desk.post('/admin/inventory/receive', { lines: [{ itemId: inv.body.id, quantity: 1 }] })).status, 403);
    } finally {
      if (posItemId) await owner.del(`/admin/pos/items/${posItemId}`);
      if (inv2Id) await owner.del(`/admin/inventory/items/${inv2Id}`);
      await owner.del(`/admin/inventory/items/${inv.body.id}`);
    }
    // Deleting the items took their barcodes with them: the code is free again.
    const again = await owner.post('/admin/inventory/items', { sku: `${sku}-4`, name: 'TEST Again', category: 'BEVERAGE', department: 'BAR', barcodes: [{ code: '5449000000996' }] });
    assert.equal(again.status, 201);
    await owner.del(`/admin/inventory/items/${again.body.id}`);
  });
});

describe('POS stock limits, removed items and old tickets (ADR-091)', () => {
  test('a stock-tracked item cannot be sold past zero; a sold item is removed from the menu, not "sold out"; old tickets clear', async () => {
    const owner = await as('owner@reberonhotel.com');
    const sku = `TEST-ST-${Date.now().toString(36).toUpperCase()}`;
    const inv = await owner.post('/admin/inventory/items', { sku, name: 'TEST Juice', category: 'BEVERAGE', department: 'BAR', unit: 'BOTTLE', onHand: 2 });
    assert.equal(inv.status, 201, JSON.stringify(inv.body));
    const outlets = (await owner.get('/admin/pos/outlets')).body as { id: string; code: string; categories: { id: string; items: { id: string }[] }[] }[];
    const bar = outlets.find((o) => o.code === 'BAR') ?? outlets[0]!;
    const pos = await owner.post('/admin/pos/items', { categoryId: bar.categories[0]!.id, sku: `${sku}-POS`, name: 'TEST Juice', priceMinorUGX: '4000', inventoryItemId: inv.body.id });
    assert.equal(pos.status, 201, JSON.stringify(pos.body));
    const posId = pos.body.id as string;
    // The same stock item, or the same name, can't go on one outlet's menu twice (import from inventory)
    const twiceStock = await owner.post('/admin/pos/items', { categoryId: bar.categories[0]!.id, sku: `${sku}-POS2`, name: 'TEST Juice Large', priceMinorUGX: '6000', inventoryItemId: inv.body.id });
    assert.equal(twiceStock.status, 400, JSON.stringify(twiceStock.body));
    assert.match(twiceStock.body.detail, /already sold on the .* menu as TEST Juice/);
    const twiceName = await owner.post('/admin/pos/items', { categoryId: bar.categories[0]!.id, sku: `${sku}-POS3`, name: 'test juice', priceMinorUGX: '6000' });
    assert.equal(twiceName.status, 400, JSON.stringify(twiceName.body));
    assert.match(twiceName.body.detail, /TEST Juice is already on the .* menu/);
    const stockList = (await owner.get('/admin/pos/stock-items')).body as { id: string; costMinor: string }[];
    assert.equal(typeof stockList.find((x) => x.id === inv.body.id)?.costMinor, 'string');
    const order = (qty: number) => owner.post('/admin/pos/orders', { outletId: bar.id, paymentMethod: 'CASH', currency: 'UGX', items: [{ itemId: posId, quantity: qty }] });
    const bills: string[] = [];
    try {
      const tooMany = await order(3);
      assert.equal(tooMany.status, 400);
      assert.match(tooMany.body.detail, /Not enough in stock: TEST Juice/);
      const ok = await order(2);
      assert.equal(ok.status, 201, JSON.stringify(ok.body));
      bills.push(ok.body.id);
      const none = await order(1);
      assert.equal(none.status, 400, 'nothing left');
      // A round on the open bill is checked too.
      const round = await owner.post(`/admin/pos/orders/${ok.body.id}/items`, { items: [{ itemId: posId, quantity: 1 }] });
      assert.equal(round.status, 400, "a round past the stock is refused too");

      // Old tickets: a manager marks them served; the bill stays open.
      const ticketIds = (ok.body.tickets as { id: string }[]).map((t) => t.id);
      assert.ok(ticketIds.length >= 1);
      const desk = await as('desk@reberonhotel.com');
      assert.equal((await desk.post('/admin/pos/tickets/clear', { ids: ticketIds })).status, 403);
      const cleared = await owner.post('/admin/pos/tickets/clear', { ids: ticketIds });
      assert.ok([200, 201].includes(cleared.status), JSON.stringify(cleared.body));
      assert.equal(cleared.body.cleared, ticketIds.length);
      const bill = ((await owner.get('/admin/pos/orders')).body as { id: string; isSettled: boolean; tickets: { status: string }[] }[]).find((o) => o.id === ok.body.id)!;
      assert.equal(bill.isSettled, false);
      assert.ok(bill.tickets.every((t) => t.status === 'COMPLETED'));

      // Deleting an item that was sold removes it from the menu (kept for the bills), and it can be put back.
      const del = await owner.del(`/admin/pos/items/${posId}`);
      assert.equal(del.status, 200, JSON.stringify(del.body));
      assert.equal(del.body.archived, true);
      const onMenu = () =>
        owner.get('/admin/pos/outlets').then((r) => (r.body as { categories: { items: { id: string }[] }[] }[]).some((o) => o.categories.some((c) => c.items.some((i) => i.id === posId))));
      assert.equal(await onMenu(), false);
      const removed = (await owner.get('/admin/pos/items/removed')).body as { id: string; bills: number }[];
      assert.equal(removed.find((r) => r.id === posId)?.bills, 1);
      const back = await owner.post(`/admin/pos/items/${posId}/restore`);
      assert.ok([200, 201].includes(back.status), JSON.stringify(back.body));
      assert.equal(await onMenu(), true);
    } finally {
      for (const id of bills) await owner.patch(`/admin/pos/orders/${id}/status`, { status: 'CANCELLED' });
      await owner.del(`/admin/pos/items/${posId}`);
    }
  });
});

describe('room charges and health club members (ADR-093)', () => {
  test('room charges count in the balance; open bills hold up check-out; currencies only cross at the set rate; desk can stop charges', async () => {
    const owner = await as('owner@reberonhotel.com');
    const guests = (await owner.get('/admin/pos/in-house-guests')).body as { reservationId: string; status: string; currency: string; roomChargesAllowed: boolean; rooms: string }[];
    const g = guests.find((x) => x.status === 'IN_HOUSE' && x.roomChargesAllowed && x.currency === 'UGX');
    assert.ok(g, 'an in-house UGX stay in the seed');
    const rid = g.reservationId;
    const bal = async () => BigInt(((await owner.get(`/admin/reservations/${rid}`)).body as { balanceMinor: string }).balanceMinor);
    const outlets = (await owner.get('/admin/pos/outlets')).body as { id: string; code: string; categories: { id: string }[] }[];
    const bar = outlets.find((o) => o.code === 'BAR') ?? outlets[0]!;
    const item = await owner.post('/admin/pos/items', { categoryId: bar.categories[0]!.id, sku: `TEST-RC-${Date.now().toString(36).toUpperCase()}`, name: 'TEST Room Soda', priceMinorUGX: '5000', priceMinorUSD: '300' });
    assert.equal(item.status, 201, JSON.stringify(item.body));
    let added = 0n;
    try {
      const before = await bal();
      // Straight to the room: on the folio AND in the balance.
      const direct = await owner.post('/admin/pos/orders', { outletId: bar.id, settleNow: true, paymentMethod: 'ROOM_FOLIO', reservationId: rid, currency: 'UGX', items: [{ itemId: item.body.id, quantity: 2 }] });
      assert.equal(direct.status, 201, JSON.stringify(direct.body));
      assert.ok(direct.body.folioLineId, JSON.stringify(direct.body).slice(0, 900));
      added += 10000n;
      assert.equal(await bal(), before + 10000n, 'the room bill owes the POS charge');
      const slip = await owner.get(`/admin/pos/orders/${direct.body.id}/slip?kind=BILL`);
      assert.match(JSON.stringify(slip.body), /CHARGED TO ROOM/);
      assert.match(JSON.stringify(slip.body), /Guest signature/);

      // A held bill for the guest: listed on the stay, check-out waits, one tap puts it on the room.
      const held = await owner.post('/admin/pos/orders', { outletId: bar.id, settleNow: false, paymentMethod: 'CASH', reservationId: rid, currency: 'UGX', items: [{ itemId: item.body.id, quantity: 1 }] });
      assert.equal(held.status, 201, JSON.stringify(held.body));
      const open = (await owner.get(`/admin/pos/stays/${rid}/open-bills`)).body as { id: string; linked: boolean }[];
      assert.ok(open.some((b) => b.id === held.body.id && b.linked));
      const co = await owner.post(`/admin/desk/reservations/${rid}/check-out`, {});
      assert.equal(co.status, 400);
      assert.match(co.body.detail, /still open/);
      const charged = await owner.post(`/admin/pos/stays/${rid}/charge-open-bills`, { orderIds: [held.body.id] });
      assert.equal(charged.status, 200, JSON.stringify(charged.body));
      added += 5000n;
      assert.equal(await bal(), before + 15000n);
      assert.ok(!((await owner.get(`/admin/pos/stays/${rid}/open-bills`)).body as { id: string }[]).some((b) => b.id === held.body.id), 'no longer open');

      // A USD bill to a UGX room: refused without a rate, converted (and written on the line) with one.
      const usd = () => owner.post('/admin/pos/orders', { outletId: bar.id, settleNow: true, paymentMethod: 'ROOM_FOLIO', reservationId: rid, currency: 'USD', items: [{ itemId: item.body.id, quantity: 1 }] });
      const noRate = await usd();
      assert.equal(noRate.status, 400);
      assert.match(noRate.body.detail, /dollar rate/);
      assert.equal((await owner.patch('/admin/settings', { 'finance.usdRate': '3,700' })).status, 200);
      try {
        const crossed = await usd();
        assert.equal(crossed.status, 201, JSON.stringify(crossed.body));
        added += 11100n; // USD 3.00 × 3,700
        assert.equal(await bal(), before + 26100n);
        const folio = ((await owner.get(`/admin/reservations/${rid}`)).body as { folio: { description: string; amountMinor: string }[] }).folio;
        assert.ok(folio.some((l) => /3,700 UGX\/USD/.test(l.description) && l.amountMinor === '11100'));
      } finally {
        await owner.patch('/admin/settings', { 'finance.usdRate': '' });
      }

      // The desk stops room charges: the till is refused, with the reason.
      assert.equal((await owner.post(`/admin/desk/reservations/${rid}/room-charges`, { allowed: false, reason: 'TEST no deposit' })).status, 200);
      const stopped = await owner.post('/admin/pos/orders', { outletId: bar.id, settleNow: true, paymentMethod: 'ROOM_FOLIO', reservationId: rid, currency: 'UGX', items: [{ itemId: item.body.id, quantity: 1 }] });
      assert.equal(stopped.status, 400);
      assert.match(stopped.body.detail, /stopped room charges/);
      assert.equal((await owner.post(`/admin/desk/reservations/${rid}/room-charges`, { allowed: true })).status, 200);
    } finally {
      if (added > 0n) await owner.post(`/admin/desk/reservations/${rid}/charges`, { kind: 'ADJUSTMENT', description: 'TEST reversal of room charges', amount: added.toString(), credit: true });
      await owner.del(`/admin/pos/items/${item.body.id}`);
    }
  });

  test('a member keeps one number for life: card, door check, renewal, one entry at a time; room guests charge passes to the room', async () => {
    const owner = await as('owner@reberonhotel.com');
    type Pkg = { id: string; days: number; isAvailable: boolean; priceMinorUGX: string };
    const made_: string[] = [];
    const find = async (long: boolean) => {
      const have = ((await owner.get('/admin/healthclub')).body.packages as Pkg[]).find((p) => (long ? p.days > 1 : p.days === 1) && p.isAvailable);
      if (have) return have;
      const r = await owner.post('/admin/healthclub/packages', { name: long ? 'TEST Monthly' : 'TEST Day Pass', service: 'FULL_COMBO', days: long ? 30 : 1, priceMinorUGX: long ? '200000' : '30000', isAvailable: true });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      made_.push(r.body.id);
      return r.body as Pkg;
    };
    const pkg = await find(true);
    const pass = await find(false);
    const phone = `+25677${String(Date.now()).slice(-7)}`;
    const made = await owner.post('/admin/healthclub/memberships', { memberName: 'TEST Member Card', memberPhone: phone, packageId: pkg.id, currency: 'UGX', paymentMethod: 'CASH' });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const m = made.body as { id: string; membershipNo: string; endDate: string; termsCount: number };
    try {
      assert.equal(m.termsCount, 1);
      const card = await owner.get(`/admin/healthclub/memberships/${m.id}/card?paper=80MM`);
      assert.equal(card.status, 200);
      assert.match(String(card.body), new RegExp(m.membershipNo));
      assert.match(String(card.body), /<svg/);

      // The door: by number (any spacing/case) or phone.
      const byNo = await owner.get(`/admin/healthclub/check?q=${encodeURIComponent(` ${m.membershipNo.toLowerCase()} `)}`);
      assert.equal(byNo.status, 200, JSON.stringify(byNo.body));
      assert.ok(['VALID', 'ENDS_SOON'].includes(byNo.body.status));
      assert.equal((await owner.get(`/admin/healthclub/check?q=${encodeURIComponent(phone)}`)).body.member.id, m.id);
      assert.equal((await owner.get('/admin/healthclub/check?q=HC-1999-99999')).status, 404);

      // Renewal: same number, the new period added after the current one, two terms.
      const ren = await owner.post(`/admin/healthclub/memberships/${m.id}/renew`, { packageId: pkg.id, currency: 'UGX', paymentMethod: 'MOBILE_MONEY' });
      assert.equal(ren.status, 201, JSON.stringify(ren.body));
      assert.equal(ren.body.membershipNo, m.membershipNo);
      assert.equal(ren.body.termsCount, 2);
      assert.equal(Math.round((Date.parse(ren.body.endDate) - Date.parse(m.endDate)) / 86_400_000), pkg.days);
      const terms = (await owner.get(`/admin/healthclub/memberships/${m.id}/check`)).body.terms as { kind: string; documentId: string | null }[];
      assert.deepEqual(terms.map((t) => t.kind).sort(), ['JOIN', 'RENEW']);
      assert.ok(terms.every((t) => t.documentId), 'each paid period has its receipt');

      // One card, one person inside.
      const enter = () => owner.post('/admin/healthclub/checkin', { membershipId: m.id, guestName: 'TEST Member Card', service: 'FULL_COMBO', tier: 'MONTHLY', paymentMethod: 'MEMBER_PASS', gymTowelsIssued: 0 });
      const first = await enter();
      assert.equal(first.status, 201, JSON.stringify(first.body));
      const second = await enter();
      assert.equal(second.status, 400);
      assert.match(second.body.detail, /already inside/);
      assert.equal((await owner.patch(`/admin/healthclub/access/${first.body.id}/checkout`, { gymTowelsReturned: 0 })).status, 200);
    } finally {
      await owner.del(`/admin/healthclub/memberships/${m.id}`);
    }

    // A room guest's day pass on the room bill.
    const g = ((await owner.get('/admin/pos/in-house-guests')).body as { reservationId: string; status: string; currency: string; roomChargesAllowed: boolean; guestName: string }[]).find((x) => x.status === 'IN_HOUSE' && x.roomChargesAllowed && x.currency === 'UGX');
    assert.ok(g);
    const bal = async () => BigInt((await owner.get(`/admin/reservations/${g.reservationId}`)).body.balanceMinor);
    const before = await bal();
    const visit = await owner.post('/admin/healthclub/checkin', { reservationId: g.reservationId, packageId: pass.id, guestName: g.guestName, service: 'FULL_COMBO', tier: 'RESIDENT_GUEST', currency: 'UGX', paymentMethod: 'ROOM_FOLIO', gymTowelsIssued: 0 });
    assert.equal(visit.status, 201, JSON.stringify(visit.body));
    assert.equal(await bal(), before + BigInt(pass.priceMinorUGX));
    await owner.post(`/admin/desk/reservations/${g.reservationId}/charges`, { kind: 'ADJUSTMENT', description: 'TEST reversal of the day pass', amount: pass.priceMinorUGX, credit: true });
    await owner.patch(`/admin/healthclub/access/${visit.body.id}/checkout`, { gymTowelsReturned: 0 });
    await owner.del(`/admin/healthclub/access/${visit.body.id}`);
    for (const id of made_) await owner.del(`/admin/healthclub/packages/${id}`);
  });
});

describe('moving a guest to another room type (ADR-094)', () => {
  test('rooms of every type are offered; the booked price can be kept or the new rate charged; availability follows', async () => {
    const owner = await as('owner@reberonhotel.com');
    const guests = (await owner.get('/admin/pos/in-house-guests')).body as { reservationId: string; status: string }[];
    let done = false;
    for (const g of guests.filter((x) => x.status === 'IN_HOUSE')) {
      const r = (await owner.get(`/admin/reservations/${g.reservationId}`)).body as { totalMinor: string; reservationRooms: { roomTypeId: string; quantity: number }[]; assignments: { roomId: string; active: boolean }[] };
      const live = r.assignments.find((a) => a.active);
      if (!live || r.reservationRooms.length !== 1 || r.reservationRooms[0]!.quantity !== 1) continue;
      const opts = (await owner.get(`/admin/desk/reservations/${g.reservationId}/move-options`)).body as { roomTypeId: string; sameType: boolean; rooms: { id: string; free: boolean; hkStatus: string }[] }[];
      assert.ok(opts.length >= 1);
      assert.ok(opts[0]!.sameType, 'their own type first');
      const other = opts.filter((o) => !o.sameType).flatMap((o) => o.rooms.filter((x) => x.free && !['OCCUPIED', 'BLOCKED', 'OUT_OF_ORDER'].includes(x.hkStatus)).map((x) => ({ ...x, type: o.roomTypeId })))[0];
      if (!other) continue;
      const q = await owner.get(`/admin/desk/reservations/${g.reservationId}/move-quote?from=${live.roomId}&to=${other.id}`);
      assert.equal(q.status, 200, JSON.stringify(q.body));
      assert.equal(q.body.sameType, false);
      if (q.body.blocked) continue;
      const pricing = q.body.newRateMinor !== null ? 'NEW_RATE' : 'KEEP';
      const moved = await owner.post(`/admin/desk/reservations/${g.reservationId}/move`, { fromRoomId: live.roomId, toRoomId: other.id, reason: 'TEST wrong room given', allowDirty: true, pricing });
      assert.equal(moved.status, 200, JSON.stringify(moved.body));
      assert.equal(moved.body.reservationRooms[0].roomTypeId, other.type, 'the booking follows the room');
      const expected = BigInt(r.totalMinor) + (pricing === 'NEW_RATE' ? BigInt(q.body.deltaMinor) : 0n);
      assert.equal(BigInt(moved.body.totalMinor), expected);
      assert.ok((moved.body.history as { summary: string }[]).some((h) => /TEST wrong room given/.test(h.summary)));
      // Back to the first room at the booked price: the bill does not move.
      const back = await owner.post(`/admin/desk/reservations/${g.reservationId}/move`, { fromRoomId: other.id, toRoomId: live.roomId, reason: 'TEST back again', allowDirty: true, pricing: 'KEEP' });
      assert.equal(back.status, 200, JSON.stringify(back.body));
      assert.equal(BigInt(back.body.totalMinor), expected);
      done = true;
      break;
    }
    assert.ok(done, 'an in-house stay with a free room of another type in the seed');
  });
});

describe('duty rounds (ADR-095)', () => {
  test('due times: every 30 min, a night round across midnight, on time / late / extra, missed', async () => {
    const S = await import('../src/modules/rounds/schedule.ts');
    const every = { mode: 'EVERY' as const, everyMin: 30, from: '07:00', to: '09:00', days: [0, 1, 2, 3, 4, 5, 6], onTimeMin: 5, lateMin: 10 };
    assert.equal(S.dueTimesOn(every, '2026-12-15').length, 5, '07:00 … 09:00 every 30 min');
    const night = { mode: 'EVERY' as const, everyMin: 120, from: '19:00', to: '07:00', days: [0, 1, 2, 3, 4, 5, 6], onTimeMin: 10, lateMin: 20 };
    const n = S.dueTimesOn(night, '2026-12-15');
    assert.equal(n.length, 7);
    assert.equal(n.at(-1)!.toISOString(), '2026-12-16T04:00:00.000Z', 'the last one is 07:00 the next morning (Kampala)');
    const t = (hhmm: string) => new Date(`2026-12-15T${hhmm}:00+03:00`);
    assert.equal(S.matchDue(every, t('07:03')).timing, 'ON_TIME');
    assert.equal(S.matchDue(every, t('07:08')).timing, 'LATE');
    assert.equal(S.matchDue(every, t('07:20')).timing, 'EXTRA');
    assert.equal(S.matchDue(every, t('07:03'), new Set([t('07:00').getTime()])).timing, 'EXTRA', 'a due time already scanned is not counted twice');
    assert.equal(S.dueState(every, t('07:00'), t('07:30'), null, null).state, 'MISSED');
    assert.equal(S.dueState(every, t('07:00'), t('07:30'), null, { action: 'EXCUSED', reason: 'closed' }).state, 'EXCUSED');
    assert.equal(S.dueState(every, t('09:00'), t('07:30'), null, null).state, 'UPCOMING');
    assert.equal(S.scheduleText(every), 'Every 30 min, 07:00–09:00 · daily');
  });

  test('staff scan with a checklist and a photo; a problem needs a reason and goes to maintenance; the manager confirms only at the place', async () => {
    const owner = await as('owner@reberonhotel.com');
    const hk = await as('housekeeping@reberonhotel.com');
    const code = `T${Date.now().toString(36).toUpperCase()}`;
    const made = await owner.post('/admin/rounds/checkpoints', {
      name: 'TEST Public toilet · Ground floor',
      code,
      kind: 'CHECKLIST',
      zone: 'Ground floor',
      items: [
        { id: 'clean', label: 'Toilet clean', type: 'YES_NO', alertOn: ['NO'] },
        { id: 'soap', label: 'Hand soap refilled', type: 'YES_NO', alertOn: ['NO'] },
        { id: 'temp', label: 'Water temperature', type: 'NUMBER', min: 30, max: 60, required: false },
      ],
      schedule: { mode: 'ANY' },
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const cp = made.body as { id: string; url: string };
    const token = cp.url.split('/r/')[1]!;
    try {
      assert.equal((await hk.post('/admin/rounds/checkpoints', { name: 'x', code: 'X1' })).status, 403, 'staff cannot set up');
      const at = await hk.get(`/admin/rounds/at?t=${encodeURIComponent(token)}`);
      assert.equal(at.status, 200, JSON.stringify(at.body));
      assert.equal(at.body.checkpoint.items.length, 3);
      assert.equal(at.body.canConfirm, false);

      // A small JPEG (a 1×1 white pixel padded is enough for the size check).
      const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
      const photo = `data:image/jpeg;base64,${Buffer.concat([jpeg, Buffer.alloc(400)]).toString('base64')}`;
      const now = new Date().toISOString();
      const noReason = await hk.post('/admin/rounds/scans', { token, scannedAt: now, lat: 1.3972, lng: 34.4512, accuracyM: 12, photo, answers: [{ itemId: 'clean', value: 'YES' }, { itemId: 'soap', value: 'NO' }] });
      assert.equal(noReason.status, 400);
      assert.match(noReason.body.detail, /Say why/);
      const scan = await hk.post('/admin/rounds/scans', { token, scannedAt: now, lat: 1.3972, lng: 34.4512, accuracyM: 12, photo, reportIssue: true, answers: [{ itemId: 'clean', value: 'YES' }, { itemId: 'soap', value: 'NO', reason: 'Soap finished in the store' }] });
      assert.equal(scan.status, 201, JSON.stringify(scan.body));
      assert.equal(scan.body.status, 'SUBMITTED', 'nothing is done until a manager confirms');
      assert.equal(scan.body.issue, true);
      assert.ok(scan.body.workOrderId, 'the problem went to maintenance');
      assert.ok(scan.body.hasPhoto);
      assert.equal(scan.body.distanceM, 0, 'the first good scan set the pin');

      // Far away: flagged, not refused (the default).
      const far = await hk.post('/admin/rounds/scans', { token, scannedAt: now, lat: 1.4072, lng: 34.4512, accuracyM: 10, photo, answers: [{ itemId: 'clean', value: 'YES' }, { itemId: 'soap', value: 'YES' }] });
      assert.equal(far.status, 201, JSON.stringify(far.body));
      assert.ok(far.body.flags.includes('OFF_RADIUS'));

      // The manager must be at the place: without the sticker, refused; staff cannot confirm.
      assert.equal((await hk.post('/admin/rounds/confirm', { scannedAt: now, decisions: [{ scanId: scan.body.id, decision: 'CONFIRM' }] })).status, 403);
      const noSticker = await owner.post('/admin/rounds/confirm', { scannedAt: now, decisions: [{ scanId: scan.body.id, decision: 'CONFIRM' }] });
      assert.equal(noSticker.status, 400);
      assert.match(noSticker.body.detail, /Scan the sticker/);
      const mgrAt = await owner.get(`/admin/rounds/at?t=${encodeURIComponent(token)}`);
      assert.equal(mgrAt.body.canConfirm, true);
      assert.equal(mgrAt.body.pending.length, 2);
      const ok = await owner.post('/admin/rounds/confirm', {
        token, scannedAt: now, lat: 1.3972, lng: 34.4512, accuracyM: 8,
        decisions: [{ scanId: scan.body.id, decision: 'CONFIRM' }, { scanId: far.body.id, decision: 'REJECT', note: 'TEST not done here' }],
      });
      assert.equal(ok.status, 200, JSON.stringify(ok.body));
      assert.deepEqual(ok.body, { confirmed: 1, rejected: 1 });
      const again = await owner.post('/admin/rounds/confirm', { token, scannedAt: now, decisions: [{ scanId: scan.body.id, decision: 'CONFIRM' }] });
      assert.equal(again.status, 409, 'confirmed once only');

      // Photos are for managers.
      assert.equal((await hk.get(`/admin/rounds/scans/${scan.body.id}/photo`)).status, 403);
      const pic = await fetch(`${process.env.API_URL ?? 'http://localhost:4000'}/v1/admin/rounds/scans/${scan.body.id}/photo`, { headers: { cookie: [...owner.cookies].map(([k, v]) => `${k}=${v}`).join('; '), 'x-forwarded-for': '10.9.9.9' } });
      assert.equal(pic.status, 200);
      assert.equal(pic.headers.get('content-type'), 'image/jpeg');

      // Receipts: a number to quote, a signed link anyone can open, a message to share.
      assert.match(scan.body.number, /^RND-\d\d-\d{6}$/);
      assert.notEqual(scan.body.number, far.body.number);
      assert.equal((await hk.get(`/admin/rounds/scans/${scan.body.id}/receipt`)).status, 403, 'staff cannot open receipts');
      const rc = await owner.get(`/admin/rounds/scans/${scan.body.id}/receipt`);
      assert.equal(rc.status, 200, JSON.stringify(rc.body));
      assert.equal(rc.body.scan.number, scan.body.number);
      assert.match(rc.body.shareText, new RegExp(scan.body.number));
      assert.match(rc.body.shareText, /Problems: Hand soap refilled: NO/);
      const rcode = rc.body.link.split('/staff/receipt/')[1] as string;
      const pub = await new Client().get(`/staff/receipt/${rcode}`);
      assert.equal(pub.status, 200, JSON.stringify(pub.body));
      assert.equal(pub.body.status, 'CONFIRMED');
      assert.equal(pub.body.number, scan.body.number);
      assert.ok(!/lat|lng|hasPhoto|photo/i.test(JSON.stringify(pub.body)), 'the public receipt carries no photo or position');
      const forged = rcode.slice(0, -1) + (rcode.endsWith('A') ? 'B' : 'A');
      assert.equal((await new Client().get(`/staff/receipt/${forged}`)).status, 404, 'a changed link opens nothing');
      const byNumber = await owner.get(`/admin/rounds/scans?q=${encodeURIComponent(scan.body.number)}`);
      assert.deepEqual(byNumber.body.map((x: { id: string }) => x.id), [scan.body.id]);
      assert.equal((await owner.get('/admin/rounds/scans?q=nonsense')).body.length, 0);

      // Re-issue: the old sticker stops at once.
      const re = await owner.post(`/admin/rounds/checkpoints/${cp.id}/reissue`);
      assert.equal(re.status, 200);
      const old = await hk.post('/admin/rounds/scans', { token, scannedAt: now, photo, answers: [] });
      assert.equal(old.status, 400);
      assert.match(old.body.detail, /re-issued/);

      const today = await owner.get('/admin/rounds/today');
      assert.equal(today.status, 200);
      assert.ok(today.body.checkpoints.some((c: { id: string }) => c.id === cp.id));
      const mine = await hk.get('/admin/rounds/mine');
      assert.equal(mine.status, 200);
      assert.ok(mine.body.recent.some((r: { id: string; status: string }) => r.id === scan.body.id && r.status === 'CONFIRMED'));
      const stickers = await owner.get(`/admin/rounds/stickers?ids=${cp.id}`);
      assert.equal(stickers.status, 200);
      assert.match(String(stickers.body), /<svg/);
    } finally {
      await owner.del(`/admin/rounds/checkpoints/${cp.id}`);
    }
  });
});

describe('duty rounds joined to the House (ADR-095 stage 2)', () => {
  test('a requisition ticks its duty once; a room checkpoint cleans and inspects the room; performance and close-the-day count it', async () => {
    const owner = await as('owner@reberonhotel.com');
    const hk = await as('housekeeping@reberonhotel.com');
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date());
    const created: string[] = [];
    try {
      const duty = await owner.post('/admin/rounds/checkpoints', { name: 'TEST Requisitions on time', code: `RQ${Date.now().toString(36).toUpperCase()}`, kind: 'DUTY', autoSource: 'REQUISITION', autoDepartment: 'HEALTH_CLUB', items: [{ id: 'raised', label: 'Requisition raised' }], schedule: { mode: 'AT', times: ['23:59'] } });
      assert.equal(duty.status, 201, JSON.stringify(duty.body));
      created.push(duty.body.id);
      const req = await owner.post('/admin/requisitions', { department: 'HEALTH_CLUB', title: 'TEST towels for tomorrow', items: [{ itemName: 'TEST towel', quantityRequested: 2 }] });
      assert.equal(req.status, 201, JSON.stringify(req.body));
      assert.equal((await owner.post('/admin/rounds/sync')).status, 200);
      await owner.post('/admin/rounds/sync');
      const scans = (await owner.get(`/admin/rounds/scans?checkpointId=${duty.body.id}`)).body as { note: string; flags: string[]; status: string; timing: string }[];
      assert.equal(scans.length, 1, 'one scan per record, however often it runs');
      assert.match(scans[0]!.note, /TEST towels for tomorrow/);
      assert.ok(scans[0]!.flags.includes('AUTO'));
      assert.equal(scans[0]!.status, 'SUBMITTED', 'still waits for the manager');
      assert.equal(scans[0]!.timing, 'ON_TIME');

      // A room: scan marks its cleaning task done; the manager's confirmation inspects it.
      const types = (await owner.get('/admin/room-types-list')).body as { rooms: { id: string; number: string; isActive: boolean; hkStatus: string }[] }[];
      const room = types.flatMap((t) => t.rooms).find((r) => r.isActive && r.hkStatus === 'VACANT_CLEAN');
      assert.ok(room, 'a vacant clean room');
      const made = await owner.post('/admin/rounds/checkpoints/rooms', { items: [{ id: 'floor', label: 'Floors clean' }], roomIds: [room.id] });
      assert.equal(made.status, 200, JSON.stringify(made.body));
      assert.equal(made.body.created, 1);
      assert.equal((await owner.post('/admin/rounds/checkpoints/rooms', { items: [{ id: 'floor', label: 'Floors clean' }], roomIds: [room.id] })).body.skipped, 1);
      const list = (await owner.get('/admin/rounds/checkpoints')).body as { id: string; roomId: string | null; url: string | null }[];
      const cp = list.find((c) => c.roomId === room.id)!;
      created.push(cp.id);
      const token = cp.url!.split('/r/')[1]!;
      assert.equal((await owner.patch(`/admin/rack/${room.id}/status`, { status: 'VACANT_DIRTY' })).status, 200);
      const visit = await hk.post('/admin/rounds/scans', { token, scannedAt: new Date().toISOString(), answers: [{ itemId: 'floor', value: 'YES' }] });
      assert.equal(visit.status, 201, JSON.stringify(visit.body));
      assert.match(visit.body.note ?? '', /marked clean/);
      const roomNow = async () => ((await owner.get('/admin/room-types-list')).body as typeof types).flatMap((t) => t.rooms).find((r) => r.id === room.id)!.hkStatus;
      assert.equal(await roomNow(), 'VACANT_CLEAN');
      const ok = await owner.post('/admin/rounds/confirm', { token, scannedAt: new Date().toISOString(), decisions: [{ scanId: visit.body.id, decision: 'CONFIRM' }] });
      assert.equal(ok.status, 200, JSON.stringify(ok.body));
      assert.equal(await roomNow(), 'INSPECTED');

      // The staff entrance.
      const clock = await owner.post('/admin/rounds/checkpoints', { name: 'TEST Staff entrance', code: `CL${Date.now().toString(36).toUpperCase()}`, kind: 'CLOCK', needsConfirm: false });
      assert.equal(clock.status, 201, JSON.stringify(clock.body));
      created.push(clock.body.id);
      const punch = await hk.post('/admin/rounds/scans', { token: clock.body.url.split('/r/')[1], scannedAt: new Date().toISOString(), answers: [] });
      assert.equal(punch.status, 201, JSON.stringify(punch.body));
      assert.match(punch.body.note ?? '', /Clocked in|Already clocked|No staff record|Not on today/);

      const perf = await owner.get(`/admin/rounds/performance?from=${today}&to=${today}`);
      assert.equal(perf.status, 200, JSON.stringify(perf.body));
      assert.ok(perf.body.people.some((p: { scans: number }) => p.scans > 0));
      assert.ok(perf.body.managers.some((m: { confirmed: number }) => m.confirmed > 0));
      assert.equal((await hk.get('/admin/rounds/performance')).status, 403);
      const close = await owner.get(`/admin/day-close?date=${today}`);
      assert.equal(close.status, 200);
      assert.ok((close.body.checks as { key: string }[]).some((c) => c.key === 'rounds'));
    } finally {
      for (const id of created) await owner.del(`/admin/rounds/checkpoints/${id}`);
    }
  });
});

describe('PIN sign-in without a House account, new phones, NFC tags (ADR-096)', () => {
  test('HR number and PIN, lockout, phone approval, rounds-only session, tag taps, offline resend', async () => {
    const owner = await as('owner@reberonhotel.com');
    const tail = Date.now().toString(36).toUpperCase();
    const next = await owner.get('/admin/hr/next-employee-number');
    assert.match(next.body.employeeNumber, /^REB-EMP-\d{3,}$/);
    const mk = async (first: string) => {
      const r = await owner.post('/admin/hr/staff', { firstName: first, lastName: `TEST${tail}`, phone: '+256700000000', departmentCode: 'HOUSEKEEPING', jobTitle: 'Cleaner', emergencyContactName: 'Kin', emergencyContactPhone: '+256700000001' });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      return r.body as { id: string; employeeNumber: string };
    };
    const a = await mk('Amara');
    const b = await mk('Bosco');
    assert.notEqual(a.employeeNumber, b.employeeNumber);
    const made: string[] = [];
    const cps: string[] = [];
    try {
      assert.equal((await owner.post(`/admin/rounds/access/${a.id}/pin`, { pin: '1111' })).status, 400, 'easy PINs refused');
      const pinA = (await owner.post(`/admin/rounds/access/${a.id}/pin`, {})).body as { pin: string; employeeNumber: string };
      assert.match(pinA.pin, /^\d{6}$/);
      const bulk = (await owner.post('/admin/rounds/access/pins', { staffIds: [b.id] })).body as { pin: string }[];
      assert.equal(bulk.length, 1);
      made.push(a.id, b.id);

      const login = (c: Client, num: string, pin: string) => c.post('/staff/login', { employeeNumber: num, pin }, { 'x-reberon-client': 'staff' });
      const bosco = new Client();
      for (let i = 0; i < 5; i++) assert.equal((await login(bosco, b.employeeNumber, '000000')).status, 401);
      assert.equal((await login(bosco, b.employeeNumber, bulk[0]!.pin)).status, 429, 'locked after five wrong PINs');

      const phone1 = new Client();
      const digits = String(Number(/(\d+)$/.exec(a.employeeNumber)![1]));
      const first = await login(phone1, digits, pinA.pin);
      assert.equal(first.status, 200, JSON.stringify(first.body));
      assert.equal(first.body.employeeNumber, a.employeeNumber);
      assert.equal((await phone1.get('/staff/me')).status, 200);
      assert.equal((await phone1.get('/admin/rounds/mine')).status, 200, 'a PIN session reaches Duty Rounds routes under /admin');
      assert.equal((await phone1.get('/admin/dashboard')).status, 401, 'but no other part of the House');
      assert.equal((await phone1.get('/admin/hr/staff')).status, 401);
      assert.equal((await phone1.post('/staff/rounds/scans', { token: 'x', scannedAt: new Date().toISOString() })).status, 403, 'needs the staff client header');

      // A second phone waits for approval.
      const phone2 = new Client();
      const wait = await login(phone2, a.employeeNumber, pinA.pin);
      assert.equal(wait.status, 403);
      assert.equal(wait.body.code, 'PHONE_WAITING');
      const overview = (await owner.get('/admin/rounds/access')).body as { waitingPhones: { id: string; staffId: string }[]; signInUrl: string };
      assert.match(overview.signInUrl, /\/staff$/);
      const waiting = overview.waitingPhones.find((p) => p.staffId === a.id)!;
      assert.equal((await owner.patch(`/admin/rounds/access/phones/${waiting.id}`, { status: 'TRUSTED' })).status, 200);
      assert.equal((await login(phone2, a.employeeNumber, pinA.pin)).status, 200, 'approved phone signs in');

      // NFC: a checkpoint that needs the tap.
      const cp = await owner.post('/admin/rounds/checkpoints', { name: 'TEST Main gate', code: `GT${tail}`, kind: 'SCAN', requireTap: true });
      assert.equal(cp.status, 201, JSON.stringify(cp.body));
      cps.push(cp.body.id);
      const token = cp.body.url.split('/r/')[1]!;
      const serial = `04:${tail.slice(-4)}:A1:B2`;
      const scan = (extra: object) => phone1.post('/staff/rounds/scans', { token, scannedAt: new Date().toISOString(), answers: [], ...extra }, { 'x-reberon-client': 'staff' });
      assert.match((await scan({})).body.detail, /no tag is set up/);
      assert.equal((await owner.post(`/admin/rounds/checkpoints/${cp.body.id}/tag`, { serial })).status, 200);
      assert.match((await scan({})).body.detail, /Tap the NFC tag/);
      assert.match((await scan({ tagSerial: '00:11:22:33' })).body.detail, /not the tag/);
      const ref = '0b8f3c1e-1111-4222-8333-' + String(Date.now()).slice(-12).padStart(12, '0');
      const ok = await scan({ tagSerial: serial.replace(/:/g, '').toLowerCase(), clientRef: ref });
      assert.equal(ok.status, 201, JSON.stringify(ok.body));
      assert.ok(ok.body.flags.includes('TAPPED'));
      const again = await scan({ tagSerial: serial, clientRef: ref });
      assert.equal(again.body.id, ok.body.id, 'a resent offline scan is recorded once');
      assert.equal((await phone1.get('/staff/rounds/mine')).status, 200);

      // The manager confirms with the tap too; a new PIN signs the old session out.
      const noTap = await owner.post('/admin/rounds/confirm', { token, scannedAt: new Date().toISOString(), decisions: [{ scanId: ok.body.id, decision: 'CONFIRM' }] });
      assert.match(noTap.body.detail, /Tap the NFC tag/);
      assert.equal((await owner.post('/admin/rounds/confirm', { token, tagSerial: serial, scannedAt: new Date().toISOString(), decisions: [{ scanId: ok.body.id, decision: 'CONFIRM' }] })).status, 200);
      assert.equal((await owner.post(`/admin/rounds/access/${a.id}/pin`, {})).status, 200);
      assert.equal((await phone1.get('/staff/me')).status, 401);

      assert.equal((await owner.patch('/admin/rounds/access/settings', { photoDays: 3 })).status, 422);
      assert.equal((await owner.post('/admin/rounds/access/purge-photos')).status, 200);
    } finally {
      for (const id of cps) await owner.del(`/admin/rounds/checkpoints/${id}`);
      for (const id of [a.id, b.id]) await owner.req('DELETE', `/admin/hr/staff/${id}/permanent`, { confirm: 'DELETE' });
    }
  });
});

describe('Duty Rounds as the employee companion (ADR-097)', () => {
  test('own profile, roster, leave, notices, documents; pay behind the PIN; changing the PIN', async () => {
    const owner = await as('owner@reberonhotel.com');
    const tail = Date.now().toString(36).toUpperCase();
    const mk = async (first: string) => {
      const r = await owner.post('/admin/hr/staff', { firstName: first, lastName: `COMP${tail}`, phone: '+256700000010', departmentCode: 'HOUSEKEEPING', jobTitle: 'Cleaner', emergencyContactName: 'Kin', emergencyContactPhone: '+256700000011', nationalIdNumber: 'CM1234567890', baseSalaryMinor: '80000000' });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      return r.body as { id: string; employeeNumber: string };
    };
    const a = await mk('Dina');
    const b = await mk('Eli');
    const H = { 'x-reberon-client': 'staff' };
    try {
      const pa = (await owner.post(`/admin/rounds/access/${a.id}/pin`, {})).body as { pin: string };
      const pb = (await owner.post(`/admin/rounds/access/${b.id}/pin`, {})).body as { pin: string };
      const phone = new Client();
      assert.equal((await phone.get('/staff/profile')).status, 401, 'signed out: nothing');
      assert.equal((await phone.post('/staff/login', { employeeNumber: a.employeeNumber, pin: pa.pin }, H)).status, 200);

      const prof = await phone.get('/staff/profile');
      assert.equal(prof.status, 200);
      assert.equal(prof.body.employeeNumber, a.employeeNumber);
      assert.match(prof.body.nationalId, /^•+ 7890$/, 'the ID number is masked');
      assert.ok(!JSON.stringify(prof.body).includes('CM1234567890'));
      assert.equal((await phone.get('/staff/shifts')).status, 200);
      assert.equal((await phone.get('/staff/notices')).status, 200);
      assert.equal((await phone.get('/staff/documents')).status, 200);

      // Leave: balance, request, overlap refused, withdraw; someone else's request is not theirs to touch.
      const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
      const before = (await phone.get('/staff/leave')).body;
      assert.equal(before.annual.entitled, 21);
      assert.equal((await owner.get('/admin/hr/leave-allowance')).body.annualDays, 21);
      assert.equal((await owner.patch('/admin/hr/leave-allowance', { annualDays: 0 })).status, 422);
      assert.equal((await owner.patch('/admin/hr/leave-allowance', { annualDays: 25 })).status, 200);
      assert.equal((await phone.get('/staff/leave')).body.annual.entitled, 25, 'the app follows the setting');
      assert.equal((await owner.patch('/admin/hr/leave-allowance', { annualDays: 21 })).status, 200);
      const req = await phone.post('/staff/leave', { leaveType: 'ANNUAL', startDate: day(10), endDate: day(12), reason: 'Family visit' }, H);
      assert.equal(req.status, 201, JSON.stringify(req.body));
      assert.equal(req.body.daysCount, 3);
      assert.equal(req.body.status, 'PENDING');
      assert.equal((await phone.post('/staff/leave', { leaveType: 'ANNUAL', startDate: day(11), endDate: day(13), reason: 'Clash' }, H)).status, 400);
      assert.equal((await phone.post('/staff/leave', { leaveType: 'ANNUAL', startDate: day(20), endDate: day(19), reason: 'Backwards' }, H)).status, 400);
      const after = (await phone.get('/staff/leave')).body;
      assert.equal(after.annual.pending, 3);
      assert.equal(after.annual.left, 18);
      const other = new Client();
      await other.post('/staff/login', { employeeNumber: b.employeeNumber, pin: pb.pin }, H);
      assert.equal((await other.del(`/staff/leave/${req.body.id}`, H)).status, 404, 'not theirs');
      assert.equal((await owner.get('/admin/hr/leaves')).body.some((l: { id: string }) => l.id === req.body.id), true, 'HR sees it');
      assert.equal((await phone.del(`/staff/leave/${req.body.id}`, H)).status, 200);

      // Pay: needs the PIN again.
      await owner.post('/admin/hr/payroll/generate', { periodMonth: '2026-11' });
      assert.equal((await phone.get('/staff/pay')).status, 403);
      assert.equal((await phone.get('/staff/pay')).body.code, 'PAY_LOCKED');
      assert.equal((await phone.post('/staff/pay/unlock', { pin: '000000' }, H)).status, 400);
      assert.equal((await phone.post('/staff/pay/unlock', { pin: pa.pin }, H)).status, 200);
      const pay = await phone.get('/staff/pay');
      assert.equal(pay.status, 200, JSON.stringify(pay.body));
      assert.ok(!JSON.stringify(pay.body).includes('CM1234567890'));
      assert.ok(Array.isArray(pay.body.payslips));
      assert.equal((await other.get('/staff/pay')).status, 403, 'unlocking is per person');
      assert.equal((await phone.post('/staff/pay/lock', {}, H)).status, 200);
      assert.equal((await phone.get('/staff/pay')).status, 403);

      // Own PIN: wrong current refused, weak refused, change keeps this phone in and signs the others out.
      const cur = pa.pin;
      assert.equal((await phone.post('/staff/pin', { current: '000000', next: '482915' }, H)).status, 400);
      assert.equal((await phone.post('/staff/pin', { current: cur, next: '1234' }, H)).status, 400);
      const phone2 = new Client();
      assert.equal((await phone2.post('/staff/login', { employeeNumber: a.employeeNumber, pin: cur }, H)).status, 403, 'a second phone waits');
      assert.equal((await phone.post('/staff/pin', { current: cur, next: '482915' }, H)).status, 200);
      assert.equal((await phone.get('/staff/me')).status, 200, 'this phone stays signed in');
      assert.equal((await new Client().post('/staff/login', { employeeNumber: a.employeeNumber, pin: cur }, H)).status, 401, 'the old PIN is dead');
    } finally {
      for (const id of [a.id, b.id]) await owner.req('DELETE', `/admin/hr/staff/${id}/permanent`, { confirm: 'DELETE' });
    }
  });
});

describe('managers by PIN (ADR-100)', () => {
  test('a manager designation lets a PIN confirm and set up rounds, and nothing else; only a House session can grant it', async () => {
    const owner = await as('owner@reberonhotel.com');
    const tail = Date.now().toString(36).toUpperCase();
    const mk = async (first: string) => {
      const r = await owner.post('/admin/hr/staff', { firstName: first, lastName: `MGR${tail}`, phone: '+256700000030', departmentCode: 'HOUSEKEEPING', jobTitle: 'Supervisor', emergencyContactName: 'Kin', emergencyContactPhone: '+256700000031' });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      return r.body as { id: string; employeeNumber: string };
    };
    const a = await mk('Mara');
    const b = await mk('Nuru');
    const H = { 'x-reberon-client': 'staff' };
    try {
      const pa = (await owner.post(`/admin/rounds/access/${a.id}/pin`, {})).body as { pin: string };
      await owner.post(`/admin/rounds/access/${b.id}/pin`, {});
      const phone = new Client();
      const me = await phone.post('/staff/login', { employeeNumber: a.employeeNumber, pin: pa.pin }, H);
      assert.equal(me.status, 200, JSON.stringify(me.body));
      assert.equal(me.body.roundsRole, 'STAFF');
      assert.deepEqual(me.body.permissions, ['rounds:scan']);
      assert.equal((await phone.get('/admin/rounds/mine')).status, 200);
      assert.equal((await phone.get('/admin/rounds/today')).status, 403, 'staff cannot see the manager board');
      assert.equal((await phone.get('/admin/rounds/access')).status, 403);

      const access = (await owner.get('/admin/rounds/access')).body as { staff: { staffId: string; roundsRole: string }[] };
      assert.equal(access.staff.find((s) => s.staffId === a.id)!.roundsRole, 'STAFF');
      assert.equal((await owner.patch(`/admin/rounds/access/${a.id}/role`, { role: 'BOSS' })).status, 422);
      assert.equal((await owner.patch(`/admin/rounds/access/${a.id}/role`, { role: 'MANAGER' })).status, 200);

      const again = await phone.get('/staff/me');
      assert.equal(again.body.roundsRole, 'MANAGER');
      assert.ok(again.body.permissions.includes('rounds:confirm') && again.body.permissions.includes('rounds:manage'));
      for (const path of ['/admin/rounds/today', '/admin/rounds/waiting', '/admin/rounds/checkpoints', '/admin/rounds/access', '/admin/rounds/alert-prefs', '/admin/rounds/departments', '/admin/rounds/rooms']) {
        assert.equal((await phone.get(path)).status, 200, path);
      }
      const prefs = (await phone.get('/admin/rounds/alert-prefs')).body;
      assert.equal(typeof prefs.popup, 'boolean');
      assert.equal(typeof prefs.sound, 'boolean');
      // Still not the House.
      for (const path of ['/admin/hr/staff', '/admin/dashboard', '/admin/notification-rules', '/admin/auth/me']) assert.equal((await phone.get(path)).status, 401, path);
      // A PIN session cannot promote anyone.
      assert.equal((await phone.patch(`/admin/rounds/access/${b.id}/role`, { role: 'MANAGER' }, { 'x-reberon-client': 'admin' })).status, 403);
      // Alerts for Duty Rounds reach them: they are a recipient even without a House account.
      assert.equal((await owner.get('/admin/rounds/access')).body.staff.find((s: { staffId: string }) => s.staffId === a.id).roundsRole, 'MANAGER');

      assert.equal((await owner.patch(`/admin/rounds/access/${a.id}/role`, { role: 'STAFF' })).status, 200);
      assert.equal((await phone.get('/admin/rounds/today')).status, 403, 'back to scan only at once');
    } finally {
      for (const id of [a.id, b.id]) await owner.req('DELETE', `/admin/hr/staff/${id}/permanent`, { confirm: 'DELETE' });
    }
  });
});

describe('powerful checkpoints (ADR-101)', () => {
  test('photo rule, required note, rating, too-soon flag, automatic maintenance job, critical priority; seasonal and skipped dates', async () => {
    const owner = await as('owner@reberonhotel.com');
    const hk = await as('housekeeping@reberonhotel.com');
    const code = `P${Date.now().toString(36).toUpperCase()}`;
    const made = await owner.post('/admin/rounds/checkpoints', {
      name: 'TEST Lobby',
      code,
      kind: 'CHECKLIST',
      items: [{ id: 'tidy', label: 'How tidy', type: 'RATING', alertOn: ['1', '2'], hint: '5 = ready for a VIP' }],
      schedule: { mode: 'ANY' },
      options: { instructions: 'Look behind the sofa', photo: 'REQUIRED', priority: 'CRITICAL', minGapMin: 30, autoWorkOrder: true, noteRequired: true },
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const cp = made.body as { id: string; url: string; options: { photo: string; priority: string; instructions: string }; items: { hint?: string }[] };
    assert.equal(cp.options.photo, 'REQUIRED');
    assert.equal(cp.options.priority, 'CRITICAL');
    assert.equal(cp.items[0]!.hint, '5 = ready for a VIP');
    const token = cp.url.split('/r/')[1]!;
    const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
    const photo = `data:image/jpeg;base64,${Buffer.concat([jpeg, Buffer.alloc(400)]).toString('base64')}`;
    const base = { token, lat: 1.3972, lng: 34.4512, accuracyM: 12 };
    try {
      const at = await hk.get(`/admin/rounds/at?t=${encodeURIComponent(token)}`);
      assert.equal(at.body.checkpoint.options.instructions, 'Look behind the sofa');
      let r = await hk.post('/admin/rounds/scans', { ...base, scannedAt: new Date().toISOString(), photo, answers: [{ itemId: 'tidy', value: '4' }] });
      assert.equal(r.status, 400, 'a note is required');
      r = await hk.post('/admin/rounds/scans', { ...base, scannedAt: new Date().toISOString(), note: 'ok', answers: [{ itemId: 'tidy', value: '4' }] });
      assert.equal(r.status, 400, 'a photo is required');
      r = await hk.post('/admin/rounds/scans', { ...base, scannedAt: new Date().toISOString(), photo, note: 'ok', answers: [{ itemId: 'tidy', value: '7' }] });
      assert.equal(r.status, 400, 'a rating is 1 to 5');
      r = await hk.post('/admin/rounds/scans', { ...base, scannedAt: new Date().toISOString(), photo, note: 'ok', answers: [{ itemId: 'tidy', value: '4' }] });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.ok(!r.body.flags.includes('TOO_SOON'));
      r = await hk.post('/admin/rounds/scans', { ...base, scannedAt: new Date().toISOString(), photo, note: 'dusty', answers: [{ itemId: 'tidy', value: '2', reason: 'Dust on the tables' }] });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.ok(r.body.flags.includes('TOO_SOON'), 'a second visit within 30 minutes is flagged');
      assert.ok(r.body.workOrderId, 'a problem opens a maintenance job without asking');

      // Photo off: no photo, no NO_PHOTO flag.
      const off = await owner.patch(`/admin/rounds/checkpoints/${cp.id}`, { options: { photo: 'OFF' } });
      assert.equal(off.status, 200, JSON.stringify(off.body));
      r = await hk.post('/admin/rounds/scans', { ...base, scannedAt: new Date().toISOString(), answers: [{ itemId: 'tidy', value: '5' }] });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.ok(!r.body.flags.includes('NO_PHOTO'));
      assert.equal(r.body.hasPhoto, false);

      // Seasonal / skipped dates: no rounds due on a skipped date.
      const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
      const sch = await owner.patch(`/admin/rounds/checkpoints/${cp.id}`, { schedule: { mode: 'AT', times: ['00:01', '23:59'], days: [0, 1, 2, 3, 4, 5, 6], onTimeMin: 10, lateMin: 20, skipDates: [today] } });
      assert.equal(sch.status, 200, JSON.stringify(sch.body));
      assert.match(sch.body.scheduleText, /skips 1 date/);
      const list = (await owner.get('/admin/rounds/checkpoints')).body as { id: string; today: { due: number } }[];
      assert.equal(list.find((c) => c.id === cp.id)!.today.due, 0);
      const later = await owner.patch(`/admin/rounds/checkpoints/${cp.id}`, { schedule: { mode: 'AT', times: ['00:01'], days: [0, 1, 2, 3, 4, 5, 6], onTimeMin: 10, lateMin: 20, startDate: '2099-01-01' } });
      assert.equal(later.status, 200);
      assert.equal(((await owner.get('/admin/rounds/checkpoints')).body as { id: string; today: { due: number } }[]).find((c) => c.id === cp.id)!.today.due, 0, 'not due before its season');
    } finally {
      await owner.del(`/admin/rounds/checkpoints/${cp.id}`);
    }
  });
});

describe('areas and automatic codes (ADR-102)', () => {
  test('an area makes its code, starts checkpoint codes, renames its checkpoints, and cannot be deleted while used', async () => {
    const owner = await as('owner@reberonhotel.com');
    const hk = await as('housekeeping@reberonhotel.com');
    const tag = Date.now().toString(36).toUpperCase().slice(-4);
    const made: string[] = [];
    const a = await owner.post('/admin/rounds/areas', { name: `TEST Zeta wing ${tag}` });
    assert.equal(a.status, 201, JSON.stringify(a.body));
    assert.match(a.body.code, /^TZW/);
    try {
      assert.equal((await hk.post('/admin/rounds/areas', { name: 'Nope' })).status, 403);
      assert.equal((await owner.post('/admin/rounds/areas', { name: `test zeta wing ${tag}` })).status, 409, 'names are unique, any case');
      const c1 = await owner.post('/admin/rounds/checkpoints', { name: 'Gents toilet', kind: 'SCAN', areaId: a.body.id, schedule: { mode: 'ANY' } });
      assert.equal(c1.status, 201, JSON.stringify(c1.body));
      made.push(c1.body.id);
      assert.equal(c1.body.code, `${a.body.code}-GENTS-TOILET`);
      assert.equal(c1.body.zone, `TEST Zeta wing ${tag}`);
      assert.equal(c1.body.areaId, a.body.id);
      const c2 = await owner.post('/admin/rounds/checkpoints', { name: 'Gents toilet', kind: 'SCAN', areaId: a.body.id, schedule: { mode: 'ANY' } });
      made.push(c2.body.id);
      assert.equal(c2.body.code, `${a.body.code}-GENTS-TOILET-2`, 'kept unique');
      assert.equal((await owner.del(`/admin/rounds/areas/${a.body.id}`)).status, 409, 'used areas stay');
      const ren = await owner.patch(`/admin/rounds/areas/${a.body.id}`, { name: `TEST Eta wing ${tag}` });
      assert.equal(ren.status, 200, JSON.stringify(ren.body));
      assert.equal(ren.body.code, a.body.code, 'the code stays when renamed');
      assert.equal(ren.body.checkpoints, 2);
      const list = (await owner.get('/admin/rounds/checkpoints')).body as { id: string; zone: string; code: string }[];
      assert.equal(list.find((c) => c.id === c1.body.id)!.zone, `TEST Eta wing ${tag}`);
      assert.equal(list.find((c) => c.id === c1.body.id)!.code, c1.body.code, 'sticker codes never change by themselves');
      // A typed code still wins.
      const c3 = await owner.post('/admin/rounds/checkpoints', { name: 'Back door', code: `BD${tag}`, kind: 'SCAN', schedule: { mode: 'ANY' } });
      made.push(c3.body.id);
      assert.equal(c3.body.code, `BD${tag}`);
    } finally {
      for (const id of made) await owner.del(`/admin/rounds/checkpoints/${id}`);
      // Deleted checkpoints that had no scans are gone, so the area can go too.
      assert.equal((await owner.del(`/admin/rounds/areas/${a.body.id}`)).status, 200);
    }
  });
});

describe('stickers, plaques, thermal labels and plates (ADR-103)', () => {
  test('every design prints for the checkpoints asked, in colour or black; plates come as SVG; staff cannot print', async () => {
    const owner = await as('owner@reberonhotel.com');
    const hk = await as('housekeeping@reberonhotel.com');
    const cp = await owner.post('/admin/rounds/checkpoints', { name: 'TEST Plate point', kind: 'SCAN', schedule: { mode: 'ANY' } });
    assert.equal(cp.status, 201, JSON.stringify(cp.body));
    try {
      for (const q of ['design=SHEET', 'design=SHEET&color=0', 'design=PAGE', 'design=PLAQUE&size=A6&paper=A4', 'design=PLAQUE&size=A5&paper=EXACT&color=0', 'design=THERMAL&width=58', 'design=THERMAL&width=80', 'design=ENGRAVE', 'layout=PAGE']) {
        const r = await owner.get(`/admin/rounds/stickers?ids=${cp.body.id}&${q}`);
        assert.equal(r.status, 200, q);
        const html = String(r.body);
        assert.match(html, /class="sheet"/, q);
        assert.ok(html.includes(cp.body.code), q);
        assert.ok(!/style="/.test(html.replace(/<svg[\s\S]*?<\/svg>/g, '')), `${q}: no inline styles (blocked by the page policy)`);
      }
      const bw = String((await owner.get(`/admin/rounds/stickers?ids=${cp.body.id}&design=SHEET&color=0`)).body);
      assert.ok(!bw.includes('#D76E1B') && !bw.includes('fill="#1A1E43"'), 'black only has no brand colours');
      const svg = await owner.get(`/admin/rounds/stickers.svg?ids=${cp.body.id}`);
      assert.equal(svg.status, 200);
      assert.match(String(svg.body), /^<\?xml[\s\S]*<svg[\s\S]*stroke="#FF0000"/);
      assert.equal((await hk.get(`/admin/rounds/stickers?ids=${cp.body.id}&design=PLAQUE`)).status, 403);
      assert.equal((await owner.get(`/admin/rounds/stickers?ids=00000000-0000-0000-0000-000000000000&design=PLAQUE`)).status, 404);
    } finally {
      await owner.del(`/admin/rounds/checkpoints/${cp.body.id}`);
    }
  });
});

describe('videos in the Media library and the gallery (ADR-092)', () => {
  test('resumable upload in pieces, converted to MP4 with poster and preview, shown in the gallery; wrong files refused', async () => {
    const owner = await as('owner@reberonhotel.com');
    const sup = await owner.get('/admin/media/video-support');
    assert.equal(sup.status, 200);
    assert.equal(sup.body.maxBytes, 500 * 1024 * 1024);
    // Not a video / too big: refused before anything is sent.
    assert.equal((await owner.post('/admin/media/uploads', { name: 'x.png', type: 'image/png', bytes: 1000 })).status, 400);
    if (!sup.body.available) {
      // No ffmpeg on this machine: the House says so instead of accepting a file it can't convert.
      const r = await owner.post('/admin/media/uploads', { name: 'clip.mp4', type: 'video/mp4', bytes: 1000 });
      assert.equal(r.status, 400);
      assert.match(r.body.detail, /ffmpeg/);
      return;
    }
    assert.equal((await owner.post('/admin/media/uploads', { name: 'big.mp4', type: 'video/mp4', bytes: 600 * 1024 * 1024 })).status, 400);

    // A 3-second test film with sound, made here.
    const { execFileSync } = await import('node:child_process');
    const { mkdtempSync, readFileSync, rmSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(join(tmpdir(), 'rb-video-'));
    const file = join(dir, 'clip.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=1280x720:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]);
    const bytes = readFileSync(file);
    rmSync(dir, { recursive: true, force: true });

    const start = await owner.post('/admin/media/uploads', { name: 'TEST clip.mp4', type: 'video/mp4', bytes: bytes.length, alt: 'TEST film' });
    assert.equal(start.status, 201, JSON.stringify(start.body));
    const { uploadId, chunks } = start.body as { uploadId: string; chunks: number; chunkBytes: number };
    assert.equal(chunks, 1);
    // Completing too early names what is missing.
    assert.equal((await owner.post(`/admin/media/uploads/${uploadId}/complete`)).status, 400);
    const put = async (body: Buffer) => {
      const fd = new FormData();
      fd.append('chunk', new Blob([body]), '0');
      const res = await fetch(`${API}/v1/admin/media/uploads/${uploadId}/0`, {
        method: 'PUT',
        headers: { 'x-forwarded-for': RUN_IP, 'x-reberon-client': 'admin', cookie: [...owner.cookies].map(([k, v]) => `${k}=${v}`).join('; ') },
        body: fd,
      });
      return res.status;
    };
    assert.equal(await put(bytes.subarray(0, 100)), 400, 'a short piece is refused, to be sent again');
    assert.equal(await put(bytes), 200);
    const status = await owner.get(`/admin/media/uploads/${uploadId}`);
    assert.deepEqual(status.body.received, [0]);
    // Another person can't finish someone else's upload.
    const manager = await as('manager@reberonhotel.com');
    assert.ok([400, 403].includes((await manager.post(`/admin/media/uploads/${uploadId}/complete`)).status));
    const done = await owner.post(`/admin/media/uploads/${uploadId}/complete`);
    assert.equal(done.status, 201, JSON.stringify(done.body));
    assert.equal(done.body.kind, 'VIDEO');
    const id = done.body.id as string;
    let galleryItem: string | null = null;
    try {
      let m = done.body;
      for (let i = 0; i < 90 && m.status === 'PROCESSING'; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        m = (await owner.get(`/admin/media/${id}`)).body;
      }
      assert.equal(m.status, 'READY', JSON.stringify(m));
      assert.equal(m.width, 1280);
      assert.ok(Math.abs(m.durationMs - 3000) < 300);
      assert.equal(m.video.hasAudio, true);
      assert.deepEqual(m.video.sources.map((x: { width: number; height: number }) => `${x.width}x${x.height}`), ['1280x720']);
      assert.ok(m.video.preview);
      assert.ok(m.lqip?.startsWith('data:image/webp'));
      // The file plays from any point (range requests) — what phones do.
      const src = new URL(m.video.sources[0].src);
      const ranged = await fetch(`${API}/media${src.pathname.replace(/^.*\/media/, '')}`, { headers: { range: 'bytes=0-99' } });
      assert.equal(ranged.status, 206);
      assert.equal(ranged.headers.get('content-type'), 'video/mp4');

      // Into the gallery, and on the public page with its player sources.
      const add = await owner.post('/admin/gallery/items', { mediaIds: [id] });
      assert.equal(add.body.added, 1, JSON.stringify(add.body));
      const pub = (await new Client().get('/public/gallery')).body as { items: { id: string; media: { id: string; video?: { sources: unknown[] } } }[] };
      const shown = pub.items.find((x) => x.media.id === id);
      assert.ok(shown?.media.video?.sources.length, 'the gallery serves the video');
      galleryItem = shown!.id;

      // Another frame as the poster: the address changes so caches show it.
      const poster = await owner.post(`/admin/media/${id}/poster`, { atMs: 2000 });
      assert.equal(poster.status, 201, JSON.stringify(poster.body));
      assert.match(poster.body.url, /\?v=\w+$/);
    } finally {
      if (galleryItem) await owner.del(`/admin/gallery/items/${galleryItem}`);
      await owner.del(`/admin/media/${id}`);
    }
  });
});

describe('booking price calendar (ADR-058)', () => {
  test('one entry per night, never in the past, bounded, filterable by room and party', async () => {
    const c = new Client();
    const r = await c.get('/public/calendar/prices?from=2020-01-01&days=10&currency=UGX');
    assert.equal(r.status, 200);
    assert.equal(r.body.nights.length, 10);
    const today = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
    assert.equal(r.body.nights[0].date, today, 'a past start is moved to today (Kampala)');
    for (const n of r.body.nights) {
      assert.ok(n.fromMinor === null || /^\d+$/.test(n.fromMinor));
      assert.ok(Number.isInteger(n.free) && n.free >= 0);
      if (n.fromMinor === null) assert.equal(n.free, 0, 'free rooms always come with a price');
    }
    assert.equal((await c.get('/public/calendar/prices?from=2026-12-01&days=500')).status, 422);
    // A party no room sleeps in one room: nothing to show.
    const big = await c.get(`/public/calendar/prices?from=${today}&days=3&adults=12&children=8`);
    assert.equal(big.status, 200);
    assert.ok(big.body.nights.every((n: { fromMinor: string | null }) => n.fromMinor === null));
    // One room type only.
    const rooms = (await c.get('/public/room-types')).body as { slug: string }[];
    const one = await c.get(`/public/calendar/prices?from=${today}&days=3&room=${rooms[0]!.slug}`);
    assert.equal(one.status, 200);
    assert.equal(one.body.nights.length, 3);
  });
});

describe('POS: a bill is served by whoever is signed in (ADR-062)', () => {
  test('no selling in someone else’s name; handover only of your own bills, to a real colleague', async () => {
    const bar = await as('bar@reberonhotel.com');
    const owner = await as('owner@reberonhotel.com');
    const kitchen = await as('kitchen@reberonhotel.com');
    const meBar = (await bar.get('/admin/auth/me')).body;
    const meKitchen = (await kitchen.get('/admin/auth/me')).body;
    const outlets = (await bar.get('/admin/pos/outlets')).body as { id: string; categories: { items: { id: string; isAvailable: boolean }[] }[] }[];
    const outlet = outlets.find((o) => o.categories.some((c) => c.items.some((i) => i.isAvailable)))!;
    const item = outlet.categories.flatMap((c) => c.items).find((i) => i.isAvailable)!;
    const made: string[] = [];
    const open = async (c: Client, extra: Record<string, unknown> = {}) => {
      const r = await c.post('/admin/pos/orders', { outletId: outlet.id, tableOrRoom: 'TEST served-by', paymentMethod: 'CASH', currency: 'UGX', items: [{ itemId: item.id, quantity: 1 }], ...extra });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      made.push(r.body.id);
      return r.body;
    };
    try {
      // Claiming to be the chef changes nothing: the bill is the bar attendant's.
      const mine = await open(bar, { servedByName: 'Chef Isaac Mangusho' });
      assert.equal(mine.servedByName, meBar.name);
      assert.equal(mine.servedById, meBar.id);
      // Editing can't move it either.
      const edited = await bar.patch(`/admin/pos/orders/${mine.id}`, { servedByName: 'Someone Else', servedById: meKitchen.id, items: [{ itemId: item.id, quantity: 2 }] });
      assert.equal(edited.status, 200, JSON.stringify(edited.body));
      assert.equal(edited.body.servedByName, meBar.name);
      // Someone else's bill: the bar attendant can't hand it over.
      const ownersBill = await open(owner);
      assert.equal((await bar.post('/admin/pos/orders/handover-shift', { orderIds: [ownersBill.id], toStaffId: meKitchen.id })).status, 403);
      // Not to someone who can't use the POS, and never to a typed name.
      const hk = (await (await as('housekeeping@reberonhotel.com')).get('/admin/auth/me')).body;
      assert.equal((await bar.post('/admin/pos/orders/handover-shift', { orderIds: [mine.id], toStaffId: hk.id })).status, 400);
      assert.equal((await bar.post('/admin/pos/orders/handover-shift', { orderIds: [mine.id], toStaffName: 'Made Up Person' })).status, 422);
      // Their own bill, to the kitchen account: the name is the account's.
      const h = await bar.post('/admin/pos/orders/handover-shift', { orderIds: [mine.id], toStaffId: meKitchen.id, toStaffName: 'ignored' });
      assert.equal(h.status, 200, JSON.stringify(h.body));
      assert.deepEqual(h.body, { transferredCount: 1, toStaffName: meKitchen.name });
      const moved = ((await owner.get('/admin/pos/orders')).body as { id: string; servedByName: string; servedById: string }[]).find((o) => o.id === mine.id)!;
      assert.equal(moved.servedById, meKitchen.id);
      // A manager may move anyone's.
      assert.equal((await owner.post('/admin/pos/orders/handover-shift', { orderIds: [mine.id], toStaffId: meBar.id })).status, 200);
    } finally {
      for (const id of made) await owner.patch(`/admin/pos/orders/${id}/status`, { status: 'CANCELLED' });
    }
  });
});

describe('the hotel’s computers, managed from the House (ADR-063)', () => {
  test('enrol, check in as the device, managed settings, commands and answers, walls', async () => {
    const bar = await as('bar@reberonhotel.com');
    const owner = await as('owner@reberonhotel.com');
    const deviceId = crypto.randomUUID();
    // Only The House Desktop enrols, and any signed-in person can.
    assert.equal((await bar.post('/admin/computers/enroll', { deviceId, name: 'TEST Bar Till' })).status, 403);
    const en = await bar.post('/admin/computers/enroll', { deviceId, name: 'TEST Bar Till', platform: 'windows', version: '1.0.8' }, { 'x-reberon-client': 'desktop' });
    assert.equal(en.status, 200, JSON.stringify(en.body));
    const token = en.body.token as string;
    const checkin = (body: Record<string, unknown> = {}, t = token) =>
      fetch(`${API}/v1/device/checkin`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-reberon-client': 'desktop', 'x-reberon-device-id': deviceId, authorization: `Device ${t}`, 'x-forwarded-for': RUN_IP },
        body: JSON.stringify({ name: 'TEST Bar Till', version: '1.0.8', platform: 'windows', localIps: ['192.168.1.21'], state: { signedIn: null, kiosk: false, systemPrinters: ['XP-80C'] }, ...body }),
      }).then(async (r) => ({ status: r.status, body: await r.json() }));
    try {
      assert.equal((await checkin({}, 'wrong-token')).status, 401);
      let r = await checkin();
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.deepEqual(r.body.commands, []);
      // Cashiers can't see or manage the hotel's computers.
      assert.equal((await bar.get('/admin/computers')).status, 403);
      assert.equal((await bar.patch(`/admin/computers/${deviceId}`, { managed: { kiosk: true } })).status, 403);
      const listed = (await owner.get('/admin/computers')).body.find((d: { id: string }) => d.id === deviceId);
      assert.ok(listed?.online, 'the device shows online');
      assert.deepEqual(listed.state.systemPrinters, ['XP-80C']);
      // A manager sets its printers and till mode; a bad printer is refused.
      assert.equal((await owner.patch(`/admin/computers/${deviceId}`, { managed: { printers: { printers: [{ id: 'p1', name: '', target: { kind: 'network', host: '192.168.1.50' } }] } } })).status, 422);
      const managed = { till: { outlet: 'MAIN_BAR', screen: 'till' }, printers: { printers: [{ id: 'p1', name: 'Bar printer', target: { kind: 'network', host: '192.168.1.50', port: 9100 }, paper: 'mm80', receipts: true, drawer: true }] } };
      const set = await owner.patch(`/admin/computers/${deviceId}`, { managed });
      assert.equal(set.status, 200, JSON.stringify(set.body));
      assert.equal(set.body.managedVersion, 1);
      assert.equal(set.body.managed.printers.printers[0].ticketCopies, 1, 'defaults filled in');
      // Commands are queued, handed over once, and answered.
      assert.equal((await owner.post(`/admin/computers/${deviceId}/commands`, { kind: 'scan_printers' })).status, 201);
      assert.equal((await owner.post(`/admin/computers/${deviceId}/commands`, { kind: 'reboot' })).status, 422);
      r = await checkin();
      assert.equal(r.body.managedVersion, 1);
      assert.equal(r.body.managed.till.outlet, 'MAIN_BAR');
      assert.equal(r.body.commands.length, 1);
      assert.equal(r.body.next, 5, 'sooner while a manager is waiting');
      const cmdId = r.body.commands[0].id;
      assert.deepEqual((await checkin()).body.commands, [], 'a command is handed over once');
      r = await checkin({ appliedVersion: 1, results: [{ id: cmdId, ok: true, result: [{ host: '192.168.1.50', port: 9100, model: 'XP-80C' }] }] });
      assert.equal(r.status, 200);
      const after = (await owner.get(`/admin/computers/${deviceId}`)).body;
      assert.equal(after.appliedVersion, 1);
      assert.equal(after.discovered[0].model, 'XP-80C');
      assert.equal(after.commands[0].status, 'DONE');
      // Removed: it can no longer check in, nor enrol again until let back in.
      assert.equal((await owner.del(`/admin/computers/${deviceId}`)).status, 200);
      assert.equal((await checkin()).status, 401);
      assert.equal((await bar.post('/admin/computers/enroll', { deviceId, name: 'TEST Bar Till' }, { 'x-reberon-client': 'desktop' })).status, 403);
    } finally {
      // (removed devices stay listed, as a record; the test one is cleaned up by name in local runs)
    }
  });
});

describe('the guest menu and its QR codes (ADR-106)', () => {
  test('public read, editing by kitchen and bar only, price columns checked, codes counted when scanned', async () => {
    const pub = new Client();
    let r = await pub.get('/public/guest-menu');
    assert.equal(r.status, 200);
    assert.ok(r.body.menus.length >= 1, 'the printed menu is loaded');
    assert.ok(r.body.settings.welcomeTitle);
    assert.equal(r.body.settings.announcementUntil, undefined, 'the House’s dates stay in the House');

    const desk = await as('desk@reberonhotel.com');
    assert.equal((await desk.get('/admin/guest-menu')).status, 403, 'the front desk cannot edit the menu');
    const kitchen = await as('kitchen@reberonhotel.com');
    assert.equal((await kitchen.get('/admin/guest-menu')).status, 200, 'the kitchen can');

    const owner = await as('owner@reberonhotel.com');
    let menuId: string | null = null;
    let qrId: string | null = null;
    try {
      r = await owner.post('/admin/guest-menu/menus', { name: 'TEST Specials', icon: 'sparkles' });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      menuId = r.body.id;
      const slug = r.body.slug;
      r = await owner.post('/admin/guest-menu/sections', { menuId, title: 'TEST Wines', priceLabels: ['Bottle', 'Glass'] });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      const sectionId = r.body.id;
      // One price per column: too many is refused.
      r = await owner.post('/admin/guest-menu/items', { sectionId, name: 'TEST Merlot', prices: ['90000', '20000', '5000'] });
      assert.equal(r.status, 400, 'more prices than columns');
      r = await owner.post('/admin/guest-menu/items', { sectionId, name: 'TEST Merlot', size: '750ml', prices: ['90000', null], tags: ['NEW'] });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      const itemId = r.body.id;
      r = await owner.post(`/admin/guest-menu/items/${itemId}/duplicate`);
      assert.equal(r.status, 201);
      assert.equal(r.body.isHidden, true, 'a copy starts hidden');

      // Guests see it (the cache is cleared on every change), without the hidden copy.
      let shown = (await pub.get('/public/guest-menu')).body.menus.find((m: { slug: string }) => m.slug === slug);
      assert.ok(shown, 'the new menu is on show');
      assert.deepEqual(shown.sections[0].items.map((i: { name: string }) => i.name), ['TEST Merlot']);
      assert.deepEqual(shown.sections[0].items[0].prices, ['90000', null]);
      assert.equal((await owner.patch(`/admin/guest-menu/items/${itemId}`, { isAvailable: false })).status, 200);
      shown = (await pub.get('/public/guest-menu')).body.menus.find((m: { slug: string }) => m.slug === slug);
      assert.equal(shown.sections[0].items[0].isAvailable, false, 'sold out shows as such');
      assert.equal((await owner.patch(`/admin/guest-menu/menus/${menuId}`, { isActive: false })).status, 200);
      shown = (await pub.get('/public/guest-menu')).body.menus.find((m: { slug: string }) => m.slug === slug);
      assert.equal(shown, undefined, 'a hidden menu is off the guest menu');

      // A QR code, counted when scanned; unknown codes still open the menu.
      r = await owner.post('/admin/guest-menu/qr', { label: 'TEST Table 99', placement: 'TABLE', menuSlug: slug });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      qrId = r.body.id;
      const code = r.body.code;
      assert.match(code, /^[a-z2-9]{6}$/);
      assert.ok(r.body.url.endsWith(`/q/${code}`));
      r = await pub.post(`/public/guest-menu/scan/${code}`);
      assert.equal(r.status, 200);
      assert.equal(r.body.label, 'TEST Table 99');
      assert.equal(r.body.menuSlug, slug);
      assert.ok(!(await pub.post('/public/guest-menu/scan/nope99')).body, 'unknown code: no label');
      const after = (await owner.get('/admin/guest-menu/qr')).body.find((q: { id: string }) => q.id === qrId);
      assert.equal(after.scans, 1);
      assert.ok(after.lastScannedAt);

      // Settings are checked.
      const s = (await owner.get('/admin/guest-menu')).body.settings;
      assert.equal((await owner.patch('/admin/guest-menu/settings', { ...s, fixedTheme: 'disco' })).status, 422);
      assert.equal((await kitchen.patch('/admin/guest-menu/settings', s)).status, 200);
    } finally {
      if (qrId) await owner.del(`/admin/guest-menu/qr/${qrId}`);
      if (menuId) await owner.del(`/admin/guest-menu/menus/${menuId}`);
    }
  });
});

describe('reservations for a special day (ADR-113)', () => {
  test('book, edit, find, pay by mobile money, arrive; a number alone opens nothing; the last places go once', async () => {
    const pub = new Client();
    const owner = await as('owner@reberonhotel.com');
    const desk = await as('desk@reberonhotel.com');
    const kitchen = await as('kitchen@reberonhotel.com');
    const housekeeping = await as('housekeeping@reberonhotel.com');
    const uuid = () => crypto.randomUUID();
    const plus = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
    const slug = `test-day-${Date.now().toString(36)}`;
    const config = {
      theme: 'newyear', prefix: 'TST', maxParty: 10, useMenu: true,
      days: [
        { id: 'eve', label: 'TEST Eve', date: plus(5), time: 'From 7 pm', capacity: 12, walkIns: 30, isOpen: true },
        { id: 'day', label: 'TEST Day', date: plus(6), capacity: null, isOpen: true },
      ],
      options: [{ id: 'buffet', name: 'TEST Buffet', priceMinor: '50000', per: 'PERSON', isAvailable: true }],
      deposit: { kind: 'PERCENT', value: 50 },
      payTo: [{ network: 'MTN', number: '0700 000 000', name: 'TEST' }],
    };
    const input = { name: 'TEST Special Day', slug, isOpen: false, config };

    // Who may do what
    assert.equal((await pub.get('/admin/occasions')).status, 401);
    assert.equal((await housekeeping.get('/admin/occasions')).status, 403);
    assert.equal((await desk.post('/admin/occasions', input)).status, 403, 'the desk does not set days up');
    let r = await owner.post('/admin/occasions', input);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const id = r.body.id as string;
    const preview = new URL(r.body.previewUrl).searchParams.get('preview');

    // Closed: hidden from guests, except through the House's preview link, which cannot book
    assert.equal((await pub.get(`/public/occasions/${slug}`)).status, 404);
    r = await pub.get(`/public/occasions/${slug}?preview=${preview}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.isOpen, false);
    const guest = { dayId: 'eve', partySize: 4, name: 'TEST Guest', phone: '0772 000 111', picks: [{ kind: 'OPTION', id: 'buffet', qty: 4 }] };
    assert.equal((await pub.post(`/public/occasions/${slug}/reserve`, { ...guest, requestId: uuid() })).status, 400, 'closed');
    assert.equal((await owner.patch(`/admin/occasions/${id}`, { ...input, isOpen: true })).status, 200);
    r = await pub.get(`/public/occasions/${slug}`);
    assert.equal(r.body.isOpen, true);
    assert.equal(r.body.config.days[0].left, 12);
    assert.equal(r.body.config.days[0].walkIns, undefined, 'planning numbers stay in the House');
    assert.equal(r.body.config.days[0].capacity, undefined);

    // Reserve: prices come from the hotel, and a second tap returns the same reservation
    const menu = (await pub.get('/public/guest-menu')).body.menus as { sections: { items: { id: string; prices: (string | null)[]; isAvailable: boolean }[] }[] }[];
    const dish = menu.flatMap((m) => m.sections.flatMap((s) => s.items)).find((i) => i.isAvailable && i.prices[0])!;
    const requestId = uuid();
    const body = { ...guest, requestId, picks: [...guest.picks, { kind: 'MENU', id: dish.id, qty: 2, unitMinor: '1' }] };
    r = await pub.post(`/public/occasions/${slug}/reserve`, body);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const mine = r.body;
    assert.match(mine.number, /^TST-\d{5}$/);
    const total = 200_000n + BigInt(dish.prices[0]!) * 2n;
    assert.equal(mine.totalMinor, total.toString());
    assert.equal(mine.depositMinor, ((total + 1n) / 2n).toString());
    assert.equal(mine.status, 'PENDING');
    assert.equal((await pub.post(`/public/occasions/${slug}/reserve`, body)).body.number, mine.number, 'a double tap books once');
    assert.equal((await pub.post(`/public/occasions/${slug}/reserve`, { ...guest, requestId: uuid(), partySize: 11 })).status, 400, 'over the party limit');
    assert.equal((await pub.post(`/public/occasions/${slug}/reserve`, { ...guest, requestId: uuid(), picks: [{ kind: 'OPTION', id: 'nope', qty: 1 }] })).status, 400);

    // Eight places left: of three parties of four at once, two fit
    const rush = await Promise.all([1, 2, 3].map((n) => pub.post(`/public/occasions/${slug}/reserve`, { dayId: 'eve', partySize: 4, name: `TEST Rush ${n}`, phone: `077200022${n}`, requestId: uuid(), picks: [] })));
    assert.deepEqual(rush.map((x) => x.status).sort(), [201, 201, 400]);

    // The number alone, or with another phone, opens nothing; the private link does
    assert.equal((await pub.post('/public/occasions/open', { token: mine.number })).status, 404);
    assert.equal((await pub.post('/public/occasions/open', { token: `${mine.number}.${'a'.repeat(22)}` })).status, 404);
    const wrong = await pub.post('/public/occasions/find', { number: mine.number, phone: '0772999999' });
    const unknown = await pub.post('/public/occasions/find', { number: 'TST-00000', phone: '0772000111' });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.detail, unknown.body.detail, 'the answer does not say which numbers exist');
    r = await pub.post('/public/occasions/find', { number: mine.number.replace('-', ' ').toLowerCase(), phone: '+256772000111' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.mine.token, mine.token);

    // The guest changes their mind; the phone that proves who they are stays
    r = await pub.post('/public/occasions/change', { ...guest, token: mine.token, partySize: 3, phone: '0779999999', picks: [{ kind: 'OPTION', id: 'buffet', qty: 3 }] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.totalMinor, '150000');
    assert.equal(r.body.phone, '+256772000111');

    // "I have paid" counts only when staff have seen the money, and one transaction counts once
    r = await pub.post('/public/occasions/claim', { token: mine.token, amountMinor: '75000', reference: 'tst 123 456' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.paidMinor, '0');
    assert.equal(r.body.status, 'PENDING');
    assert.equal((await owner.get(`/admin/occasions/${id}`)).body.toCheck, 1);
    let rows = (await desk.get(`/admin/occasions/${id}/reservations`)).body as { id: string; number: string; payments: { id: string }[] }[];
    const row = rows.find((x) => x.number === mine.number)!;
    assert.equal((await kitchen.post(`/admin/occasions/payments/${row.payments[0]!.id}/confirm`)).status, 403, 'the kitchen does not confirm money');
    r = await desk.post(`/admin/occasions/reservations/${row.id}/payments`, { method: 'MOBILE_MONEY', amountMinor: '75000', reference: 'TST123456' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.payments.length, 1, 'the guest’s claim was confirmed, not counted twice');
    assert.equal(r.body.paidMinor, '75000');
    assert.equal(r.body.status, 'CONFIRMED');
    const other = rows.find((x) => x.number !== mine.number)!;
    r = await desk.post(`/admin/occasions/reservations/${other.id}/payments`, { method: 'MOBILE_MONEY', amountMinor: '75000', reference: 'tst123456' });
    assert.equal(r.status, 409, 'the same transaction on another reservation');

    // The plan for the kitchen: reserved, walk-ins, and what to prepare
    const plan = (await kitchen.get(`/admin/occasions/${id}`)).body.plan[0];
    assert.equal(plan.reserved, 11);
    assert.equal(plan.planFor, 41);
    assert.equal(plan.items.find((i: { name: string }) => i.name === 'TEST Buffet').qty, 3);

    // At the door
    r = await desk.post(`/admin/occasions/reservations/${row.id}/status`, { status: 'ARRIVED', arrivedGuests: 5 });
    assert.equal(r.body.status, 'ARRIVED');
    assert.equal(r.body.arrivedGuests, 5);
    assert.equal((await pub.post('/public/occasions/change', { ...guest, token: mine.token })).status, 400, 'no changes after arriving');
    assert.equal((await pub.post('/public/occasions/cancel', { token: mine.token })).status, 400);

    // Taking a payment back needs the refund permission and a reason
    const pid = r.body.payments[0].id;
    r = await owner.post(`/admin/occasions/payments/${pid}/void`, { reason: 'TEST wrong reservation' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.paidMinor, '0');

    // A day with reservations cannot be removed, nor the occasion deleted
    assert.equal((await owner.patch(`/admin/occasions/${id}`, { ...input, config: { ...config, days: [config.days[1]] } })).status, 409);
    assert.equal((await owner.del(`/admin/occasions/${id}`)).status, 409);
    rows = (await owner.get(`/admin/occasions/${id}/reservations`)).body;
    for (const x of rows) await owner.post(`/admin/occasions/reservations/${x.id}/status`, { status: 'CANCELLED', reason: 'TEST over' });
    assert.equal((await owner.patch(`/admin/occasions/${id}`, input)).status, 200, 'closed again');
  });

  test('reads mobile money messages', () => {
    const a = readMoneyMessage('You have received UGX 150,000 from JANE DOE, 256772000111. Reason: NY48213. Transaction ID: 27845120934. New balance UGX 900,000');
    assert.deepEqual(a, { amountMinor: '150000', reference: '27845120934', number: 'NY-48213' });
    assert.deepEqual(readMoneyMessage('hello'), { amountMinor: null, reference: null, number: null });
  });
});

describe('the public concierge shows a booking only to whoever proves it (ADR-108)', () => {
  test('a name opens nothing; code plus the booking phone or email opens that booking only', async () => {
    const owner = await as('owner@reberonhotel.com');
    const list = (await owner.get('/admin/reservations')).body.data as { code: string; guest: { name: string; phone: string | null } }[];
    const r = list.find((x) => x.guest.phone && x.guest.phone.replace(/\D/g, '').length >= 9 && !x.guest.phone.endsWith('760512691'));
    assert.ok(r, 'a seeded booking with a phone');
    const pub = new Client();
    const sid = (n: string) => `cs_test_${n}_${Date.now().toString(36)}_padpad`;
    const empty = (d: { reservations: unknown[]; documents: unknown[]; recentActivities: unknown[]; identity: { isVerified?: boolean } }) =>
      d.reservations.length === 0 && d.documents.length === 0 && d.recentActivities.length === 0 && !d.identity.isVerified;
    const firstName = r.guest.name.split(' ')[0]!;

    // A name, or part of one, opens nothing
    let res = await pub.post('/public/concierge/identify', { sessionId: sid('a'), guestName: firstName.slice(0, 4) });
    assert.equal(res.status, 200);
    assert.ok(empty(res.body), 'part of a name returns no booking, receipt or activity');
    res = await pub.post('/public/concierge/identify', { sessionId: sid('b'), guestName: r.guest.name, phone: r.guest.phone });
    assert.ok(empty(res.body), 'name and phone without the code open nothing');
    res = await pub.post('/public/concierge/identify', { sessionId: sid('c'), guestName: 'x', bookingCode: r.code, phone: '0700000001' });
    assert.ok(empty(res.body), 'the code with the wrong phone opens nothing');

    // The code alone in chat gets the privacy answer, no card, no stay link
    res = await pub.post('/public/concierge/chat', { sessionId: sid('d'), message: `check my booking ${r.code}` });
    assert.equal(res.status, 200);
    assert.ok(!res.body.cards?.length, 'no card for a bare code');
    assert.ok(!JSON.stringify(res.body).includes('/stay?code='), 'no stay link');

    // Code plus the phone on the booking opens it, and only it
    const digits = r.guest.phone!.replace(/\D/g, '');
    const local = `0${digits.slice(-9)}`;
    const s = sid('e');
    res = await pub.post('/public/concierge/identify', { sessionId: s, guestName: 'Someone Else', bookingCode: r.code.toLowerCase(), phone: local });
    assert.equal(res.body.identity.isVerified, true);
    assert.deepEqual(res.body.reservations.map((x: { code: string }) => x.code), [r.code]);
    res = await pub.post('/public/concierge/chat', { sessionId: s, message: 'my booking' });
    assert.equal(res.body.cards?.[0]?.code, r.code, 'the verified session can open its booking');

    // The concierge never rewrites the guest's contact
    const after = (await owner.get('/admin/reservations')).body.data.find((x: { code: string }) => x.code === r.code);
    assert.equal(after.guest.name, r.guest.name, 'contact name untouched');

    // The old lookups are gone, and a document needs its check code
    assert.equal((await pub.get(`/public/concierge/dossier/${s}?name=${encodeURIComponent(firstName)}`)).status, 404);
    assert.equal((await pub.get(`/public/concierge/session/${s}`)).status, 404);
    res = await pub.post('/public/concierge/chat', { sessionId: sid('f'), message: 'verify RCT-2026-00001' });
    assert.ok(!res.body.cards?.length, 'no document card without the check code');
  });
});

describe('the bar has its own order line (ADR-110)', () => {
  test('paid or not, a bar order waits until somebody serves it; handed over at the till skips the line', async () => {
    const owner = await as('owner@reberonhotel.com');
    type Outlet = { id: string; type: string; categories: { id: string; items: { id: string; priceMinorUGX: string; isAvailable: boolean }[] }[] };
    const outlets = (await owner.get('/admin/pos/outlets')).body as Outlet[];
    const make = async (type: string) => {
      const o = outlets.find((x) => x.type === type)!;
      const key = `TEST-BOT-${type}-${Date.now().toString(36)}`.toUpperCase();
      const item = await owner.post('/admin/pos/items', { categoryId: o.categories[0]!.id, sku: key, name: key, priceMinorUGX: '5000' });
      assert.equal(item.status, 201, JSON.stringify(item.body));
      return { outletId: o.id, itemId: item.body.id as string };
    };
    const [bar, kitchen, gym] = [await make('BAR'), await make('KITCHEN'), await make('HEALTH_CLUB')];
    type Order = { id: string; status: string; isSettled: boolean; tickets: { id: string; outletId: string; status: string; startedByName: string | null }[] };
    const sell = async (outletId: string, itemIds: string[], extra: Record<string, unknown>) => {
      const r = await owner.post('/admin/pos/orders', { outletId, paymentMethod: 'CASH', currency: 'UGX', items: itemIds.map((itemId) => ({ itemId, quantity: 1 })), ...extra });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      return r.body as Order;
    };
    const at = (o: Order, outletId: string) => o.tickets.find((t) => t.outletId === outletId)?.status;

    // Paid at once, whole or split: still in the line.
    const paid = await sell(bar.outletId, [bar.itemId], { settleNow: true });
    assert.equal(paid.isSettled, true);
    assert.equal(at(paid, bar.outletId), 'PENDING', 'a paid drink is not a served drink');
    const split = await sell(bar.outletId, [bar.itemId], { settleNow: true, split: [{ method: 'CASH', amountMinor: '2000' }, { method: 'MOBILE_MONEY', amountMinor: '3000' }] });
    assert.equal(split.isSettled, true);
    assert.equal(at(split, bar.outletId), 'PENDING', 'a split payment keeps it in line too');

    // A tab paid before the drinks came.
    const tab = await sell(bar.outletId, [bar.itemId], { settleNow: false });
    const settled = await owner.post(`/admin/pos/orders/${tab.id}/settle`, { paymentMethod: 'CASH' });
    assert.ok([200, 201].includes(settled.status), JSON.stringify(settled.body));
    assert.equal(at(settled.body, bar.outletId), 'PENDING', 'paying the tab does not drop the order');

    // Handed over at the till: no line for the bar, but the kitchen still cooks.
    const given = await sell(bar.outletId, [bar.itemId, kitchen.itemId], { settleNow: true, status: 'COMPLETED' });
    assert.equal(at(given, bar.outletId), 'COMPLETED');
    assert.equal(at(given, kitchen.outletId), 'PENDING');

    // No line where nothing is made.
    assert.equal(at(await sell(gym.outletId, [gym.itemId], { settleNow: true }), gym.outletId), 'COMPLETED');

    // Served straight from new, in one tap; the slip and the log call it a bar ticket.
    const t = paid.tickets[0]!;
    const slip = await owner.get(`/admin/pos/orders/${paid.id}/slip?kind=KOT&ticket=${t.id}`);
    assert.match(JSON.stringify(slip.body), /BOT 1/);
    const served = await owner.post(`/admin/pos/tickets/${t.id}/status`, { status: 'COMPLETED' });
    assert.equal(served.status, 200, JSON.stringify(served.body));
    assert.equal(served.body.status, 'COMPLETED');
    for (const o of [split, settled.body as Order, given]) await owner.post('/admin/pos/tickets/clear', { ids: o.tickets.map((x) => x.id) });
    for (const x of [bar, kitchen, gym]) await owner.del(`/admin/pos/items/${x.itemId}`);
  });
});

describe('the concierge says only what the hotel has entered (ADR-109)', () => {
  test('rooms and totals match the booking engine; nothing is held, priced or promised out of thin air', async () => {
    const pub = new Client();
    const sid = () => `cs_true_${Math.random().toString(36).slice(2)}_padpadpad`;
    const ask = async (message: string) => {
      const r = await pub.post('/public/concierge/chat', { sessionId: sid(), message });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      return r.body as { reply: string; cards?: Record<string, unknown>[] };
    };
    const rooms = await ask('Which rooms are free this weekend?');
    const dates = rooms.reply.match(/(\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})/);
    assert.ok(dates, rooms.reply);
    const real = await pub.get(`/public/availability?arrival=${dates[1]}&departure=${dates[2]}&adults=2&children=0&currency=UGX`);
    assert.equal(real.status, 200, JSON.stringify(real.body));
    for (const o of real.body.offers as { roomType: { name: { en: string } }; plans: { totalMinor: string; depositPercent: number }[] }[]) {
      const line = rooms.reply.split('\n').find((l) => l.includes(`**${o.roomType.name.en}**`));
      const plan = o.plans.find((p) => p.depositPercent < 100) ?? o.plans[0];
      assert.equal(!!line, !!plan, `${o.roomType.name.en}: listed only when it can be sold`);
      if (plan) assert.ok(line!.replace(/\D/g, '').endsWith(plan.totalMinor), `${line} should end with ${plan.totalMinor}`);
    }
    const transfer = await ask('I need an airport transfer from Entebbe');
    const menu = await ask('What is on the menu?');
    const all = JSON.stringify([rooms, transfer, menu]);
    assert.doesNotMatch(all, /48.?h|complimentary|Prado|Halal|760 ?512 ?691/i);
  });
});

describe('the special day on the website (ADR-114)', () => {
  test('switched on and off from the House; one at a time; dates, links and private details are checked', async () => {
    const pub = new Client();
    const owner = await as('owner@reberonhotel.com');
    const desk = await as('desk@reberonhotel.com');
    const plus = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
    const shown = async () => (await pub.get('/public/occasions/website/banner')).body.banner;
    const day = (n: string, inDays: number, banner?: object) => ({
      name: `TEST Banner ${n}`, slug: `test-banner-${n}-${Date.now().toString(36)}`, isOpen: false,
      config: { theme: 'valentine', prefix: 'TBN', greeting: `TEST ${n}`, days: [{ id: 'd', label: 'TEST Day', date: plus(inDays), capacity: 40, walkIns: 25 }], deposit: { kind: 'NONE', value: 0 }, ...(banner ? { banner } : {}) },
    });
    const made: string[] = [];
    try {
      // Days set up before banners existed have none
      const a = day('a', 2);
      let r = await owner.post('/admin/occasions', a);
      assert.equal(r.status, 201, JSON.stringify(r.body));
      const id = r.body.id as string;
      made.push(id);
      assert.equal(r.body.bannerState, 'OFF');
      assert.notEqual((await shown())?.title, 'TEST a');
      const put = (banner: object, isOpen = false) => owner.patch(`/admin/occasions/${id}`, { ...a, isOpen, config: { ...a.config, banner } });

      assert.equal((await desk.patch(`/admin/occasions/${id}`, a)).status, 403, 'the desk does not change the website');
      r = await put({ isOn: true, pages: ['/accommodation'], places: ['TOP', 'POPUP'] });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.bannerState, 'LIVE');
      let b = await shown();
      assert.equal(b.title, 'TEST a');
      assert.equal(b.theme, 'valentine', 'the day\'s theme unless another is chosen');
      assert.deepEqual([b.pages, b.places], [['/accommodation'], ['TOP', 'POPUP']]);
      assert.equal(b.button, null, 'no way to reserve while reservations are closed');
      assert.ok(!/walkIns|capacity|payTo/.test(JSON.stringify(b)), 'planning numbers stay in the House');
      const key = b.key;

      r = await put({ isOn: true, theme: 'christmas' }, true);
      b = await shown();
      assert.equal(b.theme, 'christmas');
      assert.ok(b.button.href.endsWith(`/reserve/${a.slug}`));
      assert.notEqual(b.key, key, 'a changed banner shows again to those who closed the old one');
      assert.equal((await pub.get(`/public/occasions/${a.slug}`)).body.config.banner, undefined);

      // Links and dates
      for (const buttonUrl of ['javascript:alert(1)', '//evil.example', '/\\evil.example', 'http://plain.example', null]) assert.equal((await put({ buttonTo: 'LINK', buttonUrl })).status, 422, String(buttonUrl));
      assert.equal((await put({ isOn: true, places: [] })).status, 422);
      assert.equal((await put({ isOn: true, buttonTo: 'LINK', buttonUrl: '/events' })).status, 200);
      assert.equal((await shown()).button.href, '/events');
      assert.equal((await put({ isOn: true, startsAt: `${plus(1)}T09:00` })).body.bannerState, 'SCHEDULED');
      assert.notEqual((await shown())?.title, 'TEST a');
      assert.equal((await put({ isOn: true, endsAt: `${plus(-1)}T09:00` })).body.bannerState, 'ENDED');

      // Two on: the day that ends sooner has the website, then the other takes over
      await put({ isOn: true });
      r = await owner.post('/admin/occasions', day('b', 9, { isOn: true }));
      made.push(r.body.id);
      assert.equal(r.body.bannerState, 'BEHIND');
      assert.equal((await shown()).title, 'TEST a');
      assert.equal((await put({ isOn: false })).body.bannerState, 'OFF');
      assert.equal((await shown()).title, 'TEST b');
    } finally {
      for (const id of made) assert.equal((await owner.del(`/admin/occasions/${id}`)).status, 204);
    }
  });
});
