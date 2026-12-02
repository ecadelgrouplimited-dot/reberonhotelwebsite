import { z } from 'zod';

/**
 * A printer-neutral description of a thermal slip (kitchen ticket, POS bill, receipt).
 * The server builds it from the same data as the HTML document; The House Desktop turns it
 * into ESC/POS bytes for 58/80 mm receipt printers. No business rules live in the printer.
 */
export type SlipLine =
  /** `withoutLogo`: printed only when the printer doesn't print the logo (the logo already says it). */
  | { t: 'text'; text: string; align?: 'left' | 'center' | 'right'; bold?: boolean; big?: boolean; withoutLogo?: boolean }
  /** `left ……… right` on one line; the right side (an amount) is never cut. */
  | { t: 'row'; left: string; right: string; bold?: boolean; big?: boolean }
  | { t: 'rule' }
  | { t: 'blank' }
  | { t: 'qr'; data: string }
  /** The hotel's logo, when the printer is set to print it. */
  | { t: 'logo' };

export const SLIP_KINDS = ['KOT', 'BILL', 'RECEIPT', 'DOCUMENT'] as const;
export type SlipKind = (typeof SLIP_KINDS)[number];

export interface SlipDTO {
  kind: SlipKind;
  title: string;
  /** For kitchen tickets: the outlet's station ("Kitchen", "Bar") — picks the printer. */
  station: string | null;
  outletId: string | null;
  /** Settled in cash: the desktop may open the cash drawer with it. */
  cash: boolean;
  lines: SlipLine[];
}

/* ───────── Cash drawer ───────── */

export const DRAWER_REASONS = ['SALE', 'NO_SALE', 'TEST'] as const;
export type DrawerReason = (typeof DRAWER_REASONS)[number];
export const DRAWER_REASON_LABEL: Record<DrawerReason, string> = { SALE: 'Cash sale', NO_SALE: 'No sale', TEST: 'Printer test' };

/** Every time a cash drawer opens, the desktop records it (queued if offline). */
export const zDrawerOpenInput = z
  .object({
    reason: z.enum(DRAWER_REASONS),
    orderId: z.string().uuid().optional(),
    note: z.string().trim().max(200).optional(),
    /** How the person confirmed a No sale on the computer. */
    confirmedWith: z.enum(['PIN', 'PASSWORD']).optional(),
    device: z.string().trim().max(80),
    printer: z.string().trim().max(80).optional(),
    openedAt: z.string().datetime(),
  })
  .refine((v) => v.reason !== 'NO_SALE' || (v.note && v.note.length >= 3), { message: 'Say why the drawer was opened', path: ['note'] })
  .refine((v) => v.reason !== 'NO_SALE' || !!v.confirmedWith, { message: 'A No sale needs your PIN or password', path: ['confirmedWith'] });
