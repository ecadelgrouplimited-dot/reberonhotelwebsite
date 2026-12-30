import type { Metadata, Viewport } from 'next';
import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { GUEST_MENU_THEME_PRESETS } from '@reberon/contracts';
import { guestIp, openReservation, readMenu, readOccasion, reservationCookie } from '@/lib/api';
import { ReserveApp } from '@/components/reserve-app';
import './reserve.css';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const occasion = cache(readOccasion);
const load = async ({ params, searchParams }: Props) => {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  return { slug, o: await occasion(slug, typeof sp.preview === 'string' ? sp.preview : null) };
};

export async function generateViewport(p: Props): Promise<Viewport> {
  const { o } = await load(p);
  return { themeColor: o && o !== 'gone' ? GUEST_MENU_THEME_PRESETS[o.config.theme].colors.bg : '#3a0c12', width: 'device-width', initialScale: 1, viewportFit: 'cover' };
}

export async function generateMetadata(p: Props): Promise<Metadata> {
  const { o } = await load(p);
  if (!o || o === 'gone') return { title: 'Reservations' };
  const description = o.config.subline ?? 'Reserve your place and choose what you would like.';
  return {
    title: o.name,
    description,
    robots: o.preview ? { index: false } : undefined,
    openGraph: { type: 'website', siteName: 'Reberon Hotel', title: o.name, description, images: o.cover ? [o.cover.url] : undefined },
  };
}

export default async function Page(p: Props) {
  const { slug, o } = await load(p);
  if (o === 'gone') notFound();
  if (!o) {
    return (
      <main className="down">
        <h1>One moment, please</h1>
        <p>We could not load the reservations page. Refresh to try again.</p>
      </main>
    );
  }
  const token = (await cookies()).get(reservationCookie(slug))?.value;
  const [menu, mine] = await Promise.all([o.config.useMenu ? readMenu() : null, token ? openReservation(token, guestIp(await headers())) : null]);
  const theme = GUEST_MENU_THEME_PRESETS[o.config.theme];
  const c = theme.colors;
  const vars = `:root{--bg:${c.bg};--bg2:${c.bg2};--ink:${c.ink};--muted:${c.muted};--accent:${c.accent};--band:${c.band};--band-ink:${c.bandInk};--line:${c.line};color-scheme:${theme.dark ? 'dark' : 'light'}}`;
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: vars }} />
      <ReserveApp occasion={o} menus={menu?.menus ?? []} theme={theme} initial={mine?.slug === slug ? mine.mine : null} />
    </>
  );
}
