'use client';

import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { BedDouble, BookUser, Check, Crown, Sparkles, TriangleAlert } from 'lucide-react';
import type { AutoAssignPlanDTO, GuestRegisterRowDTO, HkStatus } from '@reberon/contracts';
import { ApiError, OfflineQueuedError, get, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Empty, Skeleton } from '@/components/ui/bits';
import { ExportMenu } from '@/components/ui/export-menu';
import { TextInput } from '@/components/ui/field';

const HK: Record<HkStatus, { label: string; tone: string }> = {
  INSPECTED: { label: 'Inspected', tone: 'text-success' },
  VACANT_CLEAN: { label: 'Clean', tone: 'text-success' },
  VACANT_DIRTY: { label: 'Dirty', tone: 'text-warning' },
  OCCUPIED: { label: 'Occupied', tone: 'text-info' },
  BLOCKED: { label: 'Blocked', tone: 'text-danger' },
  OUT_OF_ORDER: { label: 'Out of order', tone: 'text-danger' },
};

/**
 * The room planner (ADR-059): one tap plans a room for every arrival without one, and says why
 * each room was chosen. Nothing changes until "Give these rooms"; the server then assigns exactly
 * this plan, booking by booking, through the normal checks.
 */
export function RoomPlannerDialog({ open, date, onClose, onDone }: { open: boolean; date: string; onClose: () => void; onDone: () => void }) {
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const plan = useQuery({
    queryKey: ['desk', 'auto-assign', date],
    queryFn: () => post<AutoAssignPlanDTO>('/desk/auto-assign', { date }),
    enabled: open,
    staleTime: 0,
    gcTime: 0,
  });
  useEffect(() => {
    if (open) setSkip(new Set());
  }, [open]);

  const groups = useMemo(() => {
    const g = new Map<string, NonNullable<typeof plan.data>['items']>();
    for (const it of plan.data?.items ?? []) g.set(it.reservationId, [...(g.get(it.reservationId) ?? []), it]);
    return [...g.values()];
  }, [plan.data]);
  const chosen = (plan.data?.items ?? []).filter((i) => !skip.has(i.reservationId));

  const apply = useMutation({
    mutationFn: () =>
      post<AutoAssignPlanDTO>('/desk/auto-assign', {
        date,
        apply: true,
        plan: chosen.map(({ reservationId, reservationRoomId, roomId }) => ({ reservationId, reservationRoomId, roomId })),
      }),
    onSuccess: (r) => {
      if (r.applied) toast.success(`Rooms given to ${r.applied} booking${r.applied === 1 ? '' : 's'}`);
      for (const f of r.failed ?? []) toast.error(`${f.code}: ${f.reason}`, { duration: 8000 });
      onDone();
      onClose();
    },
    onError: (e) => {
      if (e instanceof OfflineQueuedError) return onClose();
      toast.error(e instanceof ApiError ? e.message : 'Could not give the rooms');
    },
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title="Plan rooms"
      description="A room for every arrival that has none, and why. Untick a booking to leave it for later; nothing changes until you give the rooms."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" icon={<Check className="size-4" />} loading={apply.isPending} disabled={!chosen.length} onClick={() => apply.mutate()}>
            Give {chosen.length} room{chosen.length === 1 ? '' : 's'}
          </Button>
        </>
      }
    >
      {plan.isLoading ? (
        <Skeleton className="h-48" />
      ) : plan.isError ? (
        <p className="text-sm text-danger">{plan.error instanceof ApiError ? plan.error.message : 'The plan could not be made.'}</p>
      ) : !groups.length && !plan.data?.skipped.length ? (
        <Empty icon={<BedDouble className="size-4" />} title="Every arrival already has a room" />
      ) : (
        <div className="grid gap-2">
          {groups.map((list) => {
            const first = list[0]!;
            const on = !skip.has(first.reservationId);
            return (
              <label
                key={first.reservationId}
                className={cn('flex cursor-pointer gap-3 rounded-xl border p-3 transition', on ? 'border-line-strong bg-surface' : 'border-line bg-surface-2/40 opacity-60')}
              >
                <input
                  type="checkbox"
                  className="mt-1 size-4 accent-[var(--accent)]"
                  checked={on}
                  onChange={() =>
                    setSkip((s) => {
                      const n = new Set(s);
                      if (n.has(first.reservationId)) n.delete(first.reservationId);
                      else n.add(first.reservationId);
                      return n;
                    })
                  }
                />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-[13px]">
                    <b>{first.guestName}</b>
                    {first.isVip && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-fg px-1.5 py-0.5 text-[10px] font-semibold text-bg">
                        <Crown className="size-2.5" /> VIP
                      </span>
                    )}
                    <span className="font-mono text-[11px] text-fg-muted">{first.code}</span>
                    <span className="text-[11px] text-fg-muted">· {first.roomTypeName}</span>
                  </p>
                  <ul className="mt-1.5 grid gap-1.5">
                    {list.map((it) => (
                      <li key={it.reservationRoomId + it.roomId} className="flex flex-wrap items-center gap-2 text-[12px]">
                        <span className="rounded-md border border-line-strong bg-surface-2 px-2 py-0.5 font-mono text-[13px] font-bold">{it.number}</span>
                        <span className="text-fg-muted">Floor {it.floor}</span>
                        <span className={cn('font-medium', HK[it.hkStatus].tone)}>{HK[it.hkStatus].label}</span>
                        {it.reasons
                          .filter((r) => !['Inspected', 'Clean', 'Dirty'].includes(r))
                          .map((r) => (
                            <span key={r} className="inline-flex items-center gap-1 rounded-full bg-accent/10 px-2 py-0.5 text-[11px] text-fg">
                              <Sparkles className="size-2.5 text-accent" /> {r}
                            </span>
                          ))}
                      </li>
                    ))}
                  </ul>
                </div>
              </label>
            );
          })}
          {!!plan.data?.skipped.length && (
            <div className="rounded-xl border border-warning/40 bg-warning/5 p-3 text-[12.5px]">
              <p className="mb-1 flex items-center gap-1.5 font-semibold">
                <TriangleAlert className="size-3.5 text-warning" /> No room found
              </p>
              <ul className="grid gap-0.5">
                {plan.data.skipped.map((s) => (
                  <li key={s.reservationId + s.roomTypeName}>
                    <b>{s.guestName}</b> <span className="font-mono text-[11px] text-fg-muted">{s.code}</span> — {s.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}

/**
 * The guest register: everyone who stayed between two dates, with nationality and ID — what the
 * hotel keeps for the authorities. Printed or exported from here.
 */
export function GuestRegisterDialog({ open, date, onClose }: { open: boolean; date: string; onClose: () => void }) {
  const [from, setFrom] = useState(date);
  const [to, setTo] = useState(date);
  useEffect(() => {
    if (open) {
      setFrom(`${date.slice(0, 8)}01`);
      setTo(date);
    }
  }, [open, date]);
  const valid = !!from && !!to && from <= to;
  const q = useQuery({
    queryKey: ['desk', 'register', from, to],
    queryFn: () => get<GuestRegisterRowDTO[]>(`/desk/register?from=${from}&to=${to}`),
    enabled: open && valid,
  });
  const rows = q.data ?? [];
  const when = (s: string | null) => (s ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Kampala' }).format(new Date(s)) : '');
  const spec = () =>
    rows.length
      ? {
          title: 'Guest register',
          subtitle: `${from} to ${to} · ${rows.length} stay${rows.length === 1 ? '' : 's'}`,
          orientation: 'landscape' as const,
          filename: `reberon-guest-register-${from}-to-${to}`,
          columns: ['Booking', { label: 'Guest', width: 24 }, 'Nationality', 'ID document', 'ID (last 4)', 'Phone', 'Arrival', 'Departure', 'Checked in', 'Checked out', 'Rooms', { label: 'Adults', kind: 'number' as const }, { label: 'Children', kind: 'number' as const }],
          rows: rows.map((r) => [r.code, r.guestName, r.nationality ?? '', r.idDocType ?? '', r.idDocLast4 ?? '', r.phone ?? '', r.arrival, r.departure, when(r.checkedInAt), when(r.checkedOutAt), r.rooms.join(', '), r.adults, r.children]),
        }
      : null;
  const missing = rows.filter((r) => !r.nationality || !r.idDocLast4).length;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="xl"
      title="Guest register"
      description="Everyone who stayed in the period, with the details kept for the authorities. ID numbers stay encrypted; the register shows the last 4."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <ExportMenu spec={spec} disabled={!rows.length} />
        </>
      }
    >
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <TextInput label="From" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        <TextInput label="To" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        <p className="pb-2 text-[12px] text-fg-muted">
          {q.isFetching ? 'Loading…' : `${rows.length} stay${rows.length === 1 ? '' : 's'}`}
          {missing > 0 && <span className="ml-2 font-medium text-warning">· {missing} without nationality or ID</span>}
        </p>
      </div>
      {q.isLoading ? (
        <Skeleton className="h-40" />
      ) : !rows.length ? (
        <Empty icon={<BookUser className="size-4" />} title="Nobody stayed in this period" />
      ) : (
        <div className="max-h-[55dvh] overflow-auto rounded-lg border border-line">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-surface-2 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
              <tr>
                <th className="px-3 py-2">Guest</th>
                <th className="px-3 py-2">Nationality</th>
                <th className="px-3 py-2">ID</th>
                <th className="px-3 py-2">Stay</th>
                <th className="px-3 py-2">Room</th>
                <th className="px-3 py-2">In / out</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => (
                <tr key={r.reservationId}>
                  <td className="px-3 py-2">
                    <b>{r.guestName}</b>
                    <div className="font-mono text-[11px] text-fg-muted">{r.code}</div>
                  </td>
                  <td className={cn('px-3 py-2', !r.nationality && 'text-warning')}>{r.nationality ?? 'Missing'}</td>
                  <td className={cn('px-3 py-2', !r.idDocLast4 && 'text-warning')}>{r.idDocLast4 ? `${r.idDocType ?? 'ID'} ••${r.idDocLast4}` : 'Missing'}</td>
                  <td className="px-3 py-2 tabular">
                    {r.arrival} → {r.departure}
                    <div className="text-[11px] text-fg-muted">
                      {r.adults} adult{r.adults === 1 ? '' : 's'}
                      {r.children ? `, ${r.children} child${r.children === 1 ? '' : 'ren'}` : ''}
                    </div>
                  </td>
                  <td className="px-3 py-2 font-mono">{r.rooms.join(', ') || '—'}</td>
                  <td className="px-3 py-2 text-[11px] text-fg-muted">
                    {when(r.checkedInAt)}
                    {r.checkedOutAt && <div>{when(r.checkedOutAt)}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Dialog>
  );
}
