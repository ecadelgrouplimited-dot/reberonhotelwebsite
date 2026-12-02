/**
 * Main window → customer display. The POS publishes its ticket (`rb:customer-view`, apps/admin
 * lib/customer-display.ts); this forwards it — plus the hotel's name and a "thank you" after a
 * payment — to the display window, which only listens.
 */
import { emitTo, listen } from '@tauri-apps/api/event';
import type { CustomerView } from '@/lib/customer-display';
import { loadBrand } from '@/lib/brand';

export type DisplayMsg =
  | { kind: 'view'; view: CustomerView | null; hotel: string }
  | { kind: 'thanks'; totalMinor: string; currency: 'UGX' | 'USD'; changeMinor: string | null; hotel: string };

let lastView: CustomerView | null = null;
let hotel = 'Reberon Hotel';
const send = (m: DisplayMsg) => void emitTo('display', 'rb-display', m).catch(() => undefined);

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
