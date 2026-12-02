/**
 * Main window → customer display. The POS publishes its ticket (`rb:customer-view`, apps/admin
 * lib/customer-display.ts); this forwards it — plus the hotel's name and a "thank you" after a
 * payment — to the display window, which only listens.
 */
import { emitTo, listen } from '@tauri-apps/api/event';
import type { CustomerView } from '@/lib/customer-display';
import { loadBrand } from '@/lib/brand';
import { native } from '../native';

export type DisplayMsg =
  | { kind: 'view'; view: CustomerView | null; hotel: string }
  | { kind: 'thanks'; totalMinor: string; currency: 'UGX' | 'USD'; changeMinor: string | null; hotel: string };

let lastView: CustomerView | null = null;
let hotel = 'Reberon Hotel';
const send = (m: DisplayMsg) => {
  void emitTo('display', 'rb-display', m).catch(() => undefined);
  pole(m);
};

/** Minor units → what a 7-segment display can show: "63000", "12.50" (no float maths). */
export function majorOf(minor: string, currency: string) {
  const v = BigInt(minor);
  if (currency !== 'USD') return v.toString();
  const s = (v < 0n ? -v : v).toString().padStart(3, '0');
  return `${s.slice(0, -2)}.${s.slice(-2)}`;
}

/** The pole display on the terminal's back (if this computer has one switched on). */
let lastPole = '';
function pole(m: DisplayMsg) {
  let show: { what: 'idle' | 'total' | 'collect' | 'change'; amount: string; currency: string };
  if (m.kind === 'thanks') show = m.changeMinor ? { what: 'change', amount: majorOf(m.changeMinor, m.currency), currency: m.currency } : { what: 'total', amount: majorOf(m.totalMinor, m.currency), currency: m.currency };
  else if (!m.view || !m.view.lines.length) show = { what: 'idle', amount: '0', currency: 'UGX' };
  else if (m.view.paying && m.view.tenderedMinor) show = { what: 'collect', amount: majorOf(m.view.tenderedMinor, m.view.currency), currency: m.view.currency };
  else show = { what: 'total', amount: majorOf(m.view.totalMinor, m.view.currency), currency: m.view.currency };
  const key = JSON.stringify(show);
  if (key === lastPole) return;
  lastPole = key;
  void native.poleShow(show).catch((e) => console.warn('pole display', e));
}

export function installDisplayRelay() {
  void loadBrand()
    .then((b) => {
      hotel = b.name || hotel;
      send({ kind: 'view', view: lastView, hotel });
    })
    .catch(() => undefined);
  window.addEventListener('rb:customer-view', (e) => {
    lastView = (e as CustomEvent<CustomerView | null>).detail;
    send({ kind: 'view', view: lastView, hotel });
  });
  // A display that has just opened asks for what to show.
  void listen('rb-display-ready', () => send({ kind: 'view', view: lastView, hotel }));
}

/** After a bill is paid: "Thank you", with the change for cash. */
export function showThanks(totalMinor: string, currency: 'UGX' | 'USD', tenderedMinor?: string | null) {
  const change = tenderedMinor && BigInt(tenderedMinor) > BigInt(totalMinor) ? (BigInt(tenderedMinor) - BigInt(totalMinor)).toString() : null;
  send({ kind: 'thanks', totalMinor, currency, changeMinor: change, hotel });
}

/** A cash payment kept offline: thank the guest from the ticket that was on screen. */
export function showThanksFromLast(tenderedMinor?: string | null) {
  if (lastView) showThanks(lastView.totalMinor, lastView.currency, tenderedMinor ?? lastView.tenderedMinor);
}
