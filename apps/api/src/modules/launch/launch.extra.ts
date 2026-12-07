/**
 * Launch, the rest of what feeds the figures (ADR-087): health club visits and memberships,
 * requisitions, stock history, payroll, shifts, housekeeping tasks, maintenance work orders and
 * ended room blocks. Each part says what it would delete (preview), lists its records to pick from,
 * writes them to the safety copy and deletes them — only when the owner chooses it.
 */
import type { LaunchPartPreviewDTO, LaunchRecordDTO } from '@reberon/contracts';
import type { Prisma } from '@reberon/db';
import type { PrismaService } from '../../common/prisma.service.js';
import { type InventoryService, day, iso, nightsOf, type Tx } from '../booking/inventory.service.js';

export const EXTRA_PARTS = ['healthclub', 'requisitions', 'stock', 'payroll', 'shifts', 'housekeeping', 'maintenance', 'blocks'] as const;
export type ExtraPart = (typeof EXTRA_PARTS)[number];
export const isExtra = (p: string): p is ExtraPart => (EXTRA_PARTS as readonly string[]).includes(p);

type Money = { currency: string; minor: string }[];
type Span = { oldest: string | null; newest: string | null };
const n = (x: number) => x.toLocaleString('en-GB');
const plural = (c: number, one: string, many: string) => `${n(c)} ${c === 1 ? one : many}`;
const kampalaDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(d);
const words = (s: string) => s.toLowerCase().replace(/_/g, ' ');

function addMoney(into: Map<string, bigint>, currency: string | null | undefined, minor: bigint | null | undefined) {
  if (!currency || !minor) return;
  into.set(currency, (into.get(currency) ?? 0n) + minor);
}
const moneyOut = (m: Map<string, bigint>): Money => [...m].filter(([, v]) => v !== 0n).map(([currency, v]) => ({ currency, minor: v.toString() }));
function spanOf(dates: (Date | null | undefined)[]): Span {
  const ds = dates.filter((d): d is Date => !!d).sort((a, b) => +a - +b);
  return { oldest: ds[0]?.toISOString() ?? null, newest: ds[ds.length - 1]?.toISOString() ?? null };
}

/** The where-clauses of every extra part, for a cut-off or for hand-picked ids. */
export function extraScope(cutoff: Date, picks: Partial<Record<ExtraPart, string[]>> | undefined) {
  const today = day(kampalaDay(new Date()));
  const upTo = { lte: cutoff };
  const picked = (part: ExtraPart, prefix?: string) => {
    const ids = picks?.[part];
    if (!ids) return null;
    return { id: { in: prefix ? ids.filter((x) => x.startsWith(prefix)).map((x) => x.slice(prefix.length)) : ids } };
  };
  const ended: Prisma.RoomBlockWhereInput = { OR: [{ releasedAt: { not: null } }, { toDate: { lte: today } }] };
  return {
    visits: (picked('healthclub', 'visit:') ?? { checkedInAt: upTo }) as Prisma.HealthClubAccessLogWhereInput,
    members: (picked('healthclub', 'member:') ?? { createdAt: upTo }) as Prisma.HealthClubMembershipWhereInput,
    requisitions: (picked('requisitions') ?? { createdAt: upTo }) as Prisma.RequisitionWhereInput,
    moves: (picked('stock', 'move:') ?? { createdAt: upTo }) as Prisma.StockMovementWhereInput,
    counts: (picked('stock', 'count:') ?? { createdAt: upTo }) as Prisma.StockCountSessionWhereInput,
    // Insights are worked out from the history: they go with it (not picked one by one).
    insights: (picks?.stock ? { id: { in: [] } } : { createdAt: upTo }) as Prisma.StockInsightWhereInput,
    payroll: (picked('payroll') ?? { createdAt: upTo }) as Prisma.StaffPayrollRecordWhereInput,
    shifts: (picked('shifts') ?? { createdAt: upTo }) as Prisma.StaffShiftWhereInput,
    tasks: (picked('housekeeping') ?? { createdAt: upTo }) as Prisma.HousekeepingTaskWhereInput,
    workOrders: (picked('maintenance') ?? { createdAt: upTo }) as Prisma.WorkOrderWhereInput,
    // Only blocks that have ended or been released; one still running is never touched.
    blocks: { AND: [picked('blocks') ?? { createdAt: upTo }, ended] } as Prisma.RoomBlockWhereInput,
    keptBlocks: { createdAt: upTo, releasedAt: null, toDate: { gt: today } } as Prisma.RoomBlockWhereInput,
  };
}
export type ExtraScope = ReturnType<typeof extraScope>;

