'use client';
import { Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import * as SI from 'lucide-react';
import type { SalesDept } from '@reberon/contracts';
import { SALES_DEPTS } from '@reberon/contracts';
import { cn } from '@/lib/cn';
import { TextInput } from '@/components/ui/field';
import { PageHeader } from '@/components/ui/bits';
import { focusSearch, useScreenActions } from '@/components/os/screen-actions';
import { SalesLedger, periodText } from '@/components/reports/sales-ledger';
import { VIEWS, type ViewKey } from '@/components/reports/sales-views';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date());
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const monthStart = (d: string) => `${d.slice(0, 8)}01`;
const weekStart = (d: string) => plus(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7));
const PERIODS: { label: string; range: () => [string, string] }[] = [
  { label: 'Today', range: () => [today(), today()] },
  { label: 'Yesterday', range: () => [plus(today(), -1), plus(today(), -1)] },
  { label: 'This week', range: () => [weekStart(today()), today()] },
  { label: 'Month to date', range: () => [monthStart(today()), today()] },
  { label: 'Last month', range: () => { const end = plus(monthStart(today()), -1); return [monthStart(end), end]; } },
  { label: 'Last 90 days', range: () => [plus(today(), -89), today()] },
  { label: 'Year to date', range: () => [`${today().slice(0, 4)}-01-01`, today()] },
];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function Ledger() {
  const router = useRouter();
  const params = useSearchParams();
  const f = params.get('from') ?? '';
  const t = params.get('to') ?? '';
  const valid = DAY.test(f) && DAY.test(t) && f <= t;
  const [from, to] = valid ? [f, t] : [today(), today()];
  const view = (VIEWS.find((v) => v.key === params.get('view'))?.key ?? 'items') as ViewKey;
  const dept = (SALES_DEPTS.find((d) => d.code === params.get('dept'))?.code ?? '') as SalesDept | '';
  const go = (a: string, b: string, v: ViewKey = view) => router.replace(`/sales-ledger?from=${a}&to=${b}&view=${v}`, { scroll: false });
  const step = (n: number) => { const len = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1; go(plus(from, n * len), plus(to, n * len)); };
  useScreenActions('Sales ledger', [
    ...VIEWS.slice(0, 9).map((v, i) => ({ label: v.label, icon: SI.Table2, key: String(i + 1), onSelect: () => go(from, to, v.key) })),
    { kind: 'separator' as const },
    { label: 'Search sales', icon: SI.Search, key: '/', onSelect: () => focusSearch() },
    { label: 'Earlier', icon: SI.ChevronLeft, key: 'j', onSelect: () => step(-1) },
    { label: 'Later', icon: SI.ChevronRight, key: 'k', onSelect: () => step(1) },
    { label: 'Today', icon: SI.CalendarCheck, key: 't', onSelect: () => go(today(), today()) },
    { label: 'Reconcile', icon: SI.Scale, key: 'r', onSelect: () => go(from, to, 'reconcile') },
    { label: 'Financial reports', icon: SI.ChartColumnBig, key: 'f', onSelect: () => router.push('/reports') },
  ]);
  return (
    <div className="fade-in">
      <PageHeader
        title="Sales ledger"
        description={`Everything the hotel sold, ${periodText(from, to)}, by department and checked against the money`}
      />
      <div className="no-print mb-4 flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap rounded-lg border border-line bg-surface p-0.5 text-xs">
          {PERIODS.map((p) => {
            const [a, b] = p.range();
            const on = a === from && b === to;
            return <button key={p.label} type="button" aria-pressed={on} onClick={() => go(a, b)} className={cn('rounded-md px-2.5 py-1 font-medium transition', on ? 'bg-fg text-bg' : 'text-fg-muted hover:text-fg')}>{p.label}</button>;
          })}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" onClick={() => step(-1)} className="grid size-8 place-items-center rounded-lg border border-line text-fg-muted hover:text-fg" aria-label="Earlier"><SI.ChevronLeft className="size-4" /></button>
          <TextInput type="date" aria-label="From" value={from} onChange={(e) => DAY.test(e.target.value) && go(e.target.value, e.target.value > to ? e.target.value : to)} />
          <TextInput type="date" aria-label="To" value={to} onChange={(e) => DAY.test(e.target.value) && go(e.target.value < from ? e.target.value : from, e.target.value)} />
          <button type="button" onClick={() => step(1)} className="grid size-8 place-items-center rounded-lg border border-line text-fg-muted hover:text-fg" aria-label="Later"><SI.ChevronRight className="size-4" /></button>
        </div>
      </div>
      <SalesLedger from={from} to={to} view={view} onView={(v) => go(from, to, v)} dept={dept} />
    </div>
  );
}

export default function Page() {
  return <Suspense><Ledger /></Suspense>;
}
