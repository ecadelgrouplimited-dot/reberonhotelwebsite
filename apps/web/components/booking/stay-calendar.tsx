'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, LoaderCircle } from 'lucide-react';
import type { CalendarDTO, CalendarNightDTO } from '@reberon/contracts';
import { formatMoney, type Currency } from '@reberon/utils';
import { cn } from '@/lib/cn';

/**
 * Pick your nights on a calendar that already knows: every night shows whether a room is free and
 * the lowest price for it, the cheapest nights are marked, and a stay that would cross a full night
 * can't be picked. Arrival first, then departure (the morning you leave — that night isn't paid).
 */

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => iso(new Date(Date.parse(`${s}T00:00:00Z`) + n * DAY));
const firstOfMonth = (s: string) => `${s.slice(0, 7)}-01`;
const addMonths = (s: string, n: number) => {
  const d = new Date(`${s}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n, 1);
  return iso(d);
};
const daysIn = (monthStart: string) => {
  const d = new Date(`${monthStart}T00:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
};
const monthName = (s: string) => new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${s}T12:00:00Z`));
const longDate = (s: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${s}T12:00:00Z`));
const WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

/** 264,500 → 265k; $106 → $106. Short enough for a calendar square. */
function compact(minor: string, currency: string) {
  const n = Number(minor);
  if (currency === 'USD') return `$${Math.round(n / 100)}`;
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}m` : `${Math.round(n / 1000)}k`;
}
export const fullMoney = (minor: string | bigint, currency: string) => formatMoney(BigInt(minor), currency as Currency).replace(/\.00$/, '');

const cache = new Map<string, Promise<CalendarDTO>>();
function load(from: string, days: number, currency: string, room?: string | null, party?: { adults: number; children: number } | null) {
  const qs = new URLSearchParams({ from, days: String(days), currency });
  if (room) qs.set('room', room);
  if (party) {
    qs.set('adults', String(party.adults));
    qs.set('children', String(party.children));
  }
  const key = qs.toString();
  let p = cache.get(key);
  if (!p) {
    p = fetch(`${API}/v1/public/calendar/prices?${key}`).then((r) => (r.ok ? r.json() : Promise.reject(new Error('calendar'))));
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}

export interface StayRange {
  arrival: string | null;
  departure: string | null;
}

export function StayCalendar({
  value,
  onChange,
  currency,
  room,
  party,
  today,
  className,
}: {
  value: StayRange;
  onChange: (v: StayRange) => void;
  currency: string;
  /** Prices for this room type only (slug) */
  room?: string | null;
  /** Only rooms that sleep this party in one room */
  party?: { adults: number; children: number } | null;
  /** Kampala today, YYYY-MM-DD */
  today: string;
  className?: string;
}) {
  const [month, setMonth] = useState(firstOfMonth(value.arrival ?? today));
  const [nights, setNights] = useState<Map<string, CalendarNightDTO>>(new Map());
  const [loading, setLoading] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [twoUp, setTwoUp] = useState(true);
  const root = useRef<HTMLDivElement>(null);

  // One month on a phone, two side by side from tablet up.
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)');
    const f = () => setTwoUp(mq.matches);
    f();
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, []);

  const months = twoUp ? [month, addMonths(month, 1)] : [month];
  const partyKey = party ? `${party.adults}/${party.children}` : '';

  useEffect(() => {
    let live = true;
    const from = month < firstOfMonth(today) ? today : month;
    const end = addMonths(month, 2); // always load two months, so flipping is instant
    const days = Math.min(120, Math.round((Date.parse(end) - Date.parse(from)) / DAY));
    setLoading(true);
    load(from, days, currency, room, party)
      .then((d) => {
        if (!live) return;
        setNights((prev) => {
          const m = new Map(prev);
          for (const n of d.nights) m.set(n.date, n);
          return m;
        });
        // and the month after, quietly
        void load(end, 31, currency, room, party).catch(() => undefined);
      })
      .catch(() => undefined)
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, currency, room, partyKey, today]);

  // A new currency, room or party is a different calendar.
  useEffect(() => setNights(new Map()), [currency, room, partyKey]);

  const sellable = (d: string) => {
    const n = nights.get(d);
    return !!n && n.free > 0 && n.fromMinor !== null;
  };

  // The cheapest nights in view get a mark.
  const cheapest = useMemo(() => {
    const inView = months.flatMap((m) => Array.from({ length: daysIn(m) }, (_, i) => addDays(m, i)));
    const prices = inView.map((d) => nights.get(d)).filter((n): n is CalendarNightDTO => !!n && n.free > 0 && n.fromMinor !== null && n.date >= today);
    if (prices.length < 5) return null;
    const min = prices.reduce((a, n) => (BigInt(n.fromMinor!) < a ? BigInt(n.fromMinor!) : a), BigInt(prices[0]!.fromMinor!));
    // A mark on most nights says nothing: only when the lowest price is the exception.
    const atMin = prices.filter((n) => BigInt(n.fromMinor!) === min).length;
    return atMin <= prices.length / 3 ? min.toString() : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nights, month, twoUp, today]);

  const pick = (d: string) => {
    setNote(null);
    const { arrival, departure } = value;
    const startNew = () => {
      const n = nights.get(d);
      if (!sellable(d)) return setNote(`${longDate(d)} is full.`);
      if (n?.closedToArrival) return setNote(`No arrivals on ${longDate(d)} — choose another day to arrive.`);
      onChange({ arrival: d, departure: null });
    };
    if (!arrival || departure || d <= arrival) return startNew();
    // Choosing the morning you leave: every night in between must be free.
    for (let x = arrival; x < d; x = addDays(x, 1)) {
      if (!sellable(x)) return setNote(`The night of ${longDate(x)} is full — leave by then, or pick other dates.`);
    }
    const stay = Math.round((Date.parse(d) - Date.parse(arrival)) / DAY);
    const min = nights.get(arrival)?.minStay ?? 1;
    if (stay < min) return setNote(`Stays arriving ${longDate(arrival)} are at least ${min} nights.`);
    onChange({ arrival, departure: d });
  };

  const end = value.departure ?? (value.arrival && hover && hover > value.arrival ? hover : null);
  const canPrev = month > firstOfMonth(today);

  return (
    <div ref={root} className={cn('select-none', className)}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => canPrev && setMonth(addMonths(month, -1))}
          disabled={!canPrev}
          aria-label="Earlier months"
          className="grid size-10 place-items-center rounded-full border border-line-strong transition hover:border-fg disabled:opacity-30"
        >
          <ChevronLeft className="size-4" />
        </button>
        <p className="flex items-center gap-2 text-sm text-fg-muted" aria-live="polite">
          {loading && <LoaderCircle className="size-3.5 animate-spin" aria-hidden />}
          {!value.arrival ? 'Tap the day you arrive' : !value.departure ? 'Now the day you leave' : 'Tap a day to start again'}
        </p>
        <button
          type="button"
          onClick={() => setMonth(addMonths(month, 1))}
          aria-label="Later months"
          className="grid size-10 place-items-center rounded-full border border-line-strong transition hover:border-fg"
        >
          <ChevronRight className="size-4" />
        </button>
      </div>

      <div className={cn('grid gap-8', twoUp && 'md:grid-cols-2')} onMouseLeave={() => setHover(null)}>
        {months.map((m) => {
          const lead = (new Date(`${m}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday first
          return (
            <div key={m}>
              <p className="mb-3 text-center font-display text-step-1">{monthName(m)}</p>
              <div className="grid grid-cols-7 gap-y-1 text-center">
                {WEEK.map((w) => (
                  <span key={w} className="pb-2 text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-fg-subtle" aria-hidden>
                    {w}
                  </span>
                ))}
                {Array.from({ length: lead }, (_, i) => (
                  <span key={`l${i}`} aria-hidden />
                ))}
                {Array.from({ length: daysIn(m) }, (_, i) => {
                  const d = addDays(m, i);
                  const n = nights.get(d);
                  const past = d < today;
                  const known = !!n;
                  const open = sellable(d);
                  const isStart = d === value.arrival;
                  const isEnd = d === end;
                  const inRange = !!value.arrival && !!end && d > value.arrival && d < end;
                  // The departure day itself needs no free room — you leave that morning.
                  const departable = !!value.arrival && !value.departure && d > value.arrival;
                  const disabled = past || (!open && !departable) || (!known && !past && !departable);
                  const low = cheapest && open && n!.fromMinor === cheapest;
                  const label = [
                    longDate(d),
                    past ? 'past' : !known ? 'loading' : open ? `from ${fullMoney(n!.fromMinor!, currency)} a night${n!.free <= 2 ? `, ${n!.free} room${n!.free === 1 ? '' : 's'} left` : ''}` : 'full',
                    n?.closedToArrival ? 'no arrivals' : '',
                    isStart ? 'your arrival' : isEnd && value.departure ? 'your departure' : '',
                  ]
                    .filter(Boolean)
                    .join(', ');
                  return (
                    <div
                      key={d}
                      className={cn(
                        'relative py-0.5',
                        inRange && 'bg-accent/12',
                        isStart && end && 'rounded-l-full bg-gradient-to-r from-transparent from-50% to-accent/12 to-50%',
                        isEnd && value.arrival && 'rounded-r-full bg-gradient-to-l from-transparent from-50% to-accent/12 to-50%',
                      )}
                    >
                      <button
                        type="button"
                        disabled={disabled}
                        aria-label={label}
                        aria-pressed={isStart || (isEnd && !!value.departure)}
                        onClick={() => pick(d)}
                        onMouseEnter={() => setHover(d)}
                        onFocus={() => setHover(d)}
                        className={cn(
                          'relative mx-auto flex aspect-square w-full max-w-[3.4rem] flex-col items-center justify-center rounded-full leading-none transition-[background-color,color,transform] duration-200',
                          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                          !disabled && !isStart && !isEnd && 'hover:bg-surface-2 active:scale-95',
                          (isStart || isEnd) && 'bg-accent text-accent-fg shadow-[0_8px_24px_-10px_rgb(215_110_27/0.8)]',
                          disabled && 'cursor-not-allowed text-fg-subtle/60',
                        )}
                      >
                        <span className={cn('text-[0.95rem] font-semibold tabular', !past && known && !open && !departable && 'line-through decoration-1')}>{Number(d.slice(8))}</span>
                        <span
                          className={cn(
                            'mt-1 h-3 text-[0.62rem] font-medium tabular',
                            isStart || isEnd ? 'text-accent-fg/80' : low ? 'text-success' : 'text-fg-subtle',
                          )}
                        >
                          {past ? '' : open ? compact(n!.fromMinor!, currency) : known ? (departable ? '' : 'full') : '·'}
                        </span>
                        {low && !isStart && !isEnd && <span className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-success" aria-hidden />}
                        {open && n!.free <= 2 && !isStart && !isEnd && <span className="absolute left-1.5 top-1.5 size-1.5 rounded-full bg-accent" aria-hidden />}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-fg-muted">
        <span>Prices are per night, from</span>
        <span className="flex items-center gap-1.5">
          <span className="size-1.5 rounded-full bg-success" /> lowest price
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-1.5 rounded-full bg-accent" /> last rooms
        </span>
        <span className="flex items-center gap-1.5">
          <span className="line-through">12</span> full
        </span>
      </div>
      {note && (
        <p role="status" className="mt-3 rounded-[var(--r-md)] bg-surface-2 px-4 py-2.5 text-sm text-fg">
          {note}
        </p>
      )}
    </div>
  );
}
