'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, CalendarDays, Check, ChevronDown, CircleCheck, Clock, Copy, Download, MessageCircle, Minus, Pencil, Phone, Plus, Search, Share2, Ticket, Trash2, Users, X,
} from 'lucide-react';
import {
  depositDue,
  linesTotal,
  type GuestMenuDTO,
  type GuestMenuTheme,
  type OccasionLine,
  type OccasionMineDTO,
  type OccasionPick,
  type OccasionPublicDTO,
} from '@reberon/contracts';
import { Effects } from './effects';
import { Monogram } from './monogram';
import { dayDate, lineText, ugx } from '@/lib/format';
import { drawTicket } from '@/lib/ticket';

type Errors = Record<string, string>;
interface Form {
  dayId: string;
  partySize: number;
  name: string;
  phone: string;
  email: string;
  note: string;
  picks: Record<string, number>;
}
const keyOf = (l: Pick<OccasionPick, 'kind' | 'id' | 'priceIdx'>) => `${l.kind}:${l.id}:${l.priceIdx}`;
const picksOf = (p: Record<string, number>): OccasionPick[] =>
  Object.entries(p).map(([k, qty]) => {
    const [kind, id, idx] = k.split(':');
    return { kind: kind as OccasionPick['kind'], id: id!, priceIdx: Number(idx), qty };
  });

