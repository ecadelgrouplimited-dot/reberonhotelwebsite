/**
 * Installed before any House module loads (main.tsx). Makes the House's browser code work in
 * the app window:
 *
 * - every `/v1/...` fetch goes to Rust (`api_request`), which signs it, refreshes the pass,
 *   and answers from the encrypted offline copy when the server can't be reached. A write with
 *   no network rejects like a browser fetch, so the House queues it exactly as on the web;
 * - links, popups, iframes and images that point at `/v1/...` (CSV exports, statements,
 *   document previews) are fetched the same way: HTML opens in a print window, files are saved
 *   into Documents/Reberon;
 * - `<a download>` of a blob saves the file; external links open in the system browser;
 * - printing goes through a print window (WKWebView on macOS has no window.print());
 * - `Notification` raises native notifications; a stub service worker keeps PWA code quiet.
 */
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { enterTill, exitTill } from '@/lib/till-mode';
import { checkNow, installNow } from './updater';
import { invoke } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification';
import { toast } from 'sonner';
import { b64ToBytes, bytesToB64, native, type DesktopInfo } from './native';
import { navigate } from './shims/navigation';
import { autoSavePrinted, kindOf, folderOf, pdfFromHtml, pdfName, printableHtml, screenName, titleOf } from './filing';
import { showSaved } from './saved';

export { printableHtml, titleOf } from './filing';
import { installCounter, onApiDone, onApiQueued, thankOnDisplay } from './counter';
import { installDisplayRelay } from './display/relay';
import { installUpdater } from './updater';

declare global {
  // eslint-disable-next-line no-var
  var __RB_MEDIA_URL__: string;
  // eslint-disable-next-line no-var
  var __RB_SERVER__: string;
}

const realFetch = window.fetch.bind(window);

function apiPath(input: RequestInfo | URL): string | null {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const u = new URL(raw, location.href);
  const server = new URL(globalThis.__RB_SERVER__ ?? 'http://localhost:4000');
  if ((u.origin === location.origin || u.origin === server.origin) && u.pathname.startsWith('/v1/')) return u.pathname + u.search;
  // Media from the server (logos, photos in documents): through Rust too, so it's kept offline.
  if (u.origin === server.origin && u.pathname.startsWith('/media/')) return u.pathname + u.search;
  return null;
}

/** fetch() for `/v1/...`, through Rust. */
async function apiFetch(path: string, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  // Counted so "Save for offline" can tell when a hidden screen has finished loading.
  const w = window as Window & { __rbRequests?: number };
  w.__rbRequests = (w.__rbRequests ?? 0) + 1;
  const req = new Request(new URL(path, 'http://x').href, { method: init?.method ?? (input instanceof Request ? input.method : 'GET'), headers: init?.headers ?? (input instanceof Request ? input.headers : undefined), body: init?.body ?? (input instanceof Request && !['GET', 'HEAD'].includes(input.method) ? await input.clone().arrayBuffer() : undefined) });
  const method = req.method.toUpperCase();
  const headers: [string, string][] = [];
  req.headers.forEach((v, k) => headers.push([k, v]));
  let body: string | null = null;
  let json: unknown = null;
  if (method !== 'GET' && method !== 'HEAD') {
    const buf = new Uint8Array(await req.arrayBuffer());
    if (buf.length) body = bytesToB64(buf);
    if (buf.length && (req.headers.get('content-type') ?? '').includes('json')) {
      try {
        json = JSON.parse(new TextDecoder().decode(buf));
      } catch {
        /* not JSON */
      }
    }
  }
  let res;
  try {
    res = await native.request({ method, path, headers, body });
  } catch (e) {
    // The counter acts on what it can now (the cash drawer) and prints the rest after sync.
    void onApiQueued(method, path, json, req.headers.get('idempotency-key')).catch(() => undefined);
    // Same as a browser with no network: the House's own offline handling takes over.
    throw new TypeError(`Failed to fetch (${String(e)})`);
  }
  if (method === 'POST' && res.status >= 200 && res.status < 300 && (path.startsWith('/v1/admin/pos/orders') || path.startsWith('/v1/admin/desk/reservations/'))) {
    let answer: unknown = null;
    try {
      answer = JSON.parse(new TextDecoder().decode(b64ToBytes(res.body)));
    } catch {
      /* empty */
    }
    // After the screen has its answer: tickets, receipts and the drawer.
    setTimeout(() => {
      thankOnDisplay(path, json, answer);
      void onApiDone(method, path, json, answer).catch(() => undefined);
    }, 0);
  }
  const h = new Headers();
  for (const [k, v] of res.headers) {
    try {
      h.append(k, v);
    } catch {
      /* a header the Headers class refuses */
    }
  }
  const nullBody = [101, 204, 205, 304].includes(res.status);
  return new Response(nullBody ? null : (b64ToBytes(res.body) as BlobPart), { status: res.status, headers: h });
}

