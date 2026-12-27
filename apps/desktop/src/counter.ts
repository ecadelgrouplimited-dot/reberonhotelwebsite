/**
 * The counter: receipt printers and the cash drawer, driven by what happens in the House.
 *
 * Nothing in the House's POS screens changes. Their Print buttons call printDoc (replaced in
 * replace/documents.ts → printPosSlip / printDocumentSlip here), and the bridge tells us when a
 * POS order is created, added to or settled (onApiDone), or kept offline (onApiQueued):
 *
 * - a new open order or added items → kitchen/bar ticket on that station's printer;
 * - a settled bill → its receipt, and the cash drawer when paid in cash;
 * - offline: the drawer still opens (the printer is on this computer); anything that needs the
 *   server's answer (the receipt number, a new order's id) prints the moment it syncs.
 *
 * Slips are built by the server (GET …/slip); Rust turns them into ESC/POS (src-tauri/src/print).
 */
import { toast } from 'sonner';
import { listen } from '@tauri-apps/api/event';
import { native, type PrintSettings } from './native';
import { autoSavePrinted, titleOf } from './filing';
import { showThanks, showThanksFromLast } from './display/relay';

let cached: PrintSettings | null = null;
export async function printSettings(fresh = false) {
  if (!cached || fresh) cached = (await native.printersGet()).settings;
  return cached;
}
export const forgetPrintSettings = () => void (cached = null);

const err = (e: unknown) => (typeof e === 'string' ? e : e instanceof Error ? e.message : String(e));

async function slipOf(path: string) {
  const res = await fetch(path);
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new Error(j.detail ?? (res.status === 503 ? 'You’re offline and this slip isn’t on this computer yet.' : `The server said ${res.status}`));
  }
  return res.json();
}

type Outcome = 'printed' | 'no-printer' | 'failed';

/** A POS ticket or bill on the thermal printer. `quiet`: automatic, so no fallback window. */
export async function printPosSlip(orderId: string, kind: 'KOT' | 'BILL', o: { last?: number; ticket?: string; kick?: boolean; quiet?: boolean; fallback?: () => void } = {}): Promise<Outcome> {
  const s = await printSettings().catch(() => null);
  if (!s?.printers.some((p) => (kind === 'KOT' ? p.tickets : p.receipts))) return 'no-printer';
  try {
    const slip = await slipOf(`/v1/admin/pos/orders/${orderId}/slip?kind=${kind}${o.last ? `&last=${o.last}` : ''}${o.ticket ? `&ticket=${o.ticket}` : ''}`);
    const r = await native.printSlip(slip, !!o.kick, orderId);
    toast.success(kind === 'KOT' ? `Ticket sent to ${r.printer}` : `Receipt printed on ${r.printer}${r.drawer ? ' · drawer opened' : ''}`, { id: `rb-slip-${orderId}-${kind}`, duration: 2500 });
    if (kind === 'BILL') void copyAsPdf(`/v1/admin/pos/orders/${orderId}/print?kind=BILL`);
    return 'printed';
  } catch (e) {
    if (err(e) === 'NO_PRINTER') return 'no-printer';
    toast.error(`Couldn’t print ${kind === 'KOT' ? 'the ticket' : 'the receipt'}: ${err(e)}`, { id: `rb-slip-${orderId}-${kind}`, duration: 12_000, action: o.fallback ? { label: 'Print here instead', onClick: o.fallback } : undefined });
    return 'failed';
  }
}

/** An issued receipt/invoice on the receipt printer (counts as a print on the server). */
export async function printDocumentSlip(documentId: string, fallback?: () => void): Promise<Outcome> {
  const s = await printSettings().catch(() => null);
  if (!s?.printers.some((p) => p.receipts)) return 'no-printer';
  try {
    const r = await native.printSlip(await slipOf(`/v1/admin/documents/${documentId}/slip`));
    toast.success(`Printed on ${r.printer}`, { duration: 2500 });
    void copyAsPdf(`/v1/admin/documents/${documentId}/print?purpose=pdf`);
    return 'printed';
  } catch (e) {
    if (err(e) === 'NO_PRINTER') return 'no-printer';
    toast.error(`Couldn’t print: ${err(e)}`, { duration: 12_000, action: fallback ? { label: 'Print here instead', onClick: fallback } : undefined });
    return 'failed';
  }
}

