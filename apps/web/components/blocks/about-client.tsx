'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import type { MediaRef } from '@reberon/contracts';
import { MediaImage } from '@/components/ui/media-image';
import { cn } from '@/lib/cn';

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ───── Chapters: the photo stays, the story moves ───── */

export type Chapter = { kicker: string; title: string; text: string; media: MediaRef | null };

export function ChaptersView({ items }: { items: Chapter[] }) {
  const [active, setActive] = useState(0);
  const refs = useRef<(HTMLElement | null)[]>([]);

  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.i));
      },
      { rootMargin: '-45% 0px -45% 0px' },
    );
    refs.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, [items.length]);

  const pad = (n: number) => String(n).padStart(2, '0');

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:gap-20">
      <ol className="relative">
        {/* the thread that runs through the chapters */}
        <span aria-hidden className="absolute top-0 bottom-0 left-[0.6rem] hidden w-px bg-line lg:block" />
        <span
          aria-hidden
          className="absolute top-0 left-[0.6rem] hidden w-px origin-top bg-brand transition-[height] duration-700 ease-out lg:block"
          style={{ height: `${((active + 1) / items.length) * 100}%` }}
        />
        {items.map((c, i) => (
          <li
            key={i}
            ref={(el) => {
              refs.current[i] = el;
            }}
            data-i={i}
            className={cn('relative flex min-h-[auto] flex-col justify-center py-10 transition-opacity duration-700 lg:min-h-[78vh] lg:pl-12', i === active ? 'lg:opacity-100' : 'lg:opacity-30')}
          >
            <span
              aria-hidden
              className={cn(
                'absolute left-0 top-1/2 hidden size-[1.25rem] -translate-y-1/2 place-items-center rounded-full border transition-all duration-500 lg:grid',
                i <= active ? 'border-brand bg-brand' : 'border-line-strong bg-bg',
              )}
            >
              <span className={cn('size-1.5 rounded-full', i <= active ? 'bg-bg' : 'bg-fg-subtle')} />
            </span>
            {c.media && (
              <div className="mb-6 overflow-hidden rounded-[var(--r-xl)] lg:hidden" data-reveal="mask">
                <MediaImage media={c.media} sizes="100vw" className="aspect-[4/3]" />
              </div>
            )}
            <p className="flex items-center gap-3 text-[0.78rem] font-semibold uppercase tracking-[0.22em] text-brand">
              <span className="tabular">{pad(i + 1)} / {pad(items.length)}</span>
              {c.kicker && <span className="h-px w-6 bg-current opacity-50" aria-hidden />}
              {c.kicker && <span>{c.kicker}</span>}
            </p>
            <h3 className="mt-4 max-w-xl text-balance font-display text-step-4 leading-[1.08] text-fg">{c.title}</h3>
            {c.text && <p className="mt-5 max-w-lg text-pretty text-step-1 leading-relaxed text-fg-muted">{c.text}</p>}
          </li>
        ))}
      </ol>

      <div className="relative hidden lg:block">
        <div className="sticky top-[11vh] h-[78vh] overflow-hidden rounded-[var(--r-xl)] bg-surface-2 shadow-[var(--shadow-soft)]">
          {items.map((c, i) => (
            <div
              key={i}
              aria-hidden={i !== active}
              className={cn('absolute inset-0 transition-[opacity,transform] duration-[1400ms] ease-[cubic-bezier(.2,.7,.2,1)]', i === active ? 'scale-100 opacity-100' : i < active ? 'scale-[1.04] opacity-0' : 'scale-[1.1] opacity-0')}
            >
              <div className={cn('absolute inset-0', i === active && 'chapters-drift')}>
                <MediaImage media={c.media} sizes="(min-width: 1024px) 55vw, 100vw" className="absolute inset-0" />
              </div>
            </div>
          ))}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-basalt-950/70 via-transparent to-transparent" aria-hidden />
          <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-6 p-7 text-mist-50">
            <p key={active} className="fade-up max-w-sm font-display text-step-2 leading-tight">{items[active]?.title}</p>
            <div className="flex shrink-0 gap-1.5" aria-hidden>
              {items.map((_, i) => (
                <span key={i} className={cn('h-1 rounded-full transition-all duration-500', i === active ? 'w-8 bg-mist-50' : 'w-2 bg-mist-50/40')} />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ───── Manifesto: the words light up as you read ───── */

export function ManifestoView({ eyebrow, text, signature, role, portrait, media }: { eyebrow: string; text: string; signature: string; role: string; portrait: MediaRef | null; media: MediaRef | null }) {
  const ref = useRef<HTMLElement>(null);
  const [p, setP] = useState(1);
  const [still, setStill] = useState(true);
  const words = text.split(/\s+/).filter(Boolean);

  useEffect(() => {
    if (reducedMotion()) return;
    setStill(false);
    let raf = 0;
    const tick = () => {
      raf = 0;
      const el = ref.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const run = r.height - window.innerHeight;
      setP(Math.min(1, Math.max(0, run > 0 ? -r.top / (run * 0.85) : 1)));
    };
    const on = () => {
      if (!raf) raf = requestAnimationFrame(tick);
    };
    tick();
    window.addEventListener('scroll', on, { passive: true });
    window.addEventListener('resize', on);
    return () => {
      window.removeEventListener('scroll', on);
      window.removeEventListener('resize', on);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  const lit = p * words.length;
  return (
    <section ref={ref} className={cn('relative isolate bg-basalt-950 text-mist-50', still ? '' : 'h-[230vh]')} aria-label={eyebrow || 'Manifesto'}>
      <div className={cn('top-0 flex min-h-screen items-center overflow-hidden', !still && 'sticky h-screen')}>
        {media && (
          <div className="absolute inset-0 -z-10" aria-hidden>
            <div className="absolute inset-0 transition-transform duration-300" style={{ transform: `scale(${1.15 - p * 0.15})` }}>
              <MediaImage media={media} sizes="100vw" className="absolute inset-0" />
            </div>
            <div className="absolute inset-0 bg-basalt-950/80" />
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_0%,rgb(10_12_25/.85)_75%)]" />
          </div>
        )}
        <div className="container-x py-24">
          {eyebrow && <p className="eyebrow text-gold-400">{eyebrow}</p>}
          <p className="mt-6 max-w-5xl font-display text-[clamp(1.9rem,4.6vw,4.1rem)] leading-[1.12] tracking-tight">
            <span className="sr-only">{text}</span>
            <span aria-hidden>
              {words.map((w, i) => (
                <span key={i} className="transition-[opacity,color] duration-300" style={{ opacity: still ? 1 : Math.min(1, Math.max(0.13, lit - i + 0.4)), color: !still && i < lit && i > lit - 4 ? 'var(--color-gold-400, #e0b267)' : undefined }}>
                  {w}{' '}
                </span>
              ))}
            </span>
          </p>
          {(signature || portrait) && (
            <div className={cn('mt-12 flex items-center gap-4 transition-all duration-700', still || p > 0.9 ? 'translate-y-0 opacity-100' : 'translate-y-4 opacity-0')}>
              {portrait && <MediaImage media={portrait} sizes="64px" className="size-14 shrink-0 rounded-full ring-2 ring-gold-400/60" />}
              <div>
                {signature && <p className="font-display text-step-2 italic leading-none">{signature}</p>}
                {role && <p className="mt-1.5 text-xs uppercase tracking-[0.2em] text-mist-50/70">{role}</p>}
              </div>
            </div>
          )}
        </div>
        {!still && (
          <div className="absolute inset-x-0 bottom-0 h-0.5 bg-mist-50/10" aria-hidden>
            <div className="h-full bg-gold-400" style={{ width: `${p * 100}%` }} />
          </div>
        )}
      </div>
    </section>
  );
}

/* ───── Milestones: a road you can drag along ───── */

/** Lines the track's first card up with the page's content column, while letting it run to the screen's edge. */
const GUTTER = 'max(clamp(1rem, 4vw, 2.5rem), calc((100% - 1320px) / 2 + clamp(1rem, 4vw, 2.5rem)))';

export type Milestone = { date: string; title: string; text: string; media: MediaRef | null; highlight: boolean };

export function MilestonesTrack({ items }: { items: Milestone[] }) {
  const ref = useRef<HTMLOListElement>(null);
  const [edge, setEdge] = useState({ start: true, end: false });
  const [seen, setSeen] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      setEdge({ start: el.scrollLeft < 8, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 8 });
      setSeen(el.scrollWidth > el.clientWidth ? (el.scrollLeft + el.clientWidth) / el.scrollWidth : 1);
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    // open on the highlight (today) if there is one
    const hi = items.findIndex((m) => m.highlight);
    if (hi > 1) {
      const card = el.children[hi] as HTMLElement | undefined;
      const io = new IntersectionObserver(([e]) => {
        if (e?.isIntersecting && card) {
          el.scrollTo({ left: card.offsetLeft - el.clientWidth / 2 + card.clientWidth / 2, behavior: reducedMotion() ? 'auto' : 'smooth' });
          io.disconnect();
        }
      }, { threshold: 0.5 });
      io.observe(el);
      return () => {
        io.disconnect();
        el.removeEventListener('scroll', update);
        window.removeEventListener('resize', update);
      };
    }
    return () => {
      el.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [items]);

  const go = (dir: 1 | -1) => ref.current?.scrollBy({ left: dir * Math.min(ref.current.clientWidth * 0.8, 480), behavior: 'smooth' });

  return (
    <div className="relative">
      <ol ref={ref} className="scrollbar-none relative flex snap-x snap-mandatory gap-6 overflow-x-auto pb-6 pt-2" style={{ paddingInline: GUTTER, scrollPaddingInline: GUTTER }}>
        {items.map((m, i) => (
          <li key={i} className="relative w-[78vw] max-w-[22rem] shrink-0 snap-start" data-reveal style={{ ['--i' as string]: Math.min(i, 6) }}>
            {/* the line and its stop */}
            <div className="relative mb-6 flex h-6 items-center" aria-hidden>
              {i < items.length - 1 && <span className="absolute left-2.5 -right-6 h-px bg-gradient-to-r from-line-strong to-line" />}
              <span className={cn('relative grid size-5 place-items-center rounded-full border-2', m.highlight ? 'border-brand bg-brand' : 'border-line-strong bg-bg')}>
                {m.highlight && <span className="absolute inset-0 animate-ping rounded-full bg-brand/50" />}
                <span className={cn('size-1.5 rounded-full', m.highlight ? 'bg-bg' : 'bg-fg-subtle')} />
              </span>
            </div>
            <article className={cn('group h-full rounded-[var(--r-xl)] border p-5 transition-[border-color,transform,box-shadow] duration-300 hover:-translate-y-1 hover:shadow-[var(--shadow-soft)]', m.highlight ? 'border-brand/50 bg-brand/[0.06]' : 'border-line bg-surface/60')}>
              <p className={cn('text-[0.78rem] font-semibold uppercase tracking-[0.2em]', m.highlight ? 'text-brand' : 'text-fg-subtle')}>{m.date}</p>
              <h3 className="mt-2.5 text-balance font-display text-step-2 leading-snug text-fg">{m.title}</h3>
              {m.text && <p className="mt-2.5 text-pretty text-[0.95rem] leading-relaxed text-fg-muted">{m.text}</p>}
              {m.media && (
                <div className="mt-5 overflow-hidden rounded-xl">
                  <MediaImage media={m.media} sizes="22rem" className="aspect-[4/3] transition-transform duration-700 group-hover:scale-[1.04]" />
                </div>
              )}
            </article>
          </li>
        ))}
      </ol>
      <div className="container-x mt-2 flex items-center gap-4">
        <div className="h-px flex-1 bg-line" aria-hidden>
          <div className="h-px bg-brand transition-[width] duration-300" style={{ width: `${seen * 100}%` }} />
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => go(-1)} disabled={edge.start} className="grid size-11 place-items-center rounded-full border border-line transition hover:border-fg disabled:opacity-30" aria-label="Earlier">
            <ArrowLeft className="size-4" />
          </button>
          <button type="button" onClick={() => go(1)} disabled={edge.end} className="grid size-11 place-items-center rounded-full border border-line transition hover:border-fg disabled:opacity-30" aria-label="Later">
            <ArrowRight className="size-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
