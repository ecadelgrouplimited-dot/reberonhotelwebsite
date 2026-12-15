import { z } from 'zod';

/**
 * Duty Rounds (M23, ADR-095, docs/planning/16-duty-rounds.md): QR checkpoints scanned on a schedule,
 * with a checklist and a photo; nothing counts as done until a manager confirms it at the place.
 */

/** CLOCK: the staff entrance — a scan clocks the person in (then out) on their roster shift. */
export const CHECKPOINT_KINDS = ['SCAN', 'CHECKLIST', 'DUTY', 'CLOCK'] as const;

/** A duty ticked from the House's own records (ADR-095 stage 2). */
export const AUTO_SOURCES = ['STOCK_COUNT', 'REQUISITION'] as const;
export type AutoSource = (typeof AUTO_SOURCES)[number];
export type CheckpointKind = (typeof CHECKPOINT_KINDS)[number];

export const CHECK_ITEM_TYPES = ['YES_NO', 'NUMBER', 'CHOICE', 'TEXT', 'RATING'] as const;
export type CheckItemType = (typeof CHECK_ITEM_TYPES)[number];

const optText = (max: number) => z.string().trim().max(max).optional().or(z.literal('').transform(() => undefined));
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');

export const zCheckItem = z.object({
  id: z.string().trim().min(1).max(40),
  label: z.string().trim().min(2).max(120),
  type: z.enum(CHECK_ITEM_TYPES).default('YES_NO'),
  required: z.boolean().default(true),
  /** YES_NO: the answer that is a problem ('NO' usually). CHOICE: the options that are a problem. */
  alertOn: z.array(z.string().trim().max(60)).max(20).default(['NO']),
  /** CHOICE options */
  options: z.array(z.string().trim().min(1).max(60)).max(12).default([]),
  /** NUMBER range; outside it is a problem */
  min: z.number().optional(),
  max: z.number().optional(),
  unit: optText(12),
  /** A line of help shown under the question (how to check it) */
  hint: optText(200),
});
export type CheckItem = z.infer<typeof zCheckItem>;

export const zRoundSchedule = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('EVERY'),
    everyMin: z.number().int().min(15).max(720),
    from: hhmm,
    to: hhmm,
    days: z.array(z.number().int().min(0).max(6)).min(1).default([0, 1, 2, 3, 4, 5, 6]),
    onTimeMin: z.number().int().min(1).max(120).default(10),
    lateMin: z.number().int().min(1).max(240).default(20),
    /** Only between these business dates (seasonal points); empty = always */
    startDate: ymd.optional().or(z.literal('').transform(() => undefined)),
    endDate: ymd.optional().or(z.literal('').transform(() => undefined)),
    /** Dates with no round (holidays, closures) */
    skipDates: z.array(ymd).max(60).optional(),
  }),
  z.object({
    mode: z.literal('AT'),
    times: z.array(hhmm).min(1).max(48),
    days: z.array(z.number().int().min(0).max(6)).min(1).default([0, 1, 2, 3, 4, 5, 6]),
    onTimeMin: z.number().int().min(1).max(120).default(10),
    lateMin: z.number().int().min(1).max(240).default(20),
    /** Only between these business dates (seasonal points); empty = always */
    startDate: ymd.optional().or(z.literal('').transform(() => undefined)),
    endDate: ymd.optional().or(z.literal('').transform(() => undefined)),
    /** Dates with no round (holidays, closures) */
    skipDates: z.array(ymd).max(60).optional(),
  }),
  z.object({ mode: z.literal('ANY') }),
]);
export type RoundSchedule = z.infer<typeof zRoundSchedule>;