/** A thermal print also gets its PDF copy in the filing folder (when that kind is on). */
async function copyAsPdf(url: string) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`The server answered ${res.status}`);
    const html = await res.text();
    await autoSavePrinted(html, titleOf(html), url);
  } catch (e) {
    toast.error('Printed, but the PDF copy wasn’t saved', { description: err(e), duration: 12_000 });
  }
}

async function openDrawerForSale(orderId?: string) {
  try {
    const r = await native.drawerSale(orderId);
    toast.success(`Cash drawer opened (${r.printer})`, { duration: 2000 });
  } catch (e) {
    if (err(e) !== 'NO_PRINTER') toast.error(`The cash drawer didn’t open: ${err(e)}`, { duration: 10_000 });
  }
}

/** A bill was paid: its receipt, and the drawer for cash. */
async function settled(orderId: string, cash: boolean, drawerAlreadyOpen = false) {
  const s = await printSettings().catch(() => null);
  if (!s) return;
  const kick = cash && s.drawerOnCash && !drawerAlreadyOpen;
  if (s.receiptOnSettle) {
    const r = await printPosSlip(orderId, 'BILL', { kick, quiet: true });
    if (r === 'printed' || r === 'failed') return;
  }
  if (kick) await openDrawerForSale(orderId);
}

const POS = /^\/v1\/admin\/pos\/orders(?:\/([^/?]+)\/(items|settle))?\/?(?:\?.*)?$/;
const DESK_PAY = /^\/v1\/admin\/desk\/reservations\/([^/?]+)\/(check-in|check-out)\/?(?:\?.*)?$/;

interface PosOrder {
  id: string;
  isSettled: boolean;
  paymentMethod: string;
}

/** A POS or Front Desk write the server accepted. */
export async function onApiDone(method: string, path: string, request: unknown, response: unknown) {
  if (method !== 'POST') return;
  const dm = DESK_PAY.exec(path);
  if (dm) {
    const s = await printSettings().catch(() => null);
    const payment = (request as { payment?: { amount?: string; method?: string } } | null)?.payment;
    if (s?.drawerOnCash && payment?.method === 'CASH' && payment.amount) await openDrawerForSale(dm[1]);
    return;
  }
  const m = POS.exec(path);
  if (!m) return;
  const s = await printSettings().catch(() => null);
  if (!s?.printers.length) return;
  const order = response as PosOrder | null;
  const req = (request ?? {}) as { items?: unknown[]; paymentMethod?: string };
  if (!m[1]) {
    // A new order: settled at once (a quick sale) → receipt; open → kitchen ticket.
    if (!order?.id) return;
    if (order.isSettled) await settled(order.id, order.paymentMethod === 'CASH');
    else if (s.autoTickets) await printPosSlip(order.id, 'KOT', { quiet: true });
  } else if (m[2] === 'items') {
    if (s.autoTickets) await printPosSlip(m[1], 'KOT', { last: req.items?.length, quiet: true });
  } else if (m[2] === 'settle') {
    await settled(m[1], (order?.paymentMethod ?? req.paymentMethod) === 'CASH');
  }
}

/** Every settled bill or front-desk payment thanks the guest on the customer display. */
export function thankOnDisplay(path: string, request: unknown, response: unknown) {
  const dm = DESK_PAY.exec(path);
  if (dm) {
    const payment = (request as { payment?: { amount?: string; method?: string } } | null)?.payment;
    const cur = (response as { currency?: 'UGX' | 'USD' } | null)?.currency;
    if (payment?.amount && cur) showThanks(payment.amount, cur, payment.method === 'CASH' ? payment.amount : null);
    else showThanksFromLast(null);
    return;
  }
  const m = POS.exec(path);
  const order = response as (PosOrder & { totalMinor?: string; currency?: 'UGX' | 'USD' }) | null;
  if (!m || !order?.isSettled || !order.totalMinor || !order.currency) return;
  if (m[2] && m[2] !== 'settle') return;
  showThanks(order.totalMinor, order.currency, (request as { amountTenderedMinor?: string } | null)?.amountTenderedMinor ?? null);
}

