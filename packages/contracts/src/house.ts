import { z } from 'zod';
import { HK_STATUSES, type HkStatus } from './enums.js';
import { PAYMENT_METHODS, type CurrencyCode, type ReservationStatus, type ReservationSummaryDTO } from './booking.js';

/* Movement IV — the House: front desk, rack, housekeeping, guests, feedback, reports. */

export const HK_TASK_KINDS = ['DEPARTURE', 'STAYOVER', 'INSPECTION', 'DEEP_CLEAN', 'MAINTENANCE'] as const;
export type HkTaskKind = (typeof HK_TASK_KINDS)[number];
export const HK_TASK_STATUSES = ['TODO', 'IN_PROGRESS', 'DONE', 'INSPECTED', 'SKIPPED'] as const;
export type HkTaskStatus = (typeof HK_TASK_STATUSES)[number];
export const ROOM_BLOCK_REASONS = ['MAINTENANCE', 'OWNER_USE', 'STAFF', 'OUT_OF_ORDER'] as const;
export type RoomBlockReason = (typeof ROOM_BLOCK_REASONS)[number];
export const FEEDBACK_SCORES = ['GOOD', 'OK', 'BAD'] as const;
export type FeedbackScore = (typeof FEEDBACK_SCORES)[number];
export const FOLIO_CHARGE_KINDS = ['FNB', 'EXTRA', 'ADJUSTMENT'] as const;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const minor = z.union([z.string().regex(/^\d+$/), z.number().int().nonnegative()]).transform((v) => BigInt(v));
const optText = (max: number) => z.string().trim().max(max).optional().or(z.literal('').transform(() => undefined));

/* ───────── Inputs ───────── */

const zPaymentTaken = z.object({ amount: minor, method: z.enum(PAYMENT_METHODS), reference: optText(80) });

export const zAssignRoomsInput = z.object({
  assignments: z.array(z.object({ reservationRoomId: z.string().uuid(), roomId: z.string().uuid() })).min(1).max(20),
  allowDirty: z.boolean().default(false),
});

export const zCheckInInput = z.object({
  assignments: zAssignRoomsInput.shape.assignments.optional(),
  allowDirty: z.boolean().default(false),
  payment: zPaymentTaken.optional(),
  /** Check in now and settle the whole bill at check-out (confirms a booking still waiting for its deposit). */
  payLater: z.boolean().default(false),
  idDocType: optText(40),
  idDocNumber: optText(60),
  nationality: optText(60),
});

export const zCheckOutInput = z.object({
  payment: zPaymentTaken.optional(),
  /** Owner/manager only: close with money still owed, and say why. */
  writeOffReason: optText(300),
  feedback: z.object({ score: z.enum(FEEDBACK_SCORES), comment: optText(2000) }).optional(),
});

export const zRoomChargesInput = z.object({ allowed: z.boolean(), reason: optText(200) });

export const zNoShowInput = z.object({ note: optText(300) });

/**
 * The guest stayed and has already gone, but nobody pressed Check In / Check Out
 * (a booking typed in after the guest arrived). Records both in one step.
 */
export const zRecordStayInput = z.object({
  /** When the guest actually arrived (ISO). Defaults to 14:00 Kampala on the arrival day. */
  checkedInAt: z.string().datetime({ offset: true }).optional(),
  /** When the guest left (ISO). Defaults to now (or 11:00 on the departure day if that has passed). */
  checkedOutAt: z.string().datetime({ offset: true }).optional(),
  payment: zPaymentTaken.optional(),
  writeOffReason: optText(300),
  note: optText(300),
});

export const zMoveRoomInput = z.object({
  fromRoomId: z.string().uuid(),
  toRoomId: z.string().uuid(),
  reason: z.string().trim().min(3).max(200),
  allowDirty: z.boolean().default(false),
  /** Into another room type (ADR-094): KEEP the booked price, or NEW_RATE — the remaining nights at the new type's rate. */
  pricing: z.enum(['KEEP', 'NEW_RATE']).default('KEEP'),
});

/** What moving a guest to a given room means for the booking and the bill (ADR-094). */
export interface MoveQuoteDTO {
  sameType: boolean;
  fromType: string;
  toType: string;
  currency: string;
  /** The nights that move (tonight to departure) */
  nights: string[];
  /** What those nights cost now (booked price) */
  bookedMinor: string;
  /** At the new type's rate on the same rate plan; null when a night has no price */
  newRateMinor: string | null;
  missingRateNights: string[];
  /** newRate − booked (null when no new rate) */
  deltaMinor: string | null;
  totalNowMinor: string;
  paidMinor: string;
  /** Why the move cannot go ahead (capacity, several rooms of the type…) */
  blocked: string | null;
}

