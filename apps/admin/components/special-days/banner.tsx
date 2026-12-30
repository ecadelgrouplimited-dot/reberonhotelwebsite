'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { X } from 'lucide-react';
import {
  GUEST_MENU_THEME_PRESETS, OCCASION_BANNER_PLACES, OCCASION_BANNER_PLACE_LABELS,
  type OccasionAdminDTO, type OccasionBanner, type OccasionBannerState,
} from '@reberon/contracts';
import { ApiError, patch, thumb } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Section } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { SelectInput, Switch, TextArea, TextInput } from '@/components/ui/field';
import { ImageField } from '@/components/guest-menu/menu-editor';
import { ThemePicker } from './theme-picker';

const STATE: Record<OccasionBannerState, { dot: string; text: string }> = {
  OFF: { dot: 'bg-line-strong', text: 'Not on the website' },
  LIVE: { dot: 'bg-success', text: 'On the website now' },
  SCHEDULED: { dot: 'bg-warning', text: 'Switched on, waiting for its start time' },
  BEHIND: { dot: 'bg-warning', text: 'Switched on, but another special day that ends sooner is showing' },
  ENDED: { dot: 'bg-line-strong', text: 'Finished: its time or its last day has passed' },
};

/** Website pages by name; a page brings the ones under it. The gallery is not made of sections, so it is not in the list the site gives. */
const NAMES: Record<string, string> = { '/': 'Home', '/accommodation': 'Accommodation and rooms', '/kapchorwa': 'Kapchorwa and places', '/facilities': 'Facilities', '/rising': 'Building progress' };
const pageName = (p: string) => NAMES[p] ?? p.slice(1).replace(/-/g, ' ').replace(/^./, (x) => x.toUpperCase());