/* ───────── offline: kept in the outbox; act now where we can, the rest after sync ───────── */

const AFTER_SYNC = 'rb-print-after-sync';
type Pending = { action: 'new' | 'items' | 'settle'; at: number; orderId?: string; last?: number; cash?: boolean; drawerOpened?: boolean };
const readPending = (): Record<string, Pending> => {
  try {
    return JSON.parse(localStorage.getItem(AFTER_SYNC) ?? '{}');
  } catch {
    return {};
  }
};
const writePending = (v: Record<string, Pending>) => {
  try {
    localStorage.setItem(AFTER_SYNC, JSON.stringify(v));
  } catch {
    /* storage unavailable: printing after sync is skipped, nothing else */
  }
};

/** A POS write kept offline (`key` = its Idempotency-Key = the outbox id). */
export async function onApiQueued(method: string, path: string, request: unknown, key: string | null) {
  if (method !== 'POST' || !key) return;
  const m = POS.exec(path);
  if (!m) return;
  if (m[2] === 'settle' && !(await printSettings().catch(() => null))?.printers.length) showThanksFromLast((request as { amountTenderedMinor?: string } | null)?.amountTenderedMinor);
  const s = await printSettings().catch(() => null);
  if (!s?.printers.length) return;
  const req = (request ?? {}) as { items?: unknown[]; paymentMethod?: string };
  const pending = readPending();
  if (!m[1]) {
    pending[key] = { action: 'new', at: Date.now() };
  } else if (m[2] === 'items') {
    pending[key] = { action: 'items', at: Date.now(), orderId: m[1], last: req.items?.length };
    toast.info('No connection — the kitchen ticket prints as soon as the order reaches the server.', { id: 'rb-kot-later' });
  } else if (m[2] === 'settle') {
    showThanksFromLast((request as { amountTenderedMinor?: string } | null)?.amountTenderedMinor);
    const cash = req.paymentMethod === 'CASH';
    // The cash is in hand now: the drawer opens now, offline or not.
    if (cash && s.drawerOnCash) await openDrawerForSale(m[1]);
    pending[key] = { action: 'settle', at: Date.now(), orderId: m[1], cash, drawerOpened: cash && s.drawerOnCash };
  }
  writePending(pending);
}

async function onSynced(e: { id: string; response?: unknown }) {
  const pending = readPending();
  const p = pending[e.id];
  if (!p) return;
  delete pending[e.id];
  writePending(pending);
  const s = await printSettings().catch(() => null);
  if (!s) return;
  const order = e.response as PosOrder | null;
  if (p.action === 'new' && order?.id) {
    if (order.isSettled) await settled(order.id, order.paymentMethod === 'CASH');
    else if (s.autoTickets) await printPosSlip(order.id, 'KOT', { quiet: true });
  } else if (p.action === 'items' && p.orderId && s.autoTickets) {
    await printPosSlip(p.orderId, 'KOT', { last: p.last, quiet: true });
  } else if (p.action === 'settle' && p.orderId) {
    await settled(p.orderId, !!p.cash, !!p.drawerOpened);
  }
}

export function installCounter() {
  // Forget prints for changes that will never sync (discarded, or merged as a double click).
  void native.outboxList().then((rows) => {
    const ids = new Set(rows.map((r) => r.id));
    const p = readPending();
    for (const k of Object.keys(p)) if (!ids.has(k) && Date.now() - (p[k]!.at ?? 0) > 60_000) delete p[k];
    writePending(p);
  }).catch(() => undefined);
  void listen<{ type: string; id: string; response?: unknown }>('rb-outbox', (e) => {
    if (e.payload.type === 'item-synced') void onSynced(e.payload);
    // A change discarded from the sync centre never prints.
    if (e.payload.type === 'changed') {
      void native.outboxList().then((rows) => {
        const ids = new Set(rows.map((r) => r.id));
        const p = readPending();
        let dirty = false;
        for (const k of Object.keys(p)) if (!ids.has(k) && Date.now() - (p[k]!.at ?? 0) > 5_000) (delete p[k], (dirty = true));
        if (dirty) writePending(p);
      });
    }
  });
}
