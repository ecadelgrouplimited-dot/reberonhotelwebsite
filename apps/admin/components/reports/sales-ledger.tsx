'use client';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowDown, ArrowUp, BookOpenCheck, CheckCircle2, FileSpreadsheet, FileText, Search, Sheet, X } from 'lucide-react';
import { toast } from 'sonner';
import { SALES_DEPTS, type SalesDept, type SalesLedgerDTO, type SalesPay } from '@reberon/contracts';
import { get } from '@/lib/api';
import { cn } from '@/lib/cn';
import { exportBook, type Cell, type Column, type ExportFormat, type ExportSpec } from '@/lib/export';
import { money } from '@/lib/money';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { ExportMenu, canSaveAs, exportDone } from '@/components/ui/export-menu';
import { SelectInput, Switch } from '@/components/ui/field';
import { Empty, Pill, Section, Skeleton, Tabs } from '@/components/ui/bits';
import { Delta, Kpi, ShareBars, fmtDay } from './finance-ui';
import { NO_FILTERS, PAY, VIEWS, agg, applyFilters, buildView, comparable, deptLabel, pct, reconcileSpec, reconcileSteps, toSpec, type Cur, type Filters, type View, type ViewKey } from './sales-views';

export const useSales = (from: string, to: string) =>
  useQuery({ queryKey: ['sales-ledger', from, to], queryFn: () => get<SalesLedgerDTO>(`/reports/sales?from=${from}&to=${to}`), enabled: !!from && !!to && from <= to, refetchInterval: 120_000 });
export const periodText = (from: string, to: string) => (from === to ? `${fmtDay(from)} ${from.slice(0, 4)}` : `${fmtDay(from)}${from.slice(0, 4) === to.slice(0, 4) ? '' : ` ${from.slice(0, 4)}`} – ${fmtDay(to)} ${to.slice(0, 4)}`);