export const zCheckpointOptions = z.object({
  /** Read before scanning: how to do this round */
  instructions: optText(800),
  /** The person's photo at the scan */
  photo: z.enum(['REQUIRED', 'OPTIONAL', 'OFF']).default('OPTIONAL'),
  /** CRITICAL: a missed round is alerted at once and marked as critical */
  priority: z.enum(['NORMAL', 'CRITICAL']).default('NORMAL'),
  /** A second scan sooner than this many minutes after the last is flagged (0 = off) */
  minGapMin: z.number().int().min(0).max(720).default(0),
  /** Problems open a maintenance job without asking staff */
  autoWorkOrder: z.boolean().default(false),
  /** Staff must write a note on every visit */
  noteRequired: z.boolean().default(false),
  /** Scans taken late are refused rather than counted late */
  lateRefused: z.boolean().default(false),
});
export type CheckpointOptions = z.infer<typeof zCheckpointOptions>;

export const zCheckpointInput = z.object({
  options: zCheckpointOptions.optional(),
  name: z.string().trim().min(2).max(120),
  /** Empty: made from the area's code and the name (GF-GENTS-TOILET), kept unique */
  code: z.string().trim().max(30).regex(/^[A-Za-z0-9-]*$/, 'Letters, numbers and dashes').optional().or(z.literal('').transform(() => undefined)),
  kind: z.enum(CHECKPOINT_KINDS).default('CHECKLIST'),
  zone: optText(80).nullable(),
  /** From the Areas list; sets zone to the area's name */
  areaId: z.string().uuid().optional().nullable(),
  /** Who scans it; empty = anyone on duty */
  departmentCode: optText(40).nullable(),
  roomId: z.string().uuid().optional().nullable(),
  items: z.array(zCheckItem).max(40).default([]),
  schedule: zRoundSchedule.default({ mode: 'ANY' }),
  radiusM: z.number().int().min(10).max(500).default(40),
  offRadius: z.enum(['FLAG', 'REFUSE']).default('FLAG'),
  /** A manager must confirm each scan at the place (the client's rule; off only for e.g. a clock-in point) */
  needsConfirm: z.boolean().default(true),
  isActive: z.boolean().default(true),
  /** A scan and its confirmation need the bound NFC tag to be tapped */
  requireTap: z.boolean().default(false),
  /** Clear the pin so the next good scan sets it again */
  resetLocation: z.boolean().optional(),
  /** DUTY only: ticked automatically when a stock count is closed / a requisition is raised */
  autoSource: z.enum(AUTO_SOURCES).optional().nullable(),
  /** …of this department (BAR, KITCHEN, HOUSEKEEPING…); empty = any */
  autoDepartment: z.string().trim().max(30).optional().nullable(),
});

/** One checkpoint per guest room, all with the same checklist and schedule (codes RM-<number>). */
export const zRoomCheckpointsInput = z.object({
  items: z.array(zCheckItem).min(1).max(40),
  schedule: zRoundSchedule.default({ mode: 'ANY' }),
  departmentCode: optText(40),
  needsConfirm: z.boolean().default(true),
  /** Only these rooms; all active rooms when left out */
  roomIds: z.array(z.string().uuid()).max(500).optional(),
});
/** A patch changes only what it names: Zod 4 keeps `.default()` under `.partial()`, so the defaults are removed first. */
export const zCheckpointPatch = z
  .object(
    Object.fromEntries(
      Object.entries(zCheckpointInput.shape).map(([k, v]) => [k, (v instanceof z.ZodDefault ? v.unwrap() : v) as z.ZodType]),
    ) as { [K in keyof typeof zCheckpointInput.shape]: z.ZodType<z.output<(typeof zCheckpointInput.shape)[K]>, z.input<(typeof zCheckpointInput.shape)[K]>> },
  )
  .partial();

export const zRoundAreaInput = z.object({
  name: z.string().trim().min(2).max(80),
  /** Empty: made from the name (Ground floor → GF) */
  code: z.string().trim().max(6).regex(/^[A-Za-z0-9]*$/, 'Letters and numbers only').optional().or(z.literal('').transform(() => undefined)),
  description: optText(200),
  departmentCode: optText(40).nullable(),
  sortOrder: z.number().int().min(0).max(9999).optional(),
  isActive: z.boolean().optional(),
});

