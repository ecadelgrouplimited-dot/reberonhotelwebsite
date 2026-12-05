'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Award, Info } from 'lucide-react';
import type { MyPerformanceDTO } from '@reberon/contracts';
import { get } from '@/lib/api';
import { useMe } from '@/lib/providers';
import { money } from '@/lib/money';
import { cn } from '@/lib/cn';
import { dateTime } from '@/lib/format';
import { fileSlug } from '@/lib/print';
import { PrintButton } from '@/components/ui/export-menu';
import { PageHeader, Pill, Section, Skeleton } from '@/components/ui/bits';
import { TextInput } from '@/components/ui/field';
import { ColumnChart } from '@/components/charts/charts';
import { DataTable, Kpi, big, fmtDay, mm } from '@/components/reports/finance-ui';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date());
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const monthStart = (d: string) => `${d.slice(0, 8)}01`;
const PERIODS = {
  today: { label: 'Today', range: () => [today(), today()] },
  week: { label: 'Last 7 days', range: () => [plus(today(), -6), today()] },
  month: { label: 'This month', range: () => [monthStart(today()), today()] },
  lastMonth: { label: 'Last month', range: () => { const e = plus(monthStart(today()), -1); return [monthStart(e), e]; } },
  last90: { label: 'Last 90 days', range: () => [plus(today(), -89), today()] },
} as const;
type Period = keyof typeof PERIODS | 'custom';

const SHIFT_TONE: Record<string, 'green' | 'amber' | 'red' | 'neutral' | 'blue'> = {
  PRESENT: 'green', COMPLETED: 'green', CHECKED_IN: 'blue', LATE: 'amber', ABSENT: 'red', ON_LEAVE: 'neutral', EXCUSED: 'neutral', SCHEDULED: 'neutral',
};
const ordinal = (n: number) => `${n}${['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10 < 4 ? n % 10 : 0]}`;

