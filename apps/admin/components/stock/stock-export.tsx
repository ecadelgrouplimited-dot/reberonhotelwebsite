'use client';
import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, Boxes, ClipboardList, FileSpreadsheet, FileText, Gauge, LayoutList, ReceiptText, Sheet, ShoppingCart, Tag, UtensilsCrossed } from 'lucide-react';
import type { InventoryDashboardDTO, InventoryItemDTO, MenuMarginRowDTO, MoneyByCurrency, StockInsightDTO, StockReconDTO, StockReconItemDTO } from '@reberon/contracts';
import { get } from '@/lib/api';
import { cn } from '@/lib/cn';
import { exportBook, m, type Cell, type ColumnKind, type ExportFormat, type ExportSection, type ExportSpec } from '@/lib/export';
import { IS_DESKTOP } from '@/lib/save-as';
import { canSaveAs, exportDone } from '@/components/ui/export-menu';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { SelectInput, Switch, TextInput } from '@/components/ui/field';
import { fmtDay } from '@/components/reports/finance-ui';
import { STATUS } from './stock-ui';

/**
 * Stock intelligence → Custom export: pick the reports, the columns, how rows are grouped and sorted,
 * and get one clean file — an Excel workbook with a tab per report, one PDF, or CSVs.
 */

const DEPTS: [string, string][] = [
  ['', 'All departments'],
  ['KITCHEN', 'Kitchen'],
  ['BAR', 'Bar & Lounge'],
  ['HOUSEKEEPING', 'Housekeeping'],
  ['HEALTH_CLUB', 'Health Club & Spa'],
  ['MAINTENANCE', 'Maintenance'],
  ['FRONT_DESK', 'Front Desk'],
];
const deptName = (d: string | null | undefined) => (d ? (DEPTS.find(([k]) => k === d)?.[1] ?? titleCase(d)) : '—');
const CATEGORY: Record<string, string> = {
  BEVERAGE: 'Drinks',
  FOOD_KITCHEN: 'Kitchen food',
  CONSUMABLE: 'Consumables',
  LINEN_ROOM: 'Linen (rooms)',
  LINEN_GYM: 'Linen (gym)',
  FIXED_ASSET: 'Fixed assets',
};
const titleCase = (s: string) => s.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const catName = (c: string | null | undefined) => (c ? (CATEGORY[c] ?? titleCase(c)) : '—');
const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '');
const big = (v: string | null | undefined) => {
  try {
    return v ? BigInt(v) : 0n;
  } catch {
    return 0n;
  }
};

/* ───────── rows ───────── */

/** One stock item now: the inventory (when the user may see it) joined with this period's reconciliation. */
interface StockRow {
  id: string;
  sku: string;
  name: string;
  category: string;
  department: string;
  unit: string;
  pack: string;
  onHand: number;
  inUse: number | null;
  par: number;
  currency: string;
  avgCost: string;
  value: bigint;
  status: 'Out of stock' | 'Reorder' | 'OK';
  daysOfCover: number | null;
  lastCounted: string;
  lastBought: string;
  lastPrice: string | null;
  supplier: string;
  location: string;
}

function stockRows(recon: StockReconDTO, inv: InventoryDashboardDTO | undefined, dept: string, assets: boolean): StockRow[] {
  const byId = new Map(recon.items.map((i) => [i.itemId, i]));
  const status = (onHand: number, par: number): StockRow['status'] => (onHand <= 0 ? 'Out of stock' : par > 0 && onHand <= par ? 'Reorder' : 'OK');
  const pack = (u: string | null, n: number | null, unit: string) => (u && n ? `${u} of ${n} ${unit}` : '');
  if (inv) {
    return inv.items
      .filter((i) => (!dept || i.department === dept) && (assets || !['FIXED_ASSET', 'LINEN_ROOM', 'LINEN_GYM'].includes(i.category)))
      .map((i: InventoryItemDTO) => {
        const r = byId.get(i.id);
        const avg = i.avgCostMinor && i.avgCostMinor !== '0' ? i.avgCostMinor : i.unitCostMinor;
        return {
          id: i.id,
          sku: i.sku,
          name: i.name,
          category: i.category,
          department: i.department,
          unit: i.unit,
          pack: pack(i.packUnit, i.packSize, i.unit),
          onHand: i.onHand,
          inUse: i.inUseOrLaundry || null,
          par: i.parLevel,
          currency: i.currency,
          avgCost: avg,
          value: big(avg) * BigInt(Math.max(0, i.onHand)),
          status: status(i.onHand, i.parLevel),
          daysOfCover: r?.daysOfCover ?? null,
          lastCounted: day(r?.lastCountedAt),
          lastBought: day(i.lastPurchasedAt),
          lastPrice: i.lastPurchaseMinor ?? r?.price.last ?? null,
          supplier: i.supplierName ?? '',
          location: i.location ?? '',
        };
      });
  }
  return recon.items.map((i: StockReconItemDTO) => ({
    id: i.itemId,
    sku: i.sku,
    name: i.name,
    category: i.category,
    department: i.department,
    unit: i.unit,
    pack: pack(i.packUnit, i.packSize, i.unit),
    onHand: i.onHand,
    inUse: null,
    par: i.parLevel,
    currency: i.currency,
    avgCost: i.avgCostMinor,
    value: big(i.avgCostMinor) * BigInt(Math.max(0, i.onHand)),
    status: status(i.onHand, i.parLevel),
    daysOfCover: i.daysOfCover,
    lastCounted: day(i.lastCountedAt),
    lastBought: '',
    lastPrice: i.price.last,
    supplier: '',
    location: '',
  }));
}

