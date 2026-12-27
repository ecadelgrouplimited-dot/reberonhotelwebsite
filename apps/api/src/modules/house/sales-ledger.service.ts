import { Injectable } from '@nestjs/common';
import { SALES_DEPTS, t, type SalesDept, type SalesLedgerDTO, type SalesPay, type SalesRowDTO } from '@reberon/contracts';
import { hotelToday } from '@reberon/utils';
import { PrismaService } from '../../common/prisma.service.js';
import { badRequest } from '../../common/errors.js';
import { BookingService } from '../booking/booking.service.js';
import { day, iso, nightsOf } from '../booking/inventory.service.js';
import { FinanceService, SOLD, addM, kDate, kStart, out, plus, railOf, soldNights, subM, zero, type Cur, type M, type Stay } from './finance.service.js';
import { ReportsService, classifyAdjustments, isMechanical } from './reports.service.js';
import { shareTotal } from './sales.js';

const SERVICE = (s: string) => s.toLowerCase().replace(/_/g, ' ').replace(/^\w/, (x) => x.toUpperCase());
const payOf = (m: string | null | undefined): SalesPay => (m === 'ROOM_FOLIO' ? 'ROOM_BILL' : (railOf(m) as SalesPay));
const same = (a: M, b: { UGX: string; USD: string }) => a.UGX.toString() === b.UGX && a.USD.toString() === b.USD;

/**
 * Every item the hotel sold, one line each, from every department (ADR-111). The lines are
 * gathered from the bills and folios themselves, then checked against the finance report and
 * the cash report, so a difference shows up here instead of being found at the end of the month.
 */
