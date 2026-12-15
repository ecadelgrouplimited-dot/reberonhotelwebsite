'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CheckCircle2, ClipboardList, ScanLine, ShieldCheck } from 'lucide-react';
import type { MyRoundsDTO } from '@reberon/contracts';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Empty, Pill, Skeleton } from '@/components/ui/bits';
import { CameraScanDialog } from '@/components/ui/camera-scan';
import { tokenFrom } from './capture';
import { useRoundsClient } from './client';
import { nfcAvailable, readTag } from './nfc';
import { ScanFlow } from './scan-flow';
import { StatusPill, dayTimeOf, timeOf } from './scan-bits';

const STATE: Record<string, { label: string; cls: string }> = {
  DUE: { label: 'Due now', cls: 'bg-warning text-white' },
  UPCOMING: { label: 'Next', cls: 'bg-surface-2 text-fg-muted' },
};

/** Staff on their phone (and managers): what is due, the scanner, my last week (ADR-095). */
export function MyRounds({ openToken }: { openToken?: string | null }) {
  const api = useRoundsClient();
  const q = useQuery({ queryKey: ['rounds', 'mine'], queryFn: () => api.get<MyRoundsDTO>('/rounds/mine'), refetchInterval: 60_000 });
  const [camera, setCamera] = useState(false);
  const [tapping, setTapping] = useState(false);
  const tapTag = async () => {
    setTapping(true);
    try {
      const tag = await readTag();
      const t = tag.url ? tokenFrom(tag.url) : null;
      if (!t) return toast.error('That is not a duty-round tag');
      setOpen({ token: t, tappedSerial: tag.serial });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setTapping(false);
    }
  };
  const [open, setOpen] = useState<{ token?: string; checkpointId?: string; tappedSerial?: string } | null>(openToken ? { token: openToken } : null);
  const d = q.data;
  const dueNow = d?.items.filter((x) => x.next?.state === 'DUE').length ?? 0;
  const done = d?.items.reduce((a, x) => a + x.doneToday, 0) ?? 0;
  const total = d?.items.reduce((a, x) => a + x.dueToday, 0) ?? 0;

  return (
    <div className="grid gap-4">
      <div className="card grid gap-3 p-4 sm:grid-cols-[1fr_auto] sm:items-center">
        <div>
          <p className="text-[15px] font-semibold">{dueNow ? `${dueNow} round${dueNow === 1 ? '' : 's'} due now` : 'Nothing due right now'}</p>
          <p className="text-[12.5px] text-fg-muted">Today: {done} of {total} scheduled rounds done{d?.toConfirm ? ` · ${d.toConfirm} visit${d.toConfirm === 1 ? '' : 's'} waiting for your confirmation` : ''}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" size="touch" icon={<ScanLine className="size-5" />} onClick={() => setCamera(true)}>Scan a sticker</Button>
          {nfcAvailable() && <Button variant="secondary" size="touch" loading={tapping} onClick={() => void tapTag()}>{tapping ? 'Hold to the tag…' : 'Tap a tag'}</Button>}
        </div>
      </div>

      {q.isLoading ? (
        <Skeleton className="h-60" />
      ) : !d?.items.length ? (
        <Empty icon={<ClipboardList className="size-4" />} title="No rounds for you yet" body="A manager sets up the checkpoints and puts up the stickers." />
      ) : (
        <ul className="card divide-y divide-line overflow-hidden">
          {d.items.map((x) => {
            const st = x.next ? STATE[x.next.state] : null;
            const duty = x.checkpoint.kind === 'DUTY';
            return (
              <li key={x.checkpoint.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-semibold">{x.checkpoint.name}</p>
                  <p className="truncate text-[12px] text-fg-muted">{x.checkpoint.zone ? `${x.checkpoint.zone} · ` : ''}{x.checkpoint.scheduleText}</p>
                </div>
                {x.dueToday > 0 && <span className="text-[12px] tabular text-fg-muted">{x.doneToday}/{x.dueToday}</span>}
                {x.next && st && <span className={cn('rounded-full px-2.5 py-1 text-[11.5px] font-semibold', st.cls)}>{st.label} · {timeOf(x.next.dueAt)}</span>}
                {!x.next && x.dueToday > 0 && <Pill tone="green"><CheckCircle2 className="size-3" /> Done for today</Pill>}
                {duty && <Button size="sm" variant="secondary" onClick={() => setOpen({ checkpointId: x.checkpoint.id })}>Mark done</Button>}
              </li>
            );
          })}
        </ul>
      )}

      {!!d?.recent.length && (
        <section className="card overflow-hidden">
          <p className="border-b border-line px-4 py-2.5 text-[13px] font-semibold">My scans · last 7 days</p>
          <ul className="divide-y divide-line">
            {d.recent.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-[12.5px]">
                <span className="min-w-0"><b>{r.checkpointName}</b> · <span className="font-mono text-[11.5px]">{r.number}</span> · {dayTimeOf(r.scannedAt)} · {r.timing === 'ON_TIME' ? 'on time' : r.timing === 'LATE' ? 'late' : 'extra'}{r.issue ? ' · problem reported' : ''}</span>
                <StatusPill status={r.status} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="flex items-center gap-1.5 text-[11.5px] text-fg-subtle"><ShieldCheck className="size-3.5" /> Each visit is checked by a manager at the place before it counts.</p>

      <CameraScanDialog
        open={camera}
        raw
        title="Scan the checkpoint sticker"
        hint="Hold the phone 15–25 cm from the sticker"
        onClose={() => setCamera(false)}
        onScan={(code) => {
          const t = tokenFrom(code);
          if (!t) return toast.error('That is not a duty-round sticker');
          setCamera(false);
          setOpen({ token: t });
        }}
      />
      {open && <ScanFlow token={open.token} checkpointId={open.checkpointId} tappedSerial={open.tappedSerial} onClose={() => setOpen(null)} />}
    </div>
  );
}