/* ───────── reports ───────── */

interface Col<R> {
  key: string;
  label: string;
  kind?: ColumnKind;
  width?: number;
  /** Shown unless switched off */
  on?: boolean;
  get: (r: R) => Cell;
  /** Money columns are added up per group (per currency) */
  sum?: (r: R) => { minor: bigint; currency: string } | null;
}
interface Ctx {
  recon: StockReconDTO;
  inv?: InventoryDashboardDTO;
  dept: string;
  assets: boolean;
  hideZero: boolean;
}
interface Report<R> {
  key: string;
  title: string;
  hint: string;
  icon: typeof Boxes;
  /** Rows are stock items: can be grouped by department or category */
  items?: (r: R) => { department: string; category: string; name: string };
  /** For "biggest first" */
  weight?: (r: R) => number;
  rows: (c: Ctx) => R[];
  cols: Col<R>[];
}

const money = (minor: string | bigint | null | undefined, currency: string) => m(minor === null || minor === undefined ? null : String(minor), currency);
const sumOf = (minor: string | bigint | null | undefined, currency: string) => (minor === null || minor === undefined ? null : { minor: typeof minor === 'bigint' ? minor : big(minor), currency });
const statusOrder = { 'Out of stock': 0, Reorder: 1, OK: 2 } as const;

const STOCK: Report<StockRow> = {
  key: 'stock',
  title: 'Current stock levels',
  hint: 'Every item in the store now: quantity, reorder level, cost and value',
  icon: Boxes,
  items: (r) => r,
  weight: (r) => Number(r.value),
  rows: (c) => stockRows(c.recon, c.inv, c.dept, c.assets).filter((r) => !c.hideZero || r.onHand > 0),
  cols: [
    { key: 'sku', label: 'SKU', get: (r) => r.sku },
    { key: 'name', label: 'Item', width: 32, get: (r) => r.name },
    { key: 'category', label: 'Category', get: (r) => catName(r.category) },
    { key: 'department', label: 'Department', get: (r) => deptName(r.department) },
    { key: 'unit', label: 'Unit', get: (r) => r.unit },
    { key: 'pack', label: 'Pack', on: false, get: (r) => r.pack },
    { key: 'onHand', label: 'On hand', kind: 'number', get: (r) => r.onHand },
    { key: 'inUse', label: 'In use / laundry', kind: 'number', on: false, get: (r) => r.inUse ?? '' },
    { key: 'par', label: 'Reorder at', kind: 'number', get: (r) => r.par },
    { key: 'status', label: 'Status', get: (r) => r.status },
    { key: 'cover', label: 'Days of cover', kind: 'number', get: (r) => (r.daysOfCover === null ? '' : Math.round(r.daysOfCover)) },
    { key: 'avg', label: 'Avg cost', kind: 'money', get: (r) => money(r.avgCost, r.currency) },
    { key: 'value', label: 'Stock value', kind: 'money', get: (r) => money(r.value, r.currency), sum: (r) => sumOf(r.value, r.currency) },
    { key: 'lastPrice', label: 'Last price paid', kind: 'money', on: false, get: (r) => money(r.lastPrice, r.currency) },
    { key: 'lastBought', label: 'Last bought', kind: 'date', on: false, get: (r) => r.lastBought },
    { key: 'lastCounted', label: 'Last counted', kind: 'date', get: (r) => r.lastCounted },
    { key: 'supplier', label: 'Supplier', on: false, get: (r) => r.supplier },
    { key: 'location', label: 'Location', on: false, get: (r) => r.location },
  ],
};

