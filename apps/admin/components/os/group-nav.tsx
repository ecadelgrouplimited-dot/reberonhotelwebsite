'use client';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, useMemo } from 'react';
import { cn } from '@/lib/cn';
import { useMe } from '@/lib/providers';
import { useTillMode } from '@/lib/till-mode';
import { ALL_APPS, appsFor, type HouseApp } from './apps';

/**
 * A slim strip above the page that lists the other apps in the same launcher group — Inventory,
 * Units, Stock IQ… or Staff, Rosters, Payroll… — so related screens are one tap apart without going
 * back to Home. It only reads the route and the launcher's own grouping: it adds no state, takes no
 * keyboard shortcuts, and is hidden on Home, on the POS screen itself, in till mode, when printing, and when a group has
 * nothing else the person may open.
 */

const split = (href: string) => {
  const [path, query = ''] = href.split('?');
  return { path: path!, params: new URLSearchParams(query) };
};

/** The app this screen belongs to: the longest matching path, preferring an exact `?tab=` match. */
function currentApp(pathname: string, search: URLSearchParams): HouseApp | null {
  let best: { app: HouseApp; score: number } | null = null;
  for (const app of ALL_APPS) {
    const { path, params } = split(app.href);
    const exact = pathname === path;
    if (!exact && !(path !== '/' && pathname.startsWith(`${path}/`))) continue;
    let score = path.length * 10 + (exact ? 5 : 0);
    if (params.size) {
      const all = [...params].every(([k, v]) => search.get(k) === v);
      if (!all) continue;
      score += 3;
    }
    if (!best || score > best.score) best = { app, score };
  }
  return best?.app ?? null;
}

function Strip() {
  const pathname = usePathname();
  const search = useSearchParams();
  const me = useMe();
  const till = useTillMode();
  // The till screen is crowded already and mostly runs on dedicated machines: no strip on /pos itself.
  const here = useMemo(() => (pathname === '/' || pathname === '/pos' ? null : currentApp(pathname, new URLSearchParams(search.toString()))), [pathname, search]);
  const siblings = useMemo(() => (here ? appsFor(me.permissions).filter((a) => a.groupId === here.groupId) : []), [here, me.permissions]);
  if (till || !here || siblings.length < 2) return null;
  return (
    <nav aria-label={`${here.group} apps`} data-group-nav className="no-print -mt-1 mb-3 flex items-center gap-2 print:hidden">
      <span className="hidden shrink-0 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-fg-subtle sm:block">{here.group}</span>
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {siblings.map((a) => {
          const active = a.href === here.href;
          const Icon = a.icon;
          return (
            <Link
              key={a.href}
              href={a.href}
              prefetch={false}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] font-medium transition',
                active ? 'border-fg bg-fg text-bg' : 'border-line bg-surface text-fg-muted hover:border-line-strong hover:text-fg',
              )}
            >
              <Icon className="size-3.5" aria-hidden />
              {a.name}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

export function GroupNav() {
  return (
    <Suspense fallback={null}>
      <Strip />
    </Suspense>
  );
}
