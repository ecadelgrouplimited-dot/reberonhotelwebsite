'use client';
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { BellRing, Check } from 'lucide-react';
import { ROLE_LABELS } from '@reberon/contracts';
import { ApiError, get, patch, post } from '@/lib/api';
import { useCan } from '@/lib/providers';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Pill, Skeleton } from '@/components/ui/bits';
import { playAlertChime } from '@/components/shell/live-alerts';
import type { NotificationRuleDTO } from '@/components/shell/live-alerts';
import { CheckpointsAdmin } from '@/components/rounds/checkpoints-admin';
import { AreasAdmin } from '@/components/rounds/areas-admin';
import { StaffAccess } from '@/components/rounds/staff-access';

type Section = 'checkpoints' | 'areas' | 'people' | 'alerts';
export const SOUND_MUTED_KEY = 'rb.staff.soundMuted';
const b64ToBytes = (s: string) => {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  return Uint8Array.from(atob((s + pad).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
};

/** Set up Duty Rounds from the phone: checkpoints and stickers, who signs in with a PIN, who is alerted (ADR-099). */
export function SetupTab() {
  const can = useCan();
  const manage = can('rounds:manage');
  const people = manage || can('hr:manage');
  const [section, setSection] = useState<Section>(manage ? 'checkpoints' : people ? 'people' : 'alerts');
  const items: { id: Section; label: string; show: boolean }[] = [
    { id: 'checkpoints', label: 'Checkpoints', show: can('rounds:confirm') },
    { id: 'areas', label: 'Areas', show: can('rounds:confirm') },
    { id: 'people', label: 'PINs & phones', show: people },
    { id: 'alerts', label: 'Alerts', show: true },
  ];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="grid auto-cols-fr grid-flow-col gap-1.5 rounded-2xl bg-surface-2 p-1">
        {items.filter((i) => i.show).map((i) => (
          <button key={i.id} type="button" onClick={() => setSection(i.id)} className={cn('min-h-10 rounded-xl px-2 text-[13px] font-semibold', section === i.id ? 'bg-surface shadow-xs' : 'text-fg-muted')}>{i.label}</button>
        ))}
      </div>
      {section === 'checkpoints' && <CheckpointsAdmin />}
      {section === 'areas' && <AreasAdmin />}
      {section === 'people' && <StaffAccess />}
      {section === 'alerts' && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <PushCard />
          {can('settings:write') ? <WhoIsAlerted /> : <p className="card p-4 text-[13px] text-fg-muted">The owner decides who is alerted when a round is missed or a problem is reported.</p>}
        </div>
      )}
    </div>
  );
}

/** Alerts on this phone: a notification when a round is missed or a problem is reported, even with the app closed. */
function PushCard() {
  const [st, setSt] = useState<{ supported: boolean; permission: NotificationPermission | 'unsupported'; subscribed: boolean }>({ supported: false, permission: 'unsupported', subscribed: false });
  const [busy, setBusy] = useState(false);
  const [muted, setMuted] = useState(false);
  useEffect(() => setMuted(localStorage.getItem(SOUND_MUTED_KEY) === '1'), []);
  const read = async () => {
    const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    if (!supported) return setSt({ supported: false, permission: 'unsupported', subscribed: false });
    const reg = await navigator.serviceWorker.getRegistration('/staff');
    setSt({ supported, permission: Notification.permission, subscribed: !!(await reg?.pushManager.getSubscription()) });
  };
  useEffect(() => {
    void read();
  }, []);
  const toggle = async () => {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      if (st.subscribed) {
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          await post('/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => undefined);
          await sub.unsubscribe();
        }
        toast.success('Alerts are off on this phone');
      } else {
        if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked. Allow them in the phone’s settings for this app.');
        const { publicKey } = await get<{ publicKey: string }>('/push/public-key');
        const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) }));
        await post('/push/subscribe', sub.toJSON());
        toast.success('Alerts are on for this phone');
      }
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
      await read();
    }
  };
  return (
    <section className="card grid gap-3 p-4">
      <h2 className="flex items-center gap-2 text-[14px] font-semibold"><BellRing className="size-4" /> Alerts on this phone</h2>
      <p className="text-[13px] text-fg-muted">A notification when a round is missed or staff report a problem, even when the app is closed. It reaches the people chosen below.</p>
      <label className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-line px-3 text-[13px]">
        <span><b>Sound in the app</b><span className="block text-[12px] text-fg-muted">A chime when an alert arrives while the app is open</span></span>
        <input type="checkbox" checked={!muted} onChange={(e) => { localStorage.setItem(SOUND_MUTED_KEY, e.target.checked ? '0' : '1'); setMuted(!e.target.checked); if (e.target.checked) { try { playAlertChime('soft'); } catch { /* needs a tap first */ } } }} />
      </label>
      {!st.supported ? (
        <p className="text-[12.5px] text-fg-muted">This browser cannot show alerts. On an iPhone, add the app to the Home Screen first.</p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {st.subscribed ? <Pill tone="green" dot>On</Pill> : <Pill>Off</Pill>}
          <Button variant={st.subscribed ? 'secondary' : 'primary'} size="touch" loading={busy} onClick={() => void toggle()}>{st.subscribed ? 'Turn off' : 'Turn on'}</Button>
          {st.subscribed && <Button variant="ghost" onClick={() => void post('/push/test').then(() => toast.success('Test sent')).catch((e) => toast.error((e as Error).message))}>Send a test</Button>}
        </div>
      )}
    </section>
  );
}

