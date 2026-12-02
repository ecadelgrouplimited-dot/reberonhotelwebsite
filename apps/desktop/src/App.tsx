/**
 * The House in a window: the House's own providers, its `(auth)` and `(house)` layouts and
 * pages, under the desktop title bar. Sessions live in Rust; this only routes.
 */
import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { listen } from '@tauri-apps/api/event';
import { Providers } from '@/lib/providers';
import { lockState } from '@/lib/api';
import AuthLayout from '@/app/(auth)/layout';
import HouseLayout from '@/app/(house)/layout';
import { navigate, useLocationKey } from './shims/navigation';
import { areaOf, Page } from './routes';
import { TitleBar } from './TitleBar';
import { DesktopSettings } from './screens/DesktopSettings';
import type { DesktopInfo } from './native';

const PUBLIC_AUTH = /^\/(login|forgot-password|reset-password|reset-pin|accept-invite)(\/|$)/;

function Router() {
  const key = useLocationKey();
  const url = new URL(key, 'http://x');
  const area = areaOf(url.pathname);

  useEffect(() => {
    const top = () => window.scrollTo({ top: 0 });
    window.addEventListener('rb:navigated', top);
    return () => window.removeEventListener('rb:navigated', top);
  }, []);

  if (area === 'desktop') return <DesktopSettings />;
  if (area === 'auth')
    return (
      <AuthLayout>
        <Page pathname={url.pathname} search={url.search} />
      </AuthLayout>
    );
  return (
    <HouseLayout>
      <Page pathname={url.pathname} search={url.search} />
    </HouseLayout>
  );
}

function SessionWatch({ info }: { info: DesktopInfo }) {
  useEffect(() => {
    // Signed out (here, or the session ended on the server): back to sign-in.
    const un = listen<{ userId: string | null; locked: boolean }>('rb-session', (e) => {
      if (!e.payload.userId && !PUBLIC_AUTH.test(location.pathname) && location.pathname !== '/desktop') navigate('/login', { replace: true });
    });
    // Started while locked (a kiosk restarted, a crash): come back to the lock screen, not past it.
    let t: ReturnType<typeof setInterval> | undefined;
    if (info.locked && info.userId) {
      lockState.locked = true;
      let tries = 0;
      t = setInterval(() => {
        tries += 1;
        if (document.querySelector('dialog[aria-label="Screen locked"]') || tries > 40) {
          const c = new BroadcastChannel('rb-lock');
          c.postMessage({ type: 'lock', by: info.userId });
          setTimeout(() => c.close(), 500);
          clearInterval(t);
        }
      }, 250);
    }
    // When the computer sleeps/hibernates and wakes up, lock The House automatically.
    let lastTick = Date.now();
    const sleepWatch = setInterval(() => {
      const now = Date.now();
      if (now - lastTick > 120_000 && !lockState.locked) {
        window.dispatchEvent(new Event('rb:lock'));
      }
      lastTick = now;
    }, 15_000);
    return () => {
      void un.then((f) => f());
      if (t) clearInterval(t);
      clearInterval(sleepWatch);
    };
  }, [info]);
  return null;
}

export function mount(info: DesktopInfo, embedded: boolean) {
  // Through the router, so its snapshot (taken at import) moves too — or the House would mount first and bounce.
  if (!info.userId && !PUBLIC_AUTH.test(location.pathname) && location.pathname !== '/desktop') navigate('/login', { replace: true });
  createRoot(document.getElementById('root')!).render(
    <Providers>
      {!embedded && <TitleBar initial={info} />}
      {!embedded && <SessionWatch info={info} />}
      <Router />
    </Providers>,
  );
}
