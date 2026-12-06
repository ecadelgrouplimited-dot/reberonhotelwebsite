import { z } from 'zod';
import type { MoneyByCurrency } from './house.js';

/* ───────────────────────── Stock intelligence (docs/planning/15, part B) ─────────────────────────
 * Quantities are in each item's stock unit (KG, bottle…). Recipe and "should have used" figures
 * can be fractional (0.25 KG per plate), so they travel as numbers with up to 3 decimals.
 * Money is a string of minor units plus a currency — UGX and USD are never added together.
 */

export const WASTE_REASONS = ['SPOILED', 'EXPIRED', 'BROKEN', 'STAFF_MEAL', 'COMPLIMENTARY', 'THEFT_SUSPECTED', 'OTHER'] as const;
export type WasteReason = (typeof WASTE_REASONS)[number];
export const WASTE_REASON_LABEL: Record<WasteReason, string> = {
  SPOILED: 'Spoiled',
  EXPIRED: 'Expired',
  BROKEN: 'Broken / spilled',
  STAFF_MEAL: 'Staff meal',
  COMPLIMENTARY: 'Given free (complimentary)',
  THEFT_SUSPECTED: 'Missing — theft suspected',
  OTHER: 'Other',
};

export const STOCK_INSIGHT_KINDS = ['VARIANCE', 'PRICE_JUMP', 'LOW_STOCK', 'DEAD_STOCK', 'NO_RECIPE', 'MARGIN_DROP', 'OVER_ORDER'] as const;
export type StockInsightKind = (typeof STOCK_INSIGHT_KINDS)[number];

const minor = z.string().regex(/^\d+$/);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const zRecordWasteInput = z.object({
  itemId: z.string().uuid(),
  quantity: z.number().int().min(1).max(100_000),
  reason: z.enum(WASTE_REASONS),
  notes: z.string().trim().max(300).optional(),
});

/** Replace a menu item's recipe. An empty list removes it. */
export const zRecipeInput = z.object({
  lines: z
    .array(
      z.object({
        inventoryItemId: z.string().uuid(),
        /** In the stock item's unit; rounded to 3 decimals on save */
        quantity: z.number().positive().max(100_000),
        note: z.string().trim().max(120).optional(),
      }),
    )
    .max(40),
});

/** Director-approved → bought: what was actually paid, line by line. */
export const zPurchaseRequisitionInput = z.object({
  supplierId: z.string().uuid().optional().nullable(),
  receiptMediaId: z.string().uuid().optional().nullable(),
  notes: z.string().trim().max(300).optional(),
  lines: z.array(z.object({ id: z.string().uuid(), actualTotalMinor: minor, quantity: z.number().int().min(0).max(100_000).optional() })).min(1),
});

/** Bought → received into stock: what actually arrived. */
export const zReceiveRequisitionInput = z.object({
  lines: z.array(z.object({ id: z.string().uuid(), quantityReceived: z.number().int().min(0).max(100_000) })).min(1),
  /** Record the money as an expense (cost of sales), so cash, costs and stock agree */
  createExpense: z.boolean().default(true),
  paymentStatus: z.enum(['PAID', 'UNPAID']).default('PAID'),
  paymentMethod: z.enum(['CASH', 'MOMO_MTN', 'MOMO_AIRTEL', 'BANK_TRANSFER', 'CARD', 'CHEQUE']).default('CASH'),
  notes: z.string().trim().max(300).optional(),
});

export const zStockPeriodQuery = z.object({
  from: day,
  to: day,
  department: z.string().trim().max(40).optional(),
});

export const zStockAskInput = z.object({
  question: z.string().trim().min(3).max(1000),
  from: day,
  to: day,
  /** The conversation so far (most recent last) */
  history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(4000) })).max(12).default([]),
  /** Focus on one stock item */
  itemId: z.string().uuid().optional(),
});

export const zStockSummaryInput = z.object({ from: day, to: day, department: z.string().trim().max(40).optional() });

/* ───────── DTOs ───────── */

export interface RecipeLineDTO {
  inventoryItemId: string;
  itemName: string;
  unit: string;
  quantity: number;
  /** Cost of this line per portion at average cost */
  costMinor: string;
  currency: string;
  note: string | null;
}

