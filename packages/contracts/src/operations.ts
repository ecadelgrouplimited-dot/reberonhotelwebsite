import { z } from 'zod';
import type { CurrencyCode } from './booking.js';
import { zBarcodeList, zPosBarcodeList, type PosBarcodeDTO, type ProductBarcodeDTO } from './barcode.js';

// ───────────────────────── Enums & Constants ─────────────────────────

export const POS_OUTLET_TYPES = ['KITCHEN', 'BAR', 'HEALTH_CLUB', 'CONFERENCE'] as const;
export type PosOutletType = (typeof POS_OUTLET_TYPES)[number];

export const POS_ORDER_STATUSES = ['PENDING', 'PREPARING', 'READY', 'COMPLETED', 'CANCELLED'] as const;
export type PosOrderStatus = (typeof POS_ORDER_STATUSES)[number];

export const POS_PAYMENT_METHODS = ['CASH', 'MOBILE_MONEY', 'CARD', 'ROOM_FOLIO', 'BANK_TRANSFER'] as const;
export type PosPaymentMethod = (typeof POS_PAYMENT_METHODS)[number];

/** One part of a split payment. Two to four parts; they add up to the bill exactly. */
export const zPosSplitPart = z.object({
  method: z.enum(POS_PAYMENT_METHODS),
  amountMinor: z.string().regex(/^\d+$/),
  reference: z.string().trim().max(120).optional(),
});
export const zPosSplit = z.array(zPosSplitPart).min(2, 'A split needs at least two parts').max(4, 'At most four parts');

/** A kitchen/bar ticket (KOT): one round's lines for one station, tracked on its own. */
export interface PosTicketDTO {
  id: string;
  /** 1, 2, 3… on this bill */
  seq: number;
  round: number;
  outletId: string;
  outletName: string;
  status: PosOrderStatus;
  /** The lines on this ticket (ids of the bill's items) */
  itemIds: string[];
  sentByName: string | null;
  startedByName: string | null;
  startedAt: string | null;
  readyByName: string | null;
  readyAt: string | null;
  servedByName: string | null;
  servedAt: string | null;
  createdAt: string;
}

export const zPosTicketStatusInput = z.object({ status: z.enum(['PENDING', 'PREPARING', 'READY', 'COMPLETED']) });
/** Clear old kitchen tickets from the board at once (marked served; the bills are untouched). */
export const zPosTicketsClearInput = z.object({ ids: z.array(z.string().uuid()).min(1).max(500) });

/** A menu item removed from the menu but kept, because past bills name it. */
export interface PosRemovedItemDTO {
  id: string;
  name: string;
  sku: string;
  outletName: string;
  categoryName: string;
  priceMinorUGX: string;
  archivedAt: string;
  /** How many bill lines name it */
  bills: number;
}

export interface PosPaymentPartDTO {
  method: PosPaymentMethod;
  amountMinor: string;
  reference: string | null;
}

export const MEMBERSHIP_TIERS = ['DAILY_PASS', 'MONTHLY', 'ANNUAL', 'RESIDENT_GUEST'] as const;
export type MembershipTier = (typeof MEMBERSHIP_TIERS)[number];

export const HEALTH_CLUB_SERVICES = ['GYM_ONLY', 'STEAM_ONLY', 'SAUNA_ONLY', 'STEAM_SAUNA', 'FULL_COMBO'] as const;
export type HealthClubService = (typeof HEALTH_CLUB_SERVICES)[number];

export const QUOTATION_STATUSES = ['DRAFT', 'SENT', 'ACCEPTED', 'CONVERTED', 'DECLINED', 'EXPIRED'] as const;
export type QuotationStatus = (typeof QUOTATION_STATUSES)[number];

export const EVENT_TYPES = ['WEDDING', 'CONFERENCE', 'MEETING', 'WORKSHOP', 'RETREAT', 'BANQUET', 'GROUP_STAY', 'CUSTOM'] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const INVENTORY_CATEGORIES = ['LINEN_GYM', 'LINEN_ROOM', 'CONSUMABLE', 'BEVERAGE', 'FOOD_KITCHEN', 'FIXED_ASSET'] as const;
export type InventoryCategory = (typeof INVENTORY_CATEGORIES)[number] | (string & {});

export const STOCK_MOVEMENT_TYPES = ['STOCK_IN', 'STOCK_OUT', 'LAUNDRY_SEND', 'LAUNDRY_RETURN', 'DAMAGED_LOST', 'ADJUSTMENT'] as const;
export type StockMovementType = (typeof STOCK_MOVEMENT_TYPES)[number];

export const REQUISITION_STATUSES = ['PENDING', 'MANAGER_APPROVED', 'DIRECTOR_APPROVED', 'PURCHASED', 'RECEIVED', 'DISBURSED', 'REJECTED'] as const;
export type RequisitionStatus = (typeof REQUISITION_STATUSES)[number];

export const DEPARTMENTS = [
  'KITCHEN',
  'BAR',
  'HEALTH_CLUB',
  'HOUSEKEEPING',
  'FRONT_DESK',
  'CONFERENCE',
  'MAINTENANCE',
  'ENERGY_UTILITIES',
  'ADMIN_GENERAL',
] as const;
export type Department = (typeof DEPARTMENTS)[number] | (string & {});

export const EXPENSE_CATEGORIES = [
  'COGS_FOOD',
  'COGS_BEVERAGE',
  'UTILITIES_ELECTRICITY',
  'UTILITIES_DIESEL_FUEL',
  'UTILITIES_WATER_GAS',
  'MAINTENANCE_REPAIRS',
  'HOUSEKEEPING_AMENITIES',
  'STAFF_PAYROLL_WELFARE',
  'MARKETING_COMMISSIONS',
  'ADMIN_GENERAL',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number] | (string & {});