const blank = (part: ExtraPart): LaunchPartPreviewDTO => ({ part: part as never, count: 0, byCurrency: [], oldest: null, newest: null, breakdown: [], kept: 0, staysAffected: 0 });

/** What each extra part would delete. */
export async function extraPreview(db: PrismaService, w: ExtraScope): Promise<LaunchPartPreviewDTO[]> {
  const [visits, visitsPaid, members, reqs, reqStatus, moves, moveTypes, counts, payroll, shifts, shiftStatus, tasks, taskStatus, orders, orderStatus, blocks, keptBlocks] = await Promise.all([
    db.healthClubAccessLog.findMany({ where: w.visits, select: { currency: true, amountPaidMinor: true, checkedInAt: true } }),
    db.healthClubAccessLog.count({ where: { AND: [w.visits, { amountPaidMinor: { gt: 0 } }] } }),
    db.healthClubMembership.findMany({ where: w.members, select: { currency: true, amountMinor: true, createdAt: true } }),
    db.requisition.findMany({ where: w.requisitions, select: { currency: true, totalEstimatedMinor: true, totalActualMinor: true, createdAt: true } }),
    db.requisition.groupBy({ by: ['status'], where: w.requisitions, _count: { _all: true } }),
    db.stockMovement.findMany({ where: w.moves, select: { currency: true, costMinor: true, createdAt: true } }),
    db.stockMovement.groupBy({ by: ['type'], where: w.moves, _count: { _all: true } }),
    db.stockCountSession.count({ where: w.counts }),
    db.staffPayrollRecord.findMany({ where: w.payroll, select: { currency: true, netSalaryMinor: true, createdAt: true, periodMonth: true } }),
    db.staffShift.aggregate({ where: w.shifts, _count: { _all: true }, _min: { createdAt: true }, _max: { createdAt: true } }),
    db.staffShift.groupBy({ by: ['attendanceStatus'], where: w.shifts, _count: { _all: true } }),
    db.housekeepingTask.aggregate({ where: w.tasks, _count: { _all: true }, _min: { createdAt: true }, _max: { createdAt: true } }),
    db.housekeepingTask.groupBy({ by: ['status'], where: w.tasks, _count: { _all: true } }),
    db.workOrder.findMany({ where: w.workOrders, select: { currency: true, costMinor: true, createdAt: true } }),
    db.workOrder.groupBy({ by: ['status'], where: w.workOrders, _count: { _all: true } }),
    db.roomBlock.findMany({ where: w.blocks, select: { createdAt: true, fromDate: true, toDate: true } }),
    db.roomBlock.count({ where: w.keptBlocks }),
  ]);
  const status = (rows: { _count: { _all: number } }[], key: string) => rows.map((r) => `${n(r._count._all)} ${words(String((r as unknown as Record<string, unknown>)[key]))}`);

  const club = new Map<string, bigint>();
  visits.forEach((v) => addMoney(club, v.currency, v.amountPaidMinor));
  members.forEach((m) => addMoney(club, m.currency, m.amountMinor));
  const reqMoney = new Map<string, bigint>();
  reqs.forEach((r) => addMoney(reqMoney, r.currency, r.totalActualMinor ?? r.totalEstimatedMinor));
  const stockMoney = new Map<string, bigint>();
  moves.forEach((m) => addMoney(stockMoney, m.currency, m.costMinor));
  const pay = new Map<string, bigint>();
  payroll.forEach((p) => addMoney(pay, p.currency, p.netSalaryMinor));
  const fix = new Map<string, bigint>();
  orders.forEach((o) => addMoney(fix, o.currency, o.costMinor));
  const blockNights = blocks.reduce((a, b) => a + Math.max(0, Math.round((+b.toDate - +b.fromDate) / 86_400_000)), 0);

  return [
    { ...blank('healthclub'), count: visits.length + members.length, byCurrency: moneyOut(club), ...spanOf([...visits.map((v) => v.checkedInAt), ...members.map((m) => m.createdAt)]), breakdown: [plural(visits.length, 'visit', 'visits'), ...(visitsPaid ? [plural(visitsPaid, 'paid pass', 'paid passes')] : []), plural(members.length, 'membership', 'memberships')] },
    { ...blank('requisitions'), count: reqs.length, byCurrency: moneyOut(reqMoney), ...spanOf(reqs.map((r) => r.createdAt)), breakdown: status(reqStatus, 'status') },
    { ...blank('stock'), count: moves.length + counts, byCurrency: moneyOut(stockMoney), ...spanOf(moves.map((m) => m.createdAt)), breakdown: [...moveTypes.map((t) => `${n(t._count._all)} ${words(t.type)}`), ...(counts ? [plural(counts, 'stock count', 'stock counts')] : [])] },
    { ...blank('payroll'), count: payroll.length, byCurrency: moneyOut(pay), ...spanOf(payroll.map((p) => p.createdAt)), breakdown: [...new Set(payroll.map((p) => p.periodMonth))].sort().map((m) => `${n(payroll.filter((p) => p.periodMonth === m).length)} for ${m}`) },
    { ...blank('shifts'), count: shifts._count._all, oldest: shifts._min.createdAt?.toISOString() ?? null, newest: shifts._max.createdAt?.toISOString() ?? null, breakdown: status(shiftStatus, 'attendanceStatus') },
    { ...blank('housekeeping'), count: tasks._count._all, oldest: tasks._min.createdAt?.toISOString() ?? null, newest: tasks._max.createdAt?.toISOString() ?? null, breakdown: status(taskStatus, 'status') },
    { ...blank('maintenance'), count: orders.length, byCurrency: moneyOut(fix), ...spanOf(orders.map((o) => o.createdAt)), breakdown: status(orderStatus, 'status') },
    { ...blank('blocks'), count: blocks.length, ...spanOf(blocks.map((b) => b.createdAt)), breakdown: blocks.length ? [plural(blockNights, 'room night', 'room nights')] : [], kept: keptBlocks },
  ];
}

