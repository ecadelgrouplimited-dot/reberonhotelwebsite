'use client';
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Camera, Plus, Search, X } from 'lucide-react';
import {
  OCCASION_PAY_LABELS, OCCASION_PAY_METHODS, OCCASION_STATUSES, OCCASION_STATUS_LABELS, depositDue, linesTotal, normalizeReservationNumber, readMoneyMessage,
  type GuestMenuPublicDTO, type OccasionAdminDTO, type OccasionLine, type OccasionPayMethod, type OccasionReservationAdminDTO,
} from '@reberon/contracts';
import { ApiError, patch, post } from '@/lib/api';
import { money } from '@/lib/money';
import { dateTime } from '@/lib/format';
import { useCan } from '@/lib/providers';
import type { ExportSpec } from '@/lib/export';
import { cn } from '@/lib/cn';
import { Empty, Pill } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { CameraScanDialog, cameraScanAvailable } from '@/components/ui/camera-scan';
import { useConfirm } from '@/components/ui/confirm';
import { Dialog } from '@/components/ui/dialog';
import { ExportMenu } from '@/components/ui/export-menu';
import { SelectInput, TextArea, TextInput } from '@/components/ui/field';
import { dayDate, payState, STATUS_TONES } from './shared';

type Row = OccasionReservationAdminDTO;
const lineName = (l: Pick<OccasionLine, 'name' | 'detail'>) => (l.detail ? `${l.name} (${l.detail})` : l.name);
const keyOf = (l: Pick<OccasionLine, 'kind' | 'id' | 'priceIdx'>) => `${l.kind}:${l.id}:${l.priceIdx}`;
const failed = (e: unknown) => {
  const a = e as ApiError;
  toast.error(a.message);
};

