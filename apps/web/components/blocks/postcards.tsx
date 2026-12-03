'use client';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Clock, MapPin } from 'lucide-react';
import type { DestinationCardDTO } from '@reberon/contracts';
import { t } from '@reberon/contracts';
import { MediaImage } from '@/components/ui/media-image';
import { cn } from '@/lib/cn';

const KIND: Record<string, string> = { PLACE: 'A place', ROUTE: 'A route', THEME: 'Something to do', SEASON: 'A season', PRACTICAL: 'Good to know' };
const drive = (m: number | null) => (m ? (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60}` : ''}`) : null);
// Each card lies a little differently on the pile.
const tilt = (i: number) => [-4, 3, -2, 5, -5, 2, -3, 4][i % 8]!;

/**
 * Postcards (ADR-061): the places around the hotel as a pile of postcards on a table. The top one
 * is the place; Next throws it to the bottom of the pile, Back brings the last one up. Tap, swipe
 * or the arrow keys. The list beside the pile names every card, so nothing is hidden.
 */
export function Postcards({ list }: { list: DestinationCardDTO[] }) {
  const [top, setTop] = useState(0);
  const [thrown, setThrown] = useState<number | null>(null);
  const touch = useRef<number | null>(null);
  const n = list.length;
  const next = () => {
    setThrown(top);
    setTop((x) => (x + 1) % n);
    setTimeout(() => setThrown(null), 650);
  };
  const prev = () => setTop((x) => (x - 1 + n) % n);
  const go = (i: number) => setTop(i);

  return (
    <div className="grid items-center gap-12 lg:grid-cols-[1.1fr_1fr] lg:gap-20">
      {/* the pile */}
      <div
        className="relative mx-auto aspect-[4/5] w-full max-w-[30rem] select-none sm:aspect-[5/4] sm:max-w-[38rem]"
        role="group"
        aria-roledescription="postcards"
        aria-label={`${t(list[top]!.name)}, card ${top + 1} of ${n}`}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') next();
          if (e.key === 'ArrowLeft') prev();
        }}
        onTouchStart={(e) => (touch.current = e.touches[0]?.clientX ?? null)}
        onTouchEnd={(e) => {
          const x0 = touch.current;
          const x1 = e.changedTouches[0]?.clientX;
          if (x0 === null || x1 === undefined) return;
          if (x0 - x1 > 40) next();
          if (x1 - x0 > 40) prev();
        }}
      >
        {list.map((d, i) => {
          const depth = (i - top + n) % n; // 0 = on top
          const isThrown = thrown === i;
          const mins = drive(d.driveMinutes);
          return (
            <div
              key={d.id}
              aria-hidden={depth !== 0}
              className={cn(
                'absolute inset-0 rounded-[6px] bg-[#f7f2e8] p-3 shadow-[0_18px_40px_-18px_rgb(0_0_0/0.55)] transition-[transform,opacity] duration-[650ms] ease-[cubic-bezier(0.22,1,0.36,1)] sm:p-4',
                depth > 3 && 'opacity-0',
              )}
              style={{
                zIndex: isThrown ? 60 : 50 - depth,
                transform: isThrown
                  ? `translate(115%, -12%) rotate(${tilt(i) + 18}deg)`
                  : `translate(${depth * 6}px, ${depth * 7}px) rotate(${depth === 0 ? tilt(i) / 3 : tilt(i)}deg) scale(${1 - depth * 0.025})`,
                opacity: isThrown ? 0 : undefined,
              }}
            >
              <div className="grid h-full grid-rows-[1fr_auto] gap-3 sm:grid-cols-[1.35fr_1fr] sm:grid-rows-1">
                <MediaImage media={d.hero} sizes="(min-width:640px) 24rem, 90vw" className="h-full min-h-0 rounded-[3px]" />
                <div className="relative flex flex-col text-[#2a2a33]">
                  {/* the stamp */}
                  <div className="ml-auto grid size-16 shrink-0 rotate-3 place-items-center border-2 border-dashed border-[#c0602a]/70 p-1 text-center font-mono text-[9px] uppercase leading-tight text-[#c0602a]">
                    {mins ? (
                      <span>
                        <Clock className="mx-auto mb-0.5 size-3.5" />
                        {mins}
                        <br />
                        away
                      </span>
                    ) : (
                      <span>
                        <MapPin className="mx-auto mb-0.5 size-3.5" />
                        Kap-
                        <br />
                        chorwa
                      </span>
                    )}
                  </div>
                  <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.18em] text-[#c0602a]">{KIND[d.kind] ?? 'A place'}</p>
                  <h3 className="mt-1 font-display text-step-2 leading-tight text-[#1f2033] sm:text-step-3">{t(d.name)}</h3>
                  {/* written lines, like the back of a card */}
                  <p className="mt-2 line-clamp-4 bg-[repeating-linear-gradient(transparent,transparent_1.55rem,rgb(31_32_51/0.12)_1.55rem,rgb(31_32_51/0.12)_calc(1.55rem+1px))] text-[13px] italic leading-[1.6rem] text-[#3a3a46]">
                    {t(d.tagline)}
                  </p>
                  {depth === 0 && (
                    <Link href={`/kapchorwa/${d.slug}`} className="mt-auto inline-flex items-center gap-1.5 pt-3 text-sm font-semibold text-[#1f2033] underline-offset-4 hover:underline">
                      Read about it <ArrowRight className="size-4" />
                    </Link>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* every card, by name */}
      <div>
        <ol className="grid gap-1">
          {list.map((d, i) => (
            <li key={d.id}>
              <button
                type="button"
                onClick={() => go(i)}
                aria-current={i === top ? 'true' : undefined}
                className={cn(
                  'flex w-full items-baseline gap-4 rounded-xl px-3 py-2.5 text-left transition',
                  i === top ? 'bg-surface-2' : 'hover:bg-surface-2/60',
                )}
              >
                <span className={cn('font-mono text-xs tabular', i === top ? 'text-accent' : 'text-fg-subtle')}>{String(i + 1).padStart(2, '0')}</span>
                <span className={cn('flex-1 font-display text-step-1', i === top ? 'text-fg' : 'text-fg-muted')}>{t(d.name)}</span>
                {drive(d.driveMinutes) && <span className="text-xs text-fg-subtle">{drive(d.driveMinutes)}</span>}
              </button>
            </li>
          ))}
        </ol>
        <div className="mt-5 flex items-center gap-2">
          <button type="button" onClick={prev} aria-label="The card before" className="grid size-11 place-items-center rounded-full border border-line-strong transition hover:border-fg">
            <ArrowLeft className="size-4" />
          </button>
          <button type="button" onClick={next} aria-label="Next card" className="grid size-11 place-items-center rounded-full bg-fg text-bg transition hover:opacity-90">
            <ArrowRight className="size-4" />
          </button>
          <span className="ml-2 font-mono text-xs tabular text-fg-subtle">
            {String(top + 1).padStart(2, '0')} / {String(n).padStart(2, '0')}
          </span>
        </div>
      </div>
    </div>
  );
}