/** Rooms a guest can be moved to, grouped by type (their own type first). */
export interface MoveOptionDTO {
  roomTypeId: string;
  name: string;
  sameType: boolean;
  sleeps: number;
  rooms: { id: string; number: string; floor: number | null; hkStatus: string; free: boolean; why: string | null }[];
}

export const zFolioChargeInput = z.object({
  kind: z.enum(FOLIO_CHARGE_KINDS),
  description: z.string().trim().min(2).max(160),
  amount: minor.refine((v) => v > 0n, 'More than zero'),
  /** A credit takes money off the bill (needs refund permission). */
  credit: z.boolean().default(false),
});

export const zHkStatusInput = z.object({ status: z.enum(HK_STATUSES), note: optText(300) });

/** Free a room the rack shows as taken when it is not: stale "occupied", or a guest who left without being checked out. */
export const zFreeRoomInput = z.object({
  /** The state the room is in now that it is free. */
  status: z.enum(['VACANT_DIRTY', 'VACANT_CLEAN', 'INSPECTED']).default('VACANT_DIRTY'),
  reason: z.string().trim().min(3, 'Say why the room is free').max(300),
  /** Also let go of a checked-in guest's hold on the room (the stay stays open, without this room). */
  releaseGuest: z.boolean().default(false),
});

export const zHkTaskPatch = z.object({
  status: z.enum(HK_TASK_STATUSES).optional(),
  assigneeId: z.string().uuid().nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
  priority: z.number().int().min(0).max(3).optional(),
});

export const zHkTaskCreateInput = z.object({
  roomId: z.string().uuid(),
  date: isoDate.optional(),
  kind: z.enum(HK_TASK_KINDS).default('DEPARTURE'),
  priority: z.number().int().min(0).max(3).default(1),
  assigneeId: z.string().uuid().nullable().optional(),
  notes: optText(1000),
});

export const zRoomCreateInput = z.object({
  number: z.string().trim().min(1).max(20),
  floor: z.number().int().min(-2).max(50),
  roomTypeId: z.string().uuid(),
  hkStatus: z.enum(['VACANT_CLEAN', 'VACANT_DIRTY', 'INSPECTED']).default('VACANT_CLEAN'),
  isActive: z.boolean().default(true),
  notes: optText(500),
  features: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
});

export const zRoomUpdateInput = z.object({
  number: z.string().trim().min(1).max(20).optional(),
  floor: z.number().int().min(-2).max(50).optional(),
  roomTypeId: z.string().uuid().optional(),
  hkStatus: z.enum(['VACANT_CLEAN', 'VACANT_DIRTY', 'INSPECTED']).optional(),
  isActive: z.boolean().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  features: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
});

export const zRoomBlockInput = z
  .object({ roomId: z.string().uuid(), fromDate: isoDate, toDate: isoDate, reason: z.enum(ROOM_BLOCK_REASONS), note: optText(300) })
  .refine((v) => v.fromDate < v.toDate, { path: ['toDate'], message: 'Must be after the start' });

export const zGuestPatch = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  email: z.string().trim().email().max(200).nullable().optional().or(z.literal('').transform(() => null)),
  country: z.string().trim().max(60).nullable().optional(),
  nationality: z.string().trim().max(60).nullable().optional(),
  idDocType: z.string().trim().max(40).nullable().optional(),
  idDocNumber: z.string().trim().max(60).nullable().optional(),
  preferredRoomTypeId: z.string().uuid().nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(30)).max(12).optional(),
  guestNotes: z.string().max(4000).nullable().optional(),
  isVip: z.boolean().optional(),
});

export const zGuestMergeInput = z.object({ keepId: z.string().uuid(), mergeId: z.string().uuid() }).refine((v) => v.keepId !== v.mergeId, { message: 'Pick two different guests' });

export const zFeedbackInput = z.object({
  t: z.string().min(10).max(64),
  score: z.enum(FEEDBACK_SCORES),
  comment: optText(2000),
  allowPublic: z.boolean().default(false),
});

export const zReportQuery = z.object({ from: isoDate, to: isoDate }).refine((v) => v.from <= v.to, { path: ['to'], message: 'After the start' });
export const zFinanceQuery = z
  .object({ from: isoDate, to: isoDate, compare: z.enum(['prev', 'yoy']).default('prev') })
  .refine((v) => v.from <= v.to, { path: ['to'], message: 'After the start' });