export interface RoundAreaDTO {
  id: string;
  name: string;
  code: string;
  description: string | null;
  departmentCode: string | null;
  departmentName: string | null;
  sortOrder: number;
  isActive: boolean;
  checkpoints: number;
}

export const zChecklistTemplateInput = z.object({
  name: z.string().trim().min(2).max(80),
  items: z.array(zCheckItem).min(1).max(40),
});

const zPosition = {
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  accuracyM: z.number().min(0).max(100000).optional(),
};

export const zRoundScanInput = z.object({
  /** From the sticker (SCAN / CHECKLIST); a DUTY has none and is named by checkpointId */
  token: z.string().trim().max(80).optional(),
  checkpointId: z.string().uuid().optional(),
  /** When the phone scanned (kept when an offline scan is sent later) */
  scannedAt: z.string().datetime(),
  ...zPosition,
  answers: z
    .array(z.object({ itemId: z.string().max(40), value: z.string().max(400), reason: optText(400) }))
    .max(40)
    .default([]),
  note: optText(600),
  /** A small JPEG of the person, as a data: URL (kept private) */
  photo: z.string().max(90_000).optional(),
  /** Report the problems on this scan to maintenance as a work order */
  reportIssue: z.boolean().default(false),
  /** The serial of the NFC tag just tapped (required where the checkpoint asks for a tap) */
  tagSerial: z.string().trim().max(80).optional(),
  /** Set by the phone: the same scan sent twice (offline) is recorded once */
  clientRef: z.string().uuid().optional(),
});

/** A manager at the place: scans the same sticker (or opens the duty) and confirms or rejects what staff did. */
export const zRoundConfirmInput = z.object({
  token: z.string().trim().max(80).optional(),
  scannedAt: z.string().datetime(),
  ...zPosition,
  photo: z.string().max(90_000).optional(),
  tagSerial: z.string().trim().max(80).optional(),
  decisions: z
    .array(z.object({ scanId: z.string().uuid(), decision: z.enum(['CONFIRM', 'REJECT']), note: optText(400) }))
    .min(1)
    .max(50),
});

export const zRoundMissInput = z.object({
  checkpointId: z.string().uuid(),
  dueAt: z.string().datetime(),
  action: z.enum(['EXCUSED', 'FOLLOWED_UP']),
  reason: z.string().trim().min(3).max(300),
});

export type RoundTiming = 'ON_TIME' | 'LATE' | 'EXTRA';
export type RoundScanStatus = 'SUBMITTED' | 'CONFIRMED' | 'REJECTED';

export interface CheckpointDTO {
  id: string;
  code: string;
  name: string;
  kind: CheckpointKind;
  zone: string | null;
  areaId: string | null;
  departmentCode: string | null;
  departmentName: string | null;
  roomId: string | null;
  roomNumber: string | null;
  items: CheckItem[];
  options: CheckpointOptions;
  schedule: RoundSchedule;
  /** The QR's address (managers only) */
  url: string | null;
  tokenIssuedAt: string;
  lat: number | null;
  lng: number | null;
  radiusM: number;
  offRadius: 'FLAG' | 'REFUSE';
  needsConfirm: boolean;
  isActive: boolean;
  /** An NFC tag is bound */
  hasTag: boolean;
  requireTap: boolean;
  autoSource: AutoSource | null;
  autoDepartment: string | null;
  scheduleText: string;
  today: { due: number; done: number; confirmed: number; missed: number };
  lastScanAt: string | null;
}

export interface RoundScanDTO {
  id: string;
  /** RND-26-000123 */
  number: string;
  checkpointKind: CheckpointKind;
  checkpointId: string;
  checkpointName: string;
  checkpointCode: string;
  zone: string | null;
  userId: string;
  userName: string;
  departmentCode: string | null;
  scannedAt: string;
  receivedAt: string;
  dueAt: string | null;
  timing: RoundTiming;
  distanceM: number | null;
  accuracyM: number | null;
  hasPhoto: boolean;
  answers: { itemId: string; label: string; value: string; alert: boolean; reason: string | null }[];
  note: string | null;
  flags: string[];
  issue: boolean;
  status: RoundScanStatus;
  confirmedByName: string | null;
  confirmedAt: string | null;
  confirmNote: string | null;
  workOrderId: string | null;
}

