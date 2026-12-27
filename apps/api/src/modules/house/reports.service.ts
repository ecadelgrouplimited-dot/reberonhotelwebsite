import { Injectable } from '@nestjs/common';
import type { FeedbackScore, HouseReportDTO, MoneyByCurrency } from '@reberon/contracts';
import { PrismaService } from '../../common/prisma.service.js';
import { badRequest } from '../../common/errors.js';
import { BookingService } from '../booking/booking.service.js';
import { day, iso, nightsOf } from '../booking/inventory.service.js';
import { BILL_ITEMS, billByDept } from './sales.js';

type Cur = 'UGX' | 'USD';
const zero = (): Record<Cur, bigint> => ({ UGX: 0n, USD: 0n });
const out = (m: Record<Cur, bigint>): MoneyByCurrency => ({ UGX: m.UGX.toString(), USD: m.USD.toString() });
const SOLD = ['CONFIRMED', 'IN_HOUSE', 'CHECKED_OUT'] as const;
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);

/** Lines that only move money around inside a folio (re-postings when a stay changes, cancellation/no-show reversals). */
export const isMechanical = (d: string) => /reversed|^Night of .* removed|^Re-priced night|^Changed booking/.test(d);

/** Split ADJUSTMENT lines into allowances (money given away) and retention (fees kept). */
export function classifyAdjustments(rows: { description: string; amountMinor: bigint; folio: { currency: string } }[]) {
  const allowances = zero();
  const retention = zero();
  const discounts = zero();
  const credits = zero();
  const writeOffs = zero();
  const cancellationFees = zero();
  const noShow = zero();
  for (const l of rows) {
    const c = l.folio.currency as Cur;
    if (isMechanical(l.description)) continue;
    if (l.amountMinor > 0n && l.description.startsWith('Cancellation fee')) { retention[c] += l.amountMinor; cancellationFees[c] += l.amountMinor; continue; }
    if (l.amountMinor > 0n && l.description.startsWith('No-show charge')) { retention[c] += l.amountMinor; noShow[c] += l.amountMinor; continue; }
    if (l.amountMinor >= 0n) continue;
    const a = -l.amountMinor;
    allowances[c] += a;
    if (l.description.startsWith('Discount')) discounts[c] += a;
    else if (l.description.startsWith('Written off')) writeOffs[c] += a;
    else credits[c] += a;
  }
  return { allowances, retention, discounts, credits, writeOffs, cancellationFees, noShow };
}

/**
 * The owner's numbers (M21). Room nights come from the frozen nightly rates, so a
 * rate change never rewrites the past. UGX and USD are summed separately.
 */