const REORDER: Report<StockRow> = {
  key: 'reorder',
  title: 'Reorder list',
  hint: 'Items at or below their reorder level, with what it costs to get back to it',
  icon: ShoppingCart,
  items: (r) => r,
  weight: (r) => statusOrder[r.status] * -1e9 + (r.par - r.onHand),
  rows: (c) => stockRows(c.recon, c.inv, c.dept, c.assets).filter((r) => r.status !== 'OK'),
  cols: [
    { key: 'sku', label: 'SKU', on: false, get: (r) => r.sku },
    { key: 'name', label: 'Item', width: 32, get: (r) => r.name },
    { key: 'department', label: 'Department', get: (r) => deptName(r.department) },
    { key: 'unit', label: 'Unit', get: (r) => r.unit },
    { key: 'onHand', label: 'On hand', kind: 'number', get: (r) => r.onHand },
    { key: 'par', label: 'Reorder at', kind: 'number', get: (r) => r.par },
    { key: 'short', label: 'Short by', kind: 'number', get: (r) => Math.max(0, r.par - r.onHand) },
    { key: 'status', label: 'Status', get: (r) => r.status },
    { key: 'cover', label: 'Days of cover', kind: 'number', get: (r) => (r.daysOfCover === null ? '' : Math.round(r.daysOfCover)) },
    { key: 'lastPrice', label: 'Last price paid', kind: 'money', get: (r) => money(r.lastPrice ?? r.avgCost, r.currency) },
    {
      key: 'cost',
      label: 'To reach reorder level',
      kind: 'money',
      get: (r) => money(BigInt(Math.max(0, r.par - r.onHand)) * big(r.lastPrice ?? r.avgCost), r.currency),
      sum: (r) => sumOf(BigInt(Math.max(0, r.par - r.onHand)) * big(r.lastPrice ?? r.avgCost), r.currency),
    },
    { key: 'supplier', label: 'Supplier', get: (r) => r.supplier },
  ],
};

const RECON: Report<StockReconItemDTO> = {
  key: 'recon',
  title: 'Reconciliation',
  hint: 'Opening, bought, used by sales, waste, closing and the gap, item by item',
  icon: LayoutList,
  items: (r) => r,
  weight: (r) => Number(big(r.gapValueMinor)),
  rows: (c) => c.recon.items.filter((i) => i.status !== 'NO_DATA'),
  cols: [
    { key: 'sku', label: 'SKU', on: false, get: (i) => i.sku },
    { key: 'name', label: 'Item', width: 30, get: (i) => i.name },
    { key: 'department', label: 'Department', get: (i) => deptName(i.department) },
    { key: 'unit', label: 'Unit', get: (i) => i.unit },
    { key: 'opening', label: 'Opening', kind: 'number', get: (i) => i.opening },
    { key: 'received', label: 'Bought', kind: 'number', get: (i) => i.received },
    { key: 'receivedValue', label: 'Bought value', kind: 'money', get: (i) => money(i.receivedValueMinor, i.currency), sum: (i) => sumOf(i.receivedValueMinor, i.currency) },
    { key: 'shouldUse', label: 'Sales say used', kind: 'number', get: (i) => i.shouldUse },
    { key: 'wasted', label: 'Waste', kind: 'number', get: (i) => i.wasted },
    { key: 'expected', label: 'Should be left', kind: 'number', get: (i) => i.expectedClosing },
    { key: 'closing', label: 'Closing', kind: 'number', get: (i) => i.closing },
    { key: 'counted', label: 'Closing is', get: (i) => (i.closingCounted ? 'Counted' : 'Estimate') },
    { key: 'gap', label: 'Gap', kind: 'number', get: (i) => (i.closingCounted ? i.gap : '') },
    { key: 'gapValue', label: 'Gap value', kind: 'money', get: (i) => (i.closingCounted ? money(i.gapValueMinor, i.currency) : ''), sum: (i) => (i.closingCounted ? sumOf(i.gapValueMinor, i.currency) : null) },
    { key: 'avg', label: 'Avg cost', kind: 'money', on: false, get: (i) => money(i.avgCostMinor, i.currency) },
    { key: 'priceChange', label: 'Price change %', kind: 'percent', on: false, get: (i) => i.price.changePercent ?? '' },
    { key: 'revenue', label: 'Earned from it', kind: 'money', get: (i) => money(i.revenueMinor, i.currency), sum: (i) => sumOf(i.revenueMinor, i.currency) },
    { key: 'status', label: 'Status', get: (i) => STATUS[i.status].label },
    { key: 'story', label: 'What happened', width: 60, on: false, get: (i) => i.story },
  ],
};