const TAKE = 300;
const at = (d: Date) => d.toISOString();

/** The records of one extra part, newest first, to pick one by one. */
export async function extraRecords(db: PrismaService, w: ExtraScope, part: ExtraPart): Promise<{ list: LaunchRecordDTO[]; total: number }> {
  switch (part) {
    case 'healthclub': {
      const [v, m, nv, nm] = await Promise.all([
        db.healthClubAccessLog.findMany({ where: w.visits, orderBy: { checkedInAt: 'desc' }, take: TAKE }),
        db.healthClubMembership.findMany({ where: w.members, orderBy: { createdAt: 'desc' }, take: TAKE }),
        db.healthClubAccessLog.count({ where: w.visits }),
        db.healthClubMembership.count({ where: w.members }),
      ]);
      const list: LaunchRecordDTO[] = [
        ...v.map((r) => ({ id: `visit:${r.id}`, title: `Visit · ${r.guestName}`, sub: `${words(r.service)} · ${words(r.tier)}${r.packageName ? ` · ${r.packageName}` : ''}`, amountMinor: r.amountPaidMinor > 0n ? r.amountPaidMinor.toString() : null, currency: r.amountPaidMinor > 0n ? r.currency : null, at: at(r.checkedInAt) })),
        ...m.map((r) => ({ id: `member:${r.id}`, title: `Membership ${r.membershipNo} · ${r.memberName}`, sub: `${words(r.tier)} · ${iso(r.startDate)} → ${iso(r.endDate)}`, amountMinor: r.amountMinor.toString(), currency: r.currency, at: at(r.createdAt) })),
      ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, TAKE);
      return { list, total: nv + nm };
    }
    case 'requisitions': {
      const [rows, total] = await Promise.all([db.requisition.findMany({ where: w.requisitions, orderBy: { createdAt: 'desc' }, take: TAKE }), db.requisition.count({ where: w.requisitions })]);
      return { total, list: rows.map((r) => ({ id: r.id, title: `${r.number} · ${r.title}`, sub: `${words(r.department)} · ${words(r.status)} · by ${r.requestedByName}`, amountMinor: (r.totalActualMinor ?? r.totalEstimatedMinor).toString(), currency: r.currency, at: at(r.createdAt) })) };
    }
    case 'stock': {
      const [mv, cs, nmv, ncs] = await Promise.all([
        db.stockMovement.findMany({ where: w.moves, orderBy: { createdAt: 'desc' }, take: TAKE, include: { item: { select: { name: true, unit: true } } } }),
        db.stockCountSession.findMany({ where: w.counts, orderBy: { createdAt: 'desc' }, take: TAKE }),
        db.stockMovement.count({ where: w.moves }),
        db.stockCountSession.count({ where: w.counts }),
      ]);
      const list: LaunchRecordDTO[] = [
        ...mv.map((r) => ({ id: `move:${r.id}`, title: `${words(r.type)} · ${r.item.name}`, sub: `${r.quantity > 0 ? '+' : ''}${r.quantity} ${r.item.unit.toLowerCase()}${r.reference ? ` · ${r.reference}` : ''}${r.recordedByName ? ` · ${r.recordedByName}` : ''}`, amountMinor: r.costMinor?.toString() ?? null, currency: r.costMinor ? r.currency : null, at: at(r.createdAt) })),
        ...cs.map((r) => ({ id: `count:${r.id}`, title: `Stock count ${r.number}`, sub: `${words(r.status)} · ${r.itemsCounted} items · by ${r.startedByName}`, amountMinor: r.gapValueMinor ? r.gapValueMinor.toString() : null, currency: r.gapValueMinor ? 'UGX' : null, at: at(r.createdAt) })),
      ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, TAKE);
      return { list, total: nmv + ncs };
    }
    case 'payroll': {
      const [rows, total] = await Promise.all([db.staffPayrollRecord.findMany({ where: w.payroll, orderBy: { createdAt: 'desc' }, take: TAKE, include: { staff: { select: { firstName: true, lastName: true } } } }), db.staffPayrollRecord.count({ where: w.payroll })]);
      return { total, list: rows.map((r) => ({ id: r.id, title: `${r.staff.firstName} ${r.staff.lastName} · ${r.periodMonth}`, sub: words(r.paymentStatus), amountMinor: r.netSalaryMinor.toString(), currency: r.currency, at: at(r.createdAt) })) };
    }
    case 'shifts': {
      const [rows, total] = await Promise.all([db.staffShift.findMany({ where: w.shifts, orderBy: { createdAt: 'desc' }, take: TAKE, include: { staff: { select: { firstName: true, lastName: true } } } }), db.staffShift.count({ where: w.shifts })]);
      return { total, list: rows.map((r) => ({ id: r.id, title: `${r.staff.firstName} ${r.staff.lastName} · ${iso(r.date)}`, sub: `${words(r.shiftType)} · ${words(r.attendanceStatus)} · ${r.departmentCode}`, amountMinor: null, currency: null, at: at(r.createdAt) })) };
    }
    case 'housekeeping': {
      const [rows, total] = await Promise.all([db.housekeepingTask.findMany({ where: w.tasks, orderBy: { createdAt: 'desc' }, take: TAKE, include: { room: { select: { number: true } } } }), db.housekeepingTask.count({ where: w.tasks })]);
      return { total, list: rows.map((r) => ({ id: r.id, title: `Room ${r.room.number} · ${words(r.kind)}`, sub: `${iso(r.date)} · ${words(r.status)}`, amountMinor: null, currency: null, at: at(r.createdAt) })) };
    }
    case 'maintenance': {
      const [rows, total] = await Promise.all([db.workOrder.findMany({ where: w.workOrders, orderBy: { createdAt: 'desc' }, take: TAKE }), db.workOrder.count({ where: w.workOrders })]);
      return { total, list: rows.map((r) => ({ id: r.id, title: `${r.number} · ${r.title}`, sub: `${words(r.category)} · ${words(r.status)}${r.location ? ` · ${r.location}` : ''}`, amountMinor: r.costMinor?.toString() ?? null, currency: r.costMinor ? (r.currency ?? 'UGX') : null, at: at(r.createdAt) })) };
    }
    case 'blocks': {
      const [rows, total] = await Promise.all([db.roomBlock.findMany({ where: w.blocks, orderBy: { createdAt: 'desc' }, take: TAKE, include: { room: { select: { number: true } } } }), db.roomBlock.count({ where: w.blocks })]);
      return { total, list: rows.map((r) => ({ id: r.id, title: `Room ${r.room.number} · ${words(r.reason)}`, sub: `${iso(r.fromDate)} → ${iso(r.toDate)}${r.releasedAt ? ' · released' : ''}${r.note ? ` · ${r.note}` : ''}`, amountMinor: null, currency: null, at: at(r.createdAt) })) };
    }
  }
}

