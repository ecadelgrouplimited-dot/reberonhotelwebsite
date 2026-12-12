import { Injectable, Logger } from '@nestjs/common';
import type { z } from 'zod';
import { randomBytes } from 'node:crypto';
import type { AutoAssignItemDTO, AutoAssignPlanDTO, DeskBoardDTO, DeskStayDTO, GuestRegisterRowDTO, HkStatus, zAssignRoomsInput, zAutoAssignInput, zCheckInInput, zCheckOutInput, zFolioChargeInput, zRecordStayInput, zMoveRoomInput, MoveOptionDTO, MoveQuoteDTO } from '@reberon/contracts';
import { t } from '@reberon/contracts';
import { formatMoney, hotelToday, type Currency } from '@reberon/utils';
import type { Prisma } from '@reberon/db';
import { PrismaService } from '../../common/prisma.service.js';
import { AuditService } from '../../common/audit.service.js';
import { has, type AuthUser } from '../../common/auth.js';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors.js';
import { last4, seal } from '../../common/crypto.js';
import { env } from '../../config.js';
import { MessagingService } from '../notifications/messaging.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { DocumentsService } from '../documents/documents.service.js';
import { BookingService } from '../booking/booking.service.js';
import { InventoryService, InventoryUnavailable, day, iso, nightsOf, type Tx } from '../booking/inventory.service.js';
import { RackService } from './rack.service.js';
import { BRAND, docFooter, docShell, esc, letterhead, loadHotel } from '../documents/letterhead.js';
import { lt } from '../content/mappers.js';

const stayInclude = { contact: true, rooms: true, assignments: { where: { releasedAt: null }, include: { room: { select: { number: true } } } } } satisfies Prisma.ReservationInclude;
type StayRow = Prisma.ReservationGetPayload<{ include: typeof stayInclude }>;

const isExclusion = (e: unknown) => String((e as Error)?.message ?? e).includes('room_never_double_assigned');

/**
 * The front desk. Every transition locks the reservation row first, so two
 * people at two screens can't check the same guest in twice.
 */