const MISSING: Report<StockReconItemDTO> = {
  key: 'missing',
  title: 'Missing stock',
  hint: 'Counted items where more went than sales and waste explain, biggest first',
  icon: AlertTriangle,
  items: (r) => r,
  weight: (r) => Number(big(r.gapValueMinor)),
  rows: (c) => c.recon.items.filter((i) => i.closingCounted && i.gap > 0),
  cols: [
    { key: 'name', label: 'Item', width: 30, get: (i) => i.name },
    { key: 'department', label: 'Department', get: (i) => deptName(i.department) },
    { key: 'unit', label: 'Unit', get: (i) => i.unit },
    { key: 'expected', label: 'Should be left', kind: 'number', get: (i) => i.expectedClosing },
    { key: 'closing', label: 'Counted', kind: 'number', get: (i) => i.closing },
    { key: 'gap', label: 'Missing', kind: 'number', get: (i) => i.gap },
    { key: 'gapValue', label: 'Missing value', kind: 'money', get: (i) => money(i.gapValueMinor, i.currency), sum: (i) => sumOf(i.gapValueMinor, i.currency) },
    { key: 'gapPct', label: 'Of what was used %', kind: 'percent', get: (i) => (i.gapPercent === null ? '' : Math.round(i.gapPercent)) },
    { key: 'lastCounted', label: 'Counted on', kind: 'date', get: (i) => day(i.lastCountedAt) },
    { key: 'story', label: 'What happened', width: 60, get: (i) => i.story },
  ],
};

const PRICES: Report<StockReconItemDTO> = {
  key: 'prices',
  title: 'Prices paid',
  hint: 'What each unit cost this period against the period before',
  icon: Tag,
  items: (r) => r,
  weight: (r) => r.price.changePercent ?? -1e9,
  rows: (c) => c.recon.items.filter((i) => i.price.avg !== null),
  cols: [
    { key: 'name', label: 'Item', width: 30, get: (i) => i.name },
    { key: 'department', label: 'Department', on: false, get: (i) => deptName(i.department) },
    { key: 'unit', label: 'Per', get: (i) => i.unit },
    { key: 'first', label: 'First', kind: 'money', get: (i) => money(i.price.first, i.currency) },
    { key: 'last', label: 'Last', kind: 'money', get: (i) => money(i.price.last, i.currency) },
    { key: 'min', label: 'Lowest', kind: 'money', get: (i) => money(i.price.min, i.currency) },
    { key: 'max', label: 'Highest', kind: 'money', get: (i) => money(i.price.max, i.currency) },
    { key: 'avg', label: 'Average', kind: 'money', get: (i) => money(i.price.avg, i.currency) },
    { key: 'prev', label: 'Average before', kind: 'money', get: (i) => money(i.price.previousAvg, i.currency) },
    { key: 'change', label: 'Change %', kind: 'percent', get: (i) => (i.price.changePercent === null ? '' : Math.round(i.price.changePercent * 10) / 10) },
    { key: 'bought', label: 'Bought', kind: 'number', on: false, get: (i) => i.received },
  ],
};

const MENU: Report<MenuMarginRowDTO> = {
  key: 'menu',
  title: 'Menu margins',
  hint: 'Each dish and drink sold: revenue, recipe cost, margin',
  icon: UtensilsCrossed,
  weight: (r) => Number(big(r.marginMinor)),
  rows: (c) => c.recon.menu.filter((x) => x.sold > 0),
  cols: [
    { key: 'name', label: 'Dish or drink', width: 30, get: (x) => x.name },
    { key: 'outlet', label: 'Outlet', get: (x) => x.outletName },
    { key: 'sold', label: 'Sold', kind: 'number', get: (x) => x.sold },
    { key: 'revenue', label: 'Revenue', kind: 'money', get: (x) => money(x.revenueMinor, x.currency), sum: (x) => sumOf(x.revenueMinor, x.currency) },
    { key: 'cost', label: 'Recipe cost', kind: 'money', get: (x) => (x.hasRecipe ? money(x.costMinor, x.currency) : ''), sum: (x) => (x.hasRecipe ? sumOf(x.costMinor, x.currency) : null) },
    { key: 'margin', label: 'Margin', kind: 'money', get: (x) => (x.hasRecipe ? money(x.marginMinor, x.currency) : ''), sum: (x) => (x.hasRecipe ? sumOf(x.marginMinor, x.currency) : null) },
    { key: 'pct', label: 'Food cost %', kind: 'percent', get: (x) => (x.foodCostPercent === null ? '' : Math.round(x.foodCostPercent * 10) / 10) },
    { key: 'recipe', label: 'Recipe', get: (x) => (x.hasRecipe ? 'Yes' : 'Missing') },
  ],
};