/** Everything an extra part deletes, for the safety copy. */
export async function extraCopy(db: PrismaService, w: ExtraScope, part: ExtraPart): Promise<Record<string, unknown[]>> {
  switch (part) {
    case 'healthclub':
      return { healthClubVisits: await db.healthClubAccessLog.findMany({ where: w.visits }), healthClubMemberships: await db.healthClubMembership.findMany({ where: w.members }) };
    case 'requisitions':
      return { requisitions: await db.requisition.findMany({ where: w.requisitions, include: { items: true } }) };
    case 'stock':
      return { stockMovements: await db.stockMovement.findMany({ where: w.moves }), stockCounts: await db.stockCountSession.findMany({ where: w.counts }), stockInsights: await db.stockInsight.findMany({ where: w.insights }) };
    case 'payroll':
      return { payroll: await db.staffPayrollRecord.findMany({ where: w.payroll }) };
    case 'shifts':
      return { shifts: await db.staffShift.findMany({ where: w.shifts }) };
    case 'housekeeping':
      return { housekeepingTasks: await db.housekeepingTask.findMany({ where: w.tasks }) };
    case 'maintenance':
      return { workOrders: await db.workOrder.findMany({ where: w.workOrders, include: { notes: true } }) };
    case 'blocks':
      return { roomBlocks: await db.roomBlock.findMany({ where: w.blocks }) };
  }
}

