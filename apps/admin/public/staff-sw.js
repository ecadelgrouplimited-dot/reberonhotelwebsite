/* Duty Rounds — service worker (scope /staff).
 *
 * Makes the app open without signal: the page and its code are kept on the phone.
 * Private data is NOT kept here: /v1/ requests always go to the network (the page keeps the
 * little it needs, and clears it on sign out). */
const VERSION = new URL(self.location.href).searchParams.get('v') || 'dev';
const STATIC = `rb-staff-static-${VERSION}`;
const PAGES = `rb-staff-pages-${VERSION}`;

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(PAGES).then((c) => c.add('/staff').catch(() => undefined)));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      for (const n of await caches.keys()) if (n.startsWith('rb-staff-') && n !== STATIC && n !== PAGES) await caches.delete(n);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (e) => {
  if (e.data === 'clear') e.waitUntil(caches.delete(PAGES));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/staff/icon') || url.pathname.startsWith('/staff/maskable') || url.pathname.startsWith('/brand/')) {
    e.respondWith(
      caches.open(STATIC).then(async (c) => {
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) c.put(req, res.clone());
        return res;
      }),
    );
    return;
  }
  // The app's own page: network first (a new release shows at once), the saved copy when offline.
  if (req.mode === 'navigate' && url.pathname === '/staff') {
    e.respondWith(
      (async () => {
        const c = await caches.open(PAGES);
        try {
          const res = await fetch(req, { signal: AbortSignal.timeout(4000) });
          if (res.ok && (res.headers.get('content-type') || '').includes('text/html')) c.put('/staff', res.clone());
          return res;
        } catch {
          return (await c.match('/staff')) || Response.error();
        }
      })(),
    );
  }
});

/* ───────── Alerts for managers (Web Push) ───────── */

self.addEventListener('push', (event) => {
  let p = {};
  try { p = event.data ? event.data.json() : {}; } catch { p = { title: 'Duty Rounds', body: event.data ? event.data.text() : '' }; }
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      windows.forEach((c) => c.postMessage({ type: 'push', payload: p }));
      // Someone is looking at the app: its screens refresh by themselves.
      if (windows.some((c) => c.visibilityState === 'visible' && c.focused) && p.urgency !== 'CRITICAL') return;
      await self.registration.showNotification(p.title || 'Duty Rounds', {
        body: p.body || '',
        icon: '/staff/icon-192.png',
        tag: p.tag,
        renotify: !!p.tag,
        requireInteraction: p.urgency === 'CRITICAL',
        vibrate: [120, 60, 120],
        timestamp: p.ts ? Date.parse(p.ts) : Date.now(),
        data: { url: '/staff' },
      });
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const mine = windows.find((c) => new URL(c.url).pathname.startsWith('/staff'));
      if (mine) return mine.focus();
      return self.clients.openWindow('/staff');
    })(),
  );
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      const key = await fetch('/v1/admin/push/public-key', { credentials: 'include' }).then((r) => r.json()).catch(() => null);
      if (!key || !key.publicKey) return;
      const pad = '='.repeat((4 - (key.publicKey.length % 4)) % 4);
      const raw = atob((key.publicKey + pad).replace(/-/g, '+').replace(/_/g, '/'));
      const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)) });
      await fetch('/v1/admin/push/subscribe', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json', 'x-reberon-client': 'admin' }, body: JSON.stringify(sub.toJSON()) });
    })(),
  );
});
