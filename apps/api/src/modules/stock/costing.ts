import type { Prisma } from '@reberon/db';
import { formatMoney, hotelToday } from '@reberon/utils';
import { notFound } from '../../common/errors.js';

/** A purchase price this far above the running average is flagged the moment it is entered. */
export const PRICE_JUMP_PERCENT = 15;

/**
 * Stock arrives: onHand goes up, the weighted average cost moves, and the movement carries what
 * was paid (a line total — UGX has no minor unit, so a per-gram price would lose precision).
 * Without a price the line is recorded unvalued and the average does not move.
 * Shared by the store's receive screen, requisitions and stock intelligence (ADR-076).
 */
export async function stockIn(
  tx: Prisma.TransactionClient,
  p: {
    itemId: string;
    quantity: number;
    costMinor?: bigint | null;
    supplierId?: string | null;
    requisitionId?: string | null;
    expenseId?: string | null;
    reference?: string | null;
    notes?: string | null;
    actor: { id: string; name: string };
  },
) {
  await tx.$queryRaw`SELECT id FROM "InventoryItem" WHERE id = ${p.itemId}::uuid FOR UPDATE`;
  const it = await tx.inventoryItem.findUnique({ where: { id: p.itemId } });
  if (!it) throw notFound('Inventory item');
  const before = it.onHand;
  const after = before + p.quantity;
  const prevAvg = Number(it.avgCostMinor);
  const data: Prisma.InventoryItemUpdateInput = { onHand: after };
  let unit: number | null = null;
  if (p.costMinor != null && p.quantity > 0) {
    const held = Math.max(before, 0);
    unit = Number(p.costMinor) / p.quantity;
    const nextAvg = held + p.quantity > 0 ? (held * prevAvg + Number(p.costMinor)) / (held + p.quantity) : unit;
    Object.assign(data, {
      avgCostMinor: BigInt(Math.round(nextAvg)),
      unitCostMinor: BigInt(Math.round(unit)),
      lastPurchaseMinor: BigInt(Math.round(unit)),
      lastPurchasedAt: new Date(),
    });
    if (p.supplierId && !it.supplierId) data.supplier = { connect: { id: p.supplierId } };
  }
  await tx.inventoryItem.update({ where: { id: p.itemId }, data });
  const mov = await tx.stockMovement.create({
    data: {
      itemId: p.itemId,
      type: 'STOCK_IN',
      quantity: p.quantity,
      balanceAfter: after,
      department: it.department,
      reference: p.reference ?? null,
      notes: p.notes ?? null,
      costMinor: p.costMinor ?? null,
      currency: it.currency,
      supplierId: p.supplierId ?? null,
      requisitionId: p.requisitionId ?? null,
      expenseId: p.expenseId ?? null,
      recordedById: p.actor.id,
      recordedByName: p.actor.name,
    },
  });
  const res = { item: it, before, after, movementId: mov.id, unit, prevAvg };
  await flagPriceJump(tx, res, p.quantity, p.reference);
  return res;
}

async function flagPriceJump(tx: Prisma.TransactionClient, r: { item: { id: string; name: string; unit: string; currency: string }; unit: number | null; prevAvg: number; movementId: string }, quantity: number, reference?: string | null) {
  if (r.unit == null || r.prevAvg <= 0 || r.unit <= r.prevAvg * (1 + PRICE_JUMP_PERCENT / 100)) return;
  const it = r.item;
  const c = it.currency === 'USD' ? 'USD' : 'UGX';
  const m = (n: number) => formatMoney(BigInt(Math.round(n)), c);
  const today = new Date(`${hotelToday()}T00:00:00Z`);
  const pct = Math.round(((r.unit - r.prevAvg) / r.prevAvg) * 100);
  const key = { kind: 'PRICE_JUMP' as const, subjectKey: it.id, periodFrom: today, periodTo: today };
  const body = {
    itemId: it.id,
    severity: pct >= 30 ? 'BAD' : 'WARN',
    title: `${it.name} cost ${pct}% more than usual`,
    detail: `Paid ${m(r.unit)} per ${it.unit.toLowerCase()} (${quantity} ${it.unit.toLowerCase()}${reference ? `, ${reference}` : ''}); the average so far was ${m(r.prevAvg)}. Check the supplier's price or the quantity entered.`,
    valueMinor: BigInt(Math.round((r.unit - r.prevAvg) * quantity)),
    currency: c as 'UGX' | 'USD',
    data: { unit: Math.round(r.unit), avg: Math.round(r.prevAvg), quantity, movementId: r.movementId },
  };
  await tx.stockInsight.upsert({ where: { kind_subjectKey_periodFrom_periodTo: key }, create: { ...key, ...body }, update: body });
}
