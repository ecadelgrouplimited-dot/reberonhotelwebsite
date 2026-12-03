/** The window's title bar (decorations are off): drag, status, and the window buttons. */
import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { listen } from '@tauri-apps/api/event';
import { Cloud, CloudOff, Copy, Minus, MonitorCog, RefreshCw, Square, X } from 'lucide-react';
import { native, type DesktopInfo } from './native';
import { navigate } from './shims/navigation';
import { NoSaleButton } from './NoSale';

const win = getCurrentWindow();

export function TitleBar({ initial }: { initial: DesktopInfo }) {
  const [info, setInfo] = useState(initial);
  const [maximized, setMaximized] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [hasDrawer, setHasDrawer] = useState(false);

  useEffect(() => {
    const read = () => void native.info().then(setInfo).catch(() => undefined);
    const uns = [
      listen('rb-net', read),
      listen('rb-session', read),
      listen<{ type: string }>('rb-outbox', (e) => {
        if (e.payload.type === 'sync-start') setSyncing(true);
        if (e.payload.type === 'sync-done') setSyncing(false);
        read();
      }),
      win.onResized(() => void win.isMaximized().then(setMaximized)),
    ];
    void win.isMaximized().then(setMaximized);
    const drawer = () => void native.printersGet().then((r) => setHasDrawer(r.settings.printers.some((p) => p.drawer))).catch(() => undefined);
    drawer();
    window.addEventListener('rb:printers-saved', drawer);
    const t = setInterval(read, 20_000);
    return () => {
      clearInterval(t);
      window.removeEventListener('rb:printers-saved', drawer);
      uns.forEach((u) => void u.then((f) => f()));
    };
  }, []);

  const waiting = info.waiting + info.failed;
  const since = (() => {
    if (info.online || !info.offlineSince) return '';
    const min = Math.floor((Date.now() - Date.parse(info.offlineSince)) / 60_000);
    return min < 1 ? ' just now' : min < 60 ? ` ${min} min` : ` ${Math.floor(min / 60)} h ${min % 60} min`;
  })();
  return (
    <div className="rb-titlebar" data-tauri-drag-region onDoubleClick={(e) => e.target === e.currentTarget && void win.toggleMaximize()}>
      <svg viewBox="0 0 24 24" className="size-4 shrink-0" aria-hidden data-tauri-drag-region>
        <circle cx="12" cy="12" r="10" fill="#D76E1B" />
        <path d="M8 17V7h4.6a3 3 0 0 1 .4 6L16 17" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span data-tauri-drag-region className="font-semibold tracking-wide text-white">
        The House
      </span>
      <span data-tauri-drag-region className="text-white/45">
        {info.deviceName}
      </span>
      <div data-tauri-drag-region className="flex-1" />
      <button
        type="button"
        className="rb-chip"
        style={{ height: 22 }}
        title={info.online ? 'Connected to the server' : 'No connection — changes are kept on this computer and sent when it’s back'}
        onClick={() => void native.syncNow()}
      >
        {info.online ? <Cloud className="size-3.5" /> : <CloudOff className="size-3.5 text-[#F0A35E]" />}
        {info.online ? 'Online' : `Offline${since}`}
        {waiting > 0 && (
          <span className="inline-flex items-center gap-1 text-[#F0A35E]">
            · {syncing ? <RefreshCw className="size-3 animate-spin" /> : null}
            {info.waiting > 0 ? `${info.waiting} to send` : ''}
            {info.failed > 0 ? ` ${info.failed} need attention` : ''}
          </span>
        )}
      </button>
      {hasDrawer && info.userId && !info.locked && <NoSaleButton />}
      <button type="button" className="rb-chip" style={{ height: 22 }} title="This computer: printers, customer display, updates, kiosk, server" aria-label="This computer" onClick={() => navigate('/desktop')}>
        <MonitorCog className="size-3.5" />
        <span className="hidden sm:inline">This computer</span>
        <span className="sr-only sm:hidden">Desktop settings</span>
      </button>
      {!info.kiosk && (
        <div className="ml-1 flex h-full">
          <button type="button" className="rb-win" aria-label="Minimise" onClick={() => void win.minimize()}>
            <Minus className="size-4" />
          </button>
          <button type="button" className="rb-win" aria-label={maximized ? 'Restore' : 'Maximise'} onClick={() => void win.toggleMaximize()}>
            {maximized ? <Copy className="size-3.5" /> : <Square className="size-3.5" />}
          </button>
          <button type="button" className="rb-win rb-close" aria-label="Close" onClick={() => void win.close()}>
            <X className="size-4" />
          </button>
        </div>
      )}
    </div>
  );
}