export function ReservationsTab({ o, rows, error, openId, setOpenId, onChanged }: { o: OccasionAdminDTO; rows: Row[] | undefined; error: Error | null; openId: string | null; setOpenId: (id: string | null) => void; onChanged: () => void }) {
  const [q, setQ] = useState('');
  const [day, setDay] = useState('');
  const [status, setStatus] = useState('');
  const [adding, setAdding] = useState(false);
  const [scan, setScan] = useState(false);
  const [camera, setCamera] = useState(false);
  useEffect(() => setCamera(cameraScanAvailable()), []);
  const label = (id: string) => o.config.days.find((d) => d.id === id)?.label ?? id;
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    const digits = t.replace(/\D/g, '').replace(/^0/, '');
    return (rows ?? []).filter(
      (r) =>
        (!day || r.dayId === day) &&
        (!status || (status === 'CHECK' ? r.payments.some((p) => p.status === 'CLAIMED') : status === 'OWING' ? ['PENDING', 'CONFIRMED', 'ARRIVED'].includes(r.status) && BigInt(r.balanceMinor) > 0n : r.status === status)) &&
        (!t || r.name.toLowerCase().includes(t) || r.number.toLowerCase().includes(t) || (digits.length >= 3 && (r.number.includes(digits) || r.phone.includes(digits) || r.payments.some((p) => p.reference?.includes(digits))))),
    );
  }, [rows, q, day, status]);

  /** Enter in the search box, or the camera: a full number opens that reservation. */
  const jump = (text: string) => {
    const n = normalizeReservationNumber(text) ?? (/^\d{5}$/.test(text.trim()) ? `${o.config.prefix}-${text.trim()}` : null);
    const hit = rows?.find((r) => r.number === n) ?? (shown.length === 1 && text === q ? shown[0] : undefined);
    if (hit) setOpenId(hit.id);
    else toast.error(n ? `No reservation ${n} for ${o.name}` : 'That is not a reservation number');
  };
  const open = rows?.find((r) => r.id === openId) ?? null;
  const spec = (): ExportSpec => ({
    title: `${o.name}: reservations`,
    subtitle: [day && label(day), status && status in OCCASION_STATUS_LABELS ? OCCASION_STATUS_LABELS[status as Row['status']] : ''].filter(Boolean).join(' · ') || undefined,
    columns: ['Number', 'Name', 'Phone', 'Day', { label: 'Guests', kind: 'number' }, 'Status', 'Ordered', { label: 'Total', kind: 'money' }, { label: 'Paid', kind: 'money' }, { label: 'Balance', kind: 'money' }, 'Note', 'Reserved at'],
    rows: shown.map((r) => [r.number, r.name, r.phone, label(r.dayId), r.partySize, OCCASION_STATUS_LABELS[r.status], r.lines.map((l) => `${l.qty} × ${lineName(l)}`).join(', '), { money: r.totalMinor, currency: 'UGX' }, { money: r.paidMinor, currency: 'UGX' }, { money: r.balanceMinor, currency: 'UGX' }, r.note ?? '', r.createdAt]),
    totals: ['Total', '', '', '', shown.reduce((n, r) => n + r.partySize, 0), '', '', ...(['totalMinor', 'paidMinor', 'balanceMinor'] as const).map((k) => ({ money: shown.reduce((n, r) => n + BigInt(r[k]), 0n), currency: 'UGX' })), '', ''],
    filename: `reberon-${o.slug}-reservations`,
    orientation: 'landscape',
  });

  return (
    <>
      {o.toCheck > 0 && (
        <button type="button" onClick={() => setStatus('CHECK')} className="mb-3 flex w-full items-center justify-between gap-3 rounded-xl border border-accent/40 bg-accent/5 px-4 py-3 text-left text-[13.5px]">
          <span><b>{o.toCheck} payment{o.toCheck === 1 ? '' : 's'} to check.</b> Guests say they paid by mobile money. Find each one on the hotel’s phone, then confirm it.</span>
          <span className="shrink-0 font-semibold text-accent">Show</span>
        </button>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <form className="relative min-w-60 flex-1" onSubmit={(e) => { e.preventDefault(); if (q.trim()) jump(q); }}>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
          <input className="input pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Number, name, phone or transaction ID" aria-label="Find a reservation" />
        </form>
        {camera && <Button icon={<Camera className="size-3.5" />} onClick={() => setScan(true)}>Scan ticket</Button>}
        <select className="input w-auto" value={day} onChange={(e) => setDay(e.target.value)} aria-label="Day"><option value="">All days</option>{o.config.days.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}</select>
        <select className="input w-auto" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">Any status</option><option value="CHECK">Payment to check</option><option value="OWING">Still owing</option>{OCCASION_STATUSES.map((s) => <option key={s} value={s}>{OCCASION_STATUS_LABELS[s]}</option>)}</select>
        <ExportMenu spec={spec} />
        <Button variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setAdding(true)}>Add reservation</Button>
      </div>
      {error && !rows ? (
        <div className="card p-10 text-center text-sm text-danger">Could not load the reservations. {error.message}</div>
      ) : !rows ? (
        <div className="card p-10 text-center text-sm text-fg-muted">Loading…</div>
      ) : !shown.length ? (
        <Empty title={rows.length ? 'Nothing matches' : 'No reservations yet'} body={rows.length ? 'Change the search or the filters.' : o.isOpen ? 'They appear here as guests reserve. You can also add one for a guest who calls.' : 'Open reservations when you are ready, or add one for a guest who calls.'} />
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[760px] text-[13px]">
            <thead><tr className="border-b border-line text-left text-[12px] text-fg-muted">{['Number', 'Guest', 'Day', 'Guests', 'Ordered', 'Paid', 'Status'].map((h, i) => <th key={h} className={cn('px-3 py-2 font-medium', [3, 4, 5].includes(i) && 'text-right')}>{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-line">
              {shown.map((r) => {
                const pay = payState(r);
                return (
                  <tr key={r.id} className={cn('cursor-pointer hover:bg-surface-2', r.status === 'CANCELLED' && 'opacity-55')} onClick={() => setOpenId(r.id)}>
                    <td className="whitespace-nowrap px-3 py-2.5"><button type="button" className="font-semibold tabular hover:underline">{r.number}</button></td>
                    <td className="px-3 py-2.5"><div className="font-medium">{r.name}</div><div className="text-[12px] text-fg-muted tabular">{r.phone}{r.samePhone && ' · same phone on another'}</div></td>
                    <td className="whitespace-nowrap px-3 py-2.5">{label(r.dayId)}</td>
                    <td className="px-3 py-2.5 text-right tabular">{r.status === 'ARRIVED' && r.arrivedGuests !== r.partySize ? `${r.arrivedGuests} of ${r.partySize}` : r.partySize}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular">{r.lines.length ? money(r.totalMinor, 'UGX') : '–'}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right"><Pill tone={pay.tone} dot>{pay.label}</Pill></td>
                    <td className="whitespace-nowrap px-3 py-2.5"><Pill tone={STATUS_TONES[r.status]} dot>{OCCASION_STATUS_LABELS[r.status]}</Pill></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <ReservationDrawer key={open?.id ?? 'none'} o={o} r={open} onClose={() => { setOpenId(null); if (window.location.search.includes('open=')) window.history.replaceState(null, '', '/special-days'); }} onChanged={onChanged} />
      {adding && <EditDialog o={o} r={null} onClose={() => setAdding(false)} onSaved={(r) => { setAdding(false); onChanged(); setOpenId(r.id); }} />}
      <CameraScanDialog open={scan} onClose={() => setScan(false)} raw title="Scan the guest’s ticket" onScan={(v) => { setScan(false); jump(v); }} />
    </>
  );
}

function ReservationDrawer({ o, r, onClose, onChanged }: { o: OccasionAdminDTO; r: Row | null; onClose: () => void; onChanged: () => void }) {
  const can = useCan();
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const [paying, setPaying] = useState(false);
  const [why, setWhy] = useState<{ title: string; button: string; run: (reason: string) => Promise<unknown> } | null>(null);
  const [arrived, setArrived] = useState(r?.partySize ?? 1);
  const [busy, setBusy] = useState(false);
  if (!r) return null;
  const day = o.config.days.find((d) => d.id === r.dayId);
  const paid = BigInt(r.paidMinor);
  const total = BigInt(r.totalMinor);
  const act = async (f: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await f();
      toast.success(done);
      onChanged();
    } catch (e) {
      failed(e);
      onChanged();
    } finally {
      setBusy(false);
    }
  };
  const status = (s: 'CONFIRMED' | 'ARRIVED' | 'CANCELLED' | 'NO_SHOW', extra: object, done: string) => act(() => post(`/occasions/reservations/${r.id}/status`, { status: s, ...extra }), done);
  const wa = `https://wa.me/${r.phone.replace(/\D/g, '')}?text=${encodeURIComponent(`Hello ${r.name.split(' ')[0]}, this is Reberon Hotel. Your reservation number for ${o.name} is ${r.number}. Open your ticket here: ${r.link}`)}`;
  const live = r.status === 'PENDING' || r.status === 'CONFIRMED';

  return (
    <>
      <Dialog open onClose={onClose} drawer title={<span className="tabular">{r.number}</span>} description={`${r.name} · ${day?.label ?? ''}, ${r.partySize} guest${r.partySize === 1 ? '' : 's'}`}>
        <div className="grid gap-5 text-[13.5px]">
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={STATUS_TONES[r.status]} dot>{OCCASION_STATUS_LABELS[r.status]}</Pill>
            <Pill tone={payState(r).tone} dot>{payState(r).label}</Pill>
            {r.samePhone && <span className="text-[12.5px] text-fg-muted">Another reservation has the same phone</span>}
          </div>

          {live && (
            <div className="flex flex-wrap items-end gap-2 rounded-xl border border-line p-3">
              <TextInput label="Guests who came" type="number" min={1} max={2000} wrapClassName="w-32" value={arrived} onChange={(e) => setArrived(Math.max(1, Number(e.target.value) || 1))} />
              <Button variant="primary" size="lg" loading={busy} onClick={() => void status('ARRIVED', { arrivedGuests: arrived }, `${r.number} has arrived`)}>Mark arrived</Button>
              {total > paid && <p className="w-full text-[12.5px] font-semibold text-danger">Still to pay: {money(total - paid, 'UGX')}</p>}
            </div>
          )}

          <section>
            <h3 className="mb-1.5 font-semibold">Ordered ahead</h3>
            {r.lines.length ? (
              <ul className="divide-y divide-line">
                {r.lines.map((l) => <li key={keyOf(l)} className="flex gap-3 py-1.5"><b className="w-9 shrink-0 tabular">{l.qty} ×</b><span className="min-w-0 flex-1">{lineName(l)}</span><span className="tabular text-fg-muted">{l.unitMinor ? money(BigInt(l.unitMinor) * BigInt(l.qty), 'UGX') : 'On the day'}</span></li>)}
              </ul>
            ) : <p className="text-fg-muted">Nothing picked yet.</p>}
            {r.note && <p className="mt-2 rounded-lg bg-surface-2 px-3 py-2">{r.note}</p>}
          </section>

          <section>
            <h3 className="mb-1.5 font-semibold">Money</h3>
            <dl className="grid gap-1 tabular">
              {([['Total', total], ...(BigInt(r.depositMinor) > 0n ? [['Needed to confirm', BigInt(r.depositMinor)]] : []), ['Paid', paid], [paid > total ? 'Paid over' : 'To pay', paid > total ? paid - total : total - paid]] as [string, bigint][]).map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-fg-muted">{k}</dt><dd className="font-semibold">{money(v, 'UGX')}</dd></div>)}
            </dl>
            {r.payments.map((p) => (
              <div key={p.id} className={cn('mt-2 rounded-xl border p-3', p.status === 'CLAIMED' ? 'border-accent/50 bg-accent/5' : 'border-line', (p.status === 'VOID' || p.status === 'REJECTED') && 'opacity-60')}>
                <div className="flex justify-between gap-3"><b className="tabular">{money(p.amountMinor, 'UGX')}</b><span className="text-[12.5px] text-fg-muted">{{ CLAIMED: 'Guest says paid', CONFIRMED: 'Received', REJECTED: 'Not found', VOID: 'Removed' }[p.status]}</span></div>
                <div className="text-[12.5px] text-fg-muted">{[OCCASION_PAY_LABELS[p.method], p.reference, p.payerPhone, dateTime(p.createdAt), p.recordedByName].filter(Boolean).join(' · ')}</div>
                {p.note && <div className="text-[12.5px]">{p.note}</div>}
                {p.status === 'CLAIMED' && can('payments:record') && (
                  <div className="mt-2 flex gap-2">
                    <Button size="sm" variant="primary" disabled={busy} onClick={() => void confirm({ title: `Confirm ${money(p.amountMinor, 'UGX')}?`, body: `Only if transaction ${p.reference} for exactly this amount is on the hotel’s phone. If the amount is different, record the payment yourself with the same transaction ID.`, confirm: 'The money is here' }).then((ok) => { if (ok) void act(() => post(`/occasions/payments/${p.id}/confirm`), 'Payment confirmed'); })}>Confirm</Button>
                    <Button size="sm" disabled={busy} onClick={() => setWhy({ title: 'Payment not found', button: 'Tell the guest', run: (reason) => post(`/occasions/payments/${p.id}/reject`, { reason }) })}>Not found</Button>
                  </div>
                )}
                {p.status === 'CONFIRMED' && can('payments:refund') && <Button size="sm" variant="ghost" className="mt-1 -ml-2" onClick={() => setWhy({ title: `Remove the ${money(p.amountMinor, 'UGX')} payment`, button: 'Remove payment', run: (reason) => post(`/occasions/payments/${p.id}/void`, { reason }) })}>Remove</Button>}
              </div>
            ))}
            {can('payments:record') && r.status !== 'CANCELLED' && <Button className="mt-3" icon={<Plus className="size-3.5" />} onClick={() => setPaying(true)}>Record a payment</Button>}
          </section>

          <section className="flex flex-wrap gap-2 border-t border-line pt-4">
            <Button onClick={() => setEditing(true)}>Edit</Button>
            <Button onClick={() => window.open(wa, '_blank', 'noopener')}>Send ticket on WhatsApp</Button>
            <Button onClick={() => void navigator.clipboard.writeText(r.link).then(() => toast.success('Ticket link copied'))}>Copy ticket link</Button>
            {r.status !== 'CONFIRMED' && <Button disabled={busy} onClick={() => void status('CONFIRMED', {}, `${r.number} is confirmed`)}>{r.status === 'PENDING' ? 'Confirm without payment' : 'Back to confirmed'}</Button>}
            {live && <Button disabled={busy} onClick={() => void status('NO_SHOW', {}, 'Marked as did not come')}>Did not come</Button>}
            {live && <Button variant="danger" onClick={() => setWhy({ title: `Cancel ${r.number}`, button: 'Cancel reservation', run: (reason) => post(`/occasions/reservations/${r.id}/status`, { status: 'CANCELLED', reason }) })}>Cancel reservation</Button>}
          </section>
          <p className="text-[12px] text-fg-muted">{r.phone}{r.email ? ` · ${r.email}` : ''} · {r.createdByName ? `Added by ${r.createdByName}` : 'Reserved by the guest'} {dateTime(r.createdAt)}</p>
        </div>
      </Dialog>
      {editing && <EditDialog o={o} r={r} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); onChanged(); }} />}
      {paying && <PayDialog r={r} onClose={() => setPaying(false)} onSaved={() => { setPaying(false); onChanged(); }} />}
      {why && <ReasonDialog {...why} onClose={() => setWhy(null)} onDone={() => { setWhy(null); onChanged(); }} />}
    </>
  );
}

function ReasonDialog({ title, button, run, onClose, onDone }: { title: string; button: string; run: (reason: string) => Promise<unknown>; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      await run(reason.trim());
      toast.success('Done');
      onDone();
    } catch (e) {
      failed(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} size="sm" title={title} footer={<><Button variant="ghost" onClick={onClose}>Back</Button><Button variant="danger" loading={busy} disabled={reason.trim().length < 3} onClick={() => void go()}>{button}</Button></>}>
      <TextArea label="Reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} hint="Kept in the audit log." />
    </Dialog>
  );
}

function PayDialog({ r, onClose, onSaved }: { r: Row; onClose: () => void; onSaved: () => void }) {
  const balance = BigInt(r.balanceMinor) > 0n ? r.balanceMinor : '';
  const [method, setMethod] = useState<OccasionPayMethod>('MOBILE_MONEY');
  const [amount, setAmount] = useState('');
  const [ref, setRef] = useState('');
  const [sms, setSms] = useState('');
  const [busy, setBusy] = useState(false);
  const read = readMoneyMessage(sms);
  const other = read.number && read.number !== r.number ? read.number : null;
  const save = async () => {
    setBusy(true);
    try {
      await post(`/occasions/reservations/${r.id}/payments`, { method, amountMinor: amount, reference: ref || null });
      toast.success(`${money(amount, 'UGX')} recorded on ${r.number}`);
      onSaved();
    } catch (e) {
      failed(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title={`Record a payment for ${r.number}`} description={balance ? `${r.name} still owes ${money(balance, 'UGX')}` : r.name} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!amount || (method === 'MOBILE_MONEY' && ref.trim().length < 4)} onClick={() => void save()}>Record payment</Button></>}>
      <div className="grid gap-4">
        <SelectInput label="Paid by" value={method} onChange={(e) => setMethod(e.target.value as OccasionPayMethod)}>{OCCASION_PAY_METHODS.map((m) => <option key={m} value={m}>{OCCASION_PAY_LABELS[m]}</option>)}</SelectInput>
        {method === 'MOBILE_MONEY' && (
          <TextArea label="Mobile money message (optional)" rows={3} value={sms} placeholder="Paste the message here to fill in the amount and transaction ID" onChange={(e) => { const v = e.target.value; setSms(v); const m = readMoneyMessage(v); if (m.amountMinor) setAmount(m.amountMinor); if (m.reference) setRef(m.reference); }} hint={read.amountMinor ? 'Check the amount and ID below against the message.' : undefined} />
        )}
        {other && <p className="rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-[13px] font-semibold text-danger">This message says {other}, not {r.number}. Check you have the right reservation.</p>}
        <TextInput label="Amount (UGX)" inputMode="numeric" value={amount ? Number(amount).toLocaleString('en-US') : ''} onChange={(e) => setAmount(e.target.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, 11))} aside={balance && !amount ? <button type="button" className="text-[12px] font-semibold text-accent" onClick={() => setAmount(balance)}>All of it: {money(balance, 'UGX')}</button> : undefined} />
        <TextInput label={method === 'MOBILE_MONEY' ? 'Transaction ID' : 'Reference (optional)'} value={ref} maxLength={40} onChange={(e) => setRef(e.target.value)} hint={method === 'MOBILE_MONEY' ? 'Each transaction ID can be recorded once.' : undefined} />
      </div>
    </Dialog>
  );
}

function EditDialog({ o, r, onClose, onSaved }: { o: OccasionAdminDTO; r: Row | null; onClose: () => void; onSaved: (r: Row) => void }) {
  const [f, setF] = useState({ dayId: r?.dayId ?? (o.config.days.length === 1 ? o.config.days[0]!.id : ''), partySize: r?.partySize ?? 2, name: r?.name ?? '', phone: r?.phone ?? '', email: r?.email ?? '', note: r?.note ?? '' });
  const [lines, setLines] = useState<OccasionLine[]>(r?.lines ?? []);
  const [q, setQ] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const menu = useQuery({
    queryKey: ['guest-menu-public'],
    queryFn: async () => {
      const res = await fetch('/v1/public/guest-menu');
      if (!res.ok) throw new Error('Could not load the menu');
      return (await res.json()) as GuestMenuPublicDTO;
    },
    enabled: o.config.useMenu,
  });
  const catalog = useMemo<OccasionLine[]>(
    () => [
      ...o.config.options.filter((x) => x.isAvailable).map((x) => ({ kind: 'OPTION' as const, id: x.id, priceIdx: 0, name: x.name, detail: null, group: 'Packages', qty: 1, unitMinor: x.priceMinor })),
      ...(menu.data?.menus ?? []).flatMap((m) => m.sections.flatMap((s) => s.items.filter((i) => i.isAvailable).flatMap((i) => i.prices.flatMap((p, idx) => (p || (idx === 0 && i.prices.every((x) => !x)) ? [{ kind: 'MENU' as const, id: i.id, priceIdx: idx, name: i.name, detail: [i.size, s.priceLabels[idx]].filter(Boolean).join(' · ') || null, group: `${m.name} · ${s.title}`, qty: 1, unitMinor: p }] : []))))),
    ],
    [o.config.options, menu.data],
  );
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = (words.length ? catalog.filter((l) => words.every((w) => `${lineName(l)} ${l.group}`.toLowerCase().includes(w))) : catalog.filter((l) => l.kind === 'OPTION')).slice(0, 12);
  const total = linesTotal(lines);
  const add = (l: OccasionLine) => setLines((p) => (p.some((x) => keyOf(x) === keyOf(l)) ? p.map((x) => (keyOf(x) === keyOf(l) ? { ...x, qty: x.qty + 1 } : x)) : [...p, l]));
  const save = async () => {
    setBusy(true);
    setErrors({});
    const body = { ...f, picks: lines.filter((l) => l.qty > 0).map(({ kind, id, priceIdx, qty }) => ({ kind, id, priceIdx, qty })) };
    try {
      const saved = r ? await patch<Row>(`/occasions/reservations/${r.id}`, body) : await post<Row>(`/occasions/${o.id}/reservations`, body);
      toast.success(r ? 'Reservation changed' : `Reserved: ${saved.number}`);
      onSaved(saved);
    } catch (e) {
      const errs = (e as { errors?: { path: string; message: string }[] }).errors ?? [];
      setErrors(Object.fromEntries(errs.map((x) => [x.path.split('.')[0]!, x.message])));
      failed(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} size="lg" title={r ? `Edit ${r.number}` : 'Add a reservation'} description={r ? undefined : 'For a guest who calls or walks in. They get a number like everyone else.'} footer={<><span className="mr-auto text-[13px]">Total <b className="tabular">{money(total, 'UGX')}</b>{o.config.deposit.kind !== 'NONE' && <span className="text-fg-muted"> · to confirm {money(depositDue(o.config.deposit, total, f.partySize), 'UGX')}</span>}</span><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!f.dayId || f.name.trim().length < 2 || !f.phone.trim()} onClick={() => void save()}>{r ? 'Save' : 'Reserve'}</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectInput label="Day" value={f.dayId} error={errors.dayId} onChange={(e) => setF({ ...f, dayId: e.target.value })}><option value="">Choose…</option>{o.config.days.map((d) => <option key={d.id} value={d.id}>{d.label}, {dayDate(d.date)}</option>)}</SelectInput>
        <TextInput label="Guests" type="number" min={1} max={500} value={f.partySize} error={errors.partySize} onChange={(e) => setF({ ...f, partySize: Math.max(1, Number(e.target.value) || 1) })} />
        <TextInput label="Name" value={f.name} error={errors.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <TextInput label="Phone" type="tel" value={f.phone} error={errors.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        <TextInput label="Email (optional)" type="email" value={f.email} error={errors.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        <TextInput label="Note (optional)" value={f.note} error={errors.note} maxLength={500} onChange={(e) => setF({ ...f, note: e.target.value })} />
      </div>
      <h3 className="mb-2 mt-6 text-[14px] font-semibold">What they want</h3>
      {lines.map((l) => (
        <div key={keyOf(l)} className="flex items-center gap-3 border-b border-line py-1.5 text-[13.5px]">
          <input className="input w-20" type="number" min={1} max={500} value={l.qty} aria-label={`How many ${l.name}`} onChange={(e) => setLines(lines.map((x) => (x === l ? { ...x, qty: Math.min(500, Math.max(1, Number(e.target.value) || 1)) } : x)))} />
          <span className="min-w-0 flex-1">{lineName(l)}</span>
          <span className="tabular text-fg-muted">{l.unitMinor ? money(BigInt(l.unitMinor) * BigInt(l.qty), 'UGX') : 'On the day'}</span>
          <Button size="icon" variant="ghost" aria-label={`Remove ${l.name}`} onClick={() => setLines(lines.filter((x) => x !== l))}><X className="size-4" /></Button>
        </div>
      ))}
      <TextInput wrapClassName="mt-3" value={q} onChange={(e) => setQ(e.target.value)} placeholder={o.config.useMenu ? 'Search packages and the menu to add' : 'Search packages to add'} aria-label="Add something" />
      <div className="mt-2 flex flex-wrap gap-2">
        {hits.map((l) => <Button key={keyOf(l)} size="sm" icon={<Plus className="size-3" />} onClick={() => add(l)}>{lineName(l)} · {l.unitMinor ? money(l.unitMinor, 'UGX') : 'price on the day'}</Button>)}
        {words.length > 0 && !hits.length && <p className="text-[13px] text-fg-muted">{menu.isLoading ? 'Loading the menu…' : 'Nothing matches.'}</p>}
      </div>
    </Dialog>
  );
}
