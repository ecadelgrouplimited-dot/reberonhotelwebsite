'use client';
/**
 * The Counter Helper link (ADR-086). POS terminals that can't run The House Desktop (Windows 7)
 * run a small helper that opens the House in the browser and drives the terminal's LED customer
 * display on its COM port. It listens on this computer only (127.0.0.1). When it answers, the
 * ticket the POS publishes is sent to it as the same "show" the desktop app's relay sends to its
 * pole display. Everywhere else, the first probe fails quietly and nothing more happens.
 */
import type { CustomerView } from './customer-display';

const HELPER = 'http://127.0.0.1:17361';
const RETRY_MS = 60_000;

type Show = { what: 'idle' | 'total' | 'collect' | 'change'; amount: string; currency: string };

let state: 'unknown' | 'probing' | 'up' | 'down' = 'unknown';
let checkedAt = 0;
let lastSent = '';
let pending: Show | null = null;
let prev: CustomerView | null = null;
let thanksTimer: ReturnType<typeof setTimeout> | null = null;

/** Inside The House Desktop the native relay already drives the display. */
const inDesktop = () => typeof window !== 'undefined' && ('__TAURI_INTERNALS__' in window || '__TAURI__' in window);

/** Minor units → what a 7-segment display can show: "63000", "12.50" (no float maths). */
function majorOf(minor: string, currency: string) {
  const v = BigInt(minor);
  if (currency !== 'USD') return v.toString();
  const s = (v < 0n ? -v : v).toString().padStart(3, '0');
  return `${s.slice(0, -2)}.${s.slice(-2)}`;
}

function showOf(view: CustomerView | null): Show {
  if (!view || !view.lines.length) return { what: 'idle', amount: '0', currency: 'UGX' };
  if (view.paying && view.tenderedMinor) return { what: 'collect', amount: majorOf(view.tenderedMinor, view.currency), currency: view.currency };
  return { what: 'total', amount: majorOf(view.totalMinor, view.currency), currency: view.currency };
}

async function post(show: Show) {
  const key = JSON.stringify(show);
  if (key === lastSent) return;
  // text/plain keeps it a "simple" request; the helper answers the browser's local-network check too.
  const res = await fetch(`${HELPER}/v1/pole`, { method: 'POST', body: key, headers: { 'Content-Type': 'text/plain' }, mode: 'cors', credentials: 'omit' });
  if (!res.ok) throw new Error(String(res.status));
  lastSent = key;
}

async function probe() {
  state = 'probing';
  checkedAt = Date.now();
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 1200);
    const res = await fetch(`${HELPER}/v1/status`, { signal: ctl.signal, mode: 'cors', credentials: 'omit' });
    clearTimeout(t);
    state = res.ok ? 'up' : 'down';
  } catch {
    state = 'down';
  }
  if (state === 'up' && pending) send(pending);
  if (state === 'up') void postMenu();
}

function send(show: Show) {
  pending = show;
  if (state === 'unknown' || (state === 'down' && Date.now() - checkedAt > RETRY_MS)) {
    void probe();
    return;
  }
  if (state !== 'up') return;
  void post(show).catch(() => {
    state = 'down';
    checkedAt = Date.now();
    lastSent = '';
  });
}

/** Called by publishCustomerView with every change of the ticket. */
export function toCounterHelper(view: CustomerView | null) {
  if (typeof window === 'undefined' || inDesktop()) return;
  if (thanksTimer) {
    clearTimeout(thanksTimer);
    thanksTimer = null;
  }
  // The bill was paid (the ticket cleared while taking payment): show the change, or the total
  // that was paid, for a few seconds — like the desktop's "thank you".
  if (!view && prev?.paying && prev.lines.length) {
    const tendered = prev.tenderedMinor ? BigInt(prev.tenderedMinor) : null;
    const total = BigInt(prev.totalMinor);
    const thanks: Show = tendered && tendered > total ? { what: 'change', amount: majorOf((tendered - total).toString(), prev.currency), currency: prev.currency } : { what: 'total', amount: majorOf(prev.totalMinor, prev.currency), currency: prev.currency };
    prev = null;
    send(thanks);
    thanksTimer = setTimeout(() => send(showOf(null)), 10_000);
    return;
  }
  prev = view;
  send(showOf(view));
}

/* ── The till's menu, for the loop the display plays while no bill is open ── */

export type CounterMenu = { outlet: string; items: { name: string; priceMinor: string; currency: 'UGX' | 'USD' }[] };

let lastMenu = '';
let menuBody = '';

async function postMenu() {
  if (!menuBody || menuBody === lastMenu || state !== 'up') return;
  const body = menuBody;
  const res = await fetch(`${HELPER}/v1/idle`, { method: 'POST', body, headers: { 'Content-Type': 'text/plain' }, mode: 'cors', credentials: 'omit' }).catch(() => null);
  if (res?.ok) lastMenu = body;
}

/** The POS calls this with its current till's available items; sent once per change (and again
 *  as soon as a helper that started later answers). */
export function sendMenuToCounterHelper(menu: CounterMenu) {
  if (typeof window === 'undefined' || inDesktop()) return;
  void (async () => {
    const { loadBrand } = await import('./brand');
    const hotel = (await loadBrand().catch(() => null))?.name ?? '';
    menuBody = JSON.stringify({
      hotel,
      outlet: menu.outlet,
      items: menu.items.slice(0, 300).map((i) => ({ name: i.name, price: majorOf(i.priceMinor, i.currency), currency: i.currency })),
    });
    if (state === 'unknown' || (state === 'down' && Date.now() - checkedAt > RETRY_MS)) return void probe();
    await postMenu();
  })();
}
