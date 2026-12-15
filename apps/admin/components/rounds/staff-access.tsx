'use client';
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check, KeyRound, Printer, Search, ShieldAlert, Smartphone, Trash2, X } from 'lucide-react';
import type { RoundsAccessDTO, StaffAccessDTO, StaffPhoneDTO, StaffPinIssuedDTO } from '@reberon/contracts';
import { ApiError, del, get, patch, post } from '@/lib/api';
import { useCan } from '@/lib/providers';
import { cn } from '@/lib/cn';
import { printDocument } from '@/lib/print';
import { Button } from '@/components/ui/button';
import { Pill, Skeleton } from '@/components/ui/bits';
import { Dialog } from '@/components/ui/dialog';
import { TextInput } from '@/components/ui/field';
import { useConfirm } from '@/components/ui/confirm';
import { dayTimeOf } from './scan-bits';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Slips to hand out: the number, the PIN and where to sign in. A PIN is shown once only. */
function slips(rows: StaffPinIssuedDTO[], url: string) {
  return `<div style="display:grid;grid-template-columns:repeat(2,1fr);gap:12px">${rows
    .map(
      (r) => `<div style="border:1.5px dashed #1a1e43;border-radius:10px;padding:14px;break-inside:avoid">
      <div style="font-size:11px;font-weight:700;color:#d76e1b">Duty Rounds sign-in</div>
      <div style="font-size:16px;font-weight:800">${esc(r.name)}</div>
      <div style="margin-top:6px">Employee number <b>${esc(r.employeeNumber)}</b></div>
      <div>PIN <b style="font-size:20px;letter-spacing:3px">${esc(r.pin)}</b></div>
      <div style="margin-top:6px;font-size:11px">On your phone open <b>${esc(url.replace(/^https?:\/\//, ''))}</b></div>
      <div style="font-size:10px;color:#555">Keep your PIN to yourself: scans are recorded in your name.</div>
    </div>`,
    )
    .join('')}</div>`;
}

export function StaffAccess() {
  const can = useCan();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['rounds', 'access'], queryFn: () => get<RoundsAccessDTO>('/rounds/access'), refetchInterval: 30_000 });
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [issued, setIssued] = useState<StaffPinIssuedDTO[] | null>(null);
  const [custom, setCustom] = useState<StaffAccessDTO | null>(null);
  const [days, setDays] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['rounds', 'access'] });
  const oops = (e: unknown) => toast.error(errText(e));

  const gen = useMutation({ mutationFn: (s: { staffId: string; pin?: string }) => post<StaffPinIssuedDTO>(`/rounds/access/${s.staffId}/pin`, s.pin ? { pin: s.pin } : {}), onSuccess: (r) => { setIssued([r]); setCustom(null); refresh(); }, onError: oops });
  const bulk = useMutation({ mutationFn: (ids: string[]) => post<StaffPinIssuedDTO[]>('/rounds/access/pins', { staffIds: ids }), onSuccess: (r) => { setIssued(r); setPicked(new Set()); refresh(); }, onError: oops });
  const remove = useMutation({ mutationFn: (id: string) => del(`/rounds/access/${id}/pin`), onSuccess: () => { toast.success('PIN removed: they can no longer sign in'); refresh(); }, onError: oops });
  const decide = useMutation({ mutationFn: (p: { id: string; status: 'TRUSTED' | 'BLOCKED' }) => patch(`/rounds/access/phones/${p.id}`, { status: p.status }), onSuccess: (_d, v) => { toast.success(v.status === 'TRUSTED' ? 'Phone approved' : 'Phone blocked'); refresh(); }, onError: oops });
  const forget = useMutation({ mutationFn: (id: string) => del(`/rounds/access/phones/${id}`), onSuccess: () => { toast.success('Phone forgotten'); refresh(); }, onError: oops });
  const setRole = useMutation({ mutationFn: (v: { staffId: string; role: 'STAFF' | 'MANAGER' }) => patch(`/rounds/access/${v.staffId}/role`, { role: v.role }), onSuccess: (_d, v) => { toast.success(v.role === 'MANAGER' ? 'Now a Duty Rounds manager' : 'Back to staff'); refresh(); }, onError: oops });
  const saveDays = useMutation({ mutationFn: (n: number) => patch('/rounds/access/settings', { photoDays: n }), onSuccess: () => { toast.success('Saved'); setDays(null); refresh(); }, onError: oops });

  const d = q.data;
  const rows = useMemo(() => {
    const t = search.trim().toLowerCase();
    return (d?.staff ?? []).filter((s) => !t || `${s.name} ${s.employeeNumber} ${s.departmentName ?? ''}`.toLowerCase().includes(t));
  }, [d, search]);
  if (q.isLoading) return <Skeleton className="h-64" />;
  if (!d) return <p className="card p-4 text-[13px] text-danger">{errText(q.error)}</p>;
  const noPin = rows.filter((s) => !s.hasPin);

  return (
    <div className="grid gap-3">
      <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="min-w-0 text-[13px]">
          <p className="font-semibold">Staff without a House account sign in with their employee number and PIN</p>
          <p className="text-fg-muted">On their phone they open <b className="break-all text-fg">{d.signInUrl}</b> and add it to the home screen. It opens Duty Rounds only.</p>
        </div>
        <Button size="sm" variant="secondary" onClick={() => void navigator.clipboard.writeText(d.signInUrl).then(() => toast.success('Address copied'))}>Copy address</Button>
      </div>

      {d.waitingPhones.length > 0 && (
        <section className="card overflow-hidden border-warning/60">
          <p className="flex items-center gap-2 border-b border-line bg-warning/10 px-4 py-2.5 text-[13px] font-semibold"><ShieldAlert className="size-4 text-warning" /> New phones waiting for approval ({d.waitingPhones.length})</p>
          <ul className="divide-y divide-line">
            {d.waitingPhones.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[13px]">
                <span><b>{p.staffName}</b> <span className="text-fg-muted">{p.employeeNumber} · {p.label ?? 'phone'} · first tried {dayTimeOf(p.firstSeenAt)}</span></span>
                <span className="flex gap-1.5">
                  <Button size="sm" variant="primary" icon={<Check className="size-3.5" />} loading={decide.isPending && decide.variables?.id === p.id} onClick={() => decide.mutate({ id: p.id, status: 'TRUSTED' })}>Approve</Button>
                  <Button size="sm" variant="ghost" icon={<X className="size-3.5" />} onClick={() => decide.mutate({ id: p.id, status: 'BLOCKED' })}>Block</Button>
                </span>
              </li>
            ))}
          </ul>
          <p className="border-t border-line px-4 py-2 text-[11.5px] text-fg-muted">Approve only if you know this person changed phones — otherwise someone else may be signing in as them.</p>
        </section>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative w-64 max-w-full">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" />
          <input className="input !min-h-8 !py-1 pl-8 text-[12.5px]" placeholder="Search name, number, department…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search staff" />
        </label>
        <Button size="sm" variant="secondary" icon={<KeyRound className="size-3.5" />} disabled={!picked.size} loading={bulk.isPending} onClick={() => bulk.mutate([...picked])}>Generate PINs for {picked.size || 'selected'}</Button>
        {noPin.length > 0 && <Button size="sm" variant="ghost" onClick={() => setPicked(new Set(noPin.map((s) => s.staffId)))}>Select the {noPin.length} without a PIN</Button>}
      </div>

      <div className="card hidden overflow-x-auto md:block">
        <table className="w-full min-w-[900px] text-left text-[13px]">
          <thead className="border-b border-line bg-surface-2/40 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
            <tr><th className="w-8 px-3 py-2" /><th className="px-3 py-2">Staff</th><th className="px-3 py-2">Number</th><th className="px-3 py-2">Role</th><th className="px-3 py-2">PIN</th><th className="px-3 py-2">Phones</th><th className="px-3 py-2" /></tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((s) => (
              <tr key={s.staffId} className="align-top">
                <td className="px-3 py-2"><input type="checkbox" aria-label={`Pick ${s.name}`} checked={picked.has(s.staffId)} onChange={(e) => { const n = new Set(picked); if (e.target.checked) n.add(s.staffId); else n.delete(s.staffId); setPicked(n); }} /></td>
                <td className="px-3 py-2"><b>{s.name}</b><span className="block text-[11.5px] text-fg-muted">{s.departmentName ?? s.departmentCode} · {s.jobTitle}{s.hasHouseAccount ? ' · has a House account' : ''}</span></td>
                <td className="px-3 py-2 font-mono text-[12px] font-semibold">{s.employeeNumber}</td>
                <td className="px-3 py-2"><RoleSelect s={s} busy={setRole.isPending && setRole.variables?.staffId === s.staffId} onChange={(role) => setRole.mutate({ staffId: s.staffId, role })} /></td>
                <td className="px-3 py-2 text-[12px]">
                  {s.hasPin ? <Pill tone="green" dot>Set</Pill> : <Pill tone="neutral">None</Pill>}
                  {s.lockedUntil && <Pill tone="red" className="ml-1">Locked</Pill>}
                  <span className="block text-[11px] text-fg-subtle">{s.lastSignInAt ? `Last in ${dayTimeOf(s.lastSignInAt)}` : s.hasPin ? 'Never signed in' : ''}</span>
                </td>
                <td className="px-3 py-2">
                  <ul className="grid gap-1">
                    {s.phones.map((p) => <PhoneRow key={p.id} p={p} onDecide={(status) => decide.mutate({ id: p.id, status })} onForget={async () => { if (await confirm({ title: 'Forget this phone?', body: 'The next sign-in from it counts as a new phone.', confirm: 'Forget' })) forget.mutate(p.id); }} />)}
                    {!s.phones.length && <span className="text-[12px] text-fg-subtle">—</span>}
                  </ul>
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right">
                  <Button size="sm" variant={s.hasPin ? 'ghost' : 'secondary'} loading={gen.isPending && gen.variables?.staffId === s.staffId} onClick={async () => { if (!s.hasPin || (await confirm({ title: `New PIN for ${s.name}?`, body: 'Their old PIN stops working and they are signed out.', confirm: 'New PIN' }))) gen.mutate({ staffId: s.staffId }); }}>{s.hasPin ? 'New PIN' : 'Generate PIN'}</Button>
                  <Button size="sm" variant="ghost" onClick={() => setCustom(s)}>Choose</Button>
                  {s.hasPin && <Button size="sm" variant="ghost" aria-label={`Remove PIN of ${s.name}`} icon={<Trash2 className="size-3.5 text-danger" />} onClick={async () => { if (await confirm({ title: `Remove ${s.name}’s PIN?`, body: 'They can no longer sign in to Rounds until a new one is set.', confirm: 'Remove', danger: true })) remove.mutate(s.staffId); }} />}
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={6} className="px-3 py-4 text-center text-fg-muted">No staff match.</td></tr>}
          </tbody>
        </table>
      </div>


      <ul className="grid gap-2.5 md:hidden">
        {rows.map((s) => (
          <li key={s.staffId} className="card grid gap-2 p-3.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[15px] font-semibold leading-tight">{s.name}</p>
                <p className="text-[12px] text-fg-muted">{s.departmentName ?? s.departmentCode} · {s.jobTitle}{s.hasHouseAccount ? ' · House account' : ''}</p>
              </div>
              <span className="font-mono text-[12px] font-semibold">{s.employeeNumber}</span>
            </div>
            <RoleSelect s={s} busy={setRole.isPending && setRole.variables?.staffId === s.staffId} onChange={(role) => setRole.mutate({ staffId: s.staffId, role })} />
            <p className="flex flex-wrap items-center gap-1.5 text-[12px]">
              {s.hasPin ? <Pill tone="green" dot>PIN set</Pill> : <Pill tone="neutral">No PIN</Pill>}
              {s.lockedUntil && <Pill tone="red">Locked</Pill>}
              <span className="text-fg-subtle">{s.lastSignInAt ? `Last in ${dayTimeOf(s.lastSignInAt)}` : s.hasPin ? 'Never signed in' : ''}</span>
            </p>
            {s.phones.length > 0 && (
              <ul className="grid gap-1">
                {s.phones.map((p) => <PhoneRow key={p.id} p={p} onDecide={(status) => decide.mutate({ id: p.id, status })} onForget={async () => { if (await confirm({ title: 'Forget this phone?', body: 'The next sign-in from it counts as a new phone.', confirm: 'Forget' })) forget.mutate(p.id); }} />)}
              </ul>
            )}
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" variant={s.hasPin ? 'secondary' : 'primary'} loading={gen.isPending && gen.variables?.staffId === s.staffId} onClick={async () => { if (!s.hasPin || (await confirm({ title: `New PIN for ${s.name}?`, body: 'Their old PIN stops working and they are signed out.', confirm: 'New PIN' }))) gen.mutate({ staffId: s.staffId }); }}>{s.hasPin ? 'New PIN' : 'Generate PIN'}</Button>
              <Button size="sm" variant="ghost" onClick={() => setCustom(s)}>Choose PIN</Button>
              {s.hasPin && <Button size="sm" variant="ghost" aria-label={`Remove PIN of ${s.name}`} icon={<Trash2 className="size-3.5 text-danger" />} onClick={async () => { if (await confirm({ title: `Remove ${s.name}’s PIN?`, body: 'They can no longer sign in to Rounds until a new one is set.', confirm: 'Remove', danger: true })) remove.mutate(s.staffId); }} />}
            </div>
          </li>
        ))}
        {!rows.length && <li className="card p-4 text-center text-[13px] text-fg-muted">No staff match.</li>}
      </ul>

      {can('rounds:manage') && (
        <div className="card flex flex-wrap items-end gap-3 p-4">
          <TextInput label="Delete scan photos after (days)" inputMode="numeric" value={days ?? String(d.photoDays)} onChange={(e) => setDays(e.target.value.replace(/\D/g, ''))} hint="7 to 365. The scan record itself is kept." />
          {days !== null && <Button size="sm" variant="primary" loading={saveDays.isPending} disabled={Number(days) < 7 || Number(days) > 365} onClick={() => saveDays.mutate(Number(days))}>Save</Button>}
        </div>
      )}

      {issued && (
        <Dialog open onClose={() => setIssued(null)} size="md" title={issued.length === 1 ? 'New PIN' : `${issued.length} new PINs`} description="Shown only now. Print the slips or write them down; they cannot be looked up later."
          footer={<><Button variant="ghost" onClick={() => setIssued(null)}>Done</Button><Button variant="primary" icon={<Printer className="size-3.5" />} onClick={() => void printDocument({ title: 'Duty Rounds sign-in', html: slips(issued, d.signInUrl) })}>Print slips</Button></>}>
          <ul className="grid gap-2">
            {issued.map((r) => (
              <li key={r.staffId} className="flex items-center justify-between gap-3 rounded-xl border border-line px-3 py-2">
                <span className="text-[13px]"><b>{r.name}</b><span className="block font-mono text-[12px] text-fg-muted">{r.employeeNumber}</span></span>
                <span className="font-mono text-2xl font-extrabold tracking-[0.2em]">{r.pin}</span>
              </li>
            ))}
          </ul>
        </Dialog>
      )}
      {custom && <ChoosePin staff={custom} busy={gen.isPending} onClose={() => setCustom(null)} onSave={(pin) => gen.mutate({ staffId: custom.staffId, pin })} />}
    </div>
  );
}