/* ───────────── files and documents ───────────── */

const FOLDERS: [RegExp, string][] = [
  [/folio|statement|reservations/, 'Folios & statements'],
  [/receipt/, 'Receipts'],
  [/invoice/, 'Invoices'],
  [/quotation/, 'Quotations'],
  [/day-close|end-of-day/, 'End of day'],
  [/payroll|payslip/, 'Payroll'],
  [/requisition/, 'Requisitions'],
  [/pos/, 'POS'],
  [/careers|cv/, 'Careers'],
  [/lost-found/, 'Lost & found'],
  [/events|registrations/, 'Events'],
];
/** Where a download goes: a known document kind by its API path, else the screen it came from. */
export const folderFor = (hint: string) => FOLDERS.find(([re]) => re.test(hint.toLowerCase()))?.[1] ?? screenName();

export async function saveBlob(blob: Blob, name: string, folder = folderFor(name), mode: { openNow?: boolean; ask?: boolean } = {}) {
  const id = toast.loading(mode.openNow ? `Opening ${name}…` : `Saving ${name}…`);
  try {
    const data = bytesToB64(new Uint8Array(await blob.arrayBuffer()));
    const path = await native.saveFile(folder, name, data, mode.openNow ? true : undefined, mode.ask);
    if (path === 'CANCELLED') {
      toast.info('Not saved', { id, duration: 3000 });
      return null;
    }
    // Shown before opening: the file is there even if no program opens it.
    showSaved(path, { id, title: mode.openNow ? 'Saved and opening' : 'Saved' });
    if (mode.openNow) await native.openSaved(path).catch((e) => toast.error(`Couldn’t open ${name}: ${String(e)}`));
    return path;
  } catch (e) {
    toast.error(`Couldn’t save ${name}`, { id, description: String((e as Error)?.message ?? e), duration: 15_000 });
    return null;
  }
}

/** Files made in the page (exports, cards, pictures), by their blob: address. */
const blobs = new Map<string, Blob>();
function rememberBlobs() {
  const create = URL.createObjectURL.bind(URL);
  const revoke = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = (o: Blob | MediaSource) => {
    const url = create(o);
    if (o instanceof Blob) blobs.set(url, o);
    return url;
  };
  URL.revokeObjectURL = (url: string) => {
    blobs.delete(url);
    revoke(url);
  };
}

const fileNameOf = (res: Response, path: string) => {
  const cd = res.headers.get('content-disposition') ?? '';
  const m = /filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i.exec(cd);
  const fromHeader = m ? decodeURIComponent(m[1] ?? m[2] ?? '') : '';
  return fromHeader || path.split('?')[0]!.split('/').filter(Boolean).slice(-2).join('-') || 'download';
};

/** A `/v1/...` link or popup: HTML documents open in a print window, anything else is saved. */
export async function openApiUrl(href: string, downloadName?: string | null) {
  const path = apiPath(href) ?? href;
  try {
    const res = await fetch(path);
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      throw new Error(j.detail ?? `The server said ${res.status}`);
    }
    const ct = res.headers.get('content-type') ?? '';
    if (ct.includes('text/html') && !downloadName) {
      const html = await res.text();
      const title = titleOf(html);
      await native.openPrint(printableHtml(html), title, false);
      return;
    }
    await saveBlob(await res.blob(), downloadName || fileNameOf(res, path), folderFor(path));
  } catch (e) {
    toast.error((e as Error).message || 'Couldn’t open that');
  }
}

/**
 * The frame's HTML with its stylesheets written in. The print window resolves links against the House
 * server (so logos load), where this app's own hashed CSS files don't exist: left as links, the document
 * printed unstyled. Relative url()s (fonts, images) are made absolute against the sheet they came from.
 */
