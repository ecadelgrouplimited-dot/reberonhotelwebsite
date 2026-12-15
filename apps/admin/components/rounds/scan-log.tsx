'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { RoundScanDTO } from '@reberon/contracts';
import { get } from '@/lib/api';
import { Pill, Skeleton } from '@/components/ui/bits';
import { SelectInput, TextInput } from '@/components/ui/field';
import { ScanPhoto, StatusPill, dayTimeOf } from './scan-bits';
import { ScanDetail } from './today-board';

const ymd = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(d);

/** Every scan, newest first, with filters (ADR-095). */
export function ScanLog() {
  const [from, setFrom] = useState(() => ymd(new Date(Date.now() - 6 * 86_400_000)));
  const [to, setTo] = useState(() => ymd(new Date()));
  const [status, setStatus] = useState('');
  const [issues, setIssues] = useState(false);
  const [num, setNum] = useState('');
  const [view, setView] = useState<RoundScanDTO | null>(null);
  const q = useQuery({
    queryKey: ['rounds', 'log', from, to, status, issues, num.trim()],
    queryFn: () => get<RoundScanDTO[]>(num.trim() ? `/rounds/scans?q=${encodeURIComponent(num.trim())}` : `/rounds/scans?from=${from}&to=${to}${status ? `&status=${status}` : ''}${issues ? '&issues=1' : ''}`),
  });
  const rows = q.data ?? [];
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <TextInput label="Round number" placeholder="RND-26-000123" value={num} onChange={(e) => setNum(e.target.value)} />
        <TextInput label="From" type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        <TextInput label="To" type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} />
        <SelectInput label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All</option><option value="SUBMITTED">To confirm</option><option value="CONFIRMED">Confirmed</option><option value="REJECTED">Rejected</option>
        </SelectInput>
        <label className="mb-2 inline-flex items-center gap-1.5 text-[13px]"><input type="checkbox" checked={issues} onChange={(e) => setIssues(e.target.checked)} /> Problems only</label>
        <span className="mb-2 ml-auto text-[12.5px] text-fg-muted">{rows.length} scan{rows.length === 1 ? '' : 's'}</span>
      </div>
      {q.isLoading ? <Skeleton className="h-64" /> : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[860px] text-left text-[13px]">
            <thead className="border-b border-line bg-surface-2/40 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
              <tr><th className="px-3 py-2" /><th className="px-3 py-2">Number</th><th className="px-3 py-2">When</th><th className="px-3 py-2">Checkpoint</th><th className="px-3 py-2">Who</th><th className="px-3 py-2">Timing</th><th className="px-3 py-2">Flags</th><th className="px-3 py-2">Status</th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((s) => (
                <tr key={s.id} className="cursor-pointer align-middle hover:bg-surface-2/40" onClick={() => setView(s)}>
                  <td className="px-3 py-1.5"><ScanPhoto scanId={s.id} className="size-9" /></td>
                  <td className="whitespace-nowrap px-3 py-1.5 font-mono text-[12px]">{s.number}</td>
                  <td className="whitespace-nowrap px-3 py-1.5">{dayTimeOf(s.scannedAt)}</td>
                  <td className="px-3 py-1.5"><b>{s.checkpointName}</b><span className="block text-[11px] text-fg-muted">{s.checkpointCode}</span></td>
                  <td className="px-3 py-1.5">{s.userName}</td>
                  <td className="px-3 py-1.5">{s.timing === 'ON_TIME' ? 'On time' : s.timing === 'LATE' ? 'Late' : 'Extra'}</td>
                  <td className="px-3 py-1.5">{s.issue && <Pill tone="amber">Problem</Pill>} {s.flags.filter((f) => f !== 'ITEM_FAILED').length ? <Pill tone="neutral">{s.flags.filter((f) => f !== 'ITEM_FAILED').length} flag{s.flags.length > 1 ? 's' : ''}</Pill> : null}</td>
                  <td className="px-3 py-1.5"><StatusPill status={s.status} /></td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={8} className="px-3 py-4 text-center text-fg-muted">No scans in this period.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {view && <ScanDetail s={view} onClose={() => setView(null)} />}
    </div>
  );
}