/** One due time of one checkpoint today. */
export interface RoundDueDTO {
  checkpointId: string;
  dueAt: string;
  /** UPCOMING · DUE (in its window now) · DONE · LATE (done late) · MISSED · EXCUSED */
  state: 'UPCOMING' | 'DUE' | 'DONE' | 'LATE' | 'MISSED' | 'EXCUSED';
  scanId: string | null;
  confirmed: boolean;
  missNote: string | null;
}

export interface MyRoundsDTO {
  date: string;
  items: { checkpoint: Pick<CheckpointDTO, 'id' | 'code' | 'name' | 'kind' | 'zone' | 'scheduleText' | 'needsConfirm'>; next: RoundDueDTO | null; doneToday: number; dueToday: number }[];
  recent: RoundScanDTO[];
  /** Managers: scans waiting for their confirmation */
  toConfirm: number;
}

export interface RoundsTodayDTO {
  date: string;
  scansToday: number;
  scansYesterdayByNow: number;
  due: number;
  done: number;
  confirmed: number;
  missed: number;
  waitingConfirmation: number;
  issues: number;
  /** done ÷ due (excused left out), 0–100 */
  compliance: number;
  /** confirmed ÷ due, 0–100 */
  confirmedRate: number;
  byHour: { hour: number; due: number; done: number }[];
  checkpoints: (CheckpointDTO & { dues: RoundDueDTO[] })[];
  latest: RoundScanDTO[];
  people: { userId: string; name: string; scans: number; lastAt: string }[];
}

export interface CheckpointCheckDTO {
  checkpoint: CheckpointDTO;
  /** The due time this scan would count for, if any */
  dueNow: RoundDueDTO | null;
  /** For a manager: staff scans here waiting for confirmation */
  pending: RoundScanDTO[];
  canConfirm: boolean;
}

export interface ChecklistTemplateDTO {
  id: string;
  name: string;
  items: CheckItem[];
}

/** Accountability over a period (ADR-095 §0: "performance reports on everything"). */
export interface RoundsPerformanceDTO {
  from: string;
  to: string;
  totals: { due: number; done: number; onTime: number; late: number; missed: number; excused: number; confirmed: number; rejected: number; waiting: number; issues: number; compliance: number; confirmedRate: number };
  days: { date: string; due: number; done: number; confirmed: number; missed: number }[];
  /** Staff: what each person did */
  people: { userId: string; name: string; departmentCode: string | null; scans: number; onTime: number; late: number; extra: number; confirmed: number; rejected: number; waiting: number; issues: number; flagged: number }[];
  /** Departments: rounds due to them and how many were done, missed, confirmed */
  departments: { code: string | null; name: string; due: number; done: number; missed: number; confirmed: number; rejected: number; compliance: number }[];
  /** Managers: their confirmations, and how soon after the work they checked */
  managers: { userId: string; name: string; confirmed: number; rejected: number; medianLagMin: number | null }[];
  checkpoints: { id: string; name: string; code: string; departmentName: string | null; due: number; done: number; missed: number; confirmed: number; issues: number; compliance: number }[];
  /** The checks that fail most often (soap, toilet paper…), for buying and planning */
  failures: { label: string; checkpointName: string; count: number }[];
}

/* ───────── NFC tags, staff sign-in without a House account, photo retention (ADR-096) ───────── */

export const zCheckpointTagInput = z.object({ serial: z.string().trim().min(4).max(80).nullable() });

export const zStaffLoginInput = z.object({
  /** "REB-EMP-007" — the digits alone ("7", "007") also work */
  employeeNumber: z.string().trim().min(1).max(40),
  pin: z.string().regex(/^\d{4,6}$/, '4 to 6 digits'),
});

