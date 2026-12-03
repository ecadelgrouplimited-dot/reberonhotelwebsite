/**
 * "This computer": the settings only the desktop has — the server, the computer's name,
 * kiosk mode, starting with the computer, automatic filing, the offline copy and updates.
 * Reachable before signing in (the server address) from the title bar.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { ArrowLeft, ClipboardCopy, Cloud, CloudOff, FolderOpen, HardDrive, LifeBuoy, Lock, LockOpen, Monitor, RefreshCw, Server, ShieldCheck, Download } from 'lucide-react';
import type { MeDTO } from '@reberon/contracts';
import { ApiError, get, post } from '@/lib/api';
import { Dialog } from '@/components/ui/dialog';
import { disable as autostartOff, enable as autostartOn, isEnabled as autostartIsOn } from '@tauri-apps/plugin-autostart';
import { checkNow, installNow } from '../updater';
import { Button } from '@/components/ui/button';
import { native, type DesktopInfo } from '../native';
import { navigate } from '../shims/navigation';
import { PrintersCard } from './Printers';
import { DisplayCard } from './DisplayCard';
import { FilingCard } from './FilingCard';
import { PoleCard } from './PoleCard';
import { BackupsCard } from './BackupsCard';
import { ConfirmProvider } from '@/components/ui/confirm';

const mb = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const when = (s: string | null) => (s ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Kampala', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(s)) : 'never');

function Card({ icon, title, children, id }: { icon: ReactNode; title: string; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="scroll-mt-12 rounded-xl border border-line bg-surface p-5">
      <h2 className="mb-3 flex items-center gap-2 text-[15px] font-semibold">
        {icon}
        {title}
      </h2>
      {children}
    </section>
  );
}

function Toggle({ on, onChange, label, hint, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; hint: string; disabled?: boolean }) {
  return (
    <label className={`flex items-start justify-between gap-4 py-2 ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
      <span>
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-[12.5px] text-fg-muted">{hint}</span>
      </span>
      <input type="checkbox" className="mt-1 size-4 accent-[var(--accent)]" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/** Outside the House shell, so it brings its own confirm dialogs. */
export function DesktopSettings() {
  return (
    <ConfirmProvider>
      <Settings />
    </ConfirmProvider>
  );
}

