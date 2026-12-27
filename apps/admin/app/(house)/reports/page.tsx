'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Award, CheckCircle2, ChefHat, ConciergeBell, Info, Sparkles, TrendingDown, XCircle } from 'lucide-react';
import type { FinanceReportDTO, MoneyByCurrency, StaffPerformanceRowDTO } from '@reberon/contracts';
import { get } from '@/lib/api';
import { useCan } from '@/lib/providers';
import { money } from '@/lib/money';
import { cn } from '@/lib/cn';
import { m, type Cell, type ExportSpec } from '@/lib/export';
import { fileSlug } from '@/lib/print';
import { buttonClass } from '@/components/ui/button';
import { ExportMenu, PrintButton } from '@/components/ui/export-menu';
import { PageHeader, Pill, Section, Skeleton } from '@/components/ui/bits';
import { TextInput } from '@/components/ui/field';
import { BarList, ColumnChart } from '@/components/charts/charts';
import { useRouter as useNavRouter } from 'next/navigation';
import * as SI from 'lucide-react';
import { focusSearch, useScreenActions } from '@/components/os/screen-actions';
import { RemovedRecords } from '@/components/reports/removed-records';
import { DataTable, Delta, Kpi, RevenueTrend, ShareBars, big, fmtDay, fmtMonth, mm } from '@/components/reports/finance-ui';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date());
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const monthStart = (d: string) => `${d.slice(0, 8)}01`;
const lastMonth = () => {
  const end = plus(monthStart(today()), -1);
  return [monthStart(end), end] as const;
};

const PERIODS = {
  today: { label: 'Today', range: () => [today(), today()] },
  yesterday: { label: 'Yesterday', range: () => [plus(today(), -1), plus(today(), -1)] },
  month: { label: 'Month to date', range: () => [monthStart(today()), today()] },
  lastMonth: { label: 'Last month', range: lastMonth },
  last30: { label: 'Last 30 days', range: () => [plus(today(), -29), today()] },
  last90: { label: 'Last 90 days', range: () => [plus(today(), -89), today()] },
  ytd: { label: 'Year to date', range: () => [`${today().slice(0, 4)}-01-01`, today()] },
} as const;
type Period = keyof typeof PERIODS | 'custom';

const TABS = [
  { id: 'OVERVIEW', label: 'Overview & P&L', hint: 'How the hotel is doing: revenue, profit and what changed against the comparison period.' },
  { id: 'ROOMS', label: 'Rooms', hint: 'Occupancy, rates and where the room nights came from.' },
  { id: 'OUTLETS', label: 'Departments & POS', hint: 'What each revenue centre earned, the best sellers and the busiest hours.' },
  { id: 'CASH', label: 'Cash & rails', hint: 'What each till, phone and account should hold — count and match against statements.' },
  { id: 'RECEIVABLES', label: 'Owed & deposits', hint: 'Who still owes the hotel money and the deposits held for future stays.' },
  { id: 'ADJUSTMENTS', label: 'Discounts & refunds', hint: 'Every discount, credit, write-off, refund and fee kept.' },
  { id: 'EXPENSES', label: 'Costs', hint: 'Where the money went: by category, department and supplier, against budget.' },
  { id: 'REMOVED', label: 'Deleted records', hint: 'Bookings deleted and test payments cleared: what, when, by whom and why. Nothing disappears without a trace.' },
  { id: 'STAFF', label: 'Team performance', hint: 'What each person did in the period, from the records they leave behind.' },
] as const;
type Tab = (typeof TABS)[number]['id'];

const SOURCE: Record<string, string> = { DIRECT: 'Website', WHATSAPP: 'WhatsApp', WALK_IN: 'Walk-in', PHONE: 'Phone', PORTAL: 'Portal' };
const ADJ: Record<string, { label: string; tone: 'red' | 'amber' | 'green' | 'neutral' | 'blue' }> = {
  DISCOUNT: { label: 'Discount', tone: 'amber' },
  CREDIT: { label: 'Credit', tone: 'amber' },
  WRITE_OFF: { label: 'Write-off', tone: 'red' },
  REFUND: { label: 'Refund', tone: 'neutral' },
  CANCELLATION_FEE: { label: 'Cancellation fee', tone: 'green' },
  NO_SHOW: { label: 'No-show charge', tone: 'green' },
};

