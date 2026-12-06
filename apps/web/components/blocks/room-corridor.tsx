'use client';
import Link from 'next/link';
import { useEffect, useId, useState } from 'react';
import { ArrowRight, ArrowUpRight, Minus, Plus, Users } from 'lucide-react';
import type { RoomTypeCardDTO } from '@reberon/contracts';
import { t } from '@reberon/contracts';
import { MediaImage } from '@/components/ui/media-image';
import { Price } from '@/components/site/price';
import { useSite } from '@/components/site/site-provider';
import { cn } from '@/lib/cn';
import { RoomFacts } from '@/components/site/room-facts';

/**
 * The corridor (replaces the rooms slider): the house's room types stand side by side like doors
 * along a corridor. The one you look at — hover, focus or tap — swings open to full width with its
 * photograph, facts, price and the way to book it; the others stay narrow, their number and name
 * written up the frame. On a phone the doors stack and open downwards.
 *
 * "Who's coming?" dims the rooms that can't sleep the party in one room and says how many of them
 * it would take, and carries the party into booking.
 */
export function RoomCorridor({ rooms, showPrice = true }: { rooms: RoomTypeCardDTO[]; showPrice?: boolean }) {
  const { site } = useSite();
  const [open, setOpen] = useState(0);
  const [adults, setAdults] = useState(2);
  const [children, setChildren] = useState(0);
  const [partyTouched, setPartyTouched] = useState(false);
  const uid = useId();

  const need = (r: RoomTypeCardDTO) =>
    Math.max(Math.ceil(adults / r.sleepsAdults), Math.ceil((adults + children) / (r.sleepsAdults + r.sleepsChildren)));

  // A new party: open the first room that sleeps everyone, so the answer is in front of them.
  useEffect(() => {
    if (!partyTouched) return;
    const i = rooms.findIndex((r) => need(r) === 1);
    if (i >= 0) setOpen(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adults, children]);

  if (!rooms.length) return null;
  const booking = site.features.bookingEnabled;
  const partyQs = `adults=${adults}&children=${children}`;

  return (
    <div>
      {/* Who's coming */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4" data-reveal>
        <div className="flex flex-wrap items-center gap-3 rounded-full border border-line bg-surface/70 py-1.5 pl-4 pr-1.5 backdrop-blur-sm">
          <span className="flex items-center gap-2 text-sm font-medium">
            <Users className="size-4 text-accent" aria-hidden /> Who's coming?
          </span>
          <Count label="Adults" value={adults} min={1} max={12} set={(n) => { setAdults(n); setPartyTouched(true); }} />
          <Count label="Children" value={children} min={0} max={8} set={(n) => { setChildren(n); setPartyTouched(true); }} />
        </div>
        <p className="text-sm text-fg-muted" aria-live="polite">
          {partyTouched
            ? (() => {
                const fit = rooms.filter((r) => need(r) === 1).length;
                return fit === rooms.length ? 'Every room sleeps you all.' : fit ? `${fit} of ${rooms.length} room types sleep you all in one room.` : 'You will need more than one room — each door says how many.';
              })()
            : `${rooms.length} kinds of room, ${rooms.reduce((a, r) => a + r.roomCount, 0)} rooms in the house.`}
        </p>
      </div>

      <ul className="flex flex-col gap-2 md:h-[clamp(32rem,74vh,46rem)] md:flex-row" onMouseLeave={() => undefined}>
        {rooms.map((r, i) => {
          const isOpen = i === open;
          const n = need(r);
          const fits = n === 1;
          const panel = `${uid}-room-${i}`;
          const bookHref = booking ? `/book?room=${r.slug}&${partyQs}` : `/first-stay?room=${r.slug}#waitlist`;
          return (
            <li
              key={r.id}
              data-reveal="fade"
              style={{ ['--i' as string]: i }}
              onMouseEnter={() => window.matchMedia('(hover: hover) and (min-width: 768px)').matches && setOpen(i)}
              onFocusCapture={() => setOpen(i)}
              className={cn(
                'group/door relative overflow-hidden rounded-[var(--r-lg)] bg-basalt-950 text-mist-50',
                'transition-[flex-grow,height,opacity,filter] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]',
                'max-md:h-[5.25rem] md:min-w-[4.75rem] md:flex-1',
                isOpen && 'max-md:h-[34rem] md:flex-[5.5]',
                partyTouched && !fits && !isOpen && 'opacity-55 saturate-50',
              )}
            >
              {/* the photograph: still, then slowly closer as the door opens */}
              <MediaImage
                media={r.hero}
                sizes="(min-width: 768px) 60vw, 100vw"
                priority={i === 0}
                badge={isOpen}
                className="absolute inset-0"
                imgClassName={cn('transition-transform duration-[1400ms] ease-[cubic-bezier(0.22,1,0.36,1)]', isOpen ? 'scale-100' : 'scale-[1.18]')}
              />
              <div
                className={cn(
                  'absolute inset-0 transition-opacity duration-700',
                  isOpen ? 'bg-gradient-to-t from-basalt-950/95 via-basalt-950/35 to-basalt-950/10' : 'bg-basalt-950/60',
                )}
                aria-hidden
              />

              {/* closed: the frame — a button so keyboards and taps open it */}
              <button
                type="button"
                aria-expanded={isOpen}
                aria-controls={panel}
                onClick={() => setOpen(i)}
                className={cn(
                  'absolute inset-0 z-10 flex text-left transition-opacity duration-300 focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-accent',
                  'max-md:items-center max-md:justify-between max-md:px-5 md:flex-col md:items-center md:justify-between md:py-6',
                  isOpen ? 'pointer-events-none opacity-0' : 'opacity-100',
                )}
              >
                <span className="font-display text-step-1 tabular text-accent">{String(i + 1).padStart(2, '0')}</span>
                <span className="max-md:flex-1 max-md:px-4 md:[writing-mode:vertical-rl] md:rotate-180">
                  <span className="block font-display text-step-2 leading-none md:text-step-3">{t(r.name)}</span>
                  {partyTouched && !fits && <span className="mt-1 block text-xs text-mist-50/70 md:mt-0 md:ml-2 md:inline">needs {n} rooms</span>}
                </span>
                <span className="flex items-center gap-2 text-xs text-mist-50/80">
                  {showPrice && <span className="md:hidden"><Price price={r.fromPrice} prefix="" suffix="" className="[&_span]:!text-mist-50" /></span>}
                  <ArrowUpRight className="size-4" aria-hidden />
                </span>
              </button>

              {/* open: the room */}
              <div
                id={panel}
                aria-hidden={!isOpen}
                className={cn(
                  // its own shade behind the words, so they read on any photograph (bright ones too)
                  'absolute inset-x-0 bottom-0 z-20 bg-[linear-gradient(to_top,rgb(12_14_36/0.92),rgb(12_14_36/0.7)_55%,transparent)] p-5 pt-24 [text-shadow:0_1px_14px_rgb(0_0_0/0.45)] sm:p-8 sm:pt-28 lg:p-10 lg:pt-32',
                  'transition-[opacity,transform] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]',
                  isOpen ? 'translate-y-0 opacity-100 delay-200' : 'pointer-events-none translate-y-6 opacity-0',
                )}
              >
                <div className="flex flex-wrap items-center gap-2 text-xs font-medium uppercase tracking-[0.16em] text-mist-50/75">
                  <span className="rounded-full bg-accent px-2 py-0.5 tracking-[0.14em] text-accent-fg [text-shadow:none]">Room {String(i + 1).padStart(2, '0')}</span>
                  <span aria-hidden>·</span>
                  <span>
                    {r.roomCount} {r.roomCount === 1 ? 'room' : 'rooms'} like it
                  </span>
                  {partyTouched && (
                    <span className={cn('rounded-full px-2.5 py-1 normal-case tracking-normal', fits ? 'bg-success/25 text-mist-50' : 'bg-mist-50/15')}>
                      {fits ? 'Sleeps you all' : `You'd need ${n}`}
                    </span>
                  )}
                </div>
                <h3 className="mt-3 max-w-[18ch] text-step-4 leading-[1.02] md:text-step-5">{t(r.name)}</h3>
                <p className="mt-3 max-w-lg text-step-0 text-mist-50/85 sm:text-step-1">{t(r.tagline)}</p>
                <RoomFacts room={r} className="mt-4 text-mist-50/80 [&_svg]:!text-mist-50/60" />
                <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3">
                  <Link href={bookHref} tabIndex={isOpen ? 0 : -1} className="btn">
                    <span className="btn-label">{booking ? 'See dates & prices' : 'Claim a first stay'}</span>
                    <ArrowRight className="btn-arrow size-4" aria-hidden />
                  </Link>
                  <Link href={`/accommodation/${r.slug}`} tabIndex={isOpen ? 0 : -1} className="btn btn-ghost text-mist-50">
                    <span className="btn-label">Look inside</span>
                  </Link>
                  {showPrice && <Price price={r.fromPrice} className="ml-auto text-mist-50/80 [&_.text-fg]:!text-mist-50 [&_.text-fg-subtle]:!text-mist-50/65" />}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Count({ label, value, min, max, set }: { label: string; value: number; min: number; max: number; set: (n: number) => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-surface-2/80 pl-3 text-sm">
      <span className="text-fg-muted">{label}</span>
      <button type="button" aria-label={`Fewer ${label.toLowerCase()}`} disabled={value <= min} onClick={() => set(value - 1)} className="grid size-8 place-items-center rounded-full transition hover:bg-surface disabled:opacity-30">
        <Minus className="size-3.5" />
      </button>
      <span className="w-4 text-center font-semibold tabular" aria-live="polite">{value}</span>
      <button type="button" aria-label={`More ${label.toLowerCase()}`} disabled={value >= max} onClick={() => set(value + 1)} className="grid size-8 place-items-center rounded-full transition hover:bg-surface disabled:opacity-30">
        <Plus className="size-3.5" />
      </button>
    </span>
  );
}