export const EXPENSE_COST_TYPES = ['COGS', 'OPEX'] as const;
export type ExpenseCostType = (typeof EXPENSE_COST_TYPES)[number];

export const EXPENSE_PAYMENT_STATUSES = ['PAID', 'UNPAID'] as const;
export type ExpensePaymentStatus = (typeof EXPENSE_PAYMENT_STATUSES)[number];

export const EXPENSE_PAYMENT_METHODS = [
  'CASH',
  'MOMO_MTN',
  'MOMO_AIRTEL',
  'BANK_TRANSFER',
  'CHEQUE',
  'CARD',
] as const;
export type ExpensePaymentMethod = (typeof EXPENSE_PAYMENT_METHODS)[number];

// ───────────────────────── POS & Outlets ─────────────────────────

export interface PosItemDTO {
  id: string;
  categoryId: string;
  sku: string;
  name: string;
  description: string | null;
  priceMinorUGX: string;
  priceMinorUSD: string | null;
  isAvailable: boolean;
  prepMinutes: number | null;
  inventoryItemId: string | null;
  stockOnHand?: number | null;
  /** Health club package settings (Health Club outlet only): the facilities it opens and how many days it lasts */
  clubService?: HealthClubService | null;
  clubDays?: number | null;
  /** Scan any of these to sell it (its own, and its stock item's) */
  barcodes: PosBarcodeDTO[];
}

export interface PosCategoryDTO {
  id: string;
  outletId: string;
  name: string;
  sortOrder: number;
  items: PosItemDTO[];
}

export interface PosOutletDTO {
  id: string;
  code: string;
  name: string;
  type: PosOutletType;
  description: string | null;
  deviceStation: string | null;
  isActive: boolean;
  categories: PosCategoryDTO[];
}

export interface PosOrderItemDTO {
  id: string;
  itemId: string;
  itemName: string;
  quantity: number;
  unitPriceMinor: string;
  totalMinor: string;
  notes: string | null;
  /** 1 = the first order; 2, 3… = rounds added later */
  round: number;
  addedByName: string | null;
  /** The till/outlet it was rung at (may differ from the bill's outlet) */
  addedAtOutlet: string | null;
}

export interface PosOrderDTO {
  id: string;
  orderNumber: string;
  outletId: string;
  outletName: string;
  outletType: PosOutletType;
  reservationId: string | null;
  folioLineId: string | null;
  documentId: string | null;
  isSettled: boolean;
  tableOrRoom: string | null;
  customerName: string | null;
  customerPhone: string | null;
  status: PosOrderStatus;
  paymentMethod: PosPaymentMethod;
  currency: CurrencyCode;
  subtotalMinor: string;
  discountMinor: string;
  totalMinor: string;
  notes: string | null;
  servedById?: string | null;
  servedByName: string | null;
  tableId: string | null;
  items: PosOrderItemDTO[];
  /** Split bills only: each part and its method (empty when one method paid it all) */
  payments: PosPaymentPartDTO[];
  /** Its kitchen/bar tickets, oldest first */
  tickets: PosTicketDTO[];
  createdAt: string;
  /** When payment was taken; null while the bill is open. */
  settledAt: string | null;
}

export interface PosTableDTO {
  id: string;
  name: string;
  area: string;
  seats: number;
  sortOrder: number;
  isActive: boolean;
  notes: string | null;
  /** The outlet it is served from; null = worked out from its area */
  outletId: string | null;
  /** Open (unpaid, not void) bills currently on this table. */
  openBills: { id: string; orderNumber: string; totalMinor: string; currency: CurrencyCode; createdAt: string; servedByName: string | null }[];
  billsToday: number;
}

/** Someone who can serve a bill: HR staff directory first, plus sign-in users with no HR record. */
export interface PosStaffDTO {
  id: string;
  name: string;
  jobTitle: string | null;
  department: string | null;
  userId: string | null;
  onShiftToday: boolean;
  shiftType: string | null;
}

export const zPosTableInput = z.object({
  name: z.string().trim().min(1).max(60),
  area: z.string().trim().min(1).max(60).default('Dining Room'),
  seats: z.number().int().min(1).max(100).default(4),
  sortOrder: z.number().int().min(0).max(9999).default(10),
  isActive: z.boolean().default(true),
  notes: z.string().trim().max(300).optional().nullable(),
  /** The outlet it is served from (its till lists it first) */
  outletId: z.string().uuid().optional().nullable(),
});
export const zPosTablePatch = zPosTableInput.partial();

export interface PosInHouseGuestDTO {
  reservationId: string;
  code: string;
  status: string;
  guestName: string;
  guestPhone: string | null;
  roomNumber: string | null;
  /** Every room the stay holds now, e.g. "204, 205" */
  rooms: string;
  roomTypeName: string | null;
  /** The room bill's currency and what is owed on it now */
  currency: CurrencyCode;
  balanceMinor: string;
  /** False when the desk has stopped room charges for this stay */
  roomChargesAllowed: boolean;
  /** Bills still open on this stay at any outlet */
  openBills: number;
}

/** Bills not yet paid that belong to a stay — checked before the guest leaves. */
export interface StayOpenBillDTO {
  id: string;
  orderNumber: string;
  outletName: string;
  tableOrRoom: string | null;
  currency: CurrencyCode;
  totalMinor: string;
  items: number;
  servedByName: string | null;
  createdAt: string;
  /** Linked to the stay; false = only its table/room name matches one of the stay's rooms */
  linked: boolean;
}

export const zChargeOpenBillsInput = z.object({
  orderIds: z.array(z.string().uuid()).min(1).max(50),
});

