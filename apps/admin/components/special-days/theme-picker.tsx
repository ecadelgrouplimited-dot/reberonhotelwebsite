'use client';
import { Check } from 'lucide-react';
import { GUEST_MENU_THEME_PRESETS, GUEST_MENU_THEMES, type GuestMenuThemeKey } from '@reberon/contracts';
import { cn } from '@/lib/cn';

export function ThemePicker({ value, onChange }: { value: GuestMenuThemeKey; onChange: (k: GuestMenuThemeKey) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {GUEST_MENU_THEMES.map((k) => {
        const t = GUEST_MENU_THEME_PRESETS[k];
        const on = value === k;
        return (
          <button key={k} type="button" aria-pressed={on} onClick={() => onChange(k)} className={cn('overflow-hidden rounded-xl border-2 text-left', on ? 'border-accent' : 'border-line hover:border-line-strong')}>
            <span className="flex h-14 items-center gap-1.5 px-3" style={{ background: `linear-gradient(120deg, ${t.colors.bg}, ${t.colors.bg2})` }}>
              {[t.colors.accent, t.colors.band, t.colors.ink].map((x, i) => <i key={i} className="size-4 rounded-full" style={{ background: x }} />)}
            </span>
            <span className="flex items-center justify-between px-3 py-2 text-[13px] font-semibold">{t.name}{on && <Check className="size-4 text-accent" />}</span>
          </button>
        );
      })}
    </div>
  );
}
