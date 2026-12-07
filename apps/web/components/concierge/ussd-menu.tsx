'use client';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Home, LoaderCircle, Phone } from 'lucide-react';
import type { AvailabilityDTO, BookingStartedDTO, OfferDTO, OfferPlanDTO, RoomTypeCardDTO } from '@reberon/contracts';
import { t } from '@reberon/contracts';
import { formatMoney, whatsappLink, type Currency } from '@reberon/utils';
import { useSite } from '@/components/site/site-provider';
import { StayCalendar } from '@/components/booking/stay-calendar';
import { cn } from '@/lib/cn';

/**
 * Sipi's menu — *247# (ADR-061). Everything a guest comes to do, as numbered choices, the way a
 * USSD menu works on any phone: reply with a number (or tap it), 0 goes back, # goes home.
 * It runs here, on the site's own booking API — no AI in the way — so it is quick and it is
 * exact: the rooms, dates and prices are the real ones, and "Book" makes a real booking.
 * Questions it doesn't cover are handed to Sipi's chat.
 */

const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const kampalaToday = () => iso(new Date(Date.now() + 3 * 3_600_000));
const addDays = (s: string, n: number) => iso(new Date(Date.parse(`${s}T00:00:00Z`) + n * DAY));
const dow = (s: string) => new Date(`${s}T12:00:00Z`).getUTCDay(); // 0 Sun … 6 Sat
const short = (s: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${s}T12:00:00Z`));
const nightsOf = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const money = (m: string | bigint, c: string) => formatMoney(BigInt(m), c as Currency).replace(/\.00$/, '');
const MEAL: Record<string, string> = { RO: 'Room only', BB: 'With breakfast', HB: 'Breakfast & dinner', FB: 'All meals' };

interface Stay {
  room?: RoomTypeCardDTO;
  arrival?: string;
  departure?: string;
  adults?: number;
  children?: number;
  offer?: OfferDTO;
  plan?: OfferPlanDTO;
  name?: string;
  phone?: string;
  email?: string;
}

type Screen =
  | { k: 'home' }
  | { k: 'rooms'; book: boolean }
  | { k: 'room'; room: RoomTypeCardDTO }
  | { k: 'when'; stay: Stay }
  | { k: 'calendar'; stay: Stay }
  | { k: 'who'; stay: Stay }
  | { k: 'who-type'; stay: Stay }
  | { k: 'plans'; stay: Stay }
  | { k: 'guest'; stay: Stay }
  | { k: 'ask'; stay: Stay; field: 'name' | 'phone' | 'email' }
  | { k: 'confirm'; stay: Stay }
  | { k: 'booked'; code: string; url: string; stay: Stay }
  | { k: 'find'; step: 'code' | 'phone' | 'otp'; code?: string; phone?: string }
  | { k: 'more' };

interface Option {
  label: ReactNode;
  sub?: ReactNode;
  go: () => void | Promise<void>;
  tone?: 'accent';
}

export function UssdMenu({
  identity,
  onAsk,
}: {
  identity?: { name?: string | null; phone?: string | null; email?: string | null } | null;
  /** Hand a question to Sipi's chat */
  onAsk: (prompt: string) => void;
}) {
  const { site, rooms, currency } = useSite();
  const [stack, setStack] = useState<Screen[]>([{ k: 'home' }]);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [avail, setAvail] = useState<AvailabilityDTO | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const screen = stack[stack.length - 1]!;
  const today = kampalaToday();

  const go = (s: Screen) => {
    setNote(null);
    setReply('');
    setStack((st) => [...st, s]);
  };
  const back = () => {
    setNote(null);
    setReply('');
    setStack((st) => (st.length > 1 ? st.slice(0, -1) : st));
  };
  const home = () => {
    setNote(null);
    setReply('');
    setStack([{ k: 'home' }]);
  };
  useEffect(() => {
    inputRef.current?.focus();
  }, [stack.length]);

  const party = (s: Stay) => `${s.adults} adult${s.adults === 1 ? '' : 's'}${s.children ? ` + ${s.children} child${s.children === 1 ? '' : 'ren'}` : ''}`;

  /** Prices for this room, these dates, this party — straight from the booking engine. */
  async function quote(stay: Stay) {
    setBusy(true);
    setNote(null);
    try {
      const qs = new URLSearchParams({ arrival: stay.arrival!, departure: stay.departure!, adults: String(stay.adults), children: String(stay.children ?? 0), currency });
      const r = await fetch(`${API}/v1/public/availability?${qs}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.detail ?? 'Something went wrong');
      setAvail(j);
      const offer = (j as AvailabilityDTO).offers.find((o) => o.roomType.slug === stay.room!.slug);
      go({ k: 'plans', stay: { ...stay, offer } });
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function book(stay: Stay, pay: 'premises' | 'deposit' | 'full') {
    setBusy(true);
    setNote(null);
    try {
      const r = await fetch(`${API}/v1/public/bookings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          arrival: stay.arrival,
          departure: stay.departure,
          adults: stay.adults,
          children: stay.children ?? 0,
          currency: avail?.currency ?? currency,
          roomTypeId: stay.offer!.roomType.id,
          ratePlanId: stay.plan!.ratePlanId,
          rooms: stay.offer!.roomsNeeded,
          extras: [],
          payAtPremises: pay === 'premises',
          payInFull: pay === 'full' || (pay !== 'premises' && stay.plan!.depositPercent >= 100),
          guest: { name: stay.name, phone: stay.phone, email: stay.email },
          notes: 'Booked through Sipi’s menu',
          consent: true, // the confirm screen says what choosing a "Book" option accepts
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(r.status === 409 ? `${j.detail} Choose other dates or another room.` : (j.errors?.[0]?.message ?? j.detail ?? 'The booking could not be made'));
      const started = j as BookingStartedDTO;
      try {
        sessionStorage.setItem(`rb-booking-${started.code}`, started.accessToken);
      } catch {
        /* private window */
      }
      setStack([{ k: 'home' }, { k: 'booked', code: started.code, url: started.payment.redirectUrl, stay }]);
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function find(code: string, phone: string, otp?: string) {
    setBusy(true);
    setNote(null);
    try {
      const r = await fetch(`${API}/v1/public/stay/${otp ? 'verify' : 'lookup'}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(otp ? { code, phone, otp } : { code, phone }) });
      const j = await r.json();
      if (!r.ok) throw new Error(r.status === 429 ? 'Too many tries. Please wait a few minutes.' : (j.errors?.[0]?.message ?? j.detail ?? 'No booking matches that code and phone number.'));
      if (j.otp) return go({ k: 'find', step: 'otp', code, phone });
      window.location.href = `/stay?code=${encodeURIComponent(j.code)}&t=${encodeURIComponent(j.token)}`;
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // ── each screen: a title, a few lines, numbered options or a prompt ──
  const view = useMemo((): { title: string; lines?: ReactNode; options?: Option[]; prompt?: { placeholder: string; submit: (v: string) => void; type?: string }; custom?: ReactNode } => {
    const s = screen;
    switch (s.k) {
      case 'home':
        return {
          title: `${site.name ?? 'Reberon Hotel'} · *247#`,
          lines: 'Reply with a number.',
          options: [
            { label: 'Book a room', sub: 'Live prices for your dates', tone: 'accent', go: () => go({ k: 'rooms', book: true }) },
            { label: 'Accommodation & prices', sub: `${rooms.length} kinds of room`, go: () => go({ k: 'rooms', book: false }) },
            { label: 'Find my booking', sub: 'With your code and phone', go: () => go({ k: 'find', step: 'code' }) },
            { label: 'Food, hikes & transfers', go: () => go({ k: 'more' }) },
            { label: 'Talk to a person', sub: 'WhatsApp or a call', go: () => (site.contact.whatsapp ? window.open(whatsappLink(site.contact.whatsapp, 'Hello Reberon Hotel, I have a question.'), '_blank', 'noopener') : (window.location.href = '/contact')) },
          ],
        };
      case 'rooms':
        return {
          title: s.book ? 'Book · which room?' : 'Accommodation & prices',
          lines: s.book ? 'Prices are from, per night. You see the exact price for your dates next.' : 'Choose one to see it.',
          options: rooms.map((r) => ({
            label: t(r.name),
            sub: (
              <>
                {r.fromPrice[currency === 'USD' && r.fromPrice.usd ? 'usd' : 'ugx'] ? `from ${money(r.fromPrice[currency === 'USD' && r.fromPrice.usd ? 'usd' : 'ugx']!, currency === 'USD' && r.fromPrice.usd ? 'USD' : 'UGX')}` : ''} · sleeps {r.sleepsAdults}
                {r.sleepsChildren ? ` + ${r.sleepsChildren}` : ''}
              </>
            ),
            go: () => (s.book ? startBooking(r) : go({ k: 'room', room: r })),
          })),
        };
      case 'room':
        return {
          title: t(s.room.name),
          lines: (
            <>
              <span className="block">{t(s.room.tagline)}</span>
              <span className="mt-1 block text-mist-50/60">
                {t(s.room.bedConfig)} · sleeps {s.room.sleepsAdults}
                {s.room.sleepsChildren ? ` + ${s.room.sleepsChildren}` : ''}
                {s.room.sizeSqm ? ` · ${s.room.sizeSqm} m²` : ''}
                {s.room.view ? ` · ${t(s.room.view)}` : ''}
              </span>
            </>
          ),
          options: [
            { label: 'Book this room', tone: 'accent', go: () => startBooking(s.room) },
            { label: 'See photos & details', go: () => void (window.location.href = `/accommodation/${s.room.slug}`) },
          ],
        };
      case 'when': {
        const daysToFri = (5 - dow(today) + 7) % 7;
        const fri = addDays(today, dow(today) === 6 ? -1 : daysToFri);
        const thisWeekend = dow(today) === 6 ? { a: today, d: addDays(today, 1) } : { a: fri, d: addDays(fri, 2) };
        const pick = (a: string, d: string) => go({ k: 'who', stay: { ...s.stay, arrival: a, departure: d } });
        return {
          title: `${t(s.stay.room!.name)} · when?`,
          options: [
            { label: 'Tonight', sub: `${short(today)} → ${short(addDays(today, 1))}`, go: () => pick(today, addDays(today, 1)) },
            { label: 'Tomorrow night', sub: `${short(addDays(today, 1))} → ${short(addDays(today, 2))}`, go: () => pick(addDays(today, 1), addDays(today, 2)) },
            { label: 'This weekend', sub: `${short(thisWeekend.a)} → ${short(thisWeekend.d)}`, go: () => pick(thisWeekend.a, thisWeekend.d) },
            { label: 'Next weekend', sub: `${short(addDays(fri, 7))} → ${short(addDays(fri, 9))}`, go: () => pick(addDays(fri, 7), addDays(fri, 9)) },
            { label: 'Pick my dates', sub: 'On a calendar with the prices', go: () => go({ k: 'calendar', stay: s.stay }) },
          ],
        };
      }
      case 'calendar':
        return {
          title: `${t(s.stay.room!.name)} · pick your nights`,
          custom: (
            <div className="rounded-xl bg-bg p-3 text-fg">
              <StayCalendar
                value={{ arrival: s.stay.arrival ?? null, departure: s.stay.departure ?? null }}
                onChange={(v) => {
                  if (v.arrival && v.departure) go({ k: 'who', stay: { ...s.stay, arrival: v.arrival, departure: v.departure } });
                  else setStack((st) => [...st.slice(0, -1), { k: 'calendar', stay: { ...s.stay, arrival: v.arrival ?? undefined, departure: undefined } }]);
                }}
                currency={currency}
                room={s.stay.room!.slug}
                today={today}
              />
            </div>
          ),
        };
      case 'who': {
        const r = s.stay.room!;
        const setP = (adults: number, children: number) => void quote({ ...s.stay, adults, children });
        const fits = (a: number, c: number) => a <= r.sleepsAdults && a + c <= r.sleepsAdults + r.sleepsChildren;
        const opt = (label: string, a: number, c: number): Option => ({ label, sub: fits(a, c) ? undefined : 'needs more than one room', go: () => setP(a, c) });
        return {
          title: `${short(s.stay.arrival!)} → ${short(s.stay.departure!)} · who's coming?`,
          lines: `${nightsOf(s.stay.arrival!, s.stay.departure!)} night${nightsOf(s.stay.arrival!, s.stay.departure!) === 1 ? '' : 's'}.`,
          options: [
            opt('Just me', 1, 0),
            opt('Two adults', 2, 0),
            opt('Two adults and a child', 2, 1),
            opt('Two adults and two children', 2, 2),
            { label: 'Someone else', sub: 'Type it, e.g. 3+1', go: () => go({ k: 'who-type', stay: s.stay }) },
          ],
        };
      }
      case 'who-type':
        return {
          title: 'How many? adults+children',
          lines: 'For example 3 or 3+1.',
          prompt: {
            placeholder: '3+1',
            submit: (v) => {
              const m = v.replace(/\s/g, '').match(/^(\d{1,2})(?:\+(\d{1,2}))?$/);
              if (!m || Number(m[1]) < 1 || Number(m[1]) > 12 || Number(m[2] ?? 0) > 8) return setNote('Type the adults, then + and the children: 3+1');
              void quote({ ...s.stay, adults: Number(m[1]), children: Number(m[2] ?? 0) });
            },
          },
        };
      case 'plans': {
        const o = s.stay.offer;
        const cur = avail?.currency ?? currency;
        if (!o || !o.plans.length) {
          const others = (avail?.offers ?? []).filter((x) => x.plans.length && x.roomType.slug !== s.stay.room!.slug);
          return {
            title: 'Not free for those nights',
            lines: o?.unavailableReason ?? 'That room can’t be booked for these dates.',
            options: [
              { label: 'Other dates', go: () => go({ k: 'when', stay: { room: s.stay.room } }) },
              ...others.map((x) => {
                const room = rooms.find((r) => r.slug === x.roomType.slug);
                return {
                  label: `${t(x.roomType.name)} is free`,
                  sub: `from ${money(x.plans.reduce((a, p) => (BigInt(p.totalMinor) < a ? BigInt(p.totalMinor) : a), BigInt(x.plans[0]!.totalMinor)), cur)} for the stay`,
                  go: () => go({ k: 'plans', stay: { ...s.stay, room, offer: x } }),
                };
              }),
            ],
          };
        }
        const n = nightsOf(s.stay.arrival!, s.stay.departure!);
        return {
          title: `${t(o.roomType.name)} · ${short(s.stay.arrival!)} → ${short(s.stay.departure!)}`,
          lines: (
            <>
              {party(s.stay)} · {n} night{n === 1 ? '' : 's'}
              {o.roomsNeeded > 1 && <span className="block text-accent">Your party needs {o.roomsNeeded} of these rooms; prices are for all of them.</span>}
              {o.available > 0 && o.available <= 2 && <span className="block text-accent">Only {o.available} left for these nights.</span>}
            </>
          ),
          options: o.plans.map((p) => ({
            label: `${t(p.name)} · ${money(p.totalMinor, cur)}`,
            sub: `${MEAL[p.mealPlan] ?? ''} · ${money(BigInt(p.totalMinor) / BigInt(Math.max(1, n)), cur)} a night · ${t(p.cancellation) || 'see terms'}`,
            go: () => go({ k: 'guest', stay: { ...s.stay, plan: p } }),
          })),
        };
      }
      case 'guest': {
        const known = identity?.name && identity.phone && identity.email;
        return {
          title: 'Whose name is the booking in?',
          options: [
            ...(known
              ? [{ label: `${identity!.name}`, sub: `${identity!.phone} · ${identity!.email}`, tone: 'accent' as const, go: () => go({ k: 'confirm', stay: { ...s.stay, name: identity!.name!, phone: identity!.phone!, email: identity!.email! } }) }]
              : []),
            { label: known ? 'Someone else' : 'Enter my details', sub: 'Name, phone, email', go: () => go({ k: 'ask', field: 'name', stay: { ...s.stay, name: identity?.name ?? undefined } }) },
          ],
        };
      }
      case 'ask': {
        const f = s.field;
        const next = (stay: Stay) => go(f === 'name' ? { k: 'ask', field: 'phone', stay } : f === 'phone' ? { k: 'ask', field: 'email', stay } : { k: 'confirm', stay });
        return {
          title: f === 'name' ? 'Your full name' : f === 'phone' ? 'Your phone (WhatsApp)' : 'Your email — the confirmation goes here',
          prompt: {
            placeholder: f === 'name' ? 'e.g. Amina Nakato' : f === 'phone' ? '07xx xxx xxx' : 'you@example.com',
            type: f === 'email' ? 'email' : f === 'phone' ? 'tel' : 'text',
            submit: (v) => {
              const x = v.trim();
              if (f === 'name' && x.length < 2) return setNote('Type your full name.');
              if (f === 'phone' && x.replace(/\D/g, '').length < 9) return setNote('Type a phone number we can reach you on.');
              if (f === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x)) return setNote('That email doesn’t look right.');
              next({ ...s.stay, [f]: x });
            },
          },
        };
      }
      case 'confirm': {
        const st = s.stay;
        const cur = avail?.currency ?? currency;
        const total = st.plan!.totalMinor;
        const dep = st.plan!.depositPercent;
        return {
          title: 'Check and book',
          lines: (
            <>
              <span className="block font-semibold text-mist-50">
                {st.offer!.roomsNeeded > 1 ? `${st.offer!.roomsNeeded} × ` : ''}
                {t(st.offer!.roomType.name)} · {t(st.plan!.name)}
              </span>
              <span className="block">
                {short(st.arrival!)} → {short(st.departure!)} · {party(st)}
              </span>
              <span className="block">
                {st.name} · {st.phone}
              </span>
              <span className="mt-1 block text-lg font-semibold text-mist-50">{money(total, cur)}</span>
              <span className="mt-1 block text-[11px] text-mist-50/60">
                Choosing a “Book” option accepts the{' '}
                <a href="/legal/booking-terms" target="_blank" className="underline">
                  booking terms
                </a>{' '}
                and{' '}
                <a href="/legal/privacy" target="_blank" className="underline">
                  privacy notice
                </a>
                . {t(st.plan!.cancellation)}
              </span>
            </>
          ),
          options: [
            { label: 'Book · pay at the hotel', sub: 'Confirmed now; pay on arrival (cash, Mobile Money, card)', tone: 'accent', go: () => book(st, 'premises') },
            ...(dep < 100 ? [{ label: `Book · pay ${dep}% now`, sub: `${money(BigInt(st.plan!.depositMinor), cur)} by Mobile Money or card`, go: () => book(st, 'deposit') }] : []),
            { label: 'Book · pay all now', sub: `${money(total, cur)} by Mobile Money or card`, go: () => book(st, 'full') },
            { label: 'Change the dates', go: () => go({ k: 'when', stay: { room: st.room } }) },
          ],
        };
      }
      case 'booked':
        return {
          title: 'Booked ✓',
          lines: (
            <>
              <span className="block text-2xl font-bold tracking-widest text-mist-50">{s.code}</span>
              <span className="mt-1 block">
                {t(s.stay.offer!.roomType.name)} · {short(s.stay.arrival!)} → {short(s.stay.departure!)}. The confirmation is on its way to {s.stay.email}.
              </span>
            </>
          ),
          options: [
            { label: 'Open my booking', sub: 'Pay, see the details, add requests', tone: 'accent', go: () => void (window.location.href = s.url) },
            { label: 'Ask Sipi about my stay', go: () => onAsk(`I just booked ${s.code}. What should I know before I arrive?`) },
          ],
        };
      case 'find':
        return {
          title: s.step === 'code' ? 'Your booking code' : s.step === 'phone' ? 'The phone you booked with' : 'The 6-digit code we just texted you',
          lines: s.step === 'code' ? 'It starts with RB- and is in your confirmation email.' : undefined,
          prompt: {
            placeholder: s.step === 'code' ? 'RB-7K3QX' : s.step === 'phone' ? '07xx xxx xxx' : '••••••',
            type: s.step === 'phone' ? 'tel' : 'text',
            submit: (v) => {
              const x = v.trim();
              if (s.step === 'code') {
                if (!/^RB-?[A-Z0-9]{4,}$/i.test(x)) return setNote('A booking code looks like RB-7K3QX.');
                return go({ k: 'find', step: 'phone', code: x.toUpperCase().replace(/^RB-?/, 'RB-') });
              }
              if (s.step === 'phone') return void find(s.code!, x);
              if (!/^\d{6}$/.test(x)) return setNote('Type the 6 digits.');
              void find(s.code!, s.phone!, x);
            },
          },
        };
      case 'more':
        return {
          title: 'Food, hikes & transfers',
          lines: 'Sipi answers these in the chat.',
          options: [
            { label: 'The restaurant & menu', go: () => onAsk('What is on the restaurant menu, and when is it open?') },
            { label: 'Sipi Falls & Mount Elgon hikes', go: () => onAsk('Which hikes can I do from the hotel — Sipi Falls and Mount Elgon?') },
            { label: 'A 4x4 transfer to the hotel', go: () => onAsk('I need a transfer to the hotel. How does it work and what does it cost?') },
            { label: 'Getting here', go: () => onAsk('How do I get to Reberon Hotel in Kapchorwa?') },
            { label: 'A request for my stay', sub: 'Late check-out, a guide, a cot…', go: () => onAsk('I would like to make a request for my stay.') },
          ],
        };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, rooms, currency, avail, identity, site, today]);

  function startBooking(room: RoomTypeCardDTO) {
    if (!site.features.bookingEnabled) {
      window.location.href = `/first-stay?room=${room.slug}#waitlist`; // only while bookings are off
      return;
    }
    go({ k: 'when', stay: { room } });
  }

  // Reply: a number picks an option, 0 back, # home; on a prompt screen the words are the answer.
  const send = () => {
    const v = reply.trim();
    if (!v) return;
    if (v === '#' || v === '*247#') return home();
    if (v === '0' && !view.prompt) return back();
    if (view.prompt) {
      if (v === '0') return back();
      return view.prompt.submit(v);
    }
    const n = Number(v);
    const o = view.options?.[n - 1];
    if (!Number.isInteger(n) || !o) return setNote(`Reply 1–${view.options?.length ?? 1}, 0 to go back or # for the start.`);
    setReply('');
    void o.go();
  };

  const trail = stack.slice(1).map((s) => (s.k === 'rooms' ? (s.book ? 'Book' : 'Accommodation') : s.k === 'room' ? t(s.room.name) : s.k === 'when' ? t(s.stay.room!.name) : s.k === 'who' ? `${short(s.stay.arrival!)}` : s.k === 'plans' ? 'Prices' : s.k === 'find' ? 'My booking' : s.k === 'more' ? 'More' : s.k === 'confirm' ? 'Confirm' : null)).filter(Boolean);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* the screen */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
        <div className="mx-auto max-w-xl overflow-hidden rounded-2xl border border-line-strong bg-basalt-950 text-mist-50 shadow-[var(--shadow-lift)]">
          <div className="flex items-center justify-between gap-2 border-b border-mist-50/10 px-4 py-2 font-mono text-[11px] text-mist-50/55">
            <span className="truncate">
              *247#{trail.length ? ` › ${trail.join(' › ')}` : ''}
            </span>
            <span className="flex shrink-0 items-center gap-1">
              {stack.length > 1 && (
                <button type="button" onClick={back} className="rounded px-1.5 py-0.5 hover:bg-mist-50/10" aria-label="Back">
                  <ArrowLeft className="size-3.5" />
                </button>
              )}
              {stack.length > 1 && (
                <button type="button" onClick={home} className="rounded px-1.5 py-0.5 hover:bg-mist-50/10" aria-label="Start">
                  <Home className="size-3.5" />
                </button>
              )}
            </span>
          </div>
          <div key={stack.length + screen.k} className="animate-[rb-rise_.35s_ease-out_both] px-4 py-4">
            <p className="text-[15px] font-semibold leading-snug">{view.title}</p>
            {view.lines && <div className="mt-1.5 text-[13px] leading-relaxed text-mist-50/75">{view.lines}</div>}
            {view.custom && <div className="mt-3">{view.custom}</div>}
            {view.options && (
              <ol className="mt-3 grid gap-1.5">
                {view.options.map((o, i) => (
                  <li key={i}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void o.go()}
                      className={cn(
                        'group flex w-full items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition',
                        o.tone === 'accent' ? 'border-accent/60 bg-accent/12 hover:bg-accent/20' : 'border-mist-50/12 bg-mist-50/[0.04] hover:border-mist-50/30 hover:bg-mist-50/[0.08]',
                      )}
                    >
                      <span className={cn('grid size-6 shrink-0 place-items-center rounded-md font-mono text-[12px] font-bold', o.tone === 'accent' ? 'bg-accent text-accent-fg' : 'bg-mist-50/12')}>{i + 1}</span>
                      <span className="min-w-0">
                        <span className="block text-[13.5px] font-medium">{o.label}</span>
                        {o.sub && <span className="block text-[11.5px] text-mist-50/60">{o.sub}</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            )}
            {(stack.length > 1 || view.prompt) && (
              <p className="mt-3 font-mono text-[11px] text-mist-50/45">{stack.length > 1 ? '0 back · # start' : ''}</p>
            )}
            {busy && (
              <p className="mt-3 flex items-center gap-2 text-[12.5px] text-mist-50/75">
                <LoaderCircle className="size-3.5 animate-spin" /> One moment…
              </p>
            )}
            {note && (
              <p role="alert" className="mt-3 rounded-lg bg-danger/20 px-3 py-2 text-[12.5px] text-mist-50">
                {note}
              </p>
            )}
          </div>
        </div>
        <p className="mx-auto mt-2 max-w-xl text-center text-[11px] text-fg-subtle">
          Dial *247# in the chat any time to come back here. <Phone className="inline size-3" /> {site.contact.phones?.[0] ?? ''}
        </p>
      </div>

      {/* the reply box */}
      <form
        noValidate
        className="border-t border-line p-3"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <div className="mx-auto flex max-w-xl gap-2">
          <input
            ref={inputRef}
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            inputMode={view.prompt ? (view.prompt.type === 'tel' ? 'tel' : view.prompt.type === 'email' ? 'email' : 'text') : 'numeric'}
            type={view.prompt?.type === 'email' ? 'email' : 'text'}
            autoComplete={view.prompt ? (view.prompt.type === 'tel' ? 'tel' : view.prompt.type === 'email' ? 'email' : 'name') : 'off'}
            placeholder={view.prompt ? view.prompt.placeholder : `Reply 1–${view.options?.length ?? 1}`}
            aria-label={view.prompt ? view.title : 'Your choice'}
            className="h-10 min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 font-mono text-sm text-fg outline-none focus:border-accent"
          />
          <button type="submit" disabled={busy || !reply.trim()} className="h-10 rounded-xl bg-accent px-4 text-sm font-semibold text-accent-fg disabled:opacity-40">
            Send
          </button>
        </div>
      </form>
    </div>
  );
}
