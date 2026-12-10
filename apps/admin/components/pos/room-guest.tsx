'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BedDouble, Ban, Search, X } from 'lucide-react';
import type { PosInHouseGuestDTO } from '@reberon/contracts';
import { money } from '@/lib/money';
import { cn } from '@/lib/cn';

/**
 * Pick the room guest a bill belongs to (ADR-093): type a room number or a name, tap the guest.
 * Shows what the room bill owes, open bills, and refuses stays the desk stopped charges on.
 */
export function RoomGuestPicker({
  guests,
  value,
  onChange,
  billCurrency,
  autoFocus,
  compact,
}: {
  guests: PosInHouseGuestDTO[];
  value: string;
  onChange: (g: PosInHouseGuestDTO | null) => void;
  /** The bill's currency, to say when it crosses to the room bill's at the hotel rate */
  billCurrency?: string;
  autoFocus?: boolean;
  /** One line when chosen (the till's bill header) */
  compact?: boolean;
}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(!value);
  const input = useRef<HTMLInputElement>(null);
  const picked = guests.find((g) => g.reservationId === value) ?? null;
  useEffect(() => {
    if (!value) setOpen(true);
  }, [value]);
  useEffect(() => {
    if (open && autoFocus) input.current?.focus();
  }, [open, autoFocus]);

  const list = useMemo(() => {
    const t = q.trim().toLowerCase().replace(/^(room|rm)\s*/, '');
    if (!t) return guests;
    return guests.filter(
      (g) =>
        g.rooms.toLowerCase().split(/,\s*/).some((n) => n.startsWith(t)) ||
        g.guestName.toLowerCase().includes(t) ||
        g.code.toLowerCase().includes(t) ||
        (g.guestPhone ?? '').replace(/\D/g, '').includes(t.replace(/\D/g, '') || '§'),
    );
  }, [guests, q]);

  if (picked && !open) {
    const crosses = billCurrency && billCurrency !== picked.currency;
    return (
      <div className={cn('flex items-center gap-2 rounded-lg border border-accent/40 bg-accent/5 px-2.5', compact ? 'py-1' : 'py-1.5')}>
        <BedDouble className="size-4 shrink-0 text-accent" />
        <button type="button" onClick={() => setOpen(true)} className="min-w-0 flex-1 text-left" title="Change the room guest">
          <span className="block truncate text-[12.5px] font-semibold">
            {picked.rooms ? `Room ${picked.rooms}` : 'No room yet'} · {picked.guestName}
          </span>
          {!compact && (
            <span className="block truncate text-[11px] text-fg-muted">
              {picked.code} · room bill {money(picked.balanceMinor, picked.currency)} owed
              {picked.openBills > 0 ? ` · ${picked.openBills} open bill${picked.openBills === 1 ? '' : 's'}` : ''}
              {crosses ? ` · in ${picked.currency}, converted at the hotel rate` : ''}
            </span>
          )}
        </button>
        <button type="button" aria-label="No room guest" onClick={() => { onChange(null); setQ(''); }} className="rounded p-1 text-fg-subtle hover:bg-surface-2 hover:text-fg">
          <X className="size-3.5" />
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-line bg-surface">
      <label className="relative block border-b border-line">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" />
        <input
          ref={input}
          className="w-full bg-transparent py-2 pl-8 pr-8 text-[12.5px] outline-none"
          placeholder="Room number or guest name…"
          aria-label="Find the room guest"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              const ok = list.filter((g) => g.roomChargesAllowed);
              if (ok.length === 1) { onChange(ok[0]!); setOpen(false); setQ(''); }
            }
            if (e.key === 'Escape' && picked) setOpen(false);
          }}
        />
        {picked && (
          <button type="button" aria-label="Keep the current guest" onClick={() => setOpen(false)} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-fg-subtle hover:text-fg">
            <X className="size-3.5" />
          </button>
        )}
      </label>
      <ul className="max-h-56 overflow-y-auto py-1" role="listbox" aria-label="Guests staying now">
        {list.length === 0 && (
          <li className="px-3 py-2.5 text-[12px] text-fg-muted">
            {guests.length ? 'Nobody staying matches that.' : 'Nobody is checked in right now.'}
          </li>
        )}
        {list.map((g) => {
          const off = !g.roomChargesAllowed;
          return (
            <li key={g.reservationId}>
              <button
                type="button"
                role="option"
                aria-selected={g.reservationId === value}
                disabled={off}
                onClick={() => { onChange(g); setOpen(false); setQ(''); }}
                className={cn(
                  'flex w-full items-center gap-2.5 px-3 py-1.5 text-left transition',
                  off ? 'cursor-not-allowed opacity-55' : 'hover:bg-surface-2',
                  g.reservationId === value && 'bg-accent/10',
                )}
                title={off ? 'The front desk has stopped room charges for this stay — take payment at the till' : undefined}
              >
                <span className="grid h-8 min-w-11 place-items-center rounded-md bg-fg px-1.5 font-mono text-[12px] font-bold text-bg">{g.rooms || '—'}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-semibold">{g.guestName}</span>
                  <span className="block truncate text-[11px] text-fg-muted">
                    {g.status === 'CONFIRMED' ? 'Arriving today · ' : ''}
                    {g.code} · owes {money(g.balanceMinor, g.currency)}
                    {g.openBills > 0 ? ` · ${g.openBills} open bill${g.openBills === 1 ? '' : 's'}` : ''}
                  </span>
                </span>
                {off && <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-danger"><Ban className="size-3" /> No charges</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