function Settings() {
  const [info, setInfo] = useState<DesktopInfo | null>(null);
  const [server, setServer] = useState('');
  const [name, setName] = useState('');
  const [autostart, setAutostart] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  // Kiosk: the computer's settings are locked until someone allowed to manage it unlocks them
  // with their own PIN or password (checked by the server, or offline against this computer).
  const [unlockedUntil, setUnlockedUntil] = useState(0);
  const [asking, setAsking] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  const read = useCallback(async () => {
    const i = await native.info();
    setInfo(i);
    setServer((s) => s || i.server);
    setName((n) => n || i.deviceName);
    setAutostart(await autostartIsOn().catch(() => false));
  }, []);
  useEffect(() => {
    void read();
    const t = setInterval(() => void read(), 5000);
    // A manager changed something from the House: show it at once.
    const onManaged = () => void read();
    window.addEventListener('rb:managed', onManaged);
    return () => {
      clearInterval(t);
      window.removeEventListener('rb:managed', onManaged);
    };
  }, [read]);

  const run = async (key: string, f: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try {
      await f();
      if (ok) toast.success(ok);
      await read();
    } catch (e) {
      toast.error(String(e));
    } finally {
      setBusy(null);
    }
  };

  // Jump to a section: /desktop#printers, #updates, #kiosk, #display… (from search in the House)
  const ready = !!info;
  useEffect(() => {
    if (!ready || !location.hash) return;
    const id = location.hash.slice(1);
    const el = document.getElementById(id) ?? (id === 'kiosk' ? document.getElementById('name') : null);
    if (el) setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
  }, [ready]);

  if (!info) return null;
  const locked = info.kiosk && now >= unlockedUntil;
  // Set by a manager from the House: shown here, changed there (ADR-063).
  const managed = info.managed ?? {};
  const isManaged = (k: string) => k in managed;
  const managedList = [
    isManaged('name') && 'name',
    isManaged('kiosk') && 'kiosk mode',
    isManaged('autostart') && 'starting with the computer',
    isManaged('till') && 'till mode',
    isManaged('printers') && 'printers',
    isManaged('pole') && 'the pole display',
    isManaged('display') && 'the customer display',
  ].filter(Boolean) as string[];
  const ManagedNote = ({ what }: { what: string }) => (
    <p className="mb-3 rounded-lg bg-surface-2 px-3 py-2 text-[12.5px] text-fg-muted">
      Managed by the hotel — {what} is set from the House (Hotel settings → Computers) and can’t be changed here.
    </p>
  );
  return (
    <div className="mx-auto max-w-3xl px-6 py-8">
      <button type="button" className="mb-5 inline-flex items-center gap-1.5 text-sm text-fg-muted hover:text-fg" onClick={() => (history.length > 1 ? history.back() : (location.href = '/'))}>
        <ArrowLeft className="size-4" /> Back
      </button>
      <h1 className="text-2xl font-semibold tracking-tight">This computer</h1>
      <p className="mt-1 text-sm text-fg-muted">
        The House {info.version} · {info.platform} · settings that belong to this computer, not to anyone’s account.
      </p>

      {managedList.length > 0 && (
        <div className="mt-5 rounded-xl border border-info/40 bg-info/5 p-4 text-sm">
          <p className="font-semibold">Managed by the hotel</p>
          <p className="mt-0.5 text-[12.5px] text-fg-muted">
            {managedList.join(', ').replace(/, ([^,]*)$/, ' and $1')} {managedList.length === 1 ? 'is' : 'are'} set for this computer from the House by a manager, and
            {' '}can’t be changed here. Everything else is up to this computer.
          </p>
        </div>
      )}

      {info.kiosk && (
        <div id="kiosk" className={`mt-5 scroll-mt-12 flex flex-wrap items-center gap-3 rounded-xl border p-4 ${locked ? 'border-warning/40 bg-warning/5' : 'border-success/40 bg-success/5'}`}>
          {locked ? <Lock className="size-5 text-warning" /> : <LockOpen className="size-5 text-success" />}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{locked ? 'Shared terminal — settings are locked' : 'Settings unlocked'}</p>
            <p className="text-[12.5px] text-fg-muted">
              {locked
                ? 'Anyone can sync and check for updates. To change printers, the display, the server — or to turn kiosk mode off — a manager unlocks with their PIN or password.'
                : `Locks again in ${Math.max(1, Math.ceil((unlockedUntil - now) / 60_000))} min, or when you leave this screen.`}
            </p>
          </div>
          {locked ? (
            <Button variant="primary" size="sm" icon={<LockOpen className="size-3.5" />} onClick={() => setAsking(true)}>
              Unlock settings
            </Button>
          ) : (
            <Button size="sm" onClick={() => setUnlockedUntil(0)}>
              Lock now
            </Button>
          )}
        </div>
      )}
      <UnlockDialog open={asking} onClose={() => setAsking(false)} onUnlocked={() => { setAsking(false); setUnlockedUntil(Date.now() + 10 * 60_000); setNow(Date.now()); }} />

      <div className="mt-6 grid gap-4">
        <Card icon={info.online ? <Cloud className="size-4 text-success" /> : <CloudOff className="size-4 text-warning" />} title="Connection & sync">
          <p className="text-sm">
            {info.online ? 'Connected to the server.' : 'No connection. Everything you do is kept on this computer, encrypted, and sent once the connection is back — each change exactly once.'}
          </p>
          <p className="mt-1 text-[13px] text-fg-muted">
            {info.waiting} change{info.waiting === 1 ? '' : 's'} waiting to be sent{info.failed ? ` · ${info.failed} refused by the server (review them in the sync centre)` : ''} · last sent {when(info.lastSyncAt)}
          </p>
          <div className="mt-3">
            <Button size="sm" icon={<RefreshCw className="size-3.5" />} loading={busy === 'sync'} onClick={() => void run('sync', async () => {
              const r = await native.syncNow();
              toast.success(r.done ? `Sent ${r.done} change${r.done === 1 ? '' : 's'}` : r.left ? `${r.left} still waiting — the server can’t be reached` : 'Nothing waiting to send');
            })}>
              Sync now
            </Button>
          </div>
        </Card>

        <fieldset disabled={locked} className={`contents ${locked ? '[&_section]:opacity-60' : ''}`} aria-label={locked ? 'Locked while this is a shared terminal' : undefined}>
        <Card id="name" icon={<Monitor className="size-4" />} title="Name and kiosk">
          <label className="block text-sm font-medium" htmlFor="rb-device-name">
            This computer’s name
          </label>
          <p className="text-[12.5px] text-fg-muted">Shown in People &amp; Access → active devices and in the audit log, e.g. “Front Desk PC 1”.</p>
          <div className="mt-2 flex gap-2">
            <input id="rb-device-name" className="h-9 flex-1 rounded-md border border-line bg-[var(--bg)] px-3 text-sm disabled:opacity-60" value={name} maxLength={60} disabled={isManaged('name')} title={isManaged('name') ? 'Set from the House by a manager' : undefined} onChange={(e) => setName(e.target.value)} />
            <Button size="sm" disabled={!name.trim() || name.trim() === info.deviceName} loading={busy === 'name'} onClick={() => void run('name', () => native.setDevice({ name }), 'Name saved')}>
              Save
            </Button>
          </div>
          <div className="mt-3 divide-y divide-line">
            <Toggle
              on={info.kiosk}
              disabled={isManaged('kiosk')}
              label="Shared terminal (kiosk)"
              hint="Full screen, starts with the computer and can’t be closed; its settings need a manager to unlock. The title bar stays, so This computer is always one click away."
              onChange={(v) => void run('kiosk', async () => {
                await native.setDevice({ kiosk: v });
                if (v) await autostartOn();
                if (!v) setUnlockedUntil(0);
              }, v ? 'Kiosk mode is on' : 'Kiosk mode is off — the window can be closed again')}
            />
            <Toggle on={autostart} disabled={isManaged('autostart')} label="Start with the computer" hint="The House opens when this computer starts, so the front desk is ready." onChange={(v) => void run('auto', () => (v ? autostartOn() : autostartOff()))} />
          </div>
        </Card>

        <div id="printers" className="scroll-mt-12">
          {isManaged('printers') && <ManagedNote what="the printers" />}
          <fieldset disabled={isManaged('printers')} className="contents"><PrintersCard /></fieldset>
        </div>

        <div id="display" className="scroll-mt-12">
          {isManaged('display') && <ManagedNote what="the customer display" />}
          <fieldset disabled={isManaged('display')} className="contents"><DisplayCard info={info} onChange={() => void read()} /></fieldset>
        </div>

        <div id="pole" className="scroll-mt-12">
          {isManaged('pole') && <ManagedNote what="the pole display" />}
          <fieldset disabled={isManaged('pole')} className="contents"><PoleCard /></fieldset>
        </div>

        <div id="backups" className="scroll-mt-12"><BackupsCard /></div>

        <div id="filing" className="scroll-mt-12"><FilingCard /></div>

        <Card icon={<HardDrive className="size-4" />} title="Offline copy">
          <p className="text-sm">
            {info.cache.entries ? `${info.cache.entries} saved answers (${mb(info.cache.bytes)}) for ${info.userName ?? 'the person signed in'} · newest ${when(info.cache.newest)}` : 'Nothing saved yet — screens are saved as they are opened.'}
          </p>
          <p className="mt-1 flex items-center gap-1.5 text-[12.5px] text-fg-muted">
            <ShieldCheck className="size-3.5" /> Encrypted on this computer; the key is kept in the system’s credential store. Each person’s copy is separate. Refreshed every 10 minutes while online.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="ghost" loading={busy === 'clear'} onClick={() => void run('clear', () => native.cacheClear(false), 'Offline copy cleared — it fills again as screens are opened')}>
              Clear my offline copy
            </Button>
          </div>
        </Card>

        <Card id="server" icon={<Server className="size-4" />} title="Server">
          <p className="text-[12.5px] text-fg-muted">Where The House’s data lives. Changing it signs everyone out of this computer.</p>
          <div className="mt-2 flex gap-2">
            <input className="h-9 flex-1 rounded-md border border-line bg-[var(--bg)] px-3 font-mono text-[13px]" value={server} onChange={(e) => setServer(e.target.value)} spellCheck={false} />
            <Button size="sm" disabled={server.trim().replace(/\/$/, '') === info.server} loading={busy === 'server'} onClick={() => void run('server', async () => {
              await native.setServer(server);
              location.href = '/login';
            }, 'Server saved')}>
              Test and save
            </Button>
          </div>
        </Card>

        </fieldset>

        <Card id="updates" icon={<Download className="size-4" />} title="Updates">
          <p className="text-sm">Updates are checked when The House starts, every hour and when the connection comes back, and downloaded in the background. They install when you choose — or by themselves when nobody is working (signed out or locked, nothing waiting to sync).</p>
          <Button size="sm" className="mt-3" loading={busy === 'update'} onClick={() => void run('update', async () => {
            const v = await checkNow();
            if (!v) return toast.success(`The House ${info.version} is the latest version`);
            toast.success(`The House ${v} is downloaded and ready`, { duration: 15_000, action: { label: 'Install and restart', onClick: () => void installNow() } });
          })}>
            Check for updates
          </Button>
        </Card>

        <Card id="diagnostics" icon={<LifeBuoy className="size-4" />} title="Diagnostics">
          <p className="text-[12.5px] text-fg-muted">Copies a technical summary of this computer (app version, system, connection, sync queue and printers — never guest names, bookings or tokens) to send to support.</p>
          <Button
            size="sm"
            className="mt-3"
            icon={<ClipboardCopy className="size-3.5" />}
            onClick={() =>
              void run('diag', async () => {
                const [fresh, pr, bk] = await Promise.all([native.info(), native.printersGet().catch(() => null), native.backupsList().catch(() => [])]);
                const report = [
                  `The House Desktop ${fresh.version} (${fresh.platform})`,
                  `Device: ${fresh.deviceName} (${fresh.deviceId})`,
                  `Server: ${fresh.server} (${fresh.online ? 'online' : `offline since ${fresh.offlineSince ?? 'unknown'}`})`,
                  `Kiosk: ${fresh.kiosk ? 'on' : 'off'} · Auto-filing: ${fresh.filing ? 'on' : 'off'} · Customer display: ${fresh.displayAuto ? 'auto' : 'manual'}`,
                  `Sync queue: ${fresh.waiting} waiting · ${fresh.failed} failed · last synced ${fresh.lastSyncAt ?? 'never'}`,
                  `Offline cache: ${fresh.cache.entries} entries (${mb(fresh.cache.bytes)}) · newest ${fresh.cache.newest ?? 'none'}`,
                  `Backups: ${bk.length} encrypted snapshot(s)`,
                  `Printers: ${pr ? pr.settings.printers.map((p) => `${p.name} [${p.target.kind}, ${p.paper}]`).join(', ') || 'none configured' : 'unavailable'}`,
                  `Generated: ${new Date().toISOString()}`,
                ].join('\n');
                await navigator.clipboard.writeText(report);
                toast.success('Support report copied to clipboard');
              })
            }
          >
            Copy a report for support
          </Button>
        </Card>

        <p className="text-[12px] text-fg-subtle">
          Device {info.deviceId} · data in {info.dataFolder}
        </p>
      </div>
    </div>
  );
}