/** Each person's own report. The API only ever returns the signed-in user — nobody can look at anyone else here. */
export default function MyPerformancePage() {
  const me = useMe();
  const [period, setPeriod] = useState<Period>('month');
  const [custom, setCustom] = useState({ from: plus(today(), -30), to: today() });
  const [from, to] = period === 'custom' ? [custom.from, custom.to] : PERIODS[period].range();
  const { data: p, isLoading, error, isFetching } = useQuery({
    queryKey: ['my-performance', from, to],
    queryFn: () => get<MyPerformanceDTO>(`/me/performance?from=${from}&to=${to}`),
    enabled: from <= to,
    placeholderData: (prev) => prev,
  });
  const periodLabel = `${fmtDay(from)} – ${fmtDay(to)} ${to.slice(0, 4)}`;
  const x = p?.me;

  const highlights = x ? [
    x.posOrders ? { k: 'Bills served', v: x.posOrders, s: `${mm(x.posRevenue)} · average ${mm(x.posAvgCheck)}` } : null,
    x.kotTickets ? { k: 'Kitchen tickets cooked', v: x.kotTickets, s: x.avgPrepMinutes !== null ? `${x.avgPrepMinutes} min from start to ready, on average` : 'started by you' } : null,
    x.checkIns || x.checkOuts ? { k: 'Check-ins / check-outs', v: `${x.checkIns} / ${x.checkOuts}`, s: 'guests you handled at the desk' } : null,
    x.bookingsCreated ? { k: 'Bookings taken', v: x.bookingsCreated, s: mm(x.bookingsRevenue) } : null,
    x.receiptsIssued ? { k: 'Receipts issued', v: x.receiptsIssued, s: `${mm(x.collected)} collected` } : null,
    x.roomsCleaned || x.roomsInspected ? { k: 'Rooms cleaned / inspected', v: `${x.roomsCleaned} / ${x.roomsInspected}`, s: 'housekeeping tasks closed' } : null,
    x.workOrdersResolved ? { k: 'Faults fixed', v: x.workOrdersResolved, s: 'maintenance jobs completed' } : null,
    x.gymCheckIns ? { k: 'Health club visits logged', v: x.gymCheckIns, s: 'members and guests checked in' } : null,
  ].filter(Boolean) as { k: string; v: number | string; s: string }[] : [];

  return (
    <div className="fade-in">
      <PageHeader
        title="My performance"
        description={`${me.name} · ${periodLabel} · only you (and managers) can see this`}
        actions={<PrintButton options={() => ({ title: `Performance · ${me.name}`, subtitle: periodLabel, filename: `reberon-performance-${fileSlug(me.name)}-${from}-to-${to}` })} />}
      />

      <div className="no-print mb-4 flex flex-wrap items-center gap-2 border-b border-line pb-3.5">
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
      </div>

      {error && <p className="mb-4 rounded-xl border border-danger/30 bg-danger/5 px-4 py-3 text-[13px] text-danger">{(error as Error).message}</p>}
      {isLoading || !p || !x ? <Skeleton className="h-96" /> : (
        <div className={cn('grid gap-5 transition-opacity', isFetching && 'opacity-60')}>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi label="Things you got done" value={x.totalActions} sub={`team average ${p.teamAverage.actions}`} tone={x.totalActions && x.totalActions >= p.teamAverage.actions ? 'good' : undefined} />
            <Kpi label="Your place on the team" value={p.rank.actions ? `${ordinal(p.rank.actions)} of ${p.teamSize}` : '—'} sub="by work done in the period" />
            <Kpi label="Your sales" value={mm(x.posRevenue)} sub={p.rank.sales ? `${ordinal(p.rank.sales)} on the team · ${x.posOrders} bills` : 'no bills settled'} />
            <Kpi label="Shift attendance" value={x.attendancePercent === null ? '—' : `${x.attendancePercent}%`} tone={x.attendancePercent !== null && x.attendancePercent < 85 ? 'bad' : undefined} sub={x.shiftsScheduled ? `${x.shiftsPresent} of ${x.shiftsScheduled} shifts worked` : 'no rostered shifts'} />
          </div>

          {highlights.length > 0 ? (
            <Section title="What you did" description="Counted from the records you leave in the system — bills, tickets, check-ins, receipts, cleaning and repairs">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {highlights.map((h) => (
                  <div key={h.k} className="rounded-xl border border-line bg-surface-2/40 p-3">
                    <p className="text-[11px] text-fg-muted">{h.k}</p>
                    <p className="mt-0.5 text-xl font-semibold tabular text-fg">{h.v}</p>
                    <p className="text-[11.5px] text-fg-subtle">{h.s}</p>
                  </div>
                ))}
              </div>
              {(x.posOpenOrders > 0 || x.posCancelledOrders > 0) && (
                <p className="mt-3 flex items-center gap-1.5 text-[12px] text-warning"><Info className="size-3.5" />{x.posOpenOrders ? `${x.posOpenOrders} of your bills are still open` : ''}{x.posOpenOrders && x.posCancelledOrders ? ' · ' : ''}{x.posCancelledOrders ? `${x.posCancelledOrders} cancelled` : ''}</p>
              )}
            </Section>
          ) : (
            <Section><p className="flex items-center gap-2 text-[13px] text-fg-muted"><Award className="size-4" /> Nothing recorded under your name in this period yet. Bills you serve, tickets you cook, guests you check in, receipts you issue and rooms you clean will show up here.</p></Section>
          )}

          <Section title="Day by day" description="Everything you recorded each day">
            <ColumnChart data={p.daily.map((d) => ({ date: d.date, count: d.actions }))} label="Actions" endLabel="last" height={150} caption={<>{x.totalActions} actions · busiest day {(() => { const b = [...p.daily].sort((a, c) => c.actions - a.actions)[0]; return b && b.actions ? `${fmtDay(b.date)} (${b.actions})` : '—'; })()}</>} />
          </Section>

          <div className="grid gap-5 lg:grid-cols-2">
            {p.topItems.length > 0 && (
              <Section title="What you sold most" description="On bills you served">
                <DataTable head={['Item', 'Qty', 'Value']} rows={p.topItems.map((i) => [i.name, i.quantity, mm(i.revenue)])} />
              </Section>
            )}
            {p.recentBills.length > 0 && (
              <Section title="Your recent bills" description="Settled, newest first">
                <DataTable head={['Bill', 'Where', 'When', 'Items', 'Total']} rows={p.recentBills.map((b) => [<span key={b.id} className="font-mono">{b.orderNumber}</span>, `${b.outlet}${b.tableOrRoom ? ` · ${b.tableOrRoom}` : ''}`, dateTime(b.settledAt), b.items, money(b.totalMinor, b.currency)])} />
              </Section>
            )}
            {p.recentTickets.length > 0 && (
              <Section title="Tickets you cooked" description="Kitchen and bar tickets you started, newest first">
                <DataTable head={['Ticket', 'What', 'Started', 'Time to ready']} rows={p.recentTickets.map((t) => [<span key={t.id} className="font-mono">{t.orderNumber}·{t.seq}</span>, <span key="i" className="text-fg-muted">{t.items}</span>, dateTime(t.startedAt), t.minutes === null ? <Pill key="m" tone="amber">not marked ready</Pill> : `${t.minutes} min`])} />
              </Section>
            )}
            {p.shifts.length > 0 && (
              <Section title="Your shifts" description="From the roster">
                <DataTable head={['Date', 'Shift', 'Department', 'Hours', 'Attendance']} rows={p.shifts.map((s) => [fmtDay(s.date), s.shiftType.toLowerCase(), s.department, s.start && s.end ? `${s.start}–${s.end}` : '—', <Pill key="s" tone={SHIFT_TONE[s.status] ?? 'neutral'}>{s.status.replace('_', ' ').toLowerCase()}</Pill>])} />
              </Section>
            )}
          </div>

          <p className="text-[11px] text-fg-subtle">Team figures are averages over the {p.teamSize} colleague{p.teamSize === 1 ? '' : 's'} who did measurable work in the period — no one else’s details are shown. Generated {dateTime(p.generatedAt)}.{big(x.posRevenue.USD) ? ' UGX and USD are never added together.' : ''}</p>
        </div>
      )}
    </div>
  );
}