export const zMyPerformanceQuery = z
  .object({ from: isoDate, to: isoDate })
  .refine((v) => v.from <= v.to, { path: ['to'], message: 'After the start' })
  .refine((v) => Date.parse(v.to) - Date.parse(v.from) <= 366 * 86_400_000, { path: ['from'], message: 'At most a year at a time' });
export const zBriefQuery = z.object({ date: isoDate.optional() });

/* ───────── DTOs ───────── */

export interface AssignedRoomDTO {
  roomId: string;
  number: string;
}

export interface DeskStayDTO extends ReservationSummaryDTO {
  rooms: { reservationRoomId: string; roomTypeId: string; roomTypeName: string; quantity: number; assigned: AssignedRoomDTO[] }[];
  eta: string | null;
  staffNotes: string | null;
  guestNotes: string | null;
  contactId: string;
  /** Completed stays before this one. 0 = first time. */
  previousStays: number;
  isVip: boolean;
  /** An ID document is on the guest's profile (number kept encrypted) */
  idOnFile: boolean;
  nationality: string | null;
  openRequests?: number;
  checkedInAt: string | null;
  checkedOutAt: string | null;
}

export interface RackRoomDTO {
  id: string;
  number: string;
  floor: number;
  roomType: { id: string; name: string };
  hkStatus: HkStatus;
  isActive: boolean;
  notes: string | null;
  features: string[];
  occupant: { reservationId: string; code: string; guestName: string; departure: string; departsToday: boolean; /** Should have left before today and was never checked out. */ overstay: boolean } | null;
  arriving: { reservationId: string; code: string; guestName: string } | null;
  block: { id: string; reason: RoomBlockReason; fromDate: string; toDate: string; note: string | null } | null;
  task: { id: string; kind: HkTaskKind; status: HkTaskStatus } | null;
}

export interface DeskGuestRequestDTO {
  id: string;
  reservationId: string;
  code: string;
  guestName: string;
  roomNumbers: string[];
  kind: string;
  note: string | null;
  status: string;
  createdAt: string;
}

export interface DeskBoardDTO {
  date: string;
  arrivals: DeskStayDTO[];
  inHouse: DeskStayDTO[];
  departures: DeskStayDTO[];
  /** Confirmed arrivals from earlier days that never checked in. */
  lateArrivals: DeskStayDTO[];
  rooms: RackRoomDTO[];
  guestRequests?: DeskGuestRequestDTO[];
  counts: { arrivals: number; arrived: number; departures: number; departed: number; inHouse: number; guestsInHouse: number; cleanVacant: number; dirty: number; outOfService: number };
}

/** What housekeeping sees. Deliberately no money, no phone numbers. */
export interface HkTaskDTO {
  id: string;
  date: string;
  kind: HkTaskKind;
  status: HkTaskStatus;
  priority: number;
  notes: string | null;
  room: { id: string; number: string; floor: number; roomTypeName: string; hkStatus: HkStatus };
  assignee: { id: string; name: string } | null;
  /** Someone is due into this room today: clean it first. */
  arrivalToday: boolean;
  guestFirstName: string | null;
  startedAt: string | null;
  completedAt: string | null;
  inspectedAt: string | null;
}

export interface HkBoardDTO {
  date: string;
  tasks: HkTaskDTO[];
  rooms?: RackRoomDTO[];
  staff: { id: string; name: string }[];
  counts: Record<HkTaskStatus, number>;
}

export interface MoneyByCurrency {
  UGX: string;
  USD: string;
}

export interface GuestSummaryDTO {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  country: string | null;
  stays: number;
  nights: number;
  lastStay: string | null;
  nextStay: string | null;
  isVip: boolean;
  tags: string[];
  /** Present only for staff who may see money. */
  spent?: MoneyByCurrency;
}

export interface GuestProfileDTO extends GuestSummaryDTO {
  nationality: string | null;
  idDocType: string | null;
  idDocLast4: string | null;
  preferredRoomType: { id: string; name: string } | null;
  guestNotes: string | null;
  source: string;
  whatsappOptIn: boolean;
  createdAt: string;
  reservations: (ReservationSummaryDTO & { roomNumbers: string[] })[];
  feedback: { id: string; code: string; score: FeedbackScore; comment: string | null; createdAt: string }[];
  conversations: { id: string; subject: string | null; status: string; lastMessageAt: string }[];
  /** Other records that look like the same person. */
  possibleDuplicates: { id: string; name: string; phone: string | null; email: string | null; stays: number; why: string }[];
}

