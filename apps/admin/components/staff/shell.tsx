'use client';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';

type BeforeInstall = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
interface Install {
  /** Already running as an installed app */
  installed: boolean;
  /** The browser can install with one tap */
  canPrompt: boolean;
  /** iPhone/iPad Safari: no prompt, the person adds it from the Share menu */
  ios: boolean;
  install: () => Promise<void>;
  /** The build this app is running, and whether the server has a newer one */
  version: string;
  updateReady: boolean;
  /** Look now: true when a newer version is waiting */
  checkUpdate: () => Promise<boolean>;
  applyUpdate: () => void;
}
const Ctx = createContext<Install>({ installed: false, canPrompt: false, ios: false, install: async () => undefined, version: 'dev', updateReady: false, checkUpdate: async () => false, applyUpdate: () => undefined });
export const useInstall = () => useContext(Ctx);

const VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? 'dev';

/** Registers the app's own service worker (opens without signal) and offers "install" (Android/Chrome one tap, iPhone by instruction). */
export function StaffAppShell({ children }: { children: ReactNode }) {
  const [evt, setEvt] = useState<BeforeInstall | null>(null);
  const [installed, setInstalled] = useState(false);
  const [ios, setIos] = useState(false);
  const [updateReady, setUpdateReady] = useState(false);

  const checkUpdate = useCallback(async () => {
    try {
      const r = await fetch('/staff/version', { cache: 'no-store' });
      const v = ((await r.json()) as { version?: string }).version;
      const newer = !!v && v !== VERSION;
      if (newer) setUpdateReady(true);
      return newer;
    } catch {
      return false; // offline
    }
  }, []);
  const applyUpdate = useCallback(() => {
    void navigator.serviceWorker?.getRegistration('/staff').then((r) => r?.update()).finally(() => location.reload());
  }, []);

  useEffect(() => {
    const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    setInstalled(standalone);
    setIos(/iPhone|iPad|iPod/.test(navigator.userAgent) && !standalone);
    const before = (e: Event) => {
      e.preventDefault();
      setEvt(e as BeforeInstall);
    };
    const done = () => {
      setInstalled(true);
      setEvt(null);
    };
    window.addEventListener('beforeinstallprompt', before);
    window.addEventListener('appinstalled', done);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register(`/staff-sw.js?v=${encodeURIComponent(VERSION)}`, { scope: '/staff', updateViaCache: 'none' }).catch(() => undefined);
    }
    // A newer release: look when the app opens, when it comes back to the front, and every half hour.
    void checkUpdate();
    const seen = () => document.visibilityState === 'visible' && void checkUpdate();
    document.addEventListener('visibilitychange', seen);
    const timer = setInterval(() => void checkUpdate(), 30 * 60_000);
    return () => {
      document.removeEventListener('visibilitychange', seen);
      clearInterval(timer);
      window.removeEventListener('beforeinstallprompt', before);
      window.removeEventListener('appinstalled', done);
    };
  }, [checkUpdate]);

  const value: Install = {
    version: VERSION,
    updateReady,
    checkUpdate,
    applyUpdate,
    installed,
    canPrompt: !!evt,
    ios,
    install: async () => {
      if (!evt) return;
      await evt.prompt();
      await evt.userChoice.catch(() => undefined);
      setEvt(null);
    },
  };
  return (
    <Ctx.Provider value={value}>
      {updateReady && (
        <div role="status" className="sticky top-0 z-40 flex items-center justify-between gap-3 bg-[#1A1E43] px-4 py-2.5 text-[13px] text-white" style={{ paddingTop: 'max(0.625rem, env(safe-area-inset-top))' }}>
          <span>A new version of Duty Rounds is ready.</span>
          <button type="button" className="flex items-center gap-1.5 rounded-lg bg-[#E88432] px-3 py-1.5 font-semibold" onClick={applyUpdate}><RefreshCw className="size-3.5" /> Update now</button>
        </div>
      )}
      {children}
    </Ctx.Provider>
  );
}
