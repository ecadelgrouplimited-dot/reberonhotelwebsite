'use client';

import { Suspense, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import * as SI from 'lucide-react';
import { Check, Printer, RefreshCw, Search, Trash2 } from 'lucide-react';
import type { InventoryDashboardDTO, MenuRecipeDTO, StockInsightDTO, StockReconDTO, StockReconItemDTO } from '@reberon/contracts';
import { ApiError, get, post } from '@/lib/api';
import { useCan } from '@/lib/providers';
import { money } from '@/lib/money';
import { cn } from '@/lib/cn';
import { m, type Cell } from '@/lib/export';
import { Button } from '@/components/ui/button';
import { Empty, PageHeader, Pill, Skeleton } from '@/components/ui/bits';
import { SelectInput, TextInput } from '@/components/ui/field';
import { ExportMenu } from '@/components/ui/export-menu';
import { StockExportDialog } from '@/components/stock/stock-export';
import { useScreenActions } from '@/components/os/screen-actions';
import { DataTable, Kpi, ShareBars, big, compact, fmtDay, mm } from '@/components/reports/finance-ui';
import { AskPanel, Explain, ItemDrawer, RecipeDialog, STATUS, WasteDialog, pct, printStockReport, qty } from '@/components/stock/stock-ui';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date());
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const monthStart = (d: string) => `${d.slice(0, 8)}01`;

const PERIODS = {
  yesterday: { label: 'Yesterday', range: () => [plus(today(), -1), plus(today(), -1)] },
  week: { label: 'Last 7 days', range: () => [plus(today(), -6), today()] },
  month: { label: 'Month to date', range: () => [monthStart(today()), today()] },
  lastMonth: { label: 'Last month', range: () => [monthStart(plus(monthStart(today()), -1)), plus(monthStart(today()), -1)] },
  last30: { label: 'Last 30 days', range: () => [plus(today(), -29), today()] },
  last90: { label: 'Last 90 days', range: () => [plus(today(), -89), today()] },
} as const;
type Period = keyof typeof PERIODS | 'custom';

const TABS = [
  { id: 'OVERVIEW', label: 'Overview', hint: 'Bought → should have used → actually used → missing. The whole period on one screen.' },
  { id: 'ITEMS', label: 'Item by item', hint: 'Every stock item reconciled. Click a row for its full story: purchases, prices, suppliers and every movement.' },
  { id: 'PRICES', label: 'Prices paid', hint: 'What we paid per unit this period against the period before. Rising prices eat margin quietly.' },
  { id: 'MENU', label: 'Menu & recipes', hint: 'What each dish or drink costs to make, what it sells for and what it earns. Recipes are what make the reconciliation possible.' },
  { id: 'ASK', label: 'Reberon Intelligence', hint: 'Ask in plain words. Reberon Intelligence reads only these figures and explains them — it never changes anything.' },
] as const;
type Tab = (typeof TABS)[number]['id'];

const DEPTS = [
  ['', 'All departments'],
  ['KITCHEN', 'Kitchen'],
  ['BAR', 'Bar & Lounge'],
  ['HOUSEKEEPING', 'Housekeeping'],
  ['HEALTH_CLUB', 'Health Club & Spa'],
  ['MAINTENANCE', 'Maintenance'],
  ['FRONT_DESK', 'Front Desk'],
] as const;

const SEV: Record<StockInsightDTO['severity'], { tone: 'red' | 'amber' | 'blue'; label: string }> = {
  BAD: { tone: 'red', label: 'Act' },
  WARN: { tone: 'amber', label: 'Watch' },
  INFO: { tone: 'blue', label: 'Note' },
};

