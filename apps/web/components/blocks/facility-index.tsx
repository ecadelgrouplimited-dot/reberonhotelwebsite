'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { FacilityDTO } from '@reberon/contracts';
import { t } from '@reberon/contracts';
import { MediaImage } from '@/components/ui/media-image';
import { Icon } from '@/components/ui/icon';
import { cn } from '@/lib/cn';

/**
 * The index (ADR-061): the house's facilities as a typeset list, like the contents page of a
 * book. Point at a name (or tap it) and the stage beside it wipes to that place — photograph,
 * summary, what's there. On a phone each entry opens in place with its photograph.
 */
export function FacilityIndex({ items }: { items: FacilityDTO[] }) {
  const [on, setOn] = useState(0);
  const [prev, setPrev] = useState<number | null>(null);
  const pick = (i: number) =>
    setOn((cur) => {
      if (cur !== i) setPrev(cur);
      return i;
    });
  useEffect(() => {
    if (prev === null) return;
    const t2 = setTimeout(() => setPrev(null), 900);
    return () => clearTimeout(t2);
  }, [prev]);
  if (!items.length) return null;
  const f = items[on]!;

  return (
    <div className="grid gap-10 lg:grid-cols-[1fr_1.15fr] lg:gap-16">
      <ol className="border-t border-line" onMouseLeave={() => undefined}>
        {items.map((x, i) => {
          const active = i === on;
          const soon = x.status === 'COMING_SOON';
          return (
            <li key={x.id} className="border-b border-line">
              <Link
                href={`/facilities/${x.slug}`}
                onMouseEnter={() => pick(i)}
                onFocus={() => pick(i)}
                onClick={(e) => {
                  // On touch: first tap opens it here, the second goes to its page.
                  if (window.matchMedia('(hover: none)').matches && !active) {
                    e.preventDefault();
                    pick(i);
                  }
                }}
                aria-current={active ? 'true' : undefined}
                className="group flex items-baseline gap-4 py-5 sm:gap-6"
              >
                <span className={cn('w-8 shrink-0 font-mono text-xs tabular transition-colors', active ? 'text-accent' : 'text-fg-subtle')}>{String(i + 1).padStart(2, '0')}</span>
                <span className="min-w-0 flex-1">
                  <span
                    className={cn(
                      'block font-display text-step-3 leading-[1.05] transition-all duration-500',
                      active ? 'translate-x-1 text-fg' : 'text-fg-muted group-hover:text-fg',
                    )}
                  >
                    {t(x.name)}
                  </span>
                  {/* phone: the place opens in the list */}
                  <span className={cn('grid transition-[grid-template-rows] duration-500 lg:hidden', active ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]')}>
                    <span className="overflow-hidden">
                      <MediaImage media={x.media[0]} sizes="100vw" className="mt-4 aspect-[16/10] rounded-[var(--r-lg)]" />
                      <span className="mt-3 block text-sm text-fg-muted">{t(x.summary)}</span>
                    </span>
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {soon && <span className="rounded-full border border-gold-400/50 px-2 py-0.5 text-[0.65rem] font-semibold uppercase tracking-[0.14em] text-gold-500">Being built</span>}
                  <ArrowUpRight className={cn('size-5 transition-all duration-500', active ? 'rotate-45 text-accent' : 'text-fg-subtle')} />
                </span>
              </Link>
            </li>
          );
        })}
      </ol>

      {/* the stage (wide screens) */}
      <div className="relative hidden lg:block">
        <div className="sticky top-28">
          <div className="relative aspect-[4/5] overflow-hidden rounded-[var(--r-xl)] bg-surface-2">
            {prev !== null && items[prev] && <MediaImage key={`p-${items[prev]!.id}`} media={items[prev]!.media[0]} sizes="45vw" className="absolute inset-0" />}
            <div key={f.id} className="absolute inset-0 animate-[rb-wipe_.9s_cubic-bezier(0.22,1,0.36,1)_both]">
              <MediaImage media={f.media[0]} sizes="45vw" className="absolute inset-0" imgClassName="animate-[rb-settle_1.6s_cubic-bezier(0.22,1,0.36,1)_both]" badge />
              <div className="absolute inset-0 bg-gradient-to-t from-basalt-950/85 via-basalt-950/20 to-transparent" aria-hidden />
              <div className="absolute inset-x-0 bottom-0 p-8 text-mist-50">
                <span className="grid size-11 place-items-center rounded-full bg-mist-50/15 backdrop-blur-md">
                  <Icon name={f.icon} className="size-5" />
                </span>
                <p className="mt-4 max-w-md text-step-1 leading-snug">{t(f.summary)}</p>
                <Link href={`/facilities/${f.slug}`} className="mt-5 inline-flex items-center gap-2 text-sm font-semibold underline-offset-4 hover:underline">
                  See {t(f.name)} <ArrowUpRight className="size-4" />
                </Link>
              </div>
            </div>
          </div>
          <p className="mt-3 text-right font-mono text-xs text-fg-subtle tabular">
            {String(on + 1).padStart(2, '0')} / {String(items.length).padStart(2, '0')}
          </p>
        </div>
      </div>
    </div>
  );
}
