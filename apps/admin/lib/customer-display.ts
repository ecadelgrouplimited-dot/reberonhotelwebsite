'use client';
import { toCounterHelper } from './counter-link';

/**
 * What the guest sees on a customer-facing second screen (The House Desktop's customer display).
 * The POS publishes its ticket here whenever it changes; on the web nothing listens, so it costs
 * nothing. Amounts are minor units as strings, in the bill's own currency (never converted).
 */
export interface CustomerViewLine {
  name: string;
  quantity: number;
  amountMinor: string;
}

export interface CustomerView {
  outletName: string;
  /** Optional stay/room summary shown under the heading (e.g. Front Desk check-in/folio). */
  subtitle?: string | null;
  currency: 'UGX' | 'USD';
  lines: CustomerViewLine[];
  subtotalMinor: string;
  discountMinor: string;
  /** Amount already paid on a stay folio, when applicable. */
  paidMinor?: string | null;
  totalMinor: string;
  /** Custom label for the main figure (e.g. "Balance due" on a stay folio). */
  totalLabel?: string | null;
  /** Cash handed over, when the cashier has typed it. */
  tenderedMinor: string | null;
  /** The cashier is taking payment. */
  paying: boolean;
  guestName: string | null;
}

let last = '';

/** `null` = nothing on the ticket (the display shows its welcome screen). */
export function publishCustomerView(view: CustomerView | null) {
  if (typeof window === 'undefined') return;
  const key = JSON.stringify(view);
  if (key === last) return;
  last = key;
  window.dispatchEvent(new CustomEvent('rb:customer-view', { detail: view }));
  toCounterHelper(view);
}
