import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import {
  OCCASION_EXPECTED,
  OCCASION_STATUS_LABELS,
  depositDue,
  kampalaLocal,
  linesTotal,
  normalizeReservationNumber,
  zOccasionConfig,
  type MediaRef,
  type OccasionAdminDTO,
  type OccasionBannerDTO,
  type OccasionBannerState,
  type OccasionConfig,
  type OccasionDay,
  type OccasionDayPlan,
  type OccasionInput,
  type OccasionLine,
  type OccasionMineDTO,
  type OccasionPaymentDTO,
  type OccasionPaymentStatus,
  type OccasionPayMethod,
  type OccasionPick,
  type OccasionPublicDTO,
  type OccasionReservationAdminDTO,
  type OccasionReservationDTO,
  type OccasionRowDTO,
  type OccasionStatus,
  type zOccasionChangeInput,
  type zOccasionClaimInput,
  type zOccasionPaymentInput,
  type zOccasionReserveInput,
  type zOccasionStaffInput,
  type zOccasionStatusInput,
} from '@reberon/contracts';
import { formatMoney, normalizePhone } from '@reberon/utils';
import type { Occasion, OccasionPayment, OccasionReservation, Prisma } from '@reberon/db';
import type { z } from 'zod';
import { PrismaService } from '../../common/prisma.service.js';
import { RedisService } from '../../common/redis.service.js';
import { AuditService } from '../../common/audit.service.js';
import type { AuthUser } from '../../common/auth.js';
import { badRequest, conflict, notFound } from '../../common/errors.js';
import { Events } from '../../common/events.js';
import { env } from '../../config.js';
import { toMediaRef } from '../content/mappers.js';
import { NotificationsService } from '../notifications/notifications.service.js';

type Tx = Prisma.TransactionClient;
type Row = OccasionReservation & { payments: OccasionPayment[] };
type GuestFields = z.infer<typeof zOccasionStaffInput>;

const EXPECTED = [...OCCASION_EXPECTED] as string[];
/** Same words whether the number, the phone or both are wrong: nobody learns which numbers exist. */
const NOT_FOUND_TEXT = 'We could not find a reservation with that number and phone. Check both, or call us.';
const mac = (what: string) => createHmac('sha256', env.JWT_SECRET).update(what).digest('base64url').slice(0, 22);
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const ugx = (v: bigint) => formatMoney(v, 'UGX');
const guests = (n: number) => `${n} guest${n === 1 ? '' : 's'}`;
/** The day is over at 6 am the next morning: a New Year's Eve party runs past midnight. */
const dayEnds = (d: Pick<OccasionDay, 'date'>) => new Date(kampalaLocal(`${d.date}T06:00`).getTime() + 86_400_000);
const dayText = (d: OccasionDay) => {
  const date = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Kampala' }).format(kampalaLocal(`${d.date}T12:00`));
  return `${d.label}: ${date}${d.time ? `, ${d.time}` : ''}`;
};
const isUnique = (e: unknown) => (e as { code?: string }).code === 'P2002';

