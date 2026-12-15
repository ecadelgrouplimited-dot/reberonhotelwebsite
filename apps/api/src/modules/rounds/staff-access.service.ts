import { createHash, createHmac, hkdfSync, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { Request, Response } from 'express';
import { jwtVerify, SignJWT } from 'jose';
import { createStorage } from '@reberon/media';
import { pinWeakness, type RoundsAccessDTO, type StaffAccessDTO, type StaffMeDTO, type StaffPhoneDTO, type StaffPinIssuedDTO } from '@reberon/contracts';
import { PrismaService } from '../../common/prisma.service.js';
import { AuditService } from '../../common/audit.service.js';
import type { AuthUser } from '../../common/auth.js';
import { AppError, badRequest, forbidden, notFound, unauthorized } from '../../common/errors.js';
import { env } from '../../config.js';
import { ACCESS_SELECT, accessProblem, permissionsOf } from '../../common/access.js';
import { STAFF_COOKIE, STAFF_OUT, readStaffSession, staffPermissions } from '../../common/staff-session.js';
import { HttpStatus } from '@nestjs/common';

/**
 * Sign-in for people without a House account: employee number + PIN, from a trusted phone, opening
 * Duty Rounds only (ADR-096). Nothing here gives access to the House itself.
 */

export { STAFF_COOKIE };
export const PHONE_COOKIE = 'rb_phone';
export const PAY_COOKIE = 'rb_staff_pay';
const PAY_MINUTES = 10;
const SESSION_HOURS = 12;
const MAX_FAILED = 5;
const LOCK_MS = 15 * 60_000;
const PATH = '/v1/staff';
/** The session cookie also reaches the Duty Rounds routes under /v1/admin */
const SESSION_PATH = '/v1';

const jwtKey = new TextEncoder().encode(env.JWT_SECRET);
const pinKey = Buffer.from(hkdfSync('sha256', env.DATA_KEY ?? env.JWT_SECRET, 'reberon', 'staff-pin-v1', 32));
const digestOf = (staffId: string, pin: string) => createHmac('sha256', pinKey).update(`${staffId}:${pin}`).digest('hex');
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const hashDevice = (id: string) => createHash('sha256').update(id).digest('hex');
const NOT_RIGHT = 'That employee number or PIN is not right.';
const OUT = STAFF_OUT;

type Staff = { id: string; userId: string | null; employeeNumber: string; firstName: string; lastName: string; departmentCode: string; status: string; jobTitle: string };

/** Easy-to-guess PINs are refused at any length. */
export function weakPin(pin: string): string | null {
  if (pin.length === 4) return pinWeakness(pin);
  if (/^(\d)\1+$/.test(pin)) return 'One digit repeated';
  if ('0123456789'.includes(pin) || '9876543210'.includes(pin)) return 'A straight run';
  if (/^(\d\d)\1+$/.test(pin) || /^(\d\d\d)\1$/.test(pin)) return 'A repeated group';
  return null;
}

/** A browser description short enough to recognise ("Android · Chrome"). */
function phoneLabel(ua: string) {
  // Chrome on Android hides the model ("K"): say "Android" then.
  const model = /Android\s*[\d.]*;\s*([^;)]+)/.exec(ua)?.[1]?.trim();
  const os = /iPhone|iPad/.test(ua) ? 'iPhone' : /Android/.test(ua) ? (model && model !== 'K' ? model : 'Android') : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Other';
  const br = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /Firefox\//.test(ua) ? 'Firefox' : 'Browser';
  return `${os} · ${br}`.slice(0, 60);
}

@Injectable()
export class StaffAccessService {
  private readonly logger = new Logger('StaffAccess');
  private readonly storage = createStorage();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /* ───────── signing in ───────── */

  private cookie(maxAgeMs: number, path = PATH) {
    return { httpOnly: true, secure: env.COOKIE_SECURE, sameSite: 'lax' as const, path, maxAge: maxAgeMs };
  }