/** The day's banner on reberonhotel.com (ADR-114): on or off, look, words, pages and places. */
export function BannerTab({ data, onSaved }: { data: OccasionAdminDTO; onSaved: () => void }) {
  const [saved, setSaved] = useState<OccasionBanner>(data.config.banner);
  const [b, setB] = useState(saved);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [some, setSome] = useState(saved.pages.length > 0);
  const dirty = JSON.stringify(b) !== JSON.stringify(saved);
  const set = <K extends keyof OccasionBanner>(k: K, v: OccasionBanner[K]) => setB((p) => ({ ...p, [k]: v }));
  const err = (k: string) => errors[`config.banner.${k}`];

  const site = useQuery({
    queryKey: ['website-paths'],
    queryFn: async () => {
      const r = await fetch('/v1/public/pages');
      if (!r.ok) throw new Error('Could not load the website’s pages');
      return ((await r.json()) as { path: string }[]).map((p) => p.path);
    },
    staleTime: 60_000,
  });
  const pages = [...new Set(['/', ...(site.data ?? []).filter((p) => /^\/[a-z0-9-]+$/.test(p)), '/gallery', ...b.pages])].sort((x, y) => (x === '/' ? -1 : y === '/' ? 1 : pageName(x).localeCompare(pageName(y))));

  const save = async (next: OccasionBanner) => {
    if (some && !next.pages.length) return void toast.error('Choose at least one page, or show it on every page');
    setBusy(true);
    setErrors({});
    try {
      const o = await patch<OccasionAdminDTO>(`/occasions/${data.id}`, { name: data.name, slug: data.slug, isOpen: data.isOpen, config: { ...data.config, banner: next } });
      toast.success(next.isOn === saved.isOn ? 'Saved' : next.isOn ? (o.bannerState === 'LIVE' ? 'The banner is on the website' : STATE[o.bannerState].text) : 'The banner is off the website');
      setSaved(o.config.banner);
      setB(o.config.banner);
      onSaved();
    } catch (e) {
      const a = e as ApiError;
      setErrors(a.fieldErrors?.() ?? {});
      toast.error(a.errors?.length ? a.errors.slice(0, 3).map((x) => x.message).join('. ') : a.message);
    } finally {
      setBusy(false);
    }
  };

  const flip = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const state = STATE[data.bannerState];
  const closed = b.buttonTo === 'RESERVE' && !data.isOpen;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 pb-40">
      <div className="card flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <p className="flex items-center gap-2 text-[13.5px] font-semibold"><i className={cn('size-2.5 rounded-full', state.dot)} aria-hidden />{state.text}</p>
        <Button variant={saved.isOn ? 'secondary' : 'primary'} loading={busy} onClick={() => void save({ ...b, isOn: !saved.isOn })}>{saved.isOn ? 'Take off the website' : 'Show on the website'}</Button>
      </div>

      <Preview b={b} o={data} />

      <Section title="Where on the page" description="Choose one or more">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {OCCASION_BANNER_PLACES.map((p) => (
            <label key={p} className={cn('flex cursor-pointer items-start gap-3 rounded-xl border p-3', b.places.includes(p) ? 'border-accent' : 'border-line')}>
              <input type="checkbox" className="mt-0.5 size-4 accent-[var(--accent)]" checked={b.places.includes(p)} onChange={() => set('places', flip(b.places, p))} />
              <span><span className="block text-[13px] font-semibold">{OCCASION_BANNER_PLACE_LABELS[p].name}</span><span className="hint block">{OCCASION_BANNER_PLACE_LABELS[p].hint}</span></span>
            </label>
          ))}
        </div>
        {err('places') && <p className="mt-2 text-[12.5px] text-danger">{err('places')}</p>}
        <div className="mt-4 max-w-md"><Switch checked={b.canClose} onChange={(v) => set('canClose', v)} label="Visitors can close the strip" hint="It stays closed for them until you change the banner." /></div>
      </Section>

      <Section title="Pages" description="Booking, payment, guest stay, review and legal pages never show it">
        <SelectInput label="Show it on" wrapClassName="max-w-xs" value={some ? 'SOME' : 'ALL'} onChange={(e) => { setSome(e.target.value === 'SOME'); set('pages', e.target.value === 'SOME' ? (saved.pages.length ? saved.pages : ['/']) : []); }}>
          <option value="ALL">Every page</option><option value="SOME">Pages I choose</option>
        </SelectInput>
        {some && (
          <div className="mt-3 grid gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
            {pages.map((p) => (
              <label key={p} className="flex cursor-pointer items-center gap-2.5 py-1 text-[13px]">
                <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={b.pages.includes(p)} onChange={() => set('pages', flip(b.pages, p))} />{pageName(p)}
              </label>
            ))}
            {site.isError && <p className="text-[12.5px] text-danger">{(site.error as Error).message}</p>}
          </div>
        )}
      </Section>

      <Section title="Theme" description="Colours and effects of the banner">
        <Switch checked={b.theme === null} onChange={(v) => set('theme', v ? null : data.config.theme)} label={`Same as the special day (${GUEST_MENU_THEME_PRESETS[data.config.theme].name})`} />
        {b.theme && <div className="mt-4"><ThemePicker value={b.theme} onChange={(k) => set('theme', k)} /></div>}
        <div className="mt-4"><Switch checked={b.effects} onChange={(v) => set('effects', v)} label="Moving effects" hint="Fireworks, snow, hearts: whatever the theme brings. Hidden for visitors who turn motion off." /></div>
      </Section>

      <Section title="Words and photo">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextInput label="Title" value={b.title ?? ''} maxLength={80} error={err('title')} onChange={(e) => set('title', e.target.value || null)} placeholder={data.config.greeting ?? data.name} hint="Empty: the day’s greeting." />
          <TextArea label="Text" rows={2} value={b.text ?? ''} maxLength={240} onChange={(e) => set('text', e.target.value || null)} placeholder={data.config.subline ?? ''} />
          <SelectInput label="Button leads to" value={b.buttonTo} onChange={(e) => set('buttonTo', e.target.value as OccasionBanner['buttonTo'])}>
            <option value="RESERVE">Reservations for this day</option><option value="MENU">The guest menu</option><option value="LINK">Another link</option><option value="NONE">No button</option>
          </SelectInput>
          {b.buttonTo !== 'NONE' && <TextInput label="Words on the button" value={b.buttonLabel ?? ''} maxLength={40} onChange={(e) => set('buttonLabel', e.target.value || null)} placeholder={BUTTON[b.buttonTo]} />}
          {b.buttonTo === 'LINK' && <TextInput label="Link" value={b.buttonUrl ?? ''} error={err('buttonUrl')} onChange={(e) => set('buttonUrl', e.target.value || null)} placeholder="/events or https://…" />}
        </div>
        {closed && <p className="mt-3 text-[13px] text-fg-muted">Reservations are closed, so visitors see no button until you press Open reservations.</p>}
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Switch checked={b.showDays} onChange={(v) => set('showDays', v)} label="Show the days and times" />
          <Switch checked={b.showPhoto} onChange={(v) => set('showPhoto', v)} label="Show a photo" />
        </div>
        {b.showPhoto && <div className="mt-4"><ImageField label={data.config.coverId ? 'Photo (empty: the day’s photo)' : 'Photo'} id={b.imageId} url={data.cover?.url ?? null} onChange={(id) => set('imageId', id)} /></div>}
      </Section>

      <Section title="When" description="Kampala time">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextInput label="Show from" type="datetime-local" value={b.startsAt ?? ''} onChange={(e) => set('startsAt', e.target.value || null)} hint="Empty: as soon as it is switched on." />
          <TextInput label="Take off at" type="datetime-local" value={b.endsAt ?? ''} error={err('endsAt')} onChange={(e) => set('endsAt', e.target.value || null)} hint="Empty: by itself, the morning after the last day." />
        </div>
      </Section>

      {dirty && (
        <div className="pointer-events-none fixed inset-x-0 bottom-20 z-40 flex justify-center p-3">
          <div className="pointer-events-auto flex items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-2.5 shadow-lg">
            <span className="text-[13px] text-fg-muted">Unsaved changes</span>
            <Button variant="ghost" onClick={() => { setB(saved); setSome(saved.pages.length > 0); setErrors({}); }}>Undo</Button>
            <Button variant="primary" loading={busy} onClick={() => void save(b)}>Save</Button>
          </div>
        </div>
      )}
    </div>
  );
}

