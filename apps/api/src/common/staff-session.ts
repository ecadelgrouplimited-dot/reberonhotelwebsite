import type { Request } from 'express';
import { jwtVerify } from 'jose';
import type { Permission } from '@reberon/contracts';
import { env } from '../config.js';
import { ACCESS_SELECT, accessProblem, permissionsOf } from './access.js';
import type { AuthUser } from './auth.js';
import type { PrismaService } from './prisma.service.js';

/**
 * The employee-number-and-PIN session (ADR-096), read in one place so the staff routes and the few
 * Duty Rounds routes under /v1/admin that a PIN session may reach agree on who the person is.
 */
export const STAFF_COOKIE = 'rb_staff';
export const STAFF_OUT = ['TERMINATED', 'SUSPENDED'];
const jwtKey = new TextEncoder().encode(env.JWT_SECRET);

type StaffRow = NonNullable<Awaited<ReturnType<PrismaService['staffProfile']['findUnique']>>>;

/** A PIN session never gets more than Duty Rounds: scan, and for managers confirm and set up. */
export async function staffPermissions(prisma: PrismaService, staff: Pick<StaffRow, 'userId' | 'roundsRole'>): Promise<Permission[]> {
  const account = staff.userId ? await prisma.user.findUnique({ where: { id: staff.userId }, select: ACCESS_SELECT }) : null;
  const mine = account && !accessProblem(account) ? permissionsOf(account) : [];
  const chosen = staff.roundsRole === 'MANAGER';
  const perms: Permission[] = ['rounds:scan'];
  if (chosen || mine.includes('rounds:confirm')) perms.push('rounds:confirm');
  if (chosen || mine.includes('rounds:manage')) perms.push('rounds:manage');
  return perms;
}

/** Still employed, PIN unchanged, phone still trusted; else null. */
export async function readStaffSession(req: Request, prisma: PrismaService): Promise<{ user: AuthUser; staff: StaffRow; perms: Permission[] } | null> {
  const token = req.cookies?.[STAFF_COOKIE] as string | undefined;
  if (!token) return null;
  let sub = '';
  let ph = '';
  let pa = 0;
  try {
    const { payload } = await jwtVerify(token, jwtKey, { issuer: 'reberon-staff' });
    sub = payload.sub!;
    ph = payload.ph as string;
    pa = payload.pa as number;
  } catch {
    return null;
  }
  const [staff, pin, phone] = await Promise.all([
    prisma.staffProfile.findUnique({ where: { id: sub } }),
    prisma.staffPin.findUnique({ where: { staffId: sub } }),
    prisma.staffPhone.findUnique({ where: { id: ph } }),
  ]);
  if (!staff || STAFF_OUT.includes(staff.status) || !pin || pin.setAt.getTime() !== pa || !phone || phone.status !== 'TRUSTED') return null;
  const perms = await staffPermissions(prisma, staff);
  const account = staff.userId ? await prisma.user.findUnique({ where: { id: staff.userId }, select: { id: true } }) : null;
  const user: AuthUser = { id: account?.id ?? staff.id, email: '', name: `${staff.firstName} ${staff.lastName}`, role: 'HOUSEKEEPING', perms, staffOnly: !account, viaPin: true };
  return { user, staff, perms };
}
