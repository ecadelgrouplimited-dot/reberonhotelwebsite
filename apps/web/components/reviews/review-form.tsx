'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Check, LoaderCircle, Star, ThumbsDown, ThumbsUp } from 'lucide-react';
import { REVIEW_CATEGORIES, STAR_WORDS, TRAVEL_TYPES, TRAVEL_TYPE_LABEL, type ReviewCategory, type ReviewContextDTO, type TravelType } from '@reberon/contracts';
import { cn } from '@/lib/cn';

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
type Source = 'EMAIL_LINK' | 'WHATSAPP_LINK' | 'STAY_PORTAL';

const fmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });

/** Big tappable stars; the word under them changes as the guest chooses. */
export function Stars({ value, onChange, size = 'lg', label }: { value: number; onChange: (n: number) => void; size?: 'lg' | 'sm'; label: string }) {
  const [hover, setHover] = useState(0);
  const shown = hover || value;
  return (
    <div role="radiogroup" aria-label={label} className={cn('flex', size === 'lg' ? 'gap-1.5 sm:gap-3' : 'gap-0.5')} onMouseLeave={() => setHover(0)}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} star${n > 1 ? 's' : ''} — ${STAR_WORDS[n]}`}
          onMouseEnter={() => setHover(n)}
          onClick={() => onChange(n)}
          className={cn('grid cursor-pointer place-items-center rounded-full transition active:scale-90', size === 'lg' ? 'size-12 sm:size-16' : 'size-9')}
        >
          <Star className={cn(size === 'lg' ? 'size-10 sm:size-14' : 'size-6', 'transition', n <= shown ? 'fill-[var(--accent)] text-[var(--accent)]' : 'text-fg/25')} strokeWidth={1.4} />
        </button>
      ))}
    </div>
  );
}

/**
 * The guest's rating of their stay (ADR-079): overall stars first, everything else optional.
 * Used on /review (from the thank-you message) and on the stay page.
 */
export function ReviewForm({ code, token, source, compact = false }: { code: string; token: string; source: Source; compact?: boolean }) {
  const [ctx, setCtx] = useState<ReviewContextDTO | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [rating, setRating] = useState(0);
  const [ratings, setRatings] = useState<Partial<Record<ReviewCategory, number>>>({});
  const [title, setTitle] = useState('');
  const [comment, setComment] = useState('');
  const [recommend, setRecommend] = useState<boolean | null>(null);
  const [travelType, setTravelType] = useState<TravelType | null>(null);
  const [from, setFrom] = useState('');
  const [name, setName] = useState('');
  const [allowPublic, setAllowPublic] = useState(true);
  const [state, setState] = useState<'idle' | 'saving' | 'done' | 'error'>('idle');
  const [message, setMessage] = useState('');

  useEffect(() => {
    fetch(`${API}/v1/public/bookings/${encodeURIComponent(code)}/review?t=${encodeURIComponent(token)}`)
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(r.status === 404 ? 'We could not find this stay. Open the link from your message again.' : (j.detail ?? 'Something went wrong.'));
        return j as ReviewContextDTO;
      })
      .then((c) => {
        setCtx(c);
        const v = c.review;
        setName(v?.displayName ?? c.suggestedName);
        setFrom(v?.comingFrom ?? c.comingFrom ?? '');
        if (v) {
          setRating(v.rating);
          setRatings(v.ratings ?? {});
          setTitle(v.title ?? '');
          setComment(v.comment ?? '');
          setRecommend(v.wouldRecommend ?? null);
          setTravelType(v.travelType ?? null);
          setAllowPublic(!!v.allowPublic);
        }
      })
      .catch((e: Error) => setFailed(e.message));
  }, [code, token]);

  async function submit() {
    setState('saving');
    const r = await fetch(`${API}/v1/public/bookings/${encodeURIComponent(code)}/review`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ t: token, source, rating, ratings, title, comment, wouldRecommend: recommend ?? undefined, travelType: travelType ?? undefined, comingFrom: from, displayName: name, allowPublic }),
    });
    if (!r.ok) {
      setMessage(((await r.json().catch(() => ({}))) as { detail?: string }).detail ?? 'Could not send. Please try again.');
      return setState('error');
    }
    setState('done');
    if (!compact) window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  if (failed) return <p className="rounded-[var(--r-lg)] bg-surface-2 p-5 text-fg-muted">{failed}</p>;
  if (!ctx) return <div className="grid h-60 place-items-center text-fg-muted"><LoaderCircle className="size-6 animate-spin" aria-label="Loading" /></div>;

  const stay = `${fmt(ctx.arrival)} – ${fmt(ctx.departure)}${ctx.room ? ` · ${ctx.room}` : ''}`;

  if (ctx.locked)
    return (
      <div className="rounded-[var(--r-xl)] border border-line p-6 sm:p-8">
        <p className="eyebrow">Your review</p>
        <h2 className="mt-3 text-step-2">Thank you, {ctx.firstName} — it’s published.</h2>
        <p className="mt-2 text-fg-muted">Your {ctx.review?.rating}-star review of your stay ({stay}) is on our reviews page.</p>
        <Link href="/reviews" className="btn mt-6"><span className="btn-label">See guest reviews</span></Link>
      </div>
    );

  if (!ctx.canReview)
    return <p className="rounded-[var(--r-lg)] bg-surface-2 p-5 text-fg-muted">We will ask how it was once you have stayed. Thank you, {ctx.firstName}.</p>;

  if (state === 'done') {
    const low = rating <= 3;
    return (
      <div className="rounded-[var(--r-xl)] border border-line p-6 text-center sm:p-10" role="status">
        <span className="mx-auto grid size-14 place-items-center rounded-full bg-[var(--accent)] text-[var(--accent-fg)]"><Check className="size-7" /></span>
        <h2 className="mt-5 text-step-2">Thank you, {ctx.firstName}.</h2>
        <p className="mx-auto mt-3 max-w-md text-fg-muted">
          {low
            ? 'We are sorry it was not better. The manager has your message and will be in touch — we would like to put it right.'
            : allowPublic
              ? 'Someone from the hotel reads every review before it goes on our website. Yours will be there soon.'
              : 'Your review stays private, just between you and the hotel. The owner reads every one.'}
        </p>
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <button type="button" className="btn btn-secondary" onClick={() => setState('idle')}><span className="btn-label">Change my review</span></button>
          {!compact && <Link href="/reviews" className="btn"><span className="btn-label">Read guest reviews</span></Link>}
        </div>
      </div>
    );
  }

  const low = rating > 0 && rating <= 3;
  return (
    <div className={cn(!compact && 'rounded-[var(--r-xl)] border border-line bg-surface p-5 shadow-[0_30px_80px_-50px_rgb(0_0_0/0.45)] sm:p-9')}>
      <p className="text-sm text-fg-muted">{stay}</p>
      <h2 className="mt-2 text-step-2">{compact ? 'How was your stay?' : `How was your stay, ${ctx.firstName}?`}</h2>
      <div className="mt-6 flex flex-col items-center gap-2 rounded-[var(--r-lg)] bg-surface-2 px-3 py-6">
        <Stars value={rating} onChange={(n) => { setRating(n); if (state === 'error') setState('idle'); }} label="Your overall rating" />
        <p className={cn('h-6 text-lg font-medium transition', rating ? 'text-fg' : 'text-fg-muted')} aria-live="polite">{rating ? STAR_WORDS[rating] : 'Tap a star'}</p>
      </div>

      {rating > 0 && (
        <div className="mt-8 grid gap-8">
          <fieldset>
            <legend className="font-medium">A little more? <span className="font-normal text-fg-muted">All optional</span></legend>
            <div className="mt-3 divide-y divide-line rounded-[var(--r-lg)] border border-line">
              {REVIEW_CATEGORIES.map((c) => (
                <div key={c.key} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                  <span className="text-[0.95rem]">{c.label}</span>
                  <Stars size="sm" value={ratings[c.key] ?? 0} onChange={(n) => setRatings({ ...ratings, [c.key]: ratings[c.key] === n ? undefined : n })} label={c.label} />
                </div>
              ))}
            </div>
          </fieldset>

          <div className="grid gap-3">
            <span className="font-medium">Would you recommend us to a friend?</span>
            <div className="flex gap-3">
              {([true, false] as const).map((v) => (
                <button key={String(v)} type="button" aria-pressed={recommend === v} onClick={() => setRecommend(recommend === v ? null : v)} className={cn('flex h-12 flex-1 cursor-pointer items-center justify-center gap-2 rounded-full border font-medium transition', recommend === v ? 'border-fg bg-fg text-bg' : 'border-line hover:border-fg/40')}>
                  {v ? <ThumbsUp className="size-4" /> : <ThumbsDown className="size-4" />} {v ? 'Yes' : 'Not yet'}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-3">
            <span className="font-medium">Who did you travel with?</span>
            <div className="flex flex-wrap gap-2">
              {TRAVEL_TYPES.map((x) => (
                <button key={x} type="button" aria-pressed={travelType === x} onClick={() => setTravelType(travelType === x ? null : x)} className={cn('h-10 cursor-pointer rounded-full border px-4 text-sm transition', travelType === x ? 'border-fg bg-fg text-bg' : 'border-line hover:border-fg/40')}>
                  {TRAVEL_TYPE_LABEL[x]}
                </button>
              ))}
            </div>
          </div>

          <label className="grid gap-2">
            <span className="font-medium">{low ? 'What should we have done better?' : 'What made it special?'}</span>
            <textarea className="min-h-32 rounded-[var(--r-md)] border border-line bg-surface p-3 text-base" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={3000} placeholder={low ? 'Tell us plainly — the owner reads every word.' : 'The view, the food, someone on the team…'} />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid gap-2">
              <span className="text-sm font-medium">A title <span className="font-normal text-fg-muted">(optional)</span></span>
              <input className="h-12 rounded-[var(--r-md)] border border-line bg-surface px-3 text-base" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} placeholder={low ? 'Cold room, warm people' : 'Above the clouds'} />
            </label>
            <label className="grid gap-2">
              <span className="text-sm font-medium">Travelling from</span>
              <input className="h-12 rounded-[var(--r-md)] border border-line bg-surface px-3 text-base" value={from} onChange={(e) => setFrom(e.target.value)} maxLength={80} placeholder="Kampala, Nairobi…" />
            </label>
          </div>

          <div className="grid gap-3 rounded-[var(--r-lg)] bg-surface-2 p-4">
            <label className="flex cursor-pointer items-start gap-3">
              <input type="checkbox" className="mt-1 size-5 accent-[var(--accent)]" checked={allowPublic} onChange={(e) => setAllowPublic(e.target.checked)} />
              <span>Show my review on the Reberon website <span className="text-fg-muted">— after the hotel has read it.</span></span>
            </label>
            {allowPublic && (
              <label className="grid gap-1.5 pl-8">
                <span className="text-sm text-fg-muted">Shown as</span>
                <input className="h-11 max-w-xs rounded-[var(--r-md)] border border-line bg-surface px-3 text-base" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
              </label>
            )}
          </div>

          {state === 'error' && <p className="text-sm text-[var(--danger,#b42318)]" role="alert">{message}</p>}
          <button type="button" className="btn btn-lg w-full sm:w-auto sm:justify-self-start" disabled={state === 'saving'} onClick={() => void submit()}>
            {state === 'saving' && <LoaderCircle className="size-4 animate-spin" />}
            <span className="btn-label">{ctx.review ? 'Update my review' : 'Send my review'}</span>
          </button>
        </div>
      )}
    </div>
  );
}