/** Staff scan only; a manager also confirms rounds and sets them up from the phone, signing in with the PIN. */
function RoleSelect({ s, onChange, busy }: { s: StaffAccessDTO; onChange: (r: 'STAFF' | 'MANAGER') => void; busy: boolean }) {
  return (
    <div className="grid gap-0.5">
      <select aria-label={`Rounds role of ${s.name}`} className="input !min-h-8 !w-32 !py-0.5 text-[12.5px]" disabled={busy} value={s.roundsRole} onChange={(e) => onChange(e.target.value as 'STAFF' | 'MANAGER')}>
        <option value="STAFF">Staff</option>
        <option value="MANAGER">Manager</option>
      </select>
      {s.roundsRole === 'STAFF' && s.accountConfirms && <span className="text-[11px] text-fg-subtle">Manager through their House account</span>}
    </div>
  );
}

function PhoneRow({ p, onDecide, onForget }: { p: StaffPhoneDTO; onDecide: (s: 'TRUSTED' | 'BLOCKED') => void; onForget: () => void }) {
  return (
    <li className="flex flex-wrap items-center gap-1.5 text-[12px]">
      <Smartphone className={cn('size-3.5', p.status === 'TRUSTED' ? 'text-success' : p.status === 'WAITING' ? 'text-warning' : 'text-danger')} />
      <span title={`First seen ${dayTimeOf(p.firstSeenAt)}${p.decidedByName ? ` · decided by ${p.decidedByName}` : ''}`}>{p.label ?? 'Phone'} · {p.status.toLowerCase()}</span>
      {p.status !== 'TRUSTED' && <button type="button" className="font-semibold text-accent hover:underline" onClick={() => onDecide('TRUSTED')}>Approve</button>}
      {p.status === 'TRUSTED' && <button type="button" className="text-fg-muted hover:underline" onClick={() => onDecide('BLOCKED')}>Block</button>}
      <button type="button" className="text-fg-subtle hover:underline" onClick={onForget}>Forget</button>
    </li>
  );
}

function ChoosePin({ staff, busy, onClose, onSave }: { staff: StaffAccessDTO; busy: boolean; onClose: () => void; onSave: (pin: string) => void }) {
  const [pin, setPin] = useState('');
  return (
    <Dialog open onClose={onClose} size="sm" title={`PIN for ${staff.name}`} description="4 to 6 digits. Easy ones (1111, 1234, years) are refused."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!/^\d{4,6}$/.test(pin)} onClick={() => onSave(pin)}>Set PIN</Button></>}>
      <TextInput label="PIN" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} />
    </Dialog>
  );
}
