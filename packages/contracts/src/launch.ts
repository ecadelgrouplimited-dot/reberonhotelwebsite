import { z } from 'zod';

/**
 * Launch: start the money side fresh (ADR-065). The owner picks which kinds of money records to
 * delete — test receipts, invoices, payments, expenses, day closings — and up to when. Never the
 * rooms, bookings, guests, stock, menu or website; the audit trail is never touched.
 */

export const LAUNCH_PARTS = [
  'bookings', 'payments', 'receipts', 'quotations', 'pos', 'healthclub', 'expenses', 'requisitions', 'stock', 'payroll', 'shifts', 'housekeeping', 'maintenance', 'blocks', 'dayclose',
] as const;
export type LaunchPart = (typeof LAUNCH_PARTS)[number];

/** Where a part sits on the Launch screen. */
export const LAUNCH_GROUPS = ['Stays & guests', 'Sales', 'Money out', 'Stock', 'Team', 'Rooms & upkeep', 'Day closings'] as const;
export type LaunchGroup = (typeof LAUNCH_GROUPS)[number];

export interface LaunchPartInfo {
  group: LaunchGroup;
  label: string;
  /** The figures these records feed, so the owner sees why they matter */
  affects: string[];
  /** What "kept" means for this part, when some of its records always stay */
  keptNote?: string;
  /** What it is */
  what: string;
  /** What changes elsewhere because of it */
  effect: string;
  /** Off until the owner turns it on */
  optional?: boolean;
}

export const LAUNCH_PART_INFO: Record<LaunchPart, LaunchPartInfo> = {
  bookings: {
    group: 'Stays & guests',
    affects: ['Occupancy, ADR and RevPAR', 'Room revenue', 'Owed to the hotel', 'Arrivals and the rack', 'Guest reviews'],
    label: 'Bookings (stays)',
    what: 'Reservations with their rooms, extras, guest requests, charges and the payments made on them. The guests themselves (contacts) stay.',
    effect: 'The rooms free up and the rack, arrivals and occupancy empty. Their payments go with them. Receipts and invoices stay (no longer linked to a stay) unless you also clear those.',
  },
  receipts: {
    group: 'Sales',
    affects: ['Receipt and invoice numbers', 'Verify-by-number'],
    label: 'Receipts, invoices & refund notes',
    what: 'Every numbered document given to a guest or client (RCT, INV, RFD).',
    effect: 'Their copies and the verify-by-number page are gone. A POS bill that was paid keeps showing as paid, without its receipt.',
  },
  quotations: {
    group: 'Sales',
    affects: ['Quotation numbers', 'Events pipeline'],
    label: 'Quotations',
    what: 'Event and hall quotations (QUO) and their lines.',
    effect: 'A quotation already turned into an invoice keeps nothing to open.',
  },
  payments: {
    group: 'Stays & guests',
    affects: ['Cash collected', 'Payment rails (cash, Mobile Money, card)', 'Room money received', 'Refunds'],
    keptNote: 'online payment(s) kept (a guest is still paying)',
    label: 'Payments & refunds',
    what: 'Money recorded against stays: card, Mobile Money, cash and bank payments, and refunds. Online payments still waiting for a guest to finish are kept.',
    effect: 'Stays keep their charges but show nothing paid, so past stays show a balance due again.',
  },
  expenses: {
    group: 'Money out',
    affects: ['Expenses and costs', 'Operating profit (GOP)', 'Budget against actual'],
    label: 'Expenses',
    what: 'Money paid out: every expense entry. Expense categories and suppliers stay.',
    effect: 'Expense numbers start again at 1.',
  },
  dayclose: {
    group: 'Day closings',
    affects: ['Locked daily reports'],
    label: 'End-of-day closings',
    what: 'The locked daily reports.',
    effect: 'Those days become open again.',
  },
  pos: {
    group: 'Sales',
    affects: ['Food & drink revenue', 'Departments & POS', 'Best sellers and busiest hours', 'Cash by till', 'Staff sales'],
    keptNote: 'open bill(s) kept (unpaid, still in progress)',
    label: 'POS sales (bills)',
    what: 'Bills rung up at the tills. The menu, outlets, tables and stock stay as they are.',
    effect: 'Stock is not put back. Open bills are kept unless you include them.',
    optional: true,
  },
  healthclub: {
    group: 'Sales',
    label: 'Health club visits & memberships',
    what: 'Check-ins and day passes (with what was paid), and memberships sold.',
    effect: 'The health club figures and the list of members empty. The packages and their prices stay.',
    affects: ['Health club & spa revenue', 'Passes issued today', 'Members and visits'],
  },
  requisitions: {
    group: 'Money out',
    label: 'Requisitions & purchases',
    what: 'Requests to buy, their approvals, purchases and goods received.',
    effect: 'Expenses made from them stay unless you clear those too. Stock already received stays on the shelf.',
    affects: ['Purchasing and approvals', 'Spend by department'],
  },
  stock: {
    group: 'Stock',
    label: 'Stock history',
    what: 'Stock movements (received, used, sold, wasted, adjusted), stock counts and stock insights.',
    effect: 'The history goes; how much is on the shelf now does not change. Count again after launch if the numbers are wrong.',
    affects: ['Stock usage and cost', 'Waste and variance', 'Stock insights'],
  },
  payroll: {
    group: 'Team',
    label: 'Payroll records',
    what: 'Monthly pay records (salary, overtime, PAYE, NSSF, deductions).',
    effect: 'Staff profiles and their salaries stay.',
    affects: ['Payroll cost', 'Staff cost in the P&L'],
  },
  shifts: {
    group: 'Team',
    label: 'Shifts & attendance',
    what: 'Rostered shifts and the check-in / check-out times kept against them.',
    effect: 'Staff profiles stay.',
    affects: ['Attendance and lateness', 'Team performance'],
  },
  housekeeping: {
    group: 'Rooms & upkeep',
    label: 'Housekeeping tasks',
    what: 'Cleaning, turn-down and inspection tasks, finished or not.',
    effect: 'Room states stay as they are; today’s list is made again from the rooms.',
    affects: ['Rooms cleaned per person', 'Team performance'],
  },
  maintenance: {
    group: 'Rooms & upkeep',
    label: 'Maintenance work orders',
    what: 'Faults reported, their notes, repairs and costs.',
    effect: 'Rooms stay; a room blocked for a repair keeps its block unless you clear blocks too.',
    affects: ['Maintenance costs', 'Open faults', 'Time to fix'],
  },
  blocks: {
    group: 'Rooms & upkeep',
    label: 'Room blocks (ended)',
    what: 'Rooms taken off sale or out of order that have ended or been released.',
    effect: 'Those nights count as sellable again in occupancy. Blocks still running are kept.',
    affects: ['Rooms available and occupancy', 'Out-of-order nights'],
    keptNote: 'block(s) still running kept',
  },
};

