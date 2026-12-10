import type { Prisma } from '@reberon/db';
import type { CurrencyCode } from '@reberon/contracts';
import { formatMoney, hotelToday } from '@reberon/utils';
import { badRequest, notFound } from '../../common/errors.js';
import { day, iso } from './inventory.service.js';

/**
 * Charging something to a guest's room (ADR-093). One path for the POS, the health club and anything
 * else: the stay is locked, the line goes on the folio AND the stay's total rises with it, so the
 * balance, the desk and check-out all see it. A bill in the other currency is converted only at the
 * hotel's set dollar rate, written on the line; with no rate set it is refused.
 */

type Tx = Prisma.TransactionClient;

export const money = (minor: bigint, cur: string) => formatMoney(minor, cur as CurrencyCode).replace(/\.00$/, '');

/** UGX per 1 USD from Settings → Receipts (finance.usdRate); null when not set. */
export async function usdRate(tx: Pick<Tx, 'setting'>): Promise<number | null> {
  const row = await tx.setting.findUnique({ where: { key: 'finance.usdRate' } });
  const n = Number(String(row?.value ?? '').replace(/[,\s]/g, ''));
  return Number.isFinite(n) && n >= 100 ? n : null;
}

/** Converts between UGX (no minor unit) and USD (cents) at `rate` UGX per USD, rounding to the nearest unit. */
export function convert(amount: bigint, from: string, to: string, rate: number): bigint {
  if (from === to) return amount;
  const r = BigInt(Math.round(rate * 100)); // UGX per USD, in hundredths
  if (from === 'UGX' && to === 'USD') return (amount * 10_000n + r / 2n) / r; // shillings → cents
  if (from === 'USD' && to === 'UGX') return (amount * r + 5_000n) / 10_000n; // cents → shillings
  throw badRequest(`Cannot convert ${from} to ${to}`);
}

export interface RoomChargeResult {
  lineId: string;
  code: string;
  guestName: string;
  rooms: string;
  /** What went on the room bill, in its currency */
  postedMinor: bigint;
  folioCurrency: string;
}

/** Who may run up a room bill now: in the house, or confirmed and due today or earlier. Refuses with a reason the cashier can act on. */
export async function assertCanCharge(tx: Tx, reservationId: string) {
  await tx.$queryRaw`SELECT id FROM "Reservation" WHERE id = ${reservationId}::uuid FOR UPDATE`;
  const r = await tx.reservation.findUnique({
    where: { id: reservationId },
    include: { folio: true, contact: { select: { name: true } }, assignments: { where: { releasedAt: null }, include: { room: { select: { number: true } } } } },
  });
  if (!r) throw notFound('Reservation');
  const rooms = r.assignments.map((a) => a.room.number).sort().join(', ');
  const who = `${r.contact.name}${rooms ? ` (room ${rooms})` : ''}`;
  const today = hotelToday();
  const open = r.status === 'IN_HOUSE' || (r.status === 'CONFIRMED' && iso(r.arrival) <= today && iso(r.departure) >= today);
  if (!open) {
    throw badRequest(
      r.status === 'CHECKED_OUT'
        ? `${who} has already checked out — take payment at the till`
        : `${who} is not staying with us now (${r.status.toLowerCase().replace('_', ' ')}) — take payment at the till`,
    );
  }
  if (!r.folio || r.folio.isClosed) throw badRequest(`${who}'s room bill is closed — take payment at the till`);
  if (!r.roomChargesAllowed) throw badRequest(`The front desk has stopped room charges for ${who} — take payment at the till`);
  return { r, rooms, who };
}

export async function postRoomCharge(
  tx: Tx,
  o: {
    reservationId: string;
    amountMinor: bigint;
    currency: string;
    kind: 'FNB' | 'EXTRA';
    description: string;
    actor: { id: string; name: string };
    /** Words for the stay's history: "Restaurant bill ORD-2026-00012" */
    source: string;
  },
): Promise<RoomChargeResult> {
  if (o.amountMinor <= 0n) throw badRequest('Nothing to charge');
  const { r, rooms } = await assertCanCharge(tx, o.reservationId);
  let posted = o.amountMinor;
  let note = '';
  if (o.currency !== r.currency) {
    const rate = await usdRate(tx);
    if (!rate) {
      throw badRequest(
        `${r.contact.name}'s room bill is in ${r.currency} and this is in ${o.currency}. A manager must set the dollar rate (Settings → Receipts, Tax & Invoicing) before bills can cross currencies — or bill in ${r.currency}.`,
      );
    }
    posted = convert(o.amountMinor, o.currency, r.currency, rate);
    note = ` — ${money(o.amountMinor, o.currency)} at ${rate.toLocaleString('en-UG')} UGX/USD`;
  }
  const line = await tx.folioLine.create({
    data: { folioId: r.folio!.id, kind: o.kind, description: `${o.description}${note}`, date: day(hotelToday()), amountMinor: posted, postedById: o.actor.id },
  });
  await tx.reservation.update({ where: { id: r.id }, data: { totalMinor: { increment: posted }, version: { increment: 1 } } });
  await tx.reservationChange.create({
    data: { reservationId: r.id, kind: 'charge', summary: `Charge: ${o.source} ${money(posted, r.currency)}${note} — by ${o.actor.name}`, actorId: o.actor.id },
  });
  return { lineId: line.id, code: r.code, guestName: r.contact.name, rooms, postedMinor: posted, folioCurrency: r.currency };
}