export interface FeedbackDTO {
  id: string;
  score: FeedbackScore;
  comment: string | null;
  allowPublic: boolean;
  published: boolean;
  handledAt: string | null;
  createdAt: string;
  reservation: { id: string; code: string; arrival: string; departure: string; status: ReservationStatus };
  guest: { id: string; name: string; country: string | null };
}

export interface DepartmentTrafficDTO {
  department: string;
  label: string;
  revenue: MoneyByCurrency;
  ordersCount: number;
  secondaryMetric?: string;
  sharePercent: number;
}

export interface ExpenseSummaryDTO {
  category: string;
  label: string;
  department: string;
  isDirectCost: boolean;
  amount: MoneyByCurrency;
  count: number;
  monthlyBudgetMinor?: string;
  budgetCurrency?: CurrencyCode;
}

export interface ExpenseSupplierSummaryDTO {
  supplierId: string | null;
  name: string;
  categoryLabel: string | null;
  count: number;
  amount: MoneyByCurrency;
  unpaid: MoneyByCurrency;
}

export interface StaffPerformanceRowDTO {
  id: string;
  userId: string | null;
  staffId: string | null;
  name: string;
  jobTitle: string;
  role: string | null;
  department: string;
  departmentLabel: string;
  posOrders: number;
  posRevenue: MoneyByCurrency;
  posAvgCheck: MoneyByCurrency;
  posOpenOrders: number;
  posCancelledOrders: number;
  bookingsCreated: number;
  bookingsRevenue: MoneyByCurrency;
  checkIns: number;
  checkOuts: number;
  receiptsIssued: number;
  collected: MoneyByCurrency;
  gymCheckIns: number;
  roomsCleaned: number;
  roomsInspected: number;
  workOrdersResolved: number;
  /** Kitchen/bar tickets (KOTs) this person started preparing */
  kotTickets: number;
  /** Average minutes from "started" to "ready" on those tickets */
  avgPrepMinutes: number | null;
  shiftsScheduled: number;
  shiftsPresent: number;
  attendancePercent: number | null;
  totalActions: number;
}

export interface StaffPerformanceSummaryDTO {
  activeStaffCount: number;
  contributingStaffCount: number;
  posOrders: number;
  posRevenue: MoneyByCurrency;
  checkIns: number;
  checkOuts: number;
  bookingsCreated: number;
  receiptsIssued: number;
  collected: MoneyByCurrency;
  roomsCleaned: number;
  roomsInspected: number;
  workOrdersResolved: number;
  gymCheckIns: number;
  kotTickets: number;
  shiftsScheduled: number;
  shiftsPresent: number;
  topSalesStaff: { name: string; jobTitle: string; revenue: MoneyByCurrency; orders: number } | null;
  topDeskStaff: { name: string; jobTitle: string; actions: number; collected: MoneyByCurrency } | null;
  topHousekeepingStaff: { name: string; jobTitle: string; roomsCleaned: number; roomsInspected: number } | null;
  rows: StaffPerformanceRowDTO[];
}

export interface PaymentSettlementDTO {
  method: string;
  label: string;
  amount: MoneyByCurrency;
  count: number;
}

export interface HouseReportDTO {
  from: string;
  to: string;
  days: { date: string; available: number; sold: number; occupancy: number }[];
  totals: {
    roomNightsAvailable: number;
    roomNightsSold: number;
    occupancy: number;
    /** Room revenue recognised on stay nights, per currency (never converted). */
    roomRevenue: MoneyByCurrency;
    adr: MoneyByCurrency;
    revpar: MoneyByCurrency;
    otherRevenue: MoneyByCurrency;
    collected: MoneyByCurrency;
    averageStay: number;
    /** POS bills paid plus food & drink typed onto room bills. */
    posBills: number;
    bookings: number;
    cancellations: number;
    noShows: number;
    returningGuests: number;
  };
  /** Entire hotel financial P&L summary across all outlets and expenses */
  financialSummary?: {
    totalGrossRevenue: MoneyByCurrency;
    costOfSales: MoneyByCurrency;
    grossProfit: MoneyByCurrency;
    operatingExpenses: MoneyByCurrency;
    grossOperatingProfit: MoneyByCurrency;
    trevpar: MoneyByCurrency;
    goppar: MoneyByCurrency;
    /** Discounts, goodwill credits and write-offs taken off bills in the period. */
    allowances?: MoneyByCurrency;
    /** Gross revenue less allowances. */
    netRevenue?: MoneyByCurrency;
  };
  /** Cross-departmental revenue and traffic breakdown */
  departments?: DepartmentTrafficDTO[];
  /** Breakdown of expenses and cost drivers */
  expenses?: {
    total: MoneyByCurrency;
    paidTotal?: MoneyByCurrency;
    unpaidTotal?: MoneyByCurrency;
    unpaidCount?: number;
    vouchersCount?: number;
    byCategory: ExpenseSummaryDTO[];
    byDepartment: { department: string; label: string; amount: MoneyByCurrency; count: number; monthlyBudgetMinor?: string; budgetCurrency?: CurrencyCode }[];
    topSuppliers?: ExpenseSupplierSummaryDTO[];
  };
  /** Inflow settlement reconciliation by payment rail */
  paymentReconciliation?: PaymentSettlementDTO[];
  sourceMix: { source: string; bookings: number; roomNights: number }[];
  roomTypes: { id: string; name: string; roomNightsSold: number; occupancy: number }[];
  leadTime: { bucket: string; bookings: number }[];
  feedback: Record<FeedbackScore, number>;
  currencyNote: string;
}