/** Reservations for special days (ADR-113). */
@Injectable()
export class OccasionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly events: EventEmitter2,
  ) {}

  /* ───────────── Shapes ───────────── */

  private config(o: Occasion): OccasionConfig {
    return zOccasionConfig.parse(o.config);
  }

  private paid(r: Row) {
    return r.payments.filter((p) => p.status === 'CONFIRMED').reduce((t, p) => t + p.amountMinor, 0n);
  }

  private base(r: Row): OccasionReservationDTO {
    const paid = this.paid(r);
    return {
      id: r.id,
      number: r.number,
      dayId: r.dayId,
      partySize: r.partySize,
      name: r.name,
      phone: r.phone,
      email: r.email,
      note: r.note,
      lines: r.lines as unknown as OccasionLine[],
      totalMinor: r.totalMinor.toString(),
      depositMinor: r.depositMinor.toString(),
      paidMinor: paid.toString(),
      balanceMinor: (r.totalMinor - paid).toString(),
      status: r.status as OccasionStatus,
      arrivedGuests: r.arrivedGuests,
      arrivedAt: r.arrivedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  private payment(p: OccasionPayment): OccasionPaymentDTO {
    return {
      id: p.id,
      method: p.method as OccasionPayMethod,
      amountMinor: p.amountMinor.toString(),
      reference: p.reference,
      payerPhone: p.payerPhone,
      note: p.note,
      status: p.status as OccasionPaymentStatus,
      recordedByName: p.recordedByName,
      createdAt: p.createdAt.toISOString(),
    };
  }

  /** The guest's key to their own reservation: nothing else opens it from outside. */
  private token(r: Pick<OccasionReservation, 'id' | 'number'>) {
    return `${r.number}.${mac(`occasion-reservation:${r.id}`)}`;
  }
  private link(r: Pick<OccasionReservation, 'id' | 'number'>) {
    return `${env.MENU_URL}/r/${this.token(r)}`;
  }

  private canEdit(r: OccasionReservation, c: OccasionConfig) {
    const day = c.days.find((d) => d.id === r.dayId);
    const now = new Date();
    return (r.status === 'PENDING' || r.status === 'CONFIRMED') && !!day && now < dayEnds(day) && (!c.editUntil || now < kampalaLocal(c.editUntil));
  }

  private mine(r: Row, c: OccasionConfig): OccasionMineDTO {
    return {
      ...this.base(r),
      token: this.token(r),
      canEdit: this.canEdit(r, c),
      payments: r.payments
        .filter((p) => p.status !== 'VOID')
        .map((p) => ({ id: p.id, amountMinor: p.amountMinor.toString(), reference: p.reference, status: p.status as OccasionPaymentStatus, createdAt: p.createdAt.toISOString() })),
    };
  }

  private async cover(id: string | null): Promise<MediaRef | null> {
    if (!id) return null;
    const m = await this.prisma.mediaAsset.findUnique({ where: { id } });
    return m && !m.deletedAt ? toMediaRef(m) : null;
  }

  /* ───────────── What guests see ───────────── */

  private async reservedByDay(tx: Tx, occasionId: string, except?: string) {
    const rows = await tx.occasionReservation.groupBy({ by: ['dayId'], where: { occasionId, status: { in: EXPECTED }, ...(except ? { id: { not: except } } : {}) }, _sum: { partySize: true } });
    return new Map(rows.map((r) => [r.dayId, r._sum.partySize ?? 0]));
  }

  private closedReason(o: Occasion, c: OccasionConfig): string | null {
    const now = new Date();
    if (!o.isOpen) return 'Reservations are not open.';
    if (c.closesAt && now >= kampalaLocal(c.closesAt)) return 'Reservations have closed. Please call us — we may still have room.';
    if (!c.days.some((d) => d.isOpen && now < dayEnds(d))) return 'Reservations have closed.';
    return null;
  }

  private async toPublic(o: Occasion, preview: boolean): Promise<OccasionPublicDTO> {
    const c = this.config(o);
    const taken = await this.reservedByDay(this.prisma, o.id);
    const reason = this.closedReason(o, c);
    const { days, coverId, banner: _b, ...rest } = c;
    return {
      slug: o.slug,
      name: o.name,
      preview: preview && !o.isOpen,
      isOpen: !reason,
      closedReason: reason,
      config: {
        ...rest,
        options: rest.options.filter((x) => x.isAvailable),
        days: days.map(({ capacity, walkIns: _w, ...d }) => ({ ...d, left: capacity === null ? null : Math.max(0, capacity - (taken.get(d.id) ?? 0)), isPast: new Date() >= dayEnds(d) })),
      },
      cover: await this.cover(coverId),
    };
  }

  /** The next special day taking reservations, for the menu's banner and /reserve. */
  async current(): Promise<OccasionPublicDTO | null> {
    const open = await this.prisma.occasion.findMany({ where: { isOpen: true } });
    const next = open
      .map((o) => ({ o, c: this.config(o) }))
      .filter(({ o, c }) => !this.closedReason(o, c))
      .sort((a, b) => firstDay(a.c).localeCompare(firstDay(b.c)))[0];
    return next ? this.toPublic(next.o, false) : null;
  }

  /* ───────────── The banner on the website (ADR-114) ───────────── */

  private bannerState(c: OccasionConfig): OccasionBannerState {
    const now = new Date();
    if (!c.banner.isOn) return 'OFF';
    if (!c.days.some((d) => now < dayEnds(d)) || (c.banner.endsAt && now >= kampalaLocal(c.banner.endsAt))) return 'ENDED';
    return c.banner.startsAt && now < kampalaLocal(c.banner.startsAt) ? 'SCHEDULED' : 'LIVE';
  }

  /** The website carries one banner at a time: the live one whose day is over soonest. */
  private async liveBanner() {
    const last = (c: OccasionConfig) => c.days.map((d) => d.date).sort().at(-1)!;
    return (await this.prisma.occasion.findMany())
      .map((o) => ({ o, c: this.config(o) }))
      .filter(({ c }) => this.bannerState(c) === 'LIVE')
      .sort((a, b) => last(a.c).localeCompare(last(b.c)) || a.o.slug.localeCompare(b.o.slug))[0];
  }

  async banner(): Promise<OccasionBannerDTO | null> {
    const live = await this.liveBanner();
    if (!live) return null;
    const { o, c } = live;
    const b = c.banner;
    const now = new Date();
    const button =
      b.buttonTo === 'RESERVE' ? (this.closedReason(o, c) ? null : { label: b.buttonLabel ?? 'Reserve your place', href: `${env.MENU_URL}/reserve/${o.slug}` })
      : b.buttonTo === 'MENU' ? { label: b.buttonLabel ?? 'See the menu', href: env.MENU_URL }
      : b.buttonTo === 'LINK' && b.buttonUrl ? { label: b.buttonLabel ?? 'Find out more', href: b.buttonUrl }
      : null;
    return {
      key: createHash('sha256').update(JSON.stringify([o.id, b])).digest('base64url').slice(0, 12),
      theme: b.theme ?? c.theme,
      title: b.title ?? c.greeting ?? o.name,
      text: b.text ?? c.subline,
      days: b.showDays ? c.days.filter((d) => now < dayEnds(d)).map((d) => ({ label: d.label, date: d.date, time: d.time })) : [],
      image: b.showPhoto ? await this.cover(b.imageId ?? c.coverId) : null,
      button,
      effects: b.effects,
      canClose: b.canClose,
      places: b.places,
      pages: b.pages,
    };
  }

  private async refreshWebsite() {
    await this.events.emitAsync(Events.ContentChanged, { tags: ['occasions'] });
  }

  /** One by its address. A day that was never opened shows only to the House's preview link. */
  async publicBySlug(slug: string, preview?: string): Promise<OccasionPublicDTO> {
    const o = await this.prisma.occasion.findUnique({ where: { slug } });
    if (!o) throw notFound('This page');
    const ok = !!preview && same(preview, mac(`occasion-preview:${o.id}`));
    if (!o.isOpen && !ok && !(await this.prisma.occasionReservation.count({ where: { occasionId: o.id } }))) throw notFound('This page');
    return this.toPublic(o, ok);
  }

  /** Names and prices always come from the hotel's own lists, never from the phone. */
  private async resolveLines(tx: Tx, c: OccasionConfig, picks: OccasionPick[], had: OccasionLine[]): Promise<OccasionLine[]> {
    const merged = new Map<string, OccasionPick>();
    for (const p of picks) {
      const k = `${p.kind}:${p.id}:${p.priceIdx}`;
      merged.set(k, { ...p, qty: (merged.get(k)?.qty ?? 0) + p.qty });
    }
    const before = new Map(had.map((l) => [`${l.kind}:${l.id}:${l.priceIdx}`, l]));
    const menuIds = [...merged.values()].filter((p) => p.kind === 'MENU' && /^[0-9a-f-]{36}$/i.test(p.id)).map((p) => p.id);
    const items = menuIds.length ? await tx.guestMenuItem.findMany({ where: { id: { in: menuIds } }, include: { section: { include: { menu: true } } } }) : [];
    const lines: OccasionLine[] = [];
    for (const [k, p] of merged) {
      const old = before.get(k);
      // Already on the reservation: it keeps the name and price the guest agreed to.
      if (old) {
        lines.push({ ...old, qty: p.qty });
        continue;
      }
      if (p.kind === 'OPTION') {
        const o = c.options.find((x) => x.id === p.id && x.isAvailable);
        if (!o || p.priceIdx !== 0) throw badRequest('Something you picked is no longer offered. Refresh the page and look again.');
        lines.push({ kind: 'OPTION', id: o.id, priceIdx: 0, name: o.name, detail: null, group: 'Packages', qty: p.qty, unitMinor: o.priceMinor });
        continue;
      }
      const i = items.find((x) => x.id === p.id);
      const shown = i && c.useMenu && !i.isHidden && i.isAvailable && i.section.isActive && i.section.menu.isActive && i.currency === 'UGX';
      const prices = Array.isArray(i?.prices) ? (i.prices as unknown[]) : [];
      const price = typeof prices[p.priceIdx] === 'string' ? (prices[p.priceIdx] as string) : null;
      const ask = prices.every((x) => typeof x !== 'string');
      if (!shown || (!price && !(ask && p.priceIdx === 0))) throw badRequest(`${i?.name ?? 'Something you picked'} is not available any more. Take it off your list and try again.`);
      const detail = [i.size, i.section.priceLabels[p.priceIdx]].filter(Boolean).join(' · ') || null;
      lines.push({ kind: 'MENU', id: i.id, priceIdx: p.priceIdx, name: i.name, detail, group: `${i.section.menu.name} · ${i.section.title}`, qty: p.qty, unitMinor: price });
    }
    return lines;
  }

  private phone(raw: string) {
    const p = normalizePhone(raw);
    if (!p) throw badRequest('Check the phone number', [{ path: 'phone', message: 'Check the phone number' }]);
    return p;
  }

  private async number(tx: Tx, prefix: string) {
    for (let i = 0; i < 40; i++) {
      const n = `${prefix}-${randomInt(10_000, 100_000)}`;
      if (!(await tx.occasionReservation.findUnique({ where: { number: n }, select: { id: true } }))) return n;
    }
    throw conflict('No free reservation numbers. Change the letters in Set up.');
  }

  private lockOccasion(tx: Tx, id: string) {
    return tx.$queryRaw`SELECT id FROM "Occasion" WHERE id = ${id}::uuid FOR UPDATE`;
  }
  private async lockReservation(tx: Tx, id: string): Promise<Row> {
    await tx.$queryRaw`SELECT id FROM "OccasionReservation" WHERE id = ${id}::uuid FOR UPDATE`;
    const r = await tx.occasionReservation.findUnique({ where: { id }, include: { payments: { orderBy: { createdAt: 'asc' } } } });
    if (!r) throw notFound('Reservation');
    return r;
  }

  /** Room left on the day. The occasion is locked while guests are counted, so the last places go once. */
  private async checkDay(tx: Tx, o: Occasion, c: OccasionConfig, dayId: string, party: number, forGuest: boolean, current?: OccasionReservation) {
    const day = c.days.find((d) => d.id === dayId);
    if (!day) throw badRequest('Choose a day', [{ path: 'dayId', message: 'Choose a day' }]);
    if (!forGuest) return day;
    const moving = !current || current.dayId !== dayId;
    if (moving && (!day.isOpen || new Date() >= dayEnds(day))) throw badRequest(`${day.label} is not taking reservations any more.`, [{ path: 'dayId', message: 'Choose another day' }]);
    if (party > c.maxParty && party > (current?.partySize ?? 0)) throw badRequest(`Up to ${c.maxParty} guests per reservation. For a bigger group, please call us.`, [{ path: 'partySize', message: `At most ${c.maxParty}` }]);
    if (day.capacity !== null && (moving || party > current!.partySize)) {
      const left = day.capacity - ((await this.reservedByDay(tx, o.id, current?.id)).get(dayId) ?? 0);
      if (party > left) throw badRequest(left > 0 ? `Only ${left} place${left === 1 ? '' : 's'} left on ${day.label}.` : `${day.label} is fully reserved.`, [{ path: 'partySize', message: left > 0 ? `${left} left` : 'Fully reserved' }]);
    }
    return day;
  }

  private async create(o: Occasion, body: GuestFields, extra: { requestId?: string; source: string; actor?: AuthUser }) {
    const phone = this.phone(body.phone);
    const run = () =>
      this.prisma.$transaction(async (tx) => {
        await this.lockOccasion(tx, o.id);
        const fresh = await tx.occasion.findUniqueOrThrow({ where: { id: o.id } });
        const c = this.config(fresh);
        if (extra.requestId) {
          const done = await tx.occasionReservation.findUnique({ where: { requestId: extra.requestId }, include: { payments: true } });
          if (done) return { r: done, c, repeated: true };
        }
        if (!extra.actor) {
          const closed = this.closedReason(fresh, c);
          if (closed) throw badRequest(closed);
        }
        await this.checkDay(tx, fresh, c, body.dayId, body.partySize, !extra.actor);
        const lines = await this.resolveLines(tx, c, body.picks, []);
        const total = linesTotal(lines);
        const deposit = depositDue(c.deposit, total, body.partySize);
        const r = await tx.occasionReservation.create({
          data: {
            occasionId: o.id,
            number: await this.number(tx, c.prefix),
            requestId: extra.requestId ?? null,
            dayId: body.dayId,
            partySize: body.partySize,
            name: body.name,
            phone,
            email: body.email,
            note: body.note,
            lines: lines as unknown as Prisma.InputJsonValue,
            totalMinor: total,
            depositMinor: deposit,
            status: deposit > 0n ? 'PENDING' : 'CONFIRMED',
            source: extra.source,
            createdByName: extra.actor?.name ?? null,
          },
          include: { payments: true },
        });
        return { r, c, repeated: false };
      });
    const { r, c, repeated } = await run();
    if (!repeated) {
      const day = c.days.find((d) => d.id === r.dayId)!;
      await this.audit.record({ actor: extra.actor, actorType: extra.actor ? 'USER' : 'GUEST', action: 'occasion.reserved', entityType: 'OccasionReservation', entityId: r.id, summary: `${r.number}: ${r.name}, ${guests(r.partySize)} for ${o.name}, ${day.label}` });
      await this.email(o, c, r, 'reserved');
    }
    return { r, c };
  }

  async reserve(slug: string, body: z.infer<typeof zOccasionReserveInput>): Promise<OccasionMineDTO> {
    const o = await this.prisma.occasion.findUnique({ where: { slug } });
    if (!o) throw notFound('This page');
    const { r, c } = await this.create(o, body, { requestId: body.requestId, source: 'web' });
    return this.mine(r, c);
  }

  private async byToken(token: string) {
    const [raw, sig] = token.split('.');
    const number = normalizeReservationNumber(raw ?? '');
    const r = number ? await this.prisma.occasionReservation.findUnique({ where: { number }, include: { payments: { orderBy: { createdAt: 'asc' } }, occasion: true } }) : null;
    if (!r || !sig || !same(sig, mac(`occasion-reservation:${r.id}`))) throw notFound('This reservation');
    return r;
  }

  async open(token: string): Promise<{ slug: string; mine: OccasionMineDTO }> {
    const r = await this.byToken(token);
    return { slug: r.occasion.slug, mine: this.mine(r, this.config(r.occasion)) };
  }

  /** Back in from another phone: the number and the phone it was made with. Ten tries an hour for each number. */
  async find(numberRaw: string, phoneRaw: string) {
    const number = normalizeReservationNumber(numberRaw);
    const phone = normalizePhone(phoneRaw);
    if (!number || !phone) throw badRequest(NOT_FOUND_TEXT);
    const key = `occasion:find:${number}`;
    const tries = await this.redis.client.incr(key);
    if (tries === 1) await this.redis.client.expire(key, 3600);
    const r = tries <= 10 ? await this.prisma.occasionReservation.findUnique({ where: { number }, include: { payments: true, occasion: true } }) : null;
    if (!r || r.phone !== phone) throw badRequest(NOT_FOUND_TEXT);
    await this.redis.client.del(key);
    return { slug: r.occasion.slug, mine: this.mine(r, this.config(r.occasion)) };
  }

  private async applyChange(o: Occasion, id: string, body: GuestFields, actor?: AuthUser) {
    const phone = this.phone(body.phone);
    const { r, c } = await this.prisma.$transaction(async (tx) => {
      await this.lockOccasion(tx, o.id);
      const c = this.config(await tx.occasion.findUniqueOrThrow({ where: { id: o.id } }));
      const old = await this.lockReservation(tx, id);
      if (!actor && !this.canEdit(old, c)) throw badRequest('This reservation can no longer be changed here. Please call us.');
      await this.checkDay(tx, o, c, body.dayId, body.partySize, !actor, old);
      const lines = await this.resolveLines(tx, c, body.picks, old.lines as unknown as OccasionLine[]);
      const total = linesTotal(lines);
      const deposit = depositDue(c.deposit, total, body.partySize);
      const paid = this.paid(old);
      let status = old.status;
      if (status === 'PENDING' && paid >= deposit) status = 'CONFIRMED';
      else if (status === 'CONFIRMED' && !actor && deposit > old.depositMinor && paid < deposit) status = 'PENDING';
      const r = await tx.occasionReservation.update({
        where: { id },
        // The phone proves who the guest is when they come back, so only staff change it.
        data: { dayId: body.dayId, partySize: body.partySize, name: body.name, phone: actor ? phone : old.phone, email: body.email, note: body.note, lines: lines as unknown as Prisma.InputJsonValue, totalMinor: total, depositMinor: deposit, status },
        include: { payments: { orderBy: { createdAt: 'asc' } } },
      });
      return { r, c };
    });
    const day = c.days.find((d) => d.id === r.dayId)!;
    await this.audit.record({ actor, actorType: actor ? 'USER' : 'GUEST', action: 'occasion.changed', entityType: 'OccasionReservation', entityId: r.id, summary: `${r.number} changed: ${guests(r.partySize)}, ${day.label}, ${ugx(r.totalMinor)}` });
    return { r, c };
  }

  async change(body: z.infer<typeof zOccasionChangeInput>): Promise<OccasionMineDTO> {
    const mine = await this.byToken(body.token);
    const { r, c } = await this.applyChange(mine.occasion, mine.id, body);
    return this.mine(r, c);
  }

  async cancelMine(token: string): Promise<OccasionMineDTO> {
    const mine = await this.byToken(token);
    const c = this.config(mine.occasion);
    const r = await this.prisma.$transaction(async (tx) => {
      const old = await this.lockReservation(tx, mine.id);
      if (old.status === 'CANCELLED') return old;
      if (!this.canEdit(old, c)) throw badRequest('This reservation can no longer be cancelled here. Please call us.');
      return tx.occasionReservation.update({ where: { id: old.id }, data: { status: 'CANCELLED' }, include: { payments: { orderBy: { createdAt: 'asc' } } } });
    });
    const paid = this.paid(r);
    if (mine.status !== 'CANCELLED') await this.audit.record({ actorType: 'GUEST', action: 'occasion.cancelled', entityType: 'OccasionReservation', entityId: r.id, summary: `${r.number} cancelled by the guest (${guests(r.partySize)})${paid > 0n ? ` — ${ugx(paid)} already paid` : ''}` });
    return this.mine(r, c);
  }

  /** "I have paid": staff see it at once, but it counts only when they have seen the money. */
  async claim(body: z.infer<typeof zOccasionClaimInput>): Promise<OccasionMineDTO> {
    const mine = await this.byToken(body.token);
    const amount = BigInt(body.amountMinor);
    if (amount <= 0n) throw badRequest('Enter the amount you sent');
    const reference = body.reference.toUpperCase().replace(/\s+/g, '');
    const { r, added } = await this.prisma.$transaction(async (tx) => {
      const old = await this.lockReservation(tx, mine.id);
      if (old.status === 'CANCELLED') throw badRequest('This reservation is cancelled. Please call us about your payment.');
      const live = old.payments.filter((p) => p.status === 'CLAIMED' || p.status === 'CONFIRMED');
      if (live.some((p) => p.reference === reference)) return { r: old, added: false };
      if (live.filter((p) => p.status === 'CLAIMED').length >= 5) throw badRequest('We are still checking your earlier payments. Please call us.');
      await tx.occasionPayment.create({ data: { reservationId: old.id, method: 'MOBILE_MONEY', amountMinor: amount, reference, payerPhone: body.payerPhone ? normalizePhone(body.payerPhone) : null, status: 'CLAIMED' } });
      return { r: await this.lockReservation(tx, old.id), added: true };
    });
    if (added) await this.audit.record({ actorType: 'GUEST', action: 'occasion.claimed', entityType: 'OccasionReservation', entityId: r.id, summary: `${r.number}: ${r.name} says they paid ${ugx(amount)} (${reference}) — please check` });
    return this.mine(r, this.config(mine.occasion));
  }

  private async email(o: Occasion, c: OccasionConfig, r: Row, kind: 'reserved' | 'paid') {
    if (!r.email) return;
    const day = c.days.find((d) => d.id === r.dayId);
    const paid = this.paid(r);
    const due = r.depositMinor > paid ? r.depositMinor - paid : 0n;
    await this.notifications
      .email({
        to: r.email,
        subject: kind === 'paid' ? `Payment received: ${r.number}` : `Your reservation ${r.number}: ${o.name}`,
        heading: kind === 'paid' ? 'Thank you, we have your payment' : 'We have your reservation',
        paragraphs: [
          `Hello ${r.name.split(' ')[0]},`,
          kind === 'paid' ? `We have received your payment for ${o.name}.` : `Your reservation number is ${r.number}. Show it, or read it out, when you arrive.`,
          ...(kind === 'reserved' && due > 0n && c.payTo.length ? [`To confirm, please pay ${ugx(due)} by mobile money and type ${r.number} as the reference.`] : []),
        ],
        facts: [
          ['Number', r.number],
          ...(day ? ([['When', dayText(day)]] as [string, string][]) : []),
          ['Guests', String(r.partySize)],
          ...(r.totalMinor > 0n ? ([['Total', ugx(r.totalMinor)]] as [string, string][]) : []),
          ...(paid > 0n ? ([['Paid', ugx(paid)]] as [string, string][]) : []),
        ],
        action: { label: 'Open my ticket', url: this.link(r) },
      })
      // The reservation stands even if the mail queue is down.
      .catch(() => undefined);
  }

  /* ───────────── The House: set up ───────────── */

  async list(): Promise<OccasionRowDTO[]> {
    const [rows, sums] = await Promise.all([
      this.prisma.occasion.findMany(),
      this.prisma.occasionReservation.groupBy({ by: ['occasionId'], where: { status: { in: EXPECTED } }, _count: true, _sum: { partySize: true } }),
    ]);
    return rows
      .map((o) => {
        const c = this.config(o);
        const s = sums.find((x) => x.occasionId === o.id);
        return { id: o.id, slug: o.slug, name: o.name, isOpen: o.isOpen, firstDay: firstDay(c), lastDay: c.days.map((d) => d.date).sort().at(-1)!, reservations: s?._count ?? 0, guests: s?._sum.partySize ?? 0 };
      })
      .sort((a, b) => b.lastDay.localeCompare(a.lastDay));
  }

  private async get(id: string) {
    const o = await this.prisma.occasion.findUnique({ where: { id } });
    if (!o) throw notFound('Special day');
    return o;
  }

  async admin(id: string): Promise<OccasionAdminDTO> {
    const o = await this.get(id);
    const c = this.config(o);
    const rows = await this.prisma.occasionReservation.findMany({ where: { occasionId: id, status: { in: EXPECTED } }, include: { payments: true } });
    const plan: OccasionDayPlan[] = c.days.map((d) => {
      const mine = rows.filter((r) => r.dayId === d.id);
      const items = new Map<string, OccasionDayPlan['items'][number]>();
      for (const r of mine)
        for (const l of r.lines as unknown as OccasionLine[]) {
          const k = `${l.kind}|${l.group}|${l.name}|${l.detail ?? ''}`;
          const it = items.get(k) ?? { kind: l.kind, name: l.name, detail: l.detail, group: l.group, qty: 0, amountMinor: '0' };
          it.qty += l.qty;
          it.amountMinor = (BigInt(it.amountMinor) + (l.unitMinor ? BigInt(l.unitMinor) * BigInt(l.qty) : 0n)).toString();
          items.set(k, it);
        }
      const reserved = mine.reduce((n, r) => n + r.partySize, 0);
      return {
        dayId: d.id,
        reservations: mine.length,
        reserved,
        walkIns: d.walkIns,
        planFor: reserved + d.walkIns,
        capacity: d.capacity,
        arrivedGuests: mine.reduce((n, r) => n + (r.status === 'ARRIVED' ? (r.arrivedGuests ?? r.partySize) : 0), 0),
        expectedMinor: mine.reduce((t, r) => t + r.totalMinor, 0n).toString(),
        paidMinor: mine.reduce((t, r) => t + this.paid(r), 0n).toString(),
        items: [...items.values()].sort((a, b) => (a.kind === b.kind ? a.group.localeCompare(b.group) || b.qty - a.qty : a.kind === 'OPTION' ? -1 : 1)),
      };
    });
    const url = `${env.MENU_URL}/reserve/${o.slug}`;
    const state = this.bannerState(c);
    return {
      id: o.id,
      slug: o.slug,
      name: o.name,
      isOpen: o.isOpen,
      config: c,
      url,
      previewUrl: `${url}?preview=${mac(`occasion-preview:${o.id}`)}`,
      cover: await this.cover(c.coverId),
      bannerImage: await this.cover(c.banner.imageId),
      bannerState: state === 'LIVE' && (await this.liveBanner())?.o.id !== o.id ? 'BEHIND' : state,
      plan,
      toCheck: await this.prisma.occasionPayment.count({ where: { status: 'CLAIMED', reservation: { occasionId: id } } }),
      updatedAt: o.updatedAt.toISOString(),
    };
  }

  async createOccasion(body: OccasionInput, actor: AuthUser) {
    try {
      const o = await this.prisma.occasion.create({ data: { name: body.name, slug: body.slug, isOpen: body.isOpen, config: body.config as unknown as Prisma.InputJsonValue } });
      await this.audit.record({ actor, action: 'occasion.setup', entityType: 'Occasion', entityId: o.id, summary: `Special day added: ${o.name}` });
      await this.refreshWebsite();
      return this.admin(o.id);
    } catch (e) {
      if (isUnique(e)) throw conflict('Another special day uses that web address');
      throw e;
    }
  }

  async updateOccasion(id: string, body: OccasionInput, actor: AuthUser) {
    try {
      const { before, o } = await this.prisma.$transaction(async (tx) => {
        await this.lockOccasion(tx, id);
        const before = await tx.occasion.findUnique({ where: { id } });
        if (!before) throw notFound('Special day');
        const keep = new Set(body.config.days.map((d) => d.id));
        const used = await tx.occasionReservation.groupBy({ by: ['dayId'], where: { occasionId: id } });
        const lost = this.config(before).days.filter((d) => !keep.has(d.id) && used.some((u) => u.dayId === d.id));
        if (lost.length) throw conflict(`${lost.map((d) => d.label).join(' and ')} already has reservations. Switch the day off instead of removing it.`);
        return { before, o: await tx.occasion.update({ where: { id }, data: { name: body.name, slug: body.slug, isOpen: body.isOpen, config: body.config as unknown as Prisma.InputJsonValue } }) };
      });
      const banner = (x: Occasion) => this.config(x).banner.isOn;
      const what = before.isOpen !== o.isOpen ? (o.isOpen ? 'reservations opened' : 'reservations closed') : banner(before) !== banner(o) ? (banner(o) ? 'website banner switched on' : 'website banner taken off') : 'set-up changed';
      await this.audit.record({ actor, action: 'occasion.setup', entityType: 'Occasion', entityId: id, summary: `${o.name}: ${what}`, before: { name: before.name, slug: before.slug, isOpen: before.isOpen, config: before.config }, after: { name: o.name, slug: o.slug, isOpen: o.isOpen, config: o.config } });
      await this.refreshWebsite();
      return this.admin(id);
    } catch (e) {
      if (isUnique(e)) throw conflict('Another special day uses that web address');
      throw e;
    }
  }

  async deleteOccasion(id: string, actor: AuthUser) {
    const o = await this.get(id);
    if (await this.prisma.occasionReservation.count({ where: { occasionId: id } })) throw conflict('This day has reservations, so it stays on record. Close it instead.');
    await this.prisma.occasion.delete({ where: { id } });
    await this.audit.record({ actor, action: 'occasion.setup', entityType: 'Occasion', entityId: id, summary: `Special day removed: ${o.name}` });
    await this.refreshWebsite();
  }

  /* ───────────── The House: reservations ───────────── */

  private adminRow(r: Row, samePhone: boolean): OccasionReservationAdminDTO {
    return { ...this.base(r), source: r.source, createdByName: r.createdByName, payments: r.payments.map((p) => this.payment(p)), link: this.link(r), samePhone };
  }

  private async one(id: string): Promise<OccasionReservationAdminDTO> {
    const r = await this.prisma.occasionReservation.findUnique({ where: { id }, include: { payments: { orderBy: { createdAt: 'asc' } } } });
    if (!r) throw notFound('Reservation');
    const twins = await this.prisma.occasionReservation.count({ where: { occasionId: r.occasionId, phone: r.phone, status: { in: EXPECTED }, id: { not: r.id } } });
    return this.adminRow(r, twins > 0);
  }

  async reservations(id: string): Promise<OccasionReservationAdminDTO[]> {
    await this.get(id);
    const rows = await this.prisma.occasionReservation.findMany({ where: { occasionId: id }, include: { payments: { orderBy: { createdAt: 'asc' } } }, orderBy: { createdAt: 'desc' } });
    const live = new Map<string, number>();
    for (const r of rows) if (EXPECTED.includes(r.status)) live.set(r.phone, (live.get(r.phone) ?? 0) + 1);
    return rows.map((r) => this.adminRow(r, EXPECTED.includes(r.status) && (live.get(r.phone) ?? 0) > 1));
  }

  async staffCreate(id: string, body: GuestFields, actor: AuthUser) {
    const { r } = await this.create(await this.get(id), body, { source: 'house', actor });
    return this.one(r.id);
  }

  async staffChange(rid: string, body: GuestFields, actor: AuthUser) {
    const r = await this.prisma.occasionReservation.findUnique({ where: { id: rid }, include: { occasion: true } });
    if (!r) throw notFound('Reservation');
    await this.applyChange(r.occasion, rid, body, actor);
    return this.one(rid);
  }

  async setStatus(rid: string, body: z.infer<typeof zOccasionStatusInput>, actor: AuthUser) {
    const r = await this.prisma.$transaction(async (tx) => {
      const old = await this.lockReservation(tx, rid);
      const arrived = body.status === 'ARRIVED';
      return tx.occasionReservation.update({
        where: { id: rid },
        data: { status: body.status, arrivedGuests: arrived ? (body.arrivedGuests ?? old.partySize) : null, arrivedAt: arrived ? (old.arrivedAt ?? new Date()) : null },
      });
    });
    await this.audit.record({ actor, action: 'occasion.status', entityType: 'OccasionReservation', entityId: rid, summary: `${r.number}: ${OCCASION_STATUS_LABELS[body.status].toLowerCase()}${r.arrivedGuests ? ` (${guests(r.arrivedGuests)})` : ''}${body.reason ? ` — ${body.reason}` : ''}` });
    return this.one(rid);
  }

  /** After money changes: paid enough confirms it; a payment taken back can undo that. */
  private async settle(tx: Tx, id: string, takenBack = false) {
    const r = await this.lockReservation(tx, id);
    const enough = this.paid(r) >= r.depositMinor;
    const status = r.status === 'PENDING' && enough ? 'CONFIRMED' : takenBack && r.status === 'CONFIRMED' && !enough ? 'PENDING' : r.status;
    if (status !== r.status) await tx.occasionReservation.update({ where: { id }, data: { status } });
    return { ...r, status };
  }

  private async usedReference(reference: string) {
    const p = await this.prisma.occasionPayment.findFirst({ where: { reference, status: 'CONFIRMED', method: 'MOBILE_MONEY' }, include: { reservation: { select: { number: true } } } });
    return conflict(`Transaction ${reference} is already recorded${p ? ` on ${p.reservation.number}` : ''}. Nothing was added.`);
  }

  async pay(rid: string, body: z.infer<typeof zOccasionPaymentInput>, actor: AuthUser) {
    const reference = body.reference?.toUpperCase().replace(/\s+/g, '') ?? null;
    if (body.method === 'MOBILE_MONEY' && !reference) throw badRequest('Enter the transaction ID from the message', [{ path: 'reference', message: 'Needed for mobile money' }]);
    const by = { recordedById: actor.staffOnly ? null : actor.id, recordedByName: actor.name };
    let r: Row;
    try {
      r = await this.prisma.$transaction(async (tx) => {
        const old = await this.lockReservation(tx, rid);
        // The guest already told us about this one: confirm that, don't count it twice.
        const claim = reference ? old.payments.find((p) => p.status === 'CLAIMED' && p.reference === reference) : undefined;
        const data = { method: body.method, amountMinor: BigInt(body.amountMinor), reference, payerPhone: body.payerPhone ? normalizePhone(body.payerPhone) : (claim?.payerPhone ?? null), note: body.note, status: 'CONFIRMED', ...by };
        if (claim) await tx.occasionPayment.update({ where: { id: claim.id }, data });
        else await tx.occasionPayment.create({ data: { reservationId: rid, ...data } });
        return this.settle(tx, rid);
      });
    } catch (e) {
      if (isUnique(e) && reference) throw await this.usedReference(reference);
      throw e;
    }
    await this.afterPayment(r, BigInt(body.amountMinor), reference, actor);
    return this.one(rid);
  }

  private async afterPayment(r: Row, amount: bigint, reference: string | null, actor: AuthUser) {
    await this.audit.record({ actor, action: 'occasion.payment', entityType: 'OccasionReservation', entityId: r.id, summary: `${r.number}: ${ugx(amount)} received${reference ? ` (${reference})` : ''}` });
    const o = await this.get(r.occasionId);
    await this.email(o, this.config(o), r, 'paid');
  }

  /** A guest's "I have paid", checked against the phone's messages. */
  async decide(pid: string, ok: boolean, reason: string | null, actor: AuthUser) {
    const p = await this.prisma.occasionPayment.findUnique({ where: { id: pid } });
    if (!p) throw notFound('Payment');
    let r: Row;
    try {
      r = await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.occasionPayment.updateMany({ where: { id: pid, status: 'CLAIMED' }, data: { status: ok ? 'CONFIRMED' : 'REJECTED', note: reason ?? p.note, recordedById: actor.staffOnly ? null : actor.id, recordedByName: actor.name } });
        if (!count) throw conflict('Someone has already checked this payment');
        return this.settle(tx, p.reservationId);
      });
    } catch (e) {
      if (isUnique(e) && p.reference) throw await this.usedReference(p.reference);
      throw e;
    }
    if (ok) await this.afterPayment(r, p.amountMinor, p.reference, actor);
    else await this.audit.record({ actor, action: 'occasion.payment_rejected', entityType: 'OccasionReservation', entityId: r.id, summary: `${r.number}: ${ugx(p.amountMinor)} (${p.reference ?? 'no reference'}) not received — ${reason ?? ''}` });
    return this.one(p.reservationId);
  }

  async voidPayment(pid: string, reason: string, actor: AuthUser) {
    const p = await this.prisma.occasionPayment.findUnique({ where: { id: pid } });
    if (!p) throw notFound('Payment');
    const r = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.occasionPayment.updateMany({ where: { id: pid, status: 'CONFIRMED' }, data: { status: 'VOID', note: reason } });
      if (!count) throw conflict('This payment is not on the books');
      return this.settle(tx, p.reservationId, true);
    });
    await this.audit.record({ actor, action: 'occasion.payment_void', entityType: 'OccasionReservation', entityId: r.id, summary: `${r.number}: ${ugx(p.amountMinor)} payment removed — ${reason}` });
    return this.one(p.reservationId);
  }
}

const firstDay = (c: OccasionConfig) => c.days.map((d) => d.date).sort()[0]!;
