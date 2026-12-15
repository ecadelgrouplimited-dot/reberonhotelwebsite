'use client';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

type BeforeInstall = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
interface Install {
  /** Already running as an installed app */
  installed: boolean;
  /** The browser can install with one tap */
  canPrompt: boolean;
  /** iPhone/iPad Safari: no prompt, the person adds it from the Share menu */
  ios: boolean;
  install: () => Promise<void>;
}
const Ctx = createContext<Install>({ installed: false, canPrompt: false, ios: false, install: async () => undefined });
export const useInstall = () => useContext(Ctx);

const VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? 'dev';

/** Registers the app's own service worker (opens without signal) and offers "install" (Android/Chrome one tap, iPhone by instruction). */
export function StaffAppShell({ children }: { children: ReactNode }) {
  const [evt, setEvt] = useState<BeforeInstall | null>(null);
  const [installed, setInstalled] = useState(false);
  const [ios, setIos] = useState(false);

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
    return () => {
      window.removeEventListener('beforeinstallprompt', before);
      window.removeEventListener('appinstalled', done);
    };
  }, []);

  const value: Install = {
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
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
