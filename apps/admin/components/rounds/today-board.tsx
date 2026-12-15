'use client';
import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ClipboardList, Receipt, Wrench } from 'lucide-react';
import type { RoundDueDTO, RoundScanDTO, RoundsTodayDTO } from '@reberon/contracts';
import { ApiError, get, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Empty, Pill, Skeleton } from '@/components/ui/bits';
import { Dialog } from '@/components/ui/dialog';
import { TextInput } from '@/components/ui/field';
import { ReceiptSheet } from './receipt';
import { ScanAnswers, ScanFlags, ScanPhoto, StatusPill, dayTimeOf, timeOf } from './scan-bits';

const DOT: Record<RoundDueDTO['state'], string> = {
  DONE: 'bg-success',
  LATE: 'bg-warning',
  MISSED: 'bg-danger',
  DUE: 'bg-fg animate-pulse',
  UPCOMING: 'bg-line-strong',
  EXCUSED: 'bg-fg-subtle',
};
const WORD: Record<RoundDueDTO['state'], string> = { DONE: 'on time', LATE: 'late', MISSED: 'missed', DUE: 'due now', UPCOMING: 'later', EXCUSED: 'excused' };

/** Managers: today's rounds, what is missed, what waits for confirmation (ADR-095). */
export function TodayBoard() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['rounds', 'today'], queryFn: () => get<RoundsTodayDTO>('/rounds/today'), refetchInterval: 60_000 });
  const waiting = useQuery({ queryKey: ['rounds', 'waiting'], queryFn: () => get<RoundScanDTO[]>('/rounds/waiting'), refetchInterval: 60_000 });
  const [miss, setMiss] = useState<{ checkpointId: string; name: string; dueAt: string } | null>(null);
  const [view, setView] = useState<RoundScanDTO | null>(null);
  const d = q.data;
  if (q.isLoading || !d) return <Skeleton className="h-96" />;
  const maxDue = Math.max(1, ...d.byHour.map((h) => h.due));
  const missed = d.checkpoints.flatMap((c) => c.dues.filter((x) => x.state === 'MISSED').map((x) => ({ c, x })));
  const missedBy = d.checkpoints.map((c) => ({ c, xs: c.dues.filter((x) => x.state === 'MISSED') })).filter((g) => g.xs.length);

  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-2.5 md:grid-cols-6">
        <Stat label="Done" value={`${d.compliance}%`} sub={`${d.done} of ${d.due} due so far`} tone={d.compliance >= 90 ? 'ok' : 'warn'} />
        <Stat label="Confirmed by a manager" value={`${d.confirmedRate}%`} sub={`${d.confirmed} confirmed`} tone={d.confirmedRate >= 90 ? 'ok' : 'warn'} />
        <Stat label="Missed" value={d.missed} tone={d.missed ? 'bad' : 'ok'} />
        <Stat label="Waiting for confirmation" value={d.waitingConfirmation} tone={d.waitingConfirmation ? 'warn' : 'ok'} />
        <Stat label="Problems reported" value={d.issues} />
        <Stat label="Scans today" value={d.scansToday} sub={`${d.scansYesterdayByNow} yesterday by now`} />
      </div>

      <section className="card p-4">
        <p className="mb-2 text-[13px] font-semibold">Done by hour</p>
        <div className="flex h-28 items-end gap-1">
          {d.byHour.map((h) => (
            <div key={h.hour} className="flex flex-1 flex-col items-center gap-1" title={`${String(h.hour).padStart(2, '0')}:00 · ${h.done}/${h.due}`}>
              <div className="relative w-full rounded-t bg-surface-2" style={{ height: `${(h.due / maxDue) * 88}px` }}>
                {h.due > 0 && <div className={cn('absolute inset-x-0 bottom-0 rounded-t', h.done / h.due >= 0.9 ? 'bg-success' : 'bg-warning')} style={{ height: `${(h.done / h.due) * 100}%` }} />}
              </div>
              <span className="text-[9.5px] tabular text-fg-subtle">{h.hour % 3 === 0 ? String(h.hour).padStart(2, '0') : ''}</span>
            </div>
          ))}
        </div>
      </section>

      {missed.length > 0 && (
        <section className="card overflow-hidden">
          <p className="border-b border-line px-4 py-2.5 text-[13px] font-semibold text-danger">Missed today ({missed.length})</p>
          <ul className="divide-y divide-line">
            {missedBy.map(({ c, xs }) => (
              <li key={c.id} className="grid gap-1.5 px-4 py-2.5 text-[13px]">
                <span><b>{c.name}</b> · {xs.length} missed{c.departmentName ? ` · ${c.departmentName}` : ''}</span>
                <span className="flex flex-wrap gap-1">
                  {xs.map((x) => (
                    <button key={x.dueAt} type="button" title={x.missNote ? `Followed up: ${x.missNote}` : 'Excuse or follow up'} onClick={() => setMiss({ checkpointId: c.id, name: c.name, dueAt: x.dueAt })} className={cn('rounded-md border px-2 py-0.5 text-[12px] tabular', x.missNote ? 'border-line text-fg-muted line-through' : 'border-danger/40 text-danger hover:bg-danger/10')}>
                      {timeOf(x.dueAt)}
                    </button>
                  ))}
                </span>
              </li>
            ))}
          </ul>
          <p className="border-t border-line px-4 py-2 text-[11.5px] text-fg-muted">Tap a time to excuse it (planned closure) or note the follow-up.</p>
        </section>
      )}

      <section className="card overflow-hidden">
        <p className="border-b border-line px-4 py-2.5 text-[13px] font-semibold">Waiting for a manager at the place ({waiting.data?.length ?? 0})</p>
        {!waiting.data?.length ? (
          <p className="px-4 py-3 text-[13px] text-fg-muted">Nothing waiting. Confirmations are made by scanning the sticker at the place.</p>
        ) : (
          <ul className="divide-y divide-line">
            {waiting.data.map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => setView(s)} className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-surface-2/50">
                  <ScanPhoto scanId={s.id} className="size-10" />
                  <span className="min-w-0 flex-1 text-[13px]"><b>{s.checkpointName}</b> · {s.userName} · {dayTimeOf(s.scannedAt)}</span>
                  {s.issue && <Pill tone="amber">Problem</Pill>}
                  {s.flags.includes('OFF_RADIUS') && <Pill tone="amber">Away</Pill>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card overflow-hidden">
        <p className="border-b border-line px-4 py-2.5 text-[13px] font-semibold">Checkpoints today</p>
        {!d.checkpoints.length ? (
          <Empty icon={<ClipboardList className="size-4" />} title="No checkpoints yet" body="Add them under Checkpoints, print the stickers and put them up." />
        ) : (
          <ul className="divide-y divide-line">
            {d.checkpoints.filter((c) => c.isActive).map((c) => (
              <li key={c.id} className="grid gap-1.5 px-4 py-2.5 sm:grid-cols-[minmax(0,16rem)_1fr_auto] sm:items-center">
                <span className="min-w-0">
                  <b className="block truncate text-[13.5px]">{c.name}</b>
                  <span className="block truncate text-[11.5px] text-fg-muted">{c.departmentName ?? 'Anyone'} · {c.scheduleText}</span>
                </span>
                <span className="flex flex-wrap gap-1">
                  {c.dues.length ? c.dues.map((x) => <span key={x.dueAt} title={`${timeOf(x.dueAt)} · ${WORD[x.state]}${x.confirmed ? ' · confirmed' : ''}`} className={cn('size-3.5 rounded-full', DOT[x.state], x.confirmed && 'ring-2 ring-success/40 ring-offset-1 ring-offset-surface')} />) : <span className="text-[12px] text-fg-subtle">No set times</span>}
                </span>
                <span className="text-[12px] tabular text-fg-muted">{c.today.done}/{c.today.due} done · {c.today.confirmed} confirmed</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card overflow-hidden">
        <p className="border-b border-line px-4 py-2.5 text-[13px] font-semibold">Latest scans</p>
        <ul className="divide-y divide-line">
          {d.latest.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => setView(s)} className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-surface-2/50">
                <ScanPhoto scanId={s.id} className="size-10" />
                <span className="min-w-0 flex-1 text-[13px]"><b>{s.userName}</b> · {s.checkpointName} · {timeOf(s.scannedAt)} · {s.timing === 'ON_TIME' ? 'on time' : s.timing === 'LATE' ? 'late' : 'extra'}</span>
                <StatusPill status={s.status} />
              </button>
            </li>
          ))}
          {!d.latest.length && <li className="px-4 py-3 text-[13px] text-fg-muted">No scans yet today.</li>}
        </ul>
      </section>

      {view && <ScanDetail s={view} onClose={() => setView(null)} />}
      {miss && <MissDialog miss={miss} onClose={() => setMiss(null)} onDone={() => { setMiss(null); qc.invalidateQueries({ queryKey: ['rounds'] }); }} />}
    </div>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: string; tone?: 'ok' | 'warn' | 'bad' }) {
  return (
    <div className="card px-3.5 py-2.5">
      <span className="text-[11px] font-medium text-fg-muted">{label}</span>
      <p className={cn('text-[1.35rem] font-bold tabular', tone === 'bad' && 'text-danger', tone === 'warn' && 'text-warning')}>{value}</p>
      {sub && <p className="text-[11px] text-fg-subtle">{sub}</p>}
    </div>
  );
}

export function ScanDetail({ s, onClose }: { s: RoundScanDTO; onClose: () => void }) {
  const [receipt, setReceipt] = useState(false);
  return (
    <Dialog open onClose={onClose} drawer title={s.checkpointName} description={<span>{s.userName} · {dayTimeOf(s.scannedAt)}</span>}>
      <div className="grid gap-4">
        <div className="flex gap-3">
          <ScanPhoto scanId={s.id} className="size-40" />
          <div className="grid content-start gap-1.5 text-[13px]">
            <StatusPill status={s.status} />
            <p>{s.timing === 'ON_TIME' ? 'On time' : s.timing === 'LATE' ? 'Late' : 'Extra visit (no round due)'}{s.dueAt ? ` · due ${timeOf(s.dueAt)}` : ''}</p>
            <p className="text-fg-muted">{s.distanceM != null ? `${s.distanceM} m from the sticker` : 'No distance'}{s.accuracyM != null ? ` · GPS ±${s.accuracyM} m` : ''}</p>
            {s.receivedAt.slice(0, 16) !== s.scannedAt.slice(0, 16) && <p className="text-fg-muted">Sent {dayTimeOf(s.receivedAt)} (saved offline)</p>}
          </div>
        </div>
        <p className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
          <span className="font-mono font-semibold text-brand">{s.number}</span>
          <Button size="sm" variant="secondary" icon={<Receipt className="size-3.5" />} onClick={() => setReceipt(true)}>Receipt</Button>
        </p>
        <ScanFlags s={s} />
        <ScanAnswers s={s} />
        {receipt && <ReceiptSheet scanId={s.id} onClose={() => setReceipt(false)} />}
        {s.workOrderId && <p className="flex items-center gap-1.5 text-[12.5px] text-fg-muted"><Wrench className="size-3.5" /> Reported to maintenance</p>}
        {s.confirmedAt && (
          <div className="grid gap-2 rounded-2xl bg-surface-2 p-3 text-[13px]">
            <p><b>{s.status === 'REJECTED' ? 'Rejected' : 'Confirmed'}</b> by {s.confirmedByName} · {dayTimeOf(s.confirmedAt)}</p>
            {s.confirmNote && <p className="text-fg-muted">{s.confirmNote}</p>}
            {s.status !== 'SUBMITTED' && s.confirmedByName !== 'No confirmation needed' && <ScanPhoto scanId={s.id} which="confirm" className="size-20" />}
          </div>
        )}
      </div>
    </Dialog>
  );
}

function MissDialog({ miss, onClose, onDone }: { miss: { checkpointId: string; name: string; dueAt: string }; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const m = useMutation({
    mutationFn: (action: 'EXCUSED' | 'FOLLOWED_UP') => post('/rounds/missed', { checkpointId: miss.checkpointId, dueAt: miss.dueAt, action, reason }),
    onSuccess: () => { toast.success('Saved'); onDone(); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not save'),
  });
  return (
    <Dialog open onClose={onClose} size="sm" title={`${miss.name} · ${timeOf(miss.dueAt)}`} description="Nobody scanned this round."
      footer={<>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="secondary" loading={m.isPending && m.variables === 'FOLLOWED_UP'} disabled={reason.trim().length < 3} onClick={() => m.mutate('FOLLOWED_UP')}>Followed up</Button>
        <Button variant="primary" loading={m.isPending && m.variables === 'EXCUSED'} disabled={reason.trim().length < 3} onClick={() => m.mutate('EXCUSED')}>Excuse</Button>
      </>}>
      <div className="grid gap-2">
        <TextInput label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Closed for repair · spoke to the team…" />
        <p className="text-[12px] text-fg-muted"><b>Excuse</b> leaves it out of the figures (planned closure). <b>Followed up</b> keeps it as missed, with your note.</p>
      </div>
    </Dialog>
  );
}
