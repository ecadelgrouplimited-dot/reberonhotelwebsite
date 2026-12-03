'use client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { LText } from '@reberon/contracts';
import { t } from '@reberon/contracts';
import { Icon } from '@/components/ui/icon';
import { cn } from '@/lib/cn';

type Item = { icon?: string; title: LText; text?: LText };

/**
 * The trail (ADR-061): the points of a feature list as waypoints on a contour path that climbs
 * the page. The path draws itself as you scroll; a marker rides its tip, counting the metres;
 * each waypoint lights up as the path reaches it. On a phone the trail runs down the left edge.
 * With reduced motion the whole trail is simply there.
 */
export function FeatureTrail({ items, summit = 1900 }: { items: Item[]; summit?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const path = useRef<SVGPathElement>(null);
  const [w, setW] = useState(0);
  const [progress, setProgress] = useState(0);
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null);
  const [len, setLen] = useState(0);
  const [still, setStill] = useState(false);

  const narrow = w > 0 && w < 768;
  const row = narrow ? 150 : 190;
  const h = items.length * row + 40;
  // Waypoints: alternate sides on wide screens, down the left edge on a phone.
  const pts = items.map((_, i) => ({
    x: narrow ? 28 + (i % 2 ? 10 : -6) : w * (i % 2 ? 0.66 : 0.34),
    y: 40 + i * row + row / 2 - 30,
  }));
  const d = pts.length
    ? pts.reduce((acc, p, i) => {
        if (i === 0) return `M ${narrow ? 24 : w / 2} 0 C ${narrow ? 24 : w / 2} ${p.y / 2}, ${p.x} ${p.y / 2}, ${p.x} ${p.y}`;
        const q = pts[i - 1]!;
        const my = (q.y + p.y) / 2;
        return `${acc} C ${q.x} ${my}, ${p.x} ${my}, ${p.x} ${p.y}`;
      }, '')
    : '';

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    setStill(window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.hasAttribute('data-a11y-motion'));
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (path.current) setLen(path.current.getTotalLength());
  }, [d]);

  // Progress: how far the middle of the screen has travelled through the trail.
  useEffect(() => {
    if (still) return setProgress(1);
    let raf = 0;
    const on = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const el = box.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        const mid = window.innerHeight * 0.62;
        setProgress(Math.max(0, Math.min(1, (mid - r.top) / r.height)));
      });
    };
    on();
    window.addEventListener('scroll', on, { passive: true });
    window.addEventListener('resize', on);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', on);
      window.removeEventListener('resize', on);
    };
  }, [still]);

  useEffect(() => {
    const p = path.current;
    if (!p || !len) return;
    const pt = p.getPointAtLength(len * progress);
    setTip({ x: pt.x, y: pt.y });
  }, [progress, len]);

  const reached = (i: number) => (tip ? tip.y >= pts[i]!.y - 4 : still);
  const metres = Math.round(summit * progress);

  // Before it is measured (server render, first paint): a plain list, readable by everyone.
  if (!w)
    return (
      <div ref={box} className="relative">
        <ol className="grid gap-8 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((it, i) => (
            <li key={i}>
              <p className="font-mono text-[0.7rem] uppercase tracking-[0.2em] text-accent">{String(i + 1).padStart(2, '0')}</p>
              <h3 className="mt-1 font-display text-step-2 text-fg">{t(it.title)}</h3>
              {t(it.text) && <p className="mt-2 text-sm text-fg-muted">{t(it.text)}</p>}
            </li>
          ))}
        </ol>
      </div>
    );

  return (
    <div ref={box} className="relative" style={{ height: h }}>
      {w > 0 && (
        <svg className="pointer-events-none absolute inset-0 overflow-visible" width={w} height={h} aria-hidden>
          {/* the whole route, faint */}
          <path d={d} fill="none" stroke="currentColor" strokeWidth={1.5} strokeDasharray="2 7" strokeLinecap="round" className="text-line-strong" />
          {/* the part already walked */}
          <path
            ref={path}
            d={d}
            fill="none"
            stroke="var(--accent)"
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeDasharray={len || 1}
            strokeDashoffset={(len || 1) * (1 - progress)}
            style={{ filter: 'drop-shadow(0 0 6px rgb(215 110 27 / 0.45))' }}
          />
          {tip && progress > 0.01 && progress < 0.995 && (
            <g transform={`translate(${tip.x} ${tip.y})`}>
              <circle r={14} fill="var(--accent)" opacity={0.18} className="animate-ping" style={{ transformOrigin: 'center' }} />
              <circle r={6} fill="var(--accent)" />
            </g>
          )}
        </svg>
      )}

      {/* the altimeter */}
      {w > 0 && !still && (
        <div
          className="pointer-events-none absolute z-10 hidden rounded-full border border-line bg-surface/90 px-3 py-1 font-mono text-xs tabular text-fg shadow-[var(--shadow-soft)] backdrop-blur md:block"
          style={{ left: (tip?.x ?? w / 2) + 18, top: (tip?.y ?? 0) - 12, opacity: progress > 0.02 && progress < 0.995 ? 1 : 0, transition: 'opacity .3s' }}
          aria-hidden
        >
          ↑ {metres.toLocaleString('en-GB')} m
        </div>
      )}

      <ol className="relative">
        {items.map((it, i) => {
          const p = pts[i];
          const on = reached(i);
          const left = !narrow && i % 2 === 1; // card sits opposite the waypoint
          return (
            <li
              key={i}
              className="absolute w-full"
              style={p ? { top: p.y - 30 } : undefined}
            >
              {/* the waypoint */}
              {p && (
                <span
                  className={cn(
                    'absolute grid size-14 -translate-x-1/2 place-items-center rounded-full border-2 transition-all duration-500',
                    on ? 'border-accent bg-accent text-accent-fg shadow-[0_0_0_8px_rgb(215_110_27/0.14)]' : 'border-line-strong bg-surface text-fg-subtle',
                  )}
                  style={{ left: p.x }}
                  aria-hidden
                >
                  <Icon name={it.icon} className="size-6" />
                </span>
              )}
              <div
                className={cn(
                  'absolute transition-all duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]',
                  narrow ? 'left-[4.5rem] right-0' : cn('w-[min(26rem,30vw)]', left && 'text-right'),
                  on ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-35',
                )}
                style={!narrow && left ? { right: `calc(${100 - ((p?.x ?? 0) / (w || 1)) * 100}% + 3rem)` } : !narrow ? { left: `calc(${((p?.x ?? 0) / (w || 1)) * 100}% + 3rem)` } : undefined}
              >
                <p className="font-mono text-[0.7rem] uppercase tracking-[0.2em] text-accent">
                  {String(i + 1).padStart(2, '0')} · {Math.round((summit / Math.max(1, items.length)) * (i + 1)).toLocaleString('en-GB')} m
                </p>
                <h3 className="mt-1 font-display text-step-2 leading-tight text-fg">{t(it.title)}</h3>
                {t(it.text) && <p className="mt-2 text-sm leading-relaxed text-fg-muted">{t(it.text)}</p>}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
