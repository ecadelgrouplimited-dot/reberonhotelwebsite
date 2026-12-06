'use client';
import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, MessageSquareQuote, Search, ThumbsUp, X } from 'lucide-react';
import { TRAVEL_TYPE_LABEL, type PublicReviewDTO, type PublicReviewsDTO, type TravelType } from '@reberon/contracts';
import { cn } from '@/lib/cn';
import { StarRow } from './star-row';

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
type Sort = 'newest' | 'highest' | 'lowest';

export function ReviewWallClient({ initial, perPage }: { initial: PublicReviewsDTO; perPage: number }) {
  const s = initial.summary;
  const [items, setItems] = useState<PublicReviewDTO[]>(initial.items);
  const [total, setTotal] = useState(initial.total);
  const [sort, setSort] = useState<Sort>('newest');
  const [type, setType] = useState<TravelType | null>(null);
  const [min, setMin] = useState<number | null>(null);
  const [q, setQ] = useState('');
  const [typed, setTyped] = useState('');
  const [loading, setLoading] = useState(false);
  const first = useRef(true);

  async function load(offset: number) {
    setLoading(true);
    const p = new URLSearchParams({ sort, offset: String(offset), limit: String(perPage) });
    if (type) p.set('travelType', type);
    if (min) p.set('min', String(min));
    if (q) p.set('q', q);
    try {
      const r = await fetch(`${API}/v1/public/reviews?${p}`);
      if (!r.ok) return;
      const d = (await r.json()) as PublicReviewsDTO;
      setItems((cur) => (offset ? [...cur, ...d.items] : d.items));
      setTotal(d.total);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    void load(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sort, type, min, q]);

  useEffect(() => {
    const id = setTimeout(() => setQ(typed.trim()), 350);
    return () => clearTimeout(id);
  }, [typed]);

  const filtered = !!(type || min || q);
  const maxDist = Math.max(1, ...Object.values(s.distribution));

  return (
    <div className="container-x mt-10 grid items-start gap-10 lg:grid-cols-[20rem_1fr]">
      <aside className="order-last grid gap-8 lg:order-none lg:sticky lg:top-28">
        {s.categories.length > 0 && (
          <div>
            <h2 className="eyebrow">What guests rate us</h2>
            <ul className="mt-4 grid gap-3">
              {s.categories.map((c) => (
                <li key={c.key}>
                  <div className="flex justify-between text-sm"><span>{c.label}</span><b>{c.average.toFixed(1)}</b></div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-fg/10"><div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${(c.average / 5) * 100}%` }} /></div>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div>
          <h2 className="eyebrow">Ratings</h2>
          <ul className="mt-4 grid gap-1.5">
            {[5, 4, 3, 2, 1].map((n) => {
              const count = s.distribution[n as 1];
              return (
                <li key={n}>
                  <button type="button" disabled={!count} onClick={() => setMin(min === n ? null : n)} aria-pressed={min === n} className={cn('grid w-full grid-cols-[3.2rem_1fr_2rem] items-center gap-3 rounded-full px-2 py-1 text-left text-sm transition enabled:cursor-pointer enabled:hover:bg-fg/5 disabled:opacity-40', min === n && 'bg-fg/10')}>
                    <span>{n} star{n > 1 ? 's' : ''}</span>
                    <span className="h-2 overflow-hidden rounded-full bg-fg/10"><span className="block h-full rounded-full bg-fg/70" style={{ width: `${(count / maxDist) * 100}%` }} /></span>
                    <span className="text-right text-fg-muted">{count}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {min && <p className="mt-2 text-xs text-fg-muted">Showing {min} stars and up.</p>}
        </div>
        {s.highlights.length > 0 && (
          <div>
            <h2 className="eyebrow">What guests mention most</h2>
            <div className="mt-4 flex flex-wrap gap-2">
              {s.highlights.map((h) => (
                <span key={h.word} className="rounded-full border border-line px-3 py-1.5 text-sm">
                  {h.word} <span className="text-fg-muted">· {h.count}</span>
                </span>
              ))}
            </div>
          </div>
        )}
      </aside>

      <div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setType(null)} aria-pressed={!type} className={cn('h-10 cursor-pointer rounded-full border px-4 text-sm transition', !type ? 'border-fg bg-fg text-bg' : 'border-line hover:border-fg/40')}>Everyone</button>
          {s.travelTypes.map((x) => (
            <button key={x.type} type="button" onClick={() => setType(type === x.type ? null : x.type)} aria-pressed={type === x.type} className={cn('h-10 cursor-pointer rounded-full border px-4 text-sm transition', type === x.type ? 'border-fg bg-fg text-bg' : 'border-line hover:border-fg/40')}>
              {TRAVEL_TYPE_LABEL[x.type]} <span className="opacity-60">{x.count}</span>
            </button>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <label className="relative min-w-56 flex-1">
            <span className="sr-only">Search reviews</span>
            <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-fg-muted" />
            <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Search reviews — breakfast, views, Wi-Fi…" className="h-11 w-full rounded-full border border-line bg-surface pl-10 pr-10 text-[0.95rem]" />
            {typed && <button type="button" onClick={() => setTyped('')} aria-label="Clear search" className="absolute right-2 top-1/2 grid size-7 -translate-y-1/2 cursor-pointer place-items-center rounded-full hover:bg-fg/10"><X className="size-4" /></button>}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <span className="text-fg-muted">Sort</span>
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="h-11 cursor-pointer rounded-full border border-line bg-surface px-4">
              <option value="newest">Newest</option>
              <option value="highest">Highest rated</option>
              <option value="lowest">Lowest rated</option>
            </select>
          </label>
        </div>
        <p className="mt-4 text-sm text-fg-muted" aria-live="polite">
          {loading && !items.length ? 'Loading…' : `${total} review${total === 1 ? '' : 's'}${filtered ? ' match' : ''}`}
          {filtered && <button type="button" onClick={() => { setType(null); setMin(null); setTyped(''); }} className="ml-3 cursor-pointer underline">Clear filters</button>}
        </p>

        <div className={cn('mt-6 gap-5 md:columns-2 [&>*]:mb-5 [&>*]:break-inside-avoid', loading && 'opacity-60 transition-opacity')}>
          {items.map((x) => <ReviewCard key={x.id} r={x} />)}
        </div>
        {!items.length && !loading && <p className="rounded-[var(--r-lg)] bg-surface-2 p-6 text-fg-muted">No reviews match that yet.</p>}
        {items.length < total && (
          <button type="button" className="btn btn-secondary mt-4" disabled={loading} onClick={() => void load(items.length)}>
            {loading && <LoaderCircle className="size-4 animate-spin" />}
            <span className="btn-label">Show more reviews</span>
          </button>
        )}
      </div>
    </div>
  );
}

function ReviewCard({ r }: { r: PublicReviewDTO }) {
  const [open, setOpen] = useState(false);
  const long = (r.comment?.length ?? 0) > 420;
  const meta = [r.from, r.travelType ? TRAVEL_TYPE_LABEL[r.travelType] : null, `${r.stayed} · ${r.nights} night${r.nights > 1 ? 's' : ''}`].filter(Boolean).join(' · ');
  return (
    <article className="rounded-[var(--r-lg)] border border-line bg-surface p-6 sm:p-7">
      <div className="flex items-center justify-between gap-3">
        <StarRow value={r.rating} />
        {r.wouldRecommend && <span className="inline-flex items-center gap-1.5 text-xs text-fg-muted"><ThumbsUp className="size-3.5" /> Recommends</span>}
      </div>
      {r.title && <h3 className="mt-4 font-display text-step-1 leading-snug">{r.title}</h3>}
      {r.comment && (
        <p className={cn('mt-2 whitespace-pre-line leading-relaxed', !open && long && 'line-clamp-[8]')}>
          {r.comment}
        </p>
      )}
      {long && <button type="button" onClick={() => setOpen(!open)} className="mt-1 cursor-pointer text-sm underline">{open ? 'Show less' : 'Read more'}</button>}
      <footer className="mt-5 flex items-center gap-3">
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-fg/10 font-display text-lg">{r.name.charAt(0)}</span>
        <span className="min-w-0">
          <span className="block font-medium">{r.name}</span>
          <span className="block truncate text-sm text-fg-muted">{meta}</span>
          {r.room && <span className="block text-sm text-fg-muted">Stayed in {r.room}</span>}
        </span>
      </footer>
      {r.reply && (
        <div className="mt-5 rounded-[var(--r-md)] border-l-2 border-[var(--accent)] bg-surface-2 px-4 py-3">
          <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-fg-muted"><MessageSquareQuote className="size-3.5" /> Reply from the hotel</p>
          <p className="mt-1.5 whitespace-pre-line text-[0.95rem] leading-relaxed">{r.reply}</p>
        </div>
      )}
    </article>
  );
}
