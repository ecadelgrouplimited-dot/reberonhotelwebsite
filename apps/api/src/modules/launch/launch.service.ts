import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type { Request } from 'express';
import type { z } from 'zod';
import { createStorage } from '@reberon/media';
import { DOCUMENT_PREFIX, type LaunchBackupDTO, type LaunchRecordDTO, type LaunchRecordsDTO, type LaunchPart, type LaunchPartPreviewDTO, type LaunchPreviewDTO, type LaunchResultDTO, type zLaunchClearInput } from '@reberon/contracts';
import type { Prisma } from '@reberon/db';
import { PrismaService } from '../../common/prisma.service.js';
import { AuditService } from '../../common/audit.service.js';
import type { AuthUser } from '../../common/auth.js';
import { badRequest, conflict, notFound } from '../../common/errors.js';
import { AuthService } from '../auth/auth.service.js';
import { InventoryService, iso, nightsOf } from '../booking/inventory.service.js';
import { EXTRA_PARTS, extraClear, extraCopy, extraPreview, extraRecords, extraScope, isExtra, type ExtraPart, type ExtraScope } from './launch.extra.js';

const MAX_ROWS = 50_000;
const STATE_KEY = 'private/launch/state.json';
const fileKey = (id: string) => `private/launch/${id}.json`;

interface State {
  lock: { at: string; by: string | null } | null;
  backups: LaunchBackupDTO[];
}

type Scope = {
  documents: Prisma.IssuedDocumentWhereInput;
  quotations: Prisma.QuotationWhereInput;
  intents: Prisma.PaymentIntentWhereInput;
  keptIntents: Prisma.PaymentIntentWhereInput;
  folioLines: Prisma.FolioLineWhereInput;
  expenses: Prisma.ExpenseWhereInput;
  closings: Prisma.DayCloseWhereInput;
  bookings: Prisma.ReservationWhereInput;
  orders: Prisma.PosOrderWhereInput;
  keptOrders: Prisma.PosOrderWhereInput;
  extra: ExtraScope;
};

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;
const bigintSafe = (_k: string, v: unknown) => (typeof v === 'bigint' ? v.toString() : v);

/**
 * Launch (ADR-065): clear test money records so the hotel starts fresh. Owner only. What it will
 * do is shown first (preview); doing it needs the owner's password again and a typed phrase;
 * everything it deletes is first written to a private safety copy; it never touches anything
 * entered after the chosen cut-off, nor the audit trail, guests, stock on hand, menu or site.
 * Nothing is chosen for the owner: every part (ADR-087 added the rest that feeds the figures) is
 * off until ticked.
 */
