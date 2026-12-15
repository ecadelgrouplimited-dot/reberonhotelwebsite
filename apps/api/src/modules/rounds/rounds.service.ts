import { randomBytes, randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { z } from 'zod';
import { createStorage } from '@reberon/media';
import {
  areaCodeOf,
  checkpointCodeOf,
  zRoundAreaInput,
  type RoundAreaDTO,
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
  type zRoomCheckpointsInput,
  type RoundsPerformanceDTO,
  type PublicRoundReceiptDTO,
  type RoundsAlertPrefsDTO,
  type RoundReceiptDTO,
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
import { RackService } from '../house/rack.service.js';
import { addDays, at, distanceM, duesBetween, kampalaYmd, matchDeadline, matchDue, scheduleText, windowOf } from './schedule.js';
import { dayBounds, duesFor, optionsOf, scheduleOf } from './day.js';
import { loadNotificationRules } from '../../common/notification-rules.js';
import { receiptCode, roundNumber, scanIdOfCode, seqFromQuery } from './receipt.js';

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
  private readonly logger = new Logger('Rounds');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly upkeep: UpkeepService,
    private readonly rack: RackService,
  ) {}

  /* ───────── helpers ───────── */

  private sched(c: { schedule: unknown }): RoundSchedule {
    return scheduleOf(c);
  }


  private items(c: { items: unknown }): CheckItem[] {
    return Array.isArray(c.items) ? (c.items as CheckItem[]) : [];
  }

  /** Who they are in HR: by House account, or (PIN sign-in without an account) by the staff record itself. */
  private staffWhere(actorId: string) {
    return { OR: [{ userId: actorId }, { id: actorId }], status: { not: 'TERMINATED' } };
  }

  private async departmentOf(userId: string) {
    const s = await this.prisma.staffProfile.findFirst({ where: this.staffWhere(userId), select: { departmentCode: true } });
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
      areaId: c.areaId,
      departmentCode: c.departmentCode,
      departmentName: extra.departmentName ?? null,
      roomId: c.roomId,
      roomNumber: extra.roomNumber ?? null,
      items: this.items(c),
      options: optionsOf(c),
      schedule: s,
      url: extra.showUrl && c.kind !== 'DUTY' ? `${env.ADMIN_URL}/r/${c.token}` : null,
      tokenIssuedAt: c.tokenIssuedAt.toISOString(),
      lat: c.lat,
      lng: c.lng,
      radiusM: c.radiusM,
      offRadius: c.offRadius === 'REFUSE' ? 'REFUSE' : 'FLAG',
      needsConfirm: c.needsConfirm,
      isActive: c.isActive,
      hasTag: !!c.nfcSerial,
      requireTap: c.requireTap,
      autoSource: (c.autoSource as CheckpointDTO['autoSource']) ?? null,
      autoDepartment: c.autoDepartment,
      scheduleText: scheduleText(s),
      today: extra.today ?? { due: 0, done: 0, confirmed: 0, missed: 0 },
      lastScanAt: extra.lastScanAt?.toISOString() ?? null,
    };
  }

  private scanDTO(r: ScanRow): RoundScanDTO {
    const answers = (Array.isArray(r.answers) ? r.answers : []) as RoundScanDTO['answers'];
    return {
      id: r.id,
      number: roundNumber(r.seq, r.receivedAt),
      checkpointKind: r.checkpoint.kind as RoundScanDTO['checkpointKind'],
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
    const { from, to } = dayBounds(ymd);
    return duesFor(c, scans, notes, from, to, now);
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

  /** The area chosen (its name becomes the checkpoint's zone). */
  private async areaFor(areaId: string | null | undefined) {
    if (!areaId) return null;
    const a = await this.prisma.roundArea.findUnique({ where: { id: areaId } });
    if (!a) throw badRequest('That area no longer exists');
    return a;
  }

  /** A code nobody uses yet: the base, then BASE-2, BASE-3… */
  private async freeCode(base: string, exceptId?: string) {
    const root = base.toUpperCase().slice(0, 27).replace(/-+$/, '') || 'POINT';
    for (let n = 1; n < 500; n++) {
      const code = n === 1 ? root : `${root}-${n}`;
      const hit = await this.prisma.checkpoint.findUnique({ where: { code }, select: { id: true } });
      if (!hit || hit.id === exceptId) return code;
    }
    return `${root.slice(0, 20)}-${Date.now().toString(36).toUpperCase()}`;
  }

  async create(input: z.infer<typeof zCheckpointInput>, actor: AuthUser): Promise<CheckpointDTO> {
    await this.assertDepartment(input.departmentCode);
    if (input.kind === 'CHECKLIST' && !input.items.length) throw badRequest('A checklist point needs at least one item');
    const area = await this.areaFor(input.areaId);
    let code: string;
    if (input.code && input.code.length >= 2) {
      code = input.code.toUpperCase();
      if (await this.prisma.checkpoint.findUnique({ where: { code } })) throw conflict(`The code ${code} is already used`);
    } else code = await this.freeCode(checkpointCodeOf(input.name, area?.code, area?.name));
    const c = await this.prisma.checkpoint.create({
      data: {
        code,
        name: input.name,
        kind: input.kind,
        zone: area ? area.name : (input.zone ?? null),
        areaId: area?.id ?? null,
        departmentCode: input.departmentCode ?? null,
        roomId: input.roomId ?? null,
        items: input.kind === 'SCAN' || input.kind === 'CLOCK' ? [] : (input.items as unknown as Prisma.InputJsonValue),
        schedule: input.schedule as unknown as Prisma.InputJsonValue,
        options: (input.options ?? {}) as unknown as Prisma.InputJsonValue,
        token: newToken(),
        radiusM: input.radiusM,
        offRadius: input.offRadius,
        needsConfirm: input.needsConfirm,
        isActive: input.isActive,
        requireTap: input.kind !== 'DUTY' && input.requireTap,
        autoSource: input.kind === 'DUTY' ? (input.autoSource ?? null) : null,
        autoDepartment: input.kind === 'DUTY' && input.autoSource ? (input.autoDepartment || null) : null,
      },
    });
    await this.audit.record({ actor, action: 'rounds.checkpoint.create', entityType: 'Checkpoint', entityId: c.id, summary: `Added checkpoint ${c.code} · ${c.name} (${scheduleText(this.sched(c))})` });
    return this.toDTO(c, { showUrl: true });
  }

  async update(id: string, input: z.infer<typeof zCheckpointPatch>, actor: AuthUser): Promise<CheckpointDTO> {
    const before = await this.prisma.checkpoint.findUnique({ where: { id } });
    if (!before) throw notFound('Checkpoint');
    await this.assertDepartment(input.departmentCode);
    const code = input.code && input.code.length >= 2 ? input.code.toUpperCase() : undefined;
    const area = input.areaId !== undefined ? await this.areaFor(input.areaId) : undefined;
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
        ...(area !== undefined ? { areaId: area?.id ?? null, ...(area ? { zone: area.name } : {}) } : {}),
        ...(input.departmentCode !== undefined ? { departmentCode: input.departmentCode ?? null } : {}),
        ...(input.roomId !== undefined ? { roomId: input.roomId ?? null } : {}),
        ...(input.items ? { items: input.items as unknown as Prisma.InputJsonValue } : {}),
        ...(input.schedule ? { schedule: input.schedule as unknown as Prisma.InputJsonValue } : {}),
        ...(input.options ? { options: input.options as unknown as Prisma.InputJsonValue } : {}),
        ...(input.radiusM !== undefined ? { radiusM: input.radiusM } : {}),
        ...(input.offRadius ? { offRadius: input.offRadius } : {}),
        ...(input.needsConfirm !== undefined ? { needsConfirm: input.needsConfirm } : {}),
        ...(input.requireTap !== undefined ? { requireTap: kind !== 'DUTY' && input.requireTap } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.resetLocation ? { lat: null, lng: null } : {}),
        ...(input.autoSource !== undefined ? { autoSource: kind === 'DUTY' ? input.autoSource : null } : {}),
        ...(input.autoDepartment !== undefined ? { autoDepartment: input.autoDepartment || null } : {}),
        ...(kind !== 'DUTY' ? { autoSource: null, autoDepartment: null } : {}),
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

  /* ───────── NFC tags ───────── */

  private static tagKey(serial: string) {
    return serial.toLowerCase().replace(/[^0-9a-z]/g, '');
  }

  /** Bind (or unbind) a tag to a checkpoint. A tag belongs to one checkpoint only. */
  async setTag(id: string, serial: string | null, actor: AuthUser): Promise<CheckpointDTO> {
    const c = await this.prisma.checkpoint.findUnique({ where: { id } });
    if (!c) throw notFound('Checkpoint');
    if (c.kind === 'DUTY') throw badRequest('A duty has no place, so no tag');
    const key = serial ? RoundsService.tagKey(serial) : null;
    if (key !== null && key.length < 4) throw badRequest('That tag could not be read');
    if (key) {
      const other = await this.prisma.checkpoint.findFirst({ where: { nfcSerial: key, id: { not: id } } });
      if (other) throw conflict(`That tag is already on ${other.name}`);
    }
    const u = await this.prisma.checkpoint.update({ where: { id }, data: { nfcSerial: key, ...(key ? {} : { requireTap: false }) } });
    await this.audit.record({ actor, action: 'rounds.checkpoint.tag', entityType: 'Checkpoint', entityId: id, summary: `${key ? 'Bound an NFC tag to' : 'Removed the NFC tag of'} ${c.code} · ${c.name}` });
    return this.toDTO(u, { showUrl: true });
  }

  /** Where the point asks for a tap, the tag's serial (only readable by tapping it) has to match. */
  private checkTap(c: CheckpointRow, serial: string | undefined) {
    if (!c.requireTap) return false;
    if (!c.nfcSerial) throw badRequest(`${c.name} asks for an NFC tap, but no tag is set up on it. Tell a manager.`);
    if (!serial) throw badRequest(`Tap the NFC tag at ${c.name} with this phone (the QR alone is not enough here).`);
    if (RoundsService.tagKey(serial) !== c.nfcSerial) throw badRequest(`That is not the tag of ${c.name}.`);
    return true;
  }

  /* ───────── checklist templates ───────── */

  /* ───────── areas (ADR-102) ───────── */

  async areas(): Promise<RoundAreaDTO[]> {
    const [rows, n] = await Promise.all([
      this.prisma.roundArea.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], include: { _count: { select: { checkpoints: true } } } }),
      this.names(),
    ]);
    return rows.map((a) => ({ id: a.id, name: a.name, code: a.code, description: a.description, departmentCode: a.departmentCode, departmentName: a.departmentCode ? (n.dep.get(a.departmentCode) ?? null) : null, sortOrder: a.sortOrder, isActive: a.isActive, checkpoints: a._count.checkpoints }));
  }

  async saveArea(id: string | null, input: z.infer<typeof zRoundAreaInput>, actor: AuthUser): Promise<RoundAreaDTO> {
    await this.assertDepartment(input.departmentCode);
    const before = id ? await this.prisma.roundArea.findUnique({ where: { id } }) : null;
    if (id && !before) throw notFound('Area');
    const sameName = await this.prisma.roundArea.findFirst({ where: { name: { equals: input.name, mode: 'insensitive' }, ...(id ? { id: { not: id } } : {}) } });
    if (sameName) throw conflict(`There is already an area called ${sameName.name}`);
    let code = (input.code || (before?.code ?? '')).toUpperCase();
    if (!code) {
      const root = areaCodeOf(input.name);
      code = root;
      for (let k = 2; await this.prisma.roundArea.findUnique({ where: { code } }); k++) code = `${root.slice(0, 5)}${k}`;
    } else {
      const other = await this.prisma.roundArea.findUnique({ where: { code } });
      if (other && other.id !== id) throw conflict(`The code ${code} is already used by ${other.name}`);
    }
    const data = {
      name: input.name,
      code,
      description: input.description ?? null,
      departmentCode: input.departmentCode ?? null,
      ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
    };
    const a = await this.prisma.$transaction(async (tx) => {
      const row = id ? await tx.roundArea.update({ where: { id }, data }) : await tx.roundArea.create({ data: { ...data, sortOrder: input.sortOrder ?? (await tx.roundArea.count()) } });
      // Renamed: the checkpoints in it show the new name.
      if (before && before.name !== row.name) await tx.checkpoint.updateMany({ where: { areaId: row.id }, data: { zone: row.name } });
      return row;
    });
    await this.audit.record({ actor, action: id ? 'rounds.area.update' : 'rounds.area.create', entityType: 'RoundArea', entityId: a.id, summary: `${id ? 'Updated' : 'Added'} area ${a.name} (${a.code})${before && before.name !== a.name ? `, was ${before.name}` : ''}` });
    return (await this.areas()).find((x) => x.id === a.id)!;
  }

  async removeArea(id: string, actor: AuthUser) {
    const a = await this.prisma.roundArea.findUnique({ where: { id }, include: { _count: { select: { checkpoints: true } } } });
    if (!a) throw notFound('Area');
    if (a._count.checkpoints) throw conflict(`${a.name} has ${a._count.checkpoints} checkpoint${a._count.checkpoints === 1 ? '' : 's'}. Move them to another area first, or switch the area off.`);
    await this.prisma.roundArea.delete({ where: { id } });
    await this.audit.record({ actor, action: 'rounds.area.delete', entityType: 'RoundArea', entityId: id, summary: `Deleted area ${a.name} (${a.code})` });
    return { deleted: true };
  }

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
    const ref = input.clientRef ? `phone:${actor.id}:${input.clientRef}` : null;
    if (ref) {
      // The same scan sent again (offline retry): give back what was recorded.
      const seen = await this.prisma.roundScan.findUnique({ where: { sourceRef: ref }, include: { checkpoint: true } });
      if (seen) return this.scanDTO(seen);
    }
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

    const opt = optionsOf(c);
    const tapped = this.checkTap(c, input.tagSerial);
    if (opt.noteRequired && !input.note?.trim()) throw badRequest('Write a note: this checkpoint needs one on every visit', [{ path: 'note', message: 'Required' }]);
    if (opt.minGapMin > 0) {
      const prev = await this.prisma.roundScan.findFirst({ where: { checkpointId: c.id, status: { not: 'REJECTED' }, scannedAt: { gt: new Date(scannedAt.getTime() - opt.minGapMin * 60_000), lte: scannedAt } }, select: { id: true } });
      if (prev) flags.push('TOO_SOON');
    }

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
      } else if (it.type === 'RATING') {
        if (!['1', '2', '3', '4', '5'].includes(value)) throw badRequest(`Rate “${it.label}” from 1 to 5`);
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
    if (opt.lateRefused && timing === 'LATE') throw badRequest(`This round is late and ${c.name} does not accept late scans. Tell a manager.`);

    const id = randomUUID();
    const wantsPhoto = c.kind !== 'DUTY' && opt.photo !== 'OFF';
    const photoKey = wantsPhoto ? await this.savePhoto(input.photo, `private/rounds/${id}.jpg`) : null;
    if (wantsPhoto && !photoKey) {
      if (opt.photo === 'REQUIRED') throw badRequest('A photo is needed here. Allow the camera and try again.', [{ path: 'photo', message: 'Required' }]);
      flags.push('NO_PHOTO');
    }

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
          flags: tapped ? [...flags, 'TAPPED'] : flags,
          issue,
          sourceRef: ref,
          ...(auto ? { status: 'CONFIRMED', confirmedByName: 'No confirmation needed', confirmedAt: now } : {}),
        },
        include: { checkpoint: true },
      });
    });

    // A problem goes to maintenance in one tap.
    let workOrderId: string | null = null;
    if (issue && (input.reportIssue || opt.autoWorkOrder)) {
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

    // The staff entrance clocks the person in or out on their roster shift; a room's checkpoint cleans its task.
    const notes: string[] = [];
    if (c.kind === 'CLOCK') notes.push(await this.clock(actor, scannedAt));
    if (c.roomId && c.kind !== 'CLOCK') {
      const done = await this.roomTask(c.roomId, 'DONE', actor);
      if (done) notes.push(done);
    }
    if (notes.length) {
      const note = [input.note, ...notes].filter(Boolean).join(' · ');
      await this.prisma.roundScan.update({ where: { id }, data: { note } });
      row.note = note;
    }
    if (issue) {
      await this.audit.record({
        actor,
        action: 'rounds.problem',
        entityType: 'Checkpoint',
        entityId: c.id,
        summary: `${c.name}: ${answers.filter((a) => a.alert).map((a) => `${a.label} — ${a.reason}`).join('; ')}`,
      });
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
    const self = await this.prisma.staffProfile.findFirst({ where: { userId: actor.id }, select: { id: true } });
    if (scans.some((s) => s.userId === actor.id || s.userId === self?.id)) throw forbidden('You cannot confirm your own work');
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
    this.checkTap(c, input.tagSerial);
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
    // A guest room's visit confirmed is its inspection; rejected, the room goes back to be cleaned.
    if (c.roomId) {
      const yes = input.decisions.some((d) => d.decision === 'CONFIRM');
      const why = input.decisions.find((d) => d.decision === 'REJECT')?.note;
      await this.roomTask(c.roomId, yes ? 'INSPECTED' : 'TODO', actor, why ? `Rejected at inspection: ${why}` : undefined);
    }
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

  /* ───────── joined to the House (stage 2) ───────── */

  /** The room's open task today moves on (cleaned → inspected, or back to clean). Quietly skipped if there is none. */
  private async roomTask(roomId: string, to: 'DONE' | 'INSPECTED' | 'TODO', actor: AuthUser, notes?: string) {
    const ymd = kampalaYmd(new Date());
    const from = to === 'DONE' ? ['TODO', 'IN_PROGRESS'] : ['DONE'];
    const task = await this.prisma.housekeepingTask.findFirst({ where: { roomId, date: new Date(`${ymd}T00:00:00Z`), status: { in: from as never[] } }, orderBy: { priority: 'desc' }, include: { room: { select: { number: true } } } });
    if (!task) return null;
    try {
      await this.rack.patchTask(task.id, { status: to, ...(notes ? { notes } : {}) }, actor);
      return to === 'DONE' ? `Room ${task.room.number} marked clean` : to === 'INSPECTED' ? `Room ${task.room.number} inspected` : `Room ${task.room.number} back to clean`;
    } catch (e) {
      this.logger.warn(`housekeeping task ${task.id} → ${to}: ${(e as Error).message}`);
      return null;
    }
  }

  /** A scan at the staff entrance: clock in on today's roster shift, or out of the open one. */
  private async clock(actor: AuthUser, t: Date): Promise<string> {
    const staff = await this.prisma.staffProfile.findFirst({ where: this.staffWhere(actor.id), select: { id: true } });
    if (!staff) return 'No staff record linked to this account — ask HR';
    const ymd = kampalaYmd(t);
    const hm = (d: Date) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Kampala' }).format(d);
    const open = await this.prisma.staffShift.findFirst({
      where: { staffId: staff.id, actualCheckIn: { not: null }, actualCheckOut: null, date: { gte: new Date(`${addDays(ymd, -1)}T00:00:00Z`), lte: new Date(`${ymd}T00:00:00Z`) } },
      orderBy: { date: 'desc' },
    });
    if (open) {
      if (t.getTime() - open.actualCheckIn!.getTime() < 30 * 60_000) return `Already clocked in at ${hm(open.actualCheckIn!)}`;
      await this.prisma.staffShift.update({ where: { id: open.id }, data: { actualCheckOut: t } });
      await this.audit.record({ actor, action: 'hr.attendance', entityType: 'StaffShift', entityId: open.id, summary: `${actor.name} clocked out at ${hm(t)} (duty-round scan)` });
      return `Clocked out at ${hm(t)}`;
    }
    const shift = await this.prisma.staffShift.findFirst({ where: { staffId: staff.id, date: new Date(`${ymd}T00:00:00Z`), shiftType: { not: 'OFF' } } });
    if (!shift) return 'Not on today’s roster — the manager sees this scan';
    if (shift.actualCheckIn) return `Already clocked in today at ${hm(shift.actualCheckIn)}`;
    const start = shift.scheduledStartTime && /^\d{2}:\d{2}$/.test(shift.scheduledStartTime) ? at(ymd, shift.scheduledStartTime) : null;
    const late = !!start && t.getTime() > start.getTime() + 10 * 60_000;
    await this.prisma.staffShift.update({ where: { id: shift.id }, data: { actualCheckIn: t, attendanceStatus: late ? 'LATE' : 'PRESENT' } });
    await this.audit.record({ actor, action: 'hr.attendance', entityType: 'StaffShift', entityId: shift.id, summary: `${actor.name} clocked in at ${hm(t)}${late ? ' (late)' : ''} (duty-round scan)` });
    return `Clocked in at ${hm(t)}${start ? (late ? ` — late for the ${shift.scheduledStartTime} start` : ' — on time') : ''}`;
  }

  /** One checklist checkpoint per guest room (RM-<number>), skipping rooms that already have one. */
  async createForRooms(input: z.infer<typeof zRoomCheckpointsInput>, actor: AuthUser) {
    await this.assertDepartment(input.departmentCode);
    const [rooms, have] = await Promise.all([
      this.prisma.room.findMany({ where: { isActive: true, ...(input.roomIds ? { id: { in: input.roomIds } } : {}) }, orderBy: { number: 'asc' } }),
      this.prisma.checkpoint.findMany({ where: { roomId: { not: null } }, select: { roomId: true } }),
    ]);
    const done = new Set(have.map((h) => h.roomId));
    const made: string[] = [];
    for (const r of rooms) {
      if (done.has(r.id)) continue;
      let code = `RM-${r.number}`.toUpperCase().replace(/[^A-Z0-9-]/g, '');
      if (await this.prisma.checkpoint.findUnique({ where: { code } })) code = `${code}-${randomBytes(2).toString('hex').toUpperCase()}`;
      await this.prisma.checkpoint.create({
        data: {
          code,
          name: `Room ${r.number}`,
          kind: 'CHECKLIST',
          zone: `Floor ${r.floor}`,
          departmentCode: input.departmentCode ?? null,
          roomId: r.id,
          items: input.items as unknown as Prisma.InputJsonValue,
          schedule: input.schedule as unknown as Prisma.InputJsonValue,
          token: newToken(),
          needsConfirm: input.needsConfirm,
        },
      });
      made.push(r.number);
    }
    if (made.length) await this.audit.record({ actor, action: 'rounds.checkpoint.create', entityType: 'Checkpoint', entityId: null as unknown as string, summary: `Added room checkpoints for ${made.length} room${made.length === 1 ? '' : 's'}: ${made.join(', ')}` });
    return { created: made.length, skipped: rooms.length - made.length };
  }

  /** Duties ticked from the House's own records: a stock count closed, a requisition raised (one scan per record). */
  @Cron('*/10 * * * *', { timeZone: 'Africa/Kampala' })
  async syncAutoDuties() {
    try {
      const cps = await this.prisma.checkpoint.findMany({ where: { isActive: true, kind: 'DUTY', autoSource: { not: null } } });
      const now = Date.now();
      for (const c of cps) {
        // Only records made since the duty was set up: nothing is filled in after the fact.
        const since = new Date(Math.max(now - 2 * 86_400_000, c.createdAt.getTime()));
        type Rec = { ref: string; userId: string | null; userName: string; at: Date; label: string };
        let recs: Rec[] = [];
        const dept = c.autoDepartment ? { department: c.autoDepartment as never } : {};
        if (c.autoSource === 'STOCK_COUNT') {
          const rows = await this.prisma.stockCountSession.findMany({ where: { status: 'CLOSED', closedAt: { gte: since }, ...dept } });
          recs = rows.map((r) => ({ ref: `stock-count:${r.id}:${c.id}`, userId: r.closedById, userName: r.closedByName ?? r.startedByName, at: r.closedAt!, label: `stock count ${r.number} (${r.itemsCounted} items)` }));
        } else if (c.autoSource === 'REQUISITION') {
          const rows = await this.prisma.requisition.findMany({ where: { createdAt: { gte: since }, ...dept } });
          recs = rows.map((r) => ({ ref: `requisition:${r.id}:${c.id}`, userId: r.requestedById, userName: r.requestedByName, at: r.createdAt, label: `requisition ${r.number} · ${r.title}` }));
        }
        recs = recs.filter((r) => r.userId);
        if (!recs.length) continue;
        const known = new Set((await this.prisma.roundScan.findMany({ where: { sourceRef: { in: recs.map((r) => r.ref) } }, select: { sourceRef: true } })).map((x) => x.sourceRef));
        const fresh = recs.filter((r) => !known.has(r.ref)).sort((a, b) => a.at.getTime() - b.at.getTime());
        if (!fresh.length) continue;
        const taken = new Set((await this.prisma.roundScan.findMany({ where: { checkpointId: c.id, status: { not: 'REJECTED' }, dueAt: { gte: new Date(now - 4 * 86_400_000) } }, select: { dueAt: true } })).map((x) => x.dueAt!.getTime()));
        const items = this.items(c);
        for (const r of fresh) {
          const { dueAt, timing } = matchDeadline(this.sched(c), r.at, taken);
          if (dueAt) taken.add(dueAt.getTime());
          await this.prisma.roundScan.create({
            data: {
              checkpointId: c.id,
              userId: r.userId!,
              userName: r.userName,
              departmentCode: await this.departmentOf(r.userId!),
              scannedAt: r.at,
              dueAt,
              timing,
              answers: items.filter((it) => it.type === 'YES_NO').map((it) => ({ itemId: it.id, label: it.label, value: 'YES', alert: false, reason: null })) as unknown as Prisma.InputJsonValue,
              note: `From the House: ${r.label}`,
              flags: ['AUTO'],
              sourceRef: r.ref,
              ...(c.needsConfirm ? {} : { status: 'CONFIRMED', confirmedByName: 'No confirmation needed', confirmedAt: new Date() }),
            },
          });
          await this.audit.record({ actorType: 'SYSTEM', action: 'rounds.scan', entityType: 'Checkpoint', entityId: c.id, summary: `${c.name}: ticked from ${r.label} by ${r.userName} (${timing.toLowerCase().replace('_', ' ')})` });
        }
      }
    } catch (e) {
      this.logger.error(`auto duties: ${(e as Error).message}`);
    }
  }

  /** A round missed raises one alert per checkpoint (the newest), through the alert rules. */
  @Cron('*/10 * * * *', { timeZone: 'Africa/Kampala' })
  async alertMissed() {
    try {
      const now = new Date();
      const from = new Date(now.getTime() - 86_400_000);
      const [cps, scans, notes] = await Promise.all([
        this.prisma.checkpoint.findMany({ where: { isActive: true } }),
        this.prisma.roundScan.findMany({ where: { scannedAt: { gte: new Date(from.getTime() - 86_400_000) } }, select: { id: true, checkpointId: true, dueAt: true, timing: true, status: true } }),
        this.prisma.roundMissNote.findMany({ where: { dueAt: { gte: from } } }),
      ]);
      for (const c of cps) {
        if (this.sched(c).mode === 'ANY') continue;
        const after = Math.max(c.lastMissAlertAt?.getTime() ?? 0, c.createdAt.getTime());
        const missed = duesFor(c, scans.filter((s) => s.checkpointId === c.id), notes.filter((n) => n.checkpointId === c.id), from, now, now).filter((d) => d.state === 'MISSED' && Date.parse(d.dueAt) > after);
        if (!missed.length) continue;
        const last = missed[missed.length - 1]!;
        const hm = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Kampala' }).format(new Date(last.dueAt));
        await this.prisma.checkpoint.update({ where: { id: c.id }, data: { lastMissAlertAt: new Date(last.dueAt) } });
        await this.audit.record({ actorType: 'SYSTEM', action: 'rounds.missed_alert', entityType: 'Checkpoint', entityId: c.id, summary: `${optionsOf(c).priority === 'CRITICAL' ? 'CRITICAL · ' : ''}${c.name}: the ${hm} round was not done${missed.length > 1 ? ` (${missed.length} missed since the last alert)` : ''}` });
      }
    } catch (e) {
      this.logger.error(`missed-round alerts: ${(e as Error).message}`);
    }
  }

  /** Accountability over a period: totals, days, people, departments, managers, checkpoints, the checks that fail most. */
  async performance(fromYmd: string, toYmd: string): Promise<RoundsPerformanceDTO> {
    if (toYmd < fromYmd) [fromYmd, toYmd] = [toYmd, fromYmd];
    if (Date.parse(toYmd) - Date.parse(fromYmd) > 92 * 86_400_000) throw badRequest('Choose at most three months');
    const now = new Date();
    const from = at(fromYmd, '00:00');
    const to = at(addDays(toYmd, 1), '00:00');
    const [cps, scans, notes, confirms, n] = await Promise.all([
      this.prisma.checkpoint.findMany({ orderBy: { name: 'asc' } }),
      this.prisma.roundScan.findMany({ where: { scannedAt: { gte: new Date(from.getTime() - 86_400_000), lt: to } }, include: { checkpoint: { select: { name: true } } } }),
      this.prisma.roundMissNote.findMany({ where: { dueAt: { gte: from, lt: to } } }),
      this.prisma.roundScan.findMany({ where: { confirmedAt: { gte: from, lt: to }, confirmedById: { not: null } }, select: { confirmedById: true, confirmedByName: true, status: true, confirmedAt: true, scannedAt: true } }),
      this.names(),
    ]);
    const inRange = scans.filter((s) => s.scannedAt >= from);
    const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 100);
    const days: RoundsPerformanceDTO['days'] = [];
    const per = new Map<string, { due: number; done: number; missed: number; confirmed: number; issues: number }>();
    const dep = new Map<string | null, { due: number; done: number; missed: number; confirmed: number; rejected: number }>();
    let excused = 0;
    for (let d = fromYmd; d <= toYmd; d = addDays(d, 1)) {
      const day = { date: d, due: 0, done: 0, confirmed: 0, missed: 0 };
      const { from: a, to: b } = dayBounds(d);
      for (const c of cps) {
        if (!c.isActive) continue;
        const dues = duesFor(c, scans.filter((s) => s.checkpointId === c.id), notes.filter((x) => x.checkpointId === c.id), a, b, now);
        const counted = dues.filter((x) => ['DONE', 'LATE', 'MISSED'].includes(x.state));
        const done = dues.filter((x) => x.state === 'DONE' || x.state === 'LATE').length;
        const missed = dues.filter((x) => x.state === 'MISSED').length;
        const conf = dues.filter((x) => x.confirmed).length;
        excused += dues.filter((x) => x.state === 'EXCUSED').length;
        day.due += counted.length;
        day.done += done;
        day.missed += missed;
        day.confirmed += conf;
        const pc = per.get(c.id) ?? { due: 0, done: 0, missed: 0, confirmed: 0, issues: 0 };
        pc.due += counted.length;
        pc.done += done;
        pc.missed += missed;
        pc.confirmed += conf;
        per.set(c.id, pc);
        const dp = dep.get(c.departmentCode) ?? { due: 0, done: 0, missed: 0, confirmed: 0, rejected: 0 };
        dp.due += counted.length;
        dp.done += done;
        dp.missed += missed;
        dp.confirmed += conf;
        dep.set(c.departmentCode, dp);
      }
      days.push(day);
    }
    const byCp = new Map(cps.map((c) => [c.id, c]));
    for (const s of inRange) {
      if (s.issue) {
        const pc = per.get(s.checkpointId);
        if (pc) pc.issues++;
      }
      if (s.status === 'REJECTED') {
        const k = byCp.get(s.checkpointId)?.departmentCode ?? null;
        const dp = dep.get(k);
        if (dp) dp.rejected++;
      }
    }
    const people = new Map<string, RoundsPerformanceDTO['people'][number]>();
    const failures = new Map<string, { label: string; checkpointName: string; count: number }>();
    for (const s of inRange) {
      const p = people.get(s.userId) ?? { userId: s.userId, name: s.userName, departmentCode: s.departmentCode, scans: 0, onTime: 0, late: 0, extra: 0, confirmed: 0, rejected: 0, waiting: 0, issues: 0, flagged: 0 };
      p.scans++;
      if (s.timing === 'ON_TIME') p.onTime++;
      else if (s.timing === 'LATE') p.late++;
      else p.extra++;
      if (s.status === 'CONFIRMED') p.confirmed++;
      else if (s.status === 'REJECTED') p.rejected++;
      else p.waiting++;
      if (s.issue) p.issues++;
      if (s.flags.some((f) => ['OFF_RADIUS', 'NO_GPS', 'CLOCK', 'NO_PHOTO'].includes(f))) p.flagged++;
      people.set(s.userId, p);
      for (const a of (Array.isArray(s.answers) ? s.answers : []) as { label: string; alert: boolean }[]) {
        if (!a.alert) continue;
        const k = `${s.checkpoint.name}|${a.label}`;
        const f = failures.get(k) ?? { label: a.label, checkpointName: s.checkpoint.name, count: 0 };
        f.count++;
        failures.set(k, f);
      }
    }
    const mgr = new Map<string, { userId: string; name: string; confirmed: number; rejected: number; lags: number[] }>();
    for (const c of confirms) {
      const m = mgr.get(c.confirmedById!) ?? { userId: c.confirmedById!, name: c.confirmedByName ?? 'Manager', confirmed: 0, rejected: 0, lags: [] };
      if (c.status === 'REJECTED') m.rejected++;
      else m.confirmed++;
      m.lags.push(Math.round((c.confirmedAt!.getTime() - c.scannedAt.getTime()) / 60_000));
      mgr.set(c.confirmedById!, m);
    }
    const median = (xs: number[]) => {
      if (!xs.length) return null;
      const s = [...xs].sort((a, b) => a - b);
      return s[Math.floor(s.length / 2)]!;
    };
    const t = days.reduce((a, d) => ({ due: a.due + d.due, done: a.done + d.done, confirmed: a.confirmed + d.confirmed, missed: a.missed + d.missed }), { due: 0, done: 0, confirmed: 0, missed: 0 });
    return {
      from: fromYmd,
      to: toYmd,
      totals: {
        ...t,
        onTime: inRange.filter((s) => s.timing === 'ON_TIME').length,
        late: inRange.filter((s) => s.timing === 'LATE').length,
        excused,
        rejected: inRange.filter((s) => s.status === 'REJECTED').length,
        waiting: inRange.filter((s) => s.status === 'SUBMITTED').length,
        issues: inRange.filter((s) => s.issue).length,
        compliance: pct(t.done, t.due),
        confirmedRate: pct(t.confirmed, t.due),
      },
      days,
      people: [...people.values()].sort((a, b) => b.scans - a.scans),
      departments: [...dep.entries()].map(([code, v]) => ({ code, name: code ? (n.dep.get(code) ?? code) : 'Anyone on duty', ...v, compliance: pct(v.done, v.due) })).sort((a, b) => a.compliance - b.compliance),
      managers: [...mgr.values()].map(({ lags, ...m }) => ({ ...m, medianLagMin: median(lags) })).sort((a, b) => b.confirmed + b.rejected - (a.confirmed + a.rejected)),
      checkpoints: cps.filter((c) => per.has(c.id)).map((c) => ({ id: c.id, name: c.name, code: c.code, departmentName: c.departmentCode ? (n.dep.get(c.departmentCode) ?? null) : null, ...per.get(c.id)!, compliance: pct(per.get(c.id)!.done, per.get(c.id)!.due) })).sort((a, b) => a.compliance - b.compliance),
      failures: [...failures.values()].sort((a, b) => b.count - a.count).slice(0, 15),
    };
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

  async log(q: { from?: string; to?: string; checkpointId?: string; userId?: string; status?: string; issues?: boolean; number?: string }): Promise<RoundScanDTO[]> {
    const ymd = kampalaYmd(new Date());
    // A round number finds that one scan, whatever the dates.
    const seq = q.number ? seqFromQuery(q.number) : null;
    if (q.number) {
      if (seq === null) return [];
      const one = await this.prisma.roundScan.findMany({ where: { seq }, include: { checkpoint: true } });
      return one.map((r) => this.scanDTO(r));
    }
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

  async departments() {
    return this.prisma.hotelDepartment.findMany({ select: { code: true, name: true, isActive: true }, orderBy: { name: 'asc' } });
  }

  roomChoices() {
    return this.rack.roomTypes();
  }

  async alertPrefs(): Promise<RoundsAlertPrefsDTO> {
    const rule = (await loadNotificationRules(this.prisma)).find((r) => r.id === 'DUTY_ROUNDS');
    return { popup: rule?.popupEnabled ?? true, sound: rule?.soundEnabled ?? true, tone: String(rule?.soundTone ?? 'soft') };
  }

  /* ───────── receipts (ADR-098) ───────── */

  private fmt(d: Date) {
    return new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Kampala', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);
  }

  private verdict(s: { status: string; confirmedByName: string | null; confirmedAt: Date | null }) {
    return s.status === 'CONFIRMED' ? `Confirmed by ${s.confirmedByName}${s.confirmedAt ? ` · ${this.fmt(s.confirmedAt)}` : ''}` : s.status === 'REJECTED' ? `Rejected by ${s.confirmedByName}` : 'Waiting for a manager to confirm';
  }

  /** The receipt of one scan, with the link and a message ready for WhatsApp, email or SMS. */
  async receipt(scanId: string, actor: AuthUser): Promise<RoundReceiptDTO> {
    const r = await this.prisma.roundScan.findUnique({ where: { id: scanId }, include: { checkpoint: true } });
    if (!r) throw notFound('Scan');
    const [hotel] = await Promise.all([loadHotel(this.prisma)]);
    const scan = this.scanDTO(r);
    const link = `${env.ADMIN_URL}/staff/receipt/${receiptCode(r.id)}`;
    const problems = scan.answers.filter((a) => a.alert);
    const shareText = [
      `${hotel.name} · Duty round ${scan.number}`,
      `${scan.checkpointName}${scan.zone ? ` (${scan.zone})` : ''}`,
      `${scan.userName} · ${this.fmt(r.scannedAt)} · ${scan.timing === 'ON_TIME' ? 'on time' : scan.timing === 'LATE' ? 'late' : 'extra visit'}`,
      problems.length ? `Problems: ${problems.map((a) => `${a.label}: ${a.value}`).join('; ')}` : null,
      this.verdict(r),
      link,
    ]
      .filter(Boolean)
      .join('\n');
    await this.audit.record({ actor, action: 'rounds.receipt', entityType: 'RoundScan', entityId: r.id, summary: `Opened the receipt ${scan.number} (${r.checkpoint.code})` });
    return { scan, hotelName: hotel.name, link, shareText };
  }

  /** The shared link: the code is signed, so it only opens the scan it was made for. */
  async publicReceipt(code: string): Promise<PublicRoundReceiptDTO> {
    const id = scanIdOfCode(code);
    const r = id ? await this.prisma.roundScan.findUnique({ where: { id }, include: { checkpoint: true } }) : null;
    if (!r) throw notFound('Receipt');
    const [hotel] = await Promise.all([loadHotel(this.prisma)]);
    const s = this.scanDTO(r);
    return {
      number: s.number,
      hotelName: hotel.name,
      checkpointName: s.checkpointName,
      zone: s.zone,
      userName: s.userName,
      scannedAt: s.scannedAt,
      timing: s.timing,
      status: s.status,
      issue: s.issue,
      confirmedByName: s.confirmedByName,
      confirmedAt: s.confirmedAt,
      confirmNote: s.confirmNote,
      answers: s.answers.map((a) => ({ label: a.label, value: a.value, alert: a.alert })),
    };
  }
}
