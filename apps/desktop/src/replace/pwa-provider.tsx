/**
 * Desktop replacement for apps/admin/components/pwa/pwa-provider.tsx — the same PwaState, so
 * the House's connection pill, sync centre, offline banner and lock screen work unchanged.
 *
 * Instead of a service worker: the connection comes from Rust's heartbeat, the outbox from the
 * encrypted store, "saved copies" from Rust's cache, updates from the Tauri updater (signed with
 * the House's own key), and notifications are native.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { listen } from '@tauri-apps/api/event';
import type { Update } from '@tauri-apps/plugin-updater';
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification';
import type { MeDTO } from '@reberon/contracts';
import { get } from '@/lib/api';
import type { OutboxItem } from '@/lib/offline/idb';
import { applyOps } from '@/lib/offline/optimistic';
import { NAV } from '@/components/shell/nav';
import { discard as discardItem, listOutbox, onOutbox, retry as retryItem, syncNow } from './outbox';
import { native } from '../native';
import { notificationsOn } from '../bridge';
import { installNow, onUpdateReady } from '../updater';

export type WarmState = { running: boolean; done: number; total: number; step: string; lastAt: number | null };

interface PwaState {
  online: boolean;
  syncing: boolean;
  items: OutboxItem[];
  pending: number;
  failed: number;
  lastSyncAt: number | null;
  savedCopyAt: string | null;
  swReady: boolean;
  updateReady: boolean;
  installable: boolean;
  installed: boolean;
  isIos: boolean;
  push: { supported: boolean; permission: NotificationPermission | 'unsupported'; subscribed: boolean };
  storage: { usage: number; quota: number; persisted: boolean } | null;
  warm: WarmState;
  dataAt: number | null;
  centerOpen: boolean;
  setCenterOpen: (v: boolean) => void;
  sync: () => void;
  retry: (id: string) => void;
  discard: (id: string) => void;
  applyUpdate: () => void;
  install: () => Promise<void>;
  enablePush: () => Promise<boolean>;
  disablePush: () => Promise<void>;
  testPush: () => Promise<void>;
  requestPersist: () => Promise<void>;
  downloadForOffline: (opts?: { includeBookings?: boolean; quiet?: boolean }) => Promise<void>;
  clearOfflineData: () => Promise<void>;
}

const Ctx = createContext<PwaState | null>(null);
export const usePwa = () => useContext(Ctx);

const APP_ROUTES: string[] = JSON.parse(process.env.NEXT_PUBLIC_APP_ROUTES ?? '["/"]');
const TEMPLATE_ID = '00000000-0000-4000-8000-000000000000';
const inFrame = () => typeof window !== 'undefined' && window.self !== window.top;
const ts = (s: string | null | undefined) => (s ? Date.parse(s) : null);

export function PwaProvider({ me, children }: { me: MeDTO | undefined; children: ReactNode }) {
  const qc = useQueryClient();
  const [online, setOnline] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [items, setItems] = useState<OutboxItem[]>([]);
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null);
  const [savedCopyAt, setSavedCopyAt] = useState<string | null>(null);
  const [update, setUpdate] = useState<Update | null>(null);
  const [push, setPush] = useState<PwaState['push']>({ supported: true, permission: 'default', subscribed: false });
  const [storage, setStorage] = useState<PwaState['storage']>(null);
  const [warm, setWarm] = useState<WarmState>({ running: false, done: 0, total: 0, step: '', lastAt: null });
  const [centerOpen, setCenterOpen] = useState(false);
  const [dataAt, setDataAt] = useState<number | null>(null);
  const warmRun = useRef(false);
  const embedded = inFrame();

  const readInfo = useCallback(async () => {
    try {
      const info = await native.info();
      setOnline(info.online);
      setLastSyncAt(ts(info.lastSyncAt));
      setDataAt(ts(info.warmedAt));
      setStorage({ usage: info.cache.bytes, quota: 250 * 1024 * 1024, persisted: true });
    } catch {
      /* not in the app window */
    }
  }, []);

  const refreshItems = useCallback(async () => {
    try {
      setItems(await listOutbox());
    } catch {
      /* store not ready */
    }
    void readInfo();
  }, [readInfo]);

  /* ── connectivity: Rust's heartbeat ── */
  useEffect(() => {
    if (embedded) return;
    void readInfo();
    const un = listen<{ online: boolean }>('rb-net', (e) => setOnline(e.payload.online));
    return () => void un.then((f) => f());
  }, [embedded, readInfo]);

  /* ── outbox ── */
  useEffect(() => {
    if (embedded) return;
    void refreshItems();
    const off = onOutbox((msg) => {
      if (msg.type === 'sync-start') setSyncing(true);
      if (msg.type === 'sync-done') {
        setSyncing(false);
        const done = Number(msg.done ?? 0);
        if (done > 0) {
          toast.success(`Synced ${done} change${done === 1 ? '' : 's'} made offline`);
          void qc.invalidateQueries();
        }
      }
      if (msg.type === 'item-failed') {
        toast.error(`“${String(msg.label)}” could not be saved: ${String(msg.error ?? 'the server refused it')}`, { action: { label: 'Review', onClick: () => setCenterOpen(true) }, duration: 12_000 });
      }
      if (msg.type === 'auth-required') {
        const who = msg.userName ? String(msg.userName).split(' ')[0] : 'Its author';
        toast.warning(`${who} needs to sign in again to finish sending changes made offline.`, { id: `rb-auth-${String(msg.userId)}`, duration: 15_000 });
      }
      void refreshItems();
    });
    const saved = (e: Event) => setSavedCopyAt((e as CustomEvent<string | null>).detail);
    const queuedHere = (e: Event) => {
      const item = (e as CustomEvent<OutboxItem>).detail;
      qc.setQueriesData({}, (old: unknown) => (old === undefined ? old : applyOps(old, [item])));
      void refreshItems();
    };
    window.addEventListener('rb:offline-queued', queuedHere);
    window.addEventListener('rb:saved-copy', saved);
    return () => {
      off();
      window.removeEventListener('rb:saved-copy', saved);
      window.removeEventListener('rb:offline-queued', queuedHere);
    };
  }, [embedded, qc, refreshItems]);

  // The server says records changed (polled each minute by Rust): refresh what's on screen.
  useEffect(() => {
    if (embedded) return;
    const un = listen('rb-data-changed', () => void qc.invalidateQueries({ refetchType: 'active' }));
    return () => void un.then((f) => f());
  }, [embedded, qc]);

  // Back online → Rust is already sending; refresh what's on screen.
  useEffect(() => {
    if (embedded || !online) return;
    void qc.invalidateQueries({ refetchType: 'active' });
  }, [online]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── notifications ── */
  const readPush = useCallback(async () => {
    const granted = await isPermissionGranted().catch(() => false);
    setPush({ supported: true, permission: granted ? 'granted' : 'default', subscribed: granted && notificationsOn() });
  }, []);
  useEffect(() => {
    if (!embedded) void readPush();
  }, [embedded, readPush]);

  const enablePush = useCallback(async () => {
    let ok = await isPermissionGranted().catch(() => false);
    if (!ok) ok = (await requestPermission().catch(() => 'denied')) === 'granted';
    if (!ok) {
      toast.error('Notifications are blocked for The House in the system settings.');
      await readPush();
      return false;
    }
    try {
      localStorage.setItem('rb-desktop-notify', '1');
    } catch {
      /* storage unavailable */
    }
    (window.Notification as unknown as { permission: string }).permission = 'granted';
    await readPush();
    toast.success('Notifications are on for this computer');
    return true;
  }, [readPush]);

  const disablePush = useCallback(async () => {
    try {
      localStorage.setItem('rb-desktop-notify', '0');
    } catch {
      /* storage unavailable */
    }
    await readPush();
    toast.success('Notifications are off for this computer');
  }, [readPush]);

  const testPush = useCallback(async () => {
    sendNotification({ title: 'The House', body: 'Notifications work on this computer.' });
  }, []);

  /* ── updates: found and downloaded by ../updater (also at the sign-in screen) ── */
  useEffect(() => (embedded ? undefined : onUpdateReady(setUpdate)), [embedded]);

  const applyUpdate = useCallback(() => {
    if (!update) return;
    void (async () => {
      if (items.some((i) => i.status !== 'failed')) toast.info('Changes made offline are kept and will be sent after the update.');
      const id = toast.loading(`Installing The House ${update.version}…`);
      try {
        await installNow();
      } catch (e) {
        toast.error(`The update couldn’t be installed: ${String(e)}`, { id });
      }
    })();
  }, [update, items]);

  /**
   * Opens every screen this person can use once, in hidden frames (two at a time, until each
   * goes quiet), so the data behind each is saved in the encrypted store.
   */
  const warmData = useCallback(
    async (onStep: (done: number, total: number, step: string) => void) => {
      if (!me) return 0;
      const routes = APP_ROUTES.filter((r) => !r.includes(TEMPLATE_ID)).filter((r) => {
        const item = NAV.flatMap((g) => g.items).find((i) => i.href.split('?')[0] === r);
        return !item?.perm || me.permissions.includes(item.perm);
      });
      let done = 0;
      const one = (frame: HTMLIFrameElement, href: string) =>
        new Promise<void>((resolve) => {
          const hard = setTimeout(resolve, 25_000);
          frame.onload = () => {
            let last = -1;
            let still = 0;
            const tick = setInterval(() => {
              let n = 0;
              try {
                n = frame.contentWindow?.performance.getEntriesByType('resource').length ?? 0;
                n += Number((frame.contentWindow as (Window & { __rbRequests?: number }) | null)?.__rbRequests ?? 0);
              } catch {
                n = last;
              }
              still = n === last ? still + 1 : 0;
              last = n;
              if (still >= 4) {
                clearInterval(tick);
                clearTimeout(hard);
                resolve();
              }
            }, 400);
          };
          frame.src = href;
        });
      const frames = [0, 1].map(() => {
        const f = document.createElement('iframe');
        f.setAttribute('aria-hidden', 'true');
        f.tabIndex = -1;
        f.style.cssText = 'position:fixed;width:1280px;height:800px;left:-99999px;top:0;opacity:0;pointer-events:none;border:0';
        document.body.appendChild(f);
        return f;
      });
      const queue = [...routes];
      try {
        await Promise.all(
          frames.map(async (f) => {
            while (queue.length) {
              const href = queue.shift()!;
              onStep(done, routes.length, href === '/' ? 'Today' : href);
              await one(f, href);
              done += 1;
              onStep(done, routes.length, href);
            }
          }),
        );
      } finally {
        frames.forEach((f) => f.remove());
      }
      return routes.length;
    },
    [me],
  );

  const downloadForOffline = useCallback(
    async (opts?: { includeBookings?: boolean; quiet?: boolean }) => {
      if (warmRun.current || !me) return;
      warmRun.current = true;
      try {
        setWarm((w) => ({ ...w, running: true, done: 0, total: APP_ROUTES.length, step: 'Saving every screen' }));
        const screens = await warmData((done, total, step) => setWarm((w) => ({ ...w, running: true, done, total, step })));
        let bookings: string[] = [];
        if (opts?.includeBookings !== false && me.permissions.includes('bookings:read')) {
          setWarm((w) => ({ ...w, step: 'Saving bookings' }));
          try {
            const [up, inHouse] = await Promise.all([
              get<{ data: { id: string }[] }>('/reservations?status=upcoming&sort=arrival_asc'),
              get<{ data: { id: string }[] }>('/reservations?status=IN_HOUSE'),
            ]);
            bookings = [...new Set([...inHouse.data.map((r) => r.id), ...up.data.slice(0, 60).map((r) => r.id)])];
            setWarm((w) => ({ ...w, done: 0, total: bookings.length }));
            let n = 0;
            for (const id of bookings) {
              await Promise.all([get(`/reservations/${id}`).catch(() => undefined), get(`/desk/reservations/${id}/rooms`).catch(() => undefined)]);
              n += 1;
              setWarm((w) => ({ ...w, done: n }));
            }
          } catch {
            /* screens are saved; bookings follow next time */
          }
        }
        const at = Date.now();
        try {
          localStorage.setItem(`rb-warm:${me.id}`, String(at));
        } catch {
          /* storage unavailable */
        }
        setWarm({ running: false, done: 0, total: 0, step: '', lastAt: at });
        if (!opts?.quiet) toast.success(`Every screen is saved on this computer (${screens} screens${bookings.length ? `, ${bookings.length} bookings` : ''})`);
        await readInfo();
      } finally {
        warmRun.current = false;
        setWarm((w) => ({ ...w, running: false }));
      }
    },
    [me, warmData, readInfo],
  );

  // On sign-in, and twice a day: save every screen in the background.
  useEffect(() => {
    if (embedded || !me || !online) return;
    let lastAt: number | null = null;
    try {
      lastAt = Number(localStorage.getItem(`rb-warm:${me.id}`)) || null;
      if (localStorage.getItem('rb-auto-offline') === '0') return;
    } catch {
      /* storage unavailable */
    }
    setWarm((w) => ({ ...w, lastAt }));
    if (lastAt && Date.now() - lastAt < 12 * 3600_000) return;
    const t = setTimeout(() => void downloadForOffline({ quiet: true }), 8000);
    return () => clearTimeout(t);
  }, [embedded, me, online]); // eslint-disable-line react-hooks/exhaustive-deps

  /** This person's saved copies. Unsent changes are kept: each is sent as the person who made it. */
  const clearOfflineData = useCallback(async () => {
    await native.cacheClear(false).catch(() => undefined);
    await refreshItems();
  }, [refreshItems]);

  const value = useMemo<PwaState>(
    () => ({
      online,
      syncing,
      items,
      pending: items.filter((i) => i.status !== 'failed').length,
      failed: items.filter((i) => i.status === 'failed').length,
      lastSyncAt,
      savedCopyAt,
      swReady: true,
      updateReady: !!update,
      installable: false,
      installed: true,
      isIos: false,
      push,
      storage,
      warm,
      dataAt,
      centerOpen,
      setCenterOpen,
      sync: () => void syncNow(),
      retry: (id) => void retryItem(id),
      discard: (id) => void discardItem(id),
      applyUpdate,
      install: async () => undefined,
      enablePush,
      disablePush,
      testPush,
      requestPersist: async () => void toast.info('The offline copy is kept in an encrypted store on this computer — it is never cleared to save space.'),
      downloadForOffline,
      clearOfflineData,
    }),
    [online, syncing, items, lastSyncAt, savedCopyAt, update, push, storage, warm, dataAt, centerOpen, applyUpdate, enablePush, disablePush, testPush, downloadForOffline, clearOfflineData],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
