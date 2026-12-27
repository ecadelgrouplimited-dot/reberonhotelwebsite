'use client';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { SALES_DEPTS, type SalesLedgerDTO } from '@reberon/contracts';
import { m, type Cell } from '@/lib/export';
import { money } from '@/lib/money';
import { Section, Skeleton } from '@/components/ui/bits';
import { Delta } from './finance-ui';
import { useSales } from './sales-ledger';
import { agg, deptLabel } from './sales-views';

const byItem = (rows: SalesLedgerDTO['rows']) => {
  const map = new Map<string, { item: string; qty: number; net: bigint; currency: 'UGX' | 'USD'; dept: SalesLedgerDTO['rows'][number]['dept'] }>();
  for (const r of rows) {
    const k = `${r.itemKey}|${r.currency}`;
    const x = map.get(k) ?? { item: r.item, qty: 0, net: 0n, currency: r.currency, dept: r.dept };
    x.qty += r.quantity;
    x.net += BigInt(r.netMinor);
    map.set(k, x);
  }
  return [...map.values()].sort((a, b) => (a.net > b.net ? -1 : a.net < b.net ? 1 : b.qty - a.qty));
};
/** The day's items for the brief's own export. */
export const soldRows = (d?: SalesLedgerDTO): Cell[][] =>
  d ? byItem(d.rows.filter((r) => r.state === 'SOLD')).map((x) => ['Sold', deptLabel(x.dept), x.item, `${x.qty}`, d.from, m(x.net, x.currency)]) : [];

/** Owner Brief: what each department sold on the day, item by item, and whether it matches the money. */
export function SoldToday({ date }: { date: string }) {
  const { data: d } = useSales(date, date);
  if (!d) return <Skeleton className="h-40" />;
  const sold = d.rows.filter((r) => r.state === 'SOLD');
  const open = d.rows.filter((r) => r.state === 'OPEN' && r.currency === 'UGX');
  const link = (view: string, dept = '') => `/sales-ledger?from=${date}&to=${date}&view=${view}${dept ? `&dept=${dept}` : ''}`;
  const bad = d.reconciliation.checks.filter((c) => !c.ok);
  return (
    <Section title="What was sold" description="Every department, against the day before" actions={<Link href={link('items')} className="whitespace-nowrap text-xs font-medium text-brand hover:underline">Sales ledger →</Link>}>
      {!sold.length ? <p className="py-4 text-center text-xs text-fg-muted">Nothing sold on this day yet.</p> : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {SALES_DEPTS.map(({ code, label }) => {
            const mine = sold.filter((r) => r.dept === code);
            if (!mine.length) return null;
            const ugx = agg(mine.filter((r) => r.currency === 'UGX'));
            const usd = agg(mine.filter((r) => r.currency === 'USD'));
            const before = d.previous.filter((p) => p.dept === code && p.currency === 'UGX').reduce((a, p) => a + BigInt(p.netMinor), 0n);
            const items = byItem(mine);
            return (
              <Link key={code} href={link('items', code)} className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-2 rounded-xl border border-line p-3 transition hover:border-line-strong">
                <span className="flex items-center justify-between gap-2 text-[12px] font-semibold">{label}<Delta now={ugx.net} before={before} label="against the day before" /></span>
                <span className="text-lg font-bold leading-tight tabular">{money(ugx.net, 'UGX')}{usd.net > 0n && <span className="text-[13px]"> + {money(usd.net, 'USD')}</span>}</span>
                <span className="grid grid-cols-[minmax(0,1fr)] gap-1 text-[12px]">
                  {items.slice(0, 5).map((x) => <span key={`${x.item}${x.currency}`} className="flex justify-between gap-3"><span className="min-w-0 truncate"><b className="tabular">{x.qty}</b> × {x.item}</span><span className="shrink-0 tabular text-fg-muted">{money(x.net, x.currency)}</span></span>)}
                  {items.length > 5 && <span className="text-fg-subtle">and {items.length - 5} more</span>}
                </span>
              </Link>
            );
          })}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line pt-3 text-[12px]">
        <Link href={link('reconcile')} className="flex items-center gap-1.5 font-medium hover:underline">
          {bad.length ? <AlertTriangle className="size-3.5 text-warning" /> : <CheckCircle2 className="size-3.5 text-success" />}
          {bad.length ? `${bad.length} thing${bad.length === 1 ? '' : 's'} to check` : 'Sales match the money collected'}
        </Link>
        {open.length > 0 && <Link href={link('unpaid')} className="text-danger hover:underline">{money(agg(open).net, 'UGX')} on {agg(open).bills.size} bill{agg(open).bills.size === 1 ? '' : 's'} not paid yet</Link>}
      </div>
    </Section>
  );
}