export interface MenuRecipeDTO {
  posItemId: string;
  name: string;
  outletName: string;
  categoryName: string | null;
  priceMinor: string;
  currency: string;
  lines: RecipeLineDTO[];
  /** Cost of one portion */
  costMinor: string;
  /** Cost ÷ price, % (null when there is no price or no recipe) */
  foodCostPercent: number | null;
  marginMinor: string;
}

export interface StockReconItemDTO {
  itemId: string;
  sku: string;
  name: string;
  category: string;
  department: string;
  unit: string;
  packUnit: string | null;
  packSize: number | null;
  currency: string;
  avgCostMinor: string;
  opening: number;
  received: number;
  receivedValueMinor: string;
  wasted: number;
  wastedValueMinor: string;
  wasteByReason: { reason: string; quantity: number }[];
  /** Issued to departments / taken off at the till for whole-unit items */
  issued: number;
  /** Sales × recipes */
  shouldUse: number;
  shouldUseValueMinor: string;
  /** opening + received − closing − wasted */
  didUse: number;
  closing: number;
  /** What should be left: opening + received − should use − wasted */
  expectedClosing: number;
  /** Was the closing figure counted in (or right after) the period? */
  closingCounted: boolean;
  lastCountedAt: string | null;
  /** didUse − shouldUse: unexplained (positive = missing) */
  gap: number;
  gapValueMinor: string;
  gapPercent: number | null;
  /** Purchase prices per stock unit in the period */
  price: { first: string | null; last: string | null; min: string | null; max: string | null; avg: string | null; previousAvg: string | null; changePercent: number | null };
  /** Revenue of the menu items that use it, apportioned by its share of each recipe's cost */
  revenueMinor: string;
  menuItems: { posItemId: string; name: string; sold: number; perPortion: number }[];
  daysOfCover: number | null;
  onHand: number;
  parLevel: number;
  status: 'OK' | 'WATCH' | 'PROBLEM' | 'NO_DATA';
  /** One plain sentence */
  story: string;
}

export interface MenuMarginRowDTO {
  posItemId: string;
  name: string;
  outletName: string;
  currency: string;
  sold: number;
  revenueMinor: string;
  costMinor: string;
  marginMinor: string;
  foodCostPercent: number | null;
  hasRecipe: boolean;
}

export interface StockInsightDTO {
  id: string;
  kind: StockInsightKind;
  severity: 'INFO' | 'WARN' | 'BAD';
  title: string;
  detail: string;
  itemId: string | null;
  posItemId: string | null;
  periodFrom: string;
  periodTo: string;
  valueMinor: string | null;
  currency: string;
  acknowledgedBy: string | null;
  acknowledgedAt: string | null;
  createdAt: string;
}

export interface StockReconDTO {
  from: string;
  to: string;
  generatedAt: string;
  totals: {
    stockValue: MoneyByCurrency;
    purchases: MoneyByCurrency;
    shouldUseValue: MoneyByCurrency;
    wasteValue: MoneyByCurrency;
    gapValue: MoneyByCurrency;
    menuRevenue: MoneyByCurrency;
    menuCost: MoneyByCurrency;
    /** Recipe cost ÷ menu revenue (UGX), % */
    foodCostPercent: number | null;
    itemsToReorder: number;
    itemsWithGap: number;
    menuItemsWithoutRecipe: number;
  };
  items: StockReconItemDTO[];
  menu: MenuMarginRowDTO[];
  insights: StockInsightDTO[];
}

export interface PricePointDTO {
  date: string;
  quantity: number;
  unitMinor: string;
  totalMinor: string;
  currency: string;
  supplierName: string | null;
  reference: string | null;
}

export interface ItemStoryDTO {
  item: StockReconItemDTO | null;
  prices: PricePointDTO[];
  suppliers: { supplierId: string | null; name: string; purchases: number; quantity: number; avgUnitMinor: string; lastUnitMinor: string; lastAt: string }[];
  movements: { id: string; at: string; type: string; quantity: number; balanceAfter: number; costMinor: string | null; reason: string | null; reference: string | null; notes: string | null; by: string | null }[];
}

export interface StockAskResultDTO {
  answer: string;
  model: string;
  configured: boolean;
}

export interface StockSummaryDTO {
  text: string;
  model: string | null;
  generatedAt: string;
}
