import type { SalesDept } from '@reberon/contracts';

/**
 * Share a bill's total over its lines in proportion to their price, to the last shilling:
 * the shares always add up to the total. Reports and the sales ledger both split bills
 * with this, so a department's figure is the same everywhere (ADR-111).
 */
export function shareTotal(total: bigint, lines: bigint[]): bigint[] {
  if (!lines.length) return [];
  const sum = lines.reduce((a, b) => a + b, 0n);
  if (sum === total) return [...lines];
  if (sum <= 0n) return lines.map((_, i) => (i === 0 ? total : 0n));
  const shares = lines.map((l) => (total * l) / sum);
  const big = lines.reduce((best, l, i) => (l > lines[best]! ? i : best), 0);
  shares[big] = shares[big]! + total - shares.reduce((a, b) => a + b, 0n);
  return shares;
}

/** What each department earned on one bill. A dish on a bar bill belongs to the kitchen. */
export function billByDept(o: {
  totalMinor: bigint;
  outlet: { type: string };
  items: { totalMinor: bigint; item: { category: { outlet: { type: string } } } }[];
}): Map<SalesDept, bigint> {
  const by = new Map<SalesDept, bigint>();
  if (!o.items.length) return by.set(o.outlet.type as SalesDept, o.totalMinor);
  const shares = shareTotal(o.totalMinor, o.items.map((i) => i.totalMinor));
  o.items.forEach((i, n) => {
    const d = i.item.category.outlet.type as SalesDept;
    by.set(d, (by.get(d) ?? 0n) + shares[n]!);
  });
  return by;
}
export const BILL_ITEMS = { select: { itemId: true, itemName: true, quantity: true, totalMinor: true, item: { select: { category: { select: { outlet: { select: { type: true } } } } } } } } as const;