export type { CurrencyCode };

/* ───────── Finance (owner reports) ───────── */

export interface FinanceKpisDTO {
  grossRevenue: MoneyByCurrency;
  netRevenue: MoneyByCurrency;
  roomRevenue: MoneyByCurrency;
  fnbRevenue: MoneyByCurrency;
  otherRevenue: MoneyByCurrency;
  collected: MoneyByCurrency;
  expenses: MoneyByCurrency;
  gop: MoneyByCurrency;
  adr: MoneyByCurrency;
  revpar: MoneyByCurrency;
  trevpar: MoneyByCurrency;
  occupancy: number;
  roomNightsSold: number;
  roomNightsAvailable: number;
  bookings: number;
  cancellations: number;
  noShows: number;
  averageStay: number;
  posOrders: number;
}

export interface CashRailDTO {
  method: string;
  label: string;
  inCount: number;
  inflow: MoneyByCurrency;
  refunds: MoneyByCurrency;
  outflow: MoneyByCurrency;
  net: MoneyByCurrency;
  /** Digital payments recorded without a transaction reference — the ones to chase when matching statements. */
  missingRefs: number;
  bySource: { rooms: MoneyByCurrency; pos: MoneyByCurrency; healthClub: MoneyByCurrency };
}

export type PaymentStage = 'BEFORE_ARRIVAL' | 'AT_CHECK_IN' | 'DURING_STAY' | 'AT_CHECK_OUT' | 'AFTER_CHECK_OUT';
export interface RoomPaymentsDTO {
  total: MoneyByCurrency;
  count: number;
  stages: { key: PaymentStage; label: string; count: number; amount: MoneyByCurrency }[];
  /** Newest first (at most 300) */
  list: {
    id: string;
    reservationId: string;
    code: string;
    guest: string;
    arrival: string;
    departure: string;
    status: string;
    paidAt: string;
    currency: string;
    amountMinor: string;
    method: string;
    stage: PaymentStage;
    recordedBy: string | null;
  }[];
}

