'use client';
import { useEffect, useRef, useState } from 'react';

/**
 * A figure that rolls up like an altimeter when it comes into view (ADR-061): "1,900 m" counts
 * 0 → 1,900 and keeps its words. Anything without a number is shown as written. Reduced motion,
 * or no IntersectionObserver: the final figure at once.
 */
export function CountUp({ value, className }: { value: string; className?: string }) {
  const m = value.match(/^(\D*?)(\d[\d,]*(?:\.\d+)?)(.*)$/);
  const target = m ? Number(m[2]!.replace(/,/g, '')) : NaN;
  const decimals = m?.[2]!.includes('.') ? m[2]!.split('.')[1]!.length : 0;
  const grouped = !!m?.[2]!.includes(',') || target >= 10000;
  const [n, setN] = useState<number | null>(null);
  const el = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!Number.isFinite(target)) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.hasAttribute('data-a11y-motion');
    if (still || !('IntersectionObserver' in window)) return setN(target);
    setN(0);
    let raf = 0;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e?.isIntersecting) return;
        io.disconnect();
        const t0 = performance.now();
        const dur = Math.min(2200, 900 + Math.log10(target + 1) * 350);
        const tick = (now: number) => {
          const p = Math.min(1, (now - t0) / dur);
          setN(target * (1 - Math.pow(1 - p, 4)));
          if (p < 1) raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      },
      { threshold: 0.4 },
    );
    if (el.current) io.observe(el.current);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [target]);

  if (!m || !Number.isFinite(target)) return <span className={className}>{value}</span>;
  const shown = n === null ? m[2]! : n.toLocaleString('en-GB', { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: grouped });
  return (
    <span ref={el} className={className} aria-label={value}>
      <span aria-hidden>
        {m[1]}
        {shown}
        {m[3]}
      </span>
    </span>
  );
}
