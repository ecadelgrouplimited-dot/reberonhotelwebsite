import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type {
  CurrencyCode,
  Department,
  ExpenseCategoryItemDTO,
  ExpenseCostType,
  ExpenseDTO,
  ExpensePaymentStatus,
  HealthClubAccessLogDTO,
  HealthClubDashboardDTO,
  HealthClubMembershipDTO,
  HealthClubPackageDTO,
  HotelDepartmentDTO,
  InventoryDashboardDTO,
  InventoryItemDTO,
  ItemCategoryDTO,
  InventoryUnitDTO,
  StoreLocationDTO,
  PosInHouseGuestDTO,
  StayOpenBillDTO,
  HealthClubTermDTO,
  MemberCheckDTO,
  PosOrderDTO,
  PosRemovedItemDTO,
  PosOutletDTO,
  PosStaffDTO,
  PosTableDTO,
  QuotationDTO,
  RequisitionDTO,
  StaffAnnouncementDTO,
  StockMovementDTO,
  SupplierDTO,
  TerminalDeviceDTO,
} from '@reberon/contracts';
import { z } from 'zod';
import { formatMoney } from '@reberon/utils';
import type { Request } from 'express';
import type { Prisma } from '@reberon/db';
import type { zDrawerOpenInput } from '@reberon/contracts';
import { hotelToday } from '@reberon/utils';
import {
  zAppendPosOrderItemsInput,
  zAdjustStockCountInput,
  zCheckInHealthClubInput,
  zConvertQuotationToInvoiceInput,
  zCreateAnnouncementInput,
  zCreateCategoryInput,
  zCreateDepartmentInput,
  zCreateExpenseCategoryInput,
  zCreateExpenseInput,
  zCreateInventoryItemInput,
  zCreateMembershipInput,
  zHealthClubPackageInput,
  zUpdateHealthClubPackageInput,
  zUpdateMembershipInput,
  zRenewMembershipInput,
  zCreatePosCategoryInput,
  zCreatePosItemInput,
  zCreatePosOrderInput,
  zCreateQuotationInput,
  zCreateRequisitionInput,
  zCreateSupplierInput,
  zHandoverPosShiftInput,
  zPosTableInput,
  zPosTablePatch,
  zRecordStockMovementInput,
  zReviewRequisitionInput,
  zSettlePosOrderInput,
  zTogglePosItemInput,
  zUpdateCategoryInput,
  zUpdateDepartmentInput,
  zUpdateExpenseCategoryInput,
  zUpdateExpenseInput,
  zUpdateInventoryItemInput,
  zUpdatePosOrderInput,
  zUpdateSupplierInput,
  zReceiveStockInput,
  zStockCountBatchInput,
  skuFromName,
  unitCodeFrom,
  zCreateUnitInput,
  zUpdateUnitInput,
  zCreateLocationInput,
  zUpdateLocationInput,
  type StockBatchResultDTO,
} from '@reberon/contracts';
import { PrismaService } from '../../common/prisma.service.js';
import { AuditService } from '../../common/audit.service.js';
import { has, type AuthUser } from '../../common/auth.js';
import { permissionsOf } from '../../common/access.js';
import { badRequest, forbidden, notFound } from '../../common/errors.js';
import { env } from '../../config.js';
import { stockIn } from '../stock/costing.js';
import { DocumentsService } from '../documents/documents.service.js';
import { renderQrSvg } from '../documents/qr.js';
import { posSlip } from '../documents/slip.js';
import { BRAND, docFooter, docShell, esc, letterhead, loadHotel, TEAR_FEED_HTML } from '../documents/letterhead.js';
import { NotificationsService } from '../notifications/notifications.service.js';
/** Tier follows the package length: a day pass, a month-ish membership or a year. */
const tierOfDays = (days: number): 'DAILY_PASS' | 'MONTHLY' | 'ANNUAL' => (days <= 1 ? 'DAILY_PASS' : days >= 365 ? 'ANNUAL' : 'MONTHLY');
import { assertCanCharge, postRoomCharge, usdRate } from '../booking/room-charge.js';
import { barcodeDto, describeCodes, posBarcodes, setInventoryBarcodes, setPosBarcodes } from './barcodes.js';

/** Everything a bill's DTO needs: its outlet, lines, split parts and kitchen tickets. */
/** "10 Dec 2026 – 8 Jan 2027" in Kampala time */
const validity = (from: Date, to: Date) => {
  const f = (d: Date) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Kampala' }).format(d);
  return `${f(from)} – ${f(to)}`;
};

/** A bill nobody has paid yet (no receipt, not on a room, not voided). */
const OPEN_BILL = { status: { not: 'CANCELLED' as const }, settledAt: null, documentId: null, folioLineId: null };

const ORDER_INCLUDE = {
  outlet: true,
  items: true,
  payments: true,
  tickets: { include: { outlet: { select: { name: true } } }, orderBy: { seq: 'asc' } },
} as const;

/** Stations that make what they sell, so their tickets wait in a queue until served (ADR-110). */
const QUEUED = ['KITCHEN', 'BAR'] as const;
const isQueued = (type?: string | null) => (QUEUED as readonly string[]).includes(type ?? '');
/** What a station's ticket is called: a kitchen order ticket, or a bar order ticket. */
const ticketCode = (type?: string | null) => (type === 'BAR' ? 'BOT' : 'KOT');

/** How far along a ticket is; a bill is as far along as its least-advanced ticket. */
const STAGE: Record<string, number> = { PENDING: 0, PREPARING: 1, READY: 2, COMPLETED: 3 };

