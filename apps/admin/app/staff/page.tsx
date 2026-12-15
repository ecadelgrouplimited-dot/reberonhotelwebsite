'use client';
import { useCallback, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, ShieldCheck, WifiOff } from 'lucide-react';
import type { StaffMeDTO } from '@reberon/contracts';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/bits';
import { RoundsClientProvider } from '@/components/rounds/client';
import { Companion } from '@/components/staff/companion';
import { useInstall } from '@/components/staff/shell';
import { StaffError, flushQueue, queuedCount, staffApi, staffClient } from '@/components/rounds/staff-client';

const LAST = 'rb.staff.number';

/** Duty Rounds for people without a House account: employee number and PIN (ADR-096). Nothing else of the House. */
export default function StaffPage() {
  const qc = useQueryClient();
  const [me, setMe] = useState<StaffMeDTO | null | 'loading'>('loading');
  const [openToken, setOpenToken] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(0);

  const flush = useCallback(async () => {
    const r = await flushQueue();
    setWaiting(queuedCount());
    if (r.sent) {
      toast.success(`${r.sent} saved scan${r.sent === 1 ? '' : 's'} sent`);
      void qc.invalidateQueries({ queryKey: ['rounds'] });
    }
    r.refused.forEach((m) => toast.error(`A saved scan was refused: ${m}`, { duration: 10_000 }));
  }, [qc]);

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('t');
    if (t) {
      setOpenToken(t);
      window.history.replaceState(null, '', '/staff');
    }
    setWaiting(queuedCount());
    staffApi
      .me<StaffMeDTO>()
      .then(setMe)
      .catch(() => setMe(null));
    const out = () => setMe(null);
    const online = () => void flush();
    window.addEventListener('rb:staff-signed-out', out);
    window.addEventListener('online', online);
    const queue = () => setWaiting(queuedCount());
    window.addEventListener('rb:staff-queue', queue);
    return () => {
      window.removeEventListener('rb:staff-queue', queue);
      window.removeEventListener('rb:staff-signed-out', out);
      window.removeEventListener('online', online);
    };
  }, [flush]);

  useEffect(() => {
    if (me && me !== 'loading') void flush();
  }, [me, flush]);

  return (
    <main className="mx-auto min-h-dvh max-w-xl px-4 py-5">
      {me === 'loading' ? (
        <Skeleton className="h-72" />
      ) : !me ? (
        <SignIn onIn={setMe} waiting={waiting} />
      ) : (
        <RoundsClientProvider value={staffClient}>
          {waiting > 0 && (
            <p className="mb-3 flex items-center gap-2 rounded-xl border border-warning/50 bg-warning/10 px-3 py-2 text-[13px]">
              <WifiOff className="size-4 text-warning" /> {waiting} scan{waiting === 1 ? '' : 's'} saved on this phone, waiting to be sent.
              <button type="button" className="ml-auto font-semibold underline" onClick={() => void flush()}>Send now</button>
            </p>
          )}
          <Companion
            me={me}
            openToken={openToken}
            onSignOut={async () => {
              await staffApi.logout();
              qc.removeQueries();
              setMe(null);
            }}
          />
        </RoundsClientProvider>
      )}
    </main>
  );
}

function SignIn({ onIn, waiting }: { onIn: (m: StaffMeDTO) => void; waiting: number }) {
  const [number, setNumber] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; waiting: boolean } | null>(null);
  useEffect(() => {
    setNumber(localStorage.getItem(LAST) ?? '');
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      const me = await staffApi.login<StaffMeDTO>(number.trim(), pin);
      localStorage.setItem(LAST, number.trim());
      onIn(me);
    } catch (err) {
      const e2 = err as StaffError;
      setProblem({ text: e2.status === 0 ? 'No connection. Sign in where there is signal.' : e2.message, waiting: e2.code === 'PHONE_WAITING' });
      setPin('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="card mx-auto mt-8 grid max-w-sm gap-4 p-6">
      <div className="flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/staff/icon-192.png" alt="" className="size-14 rounded-2xl" />
        <div>
          <p className="text-[20px] font-bold leading-tight">Duty Rounds</p>
          <p className="text-[13px] text-fg-muted">Reberon Hotel · employee sign-in</p>
        </div>
      </div>
      <label className="grid gap-1.5">
        <span className="text-[12px] font-medium">Employee number</span>
        <input className="input !min-h-12 text-[18px]" value={number} onChange={(e) => setNumber(e.target.value.toUpperCase())} placeholder="REB-EMP-007 or 7" autoComplete="username" autoCapitalize="characters" required />
      </label>
      <label className="grid gap-1.5">
        <span className="text-[12px] font-medium">PIN</span>
        <input className="input !min-h-12 text-center text-[24px] tracking-[0.4em]" type="password" inputMode="numeric" autoComplete="current-password" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} required />
      </label>
      {problem && <p role="alert" className={`rounded-xl px-3 py-2 text-[13px] ${problem.waiting ? 'border border-warning/50 bg-warning/10' : 'bg-danger/10 text-danger'}`}>{problem.text}</p>}
      <Button type="submit" variant="primary" size="touch" loading={busy} disabled={!number.trim() || pin.length < 4}>Sign in</Button>
      {waiting > 0 && <p className="text-[12.5px] text-fg-muted">{waiting} scan{waiting === 1 ? '' : 's'} waiting on this phone will be sent after you sign in.</p>}
      <InstallHint />
      <p className="flex items-center gap-1.5 text-[11.5px] text-fg-subtle"><ShieldCheck className="size-3.5" /> Round scans record your position and a photo, and are checked by a manager.</p>
    </form>
  );
}

function InstallHint() {
  const { installed, canPrompt, ios, install } = useInstall();
  if (installed) return null;
  if (canPrompt) return <Button icon={<Download className="size-4" />} onClick={() => void install()}>Install the app on this phone</Button>;
  if (ios) return <p className="text-[12.5px] text-fg-muted">To install: tap Share, then Add to Home Screen.</p>;
  return null;
}