@Injectable()
export class DeskService {
  private readonly log = new Logger('Desk');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly inventory: InventoryService,
    private readonly booking: BookingService,
    private readonly rack: RackService,
    private readonly messaging: MessagingService,
    private readonly notifications: NotificationsService,
    private readonly documents: DocumentsService,
  ) {}

  /* ───────── board ───────── */

  private async stays(rows: StayRow[]): Promise<DeskStayDTO[]> {
    if (!rows.length) return [];
    const names = await this.booking.roomTypeNames();
    const prior = await this.prisma.reservation.groupBy({ by: ['contactId'], where: { contactId: { in: [...new Set(rows.map((r) => r.contactId))] }, status: 'CHECKED_OUT' }, _count: true });
    const priorOf = new Map(prior.map((p) => [p.contactId, p._count]));
    return rows.map((r) => ({
      ...this.booking.summary(r, names),
      rooms: r.rooms.map((rr) => ({
        reservationRoomId: rr.id,
        roomTypeId: rr.roomTypeId,
        roomTypeName: names.get(rr.roomTypeId) ?? 'Room',
        quantity: rr.quantity,
        assigned: r.assignments.filter((a) => a.reservationRoomId === rr.id).map((a) => ({ roomId: a.roomId, number: a.room.number })),
      })),
      eta: r.eta,
      staffNotes: r.staffNotes,
      guestNotes: r.guestNotes,
      contactId: r.contactId,
      previousStays: (priorOf.get(r.contactId) ?? 0) - (r.status === 'CHECKED_OUT' ? 1 : 0),
      isVip: r.contact.isVip,
      idOnFile: !!r.contact.idDocLast4,
      nationality: r.contact.nationality,
      checkedInAt: r.checkedInAt?.toISOString() ?? null,
      checkedOutAt: r.checkedOutAt?.toISOString() ?? null,
    }));
  }

  async board(date = hotelToday()): Promise<DeskBoardDTO> {
    const d = day(date);
    const rooms = await this.rack.rack(date);
    const [arrivals, departures, inHouse, late, guestRequests] = await Promise.all([
      this.prisma.reservation.findMany({ where: { arrival: d, status: { in: ['HELD', 'CONFIRMED', 'IN_HOUSE', 'CHECKED_OUT'] } }, include: stayInclude, orderBy: [{ eta: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }] }),
      this.prisma.reservation.findMany({ where: { OR: [{ departure: d, status: { in: ['IN_HOUSE', 'CHECKED_OUT'] } }, { status: 'IN_HOUSE', departure: { lt: d } }] }, include: stayInclude, orderBy: { checkedOutAt: { sort: 'asc', nulls: 'first' } } }),
      this.prisma.reservation.findMany({ where: { status: 'IN_HOUSE' }, include: stayInclude, orderBy: { departure: 'asc' } }),
      this.prisma.reservation.findMany({ where: { status: 'CONFIRMED', arrival: { lt: d } }, include: stayInclude, orderBy: { arrival: 'asc' } }),
      this.prisma.guestRequest.findMany({
        where: { status: { in: ['NEW', 'ACCEPTED'] } },
        include: {
          reservation: {
            include: {
              contact: { select: { name: true } },
              assignments: { where: { releasedAt: null }, include: { room: { select: { number: true } } } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 25,
      }),
    ]);
    const departuresToday = departures.filter((r) => r.status === 'CHECKED_OUT' ? r.checkedOutAt && iso(r.checkedOutAt) >= date : true);
    return {
      date,
      arrivals: await this.stays(arrivals),
      departures: await this.stays(departuresToday),
      inHouse: await this.stays(inHouse),
      lateArrivals: await this.stays(late),
      rooms,
      guestRequests: guestRequests.map((gr) => ({
        id: gr.id,
        reservationId: gr.reservationId,
        code: gr.reservation.code,
        guestName: gr.reservation.contact.name,
        roomNumbers: gr.reservation.assignments.map((a) => a.room.number),
        kind: gr.kind,
        note: gr.note,
        status: gr.status,
        createdAt: gr.createdAt.toISOString(),
      })),
      counts: {
        arrivals: arrivals.length,
        arrived: arrivals.filter((r) => r.status === 'IN_HOUSE' || r.status === 'CHECKED_OUT').length,
        departures: departuresToday.length,
        departed: departuresToday.filter((r) => r.status === 'CHECKED_OUT').length,
        inHouse: inHouse.length,
        guestsInHouse: inHouse.reduce((a, r) => a + r.adults + r.children, 0),
        cleanVacant: rooms.filter((r) => (r.hkStatus === 'VACANT_CLEAN' || r.hkStatus === 'INSPECTED') && !r.occupant).length,
        dirty: rooms.filter((r) => r.hkStatus === 'VACANT_DIRTY').length,
        outOfService: rooms.filter((r) => r.hkStatus === 'BLOCKED' || r.hkStatus === 'OUT_OF_ORDER').length,
      },
    };
  }

  /** Rooms the desk can offer for each reservation room. */
  async options(id: string) {
    const r = await this.prisma.reservation.findUnique({ where: { id }, include: { rooms: true } });
    if (!r) throw notFound('Reservation');
    const today = hotelToday();
    const from = iso(r.arrival) < today ? today : iso(r.arrival);
    const to = iso(r.departure) > from ? iso(r.departure) : iso(new Date(day(from).getTime() + 86_400_000));
    const names = await this.booking.roomTypeNames();
    return Promise.all(
      r.rooms.map(async (rr) => ({ reservationRoomId: rr.id, roomTypeId: rr.roomTypeId, name: names.get(rr.roomTypeId) ?? 'Room', quantity: rr.quantity, rooms: await this.rack.candidates(rr.roomTypeId, from, to, r.id) })),
    );
  }

  /* ───────── assignment ───────── */

  private async assignWithin(tx: Tx, r: { id: string; arrival: Date; departure: Date; rooms: { id: string; roomTypeId: string; quantity: number }[] }, list: { reservationRoomId: string; roomId: string }[], opts: { from: string; checkClean: boolean; allowDirty: boolean; actorId: string }) {
    const to = iso(r.departure);
    for (const rr of r.rooms) {
      const n = list.filter((a) => a.reservationRoomId === rr.id).length;
      if (n !== rr.quantity) throw badRequest(`Choose ${rr.quantity} room${rr.quantity > 1 ? 's' : ''} for each part of the booking`);
    }
    if (new Set(list.map((a) => a.roomId)).size !== list.length) throw badRequest('The same room was chosen twice');
    const rooms = await tx.room.findMany({ where: { id: { in: list.map((a) => a.roomId) } } });
    for (const a of list) {
      const room = rooms.find((x) => x.id === a.roomId);
      const rr = r.rooms.find((x) => x.id === a.reservationRoomId);
      if (!room || !rr || !room.isActive) throw badRequest('That room is not available');
      if (room.roomTypeId !== rr.roomTypeId) throw badRequest(`Room ${room.number} is a different room type`);
      if (opts.checkClean && ['BLOCKED', 'OUT_OF_ORDER'].includes(room.hkStatus)) throw conflict(`Room ${room.number} is out of service`);
      if (opts.checkClean && room.hkStatus === 'VACANT_DIRTY' && !opts.allowDirty) throw conflict(`Room ${room.number} has not been cleaned yet`);
      const block = await tx.roomBlock.findFirst({ where: { roomId: room.id, releasedAt: null, fromDate: { lt: day(to) }, toDate: { gt: day(opts.from) } } });
      if (block) throw conflict(`Room ${room.number} is blocked on some of these nights`);
    }
    // Replace this reservation's live assignments.
    await tx.roomAssignment.deleteMany({ where: { reservationId: r.id, releasedAt: null } });
    try {
      for (const a of list) await tx.roomAssignment.create({ data: { reservationId: r.id, reservationRoomId: a.reservationRoomId, roomId: a.roomId, fromDate: day(opts.from), toDate: day(to), createdById: opts.actorId } });
    } catch (e) {
      if (isExclusion(e)) throw conflict('One of those rooms was just given to another booking. Refresh and choose again.');
      throw e;
    }
    return rooms;
  }

  private async lock(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM "Reservation" WHERE id = ${id}::uuid FOR UPDATE`;
    const r = await tx.reservation.findUnique({ where: { id }, include: { rooms: true, folio: true, contact: true, assignments: { where: { releasedAt: null }, include: { room: true } } } });
    if (!r) throw notFound('Reservation');
    return r;
  }

  /* ───────── the room planner (ADR-059) ───────── */

  /**
   * Plan rooms for a day's arrivals that have none yet, and say why each room was chosen:
   * ready rooms first (inspected, then clean), the room a returning guest had before, room
   * features that match the guest's tags, a party's rooms on one floor and side by side, the
   * best-prepared rooms for VIPs, and rooms that have rested lately so wear spreads evenly.
   * Accessible rooms are kept for guests who need them. With `apply`, each booking is assigned
   * through the normal path (locked, checked, audited) — exactly the plan that was shown.
   */
  async autoAssign(input: z.infer<typeof zAutoAssignInput>, actor: AuthUser): Promise<AutoAssignPlanDTO> {
    if (input.apply && input.plan?.length) return this.applyPlan(input.date, input.plan, actor);
    const plan = await this.planRooms(input.date, input.reservationIds);
    if (!input.apply) return plan;
    return this.applyPlan(input.date, plan.items.map((i) => ({ reservationId: i.reservationId, reservationRoomId: i.reservationRoomId, roomId: i.roomId })), actor, plan.skipped);
  }

  private async planRooms(date: string, only?: string[]): Promise<AutoAssignPlanDTO> {
    const today = hotelToday();
    const d = day(date);
    const where: Prisma.ReservationWhereInput = only?.length
      ? { id: { in: only }, status: { in: ['CONFIRMED', 'HELD'] } }
      : date === today
        ? { status: { in: ['CONFIRMED', 'HELD'] }, arrival: { lte: d }, departure: { gt: d } } // today's and late arrivals
        : { status: { in: ['CONFIRMED', 'HELD'] }, arrival: d };
    const reservations = await this.prisma.reservation.findMany({ where, include: { contact: true, rooms: true, assignments: { where: { releasedAt: null } } }, orderBy: [{ arrival: 'asc' }, { eta: { sort: 'asc', nulls: 'last' } }] });
    const names = await this.booking.roomTypeNames();
    const items: AutoAssignItemDTO[] = [];
    const skipped: AutoAssignPlanDTO['skipped'] = [];
    if (!reservations.length) return { date, items, skipped };

    const from = (r: (typeof reservations)[number]) => (iso(r.arrival) < today ? today : iso(r.arrival));
    const minFrom = reservations.map(from).sort()[0]!;
    const maxTo = reservations.map((r) => iso(r.departure)).sort().at(-1)!;
    const contactIds = [...new Set(reservations.map((r) => r.contactId))];
    const d30 = day(iso(new Date(day(today).getTime() - 30 * 86_400_000)));
    const [rooms, taken, blocks, history, recent] = await Promise.all([
      this.prisma.room.findMany({ where: { isActive: true }, orderBy: [{ floor: 'asc' }, { number: 'asc' }] }),
      this.prisma.roomAssignment.findMany({ where: { releasedAt: null, fromDate: { lt: day(maxTo) }, toDate: { gt: day(minFrom) } }, select: { roomId: true, reservationId: true, fromDate: true, toDate: true } }),
      this.prisma.roomBlock.findMany({ where: { releasedAt: null, fromDate: { lt: day(maxTo) }, toDate: { gt: day(minFrom) } }, select: { roomId: true, fromDate: true, toDate: true } }),
      // rooms each guest stayed in before
      this.prisma.roomAssignment.findMany({ where: { reservation: { contactId: { in: contactIds }, status: 'CHECKED_OUT' } }, select: { roomId: true, reservation: { select: { contactId: true } } } }),
      // how much each room was used in the last 30 days
      this.prisma.roomAssignment.findMany({ where: { toDate: { gt: d30 }, fromDate: { lt: day(today) }, reservation: { status: { in: ['IN_HOUSE', 'CHECKED_OUT'] } } }, select: { roomId: true, fromDate: true, toDate: true } }),
    ]);
    const before = new Map<string, Set<string>>();
    for (const h of history) {
      const set = before.get(h.reservation.contactId) ?? new Set<string>();
      set.add(h.roomId);
      before.set(h.reservation.contactId, set);
    }
    const used30 = new Map<string, number>();
    for (const a of recent) {
      const f = Math.max(+a.fromDate, +d30);
      const t2 = Math.min(+a.toDate, +day(today));
      used30.set(a.roomId, (used30.get(a.roomId) ?? 0) + Math.max(0, Math.round((t2 - f) / 86_400_000)));
    }
    // Every range taken on every room, including what this plan hands out as it goes.
    const busy = new Map<string, { from: string; to: string; res?: string }[]>();
    const add = (roomId: string, from2: string, to: string, res?: string) => busy.set(roomId, [...(busy.get(roomId) ?? []), { from: from2, to, res }]);
    for (const a of taken) add(a.roomId, iso(a.fromDate), iso(a.toDate), a.reservationId);
    for (const b of blocks) add(b.roomId, iso(b.fromDate), iso(b.toDate));
    // A booking's own rooms (kept, or just planned for its other rooms) are taken too.
    const free = (roomId: string, from2: string, to: string) => !(busy.get(roomId) ?? []).some((x) => x.from < to && x.to > from2);
    const num = (n: string) => Number(n.replace(/\D/g, '')) || 0;
    const OUT: HkStatus[] = ['BLOCKED', 'OUT_OF_ORDER'];

    // VIPs first, then returning guests, then parties (more rooms), then by arrival time.
    const prior = await this.prisma.reservation.groupBy({ by: ['contactId'], where: { contactId: { in: contactIds }, status: 'CHECKED_OUT' }, _count: true });
    const returning = new Map(prior.map((p) => [p.contactId, p._count]));
    const ordered = [...reservations].sort(
      (a, b) =>
        Number(b.contact.isVip) - Number(a.contact.isVip) ||
        Number((returning.get(b.contactId) ?? 0) > 0) - Number((returning.get(a.contactId) ?? 0) > 0) ||
        b.rooms.reduce((s, r) => s + r.quantity, 0) - a.rooms.reduce((s, r) => s + r.quantity, 0) ||
        (a.eta ?? '99').localeCompare(b.eta ?? '99'),
    );

    // Features someone in this batch asked for (by tag): kept for them, not handed out to others.
    const wantedBy = new Map<string, Set<string>>(); // feature (lower case) → reservation ids
    for (const r of reservations) for (const tag of r.contact.tags) wantedBy.set(tag.toLowerCase(), new Set([...(wantedBy.get(tag.toLowerCase()) ?? []), r.id]));
    const planned = new Set<string>();

    for (const r of ordered) {
      const f = from(r);
      const to = iso(r.departure);
      const arrivingToday = f === today;
      const tags = new Set(r.contact.tags.map((x) => x.toLowerCase()));
      const stayedIn = before.get(r.contactId) ?? new Set<string>();
      const party: { floor: number; number: string }[] = r.assignments.map((a) => rooms.find((x) => x.id === a.roomId)).filter(Boolean).map((x) => ({ floor: x!.floor, number: x!.number }));
      for (const rr of r.rooms) {
        const need = rr.quantity - r.assignments.filter((a) => a.reservationRoomId === rr.id).length;
        for (let k = 0; k < need; k++) {
          const options = rooms
            .filter((room) => room.roomTypeId === rr.roomTypeId && !(arrivingToday && OUT.includes(room.hkStatus)) && free(room.id, f, to))
            .map((room) => {
              let score = 0;
              const why: string[] = [];
              if (arrivingToday) {
                if (room.hkStatus === 'INSPECTED') { score += 40; why.push('Inspected'); }
                else if (room.hkStatus === 'VACANT_CLEAN') { score += 30; why.push('Clean'); }
                else if (room.hkStatus === 'VACANT_DIRTY') { score += 8; why.push('Needs cleaning first'); }
                else if (room.hkStatus === 'OCCUPIED') { score += 0; why.push('Guest leaving today — clean after'); }
              }
              if (stayedIn.has(room.id)) { score += 25; why.push('Stayed here before'); }
              const matches = room.features.filter((x) => tags.has(x.toLowerCase()));
              if (matches.length) { score += 12 * matches.length; why.push(`Matches: ${matches.join(', ')}`); }
              if (r.contact.isVip) {
                score += room.features.length * 3 + (room.hkStatus === 'INSPECTED' ? 10 : 0);
                if (room.features.length) why.push('One of the best-kept rooms, for a VIP');
              }
              if (party.length) {
                if (party.some((p) => p.floor === room.floor)) { score += 15; why.push('Same floor as the rest of the party'); }
                if (party.some((p) => Math.abs(num(p.number) - num(room.number)) === 1)) { score += 6; why.push('Next door'); }
              }
              const keptFor = room.features.filter((x) => !tags.has(x.toLowerCase()) && [...(wantedBy.get(x.toLowerCase()) ?? [])].some((id) => id !== r.id && !planned.has(id)));
              if (keptFor.length) score -= 30; // another arriving guest asked for this
              const accessible = room.features.some((x) => x.toLowerCase() === 'accessible');
              if (accessible && !tags.has('accessible')) score -= 10; // keep it for someone who needs it
              const used = used30.get(room.id) ?? 0;
              score += Math.max(0, 10 - used / 3);
              if (used <= 3 && !why.includes('Stayed here before')) why.push('Rested lately');
              return { room, score, why };
            })
            .sort((a, b) => b.score - a.score || a.room.number.localeCompare(b.room.number, undefined, { numeric: true }));
          const best = options[0];
          if (!best) {
            skipped.push({ reservationId: r.id, code: r.code, guestName: r.contact.name, roomTypeName: names.get(rr.roomTypeId) ?? 'Room', reason: `No ${names.get(rr.roomTypeId) ?? 'room'} is free for all of these nights` });
            break;
          }
          add(best.room.id, f, to, r.id);
          party.push({ floor: best.room.floor, number: best.room.number });
          items.push({
            reservationId: r.id,
            code: r.code,
            guestName: r.contact.name,
            isVip: r.contact.isVip,
            reservationRoomId: rr.id,
            roomTypeName: names.get(rr.roomTypeId) ?? 'Room',
            roomId: best.room.id,
            number: best.room.number,
            floor: best.room.floor,
            hkStatus: best.room.hkStatus,
            reasons: best.why.slice(0, 4),
          });
        }
      }
      planned.add(r.id);
    }
    return { date, items, skipped };
  }

  private async applyPlan(date: string, plan: { reservationId: string; reservationRoomId: string; roomId: string }[], actor: AuthUser, skipped: AutoAssignPlanDTO['skipped'] = []): Promise<AutoAssignPlanDTO> {
    const byRes = new Map<string, typeof plan>();
    for (const p of plan) byRes.set(p.reservationId, [...(byRes.get(p.reservationId) ?? []), p]);
    let applied = 0;
    const failed: { code: string; reason: string }[] = [];
    const done: string[] = [];
    for (const [id, list] of byRes) {
      const r = await this.prisma.reservation.findUnique({ where: { id }, include: { assignments: { where: { releasedAt: null } } } });
      if (!r) continue;
      // Keep the rooms the booking already has; add the planned ones.
      const keep = r.assignments.map((a) => ({ reservationRoomId: a.reservationRoomId, roomId: a.roomId }));
      try {
        await this.assign(id, { assignments: [...keep, ...list.map(({ reservationRoomId, roomId }) => ({ reservationRoomId, roomId }))], allowDirty: true }, actor);
        applied++;
        done.push(r.code);
      } catch (e) {
        const detail = (e as { getResponse?: () => unknown }).getResponse?.() as { detail?: string } | undefined;
        failed.push({ code: r.code, reason: detail?.detail ?? (e as Error).message });
      }
    }
    if (applied) {
      await this.audit.record({ actor, action: 'desk.auto_assign', entityType: 'Reservation', entityId: [...byRes.keys()][0], summary: `Room planner for ${date}: rooms given to ${applied} booking${applied === 1 ? '' : 's'} (${done.join(', ')})${failed.length ? `; ${failed.length} could not be` : ''}` });
    }
    return { date, items: [], skipped, applied, failed };
  }

  /* ───────── registration card & guest register ───────── */

  async registrationCard(id: string, autoprint: boolean) {
    const r = await this.prisma.reservation.findUnique({ where: { id }, include: { ...stayInclude, assignments: { where: { releasedAt: null }, include: { room: { select: { number: true, floor: true } } } } } });
    if (!r) throw notFound('Reservation');
    const [hotel, names, plan, times] = await Promise.all([
      loadHotel(this.prisma),
      this.booking.roomTypeNames(),
      this.prisma.ratePlan.findUnique({ where: { id: r.ratePlanId }, select: { name: true } }),
      this.prisma.setting.findMany({ where: { key: { in: ['hotel.checkInTime', 'hotel.checkOutTime'] } } }),
    ]);
    const sum = this.booking.summary(r as StayRow, names);
    const time = (k: string, d: string) => (times.find((x) => x.key === k)?.value as string | undefined) ?? d;
    const nice = (s: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${s}T12:00:00Z`));
    const usd = (m: string) => formatMoney(BigInt(m), r.currency as Currency).replace(/\.00$/, '');
    const rooms = r.assignments.map((a) => a.room.number).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const field = (label: string, value: string | null | undefined, wide = false) => `<div class="f${wide ? ' w' : ''}"><span>${esc(label)}</span><b>${value ? esc(value) : '&nbsp;'}</b></div>`;
    const body = `
      ${letterhead(hotel, { title: 'Guest Registration Card', number: r.code, date: nice(iso(r.arrival)), badge: r.contact.isVip ? 'VIP' : undefined, narrow: false })}
      <h3>The guest</h3>
      <section class="grid">
        ${field('Full name', r.contact.name, true)}
        ${field('Phone', r.contact.phone)}
        ${field('Email', r.contact.email)}
        ${field('Nationality', r.contact.nationality)}
        ${field('Country of residence', r.contact.country)}
        ${field('ID document', r.contact.idDocType)}
        ${field('Document number', r.contact.idDocLast4 ? `•••• ${r.contact.idDocLast4}` : null)}
        ${field('Coming from', null)}
        ${field('Going to', null)}
      </section>
      <h3>The stay</h3>
      <section class="grid">
        ${field('Arrival', `${nice(iso(r.arrival))} · from ${time('hotel.checkInTime', '14:00')}`)}
        ${field('Departure', `${nice(iso(r.departure))} · by ${time('hotel.checkOutTime', '10:30')}`)}
        ${field('Nights', String(sum.nights))}
        ${field('Guests', `${r.adults} adult${r.adults === 1 ? '' : 's'}${r.children ? `, ${r.children} child${r.children === 1 ? '' : 'ren'}` : ''}`)}
        ${field('Room', rooms.length ? rooms.join(', ') : sum.roomSummary)}
        ${field('Room type', sum.roomSummary)}
        ${field('Rate', plan ? t(lt(plan.name)) : null)}
        ${field('Arriving around', r.eta)}
      </section>
      <section class="money">
        <div><span>Stay total</span><b>${usd(sum.totalMinor)}</b></div>
        <div><span>Paid</span><b>${usd(sum.paidMinor)}</b></div>
        <div class="due"><span>Balance</span><b>${usd(sum.balanceMinor)}</b></div>
      </section>
      ${r.guestNotes ? `<p class="note"><span>Guest's requests</span>${esc(r.guestNotes)}</p>` : ''}
      <ul class="rules">
        <li>Check-out is by ${esc(time('hotel.checkOutTime', '10:30'))}; later on request, when the room is free.</li>
        <li>Valuables belong in the room safe or with the front desk; the hotel is not liable for items left elsewhere.</li>
        <li>The guest is responsible for the room and its contents during the stay, and for any charges signed to it.</li>
        <li>These details are kept as the law requires and used only for this stay and the hotel's guest register.</li>
      </ul>
      <section class="sign">
        <div><span>Guest's signature</span></div>
        <div><span>Date</span></div>
        <div><span>Checked in by</span></div>
      </section>
      ${docFooter(hotel, [])}`;
    const css = `
      h3 { margin: 6mm 0 2mm; font-size: 10.5px; letter-spacing: .14em; text-transform: uppercase; color: ${BRAND.copper}; }
      .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0 5mm; }
      .f { display: flex; flex-direction: column; gap: .8mm; padding: 2.2mm 0 1.6mm; border-bottom: 1px solid ${BRAND.line}; min-height: 10mm; }
      .f.w { grid-column: span 3; }
      .f span { font-size: 9.5px; letter-spacing: .1em; text-transform: uppercase; color: ${BRAND.muted}; font-weight: 700; }
      .f b { font-size: 13px; font-weight: 600; }
      .money { display: grid; grid-template-columns: repeat(3, 1fr); gap: 3mm; margin-top: 6mm; }
      .money div { padding: 3mm 4mm; background: ${BRAND.mist}; border-radius: 6px; }
      .money span { display: block; font-size: 9.5px; letter-spacing: .1em; text-transform: uppercase; color: ${BRAND.muted}; font-weight: 700; }
      .money b { font-size: 15px; font-variant-numeric: tabular-nums; } .money .due { background: #FFF4E8; } .money .due b { color: ${BRAND.copper}; }
      .note { margin: 4mm 0 0; padding: 3mm 4mm; border-left: 3px solid ${BRAND.copper}; background: #FFF8F1; font-size: 12px; }
      .note span { display: block; font-size: 9.5px; letter-spacing: .12em; text-transform: uppercase; font-weight: 800; color: ${BRAND.copper}; }
      .rules { margin: 6mm 0 0; padding-left: 4mm; font-size: 10.5px; color: ${BRAND.muted}; line-height: 1.55; }
      .sign { display: grid; grid-template-columns: 2fr 1fr 1.4fr; gap: 6mm; margin-top: 14mm; }
      .sign div { border-top: 1px solid ${BRAND.navy}; padding-top: 1.5mm; } .sign span { font-size: 10px; color: ${BRAND.muted}; }`;
    const nonce = randomBytes(16).toString('base64');
    return { html: docShell({ title: `${r.code} · Registration card`, nonce, narrow: false, body, css, autoprint }), nonce };
  }

  /** The guest register: everyone who stayed in a period, with the details the law asks for. */
  async register(from: string, to: string): Promise<GuestRegisterRowDTO[]> {
    if (from > to) throw badRequest('"From" must be on or before "to"');
    const rows = await this.prisma.reservation.findMany({
      where: { status: { in: ['IN_HOUSE', 'CHECKED_OUT'] }, arrival: { lte: day(to) }, departure: { gt: day(from) } },
      include: { contact: true, assignments: { include: { room: { select: { number: true } } } } },
      orderBy: [{ arrival: 'asc' }, { checkedInAt: 'asc' }],
      take: 5000,
    });
    return rows.map((r) => ({
      reservationId: r.id,
      code: r.code,
      guestName: r.contact.name,
      phone: r.contact.phone,
      email: r.contact.email,
      nationality: r.contact.nationality,
      idDocType: r.contact.idDocType,
      idDocLast4: r.contact.idDocLast4,
      arrival: iso(r.arrival),
      departure: iso(r.departure),
      checkedInAt: r.checkedInAt?.toISOString() ?? null,
      checkedOutAt: r.checkedOutAt?.toISOString() ?? null,
      rooms: [...new Set(r.assignments.map((a) => a.room.number))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
      adults: r.adults,
      children: r.children,
      status: r.status,
    }));
  }

  /** Pre-assign rooms before the guest arrives. */
  async assign(id: string, body: z.infer<typeof zAssignRoomsInput>, actor: AuthUser) {
    const numbers = await this.prisma.$transaction(async (tx) => {
      const r = await this.lock(tx, id);
      if (!['CONFIRMED', 'HELD'].includes(r.status)) throw badRequest('Rooms are given to upcoming bookings; use "move room" once the guest is in.');
      const today = hotelToday();
      const from = iso(r.arrival) < today ? today : iso(r.arrival);
      const rooms = await this.assignWithin(tx, r, body.assignments, { from, checkClean: from === today, allowDirty: true, actorId: actor.id });
      const list = rooms.map((x) => x.number).sort().join(', ');
      await this.booking.change(tx, id, 'rooms', `Room${rooms.length > 1 ? 's' : ''} ${list} given`, actor.id);
      return list;
    });
    await this.audit.record({ actor, action: 'desk.assign', entityType: 'Reservation', entityId: id, summary: `Assigned room(s) ${numbers}` });
    return this.booking.detail(id);
  }

  /* ───────── check-in ───────── */

  async checkIn(id: string, body: z.infer<typeof zCheckInInput>, actor: AuthUser) {
    const today = hotelToday();
    const pre = await this.prisma.reservation.findUnique({ where: { id } });
    if (!pre) throw notFound('Reservation');
    if (pre.status !== 'CONFIRMED' && pre.status !== 'HELD') throw badRequest(`A ${pre.status.toLowerCase().replace('_', ' ')} booking cannot be checked in`);
    if (iso(pre.arrival) > today) throw badRequest(`This guest arrives on ${iso(pre.arrival)}`);
    if (iso(pre.departure) <= today) throw badRequest('The stay has already ended. Mark it a no-show or change the dates.');
    if (body.payment) {
      if (!has(actor, 'payments:record')) throw forbidden('You cannot take payments');
      await this.booking.recordPayment(id, body.payment, actor);
    }
    // Still waiting for a deposit: "pay at check-out" confirms it now; the whole bill is settled on the way out.
    const now = body.payment ? await this.prisma.reservation.findUnique({ where: { id }, select: { status: true } }) : pre;
    if (now?.status === 'HELD') {
      if (!body.payLater) throw badRequest('This booking is still waiting for its deposit. Take a payment, or choose “pay at check-out”.');
      if (!has(actor, 'bookings:write')) throw forbidden('You cannot confirm a booking without its deposit');
      await this.booking.confirmHeld(id, 'checked in — pays at check-out', actor);
    }
    const numbers = await this.prisma.$transaction(async (tx) => {
      const r = await this.lock(tx, id);
      if (r.status !== 'CONFIRMED') throw conflict('Someone else just changed this booking. Refresh.');
      const list = body.assignments ?? r.assignments.map((a) => ({ reservationRoomId: a.reservationRoomId, roomId: a.roomId }));
      if (!list.length) throw badRequest('Choose a room first');
      const rooms = await this.assignWithin(tx, r, list, { from: today, checkClean: true, allowDirty: body.allowDirty, actorId: actor.id });
      const occupied = rooms.find((x) => x.hkStatus === 'OCCUPIED');
      if (occupied) throw conflict(`Room ${occupied.number} still has a guest in it`);
      await tx.room.updateMany({ where: { id: { in: rooms.map((x) => x.id) } }, data: { hkStatus: 'OCCUPIED' } });
      await tx.housekeepingTask.updateMany({ where: { roomId: { in: rooms.map((x) => x.id) }, date: day(today), status: { in: ['TODO', 'IN_PROGRESS'] }, kind: { in: ['DEPARTURE', 'INSPECTION'] } }, data: { status: 'SKIPPED', notes: 'Guest checked in before the clean was finished' } });
      await tx.reservation.update({ where: { id }, data: { status: 'IN_HOUSE', checkedInAt: new Date(), checkedInById: actor.id, version: { increment: 1 } } });
      const guest: Prisma.ContactUpdateInput = {};
      if (body.nationality) guest.nationality = body.nationality;
      if (body.idDocType) guest.idDocType = body.idDocType;
      if (body.idDocNumber) Object.assign(guest, { idDocNumberEnc: seal(body.idDocNumber), idDocLast4: last4(body.idDocNumber) });
      if (Object.keys(guest).length) await tx.contact.update({ where: { id: r.contactId }, data: guest });
      const nums = rooms.map((x) => x.number).sort().join(', ');
      const owes = r.totalMinor > r.paidMinor;
      await this.booking.change(tx, id, 'checked_in', `Checked in — room${rooms.length > 1 ? 's' : ''} ${nums}${body.allowDirty && rooms.some((x) => x.hkStatus === 'VACANT_DIRTY') ? ' (before cleaning)' : ''}${body.payLater && owes ? ` — pays ${this.booking.money(r.totalMinor - r.paidMinor, r.currency)} at check-out` : ''}`, actor.id);
      return nums;
    });
    await this.audit.record({ actor, action: 'desk.check_in', entityType: 'Reservation', entityId: id, summary: `Checked in ${pre.code} to ${numbers}${body.payLater ? ' (pays at check-out)' : ''}` });
    return this.booking.detail(id);
  }

  /* ───────── check-out ───────── */

  async checkOut(id: string, body: z.infer<typeof zCheckOutInput>, actor: AuthUser) {
    const today = hotelToday();
    const pre = await this.prisma.reservation.findUnique({ where: { id } });
    if (!pre) throw notFound('Reservation');
    if (pre.status !== 'IN_HOUSE') throw badRequest('Only a guest who is in the house can check out');
    if (body.writeOffReason && !has(actor, 'payments:refund')) throw forbidden('Only the owner or a manager can close a bill with money owed');
    // Bills still open at the restaurant, bar or anywhere else for this stay must be settled first (ADR-093).
    const open = await this.prisma.posOrder.findMany({
      where: { reservationId: id, status: { not: 'CANCELLED' }, settledAt: null, documentId: null, folioLineId: null },
      select: { orderNumber: true, totalMinor: true, currency: true, outlet: { select: { name: true } } },
    });
    if (open.length) {
      const list = open.map((o) => `${o.outlet.name} ${o.orderNumber} (${this.booking.money(o.totalMinor, o.currency)})`).join(', ');
      throw badRequest(`${open.length === 1 ? 'A bill is' : `${open.length} bills are`} still open for this guest: ${list}. Add ${open.length === 1 ? 'it' : 'them'} to the room bill or take payment at the till first.`, [{ path: 'openBills', message: String(open.length) }]);
    }
    if (body.payment) {
      if (!has(actor, 'payments:record')) throw forbidden('You cannot take payments');
      await this.booking.recordPayment(id, body.payment, actor);
    }
    const out = await this.prisma.$transaction(async (tx) => {
      const r = await this.lock(tx, id);
      if (r.status !== 'IN_HOUSE') throw conflict('Someone else just checked this guest out. Refresh.');
      const balance = r.totalMinor - r.paidMinor;
      if (balance > 0n && !body.writeOffReason) throw badRequest(`${this.booking.money(balance, r.currency)} is still owed. Take the balance first.`, [{ path: 'payment.amount', message: 'Balance outstanding' }]);
      if (balance > 0n) {
        await tx.folioLine.create({ data: { folioId: r.folio!.id, kind: 'ADJUSTMENT', description: `Written off: ${body.writeOffReason}`, date: day(today), amountMinor: -balance, postedById: actor.id } });
        await tx.reservation.update({ where: { id }, data: { totalMinor: { decrement: balance } } });
      }
      // Leaving early frees the rest of the nights for sale; the nights stay charged unless someone credits them.
      const early = today < iso(r.departure);
      if (early) for (const rr of r.rooms) await this.inventory.release(tx, rr.roomTypeId, nightsOf(today, iso(r.departure)), rr.quantity, 'sold');
      for (const a of r.assignments) {
        const end = today < iso(a.toDate) ? (today > iso(a.fromDate) ? today : null) : null;
        await tx.roomAssignment.update({ where: { id: a.id }, data: { releasedAt: new Date(), ...(end ? { toDate: day(end) } : {}) } });
        await tx.room.update({ where: { id: a.roomId }, data: { hkStatus: 'VACANT_DIRTY' } });
        const arriving = await tx.roomAssignment.count({ where: { roomId: a.roomId, releasedAt: null, fromDate: day(today) } });
        await this.rack.ensureTask(a.roomId, today, 'DEPARTURE', tx, { priority: arriving ? 2 : 1 });
        await tx.housekeepingTask.updateMany({ where: { roomId: a.roomId, date: day(today), kind: 'STAYOVER', status: 'TODO' }, data: { status: 'SKIPPED', notes: 'Guest checked out' } });
      }
      await tx.reservation.update({ where: { id }, data: { status: 'CHECKED_OUT', checkedOutAt: new Date(), checkedOutById: actor.id, version: { increment: 1 } } });
      await tx.folio.update({ where: { id: r.folio!.id }, data: { isClosed: true } });
      if (body.feedback) { const rating = body.feedback.score === 'GOOD' ? 5 : body.feedback.score === 'OK' ? 3 : 1; await tx.feedback.upsert({ where: { reservationId: id }, create: { reservationId: id, score: body.feedback.score, rating, comment: body.feedback.comment ?? null, source: 'DESK_TABLET' }, update: { score: body.feedback.score, rating, comment: body.feedback.comment ?? null } }); }
      await this.booking.change(tx, id, 'checked_out', `Checked out${early ? ` early (was due ${iso(r.departure)})` : ''}${balance > 0n ? ` — ${this.booking.money(balance, r.currency)} written off` : ''}`, actor.id);
      return { r, early };
    });
    // The numbered final bill, ready to print at the desk.
    await this.documents.invoice(id, actor, undefined, { refresh: true }).catch((e) => this.log.error(`invoice for ${pre.code}: ${(e as Error).message}`));
    await this.audit.record({ actor, action: 'desk.check_out', entityType: 'Reservation', entityId: id, summary: `Checked out ${pre.code}${out.early ? ' (early)' : ''}` });

    // 1. Immediate notification to the Client (Guest) via Email / SMS / WhatsApp
    // …with the rate-your-stay link, unless they already rated at the desk.
    if (!(await this.prisma.feedback.count({ where: { reservationId: id } }))) await this.messaging.forReservation('stay.thank_you', id).catch(() => undefined);

    // 2. Automated notifications to Housekeeping & the Hotel Hierarchy (Owner & Managers)
    const roomNumbers = out.r.assignments.map((a) => a.room.number).sort().join(', ') || 'Unassigned';
    const guestName = out.r.contact?.name || 'Guest';
    const settledAmountStr = this.booking.money(out.r.totalMinor, out.r.currency);

    await this.prisma.staffAnnouncement
      .create({
        data: {
          title: `Departure Check-Out: Room ${roomNumbers} (${out.r.code})`,
          body: `${guestName} (${out.r.code}) has checked out of Room ${roomNumbers} (processed by ${actor.name}). Final folio settled at ${settledAmountStr}. Room status set to VACANT_DIRTY — Housekeeping departure turnover required immediately.`,
          department: 'HOUSEKEEPING',
          isPinned: false,
          authorId: actor.id,
          authorName: actor.name,
        },
      })
      .catch((e) => this.log.warn(`checkout announcement failed: ${(e as Error).message}`));

    const rulesRow = await this.prisma.setting.findUnique({ where: { key: 'notifications.rules' } }).catch(() => null);
    const savedRules = Array.isArray(rulesRow?.value) ? (rulesRow!.value as Record<string, unknown>[]) : [];
    const checkoutRule = savedRules.find((r) => r.id === 'GUEST_CHECK_OUT');
    const targetRoles = Array.isArray(checkoutRule?.roles)
      ? (checkoutRule.roles as string[])
      : ['OWNER', 'MANAGER', 'HOUSEKEEPING', 'DESK', 'ACCOUNTANT'];
    const targetUserIds = Array.isArray(checkoutRule?.recipientUserIds)
      ? (checkoutRule.recipientUserIds as string[])
      : [];
    const customEmails = Array.isArray(checkoutRule?.customEmails)
      ? (checkoutRule.customEmails as string[])
      : [];
    const emailAllowed = checkoutRule?.emailEnabled !== false;

    if (emailAllowed) {
      const staffRecipients = await this.prisma.user
        .findMany({
          where: {
            status: 'ACTIVE',
            deletedAt: null,
            OR: [
              { role: { in: targetRoles as never[] } },
              ...(targetUserIds.length > 0 ? [{ id: { in: targetUserIds } }] : []),
            ],
          },
          select: { email: true, name: true, role: true },
        })
        .catch(() => []);

      const recipientMap = new Map<string, { email: string; role: string }>();
      for (const s of staffRecipients) {
        if (s.email) recipientMap.set(s.email.toLowerCase(), { email: s.email, role: s.role });
      }
      for (const ce of customEmails) {
        if (ce && ce.includes('@') && !recipientMap.has(ce.toLowerCase())) {
          recipientMap.set(ce.toLowerCase(), { email: ce, role: 'MANAGER' });
        }
      }

      for (const staff of recipientMap.values()) {
        const isHk = staff.role === 'HOUSEKEEPING';
        await this.notifications
          .email({
            to: staff.email,
            subject: isHk
              ? `[Housekeeping Action] Room ${roomNumbers} Checked Out — Departure Clean Required`
              : `[Check-Out Alert] ${guestName} (${out.r.code}) · Room ${roomNumbers} · ${settledAmountStr}`,
            heading: isHk
              ? `Room ${roomNumbers} Vacated — Departure Clean Queued`
              : `Guest Check-Out Completed (${out.r.code})`,
            paragraphs: [
              isHk
                ? `${guestName} has just checked out of Room ${roomNumbers}. The room is now marked VACANT_DIRTY and prioritized on the Housekeeping Queue.`
                : `${guestName} has been checked out of Room ${roomNumbers} by ${actor.name}. Final folio & receipt settled.`,
            ],
            facts: [
              ['Reservation', out.r.code],
              ['Guest', guestName],
              ['Room(s) Vacated', roomNumbers],
              ['Final Settled Total', settledAmountStr],
              ['Checked Out By', actor.name],
              ['Housekeeping Status', 'VACANT_DIRTY (Departure Task Created)'],
            ],
            action: {
              label: isHk ? 'Open Housekeeping Queue' : 'Open The House Dashboard',
              url: `${env.ADMIN_URL}/${isHk ? 'housekeeping' : 'desk'}`,
            },
            footnote: 'Automated Reberon Hotel Hierarchy & Housekeeping Dispatch.',
          })
          .catch(() => undefined);
      }
    }

    return this.booking.detail(id);
  }



  /* ───────── a stay nobody checked in or out ───────── */

  /**
   * The guest came, stayed and left, but the booking was never checked in (typed in
   * after they arrived) — so it shows as an overdue arrival and still holds its rooms.
   * Records the check-in and check-out together: the nights stay sold and charged,
   * the rooms are released, the bill is closed and its final invoice issued.
   */
  async recordStay(id: string, body: z.infer<typeof zRecordStayInput>, actor: AuthUser) {
    const today = hotelToday();
    const pre = await this.prisma.reservation.findUnique({ where: { id } });
    if (!pre) throw notFound('Reservation');
    if (pre.status === 'HELD') throw badRequest('This booking is still waiting for its deposit — confirm it (or take the payment) first.');
    if (pre.status !== 'CONFIRMED') throw badRequest(`A ${pre.status.toLowerCase().replace('_', ' ')} booking cannot be recorded as a past stay`);
    if (iso(pre.arrival) > today) throw badRequest(`This guest arrives on ${iso(pre.arrival)}`);
    if (body.writeOffReason && !has(actor, 'payments:refund')) throw forbidden('Only the owner or a manager can close a bill with money owed');
    const now = new Date();
    // Kampala is UTC+3 all year.
    const at = (d: string, hh: number) => new Date(`${d}T${String(hh).padStart(2, '0')}:00:00+03:00`);
    const outAt = body.checkedOutAt ? new Date(body.checkedOutAt) : iso(pre.departure) < today ? at(iso(pre.departure), 11) : now;
    let inAt = body.checkedInAt ? new Date(body.checkedInAt) : at(iso(pre.arrival), 14);
    if (!body.checkedInAt && inAt > outAt) inAt = new Date(outAt.getTime() - 60_000);
    if (outAt > new Date(now.getTime() + 5 * 60_000)) throw badRequest('The check-out time cannot be in the future');
    if (inAt >= outAt) throw badRequest('The guest must arrive before they leave');
    if (body.payment) {
      if (!has(actor, 'payments:record')) throw forbidden('You cannot take payments');
      await this.booking.recordPayment(id, body.payment, actor);
    }
    const out = await this.prisma.$transaction(async (tx) => {
      const r = await this.lock(tx, id);
      if (r.status !== 'CONFIRMED') throw conflict('Someone else just changed this booking. Refresh.');
      const balance = r.totalMinor - r.paidMinor;
      if (balance > 0n && !body.writeOffReason) throw badRequest(`${this.booking.money(balance, r.currency)} is still owed. Take the balance first.`, [{ path: 'payment.amount', message: 'Balance outstanding' }]);
      if (balance > 0n) {
        await tx.folioLine.create({ data: { folioId: r.folio!.id, kind: 'ADJUSTMENT', description: `Written off: ${body.writeOffReason}`, date: day(today), amountMinor: -balance, postedById: actor.id } });
        await tx.reservation.update({ where: { id }, data: { totalMinor: { decrement: balance } } });
      }
      // Left before the booked departure: the remaining nights go back on sale (still charged unless credited).
      const leftOn = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(outAt);
      const from = leftOn > iso(r.arrival) ? leftOn : today;
      const early = from < iso(r.departure);
      if (early) for (const rr of r.rooms) await this.inventory.release(tx, rr.roomTypeId, nightsOf(from, iso(r.departure)), rr.quantity, 'sold');
      const freed: string[] = [];
      for (const a of r.assignments) {
        const end = early && from > iso(a.fromDate) && from < iso(a.toDate) ? from : null;
        await tx.roomAssignment.update({ where: { id: a.id }, data: { releasedAt: now, ...(end ? { toDate: day(end) } : {}) } });
        // Somebody else already in the room (or it was cleaned since) — leave its status alone.
        const other = await tx.roomAssignment.count({ where: { roomId: a.roomId, releasedAt: null, reservation: { status: 'IN_HOUSE' } } });
        if (other) continue;
        if (a.room.hkStatus === 'OCCUPIED') {
          await tx.room.update({ where: { id: a.roomId }, data: { hkStatus: 'VACANT_DIRTY' } });
          await this.rack.ensureTask(a.roomId, today, 'DEPARTURE', tx, { priority: 1 });
        }
        freed.push(a.room.number);
      }
      await tx.reservation.update({
        where: { id },
        data: { status: 'CHECKED_OUT', checkedInAt: inAt, checkedInById: actor.id, checkedOutAt: outAt, checkedOutById: actor.id, version: { increment: 1 }, ...(body.note ? { staffNotes: `${r.staffNotes ? `${r.staffNotes}\n` : ''}${body.note}` } : {}) },
      });
      if (r.folio) await tx.folio.update({ where: { id: r.folio.id }, data: { isClosed: true } });
      const when = (d: Date) => d.toLocaleString('en-GB', { timeZone: 'Africa/Kampala', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
      await this.booking.change(tx, id, 'checked_out', `Stay recorded after the guest left — arrived ${when(inAt)}, left ${when(outAt)}${freed.length ? `; room${freed.length > 1 ? 's' : ''} ${freed.sort().join(', ')} released` : ''}${balance > 0n ? ` — ${this.booking.money(balance, r.currency)} written off` : ''}`, actor.id);
      return { r, inAt, outAt };
    });
    await this.documents.invoice(id, actor, undefined, { refresh: true }).catch((e) => this.log.error(`invoice for ${pre.code}: ${(e as Error).message}`));
    await this.audit.record({ actor, action: 'desk.record_stay', entityType: 'Reservation', entityId: id, summary: `Recorded the stay of ${pre.code} after the guest left (in ${out.inAt.toISOString()}, out ${out.outAt.toISOString()})` });
    await this.rack.syncToday().catch(() => undefined);
    return this.booking.detail(id);
  }

  /* ───────── no-show ───────── */

  async noShow(id: string, note: string | undefined, actor: AuthUser) {
    const today = hotelToday();
    const out = await this.prisma.$transaction(async (tx) => {
      const r = await this.lock(tx, id);
      if (r.status !== 'CONFIRMED') throw badRequest('Only a confirmed booking that never arrived can be a no-show');
      if (iso(r.arrival) > today) throw badRequest('The guest is not due yet');
      const from = iso(r.arrival) > today ? iso(r.arrival) : today;
      if (from < iso(r.departure)) for (const rr of r.rooms) await this.inventory.release(tx, rr.roomTypeId, nightsOf(from, iso(r.departure)), rr.quantity, 'sold');
      await tx.roomAssignment.updateMany({ where: { reservationId: id, releasedAt: null }, data: { releasedAt: new Date() } });
      // Stay charges are reversed; what was paid is kept as the no-show charge.
      await tx.folioLine.create({ data: { folioId: r.folio!.id, kind: 'ADJUSTMENT', description: 'No-show — stay charges reversed', date: day(today), amountMinor: -r.totalMinor, postedById: actor.id } });
      if (r.paidMinor > 0n) await tx.folioLine.create({ data: { folioId: r.folio!.id, kind: 'ADJUSTMENT', description: 'No-show charge (payments kept)', date: day(today), amountMinor: r.paidMinor, postedById: actor.id } });
      await tx.reservation.update({ where: { id }, data: { status: 'NO_SHOW', totalMinor: r.paidMinor, version: { increment: 1 }, ...(note ? { staffNotes: `${r.staffNotes ? `${r.staffNotes}\n` : ''}No-show: ${note}` } : {}) } });
      await this.booking.change(tx, id, 'no_show', `Marked no-show${r.paidMinor > 0n ? ` — ${this.booking.money(r.paidMinor, r.currency)} kept` : ''}${note ? `: ${note}` : ''}`, actor.id);
      return r;
    });
    await this.audit.record({ actor, action: 'desk.no_show', entityType: 'Reservation', entityId: id, summary: `No-show ${out.code}` });
    await this.rack.syncToday();
    return this.booking.detail(id);
  }

  /* ───────── move room ───────── */

  /** Every room the guest could be moved to, their own type first (ADR-094: other types allowed). */
  async moveOptions(id: string): Promise<MoveOptionDTO[]> {
    const r = await this.prisma.reservation.findUnique({ where: { id }, include: { rooms: true } });
    if (!r) throw notFound('Reservation');
    const today = hotelToday();
    const from = iso(r.arrival) < today ? today : iso(r.arrival);
    const to = iso(r.departure) > from ? iso(r.departure) : iso(new Date(day(from).getTime() + 86_400_000));
    const [types, names] = await Promise.all([
      this.prisma.roomType.findMany({ where: { deletedAt: null }, orderBy: { order: 'asc' } }),
      this.booking.roomTypeNames(),
    ]);
    const mine = new Set(r.rooms.map((x) => x.roomTypeId));
    const out = await Promise.all(
      types.map(async (t) => ({
        roomTypeId: t.id,
        name: names.get(t.id) ?? 'Room',
        sameType: mine.has(t.id),
        sleeps: t.sleepsAdults + t.sleepsChildren,
        rooms: await this.rack.candidates(t.id, from, to, r.id),
      })),
    );
    return out.filter((t) => t.rooms.length).sort((a, b) => Number(b.sameType) - Number(a.sameType));
  }

  /** The nights that move and what they cost, booked vs. at the new room type's rate. Shared by the quote and the move. */
  private async movePlan(db: Tx | PrismaService, id: string, fromRoomId: string, toRoomId: string) {
    const r = await db.reservation.findUnique({ where: { id }, include: { rooms: true, folio: true, assignments: { where: { releasedAt: null }, include: { room: true } } } });
    if (!r) throw notFound('Reservation');
    if (r.status !== 'IN_HOUSE') throw badRequest('Move room is for guests in the house; before arrival, give a room or change the booking.');
    const current = r.assignments.find((a) => a.roomId === fromRoomId);
    if (!current) throw badRequest('The guest is not in that room');
    const to = await db.room.findUnique({ where: { id: toRoomId } });
    if (!to?.isActive) throw notFound('Room');
    const rr = r.rooms.find((x) => x.id === current.reservationRoomId)!;
    const sameType = to.roomTypeId === current.room.roomTypeId;
    const names = await this.booking.roomTypeNames();
    const today = hotelToday();
    const start = iso(r.arrival) > today ? iso(r.arrival) : today;
    const nights = start < iso(r.departure) ? nightsOf(start, iso(r.departure)) : [];
    const booked = new Map((rr.nightly as { date: string; amountMinor: string }[]).map((n) => [n.date, BigInt(n.amountMinor)]));
    const bookedMinor = nights.reduce((a, n) => a + (booked.get(n) ?? 0n), 0n);
    let blocked: string | null = null;
    const fresh = new Map<string, bigint>();
    let missing: string[] = [];
    if (!sameType) {
      const type = await db.roomType.findUnique({ where: { id: to.roomTypeId } });
      if (!type || type.deletedAt) blocked = `Room ${to.number} belongs to a room type that is no longer sold`;
      else if (r.adults > type.sleepsAdults || r.adults + r.children > type.sleepsAdults + type.sleepsChildren) blocked = `${names.get(to.roomTypeId) ?? 'That room type'} sleeps up to ${type.sleepsAdults + type.sleepsChildren}; this booking is for ${r.adults + r.children}`;
      else if (rr.quantity > 1) blocked = `This booking holds ${rr.quantity} ${names.get(rr.roomTypeId) ?? ''} rooms. To move one of them to another type, change the booking first.`;
      if (nights.length) {
        const rates = await db.rate.findMany({ where: { ratePlanId: r.ratePlanId, roomTypeId: to.roomTypeId, currency: r.currency, date: { in: nights.map(day) } } });
        for (const x of rates) fresh.set(iso(x.date), x.amountMinor);
        missing = nights.filter((n) => !fresh.has(n));
      }
    }
    const newRateMinor = !sameType && !missing.length ? nights.reduce((a, n) => a + fresh.get(n)!, 0n) : null;
    return { r, current, to, rr, sameType, nights, booked, fresh, bookedMinor, newRateMinor, missing, blocked, fromType: names.get(current.room.roomTypeId) ?? 'Room', toType: names.get(to.roomTypeId) ?? 'Room' };
  }

  async moveQuote(id: string, fromRoomId: string, toRoomId: string): Promise<MoveQuoteDTO> {
    const p = await this.movePlan(this.prisma, id, fromRoomId, toRoomId);
    return {
      sameType: p.sameType,
      fromType: p.fromType,
      toType: p.toType,
      currency: p.r.currency,
      nights: p.nights,
      bookedMinor: p.bookedMinor.toString(),
      newRateMinor: p.newRateMinor?.toString() ?? null,
      missingRateNights: p.missing,
      deltaMinor: p.newRateMinor === null ? null : (p.newRateMinor - p.bookedMinor).toString(),
      totalNowMinor: p.r.totalMinor.toString(),
      paidMinor: p.r.paidMinor.toString(),
      blocked: p.blocked,
    };
  }

  async move(id: string, body: z.infer<typeof zMoveRoomInput>, actor: AuthUser) {
    const today = hotelToday();
    const summary = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, id);
      const p = await this.movePlan(tx, id, body.fromRoomId, body.toRoomId);
      const { r, current, to, rr } = p;
      if (['OCCUPIED', 'BLOCKED', 'OUT_OF_ORDER'].includes(to.hkStatus)) throw conflict(`Room ${to.number} is not free`);
      if (to.hkStatus === 'VACANT_DIRTY' && !body.allowDirty) throw conflict(`Room ${to.number} has not been cleaned yet`);
      const extra: string[] = [];
      if (!p.sameType) {
        // Another room type (ADR-094): the booking follows the guest — availability, and the price if asked.
        if (p.blocked) throw badRequest(p.blocked);
        const reprice = body.pricing === 'NEW_RATE';
        if (reprice && p.newRateMinor === null) throw badRequest(`No ${r.currency} price for ${p.toType} on this rate for ${p.missing.slice(0, 3).join(', ')}${p.missing.length > 3 ? '…' : ''}. Set it in Calendar & Rates, or keep the booked price.`);
        const delta = reprice ? p.newRateMinor! - p.bookedMinor : 0n;
        if (delta < 0n && !has(actor, 'payments:refund')) throw forbidden('The new room is cheaper: only the owner or a manager can lower the bill. Keep the booked price, or ask them.');
        if (p.nights.length) {
          await this.inventory.release(tx, rr.roomTypeId, p.nights, 1, 'sold');
          try {
            await this.inventory.sell(tx, to.roomTypeId, p.nights, 1);
          } catch (e) {
            if (e instanceof InventoryUnavailable) throw conflict(`No ${p.toType} room is free on some of the remaining nights`);
            throw e;
          }
        }
        const nightly = (rr.nightly as { date: string; amountMinor: string }[]).map((n) => (reprice && p.fresh.has(n.date) ? { date: n.date, amountMinor: p.fresh.get(n.date)!.toString() } : n));
        await tx.reservationRoom.update({ where: { id: rr.id }, data: { roomTypeId: to.roomTypeId, nightly } });
        if (reprice && p.nights.length && delta !== 0n) {
          const folioId = r.folio!.id;
          await tx.folioLine.create({ data: { folioId, kind: 'ADJUSTMENT', description: `Moved to ${p.toType} — ${p.nights.length} night${p.nights.length === 1 ? '' : 's'} of ${p.fromType} reversed`, date: day(today), amountMinor: -p.bookedMinor, postedById: actor.id } });
          await tx.folioLine.createMany({
            data: p.nights.map((n) => ({ folioId, kind: 'ROOM' as const, description: `${p.toType} × 1 — room ${to.number}`, date: day(n), quantity: 1, amountMinor: p.fresh.get(n)!, postedById: actor.id })),
          });
          await tx.reservation.update({ where: { id }, data: { totalMinor: { increment: delta } } });
        }
        extra.push(
          reprice
            ? `${p.fromType} → ${p.toType}; ${p.nights.length} night(s) now ${this.booking.money(p.newRateMinor!, r.currency)} (${delta >= 0n ? '+' : '−'}${this.booking.money(delta < 0n ? -delta : delta, r.currency)})`
            : `${p.fromType} → ${p.toType} at the booked price`,
        );
      }
      if (today > iso(current.fromDate)) await tx.roomAssignment.update({ where: { id: current.id }, data: { toDate: day(today), releasedAt: new Date() } });
      else await tx.roomAssignment.update({ where: { id: current.id }, data: { releasedAt: new Date() } });
      try {
        await tx.roomAssignment.create({ data: { reservationId: id, reservationRoomId: current.reservationRoomId, roomId: to.id, fromDate: day(today), toDate: day(iso(r.departure) > today ? iso(r.departure) : iso(new Date(day(today).getTime() + 86_400_000))), createdById: actor.id } });
      } catch (e) {
        if (isExclusion(e)) throw conflict(`Room ${to.number} is given to another booking on some of these nights`);
        throw e;
      }
      await tx.room.update({ where: { id: current.roomId }, data: { hkStatus: 'VACANT_DIRTY' } });
      await tx.room.update({ where: { id: to.id }, data: { hkStatus: 'OCCUPIED' } });
      await this.rack.ensureTask(current.roomId, today, 'DEPARTURE', tx, { priority: 1, notes: `Guest moved to ${to.number}` });
      await tx.reservation.update({ where: { id }, data: { version: { increment: 1 } } });
      const s = `Moved from ${current.room.number} to ${to.number}${extra.length ? ` (${extra.join('; ')})` : ''}: ${body.reason}`;
      await this.booking.change(tx, id, 'moved', s, actor.id);
      return s;
    });
    await this.audit.record({ actor, action: 'desk.move', entityType: 'Reservation', entityId: id, summary });
    await this.rack.syncToday().catch(() => undefined);
    return this.booking.detail(id);
  }

  /* ───────── room charges on/off ───────── */

  async setRoomCharges(id: string, allowed: boolean, reason: string | undefined, actor: AuthUser) {
    const r = await this.prisma.reservation.findUnique({ where: { id }, select: { code: true, roomChargesAllowed: true } });
    if (!r) throw notFound('Reservation');
    if (r.roomChargesAllowed !== allowed) {
      await this.prisma.$transaction(async (tx) => {
        await tx.reservation.update({ where: { id }, data: { roomChargesAllowed: allowed, version: { increment: 1 } } });
        await this.booking.change(tx, id, 'room_charges', `${allowed ? 'Room charges allowed again' : 'Room charges stopped — the tills take payment instead'}${reason ? `: ${reason}` : ''}`, actor.id);
      });
      await this.audit.record({ actor, action: 'desk.room_charges', entityType: 'Reservation', entityId: id, summary: `${allowed ? 'Allowed' : 'Stopped'} room charges on ${r.code}${reason ? ` (${reason})` : ''}` });
    }
    return this.booking.detail(id);
  }

  /* ───────── folio ───────── */

  async charge(id: string, body: z.infer<typeof zFolioChargeInput>, actor: AuthUser) {
    if (body.credit && !has(actor, 'payments:refund')) throw forbidden('Only the owner or a manager can take money off a bill');
    const amount = body.credit ? -body.amount : body.amount;
    const r = await this.prisma.$transaction(async (tx) => {
      const r = await this.lock(tx, id);
      if (!['CONFIRMED', 'IN_HOUSE'].includes(r.status)) throw badRequest('Charges go on an open bill (confirmed or in the house)');
      if (amount < 0n && r.totalMinor + amount < 0n) throw badRequest('That credit is more than the bill');
      await tx.folioLine.create({ data: { folioId: r.folio!.id, kind: body.credit ? 'ADJUSTMENT' : body.kind, description: body.description, date: day(hotelToday()), amountMinor: amount, postedById: actor.id } });
      await tx.reservation.update({ where: { id }, data: { totalMinor: { increment: amount }, version: { increment: 1 } } });
      await this.booking.change(tx, id, body.credit ? 'credit' : 'charge', `${body.credit ? 'Credit' : 'Charge'}: ${body.description} ${this.booking.money(body.amount, r.currency)}`, actor.id);
      return r;
    });
    await this.audit.record({ actor, action: body.credit ? 'folio.credit' : 'folio.charge', entityType: 'Reservation', entityId: id, summary: `${body.credit ? 'Credited' : 'Charged'} ${this.booking.money(body.amount, r.currency)} on ${r.code}: ${body.description}` });
    return this.booking.detail(id);
  }

  async patchGuestRequest(id: string, status: 'ACCEPTED' | 'DONE' | 'DECLINED', actor: AuthUser) {
    const gr = await this.prisma.guestRequest.findUnique({ where: { id }, include: { reservation: true } });
    if (!gr) throw notFound('Guest request');
    await this.prisma.guestRequest.update({ where: { id }, data: { status } });
    await this.audit.record({
      actor,
      action: 'desk.guest_request',
      entityType: 'Reservation',
      entityId: gr.reservationId,
      summary: `Guest request (${gr.kind}) on ${gr.reservation.code} → ${status}`,
    });
    return { ok: true };
  }
}