function Reports() {
  const can = useCan();
  const router = useRouter();
  const params = useSearchParams();
  const tab = (TABS.find((t) => t.id === params.get('tab'))?.id ?? 'OVERVIEW') as Tab;
  const setTab = (t: Tab) => router.replace(`/reports?tab=${t}`, { scroll: false });
  const [period, setPeriod] = useState<Period>('month');
  const [custom, setCustom] = useState({ from: plus(today(), -30), to: today() });
  const [compare, setCompare] = useState<'prev' | 'yoy'>('prev');
  const [from, to] = period === 'custom' ? [custom.from, custom.to] : PERIODS[period].range();
  useScreenActions('Financial reports', [
    { label: 'Overview & P&L', icon: SI.ChartColumnBig, key: '1', onSelect: () => setTab('OVERVIEW') },
    { label: 'Rooms', icon: SI.BedDouble, key: '2', onSelect: () => setTab('ROOMS') },
    { label: 'Departments & POS', icon: SI.UtensilsCrossed, key: '3', onSelect: () => setTab('OUTLETS') },
    { label: 'Cash & rails', icon: SI.Wallet, key: '4', onSelect: () => setTab('CASH') },
    { label: 'Owed & deposits', icon: SI.HandCoins, key: '5', onSelect: () => setTab('RECEIVABLES') },
    { label: 'Discounts & refunds', icon: SI.Percent, key: '6', onSelect: () => setTab('ADJUSTMENTS') },
    { label: 'Costs', icon: SI.Receipt, key: '7', onSelect: () => setTab('EXPENSES') },
    { label: 'Team performance', icon: SI.Users, key: '8', onSelect: () => setTab('STAFF') },
    { label: 'Deleted records', icon: SI.Trash2, key: '9', onSelect: () => setTab('REMOVED') },
    { kind: 'separator' },
    { label: 'Sales ledger', icon: SI.BookOpenCheck, key: 's', onSelect: () => router.push(`/sales-ledger?from=${from}&to=${to}`) },
    { label: 'Today', icon: SI.CalendarCheck, key: 't', onSelect: () => setPeriod('today') },
    { label: 'Month to date', icon: SI.CalendarRange, key: 'm', onSelect: () => setPeriod('month') },
    { label: 'Last month', icon: SI.CalendarMinus, key: 'l', onSelect: () => setPeriod('lastMonth') },
    { label: 'Year to date', icon: SI.CalendarDays, key: 'y', onSelect: () => setPeriod('ytd') },
    { label: compare === 'prev' ? 'Compare with last year' : 'Compare with the previous period', icon: SI.ArrowLeftRight, key: 'c', onSelect: () => setCompare(compare === 'prev' ? 'yoy' : 'prev') },
  ]);
  const canManageExpenses = can('expenses:manage');

  const { data: r, isLoading, isFetching, error } = useQuery({
    queryKey: ['finance', from, to, compare],
    queryFn: () => get<FinanceReportDTO>(`/reports/finance?from=${from}&to=${to}&compare=${compare}`),
    enabled: from <= to,
    placeholderData: (prev) => prev,
  });

  const periodLabel = r ? `${fmtDay(r.from)} – ${fmtDay(r.to)} ${r.from.slice(0, 4)}` : `${from} – ${to}`;
  const compareLabel = r ? `${fmtDay(r.compareFrom)} – ${fmtDay(r.compareTo)} ${r.compareFrom.slice(0, 4)}` : '';
  const tabLabel = TABS.find((t) => t.id === tab)?.label ?? '';

  const exportSpec = (): ExportSpec | null => {
    if (!r) return null;
    const k = r.kpis;
    const c = r.compare;
    const u = (x?: MoneyByCurrency) => (x ? m(x.UGX, 'UGX') : '');
    const d = (x?: MoneyByCurrency) => (x && big(x.USD) ? m(x.USD, 'USD') : '');
    const cur = (minor: string, currency: string, want: string) => (currency === want ? m(minor, currency) : '');
    const rows: Cell[][] = [
      ...([
        ['Gross revenue', k.grossRevenue, c.grossRevenue],
        ['Net revenue', k.netRevenue, c.netRevenue],
        ['Room revenue', k.roomRevenue, c.roomRevenue],
        ['Food & drink', k.fnbRevenue, c.fnbRevenue],
        ['Other revenue', k.otherRevenue, c.otherRevenue],
        ['Expenses', k.expenses, c.expenses],
        ['Gross operating profit', k.gop, c.gop],
        ['Collected (net of refunds)', k.collected, c.collected],
        ['Room money received (by date paid)', r.roomPayments.total, undefined],
        ['ADR', k.adr, c.adr],
        ['RevPAR', k.revpar, c.revpar],
        ['TRevPAR', k.trevpar, c.trevpar],
      ] as const).map(([l, a, b]) => ['Summary', l, u(a), d(a), u(b), '']),
      ['Summary', 'Occupancy', `${k.occupancy}%`, '', `${c.occupancy}%`, `${k.roomNightsSold}/${k.roomNightsAvailable} room nights`],
      ...(r.house.departments ?? []).map((x) => ['Department', x.label, u(x.revenue), d(x.revenue), '', x.secondaryMetric]),
      ...r.roomPayments.stages.map((x) => ['Room money received', x.label, u(x.amount), d(x.amount), '', `${x.count} payment${x.count === 1 ? '' : 's'}`]),
      ...r.roomPayments.list.map((x) => ['Room payment', `${x.paidAt.slice(0, 10)} ${x.code} ${x.guest}`, cur(x.amountMinor, x.currency, 'UGX'), cur(x.amountMinor, x.currency, 'USD'), '', `${r.roomPayments.stages.find((s) => s.key === x.stage)?.label ?? x.stage} · stay ${x.arrival} – ${x.departure}${x.recordedBy ? ` · taken by ${x.recordedBy}` : ''}`]),
      ...r.roomTypes.map((x) => ['Room type', x.name, u(x.revenue), d(x.revenue), '', `${x.roomNightsSold} nights · ${x.occupancy}% · ADR ${money(x.adr.UGX, 'UGX')}`]),
      ...r.ratePlans.map((x) => ['Rate plan', x.name, u(x.revenue), d(x.revenue), '', `${x.roomNights} nights · ${x.bookings} bookings`]),
      ...r.channels.map((x) => ['Channel', SOURCE[x.source] ?? x.source, u(x.revenue), d(x.revenue), '', `${x.roomNights} nights · ${x.share}%`]),
      ...r.cash.rails.map((x) => ['Cash rail', x.label, u(x.net), d(x.net), '', `in ${money(x.inflow.UGX, 'UGX')} · refunds ${money(x.refunds.UGX, 'UGX')} · out ${money(x.outflow.UGX, 'UGX')} · ${x.inCount} payments`]),
      ...r.receivables.debtors.map((x) => ['Owed', `${x.code} ${x.name}`, cur(x.balanceMinor, x.currency, 'UGX'), cur(x.balanceMinor, x.currency, 'USD'), '', `${x.status} · ${x.daysPastDeparture} days after departure`]),
      ...r.adjustments.lines.map((x) => ['Adjustment', `${x.date} ${x.code} ${x.guest}`, cur(x.amountMinor, x.currency, 'UGX'), cur(x.amountMinor, x.currency, 'USD'), '', x.description]),
      ...r.staffPerformance.rows.map((x) => ['Staff', `${x.name} (${x.jobTitle})`, u(x.posRevenue), d(x.posRevenue), '', `${x.totalActions} actions · ${x.posOrders} bills · ${x.kotTickets} tickets · ${x.checkIns} in / ${x.checkOuts} out · ${x.receiptsIssued} receipts · ${x.roomsCleaned} rooms cleaned${x.attendancePercent !== null ? ` · ${x.attendancePercent}% attendance` : ''}`]),
      ...(r.house.expenses?.byCategory ?? []).map((x) => ['Cost', x.label, u(x.amount), d(x.amount), '', `${x.count} expense${x.count === 1 ? '' : 's'} · ${x.isDirectCost ? 'cost of sales' : 'operating'}`]),
      ...r.daily.map((x) => ['Daily', x.date, m((big(x.roomUGX) + big(x.fnbUGX) + big(x.otherUGX)).toString(), 'UGX'), '', '', `collected ${money(x.collectedUGX, 'UGX')} · spent ${money(x.expensesUGX, 'UGX')} · ${x.occupancy}%`]),
    ];
    return {
      title: 'Financial report',
      subtitle: periodLabel,
      meta: [['Compared with', compareLabel]],
      filename: `reberon-financial-report-${r.from}-to-${r.to}`,
      columns: ['Section', 'Item', { label: 'UGX', kind: 'money' }, { label: 'USD', kind: 'money' }, { label: `Comparison UGX`, kind: 'money' }, { label: 'Notes', width: 46 }],
      rows,
      orientation: 'landscape',
    };
  };

  const vs = compare === 'prev' ? 'vs previous period' : 'vs last year';

  return (
    <div className="fade-in">
      <PageHeader
        title="Financial reports"
        description={r ? `${fmtDay(r.from)} – ${fmtDay(r.to)} ${r.from.slice(0, 4)} · compared with ${fmtDay(r.compareFrom)} – ${fmtDay(r.compareTo)} ${r.compareFrom.slice(0, 4)} · UGX and USD never mixed` : 'Revenue, profit, cash, receivables and costs across the hotel'}
        actions={
          <div className="no-print flex flex-wrap items-center gap-2">
            <Link href={`/sales-ledger?from=${from}&to=${to}`} className={buttonClass('primary', 'sm')}><SI.BookOpenCheck className="size-3.5" /> Sales ledger</Link>
            <PrintButton options={() => ({ title: `Financial report · ${tabLabel}`, subtitle: periodLabel, meta: compareLabel ? [['Compared with', compareLabel]] : [], filename: `reberon-${fileSlug(tabLabel)}-${from}-to-${to}` })} />
            <ExportMenu spec={exportSpec} disabled={!r} />
          </div>
        }
      />

      <div className="no-print mb-4 grid gap-3 border-b border-line pb-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap rounded-lg border border-line bg-surface p-0.5 text-xs">
            {(Object.keys(PERIODS) as (keyof typeof PERIODS)[]).map((k) => (
              <button key={k} type="button" onClick={() => setPeriod(k)} className={cn('rounded-md px-2.5 py-1 font-medium transition', period === k ? 'bg-fg text-bg' : 'text-fg-muted hover:text-fg')}>{PERIODS[k].label}</button>
            ))}
            <button type="button" onClick={() => setPeriod('custom')} className={cn('rounded-md px-2.5 py-1 font-medium transition', period === 'custom' ? 'bg-fg text-bg' : 'text-fg-muted hover:text-fg')}>Custom</button>
          </div>
          {period === 'custom' && (
            <div className="flex items-center gap-2">
              <TextInput type="date" aria-label="From" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
              <span className="text-xs text-fg-muted">to</span>
              <TextInput type="date" aria-label="To" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
            </div>
          )}
          <div className="ml-auto flex items-center gap-1.5 text-xs">
            <span className="text-fg-muted">Compare with</span>
            <div className="flex rounded-lg border border-line bg-surface p-0.5">
              {([['prev', 'Previous period'], ['yoy', 'Last year']] as const).map(([v, l]) => (
                <button key={v} type="button" onClick={() => setCompare(v)} className={cn('rounded-md px-2.5 py-1 font-medium', compare === v ? 'bg-fg text-bg' : 'text-fg-muted hover:text-fg')}>{l}</button>
              ))}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-1 text-xs font-semibold">
          {TABS.map((t) => (
            <button key={t.id} type="button" onClick={() => setTab(t.id)} className={cn('rounded-lg border px-3 py-1.5 transition', tab === t.id ? 'border-fg bg-fg text-bg' : 'border-line bg-surface text-fg-muted hover:text-fg')}>
              {t.label}
              {t.id === 'RECEIVABLES' && r && r.receivables.debtors.length > 0 && <span className="ml-1.5 rounded-full bg-danger px-1.5 text-[10px] text-white">{r.receivables.debtors.length}</span>}
            </button>
          ))}
        </div>
        <p className="text-[12px] text-fg-muted">{TABS.find((t) => t.id === tab)?.hint}</p>
      </div>

      {error && <p className="mb-4 rounded-xl border border-danger/30 bg-danger/5 px-4 py-3 text-[13px] text-danger">{(error as Error).message}</p>}
      {isLoading || !r ? <Skeleton className="h-96" /> : (
        <div className={cn('grid gap-5 transition-opacity', isFetching && 'opacity-60')}>
          {tab === 'OVERVIEW' && <Overview r={r} vs={vs} goTab={setTab} />}
          {tab === 'ROOMS' && <Rooms r={r} vs={vs} />}
          {tab === 'OUTLETS' && <Outlets r={r} />}
          {tab === 'CASH' && <Cash r={r} vs={vs} />}
          {tab === 'RECEIVABLES' && <Receivables r={r} />}
          {tab === 'ADJUSTMENTS' && <Adjustments r={r} />}
          {tab === 'EXPENSES' && <Costs r={r} vs={vs} canManage={canManageExpenses} />}
          {tab === 'STAFF' && <Team r={r} />}
          {tab === 'REMOVED' && <RemovedRecords from={from} to={to} />}
          <p className="text-[11px] text-fg-subtle">{r.house.currencyNote} Generated {new Date(r.generatedAt).toLocaleString('en-GB', { timeZone: 'Africa/Kampala' })} (Kampala).</p>
        </div>
      )}
    </div>
  );
}

