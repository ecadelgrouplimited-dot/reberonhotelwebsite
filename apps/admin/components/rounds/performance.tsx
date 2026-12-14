'use client';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import type { RoundsPerformanceDTO } from '@reberon/contracts';
import { get } from '@/lib/api';
import { cn } from '@/lib/cn';
import { printDocument as printNode } from '@/lib/print';
import { Button } from '@/components/ui/button';
import { Empty, Skeleton } from '@/components/ui/bits';
import { TextInput } from '@/components/ui/field';

const ymd = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(d);
const day = (s: string) => new Date(`${s}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const lag = (m: number | null) => (m === null ? '—' : m < 60 ? `${m} min` : `${Math.round((m / 60) * 10) / 10} h`);
const tone = (pct: number) => (pct >= 90 ? 'text-success' : pct >= 70 ? 'text-warning' : 'text-danger');

const RANGES: [string, number | 'month'][] = [['Today', 0], ['7 days', 6], ['30 days', 29], ['This month', 'month']];

/** Who did what, what was missed, what the managers confirmed (ADR-095: performance reports on everything). */
export function Performance() {
  const [from, setFrom] = useState(() => ymd(new Date(Date.now() - 6 * 86_400_000)));
  const [to, setTo] = useState(() => ymd(new Date()));
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const q = useQuery({ queryKey: ['rounds', 'performance', from, to], queryFn: () => get<RoundsPerformanceDTO>(`/rounds/performance?from=${from}&to=${to}`) });
  const d = q.data;
  const pick = (r: number | 'month') => {
    const now = new Date();
    setTo(ymd(now));
    setFrom(r === 'month' ? `${ymd(now).slice(0, 7)}-01` : ymd(new Date(now.getTime() - r * 86_400_000)));
  };
  const maxDue = useMemo(() => Math.max(1, ...(d?.days.map((x) => x.due) ?? [1])), [d]);

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="mb-0.5 flex flex-wrap gap-1">
          {RANGES.map(([l, r]) => (
            <Button key={l} size="sm" variant="secondary" onClick={() => pick(r)}>{l}</Button>
          ))}
        </div>
        <TextInput label="From" type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        <TextInput label="To" type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} />
        <Button className="ml-auto" size="sm" variant="secondary" icon={<Printer className="size-3.5" />} disabled={!d} onClick={() => node && void printNode({ title: `Duty rounds ${from} to ${to}`, node, orientation: 'landscape' })}>Print / PDF</Button>
      </div>

      {q.isLoading ? (
        <Skeleton className="h-96" />
      ) : q.error || !d ? (
        <Empty title="Could not load the report" body={(q.error as Error)?.message} />
      ) : (
        <div ref={setNode} className="grid gap-3">
          <p className="text-[13px] font-semibold">Duty rounds · {day(d.from)} to {day(d.to)}</p>
          <div className="grid grid-cols-2 gap-2.5 md:grid-cols-6">
            <Tile label="Done" value={`${d.totals.compliance}%`} sub={`${d.totals.done} of ${d.totals.due} rounds`} cls={tone(d.totals.compliance)} />
            <Tile label="Confirmed" value={`${d.totals.confirmedRate}%`} sub={`${d.totals.confirmed} confirmed`} cls={tone(d.totals.confirmedRate)} />
            <Tile label="Missed" value={d.totals.missed} cls={d.totals.missed ? 'text-danger' : ''} sub={d.totals.excused ? `${d.totals.excused} excused` : undefined} />
            <Tile label="Late scans" value={d.totals.late} />
            <Tile label="Rejected" value={d.totals.rejected} cls={d.totals.rejected ? 'text-danger' : ''} sub={d.totals.waiting ? `${d.totals.waiting} not yet checked` : undefined} />
            <Tile label="Problems reported" value={d.totals.issues} />
          </div>

          {d.days.length > 1 && (
            <section className="card p-4">
              <p className="mb-2 text-[13px] font-semibold">Day by day (dark: done, light: due)</p>
              <div className="flex h-24 items-end gap-1">
                {d.days.map((x) => (
                  <div key={x.date} className="relative flex-1 rounded-t bg-surface-2" style={{ height: `${(x.due / maxDue) * 100}%` }} title={`${day(x.date)} · ${x.done}/${x.due} done · ${x.confirmed} confirmed`}>
                    {x.due > 0 && <div className={cn('absolute inset-x-0 bottom-0 rounded-t', x.done / x.due >= 0.9 ? 'bg-success' : 'bg-warning')} style={{ height: `${(x.done / x.due) * 100}%` }} />}
                  </div>
                ))}
              </div>
            </section>
          )}

          <Table title="Staff" empty="Nobody scanned in this period." head={['Person', 'Scans', 'On time', 'Late', 'Extra', 'Confirmed', 'Rejected', 'Not checked', 'Problems', 'Flags']} rows={d.people.map((p) => [p.name, p.scans, p.onTime, p.late, p.extra, p.confirmed, p.rejected, p.waiting, p.issues, p.flagged])} />
          <Table title="Departments (worst first)" empty="No scheduled rounds in this period." head={['Department', 'Done %', 'Due', 'Done', 'Missed', 'Confirmed', 'Rejected']} rows={d.departments.map((x) => [x.name, `${x.compliance}%`, x.due, x.done, x.missed, x.confirmed, x.rejected])} />
          <Table title="Managers: what they confirmed, and how soon" empty="Nothing was confirmed in this period." head={['Manager', 'Confirmed', 'Rejected', 'Typical delay after the work']} rows={d.managers.map((m) => [m.name, m.confirmed, m.rejected, lag(m.medianLagMin)])} />
          <Table title="Checkpoints (worst first)" empty="No checkpoints." head={['Checkpoint', 'Department', 'Done %', 'Due', 'Missed', 'Confirmed', 'Problems']} rows={d.checkpoints.map((c) => [c.name, c.departmentName ?? 'Anyone', `${c.compliance}%`, c.due, c.missed, c.confirmed, c.issues])} />
          <Table title="Checks that fail most (for buying and planning)" empty="No failed checks." head={['Check', 'Where', 'Times']} rows={d.failures.map((f) => [f.label, f.checkpointName, f.count])} />
        </div>
      )}
    </div>
  );
}

function Tile({ label, value, sub, cls }: { label: string; value: number | string; sub?: string; cls?: string }) {
  return (
    <div className="card px-3.5 py-2.5">
      <span className="text-[11px] font-medium text-fg-muted">{label}</span>
      <p className={cn('text-[1.35rem] font-bold tabular', cls)}>{value}</p>
      {sub && <p className="text-[11px] text-fg-subtle">{sub}</p>}
    </div>
  );
}

function Table({ title, head, rows, empty }: { title: string; head: string[]; rows: (string | number)[][]; empty: string }) {
  return (
    <section className="card overflow-hidden">
      <p className="border-b border-line px-4 py-2.5 text-[13px] font-semibold">{title}</p>
      {!rows.length ? (
        <p className="px-4 py-3 text-[13px] text-fg-muted">{empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-[12.5px]">
            <thead className="bg-surface-2/40 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
              <tr>{head.map((h, i) => <th key={h} className={cn('px-3 py-2', i > 0 && 'text-right')}>{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((r, i) => (
                <tr key={i}>{r.map((c, k) => <td key={k} className={cn('px-3 py-1.5', k > 0 && 'text-right tabular')}>{c}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
