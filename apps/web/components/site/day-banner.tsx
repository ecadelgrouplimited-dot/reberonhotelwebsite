'use client';
import { createContext, useContext, useEffect, useRef, useState, type CSSProperties } from 'react';
import { usePathname } from 'next/navigation';
import { ArrowRight, X } from 'lucide-react';
import { bannerOnPage, type GuestMenuTheme, type OccasionBannerDTO, type OccasionBannerPlace } from '@reberon/contracts';
import { MediaImage } from '@/components/ui/media-image';
import { cn } from '@/lib/cn';

/**
 * A special day on the website (ADR-114): New Year, Valentine's, whatever the hotel sets up in the House under
 * New Year & Special Days → Website banner. The words, theme, pages and places all come from there.
 */
type DayBanner = OccasionBannerDTO & { look: GuestMenuTheme };
const Ctx = createContext<DayBanner | null>(null);

export function DayBannerProvider({ banner, children }: { banner: DayBanner | null; children: React.ReactNode }) {
  return <Ctx.Provider value={banner}>{children}</Ctx.Provider>;
}

function useBanner(place: OccasionBannerPlace): DayBanner | null {
  const b = useContext(Ctx);
  const path = usePathname();
  return b && b.places.includes(place) && bannerOnPage(b.pages, path) ? b : null;
}

const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const remember = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    // Private browsing: it comes back on the next page load
  }
};

const paint = ({ colors: c, dark }: GuestMenuTheme): CSSProperties =>
  ({ background: `linear-gradient(115deg, ${c.bg}, ${c.bg2})`, color: c.ink, '--day-accent': c.accent, '--day-muted': c.muted, '--day-line': c.line, '--day-on': dark ? c.bg : '#ffffff' }) as CSSProperties;

const MOVES: Record<GuestMenuTheme['effect'], [move: string, shape: string] | null> = {
  none: null, embers: ['rise', 'dot'], stars: ['twinkle', 'dot'], snow: ['fall', 'dot'], fireworks: ['burst', 'dot'], hearts: ['rise', 'heart'], petals: ['fall', 'petal'], confetti: ['fall', 'paper'],
};

/** Drawn with CSS from fixed numbers, so the server and the browser agree on every speck. */
function Effects({ look, count }: { look: GuestMenuTheme; count: number }) {
  const m = MOVES[look.effect];
  if (!m) return null;
  return (
    <span className="day-fx" data-move={m[0]} data-shape={m[1]} aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <i
          key={i}
          style={{ '--x': `${(i * 61 + 7) % 98}%`, '--y': `${(i * 37 + 9) % 86}%`, '--s': `${3 + (i % 4)}px`, '--c': look.sparks[i % look.sparks.length], '--t': `${(m[0] === 'burst' ? 3 : 7) + (i % 5)}s`, '--w': `${-((i * 17) % 11)}s` } as CSSProperties}
        />
      ))}
    </span>
  );
}