export interface FinanceReportDTO {
  from: string;
  to: string;
  compareMode: 'prev' | 'yoy';
  compareFrom: string;
  compareTo: string;
  generatedAt: string;
  kpis: FinanceKpisDTO;
  compare: FinanceKpisDTO;
  house: HouseReportDTO;
  daily: { date: string; roomUGX: string; fnbUGX: string; otherUGX: string; collectedUGX: string; expensesUGX: string; occupancy: number }[];
  roomTypes: { id: string; name: string; rooms: number; roomNightsSold: number; roomNightsAvailable: number; occupancy: number; revenue: MoneyByCurrency; adr: MoneyByCurrency; revpar: MoneyByCurrency }[];
  ratePlans: { id: string; name: string; bookings: number; roomNights: number; revenue: MoneyByCurrency; adr: MoneyByCurrency }[];
  channels: { source: string; bookings: number; roomNights: number; revenue: MoneyByCurrency; share: number }[];
  lengthOfStay: { bucket: string; bookings: number }[];
  dayOfWeek: { day: string; occupancy: number; roomNights: number }[];
  pos: {
    outlets: { id: string; name: string; type: string; orders: number; revenue: MoneyByCurrency; avgCheck: MoneyByCurrency; discounts: MoneyByCurrency; toRoomFolio: number }[];
    topItems: { name: string; quantity: number; revenue: MoneyByCurrency }[];
    byHour: { hour: number; orders: number; revenueUGX: string }[];
    deskFnb: MoneyByCurrency;
  };
  /** Room money received in the period, dated by when it was paid, and when in the stay it was paid. */
  roomPayments: RoomPaymentsDTO;
  cash: {
    rails: CashRailDTO[];
    totals: { inflow: MoneyByCurrency; refunds: MoneyByCurrency; outflow: MoneyByCurrency; net: MoneyByCurrency; transactions: number; missingRefs: number };
  };
  receivables: {
    asOf: string;
    buckets: { key: string; label: string; count: number; amount: MoneyByCurrency }[];
    debtors: { id: string; code: string; name: string; phone: string | null; status: string; arrival: string; departure: string; currency: string; totalMinor: string; paidMinor: string; balanceMinor: string; daysPastDeparture: number }[];
    total: MoneyByCurrency;
    advanceDeposits: MoneyByCurrency;
    advanceDepositCount: number;
  };
  adjustments: {
    discounts: MoneyByCurrency;
    credits: MoneyByCurrency;
    writeOffs: MoneyByCurrency;
    refunds: MoneyByCurrency;
    cancellationFees: MoneyByCurrency;
    noShowRevenue: MoneyByCurrency;
    posDiscounts: MoneyByCurrency;
    lines: { date: string; reservationId: string; code: string; guest: string; kind: string; description: string; currency: string; amountMinor: string }[];
  };
  onTheBooks: {
    months: { month: string; roomNights: number; roomNightsAvailable: number; occupancy: number; revenue: MoneyByCurrency; bookings: number }[];
    pickup7d: { bookings: number; roomNights: number; revenue: MoneyByCurrency };
  };
  topGuests: { contactId: string; name: string; stays: number; nights: number; revenue: MoneyByCurrency }[];
  staffPerformance: StaffPerformanceSummaryDTO;
  tax: { label: string; ratePercent: number; inclusive: boolean; vat: MoneyByCurrency } | null;
  insights: { tone: 'good' | 'warn' | 'bad' | 'info'; title: string; detail: string }[];
}

/* ───────── Sales ledger: every item sold, one line each (ADR-111) ───────── */

export type SalesDept = 'ROOMS' | 'KITCHEN' | 'BAR' | 'HEALTH_CLUB' | 'CONFERENCE' | 'EXTRAS_TOURS' | 'RETENTION';
export const SALES_DEPTS: { code: SalesDept; label: string }[] = [
  { code: 'ROOMS', label: 'Rooms' },
  { code: 'KITCHEN', label: 'Restaurant & kitchen' },
  { code: 'BAR', label: 'Bar' },
  { code: 'HEALTH_CLUB', label: 'Health club & spa' },
  { code: 'CONFERENCE', label: 'Conferences & events' },
  { code: 'EXTRAS_TOURS', label: 'Extras & tours' },
  { code: 'RETENTION', label: 'Cancellation & no-show fees' },
];
/** How a sale was paid: at the till, on the guest's room bill, in parts, or not recorded. */
export type SalesPay = 'CASH' | 'MOBILE_MONEY' | 'CARD' | 'BANK' | 'ROOM_BILL' | 'SPLIT' | 'UNKNOWN';
export interface SalesRowDTO {
  id: string;
  /** The day it counts on (Kampala): the night slept, the day the bill was paid, or the day it was posted. */
  date: string;
  /** When it was paid or posted; null for room nights. */
  at: string | null;
  /** SOLD counts as revenue. OPEN is ordered but not paid, VOID was cancelled; neither is counted. */
  state: 'SOLD' | 'OPEN' | 'VOID';
  dept: SalesDept;
  category: string;
  item: string;
  /** Groups the same item across bills. */
  itemKey: string;
  quantity: number;
  unitMinor: string;
  /** Before the bill's discount. */
  grossMinor: string;
  /** This line's share of the bill's discount. */
  discountMinor: string;
  netMinor: string;
  /** What the stock used costs at today's average cost; null when the item has no recipe or stock link. */
  costMinor: string | null;
  currency: 'UGX' | 'USD';
  pay: SalesPay;
  /** Bill, booking or quotation number. */
  ref: string;
  href: string | null;
  receipt: string | null;
  /** Table, room or outlet the bill was opened at. */
  place: string | null;
  /** The till's outlet, when it isn't the item's own (food on a bar bill). */
  billedAt: string | null;
  guest: string | null;
  staff: string | null;
}
export interface SalesLedgerDTO {
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  generatedAt: string;
  rows: SalesRowDTO[];
  /** Same items in the period of equal length just before, for what is rising and falling. */
  previous: { itemKey: string; item: string; dept: SalesDept; category: string; currency: 'UGX' | 'USD'; quantity: number; netMinor: string }[];
  /** On a menu and available, but not sold once in the period. */
  unsold: { itemKey: string; item: string; category: string; dept: SalesDept; priceMinor: string; lastSold: string | null }[];
  reconciliation: {
    departments: { dept: SalesDept; ledger: MoneyByCurrency; report: MoneyByCurrency; ok: boolean }[];
    gross: MoneyByCurrency;
    /** Discounts, credits and write-offs on room bills. */
    allowances: MoneyByCurrency;
    net: MoneyByCurrency;
    onRoomBills: MoneyByCurrency;
    /** Accepted event quotations: counted as revenue, paid against their own invoice. */
    onQuotations: MoneyByCurrency;
    till: { pay: SalesPay; amount: MoneyByCurrency }[];
    tillTotal: MoneyByCurrency;
    roomMoney: MoneyByCurrency;
    refunds: MoneyByCurrency;
    /** Till + room money − refunds, worked out from the ledger. */
    expected: MoneyByCurrency;
    /** What Cash & rails reports as collected. */
    collected: MoneyByCurrency;
    checks: { key: string; ok: boolean; title: string; detail: string; refs: string[] }[];
  };
}