function StockIntelligence() {
  const can = useCan();
  const qc = useQueryClient();
  const router = useRouter();
  const params = useSearchParams();
  const tab = (TABS.find((t) => t.id === params.get('tab'))?.id ?? 'OVERVIEW') as Tab;
  const setTab = (t: Tab) => router.replace(`/stock-intelligence?tab=${t}`, { scroll: false });
  const [period, setPeriod] = useState<Period>('month');
  const [custom, setCustom] = useState({ from: plus(today(), -30), to: today() });
  const [dept, setDept] = useState('');
  const [openItem, setOpenItem] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ id: string; name: string } | null>(null);
  const [recipe, setRecipe] = useState<MenuRecipeDTO | null>(null);
  const [wasteOpen, setWasteOpen] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [exporting, setExporting] = useState<{ only?: string[] } | null>(null);
  const canStore = can('inventory:manage');

  const [from, to] = period === 'custom' ? [custom.from, custom.to] : PERIODS[period].range();
  const { data: r, isLoading, isFetching, error } = useQuery({
    queryKey: ['stock', 'recon', from, to, dept],
    queryFn: () => get<StockReconDTO>(`/stock/reconciliation?from=${from}&to=${to}${dept ? `&department=${dept}` : ''}`),
    enabled: from <= to,
    placeholderData: (p) => p,
  });
  const { data: inv } = useQuery({ queryKey: ['inventory'], queryFn: () => get<InventoryDashboardDTO>('/inventory'), enabled: canStore || tab === 'MENU' });

  const refresh = useMutation({
    mutationFn: () => post<{ count: number }>('/stock/insights/refresh', { from, to }),
    onSuccess: (x) => {
      toast.success(`Checked again · ${x.count} finding(s)`);
      qc.invalidateQueries({ queryKey: ['stock'] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not check'),
  });

  const print = async (withSummary: boolean) => {
    if (!r) return;
    setPrinting(true);
    try {
      await printStockReport(r, { department: dept || undefined, withSummary });
    } finally {
      setPrinting(false);
    }
  };

  const ask = (id: string, name: string) => {
    setOpenItem(null);
    setFocus({ id, name });
    setTab('ASK');
  };

  useScreenActions('Stock intelligence', [
    ...TABS.map((t, i) => ({ label: t.label, icon: SI.LayoutList, key: String(i + 1), onSelect: () => setTab(t.id) })),
    { kind: 'separator' as const },
    { label: 'Print the stock report', icon: SI.Printer, key: 'p', onSelect: () => void print(true) },
    ...(canStore ? [{ label: 'Record waste', icon: SI.Trash2, key: 'w', onSelect: () => setWasteOpen(true) }] : []),
    { label: 'Check for problems now', icon: SI.RefreshCw, key: 'r', onSelect: () => refresh.mutate() },
  ]);

  const exportSpec = () => {
    if (!r) return null;
    const rows: Cell[][] = r.items
      .filter((i) => i.status !== 'NO_DATA')
      .map((i) => [
        i.name,
        i.department,
        i.unit,
        i.opening,
        i.received,
        m(i.receivedValueMinor, i.currency),
        i.shouldUse,
        i.wasted,
        i.expectedClosing,
        i.closing,
        i.closingCounted ? 'counted' : 'estimate',
        i.closingCounted ? i.gap : '',
        i.closingCounted ? m(i.gapValueMinor, i.currency) : '',
        m(i.avgCostMinor, i.currency),
        i.price.changePercent ?? '',
        m(i.revenueMinor, i.currency),
        STATUS[i.status].label,
        i.story,
      ]);
    return {
      title: 'Stock reconciliation',
      subtitle: `${fmtDay(r.from)} – ${fmtDay(r.to)} ${r.to.slice(0, 4)}`,
      filename: `reberon-stock-${r.from}-to-${r.to}`,
      orientation: 'landscape' as const,
      columns: ['Item', 'Department', 'Unit', { label: 'Opening', kind: 'number' as const }, { label: 'Bought', kind: 'number' as const }, { label: 'Bought value', kind: 'money' as const }, { label: 'Sales say used', kind: 'number' as const }, { label: 'Waste', kind: 'number' as const }, { label: 'Should be left', kind: 'number' as const }, { label: 'Closing', kind: 'number' as const }, 'Closing is', { label: 'Gap', kind: 'number' as const }, { label: 'Gap value', kind: 'money' as const }, { label: 'Avg cost', kind: 'money' as const }, { label: 'Price change %', kind: 'number' as const }, { label: 'Earned from it', kind: 'money' as const }, 'Status', { label: 'Story', width: 60 }],
      rows,
    };
  };

  return (
    <div className="fade-in">
      <PageHeader
        title="Stock intelligence"
        description="Where every bag, bottle and kilo went — what it cost, what it earned and what cannot be explained. UGX and USD never mixed."
        actions={
          <div className="no-print flex flex-wrap items-center gap-2">
            {canStore && (
              <Button variant="secondary" size="sm" icon={<Trash2 className="size-3.5" />} onClick={() => setWasteOpen(true)}>
                Record waste
              </Button>
            )}
            <Button variant="secondary" size="sm" icon={<RefreshCw className="size-3.5" />} loading={refresh.isPending} onClick={() => refresh.mutate()}>
              Check now
            </Button>
            <ExportMenu
              spec={exportSpec}
              disabled={!r}
              more={[
                { label: 'Custom export…', hint: 'Choose reports, columns, grouping and file', icon: SI.SlidersHorizontal, onSelect: () => setExporting({}) },
                { label: 'Current stock levels', hint: 'What is in the store now, with values', icon: SI.Boxes, onSelect: () => setExporting({ only: ['stock'] }) },
                { label: 'Reorder list', hint: 'Items at or below their reorder level', icon: SI.ShoppingCart, onSelect: () => setExporting({ only: ['reorder'] }) },
              ]}
            />
            <Button variant="primary" size="sm" icon={<Printer className="size-3.5" />} loading={printing} disabled={!r} onClick={() => void print(true)}>
              Print report
            </Button>
          </div>
        }
      />

      <div className="no-print sticky top-0 z-10 -mx-1 mb-4 grid gap-3 border-b border-line bg-bg/95 px-1 pb-3.5 pt-1 backdrop-blur">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap rounded-lg border border-line bg-surface p-0.5 text-xs">
            {(Object.keys(PERIODS) as (keyof typeof PERIODS)[]).map((k) => (
              <button key={k} type="button" onClick={() => setPeriod(k)} className={cn('rounded-md px-2.5 py-1 font-medium transition', period === k ? 'bg-fg text-bg' : 'text-fg-muted hover:text-fg')}>
                {PERIODS[k].label}
              </button>
            ))}
            <button type="button" onClick={() => setPeriod('custom')} className={cn('rounded-md px-2.5 py-1 font-medium transition', period === 'custom' ? 'bg-fg text-bg' : 'text-fg-muted hover:text-fg')}>
              Custom
            </button>
          </div>
          {period === 'custom' && (
            <div className="flex items-center gap-2">
              <TextInput type="date" aria-label="From" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
              <span className="text-xs text-fg-muted">to</span>
              <TextInput type="date" aria-label="To" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
            </div>
          )}
          <div className="ml-auto w-48">
            <SelectInput aria-label="Department" value={dept} onChange={(e) => setDept(e.target.value)}>
              {DEPTS.map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </SelectInput>
          </div>
        </div>
        <div className="flex flex-wrap gap-1 text-xs font-semibold">
          {TABS.map((t) => (
            <button key={t.id} type="button" onClick={() => setTab(t.id)} aria-pressed={tab === t.id} className={cn('inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 transition', tab === t.id ? (t.id === 'ASK' ? 'border-accent bg-accent text-white' : 'border-fg bg-fg text-bg') : t.id === 'ASK' ? 'border-accent/40 bg-accent/10 text-accent hover:bg-accent/15' : 'border-line bg-surface text-fg-muted hover:text-fg')}>
              {t.id === 'ASK' && <SI.Sparkles className="size-3.5" />}
              {t.label}
              {t.id === 'ITEMS' && r && r.totals.itemsWithGap > 0 && <span className="ml-1.5 rounded-full bg-danger px-1.5 text-[10px] text-white">{r.totals.itemsWithGap}</span>}
              {t.id === 'MENU' && r && r.totals.menuItemsWithoutRecipe > 0 && <span className="ml-1.5 rounded-full bg-warning px-1.5 text-[10px] text-white">{r.totals.menuItemsWithoutRecipe}</span>}
            </button>
          ))}
        </div>
        <p className="text-[12px] text-fg-muted">{TABS.find((t) => t.id === tab)?.hint}</p>
      </div>

      {error && <p className="mb-4 rounded-xl border border-danger/30 bg-danger/5 px-4 py-3 text-[13px] text-danger">{(error as Error).message}</p>}
      {tab === 'ASK' ? (
        <AskPanel from={from} to={to} recon={r} focus={focus} onClearFocus={() => setFocus(null)} />
      ) : isLoading || !r ? (
        <Skeleton className="h-96" />
      ) : (
        <div className={cn('grid gap-5 transition-opacity', isFetching && 'opacity-60')}>
          {tab === 'OVERVIEW' && <Overview r={r} onItem={setOpenItem} goTab={setTab} />}
          {tab === 'ITEMS' && <Items r={r} onItem={setOpenItem} />}
          {tab === 'PRICES' && <Prices r={r} onItem={setOpenItem} />}
          {tab === 'MENU' && <Menu r={r} canEdit={canStore} onEdit={setRecipe} />}
          <p className="text-[11px] text-fg-subtle">
            Reconciled {new Date(r.generatedAt).toLocaleString('en-GB', { timeZone: 'Africa/Kampala' })} (Kampala). Findings are re-checked every night at 00:30.
          </p>
        </div>
      )}

      <ItemDrawer itemId={openItem} from={from} to={to} onClose={() => setOpenItem(null)} onAsk={can('reports:read') ? ask : undefined} />
      <RecipeDialog item={recipe} stock={inv?.items ?? []} onClose={() => setRecipe(null)} />
      <WasteDialog open={wasteOpen} stock={inv?.items ?? []} onClose={() => setWasteOpen(false)} />
      <StockExportDialog open={!!exporting} onClose={() => setExporting(null)} only={exporting?.only} from={from} to={to} dept={dept} canSeeInventory={canStore} />
    </div>
  );
}

/* ───────── Overview ───────── */

function Overview({ r, onItem, goTab }: { r: StockReconDTO; onItem: (id: string) => void; goTab: (t: Tab) => void }) {
  const qc = useQueryClient();
  const T = r.totals;
  const ack = useMutation({
    mutationFn: (id: string) => post(`/stock/insights/${id}/acknowledge`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['stock'] }),
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not mark it seen'),
  });
  const open = r.insights.filter((i) => !i.acknowledgedAt);
  const seen = r.insights.filter((i) => i.acknowledgedAt);
  const bought = r.items.filter((i) => big(i.receivedValueMinor) > 0n).sort((a, b) => Number(big(b.receivedValueMinor) - big(a.receivedValueMinor)));
  const gaps = r.items.filter((i) => i.closingCounted && i.gap > 0).sort((a, b) => Number(big(b.gapValueMinor) - big(a.gapValueMinor)));
  const notCounted = r.items.filter((i) => !i.closingCounted && i.shouldUse > 0);

  // The flow: bought → used by sales → waste → missing
  const flow = [
    { label: 'Bought', v: big(T.purchases.UGX), tone: 'var(--viz-1)' },
    { label: 'Sales should have used', v: big(T.shouldUseValue.UGX), tone: 'var(--viz-2)' },
    { label: 'Written off (waste)', v: big(T.wasteValue.UGX), tone: 'var(--viz-3)' },
    { label: 'Missing — not explained', v: big(T.gapValue.UGX), tone: 'var(--danger, #dc2626)' },
  ];
  const fmax = flow.reduce((a, b) => (b.v > a ? b.v : a), 1n);

  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Bought" value={mm(T.purchases, { compact: true })} sub="stock received in the period" />
        <Kpi label="Sales should use" value={mm(T.shouldUseValue, { compact: true })} sub="sales × recipes, at cost" />
        <Kpi label="Waste" value={mm(T.wasteValue, { compact: true })} sub="spoiled, broken, staff meals…" />
        <Kpi label="Missing" value={mm(T.gapValue, { compact: true })} tone={big(T.gapValue.UGX) > 0n ? 'bad' : undefined} sub={`${T.itemsWithGap} item(s) — counted stock only`} />
        <Kpi label="Food & drink cost" value={T.foodCostPercent == null ? '—' : `${T.foodCostPercent}%`} tone={T.foodCostPercent == null ? undefined : T.foodCostPercent > 40 ? 'bad' : T.foodCostPercent <= 35 ? 'good' : undefined} sub={`of ${compact(big(T.menuRevenue.UGX))} menu sales`} />
        <Kpi label="In the store now" value={mm(T.stockValue, { compact: true })} sub={`${T.itemsToReorder} to reorder`} />
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-[1.3fr_1fr]">
        <section className="card grid content-start gap-3 p-4">
          <h2 className="text-sm font-semibold">Where the money went</h2>
          <Explain>
            Everything bought should end up sold (through recipes), written off, or still in the store. What is left over is <b>missing</b>. Only items counted in (or just after) the period can show a missing figure — the rest need a count.
          </Explain>
          <ul className="grid gap-2.5">
            {flow.map((f) => (
              <li key={f.label} className="grid gap-1 text-xs">
                <div className="flex justify-between">
                  <span className="font-medium">{f.label}</span>
                  <span className="tabular font-semibold">{money(f.v, 'UGX')}</span>
                </div>
                <div className="h-3 overflow-hidden rounded-full bg-surface-2">
                  <div className="h-full rounded-full" style={{ width: `${Number((f.v * 1000n) / fmax) / 10}%`, minWidth: f.v ? 4 : 0, background: f.tone }} />
                </div>
              </li>
            ))}
          </ul>
          {notCounted.length > 0 && (
            <p className="rounded-lg border border-warning/30 bg-warning/10 p-2.5 text-[12px]">
              {notCounted.length} item(s) were used by sales but not counted: {notCounted.slice(0, 6).map((i) => i.name).join(', ')}
              {notCounted.length > 6 ? '…' : ''}. Count them (Inventory → Stock count) to see whether anything is missing.
            </p>
          )}
          {gaps.length > 0 && (
            <>
              <h3 className="mt-1 text-[13px] font-semibold">Biggest gaps</h3>
              <DataTable
                head={['Item', 'Missing', 'Value', 'Share']}
                rows={gaps.slice(0, 6).map((i) => [
                  <button key={i.itemId} type="button" className="text-left font-medium underline-offset-2 hover:underline" onClick={() => onItem(i.itemId)}>{i.name}</button>,
                  qty(i.gap, i.unit),
                  money(i.gapValueMinor, i.currency),
                  i.gapPercent == null ? '—' : `${i.gapPercent}% of use`,
                ])}
              />
            </>
          )}
        </section>

        <section className="card grid content-start gap-3 p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Findings</h2>
            <span className="text-[11px] text-fg-muted">{open.length} open</span>
          </div>
          {!open.length ? (
            <Empty title="Nothing needs attention" body="No unusual gaps, price jumps or stock running low in this period." />
          ) : (
            <ul className="grid gap-2">
              {open.slice(0, 12).map((f) => (
                <li key={f.id} className="flex items-start gap-2 rounded-lg border border-line bg-surface p-2.5 text-xs">
                  <Pill tone={SEV[f.severity].tone}>{SEV[f.severity].label}</Pill>
                  <div className="min-w-0 flex-1">
                    <button type="button" disabled={!f.itemId} onClick={() => f.itemId && onItem(f.itemId)} className="text-left font-semibold enabled:hover:underline">
                      {f.title}
                    </button>
                    <p className="mt-0.5 text-fg-muted">{f.detail}</p>
                  </div>
                  <Button size="sm" variant="ghost" icon={<Check className="size-3" />} title="Seen — hide it" loading={ack.isPending && ack.variables === f.id} onClick={() => ack.mutate(f.id)} />
                </li>
              ))}
            </ul>
          )}
          {seen.length > 0 && <p className="text-[11px] text-fg-subtle">{seen.length} finding(s) already seen.</p>}
          <Button variant="secondary" size="sm" icon={<SI.Sparkles className="size-3.5" />} onClick={() => goTab('ASK')}>
            Ask Reberon Intelligence what to do
          </Button>
        </section>
      </div>

      {bought.length > 0 && (
        <section className="card grid gap-3 p-4">
          <h2 className="text-sm font-semibold">What we spent on</h2>
          <ShareBars
            rows={bought.slice(0, 10).map((i) => ({
              label: (
                <button type="button" className="hover:underline" onClick={() => onItem(i.itemId)}>
                  {i.name}
                </button>
              ),
              value: Number(big(i.receivedValueMinor)),
              display: money(i.receivedValueMinor, i.currency),
              sub: `${qty(i.received, i.unit, i.packUnit, i.packSize)} · avg ${money(i.price.avg ?? i.avgCostMinor, i.currency)} per ${i.unit.toLowerCase()}${i.price.changePercent != null ? ` · ${pct(i.price.changePercent)} on before` : ''}`,
            }))}
          />
        </section>
      )}
    </>
  );
}

/* ───────── Items ───────── */

function Items({ r, onItem }: { r: StockReconDTO; onItem: (id: string) => void }) {
  const [filter, setFilter] = useState<'ACTIVE' | StockReconItemDTO['status'] | 'ALL'>('ACTIVE');
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const order = { PROBLEM: 0, WATCH: 1, OK: 2, NO_DATA: 3 };
    return r.items
      .filter((i) => (filter === 'ALL' ? true : filter === 'ACTIVE' ? i.status !== 'NO_DATA' : i.status === filter))
      .filter((i) => !q.trim() || `${i.name} ${i.sku}`.toLowerCase().includes(q.toLowerCase()))
      .sort((a, b) => order[a.status] - order[b.status] || Number(big(b.gapValueMinor) - big(a.gapValueMinor)) || a.name.localeCompare(b.name));
  }, [r.items, filter, q]);
  const count = (s: StockReconItemDTO['status']) => r.items.filter((i) => i.status === s).length;
  if (!r.items.length) return <Empty title="No stock items yet" body="Add consumables, food and drinks in Inventory to start reconciling." />;
  return (
    <section className="card grid gap-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap rounded-lg border border-line bg-surface p-0.5 text-xs">
          {(
            [
              ['ACTIVE', 'With activity'],
              ['PROBLEM', `Problem (${count('PROBLEM')})`],
              ['WATCH', `Watch (${count('WATCH')})`],
              ['OK', `OK (${count('OK')})`],
              ['ALL', 'All'],
            ] as const
          ).map(([v, l]) => (
            <button key={v} type="button" onClick={() => setFilter(v)} className={cn('rounded-md px-2.5 py-1 font-medium', filter === v ? 'bg-fg text-bg' : 'text-fg-muted hover:text-fg')}>
              {l}
            </button>
          ))}
        </div>
        <label className="relative ml-auto">
          <Search className="pointer-events-none absolute left-2 top-2.5 size-3.5 text-fg-subtle" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find an item" className="h-8 w-56 rounded-lg border border-line bg-surface pl-7 pr-2 text-xs" />
        </label>
      </div>
      <Explain>
        <b>Should be left</b> = opening + bought − what sales say was used − waste. <b>Gap</b> = what was really used − what sales explain; a positive gap is stock nobody can account for. Gaps only show after a count (✓).
      </Explain>
      <DataTable
        empty="Nothing matches."
        head={['Item', 'Opening', 'Bought', 'Sales say used', 'Waste', 'Should be left', 'Closing', 'Gap', 'Avg cost', 'Status']}
        rows={list.map((i) => [
          <button key={i.itemId} type="button" onClick={() => onItem(i.itemId)} className="text-left">
            <span className="font-medium hover:underline">{i.name}</span>
            <span className="block max-w-[320px] truncate text-[10.5px] text-fg-subtle" title={i.story}>{i.story}</span>
          </button>,
          qty(i.opening, i.unit),
          <span key="b">
            {qty(i.received, i.unit, i.packUnit, i.packSize)}
            {big(i.receivedValueMinor) > 0n && <span className="block text-[10.5px] text-fg-subtle">{money(i.receivedValueMinor, i.currency)}</span>}
          </span>,
          qty(i.shouldUse, i.unit),
          i.wasted ? qty(i.wasted, i.unit) : '—',
          qty(i.expectedClosing, i.unit),
          <span key="c">
            {qty(i.closing, i.unit)} {i.closingCounted ? <span title="Counted">✓</span> : <span className="text-[10.5px] text-fg-subtle">est.</span>}
          </span>,
          i.closingCounted && i.gap !== 0 ? (
            <span key="g" className={cn(i.gap > 0 ? 'text-danger' : 'text-success', 'font-semibold')}>
              {i.gap > 0 ? '−' : '+'}
              {qty(Math.abs(i.gap), i.unit)}
              <span className="block text-[10.5px] font-normal">{money(i.gapValueMinor, i.currency)}</span>
            </span>
          ) : i.closingCounted ? (
            '0'
          ) : (
            <span className="text-fg-subtle">count</span>
          ),
          money(i.avgCostMinor, i.currency),
          <Pill key="s" tone={STATUS[i.status].tone} dot>
            {STATUS[i.status].label}
          </Pill>,
        ])}
      />
    </section>
  );
}