export function SalesLedger({ from, to, view, onView, dept }: { from: string; to: string; view: ViewKey; onView: (v: ViewKey) => void; dept?: SalesDept | '' }) {
  const { data: d, isLoading, error } = useSales(from, to);
  const [f, setF] = useState<Filters>({ ...NO_FILTERS, dept: dept ?? '' });
  const [cur, setCur] = useState<Cur>('UGX');
  const [grouped, setGrouped] = useState(true);
  const [exporting, setExporting] = useState(false);
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setF((p) => ({ ...p, [k]: v, ...(k === 'dept' ? { category: '' } : {}) }));
  const q = useDeferredValue(f.q);
  const used = useMemo(() => ({ ...f, q }), [f, q]);

  const rows = useMemo(() => (d ? d.rows.filter((r) => r.currency === cur) : []), [d, cur]);
  const sold = useMemo(() => applyFilters(rows, used).filter((r) => r.state === 'SOLD'), [rows, used]);
  const table = useMemo(() => (d && view !== 'reconcile' ? buildView(view, d, used, cur, grouped) : null), [d, view, used, cur, grouped]);
  const options = useMemo(() => ({
    categories: [...new Set(rows.filter((r) => !f.dept || r.dept === f.dept).map((r) => r.category))].sort(),
    staff: [...new Set(rows.map((r) => r.staff).filter((x): x is string => !!x))].sort(),
    pays: (Object.keys(PAY) as SalesPay[]).filter((p) => rows.some((r) => r.state === 'SOLD' && r.pay === p)),
    depts: SALES_DEPTS.filter((x) => rows.some((r) => r.dept === x.code)),
  }), [rows, f.dept]);

  if (error) return <p className="rounded-xl border border-danger/30 bg-danger/5 px-4 py-3 text-[13px] text-danger">{(error as Error).message}</p>;
  if (isLoading || !d) return <Skeleton className="h-96" />;

  const a = agg(sold);
  const before = comparable(used) && !used.q ? d.previous.filter((p) => p.currency === cur && (!used.dept || p.dept === used.dept) && (!used.category || p.category === used.category)).reduce((x, p) => x + BigInt(p.netMinor), 0n) : null;
  const open = applyFilters(rows, used).filter((r) => r.state === 'OPEN');
  const bad = d.reconciliation.checks.filter((c) => !c.ok);
  const hasUsd = d.rows.some((r) => r.currency === 'USD');
  const period = periodText(d.from, d.to);
  const active = [f.q && `“${f.q}”`, f.dept && deptLabel(f.dept), f.category, f.staff, f.pay && PAY[f.pay], f.discounted && 'Discounted only'].filter(Boolean) as string[];
  const meta: [string, string][] = active.length ? [['Showing', active.join(' · ')]] : [];
  const canGroup = view === 'items' || view === 'lines';
  const spec = (): ExportSpec => (table ? toSpec(table, cur, { subtitle: period, meta, filename: `reberon-sales-${view}-${d.from}-to-${d.to}` }) : { ...reconcileSpec(d, cur, period), filename: `reberon-sales-reconciliation-${d.from}-to-${d.to}` });

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label="Sold" value={money(a.net, cur)} delta={before !== null ? <Delta now={a.net} before={before} label="against the period before" /> : undefined} sub={before !== null ? 'vs the period before' : 'with these filters'} />
        <Kpi label="Items" value={a.qty.toLocaleString('en-GB')} sub={`on ${a.bills.size.toLocaleString('en-GB')} bill${a.bills.size === 1 ? '' : 's'} and stays`} />
        <Kpi label="Bill discounts" value={money(a.disc, cur)} sub={a.gross ? `${pct(a.disc, a.gross)}% of the price` : ''} />
        <Kpi label="Margin over stock cost" value={a.costed ? `${pct(a.costed - a.cost, a.costed)}%` : '—'} sub={a.costed ? `known for ${pct(a.costed, a.net) ?? 0}% of sales` : 'no items with a stock cost'} />
        <Kpi label="Not paid yet" value={money(agg(open).net, cur)} tone={open.length ? 'bad' : 'good'} sub={`${agg(open).bills.size} open bill${agg(open).bills.size === 1 ? '' : 's'}, not counted`} />
      </div>

      <button type="button" onClick={() => onView('reconcile')} className={cn('flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-xl border px-4 py-2.5 text-left text-[12.5px] transition', bad.length ? 'border-warning/40 bg-warning/5 hover:border-warning' : 'border-success/30 bg-success/5 hover:border-success')}>
        {bad.length ? <AlertTriangle className="size-4 shrink-0 text-warning" /> : <CheckCircle2 className="size-4 shrink-0 text-success" />}
        <b>{d.reconciliation.checks.slice(0, 3).every((c) => c.ok) ? 'Sales agree with the revenue and cash reports' : 'Sales and the reports don’t agree'}</b>
        <span className="text-fg-muted">{bad.length ? `${bad.length} thing${bad.length === 1 ? '' : 's'} to check: ${bad.map((c) => c.title.replace(/^./, (x) => x.toLowerCase())).join('; ')}` : 'Nothing to check.'}</span>
      </button>

      <Tabs value={view} onChange={onView} items={VIEWS.map((v) => ({ value: v.key, label: v.label, count: v.key === 'reconcile' && bad.length ? bad.length : undefined }))} className="no-print" />

      <div className="flex flex-wrap items-end gap-2">
        {view !== 'reconcile' && (
          <>
            <div className="relative min-w-0 flex-1 basis-56">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" />
              <input data-search className="input w-full pl-8" placeholder="Item, bill, receipt, guest, table or staff" aria-label="Search sales" value={f.q} onChange={(e) => set('q', e.target.value)} />
            </div>
            <SelectInput aria-label="Department" value={f.dept} onChange={(e) => set('dept', e.target.value as SalesDept | '')}>
              <option value="">All departments</option>
              {options.depts.map((x) => <option key={x.code} value={x.code}>{x.label}</option>)}
            </SelectInput>
            <SelectInput aria-label="Category" value={f.category} onChange={(e) => set('category', e.target.value)}>
              <option value="">All categories</option>
              {options.categories.map((c) => <option key={c}>{c}</option>)}
            </SelectInput>
            {view !== 'unsold' && (
              <>
                <SelectInput aria-label="Paid by" value={f.pay} onChange={(e) => set('pay', e.target.value as SalesPay | '')}>
                  <option value="">Any payment</option>
                  {options.pays.map((p) => <option key={p} value={p}>{PAY[p]}</option>)}
                </SelectInput>
                <SelectInput aria-label="Rung up by" value={f.staff} onChange={(e) => set('staff', e.target.value)}>
                  <option value="">All staff</option>
                  {options.staff.map((s) => <option key={s}>{s}</option>)}
                </SelectInput>
                <Toggle on={f.discounted} onClick={() => set('discounted', !f.discounted)}>Discounted</Toggle>
              </>
            )}
            {canGroup && <Toggle on={grouped} onClick={() => setGrouped((v) => !v)}>Group by department</Toggle>}
            {active.length > 0 && <Button size="md" variant="ghost" icon={<X className="size-3.5" />} onClick={() => setF(NO_FILTERS)}>Clear</Button>}
          </>
        )}
        {hasUsd && (
          <div className="flex rounded-lg border border-line bg-surface p-0.5 text-xs" role="group" aria-label="Currency">
            {(['UGX', 'USD'] as const).map((c) => <button key={c} type="button" aria-pressed={cur === c} onClick={() => setCur(c)} className={cn('rounded-md px-2.5 py-1 font-medium', cur === c ? 'bg-fg text-bg' : 'text-fg-muted')}>{c}</button>)}
          </div>
        )}
        <div className="ml-auto">
          <ExportMenu spec={spec} size="md" more={[{ label: 'Full sales book…', hint: 'Choose the tables, one file', icon: BookOpenCheck, onSelect: () => setExporting(true) }]} />
        </div>
      </div>
      <p className="-mt-1 text-[12px] text-fg-muted">{VIEWS.find((v) => v.key === view)?.hint}</p>

      {view === 'departments' && sold.length > 0 && (
        <Section title="Share of sales" description={period}>
          <ShareBars rows={SALES_DEPTS.map((x) => ({ x, v: agg(sold.filter((r) => r.dept === x.code)) })).filter((g) => g.v.bills.size).sort((p, n) => Number(n.v.net - p.v.net)).map((g) => ({ label: g.x.label, value: Number(g.v.net), display: <>{money(g.v.net, cur)} <span className="text-fg-subtle">({pct(g.v.net, a.net) ?? 0}%)</span></>, sub: `${g.v.qty.toLocaleString('en-GB')} item${g.v.qty === 1 ? '' : 's'}` }))} />
        </Section>
      )}

      {view === 'reconcile' ? <Reconcile d={d} cur={cur} onBill={(ref, voidOrOpen) => { setF({ ...NO_FILTERS, q: ref }); onView(voidOrOpen ? 'unpaid' : 'lines'); }} /> : table && <LedgerTable key={view} v={table} />}
      {(view === 'items' || view === 'departments') && <p className="text-[11px] text-fg-subtle">Margin uses today’s average stock cost, and only counts items linked to stock or with a full recipe. Room nights are counted on the night slept, bills on the day they were paid.</p>}
      <BookDialog open={exporting} onClose={() => setExporting(false)} d={d} f={used} filtersOn={active.length > 0} grouped={grouped} period={period} />
    </div>
  );
}