export interface BriefInsightsDTO {
  date: string;
  mtd: FinanceKpisDTO;
  mtdLastMonth: FinanceKpisDTO;
  mtdLastYear: FinanceKpisDTO;
  today: {
    collected: MoneyByCurrency;
    refunds: MoneyByCurrency;
    expenses: MoneyByCurrency;
    byRail: { method: string; label: string; amount: MoneyByCurrency; count: number }[];
    bookingsMade: number;
    bookingsValue: MoneyByCurrency;
    cancellations: number;
    roomRevenueTonight: MoneyByCurrency;
    /** Room money received today, by where in the stay it came in. */
    roomPayments: RoomPaymentsDTO;
  };
  onBooksTonight: { rooms: number; total: number; percent: number; inHouse: number; arrivingStill: number };
  forecast30: { date: string; rooms: number; percent: number; revenueUGX: string; arrivals: number; departures: number }[];
  forecast30Totals: { roomNights: number; occupancy: number; revenue: MoneyByCurrency };
  /** Room money received month to date, by where in the stay it came in. */
  roomPaymentsMtd: RoomPaymentsDTO;
  receivables: { total: MoneyByCurrency; overdue: MoneyByCurrency; overdueCount: number; advanceDeposits: MoneyByCurrency };
  attention: { tone: 'bad' | 'warn' | 'info'; title: string; detail: string; href?: string }[];
}


/* ───────── Close the day (night audit) ───────── */

export type DayCheckKey = 'arrivals' | 'departures' | 'openBills' | 'balances' | 'unassigned' | 'rooms' | 'references' | 'rounds';

export interface DayCheckItemDTO {
  id: string;
  label: string;
  detail: string;
  href: string;
  /** Booking id when the item is a stay (for no-show / check-out actions). */
  reservationId?: string;
}

export interface DayCheckDTO {
  key: DayCheckKey;
  /** must: settle or explain before closing; should: worth a look; ok: nothing to do. */
  level: 'must' | 'should' | 'ok';
  title: string;
  hint: string;
  count: number;
  items: DayCheckItemDTO[];
}

export interface DayFiguresDTO {
  roomRevenue: MoneyByCurrency;
  fnbRevenue: MoneyByCurrency;
  otherRevenue: MoneyByCurrency;
  grossRevenue: MoneyByCurrency;
  collected: MoneyByCurrency;
  refunds: MoneyByCurrency;
  expenses: MoneyByCurrency;
  occupancy: number;
  roomNightsSold: number;
  roomNightsAvailable: number;
  adr: MoneyByCurrency;
  revpar: MoneyByCurrency;
  arrivals: number;
  departures: number;
  inHouse: number;
  noShows: number;
  posOrders: number;
  rails: { method: string; label: string; count: number; amount: MoneyByCurrency }[];
}

export interface DayCloseRecordDTO {
  date: string;
  closedAt: string;
  closedByName: string;
  notes: string | null;
  overridden: boolean;
}

export interface DayCloseDTO {
  date: string;
  today: string;
  checks: DayCheckDTO[];
  figures: DayFiguresDTO;
  closed: (DayCloseRecordDTO & { checks: DayCheckDTO[]; figures: DayFiguresDTO }) | null;
  /** Earlier days that were never closed (oldest first), at most a week back. */
  unclosed: string[];
}

export interface DayCloseHistoryDTO {
  days: { date: string; closed: DayCloseRecordDTO | null }[];
}