/* ───────── Prices ───────── */

function Prices({ r, onItem }: { r: StockReconDTO; onItem: (id: string) => void }) {
  const rows = r.items.filter((i) => i.price.avg).sort((a, b) => (b.price.changePercent ?? -999) - (a.price.changePercent ?? -999));
  if (!rows.length) return <Empty title="No purchases with prices in this period" body="Record what was paid when receiving stock or a requisition, and prices will compare here." />;
  const up = rows.filter((i) => (i.price.changePercent ?? 0) > 0);
  return (
    <section className="card grid gap-3 p-4">
      {up.length > 0 && (
        <p className="rounded-lg border border-danger/20 bg-danger/5 p-2.5 text-[12px]">
          {up.length} item(s) cost more than in the previous period — biggest: {up.slice(0, 3).map((i) => `${i.name} ${pct(i.price.changePercent)}`).join(', ')}. Check the menu prices that use them.
        </p>
      )}
      <DataTable
        head={['Item', 'Bought', 'First', 'Last', 'Lowest', 'Highest', 'Average', 'Previous period', 'Change']}
        rows={rows.map((i) => [
          <button key={i.itemId} type="button" className="text-left font-medium hover:underline" onClick={() => onItem(i.itemId)}>
            {i.name} <span className="text-[10.5px] font-normal text-fg-subtle">per {i.unit.toLowerCase()}</span>
          </button>,
          qty(i.received, i.unit, i.packUnit, i.packSize),
          money(i.price.first, i.currency),
          money(i.price.last, i.currency),
          money(i.price.min, i.currency),
          money(i.price.max, i.currency),
          <b key="a">{money(i.price.avg, i.currency)}</b>,
          i.price.previousAvg ? money(i.price.previousAvg, i.currency) : '—',
          <span key="c" className={cn('font-semibold', (i.price.changePercent ?? 0) > 0 && 'text-danger', (i.price.changePercent ?? 0) < 0 && 'text-success')}>
            {pct(i.price.changePercent)}
          </span>,
        ])}
      />
    </section>
  );
}