/** A manager's own PIN or password unlocks a kiosk's settings for ten minutes. */
function UnlockDialog({ open, onClose, onUnlocked }: { open: boolean; onClose: () => void; onUnlocked: () => void }) {
  const [me, setMe] = useState<MeDTO | null | 'none'>(null);
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    if (!open) return;
    setSecret('');
    setError(null);
    setMe(null);
    void native.info().then((i) => (i.userId && !i.locked ? get<MeDTO>('/auth/me').then(setMe) : setMe('none'))).catch(() => setMe('none'));
  }, [open]);
  const allowed = me && me !== 'none' && me.permissions.includes('settings:write');
  const unlock = async () => {
    setChecking(true);
    setError(null);
    try {
      await post('/auth/me/verify', { secret, purpose: 'Unlock kiosk settings' });
      onUnlocked();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'That PIN or password is not right');
    } finally {
      setChecking(false);
    }
  };
  return (
    <Dialog open={open} onClose={onClose} size="sm" title="Unlock this computer’s settings" description="For a manager: printers, the display, the server and kiosk mode.">
      {me === null ? (
        <p className="text-sm text-fg-muted">Checking who is signed in…</p>
      ) : me === 'none' ? (
        <div className="grid gap-3 text-sm">
          <p>Nobody is signed in on this computer. A manager signs in first, then comes back here (the gear in the title bar, or search “This computer”).</p>
          <Button variant="primary" onClick={() => (location.href = '/login')}>
            Sign in
          </Button>
        </div>
      ) : !allowed ? (
        <div className="grid gap-3 text-sm">
          <p>
            <b>{me.name}</b> can’t change this computer’s settings. Lock the screen and let a manager sign in, then unlock here.
          </p>
          <Button
            onClick={() => {
              onClose();
              // The lock screen lives in the House: go there, then lock it.
              navigate('/');
              setTimeout(() => window.dispatchEvent(new Event('rb:lock')), 600);
            }}
          >
            Lock the screen
          </Button>
        </div>
      ) : (
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void unlock();
          }}
        >
          <label className="grid gap-1 text-sm">
            <span className="font-medium">{me.name}, your PIN or password</span>
            <input
              autoFocus
              type="password"
              autoComplete="current-password"
              className="h-10 rounded-md border border-line bg-[var(--bg)] px-3 text-sm"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
            />
          </label>
          {error && <p className="text-[12.5px] text-danger">{error}</p>}
          <Button type="submit" variant="primary" loading={checking} disabled={!secret}>
            Unlock for 10 minutes
          </Button>
        </form>
      )}
    </Dialog>
  );
}