@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly booking: BookingService,
  ) {}

  async house(from: string, to: string): Promise<HouseReportDTO> {
    const dates = nightsOf(from, iso(new Date(day(to).getTime() + 86_400_000)));
    if (dates.length > 400) throw badRequest('Choose up to about a year at a time');
    const start = day(from);
    const endExcl = new Date(day(to).getTime() + 86_400_000);
    // Timestamps (payments, POS, creation) are bounded by Kampala midnights, date columns by the date itself.
    const tsStart = new Date(`${from}T00:00:00+03:00`);
    const tsEnd = new Date(tsStart.getTime() + dates.length * 86_400_000);

    const [
      rooms,
      blocks,
      stays,
      created,
      cancelled,
      noShows,
      lines,
      payments,
      refunds,
      feedback,
      names,
      posOrders,
      memberships,
      gymVisits,
      acceptedQuotes,
      expensesList,
      disbursedReqs,
    ] = await Promise.all([
      this.prisma.room.findMany({ where: { isActive: true }, select: { id: true, roomTypeId: true } }),
      this.prisma.roomBlock.findMany({ where: { fromDate: { lt: endExcl }, toDate: { gt: start } }, include: { room: { select: { roomTypeId: true } } } }),
      this.prisma.reservation.findMany({ where: { status: { in: [...SOLD] }, arrival: { lt: endExcl }, departure: { gt: start } }, include: { rooms: true } }),
      this.prisma.reservation.findMany({ where: { createdAt: { gte: tsStart, lt: tsEnd }, status: { notIn: ['HELD', 'EXPIRED'] } }, select: { createdAt: true, arrival: true } }),
      this.prisma.reservation.count({ where: { cancelledAt: { gte: tsStart, lt: tsEnd } } }),
      this.prisma.reservation.count({ where: { status: 'NO_SHOW', arrival: { gte: start, lt: endExcl } } }),
      this.prisma.folioLine.findMany({ where: { kind: { in: ['EXTRA', 'PACKAGE', 'FNB'] }, date: { gte: start, lt: endExcl }, folio: { reservation: { status: { in: [...SOLD] } } } }, include: { folio: { select: { currency: true } } } }),
      this.prisma.paymentIntent.findMany({ where: { status: 'SUCCEEDED', paidAt: { gte: tsStart, lt: tsEnd } }, select: { amountMinor: true, currency: true, method: true } }),
      this.prisma.folioLine.findMany({ where: { kind: 'REFUND', date: { gte: start, lt: endExcl } }, include: { folio: { select: { currency: true } } } }),
      this.prisma.feedback.groupBy({ by: ['score'], where: { createdAt: { gte: tsStart, lt: tsEnd } }, _count: true }),
      this.booking.roomTypeNames(),
      this.prisma.posOrder.findMany({
        where: { settledAt: { gte: tsStart, lt: tsEnd }, status: { not: 'CANCELLED' } },
        include: { outlet: true, payments: true, items: BILL_ITEMS },
      }),
      // Joining and every renewal (ADR-093)
      this.prisma.healthClubTerm.findMany({
        // Memberships sold on a POS bill are counted with that bill
        where: { createdAt: { gte: tsStart, lt: tsEnd }, posOrderId: null },
      }),
      // Visits charged to a room are counted on the room bill
      this.prisma.healthClubAccessLog.findMany({
        where: { checkedInAt: { gte: tsStart, lt: tsEnd }, OR: [{ paymentMethod: null }, { paymentMethod: { not: 'ROOM_FOLIO' } }] },
      }),
      this.prisma.quotation.findMany({
        where: { status: { in: ['ACCEPTED', 'CONVERTED'] }, updatedAt: { gte: tsStart, lt: tsEnd } },
      }),
      this.prisma.expense.findMany({
        where: { date: { gte: start, lt: endExcl } },
      }),
      this.prisma.requisition.findMany({
        where: { status: 'DISBURSED', updatedAt: { gte: tsStart, lt: tsEnd } },
      }),
    ]);
    const [adjLines, posLinked] = await Promise.all([
      this.prisma.folioLine.findMany({ where: { kind: 'ADJUSTMENT', date: { gte: start, lt: endExcl } }, include: { folio: { select: { currency: true } } } }),
      this.prisma.posOrder.findMany({ where: { folioLineId: { in: lines.map((l) => l.id) } }, select: { folioLineId: true } }),
    ]);
    const fromPos = new Set(posLinked.map((p) => p.folioLineId));
    const { allowances, retention } = classifyAdjustments(adjLines);

    const inRange = new Set(dates);
    const sold = new Map<string, number>(dates.map((d) => [d, 0]));
    const soldByType = new Map<string, number>();
    const revenue = zero();
    const nightsByCur: Record<Cur, number> = { UGX: 0, USD: 0 };
    const source = new Map<string, { bookings: number; roomNights: number }>();
    let staysArriving = 0;
    let nightsArriving = 0;

    for (const r of stays) {
      const cur = r.currency as Cur;
      // An early departure frees the unslept nights, which are no longer sold.
      const lastNight = r.status === 'CHECKED_OUT' && r.checkedOutAt ? iso(new Date(r.checkedOutAt.getTime() + 3 * 3600_000)) : null;
      let mine = 0;
      for (const rr of r.rooms) {
        for (const n of rr.nightly as { date: string; amountMinor: string }[]) {
          if (!inRange.has(n.date)) continue;
          if (lastNight && n.date >= lastNight && lastNight < iso(r.departure)) continue;
          sold.set(n.date, (sold.get(n.date) ?? 0) + rr.quantity);
          soldByType.set(rr.roomTypeId, (soldByType.get(rr.roomTypeId) ?? 0) + rr.quantity);
          revenue[cur] += BigInt(n.amountMinor) * BigInt(rr.quantity);
          nightsByCur[cur] += rr.quantity;
          mine += rr.quantity;
        }
      }
      const s = source.get(r.source) ?? { bookings: 0, roomNights: 0 };
      s.bookings += 1;
      s.roomNights += mine;
      source.set(r.source, s);
      if (iso(r.arrival) >= from && iso(r.arrival) <= to) {
        staysArriving += 1;
        nightsArriving += nightsOf(iso(r.arrival), iso(r.departure)).length;
      }
    }

    const typeRooms = new Map<string, number>();
    for (const r of rooms) typeRooms.set(r.roomTypeId, (typeRooms.get(r.roomTypeId) ?? 0) + 1);
    const blockedOn = (d: string, typeId?: string) => blocks.filter((b) => iso(b.fromDate) <= d && iso(b.toDate) > d && (!b.releasedAt || iso(b.releasedAt) > d) && (!typeId || b.room.roomTypeId === typeId)).length;

    const days = dates.map((d) => {
      const available = rooms.length - blockedOn(d);
      const s = sold.get(d) ?? 0;
      return { date: d, available, sold: s, occupancy: pct(s, available) };
    });
    const roomNightsAvailable = days.reduce((a, d) => a + d.available, 0);
    const roomNightsSold = days.reduce((a, d) => a + d.sold, 0);

    const other = zero();
    for (const l of lines) other[l.folio.currency as Cur] += l.amountMinor;
    const collected = zero();
    for (const p of payments) collected[p.currency as Cur] += p.amountMinor;
    for (const l of refunds) collected[l.folio.currency as Cur] -= l.amountMinor;

    const adr = zero();
    const revpar = zero();
    for (const c of ['UGX', 'USD'] as Cur[]) {
      adr[c] = nightsByCur[c] ? revenue[c] / BigInt(nightsByCur[c]) : 0n;
      revpar[c] = roomNightsAvailable ? revenue[c] / BigInt(roomNightsAvailable) : 0n;
    }

    const buckets = [
      { bucket: 'Same day', max: 0 },
      { bucket: '1–7 days', max: 7 },
      { bucket: '8–30 days', max: 30 },
      { bucket: '31–90 days', max: 90 },
      { bucket: '90+ days', max: Infinity },
    ].map((b) => ({ ...b, bookings: 0 }));
    for (const r of created) {
      const lead = Math.max(0, Math.round((r.arrival.getTime() - day(iso(r.createdAt)).getTime()) / 86_400_000));
      buckets.find((b) => lead <= b.max)!.bookings += 1;
    }

    // Returning: the guest had a completed stay before this arrival.
    const arriving = stays.filter((r) => iso(r.arrival) >= from && iso(r.arrival) <= to);
    const returningGuests = arriving.length
      ? (
          await Promise.all(
            arriving.map((r) => this.prisma.reservation.count({ where: { contactId: r.contactId, status: 'CHECKED_OUT', departure: { lte: r.arrival }, id: { not: r.id } } })),
          )
        ).filter((n) => n > 0).length
      : 0;

    const fb = Object.fromEntries((['GOOD', 'OK', 'BAD'] as FeedbackScore[]).map((s) => [s, feedback.find((f) => f.score === s)?._count ?? 0])) as Record<FeedbackScore, number>;

    /* ───── Multi-Department Aggregation ───── */
    // Each line belongs to the department that made it, whichever till rang it up (ADR-111).
    const posRev = new Map<string, { rev: Record<Cur, bigint>; bills: number }>();
    for (const o of posOrders) {
      for (const [dept, amount] of billByDept(o)) {
        const x = posRev.get(dept) ?? { rev: zero(), bills: 0 };
        x.rev[o.currency as Cur] += amount;
        x.bills += 1;
        posRev.set(dept, x);
      }
    }
    const posDept = (d: string) => posRev.get(d) ?? { rev: zero(), bills: 0 };
    const kitchenBills = posDept('KITCHEN').bills;
    const barBills = posDept('BAR').bills;
    const kitchenRev = { ...posDept('KITCHEN').rev };
    // Food & drink typed straight onto a bill at the desk (POS bills sent to a room are already counted above).
    const deskFnb = lines.filter((l) => l.kind === 'FNB' && !fromPos.has(l.id));
    for (const l of deskFnb) kitchenRev[l.folio.currency as Cur] += l.amountMinor;

    const barRev = posDept('BAR').rev;

    const gymRev = { ...posDept('HEALTH_CLUB').rev };
    for (const m of memberships) gymRev[m.currency as Cur] += m.amountMinor;
    for (const log of gymVisits) gymRev[log.currency as Cur] += log.amountPaidMinor;

    const eventsRev = { ...posDept('CONFERENCE').rev };
    for (const q of acceptedQuotes) eventsRev[q.currency as Cur] += q.totalMinor;

    const extrasRev = zero();
    for (const l of lines) {
      if ((l.kind === 'EXTRA' || l.kind === 'PACKAGE') && !fromPos.has(l.id)) {
        extrasRev[l.folio.currency as Cur] += l.amountMinor;
      }
    }

    const totalHotelGross = zero();
    for (const c of ['UGX', 'USD'] as Cur[]) {
      totalHotelGross[c] =
        revenue[c] +
        kitchenRev[c] +
        barRev[c] +
        gymRev[c] +
        eventsRev[c] +
        extrasRev[c] +
        retention[c];
    }

    const depList = [
      {
        department: 'ROOMS',
        label: 'Rooms & Accommodation',
        revenue: out(revenue),
        ordersCount: staysArriving || stays.length,
        secondaryMetric: `${roomNightsSold} room nights · ${pct(roomNightsSold, roomNightsAvailable)}% occ`,
        sharePercent: totalHotelGross.UGX ? pct(Number(revenue.UGX), Number(totalHotelGross.UGX)) : 0,
      },
      {
        department: 'KITCHEN',
        label: 'Restaurant & Kitchen Dining',
        revenue: out(kitchenRev),
        ordersCount: kitchenBills + deskFnb.length,
        secondaryMetric: `${kitchenBills} meal orders served${deskFnb.length ? ` · ${deskFnb.length} desk charges` : ''}`,
        sharePercent: totalHotelGross.UGX ? pct(Number(kitchenRev.UGX), Number(totalHotelGross.UGX)) : 0,
      },
      {
        department: 'BAR',
        label: 'Bar & Lounge Beverages',
        revenue: out(barRev),
        ordersCount: barBills,
        secondaryMetric: `${barBills} drink tabs & orders`,
        sharePercent: totalHotelGross.UGX ? pct(Number(barRev.UGX), Number(totalHotelGross.UGX)) : 0,
      },
      {
        department: 'HEALTH_CLUB',
        label: 'Health Club, Gym & Spa',
        revenue: out(gymRev),
        ordersCount: memberships.length + posDept('HEALTH_CLUB').bills,
        secondaryMetric: `${memberships.length} memberships · ${posDept('HEALTH_CLUB').bills} POS bills · ${gymVisits.length} visits logged`,
        sharePercent: totalHotelGross.UGX ? pct(Number(gymRev.UGX), Number(totalHotelGross.UGX)) : 0,
      },
      {
        department: 'CONFERENCE',
        label: 'Conferences, Events & Banqueting',
        revenue: out(eventsRev),
        ordersCount: acceptedQuotes.length,
        secondaryMetric: `${acceptedQuotes.length} event quotations accepted`,
        sharePercent: totalHotelGross.UGX ? pct(Number(eventsRev.UGX), Number(totalHotelGross.UGX)) : 0,
      },
      {
        department: 'EXTRAS_TOURS',
        label: 'Tours, Transport & Extras',
        revenue: out(extrasRev),
        ordersCount: lines.length,
        secondaryMetric: `${lines.length} excursions, laundry & extras`,
        sharePercent: totalHotelGross.UGX ? pct(Number(extrasRev.UGX), Number(totalHotelGross.UGX)) : 0,
      },
      {
        department: 'RETENTION',
        label: 'Cancellation & No-show Fees',
        revenue: out(retention),
        ordersCount: adjLines.filter((l) => l.amountMinor > 0n && /^(Cancellation fee|No-show charge)/.test(l.description)).length,
        secondaryMetric: 'Kept under the booked cancellation terms',
        sharePercent: totalHotelGross.UGX ? pct(Number(retention.UGX), Number(totalHotelGross.UGX)) : 0,
      },
    ];

    /* ───── Expense Management & Cost Drivers (categories, budgets and suppliers live in the database) ───── */
    const [catRows, deptRows, supplierRows] = await Promise.all([
      this.prisma.expenseCategoryItem.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
      this.prisma.hotelDepartment.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
      this.prisma.supplier.findMany({ select: { id: true, name: true, categoryCode: true } }),
    ]);
    const catMeta = new Map(catRows.map((c) => [c.code, c]));
    const isCogs = (code: string) => (catMeta.get(code)?.costType ?? (code.startsWith('COGS_') ? 'COGS' : 'OPEX')) === 'COGS';
    // A budget is monthly; scale it to the number of days in the report.
    const budgetFor = (monthly: bigint | null | undefined) => ((monthly ?? 0n) * BigInt(dates.length)) / 30n;

    const expMap = new Map<string, { amount: Record<Cur, bigint>; count: number; department: string }>();
    const totalExpenses = zero();
    const paidTotal = zero();
    const unpaidTotal = zero();
    let unpaidCount = 0;
    const cogsTotal = zero();
    const opexTotal = zero();
    const supMap = new Map<string, { supplierId: string | null; name: string; categoryCode: string | null; count: number; amount: Record<Cur, bigint>; unpaid: Record<Cur, bigint> }>();
    const supName = new Map(supplierRows.map((s) => [s.id, s]));

    for (const e of expensesList) {
      const cur = (e.currency ?? 'UGX') as Cur;
      totalExpenses[cur] += e.amountMinor;
      if (e.paymentStatus === 'UNPAID') { unpaidTotal[cur] += e.amountMinor; unpaidCount += 1; } else paidTotal[cur] += e.amountMinor;
      if (isCogs(e.category)) cogsTotal[cur] += e.amountMinor;
      else opexTotal[cur] += e.amountMinor;
      const existing = expMap.get(e.category) ?? { amount: zero(), count: 0, department: e.department };
      existing.amount[cur] += e.amountMinor;
      existing.count += 1;
      expMap.set(e.category, existing);

      const sup = e.supplierId ? supName.get(e.supplierId) : undefined;
      const vendor = sup?.name ?? e.vendor?.trim();
      if (vendor) {
        const key = sup ? `id:${sup.id}` : `name:${vendor.toLowerCase()}`;
        const s = supMap.get(key) ?? { supplierId: sup?.id ?? null, name: vendor, categoryCode: sup?.categoryCode ?? e.category, count: 0, amount: zero(), unpaid: zero() };
        s.count += 1;
        s.amount[cur] += e.amountMinor;
        if (e.paymentStatus === 'UNPAID') s.unpaid[cur] += e.amountMinor;
        supMap.set(key, s);
      }
    }

    // Disbursed requisitions are operating costs too (paid out of the store).
    for (const r of disbursedReqs) {
      const cur = (r.currency ?? 'UGX') as Cur;
      totalExpenses[cur] += r.totalEstimatedMinor;
      paidTotal[cur] += r.totalEstimatedMinor;
      opexTotal[cur] += r.totalEstimatedMinor;
    }

    const knownCodes = new Set(catRows.map((c) => c.code));
    const expensesByCategory = [
      ...catRows.filter((c) => c.isActive || expMap.has(c.code)).map((c) => ({ code: c.code, label: c.name, budget: c.monthlyBudgetMinor, budgetCurrency: c.currency, dept: c.defaultDepartment })),
      ...[...expMap.keys()].filter((k) => !knownCodes.has(k)).map((k) => ({ code: k, label: k.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (x) => x.toUpperCase()), budget: 0n, budgetCurrency: 'UGX' as const, dept: null })),
    ].map((c) => {
      const data = expMap.get(c.code) ?? { amount: zero(), count: 0, department: c.dept ?? 'ADMIN_GENERAL' };
      return {
        category: c.code,
        label: c.label,
        department: data.department,
        isDirectCost: isCogs(c.code),
        amount: out(data.amount),
        count: data.count,
        monthlyBudgetMinor: budgetFor(c.budget).toString(),
        budgetCurrency: c.budgetCurrency as 'UGX' | 'USD',
      };
    });

    const DEPT_NAMES: Record<string, string> = {
      KITCHEN: 'Kitchen & Restaurant',
      BAR: 'Bar & Lounge',
      HEALTH_CLUB: 'Health Club & Spa',
      HOUSEKEEPING: 'Housekeeping & Laundry',
      FRONT_DESK: 'Front Desk & Guest Services',
      CONFERENCE: 'Conferences & Banqueting',
      MAINTENANCE: 'Maintenance & Repairs',
      ENERGY_UTILITIES: 'Energy & Utilities',
      ADMIN_GENERAL: 'General & Administrative',
    };
    for (const d of deptRows) DEPT_NAMES[d.code] = d.name;
    const deptBudget = new Map(deptRows.map((d) => [d.code, d]));

    const deptExpMap = new Map<string, { amount: Record<Cur, bigint>; count: number }>();
    for (const e of expensesList) {
      const cur = (e.currency ?? 'UGX') as Cur;
      const d = deptExpMap.get(e.department) ?? { amount: zero(), count: 0 };
      d.amount[cur] += e.amountMinor;
      d.count += 1;
      deptExpMap.set(e.department, d);
    }
    for (const r of disbursedReqs) {
      const cur = (r.currency ?? 'UGX') as Cur;
      const d = deptExpMap.get(r.department) ?? { amount: zero(), count: 0 };
      d.amount[cur] += r.totalEstimatedMinor;
      d.count += 1;
      deptExpMap.set(r.department, d);
    }

    const deptKeys = [...new Set([...Object.keys(DEPT_NAMES), ...deptExpMap.keys()])];
    const expensesByDepartment = deptKeys.map((deptKey) => {
      const d = deptExpMap.get(deptKey) ?? { amount: zero(), count: 0 };
      const b = deptBudget.get(deptKey);
      return {
        department: deptKey,
        label: DEPT_NAMES[deptKey] ?? deptKey,
        amount: out(d.amount),
        count: d.count,
        monthlyBudgetMinor: budgetFor(b?.monthlyBudgetMinor).toString(),
        budgetCurrency: (b?.currency ?? 'UGX') as 'UGX' | 'USD',
      };
    });

    const topSuppliers = [...supMap.values()]
      .sort((a, b) => Number(b.amount.UGX - a.amount.UGX) || Number(b.amount.USD - a.amount.USD) || b.count - a.count)
      .slice(0, 12)
      .map((s) => ({ supplierId: s.supplierId, name: s.name, categoryLabel: s.categoryCode ? (catMeta.get(s.categoryCode)?.name ?? null) : null, count: s.count, amount: out(s.amount), unpaid: out(s.unpaid) }));

    /* ───── Financial P&L Summary ───── */
    const grossProfit = zero();
    const gop = zero();
    const trevpar = zero();
    const goppar = zero();

    const netRevenue = zero();
    for (const c of ['UGX', 'USD'] as Cur[]) {
      netRevenue[c] = totalHotelGross[c] - allowances[c];
      grossProfit[c] = netRevenue[c] - cogsTotal[c];
      gop[c] = grossProfit[c] - opexTotal[c];
      trevpar[c] = roomNightsAvailable ? netRevenue[c] / BigInt(roomNightsAvailable) : 0n;
      goppar[c] = roomNightsAvailable ? gop[c] / BigInt(roomNightsAvailable) : 0n;
    }

    /* ───── Payment Rail Reconciliation ───── */
    const railMap = new Map<string, { amount: Record<Cur, bigint>; count: number }>();
    for (const p of payments) {
      const cur = p.currency as Cur;
      const method = (p as any).method ?? 'MOBILE_MONEY';
      const r = railMap.get(method) ?? { amount: zero(), count: 0 };
      r.amount[cur] += p.amountMinor;
      r.count += 1;
      railMap.set(method, r);
    }
    // Money actually taken at the POS. Room-folio bills are paid later through the folio, so they are not a rail here.
    // A split bill counts each part under its own method.
    for (const o of posOrders) {
      const cur = o.currency as Cur;
      const parts = o.payments.length ? o.payments : [{ method: o.paymentMethod ?? 'CASH', amountMinor: o.totalMinor }];
      for (const p of parts) {
        if (p.method === 'ROOM_FOLIO') continue;
        const r = railMap.get(p.method) ?? { amount: zero(), count: 0 };
        r.amount[cur] += p.amountMinor;
        r.count += 1;
        railMap.set(p.method, r);
      }
    }

    const RAIL_LABELS: Record<string, string> = {
      CASH: 'Cash at Premises (Front Desk & POS)',
      MOBILE_MONEY: 'Mobile Money (MTN & Airtel)',
      BANK: 'Bank Transfer / Direct EFT',
      BANK_TRANSFER: 'Bank Transfer / Direct EFT',
      CARD: 'Credit / Debit Card (Visa & Mastercard)',
      ROOM_FOLIO: 'Charged to Resident Room Folio',
      UNKNOWN: 'Other / Pending Clearing',
    };

    const paymentReconciliation = Object.entries(RAIL_LABELS)
      .filter(([k]) => k !== 'BANK_TRANSFER')
      .map(([method, label]) => {
        const r1 = railMap.get(method) ?? { amount: zero(), count: 0 };
        const r2 = method === 'BANK' ? (railMap.get('BANK_TRANSFER') ?? { amount: zero(), count: 0 }) : { amount: zero(), count: 0 };
        const combined = zero();
        for (const c of ['UGX', 'USD'] as Cur[]) {
          combined[c] = r1.amount[c] + r2.amount[c];
        }
        return {
          method,
          label,
          amount: out(combined),
          count: r1.count + r2.count,
        };
      });

    return {
      from,
      to,
      days,
      totals: {
        roomNightsAvailable,
        roomNightsSold,
        occupancy: pct(roomNightsSold, roomNightsAvailable),
        roomRevenue: out(revenue),
        adr: out(adr),
        revpar: out(revpar),
        otherRevenue: out(other),
        collected: out(collected),
        averageStay: staysArriving ? Math.round((nightsArriving / staysArriving) * 10) / 10 : 0,
        posBills: posOrders.length + deskFnb.length,
        bookings: created.length,
        cancellations: cancelled,
        noShows,
        returningGuests,
      },
      financialSummary: {
        totalGrossRevenue: out(totalHotelGross),
        costOfSales: out(cogsTotal),
        grossProfit: out(grossProfit),
        operatingExpenses: out(opexTotal),
        grossOperatingProfit: out(gop),
        trevpar: out(trevpar),
        goppar: out(goppar),
        allowances: out(allowances),
        netRevenue: out(netRevenue),
      },
      departments: depList,
      expenses: {
        total: out(totalExpenses),
        paidTotal: out(paidTotal),
        unpaidTotal: out(unpaidTotal),
        unpaidCount,
        vouchersCount: expensesList.length + disbursedReqs.length,
        byCategory: expensesByCategory,
        byDepartment: expensesByDepartment,
        topSuppliers,
      },
      paymentReconciliation,
      sourceMix: [...source.entries()].map(([s, v]) => ({ source: s, ...v })).sort((a, b) => b.roomNights - a.roomNights),
      roomTypes: [...typeRooms.entries()].map(([id, count]) => {
        const avail = dates.reduce((a, d) => a + count - blockedOn(d, id), 0);
        const s = soldByType.get(id) ?? 0;
        return { id, name: names.get(id) ?? 'Room', roomNightsSold: s, occupancy: pct(s, avail) };
      }),
      leadTime: buckets.map(({ bucket, bookings }) => ({ bucket, bookings })),
      feedback: fb,
      currencyNote: 'UGX and USD are counted separately and never converted. ADR divides each currency by the nights sold in it; RevPAR divides by every available room night.',
    };
  }
}