export const zDayCloseInput = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().trim().max(2000).optional(),
  /** Close even though some “must” checks are still open — needs notes. */
  override: z.boolean().optional(),
});

// ───────── Room features, the room planner, room profiles, guest register (ADR-059) ─────────

/** Offered as you type; any other words work too. Matched against guest tags by the planner. */
export const ROOM_FEATURE_SUGGESTIONS = [
  'Mountain view', 'Garden view', 'Balcony', 'Terrace', 'Bathtub', 'Accessible', 'Ground floor', 'Quiet',
  'Connecting', 'Corner', 'Extra bed fits', 'Cot fits', 'Work desk', 'Near lift', 'Away from lift', 'Non-smoking',
] as const;

export const zAutoAssignInput = z.object({
  date: isoDate,
  /** false = only show the plan */
  apply: z.boolean().default(false),
  /** Only these bookings (default: every arrival of the day without rooms) */
  reservationIds: z.array(z.string().uuid()).max(200).optional(),
  /** When applying: exactly the plan the person saw (room per reservation room) */
  plan: z.array(z.object({ reservationId: z.string().uuid(), reservationRoomId: z.string().uuid(), roomId: z.string().uuid() })).max(400).optional(),
});

export interface AutoAssignItemDTO {
  reservationId: string;
  code: string;
  guestName: string;
  isVip: boolean;
  reservationRoomId: string;
  roomTypeName: string;
  roomId: string;
  number: string;
  floor: number;
  hkStatus: HkStatus;
  /** Why this room: "Inspected", "Stayed here before", "Matches: Quiet", "Same floor as the rest of the party"… */
  reasons: string[];
}

export interface AutoAssignPlanDTO {
  date: string;
  items: AutoAssignItemDTO[];
  skipped: { reservationId: string; code: string; guestName: string; roomTypeName: string; reason: string }[];
  /** Set when applied: bookings given rooms */
  applied?: number;
  /** Set when applied: bookings that could not be (changed meanwhile) */
  failed?: { code: string; reason: string }[];
}

export interface RoomProfileDTO {
  id: string;
  number: string;
  floor: number;
  roomTypeName: string;
  hkStatus: HkStatus;
  isActive: boolean;
  notes: string | null;
  features: string[];
  stats: {
    /** Share of the last 30 nights the room was occupied, 0–100 */
    occupancy30: number;
    nights90: number;
    /** Room revenue from stays in the last 90 days, per currency (minor units) */
    revenue90: { currency: string; minor: string }[];
    avgStayNights: number | null;
    lastCleanedAt: string | null;
  };
  stays: { reservationId: string; code: string; guestName: string; from: string; to: string; status: string }[];
  upcoming: { reservationId: string; code: string; guestName: string; from: string; to: string }[];
  tasks: { id: string; date: string; kind: HkTaskKind; status: HkTaskStatus; assignee: string | null }[];
  workOrders: { id: string; number: string; title: string; status: string; priority: string; createdAt: string }[];
  blocks: { id: string; reason: RoomBlockReason; fromDate: string; toDate: string; note: string | null }[];
}

export interface GuestRegisterRowDTO {
  reservationId: string;
  code: string;
  guestName: string;
  phone: string | null;
  email: string | null;
  nationality: string | null;
  idDocType: string | null;
  idDocLast4: string | null;
  arrival: string;
  departure: string;
  checkedInAt: string | null;
  checkedOutAt: string | null;
  rooms: string[];
  adults: number;
  children: number;
  status: string;
}

/** One person's own performance: GET /v1/admin/me/performance — always the caller, never anyone else. */
export interface MyPerformanceDTO {
  from: string;
  to: string;
  generatedAt: string;
  me: StaffPerformanceRowDTO;
  /** Colleagues who did measurable work in the period (including you) */
  teamSize: number;
  /** Your position among them (1 = first); null when you did nothing measurable */
  rank: { actions: number | null; sales: number | null };
  teamAverage: { actions: number; posOrders: number; posRevenue: MoneyByCurrency };
  daily: { date: string; actions: number; posOrders: number; posRevenueUGX: string; posRevenueUSD: string }[];
  topItems: { name: string; quantity: number; revenue: MoneyByCurrency }[];
  recentBills: { id: string; orderNumber: string; outlet: string; tableOrRoom: string | null; settledAt: string; totalMinor: string; currency: CurrencyCode; items: number }[];
  recentTickets: { id: string; orderNumber: string; outlet: string; seq: number; items: string; startedAt: string; readyAt: string | null; minutes: number | null }[];
  shifts: { date: string; shiftType: string; department: string; start: string | null; end: string | null; status: string }[];
}
