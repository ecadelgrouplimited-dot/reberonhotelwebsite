import type { DocumentData, SlipDTO, SlipLine } from '@reberon/contracts';
import { formatMoney, type Currency } from '@reberon/utils';
import type { Hotel } from './letterhead.js';

/**
 * Thermal slips for The House Desktop's receipt printers. The same facts as the HTML documents
 * (operations.service renderPosOrderPrintHtml, render.ts), laid out for 58/80 mm paper.
 * UGX and USD are shown in their own currency, never converted.
 */
const money = (m: string | bigint, c: string) => formatMoney(BigInt(m), c as Currency).replace(/\.00$/, '');
const stamp = (d: Date | string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Kampala' }).format(new Date(d));
const day = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso.slice(0, 10)}T12:00:00Z`));
const label = (s: string) => s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

function hotelHead(h: Pick<Hotel, 'name' | 'legalName' | 'address' | 'phone' | 'email' | 'tin'>): SlipLine[] {
  const out: SlipLine[] = [{ t: 'logo' }, { t: 'text', text: h.name, align: 'center', bold: true, big: true, withoutLogo: true }];
  if (h.legalName && h.legalName !== h.name) out.push({ t: 'text', text: h.legalName, align: 'center' });
  if (h.address) out.push({ t: 'text', text: h.address, align: 'center' });
  const contact = [h.phone, h.email].filter(Boolean).join(' · ');
  if (contact) out.push({ t: 'text', text: contact, align: 'center' });
  if (h.tin) out.push({ t: 'text', text: `TIN ${h.tin}`, align: 'center' });
  return out;
}

export interface PosOrderForSlip {
  id: string;
  orderNumber: string;
  tableOrRoom: string | null;
  customerName: string | null;
  servedByName: string | null;
  notes: string | null;
  currency: string;
  subtotalMinor: bigint;
  discountMinor: bigint;
  totalMinor: bigint;
  paymentMethod: string;
  /** A split bill's parts (empty: paid by paymentMethod alone) */
  payments?: { method: string; amountMinor: bigint }[];
  createdAt: Date;
  settledAt: Date | null;
  documentId: string | null;
  folioLineId: string | null;
  /** Charged to a room: which one, for the line the guest signs */
  roomCharge?: { rooms: string; code: string; guest: string } | null;
  outlet: { id: string; name: string; deviceStation: string | null };
  items: { id: string; itemName: string; quantity: number; totalMinor: bigint; notes: string | null }[];
}

/**
 * Kitchen/bar ticket or bill. `last`: only the last N items (time-ordered ids) — the ticket
 * for items just added to an open order.
 */
export function posSlip(o: PosOrderForSlip, kind: 'KOT' | 'BILL', hotel: Hotel, opts: { last?: number; verifyUrl?: string | null; receiptNumber?: string | null; ticket?: { seq: number; round: number; createdAt?: Date; code?: string } } = {}): SlipDTO {
  const paid = Boolean(o.documentId || o.folioLineId);
  const items = [...o.items].sort((a, b) => (a.id < b.id ? -1 : 1));
  const shown = opts.last && opts.last > 0 && opts.last < items.length ? items.slice(-opts.last) : items;
  const added = !opts.ticket && shown.length < items.length;
  const kot = opts.ticket ? `${opts.ticket.code ?? 'KOT'} ${opts.ticket.seq}${opts.ticket.round > 1 ? ` · ROUND ${opts.ticket.round}` : ''}` : null;
  const where = o.tableOrRoom || 'Counter / walk-in';
  const lines: SlipLine[] = [];
  if (kind === 'KOT') {
    lines.push(
      { t: 'text', text: kot ?? (added ? 'ADDED TO ORDER' : 'KITCHEN / BAR TICKET'), align: 'center', bold: true },
      { t: 'text', text: o.outlet.deviceStation || o.outlet.name, align: 'center' },
      { t: 'rule' },
      { t: 'text', text: where, align: 'center', bold: true, big: true },
      { t: 'row', left: 'Bill', right: o.orderNumber },
      // When it was ordered (this round), and when this copy came out — a reprint says so.
      { t: 'row', left: 'Ordered', right: stamp(opts.ticket?.createdAt ?? o.createdAt) },
      { t: 'row', left: 'Printed', right: stamp(new Date()) },
      { t: 'row', left: 'Served by', right: o.servedByName || 'Staff' },
      { t: 'rule' },
    );
    for (const it of shown) {
      lines.push({ t: 'text', text: `${it.quantity} x ${it.itemName}`, bold: true, big: true });
      // The price, so the station can check the bill against what it makes.
      const each = it.quantity > 0 ? it.totalMinor / BigInt(it.quantity) : it.totalMinor;
      lines.push({ t: 'row', left: it.quantity > 1 ? `   ${it.quantity} x ${money(each, o.currency)}` : '', right: money(it.totalMinor, o.currency) });
      if (it.notes) lines.push({ t: 'text', text: `   > ${it.notes}`, bold: true });
    }
    lines.push({ t: 'rule' }, { t: 'row', left: 'Ticket total', right: money(shown.reduce((a, it) => a + it.totalMinor, 0n), o.currency), bold: true });
    if (o.notes && !added) lines.push({ t: 'rule' }, { t: 'text', text: `Note: ${o.notes}`, bold: true });
    lines.push({ t: 'rule' });
    return { kind: 'KOT', title: `${o.orderNumber} · ${kot ?? (added ? 'Added items' : 'Kitchen ticket')}`, station: o.outlet.deviceStation, outletId: o.outlet.id, cash: false, lines };
  }

  lines.push(...hotelHead(hotel), { t: 'blank' });
  lines.push({ t: 'text', text: o.outlet.name, align: 'center', bold: true });
  lines.push({ t: 'text', text: paid ? 'PAID' : 'BILL - NOT A RECEIPT', align: 'center', bold: true });
  if (opts.receiptNumber) lines.push({ t: 'text', text: `Receipt ${opts.receiptNumber}`, align: 'center' });
  lines.push(
    { t: 'rule' },
    { t: 'text', text: where, align: 'center', bold: true },
    { t: 'row', left: 'Bill', right: o.orderNumber },
    { t: 'row', left: 'Opened', right: stamp(o.createdAt) },
    ...(o.settledAt ? [{ t: 'row' as const, left: 'Paid', right: stamp(o.settledAt) }] : []),
    { t: 'row', left: 'Printed', right: stamp(new Date()) },
    { t: 'row', left: 'Guest', right: o.customerName || 'Walk-in' },
    { t: 'row', left: 'Served by', right: o.servedByName || 'Staff' },
    { t: 'rule' },
  );
  for (const it of items) {
    lines.push({ t: 'row', left: `${it.quantity} x ${it.itemName}`, right: money(it.totalMinor, o.currency) });
    if (it.notes) lines.push({ t: 'text', text: `   > ${it.notes}` });
  }
  lines.push({ t: 'rule' }, { t: 'row', left: 'Subtotal', right: money(o.subtotalMinor, o.currency) });
  if (o.discountMinor > 0n) lines.push({ t: 'row', left: 'Discount', right: `- ${money(o.discountMinor, o.currency)}` });
  lines.push({ t: 'row', left: paid ? 'PAID' : 'TOTAL DUE', right: money(o.totalMinor, o.currency), bold: true, big: true });
  if (paid && (o.payments?.length ?? 0) > 1) {
    lines.push({ t: 'text', text: 'Paid in parts:' });
    for (const p of o.payments!) lines.push({ t: 'row', left: `  ${label(p.method)}`, right: money(p.amountMinor, o.currency) });
  } else if (paid) lines.push({ t: 'row', left: 'Method', right: label(o.paymentMethod) });
  if (o.roomCharge) {
    lines.push(
      { t: 'rule' },
      { t: 'text', text: `CHARGED TO ROOM ${o.roomCharge.rooms || ''}`.trim(), align: 'center', bold: true },
      { t: 'text', text: `${o.roomCharge.guest} · ${o.roomCharge.code}`, align: 'center' },
      { t: 'blank' },
      { t: 'text', text: 'Guest signature: ______________________' },
      { t: 'blank' },
      { t: 'text', text: 'Room no.: ________   Name: ______________' },
      { t: 'text', text: 'Settled with your room bill at check-out.', align: 'center' },
    );
  }
  if (o.notes) lines.push({ t: 'text', text: `Note: ${o.notes}` });
  lines.push({ t: 'blank' });
  if (!paid) lines.push({ t: 'text', text: 'This is a bill, not a receipt. Ask for your official receipt after paying.', align: 'center' });
  if (opts.verifyUrl) lines.push({ t: 'qr', data: opts.verifyUrl }, { t: 'text', text: 'Scan to verify the receipt', align: 'center' });
  lines.push({ t: 'blank' }, { t: 'text', text: `Thank you for dining with us at ${o.outlet.name}.`, align: 'center' });
  if (hotel.footer) lines.push({ t: 'text', text: hotel.footer, align: 'center' });
  lines.push({ t: 'text', text: hotel.website, align: 'center' });
  return { kind: 'BILL', title: `${o.orderNumber} · ${paid ? 'Receipt' : 'Bill'}`, station: o.outlet.deviceStation, outletId: o.outlet.id, cash: paid && (o.paymentMethod === 'CASH' || (o.payments ?? []).some((p) => p.method === 'CASH')), lines };
}

export interface DocumentForSlip {
  kind: string;
  number: string;
  issuedAt: Date;
  currency: string;
  amountMinor: bigint;
  issuedTo: { name: string; phone?: string | null } | null;
  data: DocumentData;
  voided: { at: Date; reason: string } | null;
  copy: number;
  verifyUrl: string | null;
}

/** An issued receipt, refund or invoice on 80 mm paper. */
export function documentSlip(d: DocumentForSlip, website: string): SlipDTO {
  const x = d.data;
  const cur = d.currency;
  const isInvoice = d.kind === 'INVOICE' || d.kind === 'STATEMENT' || d.kind === 'QUOTATION';
  const lines: SlipLine[] = [...hotelHead(x.hotel), { t: 'blank' }];
  lines.push({ t: 'text', text: x.title.toUpperCase(), align: 'center', bold: true }, { t: 'text', text: d.number, align: 'center', bold: true, big: true }, { t: 'text', text: stamp(d.issuedAt), align: 'center' });
  if (d.copy > 0) lines.push({ t: 'text', text: `COPY ${d.copy + 1}`, align: 'center', bold: true });
  if (d.voided) lines.push({ t: 'text', text: `VOID - ${d.voided.reason}`, align: 'center', bold: true, big: true });
  lines.push({ t: 'rule' });
  const to = d.issuedTo?.name;
  if (to) lines.push({ t: 'row', left: d.kind === 'REFUND' ? 'Refunded to' : isInvoice ? 'Billed to' : 'Received from', right: to });
  if (x.reservation) {
    lines.push({ t: 'row', left: 'Booking', right: x.reservation.code }, { t: 'row', left: 'Room', right: x.reservation.room });
    lines.push({ t: 'row', left: 'Stay', right: `${day(x.reservation.arrival)} - ${day(x.reservation.departure)}` });
  }
  if (x.lines?.length) {
    lines.push({ t: 'rule' });
    for (const l of x.lines) lines.push({ t: 'row', left: l.description, right: money(l.amountMinor, cur) });
  }
  if (isInvoice && x.payments?.length) {
    lines.push({ t: 'rule' });
    for (const p of x.payments) lines.push({ t: 'row', left: p.description, right: `- ${money(p.amountMinor, cur)}` });
  }
  lines.push({ t: 'rule' });
  if (isInvoice) {
    lines.push({ t: 'row', left: 'Total charges', right: money(x.totals.chargesMinor, cur) });
    const bal = BigInt(x.totals.balanceMinor);
    lines.push({ t: 'row', left: bal > 0n ? 'BALANCE DUE' : bal < 0n ? 'IN CREDIT' : 'PAID IN FULL', right: money(bal < 0n ? -bal : bal, cur), bold: true, big: true });
  } else {
    lines.push({ t: 'row', left: d.kind === 'REFUND' ? 'REFUNDED' : 'RECEIVED', right: money(d.amountMinor, cur), bold: true, big: true });
    if (x.amountInWords) lines.push({ t: 'text', text: x.amountInWords });
    if (x.payment) {
      lines.push({ t: 'row', left: 'Method', right: x.payment.method });
      if (x.payment.reference) lines.push({ t: 'row', left: 'Reference', right: x.payment.reference });
      lines.push({ t: 'text', text: `For: ${x.payment.purpose}` });
    }
    if (x.reservation) lines.push({ t: 'row', left: 'Balance after', right: money(BigInt(x.totals.balanceMinor) > 0n ? x.totals.balanceMinor : '0', cur) });
  }
  if (x.vat) lines.push({ t: 'row', left: `Includes VAT ${x.vat.ratePercent}%`, right: money(x.vat.includedMinor, cur) });
  if (x.note) lines.push({ t: 'blank' }, { t: 'text', text: x.note });
  if (x.issuedBy) lines.push({ t: 'blank' }, { t: 'text', text: `Issued by ${x.issuedBy}` });
  if (d.verifyUrl) lines.push({ t: 'blank' }, { t: 'qr', data: d.verifyUrl }, { t: 'text', text: 'Scan to verify', align: 'center' });
  if (x.footer) lines.push({ t: 'blank' }, { t: 'text', text: x.footer, align: 'center' });
  lines.push({ t: 'text', text: website, align: 'center' });
  return { kind: d.kind === 'RECEIPT' || d.kind === 'REFUND' ? 'RECEIPT' : 'DOCUMENT', title: `${x.title} ${d.number}`, station: null, outletId: null, cash: false, lines };
}