const BUTTON: Record<OccasionBanner['buttonTo'], string> = { RESERVE: 'Reserve your place', MENU: 'See the menu', LINK: 'Find out more', NONE: '' };

const dayDate = (ymd: string) => (ymd ? new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${ymd}T12:00:00Z`)) : '');

/** What visitors will see, before it is saved. The website adds the movement. */
function Preview({ b, o }: { b: OccasionBanner; o: OccasionAdminDTO }) {
  const { colors: c, dark } = GUEST_MENU_THEME_PRESETS[b.theme ?? o.config.theme];
  const title = b.title ?? o.config.greeting ?? o.name;
  const text = b.text ?? o.config.subline;
  const label = b.buttonTo === 'NONE' || (b.buttonTo === 'RESERVE' && !o.isOpen) ? null : (b.buttonLabel ?? BUTTON[b.buttonTo]);
  const photo = !b.showPhoto ? null : b.imageId ? thumb(b.imageId, 640) : (o.cover?.url ?? null);
  const paint = { background: `linear-gradient(115deg, ${c.bg}, ${c.bg2})`, color: c.ink };
  const button = label && <span className="shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold" style={{ background: c.accent, color: dark ? c.bg : '#fff' }}>{label}</span>;
  return (
    <Section title="Preview">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
        {b.places.includes('TOP') && (
          <div className="flex h-11 items-center justify-center gap-3 rounded-lg px-3 text-[13px]" style={paint}>
            <span className="min-w-0 truncate"><strong style={{ color: c.accent }}>{title}</strong>{text && <span className="hidden sm:inline"> · {text}</span>}</span>{button}{b.canClose && <X className="size-4 shrink-0 opacity-70" />}
          </div>
        )}
        {b.places.some((p) => p !== 'TOP') && (
          <div className={cn('grid overflow-hidden rounded-2xl', photo && 'sm:grid-cols-[1.15fr_1fr]')} style={paint}>
            <div className={cn('p-6', !photo && 'text-center')}>
              <p className="font-serif text-2xl" style={{ color: c.accent }}>{title}</p>
              {text && <p className="mt-2 text-[14px]">{text}</p>}
              {b.showDays && (
                <div className={cn('mt-4 flex flex-wrap gap-2', !photo && 'justify-center')}>
                  {o.config.days.map((d) => <span key={d.id} className="rounded-xl border px-3 py-1.5 text-left text-[12.5px]" style={{ borderColor: c.line }}><b className="block">{d.label}</b><span style={{ color: c.muted }}>{dayDate(d.date)}{d.time ? ` · ${d.time}` : ''}</span></span>)}
                </div>
              )}
              {button && <div className="mt-5">{button}</div>}
            </div>
            {photo && <img src={photo} alt="" className="h-full max-h-64 min-h-40 w-full object-cover" />}
          </div>
        )}
        {!b.places.length && <p className="text-[13px] text-fg-muted">Choose where it shows below.</p>}
      </div>
    </Section>
  );
}
