import { Injectable } from '@nestjs/common';
import { addDays, hotelToday } from '@reberon/utils';
import type { MyDocumentDTO, MyLeaveDTO, MyLeavePageDTO, MyNoticeDTO, MyPayslipDTO, MyProfileDTO, MyShiftDTO, MyShiftsDTO } from '@reberon/contracts';
import { PrismaService } from '../../common/prisma.service.js';
import { AuditService } from '../../common/audit.service.js';
import type { AuthUser } from '../../common/auth.js';
import { badRequest, notFound } from '../../common/errors.js';

const iso = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const last4 = (v: string | null | undefined) => (v ? `•••• ${v.replace(/\s/g, '').slice(-4)}` : null);
const pretty = (c: string) => c.toLowerCase().replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase());
const LABEL: Record<string, string> = { BANK_TRANSFER: 'Bank transfer', MOBILE_MONEY: 'Mobile money', CASH: 'Cash' };

/**
 * What an employee sees about their own employment on their phone (Duty Rounds companion).
 * Everything is read for the signed-in person only; the one thing they can change is leave requests
 * and their own PIN. Pay and bank details are behind a PIN prompt (see StaffAccessService.unlockPay).
 */
@Injectable()
export class StaffCompanionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async staff(id: string) {
    const s = await this.prisma.staffProfile.findUnique({ where: { id } });
    if (!s) throw notFound('Staff member');
    return s;
  }

  async profile(id: string): Promise<MyProfileDTO> {
    const s = await this.staff(id);
    const dep = await this.prisma.hotelDepartment.findUnique({ where: { code: s.departmentCode }, select: { name: true } });
    return {
      employeeNumber: s.employeeNumber,
      name: [s.firstName, s.otherNames, s.lastName].filter(Boolean).join(' '),
      jobTitle: s.jobTitle,
      departmentName: dep?.name ?? pretty(s.departmentCode),
      employmentType: s.employmentType,
      status: s.status,
      dateJoined: iso(s.dateJoined)!,
      contractEndDate: iso(s.contractEndDate),
      phone: s.phone,
      alternatePhone: s.alternatePhone,
      email: s.email,
      address: s.residenceAddress,
      dateOfBirth: iso(s.dateOfBirth),
      nationalId: last4(s.nationalIdNumber),
      emergencyContact: { name: s.emergencyContactName, phone: s.emergencyContactPhone, relation: s.emergencyContactRelation },
      paidBy: LABEL[s.paymentMethod] ?? s.paymentMethod,
      bankName: s.bankName,
      account: last4(s.paymentMethod === 'MOBILE_MONEY' ? s.mobileMoneyNumber : s.bankAccountNumber),
      nssfNumber: s.nssfNumber,
      tinNumber: s.tinNumber,
      avatarUrl: s.avatarUrl,
    };
  }

  /* ───────── roster and attendance ───────── */

  async shifts(id: string): Promise<MyShiftsDTO> {
    const today = hotelToday();
    const monthStart = `${today.slice(0, 7)}-01`;
    const dto = (x: Awaited<ReturnType<typeof this.prisma.staffShift.findMany>>[number]): MyShiftDTO => ({
      id: x.id,
      date: iso(x.date)!,
      shiftType: x.shiftType,
      start: x.scheduledStartTime,
      end: x.scheduledEndTime,
      status: x.attendanceStatus,
      checkIn: x.actualCheckIn?.toISOString() ?? null,
      checkOut: x.actualCheckOut?.toISOString() ?? null,
      notes: x.notes,
    });
    const [upcoming, recent, month] = await Promise.all([
      this.prisma.staffShift.findMany({ where: { staffId: id, date: { gte: new Date(today), lte: new Date(addDays(today, 14)) } }, orderBy: { date: 'asc' } }),
      this.prisma.staffShift.findMany({ where: { staffId: id, date: { gte: new Date(addDays(today, -30)), lt: new Date(today) } }, orderBy: { date: 'desc' } }),
      this.prisma.staffShift.findMany({ where: { staffId: id, date: { gte: new Date(monthStart), lte: new Date(today) } }, select: { attendanceStatus: true, shiftType: true } }),
    ]);
    const n = (f: (m: (typeof month)[number]) => boolean) => month.filter(f).length;
    return {
      today,
      upcoming: upcoming.map(dto),
      recent: recent.map(dto),
      month: {
        worked: n((m) => m.attendanceStatus === 'PRESENT' || m.attendanceStatus === 'LATE'),
        late: n((m) => m.attendanceStatus === 'LATE'),
        absent: n((m) => m.attendanceStatus === 'ABSENT'),
        off: n((m) => m.attendanceStatus === 'ON_LEAVE' || m.shiftType === 'OFF'),
      },
    };
  }

  /* ───────── leave ───────── */

  private async entitled() {
    const row = await this.prisma.setting.findUnique({ where: { key: 'hr.annualLeaveDays' } });
    const n = Number(row?.value);
    return Number.isInteger(n) && n > 0 && n <= 100 ? n : 21;
  }

  private leaveDTO(l: { id: string; leaveType: string; startDate: Date; endDate: Date; daysCount: number; reason: string; status: string; reviewedByName: string | null; reviewNotes: string | null; createdAt: Date }): MyLeaveDTO {
    return { id: l.id, leaveType: l.leaveType, startDate: iso(l.startDate)!, endDate: iso(l.endDate)!, daysCount: l.daysCount, reason: l.reason, status: l.status, reviewedByName: l.reviewedByName, reviewNotes: l.reviewNotes, createdAt: l.createdAt.toISOString() };
  }

  async leave(id: string): Promise<MyLeavePageDTO> {
    const year = Number(hotelToday().slice(0, 4));
    const [rows, entitled] = await Promise.all([
      this.prisma.staffLeaveRequest.findMany({ where: { staffId: id }, orderBy: { startDate: 'desc' }, take: 60 }),
      this.entitled(),
    ]);
    const annual = rows.filter((r) => r.leaveType === 'ANNUAL' && r.startDate.getUTCFullYear() === year);
    const sum = (st: string) => annual.filter((r) => r.status === st).reduce((a, r) => a + r.daysCount, 0);
    const taken = sum('APPROVED');
    const pending = sum('PENDING');
    return { year, annual: { entitled, taken, pending, left: Math.max(0, entitled - taken - pending) }, requests: rows.map((r) => this.leaveDTO(r)) };
  }

  async requestLeave(id: string, input: { leaveType: string; startDate: string; endDate: string; reason: string; handoverNotes?: string | null }, actor: AuthUser) {
    const s = await this.staff(id);
    const start = new Date(input.startDate);
    const end = new Date(input.endDate);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw badRequest('Those dates are not right.');
    if (end < start) throw badRequest('The last day cannot be before the first day.');
    if (input.startDate < addDays(hotelToday(), -7)) throw badRequest('That start date is long past. Ask HR to record it.');
    const days = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
    if (days > 90) throw badRequest('Ask HR for leave longer than 90 days.');
    const clash = await this.prisma.staffLeaveRequest.findFirst({ where: { staffId: id, status: { in: ['PENDING', 'APPROVED'] }, startDate: { lte: end }, endDate: { gte: start } } });
    if (clash) throw badRequest(`You already have leave ${iso(clash.startDate)} to ${iso(clash.endDate)} (${clash.status.toLowerCase()}).`);
    const leave = await this.prisma.staffLeaveRequest.create({
      data: { staffId: id, leaveType: input.leaveType, startDate: start, endDate: end, daysCount: days, reason: input.reason, handoverNotes: input.handoverNotes?.trim() || null, status: 'PENDING' },
    });
    await this.audit.record({ actor, action: 'leave.request', entityType: 'StaffLeaveRequest', entityId: leave.id, summary: `${s.firstName} ${s.lastName} asked for ${days} day${days === 1 ? '' : 's'} of ${input.leaveType.toLowerCase()} leave from their phone` });
    return this.leaveDTO(leave);
  }

  async cancelLeave(id: string, leaveId: string, actor: AuthUser) {
    const l = await this.prisma.staffLeaveRequest.findUnique({ where: { id: leaveId } });
    if (!l || l.staffId !== id) throw notFound('Leave request');
    if (l.status !== 'PENDING') throw badRequest('Only a request that is still waiting can be withdrawn. Ask HR.');
    const u = await this.prisma.staffLeaveRequest.update({ where: { id: leaveId }, data: { status: 'CANCELLED' } });
    await this.audit.record({ actor, action: 'leave.cancel', entityType: 'StaffLeaveRequest', entityId: leaveId, summary: 'Withdrew a leave request from their phone' });
    return this.leaveDTO(u);
  }

  /* ───────── notices, documents, pay ───────── */

  async notices(id: string): Promise<MyNoticeDTO[]> {
    const s = await this.staff(id);
    const rows = await this.prisma.staffAnnouncement.findMany({ orderBy: [{ isPinned: 'desc' }, { createdAt: 'desc' }], take: 60 });
    return rows
      .filter((a) => !a.department || String(a.department) === s.departmentCode.toUpperCase())
      .slice(0, 30)
      .map((a) => ({ id: a.id, title: a.title, body: a.body, priority: a.priority, pinned: a.isPinned, authorName: a.authorName, createdAt: a.createdAt.toISOString() }));
  }

  async documents(id: string): Promise<MyDocumentDTO[]> {
    const today = hotelToday();
    const rows = await this.prisma.staffDocument.findMany({ where: { staffId: id }, orderBy: { createdAt: 'desc' } });
    return rows.map((d) => ({
      id: d.id,
      title: d.title,
      kind: d.kind,
      expiryDate: iso(d.expiryDate),
      expired: !!d.expiryDate && iso(d.expiryDate)! < today,
      url: /^https?:\/\//.test(d.fileUrl) ? d.fileUrl : null,
    }));
  }

  async payslips(id: string): Promise<MyPayslipDTO[]> {
    const rows = await this.prisma.staffPayrollRecord.findMany({ where: { staffId: id, paymentStatus: { in: ['VERIFIED', 'PAID'] } }, orderBy: { periodMonth: 'desc' }, take: 24 });
    const m = (v: bigint) => v.toString();
    return rows.map((p) => ({
      periodMonth: p.periodMonth,
      currency: p.currency,
      baseSalaryMinor: m(p.baseSalaryMinor),
      overtimeMinor: m(p.overtimeMinor),
      allowancesMinor: m(p.allowancesMinor),
      grossSalaryMinor: m(p.grossSalaryMinor),
      payeTaxMinor: m(p.payeTaxMinor),
      nssfEmployeeMinor: m(p.nssfEmployeeMinor),
      advancesDeductionMinor: m(p.advancesDeductionMinor),
      otherDeductionsMinor: m(p.otherDeductionsMinor),
      netSalaryMinor: m(p.netSalaryMinor),
      status: p.paymentStatus,
      paidAt: p.paidAt?.toISOString() ?? null,
      paymentReference: p.paymentReference,
    }));
  }
}
