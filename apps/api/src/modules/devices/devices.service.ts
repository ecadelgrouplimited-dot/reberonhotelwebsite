import { createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { z } from 'zod';
import type { DeviceCheckinReplyDTO, DeviceCommandDTO, DeviceDTO, DiscoveredPrinterDTO, ManagedConfig, zDeviceCheckin, zDeviceCommandInput, zDeviceCopyInput, zDeviceEnrollInput } from '@reberon/contracts';
import { zManagedConfig } from '@reberon/contracts';
import type { Prisma } from '@reberon/db';
import { PrismaService } from '../../common/prisma.service.js';
import { AuditService } from '../../common/audit.service.js';
import type { AuthUser } from '../../common/auth.js';
import { badRequest, forbidden, notFound, unauthorized } from '../../common/errors.js';

const ONLINE_FOR_MS = 75_000; // seen within this → online (check-ins are every 20 s)
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

type Row = Prisma.DeviceGetPayload<{ include: { commands: true } }>;

/**
 * The hotel's computers (ADR-063). A computer enrols once, when someone signs in on it, and gets
 * its own credential; from then on it checks in as itself every 20 seconds — signed in or not —
 * reporting what it has and picking up what a manager decided for it and asked it to do.
 */
@Injectable()
export class DevicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ───────── the computer's side ─────────

  async enroll(input: z.infer<typeof zDeviceEnrollInput>, actor: AuthUser, ip?: string) {
    const existing = await this.prisma.device.findUnique({ where: { id: input.deviceId } });
    if (existing?.revokedAt) throw forbidden('A manager removed this computer from the hotel’s list. Ask them to let it back in (Hotel settings → Computers).');
    const token = randomBytes(32).toString('base64url');
    await this.prisma.device.upsert({
      where: { id: input.deviceId },
      create: { id: input.deviceId, name: input.name, platform: input.platform, version: input.version, tokenHash: sha(token), enrolledById: actor.id, enrolledByName: actor.name, lastSeenAt: new Date(), lastIp: ip },
      update: { name: existing?.managed && (existing.managed as ManagedConfig).name ? undefined : input.name, platform: input.platform, version: input.version, tokenHash: sha(token), lastSeenAt: new Date(), lastIp: ip },
    });
    if (!existing) await this.audit.record({ actor, action: 'device.enroll', entityType: 'Device', entityId: input.deviceId, summary: `Computer “${input.name}” joined the hotel’s list (${input.platform ?? 'unknown system'}, The House ${input.version ?? '?'})` });
    return { token };
  }

  async authenticate(deviceId: string | undefined, auth: string | undefined) {
    const token = auth?.startsWith('Device ') ? auth.slice(7).trim() : null;
    if (!deviceId || !token) throw unauthorized('Device credential missing');
    const d = await this.prisma.device.findUnique({ where: { id: deviceId } });
    if (!d || !d.tokenHash || d.tokenHash !== sha(token)) throw unauthorized('Unknown device');
    if (d.revokedAt) throw forbidden('This computer was removed from the hotel’s list');
    return d;
  }

  async checkin(device: { id: string }, input: z.infer<typeof zDeviceCheckin>, ip?: string): Promise<DeviceCheckinReplyDTO> {
    const now = new Date();
    for (const r of input.results) {
      const cmd = await this.prisma.deviceCommand.findFirst({ where: { id: r.id, deviceId: device.id } });
      if (!cmd || ['DONE', 'FAILED'].includes(cmd.status)) continue;
      await this.prisma.deviceCommand.update({ where: { id: r.id }, data: { status: r.ok ? 'DONE' : 'FAILED', result: (r.result ?? null) as Prisma.InputJsonValue, doneAt: now } });
      if (cmd.kind === 'scan_printers' && r.ok && Array.isArray(r.result)) {
        const found = (r.result as DiscoveredPrinterDTO[]).filter((x) => x && typeof x.host === 'string').slice(0, 64);
        await this.prisma.device.update({ where: { id: device.id }, data: { discovered: found as unknown as Prisma.InputJsonValue, discoveredAt: now } });
      }
    }
    const d = await this.prisma.device.update({
      where: { id: device.id },
      data: {
        name: input.name,
        version: input.version,
        platform: input.platform,
        localIps: input.localIps,
        state: input.state as Prisma.InputJsonValue,
        appliedVersion: input.appliedVersion,
        appliedError: input.appliedError ?? null,
        lastSeenAt: now,
        lastIp: ip,
      },
    });
    const pending = await this.prisma.deviceCommand.findMany({ where: { deviceId: device.id, status: 'PENDING' }, orderBy: { createdAt: 'asc' }, take: 10 });
    if (pending.length) await this.prisma.deviceCommand.updateMany({ where: { id: { in: pending.map((c) => c.id) } }, data: { status: 'SENT', sentAt: now } });
    return {
      managed: d.managed as ManagedConfig,
      managedVersion: d.managedVersion,
      commands: pending.map((c) => ({ id: c.id, kind: c.kind as DeviceCheckinReplyDTO['commands'][number]['kind'], args: c.args as Record<string, unknown> })),
      // Sooner while a manager is waiting on something.
      next: pending.length || d.appliedVersion < d.managedVersion ? 5 : 20,
    };
  }

  // ───────── the manager's side ─────────

  private dto(d: Row): DeviceDTO {
    return {
      id: d.id,
      name: d.name,
      platform: d.platform,
      version: d.version,
      online: !d.revokedAt && !!d.lastSeenAt && Date.now() - d.lastSeenAt.getTime() < ONLINE_FOR_MS,
      lastSeenAt: d.lastSeenAt?.toISOString() ?? null,
      lastIp: d.lastIp,
      localIps: d.localIps,
      enrolledByName: d.enrolledByName,
      enrolledAt: d.enrolledAt.toISOString(),
      revoked: !!d.revokedAt,
      state: d.state as DeviceDTO['state'],
      managed: d.managed as ManagedConfig,
      managedVersion: d.managedVersion,
      appliedVersion: d.appliedVersion,
      appliedError: d.appliedError,
      discovered: d.discovered as unknown as DiscoveredPrinterDTO[],
      discoveredAt: d.discoveredAt?.toISOString() ?? null,
      notes: d.notes,
      commands: [...d.commands]
        .sort((a, b) => +b.createdAt - +a.createdAt)
        .slice(0, 12)
        .map(
          (c): DeviceCommandDTO => ({
            id: c.id,
            kind: c.kind as DeviceCommandDTO['kind'],
            args: c.args as Record<string, unknown>,
            status: c.status as DeviceCommandDTO['status'],
            result: c.result,
            createdByName: c.createdByName,
            createdAt: c.createdAt.toISOString(),
            doneAt: c.doneAt?.toISOString() ?? null,
          }),
        ),
    };
  }

  async list(): Promise<DeviceDTO[]> {
    const rows = await this.prisma.device.findMany({ include: { commands: { orderBy: { createdAt: 'desc' }, take: 12 } }, orderBy: [{ revokedAt: { sort: 'asc', nulls: 'first' } }, { name: 'asc' }] });
    return rows.map((d) => this.dto(d));
  }

  async get(id: string): Promise<DeviceDTO> {
    const d = await this.prisma.device.findUnique({ where: { id }, include: { commands: { orderBy: { createdAt: 'desc' }, take: 12 } } });
    if (!d) throw notFound('Computer');
    return this.dto(d);
  }

  async setManaged(id: string, managed: ManagedConfig, notes: string | null | undefined, actor: AuthUser): Promise<DeviceDTO> {
    const before = await this.prisma.device.findUnique({ where: { id } });
    if (!before) throw notFound('Computer');
    if (before.revokedAt) throw badRequest('This computer was removed; let it back in first');
    const clean = zManagedConfig.parse(managed);
    await this.prisma.device.update({
      where: { id },
      data: { managed: clean as Prisma.InputJsonValue, managedVersion: { increment: 1 }, ...(notes !== undefined ? { notes } : {}), ...(clean.name ? { name: clean.name } : {}) },
    });
    await this.audit.record({
      actor,
      action: 'device.manage',
      entityType: 'Device',
      entityId: id,
      summary: `Set ${describe(clean)} for computer “${clean.name ?? before.name}”`,
      before: before.managed as Prisma.InputJsonValue,
      after: clean as Prisma.InputJsonValue,
    });
    return this.get(id);
  }

  async command(id: string, input: z.infer<typeof zDeviceCommandInput>, actor: AuthUser): Promise<DeviceDTO> {
    const d = await this.prisma.device.findUnique({ where: { id } });
    if (!d) throw notFound('Computer');
    if (d.revokedAt) throw badRequest('This computer was removed');
    const { kind, ...args } = input;
    await this.prisma.deviceCommand.create({ data: { deviceId: id, kind, args: args as Prisma.InputJsonValue, createdById: actor.id, createdByName: actor.name } });
    await this.audit.record({ actor, action: `device.command.${kind}`, entityType: 'Device', entityId: id, summary: `Asked “${d.name}” to ${COMMAND_WORDS[kind] ?? kind}` });
    return this.get(id);
  }

  async copy(input: z.infer<typeof zDeviceCopyInput>, actor: AuthUser) {
    const from = await this.prisma.device.findUnique({ where: { id: input.fromId } });
    if (!from) throw notFound('Computer');
    const src = { ...(from.state as DeviceDTO['state']), ...(from.managed as ManagedConfig) } as ManagedConfig & DeviceDTO['state'];
    const targets = await this.prisma.device.findMany({ where: { id: { in: input.toIds.filter((x) => x !== input.fromId) }, revokedAt: null } });
    for (const t of targets) {
      const next: ManagedConfig = { ...(t.managed as ManagedConfig) };
      if (input.parts.includes('printers') && src.printers) next.printers = src.printers;
      if (input.parts.includes('pole') && src.pole) next.pole = src.pole;
      if (input.parts.includes('display') && src.display) next.display = src.display;
      if (input.parts.includes('kiosk') && src.kiosk !== undefined) next.kiosk = src.kiosk;
      if (input.parts.includes('till') && src.till !== undefined) next.till = src.till;
      await this.prisma.device.update({ where: { id: t.id }, data: { managed: zManagedConfig.parse(next) as Prisma.InputJsonValue, managedVersion: { increment: 1 } } });
    }
    await this.audit.record({ actor, action: 'device.copy', entityType: 'Device', entityId: from.id, summary: `Copied ${input.parts.join(', ')} from “${from.name}” to ${targets.map((t) => `“${t.name}”`).join(', ')}` });
    return { copied: targets.length };
  }

  async revoke(id: string, actor: AuthUser, back = false) {
    const d = await this.prisma.device.findUnique({ where: { id } });
    if (!d) throw notFound('Computer');
    await this.prisma.device.update({ where: { id }, data: back ? { revokedAt: null } : { revokedAt: new Date(), tokenHash: null } });
    await this.audit.record({ actor, action: back ? 'device.restore' : 'device.revoke', entityType: 'Device', entityId: id, summary: back ? `Let computer “${d.name}” back in (it joins again when someone signs in on it)` : `Removed computer “${d.name}” from the hotel’s list` });
    return { ok: true };
  }

  /** Commands nobody picked up within a day are dropped, so a computer back after a week doesn't replay old ones. */
  @Cron('17 * * * *')
  async expire() {
    await this.prisma.deviceCommand.updateMany({ where: { status: { in: ['PENDING', 'SENT'] }, createdAt: { lt: new Date(Date.now() - 86_400_000) } }, data: { status: 'EXPIRED' } });
  }
}

const COMMAND_WORDS: Record<string, string> = {
  identify: 'show its name on screen',
  scan_printers: 'search its network for printers',
  test_print: 'print a test page',
  lock: 'lock its screen',
  check_update: 'check for updates',
  install_update: 'install the update',
  message: 'show a message',
};

function describe(m: ManagedConfig) {
  const parts = [
    m.name !== undefined && 'name',
    m.kiosk !== undefined && `kiosk ${m.kiosk ? 'on' : 'off'}`,
    m.autostart !== undefined && 'start with the computer',
    m.till !== undefined && (m.till ? `${m.till.screen === 'kitchen' ? 'kitchen screen' : 'till mode'} (${m.till.outlet})` : 'till mode off'),
    m.printers && `${m.printers.printers.length} printer${m.printers.printers.length === 1 ? '' : 's'}`,
    m.pole && `pole display ${m.pole.enabled ? 'on' : 'off'}`,
    m.display && `customer display ${m.display.auto ? 'on' : 'off'}`,
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'nothing managed (all local)';
}