const SEV = { BAD: 'Act', WARN: 'Watch', INFO: 'Note' } as const;
const FINDINGS: Report<StockInsightDTO> = {
  key: 'findings',
  title: 'Findings',
  hint: 'What Stock IQ flagged: run-outs, gaps, price jumps',
  icon: ClipboardList,
  weight: (f) => ({ BAD: 3, WARN: 2, INFO: 1 })[f.severity] * 1e12 + Number(big(f.valueMinor)),
  rows: (c) => c.recon.insights,
  cols: [
    { key: 'sev', label: 'Level', get: (f) => SEV[f.severity] },
    { key: 'title', label: 'Finding', width: 40, get: (f) => f.title },
    { key: 'detail', label: 'Detail', width: 70, get: (f) => f.detail },
    { key: 'value', label: 'Value', kind: 'money', get: (f) => money(f.valueMinor, f.currency), sum: (f) => sumOf(f.valueMinor, f.currency) },
    { key: 'found', label: 'Found', kind: 'date', get: (f) => day(f.createdAt) },
    { key: 'status', label: 'Status', get: (f) => (f.acknowledgedAt ? `Seen by ${f.acknowledgedBy ?? 'staff'}` : 'Open') },
  ],
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const REPORTS: Report<any>[] = [STOCK, REORDER, RECON, MISSING, PRICES, MENU, FINDINGS];
const SUMMARY = { key: 'summary', title: 'Summary', hint: 'The headline figures of the period on one page', icon: Gauge };

/* ───────── building the file ───────── */

type Group = 'none' | 'department' | 'category';
type Sort = 'name' | 'weight';

function totalsOf<R>(cols: Col<R>[], rows: R[], label: string): Cell[] | undefined {
  if (!cols.some((c) => c.sum)) return undefined;
  return cols.map((c, i) => {
    if (c.sum) {
      const by = new Map<string, bigint>();
      for (const r of rows) {
        const v = c.sum(r);
        if (v) by.set(v.currency, (by.get(v.currency) ?? 0n) + v.minor);
      }
      if (by.size === 0) return '';
      // UGX and USD are never added together: one currency is a number, both are written out.
      if (by.size === 1) {
        const [cur, minor] = [...by][0]!;
        return m(String(minor), cur);
      }
      return [...by].map(([cur, minor]) => `${cur} ${(cur === 'USD' ? Number(minor) / 100 : Number(minor)).toLocaleString('en-GB')}`).join(' · ');
    }
    return i === 0 ? label : '';
  });
}

function sheetFor<R>(rep: Report<R>, ctx: Ctx, keys: string[], group: Group, sort: Sort): ExportSpec {
  const cols = rep.cols.filter((c) => keys.includes(c.key));
  let rows = rep.rows(ctx);
  rows = [...rows].sort((a, b) => {
    if (sort === 'weight' && rep.weight) return rep.weight(b) - rep.weight(a);
    const na = rep.items?.(a).name ?? String(cols[0]?.get(a) ?? '');
    const nb = rep.items?.(b).name ?? String(cols[0]?.get(b) ?? '');
    return na.localeCompare(nb);
  });
  const toRow = (r: R) => cols.map((c) => c.get(r));
  const base: ExportSpec = {
    title: rep.title,
    columns: cols.map((c) => ({ label: c.label, kind: c.kind, width: c.width })),
    rows: [],
  };
  if (group !== 'none' && rep.items) {
    const buckets = new Map<string, R[]>();
    for (const r of rows) {
      const it = rep.items(r);
      const k = group === 'department' ? deptName(it.department) : catName(it.category);
      buckets.set(k, [...(buckets.get(k) ?? []), r]);
    }
    const sections: ExportSection[] = [...buckets]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([title, rs]) => ({ title, rows: rs.map(toRow), totals: totalsOf(cols, rs, 'Subtotal') }));
    return { ...base, sections, totals: totalsOf(cols, rows, 'Total') };
  }
  return { ...base, rows: rows.map(toRow), totals: totalsOf(cols, rows, 'Total') };
}

