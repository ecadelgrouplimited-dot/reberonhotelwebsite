'use client';
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, BellRing, CalendarDays, CheckCircle2, FileText, Home, LogOut, ScanLine, Search, Settings2, ShieldCheck, Receipt, UserRound } from 'lucide-react';
import type { MeDTO, RoundScanDTO, RoundsAlertPrefsDTO, StaffMeDTO } from '@reberon/contracts';
import { get } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Empty, Pill, Skeleton } from '@/components/ui/bits';
import { ConfirmProvider } from '@/components/ui/confirm';
import { CameraScanDialog } from '@/components/ui/camera-scan';
import { tokenFrom } from '@/components/rounds/capture';
import { DayReportSheet } from '@/components/rounds/day-report';
import { MyRounds } from '@/components/rounds/my-rounds';
import { ReceiptSheet } from '@/components/rounds/receipt';
import { ScanFlow } from '@/components/rounds/scan-flow';
import { ScanPhoto, StatusPill, dayTimeOf } from '@/components/rounds/scan-bits';
import { ScanDetail, TodayBoard } from '@/components/rounds/today-board';
import { MeProvider } from '@/lib/providers';
import { playAlertChime, type SoundTone } from '@/components/shell/live-alerts';
import { LeaveTab, MeTab, RosterTab } from './companion';
import { SOUND_MUTED_KEY } from './setup';
import { SetupTab } from './setup';

