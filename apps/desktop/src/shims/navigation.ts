/**
 * next/navigation for the desktop: a small history-API router (from SBB Desktop).
 *
 * House pages call useRouter().push(...), read usePathname()/useSearchParams()/useParams(),
 * and render next/link. Here all of that drives this store, so a page navigates inside the
 * window without a reload, and every subscriber re-renders on change.
 */
import { useMemo, useSyncExternalStore } from 'react';

type Listener = () => void;
const listeners = new Set<Listener>();

const here = () => (typeof window === 'undefined' ? '/' : window.location.pathname + window.location.search + window.location.hash);
let snapshot = here();

function emit(): void {
  snapshot = here();
  for (const l of listeners) l();
}

if (typeof window !== 'undefined') window.addEventListener('popstate', emit);

function subscribe(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useLocationKey(): string {
  return useSyncExternalStore(subscribe, () => snapshot, () => '/');
}

export type NavigateOptions = { replace?: boolean; scroll?: boolean };

/** Hosts hook in here: refuse or rewrite a destination, or open it elsewhere. */
let interceptor: ((url: URL) => string | null) | null = null;
export function setNavigationInterceptor(f: ((url: URL) => string | null) | null): void {
  interceptor = f;
}

export function navigate(href: string, opts: NavigateOptions = {}): void {
  if (typeof window === 'undefined') return;
  const url = new URL(href, window.location.href);
  if (url.origin !== window.location.origin) {
    window.open(url.href, '_blank', 'noopener');
    return;
  }
  const target = interceptor ? interceptor(url) : url.pathname + url.search + url.hash;
  if (target === null) return;
  if (target === here()) return;
  window.history[opts.replace ? 'replaceState' : 'pushState'](null, '', target);
  emit();
  if (opts.scroll !== false) window.dispatchEvent(new Event('rb:navigated'));
}

export type NavRouter = {
  push: (href: string, opts?: NavigateOptions) => void;
  replace: (href: string, opts?: NavigateOptions) => void;
  back: () => void;
  forward: () => void;
  refresh: () => void;
  prefetch: (href: string) => void;
};

const router: NavRouter = {
  push: (href, opts) => navigate(href, opts),
  replace: (href, opts) => navigate(href, { ...opts, replace: true }),
  back: () => window.history.back(),
  forward: () => window.history.forward(),
  // Next re-runs server components. Here the host remounts the page.
  refresh: () => window.dispatchEvent(new Event('rb:refresh')),
  prefetch: () => {},
};

export function useRouter(): NavRouter {
  return router;
}

export function usePathname(): string {
  const key = useLocationKey();
  return useMemo(() => new URL(key, 'http://x').pathname, [key]);
}

export function useSearchParams(): URLSearchParams {
  const key = useLocationKey();
  return useMemo(() => new URL(key, 'http://x').searchParams, [key]);
}

let paramsFor: (pathname: string) => Record<string, string | string[]> = () => ({});
export function setParamsResolver(f: (pathname: string) => Record<string, string | string[]>): void {
  paramsFor = f;
}

export function useParams<T extends Record<string, string | string[]> = Record<string, string>>(): T {
  const path = usePathname();
  return useMemo(() => paramsFor(path) as T, [path]);
}

export function redirect(href: string): never {
  queueMicrotask(() => navigate(href, { replace: true }));
  return undefined as never;
}

export function permanentRedirect(href: string): never {
  return redirect(href);
}

export function notFound(): never {
  throw new Error('This page doesn’t exist.');
}