  /** The number as printed, or just its digits ("7", "007"); the number must be unambiguous. */
  private async findByNumber(raw: string): Promise<Staff | null> {
    const q = raw.trim();
    const exact = await this.prisma.staffProfile.findFirst({ where: { employeeNumber: { equals: q, mode: 'insensitive' } } });
    if (exact) return exact;
    if (!/^\d{1,8}$/.test(q)) return null;
    const all = await this.prisma.staffProfile.findMany({ where: { status: { not: 'TERMINATED' } } });
    const hits = all.filter((s) => {
      const d = /(\d+)\D*$/.exec(s.employeeNumber)?.[1];
      return d !== undefined && Number(d) === Number(q);
    });
    return hits.length === 1 ? hits[0]! : null;
  }

  private async nameOfDepartment(code: string) {
    return (await this.prisma.hotelDepartment.findUnique({ where: { code }, select: { name: true } }))?.name ?? (code ? code.toLowerCase().replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase()) : null);
  }

  async login(employeeNumber: string, pin: string, req: Request, res: Response): Promise<StaffMeDTO> {
    const staff = await this.findByNumber(employeeNumber);
    const rec = staff ? await this.prisma.staffPin.findUnique({ where: { staffId: staff.id } }) : null;
    if (!staff || !rec || OUT.includes(staff.status)) {
      await this.audit.record({ actorType: 'USER', action: 'staff.sign_in_failed', entityType: 'StaffProfile', entityId: staff?.id ?? null, summary: `Refused PIN sign-in for “${employeeNumber.slice(0, 20)}”`, req });
      throw unauthorized(NOT_RIGHT);
    }
    if (rec.lockedUntil && rec.lockedUntil > new Date()) throw new AppError(HttpStatus.TOO_MANY_REQUESTS, 'RATE_LIMITED', 'Too many wrong PINs. Wait 15 minutes, or ask HR for a new PIN.');
    if (!same(rec.digest, digestOf(staff.id, pin))) {
      const failed = rec.failed + 1;
      await this.prisma.staffPin.update({ where: { staffId: staff.id }, data: { failed, lockedUntil: failed % MAX_FAILED === 0 ? new Date(Date.now() + LOCK_MS) : null } });
      await this.audit.record({ actorType: 'USER', action: 'staff.sign_in_failed', entityType: 'StaffProfile', entityId: staff.id, summary: `Wrong PIN for ${staff.employeeNumber} (${failed})`, req });
      throw unauthorized(NOT_RIGHT);
    }

    // The phone: the first one is trusted, any other waits for a manager or HR.
    const deviceId = (req.cookies?.[PHONE_COOKIE] as string | undefined) || randomBytes(32).toString('base64url');
    res.cookie(PHONE_COOKIE, deviceId, this.cookie(400 * 86_400_000));
    const deviceHash = hashDevice(deviceId);
    const label = phoneLabel(String(req.headers['user-agent'] ?? ''));
    let phone = await this.prisma.staffPhone.findUnique({ where: { staffId_deviceHash: { staffId: staff.id, deviceHash } } });
    if (!phone) {
      const first = (await this.prisma.staffPhone.count({ where: { staffId: staff.id } })) === 0;
      phone = await this.prisma.staffPhone.create({ data: { staffId: staff.id, deviceHash, label, status: first ? 'TRUSTED' : 'WAITING' } });
      if (!first) await this.audit.record({ actorType: 'SYSTEM', action: 'rounds.phone_waiting', entityType: 'StaffProfile', entityId: staff.id, summary: `${staff.firstName} ${staff.lastName} (${staff.employeeNumber}) signed in from a new phone (${label}): approve it in HR if it is theirs`, req });
    } else {
      await this.prisma.staffPhone.update({ where: { id: phone.id }, data: { lastSeenAt: new Date(), label } });
    }
    await this.prisma.staffPin.update({ where: { staffId: staff.id }, data: { failed: 0, lockedUntil: null } });
    if (phone.status === 'WAITING') throw new AppError(HttpStatus.FORBIDDEN, 'PHONE_WAITING', 'This is a new phone for you. A manager or HR must approve it first; then sign in again.');
    if (phone.status === 'BLOCKED') throw forbidden('This phone is blocked for your sign-in. Ask a manager or HR.');

    const token = await new SignJWT({ ph: phone.id, pa: rec.setAt.getTime() })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(staff.id)
      .setIssuedAt()
      .setIssuer('reberon-staff')
      .setExpirationTime(`${SESSION_HOURS}h`)
      .sign(jwtKey);
    res.clearCookie(STAFF_COOKIE, { path: PATH });
    res.cookie(STAFF_COOKIE, token, this.cookie(SESSION_HOURS * 3600_000, SESSION_PATH));
    await this.prisma.staffPin.update({ where: { staffId: staff.id }, data: { lastSignInAt: new Date() } });
    await this.audit.record({ actorType: 'USER', action: 'staff.sign_in', entityType: 'StaffProfile', entityId: staff.id, summary: `${staff.firstName} ${staff.lastName} (${staff.employeeNumber}) signed in to Rounds`, req });
    return this.meDTO(staff);
  }

  logout(res: Response) {
    res.clearCookie(STAFF_COOKIE, { path: PATH });
    res.clearCookie(STAFF_COOKIE, { path: SESSION_PATH });
  }

  async meDTO(staff: Staff): Promise<StaffMeDTO> {
    const full = await this.prisma.staffProfile.findUnique({ where: { id: staff.id }, select: { userId: true, roundsRole: true } });
    const permissions = await staffPermissions(this.prisma, full ?? { userId: null, roundsRole: 'STAFF' });
    return { staffId: staff.id, employeeNumber: staff.employeeNumber, name: `${staff.firstName} ${staff.lastName}`, firstName: staff.firstName, departmentName: await this.nameOfDepartment(staff.departmentCode), roundsRole: full?.roundsRole === 'MANAGER' ? 'MANAGER' : 'STAFF', permissions };
  }

  /** Every staff request: still employed, PIN unchanged, phone still trusted. */
  async session(req: Request): Promise<{ user: AuthUser; staff: Staff }> {
    const ss = await readStaffSession(req, this.prisma);
    if (!ss) throw unauthorized(req.cookies?.[STAFF_COOKIE] ? 'Sign in again' : 'Sign in with your employee number and PIN');
    return { user: ss.user, staff: ss.staff };
  }

  /* ───────── HR and managers: PINs and phones ───────── */

  async overview(): Promise<RoundsAccessDTO> {
    const [staff, pins, phones, deps, days] = await Promise.all([
      this.prisma.staffProfile.findMany({ where: { status: { not: 'TERMINATED' } }, orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }] }),
      this.prisma.staffPin.findMany(),
      this.prisma.staffPhone.findMany({ orderBy: { firstSeenAt: 'asc' } }),
      this.prisma.hotelDepartment.findMany({ select: { code: true, name: true } }),
      this.photoDays(),
    ]);
    const accounts = await this.prisma.user.findMany({ where: { id: { in: staff.flatMap((x) => (x.userId ? [x.userId] : [])) } }, select: ACCESS_SELECT });
    const confirms = new Set(accounts.filter((a) => !accessProblem(a) && permissionsOf(a).includes('rounds:confirm')).map((a) => a.id));
    const dep = new Map(deps.map((d) => [d.code, d.name]));
    const byStaff = new Map(staff.map((s) => [s.id, s]));
    const pinBy = new Map(pins.map((p) => [p.staffId, p]));
    const phoneDTO = (p: (typeof phones)[number]): StaffPhoneDTO => {
      const s = byStaff.get(p.staffId);
      return {
        id: p.id,
        staffId: p.staffId,
        staffName: s ? `${s.firstName} ${s.lastName}` : 'Former staff',
        employeeNumber: s?.employeeNumber ?? '',
        label: p.label,
        status: p.status as StaffPhoneDTO['status'],
        firstSeenAt: p.firstSeenAt.toISOString(),
        lastSeenAt: p.lastSeenAt.toISOString(),
        decidedByName: p.decidedByName,
      };
    };
    const list: StaffAccessDTO[] = staff.map((s) => {
      const pin = pinBy.get(s.id);
      return {
        staffId: s.id,
        employeeNumber: s.employeeNumber,
        name: `${s.firstName} ${s.lastName}`,
        departmentCode: s.departmentCode,
        departmentName: dep.get(s.departmentCode) ?? null,
        jobTitle: s.jobTitle,
        hasHouseAccount: !!s.userId,
        roundsRole: s.roundsRole === 'MANAGER' ? 'MANAGER' : 'STAFF',
        accountConfirms: !!s.userId && confirms.has(s.userId),
        hasPin: !!pin,
        pinSetAt: pin?.setAt.toISOString() ?? null,
        lockedUntil: pin?.lockedUntil && pin.lockedUntil > new Date() ? pin.lockedUntil.toISOString() : null,
        lastSignInAt: pin?.lastSignInAt?.toISOString() ?? null,
        phones: phones.filter((p) => p.staffId === s.id).map(phoneDTO),
      };
    });
    return { staff: list, waitingPhones: phones.filter((p) => p.status === 'WAITING' && byStaff.has(p.staffId)).map(phoneDTO), signInUrl: `${env.ADMIN_URL}/staff`, photoDays: days };
  }

  private generatePin() {
    for (;;) {
      const pin = String(randomInt(0, 1_000_000)).padStart(6, '0');
      if (!weakPin(pin)) return pin;
    }
  }

  async setPin(staffId: string, chosen: string | undefined, actor: AuthUser): Promise<StaffPinIssuedDTO> {
    const s = await this.prisma.staffProfile.findUnique({ where: { id: staffId } });
    if (!s) throw notFound('Staff member');
    if (OUT.includes(s.status)) throw badRequest(`${s.firstName} is ${s.status.toLowerCase()}: no sign-in`);
    if (chosen) {
      const weak = weakPin(chosen);
      if (weak) throw badRequest(`Pick a harder PIN. ${weak}.`, [{ path: 'pin', message: weak }]);
    }
    const pin = chosen ?? this.generatePin();
    const setAt = new Date();
    await this.prisma.staffPin.upsert({
      where: { staffId },
      create: { staffId, digest: digestOf(staffId, pin), setAt, setByName: actor.name },
      update: { digest: digestOf(staffId, pin), setAt, setByName: actor.name, failed: 0, lockedUntil: null },
    });
    await this.audit.record({ actor, action: 'staff.pin_set', entityType: 'StaffProfile', entityId: staffId, summary: `Set a Rounds PIN for ${s.firstName} ${s.lastName} (${s.employeeNumber})` });
    return { staffId, employeeNumber: s.employeeNumber, name: `${s.firstName} ${s.lastName}`, pin };
  }

  async setPins(staffIds: string[], actor: AuthUser) {
    const out: StaffPinIssuedDTO[] = [];
    for (const id of [...new Set(staffIds)]) out.push(await this.setPin(id, undefined, actor));
    return out;
  }

  async clearPin(staffId: string, actor: AuthUser) {
    const s = await this.prisma.staffProfile.findUnique({ where: { id: staffId } });
    if (!s) throw notFound('Staff member');
    await this.prisma.staffPin.deleteMany({ where: { staffId } });
    await this.audit.record({ actor, action: 'staff.pin_removed', entityType: 'StaffProfile', entityId: staffId, summary: `Removed the Rounds PIN of ${s.firstName} ${s.lastName} (${s.employeeNumber})` });
    return { ok: true };
  }

  async decidePhone(id: string, status: 'TRUSTED' | 'BLOCKED', actor: AuthUser) {
    const p = await this.prisma.staffPhone.findUnique({ where: { id }, include: { staff: true } });
    if (!p) throw notFound('Phone');
    const own = p.staff.userId === actor.id;
    if (own) throw forbidden('You cannot approve your own phone');
    await this.prisma.staffPhone.update({ where: { id }, data: { status, decidedById: actor.id, decidedByName: actor.name, decidedAt: new Date() } });
    await this.audit.record({ actor, action: 'staff.phone_decision', entityType: 'StaffProfile', entityId: p.staffId, summary: `${status === 'TRUSTED' ? 'Approved' : 'Blocked'} a phone (${p.label ?? 'unknown'}) for ${p.staff.firstName} ${p.staff.lastName} (${p.staff.employeeNumber})` });
    return { ok: true };
  }

  async removePhone(id: string, actor: AuthUser) {
    const p = await this.prisma.staffPhone.findUnique({ where: { id }, include: { staff: true } });
    if (!p) throw notFound('Phone');
    await this.prisma.staffPhone.delete({ where: { id } });
    await this.audit.record({ actor, action: 'staff.phone_removed', entityType: 'StaffProfile', entityId: p.staffId, summary: `Forgot a phone (${p.label ?? 'unknown'}) of ${p.staff.firstName} ${p.staff.lastName}; the next sign-in from it is a new phone` });
    return { ok: true };
  }

  /* ───────── photo retention ───────── */

  /* ───────── the person's own PIN: pay screen unlock, changing it ───────── */

  /** The same lock-out as signing in: five wrong PINs lock it for 15 minutes. */
  private async checkOwnPin(staffId: string, pin: string, req: Request) {
    const rec = await this.prisma.staffPin.findUnique({ where: { staffId } });
    if (!rec) throw unauthorized('Sign in again');
    if (rec.lockedUntil && rec.lockedUntil > new Date()) throw new AppError(HttpStatus.TOO_MANY_REQUESTS, 'RATE_LIMITED', 'Too many wrong PINs. Wait 15 minutes, or ask HR for a new PIN.');
    if (!same(rec.digest, digestOf(staffId, pin))) {
      const failed = rec.failed + 1;
      await this.prisma.staffPin.update({ where: { staffId }, data: { failed, lockedUntil: failed % MAX_FAILED === 0 ? new Date(Date.now() + LOCK_MS) : null } });
      await this.audit.record({ actorType: 'USER', action: 'staff.sign_in_failed', entityType: 'StaffProfile', entityId: staffId, summary: 'Wrong PIN on the pay screen or when changing the PIN', req });
      throw badRequest('That PIN is not right.', [{ path: 'pin', message: 'Not right' }]);
    }
    if (rec.failed) await this.prisma.staffPin.update({ where: { staffId }, data: { failed: 0, lockedUntil: null } });
    return rec;
  }

  /** Pay and bank details ask for the PIN again: a phone left unlocked does not show the salary. */
  async unlockPay(staffId: string, pin: string, req: Request, res: Response) {
    const rec = await this.checkOwnPin(staffId, pin, req);
    const token = await new SignJWT({ pa: rec.setAt.getTime() }).setProtectedHeader({ alg: 'HS256' }).setSubject(staffId).setIssuer('reberon-staff-pay').setExpirationTime(`${PAY_MINUTES}m`).sign(jwtKey);
    res.cookie(PAY_COOKIE, token, this.cookie(PAY_MINUTES * 60_000));
    return { minutes: PAY_MINUTES };
  }

  async payUnlocked(req: Request, staffId: string): Promise<boolean> {
    try {
      const { payload } = await jwtVerify((req.cookies?.[PAY_COOKIE] as string | undefined) ?? '', jwtKey, { issuer: 'reberon-staff-pay' });
      if (payload.sub !== staffId) return false;
      const rec = await this.prisma.staffPin.findUnique({ where: { staffId }, select: { setAt: true } });
      return !!rec && rec.setAt.getTime() === payload.pa;
    } catch {
      return false;
    }
  }

  lockPay(res: Response) {
    res.clearCookie(PAY_COOKIE, { path: PATH });
  }

  /** Changing one's own PIN signs out every other phone (the PIN stamp changes) and keeps this one signed in. */
  async changeOwnPin(staffId: string, current: string, next: string, req: Request, res: Response) {
    const rec = await this.checkOwnPin(staffId, current, req);
    if (next === current) throw badRequest('Choose a different PIN.');
    const weak = weakPin(next);
    if (weak) throw badRequest(`Pick a harder PIN. ${weak}.`, [{ path: 'next', message: weak }]);
    const s = await this.prisma.staffProfile.findUnique({ where: { id: staffId } });
    if (!s) throw notFound('Staff member');
    const setAt = new Date();
    await this.prisma.staffPin.update({ where: { staffId }, data: { digest: digestOf(staffId, next), setAt, setByName: `${s.firstName} ${s.lastName} (self)`, failed: 0, lockedUntil: null } });
    const token = await new SignJWT({ ph: await this.phoneIdOf(req), pa: setAt.getTime() })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(staffId)
      .setIssuedAt()
      .setIssuer('reberon-staff')
      .setExpirationTime(`${SESSION_HOURS}h`)
      .sign(jwtKey);
    res.clearCookie(STAFF_COOKIE, { path: PATH });
    res.cookie(STAFF_COOKIE, token, this.cookie(SESSION_HOURS * 3600_000, SESSION_PATH));
    res.clearCookie(PAY_COOKIE, { path: PATH });
    await this.audit.record({ actorType: 'USER', action: 'staff.pin_changed', entityType: 'StaffProfile', entityId: staffId, summary: `${s.firstName} ${s.lastName} (${s.employeeNumber}) changed their own Rounds PIN`, req });
    void rec;
    return { ok: true };
  }

  private async phoneIdOf(req: Request) {
    const { payload } = await jwtVerify((req.cookies?.[STAFF_COOKIE] as string | undefined) ?? '', jwtKey, { issuer: 'reberon-staff' });
    return payload.ph as string;
  }

  /** Who may confirm and set up rounds with their PIN. Only someone signed in to the House can change it: a PIN session cannot promote anyone. */
  async setRoundsRole(staffId: string, role: 'STAFF' | 'MANAGER', actor: AuthUser) {
    if (actor.viaPin) throw forbidden('Sign in to the House with your email to change who is a manager');
    const s = await this.prisma.staffProfile.findUnique({ where: { id: staffId } });
    if (!s) throw notFound('Staff member');
    if (OUT.includes(s.status)) throw badRequest(`${s.firstName} is ${s.status.toLowerCase()}`);
    await this.prisma.staffProfile.update({ where: { id: staffId }, data: { roundsRole: role } });
    await this.audit.record({ actor, action: 'rounds.role', entityType: 'StaffProfile', entityId: staffId, summary: `${s.firstName} ${s.lastName} (${s.employeeNumber}) is ${role === 'MANAGER' ? 'now a Duty Rounds manager: may confirm rounds and set them up with their PIN' : 'a Duty Rounds staff member again: scan only'}` });
    return { staffId, roundsRole: role };
  }

  async photoDays(): Promise<number> {
    const row = await this.prisma.setting.findUnique({ where: { key: 'rounds.photoDays' } });
    const n = Number(row?.value);
    return Number.isInteger(n) && n >= 7 && n <= 365 ? n : 30;
  }

  async setPhotoDays(days: number, actor: AuthUser) {
    await this.prisma.setting.upsert({ where: { key: 'rounds.photoDays' }, create: { key: 'rounds.photoDays', value: days, group: 'GENERAL' }, update: { value: days } });
    await this.audit.record({ actor, action: 'rounds.settings', entityType: 'Setting', entityId: null, summary: `Duty-round photos are now kept for ${days} days` });
    return { photoDays: days };
  }

  /** Every night: photos past their days are deleted; the scan record stays. */
  @Cron('40 3 * * *', { timeZone: 'Africa/Kampala' })
  async purgePhotos(now = new Date()) {
    try {
      const cutoff = new Date(now.getTime() - (await this.photoDays()) * 86_400_000);
      let removed = 0;
      for (let i = 0; i < 100; i++) {
        const rows = await this.prisma.roundScan.findMany({
          where: { scannedAt: { lt: cutoff }, OR: [{ photoKey: { not: null } }, { confirmPhotoKey: { not: null } }] },
          select: { id: true, photoKey: true, confirmPhotoKey: true, flags: true },
          take: 200,
        });
        if (!rows.length) break;
        // A confirmation photo can be shared by several scans: delete the file once.
        const files = [...new Set(rows.flatMap((r) => [r.photoKey, r.confirmPhotoKey]).filter((k): k is string => !!k))];
        for (const k of files) await this.storage.remove(k).catch((e) => this.logger.warn(`photo ${k}: ${(e as Error).message}`));
        for (const r of rows) {
          await this.prisma.roundScan.update({ where: { id: r.id }, data: { photoKey: null, confirmPhotoKey: null, flags: r.flags.includes('PHOTO_DELETED') ? r.flags : [...r.flags, 'PHOTO_DELETED'] } });
        }
        removed += files.length;
      }
      if (removed) await this.audit.record({ actorType: 'SYSTEM', action: 'rounds.photos_purged', entityType: 'RoundScan', entityId: null, summary: `Deleted ${removed} duty-round photo(s) older than ${await this.photoDays()} days` });
      return removed;
    } catch (e) {
      this.logger.error(`photo clean-up: ${(e as Error).message}`);
      return 0;
    }
  }
}
