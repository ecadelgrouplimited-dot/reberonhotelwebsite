'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CalendarDays, ClipboardCheck, Download, FileText, Home, Lock, LogOut, Megaphone, Palmtree, Phone, Share, Smartphone, UserRound, Wallet } from 'lucide-react';
import type { MyDocumentDTO, MyLeavePageDTO, MyNoticeDTO, MyPayslipDTO, MyProfileDTO, MyShiftDTO, MyShiftsDTO, StaffMeDTO } from '@reberon/contracts';
import { cn } from '@/lib/cn';
import { money } from '@/lib/money';
import { Button } from '@/components/ui/button';
import { Empty, Pill, Skeleton } from '@/components/ui/bits';
import { MyRounds } from '@/components/rounds/my-rounds';
import { StaffError, staffApi, staffClient } from '@/components/rounds/staff-client';
import { useInstall } from './shell';

type Tab = 'home' | 'rounds' | 'roster' | 'leave' | 'me';
const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: 'home', label: 'Home', icon: <Home className="size-5" /> },
  { id: 'rounds', label: 'Rounds', icon: <ClipboardCheck className="size-5" /> },
  { id: 'roster', label: 'Roster', icon: <CalendarDays className="size-5" /> },
  { id: 'leave', label: 'Leave', icon: <Palmtree className="size-5" /> },
  { id: 'me', label: 'Me', icon: <UserRound className="size-5" /> },
];

const TZ = 'Africa/Kampala';
const day = (iso: string, long = false) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: long ? 'long' : 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const dateFull = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const clock = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: TZ }) : null);
const words = (v: string) => v.toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const month = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
function tenure(from: string) {
  const a = new Date(from);
  const b = new Date();
  let m = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth();
  if (b.getDate() < a.getDate()) m -= 1;
  if (m < 1) return 'Less than a month';
  const y = Math.floor(m / 12);
  return [y ? `${y} year${y === 1 ? '' : 's'}` : '', m % 12 ? `${m % 12} month${m % 12 === 1 ? '' : 's'}` : ''].filter(Boolean).join(' ');
}

const useGet = <T,>(key: string, path: string) => useQuery({ queryKey: ['staff', key], queryFn: () => staffClient.get<T>(path), staleTime: 30_000 });