export const zCreatePosOrderInput = z.object({
  outletId: z.string().uuid(),
  reservationId: z.string().uuid().optional().nullable(),
  tableOrRoom: z.string().trim().max(60).optional(),
  tableId: z.string().uuid().optional().nullable(),
  customerName: z.string().trim().max(120).optional(),
  customerPhone: z.string().trim().max(40).optional(),
  /** Ignored: a bill is served by whoever is signed in (ADR-062). Older screens still send it. */
  servedByName: z.string().trim().max(120).optional(),
  paymentMethod: z.enum(POS_PAYMENT_METHODS).default('CASH'),
  currency: z.enum(['UGX', 'USD']).default('UGX'),
  discountMinor: z.string().regex(/^\d+$/).default('0'),
  notes: z.string().trim().max(500).optional(),
  status: z.enum(POS_ORDER_STATUSES).optional(),
  settleNow: z.boolean().default(false),
  /** Pay now, split across methods (instead of paymentMethod alone) */
  split: zPosSplit.optional(),
  items: z.array(
    z.object({
      itemId: z.string().uuid(),
      quantity: z.number().int().min(1).max(500),
      notes: z.string().trim().max(200).optional(),
    }),
  ).min(1),
});

export const zAppendPosOrderItemsInput = z.object({
  notes: z.string().trim().max(500).optional(),
  /** The till/outlet the round is rung at (defaults to the bill's own) */
  outletId: z.string().uuid().optional(),
  items: z.array(
    z.object({
      itemId: z.string().uuid(),
      quantity: z.number().int().min(1).max(500),
      notes: z.string().trim().max(200).optional(),
    }),
  ).min(1),
});

export const zUpdatePosOrderInput = z.object({
  tableOrRoom: z.string().trim().max(60).optional().nullable(),
  tableId: z.string().uuid().optional().nullable(),
  customerName: z.string().trim().max(120).optional().nullable(),
  customerPhone: z.string().trim().max(40).optional().nullable(),
  discountMinor: z.string().regex(/^\d+$/).optional(),
  notes: z.string().trim().max(500).optional().nullable(),
  /** The room guest this bill belongs to (null: none) — so it shows at their check-out */
  reservationId: z.string().uuid().optional().nullable(),
  /** Ignored: editing a bill never changes who served it — that is a handover (ADR-062) */
  servedById: z.string().uuid().optional().nullable(),
  /** Ignored, as servedById */
  servedByName: z.string().trim().max(120).optional(),
  items: z
    .array(
      z.object({
        itemId: z.string().uuid(),
        quantity: z.number().int().min(1).max(500),
        notes: z.string().trim().max(200).optional().nullable(),
      }),
    )
    .min(1)
    .optional(),
});

export const zSettlePosOrderInput = z.object({
  paymentMethod: z.enum(POS_PAYMENT_METHODS),
  reservationId: z.string().uuid().optional().nullable(),
  discountMinor: z.string().regex(/^\d+$/).optional(),
  customerName: z.string().trim().max(120).optional(),
  customerPhone: z.string().trim().max(40).optional(),
  paymentReference: z.string().trim().max(120).optional(),
  amountTenderedMinor: z.string().regex(/^\d+$/).optional(),
  /** Paid in parts: e.g. some cash, the rest by Mobile Money */
  split: zPosSplit.optional(),
});

/**
 * Hand open bills to the next shift (ADR-062). Your own open bills, to a colleague who can use the
 * POS (their House account: toStaffId is a user id). A manager (pos:manage) may move anyone's.
 * The receiving name comes from their account, never from the screen.
 */
export const zHandoverPosShiftInput = z.object({
  /** Manager only: whose bills; default the person handing over */
  fromStaffId: z.string().uuid().optional(),
  toStaffId: z.string().uuid({ message: 'Choose who takes over' }),
  /** Ignored (older screens send it); the name is the receiving account's */
  toStaffName: z.string().trim().max(120).optional(),
  /** Ignored (older screens send it) */
  fromServedByName: z.string().trim().max(120).optional(),
  orderIds: z.array(z.string().uuid()).max(500).optional(),
  notes: z.string().trim().max(300).optional(),
});

export const zUpdatePosOrderStatusInput = z.object({
  status: z.enum(POS_ORDER_STATUSES),
});

export const zCreatePosCategoryInput = z.object({
  outletId: z.string().uuid(),
  name: z.string().trim().min(2).max(80),
  sortOrder: z.number().int().min(0).max(999).default(10),
});

export const zCreatePosItemInput = z.object({
  categoryId: z.string().uuid(),
  sku: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(140),
  description: z.string().trim().max(300).optional().nullable(),
  priceMinorUGX: z.string().regex(/^\d+$/),
  priceMinorUSD: z.string().regex(/^\d+$/).optional().nullable(),
  prepMinutes: z.number().int().min(0).max(240).optional().nullable(),
  inventoryItemId: z.string().uuid().optional().nullable(),
  isAvailable: z.boolean().default(true),
  clubService: z.enum(HEALTH_CLUB_SERVICES).optional().nullable(),
  clubDays: z.number().int().min(1).max(3650).optional().nullable(),
  /** The item's own barcodes (a stock item's barcodes come with the stock link) */
  barcodes: zPosBarcodeList.optional(),
});

export const zTogglePosItemInput = z.object({
  isAvailable: z.boolean().optional(),
  name: z.string().trim().min(2).max(140).optional(),
  sku: z.string().trim().min(2).max(40).optional(),
  categoryId: z.string().uuid().optional(),
  description: z.string().trim().max(300).optional().nullable(),
  priceMinorUGX: z.string().regex(/^\d+$/).optional(),
  priceMinorUSD: z.string().regex(/^\d+$/).optional().nullable(),
  prepMinutes: z.number().int().min(0).max(240).optional().nullable(),
  inventoryItemId: z.string().uuid().optional().nullable(),
  clubService: z.enum(HEALTH_CLUB_SERVICES).optional().nullable(),
  clubDays: z.number().int().min(1).max(3650).optional().nullable(),
  /** Replaces the item's own barcodes when given */
  barcodes: zPosBarcodeList.optional(),
});