class Refused extends Error {
  constructor(message: string, readonly fields: Errors) {
    super(message);
  }
}
async function call(action: string, slug: string, body: object = {}): Promise<{ slug: string; mine: OccasionMineDTO }> {
  let res: Response;
  try {
    res = await fetch(`/api/reserve/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ slug, ...body }) });
  } catch {
    throw new Refused('No connection. Nothing is lost: check your internet and try again.', {});
  }
  const d = (await res.json().catch(() => ({}))) as { detail?: string; errors?: { path: string; message: string }[] };
  if (!res.ok) throw new Refused(d.detail ?? 'Something went wrong. Please try again.', Object.fromEntries((d.errors ?? []).map((e) => [e.path.split('.')[0], e.message])));
  return d as unknown as { slug: string; mine: OccasionMineDTO };
}

/** Reserve for a special day (ADR-113): day, guests and picks, then the ticket with its number. */
export function ReserveApp({ occasion: o, menus, theme, initial }: { occasion: OccasionPublicDTO; menus: GuestMenuDTO[]; theme: GuestMenuTheme; initial: OccasionMineDTO | null }) {
  const [mine, setMine] = useState(initial);
  const [editing, setEditing] = useState(false);
  const [justMade, setJustMade] = useState(false);
  const top = () => window.scrollTo({ top: 0 });
  const showForm = !mine || editing;
  return (
    <div className={`shell theme-${theme.key} ${theme.dark ? 'is-dark' : 'is-light'}`}>
      <Effects effect={theme.effect} colors={theme.sparks} on={!editing} />
      <header className="top">
        <div className="top-in">
          <a href="/" className="brand" aria-label="Reberon Hotel menu">
            <Monogram className="mono" />
            <span className="brand-text">
              <span className="brand-name">Reberon Hotel</span>
              <span className="brand-tag">Stay in comfort, leave with memories</span>
            </span>
          </a>
          <a href="/" className="rs-link">Menu</a>
        </div>
      </header>
      {o.preview && <p className="rs-preview">Preview. Guests cannot see this page until you open reservations in the House.</p>}
      <main className="page rs">
        {(!mine || editing) && (
          <section className="rs-hero">
            {o.cover && <img className="rs-cover" src={o.cover.url} alt="" style={{ objectPosition: `${o.cover.focalX * 100}% ${o.cover.focalY * 100}%` }} />}
            {o.config.greeting && !editing && <p className="greeting-text">{o.config.greeting}</p>}
            <h1 className="welcome">{editing ? 'Change your reservation' : o.name}</h1>
            {!editing && o.config.subline && <p className="rs-sub">{o.config.subline}</p>}
            {!editing && o.config.message && <p className="welcome-msg">{o.config.message}</p>}
          </section>
        )}
        {showForm ? (
          o.isOpen || editing || o.preview ? (
            <ReserveForm
              o={o}
              menus={menus}
              mine={editing ? mine : null}
              onDone={(m) => { setMine(m); setJustMade(!editing); setEditing(false); top(); }}
              onBack={editing ? () => { setEditing(false); top(); } : null}
            />
          ) : (
            <p className="rs-closed">{o.closedReason}</p>
          )
        ) : (
          <TicketView o={o} r={mine!} theme={theme} fresh={justMade} onChange={setMine} onEdit={() => { setEditing(true); setJustMade(false); top(); }} onAnother={() => { setMine(null); setJustMade(false); top(); }} />
        )}
        {!mine && <FindMine slug={o.slug} onFound={(m) => { setMine(m); top(); }} />}
        <Contact o={o} />
      </main>
    </div>
  );
}

/* ───────────── The form ───────────── */

function ReserveForm({ o, menus, mine, onDone, onBack }: { o: OccasionPublicDTO; menus: GuestMenuDTO[]; mine: OccasionMineDTO | null; onDone: (m: OccasionMineDTO) => void; onBack: (() => void) | null }) {
  const c = o.config;
  const draftKey = `rb-reserve-${o.slug}`;
  const openDays = c.days.filter((d) => (d.isOpen && !d.isPast) || d.id === mine?.dayId);
  const [f, setF] = useState<Form>(() =>
    mine
      ? { dayId: mine.dayId, partySize: mine.partySize, name: mine.name, phone: mine.phone, email: mine.email ?? '', note: mine.note ?? '', picks: Object.fromEntries(mine.lines.map((l) => [keyOf(l), l.qty])) }
      : { dayId: openDays.length === 1 ? openDays[0]!.id : '', partySize: 2, name: '', phone: '', email: '', note: '', picks: {} },
  );
  const [errors, setErrors] = useState<Errors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const requestId = useRef<string>('');
  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setF((p) => ({ ...p, [k]: v }));
    setErrors((e) => (e[k] ? { ...e, [k]: '' } : e));
  };

  // Everything that can be picked, by key: names and prices for the running total
  const catalog = useMemo(() => {
    const m = new Map<string, Omit<OccasionLine, 'qty'>>();
    for (const x of c.options) m.set(`OPTION:${x.id}:0`, { kind: 'OPTION', id: x.id, priceIdx: 0, name: x.name, detail: null, group: 'Packages', unitMinor: x.priceMinor });
    for (const menu of menus)
      for (const s of menu.sections)
        for (const i of s.items) {
          if (!i.isAvailable) continue;
          const ask = i.prices.every((p) => !p);
          i.prices.forEach((p, idx) => {
            if (!p && !(ask && idx === 0)) return;
            m.set(`MENU:${i.id}:${idx}`, { kind: 'MENU', id: i.id, priceIdx: idx, name: i.name, detail: [i.size, s.priceLabels[idx]].filter(Boolean).join(' · ') || null, group: s.title, unitMinor: p });
          });
        }
    // What is already reserved keeps its own name and price, even if the menu has changed since
    for (const l of mine?.lines ?? []) m.set(keyOf(l), l);
    return m;
  }, [c.options, menus, mine]);

  // A half-filled form survives a refresh or a lost connection
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!mine) {
      try {
        const d = JSON.parse(localStorage.getItem(draftKey) ?? 'null') as (Form & { requestId?: string }) | null;
        if (d) {
          requestId.current = d.requestId ?? '';
          setF((p) => ({ ...p, ...d, dayId: openDays.some((x) => x.id === d.dayId) ? d.dayId : p.dayId, picks: Object.fromEntries(Object.entries(d.picks ?? {}).filter(([k, q]) => catalog.has(k) && q > 0)) }));
        }
      } catch {
        /* a fresh start */
      }
    }
    requestId.current ||= uuid();
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!ready || mine) return;
    try {
      localStorage.setItem(draftKey, JSON.stringify({ ...f, requestId: requestId.current }));
    } catch {
      /* private mode */
    }
  }, [f, ready, mine, draftKey]);

  const lines = useMemo(() => picksOf(f.picks).flatMap((p) => (catalog.has(keyOf(p)) ? [{ ...catalog.get(keyOf(p))!, qty: p.qty }] : [])), [f.picks, catalog]);
  const total = linesTotal(lines);
  const deposit = depositDue(c.deposit, total, f.partySize);
  const pick = (k: string, qty: number) => {
    const next = { ...f.picks };
    if (qty > 0) next[k] = Math.min(500, qty);
    else delete next[k];
    set('picks', next);
  };
  const day = c.days.find((d) => d.id === f.dayId);
  const maxParty = Math.max(c.maxParty, mine?.partySize ?? 0);

  const submit = async () => {
    const e: Errors = {};
    if (!f.dayId) e.dayId = 'Choose a day';
    if (f.name.trim().length < 2) e.name = 'Enter your name';
    if (f.phone.replace(/\D/g, '').length < 9) e.phone = 'Enter a phone number we can reach you on';
    if (f.email && !/^\S+@\S+\.\S+$/.test(f.email.trim())) e.email = 'Check the email address';
    setErrors(e);
    setProblem(null);
    if (Object.keys(e).length) return focusFirst(e);
    setBusy(true);
    try {
      const { picks: _p, ...rest } = f;
      const body = { ...rest, email: f.email.trim(), picks: picksOf(f.picks).filter((p) => catalog.has(keyOf(p))) };
      const r = await call(mine ? 'change' : 'reserve', o.slug, mine ? body : { ...body, requestId: requestId.current });
      try {
        localStorage.removeItem(draftKey);
      } catch {
        /* fine */
      }
      onDone(r.mine);
    } catch (x) {
      const err = x as Refused;
      setProblem(err.message);
      setErrors(err.fields ?? {});
      if (err.fields && Object.keys(err.fields).length) focusFirst(err.fields);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="rs-form" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
      {onBack && (
        <button type="button" className="rs-link" onClick={onBack}>
          <ArrowLeft className="ic-s" /> Back without changes
        </button>
      )}

      <fieldset id="rs-dayId" tabIndex={-1}>
        <legend>Which day?</legend>
        <div className="rs-days">
          {openDays.map((d) => {
            const full = d.left === 0 && d.id !== mine?.dayId;
            return (
              <button type="button" key={d.id} className={`rs-day ${f.dayId === d.id ? 'on' : ''}`} aria-pressed={f.dayId === d.id} disabled={full} onClick={() => set('dayId', d.id)}>
                <strong>{d.label}</strong>
                <span>{dayDate(d.date)}</span>
                {d.time && <span>{d.time}</span>}
                {d.note && <span className="rs-small">{d.note}</span>}
                {full ? <em>Fully reserved</em> : d.left !== null && d.left <= 30 && <em>{d.left} places left</em>}
              </button>
            );
          })}
        </div>
        {errors.dayId && <p className="rs-err">{errors.dayId}</p>}
      </fieldset>

      <fieldset id="rs-partySize" tabIndex={-1}>
        <legend>How many of you are coming?</legend>
        <div className="rs-party">
          <Stepper value={f.partySize} min={1} max={maxParty} onChange={(n) => set('partySize', n)} label="guests" big />
          <span>Children too. Up to {maxParty} per reservation.</span>
        </div>
        {errors.partySize && <p className="rs-err">{errors.partySize}</p>}
      </fieldset>

      {c.options.length > 0 && (
        <fieldset>
          <legend>Packages for the day</legend>
          <ul className="rs-options">
            {c.options.map((x) => {
              const k = `OPTION:${x.id}:0`;
              const q = f.picks[k] ?? 0;
              return (
                <li key={x.id} className={q ? 'on' : ''}>
                  <div>
                    <strong>{x.name}</strong>
                    {x.description && <span>{x.description}</span>}
                    <b>UGX {ugx(x.priceMinor)}{x.per === 'PERSON' ? ' per person' : ''}</b>
                  </div>
                  {q ? <Stepper value={q} min={0} max={500} onChange={(n) => pick(k, n)} label={x.name} /> : <button type="button" className="rs-add" onClick={() => pick(k, x.per === 'PERSON' ? f.partySize : 1)}><Plus className="ic-s" /> Add</button>}
                </li>
              );
            })}
          </ul>
        </fieldset>
      )}

      {c.useMenu && menus.length > 0 && <MenuPicker menus={menus} picks={f.picks} onPick={pick} optional={c.options.length > 0} />}

      {lines.length > 0 && (
        <fieldset>
          <legend>What you have picked</legend>
          <ul className="rs-lines">
            {lines.map((l) => (
              <li key={keyOf(l)}>
                <span>{lineText(l)}</span>
                <Stepper value={l.qty} min={0} max={500} onChange={(n) => pick(keyOf(l), n)} label={l.name} />
                <b>{l.unitMinor ? ugx(BigInt(l.unitMinor) * BigInt(l.qty)) : 'On the day'}</b>
              </li>
            ))}
          </ul>
        </fieldset>
      )}

      <fieldset>
        <legend>Your details</legend>
        <Field id="name" label="Name" error={errors.name}><input id="rs-name" autoComplete="name" value={f.name} onChange={(e) => set('name', e.target.value)} aria-invalid={!!errors.name} /></Field>
        <Field id="phone" label="Phone" error={errors.phone} hint={mine ? 'To change this number, call the hotel.' : 'You will need it with your reservation number to come back from another phone.'}>
          <input id="rs-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="07…" value={f.phone} disabled={!!mine} onChange={(e) => set('phone', e.target.value)} aria-invalid={!!errors.phone} />
        </Field>
        <Field id="email" label="Email (optional)" error={errors.email} hint="We send your number and ticket link here."><input id="rs-email" type="email" autoComplete="email" value={f.email} onChange={(e) => set('email', e.target.value)} aria-invalid={!!errors.email} /></Field>
        <Field id="note" label="Anything we should know? (optional)" error={errors.note} hint="Allergies, a birthday, seats near the screen."><textarea id="rs-note" rows={3} maxLength={500} value={f.note} onChange={(e) => set('note', e.target.value)} /></Field>
      </fieldset>

      {c.terms && <p className="rs-terms">{c.terms}</p>}
      {problem && <p className="rs-problem" role="alert">{problem}</p>}

      <div className="rs-bar">
        <div>
          <span>{day ? `${day.label} · ` : ''}{f.partySize} guest{f.partySize === 1 ? '' : 's'}</span>
          <strong>{total > 0n ? `UGX ${ugx(total)}` : 'Nothing picked yet'}</strong>
          {deposit > 0n && <span>To confirm: UGX {ugx(deposit)}</span>}
        </div>
        <button type="submit" className="rs-go" disabled={busy || (o.preview && !mine)}>{busy ? 'Sending…' : mine ? 'Save changes' : 'Reserve'}</button>
      </div>
    </form>
  );
}

const uuid = () =>
  crypto.randomUUID?.() ?? '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (ch) => (Number(ch) ^ (crypto.getRandomValues(new Uint8Array(1))[0]! & (15 >> (Number(ch) / 4)))).toString(16));

function focusFirst(e: Errors) {
  const first = ['dayId', 'partySize', 'name', 'phone', 'email', 'note'].find((k) => e[k]);
  const el = first && document.getElementById(`rs-${first}`);
  if (el) {
    el.scrollIntoView({ block: 'center' });
    el.focus({ preventScroll: true });
  }
}

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="rs-field">
      <label htmlFor={`rs-${id}`}>{label}</label>
      {children}
      {error ? <p className="rs-err">{error}</p> : hint ? <p className="rs-hint">{hint}</p> : null}
    </div>
  );
}

function Stepper({ value, min, max, onChange, label, big }: { value: number; min: number; max: number; onChange: (n: number) => void; label: string; big?: boolean }) {
  return (
    <span className={`stepper ${big ? 'rs-big' : ''}`}>
      <button type="button" onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min} aria-label={`One less: ${label}`}>{min === 0 && value === 1 ? <Trash2 className="ic-s" /> : <Minus className="ic-s" />}</button>
      <span aria-live="polite">{value}</span>
      <button type="button" onClick={() => onChange(Math.min(max, value + 1))} disabled={value >= max} aria-label={`One more: ${label}`}><Plus className="ic-s" /></button>
    </span>
  );
}

/** The everyday menu, section by section, with a search. */
function MenuPicker({ menus, picks, onPick, optional }: { menus: GuestMenuDTO[]; picks: Record<string, number>; onPick: (k: string, qty: number) => void; optional: boolean }) {
  const [slug, setSlug] = useState(menus[0]!.slug);
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  const words = norm(q).split(/\s+/).filter(Boolean);
  const menu = menus.find((m) => m.slug === slug) ?? menus[0]!;
  const sections = words.length
    ? menus.flatMap((m) => m.sections).map((s) => ({ ...s, items: s.items.filter((i) => words.every((w) => norm(`${i.name} ${i.size ?? ''} ${s.title}`).includes(w))) })).filter((s) => s.items.length).slice(0, 12)
    : menu.sections.filter((s) => s.items.length);
  return (
    <fieldset>
      <legend>{optional ? 'Add from our menu' : 'Pick from our menu'}</legend>
      <p className="rs-hint">Optional. You can also choose when you arrive, or come back and add later.</p>
      <div className="rs-search">
        <Search className="ic-s" aria-hidden />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search dishes and drinks" aria-label="Search the menu" onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} />
        {q && <button type="button" onClick={() => setQ('')} aria-label="Clear the search"><X className="ic-s" /></button>}
      </div>
      {!words.length && menus.length > 1 && (
        <div className="rs-menus">
          {menus.map((m) => (
            <button type="button" key={m.id} className={m.slug === slug ? 'on' : ''} aria-pressed={m.slug === slug} onClick={() => { setSlug(m.slug); setOpen(null); }}>{m.name}</button>
          ))}
        </div>
      )}
      {words.length > 0 && !sections.length && <p className="rs-hint">Nothing called “{q}”. Try another word.</p>}
      {sections.map((s) => {
        const shown = words.length > 0 || open === s.id;
        const n = s.items.reduce((t, i) => t + i.prices.reduce<number>((a, _, idx) => a + (picks[`MENU:${i.id}:${idx}`] ?? 0), 0), 0);
        return (
          <div key={s.id} className="rs-sec">
            <button type="button" className="rs-sec-head" aria-expanded={shown} onClick={() => setOpen(open === s.id ? null : s.id)}>
              <span>{s.title}</span>
              {n > 0 && <em>{n} picked</em>}
              <ChevronDown className="ic-s" style={{ transform: shown ? 'rotate(180deg)' : undefined }} aria-hidden />
            </button>
            {shown && (
              <ul>
                {s.items.map((i) => {
                  const ask = i.prices.every((p) => !p);
                  return (
                    <li key={i.id}>
                      <div>
                        <strong>{i.name}{i.size ? ` ${i.size}` : ''}</strong>
                        {i.description && <span>{i.description}</span>}
                        {!i.isAvailable && <em>Sold out today</em>}
                      </div>
                      {i.isAvailable &&
                        i.prices.map((p, idx) => {
                          if (!p && !(ask && idx === 0)) return null;
                          const k = `MENU:${i.id}:${idx}`;
                          const qty = picks[k] ?? 0;
                          return (
                            <div key={idx} className="rs-price">
                              <span>{s.priceLabels[idx] ? `${s.priceLabels[idx]} ` : ''}{p ? ugx(p) : 'Price on the day'}</span>
                              {qty ? <Stepper value={qty} min={0} max={500} onChange={(v) => onPick(k, v)} label={i.name} /> : <button type="button" className="rs-add" onClick={() => onPick(k, 1)} aria-label={`Add ${i.name}${s.priceLabels[idx] ? `, ${s.priceLabels[idx]}` : ''}`}><Plus className="ic-s" /></button>}
                            </div>
                          );
                        })}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </fieldset>
  );
}

/* ───────────── The ticket ───────────── */

const HEAD: Record<OccasionMineDTO['status'], string> = {
  PENDING: 'Reserved. Pay to confirm',
  CONFIRMED: 'Your place is confirmed',
  ARRIVED: 'Welcome! You have arrived',
  CANCELLED: 'This reservation is cancelled',
  NO_SHOW: 'This day has passed',
};

function TicketView({ o, r, theme, fresh, onChange, onEdit, onAnother }: { o: OccasionPublicDTO; r: OccasionMineDTO; theme: GuestMenuTheme; fresh: boolean; onChange: (m: OccasionMineDTO) => void; onEdit: () => void; onAnother: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [picture, setPicture] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const day = o.config.days.find((d) => d.id === r.dayId);
  const total = BigInt(r.totalMinor);
  const paid = BigInt(r.paidMinor);
  const balance = total > paid ? total - paid : 0n;
  const deposit = BigInt(r.depositMinor);
  const due = deposit > paid ? deposit - paid : 0n;
  const live = r.status === 'PENDING' || r.status === 'CONFIRMED';

  // Payments and arrivals show up by themselves while the ticket is open
  const refresh = useCallback(() => {
    if (document.visibilityState === 'visible') void call('open', o.slug).then((x) => x.slug === o.slug && onChange(x.mine)).catch(() => undefined);
  }, [o.slug, onChange]);
  useEffect(() => {
    const t = setInterval(refresh, 30_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [refresh]);
  useEffect(() => () => void (picture && URL.revokeObjectURL(picture)), [picture]);

  const run = async (what: string, f: () => Promise<void>) => {
    setBusy(what);
    setProblem(null);
    try {
      await f();
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setProblem((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const file = async () => new File([await drawTicket(o, r, theme)], `Reberon ticket ${r.number}.png`, { type: 'image/png' });
  const download = () =>
    run('download', async () => {
      const f = await file();
      const url = URL.createObjectURL(f);
      setPicture(url);
      const a = document.createElement('a');
      a.href = url;
      a.download = f.name;
      a.click();
    });
  const share = () =>
    run('share', async () => {
      const f = await file();
      if (navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f], title: r.number });
      else window.open(`https://wa.me/?text=${encodeURIComponent(`${o.name}: reservation ${r.number}, ${day ? `${day.label}, ${dayDate(day.date)}` : ''}, ${r.partySize} guests.`)}`, '_blank', 'noopener');
    });

  return (
    <>
      <section className={`rs-ticket st-${r.status.toLowerCase()}`} aria-live="polite">
        <p className="rs-state">{r.status === 'PENDING' ? <Clock className="ic" /> : r.status === 'CANCELLED' || r.status === 'NO_SHOW' ? <X className="ic" /> : <CircleCheck className="ic" />}{HEAD[r.status]}</p>
        <h1>{o.name}</h1>
        <p className="rs-k">Reservation number</p>
        <p className="rs-number">{r.number}</p>
        <CopyButton text={r.number} label="Copy number" />
        <div className="rs-facts">
          <span><CalendarDays className="ic-s" />{day ? [day.label, dayDate(day.date), day.time].filter(Boolean).join(' · ') : ''}</span>
          <span><Users className="ic-s" />{r.partySize} guest{r.partySize === 1 ? '' : 's'} · {r.name}</span>
        </div>
        {r.lines.length > 0 && (
          <ul className="rs-tlines">
            {r.lines.map((l) => (
              <li key={keyOf(l)}><b>{l.qty} ×</b><span>{lineText(l)}</span><i>{l.unitMinor ? ugx(BigInt(l.unitMinor) * BigInt(l.qty)) : 'On the day'}</i></li>
            ))}
          </ul>
        )}
        {(total > 0n || paid > 0n) && (
          <dl className="rs-sums">
            <div><dt>Total</dt><dd>UGX {ugx(total)}</dd></div>
            <div><dt>Paid</dt><dd>UGX {ugx(paid)}</dd></div>
            <div><dt>{paid > total ? 'Paid over' : 'To pay'}</dt><dd>UGX {ugx(paid > total ? paid - total : balance)}</dd></div>
          </dl>
        )}
        {r.status !== 'CANCELLED' && <p className="rs-hint">Show this ticket, or read out the number, when you arrive.</p>}
      </section>

      {fresh && r.status !== 'CANCELLED' && <p className="rs-note"><Check className="ic-s" /> Save your ticket now. It has the number you need at the door{o.config.payTo.length ? ' and when you pay' : ''}.</p>}
      {problem && <p className="rs-problem" role="alert">{problem}</p>}

      {r.status !== 'CANCELLED' && (
        <div className="rs-actions">
          <button className="rs-go" onClick={() => void download()} disabled={!!busy}><Download className="ic-s" /> {busy === 'download' ? 'Making it…' : 'Download ticket'}</button>
          <button className="rs-btn" onClick={() => void share()} disabled={!!busy}><Share2 className="ic-s" /> Share</button>
        </div>
      )}
      {picture && (
        <figure className="rs-picture">
          <img src={picture} alt={`Ticket ${r.number}`} />
          <figcaption>Not in your downloads? Press and hold the picture to save it.</figcaption>
        </figure>
      )}

      {live && (balance > 0n || due > 0n || r.payments.some((p) => p.status === 'CLAIMED')) && <Pay o={o} r={r} due={due} balance={balance} onChange={onChange} />}

      <div className="rs-more">
        {r.canEdit && <button className="rs-btn" onClick={onEdit}><Pencil className="ic-s" /> Change my reservation</button>}
        {r.canEdit && !sure && <button className="rs-btn quiet" onClick={() => setSure(true)}>Cancel it</button>}
        {sure && (
          <div className="rs-sure">
            <p>Cancel {r.number}?{paid > 0n ? ' Call us about the money you have paid.' : ''}</p>
            <button className="rs-btn" disabled={!!busy} onClick={() => void run('cancel', async () => { onChange((await call('cancel', o.slug)).mine); setSure(false); })}>Yes, cancel it</button>
            <button className="rs-btn quiet" onClick={() => setSure(false)}>Keep it</button>
          </div>
        )}
        {o.isOpen && <button className="rs-btn quiet" onClick={() => void run('another', async () => { await fetch('/api/reserve/forget', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ slug: o.slug }) }); onAnother(); })}><Ticket className="ic-s" /> Make another reservation</button>}
      </div>
    </>
  );
}