/** HR: set a chosen PIN, or leave it out to have one generated */
export const zStaffPinInput = z.object({ pin: z.string().regex(/^\d{4,6}$/, '4 to 6 digits').optional() });
export const zStaffPinBulkInput = z.object({ staffIds: z.array(z.string().uuid()).min(1).max(200) });
export const zStaffPhoneDecision = z.object({ status: z.enum(['TRUSTED', 'BLOCKED']) });
export const zLeaveAllowanceInput = z.object({ annualDays: z.number().int().min(1).max(100) });
export const zRoundsSettingsInput = z.object({ photoDays: z.number().int().min(7).max(365) });

export interface StaffMeDTO {
  staffId: string;
  employeeNumber: string;
  name: string;
  firstName: string;
  departmentName: string | null;
  /** MANAGER: may confirm rounds and set Duty Rounds up from the phone */
  roundsRole: 'STAFF' | 'MANAGER';
  /** What this sign-in may do (rounds:scan, and for managers rounds:confirm, rounds:manage) */
  permissions: string[];
}

export interface StaffPhoneDTO {
  id: string;
  staffId: string;
  staffName: string;
  employeeNumber: string;
  label: string | null;
  status: 'TRUSTED' | 'WAITING' | 'BLOCKED';
  firstSeenAt: string;
  lastSeenAt: string;
  decidedByName: string | null;
}

export interface StaffAccessDTO {
  staffId: string;
  employeeNumber: string;
  name: string;
  departmentCode: string;
  departmentName: string | null;
  jobTitle: string;
  hasHouseAccount: boolean;
  /** STAFF | MANAGER, set by HR or the owner */
  roundsRole: 'STAFF' | 'MANAGER';
  /** The House account's role already lets them confirm rounds */
  accountConfirms: boolean;
  hasPin: boolean;
  pinSetAt: string | null;
  lockedUntil: string | null;
  lastSignInAt: string | null;
  phones: StaffPhoneDTO[];
}

/** A PIN is shown once, to print or tell; it is never stored readable */
export interface StaffPinIssuedDTO {
  staffId: string;
  employeeNumber: string;
  name: string;
  pin: string;
}

export interface RoundsAccessDTO {
  staff: StaffAccessDTO[];
  waitingPhones: StaffPhoneDTO[];
  /** The address staff open to sign in */
  signInUrl: string;
  photoDays: number;
}

/* ───────── Duty Rounds as the employee's companion app ───────── */

export const zStaffLeaveInput = z.object({
  leaveType: z.enum(['ANNUAL', 'SICK', 'COMPASSIONATE', 'UNPAID', 'STUDY', 'MATERNITY', 'PATERNITY']).default('ANNUAL'),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().trim().min(3).max(500),
  handoverNotes: z.string().trim().max(500).optional().nullable(),
});
export const zStaffRoundsRoleInput = z.object({ role: z.enum(['STAFF', 'MANAGER']) });
export const zStaffPayUnlock = z.object({ pin: z.string().regex(/^\d{4,6}$/) });
export const zStaffPinChange = z.object({ current: z.string().regex(/^\d{4,6}$/), next: z.string().regex(/^\d{4,6}$/) });

export interface MyProfileDTO {
  employeeNumber: string;
  name: string;
  jobTitle: string;
  departmentName: string | null;
  employmentType: string;
  status: string;
  dateJoined: string;
  contractEndDate: string | null;
  phone: string;
  alternatePhone: string | null;
  email: string | null;
  address: string | null;
  dateOfBirth: string | null;
  nationalId: string | null;
  emergencyContact: { name: string; phone: string; relation: string };
  paidBy: string;
  bankName: string | null;
  account: string | null;
  nssfNumber: string | null;
  tinNumber: string | null;
  avatarUrl: string | null;
}