// ───────────────────────── Health Club & Spa ─────────────────────────

export interface HealthClubMembershipDTO {
  id: string;
  membershipNo: string;
  memberName: string;
  memberPhone: string;
  memberEmail: string | null;
  tier: MembershipTier;
  service: HealthClubService;
  packageId: string | null;
  packageName: string | null;
  /** Sold at the POS (the bill's receipt is the member's receipt) */
  fromPos: boolean;
  currency: CurrencyCode;
  amountMinor: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
  /** Switched off by staff (as opposed to simply past its end date) */
  paused: boolean;
  documentId: string | null;
  notes: string | null;
  visitsCount: number;
  /** Paid periods: 1 for a new member, +1 per renewal (the number never changes) */
  termsCount: number;
  createdAt: string;
}

/** One paid period of a membership: joining or a renewal. */
export interface HealthClubTermDTO {
  id: string;
  kind: 'JOIN' | 'RENEW';
  packageName: string | null;
  service: HealthClubService;
  startDate: string;
  endDate: string;
  currency: CurrencyCode;
  amountMinor: string;
  paymentMethod: string | null;
  documentId: string | null;
  fromPos: boolean;
  createdByName: string | null;
  createdAt: string;
}

export type MemberCheckStatus = 'VALID' | 'ENDS_SOON' | 'NOT_STARTED' | 'EXPIRED' | 'PAUSED';

/** What the health club desk sees when a member card is scanned or typed. */
export interface MemberCheckDTO {
  status: MemberCheckStatus;
  /** Whole days left including today (0 when ended) */
  daysLeft: number;
  member: HealthClubMembershipDTO;
  terms: HealthClubTermDTO[];
  recentVisits: { id: string; service: HealthClubService; checkedInAt: string; checkedOutAt: string | null; lockerNumber: string | null }[];
  /** The visit still open (they are inside now) */
  insideSince: string | null;
}

export interface HealthClubAccessLogDTO {
  id: string;
  membershipId: string | null;
  membershipNo: string | null;
  reservationId: string | null;
  guestName: string;
  guestPhone: string | null;
  service: HealthClubService;
  tier: MembershipTier;
  packageName: string | null;
  currency: CurrencyCode;
  amountPaidMinor: string;
  paymentMethod: string | null;
  documentId: string | null;
  gymTowelsIssued: number;
  gymTowelsReturned: number;
  sandalsIssued: boolean;
  showerCapIssued: boolean;
  ropeIssued: boolean;
  lockerNumber: string | null;
  attendantName: string | null;
  checkedInAt: string;
  checkedOutAt: string | null;
}

/** A pass or membership the club sells. Same row as the POS menu item, so a price changed in either place is changed in both. */
export interface HealthClubPackageDTO {
  id: string;
  categoryId: string;
  categoryName: string;
  sku: string;
  name: string;
  description: string | null;
  service: HealthClubService;
  days: number;
  tier: MembershipTier;
  priceMinorUGX: string;
  priceMinorUSD: string | null;
  isAvailable: boolean;
  /** Members enrolled on it / visits paid for with it, so the owner knows what is safe to remove */
  members: number;
  activeMembers: number;
}

export interface HealthClubDashboardDTO {
  packages: HealthClubPackageDTO[];
  memberships: HealthClubMembershipDTO[];
  accessLogs: HealthClubAccessLogDTO[];
  stats: {
    activeMembers: number;
    todayVisits: number;
    currentlyInside: number;
    towelsOutNow: number;
    todayRevenueUGX: string;
  };
}

export const zHealthClubPackageInput = z.object({
  name: z.string().trim().min(2).max(140),
  description: z.string().trim().max(300).optional().nullable(),
  service: z.enum(HEALTH_CLUB_SERVICES),
  days: z.number().int().min(1).max(3650),
  priceMinorUGX: z.string().regex(/^\d+$/),
  priceMinorUSD: z.string().regex(/^\d+$/).optional().nullable(),
  isAvailable: z.boolean().default(true),
});
export const zUpdateHealthClubPackageInput = zHealthClubPackageInput.partial();

const zPayMethod = z.enum(['CASH', 'MOBILE_MONEY', 'CARD', 'BANK_TRANSFER']);

/** Enrol (or renew) a member on a package: the price, length and facilities come from the package, not from the screen. */
export const zCreateMembershipInput = z.object({
  memberName: z.string().trim().min(2).max(120),
  memberPhone: z.string().trim().min(7).max(40),
  memberEmail: z.string().email().optional().or(z.literal('')),
  packageId: z.string().uuid(),
  currency: z.enum(['UGX', 'USD']).default('UGX'),
  /** Taken off the package price, in minor units */
  discountMinor: z.string().regex(/^\d+$/).default('0'),
  /** YYYY-MM-DD; today when left out. A renewal starts when the old membership ends. */
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  paymentMethod: zPayMethod.default('CASH'),
  notes: z.string().trim().max(400).optional(),
});

/** Renew a member: same number, a new paid period added after the current one (or from today when it has ended). */
export const zRenewMembershipInput = z.object({
  packageId: z.string().uuid(),
  currency: z.enum(['UGX', 'USD']).default('UGX'),
  discountMinor: z.string().regex(/^\d+$/).default('0'),
  /** YYYY-MM-DD; by default the day after the current period ends, or today when it has ended */
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  paymentMethod: zPayMethod.default('CASH'),
  notes: z.string().trim().max(400).optional(),
});