function summarySheet(r: StockReconDTO, stock: StockRow[]): ExportSpec {
  const both = (x: MoneyByCurrency): Cell[] => [m(x.UGX, 'UGX'), big(x.USD) ? m(x.USD, 'USD') : ''];
  const t = r.totals;
  const value = stock.reduce((acc, s) => ({ ...acc, [s.currency]: (acc[s.currency] ?? 0n) + s.value }), {} as Record<string, bigint>);
  const rows: Cell[][] = [
    ['Stock value now (items listed)', m(String(value.UGX ?? 0n), 'UGX'), value.USD ? m(String(value.USD), 'USD') : '', `${stock.length} items`],
    ['Bought in the period', ...both(t.purchases), 'Stock received'],
    ['Sales should have used', ...both(t.shouldUseValue), 'Sales × recipes, at cost'],
    ['Written off (waste)', ...both(t.wasteValue), 'Spoiled, broken, staff meals…'],
    ['Missing — not explained', ...both(t.gapValue), `${t.itemsWithGap} item(s), counted stock only`],
    ['Menu sales', ...both(t.menuRevenue), ''],
    ['Recipe cost of those sales', ...both(t.menuCost), ''],
    ['Food & drink cost', t.foodCostPercent === null ? '' : `${Math.round(t.foodCostPercent * 10) / 10}%`, '', 'Recipe cost ÷ menu sales (UGX)'],
    ['Items to reorder', stock.filter((x) => x.status !== 'OK').length, '', `At or below their reorder level; ${stock.filter((x) => x.status === 'Out of stock').length} out of stock`],
    ['Menu items without a recipe', t.menuItemsWithoutRecipe, '', 'Their sales cannot be checked against stock'],
    ['Open findings', r.insights.filter((i) => !i.acknowledgedAt).length, '', `${r.insights.length} in all`],
  ];
  return { title: 'Summary', columns: [{ label: 'Measure', width: 34 }, { label: 'UGX', kind: 'text', width: 18 }, { label: 'USD', kind: 'text', width: 14 }, { label: 'Note', width: 44 }], rows, orientation: 'portrait' };
}

/* ───────── the dialog ───────── */

const KEY = 'rb-stock-export-v1';
interface Saved {
  reports: string[];
  cols: Record<string, string[]>;
  group: Group;
  sort: Sort;
  format: ExportFormat;
  hideZero: boolean;
  assets: boolean;
}
const DEFAULTS: Saved = {
  reports: ['summary', 'stock', 'reorder', 'missing'],
  cols: Object.fromEntries(REPORTS.map((r) => [r.key, r.cols.filter((c) => c.on !== false).map((c) => c.key)])),
  group: 'department',
  sort: 'name',
  format: 'xlsx',
  hideZero: false,
  assets: false,
};

