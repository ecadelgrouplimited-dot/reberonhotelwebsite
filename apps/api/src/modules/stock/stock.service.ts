import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { z } from 'zod';
import type {
  ItemStoryDTO,
  MenuMarginRowDTO,
  MenuRecipeDTO,
  MoneyByCurrency,
  StockInsightDTO,
  StockInsightKind,
  StockReconDTO,
  StockReconItemDTO,
  zPurchaseRequisitionInput,
  zReceiveRequisitionInput,
  zRecipeInput,
  zRecordWasteInput,
} from '@reberon/contracts';
import { WASTE_REASONS, WASTE_REASON_LABEL } from '@reberon/contracts';
import { formatMoney, hotelToday } from '@reberon/utils';
import type { Prisma } from '@reberon/db';
import { PrismaService } from '../../common/prisma.service.js';
import { AuditService } from '../../common/audit.service.js';
import { has, type AuthUser } from '../../common/auth.js';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors.js';
import { OperationsService } from '../operations/operations.service.js';
import { PRICE_JUMP_PERCENT, stockIn } from './costing.js';

type Tx = Prisma.TransactionClient;
type Cur = 'UGX' | 'USD';

/** Kampala is UTC+3 all year. */
const kStart = (d: string) => new Date(`${d}T00:00:00+03:00`);
const kDay = (t: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(t);
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const zero = (): Record<Cur, bigint> => ({ UGX: 0n, USD: 0n });
const out = (m: Record<Cur, bigint>): MoneyByCurrency => ({ UGX: m.UGX.toString(), USD: m.USD.toString() });
const cur = (c: string): Cur => (c === 'USD' ? 'USD' : 'UGX');
const money = (minor: bigint | number, c: string) => formatMoney(BigInt(Math.round(Number(minor))), cur(c));
const qtyText = (n: number, unit: string) => `${Number.isInteger(r3(n)) ? r3(n) : r3(n).toFixed(r3(n) < 10 ? 2 : 1)} ${unit.toLowerCase()}`;
const WASTE = new Set<string>(WASTE_REASONS);

/** The categories whose stock is used up (linen and fixed assets are not consumed). */
/** Stock that is used up: every category except linen (it goes round the laundry) and fixed assets.
 *  Custom categories from Inventory → Categories count as used up too (ADR-088). */
const NOT_CONSUMED = ['LINEN_GYM', 'LINEN_ROOM', 'FIXED_ASSET'];

/** Thresholds for the automatic findings. */
const GAP_PERCENT_WARN = 5;
const GAP_PERCENT_BAD = 10;
const GAP_VALUE_BAD = 20_000n; // UGX
const COUNT_GRACE_MS = 2 * 86_400_000;

@Injectable()
export class StockService {
  private readonly log = new Logger('StockService');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ops: OperationsService,
  ) {}

  /* ───────────────────────── costing ───────────────────────── */

  /**
   * Stock arrives: onHand goes up, the weighted average cost moves, and the movement carries
   * what was paid. Without a price, the line is valued at the current average (no change to it).
   */
  /** Stock arrives (costed; a price jump is flagged inside stockIn). */
  async receive(
    tx: Tx,
    p: { itemId: string; quantity: number; costMinor?: bigint | null; supplierId?: string | null; requisitionId?: string | null; expenseId?: string | null; reference?: string | null; notes?: string | null; actor: AuthUser },
  ) {
    const r = await stockIn(tx, p);
    return { before: r.before, after: r.after, movementId: r.movementId, name: r.item.name, sku: r.item.sku };
  }

  /* ───────────────────────── waste ───────────────────────── */

  async recordWaste(input: z.infer<typeof zRecordWasteInput>, actor: AuthUser) {
    const res = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "InventoryItem" WHERE id = ${input.itemId}::uuid FOR UPDATE`;
      const it = await tx.inventoryItem.findUnique({ where: { id: input.itemId } });
      if (!it) throw notFound('Inventory item');
      if (input.quantity > it.onHand) throw badRequest(`Only ${it.onHand} ${it.unit.toLowerCase()} of ${it.name} are on hand`);
      const after = it.onHand - input.quantity;
      await tx.inventoryItem.update({ where: { id: it.id }, data: { onHand: after } });
      const mov = await tx.stockMovement.create({
        data: {
          itemId: it.id,
          type: 'DAMAGED_LOST',
          quantity: input.quantity,
          balanceAfter: after,
          department: it.department,
          reason: input.reason,
          notes: input.notes ?? null,
          costMinor: it.avgCostMinor * BigInt(input.quantity),
          currency: it.currency,
          recordedById: actor.id,
          recordedByName: actor.name,
        },
      });
      await this.audit.record(
        {
          actor,
          action: 'stock.waste',
          entityType: 'InventoryItem',
          entityId: it.id,
          summary: `Recorded ${input.quantity} ${it.unit.toLowerCase()} of ${it.name} as ${WASTE_REASON_LABEL[input.reason].toLowerCase()} (${money(it.avgCostMinor * BigInt(input.quantity), it.currency)})${input.notes ? `: ${input.notes}` : ''}`,
          after: { movementId: mov.id, quantity: input.quantity, reason: input.reason },
        },
        tx,
      );
      return { id: mov.id, itemId: it.id, onHand: after };
    });
    return res;
  }

  /* ───────────────────────── recipes ───────────────────────── */

  supplierNames() {
    return this.prisma.supplier.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  }

  async menu(): Promise<MenuRecipeDTO[]> {
    const items = await this.prisma.posItem.findMany({
      where: { clubService: null, archivedAt: null },
      include: { category: { include: { outlet: true } }, recipe: { include: { inventoryItem: true } } },
      orderBy: [{ category: { outlet: { name: 'asc' } } }, { category: { sortOrder: 'asc' } }, { name: 'asc' }],
    });
    return items.map((p) => this.menuRow(p));
  }

  private menuRow(p: Prisma.PosItemGetPayload<{ include: { category: { include: { outlet: true } }; recipe: { include: { inventoryItem: true } } } }>): MenuRecipeDTO {
    const lines = p.recipe.map((l) => {
      const q = Number(l.quantity);
      return {
        inventoryItemId: l.inventoryItemId,
        itemName: l.inventoryItem.name,
        unit: l.inventoryItem.unit,
        quantity: q,
        costMinor: String(Math.round(q * Number(l.inventoryItem.avgCostMinor))),
        currency: l.inventoryItem.currency,
        note: l.note,
      };
    });
    const cost = lines.reduce((a, l) => a + Number(l.costMinor), 0);
    const price = Number(p.priceMinorUGX);
    return {
      posItemId: p.id,
      name: p.name,
      outletName: p.category.outlet.name,
      categoryName: p.category.name,
      priceMinor: p.priceMinorUGX.toString(),
      currency: 'UGX',
      lines,
      costMinor: String(cost),
      foodCostPercent: price > 0 && lines.length ? Math.round((cost / price) * 1000) / 10 : null,
      marginMinor: String(price - cost),
    };
  }

  async setRecipe(posItemId: string, input: z.infer<typeof zRecipeInput>, actor: AuthUser): Promise<MenuRecipeDTO> {
    const p = await this.prisma.posItem.findUnique({ where: { id: posItemId } });
    if (!p) throw notFound('Menu item');
    const ids = [...new Set(input.lines.map((l) => l.inventoryItemId))];
    if (ids.length !== input.lines.length) throw badRequest('Each stock item can appear once in a recipe');
    const found = await this.prisma.inventoryItem.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, unit: true } });
    if (found.length !== ids.length) throw notFound('Stock item');
    const name = new Map(found.map((f) => [f.id, f]));
    const lines = input.lines.map((l) => ({ ...l, quantity: r3(l.quantity) })).filter((l) => l.quantity > 0);
    await this.prisma.$transaction(async (tx) => {
      await tx.recipeLine.deleteMany({ where: { posItemId } });
      if (lines.length) await tx.recipeLine.createMany({ data: lines.map((l) => ({ posItemId, inventoryItemId: l.inventoryItemId, quantity: l.quantity, note: l.note ?? null })) });
      // The till takes stock off live only for a one-unit recipe (a bottle); the rest is reconciled from sales.
      const live = lines.length === 1 && lines[0]!.quantity === 1 ? lines[0]!.inventoryItemId : null;
      await tx.posItem.update({ where: { id: posItemId }, data: { inventoryItemId: live } });
      await this.audit.record(
        {
          actor,
          action: 'stock.recipe',
          entityType: 'PosItem',
          entityId: posItemId,
          summary: lines.length ? `Recipe for ${p.name}: ${lines.map((l) => `${r3(l.quantity)} ${name.get(l.inventoryItemId)!.unit.toLowerCase()} ${name.get(l.inventoryItemId)!.name}`).join(' + ')}` : `Removed the recipe for ${p.name}`,
          after: { lines },
        },
        tx,
      );
    });
    const fresh = await this.prisma.posItem.findUniqueOrThrow({ where: { id: posItemId }, include: { category: { include: { outlet: true } }, recipe: { include: { inventoryItem: true } } } });
    return this.menuRow(fresh);
  }

  /* ───────────────────────── requisition: bought & received ───────────────────────── */

  async purchaseRequisition(id: string, input: z.infer<typeof zPurchaseRequisitionInput>, actor: AuthUser) {
    if (!has(actor, 'requisitions:approve')) throw forbidden('Only an approver can record what was bought');
    const req = await this.prisma.requisition.findUnique({ where: { id }, include: { items: true } });
    if (!req) throw notFound('Requisition');
    if (req.status !== 'DIRECTOR_APPROVED') throw badRequest(req.status === 'PURCHASED' ? 'Already recorded as bought' : 'The director must approve it first');
    if (input.supplierId && !(await this.prisma.supplier.findUnique({ where: { id: input.supplierId } }))) throw notFound('Supplier');
    const byId = new Map(req.items.map((i) => [i.id, i]));
    for (const l of input.lines) if (!byId.has(l.id)) throw badRequest('A line does not belong to this requisition');
    const now = new Date();
    const total = input.lines.reduce((a, l) => a + BigInt(l.actualTotalMinor), 0n);
    await this.prisma.$transaction(async (tx) => {
      for (const l of input.lines) {
        const it = byId.get(l.id)!;
        const qty = l.quantity ?? it.quantityApproved ?? it.quantityRequested;
        await tx.requisitionItem.update({
          where: { id: l.id },
          data: { actualTotalMinor: BigInt(l.actualTotalMinor), actualUnitMinor: qty > 0 ? BigInt(Math.round(Number(l.actualTotalMinor) / qty)) : null, quantityApproved: qty, supplierId: input.supplierId ?? null },
        });
      }
      await tx.requisition.update({
        where: { id },
        data: {
          status: 'PURCHASED',
          purchasedById: actor.id,
          purchasedBy: actor.name,
          purchasedAt: now,
          supplierId: input.supplierId ?? null,
          receiptMediaId: input.receiptMediaId ?? null,
          totalActualMinor: total,
          ...(input.notes ? { notes: `${req.notes ? `${req.notes}\n` : ''}Bought: ${input.notes}` } : {}),
        },
      });
      const est = req.totalEstimatedMinor;
      await this.audit.record(
        {
          actor,
          action: 'requisition.purchased',
          entityType: 'Requisition',
          entityId: id,
          summary: `Requisition ${req.number} bought for ${money(total, req.currency)} (estimated ${money(est, req.currency)}${est > 0n ? `, ${total >= est ? '+' : ''}${Math.round((Number(total - est) / Number(est)) * 100)}%` : ''})`,
          after: { lines: input.lines, supplierId: input.supplierId ?? null },
        },
        tx,
      );
    });
    return this.ops.getRequisition(id);
  }

  async receiveRequisition(id: string, input: z.infer<typeof zReceiveRequisitionInput>, actor: AuthUser) {
    if (!has(actor, 'inventory:manage') && !has(actor, 'requisitions:approve')) throw forbidden('Only the store or an approver can receive stock');
    const req = await this.prisma.requisition.findUnique({ where: { id }, include: { items: true } });
    if (!req) throw notFound('Requisition');
    if (req.status !== 'PURCHASED' && req.status !== 'DIRECTOR_APPROVED') throw badRequest(req.status === 'RECEIVED' ? 'Already received' : 'Only an approved or bought requisition can be received');
    const byId = new Map(req.items.map((i) => [i.id, i]));
    for (const l of input.lines) if (!byId.has(l.id)) throw badRequest('A line does not belong to this requisition');
    const got = new Map(input.lines.map((l) => [l.id, l.quantityReceived]));
    const paid = (i: (typeof req.items)[number]) => i.actualTotalMinor ?? i.totalEstimatedMinor;
    const total = req.items.reduce((a, i) => a + paid(i), 0n);

    // The money, as an expense — so cash, costs and stock tell the same story.
    let expenseId: string | null = null;
    if (input.createExpense && total > 0n) {
      const category = req.department === 'BAR' ? 'COGS_BEVERAGE' : req.department === 'KITCHEN' ? 'COGS_FOOD' : req.department === 'HOUSEKEEPING' ? 'HOUSEKEEPING_AMENITIES' : req.department === 'MAINTENANCE' ? 'MAINTENANCE_REPAIRS' : 'ADMIN_GENERAL';
      const exp = await this.ops.createExpense(
        {
          department: req.department,
          category,
          title: `${req.title} (${req.number})`.slice(0, 180),
          description: req.items.map((i) => `${got.get(i.id) ?? i.quantityApproved ?? i.quantityRequested} ${i.unit.toLowerCase()} ${i.itemName}`).join(', ').slice(0, 1000),
          supplierId: req.supplierId,
          vendor: null,
          amountMinor: total.toString(),
          currency: req.currency,
          paymentMethod: input.paymentMethod,
          paymentStatus: input.paymentStatus,
          referenceNumber: req.number,
        },
        actor,
      );
      expenseId = exp.id;
    }

    const now = new Date();
    const over: string[] = [];
    const short: string[] = [];
    await this.prisma.$transaction(async (tx) => {
      for (const i of req.items) {
        const q = got.get(i.id) ?? i.quantityApproved ?? i.quantityRequested;
        const ordered = i.quantityApproved ?? i.quantityRequested;
        if (q > ordered) over.push(`${i.itemName} ${q}/${ordered}`);
        if (q < ordered) short.push(`${i.itemName} ${q}/${ordered}`);
        await tx.requisitionItem.update({ where: { id: i.id }, data: { quantityReceived: q, receivedAt: now } });
        if (i.inventoryItemId && q > 0) {
          await this.receive(tx, {
            itemId: i.inventoryItemId,
            quantity: q,
            costMinor: paid(i),
            supplierId: i.supplierId ?? req.supplierId,
            requisitionId: req.id,
            expenseId,
            reference: req.number,
            notes: `Requisition ${req.number} received${q !== ordered ? ` (${q} of ${ordered})` : ''}`,
            actor,
          });
        }
      }
      await tx.requisition.update({ where: { id }, data: { status: 'RECEIVED', receivedById: actor.id, receivedBy: actor.name, receivedAt: now, expenseId, totalActualMinor: total } });
      if (over.length) {
        const today = hotelToday();
        await this.upsertInsight(tx, {
          kind: 'OVER_ORDER',
          subjectKey: req.id,
          from: today,
          to: today,
          severity: 'WARN',
          title: `${req.number}: more arrived than was approved`,
          detail: `Received more than approved: ${over.join(', ')}. Check the delivery note and who agreed the extra.`,
          currency: req.currency,
          data: { requisitionId: req.id, over },
        });
      }
      await this.audit.record(
        {
          actor,
          action: 'requisition.received',
          entityType: 'Requisition',
          entityId: id,
          summary: `Requisition ${req.number} received into stock${short.length ? ` — short: ${short.join(', ')}` : ''}${over.length ? ` — over: ${over.join(', ')}` : ''}${expenseId ? `; expense recorded (${money(total, req.currency)})` : ''}`,
          after: { lines: input.lines, expenseId },
        },
        tx,
      );
    });
    return this.ops.getRequisition(id);
  }

  /* ───────────────────────── reconciliation ───────────────────────── */

  async reconcile(from: string, to: string, department?: string): Promise<StockReconDTO> {
    if (from > to) throw badRequest('The start date is after the end date');
    const ts = kStart(from);
    const te = kStart(plus(to, 1));
    // A count taken within two days after the period (e.g. Monday morning) still closes it.
    const grace = new Date(te.getTime() + COUNT_GRACE_MS);
    const days = daysBetween(from, to);
    const prevFrom = plus(from, -days);

    const items = await this.prisma.inventoryItem.findMany({
      where: { category: { notIn: NOT_CONSUMED }, ...(department ? { department: department as never } : {}) },
      include: { recipeLines: true },
      orderBy: { name: 'asc' },
    });
    const ids = items.map((i) => i.id);
    const [movements, sales, recipes, insights] = await Promise.all([
      this.prisma.stockMovement.findMany({ where: { itemId: { in: ids } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], include: { supplier: { select: { name: true } } } }),
      this.prisma.posOrderItem.findMany({
        where: { order: { status: { not: 'CANCELLED' }, settledAt: { gte: ts, lt: grace } } },
        select: { itemId: true, itemName: true, quantity: true, totalMinor: true, order: { select: { settledAt: true, currency: true, subtotalMinor: true, totalMinor: true, outlet: { select: { name: true } } } } },
      }),
      this.prisma.recipeLine.findMany({ include: { inventoryItem: { select: { id: true, avgCostMinor: true, name: true } }, posItem: { select: { id: true, name: true, category: { select: { outlet: { select: { name: true } } } } } } } }),
      this.listInsights({ from, to }),
    ]);

    /* sales by menu item (net of bill discounts, shared pro rata) */
    const sold = new Map<string, { name: string; outlet: string; currency: Cur; qty: number; revenue: number }>();
    /** Each sale's pull on the store, with its time — so a count can be compared with the sales before it */
    const salesAt: { posItemId: string; qty: number; at: number }[] = [];
    for (const s of sales) {
      salesAt.push({ posItemId: s.itemId, qty: s.quantity, at: s.order.settledAt!.getTime() });
      if (s.order.settledAt! >= te) continue;
      const c = cur(s.order.currency);
      const k = `${s.itemId}|${c}`;
      const share = s.order.subtotalMinor > 0n ? Number(s.order.totalMinor) / Number(s.order.subtotalMinor) : 1;
      const row = sold.get(k) ?? { name: s.itemName, outlet: s.order.outlet.name, currency: c, qty: 0, revenue: 0 };
      row.qty += s.quantity;
      row.revenue += Number(s.totalMinor) * share;
      sold.set(k, row);
    }
    const recipeOf = new Map<string, typeof recipes>();
    for (const r of recipes) recipeOf.set(r.posItemId, [...(recipeOf.get(r.posItemId) ?? []), r]);
    const pulls = new Map<string, { at: number; qty: number }[]>();
    for (const x of salesAt) for (const l of recipeOf.get(x.posItemId) ?? []) pulls.set(l.inventoryItemId, [...(pulls.get(l.inventoryItemId) ?? []), { at: x.at, qty: Number(l.quantity) * x.qty }]);
    const portionCost = (posItemId: string) => (recipeOf.get(posItemId) ?? []).reduce((a, l) => a + Number(l.quantity) * Number(l.inventoryItem.avgCostMinor), 0);

    /* what each stock item should have been used for, and the revenue it helped earn (UGX) */
    const should = new Map<string, number>();
    const revenueOf = new Map<string, number>();
    const usedIn = new Map<string, Map<string, { posItemId: string; name: string; sold: number; perPortion: number }>>();
    for (const [k, s] of sold) {
      const posItemId = k.split('|')[0]!;
      const lines = recipeOf.get(posItemId) ?? [];
      if (!lines.length) continue;
      const total = portionCost(posItemId);
      for (const l of lines) {
        const q = Number(l.quantity);
        should.set(l.inventoryItemId, (should.get(l.inventoryItemId) ?? 0) + q * s.qty);
        if (s.currency === 'UGX') {
          const lineCost = q * Number(l.inventoryItem.avgCostMinor);
          const share = total > 0 ? lineCost / total : 1 / lines.length;
          revenueOf.set(l.inventoryItemId, (revenueOf.get(l.inventoryItemId) ?? 0) + s.revenue * share);
        }
        const m = usedIn.get(l.inventoryItemId) ?? new Map();
        const prev = m.get(posItemId);
        m.set(posItemId, { posItemId, name: s.name, sold: (prev?.sold ?? 0) + s.qty, perPortion: q });
        usedIn.set(l.inventoryItemId, m);
      }
    }

    /* walk each item's movements */
    const movesOf = new Map<string, typeof movements>();
    for (const m of movements) movesOf.set(m.itemId, [...(movesOf.get(m.itemId) ?? []), m]);
    const tot = { stock: zero(), purchases: zero(), should: zero(), waste: zero(), gap: zero() };
    const rows: StockReconItemDTO[] = [];
    for (const it of items) {
      const c = cur(it.currency);
      const avg = Number(it.avgCostMinor);
      const ms = movesOf.get(it.id) ?? [];
      // Balance before each movement: the previous movement's balance; the very first is worked back from its own change.
      const withBefore = ms.map((m, i) => {
        const before = i > 0 ? ms[i - 1]!.balanceAfter : m.type === 'ADJUSTMENT' ? (m.expectedQty ?? m.balanceAfter) : m.type === 'STOCK_IN' || m.type === 'LAUNDRY_RETURN' ? m.balanceAfter - m.quantity : m.balanceAfter + m.quantity;
        return { ...m, before };
      });
      const beforeP = withBefore.filter((m) => m.createdAt < ts);
      const inP = withBefore.filter((m) => m.createdAt >= ts && m.createdAt < te);
      const afterP = withBefore.filter((m) => m.createdAt >= te);
      const opening = beforeP.length ? beforeP[beforeP.length - 1]!.balanceAfter : inP.length ? inP[0]!.before : afterP.length ? afterP[0]!.before : it.onHand;
      const closing = inP.length ? inP[inP.length - 1]!.balanceAfter : opening;

      const receipts = inP.filter((m) => m.type === 'STOCK_IN');
      const received = receipts.reduce((a, m) => a + m.quantity, 0);
      const receivedValue = receipts.reduce((a, m) => a + Number(m.costMinor ?? BigInt(Math.round(m.quantity * avg))), 0);
      const wasteMoves = inP.filter((m) => m.type === 'DAMAGED_LOST' || (m.type === 'STOCK_OUT' && m.reason && WASTE.has(m.reason)));
      const wasted = wasteMoves.reduce((a, m) => a + (m.before - m.balanceAfter), 0);
      const wastedValue = wasteMoves.reduce((a, m) => a + Number(m.costMinor ?? BigInt(Math.round((m.before - m.balanceAfter) * avg))), 0);
      const byReason = new Map<string, number>();
      for (const m of wasteMoves) byReason.set(m.reason ?? 'OTHER', (byReason.get(m.reason ?? 'OTHER') ?? 0) + (m.before - m.balanceAfter));
      const isWaste = (m: (typeof withBefore)[number]) => m.type === 'DAMAGED_LOST' || (m.type === 'STOCK_OUT' && !!m.reason && WASTE.has(m.reason));
      const isCount = (m: (typeof withBefore)[number]) => !!m.countSessionId || m.reason === 'COUNT' || m.reference === 'STOCK_COUNT' || (m.type === 'ADJUSTMENT' && /stock count/i.test(m.notes ?? ''));
      // Net of everything operational: till sales, issues, and stock put back when a bill is cancelled.
      const issued = inP.filter((m) => m.type !== 'STOCK_IN' && !isWaste(m) && !isCount(m)).reduce((a, m) => a + (m.before - m.balanceAfter), 0);

      /*
       * The count that closes the period: the last one inside it, else the first one just after.
       * A count that found no difference leaves no movement, only lastCountedAt.
       */
      const countTimes = withBefore.filter((m) => isCount(m) && m.createdAt >= ts && m.createdAt < grace).map((m) => m.createdAt.getTime());
      // (Adding an item stamps lastCountedAt too — that is not a count.)
      const realCount = it.lastCountedAt && it.lastCountedAt.getTime() - it.createdAt.getTime() > 60_000;
      if (realCount && it.lastCountedAt! >= ts && it.lastCountedAt! < grace) countTimes.push(it.lastCountedAt!.getTime());
      const inside = countTimes.filter((t) => t < te.getTime());
      const tc = inside.length ? Math.max(...inside) : countTimes.length ? Math.min(...countTimes) : null;
      const counted = tc != null;
      const upTo = (t: number) => withBefore.filter((m) => m.createdAt >= ts && m.createdAt.getTime() <= t);
      const balanceAt = (t: number) => {
        const before = withBefore.filter((m) => m.createdAt.getTime() <= t);
        return before.length ? before[before.length - 1]!.balanceAfter : opening;
      };

      const shouldUse = r3(should.get(it.id) ?? 0);
      let didUse: number;
      let expectedClosing: number;
      let gap = 0;
      let shownClosing = closing;
      let gapBase = shouldUse;
      if (tc != null) {
        // Everything measured up to the moment of the count, so sales after it are not mistaken for losses.
        const ms2 = upTo(tc);
        const recv = ms2.filter((m) => m.type === 'STOCK_IN').reduce((a, m) => a + m.quantity, 0);
        const lost = ms2.filter(isWaste).reduce((a, m) => a + (m.before - m.balanceAfter), 0);
        const countBal = balanceAt(tc);
        const should2 = r3((pulls.get(it.id) ?? []).filter((x) => x.at >= ts.getTime() && x.at <= tc).reduce((a, x) => a + x.qty, 0));
        didUse = r3(opening + recv - countBal - lost);
        expectedClosing = r3(opening + recv - should2 - lost);
        gap = r3(didUse - should2);
        shownClosing = countBal;
        gapBase = should2;
      } else {
        // Without a count the books only know what the till took off — the gap is not knowable yet.
        didUse = r3(opening + received - closing - wasted);
        expectedClosing = r3(opening + received - Math.max(shouldUse, issued) - wasted);
      }
      const gapValue = Math.round(gap * avg);
      const gapPercent = counted && gapBase > 0 ? Math.round((gap / gapBase) * 1000) / 10 : null;

      /* prices paid per stock unit */
      const priced = receipts.filter((m) => m.costMinor != null && m.quantity > 0).map((m) => ({ unit: Number(m.costMinor) / m.quantity, qty: m.quantity, cost: Number(m.costMinor) }));
      const prevPriced = withBefore.filter((m) => m.type === 'STOCK_IN' && m.costMinor != null && m.quantity > 0 && m.createdAt >= kStart(prevFrom) && m.createdAt < ts);
      const wavg = (xs: { qty: number; cost: number }[]) => (xs.length ? xs.reduce((a, x) => a + x.cost, 0) / xs.reduce((a, x) => a + x.qty, 0) : null);
      const pAvg = wavg(priced);
      const prevAvg = wavg(prevPriced.map((m) => ({ qty: m.quantity, cost: Number(m.costMinor) })));
      const s = (n: number | null) => (n == null ? null : String(Math.round(n)));
      const price = {
        first: s(priced[0]?.unit ?? null),
        last: s(priced[priced.length - 1]?.unit ?? null),
        min: s(priced.length ? Math.min(...priced.map((x) => x.unit)) : null),
        max: s(priced.length ? Math.max(...priced.map((x) => x.unit)) : null),
        avg: s(pAvg),
        previousAvg: s(prevAvg),
        changePercent: pAvg != null && prevAvg ? Math.round(((pAvg - prevAvg) / prevAvg) * 1000) / 10 : null,
      };

      const usePerDay = (counted ? didUse : Math.max(shouldUse, issued)) / days;
      const daysOfCover = usePerDay > 0 ? Math.round((it.onHand / usePerDay) * 10) / 10 : null;
      const lowStock = it.onHand <= it.parLevel;
      const hasActivity = ms.length > 0 || shouldUse > 0;

      let status: StockReconItemDTO['status'] = 'OK';
      if (!hasActivity) status = 'NO_DATA';
      else if (counted && gap > 0 && BigInt(gapValue) >= GAP_VALUE_BAD && (gapPercent == null || gapPercent > GAP_PERCENT_BAD)) status = 'PROBLEM';
      else if ((counted && gap > 0 && (gapPercent == null ? gapValue > 0 : gapPercent > GAP_PERCENT_WARN)) || lowStock || (price.changePercent ?? 0) > PRICE_JUMP_PERCENT || (!counted && shouldUse > 0)) status = 'WATCH';

      const u = it.unit;
      const parts: string[] = [];
      if (received) parts.push(`Bought ${qtyText(received, u)}${it.packUnit && it.packSize ? ` (${r3(received / it.packSize)} ${it.packUnit.toLowerCase()}${r3(received / it.packSize) === 1 || /s$/i.test(it.packUnit) ? '' : 's'})` : ''} for ${money(receivedValue, c)}`);
      if (shouldUse) parts.push(`sales explain ${qtyText(shouldUse, u)}`);
      if (counted) parts.push(gap > 0 ? `${qtyText(gap, u)} (${money(gapValue, c)}) is unaccounted for` : gap < 0 ? `${qtyText(-gap, u)} more is left than sales suggest (check recipes or unrecorded deliveries)` : 'the count matches sales');
      else if (shouldUse || issued) parts.push(`${realCount ? `not counted since ${kDay(it.lastCountedAt!)}` : 'never counted'} — about ${qtyText(Math.max(0, expectedClosing), u)} should be left`);
      if (tc != null) parts.push(`counted ${kDay(new Date(tc))}${tc >= te.getTime() ? ' (just after the period)' : ''}`);
      if (wasted) parts.push(`${qtyText(wasted, u)} written off`);
      if (lowStock && hasActivity) parts.push(`below the reorder level (${it.onHand} of ${it.parLevel})`);
      const story = parts.length ? `${parts.join('; ')}.`.replace(/^./, (x) => x.toUpperCase()) : 'No movement in this period.';

      tot.stock[c] += BigInt(Math.round(it.onHand * avg));
      tot.purchases[c] += BigInt(Math.round(receivedValue));
      tot.should[c] += BigInt(Math.round(shouldUse * avg));
      tot.waste[c] += BigInt(Math.round(wastedValue));
      if (gap > 0) tot.gap[c] += BigInt(gapValue);

      rows.push({
        itemId: it.id,
        sku: it.sku,
        name: it.name,
        category: it.category,
        department: it.department,
        unit: it.unit,
        packUnit: it.packUnit,
        packSize: it.packSize,
        currency: c,
        avgCostMinor: it.avgCostMinor.toString(),
        opening,
        received,
        receivedValueMinor: String(Math.round(receivedValue)),
        wasted,
        wastedValueMinor: String(Math.round(wastedValue)),
        wasteByReason: [...byReason].map(([reason, quantity]) => ({ reason, quantity })),
        issued,
        shouldUse,
        shouldUseValueMinor: String(Math.round(shouldUse * avg)),
        didUse,
        closing: shownClosing,
        expectedClosing,
        closingCounted: counted,
        lastCountedAt: tc != null ? new Date(tc).toISOString() : (it.lastCountedAt?.toISOString() ?? null),
        gap,
        gapValueMinor: String(gapValue),
        gapPercent,
        price,
        revenueMinor: String(Math.round(revenueOf.get(it.id) ?? 0)),
        menuItems: [...(usedIn.get(it.id)?.values() ?? [])].sort((a, b) => b.sold - a.sold),
        daysOfCover,
        onHand: it.onHand,
        parLevel: it.parLevel,
        status,
        story,
      });
    }

    /* menu margins */
    const menu: MenuMarginRowDTO[] = [...sold].map(([k, s]) => {
      const posItemId = k.split('|')[0]!;
      const has = (recipeOf.get(posItemId) ?? []).length > 0;
      const cost = s.currency === 'UGX' ? portionCost(posItemId) * s.qty : 0;
      return {
        posItemId,
        name: s.name,
        outletName: s.outlet,
        currency: s.currency,
        sold: s.qty,
        revenueMinor: String(Math.round(s.revenue)),
        costMinor: String(Math.round(cost)),
        marginMinor: String(Math.round(s.revenue - cost)),
        foodCostPercent: has && s.revenue > 0 && s.currency === 'UGX' ? Math.round((cost / s.revenue) * 1000) / 10 : null,
        hasRecipe: has,
      };
    }).sort((a, b) => Number(b.revenueMinor) - Number(a.revenueMinor));
    const menuRevenue = zero();
    const menuCost = zero();
    for (const m of menu) {
      menuRevenue[cur(m.currency)] += BigInt(m.revenueMinor);
      if (m.hasRecipe) menuCost[cur(m.currency)] += BigInt(m.costMinor);
    }
    const recipeRevenueUGX = menu.filter((m) => m.hasRecipe && m.currency === 'UGX').reduce((a, m) => a + Number(m.revenueMinor), 0);

    return {
      from,
      to,
      generatedAt: new Date().toISOString(),
      totals: {
        stockValue: out(tot.stock),
        purchases: out(tot.purchases),
        shouldUseValue: out(tot.should),
        wasteValue: out(tot.waste),
        gapValue: out(tot.gap),
        menuRevenue: out(menuRevenue),
        menuCost: out(menuCost),
        foodCostPercent: recipeRevenueUGX > 0 ? Math.round((Number(menuCost.UGX) / recipeRevenueUGX) * 1000) / 10 : null,
        itemsToReorder: rows.filter((r) => r.onHand <= r.parLevel && r.status !== 'NO_DATA').length,
        itemsWithGap: rows.filter((r) => r.closingCounted && r.gap > 0 && (r.status === 'PROBLEM' || r.status === 'WATCH')).length,
        menuItemsWithoutRecipe: menu.filter((m) => !m.hasRecipe).length,
      },
      items: rows.sort((a, b) => ({ PROBLEM: 0, WATCH: 1, OK: 2, NO_DATA: 3 })[a.status] - ({ PROBLEM: 0, WATCH: 1, OK: 2, NO_DATA: 3 })[b.status] || Number(b.receivedValueMinor) - Number(a.receivedValueMinor)),
      menu,
      insights,
    };
  }

  /** One stock item, in detail: its numbers, every purchase price, its suppliers and its movements. */
  async itemStory(itemId: string, from: string, to: string): Promise<ItemStoryDTO> {
    const it = await this.prisma.inventoryItem.findUnique({ where: { id: itemId } });
    if (!it) throw notFound('Inventory item');
    const recon = !NOT_CONSUMED.includes(it.category) ? await this.reconcile(from, to) : null;
    const moves = await this.prisma.stockMovement.findMany({ where: { itemId }, orderBy: { createdAt: 'desc' }, take: 400, include: { supplier: { select: { id: true, name: true } } } });
    const buys = moves.filter((m) => m.type === 'STOCK_IN' && m.costMinor != null && m.quantity > 0).reverse();
    const sup = new Map<string, { supplierId: string | null; name: string; purchases: number; quantity: number; cost: number; last: number; lastAt: Date }>();
    for (const b of buys) {
      const k = b.supplierId ?? 'none';
      const unit = Number(b.costMinor) / b.quantity;
      const row = sup.get(k) ?? { supplierId: b.supplierId, name: b.supplier?.name ?? 'Supplier not recorded', purchases: 0, quantity: 0, cost: 0, last: unit, lastAt: b.createdAt };
      row.purchases += 1;
      row.quantity += b.quantity;
      row.cost += Number(b.costMinor);
      row.last = unit;
      row.lastAt = b.createdAt;
      sup.set(k, row);
    }
    return {
      item: recon?.items.find((r) => r.itemId === itemId) ?? null,
      prices: buys.map((b) => ({ date: kDay(b.createdAt), quantity: b.quantity, unitMinor: String(Math.round(Number(b.costMinor) / b.quantity)), totalMinor: b.costMinor!.toString(), currency: b.currency, supplierName: b.supplier?.name ?? null, reference: b.reference })),
      suppliers: [...sup.values()].map((s) => ({ supplierId: s.supplierId, name: s.name, purchases: s.purchases, quantity: s.quantity, avgUnitMinor: String(Math.round(s.cost / s.quantity)), lastUnitMinor: String(Math.round(s.last)), lastAt: s.lastAt.toISOString() })).sort((a, b) => Number(a.avgUnitMinor) - Number(b.avgUnitMinor)),
      movements: moves.slice(0, 120).map((m) => ({ id: m.id, at: m.createdAt.toISOString(), type: m.type, quantity: m.quantity, balanceAfter: m.balanceAfter, costMinor: m.costMinor?.toString() ?? null, reason: m.reason, reference: m.reference, notes: m.notes, by: m.recordedByName })),
    };
  }

  /* ───────────────────────── automatic findings ───────────────────────── */

  private async upsertInsight(
    tx: Tx | PrismaService,
    i: { kind: StockInsightKind; subjectKey: string; itemId?: string | null; posItemId?: string | null; from: string; to: string; severity: 'INFO' | 'WARN' | 'BAD'; title: string; detail: string; valueMinor?: bigint | null; currency?: string; data?: Record<string, unknown> },
  ) {
    const key = { kind: i.kind, subjectKey: i.subjectKey, periodFrom: new Date(`${i.from}T00:00:00Z`), periodTo: new Date(`${i.to}T00:00:00Z`) };
    const body = { severity: i.severity, title: i.title, detail: i.detail, itemId: i.itemId ?? null, posItemId: i.posItemId ?? null, valueMinor: i.valueMinor ?? null, currency: cur(i.currency ?? 'UGX'), data: (i.data ?? {}) as Prisma.InputJsonValue };
    await tx.stockInsight.upsert({ where: { kind_subjectKey_periodFrom_periodTo: key }, create: { ...key, ...body }, update: body });
  }

  /** Work out the findings for a period and keep them (idempotent: the same finding is updated, not repeated). */
  async refreshInsights(from: string, to: string) {
    const r = await this.reconcile(from, to);
    let n = 0;
    for (const it of r.items) {
      if (it.status === 'NO_DATA') continue;
      if (it.closingCounted && it.gap > 0 && (it.gapPercent == null ? BigInt(it.gapValueMinor) >= GAP_VALUE_BAD : it.gapPercent > GAP_PERCENT_WARN)) {
        await this.upsertInsight(this.prisma, {
          kind: 'VARIANCE', subjectKey: it.itemId, itemId: it.itemId, from, to,
          severity: (it.gapPercent == null || it.gapPercent > GAP_PERCENT_BAD) && BigInt(it.gapValueMinor) >= GAP_VALUE_BAD ? 'BAD' : 'WARN',
          title: `${it.name}: ${qtyText(it.gap, it.unit)} unaccounted for`,
          detail: `${it.story} Used ${qtyText(it.didUse, it.unit)}, sales explain ${qtyText(it.shouldUse, it.unit)}${it.gapPercent != null ? ` (${it.gapPercent}% more)` : ' (no sales with a recipe used it)'}. Check portions, waste not recorded, and the store keys.`,
          valueMinor: BigInt(it.gapValueMinor), currency: it.currency, data: { gap: it.gap, didUse: it.didUse, shouldUse: it.shouldUse },
        });
        n++;
      }
      if (it.onHand <= it.parLevel || (it.daysOfCover != null && it.daysOfCover < 3)) {
        await this.upsertInsight(this.prisma, {
          kind: 'LOW_STOCK', subjectKey: it.itemId, itemId: it.itemId, from: to, to,
          severity: it.onHand === 0 ? 'BAD' : 'WARN',
          title: it.onHand === 0 ? `${it.name} has run out` : `${it.name} is running low`,
          detail: `${it.onHand} ${it.unit.toLowerCase()} on hand (reorder at ${it.parLevel})${it.daysOfCover != null ? `, about ${it.daysOfCover} day${it.daysOfCover === 1 ? '' : 's'} at the current rate` : ''}.`,
          currency: it.currency, data: { onHand: it.onHand, par: it.parLevel, daysOfCover: it.daysOfCover },
        });
        n++;
      }
      if ((it.price.changePercent ?? 0) > PRICE_JUMP_PERCENT) {
        await this.upsertInsight(this.prisma, {
          kind: 'PRICE_JUMP', subjectKey: it.itemId, itemId: it.itemId, from, to, severity: (it.price.changePercent ?? 0) >= 30 ? 'BAD' : 'WARN',
          title: `${it.name} is ${it.price.changePercent}% dearer than the period before`,
          detail: `Average paid ${money(Number(it.price.avg), it.currency)} per ${it.unit.toLowerCase()}, against ${money(Number(it.price.previousAvg), it.currency)} before. Compare suppliers.`,
          currency: it.currency, data: { price: it.price },
        });
        n++;
      }
    }
    // Stock sitting still: value on the shelf, no movement for 30 days.
    const still = await this.prisma.inventoryItem.findMany({ where: { category: { notIn: NOT_CONSUMED }, onHand: { gt: 0 }, movements: { none: { createdAt: { gte: kStart(plus(to, -29)) } } } }, select: { id: true, name: true, onHand: true, unit: true, avgCostMinor: true, currency: true } });
    for (const s of still) {
      const v = s.avgCostMinor * BigInt(s.onHand);
      if (v < 50_000n) continue;
      await this.upsertInsight(this.prisma, { kind: 'DEAD_STOCK', subjectKey: s.id, itemId: s.id, from: plus(to, -29), to, severity: 'INFO', title: `${s.name} has not moved in 30 days`, detail: `${s.onHand} ${s.unit.toLowerCase()} worth about ${money(v, s.currency)} sitting on the shelf. Use it, sell it, or stop buying it.`, valueMinor: v, currency: s.currency });
      n++;
    }
    for (const m of r.menu.filter((x) => !x.hasRecipe && x.sold > 0).slice(0, 25)) {
      await this.upsertInsight(this.prisma, { kind: 'NO_RECIPE', subjectKey: m.posItemId, posItemId: m.posItemId, from, to, severity: 'INFO', title: `${m.name} has no recipe`, detail: `Sold ${m.sold} in the period (${money(Number(m.revenueMinor), m.currency)}) but the system cannot tell what stock it used. Add its recipe.`, currency: m.currency });
      n++;
    }
    return { count: n };
  }

  @Cron('30 0 * * *', { timeZone: 'Africa/Kampala' })
  async nightly() {
    const today = hotelToday();
    const yesterday = plus(today, -1);
    try {
      await this.refreshInsights(yesterday, yesterday);
      await this.refreshInsights(`${yesterday.slice(0, 8)}01`, yesterday);
    } catch (e) {
      this.log.error(`nightly stock reconciliation: ${(e as Error).message}`);
    }
  }

  async listInsights(q: { from?: string; to?: string; open?: boolean } = {}): Promise<StockInsightDTO[]> {
    const rows = await this.prisma.stockInsight.findMany({
      where: {
        ...(q.open ? { acknowledgedAt: null } : {}),
        ...(q.from && q.to ? { periodTo: { gte: new Date(`${q.from}T00:00:00Z`) }, periodFrom: { lte: new Date(`${q.to}T00:00:00Z`) } } : {}),
      },
      orderBy: [{ acknowledgedAt: { sort: 'asc', nulls: 'first' } }, { updatedAt: 'desc' }],
      take: 200,
    });
    // Checks over overlapping periods (a day, the month so far) find the same thing; show only the latest word on each.
    const seen = new Set<string>();
    const latest = [...rows]
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
      .filter((r) => {
        const k = `${r.kind}|${r.subjectKey}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    const rank = (x: { severity: string; acknowledgedAt: Date | null }) => (x.acknowledgedAt ? 10 : 0) + ({ BAD: 0, WARN: 1, INFO: 2 } as Record<string, number>)[x.severity]!;
    latest.sort((a, b) => rank(a) - rank(b));
    return latest.map((r) => ({
      id: r.id,
      kind: r.kind,
      severity: (r.severity as StockInsightDTO['severity']) ?? 'WARN',
      title: r.title,
      detail: r.detail,
      itemId: r.itemId,
      posItemId: r.posItemId,
      periodFrom: r.periodFrom.toISOString().slice(0, 10),
      periodTo: r.periodTo.toISOString().slice(0, 10),
      valueMinor: r.valueMinor?.toString() ?? null,
      currency: r.currency,
      acknowledgedBy: r.acknowledgedBy,
      acknowledgedAt: r.acknowledgedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async acknowledge(id: string, actor: AuthUser) {
    const r = await this.prisma.stockInsight.findUnique({ where: { id } });
    if (!r) throw notFound('Finding');
    if (r.acknowledgedAt) throw conflict('Already acknowledged');
    await this.prisma.stockInsight.update({ where: { id }, data: { acknowledgedAt: new Date(), acknowledgedById: actor.id, acknowledgedBy: actor.name } });
    await this.audit.record({ actor, action: 'stock.insight_ack', entityType: 'StockInsight', entityId: id, summary: `Acknowledged: ${r.title}` });
    return { ok: true };
  }
}