@Injectable()
export class OperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly docs: DocumentsService,
    private readonly notifications: NotificationsService,
  ) {}

  private async nextSeq(prefix: string): Promise<string> {
    const year = Number(new Intl.DateTimeFormat('en-CA', { year: 'numeric', timeZone: 'Africa/Kampala' }).format(new Date()));
    const series = `${prefix}-${year}`;
    const [row] = await this.prisma.$queryRaw<{ n: number }[]>`
      INSERT INTO "DocumentSequence" (series, next) VALUES (${series}, 2)
      ON CONFLICT (series) DO UPDATE SET next = "DocumentSequence".next + 1
      RETURNING next - 1 AS n`;
    return `${series}-${String(Number(row!.n)).padStart(5, '0')}`;
  }

  /* ───────────────────────── 1. Point of Sale (Kitchen, Bar, Health Club, Conference) ───────────────────────── */

  async outlets(): Promise<PosOutletDTO[]> {
    const [outlets, invItems] = await Promise.all([
      this.prisma.posOutlet.findMany({
        orderBy: { createdAt: 'asc' },
        include: {
          categories: {
            where: { archivedAt: null },
            orderBy: { sortOrder: 'asc' },
            include: { items: { where: { archivedAt: null }, orderBy: { name: 'asc' }, include: { barcodes: { orderBy: { createdAt: 'asc' } } } } },
          },
        },
      }),
      this.prisma.inventoryItem.findMany({
        select: { id: true, onHand: true, barcodes: { orderBy: { createdAt: 'asc' } } },
      }),
    ]);
    const stockMap = new Map(invItems.map((i) => [i.id, i.onHand]));
    const stockCodes = new Map(invItems.map((i) => [i.id, i.barcodes]));

    return outlets.map((o) => ({
      id: o.id,
      code: o.code,
      name: o.name,
      type: o.type,
      description: o.description,
      deviceStation: o.deviceStation,
      isActive: o.isActive,
      categories: o.categories.map((c) => ({
        id: c.id,
        outletId: c.outletId,
        name: c.name,
        sortOrder: c.sortOrder,
        items: c.items.map((it) => ({
          id: it.id,
          categoryId: it.categoryId,
          sku: it.sku,
          name: it.name,
          description: it.description,
          priceMinorUGX: it.priceMinorUGX.toString(),
          priceMinorUSD: it.priceMinorUSD?.toString() ?? null,
          isAvailable: it.isAvailable,
          prepMinutes: it.prepMinutes,
          inventoryItemId: it.inventoryItemId,
          stockOnHand: it.inventoryItemId ? (stockMap.get(it.inventoryItemId) ?? 0) : null,
          clubService: it.clubService,
          clubDays: it.clubDays,
          barcodes: posBarcodes(it.barcodes, it.inventoryItemId ? stockCodes.get(it.inventoryItemId) : []),
        })),
      })),
    }));
  }

  /** Every open bill, plus anything opened or paid in the last 7 days. */
  async orders(q: { outletId?: string; status?: string; day?: string } = {}): Promise<PosOrderDTO[]> {
    const since = new Date(Date.now() - 7 * 86_400_000);
    // One business day (Kampala): every bill opened or paid that day, however long ago.
    if (q.day && /^\d{4}-\d{2}-\d{2}$/.test(q.day)) {
      const from = new Date(`${q.day}T00:00:00+03:00`);
      const to = new Date(from.getTime() + 86_400_000);
      const rows = await this.prisma.posOrder.findMany({
        where: {
          ...(q.outletId ? { outletId: q.outletId } : {}),
          OR: [{ createdAt: { gte: from, lt: to } }, { settledAt: { gte: from, lt: to } }],
        },
        include: ORDER_INCLUDE,
        orderBy: { createdAt: 'desc' },
        take: 1000,
      });
      return rows.map((r) => this.mapOrder(r));
    }
    const rows = await this.prisma.posOrder.findMany({
      where: {
        ...(q.outletId ? { outletId: q.outletId } : {}),
        ...(q.status ? { status: q.status as any } : {}),
        OR: [
          { settledAt: null, documentId: null, folioLineId: null, status: { not: 'CANCELLED' } },
          { createdAt: { gte: since } },
          { settledAt: { gte: since } },
        ],
      },
      include: ORDER_INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: 400,
    });
    return rows.map((r) => this.mapOrder(r));
  }

  // ───────────── Tables ─────────────

  private async resolveTable(tableId: string | null | undefined) {
    if (!tableId) return null;
    const t = await this.prisma.posTable.findUnique({ where: { id: tableId } });
    if (!t) throw notFound('Table');
    return t;
  }

  private assertTableManager(actor: AuthUser) {
    if (!has(actor, 'pos:manage')) {
      throw forbidden('You are not allowed to change tables');
    }
  }

  async tables(includeInactive = false): Promise<PosTableDTO[]> {
    const todayStart = new Date(`${hotelToday()}T00:00:00+03:00`);
    const rows = await this.prisma.posTable.findMany({
      where: includeInactive ? {} : { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: {
        orders: {
          where: {
            status: { not: 'CANCELLED' },
            OR: [{ settledAt: null, documentId: null, folioLineId: null }, { createdAt: { gte: todayStart } }],
          },
          select: {
            id: true,
            orderNumber: true,
            totalMinor: true,
            currency: true,
            createdAt: true,
            servedByName: true,
            settledAt: true,
            documentId: true,
            folioLineId: true,
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    return rows.map((t) => ({
      id: t.id,
      name: t.name,
      area: t.area,
      seats: t.seats,
      sortOrder: t.sortOrder,
      isActive: t.isActive,
      notes: t.notes,
      outletId: t.outletId ?? null,
      openBills: t.orders
        .filter((o) => !o.settledAt && !o.documentId && !o.folioLineId && o.totalMinor > 0n)
        .map((o) => ({
          id: o.id,
          orderNumber: o.orderNumber,
          totalMinor: o.totalMinor.toString(),
          currency: o.currency as CurrencyCode,
          createdAt: o.createdAt.toISOString(),
          servedByName: o.servedByName,
        })),
      billsToday: t.orders.filter((o) => o.createdAt >= todayStart).length,
    }));
  }

  async createTable(input: z.infer<typeof zPosTableInput>, actor: AuthUser): Promise<PosTableDTO> {
    this.assertTableManager(actor);
    if (await this.prisma.posTable.findUnique({ where: { name: input.name } })) {
      throw badRequest(`A table called ${input.name} already exists`);
    }
    const t = await this.prisma.posTable.create({ data: { ...input, notes: input.notes ?? null } });
    await this.audit.record({
      actor,
      action: 'pos.table.create',
      entityType: 'PosTable',
      entityId: t.id,
      summary: `Added table ${t.name} (${t.area}, ${t.seats} seats)`,
      after: input,
    });
    return (await this.tables(true)).find((x) => x.id === t.id)!;
  }

  async updateTable(id: string, input: z.infer<typeof zPosTablePatch>, actor: AuthUser): Promise<PosTableDTO> {
    this.assertTableManager(actor);
    const before = await this.prisma.posTable.findUnique({ where: { id } });
    if (!before) throw notFound('Table');
    if (input.name && input.name !== before.name && (await this.prisma.posTable.findUnique({ where: { name: input.name } }))) {
      throw badRequest(`A table called ${input.name} already exists`);
    }
    await this.prisma.posTable.update({ where: { id }, data: input });
    await this.audit.record({
      actor,
      action: 'pos.table.update',
      entityType: 'PosTable',
      entityId: id,
      summary: `Updated table ${input.name ?? before.name}`,
      before: { name: before.name, area: before.area, seats: before.seats, sortOrder: before.sortOrder, isActive: before.isActive },
      after: input,
    });
    return (await this.tables(true)).find((x) => x.id === id)!;
  }

  /** Reorder in one go: ids in display order. */
  async reorderTables(ids: string[], actor: AuthUser): Promise<PosTableDTO[]> {
    this.assertTableManager(actor);
    await this.prisma.$transaction(
      ids.map((id, i) => this.prisma.posTable.update({ where: { id }, data: { sortOrder: (i + 1) * 10 } })),
    );
    await this.audit.record({
      actor,
      action: 'pos.table.reorder',
      entityType: 'PosTable',
      entityId: actor.id,
      summary: `Reordered ${ids.length} tables`,
    });
    return this.tables(true);
  }

  async deleteTable(id: string, actor: AuthUser): Promise<{ ok: true }> {
    this.assertTableManager(actor);
    const t = await this.prisma.posTable.findUnique({ where: { id } });
    if (!t) throw notFound('Table');
    const open = await this.prisma.posOrder.count({
      where: { tableId: id, settledAt: null, documentId: null, folioLineId: null, status: { not: 'CANCELLED' } },
    });
    if (open) throw badRequest(`${t.name} has ${open} open bill(s) — settle or move them first`);
    // Past bills keep the table name they were printed with (tableOrRoom); the link is cleared.
    await this.prisma.posTable.delete({ where: { id } });
    await this.audit.record({
      actor,
      action: 'pos.table.delete',
      entityType: 'PosTable',
      entityId: id,
      summary: `Deleted table ${t.name}`,
      before: { name: t.name, area: t.area, seats: t.seats },
    });
    return { ok: true };
  }

  /** People who can serve a bill: active HR staff (on shift today first), plus sign-in users with no HR record. */
  async posStaff(): Promise<PosStaffDTO[]> {
    const today = new Date(`${hotelToday()}T00:00:00.000Z`);
    const [profiles, users] = await Promise.all([
      this.prisma.staffProfile.findMany({
        where: { status: 'ACTIVE' },
        include: { shifts: { where: { date: today }, select: { shiftType: true, attendanceStatus: true } } },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      }),
      this.prisma.user.findMany({
        where: { status: 'ACTIVE' },
        select: { id: true, name: true, jobTitle: true, role: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    const linked = new Set(profiles.map((p) => p.userId).filter(Boolean));
    const onShift = (shifts: { attendanceStatus: string }[]) =>
      shifts.some((sh) => !['ABSENT', 'ON_LEAVE', 'EXCUSED'].includes(sh.attendanceStatus));
    const staff: PosStaffDTO[] = [
      ...profiles.map((p) => ({
        id: p.id,
        name: [p.firstName, p.lastName].filter(Boolean).join(' '),
        jobTitle: p.jobTitle,
        department: p.departmentCode,
        userId: p.userId,
        onShiftToday: onShift(p.shifts),
        shiftType: p.shifts[0]?.shiftType ?? null,
      })),
      ...users
        .filter((u) => !linked.has(u.id))
        .map((u) => ({
          id: u.id,
          name: u.name,
          jobTitle: u.jobTitle,
          department: u.role,
          userId: u.id,
          onShiftToday: false,
          shiftType: null,
        })),
    ];
    return staff.sort((a, b) => Number(b.onShiftToday) - Number(a.onShiftToday) || a.name.localeCompare(b.name));
  }

  /** UGX and USD are never converted: a USD bill can only carry items with a USD price. */
  private posUnitPrice(
    item: { name: string; priceMinorUGX: bigint; priceMinorUSD: bigint | null },
    currency: string,
  ): bigint {
    if (currency !== 'USD') return item.priceMinorUGX;
    if (item.priceMinorUSD === null) throw badRequest(`${item.name} has no USD price — bill it in UGX`);
    return item.priceMinorUSD;
  }

  private mapOrder(r: any): PosOrderDTO {
    return {
      id: r.id,
      orderNumber: r.orderNumber,
      outletId: r.outletId,
      outletName: r.outlet.name,
      outletType: r.outlet.type,
      reservationId: r.reservationId,
      folioLineId: r.folioLineId ?? null,
      documentId: r.documentId,
      isSettled: Boolean(r.settledAt || r.documentId || r.folioLineId || r.totalMinor === 0n),
      tableOrRoom: r.tableOrRoom,
      customerName: r.customerName,
      customerPhone: r.customerPhone,
      status: r.status,
      paymentMethod: r.paymentMethod,
      currency: r.currency as CurrencyCode,
      subtotalMinor: r.subtotalMinor.toString(),
      discountMinor: r.discountMinor.toString(),
      totalMinor: r.totalMinor.toString(),
      notes: r.notes,
      servedById: r.servedById ?? null,
      servedByName: r.servedByName,
      tableId: r.tableId ?? null,
      tickets: (r.tickets ?? []).map((t: any) => ({
        id: t.id,
        seq: t.seq,
        round: t.round,
        outletId: t.outletId,
        outletName: t.outlet?.name ?? '',
        status: t.status,
        itemIds: r.items.filter((i: any) => i.ticketId === t.id).map((i: any) => i.id),
        sentByName: t.sentByName ?? null,
        startedByName: t.startedByName ?? null,
        startedAt: t.startedAt?.toISOString() ?? null,
        readyByName: t.readyByName ?? null,
        readyAt: t.readyAt?.toISOString() ?? null,
        servedByName: t.servedByName ?? null,
        servedAt: t.servedAt?.toISOString() ?? null,
        createdAt: t.createdAt.toISOString(),
      })),
      payments: (r.payments ?? [])
        .slice()
        .sort((a: any, b: any) => +a.createdAt - +b.createdAt)
        .map((p: any) => ({ method: p.method, amountMinor: p.amountMinor.toString(), reference: p.reference ?? null })),
      items: r.items.map((i: any) => ({
        id: i.id,
        itemId: i.itemId,
        itemName: i.itemName,
        quantity: i.quantity,
        unitPriceMinor: i.unitPriceMinor.toString(),
        totalMinor: i.totalMinor.toString(),
        notes: i.notes,
        round: i.round ?? 1,
        addedByName: i.addedByName ?? null,
        addedAtOutlet: i.addedAtOutlet ?? null,
      })),
      createdAt: r.createdAt.toISOString(),
      settledAt: r.settledAt ? r.settledAt.toISOString() : null,
    };
  }

  /** Room guests the tills can bill: in the house, or confirmed and due today — with their room bill's state. */
  async inHouseGuests(): Promise<PosInHouseGuestDTO[]> {
    const today = hotelToday();
    const [reservations, roomTypes] = await Promise.all([
      this.prisma.reservation.findMany({
        where: { OR: [{ status: 'IN_HOUSE' }, { status: 'CONFIRMED', arrival: { lte: new Date(`${today}T00:00:00Z`) }, departure: { gte: new Date(`${today}T00:00:00Z`) } }] },
        include: {
          contact: true,
          rooms: true,
          assignments: { where: { releasedAt: null }, include: { room: true } },
        },
        orderBy: [{ status: 'desc' }, { arrival: 'asc' }],
        take: 200,
      }),
      this.prisma.roomType.findMany({ select: { id: true, name: true } }),
    ]);
    const rtMap = new Map(roomTypes.map((rt) => [rt.id, (rt.name as Record<string, string> | null)?.en ?? 'Room']));
    const open = reservations.length
      ? await this.prisma.posOrder.groupBy({
          by: ['reservationId'],
          where: { reservationId: { in: reservations.map((r) => r.id) }, ...OPEN_BILL },
          _count: { _all: true },
        })
      : [];
    const openBy = new Map(open.map((o) => [o.reservationId, o._count._all]));
    return reservations
      .map((r) => {
        const numbers = r.assignments.map((a) => a.room.number).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        const rtId = r.rooms[0]?.roomTypeId;
        return {
          reservationId: r.id,
          code: r.code,
          status: r.status,
          guestName: r.contact.name,
          guestPhone: r.contact.phone,
          roomNumber: numbers[0] ?? null,
          rooms: numbers.join(', '),
          roomTypeName: rtId ? (rtMap.get(rtId) ?? null) : null,
          currency: r.currency as CurrencyCode,
          balanceMinor: (r.totalMinor - r.paidMinor).toString(),
          roomChargesAllowed: r.roomChargesAllowed,
          openBills: openBy.get(r.id) ?? 0,
        };
      })
      .sort((a, b) => (a.roomNumber ?? '~').localeCompare(b.roomNumber ?? '~', undefined, { numeric: true }));
  }

  /**
   * Bills still open that belong to a stay: linked to it, or (not linked) named after one of its rooms
   * ("Room 204", "Rm 204", "204"). The desk sees them before the guest leaves (ADR-093).
   */
  async stayOpenBills(reservationId: string): Promise<StayOpenBillDTO[]> {
    const r = await this.prisma.reservation.findUnique({
      where: { id: reservationId },
      include: { assignments: { include: { room: { select: { number: true } } } } },
    });
    if (!r) throw notFound('Reservation');
    const numbers = [...new Set(r.assignments.map((a) => a.room.number))];
    const rows = await this.prisma.posOrder.findMany({
      where: {
        ...OPEN_BILL,
        OR: [
          { reservationId },
          ...(numbers.length ? [{ reservationId: null, tableOrRoom: { not: null }, createdAt: { gte: new Date(r.arrival.getTime() - 86_400_000) } }] : []),
        ],
      },
      include: { outlet: { select: { name: true } }, items: { select: { quantity: true } } },
      orderBy: { createdAt: 'asc' },
    });
    const named = (t: string | null) => {
      const m = /^(?:room|rm)?\s*#?\s*([a-z]?\d{2,4}[a-z]?)\b/i.exec((t ?? '').trim());
      return !!m && numbers.some((n) => n.toLowerCase() === m[1]!.toLowerCase());
    };
    return rows
      .filter((o) => o.reservationId === reservationId || named(o.tableOrRoom))
      .map((o) => ({
        id: o.id,
        orderNumber: o.orderNumber,
        outletName: o.outlet.name,
        tableOrRoom: o.tableOrRoom,
        currency: o.currency as CurrencyCode,
        totalMinor: o.totalMinor.toString(),
        items: o.items.reduce((a, i) => a + i.quantity, 0),
        servedByName: o.servedByName,
        createdAt: o.createdAt.toISOString(),
        linked: o.reservationId === reservationId,
      }));
  }

  /** The desk puts a stay's open bills on its room bill in one go (each settled to the room, receipts as usual). */
  async chargeOpenBills(reservationId: string, orderIds: string[], actor: AuthUser) {
    const mine = new Set((await this.stayOpenBills(reservationId)).map((b) => b.id));
    const stray = orderIds.filter((id) => !mine.has(id));
    if (stray.length) throw badRequest('Some of those bills are not open on this stay any more — refresh');
    const done: PosOrderDTO[] = [];
    for (const id of orderIds) done.push(await this.settleOrder(id, { paymentMethod: 'ROOM_FOLIO', reservationId }, actor));
    return { charged: done.length, bills: done.map((o) => ({ id: o.id, orderNumber: o.orderNumber, totalMinor: o.totalMinor, currency: o.currency })) };
  }

  async posStockItems() {
    const items = await this.prisma.inventoryItem.findMany({
      where: { category: { notIn: ['LINEN_GYM', 'LINEN_ROOM', 'FIXED_ASSET'] } }, // used-up stock, custom categories included
      orderBy: { name: 'asc' },
      select: {
        id: true, sku: true, name: true, category: true, department: true, onHand: true, unit: true,
        avgCostMinor: true, unitCostMinor: true, currency: true,
        barcodes: { orderBy: { createdAt: 'asc' } },
      },
    });
    // Cost per stock unit helps whoever puts it on the menu set a price (the import picker shows it).
    return items.map(({ avgCostMinor, unitCostMinor, ...i }) => ({
      ...i,
      costMinor: (avgCostMinor > 0n ? avgCostMinor : unitCostMinor).toString(),
      barcodes: i.barcodes.map(barcodeDto),
    }));
  }

  /**
   * A menu item tied to a stock item can't be sold past what the store holds: either the count is
   * wrong (someone must adjust it) or the sale is. Nothing is rung up when this refuses.
   */
  private async assertInStock(lines: { inventoryItemId: string | null; quantity: number; itemName: string }[]) {
    const need = new Map<string, { qty: number; names: Set<string> }>();
    for (const l of lines) {
      if (!l.inventoryItemId || l.quantity <= 0) continue;
      const n = need.get(l.inventoryItemId) ?? { qty: 0, names: new Set<string>() };
      n.qty += l.quantity;
      n.names.add(l.itemName);
      need.set(l.inventoryItemId, n);
    }
    if (!need.size) return;
    const stock = await this.prisma.inventoryItem.findMany({ where: { id: { in: [...need.keys()] } }, select: { id: true, name: true, onHand: true } });
    const short = stock.filter((st) => need.get(st.id)!.qty > st.onHand);
    if (!short.length) return;
    const what = short
      .map((st) => {
        const n = need.get(st.id)!;
        return `${[...n.names].join(' / ')}: ${st.onHand <= 0 ? 'none' : `only ${st.onHand}`} left, ${n.qty} asked`;
      })
      .join('; ');
    throw badRequest(
      `Not enough in stock: ${what}. If more has arrived, a manager must adjust the stock first (Inventory → the item → Count stock or Record movement), then sell.`,
    );
  }

  /** Before ringing up a bill for a room: the stay can take charges, and a bill in the other currency has a rate to cross at. */
  private async precheckRoomCharge(reservationId: string, currency: string) {
    await this.prisma.$transaction(async (tx) => {
      const { r } = await assertCanCharge(tx, reservationId);
      if (r.currency !== currency && !(await usdRate(tx))) {
        throw badRequest(`${r.contact.name}'s room bill is in ${r.currency} and this bill is in ${currency}. A manager must set the dollar rate (Settings → Receipts, Tax & Invoicing) first — or bill in ${r.currency}.`);
      }
    });
  }

  async createOrder(input: z.infer<typeof zCreatePosOrderInput>, actor: AuthUser): Promise<PosOrderDTO> {
    // Paid now but in parts: ring it up as an open bill, then settle it with the split (one path for
    // receipts and room charges), keeping the status a paid order gets (the kitchen still cooks it).
    // Straight to a room: ring it up open, then settle it to the room — the one path that posts it
    // to the folio and raises the stay's balance (ADR-093). Checked first, so nothing is half-made.
    if (input.settleNow && !input.split?.length && input.paymentMethod === 'ROOM_FOLIO') {
      if (!input.reservationId) throw badRequest('Select an active room reservation to charge to a room folio');
      await this.precheckRoomCharge(input.reservationId, input.currency);
      const outlet = await this.prisma.posOutlet.findUnique({ where: { id: input.outletId }, select: { type: true } });
      const open = await this.createOrder({ ...input, settleNow: false, status: input.status ?? (isQueued(outlet?.type) ? 'PREPARING' : 'COMPLETED') }, actor);
      return this.settleOrder(open.id, { paymentMethod: 'ROOM_FOLIO', reservationId: input.reservationId, customerName: input.customerName }, actor, { keepStatus: true });
    }
    if (input.settleNow && input.split?.length) {
      const { split, ...rest } = input;
      const outlet = await this.prisma.posOutlet.findUnique({ where: { id: input.outletId }, select: { type: true } });
      // Check the split against the bill before anything is rung up or taken from stock.
      const menu = await this.prisma.posItem.findMany({ where: { id: { in: input.items.map((x) => x.itemId) } } });
      const byId = new Map(menu.map((m) => [m.id, m]));
      const subtotal = input.items.reduce((a, x) => {
        const m = byId.get(x.itemId);
        return m ? a + this.posUnitPrice(m, input.currency) * BigInt(x.quantity) : a;
      }, 0n);
      const disc = BigInt(input.discountMinor ?? '0');
      this.splitParts({ paymentMethod: input.paymentMethod, split }, subtotal > disc ? subtotal - disc : 0n, input.currency);
      if (split.some((p) => p.method === 'ROOM_FOLIO')) {
        if (!input.reservationId) throw badRequest('Select an active room reservation to charge to a room folio');
        await this.precheckRoomCharge(input.reservationId, input.currency);
      }
      const open = await this.createOrder({ ...rest, settleNow: false, status: input.status ?? (isQueued(outlet?.type) ? 'PREPARING' : 'COMPLETED') }, actor);
      return this.settleOrder(open.id, { paymentMethod: input.paymentMethod, reservationId: input.reservationId ?? null, split }, actor, { keepStatus: true });
    }
    const outlet = await this.prisma.posOutlet.findUnique({ where: { id: input.outletId } });
    if (!outlet) throw notFound('POS Outlet');

    const dbItems = await this.prisma.posItem.findMany({
      where: { id: { in: input.items.map((x) => x.itemId) } },
    });
    const itemMap = new Map(dbItems.map((x) => [x.id, x]));
    if (input.settleNow !== false) this.assertMemberName(dbItems, input.customerName);

    let subtotal = 0n;
    const orderLines = input.items.map((reqItem) => {
      const dbIt = itemMap.get(reqItem.itemId);
      if (!dbIt) throw badRequest('One or more menu items were not found');
      if (!dbIt.isAvailable) throw badRequest(`${dbIt.name} is currently marked unavailable`);
      const unitPrice = this.posUnitPrice(dbIt, input.currency);
      const lineTotal = unitPrice * BigInt(reqItem.quantity);
      subtotal += lineTotal;
      return {
        itemId: dbIt.id,
        itemName: dbIt.name,
        quantity: reqItem.quantity,
        unitPriceMinor: unitPrice,
        totalMinor: lineTotal,
        notes: reqItem.notes ?? null,
        inventoryItemId: dbIt.inventoryItemId,
      };
    });
    await this.assertInStock(orderLines);

    const discount = BigInt(input.discountMinor || '0');
    const total = subtotal > discount ? subtotal - discount : 0n;
    const table = await this.resolveTable(input.tableId);
    const orderNumber = await this.nextSeq('ORD');
    const settleNow = input.settleNow !== false;

    const folioLineId: string | null = null;
    let documentId: string | null = null;
    let guestName = input.customerName || 'Walk-in Guest';
    let guestPhone = input.customerPhone || null;

    if (input.reservationId) {
      const res = await this.prisma.reservation.findUnique({
        where: { id: input.reservationId },
        include: { contact: true, folio: true },
      });
      if (res) {
        if (!input.customerName) guestName = res.contact.name;
        if (!input.customerPhone) guestPhone = res.contact.phone;
      }
    }
    // (A bill paid to a room never gets here settled: it goes through settleOrder above.)

    if (settleNow && input.paymentMethod !== 'ROOM_FOLIO' && total > 0n) {
      const todayIso = new Date().toISOString().slice(0, 10);
      const doc = await this.docs.issueDirectDocument({
        kind: 'RECEIPT',
        reservationId: input.reservationId ?? null,
        currency: input.currency,
        amountMinor: total,
        issuedTo: { name: guestName, phone: guestPhone, email: null },
        lines: orderLines.map((l) => ({
          date: todayIso,
          description: `${l.quantity} × ${l.itemName}${l.notes ? ` (${l.notes})` : ''}`,
          amountMinor: l.totalMinor.toString(),
        })),
        payment: {
          method: input.paymentMethod.replace('_', ' '),
          reference: orderNumber,
          purpose: `${outlet.name} — ${orderLines.map((l) => `${l.quantity}× ${l.itemName}`).join(', ')}`,
        },
        note: input.tableOrRoom ? `Station / Table: ${input.tableOrRoom}` : null,
        actor: { id: actor.id, name: actor.name },
      });
      documentId = doc.id;
    }

    const defaultStatus =
      input.status ??
      (!settleNow
        ? 'PREPARING'
        : isQueued(outlet.type)
          ? 'PREPARING'
          : 'COMPLETED');

    const created = await this.prisma.posOrder.create({
      data: {
        orderNumber,
        outletId: outlet.id,
        reservationId: input.reservationId ?? null,
        folioLineId,
        documentId,
        settledAt: folioLineId || documentId || (settleNow && total === 0n) ? new Date() : null,
        tableId: table?.id ?? null,
        tableOrRoom: input.tableOrRoom || table?.name || null,
        customerName: guestName,
        customerPhone: guestPhone,
        status: defaultStatus,
        paymentMethod: input.paymentMethod,
        currency: input.currency,
        subtotalMinor: subtotal,
        discountMinor: discount,
        totalMinor: total,
        notes: input.notes ?? null,
        // Whoever is signed in serves the bill — never a name picked on the screen (ADR-062).
        servedById: actor.id,
        servedByName: actor.name,
        items: {
          create: orderLines.map((l) => ({
            itemId: l.itemId,
            itemName: l.itemName,
            quantity: l.quantity,
            unitPriceMinor: l.unitPriceMinor,
            totalMinor: l.totalMinor,
            notes: l.notes,
            addedByName: actor.name,
            addedAtOutlet: outlet.name,
          })),
        },
      },
      include: ORDER_INCLUDE,
    });

    // Auto-decrement inventory for items linked to stock SKUs
    for (const l of orderLines) {
      if (l.inventoryItemId) {
        const inv = await this.prisma.inventoryItem.findUnique({ where: { id: l.inventoryItemId } });
        if (inv) {
          const nextOnHand = Math.max(0, inv.onHand - l.quantity);
          await this.prisma.inventoryItem.update({
            where: { id: inv.id },
            data: { onHand: nextOnHand },
          });
          await this.prisma.stockMovement.create({
            data: {
              itemId: inv.id,
              type: 'STOCK_OUT',
              quantity: l.quantity,
              balanceAfter: nextOnHand,
              department: outlet.type,
              reference: orderNumber,
              notes: `POS Sale: ${l.quantity}× ${l.itemName}`,
              recordedById: actor.id,
              recordedByName: actor.name,
            },
          });
        }
      }
    }

    await this.audit.record({
      actor,
      action: 'pos.order.create',
      entityType: 'PosOrder',
      entityId: created.id,
      summary: `${outlet.name} order ${orderNumber} (${settleNow ? input.paymentMethod : 'OPEN TAB'})`,
    });

    await this.sendTickets(created.id, actor, { paidNow: settleNow, handedOver: input.status === 'COMPLETED' });
    await this.syncOrderStatus(created.id);
    if (created.settledAt) await this.enrolFromPos(created.id, actor);
    return this.mapOrder(await this.prisma.posOrder.findUniqueOrThrow({ where: { id: created.id }, include: ORDER_INCLUDE }));
  }

  /**
   * Active-bill ownership guardrail: an open bill can only be edited, added to, or voided
   * by whoever is currently serving it (including after a shift handover) or a manager (`pos:manage`).
   */
  private assertCanModifyBill(
    order: { orderNumber: string; servedById: string | null; servedByName: string | null },
    actor: AuthUser,
    action: 'edit' | 'add items to' | 'void',
  ) {
    if (has(actor, 'pos:manage')) return;
    const isOwner = order.servedById
      ? order.servedById === actor.id
      : Boolean(order.servedByName && order.servedByName === actor.name);
    if (!isOwner) {
      const owner = order.servedByName || 'the person who opened it';
      throw forbidden(
        `Only ${owner} (who serves ${order.orderNumber}) or a manager can ${action} this bill. Ask them to hand it over first.`,
      );
    }
  }

  async appendOrderItems(
    orderId: string,
    input: z.infer<typeof zAppendPosOrderItemsInput>,
    actor: AuthUser,
  ): Promise<PosOrderDTO> {
    const existing = await this.prisma.posOrder.findUnique({
      where: { id: orderId },
      include: ORDER_INCLUDE,
    });
    if (!existing) throw notFound('POS Order');
    if (existing.status === 'CANCELLED') throw badRequest('Cannot add items to a cancelled order');
    if (existing.documentId || existing.folioLineId) {
      throw badRequest('This order is already settled. Create a new order instead.');
    }
    // Rounds are additive and open to every till: the kitchen can add a drink to a bar bill and the
    // bar a plate to a dining bill. Editing, voiding and settling stay with whoever serves the bill.
    const addingOutlet = input.outletId ? await this.prisma.posOutlet.findUnique({ where: { id: input.outletId } }) : null;
    const round = existing.items.reduce((m, i) => Math.max(m, i.round ?? 1), 1) + 1;

    const dbItems = await this.prisma.posItem.findMany({
      where: { id: { in: input.items.map((x) => x.itemId) } },
      include: { category: { include: { outlet: true } } },
    });
    const itemMap = new Map(dbItems.map((x) => [x.id, x]));

    let addedSubtotal = 0n;
    const newLines = input.items.map((reqItem) => {
      const dbIt = itemMap.get(reqItem.itemId);
      if (!dbIt) throw badRequest('One or more menu items were not found');
      if (!dbIt.isAvailable) throw badRequest(`${dbIt.name} is currently marked unavailable`);
      const unitPrice = this.posUnitPrice(dbIt, existing.currency);
      const lineTotal = unitPrice * BigInt(reqItem.quantity);
      addedSubtotal += lineTotal;
      return {
        itemId: dbIt.id,
        itemName: dbIt.name,
        quantity: reqItem.quantity,
        unitPriceMinor: unitPrice,
        totalMinor: lineTotal,
        notes: reqItem.notes ?? null,
        inventoryItemId: dbIt.inventoryItemId,
        stockDepartment: dbIt.category.outlet.type,
      };
    });
    await this.assertInStock(newLines);

    const nextSubtotal = existing.subtotalMinor + addedSubtotal;
    const nextTotal = nextSubtotal > existing.discountMinor ? nextSubtotal - existing.discountMinor : 0n;
    const combinedNotes = input.notes
      ? existing.notes
        ? `${existing.notes} | ${input.notes}`
        : input.notes
      : existing.notes;

    const updated = await this.prisma.posOrder.update({
      where: { id: orderId },
      data: {
        subtotalMinor: nextSubtotal,
        totalMinor: nextTotal,
        notes: combinedNotes,
        status: 'PREPARING',
        items: {
          create: newLines.map((l) => ({
            itemId: l.itemId,
            itemName: l.itemName,
            quantity: l.quantity,
            unitPriceMinor: l.unitPriceMinor,
            totalMinor: l.totalMinor,
            notes: l.notes,
            round,
            addedByName: actor.name,
            addedAtOutlet: addingOutlet?.name ?? existing.outlet.name,
          })),
        },
      },
      include: ORDER_INCLUDE,
    });

    for (const l of newLines) {
      if (l.inventoryItemId) {
        const inv = await this.prisma.inventoryItem.findUnique({ where: { id: l.inventoryItemId } });
        if (inv) {
          const nextOnHand = Math.max(0, inv.onHand - l.quantity);
          await this.prisma.inventoryItem.update({
            where: { id: inv.id },
            data: { onHand: nextOnHand },
          });
          await this.prisma.stockMovement.create({
            data: {
              itemId: inv.id,
              type: 'STOCK_OUT',
              quantity: l.quantity,
              balanceAfter: nextOnHand,
              department: l.stockDepartment,
              reference: existing.orderNumber,
              notes: `POS Tab Add: ${l.quantity}× ${l.itemName}`,
              recordedById: actor.id,
              recordedByName: actor.name,
            },
          });
        }
      }
    }

    await this.audit.record({
      actor,
      action: 'pos.order.append',
      entityType: 'PosOrder',
      entityId: orderId,
      summary: `Round ${round}: ${actor.name} added ${newLines.length} item(s) to ${existing.orderNumber} (${existing.servedByName ?? 'unassigned'}'s bill) from ${addingOutlet?.name ?? existing.outlet.name}`,
    });

    await this.sendTickets(orderId, actor);
    await this.syncOrderStatus(orderId);
    return this.mapOrder(await this.prisma.posOrder.findUniqueOrThrow({ where: { id: orderId }, include: ORDER_INCLUDE }));
  }

  async settleOrder(
    orderId: string,
    input: z.infer<typeof zSettlePosOrderInput>,
    actor: AuthUser,
    /** Paid at the moment of ordering: keep the kitchen status the new order was given */
    opts: { keepStatus?: boolean } = {},
  ): Promise<PosOrderDTO> {
    const order = await this.prisma.posOrder.findUnique({
      where: { id: orderId },
      include: ORDER_INCLUDE,
    });
    if (!order) throw notFound('POS Order');
    if (order.status === 'CANCELLED') throw badRequest('Cannot settle a cancelled order');
    if (order.documentId || order.folioLineId) {
      return this.mapOrder(order);
    }

    {
      const menu = await this.prisma.posItem.findMany({ where: { id: { in: order.items.map((i) => i.itemId) } }, select: { name: true, clubDays: true } });
      this.assertMemberName(menu, input.customerName || order.customerName);
    }
    const discount = input.discountMinor !== undefined ? BigInt(input.discountMinor) : order.discountMinor;
    const total = order.subtotalMinor > discount ? order.subtotalMinor - discount : 0n;
    const reservationId = input.reservationId ?? order.reservationId;
    let guestName = input.customerName || order.customerName || 'Walk-in Guest';
    let guestPhone = input.customerPhone || order.customerPhone || null;
    let folioLineId: string | null = null;
    let documentId: string | null = null;

    // The parts it is paid in: one method for the whole bill, or a split (cash + Mobile Money…).
    const parts = this.splitParts(input, total, order.currency as 'UGX' | 'USD');
    const folioPart = parts.find((p) => p.method === 'ROOM_FOLIO');
    const takenParts = parts.filter((p) => p.method !== 'ROOM_FOLIO');
    const taken = takenParts.reduce((a, p) => a + p.amountMinor, 0n);
    const isSplit = parts.length > 1;
    const say = (p: { method: string; amountMinor: bigint }) => `${p.method.replace('_', ' ').toLowerCase()} ${formatMoney(p.amountMinor, order.currency)}`;

    let roomNote: string | null = null;
    if (folioPart && folioPart.amountMinor > 0n) {
      if (!reservationId) throw badRequest('Select an active room reservation to charge to a room folio');
      const summary = order.items.map((l) => `${l.quantity}× ${l.itemName}`).join(', ');
      // Posted and marked on the bill in one go: two tills settling the same bill cannot both charge the room.
      const charged = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "PosOrder" WHERE id = ${orderId}::uuid FOR UPDATE`;
        const fresh = await tx.posOrder.findUniqueOrThrow({ where: { id: orderId }, select: { folioLineId: true, documentId: true } });
        if (fresh.folioLineId || fresh.documentId) throw badRequest(`${order.orderNumber} was just paid on another till`);
        const c = await postRoomCharge(tx, {
          reservationId,
          amountMinor: folioPart.amountMinor,
          currency: order.currency,
          kind: 'FNB',
          description: `${order.outlet.name} (${order.orderNumber})${isSplit ? ` — part of the bill, ${formatMoney(folioPart.amountMinor, order.currency)}` : ''}: ${summary}`,
          actor: { id: actor.id, name: actor.name },
          source: `${order.outlet.name} bill ${order.orderNumber}`,
        });
        await tx.posOrder.update({ where: { id: orderId }, data: { folioLineId: c.lineId, reservationId, settledAt: new Date() } });
        return c;
      });
      const res = await this.prisma.reservation.findUniqueOrThrow({ where: { id: reservationId }, include: { contact: true } });
      guestName = res.contact.name;
      guestPhone = res.contact.phone;
      folioLineId = charged.lineId;
      const crossed = charged.folioCurrency !== order.currency ? ` (${formatMoney(charged.postedMinor, charged.folioCurrency as CurrencyCode)} on the room bill)` : '';
      roomNote = `${formatMoney(folioPart.amountMinor, order.currency)} charged to room ${charged.rooms || ''} (${res.code})${crossed}`.replace('room  (', 'the room (');
    }
    if (taken > 0n) {
      const todayIso = new Date().toISOString().slice(0, 10);
      const refs = takenParts.filter((p) => p.reference).map((p) => `${p.method.replace('_', ' ')}: ${p.reference}`);
      const doc = await this.docs.issueDirectDocument({
        kind: 'RECEIPT',
        reservationId: reservationId ?? null,
        currency: order.currency,
        amountMinor: taken,
        issuedTo: { name: guestName, phone: guestPhone, email: null },
        lines: order.items.map((l) => ({
          date: todayIso,
          description: `${l.quantity} × ${l.itemName}${l.notes ? ` (${l.notes})` : ''}`,
          amountMinor: l.totalMinor.toString(),
        })),
        payment: {
          method: isSplit ? `Split: ${takenParts.map(say).join(' + ')}` : takenParts[0]!.method.replace('_', ' '),
          reference: refs.length ? `${order.orderNumber} · Ref: ${refs.join(' · ')}` : order.orderNumber,
          purpose: `${order.outlet.name} — ${order.items.map((l) => `${l.quantity}× ${l.itemName}`).join(', ')}`,
        },
        note: [
          order.tableOrRoom ? `Station / Table: ${order.tableOrRoom}` : null,
          order.servedByName ? `Waiter / Server: ${order.servedByName}` : null,
          roomNote,
          `Payment Confirmed By: ${actor.name}`,
        ]
          .filter(Boolean)
          .join(' · '),
        actor: { id: actor.id, name: actor.name },
      });
      documentId = doc.id;
    }
    // The bill's own method is its biggest part, so older screens and filters still read sensibly.
    const mainMethod = parts.slice().sort((a, b) => (b.amountMinor > a.amountMinor ? 1 : b.amountMinor < a.amountMinor ? -1 : 0))[0]!.method;
    if (isSplit) {
      await this.prisma.posPayment.deleteMany({ where: { orderId } });
      await this.prisma.posPayment.createMany({
        data: parts.map((p) => ({ orderId, method: p.method, amountMinor: p.amountMinor, reference: p.reference ?? null })),
      });
    }

    const updated = await this.prisma.posOrder.update({
      where: { id: orderId },
      data: {
        paymentMethod: mainMethod,
        reservationId: reservationId ?? null,
        customerName: guestName,
        customerPhone: guestPhone,
        discountMinor: discount,
        totalMinor: total,
        folioLineId,
        documentId,
        settledAt: new Date(),
        // The kitchen tickets say how far the food is; paying doesn't serve it.
        ...(opts.keepStatus || order.tickets.length ? {} : { status: 'COMPLETED' as const }),
      },
      include: ORDER_INCLUDE,
    });

    // Paying doesn't serve anything: kitchen and bar tickets stay in their queue until somebody marks
    // them served. The other outlets (gym, conference) have no queue, so paying closes theirs.
    await this.prisma.posTicket.updateMany({
      where: { orderId, status: { in: ['PENDING', 'PREPARING', 'READY'] }, outlet: { type: { notIn: [...QUEUED] } } },
      data: { status: 'COMPLETED', servedAt: new Date(), servedByName: actor.name },
    });
    await this.syncOrderStatus(orderId);

    await this.audit.record({
      actor,
      action: 'pos.order.settle',
      entityType: 'PosOrder',
      entityId: orderId,
      summary: `Confirmed payment & settled ${order.orderNumber} via ${isSplit ? `a split: ${parts.map(say).join(' + ')}` : input.paymentMethod}${input.paymentReference ? ` (Ref: ${input.paymentReference})` : ''}`,
      after: isSplit ? { split: parts.map((p) => ({ method: p.method, amountMinor: p.amountMinor.toString(), reference: p.reference ?? null })) } : undefined,
    });
    await this.enrolFromPos(orderId, actor);

    return this.mapOrder(await this.prisma.posOrder.findUniqueOrThrow({ where: { id: orderId }, include: ORDER_INCLUDE }));
  }

  /**
   * The parts a bill is paid in. Without a split, one part: the whole total by the chosen method.
   * A split's parts must add up to the total exactly; at most one may go to a room.
   */
  private splitParts(input: z.infer<typeof zSettlePosOrderInput>, total: bigint, currency: 'UGX' | 'USD') {
    if (!input.split?.length) {
      return [{ method: input.paymentMethod, amountMinor: total, reference: input.paymentReference?.trim() || undefined }];
    }
    const parts = input.split.map((p) => ({ method: p.method, amountMinor: BigInt(p.amountMinor), reference: p.reference?.trim() || undefined }));
    if (parts.some((p) => p.amountMinor <= 0n)) throw badRequest('Every part of a split needs an amount');
    if (parts.filter((p) => p.method === 'ROOM_FOLIO').length > 1) throw badRequest('Only one part can go to a room');
    const sum = parts.reduce((a, p) => a + p.amountMinor, 0n);
    if (sum !== total) {
      throw badRequest(
        sum < total
          ? `The parts add up to ${formatMoney(sum, currency)}: ${formatMoney(total - sum, currency)} of the bill is still unpaid`
          : `The parts add up to ${formatMoney(sum, currency)}, more than the bill of ${formatMoney(total, currency)}`,
      );
    }
    return parts;
  }

  async updateOrder(
    orderId: string,
    input: z.infer<typeof zUpdatePosOrderInput>,
    actor: AuthUser,
  ): Promise<PosOrderDTO> {
    const existing = await this.prisma.posOrder.findUnique({
      where: { id: orderId },
      include: { outlet: true, items: { include: { item: true } } },
    });
    if (!existing) throw notFound('POS Order');
    if (existing.status === 'CANCELLED') throw badRequest('Cannot edit a cancelled order');
    if (existing.documentId || existing.folioLineId) {
      throw badRequest('Cannot edit a bill after payment has already been confirmed and settled');
    }
    this.assertCanModifyBill(existing, actor, 'edit');

    let nextSubtotal = existing.subtotalMinor;
    let replacementLines:
      | {
          itemId: string;
          itemName: string;
          quantity: number;
          unitPriceMinor: bigint;
          totalMinor: bigint;
          notes: string | null;
          inventoryItemId: string | null;
        }[]
      | null = null;

    if (input.items && input.items.length > 0) {
      const dbItems = await this.prisma.posItem.findMany({
        where: { id: { in: input.items.map((x) => x.itemId) } },
      });
      const itemMap = new Map(dbItems.map((x) => [x.id, x]));
      let sub = 0n;
      replacementLines = input.items.map((reqItem) => {
        const dbIt = itemMap.get(reqItem.itemId);
        if (!dbIt) throw badRequest('One or more menu items were not found');
        const unitPrice = this.posUnitPrice(dbIt, existing.currency);
        const lineTotal = unitPrice * BigInt(reqItem.quantity);
        sub += lineTotal;
        return {
          itemId: dbIt.id,
          itemName: dbIt.name,
          quantity: reqItem.quantity,
          unitPriceMinor: unitPrice,
          totalMinor: lineTotal,
          notes: reqItem.notes ?? null,
          inventoryItemId: dbIt.inventoryItemId,
        };
      });
      nextSubtotal = sub;

      // Reconcile inventory delta between old items and edited items
      const oldQtyByInv = new Map<string, number>();
      for (const oldLine of existing.items) {
        const invId = oldLine.item?.inventoryItemId;
        if (invId) oldQtyByInv.set(invId, (oldQtyByInv.get(invId) ?? 0) + oldLine.quantity);
      }
      const newQtyByInv = new Map<string, number>();
      for (const newLine of replacementLines) {
        if (newLine.inventoryItemId) {
          newQtyByInv.set(
            newLine.inventoryItemId,
            (newQtyByInv.get(newLine.inventoryItemId) ?? 0) + newLine.quantity,
          );
        }
      }
      const allInvIds = new Set([...oldQtyByInv.keys(), ...newQtyByInv.keys()]);
      // Only what the edit adds has to come from the store (the rest was taken when it was rung up).
      await this.assertInStock(
        [...newQtyByInv].map(([invId, q]) => ({
          inventoryItemId: invId,
          quantity: q - (oldQtyByInv.get(invId) ?? 0),
          itemName: replacementLines!.find((l) => l.inventoryItemId === invId)?.itemName ?? 'Item',
        })),
      );
      for (const invId of allInvIds) {
        const prevQty = oldQtyByInv.get(invId) ?? 0;
        const nextQty = newQtyByInv.get(invId) ?? 0;
        const diff = nextQty - prevQty;
        if (diff !== 0) {
          const inv = await this.prisma.inventoryItem.findUnique({ where: { id: invId } });
          if (inv) {
            const nextOnHand = Math.max(0, inv.onHand - diff);
            await this.prisma.inventoryItem.update({
              where: { id: inv.id },
              data: { onHand: nextOnHand },
            });
            await this.prisma.stockMovement.create({
              data: {
                itemId: inv.id,
                type: diff > 0 ? 'STOCK_OUT' : 'STOCK_IN',
                quantity: Math.abs(diff),
                balanceAfter: nextOnHand,
                department: existing.outlet.type,
                reference: existing.orderNumber,
                notes: `POS Bill Edit (${existing.orderNumber}): ${diff > 0 ? '+' : ''}${diff}`,
                recordedById: actor.id,
                recordedByName: actor.name,
              },
            });
          }
        }
      }
    }

    const nextDiscount =
      input.discountMinor !== undefined ? BigInt(input.discountMinor) : existing.discountMinor;
    const nextTotal = nextSubtotal > nextDiscount ? nextSubtotal - nextDiscount : 0n;

    const attribution = new Map<string, { round: number; addedByName: string | null; addedAtOutlet: string | null; ticketId: string | null }[]>();
    const nextRound = existing.items.reduce((m, i) => Math.max(m, i.round ?? 1), 0) + 1;
    for (const i of existing.items) {
      const q = attribution.get(i.itemId) ?? [];
      q.push({ round: i.round ?? 1, addedByName: i.addedByName ?? null, addedAtOutlet: i.addedAtOutlet ?? null, ticketId: i.ticketId ?? null });
      attribution.set(i.itemId, q);
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      if (replacementLines) {
        await tx.posOrderItem.deleteMany({ where: { orderId } });
      }
      return tx.posOrder.update({
        where: { id: orderId },
        data: {
          ...(input.tableOrRoom !== undefined ? { tableOrRoom: input.tableOrRoom } : {}),
          ...(input.tableId !== undefined ? { tableId: (await this.resolveTable(input.tableId))?.id ?? null } : {}),
          ...(input.customerName !== undefined ? { customerName: input.customerName || 'Walk-in Guest' } : {}),
          ...(input.customerPhone !== undefined ? { customerPhone: input.customerPhone } : {}),
          ...(input.reservationId !== undefined ? { reservationId: input.reservationId } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          subtotalMinor: nextSubtotal,
          discountMinor: nextDiscount,
          totalMinor: nextTotal,
          ...(replacementLines
            ? {
                items: {
                  create: replacementLines.map((l) => {
                    // An edit keeps each line's round and who added it; a brand-new line is the editor's.
                    const was = attribution.get(l.itemId)?.shift();
                    return {
                      itemId: l.itemId,
                      itemName: l.itemName,
                      quantity: l.quantity,
                      unitPriceMinor: l.unitPriceMinor,
                      totalMinor: l.totalMinor,
                      notes: l.notes,
                      // A line added while editing is new food: its own round and its own ticket.
                      round: was?.round ?? nextRound,
                      addedByName: was ? was.addedByName : actor.name,
                      addedAtOutlet: was ? was.addedAtOutlet : existing.outlet.name,
                      ticketId: was?.ticketId ?? null,
                    };
                  }),
                },
              }
            : {}),
        },
        include: ORDER_INCLUDE,
      });
    });

    await this.audit.record({
      actor,
      action: 'pos.order.update',
      entityType: 'PosOrder',
      entityId: orderId,
      summary: `Updated open POS bill ${existing.orderNumber} (${updated.tableOrRoom || 'Counter'} · served by ${updated.servedByName || '—'}; edited by ${actor.name})`,
    });

    if (replacementLines) {
      // Tickets whose lines were all taken off go; new lines go to the kitchen as a new ticket.
      await this.prisma.posTicket.deleteMany({ where: { orderId, items: { none: {} } } });
      await this.sendTickets(orderId, actor);
      await this.syncOrderStatus(orderId);
    }
    return this.mapOrder(await this.prisma.posOrder.findUniqueOrThrow({ where: { id: orderId }, include: ORDER_INCLUDE }));
  }

  /**
   * Change of shift (ADR-062): your own open bills go to a colleague who can use the POS. Only a
   * manager (pos:manage) can move someone else's bills. The receiving name is their account's.
   */
  async handoverShift(
    input: z.infer<typeof zHandoverPosShiftInput>,
    actor: AuthUser,
  ): Promise<{ transferredCount: number; toStaffName: string }> {
    const manager = has(actor, 'pos:manage');
    const to = await this.prisma.user.findUnique({ where: { id: input.toStaffId }, select: { id: true, name: true, status: true, role: true, grants: true, revokes: true } });
    if (!to || to.status !== 'ACTIVE') throw badRequest('Choose a colleague with a House account to take over');
    if (!permissionsOf(to).includes('pos:operate')) throw badRequest(`${to.name} can’t use the POS, so can’t take over bills`);
    const fromId = manager && input.fromStaffId ? input.fromStaffId : actor.id;
    if (fromId === to.id) throw badRequest('Choose someone else to take over');

    const open = { status: { not: 'CANCELLED' as const }, documentId: null, folioLineId: null, settledAt: null };
    const candidates = await this.prisma.posOrder.findMany({
      where: { ...open, ...(input.orderIds?.length ? { id: { in: input.orderIds } } : { servedById: fromId }) },
      select: { id: true, orderNumber: true, tableOrRoom: true, servedById: true, servedByName: true },
    });
    // Without pos:manage, only your own bills move — someone else's are refused, not skipped.
    const notMine = candidates.filter((b) => b.servedById !== actor.id);
    if (!manager && notMine.length) {
      throw forbidden(`Only a manager can hand over someone else’s bills (${notMine.map((b) => b.orderNumber).join(', ')})`);
    }
    const openBills = candidates.filter((b) => b.servedById !== to.id);

    if (openBills.length > 0) {
      await this.prisma.posOrder.updateMany({
        where: { id: { in: openBills.map((b) => b.id) } },
        data: { servedById: to.id, servedByName: to.name },
      });
    }

    const fromNames = [...new Set(openBills.map((b) => b.servedByName || 'Staff'))].join(', ') || actor.name;
    const billList = openBills.map((b) => `${b.orderNumber} (${b.tableOrRoom || 'Tab'})`).join(', ');

    await this.prisma.staffAnnouncement.create({
      data: {
        title: `POS Shift Handover → ${to.name} (${openBills.length} Open Bills)`,
        body: `${fromNames} → ${to.name}: ${openBills.length} waiting/unpaid POS bill(s)${billList ? `: ${billList}` : ''}. Handed over by ${actor.name}.${input.notes ? ` Note: ${input.notes}` : ''}`,
        department: 'KITCHEN',
        isPinned: false,
        authorId: actor.id,
        authorName: actor.name,
      },
    });

    await this.audit.record({
      actor,
      action: 'pos.shift.handover',
      entityType: 'PosOrder',
      entityId: openBills[0]?.id ?? actor.id,
      summary: `Handed over ${openBills.length} open POS bill(s) from ${fromNames} to ${to.name}${billList ? ` (${billList})` : ''}`,
      after: { from: openBills.map((b) => ({ order: b.orderNumber, servedBy: b.servedByName })), to: to.name, by: actor.name },
    });

    return { transferredCount: openBills.length, toStaffName: to.name };
  }

  /**
   * Lines not yet on a ticket go to the kitchen/bar: one ticket per round per station (the outlet
   * whose menu the item is on), so the chef gets each round as its own KOT and the bar as its own BOT.
   * `handedOver`: the cashier gave it to the guest at the till, so it never joins the bar's queue
   * (the kitchen always queues). `paidNow`: closes only the outlets that have no queue.
   */
  private async sendTickets(orderId: string, actor: AuthUser, opts: { paidNow?: boolean; handedOver?: boolean; status?: string } = {}) {
    const loose = await this.prisma.posOrderItem.findMany({
      where: { orderId, ticketId: null },
      select: { id: true, round: true, item: { select: { category: { select: { outlet: { select: { id: true, type: true } } } } } } },
    });
    if (!loose.length) return;
    const groups = new Map<string, { round: number; outletId: string; type: string; ids: string[] }>();
    for (const l of loose) {
      const o = l.item.category.outlet;
      const key = `${l.round}:${o.id}`;
      const g = groups.get(key) ?? { round: l.round, outletId: o.id, type: o.type, ids: [] };
      g.ids.push(l.id);
      groups.set(key, g);
    }
    let seq = (await this.prisma.posTicket.aggregate({ where: { orderId }, _max: { seq: true } }))._max.seq ?? 0;
    const now = new Date();
    for (const g of [...groups.values()].sort((a, b) => a.round - b.round)) {
      const served = g.type !== 'KITCHEN' && (opts.handedOver || (opts.paidNow && !isQueued(g.type)));
      const status = (opts.status ?? (served ? 'COMPLETED' : 'PENDING')) as 'PENDING';
      const t = await this.prisma.posTicket.create({
        data: {
          orderId,
          outletId: g.outletId,
          seq: ++seq,
          round: g.round,
          status,
          sentByName: actor.name,
          ...(status === ('COMPLETED' as string) ? { servedAt: now, servedByName: actor.name } : {}),
        },
      });
      await this.prisma.posOrderItem.updateMany({ where: { id: { in: g.ids } }, data: { ticketId: t.id } });
    }
  }

  /** A bill is as far along as its least-advanced ticket (a void bill stays void). */
  private async syncOrderStatus(orderId: string) {
    const o = await this.prisma.posOrder.findUnique({ where: { id: orderId }, select: { status: true, tickets: { select: { status: true } } } });
    if (!o || o.status === 'CANCELLED') return;
    const live = o.tickets.filter((t) => t.status !== 'CANCELLED');
    if (!live.length) return;
    const least = live.reduce((m, t) => (STAGE[t.status]! < STAGE[m]! ? t.status : m), 'COMPLETED' as string);
    if (least !== o.status) await this.prisma.posOrder.update({ where: { id: orderId }, data: { status: least as 'PENDING' } });
  }

  /** One kitchen or bar ticket moves on (Start → Ready → Served), with who did it. */
  async updateTicketStatus(ticketId: string, status: 'PENDING' | 'PREPARING' | 'READY' | 'COMPLETED', actor: AuthUser): Promise<PosOrderDTO> {
    const t = await this.prisma.posTicket.findUnique({ where: { id: ticketId }, include: { order: { select: { id: true, orderNumber: true, status: true, tableOrRoom: true } }, outlet: { select: { name: true, type: true } } } });
    if (!t) throw notFound('Ticket');
    if (t.order.status === 'CANCELLED') throw badRequest('This bill was voided');
    const now = new Date();
    await this.prisma.posTicket.update({
      where: { id: ticketId },
      data: {
        status,
        ...(status === 'PREPARING' ? { startedAt: now, startedById: actor.id, startedByName: actor.name } : {}),
        ...(status === 'READY' ? { readyAt: now, readyByName: actor.name } : {}),
        ...(status === 'COMPLETED' ? { servedAt: now, servedByName: actor.name } : {}),
        ...(status === 'PENDING' ? { startedAt: null, startedById: null, startedByName: null, readyAt: null, readyByName: null } : {}),
      },
    });
    await this.syncOrderStatus(t.orderId);
    const LABEL: Record<string, string> = { PENDING: 'back to new', PREPARING: 'started', READY: 'ready', COMPLETED: 'served' };
    await this.audit.record({
      actor,
      action: 'pos.ticket.status',
      entityType: 'PosOrder',
      entityId: t.orderId,
      summary: `${ticketCode(t.outlet.type)} ${t.seq} of ${t.order.orderNumber}${t.order.tableOrRoom ? ` (${t.order.tableOrRoom})` : ''} at ${t.outlet.name}: ${LABEL[status]} by ${actor.name}`,
    });
    return this.mapOrder(await this.prisma.posOrder.findUniqueOrThrow({ where: { id: t.orderId }, include: ORDER_INCLUDE }));
  }

  async updateOrderStatus(id: string, status: PosOrderDTO['status'], actor: AuthUser): Promise<PosOrderDTO> {
    const before = await this.prisma.posOrder.findUnique({
      where: { id },
      include: { outlet: true, items: { include: { item: true } } },
    });
    if (!before) throw notFound('POS Order');
    if (status === 'CANCELLED') {
      if (before.documentId || before.folioLineId) {
        throw badRequest('Cannot void a bill after payment has already been settled');
      }
      this.assertCanModifyBill(before, actor, 'void');
    }

    await this.prisma.posOrder.update({ where: { id }, data: { status } });
    // The whole bill moved at once: its tickets follow (void → all void; otherwise none stays behind).
    if (status === 'CANCELLED') await this.prisma.posTicket.updateMany({ where: { orderId: id }, data: { status: 'CANCELLED' } });
    else {
      const behind = Object.keys(STAGE).filter((k) => STAGE[k]! < STAGE[status]!) as ('PENDING' | 'PREPARING' | 'READY')[];
      if (behind.length) await this.prisma.posTicket.updateMany({ where: { orderId: id, status: { in: behind } }, data: { status } });
    }
    const updated = await this.prisma.posOrder.findUniqueOrThrow({ where: { id }, include: ORDER_INCLUDE });

    // If order is being cancelled and wasn't already cancelled, restore stock
    if (status === 'CANCELLED' && before.status !== 'CANCELLED') {
      for (const l of before.items) {
        const invId = l.item?.inventoryItemId;
        if (invId) {
          const inv = await this.prisma.inventoryItem.findUnique({ where: { id: invId } });
          if (inv) {
            const nextOnHand = inv.onHand + l.quantity;
            await this.prisma.inventoryItem.update({
              where: { id: inv.id },
              data: { onHand: nextOnHand },
            });
            await this.prisma.stockMovement.create({
              data: {
                itemId: inv.id,
                type: 'ADJUSTMENT',
                quantity: l.quantity,
                balanceAfter: nextOnHand,
                department: before.outlet.type,
                reference: before.orderNumber,
                notes: `POS Order Cancelled: Restored ${l.quantity}× ${l.itemName}`,
                recordedById: actor.id,
                recordedByName: actor.name,
              },
            });
          }
        }
      }
    }

    await this.audit.record({
      actor,
      action: 'pos.order.status',
      entityType: 'PosOrder',
      entityId: id,
      summary: `Order ${updated.orderNumber} marked ${status}`,
    });
    return this.mapOrder(updated);
  }

  async createCategory(input: z.infer<typeof zCreatePosCategoryInput>, actor: AuthUser) {
    const cat = await this.prisma.posCategory.create({
      data: {
        outletId: input.outletId,
        name: input.name,
        sortOrder: input.sortOrder,
      },
    });
    await this.audit.record({
      actor,
      action: 'pos.category.create',
      entityType: 'PosCategory',
      entityId: cat.id,
      summary: `Created POS category ${cat.name}`,
    });
    return cat;
  }

  async createItem(input: z.infer<typeof zCreatePosItemInput>, actor: AuthUser) {
    const existingSku = await this.prisma.posItem.findUnique({ where: { sku: input.sku.toUpperCase() } });
    if (existingSku && !existingSku.archivedAt) throw badRequest(`Menu SKU "${input.sku}" already exists`);
    await this.assertNotOnMenu(input.categoryId, input.name, input.inventoryItemId || null);
    // A removed item keeps its row for old bills; it gives up its SKU to the new one.
    if (existingSku) await this.prisma.posItem.update({ where: { id: existingSku.id }, data: { sku: `${existingSku.sku}~${existingSku.id.slice(-6)}` } });
    const item = await this.prisma.$transaction(async (tx) => {
      const created = await tx.posItem.create({
        data: {
          categoryId: input.categoryId,
          sku: input.sku.toUpperCase(),
          name: input.name,
          description: input.description ?? null,
          priceMinorUGX: BigInt(input.priceMinorUGX),
          priceMinorUSD: input.priceMinorUSD ? BigInt(input.priceMinorUSD) : null,
          prepMinutes: input.prepMinutes ?? null,
          inventoryItemId: input.inventoryItemId || null,
          isAvailable: input.isAvailable ?? true,
          ...(await this.clubFieldsFor(tx, input.categoryId, input.name, input.clubService, input.clubDays)),
        },
      });
      if (input.barcodes?.length) await setPosBarcodes(tx, created.id, input.barcodes, created.inventoryItemId);
      return created;
    });
    await this.audit.record({
      actor,
      action: 'pos.item.create',
      entityType: 'PosItem',
      entityId: item.id,
      summary: `Added POS menu item ${item.name} (${item.sku})${input.barcodes?.length ? ` · barcodes ${describeCodes(input.barcodes)}` : ''}`,
    });
    return {
      id: item.id,
      sku: item.sku,
      name: item.name,
      priceMinorUGX: item.priceMinorUGX.toString(),
      isAvailable: item.isAvailable,
    };
  }

  /**
   * One outlet's menu holds a dish once: a second live item with the same name, or a second item
   * deducting the same stock item, would split sales and stock between two buttons. Another outlet
   * may sell the same stock (a soda at the bar and in the restaurant).
   */
  private async assertNotOnMenu(categoryId: string, name: string | null, inventoryItemId: string | null, exceptId?: string) {
    const cat = await this.prisma.posCategory.findUnique({ where: { id: categoryId }, select: { outletId: true, outlet: { select: { name: true } } } });
    if (!cat || (!name && !inventoryItemId)) return;
    const clash = await this.prisma.posItem.findFirst({
      where: {
        archivedAt: null,
        category: { outletId: cat.outletId },
        ...(exceptId ? { id: { not: exceptId } } : {}),
        OR: [...(name ? [{ name: { equals: name.trim(), mode: 'insensitive' as const } }] : []), ...(inventoryItemId ? [{ inventoryItemId }] : [])],
      },
      select: { name: true, inventoryItemId: true },
    });
    if (!clash) return;
    const sameName = !!name && clash.name.trim().toLowerCase() === name.trim().toLowerCase();
    throw badRequest(
      sameName
        ? `${clash.name} is already on the ${cat.outlet.name} menu`
        : `That stock item is already sold on the ${cat.outlet.name} menu as ${clash.name}`,
    );
  }

  async toggleItem(id: string, input: z.infer<typeof zTogglePosItemInput>, actor: AuthUser) {
    if (input.name || input.categoryId || input.inventoryItemId) {
      const cur = await this.prisma.posItem.findUnique({ where: { id }, select: { name: true, categoryId: true, inventoryItemId: true } });
      if (cur) {
        const name = input.name ?? cur.name;
        const categoryId = input.categoryId ?? cur.categoryId;
        const stock = input.inventoryItemId !== undefined ? input.inventoryItemId : cur.inventoryItemId;
        const moved = categoryId !== cur.categoryId;
        const renamed = name.trim().toLowerCase() !== cur.name.trim().toLowerCase();
        const relinked = (stock ?? null) !== cur.inventoryItemId;
        // Only what changes is checked: an item that already clashes can still be edited.
        if (moved || renamed || relinked) {
          await this.assertNotOnMenu(categoryId, moved || renamed ? name : null, moved || relinked ? stock ?? null : null, id);
        }
      }
    }
    const before = input.barcodes
      ? await this.prisma.productBarcode.findMany({ where: { posItemId: id }, select: { code: true } })
      : [];
    const item = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.posItem.update({
        where: { id },
        data: {
          ...(input.isAvailable !== undefined ? { isAvailable: input.isAvailable } : {}),
          ...(input.name ? { name: input.name } : {}),
          ...(input.sku ? { sku: input.sku.toUpperCase() } : {}),
          ...(input.categoryId ? { categoryId: input.categoryId } : {}),
          ...(input.description !== undefined ? { description: input.description || null } : {}),
          ...(input.priceMinorUGX ? { priceMinorUGX: BigInt(input.priceMinorUGX) } : {}),
          ...(input.priceMinorUSD !== undefined
            ? { priceMinorUSD: input.priceMinorUSD ? BigInt(input.priceMinorUSD) : null }
            : {}),
          ...(input.prepMinutes !== undefined ? { prepMinutes: input.prepMinutes } : {}),
          ...(input.inventoryItemId !== undefined
            ? { inventoryItemId: input.inventoryItemId || null }
            : {}),
          ...(input.clubService !== undefined ? { clubService: input.clubService } : {}),
          ...(input.clubDays !== undefined ? { clubDays: input.clubDays } : {}),
        },
      });
      if (input.barcodes) await setPosBarcodes(tx, id, input.barcodes, updated.inventoryItemId);
      return updated;
    });
    const codesChanged =
      input.barcodes && describeCodes(before.map((b) => b.code).sort()) !== describeCodes([...input.barcodes].sort());
    await this.audit.record({
      actor,
      action: 'pos.item.update',
      entityType: 'PosItem',
      entityId: id,
      summary: `Updated POS item ${item.name}${codesChanged ? ` · barcodes ${describeCodes(before.map((b) => b.code))} → ${describeCodes(input.barcodes!)}` : ''}`,
    });
    return { id: item.id, isAvailable: item.isAvailable };
  }

  async deleteItem(id: string, actor: AuthUser) {
    if (!has(actor, 'records:delete')) throw forbidden('You are not allowed to delete menu items');
    const item = await this.prisma.posItem.findUnique({
      where: { id },
      include: { _count: { select: { orderItems: true } } },
    });
    if (!item) throw notFound('POS Menu Item');
    if (item._count.orderItems > 0) {
      // Past bills name it, so the row stays for them — but it leaves the menu. It is never shown as
      // "sold out", which would suggest the hotel still stocks it. Its barcodes are freed.
      await this.prisma.$transaction([
        this.prisma.posItem.update({ where: { id }, data: { archivedAt: new Date(), isAvailable: false } }),
        this.prisma.productBarcode.deleteMany({ where: { posItemId: id } }),
      ]);
      await this.audit.record({
        actor,
        action: 'pos.item.remove',
        entityType: 'PosItem',
        entityId: id,
        summary: `Removed ${item.name} (${item.sku}) from the menu (kept for ${item._count.orderItems} past bill line${item._count.orderItems === 1 ? '' : 's'})`,
      });
      return { deleted: false, archived: true, bills: item._count.orderItems };
    }
    await this.prisma.posItem.delete({ where: { id } });
    await this.audit.record({
      actor,
      action: 'pos.item.delete',
      entityType: 'PosItem',
      entityId: id,
      summary: `Deleted POS menu item ${item.name} (${item.sku})`,
    });
    return { deleted: true };
  }

  /** Menu items removed from the menu (kept for the bills that name them), newest first. */
  async removedItems(): Promise<PosRemovedItemDTO[]> {
    const rows = await this.prisma.posItem.findMany({
      where: { archivedAt: { not: null } },
      orderBy: { archivedAt: 'desc' },
      take: 300,
      include: { category: { include: { outlet: { select: { name: true } } } }, _count: { select: { orderItems: true } } },
    });
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      sku: r.sku.replace(/~[0-9a-f]{6}$/, ''),
      outletName: r.category.outlet.name,
      categoryName: r.category.name,
      priceMinorUGX: r.priceMinorUGX.toString(),
      archivedAt: r.archivedAt!.toISOString(),
      bills: r._count.orderItems,
    }));
  }

  /** Put a removed item back on the menu (its category too, if that was removed with it). */
  async restoreItem(id: string, actor: AuthUser) {
    const item = await this.prisma.posItem.findUnique({ where: { id }, include: { category: true } });
    if (!item) throw notFound('POS Menu Item');
    if (!item.archivedAt) return { ok: true };
    const sku = item.sku.replace(/~[0-9a-f]{6}$/, '');
    const taken = sku !== item.sku && (await this.prisma.posItem.findUnique({ where: { sku } }));
    await this.prisma.$transaction([
      this.prisma.posItem.update({ where: { id }, data: { archivedAt: null, isAvailable: true, ...(taken ? {} : { sku }) } }),
      ...(item.category.archivedAt ? [this.prisma.posCategory.update({ where: { id: item.categoryId }, data: { archivedAt: null } })] : []),
    ]);
    await this.audit.record({ actor, action: 'pos.item.restore', entityType: 'PosItem', entityId: id, summary: `Put ${item.name} back on the menu` });
    return { ok: true };
  }

  /** Clear old kitchen or bar tickets off the board: marked served by whoever clears them. Bills are untouched. */
  async clearTickets(ids: string[], actor: AuthUser) {
    const tickets = await this.prisma.posTicket.findMany({
      where: { id: { in: ids }, status: { in: ['PENDING', 'PREPARING', 'READY'] } },
      select: { id: true, orderId: true },
    });
    if (!tickets.length) return { cleared: 0 };
    const now = new Date();
    await this.prisma.posTicket.updateMany({
      where: { id: { in: tickets.map((t) => t.id) } },
      data: { status: 'COMPLETED', servedAt: now, servedByName: actor.name },
    });
    const orders = [...new Set(tickets.map((t) => t.orderId))];
    for (const o of orders) await this.syncOrderStatus(o);
    await this.audit.record({
      actor,
      action: 'pos.ticket.clear',
      entityType: 'PosTicket',
      entityId: tickets[0]!.id,
      summary: `Cleared ${tickets.length} ticket${tickets.length === 1 ? '' : 's'} from the board (${orders.length} bill${orders.length === 1 ? '' : 's'}), marked served`,
    });
    return { cleared: tickets.length };
  }

  async deletePosCategory(id: string, actor: AuthUser) {
    if (!has(actor, 'records:delete')) throw forbidden('You are not allowed to delete menu categories');
    const cat = await this.prisma.posCategory.findUnique({
      where: { id },
      include: { items: { select: { archivedAt: true } } },
    });
    if (!cat) throw notFound('POS Category');
    const live = cat.items.filter((i) => !i.archivedAt).length;
    if (live > 0) {
      throw badRequest(`Cannot delete category "${cat.name}" because it contains ${live} menu item${live === 1 ? '' : 's'}. Please remove or move the items first.`);
    }
    if (cat.items.length > 0) {
      // Only removed items are left, kept for past bills: the category leaves the menu with them.
      await this.prisma.posCategory.update({ where: { id }, data: { archivedAt: new Date() } });
      await this.audit.record({ actor, action: 'pos.category.remove', entityType: 'PosCategory', entityId: id, summary: `Removed POS category ${cat.name} from the menu` });
      return { deleted: false, archived: true };
    }
    await this.prisma.posCategory.delete({ where: { id } });
    await this.audit.record({
      actor,
      action: 'pos.category.delete',
      entityType: 'PosCategory',
      entityId: id,
      summary: `Deleted POS category ${cat.name}`,
    });
    return { ok: true };
  }

  /** The kitchen ticket or bill as a thermal slip (The House Desktop's receipt printers). */
  async posOrderSlip(id: string, kind: 'KOT' | 'BILL', last?: number, ticketId?: string) {
    const found = await this.prisma.posOrder.findUnique({ where: { id }, include: ORDER_INCLUDE });
    if (!found) throw notFound('POS Order');
    // A kitchen ticket prints only its own lines, on its own station's printer. Items just added
    // (`last`) that all went on one ticket print as that ticket.
    let order = found;
    let ticket: { seq: number; round: number; createdAt: Date; code: string } | undefined;
    if (kind === 'KOT') {
      let tid = ticketId;
      if (!tid && last) {
        const recent = [...found.items].sort((a, b) => (a.id < b.id ? -1 : 1)).slice(-last);
        const ids = new Set(recent.map((i) => i.ticketId));
        if (ids.size === 1 && recent[0]?.ticketId) tid = recent[0].ticketId;
      }
      const t = tid ? found.tickets.find((x) => x.id === tid) : undefined;
      if (tid && !t && ticketId) throw notFound('Kitchen ticket');
      if (t) {
        const outlet = await this.prisma.posOutlet.findUniqueOrThrow({ where: { id: t.outletId } });
        order = { ...found, outlet, items: found.items.filter((i) => i.ticketId === t.id) };
        ticket = { seq: t.seq, round: t.round, createdAt: t.createdAt, code: ticketCode(outlet.type) };
        last = undefined;
      }
    }
    const hotel = await loadHotel(this.prisma);
    let verifyUrl: string | null = null;
    let receiptNumber: string | null = null;
    if (kind === 'BILL' && order.documentId) {
      const doc = await this.prisma.issuedDocument.findUnique({ where: { id: order.documentId }, select: { number: true } });
      if (doc) {
        receiptNumber = doc.number;
        verifyUrl = `${env.WEB_URL}/verify?number=${encodeURIComponent(doc.number)}&check=${encodeURIComponent(this.docs.checkCode(doc.number))}`;
      }
    }
    return posSlip({ ...order, roomCharge: await this.roomChargeOf(order) }, kind, hotel, { last, verifyUrl, receiptNumber, ticket });
  }

  /** A cash drawer opened at a desktop till. Recorded for every opening; a No sale says why. */
  async recordDrawerOpen(input: z.infer<typeof zDrawerOpenInput>, actor: AuthUser, req?: Request) {
    let order: { orderNumber: string } | null = null;
    if (input.orderId) order = await this.prisma.posOrder.findUnique({ where: { id: input.orderId }, select: { orderNumber: true } });
    const what = input.reason === 'NO_SALE' ? `No sale — ${input.note}` : input.reason === 'SALE' ? `Cash sale${order ? ` ${order.orderNumber}` : ''}` : 'Printer test';
    await this.audit.record({
      actor,
      action: input.reason === 'NO_SALE' ? 'pos.drawer_no_sale' : 'pos.drawer_open',
      entityType: input.orderId ? 'PosOrder' : 'CashDrawer',
      entityId: input.orderId ?? null,
      summary: `Cash drawer opened on ${input.device}: ${what}${input.confirmedWith ? ` (confirmed with ${input.confirmedWith.toLowerCase()})` : ''}`,
      after: { ...input },
      req,
    });
    return { ok: true };
  }

  /** A bill charged to a room: the room(s), stay code and guest, for the line the guest signs. */
  private async roomChargeOf(order: { folioLineId: string | null; reservationId: string | null; payments?: { method: string }[] }) {
    if (!order.reservationId || !(order.folioLineId || order.payments?.some((p) => p.method === 'ROOM_FOLIO'))) return null;
    const r = await this.prisma.reservation.findUnique({
      where: { id: order.reservationId },
      select: { code: true, contact: { select: { name: true } }, assignments: { select: { releasedAt: true, room: { select: { number: true } } } } },
    });
    if (!r) return null;
    const live = r.assignments.filter((a) => !a.releasedAt);
    const rooms = [...new Set((live.length ? live : r.assignments).map((a) => a.room.number))].sort().join(', ');
    return { rooms, code: r.code, guest: r.contact.name };
  }

  async renderPosOrderPrintHtml(id: string, kind: 'KOT' | 'BILL', autoprint: boolean, ticketId?: string) {
    const found = await this.prisma.posOrder.findUnique({
      where: { id },
      include: ORDER_INCLUDE,
    });
    if (!found) throw notFound('POS Order');
    const tk = kind === 'KOT' && ticketId ? found.tickets.find((t) => t.id === ticketId) : undefined;
    if (kind === 'KOT' && ticketId && !tk) throw notFound('Kitchen ticket');
    const order = tk
      ? { ...found, outlet: await this.prisma.posOutlet.findUniqueOrThrow({ where: { id: tk.outletId } }), items: found.items.filter((i) => i.ticketId === tk.id) }
      : found;
    const nonce = randomBytes(16).toString('base64');
    const esc = (s: string | null | undefined) =>
      String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    const fmtMoney = (minor: bigint, curr: string) =>
      `${curr} ${Number(minor).toLocaleString('en-UG')}`;
    const stampOf = (d: Date) =>
      new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Kampala' }).format(d);

    const isKot = kind === 'KOT';
    const isPaid = Boolean(order.documentId || order.folioLineId);
    // Short enough for one line on 48 mm (58 mm paper): "KITCHEN TICKET", "BAR TICKET".
    const station = (order.outlet.deviceStation || order.outlet.name).replace(/\s*·.*$/, '').trim();
    const title = isKot
      ? tk
        ? `${ticketCode(order.outlet.type)} ${tk.seq}${tk.round > 1 ? ` · ROUND ${tk.round}` : ''} · ${(station.split(/[\s&]/)[0] || 'ORDER').toUpperCase()}`
        : `${(station.split(/[\s&]/)[0] || 'ORDER').toUpperCase()} TICKET`
      : isPaid
        ? `SETTLED POS BILL`
        : `GUEST BILL / INVOICE (UNPAID)`;
    let qrHtml = '';
    if (!isKot) {
      let qrTarget = `${env.WEB_URL}/?bill=${encodeURIComponent(order.orderNumber)}`;
      let qrLabel = `Bill ${order.orderNumber}`;
      if (order.documentId) {
        const doc = await this.prisma.issuedDocument.findUnique({ where: { id: order.documentId }, select: { number: true } });
        if (doc) {
          const chk = this.docs.checkCode(doc.number);
          qrTarget = `${env.WEB_URL}/verify?n=${encodeURIComponent(doc.number)}&c=${encodeURIComponent(chk)}`;
          qrLabel = 'Scan to verify receipt';
        }
      }
      qrHtml = `<div class="qr">${renderQrSvg(qrTarget, 112)}<span>${esc(qrLabel)}</span></div>`;
    }
    const hotel = await loadHotel(this.prisma);
    const room = isKot ? null : await this.roomChargeOf(order);
    const roomHtml = room
      ? `<section class="room"><b>CHARGED TO ROOM ${esc(room.rooms)}</b><span>${esc(room.guest)} · ${esc(room.code)}</span><div class="sig">Guest signature</div><div class="sig">Room no. &amp; name</div><small>Settled with the room bill at check-out</small></section>`
      : '';
    // Amounts on the lines without the currency (it's on the total): shorter, so they always fit.
    const num = (minor: bigint) => Number(minor).toLocaleString('en-UG');
    const rowsHtml = order.items
      .map((it) =>
        isKot
          ? `<li class="li"><div class="kq"><span class="qty">${it.quantity}×</span><span class="kn">${esc(it.itemName)}</span></div><div class="kp"><span>${it.quantity > 1 ? `${it.quantity} × ${num(it.unitPriceMinor)}` : ''}</span><b>${num(it.totalMinor)}</b></div>${it.notes ? `<div class="nt">↳ ${esc(it.notes)}</div>` : ''}</li>`
          : `<li class="li"><div class="nm">${esc(it.itemName)}</div>${it.notes ? `<div class="nt">↳ ${esc(it.notes)}</div>` : ''}<div class="am"><span>${it.quantity} × ${num(it.unitPriceMinor)}</span><b>= ${num(it.totalMinor)}</b></div></li>`,
      )
      .join('');
    const meta = [
      ['Bill', order.orderNumber],
      // A KOT carries its own round's time; a bill when it was opened and paid. Both say when printed.
      ...(isKot
        ? [['Ordered', stampOf(tk?.createdAt ?? order.createdAt)]]
        : [['Opened', stampOf(order.createdAt)], ...(order.settledAt ? [['Paid', stampOf(order.settledAt)]] : [])]),
      ['Printed', stampOf(new Date())],
      ['Guest', order.customerName || 'Walk-in Guest'],
      ['Server', order.servedByName || 'Staff'],
    ];
    const hasDiscount = order.discountMinor > 0n;
    const body = `
      ${
        isKot
          ? `<header class="kot-h"><div class="kot-t">${esc(title)}</div><div class="kot-o">${esc(order.outlet.name)}</div></header>`
          : letterhead(hotel, { title: order.outlet.name, narrow: true, thermal: true, badge: isPaid ? 'Paid' : 'Bill · not a receipt', badgeTone: isPaid ? 'ok' : 'warn' })
      }
      <div class="where">${esc(order.tableOrRoom || 'Counter / Walk-in')}</div>
      <section class="meta">${meta.map(([k, v]) => `<div class="mr"><span class="mk">${esc(k)}</span><span class="mv">${esc(v)}</span></div>`).join('')}</section>
      <ul class="items">${rowsHtml}</ul>
      ${order.notes ? `<p class="onote">Note: ${esc(order.notes)}</p>` : ''}
      ${
        isKot
          ? `<div class="ktot"><span>Ticket total</span><b>${fmtMoney(order.items.reduce((a, it) => a + it.totalMinor, 0n), order.currency)}</b></div>${TEAR_FEED_HTML}`
          : `<section class="tot">
              ${
                hasDiscount
                  ? `<div class="tsub"><span>Subtotal</span><b>${fmtMoney(order.subtotalMinor, order.currency)}</b></div>
                     <div class="tsub"><span>Discount</span><b>− ${fmtMoney(order.discountMinor, order.currency)}</b></div>`
                  : ''
              }
              <div class="hero-tot">
                <span class="ht-l">${isPaid ? 'AMOUNT PAID' : 'TOTAL DUE'}</span>
                <b class="ht-v">${fmtMoney(order.totalMinor, order.currency)}</b>
                ${isPaid ? `<span class="ht-m">Paid · ${esc(order.payments.length > 1 ? order.payments.map((p) => `${p.method.replace(/_/g, ' ')} ${formatMoney(p.amountMinor, order.currency)}`).join(' + ') : order.paymentMethod.replace(/_/g, ' '))}</span>` : ''}
              </div>
            </section>
            ${roomHtml}
            ${qrHtml}
            ${docFooter(hotel, [`Thank you · ${esc(order.outlet.name)}`], { thermal: true })}`
      }`;
    const css = `
      /* Reberon Hierarchical Pyramid Slip: centered tiers + stacked auto-wrapping blocks, zero side clipping */
      .kot-h { text-align: center; border-bottom: 1.5px solid #000; padding-bottom: 1.2mm; }
      .kot-t { font-size: 12px; font-weight: 800; letter-spacing: .06em; }
      .kot-o { font-size: 8.5px; margin-top: .3mm; }
      .where { margin: 1.5mm 0; padding: 1mm .5mm; border-top: 1.5px solid #000; border-bottom: 1.5px solid #000; text-align: center; font-size: ${isKot ? '12.5px' : '10.5px'}; font-weight: 800; text-transform: uppercase; }
      .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 1.2mm 1.5mm; padding-bottom: 1.5mm; border-bottom: 1px dashed #000; }
      .mr { display: flex; flex-direction: column; min-width: 0; }
      .mk { font-size: 7px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; line-height: 1.1; }
      .mv { font-size: 8.5px; font-weight: 700; line-height: 1.2; overflow-wrap: break-word; }
      ul.items { list-style: none; margin: .8mm 0; padding: 0; }
      .li { padding: .65mm 0 .65mm 1.5mm; border-left: 2px solid #000; border-bottom: 1px dotted #000; margin-bottom: .35mm; }
      .nm { font-weight: 800; font-size: 9px; line-height: 1.18; }
      .am { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: .4mm 1.5mm; margin-top: .2mm; font-size: 8.5px; }
      .am b { font-weight: 800; white-space: nowrap; }
      .kq { display: flex; align-items: baseline; gap: 1.2mm; font-size: 11px; line-height: 1.2; }
      .qty { font-weight: 800; white-space: nowrap; }
      .kn { font-weight: 700; }
      .kp { display: flex; justify-content: space-between; gap: 2mm; font-size: 9px; margin-top: .3mm; padding-left: 1mm; }
      .ktot { display: flex; justify-content: space-between; margin-top: 1.2mm; padding-top: 1mm; border-top: 1.5px solid #000; font-size: 10.5px; font-weight: 800; }
      .nt { font-size: 8.5px; font-weight: 700; margin-top: .4mm; padding-left: 1mm; }
      .onote { margin: 1.2mm 0; padding: 1mm; border-top: 1px dashed #000; border-bottom: 1px dashed #000; text-align: center; font-weight: 700; font-size: 8.5px; }
      .tot { margin-top: 1.2mm; }
      .tsub { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 1mm; font-size: 8.5px; padding: .3mm 0; }
      .hero-tot { margin-top: 1mm; padding: 1.5mm .5mm; border-top: 1.5px solid #000; border-bottom: 1.5px solid #000; text-align: center; display: flex; flex-direction: column; align-items: center; gap: .4mm; }
      .ht-l { font-size: 7.5px; font-weight: 800; letter-spacing: .08em; }
      .ht-v { font-size: 13.5px; font-weight: 800; white-space: nowrap; }
      .ht-m { font-size: 8px; font-weight: 700; text-transform: uppercase; }
      .room { margin-top: 1.5mm; padding: 1.2mm .5mm; border: 1.5px solid #000; text-align: center; display: flex; flex-direction: column; gap: .5mm; }
      .room b { font-size: 10px; letter-spacing: .04em; }
      .room span, .room small { font-size: 8px; font-weight: 700; }
      .room .sig { margin-top: 5mm; border-top: 1px solid #000; padding-top: .4mm; font-size: 7.5px; font-weight: 700; text-align: left; }`;
    const html = docShell({ title: `${order.orderNumber} · ${isKot ? 'Kitchen ticket' : 'Bill'}`, nonce, narrow: true, thermal: true, body, css, autoprint });
    return { html, nonce };
  }

  /* ───────────────────────── 2. Health Club & Spa (Gym, Steam, Sauna) ───────────────────────── */

  async healthClubDashboard(): Promise<HealthClubDashboardDTO> {
    const [packageRows, memberships, accessLogs, visitCounts] = await Promise.all([
      this.prisma.posItem.findMany({
        where: { clubDays: { not: null }, archivedAt: null, category: { outlet: { type: 'HEALTH_CLUB' } } },
        include: { category: { select: { name: true } } },
        orderBy: [{ clubDays: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.healthClubMembership.findMany({ orderBy: { createdAt: 'desc' } }),
      this.prisma.healthClubAccessLog.findMany({
        orderBy: { checkedInAt: 'desc' },
        take: 100,
        include: { membership: { select: { membershipNo: true } } },
      }),
      this.prisma.healthClubAccessLog.groupBy({
        by: ['membershipId'],
        _count: { _all: true },
      }),
    ]);
    const termRows = await this.prisma.healthClubTerm.groupBy({ by: ['membershipId'], _count: { _all: true } });
    const termCount = new Map(termRows.map((t) => [t.membershipId, t._count._all]));

    const countMap = new Map(visitCounts.map((v) => [v.membershipId, v._count._all]));
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const todayLogs = accessLogs.filter((l) => l.checkedInAt >= todayStart);
    const currentlyInside = accessLogs.filter((l) => !l.checkedOutAt).length;
    const towelsOutNow = accessLogs.reduce((acc, l) => acc + Math.max(0, l.gymTowelsIssued - l.gymTowelsReturned), 0);
    const todayWalkInRev = todayLogs.reduce((acc, l) => acc + (l.currency === 'UGX' && l.paymentMethod !== 'ROOM_FOLIO' ? l.amountPaidMinor : 0n), 0n);
    // Joining and renewing both count (ADR-093)
    const todayTerms = await this.prisma.healthClubTerm.findMany({ where: { createdAt: { gte: todayStart }, currency: 'UGX' }, select: { amountMinor: true } });
    const todayMemRev = todayTerms.reduce((acc, t) => acc + t.amountMinor, 0n);

    const now = new Date();
    const onPackage = new Map<string, { all: number; active: number }>();
    for (const m of memberships) {
      if (!m.packageId) continue;
      const c = onPackage.get(m.packageId) ?? { all: 0, active: 0 };
      c.all++;
      if (m.isActive && m.endDate >= now) c.active++;
      onPackage.set(m.packageId, c);
    }

    return {
      packages: packageRows.map((i) => ({
        id: i.id,
        categoryId: i.categoryId,
        categoryName: i.category.name,
        sku: i.sku,
        name: i.name,
        description: i.description,
        service: i.clubService ?? 'FULL_COMBO',
        days: i.clubDays ?? 1,
        tier: tierOfDays(i.clubDays ?? 1),
        priceMinorUGX: i.priceMinorUGX.toString(),
        priceMinorUSD: i.priceMinorUSD?.toString() ?? null,
        isAvailable: i.isAvailable,
        members: onPackage.get(i.id)?.all ?? 0,
        activeMembers: onPackage.get(i.id)?.active ?? 0,
      })),
      memberships: memberships.map((m) => this.mapMembership(m, countMap.get(m.id) ?? 0, termCount.get(m.id) ?? 1)),
      accessLogs: accessLogs.map((l) => ({
        id: l.id,
        membershipId: l.membershipId,
        membershipNo: l.membership?.membershipNo ?? null,
        reservationId: l.reservationId,
        guestName: l.guestName,
        guestPhone: l.guestPhone,
        service: l.service,
        tier: l.tier,
        packageName: l.packageName,
        currency: l.currency as CurrencyCode,
        amountPaidMinor: l.amountPaidMinor.toString(),
        paymentMethod: l.paymentMethod,
        documentId: l.documentId,
        gymTowelsIssued: l.gymTowelsIssued,
        gymTowelsReturned: l.gymTowelsReturned,
        sandalsIssued: l.sandalsIssued,
        showerCapIssued: l.showerCapIssued,
        ropeIssued: l.ropeIssued,
        lockerNumber: l.lockerNumber,
        attendantName: l.attendantName,
        checkedInAt: l.checkedInAt.toISOString(),
        checkedOutAt: l.checkedOutAt?.toISOString() ?? null,
      })),
      stats: {
        activeMembers: memberships.filter((m) => m.isActive && m.endDate >= now).length,
        todayVisits: todayLogs.length,
        currentlyInside,
        towelsOutNow,
        todayRevenueUGX: (todayWalkInRev + todayMemRev).toString(),
      },
    };
  }

  /** A membership rung up at the POS needs the member's name — it becomes their member record. */
  private assertMemberName(items: { name: string; clubDays: number | null }[], name: string | null | undefined) {
    const membership = items.find((i) => (i.clubDays ?? 0) > 1);
    const n = (name ?? '').trim();
    if (membership && (!n || /^walk-?in( guest)?$/i.test(n))) {
      throw badRequest(`${membership.name} is a membership: type the member's name (and phone) on the bill before taking payment`);
    }
  }

  /**
   * One catalogue, one member list: a paid bill with a membership package on it enrols the
   * customer — one membership per unit, starting today, paid by the bill's own receipt.
   * Runs once per bill (memberships remember the bill).
   */
  private async enrolFromPos(orderId: string, actor: AuthUser) {
    const order = await this.prisma.posOrder.findUnique({
      where: { id: orderId },
      include: { items: { include: { item: { select: { id: true, name: true, clubDays: true, clubService: true } } } } },
    });
    if (!order || !order.settledAt || order.status === 'CANCELLED') return [];
    const lines = order.items.filter((l) => (l.item?.clubDays ?? 0) > 1);
    if (!lines.length) return [];
    if (await this.prisma.healthClubMembership.count({ where: { posOrderId: orderId } })) return [];
    let phone = order.customerPhone ?? '';
    let email: string | null = null;
    if (order.reservationId && !phone) {
      const r = await this.prisma.reservation.findUnique({ where: { id: order.reservationId }, include: { contact: true } });
      phone = r?.contact.phone ?? '';
      email = r?.contact.email ?? null;
    }
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date());
    const start = this.kampalaDay(today);
    const made: string[] = [];
    for (const l of lines) {
      const days = l.item!.clubDays!;
      // The bill's discount is shared across its lines in proportion.
      const unit = order.subtotalMinor > 0n ? (l.unitPriceMinor * order.totalMinor) / order.subtotalMinor : 0n;
      for (let k = 0; k < l.quantity; k++) {
        // A member buying again on the till is renewed, keeping their number (one match by phone, ADR-093).
        const existing = k === 0 ? await this.memberByPhone(phone, order.customerName) : null;
        if (existing) {
          const r = await this.extendMembership(existing, {
            pkg: { id: l.item!.id, name: l.item!.name, days, service: l.item!.clubService ?? 'FULL_COMBO' },
            amount: unit, currency: order.currency, paymentMethod: order.paymentMethod, documentId: order.documentId, posOrderId: order.id,
          }, actor);
          made.push(r.membershipNo);
          continue;
        }
        const m = await this.prisma.healthClubMembership.create({
          data: {
            membershipNo: await this.nextSeq('HC'),
            memberName: order.customerName || 'Member',
            memberPhone: phone,
            memberEmail: email,
            tier: tierOfDays(days),
            service: l.item!.clubService ?? 'FULL_COMBO',
            packageId: l.item!.id,
            packageName: l.item!.name,
            posOrderId: order.id,
            currency: order.currency,
            amountMinor: unit,
            startDate: start,
            endDate: new Date(start.getTime() + days * 86_400_000 - 1000),
            isActive: true,
            documentId: order.documentId,
            notes: `Sold at the POS on ${order.orderNumber}${phone ? '' : ' — add their phone number'}`,
            terms: {
              create: {
                kind: 'JOIN', packageId: l.item!.id, packageName: l.item!.name, service: l.item!.clubService ?? 'FULL_COMBO', tier: tierOfDays(days),
                startDate: start, endDate: new Date(start.getTime() + days * 86_400_000 - 1000), currency: order.currency, amountMinor: unit,
                paymentMethod: order.paymentMethod, documentId: order.documentId, posOrderId: order.id, createdById: actor.id, createdByName: actor.name,
              },
            },
          },
        });
        made.push(m.membershipNo);
        await this.audit.record({
          actor,
          action: 'healthclub.membership.create',
          entityType: 'HealthClubMembership',
          entityId: m.id,
          summary: `Enrolled ${m.memberName} (${m.membershipNo} · ${l.item!.name}) from POS bill ${order.orderNumber}`,
        });
      }
    }
    return made;
  }

  /** Tier follows the package length: a day pass, a month-ish membership or a year. */
  private async clubFieldsFor(
    tx: Pick<PrismaService, 'posCategory'>,
    categoryId: string,
    name: string,
    service?: string | null,
    days?: number | null,
  ): Promise<{ clubService?: any; clubDays?: number }> {
    if (days) return { clubService: service ?? 'FULL_COMBO', clubDays: days };
    const cat = await tx.posCategory.findUnique({ where: { id: categoryId }, include: { outlet: { select: { type: true } } } });
    if (cat?.outlet.type !== 'HEALTH_CLUB' || !/pass|member|package/i.test(cat.name)) return {};
    const d = /pass/i.test(cat.name) || /day pass/i.test(name) ? 1 : /annual|year/i.test(name) ? 365 : /quarter/i.test(name) ? 90 : 30;
    return { clubService: service ?? 'FULL_COMBO', clubDays: d };
  }

  private async clubPackage(id: string) {
    const pkg = await this.prisma.posItem.findFirst({
      where: { id, clubDays: { not: null }, category: { outlet: { type: 'HEALTH_CLUB' } } },
    });
    if (!pkg) throw notFound('Health club package');
    return pkg;
  }

  /** Price of a package in a currency, less any discount. Always worked out here, never trusted from the screen. */
  private clubPrice(pkg: { name: string; priceMinorUGX: bigint; priceMinorUSD: bigint | null }, currency: 'UGX' | 'USD', discountMinor: string) {
    const list = currency === 'USD' ? pkg.priceMinorUSD : pkg.priceMinorUGX;
    if (list === null) throw badRequest(`${pkg.name} has no USD price — set one on the package first`);
    const discount = BigInt(discountMinor || '0');
    if (discount > list) throw badRequest('The discount is more than the price');
    return { list, amount: list - discount, discount };
  }

  /** The hotel's days run on Kampala time. */
  private kampalaDay(ymd: string, endOfDay = false) {
    return new Date(`${ymd}T${endOfDay ? '23:59:59' : '00:00:00'}+03:00`);
  }

  async createClubPackage(input: z.infer<typeof zHealthClubPackageInput>, actor: AuthUser): Promise<HealthClubPackageDTO> {
    const outlet = await this.prisma.posOutlet.findFirst({ where: { type: 'HEALTH_CLUB' }, orderBy: { createdAt: 'asc' } });
    if (!outlet) throw badRequest('There is no Health Club outlet in the POS to hold the packages');
    const catName = input.days === 1 ? 'Day Passes' : 'Memberships';
    const category =
      (await this.prisma.posCategory.findFirst({ where: { outletId: outlet.id, name: catName } })) ??
      (await this.prisma.posCategory.create({ data: { outletId: outlet.id, name: catName, sortOrder: input.days === 1 ? 10 : 20 } }));
    const sku = `HC-${Date.now().toString(36).toUpperCase()}${Math.floor(Math.random() * 90 + 10)}`;
    const item = await this.prisma.posItem.create({
      data: {
        categoryId: category.id,
        sku,
        name: input.name,
        description: input.description || null,
        priceMinorUGX: BigInt(input.priceMinorUGX),
        priceMinorUSD: input.priceMinorUSD ? BigInt(input.priceMinorUSD) : null,
        isAvailable: input.isAvailable,
        clubService: input.service,
        clubDays: input.days,
      },
    });
    await this.audit.record({
      actor,
      action: 'healthclub.package.create',
      entityType: 'PosItem',
      entityId: item.id,
      summary: `Added health club package ${item.name} (${input.days} day${input.days === 1 ? '' : 's'}, ${input.service}) at UGX ${item.priceMinorUGX}`,
    });
    return (await this.healthClubDashboard()).packages.find((p) => p.id === item.id)!;
  }

  async updateClubPackage(id: string, input: z.infer<typeof zUpdateHealthClubPackageInput>, actor: AuthUser): Promise<HealthClubPackageDTO> {
    const before = await this.clubPackage(id);
    let categoryId: string | undefined;
    if (input.days !== undefined && (input.days === 1) !== (before.clubDays === 1)) {
      // A pass becoming a membership (or back) moves between the POS tabs
      const cat = await this.prisma.posCategory.findUnique({ where: { id: before.categoryId } });
      const name = input.days === 1 ? 'Day Passes' : 'Memberships';
      const target =
        (await this.prisma.posCategory.findFirst({ where: { outletId: cat!.outletId, name } })) ??
        (await this.prisma.posCategory.create({ data: { outletId: cat!.outletId, name, sortOrder: input.days === 1 ? 10 : 20 } }));
      categoryId = target.id;
    }
    const item = await this.prisma.posItem.update({
      where: { id },
      data: {
        ...(input.name ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description || null } : {}),
        ...(input.service ? { clubService: input.service } : {}),
        ...(input.days !== undefined ? { clubDays: input.days } : {}),
        ...(input.priceMinorUGX ? { priceMinorUGX: BigInt(input.priceMinorUGX) } : {}),
        ...(input.priceMinorUSD !== undefined ? { priceMinorUSD: input.priceMinorUSD ? BigInt(input.priceMinorUSD) : null } : {}),
        ...(input.isAvailable !== undefined ? { isAvailable: input.isAvailable } : {}),
        ...(categoryId ? { categoryId } : {}),
      },
    });
    const priceNote = item.priceMinorUGX !== before.priceMinorUGX ? ` · price UGX ${before.priceMinorUGX} → ${item.priceMinorUGX}` : '';
    await this.audit.record({
      actor,
      action: 'healthclub.package.update',
      entityType: 'PosItem',
      entityId: id,
      summary: `Updated health club package ${item.name}${priceNote}`,
    });
    return (await this.healthClubDashboard()).packages.find((p) => p.id === id)!;
  }

  async deleteClubPackage(id: string, actor: AuthUser) {
    if (!has(actor, 'records:delete')) throw forbidden('You are not allowed to delete packages');
    const item = await this.clubPackage(id);
    const sold = await this.prisma.posOrderItem.count({ where: { itemId: id } });
    if (sold > 0) {
      await this.prisma.posItem.update({ where: { id }, data: { isAvailable: false } });
      await this.audit.record({ actor, action: 'healthclub.package.update', entityType: 'PosItem', entityId: id, summary: `Hid health club package ${item.name} (it has sales, so it is kept)` });
      return { deleted: false, archived: true };
    }
    await this.prisma.posItem.delete({ where: { id } });
    await this.audit.record({ actor, action: 'healthclub.package.delete', entityType: 'PosItem', entityId: id, summary: `Deleted health club package ${item.name}` });
    return { deleted: true, archived: false };
  }

  private mapMembership(m: any, visitsCount = 0, termsCount = 1): HealthClubMembershipDTO {
    return {
      id: m.id,
      membershipNo: m.membershipNo,
      memberName: m.memberName,
      memberPhone: m.memberPhone,
      memberEmail: m.memberEmail,
      tier: m.tier,
      service: m.service,
      packageId: m.packageId,
      packageName: m.packageName,
      fromPos: !!m.posOrderId,
      currency: m.currency as CurrencyCode,
      amountMinor: m.amountMinor.toString(),
      startDate: m.startDate.toISOString(),
      endDate: m.endDate.toISOString(),
      isActive: m.isActive && m.endDate >= new Date(),
      paused: !m.isActive,
      documentId: m.documentId,
      notes: m.notes,
      visitsCount,
      termsCount,
      createdAt: m.createdAt.toISOString(),
    };
  }

  async createMembership(input: z.infer<typeof zCreateMembershipInput>, actor: AuthUser): Promise<HealthClubMembershipDTO> {
    const pkg = await this.clubPackage(input.packageId);
    if (!pkg.isAvailable) throw badRequest(`${pkg.name} is switched off — turn it on before enrolling anyone`);
    const days = pkg.clubDays!;
    const service = pkg.clubService ?? 'FULL_COMBO';
    const tier = tierOfDays(days);
    const { amount } = this.clubPrice(pkg, input.currency, input.discountMinor);
    const membershipNo = await this.nextSeq('HC');
    const now = new Date();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(now);
    const startDate = this.kampalaDay(input.startDate ?? today);
    const endDate = new Date(startDate.getTime() + days * 86_400_000 - 1000);

    let documentId: string | null = null;
    if (amount > 0n) {
      const doc = await this.docs.issueDirectDocument({
        kind: 'RECEIPT',
        currency: input.currency,
        amountMinor: amount,
        issuedTo: { name: input.memberName, phone: input.memberPhone, email: input.memberEmail || null },
        lines: [
          {
            date: now.toISOString().slice(0, 10),
            description: `Health Club — ${pkg.name} · member ${membershipNo} · valid ${validity(startDate, endDate)}`,
            amountMinor: amount.toString(),
          },
        ],
        payment: {
          method: input.paymentMethod.replace('_', ' '),
          reference: membershipNo,
          purpose: `Health Club Membership (${pkg.name}) · valid ${validity(startDate, endDate)}`,
        },
        note: `Member number ${membershipNo} — present your member card at the Health Club on every visit.`,
        actor: { id: actor.id, name: actor.name },
      });
      documentId = doc.id;
    }

    const m = await this.prisma.healthClubMembership.create({
      data: {
        membershipNo,
        memberName: input.memberName,
        memberPhone: input.memberPhone,
        memberEmail: input.memberEmail || null,
        tier,
        service,
        packageId: pkg.id,
        packageName: pkg.name,
        currency: input.currency,
        amountMinor: amount,
        startDate,
        endDate,
        isActive: true,
        documentId,
        notes: input.notes ?? null,
        terms: {
          create: {
            kind: 'JOIN', packageId: pkg.id, packageName: pkg.name, service, tier, startDate, endDate,
            currency: input.currency, amountMinor: amount, paymentMethod: input.paymentMethod, documentId,
            createdById: actor.id, createdByName: actor.name,
          },
        },
      },
    });

    await this.audit.record({
      actor,
      action: 'healthclub.membership.create',
      entityType: 'HealthClubMembership',
      entityId: m.id,
      summary: `Enrolled ${m.memberName} (${m.membershipNo} · ${pkg.name}) for ${input.currency} ${amount}`,
    });

    return this.mapMembership(m);
  }

  /** The one member with this phone (last 9 digits) and, when a name is given, the same first name. */
  private async memberByPhone(phone: string | null | undefined, name?: string | null) {
    const digits = (phone ?? '').replace(/\D/g, '').slice(-9);
    if (digits.length < 9) return null;
    const rows = await this.prisma.healthClubMembership.findMany({ where: { memberPhone: { endsWith: digits.slice(-7) } } });
    const first = (x: string | null | undefined) => (x ?? '').trim().split(/\s+/)[0]!.toLowerCase();
    const hits = rows.filter((m) => m.memberPhone.replace(/\D/g, '').endsWith(digits) && (!name || /^walk-?in/i.test(name) || first(m.memberName) === first(name)));
    return hits.length === 1 ? hits[0]! : null;
  }

  /**
   * A new paid period on an existing member: it starts the day after the current one ends (or today,
   * or a chosen day, when that has passed), the dates and package move on, the number stays.
   */
  private async extendMembership(
    m: { id: string; membershipNo: string; memberName: string; endDate: Date; isActive: boolean },
    o: {
      pkg: { id: string; name: string; days: number; service: any };
      amount: bigint; currency: 'UGX' | 'USD' | string; paymentMethod: string; documentId: string | null; posOrderId?: string | null; startDate?: string;
    },
    actor: AuthUser,
  ) {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date());
    const dayAfterEnd = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date(m.endDate.getTime() + 1000));
    const from = o.startDate ?? (dayAfterEnd > today ? dayAfterEnd : today);
    const startDate = this.kampalaDay(from);
    const endDate = new Date(startDate.getTime() + o.pkg.days * 86_400_000 - 1000);
    const tier = tierOfDays(o.pkg.days);
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.healthClubTerm.create({
        data: {
          membershipId: m.id, kind: 'RENEW', packageId: o.pkg.id, packageName: o.pkg.name, service: o.pkg.service, tier, startDate, endDate,
          currency: o.currency as any, amountMinor: o.amount, paymentMethod: o.paymentMethod, documentId: o.documentId, posOrderId: o.posOrderId ?? null,
          createdById: actor.id, createdByName: actor.name,
        },
      });
      // The membership's own dates cover the run of periods: it keeps its start while the run is unbroken.
      const unbroken = startDate.getTime() - m.endDate.getTime() <= 1000 * 2;
      return tx.healthClubMembership.update({
        where: { id: m.id },
        data: {
          ...(unbroken ? {} : { startDate }),
          endDate, isActive: true, tier, service: o.pkg.service, packageId: o.pkg.id, packageName: o.pkg.name,
          currency: o.currency as any, amountMinor: o.amount, ...(o.documentId ? { documentId: o.documentId } : {}),
          ...(o.posOrderId ? { posOrderId: o.posOrderId } : {}),
        },
      });
    });
    await this.audit.record({
      actor,
      action: 'healthclub.membership.renew',
      entityType: 'HealthClubMembership',
      entityId: m.id,
      summary: `Renewed ${m.memberName} (${m.membershipNo}) on ${o.pkg.name}: ${validity(startDate, endDate)} for ${o.currency} ${o.amount}${o.posOrderId ? ' at the POS' : ''}`,
    });
    return updated;
  }

  async renewMembership(id: string, input: z.infer<typeof zRenewMembershipInput>, actor: AuthUser): Promise<HealthClubMembershipDTO> {
    const m = await this.prisma.healthClubMembership.findUnique({ where: { id } });
    if (!m) throw notFound('Membership');
    const pkg = await this.clubPackage(input.packageId);
    if (!pkg.isAvailable) throw badRequest(`${pkg.name} is switched off — turn it on before selling it`);
    if ((pkg.clubDays ?? 1) < 2) throw badRequest(`${pkg.name} is a day pass, not a membership`);
    const { amount } = this.clubPrice(pkg, input.currency, input.discountMinor);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date());
    const dayAfterEnd = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date(m.endDate.getTime() + 1000));
    const from = input.startDate ?? (dayAfterEnd > today ? dayAfterEnd : today);
    const start = this.kampalaDay(from);
    const end = new Date(start.getTime() + pkg.clubDays! * 86_400_000 - 1000);
    let documentId: string | null = null;
    if (amount > 0n) {
      const doc = await this.docs.issueDirectDocument({
        kind: 'RECEIPT',
        currency: input.currency,
        amountMinor: amount,
        issuedTo: { name: m.memberName, phone: m.memberPhone || null, email: m.memberEmail },
        lines: [{ date: new Date().toISOString().slice(0, 10), description: `Health Club renewal — ${pkg.name} · member ${m.membershipNo} · valid ${validity(start, end)}`, amountMinor: amount.toString() }],
        payment: { method: input.paymentMethod.replace('_', ' '), reference: m.membershipNo, purpose: `Health Club renewal (${pkg.name}) · valid ${validity(start, end)}` },
        note: `Member number ${m.membershipNo} — present your member card at the Health Club on every visit.`,
        actor: { id: actor.id, name: actor.name },
      });
      documentId = doc.id;
    }
    await this.extendMembership(m, {
      pkg: { id: pkg.id, name: pkg.name, days: pkg.clubDays!, service: pkg.clubService ?? 'FULL_COMBO' },
      amount, currency: input.currency, paymentMethod: input.paymentMethod, documentId, startDate: from,
    }, actor);
    if (input.notes) await this.prisma.healthClubMembership.update({ where: { id }, data: { notes: input.notes } });
    return this.memberDto(id);
  }

  private async memberDto(id: string) {
    const [m, visits, terms] = await Promise.all([
      this.prisma.healthClubMembership.findUniqueOrThrow({ where: { id } }),
      this.prisma.healthClubAccessLog.count({ where: { membershipId: id } }),
      this.prisma.healthClubTerm.count({ where: { membershipId: id } }),
    ]);
    return this.mapMembership(m, visits, terms || 1);
  }

  /** Scan or type a member card (number, or a phone) at the door: is this person allowed in today? */
  async checkMember(q: string): Promise<MemberCheckDTO> {
    const raw = q.trim();
    if (raw.length < 3) throw badRequest('Scan the card or type the member number');
    // Cards carry the number; a QR may carry a link ending in it. Tolerate spaces and missing dashes.
    const code = (/(HC-?\d{4}-?\d+)/i.exec(raw)?.[1] ?? raw).toUpperCase().replace(/\s+/g, '');
    const norm = (x: string) => x.toUpperCase().replace(/[^A-Z0-9]/g, '');
    let m = await this.prisma.healthClubMembership.findFirst({ where: { membershipNo: { equals: code, mode: 'insensitive' } } });
    if (!m) {
      const all = await this.prisma.healthClubMembership.findMany({ where: { membershipNo: { contains: norm(code).replace(/^HC/, '').slice(-4) } } });
      m = all.find((x) => norm(x.membershipNo) === norm(code)) ?? null;
    }
    if (!m && /\d{7,}/.test(raw.replace(/\D/g, ''))) m = await this.memberByPhone(raw);
    if (!m) throw notFound(`Member ${raw}`);
    const [terms, visits, inside] = await Promise.all([
      this.prisma.healthClubTerm.findMany({ where: { membershipId: m.id }, orderBy: { startDate: 'desc' } }),
      this.prisma.healthClubAccessLog.findMany({ where: { membershipId: m.id }, orderBy: { checkedInAt: 'desc' }, take: 8 }),
      this.prisma.healthClubAccessLog.findFirst({ where: { membershipId: m.id, checkedOutAt: null }, orderBy: { checkedInAt: 'desc' } }),
    ]);
    const visitsCount = await this.prisma.healthClubAccessLog.count({ where: { membershipId: m.id } });
    const now = new Date();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(now);
    const endDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(m.endDate);
    const daysLeft = m.endDate < now ? 0 : Math.round((Date.parse(`${endDay}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) + 1;
    const status: MemberCheckDTO['status'] = !m.isActive
      ? 'PAUSED'
      : m.endDate < now
        ? 'EXPIRED'
        : m.startDate > now
          ? 'NOT_STARTED'
          : daysLeft <= 7
            ? 'ENDS_SOON'
            : 'VALID';
    return {
      status,
      daysLeft,
      member: this.mapMembership(m, visitsCount, terms.length || 1),
      terms: terms.map((t) => this.mapTerm(t)),
      recentVisits: visits.map((v) => ({ id: v.id, service: v.service, checkedInAt: v.checkedInAt.toISOString(), checkedOutAt: v.checkedOutAt?.toISOString() ?? null, lockerNumber: v.lockerNumber })),
      insideSince: inside?.checkedInAt.toISOString() ?? null,
    };
  }

  async memberCheckById(id: string) {
    const m = await this.prisma.healthClubMembership.findUnique({ where: { id }, select: { membershipNo: true } });
    if (!m) throw notFound('Membership');
    return this.checkMember(m.membershipNo);
  }

  private mapTerm(t: any): HealthClubTermDTO {
    return {
      id: t.id, kind: t.kind === 'RENEW' ? 'RENEW' : 'JOIN', packageName: t.packageName, service: t.service,
      startDate: t.startDate.toISOString(), endDate: t.endDate.toISOString(), currency: t.currency as CurrencyCode,
      amountMinor: t.amountMinor.toString(), paymentMethod: t.paymentMethod, documentId: t.documentId, fromPos: !!t.posOrderId,
      createdByName: t.createdByName, createdAt: t.createdAt.toISOString(),
    };
  }

  /** The member card: printed on the receipt printer (80 mm) or an A4 sheet, with a QR of the number for the door scanner. */
  async renderMemberCardHtml(id: string, paper: '80MM' | 'A4', autoprint: boolean) {
    const m = await this.prisma.healthClubMembership.findUnique({ where: { id } });
    if (!m) throw notFound('Membership');
    const [hotel, lastTerm, receipt] = await Promise.all([
      loadHotel(this.prisma),
      this.prisma.healthClubTerm.findFirst({ where: { membershipId: id }, orderBy: { createdAt: 'desc' } }),
      m.documentId ? this.prisma.issuedDocument.findUnique({ where: { id: m.documentId }, select: { number: true } }) : Promise.resolve(null),
    ]);
    const thermal = paper === '80MM';
    const nonce = randomBytes(16).toString('base64');
    const now = new Date();
    const ended = m.endDate < now;
    const state = !m.isActive ? 'PAUSED' : ended ? 'EXPIRED' : 'VALID';
    const fmt = (d: Date) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Kampala' }).format(d);
    const stamp = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Kampala' }).format(now);
    const facilities: Record<string, string> = { GYM_ONLY: 'Gym', STEAM_ONLY: 'Steam bath', SAUNA_ONLY: 'Sauna', STEAM_SAUNA: 'Steam & sauna', FULL_COMBO: 'Gym, steam & sauna' };
    const row = (k: string, v: string) => `<div class="mr"><span class="mk">${esc(k)}</span><span class="mv">${esc(v)}</span></div>`;
    const body = `
      ${letterhead(hotel, { title: 'Health Club Member Card', narrow: thermal, thermal, badge: state === 'VALID' ? 'Valid' : state === 'PAUSED' ? 'Paused' : 'Expired', badgeTone: state === 'VALID' ? 'ok' : 'bad' })}
      <section class="card">
        <div class="who">${esc(m.memberName)}</div>
        <div class="no">${esc(m.membershipNo)}</div>
        <div class="qr">${renderQrSvg(m.membershipNo, thermal ? 132 : 150)}</div>
        <div class="valid"><span>VALID</span><b>${esc(fmt(m.startDate))}</b><span>UNTIL</span><b class="until">${esc(fmt(m.endDate))}</b></div>
      </section>
      <section class="meta">
        ${row('Package', m.packageName ?? 'Membership')}
        ${row('Facilities', facilities[m.service] ?? m.service)}
        ${row('Phone', m.memberPhone || '—')}
        ${lastTerm ? row(lastTerm.kind === 'RENEW' ? 'Last renewed' : 'Joined', fmt(lastTerm.createdAt)) : ''}
        ${lastTerm && lastTerm.amountMinor > 0n ? row('Paid', formatMoney(lastTerm.amountMinor, lastTerm.currency as CurrencyCode)) : ''}
        ${receipt ? row('Receipt', receipt.number) : ''}
        ${row('Printed', stamp)}
      </section>
      <ol class="rules">
        <li>Show this card at the Health Club desk on every visit — you are let in only after it is checked.</li>
        <li>The card is personal and cannot be lent or transferred.</li>
        <li>Renew before the date above to keep your member number.</li>
      </ol>
      ${docFooter(hotel, [`Member ${esc(m.membershipNo)} · ${esc(m.memberName)}`], { thermal })}
      ${thermal ? TEAR_FEED_HTML : ''}`;
    const css = `
      .card { margin: ${thermal ? '2mm 0' : '8mm auto'}; padding: ${thermal ? '2.5mm 1mm' : '8mm'}; border: ${thermal ? '1.5px solid #000' : `1.5px solid ${BRAND.line}`}; border-radius: ${thermal ? '2mm' : '5mm'}; text-align: center; ${thermal ? '' : 'max-width: 120mm;'} }
      .who { font-size: ${thermal ? '13px' : '20px'}; font-weight: 800; line-height: 1.2; }
      .no { margin-top: 1mm; font-family: ui-monospace, Menlo, monospace; font-size: ${thermal ? '15px' : '24px'}; font-weight: 800; letter-spacing: .06em; ${thermal ? '' : `color: ${BRAND.navy};`} }
      .qr { display: flex; justify-content: center; margin: 2mm 0; }
      .qr svg { width: ${thermal ? '30mm' : '40mm'}; height: auto; }
      .valid { display: grid; grid-template-columns: auto 1fr; gap: .6mm 2mm; text-align: left; margin: 0 auto; width: fit-content; font-size: ${thermal ? '9px' : '13px'}; }
      .valid span { font-size: ${thermal ? '7.5px' : '10px'}; font-weight: 800; letter-spacing: .08em; align-self: center; }
      .valid b.until { font-size: ${thermal ? '11px' : '16px'}; }
      .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 1.2mm 2mm; padding: 1.5mm 0; border-top: 1px dashed #000; border-bottom: 1px dashed #000; ${thermal ? '' : 'max-width: 120mm; margin: 0 auto;'} }
      .mr { display: flex; flex-direction: column; min-width: 0; }
      .mk { font-size: ${thermal ? '7px' : '9.5px'}; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; }
      .mv { font-size: ${thermal ? '8.5px' : '12px'}; font-weight: 700; overflow-wrap: break-word; }
      .rules { margin: 2mm 0; padding-left: 4mm; font-size: ${thermal ? '8px' : '11px'}; line-height: 1.35; ${thermal ? '' : 'max-width: 120mm; margin: 4mm auto;'} }`;
    const html = docShell({ title: `${m.membershipNo} · Member card`, nonce, narrow: thermal, thermal, body, css, autoprint });
    return { html, nonce };
  }

  async updateMembership(id: string, input: z.infer<typeof zUpdateMembershipInput>, actor: AuthUser): Promise<HealthClubMembershipDTO> {
    const before = await this.prisma.healthClubMembership.findUnique({ where: { id } });
    if (!before) throw notFound('Membership');
    const start = input.startDate ? this.kampalaDay(input.startDate) : before.startDate;
    const end = input.endDate ? this.kampalaDay(input.endDate, true) : before.endDate;
    if (end < start) throw badRequest('The membership cannot end before it starts');
    const m = await this.prisma.healthClubMembership.update({
      where: { id },
      data: {
        ...(input.memberName ? { memberName: input.memberName } : {}),
        ...(input.memberPhone ? { memberPhone: input.memberPhone } : {}),
        ...(input.memberEmail !== undefined ? { memberEmail: input.memberEmail || null } : {}),
        ...(input.notes !== undefined ? { notes: input.notes || null } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        startDate: start,
        endDate: end,
      },
    });
    const changes = [
      input.memberName && input.memberName !== before.memberName ? `name → ${input.memberName}` : '',
      input.memberPhone && input.memberPhone !== before.memberPhone ? 'phone' : '',
      input.isActive !== undefined && input.isActive !== before.isActive ? (input.isActive ? 'resumed' : 'paused') : '',
      input.endDate ? `ends ${input.endDate}` : '',
      input.startDate ? `starts ${input.startDate}` : '',
    ].filter(Boolean);
    await this.audit.record({
      actor,
      action: 'healthclub.membership.update',
      entityType: 'HealthClubMembership',
      entityId: id,
      summary: `Updated member ${m.memberName} (${m.membershipNo})${changes.length ? ` · ${changes.join(', ')}` : ''}`,
    });
    const visits = await this.prisma.healthClubAccessLog.count({ where: { membershipId: id } });
    return this.mapMembership(m, visits);
  }

  async deleteMembership(id: string, actor: AuthUser) {
    if (!has(actor, 'records:delete')) throw forbidden('You are not allowed to remove members');
    const m = await this.prisma.healthClubMembership.findUnique({ where: { id }, include: { _count: { select: { accessLogs: true } } } });
    if (!m) throw notFound('Membership');
    // Visits stay in the log (they lose only the link); the receipt stays with the accounts.
    await this.prisma.healthClubMembership.delete({ where: { id } });
    await this.audit.record({
      actor,
      action: 'healthclub.membership.delete',
      entityType: 'HealthClubMembership',
      entityId: id,
      summary: `Removed member ${m.memberName} (${m.membershipNo}); ${m._count.accessLogs} visit(s) kept in the log`,
    });
    return { deleted: true };
  }

  async deleteAccessLog(id: string, actor: AuthUser) {
    if (!has(actor, 'records:delete')) throw forbidden('You are not allowed to delete visits');
    const log = await this.prisma.healthClubAccessLog.findUnique({ where: { id } });
    if (!log) throw notFound('Visit');
    await this.prisma.healthClubAccessLog.delete({ where: { id } });
    await this.audit.record({
      actor,
      action: 'healthclub.visit.delete',
      entityType: 'HealthClubAccessLog',
      entityId: id,
      summary: `Deleted the visit of ${log.guestName} (${log.checkedInAt.toISOString().slice(0, 10)})`,
    });
    return { deleted: true };
  }

  async checkInHealthClub(rawInput: z.infer<typeof zCheckInHealthClubInput>, actor: AuthUser): Promise<HealthClubAccessLogDTO> {
    const now = new Date();
    // A day pass needs no name: each one gets its own tag (DP-DDMMYY-001, numbered per day in Kampala time).
    let guestName = rawInput.guestName?.trim();
    if (!guestName) {
      if (rawInput.membershipId || rawInput.reservationId) throw badRequest('A guest name is needed');
      const k = new Date(now.getTime() + 3 * 3600_000).toISOString().slice(2, 10).split('-'); // YY-MM-DD
      const prefix = `DP-${k[2]}${k[1]}${k[0]}-`;
      const used = await this.prisma.healthClubAccessLog.findMany({ where: { guestName: { startsWith: prefix } }, select: { guestName: true } });
      const top = used.reduce((m, r) => Math.max(m, Number(r.guestName.slice(prefix.length)) || 0), 0);
      guestName = `${prefix}${String(top + 1).padStart(3, '0')}`;
    }
    const input = { ...rawInput, guestName };
    let documentId: string | null = null;
    let amount = BigInt(input.amountPaidMinor || '0');
    let { service, tier } = input;
    let packageName: string | null = null;
    if (input.packageId) {
      const pkg = await this.clubPackage(input.packageId);
      if (pkg.clubDays !== 1) throw badRequest(`${pkg.name} is a membership — enrol the guest instead of checking them in`);
      service = pkg.clubService ?? service;
      tier = 'DAILY_PASS';
      packageName = pkg.name;
      amount = input.paymentMethod === 'MEMBER_PASS' ? 0n : this.clubPrice(pkg, input.currency, input.discountMinor).amount;
    }
    if (input.paymentMethod === 'ROOM_FOLIO') {
      if (!input.reservationId) throw badRequest('Choose the room guest whose bill this goes on');
      if (!input.packageId) throw badRequest('Choose the day pass to charge to the room');
      await this.precheckRoomCharge(input.reservationId, input.currency);
    }
    if (input.membershipId) {
      const mem = await this.prisma.healthClubMembership.findUnique({ where: { id: input.membershipId } });
      if (!mem) throw notFound('Membership');
      if (!mem.isActive) throw badRequest(`${mem.memberName}'s membership (${mem.membershipNo}) is paused — a manager can resume it`);
      if (mem.endDate < now) throw badRequest(`${mem.memberName}'s membership (${mem.membershipNo}) ended on ${validity(mem.endDate, mem.endDate).split(' – ')[0]} — renew it first`);
      if (mem.startDate > now) throw badRequest(`${mem.memberName}'s membership (${mem.membershipNo}) starts on ${validity(mem.startDate, mem.startDate).split(' – ')[0]}`);
      // One card, one person inside: a second entry on the same card while the first is in is refused.
      const inside = await this.prisma.healthClubAccessLog.findFirst({ where: { membershipId: mem.id, checkedOutAt: null, checkedInAt: { gte: new Date(now.getTime() - 16 * 3600_000) } } });
      if (inside) throw badRequest(`${mem.memberName} (${mem.membershipNo}) is already inside — checked in at ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Kampala' }).format(inside.checkedInAt)}. Check them out first.`);
      service = mem.service;
      tier = mem.tier;
      packageName = mem.packageName;
      amount = 0n;
    }

    if (amount > 0n && input.paymentMethod !== 'ROOM_FOLIO' && input.paymentMethod !== 'MEMBER_PASS') {
      const doc = await this.docs.issueDirectDocument({
        kind: 'RECEIPT',
        currency: input.currency,
        amountMinor: amount,
        issuedTo: { name: input.guestName, phone: input.guestPhone ?? null, email: null },
        lines: [
          {
            date: now.toISOString().slice(0, 10),
            description: `Health Club Access — ${packageName ?? service.replace('_', ' ')}`,
            amountMinor: amount.toString(),
          },
        ],
        payment: {
          method: input.paymentMethod.replace('_', ' '),
          reference: null,
          purpose: `Health Club & Spa Access (${packageName ?? service.replace('_', ' ')})`,
        },
        actor: { id: actor.id, name: actor.name },
      });
      documentId = doc.id;
    }

    // Update segregated Gym Towel count (move from clean onHand to inUseOrLaundry)
    if (input.gymTowelsIssued > 0) {
      const gymTowel = await this.prisma.inventoryItem.findUnique({ where: { sku: 'GYM-TWL-01' } });
      if (gymTowel) {
        await this.prisma.inventoryItem.update({
          where: { id: gymTowel.id },
          data: {
            onHand: Math.max(0, gymTowel.onHand - input.gymTowelsIssued),
            inUseOrLaundry: gymTowel.inUseOrLaundry + input.gymTowelsIssued,
          },
        });
      }
    }

    // If disposable shower cap issued, decrement consumable stock
    if (input.showerCapIssued) {
      const cap = await this.prisma.inventoryItem.findUnique({ where: { sku: 'SPA-CAP-01' } });
      if (cap && cap.onHand > 0) {
        await this.prisma.inventoryItem.update({
          where: { id: cap.id },
          data: { onHand: cap.onHand - 1 },
        });
      }
    }

    // A room guest's pass goes on their room bill (and counts in the balance at check-out).
    let folioLineId: string | null = null;
    if (input.paymentMethod === 'ROOM_FOLIO' && amount > 0n) {
      const c = await this.prisma.$transaction((tx) =>
        postRoomCharge(tx, {
          reservationId: input.reservationId!,
          amountMinor: amount,
          currency: input.currency,
          kind: 'EXTRA',
          description: `Health Club — ${packageName ?? service.replace('_', ' ')} (${input.guestName})`,
          actor: { id: actor.id, name: actor.name },
          source: `Health Club ${packageName ?? 'pass'}`,
        }),
      );
      folioLineId = c.lineId;
    }

    const row = await this.prisma.healthClubAccessLog.create({
      data: {
        folioLineId,
        membershipId: input.membershipId ?? null,
        reservationId: input.reservationId ?? null,
        guestName: input.guestName,
        guestPhone: input.guestPhone ?? null,
        service,
        tier,
        packageName,
        currency: input.currency,
        amountPaidMinor: amount,
        paymentMethod: input.paymentMethod,
        documentId,
        gymTowelsIssued: input.gymTowelsIssued,
        gymTowelsReturned: 0,
        sandalsIssued: input.sandalsIssued,
        showerCapIssued: input.showerCapIssued,
        ropeIssued: input.ropeIssued,
        lockerNumber: input.lockerNumber ?? null,
        attendantId: actor.id,
        attendantName: actor.name,
      },
      include: { membership: { select: { membershipNo: true } } },
    });

    return {
      id: row.id,
      membershipId: row.membershipId,
      membershipNo: row.membership?.membershipNo ?? null,
      reservationId: row.reservationId,
      guestName: row.guestName,
      guestPhone: row.guestPhone,
      service: row.service,
      tier: row.tier,
      packageName: row.packageName,
      currency: row.currency as CurrencyCode,
      amountPaidMinor: row.amountPaidMinor.toString(),
      paymentMethod: row.paymentMethod,
      documentId: row.documentId,
      gymTowelsIssued: row.gymTowelsIssued,
      gymTowelsReturned: row.gymTowelsReturned,
      sandalsIssued: row.sandalsIssued,
      showerCapIssued: row.showerCapIssued,
      ropeIssued: row.ropeIssued,
      lockerNumber: row.lockerNumber,
      attendantName: row.attendantName,
      checkedInAt: row.checkedInAt.toISOString(),
      checkedOutAt: null,
    };
  }

  async checkOutHealthClub(id: string, gymTowelsReturned: number, actor: AuthUser) {
    const existing = await this.prisma.healthClubAccessLog.findUnique({ where: { id } });
    if (!existing) throw notFound('Access log');

    const row = await this.prisma.healthClubAccessLog.update({
      where: { id },
      data: {
        gymTowelsReturned,
        checkedOutAt: new Date(),
      },
    });

    await this.audit.record({
      actor,
      action: 'healthclub.checkout',
      entityType: 'HealthClubAccessLog',
      entityId: id,
      summary: `${row.guestName} checked out (${gymTowelsReturned}/${row.gymTowelsIssued} gym towels returned)`,
    });

    return {
      id: row.id,
      gymTowelsReturned: row.gymTowelsReturned,
      checkedOutAt: row.checkedOutAt?.toISOString(),
    };
  }

  /* ───────────────────────── 3. Quotations & Conference / Event Pipeline ───────────────────────── */

  async quotations(): Promise<QuotationDTO[]> {
    const rows = await this.prisma.quotation.findMany({
      include: { lines: { orderBy: { sortOrder: 'asc' } } },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((q) => this.mapQuotation(q));
  }

  private mapQuotation(q: any): QuotationDTO {
    return {
      id: q.id,
      number: q.number,
      clientName: q.clientName,
      clientOrganization: q.clientOrganization,
      clientPhone: q.clientPhone,
      clientEmail: q.clientEmail,
      eventType: q.eventType,
      eventTitle: q.eventTitle,
      eventDate: q.eventDate?.toISOString().slice(0, 10) ?? null,
      endDate: q.endDate?.toISOString().slice(0, 10) ?? null,
      attendees: q.attendees,
      hallSetup: q.hallSetup,
      validUntil: q.validUntil.toISOString().slice(0, 10),
      currency: q.currency as CurrencyCode,
      subtotalMinor: q.subtotalMinor.toString(),
      discountMinor: q.discountMinor.toString(),
      taxMinor: q.taxMinor.toString(),
      totalMinor: q.totalMinor.toString(),
      status: q.status,
      notes: q.notes,
      terms: q.terms,
      convertedInvoiceId: q.convertedInvoiceId,
      createdByName: q.createdByName,
      checkCode: q.checkCode,
      lines: q.lines.map((l: any) => ({
        id: l.id,
        category: l.category,
        description: l.description,
        quantity: l.quantity,
        unit: l.unit,
        unitPriceMinor: l.unitPriceMinor.toString(),
        totalMinor: l.totalMinor.toString(),
      })),
      createdAt: q.createdAt.toISOString(),
    };
  }

  async createQuotation(input: z.infer<typeof zCreateQuotationInput>, actor: AuthUser): Promise<QuotationDTO> {
    const number = await this.nextSeq('QUO');
    const checkCode = this.docs.checkCode(number);
    let subtotal = 0n;
    const lines = input.lines.map((l, idx) => {
      const unitPrice = BigInt(l.unitPriceMinor);
      const total = unitPrice * BigInt(l.quantity);
      subtotal += total;
      return {
        category: l.category,
        description: l.description,
        quantity: l.quantity,
        unit: l.unit,
        unitPriceMinor: unitPrice,
        totalMinor: total,
        sortOrder: idx + 1,
      };
    });
    const discount = BigInt(input.discountMinor || '0');
    const total = subtotal > discount ? subtotal - discount : 0n;
    const validUntil = new Date(Date.now() + input.validDays * 86_400_000);

    const created = await this.prisma.quotation.create({
      data: {
        number,
        clientName: input.clientName,
        clientOrganization: input.clientOrganization ?? null,
        clientPhone: input.clientPhone,
        clientEmail: input.clientEmail || null,
        eventType: input.eventType,
        eventTitle: input.eventTitle,
        eventDate: input.eventDate ? new Date(`${input.eventDate}T12:00:00Z`) : null,
        endDate: input.endDate ? new Date(`${input.endDate}T12:00:00Z`) : null,
        attendees: input.attendees ?? null,
        hallSetup: input.hallSetup ?? null,
        validUntil,
        currency: input.currency,
        subtotalMinor: subtotal,
        discountMinor: discount,
        taxMinor: 0n,
        totalMinor: total,
        status: 'SENT',
        notes: input.notes ?? null,
        terms: input.terms ?? '50% deposit upon confirmation; balance payable prior to event conclusion.',
        createdById: actor.id,
        createdByName: actor.name,
        checkCode,
        lines: { create: lines },
      },
      include: { lines: { orderBy: { sortOrder: 'asc' } } },
    });

    await this.audit.record({
      actor,
      action: 'quotation.create',
      entityType: 'Quotation',
      entityId: created.id,
      summary: `Issued quotation ${created.number} for ${created.clientName} (${created.eventTitle})`,
    });

    return this.mapQuotation(created);
  }

  async updateQuotation(id: string, input: z.infer<typeof zCreateQuotationInput>, actor: AuthUser): Promise<QuotationDTO> {
    const existing = await this.prisma.quotation.findUnique({ where: { id } });
    if (!existing) throw notFound('Quotation');
    let subtotal = 0n;
    const lines = input.lines.map((l, idx) => {
      const unitPrice = BigInt(l.unitPriceMinor);
      const total = unitPrice * BigInt(l.quantity);
      subtotal += total;
      return {
        category: l.category,
        description: l.description,
        quantity: l.quantity,
        unit: l.unit,
        unitPriceMinor: unitPrice,
        totalMinor: total,
        sortOrder: idx + 1,
      };
    });
    const discount = BigInt(input.discountMinor || '0');
    const total = subtotal > discount ? subtotal - discount : 0n;
    const validUntil = new Date(Date.now() + input.validDays * 86_400_000);

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.quotationLine.deleteMany({ where: { quotationId: id } });
      return tx.quotation.update({
        where: { id },
        data: {
          clientName: input.clientName,
          clientOrganization: input.clientOrganization ?? null,
          clientPhone: input.clientPhone,
          clientEmail: input.clientEmail || null,
          eventType: input.eventType,
          eventTitle: input.eventTitle,
          eventDate: input.eventDate ? new Date(`${input.eventDate}T12:00:00Z`) : null,
          endDate: input.endDate ? new Date(`${input.endDate}T12:00:00Z`) : null,
          attendees: input.attendees ?? null,
          hallSetup: input.hallSetup ?? null,
          validUntil,
          currency: input.currency,
          subtotalMinor: subtotal,
          discountMinor: discount,
          totalMinor: total,
          notes: input.notes ?? null,
          ...(input.terms ? { terms: input.terms } : {}),
          lines: { create: lines },
        },
        include: { lines: { orderBy: { sortOrder: 'asc' } } },
      });
    });

    await this.audit.record({
      actor,
      action: 'quotation.update',
      entityType: 'Quotation',
      entityId: id,
      summary: `Updated quotation ${updated.number} (${updated.eventTitle})`,
    });

    return this.mapQuotation(updated);
  }

  async deleteQuotation(id: string, actor: AuthUser) {
    if (!has(actor, 'records:delete')) {
      throw forbidden('You are not allowed to delete quotations');
    }
    const existing = await this.prisma.quotation.findUnique({ where: { id } });
    if (!existing) throw notFound('Quotation');
    await this.prisma.quotation.delete({ where: { id } });
    await this.audit.record({
      actor,
      action: 'quotation.delete',
      entityType: 'Quotation',
      entityId: id,
      summary: `Deleted quotation ${existing.number} (${existing.clientName} — ${existing.eventTitle})`,
    });
    return { ok: true, number: existing.number };
  }

  async updateQuotationStatus(id: string, status: QuotationDTO['status'], actor: AuthUser): Promise<QuotationDTO> {
    const q = await this.prisma.quotation.update({
      where: { id },
      data: { status },
      include: { lines: { orderBy: { sortOrder: 'asc' } } },
    });
    await this.audit.record({
      actor,
      action: 'quotation.status',
      entityType: 'Quotation',
      entityId: id,
      summary: `Quotation ${q.number} marked ${status}`,
    });
    return this.mapQuotation(q);
  }

  /** Converts a Quotation into an official numbered Invoice (and optional immediate Receipt). */
  async convertQuotationToInvoice(
    id: string,
    input: z.infer<typeof zConvertQuotationToInvoiceInput>,
    actor: AuthUser,
  ) {
    const quo = await this.prisma.quotation.findUnique({
      where: { id },
      include: { lines: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!quo) throw notFound('Quotation');
    if (quo.convertedInvoiceId) {
      const existingInv = await this.prisma.issuedDocument.findUnique({ where: { id: quo.convertedInvoiceId } });
      return { quotation: this.mapQuotation(quo), invoiceId: quo.convertedInvoiceId, invoiceNumber: existingInv?.number ?? null, receiptId: null, receiptNumber: null };
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    const issuedTo = {
      name: quo.clientOrganization ? `${quo.clientName} (${quo.clientOrganization})` : quo.clientName,
      phone: quo.clientPhone,
      email: quo.clientEmail,
    };

    const docLines = quo.lines.map((l) => ({
      date: todayIso,
      description: `${l.description} (${l.quantity} × ${l.unit})`,
      amountMinor: l.totalMinor.toString(),
    }));
    if (quo.discountMinor > 0n) {
      docLines.push({
        date: todayIso,
        description: 'Agreed Package Discount',
        amountMinor: (-quo.discountMinor).toString(),
      });
    }

    const payments = input.recordPaymentNow
      ? [
          {
            date: todayIso,
            description: `Payment (${(input.paymentMethod ?? 'CASH').replace('_', ' ')})`,
            amountMinor: quo.totalMinor.toString(),
          },
        ]
      : [];

    const invoice = await this.docs.issueDirectDocument({
      kind: 'INVOICE',
      currency: quo.currency as 'UGX' | 'USD',
      amountMinor: quo.totalMinor,
      issuedTo,
      lines: docLines,
      payments,
      balanceMinor: input.recordPaymentNow ? 0n : quo.totalMinor,
      note: `Converted from Quotation ${quo.number} — ${quo.eventTitle}`,
      actor: { id: actor.id, name: actor.name },
    });

    let receiptId: string | null = null;
    let receiptNumber: string | null = null;
    if (input.recordPaymentNow) {
      const rct = await this.docs.issueDirectDocument({
        kind: 'RECEIPT',
        currency: quo.currency as 'UGX' | 'USD',
        amountMinor: quo.totalMinor,
        issuedTo,
        lines: docLines,
        payment: {
          method: (input.paymentMethod ?? 'CASH').replace('_', ' '),
          reference: input.paymentReference || invoice.number,
          purpose: `${quo.eventTitle} (Invoice ${invoice.number})`,
        },
        balanceMinor: 0n,
        actor: { id: actor.id, name: actor.name },
      });
      receiptId = rct.id;
      receiptNumber = rct.number;
    }

    const updatedQuo = await this.prisma.quotation.update({
      where: { id },
      data: {
        status: 'CONVERTED',
        convertedInvoiceId: invoice.id,
      },
      include: { lines: { orderBy: { sortOrder: 'asc' } } },
    });

    await this.audit.record({
      actor,
      action: 'quotation.convert',
      entityType: 'Quotation',
      entityId: id,
      summary: `Converted ${quo.number} → Invoice ${invoice.number}${receiptNumber ? ` & Receipt ${receiptNumber}` : ''}`,
    });

    return {
      quotation: this.mapQuotation(updatedQuo),
      invoiceId: invoice.id,
      invoiceNumber: invoice.number,
      receiptId,
      receiptNumber,
    };
  }

  /* ───────────────────────── 4. Inventory, Segregated Linen & Fixed Assets ───────────────────────── */

  private invItemDto(
    i: Prisma.InventoryItemGetPayload<{ include: { barcodes: true } }> & { supplier?: { name: string } | null },
  ): InventoryItemDTO {
    return {
      id: i.id,
      sku: i.sku,
      name: i.name,
      category: i.category,
      department: i.department,
      unit: i.unit,
      onHand: i.onHand,
      inUseOrLaundry: i.inUseOrLaundry,
      parLevel: i.parLevel,
      unitCostMinor: i.unitCostMinor.toString(),
      avgCostMinor: i.avgCostMinor.toString(),
      currency: i.currency,
      lastPurchaseMinor: i.lastPurchaseMinor?.toString() ?? null,
      lastPurchasedAt: i.lastPurchasedAt?.toISOString() ?? null,
      packUnit: i.packUnit,
      packSize: i.packSize,
      supplierId: i.supplierId,
      supplierName: i.supplier?.name ?? null,
      location: i.location,
      condition: i.condition,
      isLowStock: i.category !== 'FIXED_ASSET' && i.onHand <= i.parLevel,
      updatedAt: i.updatedAt.toISOString(),
      barcodes: [...i.barcodes].sort((a, b) => +a.createdAt - +b.createdAt).map(barcodeDto),
    };
  }

  async listInventoryByCategory(category?: string) {
    const items = await this.prisma.inventoryItem.findMany({
      where: category ? { category } : undefined,
      orderBy: { name: 'asc' },
    });
    return items.map((i) => ({
      id: i.id,
      sku: i.sku,
      name: i.name,
      category: i.category,
      onHand: i.onHand,
      inLaundry: i.inUseOrLaundry,
      inUseOrLaundry: i.inUseOrLaundry,
      parLevel: i.parLevel,
    }));
  }

  async inventoryDashboard(): Promise<InventoryDashboardDTO> {
    const [items, movements] = await Promise.all([
      this.prisma.inventoryItem.findMany({
        orderBy: [{ category: 'asc' }, { name: 'asc' }],
        include: { barcodes: { orderBy: { createdAt: 'asc' } }, supplier: { select: { name: true } } },
      }),
      this.prisma.stockMovement.findMany({
        include: { item: { select: { name: true, sku: true, category: true } } },
        orderBy: { createdAt: 'desc' },
        take: 80,
      }),
    ]);

    const gymTowels = items.filter((i) => i.category === 'LINEN_GYM');
    const roomTowels = items.filter((i) => i.category === 'LINEN_ROOM');
    const totalValuationMinor = items.reduce(
      (sum, i) => sum + BigInt(i.onHand) * BigInt(i.unitCostMinor),
      0n,
    );

    return {
      items: items.map((i) => this.invItemDto(i)),
      movements: movements.map((m) => ({
        id: m.id,
        itemId: m.itemId,
        itemName: m.item.name,
        itemSku: m.item.sku,
        category: m.item.category,
        type: m.type,
        quantity: m.quantity,
        balanceAfter: m.balanceAfter,
        department: m.department,
        reference: m.reference,
        notes: m.notes,
        recordedByName: m.recordedByName,
        createdAt: m.createdAt.toISOString(),
      })),
      summary: {
        gymTowelsClean: gymTowels.reduce((a, x) => a + x.onHand, 0),
        gymTowelsInUseOrLaundry: gymTowels.reduce((a, x) => a + x.inUseOrLaundry, 0),
        roomTowelsClean: roomTowels.reduce((a, x) => a + x.onHand, 0),
        roomTowelsInUseOrLaundry: roomTowels.reduce((a, x) => a + x.inUseOrLaundry, 0),
        lowStockCount: items.filter((i) => i.onHand <= i.parLevel && i.category !== 'FIXED_ASSET').length,
        totalFixedAssets: items.filter((i) => i.category === 'FIXED_ASSET').reduce((a, x) => a + x.onHand, 0),
        totalInventoryValueMinor: totalValuationMinor.toString(),
        totalActiveSkus: items.length,
      },
    };
  }

  /** An item's category is one from the Categories page (ADR-088): its code, as stored. */
  private async itemCategoryCode(raw: string, mustBeActive: boolean): Promise<string> {
    await this.ensureDefaultItemCategories();
    const code = raw.trim().toUpperCase().replace(/\s+/g, '_');
    const cat = await this.prisma.itemCategory.findUnique({ where: { code }, select: { code: true, name: true, isActive: true } });
    if (!cat) throw badRequest(`There is no category "${raw}". Choose one from the list, or add it under Inventory → Categories.`, [{ path: 'category', message: 'Unknown category' }]);
    if (mustBeActive && !cat.isActive) throw badRequest(`The category "${cat.name}" is switched off. Switch it on under Inventory → Categories, or choose another.`, [{ path: 'category', message: 'Inactive category' }]);
    return cat.code;
  }

  async createInventoryItem(input: z.infer<typeof zCreateInventoryItemInput>, actor: AuthUser): Promise<InventoryItemDTO> {
    const category = await this.itemCategoryCode(input.category, true);
    let sku: string;
    if (input.sku) {
      sku = input.sku.toUpperCase();
      if (await this.prisma.inventoryItem.findUnique({ where: { sku } })) throw badRequest(`SKU ${sku} already exists`);
    } else {
      // From the name; a taken code gets -2, -3… so two "Bath Towel"s never collide.
      const base = skuFromName(input.name);
      if (base.length < 2) throw badRequest('Give the item a name with letters or numbers so a code can be made from it');
      sku = base;
      for (let n = 2; await this.prisma.inventoryItem.findUnique({ where: { sku }, select: { id: true } }); n++) sku = `${base.slice(0, 36)}-${n}`;
    }
    const item = await this.prisma.$transaction(async (tx) => {
      const created = await tx.inventoryItem.create({
        data: {
          ...(input.id ? { id: input.id } : {}),
          sku,
          name: input.name,
          category,
          department: input.department as any,
          unit: input.unit,
          onHand: input.onHand,
          parLevel: input.parLevel,
          unitCostMinor: BigInt(input.unitCostMinor || '0'),
          avgCostMinor: BigInt(input.unitCostMinor || '0'),
          packUnit: input.packUnit || null,
          packSize: input.packUnit ? (input.packSize ?? null) : null,
          supplierId: input.supplierId ?? null,
          location: input.location ?? null,
          lastCountedAt: new Date(),
        },
      });
      if (input.barcodes?.length) await setInventoryBarcodes(tx, created.id, input.barcodes);
      return tx.inventoryItem.findUniqueOrThrow({ where: { id: created.id }, include: { barcodes: true, supplier: { select: { name: true } } } });
    });
    await this.audit.record({
      actor,
      action: 'inventory.item.create',
      entityType: 'InventoryItem',
      entityId: item.id,
      summary: `Added inventory SKU ${item.sku} (${item.name})${input.barcodes?.length ? ` · barcodes ${describeCodes(input.barcodes.map((b) => b.code))}` : ''}`,
    });
    return this.invItemDto(item);
  }

  async updateInventoryItem(id: string, input: z.infer<typeof zUpdateInventoryItemInput>, actor: AuthUser): Promise<InventoryItemDTO> {
    const existing = await this.prisma.inventoryItem.findUnique({ where: { id }, include: { barcodes: true } });
    if (!existing) throw notFound('Inventory Item');

    const data: Record<string, unknown> = {};
    if (input.name !== undefined) data.name = input.name;
    // Kept as it is when unchanged, even if that category has since been switched off.
    if (input.category !== undefined && input.category !== existing.category) data.category = await this.itemCategoryCode(input.category, true);
    if (input.department !== undefined) data.department = input.department;
    if (input.unit !== undefined) data.unit = input.unit;
    if (input.parLevel !== undefined) data.parLevel = input.parLevel;
    if (input.unitCostMinor !== undefined) {
      data.unitCostMinor = BigInt(input.unitCostMinor);
      // No purchase recorded yet: the cost typed in is the best average we have.
      if (existing.avgCostMinor === 0n || !existing.lastPurchasedAt) data.avgCostMinor = BigInt(input.unitCostMinor);
    }
    if (input.packUnit !== undefined) data.packUnit = input.packUnit || null;
    if (input.packSize !== undefined) data.packSize = input.packSize ?? null;
    if (input.supplierId !== undefined) data.supplierId = input.supplierId ?? null;
    if (input.location !== undefined) data.location = input.location;
    if (input.condition !== undefined) data.condition = input.condition;

    const item = await this.prisma.$transaction(async (tx) => {
      await tx.inventoryItem.update({ where: { id }, data });
      if (input.barcodes) await setInventoryBarcodes(tx, id, input.barcodes);
      return tx.inventoryItem.findUniqueOrThrow({ where: { id }, include: { barcodes: true, supplier: { select: { name: true } } } });
    });

    const fmt = (l: { code: string; packQuantity: number }[]) =>
      describeCodes(l.map((b) => (b.packQuantity > 1 ? `${b.code}×${b.packQuantity}` : b.code)).sort());
    const codesChanged = input.barcodes && fmt(existing.barcodes) !== fmt(item.barcodes);
    await this.audit.record({
      actor,
      action: 'inventory.item.update',
      entityType: 'InventoryItem',
      entityId: item.id,
      summary: `Updated inventory SKU ${item.sku} (${item.name})${codesChanged ? ` · barcodes ${fmt(existing.barcodes)} → ${fmt(item.barcodes)}` : ''}`,
    });

    return this.invItemDto(item);
  }

  async deleteInventoryItem(id: string, actor: AuthUser): Promise<{ ok: boolean }> {
    if (!has(actor, 'records:delete')) throw forbidden('You are not allowed to delete stock items');
    const existing = await this.prisma.inventoryItem.findUnique({ where: { id } });
    if (!existing) throw notFound('Inventory Item');

    await this.prisma.inventoryItem.delete({ where: { id } });

    await this.audit.record({
      actor,
      action: 'inventory.item.delete',
      entityType: 'InventoryItem',
      entityId: id,
      summary: `Deleted inventory SKU ${existing.sku} (${existing.name})`,
    });

    return { ok: true };
  }

  async adjustStockCount(id: string, input: z.infer<typeof zAdjustStockCountInput>, actor: AuthUser): Promise<InventoryItemDTO> {
    const item = await this.prisma.inventoryItem.findUnique({ where: { id } });
    if (!item) throw notFound('Inventory Item');

    const previousCount = item.onHand;
    const diff = input.actualCount - previousCount;

    const updated = await this.prisma.inventoryItem.update({
      where: { id },
      data: {
        onHand: input.actualCount,
        lastCountedAt: new Date(),
      },
      include: { barcodes: true },
    });

    const notes = input.notes || (diff >= 0 ? `Physical stock count surplus (+${diff})` : `Physical stock count deficit (${diff})`);

    await this.prisma.stockMovement.create({
      data: {
        itemId: item.id,
        type: 'ADJUSTMENT',
        quantity: Math.abs(diff),
        balanceAfter: input.actualCount,
        department: item.department,
        reason: 'COUNT',
        expectedQty: item.onHand,
        reference: 'STOCK_COUNT',
        notes,
        recordedById: actor.id,
        recordedByName: actor.name,
      },
    });

    await this.audit.record({
      actor,
      action: 'inventory.item.adjust',
      entityType: 'InventoryItem',
      entityId: id,
      summary: `Physical count for ${item.sku}: ${previousCount} → ${input.actualCount} (${notes})`,
    });

    return this.invItemDto(updated);
  }

  async getItemMovements(id: string): Promise<StockMovementDTO[]> {
    const movements = await this.prisma.stockMovement.findMany({
      where: { itemId: id },
      include: { item: { select: { name: true, sku: true, category: true } } },
      orderBy: { createdAt: 'desc' },
      take: 60,
    });
    return movements.map((m) => ({
      id: m.id,
      itemId: m.itemId,
      itemName: m.item.name,
      itemSku: m.item.sku,
      category: m.item.category,
      type: m.type,
      quantity: m.quantity,
      balanceAfter: m.balanceAfter,
      department: m.department,
      reference: m.reference,
      notes: m.notes,
      recordedByName: m.recordedByName,
      createdAt: m.createdAt.toISOString(),
    }));
  }

  async recordStockMovement(input: z.infer<typeof zRecordStockMovementInput>, actor: AuthUser): Promise<StockMovementDTO> {
    const item = await this.prisma.inventoryItem.findUnique({ where: { id: input.itemId } });
    if (!item) throw notFound('Inventory item');

    let nextOnHand = item.onHand;
    let nextInUse = item.inUseOrLaundry;

    if (input.type === 'STOCK_IN') {
      nextOnHand += input.quantity;
    } else if (input.type === 'STOCK_OUT' || input.type === 'DAMAGED_LOST') {
      nextOnHand = Math.max(0, nextOnHand - input.quantity);
    } else if (input.type === 'LAUNDRY_SEND') {
      const moved = Math.min(nextOnHand, input.quantity);
      nextOnHand -= moved;
      nextInUse += moved;
    } else if (input.type === 'LAUNDRY_RETURN') {
      const returned = Math.min(nextInUse, input.quantity);
      nextInUse -= returned;
      nextOnHand += input.quantity;
    } else if (input.type === 'ADJUSTMENT') {
      nextOnHand = input.quantity;
    }

    await this.prisma.inventoryItem.update({
      where: { id: item.id },
      data: {
        onHand: nextOnHand,
        inUseOrLaundry: nextInUse,
        // Only setting the figure is a count; receiving or issuing is not (stock reconciliation relies on this).
        ...(input.type === 'ADJUSTMENT' ? { lastCountedAt: new Date() } : {}),
      },
    });

    const mov = await this.prisma.stockMovement.create({
      data: {
        itemId: item.id,
        type: input.type,
        quantity: input.quantity,
        balanceAfter: nextOnHand,
        department: input.department ?? item.department,
        reason: input.type === 'ADJUSTMENT' ? 'COUNT' : null,
        expectedQty: input.type === 'ADJUSTMENT' ? item.onHand : null,
        reference: input.reference ?? null,
        notes: input.notes ?? null,
        recordedById: actor.id,
        recordedByName: actor.name,
      },
      include: { item: { select: { name: true, sku: true, category: true } } },
    });

    await this.audit.record({
      actor,
      action: 'inventory.movement',
      entityType: 'StockMovement',
      entityId: mov.id,
      summary: `${input.type} ${input.quantity} × ${item.name} (balance: ${nextOnHand})`,
    });

    return {
      id: mov.id,
      itemId: mov.itemId,
      itemName: mov.item.name,
      itemSku: mov.item.sku,
      category: mov.item.category,
      type: mov.type,
      quantity: mov.quantity,
      balanceAfter: mov.balanceAfter,
      department: mov.department,
      reference: mov.reference,
      notes: mov.notes,
      recordedByName: mov.recordedByName,
      createdAt: mov.createdAt.toISOString(),
    };
  }

  /** Lock the rows, so two people scanning the same delivery or count never lose each other's numbers. */
  private async lockItems(tx: Prisma.TransactionClient, ids: string[]) {
    const rows = await tx.$queryRaw<{ id: string; sku: string; name: string; onHand: number; department: string }[]>`
      SELECT id::text, sku, name, "onHand", department::text FROM "InventoryItem" WHERE id = ANY(${ids}::uuid[]) FOR UPDATE`;
    if (rows.length !== ids.length) throw notFound('Inventory item');
    return new Map(rows.map((r) => [r.id, r]));
  }

  /** Scan-to-receive: a whole delivery in one go, one Stock In movement per item. */
  async receiveStock(input: z.infer<typeof zReceiveStockInput>, actor: AuthUser): Promise<StockBatchResultDTO> {
    // The same item scanned in two places on the list counts once, added up.
    // A line without a price is the same product at the price given on its other lines: it is not
    // free, so it must not pull the average cost down.
    const sums = new Map<string, { quantity: number; pricedQty: number; pricedCost: bigint }>();
    for (const l of input.lines) {
      const m = sums.get(l.itemId) ?? { quantity: 0, pricedQty: 0, pricedCost: 0n };
      // What this line cost: the total when given (exact), else unit price × quantity.
      const lineCost = l.totalCostMinor ? BigInt(l.totalCostMinor) : l.unitCostMinor ? BigInt(l.unitCostMinor) * BigInt(l.quantity) : null;
      sums.set(l.itemId, { quantity: m.quantity + l.quantity, pricedQty: m.pricedQty + (lineCost == null ? 0 : l.quantity), pricedCost: m.pricedCost + (lineCost ?? 0n) });
    }
    const merged = new Map<string, { quantity: number; cost: bigint | null }>();
    for (const [itemId, m] of sums) {
      const cost = m.pricedQty === 0 ? null : m.pricedQty === m.quantity ? m.pricedCost : (m.pricedCost * BigInt(m.quantity) + BigInt(m.pricedQty) / 2n) / BigInt(m.pricedQty);
      merged.set(itemId, { quantity: m.quantity, cost });
    }
    if (input.supplierId && !(await this.prisma.supplier.findUnique({ where: { id: input.supplierId } }))) throw notFound('Supplier');
    const reference = input.reference || 'DELIVERY';
    const notes = [input.supplier ? `From ${input.supplier}` : '', input.notes ?? ''].filter(Boolean).join(' · ') || 'Received by scanning';
    const lines = await this.prisma.$transaction(async (tx) => {
      const items = await this.lockItems(tx, [...merged.keys()]);
      const out: StockBatchResultDTO['lines'] = [];
      for (const [itemId, l] of merged) {
        const it = items.get(itemId)!;
        const r = await stockIn(tx, { itemId, quantity: l.quantity, costMinor: l.cost, supplierId: input.supplierId ?? null, reference, notes, actor });
        out.push({ itemId, name: it.name, sku: it.sku, quantity: l.quantity, before: r.before, after: r.after });
      }
      const units = out.reduce((a, x) => a + x.quantity, 0);
      await this.audit.record(
        {
          actor,
          action: 'inventory.receive',
          entityType: 'InventoryItem',
          entityId: out[0]?.itemId, // so the changes feed (needs an id) tells other computers
          summary: `Received ${units} unit${units === 1 ? '' : 's'} of ${out.length} item${out.length === 1 ? '' : 's'} (${reference}${input.supplier ? `, ${input.supplier}` : ''}): ${out.map((x) => `${x.quantity} × ${x.name}`).join(', ')}`.slice(0, 1000),
          after: { reference, supplier: input.supplier ?? null, lines: out },
        },
        tx,
      );
      return out;
    });
    return { lines };
  }

  /** Scan-to-count: a stock take of many items, each set to what was counted. */
  async countStockBatch(input: z.infer<typeof zStockCountBatchInput>, actor: AuthUser): Promise<StockBatchResultDTO> {
    const counted = new Map(input.lines.map((l) => [l.itemId, l.actualCount])); // the last count of an item wins
    const lines = await this.prisma.$transaction(async (tx) => {
      const items = await this.lockItems(tx, [...counted.keys()]);
      const now = new Date();
      const out: StockBatchResultDTO['lines'] = [];
      for (const [itemId, actual] of counted) {
        const it = items.get(itemId)!;
        const diff = actual - it.onHand;
        await tx.inventoryItem.update({ where: { id: itemId }, data: { onHand: actual, lastCountedAt: now } });
        if (diff !== 0) {
          await tx.stockMovement.create({
            data: {
              itemId, type: 'ADJUSTMENT', quantity: Math.abs(diff), balanceAfter: actual, department: it.department,
              reason: 'COUNT', expectedQty: actual - diff,
              reference: 'STOCK_COUNT',
              notes: input.notes || (diff > 0 ? `Stock count surplus (+${diff})` : `Stock count deficit (${diff})`),
              recordedById: actor.id, recordedByName: actor.name,
            },
          });
        }
        out.push({ itemId, name: it.name, sku: it.sku, quantity: diff, before: it.onHand, after: actual });
      }
      const changed = out.filter((x) => x.quantity !== 0);
      await this.audit.record(
        {
          actor,
          action: 'inventory.count',
          entityType: 'InventoryItem',
          entityId: out[0]?.itemId, // so the changes feed (needs an id) tells other computers
          summary: `Stock count of ${out.length} item${out.length === 1 ? '' : 's'}: ${changed.length ? changed.map((x) => `${x.name} ${x.before} → ${x.after}`).join(', ') : 'everything matched'}`.slice(0, 1000),
          after: { lines: out },
        },
        tx,
      );
      return out;
    });
    return { lines };
  }

  /* ───────────────────────── 5. Requisitions, Internal Comms & Devices ───────────────────────── */

  async requisitions(q?: Record<string, string>, actor?: AuthUser): Promise<RequisitionDTO[]> {
    const where: any = {};
    if (q?.department && q.department !== 'ALL') {
      where.department = q.department;
    }
    if (q?.status && q.status !== 'ALL') {
      where.status = q.status;
    }
    if (q?.priority && q.priority !== 'ALL') {
      where.priority = q.priority;
    }
    if (q?.mine === '1' && actor) {
      where.requestedById = actor.id;
    }
    if (q?.q) {
      const term = q.q.trim();
      where.OR = [
        { number: { contains: term, mode: 'insensitive' } },
        { title: { contains: term, mode: 'insensitive' } },
        { requestedByName: { contains: term, mode: 'insensitive' } },
        { notes: { contains: term, mode: 'insensitive' } },
        { items: { some: { itemName: { contains: term, mode: 'insensitive' } } } },
      ];
    }
    const rows = await this.prisma.requisition.findMany({
      where,
      include: { items: true, supplier: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => this.mapRequisition(r));
  }

  async getRequisition(id: string): Promise<RequisitionDTO> {
    const req = await this.prisma.requisition.findUnique({
      where: { id },
      include: { items: true, supplier: { select: { name: true } } },
    });
    if (!req) throw notFound('Requisition');
    return this.mapRequisition(req);
  }

  private mapRequisition(r: any): RequisitionDTO {
    return {
      id: r.id,
      number: r.number,
      department: r.department,
      title: r.title,
      priority: r.priority,
      status: r.status,
      currency: r.currency as CurrencyCode,
      totalEstimatedMinor: r.totalEstimatedMinor.toString(),
      notes: r.notes,
      rejectionReason: r.rejectionReason,
      requestedById: r.requestedById,
      requestedByName: r.requestedByName,
      managerApprovedBy: r.managerApprovedBy,
      managerApprovedAt: r.managerApprovedAt?.toISOString() ?? null,
      directorApprovedBy: r.directorApprovedBy,
      directorApprovedAt: r.directorApprovedAt?.toISOString() ?? null,
      disbursedBy: r.disbursedBy,
      disbursedAt: r.disbursedAt?.toISOString() ?? null,
      purchasedBy: r.purchasedBy ?? null,
      purchasedAt: r.purchasedAt?.toISOString() ?? null,
      receivedBy: r.receivedBy ?? null,
      receivedAt: r.receivedAt?.toISOString() ?? null,
      totalActualMinor: r.totalActualMinor?.toString() ?? null,
      supplierId: r.supplierId ?? null,
      supplierName: r.supplier?.name ?? null,
      receiptMediaId: r.receiptMediaId ?? null,
      expenseId: r.expenseId ?? null,
      items: r.items.map((i: any) => ({
        id: i.id,
        inventoryItemId: i.inventoryItemId,
        itemName: i.itemName,
        unit: i.unit,
        quantityRequested: i.quantityRequested,
        quantityApproved: i.quantityApproved,
        estimatedUnitMinor: i.estimatedUnitMinor.toString(),
        totalEstimatedMinor: i.totalEstimatedMinor.toString(),
        actualUnitMinor: i.actualUnitMinor?.toString() ?? null,
        actualTotalMinor: i.actualTotalMinor?.toString() ?? null,
        quantityReceived: i.quantityReceived ?? null,
      })),
      createdAt: r.createdAt.toISOString(),
    };
  }

  async createRequisition(input: z.infer<typeof zCreateRequisitionInput>, actor: AuthUser): Promise<RequisitionDTO> {
    const number = await this.nextSeq('REQ');
    let totalEst = 0n;
    const items = input.items.map((i) => {
      const unitMinor = BigInt(i.estimatedUnitMinor || '0');
      const lineTotal = unitMinor * BigInt(i.quantityRequested);
      totalEst += lineTotal;
      return {
        inventoryItemId: i.inventoryItemId ?? null,
        itemName: i.itemName,
        unit: i.unit,
        quantityRequested: i.quantityRequested,
        quantityApproved: i.quantityRequested,
        estimatedUnitMinor: unitMinor,
        totalEstimatedMinor: lineTotal,
      };
    });

    const created = await this.prisma.requisition.create({
      data: {
        number,
        department: input.department as any,
        title: input.title,
        priority: input.priority,
        status: 'PENDING',
        currency: 'UGX',
        totalEstimatedMinor: totalEst,
        notes: input.notes ?? null,
        requestedById: actor.id,
        requestedByName: actor.name,
        items: { create: items },
      },
      include: { items: true, supplier: { select: { name: true } } },
    });

    await this.audit.record({
      actor,
      action: 'requisition.create',
      entityType: 'Requisition',
      entityId: created.id,
      summary: `Submitted requisition ${created.number} (${created.department}: ${created.title})`,
    });

    // Notify managers & directors via email if urgent or high priority
    if (input.priority === 'URGENT') {
      try {
        const managers = await this.prisma.user.findMany({
          where: { role: { in: ['OWNER', 'MANAGER'] }, status: 'ACTIVE' },
          select: { email: true, name: true },
        });
        const estUgx = Number(totalEst).toLocaleString('en-UG');
        for (const m of managers) {
          if (m.email) {
            await this.notifications.email({
              to: m.email,
              subject: `[URGENT REQUISITION] ${created.number} · ${created.department}: ${created.title}`,
              heading: `Urgent Requisition: ${created.number}`,
              paragraphs: [
                `${actor.name} submitted an urgent requisition for ${created.department}.`,
                `Title: ${created.title}`,
                `Items: ${items.map((it) => `${it.quantityRequested} ${it.unit} ${it.itemName}`).join(', ')}`,
              ],
              facts: [
                ['Department', created.department],
                ['Requested By', actor.name],
                ['Estimated Total', `UGX ${estUgx}`],
              ],
              action: { label: 'Review Requisition', url: `${process.env.ADMIN_URL || 'https://reberonhotel.com:8443'}/requisitions` },
            }).catch(() => {});
          }
        }
      } catch (err) {
        // Notification logging should not block requisition creation
      }
    }

    return this.mapRequisition(created);
  }

  async reviewRequisition(id: string, input: z.infer<typeof zReviewRequisitionInput>, actor: AuthUser): Promise<RequisitionDTO> {
    const req = await this.prisma.requisition.findUnique({ where: { id }, include: { items: true } });
    if (!req) throw notFound('Requisition');

    const now = new Date();
    let data: Record<string, unknown> = {};

    if (input.action === 'CANCEL') {
      const isOwner = req.requestedById === actor.id;
      const canApprove = has(actor, 'requisitions:approve');
      if (!isOwner && !canApprove) {
        throw forbidden('You can only cancel your own pending requisition');
      }
      if (req.status !== 'PENDING') {
        throw badRequest('Only pending requisitions can be cancelled');
      }
      data = {
        status: 'REJECTED',
        rejectionReason: input.rejectionReason || 'Cancelled by requester',
      };
    } else {
      if (!has(actor, 'requisitions:approve')) {
        throw forbidden('Manager approval permission required');
      }

      if (input.action === 'MANAGER_APPROVE') {
        data = {
          status: 'MANAGER_APPROVED',
          managerApprovedById: actor.id,
          managerApprovedBy: actor.name,
          managerApprovedAt: now,
        };
      } else if (input.action === 'DIRECTOR_APPROVE') {
        data = {
          status: 'DIRECTOR_APPROVED',
          directorApprovedById: actor.id,
          directorApprovedBy: actor.name,
          directorApprovedAt: now,
        };
      } else if (input.action === 'DISBURSE') {
        data = {
          status: 'DISBURSED',
          disbursedById: actor.id,
          disbursedBy: actor.name,
          disbursedAt: now,
        };
        if (req.status !== 'DIRECTOR_APPROVED' && req.status !== 'PURCHASED' && req.status !== 'RECEIVED') throw badRequest('Only an approved requisition can be completed');
        // Linked stock arrives (unless it was already received line by line), valued at what was paid — or the estimate.
        if (req.status !== 'RECEIVED') {
          await this.prisma.$transaction(async (tx) => {
            for (const item of req.items) {
              if (!item.inventoryItemId) continue;
              const qty = item.quantityApproved ?? item.quantityRequested;
              if (qty <= 0) continue;
              await stockIn(tx, {
                itemId: item.inventoryItemId,
                quantity: qty,
                costMinor: item.actualTotalMinor ?? item.estimatedUnitMinor * BigInt(qty),
                supplierId: item.supplierId ?? req.supplierId,
                requisitionId: req.id,
                reference: req.number,
                notes: `Requisition ${req.number} disbursed`,
                actor,
              });
            }
          });
        }
      } else if (input.action === 'REJECT') {
        data = {
          status: 'REJECTED',
          rejectionReason: input.rejectionReason || 'Declined by management',
        };
      }
    }

    // Apply approved quantities if provided
    if (input.approvedQuantities && Object.keys(input.approvedQuantities).length > 0) {
      for (const [itemId, qty] of Object.entries(input.approvedQuantities)) {
        await this.prisma.requisitionItem.updateMany({
          where: { id: itemId, requisitionId: id },
          data: { quantityApproved: qty },
        });
      }
    }

    const updated = await this.prisma.requisition.update({
      where: { id },
      data,
      include: { items: true, supplier: { select: { name: true } } },
    });

    await this.audit.record({
      actor,
      action: `requisition.${input.action.toLowerCase()}`,
      entityType: 'Requisition',
      entityId: id,
      summary: `Requisition ${req.number} → ${updated.status}`,
    });

    // Notify requester if email is known
    if (req.requestedById && ['MANAGER_APPROVED', 'DIRECTOR_APPROVED', 'DISBURSED', 'REJECTED'].includes(updated.status)) {
      try {
        const requester = await this.prisma.user.findUnique({ where: { id: req.requestedById } });
        if (requester?.email) {
          const statusLabel = updated.status.replace(/_/g, ' ');
          await this.notifications.email({
            to: requester.email,
            subject: `Requisition ${req.number} is now ${statusLabel}`,
            heading: `Requisition Update: ${req.number}`,
            paragraphs: [
              `Hello ${requester.name},`,
              `Your requisition ${req.number} (${req.title}) for department ${req.department} has been updated to ${statusLabel}.`,
              ...(updated.rejectionReason ? [`Reason: ${updated.rejectionReason}`] : []),
              `Reviewed by ${actor.name} on ${now.toLocaleDateString('en-GB')}.`,
            ],
            facts: [
              ['Requisition #', req.number],
              ['Status', statusLabel],
              ['Department', req.department],
            ],
            action: { label: 'View Requisition', url: `${process.env.ADMIN_URL || 'https://reberonhotel.com:8443'}/requisitions` },
          }).catch(() => {});
        }
      } catch (err) {}
    }

    return this.mapRequisition(updated);
  }

  async deleteRequisition(id: string, actor: AuthUser): Promise<{ ok: boolean }> {
    if (!has(actor, 'records:delete')) throw forbidden('You are not allowed to delete requisitions');
    const req = await this.prisma.requisition.findUnique({ where: { id } });
    if (!req) throw notFound('Requisition');

    await this.prisma.requisitionItem.deleteMany({ where: { requisitionId: id } });
    await this.prisma.requisition.delete({ where: { id } });

    await this.audit.record({
      actor,
      action: 'requisition.delete',
      entityType: 'Requisition',
      entityId: id,
      summary: `Permanently deleted requisition ${req.number} (${req.title})`,
    });

    return { ok: true };
  }

  async renderRequisitionPrintHtml(id: string, paper: 'A4' | '80MM', autoprint: boolean) {
    const req = await this.prisma.requisition.findUnique({ where: { id }, include: { items: true } });
    if (!req) throw notFound('Requisition');
    const hotel = await loadHotel(this.prisma);
    const nonce = randomBytes(16).toString('base64');
    const narrow = paper === '80MM';
    const money = (minor: bigint | string, curr: string) => `${curr} ${Number(minor).toLocaleString('en-UG')}`;
    const when = (d: Date | null | undefined) =>
      d ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Kampala' }).format(d) : '';
    const dept = req.department.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
    const status = req.status.replace(/_/g, ' ');
    const tone = req.status === 'DISBURSED' ? 'ok' : req.status === 'REJECTED' ? 'bad' : 'warn';
    const steps = [
      { label: 'Requested', who: req.requestedByName, at: req.createdAt },
      { label: 'Manager approved', who: req.managerApprovedBy, at: req.managerApprovedAt },
      { label: 'Director authorised', who: req.directorApprovedBy, at: req.directorApprovedAt },
      { label: 'Issued from stores', who: req.disbursedBy, at: req.disbursedAt },
    ];

    const rows = req.items
      .map((it, i) => {
        const appr = it.quantityApproved ?? it.quantityRequested;
        return narrow
          ? `<tr><td class="q">${it.quantityRequested} ${esc(it.unit)}</td><td><b>${esc(it.itemName)}</b><div class="sub">Approved ${appr} · @ ${money(it.estimatedUnitMinor, req.currency)}</div></td><td class="n">${money(it.totalEstimatedMinor, req.currency)}</td></tr>`
          : `<tr><td class="c">${i + 1}</td><td><b>${esc(it.itemName)}</b></td><td class="c">${esc(it.unit)}</td><td class="c">${it.quantityRequested}</td><td class="c ok">${appr}</td><td class="n">${money(it.estimatedUnitMinor, req.currency)}</td><td class="n"><b>${money(it.totalEstimatedMinor, req.currency)}</b></td></tr>`;
      })
      .join('');

    const facts = [
      ['Department', dept],
      ['Raised', when(req.createdAt)],
      ['Requested by', req.requestedByName],
      ['Priority', req.priority],
    ];

    const body = `
      ${letterhead(hotel, { title: 'Store Requisition Voucher', number: req.number, date: when(req.createdAt), badge: status, badgeTone: tone, narrow })}
      <section class="facts">${facts.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</section>
      ${req.notes ? `<p class="purpose"><span>Purpose</span>${esc(req.notes)}</p>` : ''}
      ${req.rejectionReason ? `<p class="purpose bad"><span>Rejected</span>${esc(req.rejectionReason)}</p>` : ''}
      <table class="items">
        ${narrow ? '' : '<thead><tr><th class="c">#</th><th>Item</th><th class="c">Unit</th><th class="c">Requested</th><th class="c">Approved</th><th class="n">Unit price</th><th class="n">Total</th></tr></thead>'}
        <tbody>${rows}</tbody>
      </table>
      <div class="grand"><span>Estimated total</span><b>${money(req.totalEstimatedMinor, req.currency)}</b></div>
      <section class="trail">
        ${steps
          .map(
            (st) => `<div class="step ${st.who ? 'done' : ''}">
              <span class="lbl">${esc(st.label)}</span>
              <b>${st.who ? esc(st.who) : '—'}</b>
              <span class="at">${st.who ? esc(when(st.at)) : 'Pending'}</span>
              <span class="sig">Signature</span>
            </div>`,
          )
          .join('')}
      </section>
      <p class="recv">Received by (name &amp; signature): <span></span></p>
      ${docFooter(hotel, ['Internal store document — not a tax invoice.'], { internal: true })}`;

    const css = narrow
      ? `.facts { margin: 2.5mm 0; display: grid; gap: .8mm; } .facts div { display: flex; justify-content: space-between; gap: 3mm; } .facts span { color: #444; }
         .purpose { margin: 2mm 0; padding: 1.5mm 2mm; border: 1px dashed #000; } .purpose span { display: block; font-weight: 800; font-size: 9.5px; letter-spacing: .1em; text-transform: uppercase; }
         table.items { width: 100%; border-collapse: collapse; margin-top: 2mm; } .items td { padding: 1.3mm 0; border-bottom: 1px dotted #555; vertical-align: top; } .items .q { width: 17mm; font-weight: 800; } .items .n { text-align: right; white-space: nowrap; font-weight: 700; } .sub { font-size: 9.5px; color: #333; }
         .grand { display: flex; justify-content: space-between; margin-top: 2mm; padding-top: 1.5mm; border-top: 1.5px dashed #000; font-size: 13px; font-weight: 800; }
         .trail { margin-top: 3mm; display: grid; gap: 1.5mm; } .step { display: grid; grid-template-columns: 1fr auto; font-size: 10.5px; border-bottom: 1px dotted #888; padding-bottom: 1mm; } .step .lbl { color: #444; } .step .at { grid-column: 1 / -1; font-size: 9.5px; color: #555; } .step .sig { display: none; }
         .recv { margin-top: 4mm; font-size: 10.5px; } .recv span { display: block; border-bottom: 1px solid #000; height: 7mm; }`
      : `.facts { margin: 6mm 0 4mm; display: grid; grid-template-columns: repeat(4, 1fr); gap: 3mm; padding: 3.5mm 4mm; background: ${BRAND.mist}; border-radius: 6px; }
         .facts div span { display: block; font-size: 10px; letter-spacing: .12em; text-transform: uppercase; color: ${BRAND.muted}; font-weight: 700; } .facts b { font-size: 13px; }
         .purpose { margin: 0 0 4mm; padding: 3mm 4mm; border-left: 3px solid ${BRAND.copper}; background: #FFF8F1; } .purpose.bad { border-color: #b91c1c; background: #FEF2F2; }
         .purpose span { display: block; font-size: 10px; letter-spacing: .12em; text-transform: uppercase; font-weight: 800; color: ${BRAND.copper}; }
         table.items { width: 100%; border-collapse: collapse; } .items th { background: ${BRAND.navy}; color: #fff; text-align: left; font-size: 10px; letter-spacing: .1em; text-transform: uppercase; padding: 2.2mm 2.5mm; }
         .items td { padding: 2.2mm 2.5mm; border-bottom: 1px solid ${BRAND.line}; } .items tbody tr:nth-child(even) td { background: #FAFBFC; }
         .items .c { text-align: center; } .items .n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; } .items .ok { color: #15803d; font-weight: 700; }
         .grand { display: flex; justify-content: flex-end; gap: 8mm; align-items: baseline; margin-top: 3mm; padding: 3mm 2.5mm; border-top: 2px solid ${BRAND.navy}; font-size: 14px; } .grand b { font-size: 18px; }
         .trail { margin-top: 9mm; display: grid; grid-template-columns: repeat(4, 1fr); gap: 3mm; }
         .step { display: flex; flex-direction: column; gap: .6mm; padding: 3mm; border: 1px solid ${BRAND.line}; border-radius: 6px; min-height: 30mm; }
         .step.done { border-color: ${BRAND.navy}; } .step .lbl { font-size: 10px; letter-spacing: .1em; text-transform: uppercase; color: ${BRAND.copper}; font-weight: 800; }
         .step .at { font-size: 11px; color: ${BRAND.muted}; } .step .sig { margin-top: auto; padding-top: 1.5mm; border-top: 1px solid #9CA3AF; font-size: 10px; color: ${BRAND.muted}; }
         .recv { margin-top: 7mm; display: flex; gap: 3mm; align-items: flex-end; } .recv span { flex: 1; border-bottom: 1px solid ${BRAND.navy}; height: 6mm; }`;

    return { html: docShell({ title: `${req.number} · Store Requisition`, nonce, narrow, thermal: narrow, body, css, autoprint }), nonce };
  }

  async announcements(): Promise<StaffAnnouncementDTO[]> {
    const rows = await this.prisma.staffAnnouncement.findMany({
      orderBy: [{ isPinned: 'desc' }, { createdAt: 'desc' }],
      take: 50,
    });
    return rows.map((a) => ({
      id: a.id,
      department: a.department,
      title: a.title,
      body: a.body,
      priority: a.priority,
      authorId: a.authorId,
      authorName: a.authorName,
      authorRole: a.authorRole,
      isPinned: a.isPinned,
      createdAt: a.createdAt.toISOString(),
    }));
  }

  async createAnnouncement(input: z.infer<typeof zCreateAnnouncementInput>, actor: AuthUser): Promise<StaffAnnouncementDTO> {
    const a = await this.prisma.staffAnnouncement.create({
      data: {
        department: (input.department as any) ?? null,
        title: input.title,
        body: input.body,
        priority: input.priority,
        authorId: actor.id,
        authorName: actor.name,
        authorRole: actor.role,
        isPinned: input.isPinned,
      },
    });
    return {
      id: a.id,
      department: a.department,
      title: a.title,
      body: a.body,
      priority: a.priority,
      authorId: a.authorId,
      authorName: a.authorName,
      authorRole: a.authorRole,
      isPinned: a.isPinned,
      createdAt: a.createdAt.toISOString(),
    };
  }

  /** Delete a shift note: its author, or anyone allowed to delete records. */
  async deleteAnnouncement(id: string, actor: AuthUser): Promise<{ ok: boolean }> {
    const a = await this.prisma.staffAnnouncement.findUnique({ where: { id } });
    if (!a) throw notFound('Shift note');
    if (a.authorId !== actor.id && !has(actor, 'records:delete')) throw forbidden('Only its author or a manager can delete this note');
    await this.prisma.staffAnnouncement.delete({ where: { id } });
    await this.audit.record({ actor, action: 'announcement.delete', entityType: 'StaffAnnouncement', entityId: id, summary: `Deleted the shift note "${a.title}" by ${a.authorName}`, before: { title: a.title, body: a.body, department: a.department, priority: a.priority, authorName: a.authorName, createdAt: a.createdAt.toISOString() } });
    return { ok: true };
  }

  async pinAnnouncement(id: string, pinned: boolean, actor: AuthUser): Promise<{ ok: boolean }> {
    const a = await this.prisma.staffAnnouncement.findUnique({ where: { id } });
    if (!a) throw notFound('Shift note');
    if (a.authorId !== actor.id && !has(actor, 'records:delete')) throw forbidden('Only its author or a manager can pin this note');
    await this.prisma.staffAnnouncement.update({ where: { id }, data: { isPinned: pinned } });
    await this.audit.record({ actor, action: pinned ? 'announcement.pin' : 'announcement.unpin', entityType: 'StaffAnnouncement', entityId: id, summary: `${pinned ? 'Pinned' : 'Unpinned'} the shift note "${a.title}"` });
    return { ok: true };
  }

  async devices(): Promise<TerminalDeviceDTO[]> {
    const rows = await this.prisma.terminalDevice.findMany({ orderBy: { code: 'asc' } });
    return rows.map((d) => ({
      id: d.id,
      code: d.code,
      name: d.name,
      department: d.department,
      kind: d.kind,
      paperSize: d.paperSize,
      ipOrPort: d.ipOrPort,
      status: d.status,
      lastSeenAt: d.lastSeenAt.toISOString(),
    }));
  }

  /* ───── Expenses, Categories & Suppliers ───── */

  private async ensureDefaultExpenseCategories(): Promise<void> {
    const count = await this.prisma.expenseCategoryItem.count();
    if (count > 0) return;

    const defaults: { code: string; name: string; costType: ExpenseCostType; defaultDepartment: string; description: string; sortOrder: number }[] = [
      { code: 'COGS_FOOD', name: 'Kitchen Food Supplies & Produce', costType: 'COGS', defaultDepartment: 'KITCHEN', description: 'Fresh produce, meat, poultry, dry goods, cooking oil, and kitchen ingredients.', sortOrder: 1 },
      { code: 'COGS_BEVERAGE', name: 'Bar Beverage Stock & Bottles', costType: 'COGS', defaultDepartment: 'BAR', description: 'Soft drinks, beers, wines, spirits, coffee beans, and bar garnishes.', sortOrder: 2 },
      { code: 'UTILITIES_ELECTRICITY', name: 'Electricity Bills (Umeme / UEDCL)', costType: 'OPEX', defaultDepartment: 'ENERGY_UTILITIES', description: 'Grid power tokens, meter charges, and electricity bills.', sortOrder: 3 },
      { code: 'UTILITIES_DIESEL_FUEL', name: 'Diesel & Fuel (Generator & Vehicles)', costType: 'OPEX', defaultDepartment: 'ENERGY_UTILITIES', description: 'Backup generator diesel, hotel vehicle fuel, and lubricants.', sortOrder: 4 },
      { code: 'UTILITIES_WATER_GAS', name: 'Water & Cooking Gas (NWSC & LPG)', costType: 'OPEX', defaultDepartment: 'ENERGY_UTILITIES', description: 'National Water bills, bulk water delivery, and kitchen LPG gas cylinders.', sortOrder: 5 },
      { code: 'MAINTENANCE_REPAIRS', name: 'Property Repairs & Maintenance', costType: 'OPEX', defaultDepartment: 'MAINTENANCE', description: 'Plumbing, electrical, carpentry, painting, spare parts, and grounds upkeep.', sortOrder: 6 },
      { code: 'HOUSEKEEPING_AMENITIES', name: 'Linen, Laundry & Guest Amenities', costType: 'OPEX', defaultDepartment: 'HOUSEKEEPING', description: 'Detergents, soaps, guest toiletries, cleaning chemicals, and room supplies.', sortOrder: 7 },
      { code: 'STAFF_PAYROLL_WELFARE', name: 'Staff Payroll, Wages & Welfare', costType: 'OPEX', defaultDepartment: 'ADMIN_GENERAL', description: 'Salaries, casual wages, staff meals, uniforms, medical, and NSSF.', sortOrder: 8 },
      { code: 'MARKETING_COMMISSIONS', name: 'Marketing, Advertising & OTA Commissions', costType: 'OPEX', defaultDepartment: 'FRONT_DESK', description: 'Digital ads, signage, photography, partner commissions, and promotions.', sortOrder: 9 },
      { code: 'ADMIN_GENERAL', name: 'General Administration, Internet & Licensing', costType: 'OPEX', defaultDepartment: 'ADMIN_GENERAL', description: 'Internet links, stationery, municipal permits, bank charges, and software.', sortOrder: 10 },
    ];

    for (const c of defaults) {
      await this.prisma.expenseCategoryItem.upsert({
        where: { code: c.code },
        update: {},
        create: {
          code: c.code,
          name: c.name,
          slug: c.code.toLowerCase().replace(/_/g, '-'),
          costType: c.costType,
          defaultDepartment: c.defaultDepartment,
          description: c.description,
          monthlyBudgetMinor: 0n,
          currency: 'UGX',
          isActive: true,
          sortOrder: c.sortOrder,
          isSeed: true,
        },
      });
    }
  }

  private async nextExpenseNumber(year: number): Promise<string> {
    const prefix = `EXP-${year}-`;
    const latest = await this.prisma.expense.findFirst({
      where: { number: { startsWith: prefix } },
      orderBy: { number: 'desc' },
      select: { number: true },
    });
    const lastSeq = latest ? Number.parseInt(latest.number.slice(prefix.length), 10) || 0 : 0;
    return `${prefix}${String(lastSeq + 1).padStart(4, '0')}`;
  }

  async expenses(filters: {
    from?: string;
    to?: string;
    department?: string;
    category?: string;
    supplierId?: string;
    paymentStatus?: string;
  } = {}): Promise<ExpenseDTO[]> {
    await Promise.all([this.ensureDefaultExpenseCategories(), this.ensureDefaultDepartments()]);
    const where: Prisma.ExpenseWhereInput = {};
    if (filters.from || filters.to) {
      where.date = {};
      if (filters.from) where.date.gte = new Date(`${filters.from}T00:00:00.000Z`);
      if (filters.to) where.date.lt = new Date(new Date(`${filters.to}T00:00:00.000Z`).getTime() + 86_400_000);
    }
    if (filters.department) where.department = filters.department;
    if (filters.category) where.category = filters.category;
    if (filters.supplierId) where.supplierId = filters.supplierId;
    if (filters.paymentStatus) where.paymentStatus = filters.paymentStatus;

    const [rows, cats, depts] = await Promise.all([
      this.prisma.expense.findMany({
        where,
        include: { supplier: { select: { id: true, name: true } } },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        take: 500,
      }),
      this.prisma.expenseCategoryItem.findMany({ select: { code: true, name: true, costType: true } }),
      this.prisma.hotelDepartment.findMany({ select: { code: true, name: true } }),
    ]);

    const catMap = new Map(cats.map((c) => [c.code, c]));
    const deptMap = new Map(depts.map((d) => [d.code, d.name]));

    return rows.map((e) => {
      const cat = catMap.get(e.category);
      const costType: ExpenseCostType = cat?.costType === 'COGS' || e.category.startsWith('COGS_') ? 'COGS' : 'OPEX';
      return {
        id: e.id,
        number: e.number,
        date: e.date.toISOString().slice(0, 10),
        department: e.department,
        departmentName: deptMap.get(e.department) ?? e.department,
        category: e.category,
        categoryName: cat?.name ?? e.category,
        costType,
        title: e.title,
        description: e.description,
        vendor: e.supplier?.name ?? e.vendor,
        supplierId: e.supplierId,
        supplierName: e.supplier?.name ?? null,
        amountMinor: e.amountMinor.toString(),
        currency: e.currency as 'UGX' | 'USD',
        paymentMethod: e.paymentMethod,
        paymentStatus: (e.paymentStatus === 'UNPAID' ? 'UNPAID' : 'PAID') as ExpensePaymentStatus,
        dueDate: e.dueDate ? e.dueDate.toISOString().slice(0, 10) : null,
        paidAt: e.paidAt ? e.paidAt.toISOString() : null,
        referenceNumber: e.referenceNumber,
        receiptUrl: e.receiptUrl,
        recordedByName: e.recordedByName,
        status: e.status,
        createdAt: e.createdAt.toISOString(),
      };
    });
  }

  async createExpense(
    input: z.infer<typeof zCreateExpenseInput>,
    actor: AuthUser,
  ): Promise<ExpenseDTO> {
    await this.ensureDefaultExpenseCategories();
    const dateObj = input.date ? new Date(`${input.date}T12:00:00.000Z`) : new Date();
    const num = await this.nextExpenseNumber(dateObj.getUTCFullYear());

    let vendorName = input.vendor?.trim() || null;
    let supplierId = input.supplierId || null;
    if (supplierId) {
      const sup = await this.prisma.supplier.findUnique({ where: { id: supplierId } });
      if (!sup) throw notFound('Supplier');
      if (!vendorName) vendorName = sup.name;
    }

    const paymentStatus = input.paymentStatus === 'UNPAID' ? 'UNPAID' : 'PAID';
    const dueDate = input.dueDate ? new Date(`${input.dueDate}T00:00:00.000Z`) : null;

    const exp = await this.prisma.expense.create({
      data: {
        number: num,
        date: dateObj,
        department: input.department.trim().toUpperCase(),
        category: input.category.trim().toUpperCase(),
        title: input.title.trim(),
        description: input.description?.trim() || null,
        vendor: vendorName,
        supplierId,
        amountMinor: BigInt(input.amountMinor),
        currency: input.currency,
        paymentMethod: input.paymentMethod,
        paymentStatus,
        dueDate,
        paidAt: paymentStatus === 'PAID' ? dateObj : null,
        referenceNumber: input.referenceNumber?.trim() || null,
        receiptUrl: input.receiptUrl?.trim() || null,
        recordedById: actor.id,
        recordedByName: actor.name,
      },
      include: { supplier: { select: { id: true, name: true } } },
    });

    await this.audit.record({
      actor,
      action: 'expense.create',
      entityType: 'Expense',
      entityId: exp.id,
      summary: `Recorded expense ${exp.number} · ${exp.title} (${exp.amountMinor.toString()} ${exp.currency}, ${exp.paymentStatus})`,
    });

    const [cat, dept] = await Promise.all([
      this.prisma.expenseCategoryItem.findUnique({ where: { code: exp.category } }),
      this.prisma.hotelDepartment.findUnique({ where: { code: exp.department } }),
    ]);

    return {
      id: exp.id,
      number: exp.number,
      date: exp.date.toISOString().slice(0, 10),
      department: exp.department,
      departmentName: dept?.name ?? exp.department,
      category: exp.category,
      categoryName: cat?.name ?? exp.category,
      costType: cat?.costType === 'COGS' || exp.category.startsWith('COGS_') ? 'COGS' : 'OPEX',
      title: exp.title,
      description: exp.description,
      vendor: exp.supplier?.name ?? exp.vendor,
      supplierId: exp.supplierId,
      supplierName: exp.supplier?.name ?? null,
      amountMinor: exp.amountMinor.toString(),
      currency: exp.currency as 'UGX' | 'USD',
      paymentMethod: exp.paymentMethod,
      paymentStatus: exp.paymentStatus as ExpensePaymentStatus,
      dueDate: exp.dueDate ? exp.dueDate.toISOString().slice(0, 10) : null,
      paidAt: exp.paidAt ? exp.paidAt.toISOString() : null,
      referenceNumber: exp.referenceNumber,
      receiptUrl: exp.receiptUrl,
      recordedByName: exp.recordedByName,
      status: exp.status,
      createdAt: exp.createdAt.toISOString(),
    };
  }

  async updateExpense(
    id: string,
    input: z.infer<typeof zUpdateExpenseInput>,
    actor: AuthUser,
  ): Promise<ExpenseDTO> {
    const existing = await this.prisma.expense.findUnique({ where: { id } });
    if (!existing) throw notFound('Expense');

    let supplierId: string | null | undefined = input.supplierId;
    let vendorName: string | null | undefined = input.vendor !== undefined ? (input.vendor?.trim() || null) : undefined;
    if (supplierId) {
      const sup = await this.prisma.supplier.findUnique({ where: { id: supplierId } });
      if (!sup) throw notFound('Supplier');
      if (!vendorName) vendorName = sup.name;
    }

    let paidAtUpdate: Date | null | undefined;
    if (input.paymentStatus !== undefined) {
      if (input.paymentStatus === 'PAID' && existing.paymentStatus !== 'PAID') {
        paidAtUpdate = new Date();
      } else if (input.paymentStatus === 'UNPAID') {
        paidAtUpdate = null;
      }
    }

    const exp = await this.prisma.expense.update({
      where: { id },
      data: {
        ...(input.date !== undefined ? { date: new Date(`${input.date}T12:00:00.000Z`) } : {}),
        ...(input.department !== undefined ? { department: input.department.trim().toUpperCase() } : {}),
        ...(input.category !== undefined ? { category: input.category.trim().toUpperCase() } : {}),
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        ...(input.description !== undefined ? { description: input.description?.trim() || null } : {}),
        ...(supplierId !== undefined ? { supplierId } : {}),
        ...(vendorName !== undefined ? { vendor: vendorName } : {}),
        ...(input.amountMinor !== undefined ? { amountMinor: BigInt(input.amountMinor) } : {}),
        ...(input.currency !== undefined ? { currency: input.currency } : {}),
        ...(input.paymentMethod !== undefined ? { paymentMethod: input.paymentMethod } : {}),
        ...(input.paymentStatus !== undefined ? { paymentStatus: input.paymentStatus } : {}),
        ...(paidAtUpdate !== undefined ? { paidAt: paidAtUpdate } : {}),
        ...(input.dueDate !== undefined ? { dueDate: input.dueDate ? new Date(`${input.dueDate}T00:00:00.000Z`) : null } : {}),
        ...(input.referenceNumber !== undefined ? { referenceNumber: input.referenceNumber?.trim() || null } : {}),
        ...(input.receiptUrl !== undefined ? { receiptUrl: input.receiptUrl?.trim() || null } : {}),
      },
      include: { supplier: { select: { id: true, name: true } } },
    });

    await this.audit.record({
      actor,
      action: 'expense.update',
      entityType: 'Expense',
      entityId: exp.id,
      summary: `Updated expense ${exp.number} · ${exp.title} (${exp.amountMinor.toString()} ${exp.currency}, ${exp.paymentStatus})`,
    });

    const [cat, dept] = await Promise.all([
      this.prisma.expenseCategoryItem.findUnique({ where: { code: exp.category } }),
      this.prisma.hotelDepartment.findUnique({ where: { code: exp.department } }),
    ]);

    return {
      id: exp.id,
      number: exp.number,
      date: exp.date.toISOString().slice(0, 10),
      department: exp.department,
      departmentName: dept?.name ?? exp.department,
      category: exp.category,
      categoryName: cat?.name ?? exp.category,
      costType: cat?.costType === 'COGS' || exp.category.startsWith('COGS_') ? 'COGS' : 'OPEX',
      title: exp.title,
      description: exp.description,
      vendor: exp.supplier?.name ?? exp.vendor,
      supplierId: exp.supplierId,
      supplierName: exp.supplier?.name ?? null,
      amountMinor: exp.amountMinor.toString(),
      currency: exp.currency as 'UGX' | 'USD',
      paymentMethod: exp.paymentMethod,
      paymentStatus: exp.paymentStatus as ExpensePaymentStatus,
      dueDate: exp.dueDate ? exp.dueDate.toISOString().slice(0, 10) : null,
      paidAt: exp.paidAt ? exp.paidAt.toISOString() : null,
      referenceNumber: exp.referenceNumber,
      receiptUrl: exp.receiptUrl,
      recordedByName: exp.recordedByName,
      status: exp.status,
      createdAt: exp.createdAt.toISOString(),
    };
  }

  async deleteExpense(id: string, actor: AuthUser) {
    const exp = await this.prisma.expense.findUnique({ where: { id } });
    if (!exp) throw notFound('Expense');
    await this.prisma.expense.delete({ where: { id } });
    await this.audit.record({
      actor,
      action: 'expense.delete',
      entityType: 'Expense',
      entityId: id,
      summary: `Deleted expense ${exp.number} · ${exp.title}`,
    });
    return { ok: true };
  }

  /* ───── Expense Categories ───── */

  async listExpenseCategories(): Promise<ExpenseCategoryItemDTO[]> {
    await Promise.all([this.ensureDefaultExpenseCategories(), this.ensureDefaultDepartments()]);
    const today = hotelToday();
    const monthStart = new Date(`${today.slice(0, 8)}01T00:00:00.000Z`);

    const [cats, depts, expenses] = await Promise.all([
      this.prisma.expenseCategoryItem.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
      this.prisma.hotelDepartment.findMany({ select: { code: true, name: true } }),
      this.prisma.expense.findMany({ select: { category: true, amountMinor: true, currency: true, date: true } }),
    ]);

    const deptMap = new Map(depts.map((d) => [d.code, d.name]));
    const stats = new Map<string, { count: number; totalUGX: bigint; totalUSD: bigint; monthUGX: bigint; monthUSD: bigint }>();
    for (const e of expenses) {
      const s = stats.get(e.category) ?? { count: 0, totalUGX: 0n, totalUSD: 0n, monthUGX: 0n, monthUSD: 0n };
      s.count += 1;
      if (e.currency === 'USD') {
        s.totalUSD += e.amountMinor;
        if (e.date >= monthStart) s.monthUSD += e.amountMinor;
      } else {
        s.totalUGX += e.amountMinor;
        if (e.date >= monthStart) s.monthUGX += e.amountMinor;
      }
      stats.set(e.category, s);
    }

    return cats.map((c) => {
      const s = stats.get(c.code);
      return {
        id: c.id,
        code: c.code,
        name: c.name,
        slug: c.slug,
        costType: (c.costType === 'COGS' ? 'COGS' : 'OPEX') as ExpenseCostType,
        defaultDepartment: c.defaultDepartment,
        departmentName: c.defaultDepartment ? (deptMap.get(c.defaultDepartment) ?? c.defaultDepartment) : null,
        description: c.description,
        monthlyBudgetMinor: (c.monthlyBudgetMinor ?? 0n).toString(),
        currency: c.currency as 'UGX' | 'USD',
        isActive: c.isActive,
        sortOrder: c.sortOrder,
        isSeed: c.isSeed,
        expenseCount: s?.count ?? 0,
        monthSpendUGX: (s?.monthUGX ?? 0n).toString(),
        monthSpendUSD: (s?.monthUSD ?? 0n).toString(),
        totalSpendUGX: (s?.totalUGX ?? 0n).toString(),
        totalSpendUSD: (s?.totalUSD ?? 0n).toString(),
        createdAt: c.createdAt.toISOString(),
        updatedAt: c.updatedAt.toISOString(),
      };
    });
  }

  async createExpenseCategory(
    input: z.infer<typeof zCreateExpenseCategoryInput>,
    actor: AuthUser,
  ): Promise<ExpenseCategoryItemDTO> {
    await this.ensureDefaultExpenseCategories();
    const code = input.code.trim().toUpperCase().replace(/[\s-]+/g, '_');
    const existing = await this.prisma.expenseCategoryItem.findUnique({ where: { code } });
    if (existing) throw badRequest(`An expense category with code "${code}" already exists.`);

    const slugBase = code.toLowerCase().replace(/_/g, '-');
    const cat = await this.prisma.expenseCategoryItem.create({
      data: {
        code,
        name: input.name.trim(),
        slug: `${slugBase}-${randomBytes(2).toString('hex')}`,
        costType: input.costType,
        defaultDepartment: input.defaultDepartment?.trim().toUpperCase() || null,
        description: input.description?.trim() || null,
        monthlyBudgetMinor: BigInt(input.monthlyBudgetMinor || '0'),
        currency: input.currency,
        isActive: input.isActive ?? true,
        sortOrder: input.sortOrder ?? 20,
        isSeed: false,
      },
    });

    await this.audit.record({
      actor,
      action: 'expense_category.create',
      entityType: 'ExpenseCategoryItem',
      entityId: cat.id,
      summary: `Created expense category ${cat.name} (${cat.code} · ${cat.costType})`,
    });

    const dept = cat.defaultDepartment
      ? await this.prisma.hotelDepartment.findUnique({ where: { code: cat.defaultDepartment } })
      : null;

    return {
      id: cat.id,
      code: cat.code,
      name: cat.name,
      slug: cat.slug,
      costType: cat.costType as ExpenseCostType,
      defaultDepartment: cat.defaultDepartment,
      departmentName: dept?.name ?? cat.defaultDepartment,
      description: cat.description,
      monthlyBudgetMinor: (cat.monthlyBudgetMinor ?? 0n).toString(),
      currency: cat.currency as 'UGX' | 'USD',
      isActive: cat.isActive,
      sortOrder: cat.sortOrder,
      isSeed: cat.isSeed,
      expenseCount: 0,
      monthSpendUGX: '0',
      monthSpendUSD: '0',
      totalSpendUGX: '0',
      totalSpendUSD: '0',
      createdAt: cat.createdAt.toISOString(),
      updatedAt: cat.updatedAt.toISOString(),
    };
  }

  async updateExpenseCategory(
    id: string,
    input: z.infer<typeof zUpdateExpenseCategoryInput>,
    actor: AuthUser,
  ): Promise<ExpenseCategoryItemDTO> {
    const existing = await this.prisma.expenseCategoryItem.findUnique({ where: { id } });
    if (!existing) throw notFound('ExpenseCategoryItem');

    const cat = await this.prisma.expenseCategoryItem.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.costType !== undefined ? { costType: input.costType } : {}),
        ...(input.defaultDepartment !== undefined ? { defaultDepartment: input.defaultDepartment?.trim().toUpperCase() || null } : {}),
        ...(input.description !== undefined ? { description: input.description?.trim() || null } : {}),
        ...(input.monthlyBudgetMinor !== undefined ? { monthlyBudgetMinor: BigInt(input.monthlyBudgetMinor) } : {}),
        ...(input.currency !== undefined ? { currency: input.currency } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      },
    });

    await this.audit.record({
      actor,
      action: 'expense_category.update',
      entityType: 'ExpenseCategoryItem',
      entityId: cat.id,
      summary: `Updated expense category ${cat.name} (${cat.code})`,
    });

    const all = await this.listExpenseCategories();
    return all.find((x) => x.id === cat.id)!;
  }

  async deleteExpenseCategory(id: string, actor: AuthUser): Promise<{ ok: boolean; archived: boolean }> {
    const existing = await this.prisma.expenseCategoryItem.findUnique({ where: { id } });
    if (!existing) throw notFound('ExpenseCategoryItem');

    const usageCount = await this.prisma.expense.count({ where: { category: existing.code } });
    if (usageCount > 0) {
      await this.prisma.expenseCategoryItem.update({ where: { id }, data: { isActive: false } });
      await this.audit.record({
        actor,
        action: 'expense_category.archive',
        entityType: 'ExpenseCategoryItem',
        entityId: id,
        summary: `Archived expense category ${existing.name} (${usageCount} historical expenses linked)`,
      });
      return { ok: true, archived: true };
    }

    await this.prisma.expenseCategoryItem.delete({ where: { id } });
    await this.audit.record({
      actor,
      action: 'expense_category.delete',
      entityType: 'ExpenseCategoryItem',
      entityId: id,
      summary: `Deleted expense category ${existing.name} (${existing.code})`,
    });
    return { ok: true, archived: false };
  }

  /* ───── Suppliers & Vendors ───── */

  private async nextSupplierCode(): Promise<string> {
    const latest = await this.prisma.supplier.findFirst({
      where: { code: { startsWith: 'SUP-' } },
      orderBy: { code: 'desc' },
      select: { code: true },
    });
    const lastSeq = latest ? Number.parseInt(latest.code.slice(4), 10) || 0 : 0;
    return `SUP-${String(lastSeq + 1).padStart(3, '0')}`;
  }

  async listSuppliers(): Promise<SupplierDTO[]> {
    await Promise.all([this.ensureDefaultExpenseCategories(), this.ensureDefaultDepartments()]);
    const [suppliers, cats, depts, expenses] = await Promise.all([
      this.prisma.supplier.findMany({ orderBy: [{ isActive: 'desc' }, { name: 'asc' }] }),
      this.prisma.expenseCategoryItem.findMany({ select: { code: true, name: true } }),
      this.prisma.hotelDepartment.findMany({ select: { code: true, name: true } }),
      this.prisma.expense.findMany({
        where: { supplierId: { not: null } },
        select: { supplierId: true, amountMinor: true, currency: true, paymentStatus: true, date: true },
      }),
    ]);

    const catMap = new Map(cats.map((c) => [c.code, c.name]));
    const deptMap = new Map(depts.map((d) => [d.code, d.name]));
    const stats = new Map<string, { count: number; ugx: bigint; usd: bigint; unpaidUGX: bigint; unpaidUSD: bigint; lastDate: string | null }>();

    for (const e of expenses) {
      if (!e.supplierId) continue;
      const s = stats.get(e.supplierId) ?? { count: 0, ugx: 0n, usd: 0n, unpaidUGX: 0n, unpaidUSD: 0n, lastDate: null };
      s.count += 1;
      const d = e.date.toISOString().slice(0, 10);
      if (!s.lastDate || d > s.lastDate) s.lastDate = d;
      if (e.currency === 'USD') {
        s.usd += e.amountMinor;
        if (e.paymentStatus === 'UNPAID') s.unpaidUSD += e.amountMinor;
      } else {
        s.ugx += e.amountMinor;
        if (e.paymentStatus === 'UNPAID') s.unpaidUGX += e.amountMinor;
      }
      stats.set(e.supplierId, s);
    }

    return suppliers.map((sup) => {
      const s = stats.get(sup.id);
      return {
        id: sup.id,
        code: sup.code,
        name: sup.name,
        categoryCode: sup.categoryCode,
        categoryName: sup.categoryCode ? (catMap.get(sup.categoryCode) ?? sup.categoryCode) : null,
        department: sup.department,
        departmentName: sup.department ? (deptMap.get(sup.department) ?? sup.department) : null,
        contactPerson: sup.contactPerson,
        phone: sup.phone,
        email: sup.email,
        tin: sup.tin,
        address: sup.address,
        paymentDetails: sup.paymentDetails,
        notes: sup.notes,
        isActive: sup.isActive,
        isSeed: sup.isSeed,
        expenseCount: s?.count ?? 0,
        totalSpendUGX: (s?.ugx ?? 0n).toString(),
        totalSpendUSD: (s?.usd ?? 0n).toString(),
        unpaidUGX: (s?.unpaidUGX ?? 0n).toString(),
        unpaidUSD: (s?.unpaidUSD ?? 0n).toString(),
        lastExpenseDate: s?.lastDate ?? null,
        createdAt: sup.createdAt.toISOString(),
        updatedAt: sup.updatedAt.toISOString(),
      };
    });
  }

  async createSupplier(
    input: z.infer<typeof zCreateSupplierInput>,
    actor: AuthUser,
  ): Promise<SupplierDTO> {
    const code = input.code?.trim()
      ? input.code.trim().toUpperCase().replace(/\s+/g, '-')
      : await this.nextSupplierCode();
    const existing = await this.prisma.supplier.findUnique({ where: { code } });
    if (existing) throw badRequest(`A supplier with code "${code}" already exists.`);

    const sup = await this.prisma.supplier.create({
      data: {
        code,
        name: input.name.trim(),
        categoryCode: input.categoryCode?.trim().toUpperCase() || null,
        department: input.department?.trim().toUpperCase() || null,
        contactPerson: input.contactPerson?.trim() || null,
        phone: input.phone?.trim() || null,
        email: input.email?.trim() || null,
        tin: input.tin?.trim() || null,
        address: input.address?.trim() || null,
        paymentDetails: input.paymentDetails?.trim() || null,
        notes: input.notes?.trim() || null,
        isActive: input.isActive ?? true,
      },
    });

    await this.audit.record({
      actor,
      action: 'supplier.create',
      entityType: 'Supplier',
      entityId: sup.id,
      summary: `Registered supplier ${sup.name} (${sup.code})`,
    });

    const list = await this.listSuppliers();
    return list.find((s) => s.id === sup.id)!;
  }

  async updateSupplier(
    id: string,
    input: z.infer<typeof zUpdateSupplierInput>,
    actor: AuthUser,
  ): Promise<SupplierDTO> {
    const existing = await this.prisma.supplier.findUnique({ where: { id } });
    if (!existing) throw notFound('Supplier');

    const sup = await this.prisma.supplier.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.categoryCode !== undefined ? { categoryCode: input.categoryCode?.trim().toUpperCase() || null } : {}),
        ...(input.department !== undefined ? { department: input.department?.trim().toUpperCase() || null } : {}),
        ...(input.contactPerson !== undefined ? { contactPerson: input.contactPerson?.trim() || null } : {}),
        ...(input.phone !== undefined ? { phone: input.phone?.trim() || null } : {}),
        ...(input.email !== undefined ? { email: input.email?.trim() || null } : {}),
        ...(input.tin !== undefined ? { tin: input.tin?.trim() || null } : {}),
        ...(input.address !== undefined ? { address: input.address?.trim() || null } : {}),
        ...(input.paymentDetails !== undefined ? { paymentDetails: input.paymentDetails?.trim() || null } : {}),
        ...(input.notes !== undefined ? { notes: input.notes?.trim() || null } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });

    await this.audit.record({
      actor,
      action: 'supplier.update',
      entityType: 'Supplier',
      entityId: sup.id,
      summary: `Updated supplier ${sup.name} (${sup.code})`,
    });

    const list = await this.listSuppliers();
    return list.find((s) => s.id === sup.id)!;
  }

  async deleteSupplier(id: string, actor: AuthUser): Promise<{ ok: boolean; archived: boolean }> {
    const existing = await this.prisma.supplier.findUnique({ where: { id } });
    if (!existing) throw notFound('Supplier');

    const count = await this.prisma.expense.count({ where: { supplierId: id } });
    if (count > 0) {
      await this.prisma.supplier.update({ where: { id }, data: { isActive: false } });
      await this.audit.record({
        actor,
        action: 'supplier.archive',
        entityType: 'Supplier',
        entityId: id,
        summary: `Archived supplier ${existing.name} (${count} historical expenses linked)`,
      });
      return { ok: true, archived: true };
    }

    await this.prisma.supplier.delete({ where: { id } });
    await this.audit.record({
      actor,
      action: 'supplier.delete',
      entityType: 'Supplier',
      entityId: id,
      summary: `Deleted supplier ${existing.name} (${existing.code})`,
    });
    return { ok: true, archived: false };
  }

  /* ───────────────────────── Hotel Departments & Cost Centers ───────────────────────── */

  private async ensureDefaultDepartments(): Promise<void> {
    const count = await this.prisma.hotelDepartment.count();
    if (count > 0) return;

    const defaults = [
      { code: 'FRONT_DESK', name: 'Front Desk & Reception', location: 'Ground Floor, Main Lobby', headName: 'Sarah Namatovu', sortOrder: 1 },
      { code: 'KITCHEN', name: 'Kitchen & Main Restaurant', location: 'Main Building Kitchen', headName: 'Chef Michael Mukasa', sortOrder: 2 },
      { code: 'BAR', name: 'Bar & Lounge Terrace', location: 'Ground Floor & Pool Deck', headName: 'Denis Kato', sortOrder: 3 },
      { code: 'HEALTH_CLUB', name: 'Health Club, Gym & Spa', location: 'Wellness Wing', headName: 'Grace Achieng', sortOrder: 4 },
      { code: 'HOUSEKEEPING', name: 'Housekeeping & Laundry', location: 'Service Area Level 1', headName: 'Agnes Nabirye', sortOrder: 5 },
      { code: 'CONFERENCE', name: 'Conferences & Events', location: 'Conference Center Wing', headName: 'Patrick Ochieng', sortOrder: 6 },
      { code: 'MAINTENANCE', name: 'Maintenance & Facilities', location: 'Engineering Workshop', headName: 'Eng. David Ssemwogerere', sortOrder: 7 },
      { code: 'ENERGY_UTILITIES', name: 'Energy & Utilities', location: 'Substation & Power Plant', headName: 'Eng. Isaac Tumusiime', sortOrder: 8 },
      { code: 'ADMIN_GENERAL', name: 'Administration & Operations', location: 'Executive Offices', headName: 'General Manager', sortOrder: 9 },
    ];

    for (const d of defaults) {
      await this.prisma.hotelDepartment.upsert({
        where: { code: d.code },
        update: {},
        create: {
          code: d.code,
          name: d.name,
          slug: d.code.toLowerCase().replace(/_/g, '-'),
          location: d.location,
          headName: d.headName,
          sortOrder: d.sortOrder,
          monthlyBudgetMinor: 5000000n,
          currency: 'UGX',
          isSeed: true,
          isActive: true,
        },
      });
    }
  }

  async listDepartments(): Promise<HotelDepartmentDTO[]> {
    await this.ensureDefaultDepartments();
    const departments = await this.prisma.hotelDepartment.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });

    const [itemsByDept, reqsByDept, staffByDept, staffProfiles] = await Promise.all([
      this.prisma.inventoryItem.groupBy({
        by: ['department'],
        _count: { _all: true },
      }),
      this.prisma.requisition.groupBy({
        by: ['department'],
        where: { status: { in: ['PENDING', 'MANAGER_APPROVED'] } },
        _count: { _all: true },
      }),
      this.prisma.staffProfile.groupBy({
        by: ['departmentCode'],
        where: { status: 'ACTIVE' },
        _count: { _all: true },
      }),
      this.prisma.staffProfile.findMany({
        select: { id: true, firstName: true, lastName: true },
      }),
    ]);

    const itemsCountMap = new Map<string, number>();
    for (const row of itemsByDept) {
      itemsCountMap.set(row.department, row._count._all);
    }
    const reqsCountMap = new Map<string, number>();
    for (const row of reqsByDept) {
      reqsCountMap.set(row.department, row._count._all);
    }
    const staffCountMap = new Map<string, number>();
    for (const row of staffByDept) {
      staffCountMap.set(row.departmentCode, row._count._all);
    }
    const staffNameMap = new Map<string, string>();
    for (const s of staffProfiles) {
      staffNameMap.set(s.id, `${s.firstName} ${s.lastName}`);
    }

    return departments.map((d) => ({
      id: d.id,
      code: d.code,
      name: d.name,
      slug: d.slug,
      description: d.description,
      location: d.location,
      headStaffId: d.headStaffId,
      headName: d.headStaffId ? (staffNameMap.get(d.headStaffId) ?? d.headName) : d.headName,
      headUserId: d.headUserId,
      monthlyBudgetMinor: (d.monthlyBudgetMinor ?? 0n).toString(),
      currency: d.currency as 'UGX' | 'USD',
      isActive: d.isActive,
      sortOrder: d.sortOrder,
      isSeed: d.isSeed,
      staffCount: staffCountMap.get(d.code) ?? 0,
      inventoryCount: itemsCountMap.get(d.code) ?? 0,
      openRequisitionsCount: reqsCountMap.get(d.code) ?? 0,
      createdAt: d.createdAt.toISOString(),
      updatedAt: d.updatedAt.toISOString(),
    }));
  }

  async createDepartment(input: z.infer<typeof zCreateDepartmentInput>, actor: AuthUser): Promise<HotelDepartmentDTO> {
    const code = input.code.trim().toUpperCase().replace(/\s+/g, '_');
    const existing = await this.prisma.hotelDepartment.findUnique({ where: { code } });
    if (existing) {
      throw badRequest(`A department with code "${code}" already exists.`);
    }

    let headName = input.headName?.trim() || null;
    let headStaffId = input.headStaffId || null;
    if (headStaffId) {
      const staff = await this.prisma.staffProfile.findUnique({ where: { id: headStaffId } });
      if (staff) headName = `${staff.firstName} ${staff.lastName}`;
    }

    const dept = await this.prisma.hotelDepartment.create({
      data: {
        code,
        name: input.name.trim(),
        slug: code.toLowerCase().replace(/_/g, '-'),
        description: input.description?.trim() || null,
        location: input.location?.trim() || null,
        headStaffId,
        headName,
        headUserId: input.headUserId || null,
        monthlyBudgetMinor: input.monthlyBudgetMinor ? BigInt(input.monthlyBudgetMinor) : 0n,
        currency: (input.currency as 'UGX' | 'USD') || 'UGX',
        isActive: input.isActive ?? true,
        sortOrder: input.sortOrder ?? 0,
        isSeed: false,
      },
    });

    await this.audit.record({
      actor,
      action: 'department.create',
      entityType: 'HotelDepartment',
      entityId: dept.id,
      summary: `Created hotel department ${dept.name} (${dept.code})`,
    });

    return {
      id: dept.id,
      code: dept.code,
      name: dept.name,
      slug: dept.slug,
      description: dept.description,
      location: dept.location,
      headStaffId: dept.headStaffId,
      headName: dept.headName,
      headUserId: dept.headUserId,
      monthlyBudgetMinor: (dept.monthlyBudgetMinor ?? 0n).toString(),
      currency: dept.currency as 'UGX' | 'USD',
      isActive: dept.isActive,
      sortOrder: dept.sortOrder,
      isSeed: dept.isSeed,
      staffCount: 0,
      inventoryCount: 0,
      openRequisitionsCount: 0,
      createdAt: dept.createdAt.toISOString(),
      updatedAt: dept.updatedAt.toISOString(),
    };
  }

  async updateDepartment(
    id: string,
    input: z.infer<typeof zUpdateDepartmentInput>,
    actor: AuthUser,
  ): Promise<HotelDepartmentDTO> {
    const existing = await this.prisma.hotelDepartment.findUnique({ where: { id } });
    if (!existing) throw notFound('HotelDepartment');

    let headName = input.headName !== undefined ? input.headName?.trim() || null : undefined;
    let headStaffId = input.headStaffId !== undefined ? input.headStaffId : undefined;
    if (headStaffId) {
      const staff = await this.prisma.staffProfile.findUnique({ where: { id: headStaffId } });
      if (staff) headName = `${staff.firstName} ${staff.lastName}`;
    } else if (headStaffId === null) {
      headName = null;
    }

    const updated = await this.prisma.hotelDepartment.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.description !== undefined ? { description: input.description?.trim() || null } : {}),
        ...(input.location !== undefined ? { location: input.location?.trim() || null } : {}),
        ...(headStaffId !== undefined ? { headStaffId } : {}),
        ...(headName !== undefined ? { headName } : {}),
        ...(input.headUserId !== undefined ? { headUserId: input.headUserId || null } : {}),
        ...(input.monthlyBudgetMinor !== undefined ? { monthlyBudgetMinor: BigInt(input.monthlyBudgetMinor) } : {}),
        ...(input.currency !== undefined ? { currency: input.currency as 'UGX' | 'USD' } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      },
    });

    await this.audit.record({
      actor,
      action: 'department.update',
      entityType: 'HotelDepartment',
      entityId: updated.id,
      summary: `Updated department ${updated.name} (${updated.code})`,
    });

    const [inventoryCount, openRequisitionsCount, staffCount] = await Promise.all([
      this.prisma.inventoryItem.count({ where: { department: updated.code as any } }),
      this.prisma.requisition.count({
        where: { department: updated.code as any, status: { in: ['PENDING', 'MANAGER_APPROVED'] } },
      }),
      this.prisma.staffProfile.count({ where: { departmentCode: updated.code, status: 'ACTIVE' } }),
    ]);

    return {
      id: updated.id,
      code: updated.code,
      name: updated.name,
      slug: updated.slug,
      description: updated.description,
      location: updated.location,
      headStaffId: updated.headStaffId,
      headName: updated.headName,
      headUserId: updated.headUserId,
      monthlyBudgetMinor: (updated.monthlyBudgetMinor ?? 0n).toString(),
      currency: updated.currency as 'UGX' | 'USD',
      isActive: updated.isActive,
      sortOrder: updated.sortOrder,
      isSeed: updated.isSeed,
      staffCount,
      inventoryCount,
      openRequisitionsCount,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  async deleteDepartment(id: string, actor: AuthUser): Promise<{ ok: boolean }> {
    if (!has(actor, 'records:delete')) throw forbidden('You are not allowed to delete departments');
    const existing = await this.prisma.hotelDepartment.findUnique({ where: { id } });
    if (!existing) throw notFound('HotelDepartment');

    const itemsCount = await this.prisma.inventoryItem.count({ where: { department: existing.code as any } });
    if (itemsCount > 0) {
      await this.prisma.hotelDepartment.update({
        where: { id },
        data: { isActive: false },
      });
      await this.audit.record({
        actor,
        action: 'department.deactivate',
        entityType: 'HotelDepartment',
        entityId: id,
        summary: `Deactivated department ${existing.name} because it has ${itemsCount} inventory items attached`,
      });
      return { ok: true };
    }

    await this.prisma.hotelDepartment.delete({ where: { id } });
    await this.audit.record({
      actor,
      action: 'department.delete',
      entityType: 'HotelDepartment',
      entityId: id,
      summary: `Deleted department ${existing.name} (${existing.code})`,
    });
    return { ok: true };
  }

  /* ───────────────────────── Item Categories ───────────────────────── */

  private async ensureDefaultItemCategories(): Promise<void> {
    const count = await this.prisma.itemCategory.count();
    if (count > 0) return;

    const defaults = [
      { code: 'LINEN_GYM', name: 'Gym & Spa Towels', defaultUnit: 'PIECE', defaultParLevel: 50, departmentCode: 'HEALTH_CLUB', tone: 'sky', sortOrder: 1 },
      { code: 'LINEN_ROOM', name: 'Room Linen & Bath Towels', defaultUnit: 'PIECE', defaultParLevel: 80, departmentCode: 'HOUSEKEEPING', tone: 'indigo', sortOrder: 2 },
      { code: 'CONSUMABLE', name: 'Guest & Cleaning Consumables', defaultUnit: 'BOX', defaultParLevel: 25, departmentCode: 'HOUSEKEEPING', tone: 'amber', sortOrder: 3 },
      { code: 'BEVERAGE', name: 'Beverages, Wines & Spirits', defaultUnit: 'BOTTLE', defaultParLevel: 30, departmentCode: 'BAR', tone: 'rose', sortOrder: 4 },
      { code: 'FOOD_KITCHEN', name: 'Kitchen Foodstuffs & Perishables', defaultUnit: 'KG', defaultParLevel: 40, departmentCode: 'KITCHEN', tone: 'emerald', sortOrder: 5 },
      { code: 'FIXED_ASSET', name: 'Fixed Assets, Furniture & Fixtures', defaultUnit: 'UNIT', defaultParLevel: 5, departmentCode: 'MAINTENANCE', tone: 'violet', sortOrder: 6 },
    ];

    for (const c of defaults) {
      await this.prisma.itemCategory.upsert({
        where: { code: c.code },
        update: {},
        create: {
          code: c.code,
          name: c.name,
          slug: c.code.toLowerCase().replace(/_/g, '-'),
          defaultUnit: c.defaultUnit,
          defaultParLevel: c.defaultParLevel,
          departmentCode: c.departmentCode,
          tone: c.tone,
          sortOrder: c.sortOrder,
          isSeed: true,
          isActive: true,
        },
      });
    }
  }

  async listItemCategories(): Promise<ItemCategoryDTO[]> {
    await this.ensureDefaultItemCategories();
    const categories = await this.prisma.itemCategory.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });

    const items = await this.prisma.inventoryItem.findMany({
      select: { category: true, onHand: true, unitCostMinor: true },
    });

    const countMap = new Map<string, number>();
    const valueMap = new Map<string, bigint>();

    for (const item of items) {
      countMap.set(item.category, (countMap.get(item.category) ?? 0) + 1);
      const val = BigInt(item.onHand) * BigInt(item.unitCostMinor);
      valueMap.set(item.category, (valueMap.get(item.category) ?? 0n) + val);
    }

    const departments = await this.prisma.hotelDepartment.findMany({ select: { code: true, name: true } });
    const deptNameMap = new Map<string, string>(departments.map((d) => [d.code, d.name]));

    return categories.map((c) => ({
      id: c.id,
      code: c.code,
      name: c.name,
      slug: c.slug,
      description: c.description,
      defaultUnit: c.defaultUnit,
      defaultParLevel: c.defaultParLevel,
      departmentCode: c.departmentCode,
      departmentName: c.departmentCode ? (deptNameMap.get(c.departmentCode) ?? c.departmentCode) : null,
      tone: c.tone,
      isActive: c.isActive,
      sortOrder: c.sortOrder,
      isSeed: c.isSeed,
      itemCount: countMap.get(c.code) ?? 0,
      totalValueMinor: (valueMap.get(c.code) ?? 0n).toString(),
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    }));
  }

  async createItemCategory(input: z.infer<typeof zCreateCategoryInput>, actor: AuthUser): Promise<ItemCategoryDTO> {
    const code = input.code.trim().toUpperCase().replace(/\s+/g, '_');
    const existing = await this.prisma.itemCategory.findUnique({ where: { code } });
    if (existing) {
      throw badRequest(`An item category with code "${code}" already exists.`);
    }

    const cat = await this.prisma.itemCategory.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        code,
        name: input.name.trim(),
        slug: code.toLowerCase().replace(/_/g, '-'),
        description: input.description?.trim() || null,
        defaultUnit: input.defaultUnit?.trim() || 'PIECE',
        defaultParLevel: input.defaultParLevel ?? 10,
        departmentCode: input.departmentCode?.trim() || null,
        tone: input.tone?.trim() || 'neutral',
        isActive: input.isActive ?? true,
        sortOrder: input.sortOrder ?? 0,
        isSeed: false,
      },
    });

    await this.audit.record({
      actor,
      action: 'category.create',
      entityType: 'ItemCategory',
      entityId: cat.id,
      summary: `Created item category ${cat.name} (${cat.code})`,
    });

    return {
      id: cat.id,
      code: cat.code,
      name: cat.name,
      slug: cat.slug,
      description: cat.description,
      defaultUnit: cat.defaultUnit,
      defaultParLevel: cat.defaultParLevel,
      departmentCode: cat.departmentCode,
      tone: cat.tone,
      isActive: cat.isActive,
      sortOrder: cat.sortOrder,
      isSeed: cat.isSeed,
      itemCount: 0,
      totalValueMinor: '0',
      createdAt: cat.createdAt.toISOString(),
      updatedAt: cat.updatedAt.toISOString(),
    };
  }

  async updateItemCategory(
    id: string,
    input: z.infer<typeof zUpdateCategoryInput>,
    actor: AuthUser,
  ): Promise<ItemCategoryDTO> {
    const existing = await this.prisma.itemCategory.findUnique({ where: { id } });
    if (!existing) throw notFound('ItemCategory');

    const updated = await this.prisma.itemCategory.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.description !== undefined ? { description: input.description?.trim() || null } : {}),
        ...(input.defaultUnit !== undefined ? { defaultUnit: input.defaultUnit.trim() } : {}),
        ...(input.defaultParLevel !== undefined ? { defaultParLevel: input.defaultParLevel } : {}),
        ...(input.departmentCode !== undefined ? { departmentCode: input.departmentCode?.trim() || null } : {}),
        ...(input.tone !== undefined ? { tone: input.tone.trim() } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      },
    });

    await this.audit.record({
      actor,
      action: 'category.update',
      entityType: 'ItemCategory',
      entityId: updated.id,
      summary: `Updated item category ${updated.name} (${updated.code})`,
    });

    const items = await this.prisma.inventoryItem.findMany({
      where: { category: updated.code },
      select: { onHand: true, unitCostMinor: true },
    });
    const totalVal = items.reduce((sum, i) => sum + BigInt(i.onHand) * BigInt(i.unitCostMinor), 0n);

    return {
      id: updated.id,
      code: updated.code,
      name: updated.name,
      slug: updated.slug,
      description: updated.description,
      defaultUnit: updated.defaultUnit,
      defaultParLevel: updated.defaultParLevel,
      departmentCode: updated.departmentCode,
      tone: updated.tone,
      isActive: updated.isActive,
      sortOrder: updated.sortOrder,
      isSeed: updated.isSeed,
      itemCount: items.length,
      totalValueMinor: totalVal.toString(),
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  async deleteItemCategory(id: string, actor: AuthUser): Promise<{ ok: boolean }> {
    if (!has(actor, 'records:delete')) throw forbidden('You are not allowed to delete item categories');
    const existing = await this.prisma.itemCategory.findUnique({ where: { id } });
    if (!existing) throw notFound('ItemCategory');

    const count = await this.prisma.inventoryItem.count({ where: { category: existing.code } });
    if (count > 0) {
      await this.prisma.itemCategory.update({
        where: { id },
        data: { isActive: false },
      });
      await this.audit.record({
        actor,
        action: 'category.deactivate',
        entityType: 'ItemCategory',
        entityId: id,
        summary: `Deactivated item category ${existing.name} because it has ${count} items attached`,
      });
      return { ok: true };
    }

    await this.prisma.itemCategory.delete({ where: { id } });
    await this.audit.record({
      actor,
      action: 'category.delete',
      entityType: 'ItemCategory',
      entityId: id,
      summary: `Deleted category ${existing.name} (${existing.code})`,
    });
    return { ok: true };
  }

  /* ───── Units & store locations (ADR-080) ───── */

  async listUnits(): Promise<InventoryUnitDTO[]> {
    const [rows, used] = await Promise.all([
      this.prisma.inventoryUnit.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
      this.prisma.inventoryItem.groupBy({ by: ['unit'], _count: { _all: true } }),
    ]);
    const n = new Map(used.map((u) => [u.unit.toUpperCase(), u._count._all]));
    return rows.map((u) => ({ id: u.id, code: u.code, name: u.name, isActive: u.isActive, sortOrder: u.sortOrder, isSeed: u.isSeed, itemCount: n.get(u.code) ?? 0 }));
  }

  async createUnit(input: z.infer<typeof zCreateUnitInput>, actor: AuthUser): Promise<InventoryUnitDTO> {
    const code = unitCodeFrom(input.code ?? input.name);
    if (!code) throw badRequest('Give the unit a name with letters or numbers');
    const clash = await this.prisma.inventoryUnit.findUnique({ where: { code } });
    if (clash) {
      // Adding the same unit twice (e.g. a queued offline add replayed) is not an error.
      if (!clash.isActive) await this.prisma.inventoryUnit.update({ where: { id: clash.id }, data: { isActive: true } });
      return { id: clash.id, code: clash.code, name: clash.name, isActive: true, sortOrder: clash.sortOrder, isSeed: clash.isSeed, itemCount: 0 };
    }
    const u = await this.prisma.inventoryUnit.create({ data: { ...(input.id ? { id: input.id } : {}), code, name: input.name.trim(), sortOrder: input.sortOrder ?? 100 } });
    await this.audit.record({ actor, action: 'unit.create', entityType: 'InventoryUnit', entityId: u.id, summary: `Added unit ${u.name} (${u.code})` });
    return { id: u.id, code: u.code, name: u.name, isActive: u.isActive, sortOrder: u.sortOrder, isSeed: u.isSeed, itemCount: 0 };
  }

  async updateUnit(id: string, input: z.infer<typeof zUpdateUnitInput>, actor: AuthUser): Promise<InventoryUnitDTO> {
    const ex = await this.prisma.inventoryUnit.findUnique({ where: { id } });
    if (!ex) throw notFound('InventoryUnit');
    const u = await this.prisma.inventoryUnit.update({ where: { id }, data: { ...(input.name !== undefined ? { name: input.name.trim() } : {}), ...(input.isActive !== undefined ? { isActive: input.isActive } : {}), ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}) } });
    await this.audit.record({ actor, action: 'unit.update', entityType: 'InventoryUnit', entityId: id, summary: `Updated unit ${u.name} (${u.code})` });
    const itemCount = await this.prisma.inventoryItem.count({ where: { unit: u.code } });
    return { id: u.id, code: u.code, name: u.name, isActive: u.isActive, sortOrder: u.sortOrder, isSeed: u.isSeed, itemCount };
  }

  async deleteUnit(id: string, actor: AuthUser): Promise<{ ok: boolean }> {
    const ex = await this.prisma.inventoryUnit.findUnique({ where: { id } });
    if (!ex) throw notFound('InventoryUnit');
    const count = await this.prisma.inventoryItem.count({ where: { OR: [{ unit: ex.code }, { packUnit: ex.code }] } });
    if (count > 0) {
      await this.prisma.inventoryUnit.update({ where: { id }, data: { isActive: false } });
      await this.audit.record({ actor, action: 'unit.deactivate', entityType: 'InventoryUnit', entityId: id, summary: `Hid unit ${ex.name}: ${count} items use it` });
      return { ok: true };
    }
    await this.prisma.inventoryUnit.delete({ where: { id } });
    await this.audit.record({ actor, action: 'unit.delete', entityType: 'InventoryUnit', entityId: id, summary: `Deleted unit ${ex.name} (${ex.code})` });
    return { ok: true };
  }

  async listLocations(): Promise<StoreLocationDTO[]> {
    const [rows, used] = await Promise.all([
      this.prisma.storeLocation.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
      this.prisma.inventoryItem.groupBy({ by: ['location'], _count: { _all: true } }),
    ]);
    const n = new Map(used.filter((u) => u.location).map((u) => [u.location as string, u._count._all]));
    return rows.map((l) => ({ id: l.id, name: l.name, notes: l.notes, departmentCode: l.departmentCode, isActive: l.isActive, sortOrder: l.sortOrder, isSeed: l.isSeed, itemCount: n.get(l.name) ?? 0 }));
  }

  async createLocation(input: z.infer<typeof zCreateLocationInput>, actor: AuthUser): Promise<StoreLocationDTO> {
    const name = input.name.trim();
    const clash = await this.prisma.storeLocation.findUnique({ where: { name } });
    if (clash) {
      if (!clash.isActive) await this.prisma.storeLocation.update({ where: { id: clash.id }, data: { isActive: true } });
      return { id: clash.id, name: clash.name, notes: clash.notes, departmentCode: clash.departmentCode, isActive: true, sortOrder: clash.sortOrder, isSeed: clash.isSeed, itemCount: 0 };
    }
    const l = await this.prisma.storeLocation.create({ data: { ...(input.id ? { id: input.id } : {}), name, notes: input.notes?.trim() || null, departmentCode: input.departmentCode?.trim() || null, sortOrder: input.sortOrder ?? 100 } });
    await this.audit.record({ actor, action: 'location.create', entityType: 'StoreLocation', entityId: l.id, summary: `Added store location ${l.name}` });
    return { id: l.id, name: l.name, notes: l.notes, departmentCode: l.departmentCode, isActive: l.isActive, sortOrder: l.sortOrder, isSeed: l.isSeed, itemCount: 0 };
  }

  async updateLocation(id: string, input: z.infer<typeof zUpdateLocationInput>, actor: AuthUser): Promise<StoreLocationDTO> {
    const ex = await this.prisma.storeLocation.findUnique({ where: { id } });
    if (!ex) throw notFound('StoreLocation');
    const name = input.name?.trim();
    if (name && name !== ex.name && (await this.prisma.storeLocation.findUnique({ where: { name } }))) throw badRequest(`A location called "${name}" already exists`);
    const l = await this.prisma.$transaction(async (tx) => {
      const row = await tx.storeLocation.update({ where: { id }, data: { ...(name ? { name } : {}), ...(input.notes !== undefined ? { notes: input.notes?.trim() || null } : {}), ...(input.departmentCode !== undefined ? { departmentCode: input.departmentCode?.trim() || null } : {}), ...(input.isActive !== undefined ? { isActive: input.isActive } : {}), ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}) } });
      // Items keep the place as text, so a rename carries them along.
      if (name && name !== ex.name) await tx.inventoryItem.updateMany({ where: { location: ex.name }, data: { location: name } });
      return row;
    });
    await this.audit.record({ actor, action: 'location.update', entityType: 'StoreLocation', entityId: id, summary: name && name !== ex.name ? `Renamed store location ${ex.name} to ${l.name}` : `Updated store location ${l.name}` });
    const itemCount = await this.prisma.inventoryItem.count({ where: { location: l.name } });
    return { id: l.id, name: l.name, notes: l.notes, departmentCode: l.departmentCode, isActive: l.isActive, sortOrder: l.sortOrder, isSeed: l.isSeed, itemCount };
  }

  async deleteLocation(id: string, actor: AuthUser): Promise<{ ok: boolean }> {
    const ex = await this.prisma.storeLocation.findUnique({ where: { id } });
    if (!ex) throw notFound('StoreLocation');
    const count = await this.prisma.inventoryItem.count({ where: { location: ex.name } });
    if (count > 0) {
      await this.prisma.storeLocation.update({ where: { id }, data: { isActive: false } });
      await this.audit.record({ actor, action: 'location.deactivate', entityType: 'StoreLocation', entityId: id, summary: `Hid store location ${ex.name}: ${count} items are kept there` });
      return { ok: true };
    }
    await this.prisma.storeLocation.delete({ where: { id } });
    await this.audit.record({ actor, action: 'location.delete', entityType: 'StoreLocation', entityId: id, summary: `Deleted store location ${ex.name}` });
    return { ok: true };
  }
}