export interface MyShiftDTO {
  id: string;
  date: string;
  shiftType: string;
  start: string | null;
  end: string | null;
  status: string;
  checkIn: string | null;
  checkOut: string | null;
  notes: string | null;
}
export interface MyShiftsDTO {
  today: string;
  upcoming: MyShiftDTO[];
  recent: MyShiftDTO[];
  month: { worked: number; late: number; absent: number; off: number };
}

export interface MyLeaveDTO {
  id: string;
  leaveType: string;
  startDate: string;
  endDate: string;
  daysCount: number;
  reason: string;
  status: string;
  reviewedByName: string | null;
  reviewNotes: string | null;
  createdAt: string;
}
export interface MyLeavePageDTO {
  year: number;
  annual: { entitled: number; taken: number; pending: number; left: number };
  requests: MyLeaveDTO[];
}

export interface MyNoticeDTO {
  id: string;
  title: string;
  body: string;
  priority: string;
  pinned: boolean;
  authorName: string;
  createdAt: string;
}

export interface MyDocumentDTO {
  id: string;
  title: string;
  kind: string;
  expiryDate: string | null;
  expired: boolean;
  url: string | null;
}

export interface MyPayslipDTO {
  periodMonth: string;
  currency: string;
  baseSalaryMinor: string;
  overtimeMinor: string;
  allowancesMinor: string;
  grossSalaryMinor: string;
  payeTaxMinor: string;
  nssfEmployeeMinor: string;
  advancesDeductionMinor: string;
  otherDeductionsMinor: string;
  netSalaryMinor: string;
  status: string;
  paidAt: string | null;
  paymentReference: string | null;
}

/** A scan's receipt for a manager: the record, a link anyone can open, and a message ready to share. */
export interface RoundReceiptDTO {
  scan: RoundScanDTO;
  hotelName: string;
  link: string;
  shareText: string;
}

/** What the shared link shows: no photo, no position, no notes. */
export interface PublicRoundReceiptDTO {
  number: string;
  hotelName: string;
  checkpointName: string;
  zone: string | null;
  userName: string;
  scannedAt: string;
  timing: RoundTiming;
  status: RoundScanStatus;
  issue: boolean;
  confirmedByName: string | null;
  confirmedAt: string | null;
  confirmNote: string | null;
  answers: { label: string; value: string; alert: boolean }[];
}

/** How alerts behave in the app: from the owner's alert rule for Duty Rounds. */
export interface RoundsAlertPrefsDTO {
  popup: boolean;
  sound: boolean;
  tone: string;
}

/* ───────── codes made from names (ADR-102): the same on the phone preview and on the server ───────── */

const STOP = new Set(['THE', 'AND', 'OF', 'A', 'AN', 'TO', 'AT', 'IN', 'ON', 'FOR', 'WITH', '&']);
const words = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/\(.*?\)/g, ' ')
    .split(/[^A-Z0-9]+/)
    .filter((w) => w && !STOP.has(w));

/** Ground floor → GF, Kitchen → KIT, First floor → FF, Floor 2 → F2 */
export function areaCodeOf(name: string): string {
  const w = words(name);
  if (!w.length) return 'AREA';
  if (w.length === 1) return w[0]!.slice(0, 3);
  return w
    .slice(0, 3)
    .map((x) => (/^\d+$/.test(x) ? x : x[0]))
    .join('')
    .slice(0, 6);
}

/** Area GF + "Gents toilet" → GF-GENTS-TOILET (at most 30 characters). Words already in the area's name are left out (area Kitchen + "Kitchen" → KIT). */
export function checkpointCodeOf(name: string, areaCode?: string | null, areaName?: string | null): string {
  const inArea = new Set(areaName ? words(areaName) : []);
  const own = words(name).filter((w) => !inArea.has(w));
  const body = own.slice(0, 3).join('-') || (areaCode ? '' : 'POINT');
  return [areaCode, body].filter(Boolean).join('-').slice(0, 30).replace(/-+$/, '');
}