@Injectable()
export class LaunchService {
  private readonly log = new Logger('Launch');
  private readonly storage = createStorage();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly inventory: InventoryService,
  ) {}

  // ───────── state: the lock and the list of safety copies (a private file, not a setting) ─────────

  private async state(): Promise<State> {
    try {
      const s = JSON.parse((await this.storage.get(STATE_KEY)).toString('utf8')) as Partial<State>;
      return { lock: s.lock ?? null, backups: s.backups ?? [] };
    } catch {
      return { lock: null, backups: [] };
    }
  }

  private async save(s: State) {
    await this.storage.put(STATE_KEY, Buffer.from(JSON.stringify(s)), 'application/json');
  }

  // ───────── what a cut-off means ─────────

  private cutoff(iso: string | undefined): Date {
    const c = iso ? new Date(iso) : new Date();
    if (Number.isNaN(c.getTime())) throw badRequest('That cut-off date is not valid');
    if (c.getTime() > Date.now() + 60_000) throw badRequest('The cut-off cannot be in the future');
    return c;
  }

  /**
   * Exactly what each part deletes. Only records entered up to the cut-off. Kept: payments a guest
   * is still in the middle of making, and POS bills still open (unless asked).
   */
  private scope(cutoff: Date, now: Date, includeOpenBills: boolean, picks?: Partial<Record<LaunchPart, string[]>>): Scope {
    const pending: Prisma.PaymentIntentWhereInput = { createdAt: { lte: cutoff }, status: 'PENDING', expiresAt: { gt: now } };
    const open: Prisma.PosOrderWhereInput = { createdAt: { lte: cutoff }, status: { not: 'CANCELLED' }, settledAt: null, documentId: null, folioLineId: null };
    const extraPicks = picks ? (Object.fromEntries(Object.entries(picks).filter(([k]) => isExtra(k))) as Partial<Record<ExtraPart, string[]>>) : undefined;
    const base = { ...this.baseScope(cutoff, now, includeOpenBills, pending, open), extra: extraScope(cutoff, extraPicks) };
    if (!picks) return base;
    // Hand-picked: only these records (the cut-off no longer applies to a part with picks), and a
    // payment a guest is still making is still never deleted.
    const ids = (part: LaunchPart) => picks[part];
    const bare = (part: LaunchPart, prefix: string) => (picks[part] ?? []).filter((x) => x.startsWith(prefix)).map((x) => x.slice(prefix.length));
    const only = (part: LaunchPart): { id: { in: string[] } } | null => (ids(part) ? { id: { in: ids(part)! } } : null);
    const intentIds = bare('payments', 'intent:');
    const lineIds = bare('payments', 'line:');
    return {
      ...base,
      bookings: only('bookings') ?? base.bookings,
      documents: only('receipts') ?? base.documents,
      quotations: only('quotations') ?? base.quotations,
      expenses: only('expenses') ?? base.expenses,
      closings: only('dayclose') ?? base.closings,
      orders: only('pos') ?? base.orders,
      intents: picks.payments ? { AND: [{ id: { in: intentIds } }, { OR: [{ status: { not: 'PENDING' } }, { expiresAt: null }, { expiresAt: { lte: now } }] }] } : base.intents,
      folioLines: picks.payments ? { kind: { in: ['PAYMENT', 'REFUND'] }, OR: [{ paymentId: { in: intentIds } }, { id: { in: lineIds } }] } : base.folioLines,
    };
  }

  private baseScope(cutoff: Date, now: Date, includeOpenBills: boolean, pending: Prisma.PaymentIntentWhereInput, open: Prisma.PosOrderWhereInput): Omit<Scope, 'extra'> {
    return {
      documents: { issuedAt: { lte: cutoff } },
      quotations: { createdAt: { lte: cutoff } },
      intents: { createdAt: { lte: cutoff }, OR: [{ status: { not: 'PENDING' } }, { expiresAt: null }, { expiresAt: { lte: now } }] },
      keptIntents: pending,
      folioLines: { kind: { in: ['PAYMENT', 'REFUND'] }, createdAt: { lte: cutoff } },
      expenses: { createdAt: { lte: cutoff } },
      closings: { closedAt: { lte: cutoff } },
      bookings: { createdAt: { lte: cutoff } },
      orders: includeOpenBills
        ? { createdAt: { lte: cutoff } }
        : { createdAt: { lte: cutoff }, OR: [{ status: 'CANCELLED' }, { settledAt: { not: null } }, { documentId: { not: null } }, { folioLineId: { not: null } }] },
      keptOrders: includeOpenBills ? { id: { in: [] } } : open,
    };
  }

  /** The stays whose paid amount depends on the payment lines about to go. */
  private async affectedStays(folioLines: Prisma.FolioLineWhereInput): Promise<string[]> {
    const rows = await this.prisma.folioLine.findMany({ where: folioLines, select: { folio: { select: { reservationId: true } } } });
    return [...new Set(rows.map((r) => r.folio.reservationId))];
  }

  // ───────── preview ─────────

  async preview(cutoffIso?: string, includeOpenBills = false): Promise<LaunchPreviewDTO> {
    const cutoff = this.cutoff(cutoffIso);
    const w = this.scope(cutoff, new Date(), includeOpenBills);
    const money = (rows: { currency: string; _sum: Record<string, bigint | null> }[], key: string) =>
      rows.map((r) => ({ currency: r.currency, minor: (r._sum[key] ?? 0n).toString() })).filter((r) => r.minor !== '0');
    const span = <T extends { _min: Record<string, Date | null>; _max: Record<string, Date | null> }>(rows: T[], key: string) => {
      const lo = rows.map((r) => r._min[key]).filter((d): d is Date => !!d).sort((a, b) => +a - +b)[0];
      const hi = rows.map((r) => r._max[key]).filter((d): d is Date => !!d).sort((a, b) => +b - +a)[0];
      return { oldest: lo?.toISOString() ?? null, newest: hi?.toISOString() ?? null };
    };

    const extraParts = extraPreview(this.prisma, w.extra);
    const [stays, stayStatus, docs, kinds, quotes, intentTotal, intentPaid, intentSpan, refunds, payStays, keptIntents, exps, closeCount, closeSpan, orders, keptOrders, state] = await Promise.all([
      this.prisma.reservation.groupBy({ by: ['currency'], where: w.bookings, _sum: { totalMinor: true }, _count: { _all: true }, _min: { createdAt: true }, _max: { createdAt: true } }),
      this.prisma.reservation.groupBy({ by: ['status'], where: w.bookings, _count: { _all: true } }),
      this.prisma.issuedDocument.groupBy({ by: ['currency'], where: w.documents, _sum: { amountMinor: true }, _count: { _all: true }, _min: { issuedAt: true }, _max: { issuedAt: true } }),
      this.prisma.issuedDocument.groupBy({ by: ['kind'], where: w.documents, _count: { _all: true } }),
      this.prisma.quotation.groupBy({ by: ['currency'], where: w.quotations, _sum: { totalMinor: true }, _count: { _all: true }, _min: { createdAt: true }, _max: { createdAt: true } }),
      this.prisma.paymentIntent.count({ where: w.intents }),
      this.prisma.paymentIntent.groupBy({ by: ['currency'], where: { AND: [w.intents, { status: 'SUCCEEDED' }] }, _sum: { amountMinor: true } }),
      this.prisma.paymentIntent.aggregate({ where: w.intents, _min: { createdAt: true }, _max: { createdAt: true } }),
      this.prisma.folioLine.count({ where: { AND: [w.folioLines, { kind: 'REFUND' }] } }),
      this.affectedStays(w.folioLines),
      this.prisma.paymentIntent.count({ where: w.keptIntents }),
      this.prisma.expense.groupBy({ by: ['currency'], where: w.expenses, _sum: { amountMinor: true }, _count: { _all: true }, _min: { createdAt: true }, _max: { createdAt: true } }),
      this.prisma.dayClose.count({ where: w.closings }),
      this.prisma.dayClose.aggregate({ where: w.closings, _min: { closedAt: true }, _max: { closedAt: true } }),
      this.prisma.posOrder.groupBy({ by: ['currency'], where: w.orders, _sum: { totalMinor: true }, _count: { _all: true }, _min: { createdAt: true }, _max: { createdAt: true } }),
      this.prisma.posOrder.count({ where: w.keptOrders }),
      this.state(),
    ]);
    const n = (rows: { _count: { _all: number } }[]) => rows.reduce((a, r) => a + r._count._all, 0);
    const KIND: Record<string, [string, string]> = { RECEIPT: ['receipt', 'receipts'], INVOICE: ['invoice', 'invoices'], REFUND: ['refund note', 'refund notes'] };

    const parts: LaunchPartPreviewDTO[] = [
      { part: 'bookings', count: n(stays), byCurrency: money(stays as never, 'totalMinor'), ...span(stays as never, 'createdAt'), breakdown: stayStatus.map((x) => `${x._count._all.toLocaleString('en-GB')} ${x.status.toLowerCase().replace('_', ' ')}`), kept: 0, staysAffected: 0 },
      { part: 'receipts', count: n(docs), byCurrency: money(docs as never, 'amountMinor'), ...span(docs as never, 'issuedAt'), breakdown: kinds.map((k) => plural(k._count._all, ...(KIND[k.kind] ?? [k.kind, k.kind]))), kept: 0, staysAffected: 0 },
      { part: 'quotations', count: n(quotes), byCurrency: money(quotes as never, 'totalMinor'), ...span(quotes as never, 'createdAt'), breakdown: [], kept: 0, staysAffected: 0 },
      {
        part: 'payments',
        count: intentTotal + refunds,
        byCurrency: money(intentPaid as never, 'amountMinor'),
        oldest: intentSpan._min.createdAt?.toISOString() ?? null,
        newest: intentSpan._max.createdAt?.toISOString() ?? null,
        breakdown: [plural(intentTotal, 'payment record', 'payment records'), ...(refunds ? [plural(refunds, 'refund', 'refunds')] : [])],
        kept: keptIntents,
        staysAffected: payStays.length,
      },
      { part: 'expenses', count: n(exps), byCurrency: money(exps as never, 'amountMinor'), ...span(exps as never, 'createdAt'), breakdown: [], kept: 0, staysAffected: 0 },
      { part: 'dayclose', count: closeCount, byCurrency: [], oldest: closeSpan._min.closedAt?.toISOString() ?? null, newest: closeSpan._max.closedAt?.toISOString() ?? null, breakdown: [], kept: 0, staysAffected: 0 },
      { part: 'pos', count: n(orders), byCurrency: money(orders as never, 'totalMinor'), ...span(orders as never, 'createdAt'), breakdown: [], kept: keptOrders, staysAffected: 0 },
      ...(await extraParts),
    ];
    return { cutoff: cutoff.toISOString(), parts, locked: state.lock, backups: state.backups.slice(0, 10) };
  }

  // ───────── the records, to pick from ─────────

  /** The records a part would delete, newest first (up to 300), so the owner can pick them one by one. */
  async records(part: LaunchPart, includeOpenBills = false, cutoffIso?: string): Promise<LaunchRecordsDTO> {
    const now = new Date();
    const w = this.scope(this.cutoff(cutoffIso), now, includeOpenBills);
    if (isExtra(part)) {
      const { list, total } = await extraRecords(this.prisma, w.extra, part);
      return { part, items: list, total };
    }
    const TAKE = 300;
    const date = (d: Date) => d.toISOString();
    const items = async (): Promise<{ list: LaunchRecordDTO[]; total: number }> => {
      switch (part as Exclude<LaunchPart, ExtraPart>) {
        case 'bookings': {
          const [rows, total] = await Promise.all([
            this.prisma.reservation.findMany({ where: w.bookings, orderBy: { createdAt: 'desc' }, take: TAKE, include: { contact: { select: { name: true } } } }),
            this.prisma.reservation.count({ where: w.bookings }),
          ]);
          return { total, list: rows.map((r) => ({ id: r.id, title: `${r.code} · ${r.contact.name}`, sub: `${r.arrival.toISOString().slice(0, 10)} → ${r.departure.toISOString().slice(0, 10)} · ${r.status.toLowerCase().replace('_', ' ')}`, amountMinor: r.totalMinor.toString(), currency: r.currency, at: date(r.createdAt) })) };
        }
        case 'receipts': {
          const [rows, total] = await Promise.all([
            this.prisma.issuedDocument.findMany({ where: w.documents, orderBy: { issuedAt: 'desc' }, take: TAKE }),
            this.prisma.issuedDocument.count({ where: w.documents }),
          ]);
          return { total, list: rows.map((r) => ({ id: r.id, title: r.number, sub: `${r.kind.toLowerCase()}${(r.issuedTo as { name?: string } | null)?.name ? ` · ${(r.issuedTo as { name?: string }).name}` : ''}${r.voidedAt ? ' · voided' : ''}`, amountMinor: r.amountMinor.toString(), currency: r.currency, at: date(r.issuedAt) })) };
        }
        case 'quotations': {
          const [rows, total] = await Promise.all([
            this.prisma.quotation.findMany({ where: w.quotations, orderBy: { createdAt: 'desc' }, take: TAKE }),
            this.prisma.quotation.count({ where: w.quotations }),
          ]);
          return { total, list: rows.map((r) => ({ id: r.id, title: r.number, sub: `${r.clientName} · ${r.eventTitle} · ${r.status.toLowerCase()}`, amountMinor: r.totalMinor.toString(), currency: r.currency, at: date(r.createdAt) })) };
        }
        case 'expenses': {
          const [rows, total] = await Promise.all([
            this.prisma.expense.findMany({ where: w.expenses, orderBy: { createdAt: 'desc' }, take: TAKE }),
            this.prisma.expense.count({ where: w.expenses }),
          ]);
          return { total, list: rows.map((r) => ({ id: r.id, title: `${r.number} · ${r.title}`, sub: `${r.category} · ${r.department}${r.vendor ? ` · ${r.vendor}` : ''}`, amountMinor: r.amountMinor.toString(), currency: r.currency, at: date(r.createdAt) })) };
        }
        case 'dayclose': {
          const [rows, total] = await Promise.all([
            this.prisma.dayClose.findMany({ where: w.closings, orderBy: { closedAt: 'desc' }, take: TAKE }),
            this.prisma.dayClose.count({ where: w.closings }),
          ]);
          return { total, list: rows.map((r) => ({ id: r.id, title: `Day closed: ${r.date.toISOString().slice(0, 10)}`, sub: `by ${r.closedByName}${r.overridden ? ' · overridden' : ''}`, amountMinor: null, currency: null, at: date(r.closedAt) })) };
        }
        case 'pos': {
          const [rows, total] = await Promise.all([
            this.prisma.posOrder.findMany({ where: w.orders, orderBy: { createdAt: 'desc' }, take: TAKE }),
            this.prisma.posOrder.count({ where: w.orders }),
          ]);
          return { total, list: rows.map((r) => ({ id: r.id, title: `${r.orderNumber}${r.tableOrRoom ? ` · ${r.tableOrRoom}` : ''}`, sub: `${r.status.toLowerCase()} · ${r.servedByName ?? 'unassigned'}`, amountMinor: r.totalMinor.toString(), currency: r.currency, at: date(r.createdAt) })) };
        }
        case 'payments': {
          // A payment record, plus refunds and payments posted straight to a stay (with no payment record behind them).
          const lineWhere: Prisma.FolioLineWhereInput = { AND: [w.folioLines, { OR: [{ kind: 'REFUND' }, { paymentId: null }] }] };
          const [intents, lines, nIntents, nLines] = await Promise.all([
            this.prisma.paymentIntent.findMany({ where: w.intents, orderBy: { createdAt: 'desc' }, take: TAKE, include: { reservation: { select: { code: true } } } }),
            this.prisma.folioLine.findMany({ where: lineWhere, orderBy: { createdAt: 'desc' }, take: TAKE, include: { folio: { select: { reservation: { select: { code: true } } } } } }),
            this.prisma.paymentIntent.count({ where: w.intents }),
            this.prisma.folioLine.count({ where: lineWhere }),
          ]);
          const list: LaunchRecordDTO[] = [
            ...intents.map((r) => ({ id: `intent:${r.id}`, title: r.merchantReference, sub: `${r.method.toLowerCase().replace('_', ' ')} · ${r.status.toLowerCase()} · stay ${r.reservation.code}`, amountMinor: r.amountMinor.toString(), currency: r.currency, at: date(r.createdAt) })),
            ...lines.map((r) => ({ id: `line:${r.id}`, title: r.description, sub: `${r.kind.toLowerCase()} on stay ${r.folio.reservation.code}`, amountMinor: (r.amountMinor < 0n ? -r.amountMinor : r.amountMinor).toString(), currency: null, at: date(r.createdAt) })),
          ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, TAKE);
          return { total: nIntents + nLines, list };
        }
      }
    };
    const { list, total } = await items();
    return { part, items: list, total };
  }

  // ───────── the lock ─────────

  async setLock(locked: boolean, secret: string | undefined, actor: AuthUser, req: Request) {
    const state = await this.state();
    if (locked) {
      if (!state.lock) state.lock = { at: new Date().toISOString(), by: actor.name };
    } else {
      if (!secret) throw badRequest('Enter your password or PIN to unlock', [{ path: 'secret', message: 'Required' }]);
      await this.auth.verifyMe(actor.id, secret, 'Launch: unlock the clear-out tools', req);
      state.lock = null;
    }
    await this.save(state);
    await this.audit.record({ actor, action: locked ? 'launch.lock' : 'launch.unlock', entityType: 'Launch', summary: locked ? 'Locked the launch clear-out tools (the hotel is live)' : 'Unlocked the launch clear-out tools', req });
    return { locked: state.lock };
  }

  // ───────── clearing ─────────

  async clear(input: z.infer<typeof zLaunchClearInput>, actor: AuthUser, req: Request): Promise<LaunchResultDTO> {
    const before = await this.state();
    if (before.lock) throw conflict(`The clear-out tools were locked on ${before.lock.at.slice(0, 10)}${before.lock.by ? ` by ${before.lock.by}` : ''}, because the hotel is live. Unlock them first.`);
    await this.auth.verifyMe(actor.id, input.secret, 'Launch: clear test transactions', req);

    const cutoff = this.cutoff(input.cutoff);
    const parts = new Set<LaunchPart>(input.parts);
    const picks = input.picks ? Object.fromEntries(Object.entries(input.picks).filter(([k]) => parts.has(k as LaunchPart))) as Partial<Record<LaunchPart, string[]>> : undefined;
    const w = this.scope(cutoff, new Date(), input.includeOpenBills, picks && Object.keys(picks).length ? picks : undefined);
    const picked = Boolean(picks && Object.keys(picks).length);
    const id = randomUUID();

    // 1. A safety copy of everything about to go. If it can't be written, nothing is deleted.
    const stayIds = parts.has('payments') ? await this.affectedStays(w.folioLines) : [];
    const copy = await this.safetyCopy(id, parts, w, stayIds, cutoff, actor);

    // 2. The deletes, all or nothing.
    let result: Pick<LaunchResultDTO, 'deleted' | 'staysReset' | 'numbersRestarted' | 'numbersKept'>;
    try {
      result = await this.prisma.$transaction(
        async (tx) => {
          const deleted: Partial<Record<LaunchPart, number>> = {};
          let staysReset = 0;

          if (parts.has('payments')) {
            // Payment records and refund lines go; each stay's paid amount is worked out again from
            // the lines that remain (a payment is a negative folio line, a refund a positive one).
            await tx.paymentEvent.deleteMany({ where: { paymentIntent: { is: w.intents } } });
            if (!picks?.payments) await tx.paymentEvent.deleteMany({ where: { paymentIntentId: null, createdAt: { lte: cutoff } } });
            // The folio is an append-only ledger: the database refuses deletes unless a transaction says
            // this is a purge. `true` = for this transaction only; it switches itself off at commit or rollback.
            await tx.$queryRaw`SELECT set_config('reberon.allow_folio_purge', 'on', true)`;
            const refunds = await tx.folioLine.deleteMany({ where: w.folioLines });
            const intents = await tx.paymentIntent.deleteMany({ where: w.intents });
            deleted.payments = intents.count + refunds.count;
            if (stayIds.length) {
              await tx.$executeRaw`
                UPDATE "Reservation" r SET "paidMinor" = GREATEST(0, COALESCE((
                    SELECT -SUM(fl."amountMinor") FROM "FolioLine" fl JOIN "Folio" f ON f.id = fl."folioId"
                    WHERE f."reservationId" = r.id AND fl.kind IN ('PAYMENT', 'REFUND')), 0)),
                  version = version + 1
                WHERE r.id = ANY(${stayIds}::uuid[])`;
              await tx.reservationChange.createMany({
                data: stayIds.map((reservationId) => ({ reservationId, kind: 'launch', summary: 'Test payments cleared for launch — this stay now shows nothing paid', actorId: actor.id })),
              });
              staysReset = stayIds.length;
            }
          }
          if (parts.has('bookings')) {
            const stays = await tx.reservation.findMany({ where: w.bookings, select: { id: true, status: true, arrival: true, departure: true, rooms: { select: { roomTypeId: true, quantity: true } } } });
            const ids = stays.map((r) => r.id);
            // A stay still holding rooms gives them back to the inventory first, as deleting one stay does.
            for (const r of stays) {
              if (!['HELD', 'CONFIRMED', 'IN_HOUSE'].includes(r.status)) continue;
              const nights = nightsOf(iso(r.arrival), iso(r.departure));
              for (const rr of r.rooms) await this.inventory.release(tx, rr.roomTypeId, nights, rr.quantity, r.status === 'HELD' ? 'held' : 'sold');
            }
            if (ids.length) {
              // Their payments first (a payment record blocks deleting its stay), then whatever else only
              // points at them by id is let go of, then the stays — the folio, rooms and requests follow.
              await tx.$queryRaw`SELECT set_config('reberon.allow_folio_purge', 'on', true)`;
              await tx.paymentEvent.deleteMany({ where: { paymentIntent: { is: { reservationId: { in: ids } } } } });
              await tx.paymentIntent.deleteMany({ where: { reservationId: { in: ids } } });
              const loose = { reservationId: { in: ids } };
              await tx.issuedDocument.updateMany({ where: loose, data: { reservationId: null, folioLineId: null, paymentIntentId: null } });
              await tx.posOrder.updateMany({ where: loose, data: { reservationId: null, folioLineId: null } });
              await tx.outboundMessage.updateMany({ where: loose, data: { reservationId: null } });
              await tx.healthClubAccessLog.updateMany({ where: loose, data: { reservationId: null } });
              await tx.lostItem.updateMany({ where: loose, data: { reservationId: null } });
              await tx.quotation.updateMany({ where: { convertedReservationId: { in: ids } }, data: { convertedReservationId: null } });
            }
            deleted.bookings = (await tx.reservation.deleteMany({ where: { id: { in: ids } } })).count;
          }
          if (parts.has('receipts')) deleted.receipts = (await tx.issuedDocument.deleteMany({ where: w.documents })).count;
          if (parts.has('quotations')) deleted.quotations = (await tx.quotation.deleteMany({ where: w.quotations })).count;
          if (parts.has('expenses')) deleted.expenses = (await tx.expense.deleteMany({ where: w.expenses })).count;
          if (parts.has('dayclose')) deleted.dayclose = (await tx.dayClose.deleteMany({ where: w.closings })).count;
          if (parts.has('pos')) deleted.pos = (await tx.posOrder.deleteMany({ where: w.orders })).count;
          for (const part of EXTRA_PARTS) if (parts.has(part)) deleted[part] = await extraClear(tx, this.inventory, w.extra, part);

          // Numbering starts again only for a series with nothing left — never a duplicate number.
          const numbersRestarted: string[] = [];
          const numbersKept: string[] = [];
          if (input.restartNumbers) {
            const series: { prefix: string; label: string; remaining: () => Promise<number> }[] = [];
            if (parts.has('receipts')) {
              for (const kind of ['RECEIPT', 'REFUND', 'INVOICE'] as const)
                series.push({ prefix: DOCUMENT_PREFIX[kind], label: kind === 'RECEIPT' ? 'receipts' : kind === 'INVOICE' ? 'invoices' : 'refund notes', remaining: () => tx.issuedDocument.count({ where: { kind } }) });
            }
            if (parts.has('quotations')) series.push({ prefix: 'QUO', label: 'quotations', remaining: () => tx.quotation.count() });
            if (parts.has('pos')) series.push({ prefix: 'ORD', label: 'POS bills', remaining: () => tx.posOrder.count() });
            for (const s of series) {
              if ((await s.remaining()) === 0) {
                await tx.documentSequence.deleteMany({ where: { series: { startsWith: `${s.prefix}-` } } });
                numbersRestarted.push(s.label);
              } else numbersKept.push(s.label);
            }
          }
          return { deleted, staysReset, numbersRestarted, numbersKept };
        },
        { timeout: 120_000, maxWait: 10_000 },
      );
    } catch (e) {
      await this.storage.remove(fileKey(id)).catch(() => undefined); // nothing was deleted, so no copy to keep
      throw e;
    }

    // 3. The record of it.
    const backup: LaunchBackupDTO = { ...copy, counts: result.deleted };
    const state = await this.state();
    state.backups = [backup, ...state.backups].slice(0, 20);
    await this.save(state);
    const summary = Object.entries(result.deleted).map(([k, v]) => `${v} ${k}`).join(', ');
    await this.audit.record({
      actor,
      action: 'launch.clear',
      entityType: 'Launch',
      entityId: id,
      summary: `Launch: ${picked ? 'deleted hand-picked records' : `cleared test records up to ${cutoff.toISOString()}`} — ${summary}${result.staysReset ? `; ${result.staysReset} stays reset to unpaid` : ''}`,
      before: { parts: input.parts, cutoff: cutoff.toISOString(), includeOpenBills: input.includeOpenBills, restartNumbers: input.restartNumbers },
      after: { ...result, safetyCopy: id },
      req,
    });
    this.log.warn(`Launch clear by ${actor.name}: ${summary}`);
    return { cutoff: cutoff.toISOString(), ...result, backup };
  }

  /** Everything the clear will delete, as JSON (money as text), kept in private storage. */
  private async safetyCopy(id: string, parts: Set<LaunchPart>, w: Scope, stayIds: string[], cutoff: Date, actor: AuthUser): Promise<LaunchBackupDTO> {
    const data: Record<string, unknown> = {};
    const counts: Partial<Record<LaunchPart, number>> = {};
    let rows = 0;
    const take = async <T>(part: LaunchPart, key: string, load: () => Promise<T[]>) => {
      const r = await load();
      data[key] = r;
      rows += r.length;
      counts[part] = (counts[part] ?? 0) + r.length;
      if (rows > MAX_ROWS) throw badRequest(`That is more than ${MAX_ROWS.toLocaleString('en-GB')} records — choose an earlier cut-off and clear in steps.`);
    };
    if (parts.has('bookings'))
      await take('bookings', 'reservations', () =>
        this.prisma.reservation.findMany({
          where: w.bookings,
          include: { contact: { select: { id: true, name: true, phone: true, email: true } }, rooms: true, extras: true, changes: true, requests: true, assignments: true, feedback: true, folio: { include: { lines: true } }, payments: { include: { events: true } } },
        }),
      );
    if (parts.has('receipts')) await take('receipts', 'documents', () => this.prisma.issuedDocument.findMany({ where: w.documents }));
    if (parts.has('quotations')) await take('quotations', 'quotations', () => this.prisma.quotation.findMany({ where: w.quotations, include: { lines: true } }));
    if (parts.has('payments')) {
      await take('payments', 'paymentIntents', () => this.prisma.paymentIntent.findMany({ where: w.intents, include: { events: true } }));
      await take('payments', 'folioLines', () => this.prisma.folioLine.findMany({ where: w.folioLines }));
      data.staysBefore = stayIds.length ? await this.prisma.reservation.findMany({ where: { id: { in: stayIds } }, select: { id: true, code: true, paidMinor: true } }) : [];
    }
    if (parts.has('expenses')) await take('expenses', 'expenses', () => this.prisma.expense.findMany({ where: w.expenses }));
    if (parts.has('dayclose')) await take('dayclose', 'dayCloses', () => this.prisma.dayClose.findMany({ where: w.closings }));
    if (parts.has('pos')) await take('pos', 'posOrders', () => this.prisma.posOrder.findMany({ where: w.orders, include: { items: true } }));
    for (const part of EXTRA_PARTS) {
      if (!parts.has(part)) continue;
      for (const [key, list] of Object.entries(await extraCopy(this.prisma, w.extra, part))) await take(part, key, async () => list);
    }

    const createdAt = new Date().toISOString();
    const body = Buffer.from(JSON.stringify({ app: 'reberon-house', kind: 'launch-safety-copy', version: 1, id, createdAt, cutoff: cutoff.toISOString(), by: { id: actor.id, name: actor.name }, parts: [...parts], counts, ...data }, bigintSafe));
    await this.storage.put(fileKey(id), body, 'application/json');
    return { id, createdAt, byName: actor.name, bytes: body.length, counts };
  }

  // ───────── the safety copies ─────────

  async backupFile(id: string, actor: AuthUser, req: Request) {
    const b = (await this.state()).backups.find((x) => x.id === id);
    if (!b) throw notFound('Safety copy');
    const buf = await this.storage.get(fileKey(id)).catch(() => null);
    if (!buf) throw notFound('Safety copy');
    await this.audit.record({ actor, action: 'launch.download', entityType: 'Launch', entityId: id, summary: 'Downloaded a launch safety copy', req });
    return { buf, name: `reberon-launch-safety-copy-${b.createdAt.slice(0, 10)}-${id.slice(0, 8)}.json` };
  }
}