function Toggle({ on, onClick, children }: { on: boolean; onClick: () => void; children: string }) {
  return <button type="button" aria-pressed={on} onClick={onClick} className={cn('h-8 whitespace-nowrap rounded-lg border px-2.5 text-[12px] font-medium transition', on ? 'border-fg bg-fg text-bg' : 'border-line bg-surface text-fg-muted hover:text-fg')}>{children}</button>;
}

const isMoney = (c: Cell): c is { money: string | bigint | number | null | undefined; currency: string } => !!c && typeof c === 'object';
const weight = (c: Cell): number | string | null => (isMoney(c) ? (c.money === null || c.money === undefined ? null : Number(c.money)) : typeof c === 'number' ? c : c === '' || c === null || c === undefined ? null : String(c).toLowerCase());
const PAGE = 150;

function LedgerTable({ v }: { v: View }) {
  const [sort, setSort] = useState<{ i: number; dir: 1 | -1 } | null>(null);
  const [shown, setShown] = useState(PAGE);
  useEffect(() => setShown(PAGE), [v]);
  const right = (c: Column) => c.kind === 'number' || c.kind === 'money' || c.kind === 'percent';
  const groups = useMemo(() => {
    if (!sort || !v.columns[sort.i]) return v.groups;
    return v.groups.map((g) => ({
      ...g,
      rows: [...g.rows].sort((a, b) => {
        const x = weight(a.cells[sort.i]);
        const y = weight(b.cells[sort.i]);
        if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1; // blanks last, either way round
        return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * sort.dir;
      }),
    }));
  }, [v, sort]);
  const total = v.groups.reduce((a, g) => a + g.rows.length, 0);
  if (!total) return <Empty title="Nothing here" body={v.empty} />;

  const show = (c: Cell, i: number) => {
    const col = v.columns[i]!;
    if (isMoney(c)) return c.money === null || c.money === undefined ? '' : <span className={cn(BigInt(c.money) === 0n && 'text-fg-subtle', BigInt(c.money) < 0n && 'text-danger')}>{money(c.money, c.currency)}</span>;
    if (typeof c === 'number') return col.kind === 'percent' ? <span className={cn(col.label === 'Change' && (c > 0 ? 'text-success' : c < 0 && 'text-danger'))}>{col.label === 'Change' && c > 0 ? '+' : ''}{c}%</span> : <span className={cn(col.label === 'Change' && (c > 0 ? 'text-success' : c < 0 && 'text-danger'))}>{col.label === 'Change' && c > 0 ? '+' : ''}{c.toLocaleString('en-GB')}</span>;
    if (typeof c === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c)) return fmtDay(c);
    return c === null || c === undefined ? '' : String(c);
  };
  const cls = (i: number, first: boolean) => cn('px-3 py-2 align-top', right(v.columns[i]!) ? 'whitespace-nowrap text-right tabular' : v.columns[i]!.label === 'Items' ? 'min-w-64' : 'whitespace-nowrap', first && 'sticky left-0 bg-surface');
  let left = shown;
  return (
    <div className="card overflow-hidden">
      <div className="scrollbar-thin max-h-[70vh] overflow-auto">
        <table className="w-full text-left text-xs">
          <thead className="sticky top-0 z-10 bg-surface text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle shadow-[0_1px_0_var(--line)]">
            <tr>
              {v.columns.map((c, i) => (
                <th key={i} className={cn('px-3 py-2', right(c) && 'text-right', i === 0 && 'sticky left-0 bg-surface')} aria-sort={sort?.i === i ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
                  <button type="button" onClick={() => setSort((s) => (s?.i === i ? (s.dir === (right(c) ? -1 : 1) ? { i, dir: right(c) ? 1 : -1 } : null) : { i, dir: right(c) ? -1 : 1 }))} className="inline-flex items-center gap-1 whitespace-nowrap uppercase tracking-wider hover:text-fg">
                    {c.label}{sort?.i === i && (sort.dir === 1 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          {groups.map((g, gi) => {
            const part = g.rows.slice(0, Math.max(0, left));
            left -= g.rows.length;
            if (!part.length) return null;
            return (
              <tbody key={g.title || gi} className="divide-y divide-line border-b border-line">
                {g.title && <tr className="bg-surface-2/60"><th colSpan={v.columns.length} className="px-3 py-1.5 text-left"><span className="sticky left-3 text-[12px] font-semibold">{g.title} <span className="font-normal text-fg-subtle">{g.rows.length}</span></span></th></tr>}
                {part.map((r) => (
                  <tr key={r.key} className="hover:bg-surface-2/40">
                    {r.cells.map((c, i) => <td key={i} className={cls(i, i === 0)}>{r.href && v.columns[i]!.label === 'Bill' ? <Link href={r.href} className="font-medium hover:underline">{show(c, i)}</Link> : show(c, i)}</td>)}
                  </tr>
                ))}
                {g.totals && part.length === g.rows.length && <tr className="font-semibold">{g.totals.map((c, i) => <td key={i} className={cls(i, i === 0)}>{show(c, i)}</td>)}</tr>}
              </tbody>
            );
          })}
          {v.totals && <tfoot className="sticky bottom-0 bg-surface font-bold shadow-[0_-1px_0_var(--line-strong)]"><tr>{v.totals.map((c, i) => <td key={i} className={cls(i, i === 0)}>{show(c, i)}</td>)}</tr></tfoot>}
        </table>
      </div>
      {total > shown && (
        <div className="flex items-center justify-center gap-3 border-t border-line px-3 py-2 text-[12px] text-fg-muted">
          {shown.toLocaleString('en-GB')} of {total.toLocaleString('en-GB')} rows shown; totals and exports cover them all
          <Button size="sm" onClick={() => setShown((s) => s + PAGE * 4)}>Show more</Button>
        </div>
      )}
    </div>
  );
}

function Reconcile({ d, cur, onBill }: { d: SalesLedgerDTO; cur: Cur; onBill: (ref: string, unpaid: boolean) => void }) {
  const r = d.reconciliation;
  const depts = r.departments.filter((x) => x.ledger[cur] !== '0' || x.report[cur] !== '0');
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <Section title="From sales to money" description="What was sold, followed through to what was collected">
        <table className="w-full text-xs">
          <tbody className="divide-y divide-line">
            {reconcileSteps(d, cur).map((s) => (
              <tr key={s.label} className={cn(s.strong && 'bg-surface-2/40 font-semibold')}>
                <td className="px-2 py-2">{s.label}{s.note && <span className="block text-[11px] font-normal text-fg-muted">{s.note}</span>}</td>
                <td className={cn('whitespace-nowrap px-2 py-2 text-right align-top tabular', s.label === 'Difference' && (s.amount === 0n ? 'text-success' : 'text-danger'))}>{s.amount < 0n ? '−' : ''}{money(s.amount < 0n ? -s.amount : s.amount, cur)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
      <div className="grid content-start gap-4">
        <Section title="Checks" description="Press a bill number to see it in the ledger">
          <ul className="grid gap-3">
            {r.checks.map((c) => (
              <li key={c.key} className="flex gap-2.5 text-[12.5px]">
                {c.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-label="OK" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-label="Check" />}
                <div className="min-w-0">
                  <b className="block">{c.title}</b>
                  <span className="text-fg-muted">{c.detail}</span>
                  {c.refs.length > 0 && (
                    <span className="mt-1.5 flex flex-wrap gap-1">
                      {c.refs.slice(0, 24).map((x) => <button key={x} type="button" onClick={() => onBill(x, c.key === 'open' || c.key === 'voided')} className="rounded-md border border-line px-1.5 py-0.5 font-mono text-[11px] text-fg-muted hover:border-line-strong hover:text-fg">{x}</button>)}
                      {c.refs.length > 24 && <span className="px-1 py-0.5 text-[11px] text-fg-subtle">and {c.refs.length - 24} more</span>}
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </Section>
        <Section title="Department by department" description="This ledger against the revenue report">
          <ul className="divide-y divide-line text-xs">
            {depts.map((x) => (
              <li key={x.dept} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="font-medium">{deptLabel(x.dept)}</span>
                <span className="flex items-center gap-2 tabular">{money(x.ledger[cur], cur)}{x.ok ? <Pill tone="green">Agrees</Pill> : <Pill tone="red">Report: {money(x.report[cur], cur)}</Pill>}</span>
              </li>
            ))}
            {!depts.length && <li className="py-2 text-fg-muted">Nothing sold in {cur}.</li>}
          </ul>
        </Section>
      </div>
    </div>
  );
}

const BOOK_KEY = 'rb:sales-book';
const BOOK_DEFAULT: ViewKey[] = ['reconcile', 'departments', 'items', 'days', 'pay', 'lines'];
const FORMATS: { f: ExportFormat; label: string; hint: string; icon: typeof Sheet }[] = [
  { f: 'xlsx', label: 'Excel', hint: 'A tab per table, with totals', icon: FileSpreadsheet },
  { f: 'pdf', label: 'PDF', hint: 'One document to print or file', icon: FileText },
  { f: 'csv', label: 'CSV', hint: 'Plain data, in a .zip', icon: Sheet },
];

function BookDialog({ open, onClose, d, f, filtersOn, grouped, period }: { open: boolean; onClose: () => void; d: SalesLedgerDTO; f: Filters; filtersOn: boolean; grouped: boolean; period: string }) {
  const [picked, setPicked] = useState<ViewKey[]>(BOOK_DEFAULT);
  const [format, setFormat] = useState<ExportFormat>('xlsx');
  const [useFilters, setUseFilters] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem(BOOK_KEY) ?? 'null') as { picked?: ViewKey[]; format?: ExportFormat } | null;
      if (s?.picked) setPicked(s.picked.filter((k) => VIEWS.some((v) => v.key === k)));
      if (s?.format) setFormat(s.format);
    } catch {
      /* first time */
    }
  }, []);
  const run = async (ask = false) => {
    setBusy(true);
    try {
      localStorage.setItem(BOOK_KEY, JSON.stringify({ picked, format }));
      const used = useFilters ? f : NO_FILTERS;
      const curs: Cur[] = d.rows.some((r) => r.currency === 'USD') ? ['UGX', 'USD'] : ['UGX'];
      const sheets = VIEWS.filter((v) => picked.includes(v.key)).flatMap((v) => curs.map((c) => (v.key === 'reconcile' ? reconcileSpec(d, c, period) : toSpec(buildView(v.key, d, used, c, grouped), c, { subtitle: period, tab: v.label }))));
      const r = await exportBook(format, { title: 'Sales ledger', subtitle: period, meta: filtersOn && useFilters ? [['Showing', 'Filtered as on screen']] : [['Showing', 'All sales']], filename: `reberon-sales-ledger-${d.from}-to-${d.to}`, sheets }, { ask });
      if (r?.how === 'cancelled') return;
      exportDone('Sales ledger', r);
      onClose();
    } catch (e) {
      toast.error((e as Error).message === 'Nothing to export' ? 'Nothing to export with these choices' : `Could not export: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open} onClose={onClose} size="lg" title="Full sales book" description={`${period}. Your choices are remembered on this computer.`}
      footer={<><span className="mr-auto text-[12px] text-fg-muted">{picked.length} table{picked.length === 1 ? '' : 's'}</span><Button variant="ghost" onClick={onClose}>Cancel</Button>{canSaveAs(format) && <Button disabled={busy || !picked.length} onClick={() => void run(true)}>Save as…</Button>}<Button variant="primary" loading={busy} disabled={!picked.length} onClick={() => void run()}>Export</Button></>}
    >
      <div className="grid gap-5">
        <div className="grid gap-2 sm:grid-cols-2">
          {VIEWS.map((v) => {
            const on = picked.includes(v.key);
            return (
              <button key={v.key} type="button" aria-pressed={on} onClick={() => setPicked((p) => (on ? p.filter((x) => x !== v.key) : [...p, v.key]))} className={cn('rounded-xl border-2 p-3 text-left transition', on ? 'border-accent bg-accent/5' : 'border-line hover:border-line-strong')}>
                <span className="block text-[13px] font-semibold">{v.label}</span>
                <span className="block text-[11.5px] text-fg-muted">{v.hint}</span>
              </button>
            );
          })}
        </div>
        {filtersOn && <Switch checked={useFilters} onChange={setUseFilters} label="Keep the filters from the screen" hint="Reconcile always covers everything." />}
        <div className="grid gap-2 sm:grid-cols-3">
          {FORMATS.map((x) => (
            <button key={x.f} type="button" aria-pressed={format === x.f} onClick={() => setFormat(x.f)} className={cn('flex items-start gap-2.5 rounded-xl border-2 p-3 text-left transition', format === x.f ? 'border-accent bg-accent/5' : 'border-line hover:border-line-strong')}>
              <x.icon className="mt-0.5 size-4 shrink-0 text-fg-muted" />
              <span><span className="block text-[13px] font-semibold">{x.label}</span><span className="block text-[11px] text-fg-muted">{x.hint}</span></span>
            </button>
          ))}
        </div>
      </div>
    </Dialog>
  );
}