interface StaffUser { id: string; name: string; role: string; jobTitle: string | null }
interface RulesResponse { rules: NotificationRuleDTO[]; staffUsers: StaffUser[] }
const ROLES = ['OWNER', 'MANAGER', 'DESK', 'HOUSEKEEPING', 'KITCHEN', 'BAR', 'ACCOUNTANT', 'HR', 'GYM'];

function WhoIsAlerted() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['notification-rules'], queryFn: () => get<RulesResponse>('/notification-rules') });
  const rule = q.data?.rules.find((r) => r.id === 'DUTY_ROUNDS');
  const [roles, setRoles] = useState<string[] | null>(null);
  const [users, setUsers] = useState<string[] | null>(null);
  const save = useMutation({
    mutationFn: () => patch('/notification-rules', { rules: q.data!.rules.map((r) => (r.id === 'DUTY_ROUNDS' ? { ...r, roles: roles ?? r.roles, recipientUserIds: users ?? r.recipientUserIds } : r)) }),
    onSuccess: () => {
      toast.success('Saved');
      setRoles(null);
      setUsers(null);
      void qc.invalidateQueries({ queryKey: ['notification-rules'] });
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not save'),
  });
  if (q.isLoading) return <Skeleton className="h-40" />;
  if (!rule || !q.data) return <p className="card p-4 text-[13px] text-fg-muted">Alert rules are not available.</p>;
  const r = roles ?? rule.roles;
  const u = users ?? rule.recipientUserIds;
  const flip = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  return (
    <section className="card grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 p-4">
      <h2 className="text-[14px] font-semibold">Who is alerted</h2>
      <p className="text-[12.5px] text-fg-muted">When a round is missed past its late limit, a problem is reported, or a new phone waits for approval.</p>
      <div>
        <p className="mb-1.5 text-[12px] font-medium">Everyone with the role</p>
        <div className="flex flex-wrap gap-1.5">
          {ROLES.map((x) => (
            <button key={x} type="button" onClick={() => setRoles(flip(r, x))} className={cn('flex min-h-9 items-center gap-1 rounded-xl border px-3 text-[12.5px] font-semibold', r.includes(x) ? 'border-fg bg-fg text-bg' : 'border-line-strong text-fg-muted')}>
              {r.includes(x) && <Check className="size-3.5" />}{(ROLE_LABELS as Record<string, string>)[x] ?? x}
            </button>
          ))}
        </div>
      </div>
      <div>
        <p className="mb-1.5 text-[12px] font-medium">And these people</p>
        <ul className="max-h-60 divide-y divide-line overflow-y-auto rounded-xl border border-line">
          {q.data.staffUsers.map((p) => (
            <li key={p.id}>
              <label className="flex min-h-11 items-center gap-3 px-3 text-[13px]">
                <input type="checkbox" checked={u.includes(p.id)} onChange={() => setUsers(flip(u, p.id))} />
                <span className="min-w-0 flex-1 truncate"><b>{p.name}</b> <span className="text-fg-muted">{p.jobTitle ?? (ROLE_LABELS as Record<string, string>)[p.role] ?? p.role}</span></span>
              </label>
            </li>
          ))}
        </ul>
      </div>
      {(roles || users) && <Button variant="primary" size="touch" loading={save.isPending} onClick={() => save.mutate()}>Save</Button>}
    </section>
  );
}