/** Delete one extra part inside the clear's transaction. Returns how many records went. */
export async function extraClear(tx: Tx, inventory: InventoryService, w: ExtraScope, part: ExtraPart): Promise<number> {
  switch (part) {
    case 'healthclub': {
      const v = await tx.healthClubAccessLog.deleteMany({ where: w.visits });
      const m = await tx.healthClubMembership.deleteMany({ where: w.members });
      return v.count + m.count;
    }
    case 'requisitions':
      return (await tx.requisition.deleteMany({ where: w.requisitions })).count; // items go with them
    case 'stock': {
      const mv = await tx.stockMovement.deleteMany({ where: w.moves });
      const cs = await tx.stockCountSession.deleteMany({ where: w.counts });
      await tx.stockInsight.deleteMany({ where: w.insights });
      return mv.count + cs.count;
    }
    case 'payroll':
      return (await tx.staffPayrollRecord.deleteMany({ where: w.payroll })).count;
    case 'shifts':
      return (await tx.staffShift.deleteMany({ where: w.shifts })).count;
    case 'housekeeping':
      return (await tx.housekeepingTask.deleteMany({ where: w.tasks })).count;
    case 'maintenance':
      return (await tx.workOrder.deleteMany({ where: w.workOrders })).count; // notes go with them
    case 'blocks': {
      // A block still holds its nights in the inventory from its start to its end, or to the day it
      // was released (releasing gave back the rest). Give those back, then delete it.
      const rows = await tx.roomBlock.findMany({ where: w.blocks, include: { room: { select: { roomTypeId: true } } } });
      for (const b of rows) {
        const from = iso(b.fromDate);
        const releasedOn = b.releasedAt ? kampalaDay(b.releasedAt) : null;
        const to = releasedOn && releasedOn < iso(b.toDate) ? releasedOn : iso(b.toDate);
        if (from < to) await inventory.unblock(tx, b.room.roomTypeId, nightsOf(from, to));
      }
      return (await tx.roomBlock.deleteMany({ where: { id: { in: rows.map((b) => b.id) } } })).count;
    }
  }
}