function Pay({ o, r, due, balance, onChange }: { o: OccasionPublicDTO; r: OccasionMineDTO; due: bigint; balance: bigint; onChange: (m: OccasionMineDTO) => void }) {
  const [told, setTold] = useState(false);
  const [amount, setAmount] = useState('');
  const [ref, setRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const waiting = r.payments.filter((p) => p.status === 'CLAIMED');
  const refused = r.payments.filter((p) => p.status === 'REJECTED');
  const send = async () => {
    const minor = amount.replace(/\D/g, '');
    if (!minor || minor === '0') return setProblem('Enter the amount you sent');
    if (ref.trim().length < 4) return setProblem('Enter the transaction ID from the message you received');
    setBusy(true);
    setProblem(null);
    try {
      onChange((await call('claim', o.slug, { amountMinor: minor, reference: ref })).mine);
      setTold(false);
      setAmount('');
      setRef('');
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="rs-pay">
      <h2>{o.config.payTo.length ? 'Pay by mobile money' : 'Payment'}</h2>
      {due > 0n ? <p>Pay <strong>UGX {ugx(due)}</strong> to confirm your place{balance > due ? `, or all of it: UGX ${ugx(balance)}` : ''}.</p> : balance > 0n ? <p>You can pay <strong>UGX {ugx(balance)}</strong> now, or at the hotel.</p> : null}
      {o.config.payTo.length > 0 ? (
        <>
          <ol>
            <li>
              Send the money to:
              {o.config.payTo.map((p) => (
                <div key={p.network + p.number} className="rs-payto">
                  <span><b>{p.number}</b>{p.network}{p.name ? ` · ${p.name}` : ''}</span>
                  <CopyButton text={p.number.replace(/\s+/g, '')} label="Copy" />
                </div>
              ))}
            </li>
            <li>
              Type this as the reference or reason:
              <div className="rs-payto"><span><b>{r.number}</b></span><CopyButton text={r.number} label="Copy" /></div>
            </li>
            <li>We confirm it here when the money arrives.</li>
          </ol>
          {o.config.payNote && <p className="rs-hint">{o.config.payNote}</p>}
          {waiting.map((p) => <p key={p.id} className="rs-note"><Clock className="ic-s" /> We are checking UGX {ugx(p.amountMinor)} ({p.reference}).</p>)}
          {refused.map((p) => <p key={p.id} className="rs-problem">We could not find UGX {ugx(p.amountMinor)} ({p.reference}). Check the transaction ID, or call us.</p>)}
          {told ? (
            <div className="rs-claim">
              <Field id="amount" label="Amount you sent (UGX)"><input id="rs-amount" inputMode="numeric" value={amount} onChange={(e) => { const d = e.target.value.replace(/\D/g, '').slice(0, 11); setAmount(d ? ugx(d) : ''); }} /></Field>
              <Field id="ref" label="Transaction ID" hint="It is in the message from your network."><input id="rs-ref" autoCapitalize="characters" value={ref} onChange={(e) => setRef(e.target.value)} maxLength={40} /></Field>
              {problem && <p className="rs-problem" role="alert">{problem}</p>}
              <button className="rs-go" disabled={busy} onClick={() => void send()}>{busy ? 'Sending…' : 'Send'}</button>
            </div>
          ) : (
            <button className="rs-btn" onClick={() => setTold(true)}><Check className="ic-s" /> I have paid</button>
          )}
        </>
      ) : (
        <p className="rs-hint">Pay at the hotel, or call us to arrange it. Give your number, {r.number}.</p>
      )}
    </section>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="rs-copy"
      onClick={() =>
        void navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1600);
        })
      }
    >
      {done ? <Check className="ic-s" /> : <Copy className="ic-s" />} {done ? 'Copied' : label}
    </button>
  );
}

