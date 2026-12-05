import { z } from 'zod';

/**
 * Launch: start the money side fresh (ADR-065). The owner picks which kinds of money records to
 * delete — test receipts, invoices, payments, expenses, day closings — and up to when. Never the
 * rooms, bookings, guests, stock, menu or website; the audit trail is never touched.
 */

export const LAUNCH_PARTS = ['bookings', 'receipts', 'quotations', 'payments', 'expenses', 'dayclose', 'pos'] as const;
export type LaunchPart = (typeof LAUNCH_PARTS)[number];

export interface LaunchPartInfo {
  label: string;
  /** What it is */
  what: string;
  /** What changes elsewhere because of it */
  effect: string;
  /** Off until the owner turns it on */
  optional?: boolean;
}

export const LAUNCH_PART_INFO: Record<LaunchPart, LaunchPartInfo> = {
  bookings: {
    label: 'Bookings (stays)',
    what: 'Reservations with their rooms, extras, guest requests, charges and the payments made on them. The guests themselves (contacts) stay.',
    effect: 'The rooms free up and the rack, arrivals and occupancy empty. Their payments go with them. Receipts and invoices stay (no longer linked to a stay) unless you also clear those.',
  },
  receipts: {
    label: 'Receipts, invoices & refund notes',
    what: 'Every numbered document given to a guest or client (RCT, INV, RFD).',
    effect: 'Their copies and the verify-by-number page are gone. A POS bill that was paid keeps showing as paid, without its receipt.',
  },
  quotations: {
    label: 'Quotations',
    what: 'Event and hall quotations (QUO) and their lines.',
    effect: 'A quotation already turned into an invoice keeps nothing to open.',
  },
  payments: {
    label: 'Payments & refunds',
    what: 'Money recorded against stays: card, Mobile Money, cash and bank payments, and refunds. Online payments still waiting for a guest to finish are kept.',
    effect: 'Stays keep their charges but show nothing paid, so past stays show a balance due again.',
  },
  expenses: {
    label: 'Expenses',
    what: 'Money paid out: every expense entry. Expense categories and suppliers stay.',
    effect: 'Expense numbers start again at 1.',
  },
  dayclose: {
    label: 'End-of-day closings',
    what: 'The locked daily reports.',
    effect: 'Those days become open again.',
  },
  pos: {
    label: 'POS sales (bills)',
    what: 'Bills rung up at the tills. The menu, outlets, tables and stock stay as they are.',
    effect: 'Stock is not put back. Open bills are kept unless you include them.',
    optional: true,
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