type Tab = 'approve' | 'today' | 'receipts' | 'scan' | 'setup' | 'me';
/** Who is signed in: a House account (email) or a staff member with a manager PIN. */
export interface ManagerIdentity {
  id: string;
  name: string;
  permissions: string[];
}
const ymd = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(d);
const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  return m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`;
};

/** Duty Rounds for managers on their phone: confirm at the place, today's board, receipts and reports (ADR-098). */
export function ManagerApp({ me, staff, openToken, onSignOut }: { me: ManagerIdentity; staff?: StaffMeDTO; openToken: string | null; onSignOut: () => void }) {
  const [tab, setTab] = useState<Tab>(openToken ? 'scan' : 'approve');
  const qc = useQueryClient();
  const prefs = useQuery({ queryKey: ['rounds', 'alert-prefs'], queryFn: () => get<RoundsAlertPrefsDTO>('/rounds/alert-prefs'), staleTime: 5 * 60_000 });
  // Alerts: pop-up and chime in the app (the owner's alert rule), and the screens refresh.
  const alertUser = (title: string, body: string, tone?: string) => {
    const p = prefs.data ?? { popup: true, sound: true, tone: 'soft' };
    if (p.popup) toast.warning(title, { description: body, duration: 20_000, action: { label: 'Open', onClick: () => setTab('approve') } });
    if (p.sound && localStorage.getItem(SOUND_MUTED_KEY) !== '1') {
      try {
        playAlertChime((tone ?? p.tone) as SoundTone);
      } catch {
        /* the phone may not allow sound before a tap */
      }
    }
  };
  const alertRef = useRef(alertUser);
  alertRef.current = alertUser;
  useEffect(() => {
    const h = (e: MessageEvent) => {
      if (e.data?.type !== 'push') return;
      void qc.invalidateQueries({ queryKey: ['rounds'] });
      const pl = e.data.payload as { title?: string; body?: string; sound?: string } | undefined;
      alertRef.current(pl?.title ?? 'Duty Rounds', pl?.body ?? '', pl?.sound);
    };
    navigator.serviceWorker?.addEventListener('message', h);
    return () => navigator.serviceWorker?.removeEventListener('message', h);
  }, [qc]);
  const canSetup = me.permissions.includes('rounds:confirm');
  const asMeDTO = { id: me.id, email: '', name: me.name, role: 'MANAGER', avatarUrl: null, permissions: me.permissions } as unknown as MeDTO;
  const waiting = useQuery({ queryKey: ['rounds', 'waiting'], queryFn: () => get<RoundScanDTO[]>('/rounds/waiting'), refetchInterval: 45_000 });
  const count = waiting.data?.length ?? 0;
  // Even without push: a new visit appearing while the app is open still pops up and chimes.
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!waiting.data) return;
    const ids = new Set(waiting.data.map((v) => v.id));
    if (seen.current) {
      const fresh = waiting.data.filter((v) => !seen.current!.has(v.id));
      if (fresh.length) alertRef.current(`${fresh.length} visit${fresh.length === 1 ? '' : 's'} waiting for you`, fresh.map((v) => `${v.checkpointName} · ${v.userName}`).slice(0, 3).join(', '));
    }
    seen.current = ids;
  }, [waiting.data]);
  const tabs: { id: Tab; label: string; icon: React.ReactNode; badge?: number }[] = [
    { id: 'approve', label: 'Approve', icon: <CheckCircle2 className="size-5" />, badge: count },
    { id: 'today', label: 'Today', icon: <Home className="size-5" /> },
    { id: 'receipts', label: 'Receipts', icon: <Receipt className="size-5" /> },
    { id: 'scan', label: 'Scan', icon: <ScanLine className="size-5" /> },
    ...(canSetup ? [{ id: 'setup' as Tab, label: 'Set up', icon: <Settings2 className="size-5" /> }] : []),
    ...(staff ? [{ id: 'me' as Tab, label: 'Me', icon: <UserRound className="size-5" /> }] : []),
  ];
  return (
    <MeProvider me={asMeDTO}>
    <ConfirmProvider>
    <div className="pb-24">
      <header className="mb-4 flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/staff/icon-192.png" alt="" className="size-10 rounded-xl" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[17px] font-bold leading-tight">Hello, {me.name.split(' ')[0]}</p>
          <p className="truncate text-[12.5px] text-fg-muted">{staff ? `${staff.employeeNumber} · Manager` : 'Manager'} · Duty Rounds</p>
        </div>
        <Button variant="ghost" icon={<LogOut className="size-4" />} onClick={onSignOut}>Sign out</Button>
      </header>

      {tab === 'approve' && <ApproveTab visits={waiting.data} loading={waiting.isLoading} />}
      {tab === 'today' && <TodayTab />}
      {tab === 'receipts' && <ReceiptsTab />}
      {tab === 'scan' && <MyRounds key={openToken ?? 'mine'} openToken={openToken} />}
      {tab === 'setup' && <SetupTab />}
      {tab === 'me' && staff && <MyWork onSignOut={onSignOut} />}

      <nav aria-label="Duty Rounds manager" className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 backdrop-blur" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
        <ul className="mx-auto grid max-w-xl" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
          {tabs.map((t) => (
            <li key={t.id}>
              <button type="button" onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined} className={cn('relative flex min-h-16 w-full flex-col items-center justify-center gap-1 text-[10.5px] font-medium', tab === t.id ? 'text-brand' : 'text-fg-muted')}>
                {t.icon}
                {t.label}
                {!!t.badge && <span className="absolute right-[calc(50%-1.6rem)] top-2 grid min-w-4 place-items-center rounded-full bg-warning px-1 text-[10px] font-bold leading-4 text-white">{t.badge > 99 ? '99+' : t.badge}</span>}
              </button>
            </li>
          ))}
        </ul>
      </nav>
    </div>
    </ConfirmProvider>
    </MeProvider>
  );
}

/* ───────── approve ───────── */

function ApproveTab({ visits, loading }: { visits?: RoundScanDTO[]; loading: boolean }) {
  const [camera, setCamera] = useState(false);
  const [open, setOpen] = useState<{ token?: string; checkpointId?: string } | null>(null);
  const [view, setView] = useState<RoundScanDTO | null>(null);
  const groups = new Map<string, RoundScanDTO[]>();
  for (const v of visits ?? []) groups.set(v.checkpointId, [...(groups.get(v.checkpointId) ?? []), v]);
  const list = [...groups.values()].sort((a, b) => a[0]!.scannedAt.localeCompare(b[0]!.scannedAt));
  return (
    <div className="grid gap-4">
      <div className="card grid gap-3 p-4">
        <div>
          <p className="text-[15px] font-semibold">{visits?.length ? `${visits.length} visit${visits.length === 1 ? '' : 's'} waiting for you` : 'Nothing is waiting'}</p>
          <p className="text-[12.5px] text-fg-muted">Go to the place and scan its sticker: you confirm or reject there, with your own photo. Confirmation is always made at the place.</p>
        </div>
        <Button variant="primary" size="touch" icon={<ScanLine className="size-5" />} onClick={() => setCamera(true)}>Scan a sticker to confirm</Button>
      </div>

      {loading ? (
        <Skeleton className="h-48" />
      ) : !list.length ? (
        <Empty icon={<ShieldCheck className="size-4" />} title="All caught up" body="Every visit in the last 7 days has been confirmed or rejected." />
      ) : (
        list.map((g) => {
          const c = g[0]!;
          const problems = g.filter((x) => x.issue).length;
          return (
            <section key={c.checkpointId} className="card overflow-hidden">
              <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-[15px] font-semibold">{c.checkpointName}</p>
                  <p className="truncate text-[12px] text-fg-muted">{c.zone ? `${c.zone} · ` : ''}{g.length} waiting · oldest {ago(c.scannedAt)}</p>
                </div>
                {problems > 0 && <Pill tone="amber"><AlertTriangle className="size-3" /> {problems}</Pill>}
              </div>
              <ul className="divide-y divide-line">
                {g.map((v) => (
                  <li key={v.id}>
                    <button type="button" className="flex w-full items-center gap-3 px-4 py-2.5 text-left" onClick={() => setView(v)}>
                      <ScanPhoto scanId={v.id} className="size-12" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-semibold">{v.userName}</span>
                        <span className="block truncate text-[12px] text-fg-muted">{dayTimeOf(v.scannedAt)} · {v.timing === 'ON_TIME' ? 'on time' : v.timing === 'LATE' ? 'late' : 'extra'} · {v.number}</span>
                      </span>
                      {v.issue && <Pill tone="amber">Problem</Pill>}
                    </button>
                  </li>
                ))}
              </ul>
              <div className="border-t border-line p-3">
                {c.checkpointKind === 'DUTY' ? (
                  <Button variant="primary" size="touch" className="w-full" onClick={() => setOpen({ checkpointId: c.checkpointId })}>Review and confirm</Button>
                ) : (
                  <Button size="touch" className="w-full" icon={<ScanLine className="size-5" />} onClick={() => setCamera(true)}>Scan the sticker at {c.checkpointName}</Button>
                )}
              </div>
            </section>
          );
        })
      )}

      <CameraScanDialog
        open={camera}
        raw
        title="Scan the sticker at the place"
        hint="Hold the phone 15–25 cm from the sticker"
        onClose={() => setCamera(false)}
        onScan={(code) => {
          const t = tokenFrom(code);
          if (!t) return toast.error('That is not a duty-round sticker');
          setCamera(false);
          setOpen({ token: t });
        }}
      />
      {open && <ScanFlow token={open.token} checkpointId={open.checkpointId} onClose={() => setOpen(null)} />}
      {view && <ScanDetail s={view} onClose={() => setView(null)} />}
    </div>
  );
}

/* ───────── today ───────── */

function TodayTab() {
  const [report, setReport] = useState<string | null>(null);
  return (
    <div className="grid gap-4">
      <Button size="touch" icon={<FileText className="size-4" />} onClick={() => setReport(ymd(new Date()))}>Today’s report: print, PDF, share</Button>
      <TodayBoard />
      {report && <DayReportSheet date={report} onClose={() => setReport(null)} />}
    </div>
  );
}

/* ───────── receipts ───────── */

function ReceiptsTab() {
  const [text, setText] = useState('');
  const [from, setFrom] = useState(() => ymd(new Date(Date.now() - 2 * 86_400_000)));
  const [to, setTo] = useState(() => ymd(new Date()));
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [report, setReport] = useState<string | null>(null);
  const byNumber = text.trim().length > 0;
  const q = useQuery({
    queryKey: ['rounds', 'receipts', byNumber ? text.trim() : `${from}|${to}|${status}`],
    queryFn: () => get<RoundScanDTO[]>(byNumber ? `/rounds/scans?q=${encodeURIComponent(text.trim())}` : `/rounds/scans?from=${from}&to=${to}${status ? `&status=${status}` : ''}`),
  });
  const rows = q.data ?? [];
  return (
    <div className="grid gap-3">
      <label className="relative block">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
        <input className="input !min-h-12 pl-9" placeholder="Find a round by number, e.g. RND-26-000123" value={text} onChange={(e) => setText(e.target.value)} inputMode="search" />
      </label>
      {!byNumber && (
        <div className="grid grid-cols-2 gap-2">
          <label className="grid gap-1"><span className="text-[12px] font-medium">From</span><input type="date" className="input" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
          <label className="grid gap-1"><span className="text-[12px] font-medium">To</span><input type="date" className="input" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
          <label className="col-span-2 grid gap-1"><span className="text-[12px] font-medium">Show</span>
            <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All visits</option><option value="SUBMITTED">Waiting to be confirmed</option><option value="CONFIRMED">Confirmed</option><option value="REJECTED">Rejected</option></select>
          </label>
        </div>
      )}
      <div className="flex items-center justify-between">
        <span className="text-[12.5px] text-fg-muted">{rows.length} receipt{rows.length === 1 ? '' : 's'}</span>
        <Button size="sm" variant="secondary" icon={<FileText className="size-3.5" />} onClick={() => setReport(byNumber ? ymd(new Date()) : to)}>Day report for {byNumber ? 'today' : to}</Button>
      </div>
      {q.isLoading ? (
        <Skeleton className="h-48" />
      ) : !rows.length ? (
        <Empty icon={<Receipt className="size-4" />} title="No receipts found" body={byNumber ? 'Check the number.' : 'Nothing was scanned in this period.'} />
      ) : (
        <ul className="card divide-y divide-line overflow-hidden">
          {rows.slice(0, 200).map((s) => (
            <li key={s.id}>
              <button type="button" className="flex w-full items-center gap-3 px-4 py-3 text-left" onClick={() => setOpen(s.id)}>
                <span className="min-w-0 flex-1">
                  <span className="block font-mono text-[12px] font-semibold text-brand">{s.number}</span>
                  <span className="block truncate text-[13.5px] font-semibold">{s.checkpointName}</span>
                  <span className="block truncate text-[12px] text-fg-muted">{s.userName} · {dayTimeOf(s.scannedAt)}</span>
                </span>
                <StatusPill status={s.status} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && <ReceiptSheet scanId={open} onClose={() => setOpen(null)} />}
      {report && <DayReportSheet date={report} onClose={() => setReport(null)} />}
    </div>
  );
}

/** A manager's own work: roster, leave, pay and details (they sign in with the PIN). */
function MyWork({ onSignOut }: { onSignOut: () => void }) {
  const [part, setPart] = useState<'roster' | 'leave' | 'me'>('me');
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="grid auto-cols-fr grid-flow-col gap-1.5 rounded-2xl bg-surface-2 p-1">
        {([['me', 'Details & pay'], ['roster', 'Roster'], ['leave', 'Leave']] as const).map(([k, l]) => (
          <button key={k} type="button" onClick={() => setPart(k)} className={cn('min-h-10 rounded-xl px-2 text-[13px] font-semibold', part === k ? 'bg-surface shadow-xs' : 'text-fg-muted')}>{l}</button>
        ))}
      </div>
      {part === 'roster' && <RosterTab />}
      {part === 'leave' && <LeaveTab />}
      {part === 'me' && <MeTab onSignOut={onSignOut} />}
    </div>
  );
}