export const zUpdateMembershipInput = z.object({
  memberName: z.string().trim().min(2).max(120).optional(),
  memberPhone: z.string().trim().min(7).max(40).optional(),
  memberEmail: z.string().email().optional().nullable().or(z.literal('')),
  notes: z.string().trim().max(400).optional().nullable(),
  /** Pause or resume a membership */
  isActive: z.boolean().optional(),
  /** YYYY-MM-DD: move the dates (extend, correct or end early) */
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const zCheckInHealthClubInput = z.object({
  membershipId: z.string().uuid().optional().nullable(),
  reservationId: z.string().uuid().optional().nullable(),
  /** A day pass the guest is buying (price from the package); left out for members and room guests */
  packageId: z.string().uuid().optional().nullable(),
  /** Left out for a day pass: the receipt then carries a unique tag (DP-DDMMYY-001) instead of a name */
  guestName: z.string().trim().min(2).max(120).optional(),
  guestPhone: z.string().trim().max(40).optional(),
  service: z.enum(HEALTH_CLUB_SERVICES),
  tier: z.enum(MEMBERSHIP_TIERS).default('DAILY_PASS'),
  currency: z.enum(['UGX', 'USD']).default('UGX'),
  amountPaidMinor: z.string().regex(/^\d+$/).default('0'),
  discountMinor: z.string().regex(/^\d+$/).default('0'),
  /** ROOM_FOLIO: a room guest's day pass goes on their room bill (reservationId needed) */
  paymentMethod: z.enum(['CASH', 'MOBILE_MONEY', 'CARD', 'ROOM_FOLIO', 'MEMBER_PASS']).default('CASH'),
  gymTowelsIssued: z.number().int().min(0).max(10).default(1),
  sandalsIssued: z.boolean().default(false),
  showerCapIssued: z.boolean().default(false),
  ropeIssued: z.boolean().default(false),
  lockerNumber: z.string().trim().max(20).optional(),
});

export const zCheckOutHealthClubInput = z.object({
  gymTowelsReturned: z.number().int().min(0).max(10),
});

// ───────────────────────── Quotations & Events ─────────────────────────

export interface QuotationLineDTO {
  id: string;
  category: string;
  description: string;
  quantity: number;
  unit: string;
  unitPriceMinor: string;
  totalMinor: string;
}

export interface QuotationDTO {
  id: string;
  number: string;
  clientName: string;
  clientOrganization: string | null;
  clientPhone: string;
  clientEmail: string | null;
  eventType: EventType;
  eventTitle: string;
  eventDate: string | null;
  endDate: string | null;
  attendees: number | null;
  hallSetup: string | null;
  validUntil: string;
  currency: CurrencyCode;
  subtotalMinor: string;
  discountMinor: string;
  taxMinor: string;
  totalMinor: string;
  status: QuotationStatus;
  notes: string | null;
  terms: string | null;
  convertedInvoiceId: string | null;
  createdByName: string | null;
  checkCode: string;
  lines: QuotationLineDTO[];
  createdAt: string;
}

export const zCreateQuotationInput = z.object({
  clientName: z.string().trim().min(2).max(120),
  clientOrganization: z.string().trim().max(120).optional(),
  clientPhone: z.string().trim().min(7).max(40),
  clientEmail: z.string().email().optional().or(z.literal('')),
  eventType: z.enum(EVENT_TYPES).default('CONFERENCE'),
  eventTitle: z.string().trim().min(3).max(180),
  eventDate: z.string().optional(),
  endDate: z.string().optional(),
  attendees: z.number().int().min(1).max(2000).optional(),
  hallSetup: z.string().trim().max(80).optional(),
  validDays: z.number().int().min(1).max(90).default(14),
  currency: z.enum(['UGX', 'USD']).default('UGX'),
  discountMinor: z.string().regex(/^\d+$/).default('0'),
  notes: z.string().trim().max(1000).optional(),
  terms: z.string().trim().max(1000).optional(),
  lines: z.array(
    z.object({
      category: z.string().trim().min(1).max(60).default('GENERAL'),
      description: z.string().trim().min(2).max(240),
      quantity: z.number().int().min(1).max(5000),
      unit: z.string().trim().max(30).default('PAX'),
      unitPriceMinor: z.string().regex(/^\d+$/),
    }),
  ).min(1),
});

export const zUpdateQuotationStatusInput = z.object({
  status: z.enum(QUOTATION_STATUSES),
});

export const zConvertQuotationToInvoiceInput = z.object({
  recordPaymentNow: z.boolean().default(false),
  paymentMethod: z.enum(['CASH', 'MOBILE_MONEY', 'CARD', 'BANK_TRANSFER']).optional(),
  paymentReference: z.string().trim().max(80).optional(),
});

// ───────────────────────── Inventory, Segregated Linen & Assets ─────────────────────────

export interface InventoryItemDTO {
  id: string;
  sku: string;
  name: string;
  category: InventoryCategory;
  department: Department;
  unit: string;
  onHand: number;
  inUseOrLaundry: number;
  parLevel: number;
  unitCostMinor: string;
  /** Weighted average purchase cost per stock unit */
  avgCostMinor: string;
  currency: string;
  lastPurchaseMinor: string | null;
  lastPurchasedAt: string | null;
  packUnit: string | null;
  packSize: number | null;
  supplierId: string | null;
  supplierName: string | null;
  location: string | null;
  condition: string;
  isLowStock: boolean;
  updatedAt: string;
  barcodes: ProductBarcodeDTO[];
}

export interface StockMovementDTO {
  id: string;
  itemId: string;
  itemName: string;
  itemSku: string;
  category: InventoryCategory;
  type: StockMovementType;
  quantity: number;
  balanceAfter: number;
  department: string | null;
  reference: string | null;
  notes: string | null;
  recordedByName: string | null;
  createdAt: string;
}

export interface InventoryDashboardDTO {
  items: InventoryItemDTO[];
  movements: StockMovementDTO[];
  summary: {
    gymTowelsClean: number;
    gymTowelsInUseOrLaundry: number;
    roomTowelsClean: number;
    roomTowelsInUseOrLaundry: number;
    lowStockCount: number;
    totalFixedAssets: number;
    totalInventoryValueMinor?: string;
    totalActiveSkus?: number;
  };
}

export const zRecordStockMovementInput = z.object({
  itemId: z.string().uuid(),
  type: z.enum(STOCK_MOVEMENT_TYPES),
  quantity: z.number().int().min(1).max(10000),
  department: z.string().trim().max(60).optional(),
  reference: z.string().trim().max(80).optional(),
  notes: z.string().trim().max(300).optional(),
});

/**
 * A readable stock code from the item's name: "Luxury Velvet Bathrobe" → LUXURY-VELVET-BATHROBE,
 * "Four Cousins Dry Red 750ml" → FOUR-COUSINS-DRY-RED-750ML. Letters and digits only, filler words
 * dropped, at most 28 characters (never cut mid-word). Used by the form (preview) and the server.
 */
export function skuFromName(name: string): string {
  const FILLER = new Set(['THE', 'OF', 'AND', 'WITH', 'FOR', 'A', 'AN']);
  const words = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/&/g, ' ')
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);
  const kept = words.filter((w) => !FILLER.has(w));
  const use = kept.length ? kept : words;
  let out = '';
  for (const w of use) {
    const next = out ? `${out}-${w}` : w;
    if (next.length > 28) {
      if (!out) out = w.slice(0, 28);
      break;
    }
    out = next;
  }
  return out;
}

