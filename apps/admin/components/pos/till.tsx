'use client';
/**
 * Till mode's own bar and the way out of it. In till mode the House shows only the POS, full
 * screen; switching person goes through the lock screen; leaving needs a PIN or password.
 */
import { useEffect, useRef, useState } from 'react';
import { Cloud, CloudOff, Expand, LockKeyhole, LogOut, Monitor, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import { ApiError, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { exitTill, goFullScreen } from '@/lib/till-mode';
import { usePwa } from '@/components/pwa/pwa-provider';

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 10_000);
    return () => clearInterval(t);
  }, []);
  return (
    <span className="font-mono text-[15px] font-semibold tabular">
      {new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Kampala', hour: '2-digit', minute: '2-digit' }).format(now)}
    </span>
  );
}

export function TillBar({ outletName, personName }: { outletName: string; personName: string }) {
  const pwa = usePwa();
  const [leaving, setLeaving] = useState(false);
  const [full, setFull] = useState(true);
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_DESKTOP) return;
    const sync = () => setFull(!!document.fullscreenElement);
    sync();
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  const online = pwa?.online ?? true;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl bg-[var(--sidebar)] px-4 py-2.5 text-white shadow-lg">
      <Monitor className="size-5 text-[#F0A35E]" />
      <div className="mr-auto min-w-0">
        <p className="truncate text-[17px] font-semibold leading-tight">{outletName}</p>
        <p className="flex items-center gap-1.5 text-[12px] text-white/70">
          <UserRound className="size-3.5" /> {personName}
        </p>
      </div>
      <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px]', online ? 'bg-white/10' : 'bg-amber-500/25 text-amber-100')}>
        {online ? <Cloud className="size-3.5" /> : <CloudOff className="size-3.5" />}
        {online ? 'Online' : `Offline${pwa?.pending ? ` · ${pwa.pending} to send` : ''}`}
      </span>
      <Clock />
      {!full && (
        <button type="button" onClick={goFullScreen} className="inline-flex h-11 items-center gap-2 rounded-xl bg-white/10 px-3 text-[13px] font-semibold hover:bg-white/20">
          <Expand className="size-4" /> Full screen
        </button>
      )}
      <button
        type="button"
        onClick={() => window.dispatchEvent(new Event('rb:lock'))}
        className="inline-flex h-11 items-center gap-2 rounded-xl bg-white/10 px-3 text-[13px] font-semibold hover:bg-white/20"
        title="Lock the till — the next person comes back with their PIN"
      >
        <LockKeyhole className="size-4" /> Switch person
      </button>
      <button type="button" onClick={() => setLeaving(true)} className="inline-flex h-11 items-center gap-2 rounded-xl px-3 text-[13px] font-semibold text-white/80 hover:bg-white/10 hover:text-white">
        <LogOut className="size-4" /> Leave till mode
      </button>
      {leaving && <LeaveTill outletName={outletName} onClose={() => setLeaving(false)} />}
    </div>
  );
}

function LeaveTill({ outletName, onClose }: { outletName: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post('/auth/me/verify', { secret, purpose: `Left till mode at ${outletName}` });
      exitTill();
      toast.success('Till mode is off');
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That didn’t work — try again.');
      setSecret('');
    } finally {
      setBusy(false);
    }
  };
  return (
    <dialog ref={ref} onCancel={onClose} onClose={onClose} aria-labelledby="rb-leave-till" className="m-auto w-[min(400px,92vw)] rounded-2xl border border-line bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/50">
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3 p-5">
        <h2 id="rb-leave-till" className="text-base font-semibold">
          Leave till mode
        </h2>
        <p className="text-[13px] text-fg-muted">Enter your PIN or password. The rest of The House comes back on this screen.</p>
        <input
          autoFocus
          type="password"
          inputMode="text"
          autoComplete="current-password"
          className="input !min-h-12 text-center font-mono text-lg tracking-[0.3em]"
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          aria-label="PIN or password"
        />
        {error && (
          <p role="alert" className="text-[13px] text-danger">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="inline-flex h-10 items-center rounded-lg border border-line px-4 text-sm">
            Stay
          </button>
          <button type="submit" disabled={busy || !secret} className="inline-flex h-10 items-center rounded-lg bg-[var(--accent)] px-4 text-sm font-semibold text-white disabled:opacity-50">
            {busy ? 'Checking…' : 'Leave till mode'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