/** What the owner types to confirm. */
export const LAUNCH_PHRASE = 'START FRESH';

export const zLaunchPart = z.enum(LAUNCH_PARTS);

export const zLaunchPreviewQuery = z.object({
  /** Everything entered up to this moment (default: now) */
  cutoff: z.string().datetime({ offset: true }).optional(),
  includeOpenBills: z.enum(['0', '1']).optional(),
});

export const zLaunchClearInput = z.object({
  parts: z.array(zLaunchPart).min(1, 'Choose at least one thing to clear').max(LAUNCH_PARTS.length),
  cutoff: z.string().datetime({ offset: true }),
  /** POS: also delete bills still open (unpaid) */
  includeOpenBills: z.boolean().default(false),
  /** Start receipt/invoice/refund, quotation and POS numbering at 1 again, where none remain */
  restartNumbers: z.boolean().default(false),
  /**
   * Hand-picked records. For a part listed here only those records are deleted (the cut-off no
   * longer applies to it). Ids: documents/quotations/expenses/closings/bills by id; payments as
   * `intent:<id>` (a payment record) or `line:<id>` (a refund or a payment posted straight to a stay).
   */
  picks: z.partialRecord(zLaunchPart, z.array(z.string().min(1).max(80)).min(1, 'Pick at least one').max(2000)).optional(),
  phrase: z.literal(LAUNCH_PHRASE, { message: `Type ${LAUNCH_PHRASE} exactly` }),
  /** The owner's own password or PIN, checked again */
  secret: z.string().min(1, 'Enter your password or PIN').max(200),
});

export const zLaunchRecordsQuery = z.object({
  part: zLaunchPart,
  cutoff: z.string().datetime({ offset: true }).optional(),
  includeOpenBills: z.enum(['0', '1']).optional(),
});

export const zLaunchLockInput = z.object({
  locked: z.boolean(),
  /** Needed to unlock */
  secret: z.string().max(200).optional(),
});

export interface LaunchPartPreviewDTO {
  part: LaunchPart;
  count: number;
  /** Money in the records, per currency — never added across currencies */
  byCurrency: { currency: string; minor: string }[];
  oldest: string | null;
  newest: string | null;
  /** "12 receipts", "3 refunds"… */
  breakdown: string[];
  /** Records of this kind that stay (open bills, payments still being made) */
  kept: number;
  /** Stays whose paid amount is set back (payments only) */
  staysAffected: number;
}

/** One deletable record, as the owner picks it */
export interface LaunchRecordDTO {
  id: string;
  title: string;
  sub: string;
  amountMinor: string | null;
  currency: string | null;
  at: string;
}

export interface LaunchRecordsDTO {
  part: LaunchPart;
  /** Newest first, at most 300 */
  items: LaunchRecordDTO[];
  total: number;
}

export interface LaunchPreviewDTO {
  cutoff: string;
  parts: LaunchPartPreviewDTO[];
  locked: { at: string; by: string | null } | null;
  /** The last safety copies */
  backups: LaunchBackupDTO[];
}

export interface LaunchBackupDTO {
  id: string;
  createdAt: string;
  byName: string;
  bytes: number;
  counts: Partial<Record<LaunchPart, number>>;
}

export interface LaunchResultDTO {
  cutoff: string;
  deleted: Partial<Record<LaunchPart, number>>;
  staysReset: number;
  numbersRestarted: string[];
  numbersKept: string[];
  backup: LaunchBackupDTO;
}