/* ───────── Menu ───────── */

function Menu({ r, canEdit, onEdit }: { r: StockReconDTO; canEdit: boolean; onEdit: (m: MenuRecipeDTO) => void }) {
  const { data: menu, isLoading } = useQuery({ queryKey: ['stock', 'menu'], queryFn: () => get<MenuRecipeDTO[]>('/stock/menu') });
  const [q, setQ] = useState('');
  const [onlyMissing, setOnlyMissing] = useState(false);
  const sold = new Map(r.menu.map((x) => [x.posItemId, x]));
  const list = (menu ?? [])
    .filter((x) => !q.trim() || `${x.name} ${x.outletName} ${x.categoryName ?? ''}`.toLowerCase().includes(q.toLowerCase()))
    .filter((x) => !onlyMissing || !x.lines.length)
    .sort((a, b) => (sold.get(b.posItemId)?.sold ?? 0) - (sold.get(a.posItemId)?.sold ?? 0) || a.name.localeCompare(b.name));
  const missingSold = r.menu.filter((x) => !x.hasRecipe);

  return (
    <>
      {r.menu.length > 0 && (
        <section className="card grid gap-3 p-4">
          <h2 className="text-sm font-semibold">What sold, and what it earned</h2>
          <DataTable
            head={['Menu item', 'Sold', 'Revenue', 'Cost to make', 'Profit', 'Food cost']}
            rows={r.menu.map((x) => [
              <span key={x.posItemId}>
                {x.name} <span className="text-[10.5px] text-fg-subtle">{x.outletName}</span>
              </span>,
              x.sold,
              money(x.revenueMinor, x.currency),
              x.hasRecipe ? money(x.costMinor, x.currency) : <span className="text-warning">no recipe</span>,
              x.hasRecipe ? money(x.marginMinor, x.currency) : '—',
              <span key="f" className={cn('font-semibold', (x.foodCostPercent ?? 0) > 40 && 'text-danger', x.foodCostPercent != null && x.foodCostPercent <= 35 && 'text-success')}>
                {x.foodCostPercent == null ? '—' : `${x.foodCostPercent}%`}
              </span>,
            ])}
          />
          {missingSold.length > 0 && (
            <p className="text-[12px] text-fg-muted">
              {missingSold.length} item(s) sold without a recipe, so the stock they use is not tracked yet: {missingSold.slice(0, 8).map((x) => x.name).join(', ')}
              {missingSold.length > 8 ? '…' : ''}.
            </p>
          )}
        </section>
      )}

      <section className="card grid gap-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold">Recipes</h2>
          <label className="ml-auto flex items-center gap-1.5 text-xs">
            <input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} /> Only without a recipe
          </label>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a dish or drink" className="h-8 w-56 rounded-lg border border-line bg-surface px-2 text-xs" />
        </div>
        {(menu ?? []).some((x) => (x.foodCostPercent ?? 0) > 100) && (
          <p className="rounded-lg border border-danger/30 bg-danger/5 p-2.5 text-[12px]">
            {(menu ?? []).filter((x) => (x.foodCostPercent ?? 0) > 100).length} recipe(s) cost more than the menu price — e.g. {(menu ?? []).filter((x) => (x.foodCostPercent ?? 0) > 100).slice(0, 3).map((x) => x.name).join(', ')}. They take a whole pack per sale at the till today; set the real portion (a cup of coffee is about 0.018 kg, a double whiskey about 0.08 of a bottle) so stock and margins are true.
          </p>
        )}
        <Explain>
          A recipe says what one portion takes from the store — e.g. Chips = 0.25 kg Irish potatoes + 0.05 litre cooking oil. Every sale then “uses” that much, and the count shows whether the store agrees.
        </Explain>
        {isLoading ? (
          <Skeleton className="h-40" />
        ) : (
          <DataTable
            empty="No menu items match."
            head={['Menu item', 'Price', 'Takes from the store', 'Cost a portion', 'Food cost', '']}
            rows={list.map((x) => [
              <span key={x.posItemId}>
                {x.name}
                <span className="block text-[10.5px] text-fg-subtle">
                  {x.outletName}
                  {x.categoryName ? ` · ${x.categoryName}` : ''}
                </span>
              </span>,
              money(x.priceMinor, x.currency),
              x.lines.length ? (
                <span key="l" className="text-left text-[11.5px]">
                  {x.lines.map((l) => `${l.quantity} ${l.unit.toLowerCase()} ${l.itemName}`).join(' + ')}
                </span>
              ) : (
                <span key="l" className="text-warning">No recipe</span>
              ),
              x.lines.length ? money(x.costMinor, x.currency) : '—',
              <span key="f" className={cn('font-semibold', (x.foodCostPercent ?? 0) > 40 && 'text-danger', x.foodCostPercent != null && x.foodCostPercent <= 35 && 'text-success')}>
                {x.foodCostPercent == null ? '—' : `${x.foodCostPercent}%`}
                {(x.foodCostPercent ?? 0) > 100 && <span className="block text-[10.5px] font-normal">check the quantity</span>}
              </span>,
              canEdit ? (
                <Button key="e" size="sm" variant={x.lines.length ? 'ghost' : 'secondary'} onClick={() => onEdit(x)}>
                  {x.lines.length ? 'Edit' : 'Add recipe'}
                </Button>
              ) : (
                ''
              ),
            ])}
          />
        )}
      </section>
    </>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <StockIntelligence />
    </Suspense>
  );
}