@Injectable()
export class SalesLedgerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly booking: BookingService,
    private readonly reports: ReportsService,
    private readonly finance: FinanceService,
  ) {}

  /** Everything counted as revenue between two days, plus how the till-paid part was paid. */
  private async sold(from: string, to: string) {
    const tsStart = kStart(from);
    const tsEnd = kStart(plus(to, 1));
    const dates = new Set(nightsOf(from, plus(to, 1)));
    const when = { gte: tsStart, lt: tsEnd };
    const [orders, stays, names, lines, adjustments, visits, terms, quotes] = await Promise.all([
      this.bills({ settledAt: when, status: { not: 'CANCELLED' } }),
      this.prisma.reservation.findMany({
        where: { status: { in: [...SOLD] }, arrival: { lte: day(to) }, departure: { gt: day(from) } },
        include: { rooms: true, contact: { select: { name: true } }, assignments: { where: { releasedAt: null }, select: { room: { select: { number: true } } } } },
      }),
      this.booking.roomTypeNames(),
      this.prisma.folioLine.findMany({
        where: { kind: { in: ['EXTRA', 'PACKAGE', 'FNB'] }, date: { gte: day(from), lte: day(to) }, folio: { reservation: { status: { in: [...SOLD] } } } },
        include: { folio: { select: { currency: true, reservation: { select: { id: true, code: true, contact: { select: { name: true } } } } } } },
      }),
      this.prisma.folioLine.findMany({
        where: { kind: 'ADJUSTMENT', date: { gte: day(from), lte: day(to) } },
        include: { folio: { select: { currency: true, reservation: { select: { id: true, code: true, contact: { select: { name: true } } } } } } },
      }),
      this.prisma.healthClubAccessLog.findMany({ where: { checkedInAt: when, amountPaidMinor: { gt: 0 }, OR: [{ paymentMethod: null }, { paymentMethod: { not: 'ROOM_FOLIO' } }] } }),
      this.prisma.healthClubTerm.findMany({ where: { createdAt: when, posOrderId: null }, include: { membership: { select: { memberName: true, membershipNo: true } } } }),
      this.prisma.quotation.findMany({ where: { status: { in: ['ACCEPTED', 'CONVERTED'] }, updatedAt: when } }),
    ]);
    const linked = new Set(
      (await this.prisma.posOrder.findMany({ where: { folioLineId: { in: lines.map((l) => l.id) } }, select: { folioLineId: true } })).map((x) => x.folioLineId),
    );
    const staffIds = [...new Set([...lines, ...adjustments].map((l) => l.postedById).filter((x): x is string => !!x))];
    const staff = new Map((await this.prisma.user.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));

    const rows: SalesRowDTO[] = [];
    const till = new Map<SalesPay, M>();
    const take = (pay: SalesPay, cur: string, v: bigint) => {
      const x = till.get(pay) ?? zero();
      x[cur as Cur] += v;
      till.set(pay, x);
    };
    const roomBills = zero();
    const quotations = zero();
    const simple = (r: Pick<SalesRowDTO, 'id' | 'date' | 'at' | 'dept' | 'category' | 'item' | 'itemKey' | 'pay' | 'ref'> & { currency: string; amount: bigint; quantity?: number } & Partial<SalesRowDTO>) => {
      const { amount, quantity = 1, ...rest } = r;
      rows.push({
        state: 'SOLD', costMinor: null, href: null, receipt: null, place: null, billedAt: null, guest: null, staff: null, discountMinor: '0', quantity,
        unitMinor: (quantity > 0 ? amount / BigInt(quantity) : amount).toString(), grossMinor: amount.toString(), netMinor: amount.toString(),
        ...rest,
        currency: r.currency as Cur,
      });
    };

    for (const s of stays) {
      const no = s.assignments.map((a) => a.room.number).join(', ');
      soldNights(s as unknown as Stay, (d) => dates.has(d)).forEach((n, i) => {
        roomBills[s.currency as Cur] += n.amount;
        simple({
          id: `${s.id}:${i}`, date: n.date, at: null, dept: 'ROOMS', category: 'Room nights', item: names.get(n.roomTypeId) ?? 'Room', itemKey: `room:${n.roomTypeId}`,
          quantity: n.rooms, amount: n.amount, currency: s.currency, pay: 'ROOM_BILL', ref: s.code, href: `/reservations/${s.id}`, place: no ? `Room ${no}` : null, guest: s.contact.name,
        });
      });
    }

    const { rows: billRows, broken, unpaidParts, noReceipt } = await this.billRows(orders, 'SOLD');
    rows.push(...billRows);
    for (const o of orders) {
      const parts = o.payments.length ? o.payments : [{ method: o.paymentMethod, amountMinor: o.totalMinor }];
      for (const p of parts) {
        if (p.method === 'ROOM_FOLIO') roomBills[o.currency as Cur] += p.amountMinor;
        else take(payOf(p.method), o.currency, p.amountMinor);
      }
    }

    for (const l of lines) {
      if (linked.has(l.id)) continue;
      const food = l.kind === 'FNB';
      roomBills[l.folio.currency as Cur] += l.amountMinor;
      simple({
        id: l.id, date: iso(l.date), at: l.createdAt.toISOString(), dept: food ? 'KITCHEN' : 'EXTRAS_TOURS', category: food ? 'Typed onto the room bill' : l.kind === 'PACKAGE' ? 'Packages' : 'Extras',
        item: l.description, itemKey: `desk:${l.description.trim().toLowerCase()}`, quantity: l.quantity, amount: l.amountMinor, currency: l.folio.currency, pay: 'ROOM_BILL',
        ref: l.folio.reservation.code, href: `/reservations/${l.folio.reservation.id}`, guest: l.folio.reservation.contact.name, staff: l.postedById ? (staff.get(l.postedById) ?? null) : null,
      });
    }

    for (const l of adjustments) {
      if (l.amountMinor <= 0n || isMechanical(l.description) || !/^(Cancellation fee|No-show charge)/.test(l.description)) continue;
      const noShow = l.description.startsWith('No-show');
      roomBills[l.folio.currency as Cur] += l.amountMinor;
      simple({
        id: l.id, date: iso(l.date), at: l.createdAt.toISOString(), dept: 'RETENTION', category: 'Fees', item: noShow ? 'No-show charge' : 'Cancellation fee', itemKey: noShow ? 'fee:noshow' : 'fee:cancel',
        amount: l.amountMinor, currency: l.folio.currency, pay: 'ROOM_BILL', ref: l.folio.reservation.code, href: `/reservations/${l.folio.reservation.id}`, guest: l.folio.reservation.contact.name,
        staff: l.postedById ? (staff.get(l.postedById) ?? null) : null,
      });
    }

    const docs = await this.receipts([...visits, ...terms].map((v) => v.documentId));
    for (const v of visits) {
      const item = v.packageName ?? `${SERVICE(v.service)} visit`;
      take(payOf(v.paymentMethod), v.currency, v.amountPaidMinor);
      simple({
        id: v.id, date: kDate(v.checkedInAt), at: v.checkedInAt.toISOString(), dept: 'HEALTH_CLUB', category: 'Visits', item, itemKey: `club:${item.toLowerCase()}`, amount: v.amountPaidMinor, currency: v.currency,
        pay: payOf(v.paymentMethod), ref: docs.get(v.documentId ?? '') ?? 'Visit', receipt: docs.get(v.documentId ?? '') ?? null, href: '/health-club', guest: v.guestName, staff: v.attendantName,
      });
    }
    for (const m of terms) {
      const item = m.packageName ?? `${SERVICE(m.service)} membership`;
      const pay = payOf(m.paymentMethod) === 'ROOM_BILL' ? 'UNKNOWN' : payOf(m.paymentMethod);
      take(pay, m.currency, m.amountMinor);
      simple({
        id: m.id, date: kDate(m.createdAt), at: m.createdAt.toISOString(), dept: 'HEALTH_CLUB', category: m.kind === 'RENEW' ? 'Renewals' : 'New memberships', item, itemKey: `club:${item.toLowerCase()}`, amount: m.amountMinor,
        currency: m.currency, pay, ref: m.membership.membershipNo, receipt: docs.get(m.documentId ?? '') ?? null, href: '/health-club', guest: m.membership.memberName, staff: m.createdByName,
      });
    }
    for (const q of quotes) {
      quotations[q.currency as Cur] += q.totalMinor;
      simple({
        id: q.id, date: kDate(q.updatedAt), at: q.updatedAt.toISOString(), dept: 'CONFERENCE', category: SERVICE(q.eventType), item: q.eventTitle || SERVICE(q.eventType), itemKey: `event:${q.id}`, amount: q.totalMinor, currency: q.currency,
        pay: 'UNKNOWN', ref: q.number, href: '/quotations', guest: q.clientOrganization ?? q.clientName, staff: q.createdByName,
      });
    }
    return { rows, till, roomBills, quotations, allowances: classifyAdjustments(adjustments).allowances, broken, unpaidParts, noReceipt };
  }

  private bills(where: NonNullable<Parameters<PrismaService['posOrder']['findMany']>[0]>['where']) {
    return this.prisma.posOrder.findMany({
      where,
      orderBy: { createdAt: 'asc' },
      include: {
        outlet: { select: { name: true, type: true } },
        payments: { select: { method: true, amountMinor: true } },
        items: {
          include: {
            item: {
              select: {
                inventoryItemId: true,
                category: { select: { name: true, outlet: { select: { name: true, type: true } } } },
                recipe: { select: { quantity: true, inventoryItem: { select: { avgCostMinor: true, unitCostMinor: true, currency: true } } } },
              },
            },
          },
        },
      },
    });
  }

  private async receipts(ids: (string | null)[]) {
    const list = ids.filter((x): x is string => !!x);
    if (!list.length) return new Map<string, string>();
    return new Map((await this.prisma.issuedDocument.findMany({ where: { id: { in: list } }, select: { id: true, number: true } })).map((d) => [d.id, d.number]));
  }

  private async billRows(orders: Awaited<ReturnType<SalesLedgerService['bills']>>, state: SalesRowDTO['state']) {
    const stockIds = [...new Set(orders.flatMap((o) => o.items.map((i) => i.item.inventoryItemId)).filter((x): x is string => !!x))];
    const [docs, stock] = await Promise.all([
      this.receipts(orders.map((o) => o.documentId)),
      this.prisma.inventoryItem.findMany({ where: { id: { in: stockIds } }, select: { id: true, avgCostMinor: true, unitCostMinor: true, currency: true } }),
    ]);
    const stockOf = new Map(stock.map((s) => [s.id, s]));
    const price = (s: { avgCostMinor: bigint; unitCostMinor: bigint }) => (s.avgCostMinor > 0n ? s.avgCostMinor : s.unitCostMinor);
    const costOf = (i: (typeof orders)[number]['items'][number]['item'], currency: string): number | null => {
      if (i.recipe.length) {
        // One ingredient without a price would make the whole dish look cheaper than it is.
        if (i.recipe.some((l) => l.inventoryItem.currency !== currency || price(l.inventoryItem) <= 0n)) return null;
        return i.recipe.reduce((a, l) => a + Number(l.quantity) * Number(price(l.inventoryItem)), 0);
      }
      const s = i.inventoryItemId ? stockOf.get(i.inventoryItemId) : undefined;
      return s && s.currency === currency && price(s) > 0n ? Number(price(s)) : null;
    };

    const rows: SalesRowDTO[] = [];
    const broken: string[] = [];
    const unpaidParts: string[] = [];
    const noReceipt: string[] = [];
    for (const o of orders) {
      const at = o.settledAt ?? o.createdAt;
      const pay: SalesPay = state !== 'SOLD' ? 'UNKNOWN' : o.payments.length > 1 ? 'SPLIT' : payOf(o.payments[0]?.method ?? o.paymentMethod);
      const shares = shareTotal(o.totalMinor, o.items.map((i) => i.totalMinor));
      const common = {
        date: kDate(at), at: at.toISOString(), state, currency: o.currency as Cur, pay, ref: o.orderNumber, href: null, receipt: docs.get(o.documentId ?? '') ?? null,
        place: o.tableOrRoom, guest: o.customerName,
      };
      o.items.forEach((i, n) => {
        const cost = costOf(i.item, o.currency);
        rows.push({
          ...common, id: i.id, dept: i.item.category.outlet.type as SalesDept, category: i.item.category.name, item: i.itemName, itemKey: `pos:${i.itemId}`, quantity: i.quantity,
          unitMinor: i.unitPriceMinor.toString(), grossMinor: i.totalMinor.toString(), discountMinor: (i.totalMinor - shares[n]!).toString(), netMinor: shares[n]!.toString(),
          costMinor: cost === null ? null : String(Math.round(cost * i.quantity)),
          billedAt: i.item.category.outlet.type === o.outlet.type ? null : o.outlet.name,
          staff: i.addedByName ?? o.servedByName,
        });
      });
      if (!o.items.length && o.totalMinor !== 0n) {
        rows.push({
          ...common, id: o.id, dept: o.outlet.type as SalesDept, category: 'Not itemised', item: 'Bill without items', itemKey: 'pos:none', quantity: 1, unitMinor: o.totalMinor.toString(), grossMinor: o.totalMinor.toString(),
          discountMinor: '0', netMinor: o.totalMinor.toString(), costMinor: null, billedAt: null, staff: o.servedByName,
        });
      }
      if (state !== 'SOLD') continue;
      const sum = o.items.reduce((a, i) => a + i.totalMinor, 0n);
      if (sum - o.discountMinor !== o.totalMinor && !(o.totalMinor === 0n && sum <= o.discountMinor)) broken.push(o.orderNumber);
      if (o.payments.length && o.payments.reduce((a, p) => a + p.amountMinor, 0n) !== o.totalMinor) unpaidParts.push(o.orderNumber);
      if (o.totalMinor > 0n && !o.documentId && pay !== 'ROOM_BILL') noReceipt.push(o.orderNumber);
    }
    return { rows, broken, unpaidParts, noReceipt };
  }

  async ledger(from: string, to: string): Promise<SalesLedgerDTO> {
    const days = nightsOf(from, plus(to, 1)).length;
    if (days > 400) throw badRequest('Choose up to about a year at a time');
    const previousFrom = plus(from, -days);
    const previousTo = plus(from, -1);
    const tsStart = kStart(from);
    const tsEnd = kStart(plus(to, 1));
    const [s, before, open, voided, house, cash, paid, refunded, menu, last] = await Promise.all([
      this.sold(from, to),
      this.sold(previousFrom, previousTo),
      this.bills({ settledAt: null, documentId: null, folioLineId: null, status: { not: 'CANCELLED' }, totalMinor: { gt: 0 }, createdAt: { lt: tsEnd } }),
      this.bills({ status: 'CANCELLED', createdAt: { gte: tsStart, lt: tsEnd } }),
      this.reports.house(from, to),
      this.finance.cash(from, to),
      this.prisma.paymentIntent.findMany({ where: { status: 'SUCCEEDED', paidAt: { gte: tsStart, lt: tsEnd } }, select: { amountMinor: true, currency: true } }),
      this.prisma.folioLine.findMany({ where: { kind: 'REFUND', date: { gte: day(from), lte: day(to) } }, select: { amountMinor: true, folio: { select: { currency: true } } } }),
      this.prisma.posItem.findMany({ where: { isAvailable: true, archivedAt: null, category: { isActive: true, archivedAt: null } }, select: { id: true, name: true, priceMinorUGX: true, category: { select: { name: true, outlet: { select: { type: true } } } } } }),
      this.prisma.$queryRaw<{ itemId: string; last: Date }[]>`SELECT i."itemId"::text AS "itemId", max(o."settledAt") AS last FROM "PosOrderItem" i JOIN "PosOrder" o ON o.id = i."orderId" WHERE o."settledAt" IS NOT NULL AND o.status <> 'CANCELLED' GROUP BY 1`,
    ]);
    const [openRows, voidRows] = await Promise.all([this.billRows(open, 'OPEN'), this.billRows(voided, 'VOID')]);

    const previous = new Map<string, SalesLedgerDTO['previous'][number]>();
    for (const r of before.rows) {
      const k = `${r.itemKey}|${r.currency}`;
      const x = previous.get(k) ?? { itemKey: r.itemKey, item: r.item, dept: r.dept, category: r.category, currency: r.currency, quantity: 0, netMinor: '0' };
      x.quantity += r.quantity;
      x.netMinor = (BigInt(x.netMinor) + BigInt(r.netMinor)).toString();
      previous.set(k, x);
    }

    const soldKeys = new Set(s.rows.map((r) => r.itemKey));
    const lastOf = new Map(last.map((l) => [l.itemId, kDate(l.last)]));
    const unsold = menu
      .filter((i) => !soldKeys.has(`pos:${i.id}`))
      .map((i) => ({ itemKey: `pos:${i.id}`, item: i.name, category: i.category.name, dept: i.category.outlet.type as SalesDept, priceMinor: i.priceMinorUGX.toString(), lastSold: lastOf.get(i.id) ?? null }))
      .sort((a, b) => a.dept.localeCompare(b.dept) || a.category.localeCompare(b.category) || a.item.localeCompare(b.item));

    /* does it all agree? */
    const byDept = new Map<SalesDept, M>();
    const gross = zero();
    for (const r of s.rows) {
      const x = byDept.get(r.dept) ?? zero();
      x[r.currency] += BigInt(r.netMinor);
      gross[r.currency] += BigInt(r.netMinor);
      byDept.set(r.dept, x);
    }
    const departments = SALES_DEPTS.map(({ code }) => {
      const mine = byDept.get(code) ?? zero();
      const report = house.departments?.find((d) => d.department === code)?.revenue ?? out(zero());
      return { dept: code, ledger: out(mine), report, ok: same(mine, report) };
    });
    const tillTotal = zero();
    for (const v of s.till.values()) for (const c of ['UGX', 'USD'] as Cur[]) tillTotal[c] += v[c];
    const roomMoney = zero();
    for (const p of paid) roomMoney[p.currency as Cur] += p.amountMinor;
    const refunds = zero();
    for (const l of refunded) refunds[l.folio.currency as Cur] += l.amountMinor;
    const expected = subM(addM(out(tillTotal), out(roomMoney)), out(refunds));
    const collected = subM(cash.totals.inflow, cash.totals.refunds);
    const net = subM(out(gross), out(s.allowances));
    const today = kStart(hotelToday());
    const stale = open.filter((o) => o.createdAt < today).map((o) => o.orderNumber);
    const free = [...new Set(s.rows.filter((r) => r.ref && r.dept !== 'ROOMS' && r.netMinor === '0').map((r) => r.ref))];
    const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
    const elsewhere = s.rows.filter((r) => r.billedAt);
    const badDepts = departments.filter((d) => !d.ok).map((d) => SALES_DEPTS.find((x) => x.code === d.dept)!.label);
    const moneyOk = expected.UGX === collected.UGX && expected.USD === collected.USD;
    const payOk = same({ UGX: BigInt(net.UGX), USD: BigInt(net.USD) }, addM(subM(out(s.roomBills), out(s.allowances)), out(s.quotations), out(tillTotal)));
    const checks: SalesLedgerDTO['reconciliation']['checks'] = [
      { key: 'departments', ok: !badDepts.length, title: badDepts.length ? 'Items sold and the revenue report differ' : 'Items sold add up to the revenue report', detail: badDepts.length ? `Look at ${badDepts.join(', ')}.` : 'Every department agrees to the shilling.', refs: [] },
      { key: 'paid', ok: payOk, title: payOk ? 'Every sale is paid, on a room bill or on a quotation' : 'Some sales have no matching payment', detail: payOk ? 'What was sold equals how it was paid.' : 'What was sold and how it was paid differ. Check the split bills below.', refs: s.unpaidParts },
      { key: 'collected', ok: moneyOk, title: moneyOk ? 'Money collected matches the cash report' : 'Money collected differs from the cash report', detail: 'Till sales plus money taken on room bills, less refunds.', refs: [] },
      { key: 'lines', ok: !s.broken.length, title: s.broken.length ? `${n(s.broken.length, 'bill')} whose items don’t add up to the total` : 'Every bill adds up to its items', detail: 'Items less discount should equal the bill total.', refs: s.broken },
      { key: 'receipts', ok: !s.noReceipt.length, title: s.noReceipt.length ? `${n(s.noReceipt.length, 'paid bill')} without a receipt` : 'Every bill paid at the till has a receipt', detail: 'A paid bill should always carry a receipt number.', refs: s.noReceipt },
      { key: 'open', ok: !stale.length, title: stale.length ? `${n(stale.length, 'bill')} left open from an earlier day` : 'No bills left open from earlier days', detail: 'Served but not paid, so not counted as sold. Take payment, charge the room, or cancel it with a reason.', refs: stale },
      { key: 'voided', ok: !voided.length, title: voided.length ? `${n(voided.length, 'bill')} cancelled in this period` : 'No bills cancelled', detail: 'Worth asking why, especially when the items had already been served.', refs: voided.map((o) => o.orderNumber) },
      { key: 'free', ok: !free.length, title: free.length ? `${n(free.length, 'bill')} with items given free` : 'Nothing was given free', detail: 'Items sold for nothing, or discounted to nothing.', refs: free },
      ...(elsewhere.length ? [{ key: 'elsewhere', ok: true, title: `${n(elsewhere.length, 'item')} rung up at another department’s till`, detail: 'For example food on a bar bill. Each is credited to the department that made it.', refs: [...new Set(elsewhere.map((r) => r.ref))] }] : []),
    ];

    const rows = [...s.rows, ...openRows.rows, ...voidRows.rows].sort((a, b) => b.date.localeCompare(a.date) || (b.at ?? '').localeCompare(a.at ?? '') || a.ref.localeCompare(b.ref));
    return {
      from, to, previousFrom, previousTo, generatedAt: new Date().toISOString(), rows, previous: [...previous.values()], unsold,
      reconciliation: {
        departments, gross: out(gross), allowances: out(s.allowances), net,
        onRoomBills: subM(out(s.roomBills), out(s.allowances)), onQuotations: out(s.quotations),
        till: [...s.till.entries()].map(([pay, amount]) => ({ pay, amount: out(amount) })).sort((a, b) => Number(BigInt(b.amount.UGX) - BigInt(a.amount.UGX))),
        tillTotal: out(tillTotal), roomMoney: out(roomMoney), refunds: out(refunds), expected, collected, checks,
      },
    };
  }
}