/* ───────────────────────── Overview ───────────────────────── */

function Overview({ r, vs, goTab }: { r: FinanceReportDTO; vs: string; goTab: (t: Tab) => void }) {
  const k = r.kpis;
  const c = r.compare;
  const net = big(k.netRevenue.UGX);
  const margin = net ? Math.round((Number(big(k.gop.UGX)) / Number(net)) * 1000) / 10 : 0;
  const fs = r.house.financialSummary;
  const pctOf = (v?: string) => (net ? `${Math.round((Number(big(v)) / Number(net)) * 1000) / 10}%` : '—');
  const deps = r.house.departments ?? [];
  const pl: { label: string; now?: MoneyByCurrency; before?: MoneyByCurrency; strong?: boolean; indent?: boolean; sign?: string; invert?: boolean }[] = [
    { label: 'Rooms', now: k.roomRevenue, before: c.roomRevenue, indent: true },
    { label: 'Food & drink', now: k.fnbRevenue, before: c.fnbRevenue, indent: true },
    { label: 'Extras, spa, events & fees', now: k.otherRevenue, before: c.otherRevenue, indent: true },
    { label: 'Gross revenue', now: k.grossRevenue, before: c.grossRevenue, strong: true },
    { label: 'Less discounts, credits & write-offs', now: fs?.allowances, sign: '−', indent: true, invert: true },
    { label: 'Net revenue', now: k.netRevenue, before: c.netRevenue, strong: true },
    { label: 'Cost of sales (food & drink stock)', now: fs?.costOfSales, sign: '−', indent: true, invert: true },
    { label: 'Gross profit', now: fs?.grossProfit, strong: true },
    { label: 'Operating expenses', now: fs?.operatingExpenses, sign: '−', indent: true, invert: true },
    { label: 'Gross operating profit (GOP)', now: k.gop, before: c.gop, strong: true },
  ];
  const ICON = { good: CheckCircle2, warn: AlertTriangle, bad: XCircle, info: Info } as const;
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Net revenue" value={mm(k.netRevenue)} delta={<Delta now={big(k.netRevenue.UGX)} before={big(c.netRevenue.UGX)} label={vs} />} sub={vs} />
        <Kpi label="Operating profit (GOP)" value={mm(k.gop)} tone={big(k.gop.UGX) < 0n ? 'bad' : undefined} delta={<Delta now={big(k.gop.UGX)} before={big(c.gop.UGX)} />} sub={`${margin}% margin`} />
        <Kpi label="Cash collected" value={mm(k.collected)} delta={<Delta now={big(k.collected.UGX)} before={big(c.collected.UGX)} />} sub={`after refunds · rooms ${mm(r.roomPayments.total)} paid in the period`} href="/reports?tab=CASH" />
        <Kpi label="Owed to the hotel" value={mm(r.receivables.total)} tone={big(r.receivables.total.UGX) > 0n ? 'bad' : 'good'} sub={`${r.receivables.debtors.length} open balance${r.receivables.debtors.length === 1 ? '' : 's'} today`} href="/reports?tab=RECEIVABLES" />
        <Kpi label="Occupancy" value={`${k.occupancy}%`} delta={<Delta kind="pts" now={k.occupancy} before={c.occupancy} />} sub={`${k.roomNightsSold}/${k.roomNightsAvailable} nights`} />
        <Kpi label="ADR" value={mm(k.adr)} delta={<Delta now={big(k.adr.UGX)} before={big(c.adr.UGX)} />} sub="per night sold" />
        <Kpi label="RevPAR" value={mm(k.revpar)} delta={<Delta now={big(k.revpar.UGX)} before={big(c.revpar.UGX)} />} sub="rooms ÷ available" />
        <Kpi label="TRevPAR" value={mm(k.trevpar)} delta={<Delta now={big(k.trevpar.UGX)} before={big(c.trevpar.UGX)} />} sub="all revenue ÷ available" />
      </div>

      {r.insights.length > 0 && (
        <Section title="What the numbers say" description="Read automatically from this period">
          <ul className="grid gap-2 sm:grid-cols-2">
            {r.insights.map((i) => {
              const Icon = ICON[i.tone];
              return (
                <li key={i.title} className={cn('flex gap-2.5 rounded-xl border p-3 text-[12.5px]', i.tone === 'bad' ? 'border-danger/30 bg-danger/5' : i.tone === 'warn' ? 'border-warning/30 bg-warning/5' : i.tone === 'good' ? 'border-success/25 bg-success/5' : 'border-line bg-surface-2/40')}>
                  <Icon className={cn('mt-0.5 size-4 shrink-0', i.tone === 'bad' ? 'text-danger' : i.tone === 'warn' ? 'text-warning' : i.tone === 'good' ? 'text-success' : 'text-info')} aria-hidden />
                  <span><b className="block text-fg">{i.title}</b><span className="text-fg-muted">{i.detail}</span></span>
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      <Section title="Revenue by day" description="Rooms on the night slept, food & drink and extras on the day sold (UGX)">
        <RevenueTrend daily={r.daily} />
      </Section>

      <div className="grid gap-5 lg:grid-cols-[1.25fr_1fr]">
        <Section title="Profit & loss" description={`USALI-style summary · ${vs}`}>
          <table className="w-full text-xs tabular">
            <thead className="text-[10.5px] uppercase tracking-wider text-fg-subtle"><tr><th className="pb-2 text-left font-semibold" /><th className="pb-2 text-right font-semibold">This period</th><th className="pb-2 text-right font-semibold">% of net</th><th className="pb-2 text-right font-semibold">Compared</th><th className="pb-2 text-right font-semibold">Change</th></tr></thead>
            <tbody>
              {pl.map((row) => (
                <tr key={row.label} className={cn(row.strong ? 'border-t border-line-strong font-semibold text-fg' : 'text-fg-muted')}>
                  <td className={cn('py-1.5', row.indent && 'pl-3')}>{row.label}</td>
                  <td className="py-1.5 text-right">{row.sign && big(row.now?.UGX) ? row.sign : ''}{mm(row.now)}</td>
                  <td className="py-1.5 text-right">{pctOf(row.now?.UGX)}</td>
                  <td className="py-1.5 text-right">{row.before ? mm(row.before) : ''}</td>
                  <td className="py-1.5 text-right">{row.before && <Delta now={big(row.now?.UGX)} before={big(row.before.UGX)} invert={row.invert} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {r.tax && <p className="mt-3 rounded-lg bg-surface-2 px-3 py-2 text-[11.5px] text-fg-muted">{r.tax.label} at {r.tax.ratePercent}% {r.tax.inclusive ? 'contained in' : 'on top of'} net revenue: <b className="text-fg">{mm(r.tax.vat)}</b> — set aside for URA.</p>}
        </Section>

        <Section title="Where revenue came from" description="Share of gross revenue by department">
          <ShareBars rows={deps.filter((d) => big(d.revenue.UGX) || big(d.revenue.USD)).sort((a, b) => Number(big(b.revenue.UGX) - big(a.revenue.UGX))).map((d) => ({ label: d.label, value: Number(big(d.revenue.UGX)), display: <>{mm(d.revenue)} <span className="text-fg-subtle">({d.sharePercent}%)</span></>, sub: d.secondaryMetric }))} />
          <button type="button" className="no-print mt-3 text-[12px] font-medium text-fg-muted hover:text-fg" onClick={() => goTab('OUTLETS')}>Department detail →</button>
        </Section>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Section title="On the books" description="Confirmed from today forward">
          <ul className="grid gap-3 text-xs">
            {r.onTheBooks.months.map((m) => (
              <li key={m.month}>
                <div className="flex justify-between"><span className="font-medium">{fmtMonth(m.month)}</span><span className="tabular">{m.occupancy}%</span></div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface-2"><div className="h-full rounded-full" style={{ width: `${Math.min(100, m.occupancy)}%`, minWidth: m.roomNights ? 4 : 0, background: 'var(--series)' }} /></div>
                <p className="mt-0.5 text-[11px] text-fg-subtle">{m.roomNights} of {m.roomNightsAvailable} nights · {mm(m.revenue)} · {m.bookings} booking{m.bookings === 1 ? '' : 's'}</p>
              </li>
            ))}
          </ul>
          <p className="mt-3 border-t border-line pt-2 text-[11.5px] text-fg-muted">Picked up in the last 7 days: <b className="text-fg">{r.onTheBooks.pickup7d.bookings}</b> booking(s), {r.onTheBooks.pickup7d.roomNights} nights, {mm(r.onTheBooks.pickup7d.revenue)}</p>
        </Section>
        <Section title="Best guests" description="By room revenue in the period">
          <DataTable head={['Guest', 'Nights', 'Revenue']} rows={r.topGuests.slice(0, 6).map((g) => [<Link key={g.contactId} href={`/guests/${g.contactId}`} className="font-medium hover:underline">{g.name}</Link>, g.nights, mm(g.revenue)])} />
        </Section>
        <Section title="Guest sentiment" description="Feedback left in the period">
          <BarList data={[{ label: 'Good', value: r.house.feedback.GOOD }, { label: 'OK', value: r.house.feedback.OK }, { label: 'Not good', value: r.house.feedback.BAD }]} />
          <p className="mt-3 text-[11.5px] text-fg-muted">{r.house.totals.returningGuests} returning guest{r.house.totals.returningGuests === 1 ? '' : 's'} arrived · {k.bookings} bookings made · {k.cancellations} cancelled · {k.noShows} no-show</p>
        </Section>
      </div>
    </>
  );
}

/* ───────────────────────── Rooms ───────────────────────── */

function Rooms({ r, vs }: { r: FinanceReportDTO; vs: string }) {
  const k = r.kpis;
  const c = r.compare;
  const tot = r.roomTypes.reduce((a, x) => ({ n: a.n + x.roomNightsSold, av: a.av + x.roomNightsAvailable }), { n: 0, av: 0 });
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-7">
        <Kpi label="Room revenue earned" value={mm(k.roomRevenue)} delta={<Delta now={big(k.roomRevenue.UGX)} before={big(c.roomRevenue.UGX)} />} sub="counted per night slept" />
        <Kpi label="Room money received" value={mm(r.roomPayments.total)} sub={`${r.roomPayments.count} payment${r.roomPayments.count === 1 ? '' : 's'} by date paid`} />
        <Kpi label="Occupancy" value={`${k.occupancy}%`} delta={<Delta kind="pts" now={k.occupancy} before={c.occupancy} />} />
        <Kpi label="ADR" value={mm(k.adr)} delta={<Delta now={big(k.adr.UGX)} before={big(c.adr.UGX)} />} />
        <Kpi label="RevPAR" value={mm(k.revpar)} delta={<Delta now={big(k.revpar.UGX)} before={big(c.revpar.UGX)} />} />
        <Kpi label="Average stay" value={`${k.averageStay} nights`} delta={<Delta now={k.averageStay} before={c.averageStay} />} />
        <Kpi label="Cancellations" value={k.cancellations} delta={<Delta now={k.cancellations} before={c.cancellations} invert />} sub={`${k.noShows} no-show`} />
      </div>
      <RoomPayments r={r} />
      <Section title="Daily occupancy" description={`Average ${k.occupancy}% · ${vs}: ${c.occupancy}%`}>
        <ColumnChart data={r.house.days.map((d) => ({ date: d.date, count: d.occupancy }))} label="Occupancy" max={100} format={(n) => `${Math.round(n)}%`} endLabel="last" caption={<>Rooms sold ÷ rooms available each night</>} height={170} />
      </Section>
      <Section title="By room type" description="Nights, occupancy and yield per category">
        <DataTable
          head={['Room type', 'Rooms', 'Nights sold', 'Occupancy', 'Revenue', 'ADR', 'RevPAR']}
          rows={r.roomTypes.map((x) => [<b key={x.id}>{x.name}</b>, x.rooms, `${x.roomNightsSold} / ${x.roomNightsAvailable}`, `${x.occupancy}%`, mm(x.revenue), mm(x.adr), mm(x.revpar)])}
          foot={['All rooms', r.roomTypes.reduce((a, x) => a + x.rooms, 0), `${tot.n} / ${tot.av}`, `${k.occupancy}%`, mm(k.roomRevenue), mm(k.adr), mm(k.revpar)]}
        />
      </Section>
      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="By channel" description="Where the nights came from">
          <DataTable head={['Channel', 'Bookings', 'Nights', 'Share', 'Revenue']} rows={r.channels.map((x) => [SOURCE[x.source] ?? x.source, x.bookings, x.roomNights, `${x.share}%`, mm(x.revenue)])} />
        </Section>
        <Section title="By rate plan" description="Which rates are selling">
          <DataTable head={['Rate', 'Bookings', 'Nights', 'ADR', 'Revenue']} rows={r.ratePlans.map((x) => [x.name, x.bookings, x.roomNights, mm(x.adr), mm(x.revenue)])} />
        </Section>
      </div>
      <div className="grid gap-5 lg:grid-cols-3">
        <Section title="Day of week" description="Average occupancy by night">
          <BarList data={r.dayOfWeek.map((d) => ({ label: d.day, value: d.occupancy }))} />
        </Section>
        <Section title="Length of stay" description="Stays arriving in the period">
          <BarList data={r.lengthOfStay.map((d) => ({ label: d.bucket, value: d.bookings }))} />
        </Section>
        <Section title="Booking lead time" description="Days between booking and arrival">
          <BarList data={r.house.leadTime.map((d) => ({ label: d.bucket, value: d.bookings }))} />
        </Section>
      </div>
    </>
  );
}

const STAGE_TONE: Record<string, 'blue' | 'neutral' | 'amber' | 'green' | 'red' | 'dark'> = {
  BEFORE_ARRIVAL: 'blue',
  AT_CHECK_IN: 'neutral',
  DURING_STAY: 'amber',
  AT_CHECK_OUT: 'green',
  AFTER_CHECK_OUT: 'dark',
};
const kTime = (iso: string) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Africa/Kampala', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Room money by the day it was actually paid, and where in the stay it came in. */
function RoomPayments({ r }: { r: FinanceReportDTO }) {
  const p = r.roomPayments;
  return (
    <Section title="When room money came in" description="Room bills paid in this period, by the date the money was received — and whether it came before arrival, at check-in, during the stay, at check-out or after the guest left">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5" data-testid="payment-stages">
        {p.stages.map((s) => (
          <div key={s.key} className="rounded-xl border border-line bg-surface-2/40 p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">{s.label}</p>
            <p className="mt-1 text-sm font-semibold tabular">{mm(s.amount)}</p>
            <p className="text-[11px] text-fg-muted">{s.count} payment{s.count === 1 ? '' : 's'}</p>
          </div>
        ))}
      </div>
      <div className="mt-4">
        <DataTable
          head={['Paid', 'Booking', 'Guest', 'Stay', 'When', 'Method', 'Taken by', 'Amount']}
          rows={p.list.map((x) => [
            kTime(x.paidAt),
            <Link key={x.id} href={`/reservations/${x.reservationId}`} className="font-medium hover:underline">{x.code}</Link>,
            x.guest,
            <span key="s" className="text-fg-muted">{fmtDay(x.arrival)} – {fmtDay(x.departure)}</span>,
            <Pill key="w" tone={STAGE_TONE[x.stage]}>{p.stages.find((s) => s.key === x.stage)?.label ?? x.stage}</Pill>,
            x.method ? x.method.replace(/_/g, ' ').toLowerCase().replace(/^./, (ch) => ch.toUpperCase()) : '—',
            x.recordedBy ?? '—',
            <b key="a">{money(x.amountMinor, x.currency)}</b>,
          ])}
          foot={['Total', '', '', '', '', '', '', mm(p.total)]}
          empty="No room payments received in this period."
        />
      </div>
      <p className="mt-3 text-[11.5px] text-fg-muted">Room revenue above is earned night by night; this table is the cash — a guest who pays at check-out shows here on the check-out day.</p>
    </Section>
  );
}

/* ───────────────────────── Departments & POS ───────────────────────── */

function Outlets({ r }: { r: FinanceReportDTO }) {
  const deps = r.house.departments ?? [];
  const peak = Math.max(1, ...r.pos.byHour.map((h) => h.orders));
  return (
    <>
      <Section title="Revenue by department" description="Every revenue centre in the hotel">
        <DataTable head={['Department', 'Activity', 'Orders', 'Share', 'Revenue']} rows={deps.map((d) => [<b key={d.department}>{d.label}</b>, <span key="m" className="text-fg-muted">{d.secondaryMetric}</span>, d.ordersCount, `${d.sharePercent}%`, mm(d.revenue)])} foot={['Gross revenue', '', '', '100%', mm(r.kpis.grossRevenue)]} />
      </Section>
      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="POS outlets" description="Bills settled in the period">
          <DataTable head={['Outlet', 'Bills', 'Avg bill', 'To a room', 'Discounts', 'Revenue']} rows={r.pos.outlets.map((o) => [<span key={o.id}><b>{o.name}</b> <span className="text-fg-subtle">{o.type.toLowerCase()}</span></span>, o.orders, mm(o.avgCheck), o.toRoomFolio, mm(o.discounts), mm(o.revenue)])} empty="No POS bills settled in this period." />
          {big(r.pos.deskFnb.UGX) + big(r.pos.deskFnb.USD) > 0n && <p className="mt-3 text-[11.5px] text-fg-muted">Plus <b className="text-fg">{mm(r.pos.deskFnb)}</b> of food & drink typed onto room bills at the desk.</p>}
        </Section>
        <Section title="Best sellers" description="By quantity sold" actions={<Link href={`/sales-ledger?from=${r.from}&to=${r.to}`} className="text-xs font-medium text-brand hover:underline">Every item →</Link>}>
          <DataTable head={['Item', 'Qty', 'Revenue']} rows={r.pos.topItems.map((i) => [i.name, i.quantity, mm(i.revenue)])} empty="No items sold." />
        </Section>
      </div>
      <Section title="Busiest hours" description="POS bills settled by hour of day (Kampala)">
        <div className="flex h-32 items-end gap-[2px]">
          {r.pos.byHour.map((h) => (
            <div key={h.hour} className="group relative flex h-full flex-1 flex-col items-center justify-end" title={`${String(h.hour).padStart(2, '0')}:00 · ${h.orders} bills · ${money(h.revenueUGX, 'UGX')}`}>
              <span className="w-full max-w-5 rounded-t-[4px]" style={{ height: `${(h.orders / peak) * 100}%`, minHeight: h.orders ? 3 : 0, background: 'var(--series)' }} />
              {h.hour % 3 === 0 && <span className="absolute -bottom-4 text-[10px] text-fg-subtle">{String(h.hour).padStart(2, '0')}</span>}
            </div>
          ))}
        </div>
        <div className="h-4" />
      </Section>
    </>
  );
}

/* ───────────────────────── Cash ───────────────────────── */

function Cash({ r, vs }: { r: FinanceReportDTO; vs: string }) {
  const t = r.cash.totals;
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label="Money in" value={mm(t.inflow)} sub={`${t.transactions} payments`} />
        <Kpi label="Refunds out" value={mm(t.refunds)} />
        <Kpi label="Expenses paid" value={mm(t.outflow)} />
        <Kpi label="Net cash movement" value={mm(t.net)} tone={big(t.net.UGX) < 0n ? 'bad' : 'good'} delta={<Delta now={big(r.kpis.collected.UGX)} before={big(r.compare.collected.UGX)} label={`collected ${vs}`} />} sub={`collected ${vs}`} />
        <Kpi label="Missing references" value={t.missingRefs} tone={t.missingRefs ? 'bad' : 'good'} sub="digital payments without a transaction ID" />
      </div>
      <Section title="By payment rail" description="What each till, phone and account should show for the period: money in, less refunds, less expenses paid from it">
        <DataTable
          head={['Rail', 'Payments', 'Rooms', 'POS', 'Health club', 'Money in', 'Refunds', 'Expenses', 'Net', 'Check']}
          rows={r.cash.rails.map((x) => [
            <b key={x.method}>{x.label}</b>, x.inCount, mm(x.bySource.rooms, { compact: true }), mm(x.bySource.pos, { compact: true }), mm(x.bySource.healthClub, { compact: true }), mm(x.inflow), mm(x.refunds), mm(x.outflow), <b key="n">{mm(x.net)}</b>,
            x.missingRefs ? <Pill key="c" tone="red" dot>{x.missingRefs} no ref</Pill> : x.method === 'UNKNOWN' && x.inCount ? <Pill key="c" tone="amber" dot>method not recorded</Pill> : x.inCount || big(x.outflow.UGX) ? <Pill key="c" tone="green" dot>references complete</Pill> : <span key="c" className="text-fg-subtle">—</span>,
          ])}
          foot={['Total', t.transactions, '', '', '', mm(t.inflow), mm(t.refunds), mm(t.outflow), mm(t.net), '']}
        />
        <p className="mt-3 text-[11.5px] text-fg-muted">Room-folio POS bills are not counted here — that money arrives when the guest settles the room bill. Count the cash drawer against the Cash line; match MoMo, card and bank lines to their statements.</p>
      </Section>
      <Section title="Cash collected by day" description="All rails, after refunds (UGX)">
        <ColumnChart data={r.daily.map((d) => ({ date: d.date, count: Number(d.collectedUGX) }))} label="Collected" endLabel="last" format={(n) => money(Math.round(n), 'UGX')} caption={<>Collected · <b className="text-fg">{mm(r.kpis.collected)}</b> in the period</>} height={160} />
      </Section>
    </>
  );
}

/* ───────────────────────── Receivables ───────────────────────── */

function Receivables({ r }: { r: FinanceReportDTO }) {
  const rec = r.receivables;
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Owed to the hotel" value={mm(rec.total)} tone={big(rec.total.UGX) ? 'bad' : 'good'} sub={`as of ${fmtDay(rec.asOf)}`} />
        <Kpi label="Overdue (after departure)" value={mm(rec.buckets.filter((b) => b.key.startsWith('d')).reduce<MoneyByCurrency>((a, b) => ({ UGX: String(big(a.UGX) + big(b.amount.UGX)), USD: String(big(a.USD) + big(b.amount.USD)) }), { UGX: '0', USD: '0' }))} />
        <Kpi label="Deposits held" value={mm(rec.advanceDeposits)} sub={`${rec.advanceDepositCount} future stay${rec.advanceDepositCount === 1 ? '' : 's'} — owed back if cancelled`} />
        <Kpi label="Open balances" value={rec.debtors.length} />
      </div>
      <Section title="Ageing" description="Balances still owed, by how long since the guest left">
        <div className="grid gap-2 sm:grid-cols-5">
          {rec.buckets.map((b) => (
            <div key={b.key} className={cn('rounded-xl border p-3', b.key.startsWith('d') && b.count ? 'border-danger/30 bg-danger/5' : 'border-line')}>
              <p className="text-[11px] text-fg-muted">{b.label}</p>
              <p className="mt-1 font-semibold tabular">{mm(b.amount)}</p>
              <p className="text-[11px] text-fg-subtle">{b.count} booking{b.count === 1 ? '' : 's'}</p>
            </div>
          ))}
        </div>
      </Section>
      <Section title="Who owes what" description="Oldest first — open the booking to take payment or write off">
        <DataTable
          head={['Guest', 'Booking', 'Stay', 'Status', 'Total', 'Paid', 'Balance', 'Days overdue']}
          rows={rec.debtors.map((d) => [
            <span key={d.id}><b>{d.name}</b>{d.phone && <span className="block text-[11px] text-fg-subtle">{d.phone}</span>}</span>,
            <Link key="c" href={`/reservations/${d.id}`} className="font-mono hover:underline">{d.code}</Link>,
            `${fmtDay(d.arrival)} – ${fmtDay(d.departure)}`,
            d.status.replace('_', ' ').toLowerCase(),
            money(d.totalMinor, d.currency),
            money(d.paidMinor, d.currency),
            <b key="b" className="text-danger">{money(d.balanceMinor, d.currency)}</b>,
            d.daysPastDeparture || '—',
          ])}
          empty="Nobody owes the hotel money. 🎉"
        />
      </Section>
    </>
  );
}

/* ───────────────────────── Adjustments ───────────────────────── */

function Adjustments({ r }: { r: FinanceReportDTO }) {
  const a = r.adjustments;
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-7">
        <Kpi label="Discounts" value={mm(a.discounts)} />
        <Kpi label="Goodwill credits" value={mm(a.credits)} />
        <Kpi label="Written off" value={mm(a.writeOffs)} tone={big(a.writeOffs.UGX) ? 'bad' : undefined} />
        <Kpi label="POS discounts" value={mm(a.posDiscounts)} />
        <Kpi label="Refunds paid" value={mm(a.refunds)} />
        <Kpi label="Cancellation fees kept" value={mm(a.cancellationFees)} tone="good" />
        <Kpi label="No-show charges kept" value={mm(a.noShowRevenue)} tone="good" />
      </div>
      <Section title="Every adjustment" description="Who got money off, back, or was charged a fee — each line links to its booking">
        <DataTable
          head={['Date', 'Type', 'Booking', 'Guest', 'Reason', 'Amount']}
          rows={a.lines.map((l, i) => {
            const meta = ADJ[l.kind] ?? { label: l.kind, tone: 'neutral' as const };
            const v = big(l.amountMinor);
            return [fmtDay(l.date), <Pill key={i} tone={meta.tone}>{meta.label}</Pill>, <Link key="c" href={`/reservations/${l.reservationId}`} className="font-mono hover:underline">{l.code}</Link>, l.guest, <span key="d" className="text-fg-muted">{l.description}</span>, <span key="a" className={cn('font-medium', v < 0n && 'text-danger')}>{v < 0n ? <TrendingDown className="mr-1 inline size-3" /> : null}{money(v < 0n ? -v : v, l.currency)}</span>];
          })}
          empty="No discounts, credits, write-offs or refunds in this period."
        />
      </Section>
    </>
  );
}

/* ───────────────────────── Costs (read-only) ───────────────────────── */

function Costs({ r, vs, canManage }: { r: FinanceReportDTO; vs: string; canManage: boolean }) {
  const ex = r.house.expenses;
  const fs = r.house.financialSummary;
  const total = ex?.total ?? r.kpis.expenses;
  const net = big(r.kpis.netRevenue.UGX);
  const costRatio = net ? `${Math.round((Number(big(total.UGX)) / Number(net)) * 1000) / 10}% of net revenue` : 'no revenue in the period';
  const spent = (a: MoneyByCurrency) => big(a.UGX) > 0n || big(a.USD) > 0n;
  const cats = [...(ex?.byCategory ?? [])].filter((c) => spent(c.amount)).sort((a, b) => Number(big(b.amount.UGX) - big(a.amount.UGX)));
  const deps = [...(ex?.byDepartment ?? [])].filter((d) => spent(d.amount)).sort((a, b) => Number(big(b.amount.UGX) - big(a.amount.UGX)));
  const budgetBar = (amount: MoneyByCurrency, budget?: string, cur?: string) => {
    const b = big(budget);
    if (!b) return undefined;
    const spent = big(cur === 'USD' ? amount.USD : amount.UGX);
    const p = Math.round(Number((spent * 1000n) / b)) / 10;
    return <span className={cn(p > 100 ? 'font-medium text-danger' : 'text-fg-subtle')}>{p}% of {money(b, cur ?? 'UGX')} monthly budget</span>;
  };
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Total costs" value={mm(total)} delta={<Delta now={big(r.kpis.expenses.UGX)} before={big(r.compare.expenses.UGX)} invert label={vs} />} sub={costRatio} />
        <Kpi label="Cost of sales" value={mm(fs?.costOfSales)} sub="food & drink stock sold on" />
        <Kpi label="Operating expenses" value={mm(fs?.operatingExpenses)} sub="running the hotel" />
        <Kpi label="Unpaid to suppliers" value={mm(ex?.unpaidTotal)} tone={big(ex?.unpaidTotal?.UGX) > 0n ? 'bad' : 'good'} sub={`${ex?.unpaidCount ?? 0} bill${ex?.unpaidCount === 1 ? '' : 's'} in the period`} href={canManage ? '/expenses/unpaid' : undefined} />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="By category" description="What the money was spent on" actions={canManage ? <Link href="/expenses/categories" className="no-print text-[12px] font-medium text-fg-muted hover:text-fg">Manage categories →</Link> : undefined}>
          {cats.length ? <ShareBars rows={cats.map((c) => ({ label: <>{c.label} {c.isDirectCost && <span className="text-[10.5px] text-fg-subtle">· cost of sales</span>}</>, value: Number(big(c.amount.UGX)), display: mm(c.amount), sub: <>{c.count} expense{c.count === 1 ? '' : 's'}{c.monthlyBudgetMinor && big(c.monthlyBudgetMinor) ? <> · {budgetBar(c.amount, c.monthlyBudgetMinor, c.budgetCurrency)}</> : null}</> }))} /> : <p className="text-[12.5px] text-fg-muted">No costs recorded in this period.</p>}
        </Section>
        <Section title="By department" description="Which part of the hotel spent it">
          {deps.length ? <ShareBars rows={deps.map((d) => ({ label: d.label, value: Number(big(d.amount.UGX)), display: mm(d.amount), sub: <>{d.count} expense{d.count === 1 ? '' : 's'}{d.monthlyBudgetMinor && big(d.monthlyBudgetMinor) ? <> · {budgetBar(d.amount, d.monthlyBudgetMinor, d.budgetCurrency)}</> : null}</> }))} /> : <p className="text-[12.5px] text-fg-muted">No costs recorded in this period.</p>}
        </Section>
      </div>
      <Section title="Top suppliers" description="Who the hotel bought the most from in the period" actions={canManage ? <Link href="/expenses/suppliers" className="no-print text-[12px] font-medium text-fg-muted hover:text-fg">Manage suppliers →</Link> : undefined}>
        <DataTable head={['Supplier', 'Supplies', 'Bills', 'Spent', 'Still owed']} rows={(ex?.topSuppliers ?? []).map((s) => [<b key={s.name}>{s.name}</b>, s.categoryLabel ?? '—', s.count, mm(s.amount), big(s.unpaid.UGX) || big(s.unpaid.USD) ? <span key="o" className="font-medium text-danger">{mm(s.unpaid)}</span> : '—'])} empty="No supplier bills in this period." />
      </Section>
      <Section title="Spending by day" description="Costs recorded each day (UGX)">
        <ColumnChart data={r.daily.map((d) => ({ date: d.date, count: Number(d.expensesUGX) }))} label="Spent" endLabel="last" format={(n) => money(Math.round(n), 'UGX')} height={150} caption={<>Spent · <b className="text-fg">{mm(total)}</b> in the period</>} />
      </Section>
      {canManage && <p className="no-print text-[12px] text-fg-muted">To record, correct or pay an expense, go to <Link href="/expenses" className="font-medium text-fg hover:underline">Expenses & suppliers</Link>.</p>}
    </>
  );
}

/* ───────────────────────── Team performance ───────────────────────── */

type StaffSort = 'actions' | 'sales' | 'desk' | 'kitchen' | 'rooms' | 'attendance';
const STAFF_SORT: Record<StaffSort, { label: string; score: (x: StaffPerformanceRowDTO) => number }> = {
  actions: { label: 'Most work done', score: (x) => x.totalActions },
  sales: { label: 'POS sales', score: (x) => Number(big(x.posRevenue.UGX)) + x.posOrders },
  desk: { label: 'Front desk', score: (x) => x.checkIns + x.checkOuts + x.bookingsCreated + x.receiptsIssued },
  kitchen: { label: 'Kitchen tickets', score: (x) => x.kotTickets },
  rooms: { label: 'Rooms', score: (x) => x.roomsCleaned + x.roomsInspected },
  attendance: { label: 'Attendance', score: (x) => x.attendancePercent ?? -1 },
};

function Team({ r }: { r: FinanceReportDTO }) {
  const sp = r.staffPerformance;
  const [dept, setDept] = useState('');
  const [sort, setSort] = useState<StaffSort>('actions');
  const depts = [...new Map(sp.rows.map((x) => [x.department, x.departmentLabel])).entries()];
  const rows = sp.rows.filter((x) => !dept || x.department === dept).sort((a, b) => STAFF_SORT[sort].score(b) - STAFF_SORT[sort].score(a) || a.name.localeCompare(b.name));
  const att = sp.shiftsScheduled ? Math.round((sp.shiftsPresent / sp.shiftsScheduled) * 1000) / 10 : null;
  const what = (x: StaffPerformanceRowDTO) => {
    const parts: string[] = [];
    if (x.posOrders) parts.push(`${x.posOrders} bill${x.posOrders === 1 ? '' : 's'} · ${mm(x.posRevenue, { compact: true })}`);
    if (x.kotTickets) parts.push(`${x.kotTickets} ticket${x.kotTickets === 1 ? '' : 's'} cooked${x.avgPrepMinutes !== null ? ` · ${x.avgPrepMinutes} min avg` : ''}`);
    if (x.checkIns || x.checkOuts) parts.push(`${x.checkIns} check-in${x.checkIns === 1 ? '' : 's'}, ${x.checkOuts} out`);
    if (x.bookingsCreated) parts.push(`${x.bookingsCreated} booking${x.bookingsCreated === 1 ? '' : 's'}`);
    if (x.receiptsIssued) parts.push(`${x.receiptsIssued} receipt${x.receiptsIssued === 1 ? '' : 's'} · ${mm(x.collected, { compact: true })}`);
    if (x.roomsCleaned || x.roomsInspected) parts.push(`${x.roomsCleaned} cleaned, ${x.roomsInspected} inspected`);
    if (x.workOrdersResolved) parts.push(`${x.workOrdersResolved} fault${x.workOrdersResolved === 1 ? '' : 's'} fixed`);
    if (x.gymCheckIns) parts.push(`${x.gymCheckIns} gym visit${x.gymCheckIns === 1 ? '' : 's'}`);
    return parts;
  };
  const best = Math.max(1, ...rows.map((x) => x.totalActions));
  const chef = [...sp.rows].filter((x) => x.kotTickets > 0).sort((a, b) => b.kotTickets - a.kotTickets)[0];
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="People who did measurable work" value={`${sp.contributingStaffCount} of ${sp.activeStaffCount}`} sub="active staff accounts and roster" />
        <Kpi label="POS bills served" value={sp.posOrders} sub={mm(sp.posRevenue)} />
        <Kpi label="Guests checked in / out" value={`${sp.checkIns} / ${sp.checkOuts}`} sub={`${sp.bookingsCreated} bookings taken · ${sp.receiptsIssued} receipts`} />
        <Kpi label="Shift attendance" value={att === null ? '—' : `${att}%`} tone={att !== null && att < 85 ? 'bad' : undefined} sub={sp.shiftsScheduled ? `${sp.shiftsPresent} of ${sp.shiftsScheduled} shifts worked` : 'no rostered shifts'} />
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Star icon={Award} title="Top seller" who={sp.topSalesStaff?.name} detail={sp.topSalesStaff ? `${sp.topSalesStaff.orders} bills · ${mm(sp.topSalesStaff.revenue)}` : undefined} />
        <Star icon={ConciergeBell} title="Front desk" who={sp.topDeskStaff?.name} detail={sp.topDeskStaff ? `${sp.topDeskStaff.actions} desk actions · ${mm(sp.topDeskStaff.collected)} collected` : undefined} />
        <Star icon={ChefHat} title="Kitchen" who={chef?.name} detail={chef ? `${chef.kotTickets} ticket${chef.kotTickets === 1 ? '' : 's'} cooked${chef.avgPrepMinutes !== null ? ` · ${chef.avgPrepMinutes} min avg` : ''}` : undefined} />
        <Star icon={Sparkles} title="Housekeeping" who={sp.topHousekeepingStaff?.name} detail={sp.topHousekeepingStaff ? `${sp.topHousekeepingStaff.roomsCleaned} cleaned · ${sp.topHousekeepingStaff.roomsInspected} inspected` : undefined} />
      </div>

      <Section
        title="Everyone"
        description="Counted from bills, tickets, check-ins, receipts, cleaning, repairs and the roster — nothing typed in by hand"
        actions={
          <div className="no-print flex flex-wrap items-center gap-2">
            <select aria-label="Department" value={dept} onChange={(e) => setDept(e.target.value)} className="h-8 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium">
              <option value="">All departments</option>
              {depts.map(([c, l]) => <option key={c} value={c}>{l}</option>)}
            </select>
            <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as StaffSort)} className="h-8 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium">
              {(Object.keys(STAFF_SORT) as StaffSort[]).map((k) => <option key={k} value={k}>Sort: {STAFF_SORT[k].label}</option>)}
            </select>
          </div>
        }
      >
        {rows.length === 0 ? <p className="text-[12.5px] text-fg-muted">Nobody recorded any work in this period.</p> : (
          <ul className="divide-y divide-line">
            {rows.map((x, i) => {
              const parts = what(x);
              return (
                <li key={x.id} className="grid gap-2 py-2.5 sm:grid-cols-[2rem_minmax(12rem,16rem)_1fr_9rem] sm:items-center">
                  <span className="text-[12px] font-semibold tabular text-fg-subtle">{i + 1}</span>
                  <span><b className="text-[13px] text-fg">{x.name}</b><span className="block text-[11px] text-fg-subtle">{x.jobTitle} · {x.departmentLabel}</span></span>
                  <span className="text-[12px] text-fg-muted">
                    {parts.length ? parts.join(' · ') : <span className="text-fg-subtle">No recorded work</span>}
                    {(x.posOpenOrders > 0 || x.posCancelledOrders > 0) && <span className="ml-1 text-warning">· {x.posOpenOrders ? `${x.posOpenOrders} open` : ''}{x.posOpenOrders && x.posCancelledOrders ? ', ' : ''}{x.posCancelledOrders ? `${x.posCancelledOrders} cancelled` : ''}</span>}
                  </span>
                  <span className="grid gap-1">
                    <span className="flex justify-between text-[11px] tabular"><b className="text-fg">{x.totalActions} actions</b><span className={cn(x.attendancePercent !== null && x.attendancePercent < 85 ? 'text-danger' : 'text-fg-subtle')}>{x.attendancePercent === null ? '' : `${x.attendancePercent}% shifts`}</span></span>
                    <span className="h-1.5 overflow-hidden rounded-full bg-surface-2"><span className="block h-full rounded-full" style={{ width: `${(x.totalActions / best) * 100}%`, minWidth: x.totalActions ? 3 : 0, background: 'var(--series)' }} /></span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Section>
      <p className="text-[11.5px] text-fg-muted">Each person can see their own detailed report under <Link href="/account/performance" className="font-medium text-fg hover:underline">My performance</Link>.</p>
    </>
  );
}

function Star({ icon: Icon, title, who, detail }: { icon: typeof Award; title: string; who?: string; detail?: string }) {
  return (
    <div className="card flex gap-3 p-3.5">
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-2"><Icon className="size-4 text-fg-muted" aria-hidden /></span>
      <span className="min-w-0">
        <span className="block text-[10.5px] font-semibold uppercase tracking-wider text-fg-subtle">{title}</span>
        {who ? <><b className="block truncate text-[13.5px] text-fg">{who}</b><span className="text-[11.5px] text-fg-muted">{detail}</span></> : <span className="text-[12px] text-fg-subtle">No activity yet</span>}
      </span>
    </div>
  );
}

export default function Page() {
  return <Suspense><Reports /></Suspense>;
}
