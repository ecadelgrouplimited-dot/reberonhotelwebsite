import { NextResponse, type NextRequest } from 'next/server';

/**
 * Redirects managed in the House (and created automatically when a published
 * page changes its address). Cached briefly in memory per instance.
 */
let cache: { at: number; map: Map<string, { to: string; code: number }> } | null = null;

async function redirects() {
  if (cache && Date.now() - cache.at < 60_000) return cache.map;
  try {
    const res = await fetch(`${process.env.API_URL ?? 'http://localhost:4000'}/v1/public/redirects`, { cache: 'no-store' });
    const list = (await res.json()) as { fromPath: string; toPath: string; statusCode: number }[];
    cache = { at: Date.now(), map: new Map(list.map((r) => [r.fromPath.replace(/\/$/, '') || '/', { to: r.toPath, code: r.statusCode }])) };
  } catch {
    cache = { at: Date.now(), map: cache?.map ?? new Map() };
  }
  return cache.map;
}

/** Addresses that moved for good (ADR-075: "Rooms" became "Accommodation"). */
const MOVED: [from: string, to: string][] = [['/rooms', '/accommodation']];

/** One address per page: www.reberonhotel.com and http:// both move to https://reberonhotel.com for good. */
const CANONICAL = (() => {
  try {
    return process.env.SITE_ENV === 'production' && process.env.NEXT_PUBLIC_WEB_URL ? new URL(process.env.NEXT_PUBLIC_WEB_URL) : null;
  } catch {
    return null;
  }
})();

export async function proxy(req: NextRequest) {
  if (CANONICAL) {
    const host = (req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? '').toLowerCase().split(':')[0];
    if (host === `www.${CANONICAL.hostname}`) return NextResponse.redirect(`${CANONICAL.origin}${req.nextUrl.pathname}${req.nextUrl.search}`, 301);
  }
  const path = req.nextUrl.pathname.replace(/\/$/, '') || '/';
  for (const [from, to] of MOVED) {
    if (path === from || path.startsWith(`${from}/`)) {
      const url = req.nextUrl.clone();
      url.pathname = to + path.slice(from.length);
      return NextResponse.redirect(url, 301);
    }
  }
  const hit = (await redirects()).get(path);
  if (hit) return NextResponse.redirect(new URL(hit.to, req.url), hit.code);
  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next|api|icon|favicon|manifest|robots|sitemap|llms|og|.*\\.(?:svg|png|jpg|webp|ico|txt|xml)$).*)'],
};