export const zCreateInventoryItemInput = z.object({
  /** The device may number a new item itself (offline adds); the server then keeps that id. */
  id: z.string().uuid().optional(),
  /** Left out, the server makes it from the name (see skuFromName) and keeps it unique. */
  sku: z.string().trim().min(2).max(40).optional(),
  name: z.string().trim().min(2).max(140),
  category: z.string().trim().min(2).max(60),
  department: z.string().trim().min(2).max(60),
  unit: z.string().trim().max(24).default('PIECE'),
  onHand: z.number().int().min(0).default(0),
  parLevel: z.number().int().min(0).default(10),
  unitCostMinor: z.string().regex(/^\d+$/).default('0'),
  location: z.string().trim().max(80).optional(),
  barcodes: zBarcodeList.optional(),
  /** Bought in packs: packSize stock units per packUnit (1 BAG = 100 KG) */
  packUnit: z.string().trim().max(24).optional().nullable(),
  packSize: z.number().int().min(1).max(100_000).optional().nullable(),
  supplierId: z.string().uuid().optional().nullable(),
});

export const zUpdateInventoryItemInput = z.object({
  name: z.string().trim().min(2).max(140).optional(),
  category: z.string().trim().min(2).max(60).optional(),
  department: z.string().trim().min(2).max(60).optional(),
  unit: z.string().trim().max(24).optional(),
  parLevel: z.number().int().min(0).optional(),
  unitCostMinor: z.string().regex(/^\d+$/).optional(),
  packUnit: z.string().trim().max(24).optional().nullable(),
  packSize: z.number().int().min(1).max(100_000).optional().nullable(),
  supplierId: z.string().uuid().optional().nullable(),
  location: z.string().trim().max(80).optional().nullable(),
  condition: z.string().trim().max(40).optional(),
  /** Replaces the item's barcodes when given */
  barcodes: zBarcodeList.optional(),
});

export const zAdjustStockCountInput = z.object({
  actualCount: z.number().int().min(0),
  notes: z.string().trim().max(300).optional(),
});

// ───────────────────────── Requisitions & Internal Communications ─────────────────────────

export interface RequisitionItemDTO {
  id: string;
  inventoryItemId: string | null;
  itemName: string;
  unit: string;
  quantityRequested: number;
  quantityApproved: number | null;
  estimatedUnitMinor: string;
  totalEstimatedMinor: string;
  actualUnitMinor?: string | null;
  actualTotalMinor?: string | null;
  quantityReceived?: number | null;
}

export interface RequisitionDTO {
  id: string;
  number: string;
  department: Department;
  title: string;
  priority: string;
  status: RequisitionStatus;
  currency: CurrencyCode;
  totalEstimatedMinor: string;
  notes: string | null;
  rejectionReason: string | null;
  requestedById?: string | null;
  requestedByName: string;
  managerApprovedBy: string | null;
  managerApprovedAt: string | null;
  directorApprovedBy: string | null;
  directorApprovedAt: string | null;
  disbursedBy: string | null;
  disbursedAt: string | null;
  /** Bought: who recorded the actual prices, and the total actually paid */
  purchasedBy: string | null;
  purchasedAt: string | null;
  receivedBy: string | null;
  receivedAt: string | null;
  totalActualMinor: string | null;
  supplierId: string | null;
  supplierName: string | null;
  receiptMediaId: string | null;
  expenseId: string | null;
  items: RequisitionItemDTO[];
  createdAt: string;
}

export const zCreateRequisitionInput = z.object({
  department: z.string().trim().min(2).max(60),
  title: z.string().trim().min(3).max(160),
  priority: z.enum(['LOW', 'NORMAL', 'URGENT']).default('NORMAL'),
  notes: z.string().trim().max(500).optional(),
  items: z.array(
    z.object({
      inventoryItemId: z.string().uuid().optional().nullable(),
      itemName: z.string().trim().min(2).max(140),
      unit: z.string().trim().max(24).default('PIECE'),
      quantityRequested: z.number().int().min(1).max(10000),
      estimatedUnitMinor: z.string().regex(/^\d+$/).default('0'),
    }),
  ).min(1),
});