export function StockExportDialog({
  open,
  onClose,
  from: from0,
  to: to0,
  dept: dept0,
  canSeeInventory,
  only,
}: {
  open: boolean;
  onClose: () => void;
  from: string;
  to: string;
  dept: string;
  canSeeInventory: boolean;
  /** Open with just these reports chosen (e.g. "current stock levels") */
  only?: string[];
}) {
  const qc = useQueryClient();
  const [s, setS] = useState<Saved>(DEFAULTS);
  const [from, setFrom] = useState(from0);
  const [to, setTo] = useState(to0);
  const [dept, setDept] = useState(dept0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    let saved: Saved = DEFAULTS;
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const x = JSON.parse(raw) as Partial<Saved>;
        saved = { ...DEFAULTS, ...x, cols: { ...DEFAULTS.cols, ...(x.cols ?? {}) } };
      }
    } catch {
      /* first time */
    }
    setS(only ? { ...saved, reports: only } : saved);
    setFrom(from0);
    setTo(to0);
    setDept(dept0);
  }, [open, from0, to0, dept0, only]);

  const set = <K extends keyof Saved>(k: K, v: Saved[K]) => setS((p) => ({ ...p, [k]: v }));
  const toggleReport = (k: string) => set('reports', s.reports.includes(k) ? s.reports.filter((x) => x !== k) : [...s.reports, k]);
  const toggleCol = (rep: string, col: string) => {
    const cur = s.cols[rep] ?? [];
    set('cols', { ...s.cols, [rep]: cur.includes(col) ? cur.filter((c) => c !== col) : [...cur, col] });
  };
  const chosen = useMemo(() => REPORTS.filter((r) => s.reports.includes(r.key)), [s.reports]);
  const periodNeeded = s.reports.some((k) => k !== 'stock' && k !== 'reorder');

  const run = async (ask = false) => {
    if (!s.reports.length) return toast.info('Pick at least one report');
    if (from > to) return toast.error('“From” is after “to”');
    setBusy(true);
    try {
      // A shortcut (e.g. "Current stock levels") doesn't replace the usual choice of reports.
      const before = (() => {
        try {
          return (JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Saved> | null)?.reports;
        } catch {
          return undefined;
        }
      })();
      localStorage.setItem(KEY, JSON.stringify({ ...s, reports: only ? (before ?? DEFAULTS.reports) : s.reports }));
      const recon = await qc.fetchQuery({
        queryKey: ['stock', 'recon', from, to, dept],
        queryFn: () => get<StockReconDTO>(`/stock/reconciliation?from=${from}&to=${to}${dept ? `&department=${dept}` : ''}`),
        staleTime: 60_000,
      });
      const needsInv = canSeeInventory && s.reports.some((k) => k === 'stock' || k === 'reorder' || k === 'summary');
      const inv = needsInv ? await qc.fetchQuery({ queryKey: ['inventory'], queryFn: () => get<InventoryDashboardDTO>('/inventory'), staleTime: 60_000 }) : undefined;
      const ctx: Ctx = { recon, inv, dept, assets: s.assets, hideZero: s.hideZero };
      const sheets: ExportSpec[] = [];
      if (s.reports.includes('summary')) sheets.push(summarySheet(recon, stockRows(recon, inv, dept, s.assets)));
      for (const rep of chosen) {
        const keys = s.cols[rep.key]?.length ? s.cols[rep.key]! : rep.cols.filter((c) => c.on !== false).map((c) => c.key);
        sheets.push(sheetFor(rep, ctx, keys, s.group, s.sort));
      }
      const empty = sheets.filter((x) => (x.sections ? x.sections.length === 0 : x.rows.length === 0)).map((x) => x.title);
      const nowOnly = s.reports.every((k) => k === 'stock' || k === 'reorder');
      const period = `${fmtDay(from)} – ${fmtDay(to)} ${to.slice(0, 4)}`;
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date());
      const saved = await exportBook(s.format, {
        title: nowOnly ? (s.reports.length === 1 && s.reports[0] === 'reorder' ? 'Reorder list' : 'Stock levels') : 'Stock report',
        subtitle: nowOnly ? `As at ${fmtDay(today)} ${today.slice(0, 4)}` : period,
        meta: [...(nowOnly ? [] : [['Period', period] as [string, string]]), ['Department', deptName(dept || null) === '—' ? 'All departments' : deptName(dept)], ...(s.group !== 'none' ? [['Grouped by', s.group] as [string, string]] : [])],
        filename: nowOnly ? `reberon-stock-levels-${today}` : `reberon-stock-report-${from}-to-${to}`,
        sheets,
      }, { ask });
      if (saved?.how === 'cancelled') return;
      exportDone('Stock report', saved);
      if (empty.length) toast.info(`Nothing to show in: ${empty.join(', ')}`);
      onClose();
    } catch (e) {
      toast.error((e as Error).message === 'Nothing to export' ? 'Nothing to export with these choices' : 'Could not export');
    } finally {
      setBusy(false);
    }
  };

  const FORMATS: { f: ExportFormat; label: string; hint: string; icon: typeof Sheet }[] = [
    { f: 'xlsx', label: 'Excel', hint: 'A tab per report, totals, ready to send', icon: FileSpreadsheet },
    ...(IS_DESKTOP ? [{ f: 'xlsx-open' as const, label: 'Open in Excel', hint: 'Straight into Excel or Calc', icon: FileSpreadsheet }] : []),
    { f: 'pdf', label: 'PDF', hint: 'One branded document to print or file', icon: FileText },
    { f: 'csv', label: 'CSV', hint: 'Plain data (a .zip when several)', icon: Sheet },
  ];

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="xl"
      title="Export stock"
      description="Choose what goes in the file. Your choices are remembered on this computer."
      footer={
        <>
          <span className="mr-auto text-[12px] text-fg-muted">
            {s.reports.length} report{s.reports.length === 1 ? '' : 's'} · {FORMATS.find((f) => f.f === s.format)?.label}
          </span>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          {canSaveAs(s.format) && <Button disabled={busy || !s.reports.length} onClick={() => void run(true)}>Save as…</Button>}
          <Button variant="primary" loading={busy} disabled={!s.reports.length} onClick={() => void run()} icon={<ReceiptText className="size-3.5" />}>
            Export
          </Button>
        </>
      }
    >
      <div className="grid gap-5">
        {/* What */}
        <section>
          <h3 className="mb-2 text-[13px] font-semibold">Reports</h3>
          <div className="grid gap-2 sm:grid-cols-2">
            {[SUMMARY, ...REPORTS].map((r) => {
              const on = s.reports.includes(r.key);
              return (
                <button key={r.key} type="button" onClick={() => toggleReport(r.key)} className={cn('flex items-start gap-3 rounded-xl border-2 p-3 text-left transition', on ? 'border-accent bg-accent/5' : 'border-line hover:border-line-strong')}>
                  <span className={cn('grid size-8 shrink-0 place-items-center rounded-lg', on ? 'bg-accent text-accent-fg' : 'bg-surface-2 text-fg-muted')}>
                    <r.icon className="size-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold">{r.title}</span>
                    <span className="block text-[11.5px] text-fg-muted">{r.hint}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Columns */}
        {chosen.length > 0 && (
          <section>
            <h3 className="mb-2 text-[13px] font-semibold">Columns</h3>
            <div className="grid gap-3">
              {chosen.map((rep) => {
                const cur = s.cols[rep.key] ?? [];
                return (
                  <div key={rep.key} className="rounded-xl border border-line p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-[12.5px] font-semibold">{rep.title}</span>
                      <span className="flex gap-2 text-[11.5px]">
                        <button type="button" className="font-semibold text-accent hover:underline" onClick={() => set('cols', { ...s.cols, [rep.key]: rep.cols.map((c: Col<unknown>) => c.key) })}>All</button>
                        <button type="button" className="font-semibold text-fg-muted hover:underline" onClick={() => set('cols', { ...s.cols, [rep.key]: rep.cols.filter((c: Col<unknown>) => c.on !== false).map((c: Col<unknown>) => c.key) })}>Usual</button>
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {rep.cols.map((c: Col<unknown>) => {
                        const on = cur.includes(c.key);
                        return (
                          <button key={c.key} type="button" onClick={() => toggleCol(rep.key, c.key)} className={cn('rounded-md border px-2 py-1 text-[11.5px] font-medium transition', on ? 'border-fg bg-fg text-bg' : 'border-line text-fg-muted hover:text-fg')}>
                            {c.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* How */}
        <section className="grid gap-4 md:grid-cols-2">
          <div className="grid content-start gap-3">
            <h3 className="text-[13px] font-semibold">Rows</h3>
            <div className="grid grid-cols-2 gap-3">
              <SelectInput label="Group by" value={s.group} onChange={(e) => set('group', e.target.value as Group)}>
                <option value="department">Department, with subtotals</option>
                <option value="category">Category, with subtotals</option>
                <option value="none">No grouping</option>
              </SelectInput>
              <SelectInput label="Order" value={s.sort} onChange={(e) => set('sort', e.target.value as Sort)}>
                <option value="name">A to Z</option>
                <option value="weight">Biggest first (value)</option>
              </SelectInput>
            </div>
            <Switch checked={s.hideZero} onChange={(v) => set('hideZero', v)} label="Leave out items with none in stock" hint="Current stock levels only." />
            {canSeeInventory && <Switch checked={s.assets} onChange={(v) => set('assets', v)} label="Include linen and fixed assets" hint="Towels, sheets, furniture and equipment in the stock lists." />}
          </div>
          <div className="grid content-start gap-3">
            <h3 className="text-[13px] font-semibold">Period and department</h3>
            <div className={cn('grid grid-cols-2 gap-3', !periodNeeded && 'opacity-60')}>
              <TextInput label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              <TextInput label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
            {!periodNeeded && <p className="hint -mt-1">Stock levels and the reorder list are as they stand now.</p>}
            <SelectInput label="Department" value={dept} onChange={(e) => setDept(e.target.value)}>
              {DEPTS.map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </SelectInput>
          </div>
        </section>

        {/* Format */}
        <section>
          <h3 className="mb-2 text-[13px] font-semibold">File</h3>
          <div className={cn('grid gap-2', FORMATS.length === 4 ? 'sm:grid-cols-4' : 'sm:grid-cols-3')}>
            {FORMATS.map((f) => (
              <button key={f.f} type="button" onClick={() => set('format', f.f)} className={cn('flex items-start gap-2.5 rounded-xl border-2 p-3 text-left transition', s.format === f.f ? 'border-accent bg-accent/5' : 'border-line hover:border-line-strong')}>
                <f.icon className="mt-0.5 size-4 shrink-0 text-fg-muted" />
                <span>
                  <span className="block text-[13px] font-semibold">{f.label}</span>
                  <span className="block text-[11px] text-fg-muted">{f.hint}</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      </div>
    </Dialog>
  );
}
