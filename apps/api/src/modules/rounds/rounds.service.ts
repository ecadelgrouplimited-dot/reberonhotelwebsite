import { randomBytes, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { createStorage } from '@reberon/media';
import {
  zRoundSchedule,
  type CheckItem,
  type CheckpointCheckDTO,
  type CheckpointDTO,
  type ChecklistTemplateDTO,
  type MyRoundsDTO,
  type RoundDueDTO,
  type RoundSchedule,
  type RoundScanDTO,
  type RoundsTodayDTO,
  type zCheckpointInput,
  type zCheckpointPatch,
  type zChecklistTemplateInput,
  type zRoundConfirmInput,
  type zRoundMissInput,
  type zRoundScanInput,
} from '@reberon/contracts';
import type { Prisma } from '@reberon/db';
import { PrismaService } from '../../common/prisma.service.js';
import { AuditService } from '../../common/audit.service.js';
import { has, type AuthUser } from '../../common/auth.js';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors.js';
import { env } from '../../config.js';
import { renderQrSvg } from '../documents/qr.js';
import { docShell, esc, loadHotel } from '../documents/letterhead.js';
import { UpkeepService } from '../house/upkeep.service.js';
import { addDays, at, distanceM, dueState, duesBetween, kampalaYmd, matchDue, scheduleText, windowOf } from './schedule.js';

type CheckpointRow = Prisma.CheckpointGetPayload<object>;
type ScanRow = Prisma.RoundScanGetPayload<{ include: { checkpoint: true } }>;

const newToken = () => randomBytes(18).toString('base64url');
/** A scan's phone time more than this far ahead of the server is the phone's clock, not the truth. */
const CLOCK_SLACK_MS = 5 * 60_000;
/** The first scan with GPS at least this good sets an empty pin. */
const PIN_ACCURACY_M = 30;

@Injectable()
export class RoundsService {
  private readonly storage = createStorage();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly upkeep: UpkeepService,
  ) {}

  /* ───────── helpers ───────── */

  private sched(c: { schedule: unknown }): RoundSchedule {
    const p = zRoundSchedule.safeParse(c.schedule);
    return p.success ? p.data : { mode: 'ANY' };
  }

  private items(c: { items: unknown }): CheckItem[] {
    return Array.isArray(c.items) ? (c.items as CheckItem[]) : [];
  }

  private async departmentOf(userId: string) {
    const s = await this.prisma.staffProfile.findFirst({ where: { userId, status: { not: 'TERMINATED' } }, select: { departmentCode: true } });
    return s?.departmentCode ?? null;
  }

  private dayBounds(ymd: string) {
    return { from: at(ymd, '00:00'), to: at(addDays(ymd, 1), '00:00') };
  }

  private async savePhoto(dataUrl: string | undefined, key: string) {
    if (!dataUrl) return null;
    const m = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!m) throw badRequest('The photo could not be read');
    const buf = Buffer.from(m[2]!, 'base64');
    if (buf.length < 200 || buf.length > 64_000) throw badRequest('The photo is not the right size');
    await this.storage.put(key, buf, `image/${m[1] === 'jpg' ? 'jpeg' : m[1]}`);
    return key;
  }

  private toDTO(c: CheckpointRow, extra: { departmentName?: string | null; roomNumber?: string | null; today?: CheckpointDTO['today']; lastScanAt?: Date | null; showUrl?: boolean } = {}): CheckpointDTO {
    const s = this.sched(c);
    return {
      id: c.id,
      code: c.code,
      name: c.name,
      kind: c.kind as CheckpointDTO['kind'],
      zone: c.zone,
      departmentCode: c.departmentCode,
      departmentName: extra.departmentName ?? null,
      roomId: c.roomId,
      roomNumber: extra.roomNumber ?? null,
      items: this.items(c),
      schedule: s,
      url: extra.showUrl && c.kind !== 'DUTY' ? `${env.ADMIN_URL}/r/${c.token}` : null,
      tokenIssuedAt: c.tokenIssuedAt.toISOString(),
      lat: c.lat,
      lng: c.lng,
      radiusM: c.radiusM,
      offRadius: c.offRadius === 'REFUSE' ? 'REFUSE' : 'FLAG',
      needsConfirm: c.needsConfirm,
      isActive: c.isActive,
      scheduleText: scheduleText(s),
      today: extra.today ?? { due: 0, done: 0, confirmed: 0, missed: 0 },
      lastScanAt: extra.lastScanAt?.toISOString() ?? null,
    };
  }

  private scanDTO(r: ScanRow): RoundScanDTO {
    const answers = (Array.isArray(r.answers) ? r.answers : []) as RoundScanDTO['answers'];
    return {
      id: r.id,
      checkpointId: r.checkpointId,
      checkpointName: r.checkpoint.name,
      checkpointCode: r.checkpoint.code,
      zone: r.checkpoint.zone,
      userId: r.userId,
      userName: r.userName,
      departmentCode: r.departmentCode,
      scannedAt: r.scannedAt.toISOString(),
      receivedAt: r.receivedAt.toISOString(),
      dueAt: r.dueAt?.toISOString() ?? null,
      timing: r.timing as RoundScanDTO['timing'],
      distanceM: r.distanceM,
      accuracyM: r.accuracyM,
      hasPhoto: !!r.photoKey,
      answers,
      note: r.note,
      flags: r.flags,
      issue: r.issue,
      status: r.status as RoundScanDTO['status'],
      confirmedByName: r.confirmedByName,
      confirmedAt: r.confirmedAt?.toISOString() ?? null,
      confirmNote: r.confirmNote,
      workOrderId: r.workOrderId,
    };
  }

  private async names() {
    const [deps, rooms] = await Promise.all([
      this.prisma.hotelDepartment.findMany({ select: { code: true, name: true } }),
      this.prisma.room.findMany({ select: { id: true, number: true } }),
    ]);
    return { dep: new Map(deps.map((d) => [d.code, d.name])), room: new Map(rooms.map((r) => [r.id, r.number])) };
  }

  /** Today's due times of one checkpoint with their state, from its scans and miss notes. */
  private dues(c: CheckpointRow, scans: { id: string; dueAt: Date | null; timing: string; status: string }[], notes: { dueAt: Date; action: string; reason: string }[], ymd: string, now: Date): RoundDueDTO[] {
    const s = this.sched(c);
    const { from, to } = this.dayBounds(ymd);
    const byDue = new Map(scans.filter((x) => x.dueAt && x.status !== 'REJECTED').map((x) => [x.dueAt!.getTime(), x]));
    const noteBy = new Map(notes.map((n) => [n.dueAt.getTime(), n]));
    // A round due before the checkpoint existed can't have been missed.
    const since = c.createdAt.getTime() - windowOf(s).onTimeMin * 60_000;
    return duesBetween(s, from, to).filter((d) => d.getTime() >= since).map((d) => ({
      checkpointId: c.id,
      dueAt: d.toISOString(),
      ...dueState(s, d, now, byDue.get(d.getTime()) ?? null, noteBy.get(d.getTime()) ?? null),
    }));
  }

  /* ───────── checkpoints ───────── */

  async list(actor: AuthUser): Promise<CheckpointDTO[]> {
    const ymd = kampalaYmd(new Date());
    const today = await this.today(actor, ymd);
    return today.checkpoints.map(({ dues: _d, ...c }) => c);
  }

  private async assertDepartment(code: string | undefined | null) {
    if (!code) return;
    const d = await this.prisma.hotelDepartment.findUnique({ where: { code } });
    if (!d) throw badRequest(`There is no department ${code}`);
  }

  async create(input: z.infer<typeof zCheckpointInput>, actor: AuthUser): Promise<CheckpointDTO> {
    await this.assertDepartment(input.departmentCode);
    if (input.kind === 'CHECKLIST' && !input.items.length) throw badRequest('A checklist point needs at least one item');
    const code = input.code.toUpperCase();
    if (await this.prisma.checkpoint.findUnique({ where: { code } })) throw conflict(`The code ${code} is already used`);
    const c = await this.prisma.checkpoint.create({
      data: {
        code,
        name: input.name,
        kind: input.kind,
        zone: input.zone ?? null,
        departmentCode: input.departmentCode ?? null,
        roomId: input.roomId ?? null,
        items: input.kind === 'SCAN' ? [] : (input.items as unknown as Prisma.InputJsonValue),
        schedule: input.schedule as unknown as Prisma.InputJsonValue,
        token: newToken(),
        radiusM: input.radiusM,
        offRadius: input.offRadius,
        needsConfirm: input.needsConfirm,
        isActive: input.isActive,
      },
    });
    await this.audit.record({ actor, action: 'rounds.checkpoint.create', entityType: 'Checkpoint', entityId: c.id, summary: `Added checkpoint ${c.code} · ${c.name} (${scheduleText(this.sched(c))})` });
    return this.toDTO(c, { showUrl: true });
  }

  async update(id: string, input: z.infer<typeof zCheckpointPatch>, actor: AuthUser): Promise<CheckpointDTO> {
    const before = await this.prisma.checkpoint.findUnique({ where: { id } });
    if (!before) throw notFound('Checkpoint');
    await this.assertDepartment(input.departmentCode);
    const code = input.code?.toUpperCase();
    if (code && code !== before.code && (await this.prisma.checkpoint.findUnique({ where: { code } }))) throw conflict(`The code ${code} is already used`);
    const kind = input.kind ?? before.kind;
    const items = input.items ?? this.items(before);
    if (kind === 'CHECKLIST' && !items.length) throw badRequest('A checklist point needs at least one item');
    const c = await this.prisma.checkpoint.update({
      where: { id },
      data: {
        ...(code ? { code } : {}),
        ...(input.name ? { name: input.name } : {}),
        ...(input.kind ? { kind: input.kind } : {}),
        ...(input.zone !== undefined ? { zone: input.zone ?? null } : {}),
        ...(input.departmentCode !== undefined ? { departmentCode: input.departmentCode ?? null } : {}),
        ...(input.roomId !== undefined ? { roomId: input.roomId ?? null } : {}),
        ...(input.items ? { items: input.items as unknown as Prisma.InputJsonValue } : {}),
        ...(input.schedule ? { schedule: input.schedule as unknown as Prisma.InputJsonValue } : {}),
        ...(input.radiusM !== undefined ? { radiusM: input.radiusM } : {}),
        ...(input.offRadius ? { offRadius: input.offRadius } : {}),
        ...(input.needsConfirm !== undefined ? { needsConfirm: input.needsConfirm } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.resetLocation ? { lat: null, lng: null } : {}),
      },
    });
    await this.audit.record({ actor, action: 'rounds.checkpoint.update', entityType: 'Checkpoint', entityId: id, summary: `Updated checkpoint ${c.code} · ${c.name}${input.isActive === false ? ' (stopped)' : ''}${input.resetLocation ? ' · pin cleared' : ''}` });
    return this.toDTO(c, { showUrl: true });
  }

  async remove(id: string, actor: AuthUser) {
    const c = await this.prisma.checkpoint.findUnique({ where: { id }, include: { _count: { select: { scans: true } } } });
    if (!c) throw notFound('Checkpoint');
    if (c._count.scans > 0) {
      await this.prisma.checkpoint.update({ where: { id }, data: { isActive: false } });
      await this.audit.record({ actor, action: 'rounds.checkpoint.update', entityType: 'Checkpoint', entityId: id, summary: `Stopped checkpoint ${c.code} (it has ${c._count.scans} scans, so it is kept)` });
      return { deleted: false, stopped: true };
    }
    await this.prisma.checkpoint.delete({ where: { id } });
    await this.audit.record({ actor, action: 'rounds.checkpoint.delete', entityType: 'Checkpoint', entityId: id, summary: `Deleted checkpoint ${c.code} · ${c.name}` });
    return { deleted: true, stopped: false };
  }

  /** A copied or damaged sticker: a new code, and the old one stops working at once. */
  async reissue(id: string, actor: AuthUser): Promise<CheckpointDTO> {
    const c = await this.prisma.checkpoint.findUnique({ where: { id } });
    if (!c) throw notFound('Checkpoint');
    if (c.kind === 'DUTY') throw badRequest('A duty has no sticker');
    const u = await this.prisma.checkpoint.update({ where: { id }, data: { token: newToken(), tokenIssuedAt: new Date() } });
    await this.audit.record({ actor, action: 'rounds.checkpoint.reissue', entityType: 'Checkpoint', entityId: id, summary: `Re-issued the sticker of ${c.code} · ${c.name}; the old one no longer scans` });
    return this.toDTO(u, { showUrl: true });
  }

  /** Stickers to print: an A4 sheet of several, or one large per page. */
  async stickers(ids: string[], layout: 'SHEET' | 'PAGE', autoprint: boolean) {
    const rows = await this.prisma.checkpoint.findMany({ where: { id: { in: ids }, kind: { not: 'DUTY' } }, orderBy: [{ zone: 'asc' }, { name: 'asc' }] });
    if (!rows.length) throw notFound('Checkpoints to print');
    const hotel = await loadHotel(this.prisma);
    const big = layout === 'PAGE';
    const nonce = randomBytes(16).toString('base64');
    const one = (c: CheckpointRow) => `
      <article class="st">
        <div class="hd">${esc(hotel.name)} · Duty rounds</div>
        <div class="qr">${renderQrSvg(`${env.ADMIN_URL}/r/${c.token}`, big ? 420 : 170)}</div>
        <div class="nm">${esc(c.name)}</div>
        <div class="cd">${esc(c.code)}${c.zone ? ` · ${esc(c.zone)}` : ''}</div>
        <div class="sc">${esc(scheduleText(this.sched(c)))}</div>
        <div class="ft">Scan with the House app</div>
      </article>`;
    const css = `
      @page { size: A4; margin: ${big ? '18mm' : '10mm'}; }
      .grid { display: grid; grid-template-columns: ${big ? '1fr' : 'repeat(3, 1fr)'}; gap: ${big ? '0' : '6mm'}; }
      .st { border: 1.5px solid #1A1E43; border-radius: 4mm; padding: ${big ? '12mm' : '4mm'}; text-align: center; break-inside: avoid; ${big ? 'break-after: page; min-height: 240mm; display:flex; flex-direction:column; justify-content:center;' : ''} }
      .hd { font-size: ${big ? '16px' : '9px'}; font-weight: 700; color: #D76E1B; letter-spacing: .02em; }
      .qr { display: flex; justify-content: center; margin: ${big ? '10mm 0' : '2mm 0'}; }
      .qr svg { width: ${big ? '150mm' : '42mm'}; height: auto; }
      .nm { font-size: ${big ? '30px' : '12.5px'}; font-weight: 800; color: #1A1E43; line-height: 1.15; }
      .cd { font-size: ${big ? '18px' : '9.5px'}; font-weight: 700; margin-top: 1mm; }
      .sc { font-size: ${big ? '16px' : '9px'}; color: #333; margin-top: 1mm; }
      .ft { font-size: ${big ? '14px' : '8px'}; color: #555; margin-top: 2mm; }`;
    const html = docShell({ title: `Duty rounds stickers (${rows.length})`, nonce, narrow: false, body: `<div class="grid">${rows.map(one).join('')}</div>`, css, autoprint });
    return { html, nonce };
  }

  /* ───────── checklist templates ───────── */

  async templates(): Promise<ChecklistTemplateDTO[]> {
    const rows = await this.prisma.checklistTemplate.findMany({ orderBy: { name: 'asc' } });
    return rows.map((t) => ({ id: t.id, name: t.name, items: this.items(t) }));
  }

  async saveTemplate(id: string | null, input: z.infer<typeof zChecklistTemplateInput>, actor: AuthUser): Promise<ChecklistTemplateDTO> {
    const data = { name: input.name, items: input.items as unknown as Prisma.InputJsonValue };
    const t = id ? await this.prisma.checklistTemplate.update({ where: { id }, data }) : await this.prisma.checklistTemplate.create({ data });
    await this.audit.record({ actor, action: id ? 'rounds.template.update' : 'rounds.template.create', entityType: 'ChecklistTemplate', entityId: t.id, summary: `${id ? 'Updated' : 'Added'} checklist ${t.name} (${input.items.length} items)` });
    return { id: t.id, name: t.name, items: this.items(t) };
  }

  async removeTemplate(id: string, actor: AuthUser) {
    const t = await this.prisma.checklistTemplate.findUnique({ where: { id } });
    if (!t) throw notFound('Checklist');
    await this.prisma.checklistTemplate.delete({ where: { id } });
    await this.audit.record({ actor, action: 'rounds.template.delete', entityType: 'ChecklistTemplate', entityId: id, summary: `Deleted checklist ${t.name}` });
    return { deleted: true };
  }

  /* ───────── at a checkpoint ───────── */

  private async byTokenOrId(token: string | undefined, checkpointId: string | undefined) {
    if (token) {
      const c = await this.prisma.checkpoint.findUnique({ where: { token } });
      if (!c) throw badRequest('This sticker is no longer valid: it was re-issued. Use the new sticker at this place.');
      if (!c.isActive) throw badRequest(`${c.name} is switched off`);
      return c;
    }
    if (!checkpointId) throw badRequest('Scan the sticker');
    const c = await this.prisma.checkpoint.findUnique({ where: { id: checkpointId } });
    if (!c || !c.isActive) throw notFound('Checkpoint');
    if (c.kind !== 'DUTY') throw badRequest(`${c.name} has a sticker: scan it at the place`);
    return c;
  }

  /** What the phone shows after scanning a sticker (or opening a duty): the checklist, the due time, and for a manager the work to confirm. */
  async check(actor: AuthUser, token?: string, checkpointId?: string): Promise<CheckpointCheckDTO> {
    const c = await this.byTokenOrId(token, checkpointId);
    const now = new Date();
    const ymd = kampalaYmd(now);
    const { from, to } = this.dayBounds(ymd);
    const [scans, notes, pending, n] = await Promise.all([
      this.prisma.roundScan.findMany({ where: { checkpointId: c.id, scannedAt: { gte: new Date(from.getTime() - 86_400_000), lt: to } }, select: { id: true, dueAt: true, timing: true, status: true } }),
      this.prisma.roundMissNote.findMany({ where: { checkpointId: c.id, dueAt: { gte: from, lt: to } } }),
      has(actor, 'rounds:confirm')
        ? this.prisma.roundScan.findMany({ where: { checkpointId: c.id, status: 'SUBMITTED', userId: { not: actor.id }, scannedAt: { gte: new Date(now.getTime() - 2 * 86_400_000) } }, include: { checkpoint: true }, orderBy: { scannedAt: 'desc' }, take: 50 })
        : Promise.resolve([] as ScanRow[]),
      this.names(),
    ]);
    const dues = this.dues(c, scans, notes, ymd, now);
    const dueNow = dues.find((d) => d.state === 'DUE') ?? null;
    return {
      checkpoint: this.toDTO(c, { departmentName: c.departmentCode ? (n.dep.get(c.departmentCode) ?? null) : null, roomNumber: c.roomId ? (n.room.get(c.roomId) ?? null) : null }),
      dueNow,
      pending: pending.map((p) => this.scanDTO(p)),
      canConfirm: has(actor, 'rounds:confirm'),
    };
  }

  /** Staff record a visit: who, where, when, the answers, the photo. */
  async scan(input: z.infer<typeof zRoundScanInput>, actor: AuthUser): Promise<RoundScanDTO> {
    const c = await this.byTokenOrId(input.token, input.checkpointId);
    const myDept = await this.departmentOf(actor.id);
    if (c.departmentCode && myDept !== c.departmentCode && !has(actor, 'rounds:confirm')) {
      const dep = await this.prisma.hotelDepartment.findUnique({ where: { code: c.departmentCode }, select: { name: true } });
      throw forbidden(`${c.name} is checked by ${dep?.name ?? c.departmentCode}. Ask your supervisor if you should be on this round.`);
    }
    const flags: string[] = [];
    const now = new Date();
    let scannedAt = new Date(input.scannedAt);
    if (scannedAt.getTime() > now.getTime() + CLOCK_SLACK_MS) {
      flags.push('CLOCK');
      scannedAt = now;
    }
    if (now.getTime() - scannedAt.getTime() > 3 * 86_400_000) throw badRequest('This scan is more than three days old and can no longer be sent');

    // Where the phone was.
    let distance: number | null = null;
    let setPin = false;
    if (c.kind !== 'DUTY') {
      if (input.lat === undefined || input.lng === undefined) flags.push('NO_GPS');
      else {
        if ((input.accuracyM ?? 999) > 50) flags.push('WEAK_GPS');
        if (c.lat === null || c.lng === null) setPin = (input.accuracyM ?? 999) <= PIN_ACCURACY_M;
        else {
          distance = distanceM({ lat: c.lat, lng: c.lng }, { lat: input.lat, lng: input.lng });
          const slack = Math.min(input.accuracyM ?? 0, 50);
          if (distance > c.radiusM + slack) {
            if (c.offRadius === 'REFUSE') throw badRequest(`You are about ${distance} m from ${c.name}. Scan it standing at the sticker.`);
            flags.push('OFF_RADIUS');
          }
        }
      }
    }

    // The answers, checked against the checklist.
    const items = this.items(c);
    const given = new Map(input.answers.map((a) => [a.itemId, a]));
    const answers: RoundScanDTO['answers'] = [];
    for (const it of c.kind === 'SCAN' ? [] : items) {
      const a = given.get(it.id);
      const value = (a?.value ?? '').trim();
      if (!value) {
        if (it.required) throw badRequest(`Answer “${it.label}”`, [{ path: `answers.${it.id}`, message: 'Required' }]);
        continue;
      }
      let alert = false;
      if (it.type === 'YES_NO') {
        if (!['YES', 'NO'].includes(value)) throw badRequest(`Answer “${it.label}” with Yes or No`);
        alert = it.alertOn.includes(value);
      } else if (it.type === 'CHOICE') {
        if (it.options.length && !it.options.includes(value)) throw badRequest(`“${value}” is not a choice for “${it.label}”`);
        alert = it.alertOn.includes(value);
      } else if (it.type === 'NUMBER') {
        const n = Number(value);
        if (!Number.isFinite(n)) throw badRequest(`“${it.label}” needs a number`);
        alert = (it.min !== undefined && n < it.min) || (it.max !== undefined && n > it.max);
      }
      const reason = a?.reason?.trim() || null;
      if (alert && !reason) throw badRequest(`Say why: “${it.label}” is ${value}`, [{ path: `answers.${it.id}.reason`, message: 'Say why' }]);
      answers.push({ itemId: it.id, label: it.label, value, alert, reason });
    }
    const issue = answers.some((a) => a.alert);
    if (issue) flags.push('ITEM_FAILED');

    // The due time it counts for (one scan per due time; a second is extra).
    const taken = new Set(
      (
        await this.prisma.roundScan.findMany({
          where: { checkpointId: c.id, status: { not: 'REJECTED' }, dueAt: { gte: new Date(scannedAt.getTime() - 2 * 86_400_000), lte: new Date(scannedAt.getTime() + 2 * 86_400_000) } },
          select: { dueAt: true },
        })
      ).map((x) => x.dueAt!.getTime()),
    );
    const { dueAt, timing } = matchDue(this.sched(c), scannedAt, taken);

    const id = randomUUID();
    const photoKey = c.kind === 'DUTY' ? null : await this.savePhoto(input.photo, `private/rounds/${id}.jpg`);
    if (c.kind !== 'DUTY' && !photoKey) flags.push('NO_PHOTO');

    const auto = !c.needsConfirm;
    const row = await this.prisma.$transaction(async (tx) => {
      if (setPin) await tx.checkpoint.update({ where: { id: c.id }, data: { lat: input.lat!, lng: input.lng! } });
      return tx.roundScan.create({
        data: {
          id,
          checkpointId: c.id,
          userId: actor.id,
          userName: actor.name,
          departmentCode: myDept,
          scannedAt,
          dueAt,
          timing,
          lat: input.lat ?? null,
          lng: input.lng ?? null,
          accuracyM: input.accuracyM !== undefined ? Math.round(input.accuracyM) : null,
          distanceM: setPin ? 0 : distance,
          photoKey,
          answers: answers as unknown as Prisma.InputJsonValue,
          note: input.note ?? null,
          flags,
          issue,
          ...(auto ? { status: 'CONFIRMED', confirmedByName: 'No confirmation needed', confirmedAt: now } : {}),
        },
        include: { checkpoint: true },
      });
    });

    // A problem goes to maintenance in one tap.
    let workOrderId: string | null = null;
    if (issue && input.reportIssue) {
      const failed = answers.filter((a) => a.alert);
      const wo = await this.upkeep.createWorkOrder(
        {
          title: `${c.name}: ${failed.map((f) => f.label).join(', ')}`.slice(0, 140),
          details: [...failed.map((f) => `${f.label}: ${f.value} — ${f.reason}`), input.note ? `Note: ${input.note}` : '', `Reported from duty round ${c.code} by ${actor.name}`].filter(Boolean).join('\n'),
          category: 'OTHER',
          priority: 'NORMAL',
          ...(c.roomId ? { roomId: c.roomId } : { location: [c.zone, c.name].filter(Boolean).join(' · ').slice(0, 120) }),
        },
        actor,
      );
      workOrderId = wo.id;
      await this.prisma.roundScan.update({ where: { id }, data: { workOrderId } });
    }

    await this.audit.record({
      actor,
      action: 'rounds.scan',
      entityType: 'RoundScan',
      entityId: id,
      summary: `Scanned ${c.code} · ${c.name}: ${timing.toLowerCase().replace('_', ' ')}${dueAt ? ` for ${dueAt.toISOString()}` : ''}${issue ? ' · problem reported' : ''}${flags.length ? ` · ${flags.join(', ')}` : ''}`,
    });
    return this.scanDTO({ ...row, workOrderId });
  }

  /** The manager at the place confirms (or rejects) what staff did. They must scan the same sticker. */
  async confirm(input: z.infer<typeof zRoundConfirmInput>, actor: AuthUser) {
    const scans = await this.prisma.roundScan.findMany({ where: { id: { in: input.decisions.map((d) => d.scanId) } }, include: { checkpoint: true } });
    if (scans.length !== input.decisions.length) throw notFound('Scan');
    const c = scans[0]!.checkpoint;
    if (scans.some((s) => s.checkpointId !== c.id)) throw badRequest('Confirm one checkpoint at a time');
    if (scans.some((s) => s.userId === actor.id)) throw forbidden('You cannot confirm your own work');
    if (scans.some((s) => s.status !== 'SUBMITTED')) throw conflict('Someone has already confirmed or rejected some of these. Refresh.');
    for (const d of input.decisions) if (d.decision === 'REJECT' && !d.note) throw badRequest('Say why the work is rejected');

    // Being there: the sticker in hand (a duty has none) and, when known, the position.
    let distance: number | null = null;
    if (c.kind !== 'DUTY') {
      if (!input.token || input.token !== c.token) throw badRequest(`Scan the sticker at ${c.name} to confirm: confirmations are made at the place.`);
      if (input.lat !== undefined && input.lng !== undefined && c.lat !== null && c.lng !== null) {
        distance = distanceM({ lat: c.lat, lng: c.lng }, { lat: input.lat, lng: input.lng });
        if (distance > c.radiusM * 2 + Math.min(input.accuracyM ?? 0, 50)) throw badRequest(`You are about ${distance} m from ${c.name}. Confirm standing at the place.`);
      }
    }
    const now = new Date();
    const confirmPhotoKey = c.kind === 'DUTY' ? null : await this.savePhoto(input.photo, `private/rounds/confirm-${randomUUID()}.jpg`);
    await this.prisma.$transaction(
      input.decisions.map((d) =>
        this.prisma.roundScan.update({
          where: { id: d.scanId },
          data: {
            status: d.decision === 'CONFIRM' ? 'CONFIRMED' : 'REJECTED',
            confirmedById: actor.id,
            confirmedByName: actor.name,
            confirmedAt: now,
            confirmNote: d.note ?? null,
            confirmDistanceM: distance,
            confirmPhotoKey,
          },
        }),
      ),
    );
    const ok = input.decisions.filter((d) => d.decision === 'CONFIRM').length;
    const no = input.decisions.length - ok;
    await this.audit.record({
      actor,
      action: 'rounds.confirm',
      entityType: 'Checkpoint',
      entityId: c.id,
      summary: `At ${c.code} · ${c.name}: confirmed ${ok}${no ? `, rejected ${no}` : ''} (${scans.map((s) => s.userName).join(', ')})${distance !== null ? ` · ${distance} m from the pin` : ''}`,
    });
    return { confirmed: ok, rejected: no };
  }

  /* ───────── views ───────── */

  async mine(actor: AuthUser): Promise<MyRoundsDTO> {
    const now = new Date();
    const ymd = kampalaYmd(now);
    const { from, to } = this.dayBounds(ymd);
    const dept = await this.departmentOf(actor.id);
    const all = has(actor, 'rounds:confirm');
    const cps = await this.prisma.checkpoint.findMany({
      where: { isActive: true, ...(all ? {} : { OR: [{ departmentCode: null }, ...(dept ? [{ departmentCode: dept }] : [])] }) },
      orderBy: [{ zone: 'asc' }, { name: 'asc' }],
    });
    const ids = cps.map((c) => c.id);
    const [scans, notes, recent, toConfirm] = await Promise.all([
      this.prisma.roundScan.findMany({ where: { checkpointId: { in: ids }, scannedAt: { gte: new Date(from.getTime() - 86_400_000), lt: to } }, select: { id: true, checkpointId: true, dueAt: true, timing: true, status: true } }),
      this.prisma.roundMissNote.findMany({ where: { checkpointId: { in: ids }, dueAt: { gte: from, lt: to } } }),
      this.prisma.roundScan.findMany({ where: { userId: actor.id, scannedAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } }, include: { checkpoint: true }, orderBy: { scannedAt: 'desc' }, take: 40 }),
      all ? this.prisma.roundScan.count({ where: { status: 'SUBMITTED', userId: { not: actor.id }, scannedAt: { gte: new Date(now.getTime() - 2 * 86_400_000) } } }) : Promise.resolve(0),
    ]);
    const items = cps.map((c) => {
      const dues = this.dues(c, scans.filter((s) => s.checkpointId === c.id), notes.filter((n) => n.checkpointId === c.id), ymd, now);
      const next = dues.find((d) => d.state === 'DUE') ?? dues.find((d) => d.state === 'UPCOMING') ?? null;
      return {
        checkpoint: { id: c.id, code: c.code, name: c.name, kind: c.kind as CheckpointDTO['kind'], zone: c.zone, scheduleText: scheduleText(this.sched(c)), needsConfirm: c.needsConfirm },
        next,
        doneToday: dues.filter((d) => d.state === 'DONE' || d.state === 'LATE').length,
        dueToday: dues.length,
      };
    });
    const rank = (x: (typeof items)[number]) => (x.next?.state === 'DUE' ? 0 : x.next ? 1 : 2);
    items.sort((a, b) => rank(a) - rank(b) || (a.next?.dueAt ?? '').localeCompare(b.next?.dueAt ?? ''));
    return { date: ymd, items, recent: recent.map((r) => this.scanDTO(r)), toConfirm };
  }

  async today(_actor: AuthUser, ymd = kampalaYmd(new Date())): Promise<RoundsTodayDTO> {
    const now = new Date();
    const { from, to } = this.dayBounds(ymd);
    const [cps, scans, notes, n, yesterday] = await Promise.all([
      this.prisma.checkpoint.findMany({ orderBy: [{ isActive: 'desc' }, { zone: 'asc' }, { name: 'asc' }] }),
      this.prisma.roundScan.findMany({ where: { scannedAt: { gte: new Date(from.getTime() - 86_400_000), lt: to } }, include: { checkpoint: true }, orderBy: { scannedAt: 'desc' } }),
      this.prisma.roundMissNote.findMany({ where: { dueAt: { gte: from, lt: to } } }),
      this.names(),
      this.prisma.roundScan.count({ where: { scannedAt: { gte: new Date(from.getTime() - 86_400_000), lt: new Date(Math.min(now.getTime(), to.getTime()) - 86_400_000) } } }),
    ]);
    const lastBy = new Map<string, Date>();
    for (const s of scans) if (!lastBy.has(s.checkpointId)) lastBy.set(s.checkpointId, s.scannedAt);
    const dayScans = scans.filter((s) => s.scannedAt >= from);
    const byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, due: 0, done: 0 }));
    let due = 0;
    let done = 0;
    let confirmed = 0;
    let missed = 0;
    const checkpoints = cps.map((c) => {
      const dues = c.isActive ? this.dues(c, scans.filter((s) => s.checkpointId === c.id), notes.filter((x) => x.checkpointId === c.id), ymd, now) : [];
      const counted = dues.filter((d) => ['DONE', 'LATE', 'MISSED'].includes(d.state));
      const t = { due: dues.filter((d) => d.state !== 'EXCUSED').length, done: dues.filter((d) => d.state === 'DONE' || d.state === 'LATE').length, confirmed: dues.filter((d) => d.confirmed).length, missed: dues.filter((d) => d.state === 'MISSED').length };
      due += counted.length;
      done += t.done;
      confirmed += t.confirmed;
      missed += t.missed;
      for (const d of dues) {
        if (d.state === 'EXCUSED') continue;
        const h = Number(new Date(new Date(d.dueAt).getTime() + 3 * 3600_000).toISOString().slice(11, 13));
        byHour[h]!.due++;
        if (d.state === 'DONE' || d.state === 'LATE') byHour[h]!.done++;
      }
      return {
        ...this.toDTO(c, { departmentName: c.departmentCode ? (n.dep.get(c.departmentCode) ?? null) : null, roomNumber: c.roomId ? (n.room.get(c.roomId) ?? null) : null, today: t, lastScanAt: lastBy.get(c.id) ?? null, showUrl: true }),
        dues,
      };
    });
    const people = new Map<string, { userId: string; name: string; scans: number; lastAt: string }>();
    for (const s of dayScans) {
      const p = people.get(s.userId) ?? { userId: s.userId, name: s.userName, scans: 0, lastAt: s.scannedAt.toISOString() };
      p.scans++;
      people.set(s.userId, p);
    }
    const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 100);
    return {
      date: ymd,
      scansToday: dayScans.length,
      scansYesterdayByNow: yesterday,
      due,
      done,
      confirmed,
      missed,
      waitingConfirmation: dayScans.filter((s) => s.status === 'SUBMITTED').length,
      issues: dayScans.filter((s) => s.issue).length,
      compliance: pct(done, due),
      confirmedRate: pct(confirmed, due),
      byHour,
      checkpoints,
      latest: dayScans.slice(0, 30).map((s) => this.scanDTO(s)),
      people: [...people.values()].sort((a, b) => b.scans - a.scans),
    };
  }

  async log(q: { from?: string; to?: string; checkpointId?: string; userId?: string; status?: string; issues?: boolean }): Promise<RoundScanDTO[]> {
    const ymd = kampalaYmd(new Date());
    const from = at(q.from ?? addDays(ymd, -6), '00:00');
    const to = at(addDays(q.to ?? ymd, 1), '00:00');
    const rows = await this.prisma.roundScan.findMany({
      where: {
        scannedAt: { gte: from, lt: to },
        ...(q.checkpointId ? { checkpointId: q.checkpointId } : {}),
        ...(q.userId ? { userId: q.userId } : {}),
        ...(q.status ? { status: q.status } : {}),
        ...(q.issues ? { issue: true } : {}),
      },
      include: { checkpoint: true },
      orderBy: { scannedAt: 'desc' },
      take: 1000,
    });
    return rows.map((r) => this.scanDTO(r));
  }

  async waiting(actor: AuthUser): Promise<RoundScanDTO[]> {
    const rows = await this.prisma.roundScan.findMany({
      where: { status: 'SUBMITTED', userId: { not: actor.id }, scannedAt: { gte: new Date(Date.now() - 7 * 86_400_000) } },
      include: { checkpoint: true },
      orderBy: { scannedAt: 'asc' },
      take: 300,
    });
    return rows.map((r) => this.scanDTO(r));
  }

  async photo(scanId: string, which: 'scan' | 'confirm', actor: AuthUser) {
    const s = await this.prisma.roundScan.findUnique({ where: { id: scanId }, include: { checkpoint: { select: { code: true } } } });
    const key = which === 'confirm' ? s?.confirmPhotoKey : s?.photoKey;
    if (!s || !key) throw notFound('Photo');
    const body = await this.storage.get(key);
    await this.audit.record({ actor, action: 'rounds.photo.view', entityType: 'RoundScan', entityId: scanId, summary: `Viewed the ${which === 'confirm' ? 'confirmation ' : ''}photo of ${s.userName}'s scan at ${s.checkpoint.code}` });
    return body;
  }

  async missNote(input: z.infer<typeof zRoundMissInput>, actor: AuthUser) {
    const c = await this.prisma.checkpoint.findUnique({ where: { id: input.checkpointId } });
    if (!c) throw notFound('Checkpoint');
    const dueAt = new Date(input.dueAt);
    const isDue = duesBetween(this.sched(c), new Date(dueAt.getTime() - 60_000), new Date(dueAt.getTime() + 60_000)).some((d) => d.getTime() === dueAt.getTime());
    if (!isDue) throw badRequest('That is not one of this checkpoint’s due times');
    const { lateMin } = windowOf(this.sched(c));
    if (Date.now() < dueAt.getTime() + lateMin * 60_000 && input.action === 'FOLLOWED_UP') throw badRequest('It is not missed yet');
    const row = await this.prisma.roundMissNote.upsert({
      where: { checkpointId_dueAt: { checkpointId: c.id, dueAt } },
      create: { checkpointId: c.id, dueAt, action: input.action, reason: input.reason, byId: actor.id, byName: actor.name },
      update: { action: input.action, reason: input.reason, byId: actor.id, byName: actor.name },
    });
    await this.audit.record({ actor, action: 'rounds.missed', entityType: 'Checkpoint', entityId: c.id, summary: `${input.action === 'EXCUSED' ? 'Excused' : 'Followed up'} the ${dueAt.toISOString()} round of ${c.code}: ${input.reason}` });
    return { id: row.id, action: row.action };
  }
}
