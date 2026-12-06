import { z } from 'zod';

/**
 * Barcodes (ADR-057). One canonical form so the same product matches however it was read:
 * a USB scanner, a phone camera, or typed by hand off the label.
 *
 *  - control characters, spaces and a leading AIM symbology id (`]E0`, `]C1`…) are dropped
 *  - letters are upper-cased (Code 39/128 labels)
 *  - a 12-digit UPC-A becomes its 13-digit EAN form (`0` + code): scanners are set up either way
 *  - a 14-digit GTIN with indicator 0 becomes the 13-digit EAN it wraps
 */
export function normalizeBarcode(raw: string): string {
  let s = raw.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, '');
  s = s.replace(/^\][A-Za-z][0-9A-Za-z]/, '');
  s = s.toUpperCase();
  if (/^\d{12}$/.test(s)) s = `0${s}`;
  if (/^0\d{13}$/.test(s)) s = s.slice(1);
  return s;
}

/**
 * GS1 check digit for EAN-8, UPC-A, EAN-13 and GTIN-14. `null` when the code is not a numeric
 * GTIN (Code 128, QR text, an in-house code), so there is nothing to check.
 */
export function gtinCheckDigitOk(code: string): boolean | null {
  if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(code)) return null;
  const digits = code.split('').map(Number);
  const check = digits.pop()!;
  let sum = 0;
  // Weights 3,1,3,1… from the digit next to the check digit.
  for (let i = digits.length - 1, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) sum += digits[i]! * w;
  return (10 - (sum % 10)) % 10 === check;
}

export const BARCODE_MIN = 3;
export const BARCODE_MAX = 64;

export const zBarcodeCode = z
  .string()
  .transform(normalizeBarcode)
  .pipe(
    z
      .string()
      .min(BARCODE_MIN, 'A barcode has at least 3 characters')
      .max(BARCODE_MAX, 'That barcode is too long')
      .regex(/^[\x21-\x7E]+$/, 'A barcode is letters, numbers and symbols only')
      .refine((c) => gtinCheckDigitOk(c) !== false, 'That barcode’s last digit doesn’t check out — scan it again or check the number'),
  );

export const zBarcodeInput = z.object({
  code: zBarcodeCode,
  /** Units one scan stands for: 1 for a bottle, 24 for the crate's own barcode. */
  packQuantity: z.number().int().min(1).max(10_000).default(1),
  label: z.string().trim().max(60).optional().nullable(),
});

const noRepeats = <T>(key: (t: T) => string) => (list: T[]) => new Set(list.map(key)).size === list.length;

export const zBarcodeList = z
  .array(zBarcodeInput)
  .max(20)
  .refine(noRepeats((b: { code: string }) => b.code), 'The same barcode is listed twice');

export const zPosBarcodeList = z
  .array(zBarcodeCode)
  .max(20)
  .refine(noRepeats((c: string) => c), 'The same barcode is listed twice');

export interface ProductBarcodeDTO {
  code: string;
  packQuantity: number;
  label: string | null;
}

/** On a menu item: its own barcodes, plus those of the stock item it sells from (fromStock). */
export interface PosBarcodeDTO extends ProductBarcodeDTO {
  fromStock: boolean;
}

// ── Scan-to-receive and scan-to-count (one request for a whole delivery or count) ──

export const zReceiveStockInput = z.object({
  /** Delivery note / invoice number from the supplier */
  reference: z.string().trim().max(80).optional(),
  supplier: z.string().trim().max(80).optional(),
  supplierId: z.string().uuid().optional(),
  notes: z.string().trim().max(300).optional(),
  lines: z
    .array(
      z.object({
        itemId: z.string().uuid(),
        quantity: z.number().int().min(1).max(100_000),
        /** New cost per unit (UGX minor units), when the delivery note shows one */
        unitCostMinor: z.string().regex(/^\d+$/).optional(),
        /** What was paid for this line in total (preferred: exact for cheap units) */
        totalCostMinor: z.string().regex(/^\d+$/).optional(),
      }),
    )
    .min(1)
    .max(300),
});

export const zStockCountBatchInput = z.object({
  notes: z.string().trim().max(300).optional(),
  lines: z
    .array(z.object({ itemId: z.string().uuid(), actualCount: z.number().int().min(0).max(1_000_000) }))
    .min(1)
    .max(1000),
});

export interface StockBatchResultDTO {
  lines: { itemId: string; name: string; sku: string; quantity: number; before: number; after: number }[];
}
