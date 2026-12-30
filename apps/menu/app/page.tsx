import type { Metadata, Viewport } from 'next';
import { GUEST_MENU_THEMES, resolveGuestMenuTheme, type GuestMenuThemeKey } from '@reberon/contracts';
import { currentOccasion, readMenu } from '@/lib/api';
import { MenuApp } from '@/components/menu-app';

// Prices, sold-out items and the day's theme are always current.
export const dynamic = 'force-dynamic';

type SP = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

async function look(searchParams: SP) {
  const sp = await searchParams;
  const data = await readMenu();
  // ?theme= lets the House preview a look before it is switched on
  const preview = one(sp.theme);
  const settings = data?.settings;
  const resolved = settings
    ? resolveGuestMenuTheme(
        preview && (GUEST_MENU_THEMES as readonly string[]).includes(preview) ? { ...settings, themeMode: 'FIXED', fixedTheme: preview as GuestMenuThemeKey, greetingOverride: null } : settings,
      )
    : null;
  return { sp, data, resolved };
}

export async function generateViewport({ searchParams }: { searchParams: SP }): Promise<Viewport> {
  const { resolved } = await look(searchParams);
  return { themeColor: resolved?.theme.colors.bg ?? '#3a0c12', width: 'device-width', initialScale: 1, viewportFit: 'cover' };
}

export async function generateMetadata({ searchParams }: { searchParams: SP }): Promise<Metadata> {
  const { sp } = await look(searchParams);
  const at = one(sp.at);
  return { title: at ? `Menu · ${at}` : 'Menu' };
}

export default async function Page({ searchParams }: { searchParams: SP }) {
  const [{ sp, data, resolved }, occasion] = await Promise.all([look(searchParams), currentOccasion()]);
  if (!data || !resolved) {
    return (
      <main className="down">
        <h1>Our menu is taking a short break</h1>
        <p>Please ask your server for a printed menu. Thank you!</p>
      </main>
    );
  }
  const c = resolved.theme.colors;
  const vars = `:root{--bg:${c.bg};--bg2:${c.bg2};--ink:${c.ink};--muted:${c.muted};--accent:${c.accent};--band:${c.band};--band-ink:${c.bandInk};--line:${c.line};color-scheme:${resolved.theme.dark ? 'dark' : 'light'}}`;
  const at = one(sp.at);
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: vars }} />
      <MenuApp
        data={data}
        theme={resolved.theme}
        greeting={resolved.greeting}
        subline={resolved.subline}
        initialMenu={one(sp.m)}
        at={at ? at.slice(0, 60) : null}
        fromQr={!!at}
        reserve={occasion ? { slug: occasion.slug, name: occasion.name, line: occasion.config.subline } : null}
      />
    </>
  );
}