const dayDate = (ymd: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${ymd}T12:00:00Z`));

function Action({ b, small }: { b: DayBanner; small?: boolean }) {
  if (!b.button) return null;
  return (
    <a
      href={b.button.href}
      className={cn('inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full font-semibold transition-opacity hover:opacity-85', small ? 'px-3.5 py-1.5 text-[0.8rem]' : 'min-h-12 px-6 text-[0.98rem]')}
      style={{ background: 'var(--day-accent)', color: 'var(--day-on)' }}
    >
      {b.button.label} {!small && <ArrowRight className="size-4" aria-hidden />}
    </a>
  );
}

/** The slim line above the menu. Lives inside the fixed header, so it comes and goes with it. */
export function DayBannerStrip() {
  const b = useBanner('TOP');
  const [closed, setClosed] = useState<string | null>(null);
  useEffect(() => setClosed(read('rb-day-strip')), []);
  if (!b || (b.canClose && closed === b.key)) return null;
  return (
    <aside aria-label={b.title} className="day-strip relative h-11 overflow-hidden" style={{ ...paint(b.look), height: 'var(--day-h, 2.75rem)' }}>
      {b.effects && <Effects look={b.look} count={10} />}
      <div className="container-x relative flex h-full items-center justify-center gap-3 sm:gap-4">
        <p className="min-w-0 truncate text-[0.88rem]">
          <strong className="font-semibold" style={{ color: 'var(--day-accent)' }}>{b.title}</strong>
          {b.text && <span className="hidden sm:inline"> · {b.text}</span>}
        </p>
        <Action b={b} small />
        {b.canClose && (
          <button type="button" aria-label="Close this message" onClick={() => { remember('rb-day-strip', b.key); setClosed(b.key); }} className="-mr-2 grid size-9 shrink-0 place-items-center rounded-full opacity-75 hover:opacity-100">
            <X className="size-4" aria-hidden />
          </button>
        )}
      </div>
    </aside>
  );
}

function Card({ b, titleId, sizes }: { b: DayBanner; titleId?: string; sizes: string }) {
  return (
    <div className={cn('relative grid overflow-hidden rounded-[var(--r-lg)] border', b.image && 'md:grid-cols-[1.15fr_1fr]')} style={{ ...paint(b.look), borderColor: 'var(--day-line)' }}>
      {b.effects && <Effects look={b.look} count={22} />}
      <div className={cn('relative p-7 sm:p-10 lg:p-12', !b.image && 'text-center')}>
        <h2 id={titleId} className="text-step-4" style={{ color: 'var(--day-accent)' }}>{b.title}</h2>
        {b.text && <p className={cn('mt-4 max-w-xl text-step-1 leading-relaxed', !b.image && 'mx-auto')}>{b.text}</p>}
        {b.days.length > 0 && (
          <ul className={cn('mt-6 flex flex-wrap gap-2.5', !b.image && 'justify-center')}>
            {b.days.map((d) => (
              <li key={`${d.date}${d.label}`} className="rounded-2xl border px-4 py-2.5 text-left" style={{ borderColor: 'var(--day-line)' }}>
                <span className="block font-semibold">{d.label}</span>
                <span className="block text-sm" style={{ color: 'var(--day-muted)' }}>{dayDate(d.date)}{d.time ? ` · ${d.time}` : ''}</span>
              </li>
            ))}
          </ul>
        )}
        {b.button && <div className="mt-8"><Action b={b} /></div>}
      </div>
      {b.image && <MediaImage media={b.image} sizes={sizes} className="order-first min-h-52 md:order-none md:min-h-80" />}
    </div>
  );
}

/** Inside a page, at one of its sections. */
export function DayBannerHere({ at }: { at: 'UNDER_OPENING' | 'MIDDLE' }) {
  const b = useBanner(at);
  if (!b) return null;
  return (
    <aside aria-label={b.title} className="day-here container-x py-10 md:py-14">
      <Card b={b} sizes="(min-width: 768px) 45vw, 100vw" />
    </aside>
  );
}

/** Above the footer: chosen there, or standing in on pages that have no sections to sit between. */
export function DayBannerEnd() {
  const end = useBanner('BOTTOM');
  const under = useBanner('UNDER_OPENING');
  const middle = useBanner('MIDDLE');
  const b = end ?? under ?? middle;
  if (!b) return null;
  return (
    <aside aria-label={b.title} className={cn('container-x py-10 md:py-14', !end && 'day-stand-in')}>
      <Card b={b} sizes="(min-width: 768px) 45vw, 100vw" />
    </aside>
  );
}

/** Once for each visitor, a moment after they arrive, and never over something they already opened. */
export function DayBannerPopup() {
  const b = useBanner('POPUP');
  const ref = useRef<HTMLDialogElement>(null);
  const key = b?.key;
  useEffect(() => {
    if (!key || window.self !== window.top || read('rb-day-popup') === key) return;
    // Waits its turn behind the cookie question, typing and anything already open
    const timer = setInterval(() => {
      if (document.activeElement?.matches('input,textarea,select') || document.querySelector('dialog[open], [aria-label="Cookie choices"]')) return;
      clearInterval(timer);
      ref.current?.showModal();
    }, 3000);
    return () => clearInterval(timer);
  }, [key]);
  if (!b) return null;
  return (
    <dialog
      ref={ref}
      aria-labelledby="day-popup-title"
      onClose={() => remember('rb-day-popup', b.key)}
      onClick={(e) => e.target === ref.current && ref.current?.close()}
      className="m-auto max-h-[90dvh] w-[min(94vw,56rem)] overflow-y-auto rounded-[var(--r-lg)] bg-transparent p-0 backdrop:bg-black/60"
    >
      <Card b={b} titleId="day-popup-title" sizes="(min-width: 768px) 26rem, 94vw" />
      <button type="button" aria-label="Close" onClick={() => ref.current?.close()} className="absolute right-3 top-3 grid size-11 place-items-center rounded-full bg-black/55 text-white hover:bg-black/75">
        <X className="size-5" aria-hidden />
      </button>
    </dialog>
  );
}
