/**
 * Every House screen in apps/admin/app, found at build time and loaded on first visit:
 * a new House page is a new desktop page with no desktop change.
 *
 * Next 16 pages read `params` with `use(params)`, so each gets a Promise — the same Promise
 * object for the same path (a new one each render would suspend forever).
 */
import { Component, lazy, Suspense, useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import { setParamsResolver } from './shims/navigation';

type PageProps = { params: Promise<Record<string, string | string[] | undefined>>; searchParams: Promise<Record<string, string>> };
type Loader = () => Promise<{ default: ComponentType<PageProps> }>;

// One glob, split by route group: "(house)" in a glob pattern would be read as glob syntax.
const ALL = import.meta.glob('../../admin/app/**/page.tsx') as Record<string, Loader>;
const pick = (group: string) => Object.fromEntries(Object.entries(ALL).filter(([f]) => f.includes(`/app/${group}/`)));
const PAGES = pick('(house)');
const AUTH_PAGES = pick('(auth)');

export type Area = 'house' | 'auth';
type Route = { path: string; segments: string[]; load: Loader; area: Area; rank: number };

function build(pages: Record<string, Loader>, area: Area): Route[] {
  return Object.entries(pages).map(([file, load]) => {
    const rel = file.split('/app/')[1]!.replace(/\/?page\.tsx$/, '');
    const segments = rel.split('/').filter((s) => s && !/^\(.*\)$/.test(s));
    const rank = segments.reduce((n, s) => n + (s.startsWith('[[...') ? 100 : s.startsWith('[...') ? 50 : s.startsWith('[') ? 1 : 0), 0);
    return { path: '/' + segments.join('/'), segments, load, area, rank };
  });
}

// Static routes win over dynamic ones, and plain [id] over catch-alls.
const ROUTES: Route[] = [...build(AUTH_PAGES, 'auth'), ...build(PAGES, 'house')].sort((a, b) => a.rank - b.rank || b.segments.length - a.segments.length);

export function match(pathname: string): { route: Route; params: Record<string, string | string[] | undefined> } | null {
  const parts = pathname.replace(/\/+$/, '').split('/').filter(Boolean);
  for (const route of ROUTES) {
    const params: Record<string, string | string[] | undefined> = {};
    let ok = true;
    let i = 0;
    for (; i < route.segments.length; i++) {
      const seg = route.segments[i]!;
      const optCatch = /^\[\[\.\.\.(.+)\]\]$/.exec(seg);
      const catchAll = /^\[\.\.\.(.+)\]$/.exec(seg);
      if (optCatch || catchAll) {
        const rest = parts.slice(i).map(decodeURIComponent);
        if (catchAll && !rest.length) ok = false;
        params[(optCatch ?? catchAll)![1]!] = rest.length ? rest : undefined;
        i = parts.length;
        break;
      }
      if (i >= parts.length) {
        ok = false;
        break;
      }
      const dyn = /^\[(.+)\]$/.exec(seg);
      if (dyn) params[dyn[1]!] = decodeURIComponent(parts[i]!);
      else if (seg !== parts[i]) {
        ok = false;
        break;
      }
    }
    if (ok && i === parts.length) return { route, params };
  }
  return null;
}

setParamsResolver((pathname) => {
  const p = match(pathname)?.params ?? {};
  return Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)) as Record<string, string | string[]>;
});

const lazyCache = new Map<string, ComponentType<PageProps>>();
function pageFor(route: Route) {
  let c = lazyCache.get(route.path);
  if (!c) {
    c = lazy(route.load);
    lazyCache.set(route.path, c);
  }
  return c;
}

const promiseCache = new Map<string, Promise<never>>();
function stable<T>(key: string, value: T): Promise<T> {
  let p = promiseCache.get(key) as Promise<T> | undefined;
  if (!p) {
    p = Promise.resolve(value);
    // Resolved promises carry their value for React's use() without a suspend.
    Object.assign(p, { status: 'fulfilled', value });
    if (promiseCache.size > 200) promiseCache.clear();
    promiseCache.set(key, p as Promise<never>);
  }
  return p;
}

class Boundary extends Component<{ children: ReactNode; resetKey: string }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }
  render() {
    if (!this.state.error) return this.props.children;
    const chunk = /dynamically imported module|Importing a module script failed|Failed to fetch/i.test(this.state.error.message);
    return (
      <div className="mx-auto max-w-lg p-10 text-center">
        <p className="text-lg font-semibold">This screen couldn’t open</p>
        <p className="mt-2 text-sm text-fg-muted">{chunk ? 'Part of the app didn’t load. Reload the window.' : this.state.error.message}</p>
        <button className="mt-5 rounded-md border border-line px-3 py-1.5 text-sm" onClick={() => location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}

export function Page({ pathname, search }: { pathname: string; search: string }) {
  const [gen, setGen] = useState(0);
  useEffect(() => {
    const bump = () => setGen((g) => g + 1);
    window.addEventListener('rb:refresh', bump);
    return () => window.removeEventListener('rb:refresh', bump);
  }, []);
  const hit = useMemo(() => match(pathname), [pathname]);
  if (!hit) return <NotFound pathname={pathname} />;
  const P = pageFor(hit.route);
  const params = stable(`p:${pathname}`, hit.params);
  const searchParams = stable(`s:${search}`, Object.fromEntries(new URLSearchParams(search)));
  return (
    <Boundary resetKey={pathname}>
      <Suspense fallback={<div className="p-8 text-sm text-fg-subtle">Opening…</div>}>
        <P key={`${hit.route.path}:${gen}`} params={params} searchParams={searchParams} />
      </Suspense>
    </Boundary>
  );
}

function NotFound({ pathname }: { pathname: string }) {
  return (
    <div className="mx-auto max-w-lg p-10 text-center">
      <p className="text-lg font-semibold">Nothing here</p>
      <p className="mt-2 text-sm text-fg-muted">{pathname} isn’t a screen in The House.</p>
      <a href="/" className="mt-5 inline-block rounded-md border border-line px-3 py-1.5 text-sm">
        Go to Today
      </a>
    </div>
  );
}

export const areaOf = (pathname: string): Area | 'desktop' | null => (pathname === '/desktop' ? 'desktop' : (match(pathname)?.route.area ?? null));