function FindMine({ slug, onFound }: { slug: string; onFound: (m: OccasionMineDTO) => void }) {
  const [open, setOpen] = useState(false);
  const [number, setNumber] = useState('');
  const [phone, setPhone] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const r = await call('find', slug, { number, phone });
      if (r.slug !== slug) window.location.href = `/reserve/${r.slug}`;
      else onFound(r.mine);
    } catch (e) {
      setProblem((e as Error).message === 'Some fields need attention.' ? 'Enter your number and your phone.' : (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!open)
    return (
      <button className="rs-btn rs-find-open" onClick={() => setOpen(true)}>
        <Ticket className="ic-s" /> I already have a reservation
      </button>
    );
  return (
    <form className="rs-pay" onSubmit={(e) => { e.preventDefault(); void go(); }}>
      <h2>Find my reservation</h2>
      <Field id="fnumber" label="Reservation number"><input id="rs-fnumber" value={number} onChange={(e) => setNumber(e.target.value)} placeholder="NY-12345" autoCapitalize="characters" /></Field>
      <Field id="fphone" label="Phone you reserved with"><input id="rs-fphone" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="07…" /></Field>
      {problem && <p className="rs-problem" role="alert">{problem}</p>}
      <button className="rs-go" disabled={busy}>{busy ? 'Looking…' : 'Open it'}</button>
    </form>
  );
}

function Contact({ o }: { o: OccasionPublicDTO }) {
  const { phone, whatsapp } = o.config;
  if (!phone && !whatsapp) return null;
  return (
    <div className="contact rs-contact">
      {phone && <a href={`tel:${phone.replace(/\s+/g, '')}`} className="contact-btn"><Phone className="ic-s" aria-hidden /> Call us</a>}
      {whatsapp && <a href={`https://wa.me/${whatsapp.replace(/[^\d]/g, '')}`} className="contact-btn" target="_blank" rel="noreferrer"><MessageCircle className="ic-s" aria-hidden /> WhatsApp</a>}
    </div>
  );
}