/** Duty Rounds, the employee's companion: rounds, roster, leave, pay, notices, documents (all of it just their own). */
export function Companion({ me, openToken, onSignOut }: { me: StaffMeDTO; openToken: string | null; onSignOut: () => void }) {
  const [tab, setTab] = useState<Tab>(openToken ? 'rounds' : 'home');
  useEffect(() => {
    if (openToken) setTab('rounds');
  }, [openToken]);
  return (
    <div className="pb-24">
      <header className="mb-4 flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/staff/icon-192.png" alt="" className="size-10 rounded-xl" />
        <div className="min-w-0">
          <p className="truncate text-[17px] font-bold leading-tight">Hello, {me.firstName}</p>
          <p className="truncate text-[12.5px] text-fg-muted">{me.employeeNumber}{me.departmentName ? ` · ${me.departmentName}` : ''}</p>
        </div>
      </header>

      {tab === 'home' && <HomeTab onGo={setTab} />}
      {tab === 'rounds' && <MyRounds key={openToken ?? 'mine'} openToken={openToken} />}
      {tab === 'roster' && <RosterTab />}
      {tab === 'leave' && <LeaveTab />}
      {tab === 'me' && <MeTab onSignOut={onSignOut} />}

      <nav aria-label="Duty Rounds" className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 backdrop-blur" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
        <ul className="mx-auto grid max-w-xl grid-cols-5">
          {TABS.map((t) => (
            <li key={t.id}>
              <button type="button" onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined} className={cn('flex min-h-16 w-full flex-col items-center justify-center gap-1 text-[11px] font-medium', tab === t.id ? 'text-brand' : 'text-fg-muted')}>
                {t.icon}
                {t.label}
              </button>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

/* ───────── pieces ───────── */

function Card({ title, icon, children, action }: { title?: string; icon?: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="card grid gap-3 p-4">
      {(title || action) && (
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-[14px] font-semibold">{icon}{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}
const Row = ({ k, v }: { k: string; v: ReactNode }) =>
  v ? (
    <div className="flex items-start justify-between gap-4 text-[13.5px]">
      <span className="shrink-0 text-fg-muted">{k}</span>
      <span className="text-right font-medium [overflow-wrap:anywhere]">{v}</span>
    </div>
  ) : null;

function InstallCard() {
  const { installed, canPrompt, ios, install } = useInstall();
  if (installed || (!canPrompt && !ios)) return null;
  return (
    <Card title="Put Duty Rounds on your phone" icon={<Smartphone className="size-4" />}>
      <p className="text-[13px] text-fg-muted">Open it from your home screen like any other app, with no browser bars.</p>
      {canPrompt ? (
        <Button variant="primary" size="touch" icon={<Download className="size-4" />} onClick={() => void install()}>Install</Button>
      ) : (
        <p className="flex flex-wrap items-center gap-1.5 text-[13px]">Tap <Share className="size-4" /> <b>Share</b>, then <b>Add to Home Screen</b>.</p>
      )}
    </Card>
  );
}

const SHIFT_TONE: Record<string, 'green' | 'amber' | 'red' | 'neutral'> = { PRESENT: 'green', LATE: 'amber', ABSENT: 'red', ON_LEAVE: 'neutral', EXCUSED: 'neutral', SCHEDULED: 'neutral' };
function shiftLine(s: MyShiftDTO) {
  return s.shiftType === 'OFF' ? 'Day off' : `${words(s.shiftType)}${s.start && s.end ? ` · ${s.start}–${s.end}` : ''}`;
}

/* ───────── home ───────── */

function HomeTab({ onGo }: { onGo: (t: Tab) => void }) {
  const shifts = useGet<MyShiftsDTO>('shifts', '/shifts');
  const leave = useGet<MyLeavePageDTO>('leave', '/leave');
  const notices = useGet<MyNoticeDTO[]>('notices', '/notices');
  const today = shifts.data?.upcoming.find((s) => s.date === shifts.data?.today);
  const next = shifts.data?.upcoming.find((s) => s.date !== shifts.data?.today && s.shiftType !== 'OFF');
  return (
    <div className="grid gap-4">
      <Card title="Today" icon={<CalendarDays className="size-4" />}>
        {shifts.isLoading ? (
          <Skeleton className="h-10" />
        ) : today ? (
          <div className="grid gap-1">
            <p className="text-[16px] font-semibold">{shiftLine(today)}</p>
            <p className="text-[13px] text-fg-muted">
              {today.checkIn ? `Clocked in ${clock(today.checkIn)}` : 'Not clocked in yet'}
              {today.checkOut ? ` · out ${clock(today.checkOut)}` : ''}
            </p>
          </div>
        ) : (
          <p className="text-[13.5px] text-fg-muted">Nothing on the roster for you today.</p>
        )}
        {next && <p className="border-t border-line pt-2 text-[13px] text-fg-muted">Next: <b className="text-fg">{day(next.date, true)}</b> · {shiftLine(next)}</p>}
        <div className="grid grid-cols-2 gap-2">
          <Button variant="primary" size="touch" icon={<ClipboardCheck className="size-5" />} onClick={() => onGo('rounds')}>My rounds</Button>
          <Button size="touch" icon={<CalendarDays className="size-5" />} onClick={() => onGo('roster')}>Roster</Button>
        </div>
      </Card>

      {leave.data && (
        <button type="button" onClick={() => onGo('leave')} className="card flex items-center justify-between gap-3 p-4 text-left">
          <span>
            <span className="block text-[14px] font-semibold">Annual leave left</span>
            <span className="text-[12.5px] text-fg-muted">{leave.data.annual.taken} taken{leave.data.annual.pending ? ` · ${leave.data.annual.pending} waiting for approval` : ''}</span>
          </span>
          <span className="text-[26px] font-bold">{leave.data.annual.left}<span className="ml-1 text-[12px] font-medium text-fg-muted">days</span></span>
        </button>
      )}

      <Card title="Notices" icon={<Megaphone className="size-4" />} action={<button type="button" className="text-[12.5px] font-semibold underline" onClick={() => onGo('me')}>All</button>}>
        {notices.isLoading ? <Skeleton className="h-16" /> : <NoticeList items={(notices.data ?? []).slice(0, 3)} />}
      </Card>
      <InstallCard />
    </div>
  );
}

function NoticeList({ items }: { items: MyNoticeDTO[] }) {
  if (!items.length) return <p className="text-[13.5px] text-fg-muted">No notices.</p>;
  return (
    <ul className="grid gap-3">
      {items.map((n) => (
        <li key={n.id} className="grid gap-0.5">
          <p className="flex flex-wrap items-center gap-2 text-[14px] font-semibold">
            {n.title}
            {n.pinned && <Pill>Pinned</Pill>}
            {n.priority === 'URGENT' && <Pill tone="red">Urgent</Pill>}
          </p>
          <p className="whitespace-pre-wrap text-[13.5px]">{n.body}</p>
          <p className="text-[11.5px] text-fg-subtle">{n.authorName} · {dateFull(n.createdAt.slice(0, 10))}</p>
        </li>
      ))}
    </ul>
  );
}

/* ───────── roster ───────── */

export function RosterTab() {
  const q = useGet<MyShiftsDTO>('shifts', '/shifts');
  const d = q.data;
  if (q.isLoading) return <Skeleton className="h-64" />;
  if (!d) return <Empty title="Roster not available" body="Connect to the internet and try again." />;
  const Item = ({ s }: { s: MyShiftDTO }) => (
    <li className="flex items-center justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <p className="text-[14px] font-semibold">{day(s.date, true)}{s.date === d.today ? ' · today' : ''}</p>
        <p className="text-[12.5px] text-fg-muted">{shiftLine(s)}{s.checkIn ? ` · in ${clock(s.checkIn)}` : ''}{s.checkOut ? ` out ${clock(s.checkOut)}` : ''}</p>
        {s.notes && <p className="text-[12px] text-fg-subtle">{s.notes}</p>}
      </div>
      {s.status !== 'SCHEDULED' && <Pill tone={SHIFT_TONE[s.status] ?? 'neutral'}>{words(s.status)}</Pill>}
    </li>
  );
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-4 gap-2 text-center">
        {[['Worked', d.month.worked], ['Late', d.month.late], ['Absent', d.month.absent], ['Off', d.month.off]].map(([k, v]) => (
          <div key={k} className="card p-3">
            <p className="text-[22px] font-bold">{v}</p>
            <p className="text-[11.5px] text-fg-muted">{k}</p>
          </div>
        ))}
      </div>
      <p className="-mt-2 text-center text-[11.5px] text-fg-subtle">This month so far</p>
      <Card title="Coming up · next 2 weeks">
        {d.upcoming.length ? <ul className="divide-y divide-line">{d.upcoming.map((s) => <Item key={s.id} s={s} />)}</ul> : <p className="text-[13.5px] text-fg-muted">Nothing rostered yet.</p>}
      </Card>
      <Card title="Last 30 days">
        {d.recent.length ? <ul className="divide-y divide-line">{d.recent.map((s) => <Item key={s.id} s={s} />)}</ul> : <p className="text-[13.5px] text-fg-muted">No shifts recorded.</p>}
      </Card>
    </div>
  );
}

/* ───────── leave ───────── */

const LEAVE_TYPES = ['ANNUAL', 'SICK', 'COMPASSIONATE', 'STUDY', 'UNPAID', 'MATERNITY', 'PATERNITY'];
const LEAVE_TONE: Record<string, 'green' | 'amber' | 'red' | 'neutral'> = { APPROVED: 'green', PENDING: 'amber', REJECTED: 'red', CANCELLED: 'neutral' };

export function LeaveTab() {
  const qc = useQueryClient();
  const q = useGet<MyLeavePageDTO>('leave', '/leave');
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ leaveType: 'ANNUAL', startDate: '', endDate: '', reason: '' });
  const send = useMutation({
    mutationFn: () => staffApi.post('/leave', { ...f, endDate: f.endDate || f.startDate }),
    onSuccess: () => {
      toast.success('Request sent to HR');
      setOpen(false);
      setF({ leaveType: 'ANNUAL', startDate: '', endDate: '', reason: '' });
      void qc.invalidateQueries({ queryKey: ['staff', 'leave'] });
    },
    onError: (e) => toast.error((e as StaffError).message),
  });
  const withdraw = useMutation({
    mutationFn: (id: string) => staffApi.del(`/leave/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['staff', 'leave'] }),
    onError: (e) => toast.error((e as StaffError).message),
  });
  const d = q.data;
  if (q.isLoading) return <Skeleton className="h-64" />;
  return (
    <div className="grid gap-4">
      {d && (
        <Card title={`Annual leave ${d.year}`} icon={<Palmtree className="size-4" />}>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div><p className="text-[26px] font-bold">{d.annual.left}</p><p className="text-[11.5px] text-fg-muted">left</p></div>
            <div><p className="text-[26px] font-bold">{d.annual.taken}</p><p className="text-[11.5px] text-fg-muted">taken</p></div>
            <div><p className="text-[26px] font-bold">{d.annual.pending}</p><p className="text-[11.5px] text-fg-muted">waiting</p></div>
          </div>
          <p className="text-[12px] text-fg-subtle">Out of {d.annual.entitled} days this year.</p>
        </Card>
      )}
      {open ? (
        <form
          className="card grid gap-3 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            send.mutate();
          }}
        >
          <h2 className="text-[14px] font-semibold">Ask for leave</h2>
          <label className="grid gap-1.5"><span className="text-[12px] font-medium">Kind</span>
            <select className="input !min-h-12" value={f.leaveType} onChange={(e) => setF({ ...f, leaveType: e.target.value })}>{LEAVE_TYPES.map((t) => <option key={t} value={t}>{words(t)}</option>)}</select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1.5"><span className="text-[12px] font-medium">First day</span><input type="date" className="input !min-h-12" required value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value, endDate: f.endDate && f.endDate < e.target.value ? e.target.value : f.endDate })} /></label>
            <label className="grid gap-1.5"><span className="text-[12px] font-medium">Last day</span><input type="date" className="input !min-h-12" min={f.startDate} value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></label>
          </div>
          <label className="grid gap-1.5"><span className="text-[12px] font-medium">Reason</span><textarea className="input min-h-20" required minLength={3} maxLength={500} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></label>
          <div className="grid grid-cols-2 gap-2">
            <Button size="touch" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" size="touch" loading={send.isPending} disabled={!f.startDate || f.reason.trim().length < 3}>Send to HR</Button>
          </div>
        </form>
      ) : (
        <Button variant="primary" size="touch" onClick={() => setOpen(true)}>Ask for leave</Button>
      )}
      <Card title="My requests">
        {d?.requests.length ? (
          <ul className="divide-y divide-line">
            {d.requests.map((r) => (
              <li key={r.id} className="grid gap-1 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[14px] font-semibold">{words(r.leaveType)} · {r.daysCount} day{r.daysCount === 1 ? '' : 's'}</p>
                  <Pill tone={LEAVE_TONE[r.status] ?? 'neutral'}>{words(r.status)}</Pill>
                </div>
                <p className="text-[12.5px] text-fg-muted">{dateFull(r.startDate)}{r.endDate !== r.startDate ? ` → ${dateFull(r.endDate)}` : ''}</p>
                {r.reviewNotes && <p className="text-[12.5px]">{r.reviewedByName ? `${r.reviewedByName}: ` : ''}{r.reviewNotes}</p>}
                {r.status === 'PENDING' && <button type="button" className="justify-self-start text-[12.5px] font-semibold underline" onClick={() => withdraw.mutate(r.id)}>Withdraw</button>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[13.5px] text-fg-muted">No leave requests yet.</p>
        )}
      </Card>
    </div>
  );
}

/* ───────── me ───────── */

export function MeTab({ onSignOut }: { onSignOut: () => void }) {
  const p = useGet<MyProfileDTO>('profile', '/profile');
  const docs = useGet<MyDocumentDTO[]>('documents', '/documents');
  const notices = useGet<MyNoticeDTO[]>('notices', '/notices');
  const d = p.data;
  return (
    <div className="grid gap-4">
      {p.isLoading ? (
        <Skeleton className="h-64" />
      ) : d ? (
        <>
          <Card title="My employment" icon={<UserRound className="size-4" />}>
            <div>
              <p className="text-[18px] font-bold leading-tight">{d.name}</p>
              <p className="text-[13px] text-fg-muted">{d.jobTitle}</p>
            </div>
            <Row k="Employee number" v={d.employeeNumber} />
            <Row k="Department" v={d.departmentName} />
            <Row k="Employment" v={words(d.employmentType)} />
            <Row k="Status" v={words(d.status)} />
            <Row k="Joined" v={`${dateFull(d.dateJoined)} · ${tenure(d.dateJoined)}`} />
            <Row k="Contract ends" v={d.contractEndDate ? dateFull(d.contractEndDate) : null} />
          </Card>
          <Card title="Contact on file" icon={<Phone className="size-4" />}>
            <Row k="Phone" v={d.phone} />
            <Row k="Other phone" v={d.alternatePhone} />
            <Row k="Email" v={d.email} />
            <Row k="Address" v={d.address} />
            <Row k="Date of birth" v={d.dateOfBirth ? dateFull(d.dateOfBirth) : null} />
            <Row k="National ID" v={d.nationalId} />
            <Row k="Emergency contact" v={`${d.emergencyContact.name} (${words(d.emergencyContact.relation)}) · ${d.emergencyContact.phone}`} />
            <p className="text-[12px] text-fg-subtle">Something wrong or changed? Tell HR; they update it for you.</p>
          </Card>
        </>
      ) : (
        <Empty title="Not available" body="Connect to the internet and try again." />
      )}

      <PayCard profile={d} />

      <Card title="My documents" icon={<FileText className="size-4" />}>
        {docs.data?.length ? (
          <ul className="divide-y divide-line">
            {docs.data.map((x) => (
              <li key={x.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-[14px] font-semibold">{x.title}</p>
                  <p className="text-[12.5px] text-fg-muted">{words(x.kind)}{x.expiryDate ? ` · ${x.expired ? 'expired' : 'valid until'} ${dateFull(x.expiryDate)}` : ''}</p>
                </div>
                {x.expired && <Pill tone="red">Expired</Pill>}
                {x.url && <a href={x.url} target="_blank" rel="noreferrer" className="text-[13px] font-semibold underline">Open</a>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[13.5px] text-fg-muted">HR has not filed any documents for you.</p>
        )}
      </Card>

      <Card title="All notices" icon={<Megaphone className="size-4" />}>
        <NoticeList items={notices.data ?? []} />
      </Card>

      <ChangePin />
      <InstallCard />
      <Button size="touch" icon={<LogOut className="size-4" />} onClick={onSignOut}>Sign out</Button>
      <p className="text-center text-[11.5px] text-fg-subtle">Duty Rounds · Reberon Hotel</p>
    </div>
  );
}

function PayCard({ profile }: { profile?: MyProfileDTO }) {
  const [state, setState] = useState<'locked' | 'asking' | 'open'>('locked');
  const [pin, setPin] = useState('');
  const [data, setData] = useState<{ payslips: MyPayslipDTO[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [which, setWhich] = useState<string | null>(null);

  // The salary is not kept on the screen when the app goes to the background.
  useEffect(() => {
    const hide = () => {
      if (document.visibilityState === 'hidden') lock();
    };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, []);
  const lock = () => {
    setData(null);
    setState('locked');
    setPin('');
    void staffApi.post('/pay/lock').catch(() => undefined);
  };
  const unlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      await staffApi.post('/pay/unlock', { pin });
      setData(await staffApi.get<{ payslips: MyPayslipDTO[] }>('/pay'));
      setState('open');
      setPin('');
    } catch (x) {
      setErr((x as StaffError).status === 0 ? 'No connection.' : (x as StaffError).message);
      setPin('');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="My pay" icon={<Wallet className="size-4" />} action={state === 'open' ? <button type="button" className="flex items-center gap-1 text-[12.5px] font-semibold underline" onClick={lock}><Lock className="size-3.5" />Hide</button> : undefined}>
      {state === 'locked' && (
        <>
          <p className="text-[13.5px] text-fg-muted">Payslips and bank details. We ask for your PIN each time.</p>
          <Button size="touch" icon={<Lock className="size-4" />} onClick={() => setState('asking')}>Show my pay</Button>
        </>
      )}
      {state === 'asking' && (
        <form onSubmit={unlock} className="grid gap-3">
          <label className="grid gap-1.5"><span className="text-[12px] font-medium">Your PIN</span>
            <input autoFocus className="input !min-h-12 text-center text-[22px] tracking-[0.4em]" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} />
          </label>
          {err && <p role="alert" className="rounded-xl bg-danger/10 px-3 py-2 text-[13px] text-danger">{err}</p>}
          <div className="grid grid-cols-2 gap-2">
            <Button size="touch" onClick={() => { setState('locked'); setErr(''); setPin(''); }}>Cancel</Button>
            <Button type="submit" variant="primary" size="touch" loading={busy} disabled={pin.length < 4}>Show</Button>
          </div>
        </form>
      )}
      {state === 'open' && data && (
        <>
          {profile && (
            <div className="rounded-xl bg-surface-2 p-3">
              <Row k="Paid by" v={profile.paidBy} />
              <Row k="Bank" v={profile.bankName} />
              <Row k="Account" v={profile.account} />
              <Row k="NSSF number" v={profile.nssfNumber} />
              <Row k="TIN" v={profile.tinNumber} />
            </div>
          )}
          {data.payslips.length ? (
            <ul className="divide-y divide-line">
              {data.payslips.map((s) => (
                <li key={s.periodMonth} className="py-2.5">
                  <button type="button" className="flex w-full items-center justify-between gap-3 text-left" onClick={() => setWhich(which === s.periodMonth ? null : s.periodMonth)}>
                    <span>
                      <span className="block text-[14px] font-semibold">{month(s.periodMonth)}</span>
                      <span className="text-[12px] text-fg-muted">{s.status === 'PAID' ? `Paid${s.paidAt ? ` ${dateFull(s.paidAt.slice(0, 10))}` : ''}` : 'Approved, not yet paid'}</span>
                    </span>
                    <span className="text-[15px] font-bold">{money(s.netSalaryMinor, s.currency)}</span>
                  </button>
                  {which === s.periodMonth && (
                    <div className="mt-2 grid gap-1 rounded-xl bg-surface-2 p-3">
                      <Row k="Basic salary" v={money(s.baseSalaryMinor, s.currency)} />
                      {s.overtimeMinor !== '0' && <Row k="Overtime" v={money(s.overtimeMinor, s.currency)} />}
                      {s.allowancesMinor !== '0' && <Row k="Allowances" v={money(s.allowancesMinor, s.currency)} />}
                      <Row k="Gross pay" v={money(s.grossSalaryMinor, s.currency)} />
                      <Row k="PAYE tax" v={`− ${money(s.payeTaxMinor, s.currency)}`} />
                      <Row k="NSSF (5%)" v={`− ${money(s.nssfEmployeeMinor, s.currency)}`} />
                      {s.advancesDeductionMinor !== '0' && <Row k="Advance recovered" v={`− ${money(s.advancesDeductionMinor, s.currency)}`} />}
                      {s.otherDeductionsMinor !== '0' && <Row k="Other deductions" v={`− ${money(s.otherDeductionsMinor, s.currency)}`} />}
                      <div className="mt-1 border-t border-line pt-2"><Row k="Net pay" v={<b>{money(s.netSalaryMinor, s.currency)}</b>} /></div>
                      <Row k="Reference" v={s.paymentReference} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13.5px] text-fg-muted">No payslips yet.</p>
          )}
        </>
      )}
    </Card>
  );
}

function ChangePin() {
  const [open, setOpen] = useState(false);
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 6);
  if (!open) return <Button size="touch" icon={<Lock className="size-4" />} onClick={() => setOpen(true)}>Change my PIN</Button>;
  return (
    <form
      className="card grid gap-3 p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setErr('');
        try {
          await staffApi.post('/pin', { current: cur, next });
          toast.success('PIN changed. Other phones are signed out.');
          setOpen(false);
          setCur('');
          setNext('');
        } catch (x) {
          setErr((x as StaffError).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2 className="text-[14px] font-semibold">Change my PIN</h2>
      <label className="grid gap-1.5"><span className="text-[12px] font-medium">Current PIN</span><input className="input !min-h-12 text-center text-[22px] tracking-[0.4em]" type="password" inputMode="numeric" autoComplete="current-password" value={cur} onChange={(e) => setCur(digits(e.target.value))} /></label>
      <label className="grid gap-1.5"><span className="text-[12px] font-medium">New PIN (4 to 6 digits)</span><input className="input !min-h-12 text-center text-[22px] tracking-[0.4em]" type="password" inputMode="numeric" autoComplete="new-password" value={next} onChange={(e) => setNext(digits(e.target.value))} /></label>
      {err && <p role="alert" className="rounded-xl bg-danger/10 px-3 py-2 text-[13px] text-danger">{err}</p>}
      <div className="grid grid-cols-2 gap-2">
        <Button size="touch" onClick={() => { setOpen(false); setErr(''); }}>Cancel</Button>
        <Button type="submit" variant="primary" size="touch" loading={busy} disabled={cur.length < 4 || next.length < 4}>Save</Button>
      </div>
    </form>
  );
}
