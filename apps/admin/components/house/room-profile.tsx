'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Plus, Wrench, X } from 'lucide-react';
import { ROOM_FEATURE_SUGGESTIONS, type RoomProfileDTO } from '@reberon/contracts';
import { get } from '@/lib/api';
import { money } from '@/lib/money';
import { dateRange } from '@/lib/format';
import { cn } from '@/lib/cn';
import { Skeleton } from '@/components/ui/bits';

const TASK: Record<string, string> = { DEPARTURE: 'Departure clean', STAYOVER: 'Stay-over', INSPECTION: 'Inspection', DEEP_CLEAN: 'Deep clean', MAINTENANCE: 'Maintenance' };
const STATUS_TONE: Record<string, string> = { DONE: 'text-success', INSPECTED: 'text-success', TODO: 'text-warning', IN_PROGRESS: 'text-info', SKIPPED: 'text-fg-subtle' };
const BLOCK: Record<string, string> = { MAINTENANCE: 'Maintenance', OWNER_USE: 'Owner use', OUT_OF_ORDER: 'Out of order', HOLD: 'Hold' };

/** A room's story at a glance (ADR-059): how busy, how much it earned, who stayed, its care. */
export function RoomProfilePanel({ roomId }: { roomId: string }) {
  const { data: p, isLoading } = useQuery({ queryKey: ['room-profile', roomId], queryFn: () => get<RoomProfileDTO>(`/rooms/${roomId}/profile`) });
  if (isLoading || !p) return <Skeleton className="h-64" />;
  const s = p.stats;
  const when = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Kampala' }).format(new Date(iso));
  return (
    <div className="grid gap-5">
      {p.features.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {p.features.map((f) => (
            <span key={f} className="rounded-full border border-line-strong bg-surface-2 px-2.5 py-0.5 text-[11.5px] font-medium">
              {f}
            </span>
          ))}
        </div>
      )}

      <section className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Occupied, last 30 nights" value={`${s.occupancy30}%`}>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
            <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, s.occupancy30)}%` }} />
          </div>
        </Stat>
        <Stat label="Nights sold, 90 days" value={String(s.nights90)} />
        <Stat label="Room revenue, 90 days" value={s.revenue90.length ? s.revenue90.map((r) => money(r.minor, r.currency as 'UGX' | 'USD')).join(' + ') : '—'} />
        <Stat label="Average stay" value={s.avgStayNights !== null ? `${s.avgStayNights} night${s.avgStayNights === 1 ? '' : 's'}` : '—'} />
      </section>
      <p className="-mt-3 text-[11px] text-fg-muted">{s.lastCleanedAt ? `Last cleaned ${when(s.lastCleanedAt)}` : 'No clean recorded yet'}</p>

      {p.blocks.length > 0 && (
        <Section title="Off sale">
          {p.blocks.map((b) => (
            <Row key={b.id} left={BLOCK[b.reason] ?? b.reason} right={dateRange(b.fromDate, b.toDate)} sub={b.note} tone="text-danger" />
          ))}
        </Section>
      )}

      <Section title={`Coming (${p.upcoming.length})`} empty="Nobody booked into this room yet">
        {p.upcoming.map((u) => (
          <Row key={u.reservationId + u.from} left={<Link href={`/reservations/${u.reservationId}`} className="font-semibold hover:underline">{u.guestName}</Link>} right={dateRange(u.from, u.to)} sub={u.code} />
        ))}
      </Section>

      <Section title="Who stayed" empty="No stays in the last 90 days">
        {p.stays.map((u) => (
          <Row
            key={u.reservationId + u.from}
            left={<Link href={`/reservations/${u.reservationId}`} className="font-semibold hover:underline">{u.guestName}</Link>}
            right={dateRange(u.from, u.to)}
            sub={`${u.code}${u.status === 'IN_HOUSE' ? ' · in the room now' : ''}`}
          />
        ))}
      </Section>

      <Section title="Cleaning" empty="No housekeeping recorded">
        {p.tasks.map((t) => (
          <Row key={t.id} left={TASK[t.kind] ?? t.kind} right={t.date} sub={t.assignee ?? undefined} status={<span className={cn('text-[11px] font-semibold', STATUS_TONE[t.status])}>{t.status.replace('_', ' ').toLowerCase()}</span>} />
        ))}
      </Section>

      <Section title="Repairs" empty="No work orders for this room">
        {p.workOrders.map((w) => (
          <Row
            key={w.id}
            left={
              <Link href={`/maintenance?wo=${w.id}`} className="inline-flex items-center gap-1.5 font-semibold hover:underline">
                <Wrench className="size-3 text-fg-subtle" /> {w.title}
              </Link>
            }
            right={w.number}
            sub={`${w.priority.toLowerCase()} · ${new Date(w.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`}
            status={<span className="text-[11px] font-semibold text-fg-muted">{w.status.replace('_', ' ').toLowerCase()}</span>}
          />
        ))}
      </Section>
    </div>
  );
}

function Stat({ label, value, children }: { label: string; value: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-surface-2/40 p-2.5">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-fg-subtle">{label}</p>
      <p className="mt-0.5 text-[15px] font-bold tabular">{value}</p>
      {children}
    </div>
  );
}

function Section({ title, empty, children }: { title: string; empty?: string; children: React.ReactNode }) {
  const list = Array.isArray(children) ? children : [children];
  return (
    <section>
      <p className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-fg-subtle">{title}</p>
      {list.length ? <div className="divide-y divide-line rounded-xl border border-line">{children}</div> : <p className="text-[12px] text-fg-muted">{empty}</p>}
    </section>
  );
}

function Row({ left, right, sub, status, tone }: { left: React.ReactNode; right: string; sub?: string | null; status?: React.ReactNode; tone?: string }) {
  return (
    <div className="flex items-start justify-between gap-3 px-3 py-2 text-[12.5px]">
      <div className={cn('min-w-0', tone)}>
        {left}
        {sub && <div className="truncate text-[11px] text-fg-muted">{sub}</div>}
      </div>
      <div className="shrink-0 text-right">
        <div className="tabular text-fg-muted">{right}</div>
        {status}
      </div>
    </div>
  );
}

/** Room features: chips, typed or picked from suggestions. */
export function FeaturesField({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [draft, setDraft] = useState('');
  const add = (f: string) => {
    const v = f.trim();
    if (!v || value.some((x) => x.toLowerCase() === v.toLowerCase()) || value.length >= 12) return;
    onChange([...value, v]);
    setDraft('');
  };
  const left = ROOM_FEATURE_SUGGESTIONS.filter((s) => !value.some((x) => x.toLowerCase() === s.toLowerCase()));
  return (
    <div className="grid gap-1.5">
      <span className="text-[12px] font-medium text-fg">What sets this room apart</span>
      <div className="flex flex-wrap gap-1.5 rounded-lg border border-line bg-surface p-1.5">
        {value.map((f) => (
          <span key={f} className="inline-flex items-center gap-1 rounded-full bg-fg px-2.5 py-0.5 text-[11.5px] font-medium text-bg">
            {f}
            <button type="button" aria-label={`Remove ${f}`} onClick={() => onChange(value.filter((x) => x !== f))} className="opacity-70 hover:opacity-100">
              <X className="size-3" />
            </button>
          </span>
        ))}
        <input
          className="min-w-[8rem] flex-1 bg-transparent px-1.5 py-0.5 text-[12.5px] outline-none"
          placeholder={value.length ? 'Add another…' : 'e.g. Mountain view, Quiet, Accessible'}
          value={draft}
          maxLength={40}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault();
              add(draft);
            }
            if (e.key === 'Backspace' && !draft && value.length) onChange(value.slice(0, -1));
          }}
          onBlur={() => draft && add(draft)}
        />
      </div>
      {left.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {left.slice(0, 10).map((s) => (
            <button key={s} type="button" onClick={() => add(s)} className="inline-flex items-center gap-0.5 rounded-full border border-dashed border-line-strong px-2 py-0.5 text-[11px] text-fg-muted hover:border-fg hover:text-fg">
              <Plus className="size-2.5" /> {s}
            </button>
          ))}
        </div>
      )}
      <p className="text-[11px] text-fg-muted">The room planner gives these rooms first to guests whose profile has the same tag (Guests → tags).</p>
    </div>
  );
}
