'use client';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Check, Star, X } from 'lucide-react';
import { REVIEW_CATEGORIES, STAR_WORDS, TRAVEL_TYPES, TRAVEL_TYPE_LABEL, publicNameOf, type ReviewCategory, type TravelType } from '@reberon/contracts';
import { ApiError, post } from '@/lib/api';
import { cn } from '@/lib/cn';

function Stars({ value, onChange, big, label }: { value: number; onChange: (n: number) => void; big?: boolean; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className={cn('flex', big ? 'gap-2 sm:gap-4' : 'gap-1')}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n} — ${STAR_WORDS[n]}`} onClick={() => onChange(n)} className={cn('grid place-items-center rounded-full transition active:scale-90', big ? 'size-16 sm:size-20' : 'size-11')}>
          <Star className={cn(big ? 'size-14 sm:size-[4.5rem]' : 'size-8', n <= value ? 'fill-[#D76E1B] text-[#D76E1B]' : 'text-[#1A1E43]/20')} strokeWidth={1.3} />
        </button>
      ))}
    </div>
  );
}

/**
 * Full-screen rating card the desk hands to the guest at check-out (ADR-079). Big targets, the guest's
 * own words, consent to publish. Saved as a review from the desk tablet; staff never fill it in.
 */
export function GuestRatingOverlay({ code, guestName, onClose, onSaved }: { code: string; guestName: string; onClose: () => void; onSaved: (rating: number) => void }) {
  const first = guestName.trim().split(/\s+/)[0] ?? '';
  const [rating, setRating] = useState(0);
  const [ratings, setRatings] = useState<Partial<Record<ReviewCategory, number>>>({});
  const [comment, setComment] = useState('');
  const [recommend, setRecommend] = useState<boolean | null>(null);
  const [travelType, setTravelType] = useState<TravelType | null>(null);
  const [allowPublic, setAllowPublic] = useState(true);
  const [name, setName] = useState(publicNameOf(guestName));
  const [busy, setBusy] = useState(false);
  const [thanks, setThanks] = useState(false);
  // Its own modal dialog: the check-out drawer is one too, and only a later modal stacks above it.
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);

  async function send() {
    setBusy(true);
    try {
      await post(`/reservations/${encodeURIComponent(code)}/review`, { rating, ratings, comment, wouldRecommend: recommend ?? undefined, travelType: travelType ?? undefined, displayName: name, allowPublic });
      setThanks(true);
      onSaved(rating);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not save the rating');
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      // React passes a nested dialog's close/cancel up to the check-out drawer; keep them here.
      onClose={(e) => e.stopPropagation()}
      onCancel={(e) => { e.preventDefault(); e.stopPropagation(); onClose(); }}
      onClick={(e) => e.stopPropagation()} className="m-0 h-dvh max-h-none w-screen max-w-none overflow-y-auto bg-[#F6F1E7] p-0 text-[#1A1E43] backdrop:bg-black/60" aria-label="Rate your stay">
      <button type="button" onClick={onClose} className="fixed right-4 top-4 z-10 grid size-11 place-items-center rounded-full bg-white/80 text-[#1A1E43]/60 shadow" aria-label="Close (staff)"><X className="size-5" /></button>
      <div className="mx-auto flex min-h-full max-w-2xl flex-col justify-center px-5 py-14">
        {thanks ? (
          <div className="text-center">
            <span className="mx-auto grid size-20 place-items-center rounded-full bg-[#D76E1B] text-white"><Check className="size-10" /></span>
            <h1 className="mt-6 font-serif text-[2.4rem] leading-tight">Thank you, {first}.</h1>
            <p className="mx-auto mt-3 max-w-md text-[17px] text-[#1A1E43]/70">{rating <= 3 ? 'We are sorry it wasn’t better. The manager will read this today.' : 'Safe travels — we hope to see you again on the mountain.'}</p>
            <button type="button" onClick={onClose} className="mt-10 h-14 rounded-full bg-[#1A1E43] px-8 text-[16px] font-semibold text-white">Hand back to reception</button>
          </div>
        ) : (
          <>
            <p className="text-center text-[13px] font-semibold uppercase tracking-[0.25em] text-[#D76E1B]">Reberon Hotel</p>
            <h1 className="mt-3 text-center font-serif text-[2.2rem] leading-tight sm:text-[2.8rem]">How was your stay, {first}?</h1>
            <div className="mt-8 flex flex-col items-center gap-3">
              <Stars big value={rating} onChange={setRating} label="Overall" />
              <p className="h-7 text-[20px] font-medium">{rating ? STAR_WORDS[rating] : 'Tap the stars'}</p>
            </div>
            {rating > 0 && (
              <div className="mt-8 grid gap-7">
                <div className="divide-y divide-[#1A1E43]/10 rounded-3xl bg-white px-5">
                  {REVIEW_CATEGORIES.map((c) => (
                    <div key={c.key} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <span className="text-[16px]">{c.label}</span>
                      <Stars value={ratings[c.key] ?? 0} onChange={(n) => setRatings({ ...ratings, [c.key]: n })} label={c.label} />
                    </div>
                  ))}
                </div>
                <div className="grid gap-3">
                  <p className="text-[17px] font-medium">Would you recommend us?</p>
                  <div className="flex gap-3">
                    {([true, false] as const).map((v) => (
                      <button key={String(v)} type="button" onClick={() => setRecommend(v)} className={cn('h-14 flex-1 rounded-full border-2 text-[16px] font-semibold', recommend === v ? 'border-[#1A1E43] bg-[#1A1E43] text-white' : 'border-[#1A1E43]/15 bg-white')}>{v ? 'Yes' : 'Not yet'}</button>
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {TRAVEL_TYPES.map((x) => (
                    <button key={x} type="button" onClick={() => setTravelType(travelType === x ? null : x)} className={cn('h-12 rounded-full border-2 px-5 text-[15px]', travelType === x ? 'border-[#1A1E43] bg-[#1A1E43] text-white' : 'border-[#1A1E43]/15 bg-white')}>{TRAVEL_TYPE_LABEL[x]}</button>
                  ))}
                </div>
                <label className="grid gap-2">
                  <span className="text-[17px] font-medium">{rating <= 3 ? 'What should we have done better?' : 'What made it special?'}</span>
                  <textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={3000} rows={4} className="rounded-2xl border-2 border-[#1A1E43]/15 bg-white p-4 text-[17px]" />
                </label>
                <label className="flex items-start gap-3 rounded-2xl bg-white p-4 text-[16px]">
                  <input type="checkbox" checked={allowPublic} onChange={(e) => setAllowPublic(e.target.checked)} className="mt-1 size-6 accent-[#D76E1B]" />
                  <span>Show my review on the Reberon website as
                    <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} disabled={!allowPublic} className="ml-2 inline-block w-40 rounded-lg border border-[#1A1E43]/20 px-2 py-1 disabled:opacity-40" />
                  </span>
                </label>
                <button type="button" disabled={busy} onClick={() => void send()} className="h-16 rounded-full bg-[#D76E1B] text-[18px] font-semibold text-white disabled:opacity-60">{busy ? 'Sending…' : 'Send my rating'}</button>
              </div>
            )}
          </>
        )}
      </div>
    </dialog>
  );
}