export const zReviewRequisitionInput = z.object({
  action: z.enum(['MANAGER_APPROVE', 'DIRECTOR_APPROVE', 'DISBURSE', 'REJECT', 'CANCEL']),
  rejectionReason: z.string().trim().max(300).optional(),
  approvedQuantities: z.record(z.string(), z.number().int().min(0)).optional(),
});

export interface StaffAnnouncementDTO {
  id: string;
  authorId?: string | null;
  department: Department | null;
  title: string;
  body: string;
  priority: string;
  authorName: string;
  authorRole: string | null;
  isPinned: boolean;
  createdAt: string;
}

export const zCreateAnnouncementInput = z.object({
  department: z.enum(DEPARTMENTS).optional().nullable(),
  title: z.string().trim().min(3).max(160),
  body: z.string().trim().min(3).max(2000),
  priority: z.enum(['NORMAL', 'IMPORTANT', 'HANDOVER']).default('NORMAL'),
  isPinned: z.boolean().default(false),
});

export interface TerminalDeviceDTO {
  id: string;
  code: string;
  name: string;
  department: Department;
  kind: string;
  paperSize: string;
  ipOrPort: string | null;
  status: string;
  lastSeenAt: string;
}

// ───────────────────────── Expenses, Categories & Suppliers ─────────────────────────

export interface ExpenseDTO {
  id: string;
  number: string;
  date: string;
  department: Department;
  departmentName?: string | null;
  category: ExpenseCategory;
  categoryName?: string | null;
  costType?: ExpenseCostType;
  title: string;
  description: string | null;
  vendor: string | null;
  supplierId: string | null;
  supplierName?: string | null;
  amountMinor: string;
  currency: CurrencyCode;
  paymentMethod: ExpensePaymentMethod;
  paymentStatus: ExpensePaymentStatus;
  dueDate: string | null;
  paidAt: string | null;
  referenceNumber: string | null;
  receiptUrl: string | null;
  recordedByName: string;
  status: string;
  createdAt: string;
}

export const zCreateExpenseInput = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}/).optional(),
  department: z.string().trim().min(2).max(60),
  category: z.string().trim().min(2).max(60),
  title: z.string().trim().min(2).max(180),
  description: z.string().trim().max(1000).optional().nullable(),
  vendor: z.string().trim().max(120).optional().nullable(),
  supplierId: z.string().uuid().optional().nullable(),
  amountMinor: z.string().regex(/^\d+$/),
  currency: z.enum(['UGX', 'USD']).default('UGX'),
  paymentMethod: z.enum(EXPENSE_PAYMENT_METHODS).default('CASH'),
  paymentStatus: z.enum(EXPENSE_PAYMENT_STATUSES).default('PAID'),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/).optional().nullable(),
  referenceNumber: z.string().trim().max(80).optional().nullable(),
  receiptUrl: z.string().url().optional().nullable().or(z.literal('')),
});

export const zUpdateExpenseInput = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}/).optional(),
  department: z.string().trim().min(2).max(60).optional(),
  category: z.string().trim().min(2).max(60).optional(),
  title: z.string().trim().min(2).max(180).optional(),
  description: z.string().trim().max(1000).optional().nullable(),
  vendor: z.string().trim().max(120).optional().nullable(),
  supplierId: z.string().uuid().optional().nullable(),
  amountMinor: z.string().regex(/^\d+$/).optional(),
  currency: z.enum(['UGX', 'USD']).optional(),
  paymentMethod: z.enum(EXPENSE_PAYMENT_METHODS).optional(),
  paymentStatus: z.enum(EXPENSE_PAYMENT_STATUSES).optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/).optional().nullable(),
  referenceNumber: z.string().trim().max(80).optional().nullable(),
  receiptUrl: z.string().url().optional().nullable().or(z.literal('')),
});

export interface ExpenseCategoryItemDTO {
  id: string;
  code: string;
  name: string;
  slug: string | null;
  costType: ExpenseCostType;
  defaultDepartment: string | null;
  departmentName: string | null;
  description: string | null;
  monthlyBudgetMinor: string;
  currency: CurrencyCode;
  isActive: boolean;
  sortOrder: number;
  isSeed: boolean;
  expenseCount: number;
  monthSpendUGX: string;
  monthSpendUSD: string;
  totalSpendUGX: string;
  totalSpendUSD: string;
  createdAt: string;
  updatedAt: string;
}

export const zCreateExpenseCategoryInput = z.object({
  code: z.string().trim().min(2).max(50).regex(/^[A-Za-z0-9_-]+$/, 'Code can only contain letters, numbers, hyphens, and underscores'),
  name: z.string().trim().min(2).max(120),
  costType: z.enum(EXPENSE_COST_TYPES).default('OPEX'),
  defaultDepartment: z.string().trim().max(60).optional().nullable(),
  description: z.string().trim().max(500).optional().nullable(),
  monthlyBudgetMinor: z.string().regex(/^\d+$/).default('0'),
  currency: z.enum(['UGX', 'USD']).default('UGX'),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
});

export const zUpdateExpenseCategoryInput = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  costType: z.enum(EXPENSE_COST_TYPES).optional(),
  defaultDepartment: z.string().trim().max(60).optional().nullable(),
  description: z.string().trim().max(500).optional().nullable(),
  monthlyBudgetMinor: z.string().regex(/^\d+$/).optional(),
  currency: z.enum(['UGX', 'USD']).optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});