function inlineStyles(doc: Document) {
  const css: string[] = [];
  for (const sheet of Array.from(doc.styleSheets)) {
    try {
      const base = sheet.href ?? doc.baseURI;
      const text = Array.from(sheet.cssRules).map((r) => r.cssText).join('\n');
      css.push(text.replace(/url\(\s*(["']?)(?!data:|blob:|https?:|#)([^"')]+)\1\s*\)/g, (_m, q: string, u: string) => `url(${q}${new URL(u, base).href}${q})`));
    } catch {
      /* a sheet from another origin: leave it out */
    }
  }
  const clone = doc.documentElement.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('head link[rel="stylesheet"], head style').forEach((n) => n.remove());
  const style = doc.createElement('style');
  style.textContent = css.join('\n');
  clone.querySelector('head')?.appendChild(style);
  return clone.outerHTML;
}

/** "PDF" and "Save as…" on an export: the file itself, without the print window (lib/print.ts). */
async function savePdf(doc: Document, title: string, ask: boolean) {
  const id = toast.loading('Making the PDF…');
  try {
    const blob = await pdfFromHtml('<!doctype html>' + inlineStyles(doc), title);
    toast.dismiss(id);
    await saveBlob(blob, pdfName(title, kindOf(title)), folderOf(kindOf(title), title), { ask });
  } catch (e) {
    toast.error('Couldn’t make the PDF', { id, description: String((e as Error)?.message ?? e), duration: 15_000 });
  }
}

/** Prints a document already in the page (an iframe the House built) through a print window. */
async function printFrame(frame: HTMLIFrameElement) {
  const doc = frame.contentDocument;
  if (!doc) return;
  const html = '<!doctype html>' + inlineStyles(doc);
  const title = doc.title || document.title;
  await native.openPrint(printableHtml(html), title, true).catch((e) => toast.error(String(e)));
  void autoSavePrinted(html, title);
  frame.contentWindow?.dispatchEvent(new Event('afterprint'));
}

function hookFrame(f: HTMLIFrameElement) {
  const patch = () => {
    try {
      const w = f.contentWindow as (Window & { __rbPrint?: boolean }) | null;
      if (w && !w.__rbPrint) {
        w.__rbPrint = true;
        w.print = () => void printFrame(f);
      }
    } catch {
      /* cross-origin frame: not ours to print */
    }
  };
  patch();
  f.addEventListener('load', patch);
}

/** `/v1/...` in an iframe or image: fetched through Rust instead of the app's own origin. */
async function resolveSrc(el: HTMLIFrameElement | HTMLImageElement, src: string) {
  try {
    const res = await fetch(src);
    if (el instanceof HTMLIFrameElement) {
      el.srcdoc = printableHtml(await res.text());
    } else {
      const url = URL.createObjectURL(await res.blob());
      setSrc.call(el, url);
    }
  } catch {
    /* leave it empty */
  }
}

const setAttr = Element.prototype.setAttribute;
const iframeSrc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'src')!;
const imgSrc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!;
function setSrc(this: HTMLImageElement, v: string) {
  imgSrc.set!.call(this, v);
}

function handleAnchor(a: HTMLAnchorElement, e?: Event): boolean {
  const href = a.getAttribute('href') ?? '';
  if (!href || href.startsWith('#') || href.startsWith('javascript:')) return false;
  if (a.hasAttribute('download') && /^(blob:|data:)/.test(a.href)) {
    e?.preventDefault();
    const name = a.getAttribute('download') || 'download';
    const mode = { openNow: a.dataset.openNow === '1', ask: a.dataset.ask === '1' };
    const folder = screenName();
    const made = blobs.get(a.href);
    void (made ? Promise.resolve(made) : fetch(a.href).then((r) => r.blob()))
      .then((b) => saveBlob(b, name, folder, mode))
      .catch((e) => toast.error(`Couldn’t save ${name}`, { description: String((e as Error)?.message ?? e), duration: 15_000 }));
    return true;
  }
  if (apiPath(a.href)) {
    e?.preventDefault();
    void openApiUrl(a.href, a.hasAttribute('download') ? a.getAttribute('download') || null : null);
    return true;
  }
  const u = new URL(a.href, location.href);
  if (u.origin !== location.origin || /^(mailto|tel|whatsapp):/.test(href)) {
    e?.preventDefault();
    void openUrl(u.href).catch(() => toast.error('Couldn’t open the link'));
    return true;
  }
  if (a.target === '_blank' || (e instanceof MouseEvent && (e.ctrlKey || e.metaKey))) {
    e?.preventDefault();
    void invoke('open_window', { path: u.pathname + u.search + u.hash }).catch(() => navigate(u.pathname + u.search + u.hash));
    return true;
  }
  return false;
}

/** "Notifications on this computer" (the House's Account → Offline & notifications switch). */
export function notificationsOn() {
  try {
    return localStorage.getItem('rb-desktop-notify') !== '0';
  } catch {
    return true;
  }
}

function installNotifications() {
  class DesktopNotification extends EventTarget {
    static permission: NotificationPermission = 'granted';
    static async requestPermission(): Promise<NotificationPermission> {
      let ok = await isPermissionGranted();
      if (!ok) ok = (await requestPermission()) === 'granted';
      DesktopNotification.permission = ok ? 'granted' : 'denied';
      return DesktopNotification.permission;
    }
    onclick: ((e: Event) => void) | null = null;
    onclose: ((e: Event) => void) | null = null;
    constructor(title: string, opts?: NotificationOptions) {
      super();
      if (notificationsOn()) sendNotification({ title, body: opts?.body });
    }
    close() {}
  }
  void isPermissionGranted().then((ok) => (DesktopNotification.permission = ok ? 'granted' : 'default'));
  Object.defineProperty(window, 'Notification', { value: DesktopNotification, configurable: true, writable: true });
}

function installServiceWorkerStub() {
  if ('serviceWorker' in navigator && navigator.serviceWorker) return;
  const stub = {
    controller: null,
    ready: new Promise(() => {}),
    register: () => Promise.reject(new Error('No service worker in the desktop app')),
    getRegistration: () => Promise.resolve(undefined),
    getRegistrations: () => Promise.resolve([]),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  Object.defineProperty(navigator, 'serviceWorker', { value: stub, configurable: true });
}

export async function installBridge(): Promise<DesktopInfo> {
  rememberBlobs();
  const info = await native.info();
  globalThis.__RB_SERVER__ = info.server.replace(/\/$/, '');
  globalThis.__RB_MEDIA_URL__ = `${globalThis.__RB_SERVER__}/media`;

  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const path = apiPath(input);
    return path ? apiFetch(path, input, init) : realFetch(input, init);
  };

  // Popups: app screens navigate in place, documents open in a print window, the web opens outside.
  window.open = ((url?: string | URL) => {
    if (!url) return null;
    const href = String(url);
    if (apiPath(href)) void openApiUrl(href);
    else {
      const u = new URL(href, location.href);
      // "Open in a new tab" on a House screen: a second House window.
      if (u.origin === location.origin) void invoke('open_window', { path: u.pathname + u.search + u.hash }).catch(() => navigate(u.pathname + u.search + u.hash));
      else void openUrl(u.href).catch(() => toast.error('Couldn’t open the link'));
    }
    return null;
  }) as typeof window.open;

  (window as Window & { __rbSavePdf?: typeof savePdf }).__rbSavePdf = savePdf;
  window.print = () => void native.printWindow().catch((e) => toast.error(String(e)));

  document.addEventListener(
    'click',
    (e) => {
      if (e.defaultPrevented || (e as MouseEvent).button !== 0) return;
      const a = (e.target as Element | null)?.closest?.('a');
      if (a instanceof HTMLAnchorElement) handleAnchor(a, e);
    },
    true,
  );
  // Detached <a download> elements clicked from code never reach the document.
  const anchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    if (!this.isConnected && handleAnchor(this)) return;
    anchorClick.call(this);
  };

  Element.prototype.setAttribute = function (this: Element, name: string, value: string) {
    if (name.toLowerCase() === 'src' && (this instanceof HTMLIFrameElement || this instanceof HTMLImageElement) && apiPath(String(value))) {
      void resolveSrc(this, String(value));
      return;
    }
    setAttr.call(this, name, value);
  };
  Object.defineProperty(HTMLIFrameElement.prototype, 'src', {
    ...iframeSrc,
    set(this: HTMLIFrameElement, v: string) {
      if (apiPath(String(v))) void resolveSrc(this, String(v));
      else iframeSrc.set!.call(this, v);
    },
  });
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    ...imgSrc,
    set(this: HTMLImageElement, v: string) {
      if (apiPath(String(v))) void resolveSrc(this, String(v));
      else imgSrc.set!.call(this, v);
    },
  });
  new MutationObserver((records) => {
    for (const r of records) for (const n of r.addedNodes) if (n instanceof HTMLIFrameElement) hookFrame(n);
  }).observe(document.documentElement, { childList: true, subtree: true });

  installNotifications();
  installServiceWorkerStub();
  // Printers, the drawer and the customer display are driven from the main window only, so a
  // popped-out window never prints a ticket twice.
  if (window.self === window.top && getCurrentWindow().label === 'main') {
    installCounter();
    installDisplayRelay();
    installUpdater();
    // Till mode (the House's POS, full screen and locked): Rust makes the window full screen and
    // refuses to close it until the person leaves till mode.
    window.addEventListener('rb:till', (e) => {
      const t = (e as CustomEvent<{ outlet?: string; screen?: string } | null>).detail;
      void invoke('set_till', { on: !!t }).catch(() => undefined);
      // Reported to the manager's Computers screen at the next check-in (ADR-063).
      void invoke('fleet_till', { till: t ? { outlet: t.outlet ?? '', screen: t.screen ?? 'till' } : null }).catch(() => undefined);
    });
    installFleet();
  }
  if (window.self === window.top) {
    // Till mode (full screen, locked till): no title bar at all. A kiosk is full screen too but
    // keeps its title bar — without it nobody could reach This computer (printers, updates, or
    // turning kiosk off).
    const win = getCurrentWindow();
    const tillOn = () => {
      try {
        return !!localStorage.getItem('rb-till');
      } catch {
        return false;
      }
    };
    const sync = () =>
      void win
        .isFullscreen()
        .then((f) => document.documentElement.classList.toggle('rb-chromeless', f && tillOn()))
        .catch(() => undefined);
    sync();
    void win.onResized(sync);
    window.addEventListener('rb:till', () => setTimeout(sync, 50));
    window.addEventListener('storage', sync);
  }

  // From Rust: the tray, the global shortcut, reberon:// links.
  void listen('rb-palette', () => window.dispatchEvent(new CustomEvent('rb:palette', { detail: {} })));
  void listen('rb-lock', () => window.dispatchEvent(new Event('rb:lock')));
  void listen<string>('rb-navigate', (e) => navigate(e.payload));
  return info;
}

// ───────── managed from the House (ADR-063) ─────────

/** What a manager set or asked from the House's Computers screen, arriving through Rust. */
function installFleet() {
  void listen<Record<string, unknown>>('rb-managed', (e) => {
    const m = e.payload ?? {};
    // Till mode is the House's own state: enter or leave it as the manager set.
    if ('till' in m) {
      const t = m.till as { outlet: string; screen: 'till' | 'kitchen' } | null;
      if (t) enterTill(t.outlet, t.screen);
      else exitTill();
    }
    window.dispatchEvent(new CustomEvent('rb:managed', { detail: m }));
  });
  void listen<string>('rb-identify', (e) => overlay(e.payload, 'This is', 12_000));
  void listen<string>('rb-remote-message', (e) => overlay(e.payload, 'A message from the office', 0));
  void listen<boolean>('rb-remote-update', async (e) => {
    const v = await checkNow().catch(() => null);
    if (e.payload && v) await installNow().catch(() => undefined);
  });
}

/** A full-screen card: a computer's name (identify) or a manager's message, over everything. */
function overlay(text: string, eyebrow: string, ms: number) {
  document.getElementById('rb-remote-overlay')?.remove();
  const el = document.createElement('div');
  el.id = 'rb-remote-overlay';
  el.setAttribute('role', 'alertdialog');
  el.style.cssText = 'position:fixed;inset:0;z-index:2147483646;display:grid;place-items:center;background:rgb(15 18 46/.92);color:#fff;font-family:var(--font-sans),system-ui;text-align:center;padding:24px;cursor:pointer';
  const box = document.createElement('div');
  const small = document.createElement('p');
  small.textContent = eyebrow;
  small.style.cssText = 'margin:0 0 12px;font-size:14px;letter-spacing:.2em;text-transform:uppercase;color:#F0A35E';
  const big = document.createElement('p');
  big.textContent = text;
  big.style.cssText = `margin:0;font-size:${ms ? 'min(12vw,120px)' : 'min(5vw,40px)'};font-weight:700;line-height:1.1;max-width:22ch`;
  const hint = document.createElement('p');
  hint.textContent = ms ? 'Sent from the House · tap to close' : 'Tap to close';
  hint.style.cssText = 'margin:24px 0 0;font-size:13px;color:rgb(255 255 255/.6)';
  box.append(small, big, hint);
  el.append(box);
  el.addEventListener('click', () => el.remove());
  document.body.append(el);
  if (ms) setTimeout(() => el.remove(), ms);
}
