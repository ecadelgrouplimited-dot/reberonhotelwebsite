import type { MetadataRoute } from 'next';
import { api } from '@/lib/api';
import { WEB_URL, abs } from '@/lib/seo';

export const revalidate = 60;

const big = (u: string) => abs(u.replace(/\/\d+\.webp$/, '/1280.webp'));

/**
 * Every public address with its real last-change time, the photos on it (image search), and a
 * priority that puts the home page, the places to stay and the "where is it" pages first.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [pages, rooms, facilities, destinations, gallery] = await Promise.all([
    api.pageIndex().catch(() => []),
    api.roomTypes().catch(() => []),
    api.facilities().catch(() => []),
    api.destinations().catch(() => []),
    api.gallery().catch(() => null),
  ]);
  const images = new Map<string, string[]>();
  for (const r of rooms) if (r.hero) images.set(`/accommodation/${r.slug}`, [big(r.hero.url)]);
  for (const f of facilities) if (f.media?.length) images.set(`/facilities/${f.slug}`, f.media.slice(0, 4).map((m) => big(m.url)));
  for (const d of destinations) if (d.hero) images.set(`/kapchorwa/${d.slug}`, [big(d.hero.url)]);

  if (gallery?.items.length) images.set('/gallery', gallery.items.slice(0, 100).map((i) => big(i.media.url)));

  const TOP = new Set(['/accommodation', '/hotel-in-kapchorwa', '/hotels-in-eastern-uganda', '/where-to-stay-near-sipi-falls', '/mount-elgon-accommodation', '/book']);
  const seen = new Set<string>();
  const entries: MetadataRoute.Sitemap = [];
  const add = (path: string, updatedAt: string | Date, priority: number, changeFrequency: 'daily' | 'weekly' | 'monthly') => {
    const url = `${WEB_URL}${path === '/' ? '' : path}`;
    if (seen.has(url)) return;
    seen.add(url);
    entries.push({ url, lastModified: updatedAt, changeFrequency, priority, ...(images.has(path) ? { images: images.get(path) } : {}) });
  };

  const home = pages.find((p) => p.path === '/');
  add('/', home?.updatedAt ?? new Date(), 1, 'daily');
  for (const p of pages) {
    const depth = p.path.split('/').filter(Boolean).length;
    const priority = TOP.has(p.path) ? 0.9 : depth === 1 ? 0.8 : p.path.startsWith('/rising') || p.path.startsWith('/careers') ? 0.5 : 0.7;
    add(p.path, p.updatedAt, priority, p.path.startsWith('/rising') ? 'monthly' : p.path.startsWith('/events') ? 'daily' : 'weekly');
  }
  add('/book', new Date(), 0.9, 'daily');
  add('/concierge', new Date(), 0.6, 'weekly');
  if (gallery?.items.length) add('/gallery', gallery.updatedAt ?? new Date(), 0.7, 'weekly');
  return entries;
}