export interface SupplierDTO {
  id: string;
  code: string;
  name: string;
  categoryCode: string | null;
  categoryName: string | null;
  department: string | null;
  departmentName: string | null;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  tin: string | null;
  address: string | null;
  paymentDetails: string | null;
  notes: string | null;
  isActive: boolean;
  isSeed: boolean;
  expenseCount: number;
  totalSpendUGX: string;
  totalSpendUSD: string;
  unpaidUGX: string;
  unpaidUSD: string;
  lastExpenseDate: string | null;
  createdAt: string;
  updatedAt: string;
}

export const zCreateSupplierInput = z.object({
  code: z.string().trim().max(40).optional(),
  name: z.string().trim().min(2).max(140),
  categoryCode: z.string().trim().max(60).optional().nullable(),
  department: z.string().trim().max(60).optional().nullable(),
  contactPerson: z.string().trim().max(120).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  email: z.string().email().optional().nullable().or(z.literal('')),
  tin: z.string().trim().max(40).optional().nullable(),
  address: z.string().trim().max(240).optional().nullable(),
  paymentDetails: z.string().trim().max(240).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  isActive: z.boolean().default(true),
});

export const zUpdateSupplierInput = z.object({
  name: z.string().trim().min(2).max(140).optional(),
  categoryCode: z.string().trim().max(60).optional().nullable(),
  department: z.string().trim().max(60).optional().nullable(),
  contactPerson: z.string().trim().max(120).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  email: z.string().email().optional().nullable().or(z.literal('')),
  tin: z.string().trim().max(40).optional().nullable(),
  address: z.string().trim().max(240).optional().nullable(),
  paymentDetails: z.string().trim().max(240).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  isActive: z.boolean().optional(),
});

// ───────────────────────── Hotel Departments ─────────────────────────

export interface HotelDepartmentDTO {
  id: string;
  code: string;
  name: string;
  slug: string | null;
  description: string | null;
  location: string | null;
  headName: string | null;
  headStaffId: string | null;
  headUserId: string | null;
  monthlyBudgetMinor: string;
  currency: CurrencyCode;
  isActive: boolean;
  sortOrder: number;
  isSeed: boolean;
  staffCount?: number;
  inventoryCount?: number;
  openRequisitionsCount?: number;
  createdAt: string;
  updatedAt: string;
}

export const zCreateDepartmentInput = z.object({
  code: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9_-]+$/, 'Code can only contain letters, numbers, hyphens, and underscores'),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional().nullable(),
  location: z.string().trim().max(120).optional().nullable(),
  headName: z.string().trim().max(120).optional().nullable(),
  headStaffId: z.string().uuid().optional().nullable(),
  headUserId: z.string().uuid().optional().nullable(),
  monthlyBudgetMinor: z.string().regex(/^\d+$/).default('0'),
  currency: z.enum(['UGX', 'USD']).default('UGX'),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
});

export const zUpdateDepartmentInput = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(500).optional().nullable(),
  location: z.string().trim().max(120).optional().nullable(),
  headName: z.string().trim().max(120).optional().nullable(),
  headStaffId: z.string().uuid().optional().nullable(),
  headUserId: z.string().uuid().optional().nullable(),
  monthlyBudgetMinor: z.string().regex(/^\d+$/).optional(),
  currency: z.enum(['UGX', 'USD']).optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});

// ───────────────────────── Units & store locations (ADR-080) ─────────────────────────

export interface InventoryUnitDTO {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  sortOrder: number;
  isSeed: boolean;
  itemCount: number;
}
export interface StoreLocationDTO {
  id: string;
  name: string;
  notes: string | null;
  departmentCode: string | null;
  isActive: boolean;
  sortOrder: number;
  isSeed: boolean;
  itemCount: number;
}

/** UNIT codes are what items store: upper-case, no spaces. */
export function unitCodeFrom(text: string): string {
  return text.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24);
}

export const zCreateUnitInput = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(60),
  code: z.string().trim().min(1).max(24).optional(),
  sortOrder: z.number().int().optional(),
});
export const zUpdateUnitInput = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});
export const zCreateLocationInput = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(80),
  notes: z.string().trim().max(300).optional().nullable(),
  departmentCode: z.string().trim().max(60).optional().nullable(),
  sortOrder: z.number().int().optional(),
});
export const zUpdateLocationInput = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  notes: z.string().trim().max(300).optional().nullable(),
  departmentCode: z.string().trim().max(60).optional().nullable(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});

// ───────────────────────── Inventory Categories ─────────────────────────

export interface ItemCategoryDTO {
  id: string;
  code: string;
  name: string;
  slug: string | null;
  description: string | null;
  defaultUnit: string;
  defaultParLevel: number;
  departmentCode: string | null;
  departmentName?: string | null;
  tone: string;
  isActive: boolean;
  sortOrder: number;
  isSeed: boolean;
  itemCount?: number;
  totalValueMinor?: string;
  createdAt: string;
  updatedAt: string;
}

export const zCreateCategoryInput = z.object({
  id: z.string().uuid().optional(),
  code: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9_-]+$/, 'Code can only contain letters, numbers, hyphens, and underscores'),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional().nullable(),
  defaultUnit: z.string().trim().max(24).default('PIECE'),
  defaultParLevel: z.number().int().min(0).default(10),
  departmentCode: z.string().trim().max(60).optional().nullable(),
  tone: z.string().trim().max(30).default('neutral'),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
});

export const zUpdateCategoryInput = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(500).optional().nullable(),
  defaultUnit: z.string().trim().max(24).optional(),
  defaultParLevel: z.number().int().min(0).optional(),
  departmentCode: z.string().trim().max(60).optional().nullable(),
  tone: z.string().trim().max(30).optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});

