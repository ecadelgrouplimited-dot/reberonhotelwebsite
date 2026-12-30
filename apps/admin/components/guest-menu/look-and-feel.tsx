'use client';
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CalendarHeart, Check, ExternalLink, Sparkles, Wand2 } from 'lucide-react';
import {
  GUEST_MENU_BASE_THEMES,
  GUEST_MENU_OCCASIONS,
  GUEST_MENU_THEME_PRESETS,
  GUEST_MENU_THEMES,
  resolveGuestMenuTheme,
  type GuestMenuAdminDTO,
  type GuestMenuSettings,
  type GuestMenuTheme,
  type GuestMenuThemeKey,
} from '@reberon/contracts';
import { ApiError, patch } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Switch, TextArea, TextInput } from '@/components/ui/field';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message);

/** Guest Menu → Look & feel: the theme and the words around the menu (ADR-106). */
export function LookAndFeel({ data }: { data: GuestMenuAdminDTO }) {
  const qc = useQueryClient();
  const [s, setS] = useState<GuestMenuSettings>(data.settings);
  useEffect(() => setS(data.settings), [data.settings]);
  const dirty = JSON.stringify(s) !== JSON.stringify(data.settings);
  const set = <K extends keyof GuestMenuSettings>(k: K, v: GuestMenuSettings[K]) => setS((p) => ({ ...p, [k]: v }));
  const save = useMutation({
    mutationFn: () => patch<GuestMenuSettings>('/guest-menu/settings', s),
    onSuccess: () => { toast.success('Saved — guests see it within a few minutes'); void qc.invalidateQueries({ queryKey: ['guest-menu'] }); },
    onError: (e) => toast.error(errText(e)),
  });
  const now = useMemo(() => resolveGuestMenuTheme(s), [s]);
  const preview = (k: GuestMenuThemeKey) => `${data.menuUrl}?theme=${k}`;

  return (
    <div className="grid gap-4 pb-40">
      {/* Showing now */}
      <div className="card overflow-hidden">
        <div className="relative flex flex-col gap-4 p-5 sm:flex-row sm:items-center" style={{ background: `radial-gradient(120% 120% at 100% 0%, ${now.theme.colors.bg2}, ${now.theme.colors.bg})`, color: now.theme.colors.ink }}>
          <span className="absolute inset-y-0 left-0 w-2.5" style={{ background: now.theme.colors.band }} />
          <div className="min-w-0 flex-1 pl-2">
            <div className="text-[11px] font-semibold uppercase tracking-[0.14em]" style={{ color: now.theme.colors.accent }}>Guests see now</div>
            <div className="mt-1 text-2xl font-bold">{now.theme.name}</div>
            {now.greeting && <div className="mt-0.5 text-[15px]" style={{ color: now.theme.colors.accent }}>{now.greeting}</div>}
            <div className="mt-1 text-[13px]" style={{ color: now.theme.colors.muted }}>
              {s.themeMode === 'FIXED' ? 'Fixed until you change it.' : now.theme.window ? `Automatic · ${now.theme.window}` : 'Automatic · the everyday look, until the next occasion.'}
            </div>
          </div>
          <a href={data.menuUrl} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-1.5 self-start rounded-lg px-3 text-[13px] font-semibold sm:self-center" style={{ background: now.theme.colors.accent, color: now.theme.colors.bg }}>
            Open the menu <ExternalLink className="size-3.5" />
          </a>
        </div>
      </div>

      {/* Mode */}
      <div className="card p-4">
        <div className="grid gap-2 sm:grid-cols-2">
          {([
            ['AUTO', 'Automatic', 'The everyday look, dressed up by itself for Christmas, New Year and the other occasions you switch on.', <Wand2 key="a" className="size-4" />],
            ['FIXED', 'One look', 'Always the theme you pick — say, for a launch or an event — until you switch back.', <Check key="f" className="size-4" />],
          ] as const).map(([v, t, h, icon]) => (
            <button key={v} onClick={() => set('themeMode', v)} className={cn('flex gap-3 rounded-xl border-2 p-3 text-left transition', s.themeMode === v ? 'border-accent bg-accent/5' : 'border-line hover:border-line-strong')}>
              <span className={cn('mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg', s.themeMode === v ? 'bg-accent text-accent-fg' : 'bg-surface-2 text-fg-muted')}>{icon}</span>
              <span><span className="block text-[14px] font-semibold">{t}</span><span className="mt-0.5 block text-[12.5px] text-fg-muted">{h}</span></span>
            </button>
          ))}
        </div>
      </div>

      {/* Themes */}
      <div className="card p-4">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="text-[14px] font-semibold">{s.themeMode === 'AUTO' ? 'Everyday look' : 'The look'}</h3>
          <span className="text-[12px] text-fg-muted">Preview opens the live menu in that theme</span>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {(s.themeMode === 'AUTO' ? GUEST_MENU_BASE_THEMES : GUEST_MENU_THEMES).map((k) => {
            const t = GUEST_MENU_THEME_PRESETS[k];
            const on = s.themeMode === 'AUTO' ? s.baseTheme === k : s.fixedTheme === k;
            return <ThemeCard key={k} t={t} on={on} onPick={() => set(s.themeMode === 'AUTO' ? 'baseTheme' : 'fixedTheme', k)} href={preview(k)} />;
          })}
        </div>
      </div>

      {/* Occasions */}
      {s.themeMode === 'AUTO' && (
        <div className="card p-4">
          <div className="flex items-center gap-2">
            <CalendarHeart className="size-4 text-accent" />
            <h3 className="text-[14px] font-semibold">Occasions</h3>
          </div>
          <p className="mt-0.5 text-[12.5px] text-fg-muted">On these dates the menu changes by itself, with its own colours, greeting and effects, then goes back to the everyday look.</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {GUEST_MENU_OCCASIONS.map((k) => {
              const t = GUEST_MENU_THEME_PRESETS[k];
              const on = s.occasions[k] !== false;
              return (
                <div key={k} className={cn('overflow-hidden rounded-xl border transition', on ? 'border-line-strong' : 'border-line opacity-60')}>
                  <Swatch t={t} />
                  <div className="p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[13px] font-semibold">{t.name}</div>
                        <div className="text-[11.5px] text-fg-muted">{t.window}</div>
                      </div>
                      <button role="switch" aria-checked={on} aria-label={`${t.name} on or off`} onClick={() => set('occasions', { ...s.occasions, [k]: !on })} className={cn('relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors', on ? 'bg-moss-700' : 'bg-line-strong')}>
                        <span className={cn('inline-block size-4 rounded-full bg-white shadow transition-transform', on ? 'translate-x-[18px]' : 'translate-x-0.5')} />
                      </button>
                    </div>
                    <a href={preview(k)} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-[12px] font-semibold text-accent hover:underline">Preview <ExternalLink className="size-3" /></a>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card grid content-start gap-3.5 p-4">
          <h3 className="text-[14px] font-semibold">Welcome</h3>
          <TextInput label="Title" value={s.welcomeTitle} onChange={(e) => set('welcomeTitle', e.target.value)} />
          <TextArea label="Message" rows={3} value={s.welcomeMessage} onChange={(e) => set('welcomeMessage', e.target.value)} />
          <TextInput label="Own greeting" value={s.greetingOverride ?? ''} onChange={(e) => set('greetingOverride', e.target.value || null)} placeholder={now.theme.greeting?.replace('{year}', String(new Date().getFullYear() + 1)) ?? 'e.g. Happy Eid Mubarak'} hint="Replaces the theme’s greeting. Leave empty for the theme’s own." />
          <Switch checked={s.effects} onChange={(v) => set('effects', v)} label={<span className="inline-flex items-center gap-1.5"><Sparkles className="size-3.5" />Moving effects</span>} hint="Snow, fireworks, embers… Phones set to reduce motion never see them." />
          <Switch checked={s.picksEnabled} onChange={(v) => set('picksEnabled', v)} label="“My picks” list" hint="Guests can note what they want and show the list to the waiter." />
        </div>

        <div className="card grid content-start gap-3.5 p-4">
          <h3 className="text-[14px] font-semibold">Announcement</h3>
          <TextArea label="Message" rows={2} value={s.announcement ?? ''} onChange={(e) => set('announcement', e.target.value || null)} placeholder="Live band tonight from 8 pm · Nyama choma Sunday" />
          <TextInput label="Show until" type="date" value={s.announcementUntil ?? ''} onChange={(e) => set('announcementUntil', e.target.value || null)} hint="It disappears by itself after this day. Leave empty to keep it up." />
          <h3 className="mt-2 text-[14px] font-semibold">Guest information</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <TextInput label="Wi-Fi name" value={s.wifiName ?? ''} onChange={(e) => set('wifiName', e.target.value || null)} />
            <TextInput label="Wi-Fi password" value={s.wifiPassword ?? ''} onChange={(e) => set('wifiPassword', e.target.value || null)} />
            <TextInput label="Phone" value={s.phone ?? ''} onChange={(e) => set('phone', e.target.value || null)} placeholder="+256 …" />
            <TextInput label="WhatsApp" value={s.whatsapp ?? ''} onChange={(e) => set('whatsapp', e.target.value || null)} placeholder="+256 …" />
          </div>
        </div>

        <div className="card grid content-start gap-3.5 p-4 lg:col-span-2">
          <h3 className="text-[14px] font-semibold">Small print</h3>
          <div className="grid gap-3 md:grid-cols-3">
            <TextInput label="Prices" value={s.priceNote} onChange={(e) => set('priceNote', e.target.value)} />
            <TextInput label="Allergies" value={s.allergyNote} onChange={(e) => set('allergyNote', e.target.value)} />
            <TextInput label="Footer" value={s.footerLine} onChange={(e) => set('footerLine', e.target.value)} />
          </div>
        </div>
      </div>

      {/* Save bar */}
      <div className={cn('fixed inset-x-0 bottom-20 z-40 flex justify-center p-3 transition', dirty ? 'translate-y-0' : 'pointer-events-none translate-y-full opacity-0')}>
        <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-2.5 shadow-xl">
          <span className="text-[13px] text-fg-muted">Unsaved changes</span>
          <Button size="sm" variant="ghost" onClick={() => setS(data.settings)}>Undo</Button>
          <Button size="sm" variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Save</Button>
        </div>
      </div>
    </div>
  );
}

function Swatch({ t }: { t: GuestMenuTheme }) {
  const c = t.colors;
  return (
    <div className="relative h-24 overflow-hidden" style={{ background: `radial-gradient(130% 100% at 100% 0%, ${c.bg2}, ${c.bg})` }}>
      <span className="absolute inset-y-0 left-0 w-3" style={{ background: c.band }} />
      {t.sparks.slice(0, 3).map((col, i) => (
        <span key={i} className="absolute size-1.5 rounded-full" style={{ background: col, left: `${30 + i * 22}%`, top: `${18 + ((i * 37) % 50)}%`, boxShadow: `0 0 8px ${col}` }} />
      ))}
      <div className="absolute bottom-2.5 left-6 right-3">
        <div className="h-2 w-16 rounded" style={{ background: c.accent }} />
        <div className="mt-1.5 flex items-center justify-between">
          <div className="h-1.5 w-20 rounded" style={{ background: c.ink, opacity: 0.85 }} />
          <div className="h-1.5 w-8 rounded" style={{ background: c.accent }} />
        </div>
        <div className="mt-1 flex items-center justify-between">
          <div className="h-1.5 w-14 rounded" style={{ background: c.ink, opacity: 0.6 }} />
          <div className="h-1.5 w-8 rounded" style={{ background: c.accent, opacity: 0.8 }} />
        </div>
      </div>
    </div>
  );
}

function ThemeCard({ t, on, onPick, href }: { t: GuestMenuTheme; on: boolean; onPick: () => void; href: string }) {
  return (
    <div className={cn('overflow-hidden rounded-xl border-2 transition', on ? 'border-accent shadow-md' : 'border-line hover:border-line-strong')}>
      <button onClick={onPick} className="block w-full text-left">
        <Swatch t={t} />
        <div className="p-3 pb-1">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[13.5px] font-semibold">{t.name}</div>
            {on && <span className="grid size-5 place-items-center rounded-full bg-accent text-accent-fg"><Check className="size-3" /></span>}
          </div>
          <div className="mt-0.5 text-[12px] text-fg-muted">{t.blurb}</div>
        </div>
      </button>
      <a href={href} target="_blank" rel="noreferrer" className="mx-3 mb-3 mt-1 inline-flex items-center gap-1 text-[12px] font-semibold text-accent hover:underline">Preview <ExternalLink className="size-3" /></a>
    </div>
  );
}
