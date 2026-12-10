'use client';
import { useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Clock, IdCard, LogIn, Pencil, Printer, RefreshCw, ScanLine, XCircle } from 'lucide-react';
import type { HealthClubMembershipDTO, MemberCheckDTO } from '@reberon/contracts';
import { ApiError, get } from '@/lib/api';
import { money } from '@/lib/money';
import { dateTime } from '@/lib/format';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Pill, Skeleton } from '@/components/ui/bits';
import { Dialog } from '@/components/ui/dialog';
import { printDocument } from '@/components/documents/documents-panel';
import { SERVICE_LABEL, dayOf, printMemberCard, shortDay } from './club-dialogs';

const TONE: Record<MemberCheckDTO['status'], { label: string; box: string; icon: typeof CheckCircle2 }> = {
  VALID: { label: 'Valid — let them in', box: 'border-success/50 bg-success/10 text-success', icon: CheckCircle2 },
  ENDS_SOON: { label: 'Valid — ending soon', box: 'border-warning/60 bg-warning/10 text-warning', icon: AlertTriangle },
  NOT_STARTED: { label: 'Not started yet', box: 'border-warning/60 bg-warning/10 text-warning', icon: Clock },
  EXPIRED: { label: 'Expired — renew before entry', box: 'border-danger/50 bg-danger/10 text-danger', icon: XCircle },
  PAUSED: { label: 'Paused — not allowed in', box: 'border-danger/50 bg-danger/10 text-danger', icon: XCircle },
};

const canEnter = (s: MemberCheckDTO['status']) => s === 'VALID' || s === 'ENDS_SOON';

/**
 * The door (ADR-093): the attendant scans the member card's QR (a scanner types the number and Enter)
 * or types the number or phone, and sees at once whether this person may go in.
 */
export function MemberDoorCheck({ onLetIn, onRenew, onOpen }: { onLetIn: (m: HealthClubMembershipDTO) => void; onRenew: (m: HealthClubMembershipDTO) => void; onOpen: (m: HealthClubMembershipDTO) => void }) {
  const [q, setQ] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const check = useMutation({
    mutationFn: (code: string) => get<MemberCheckDTO>(`/healthclub/check?q=${encodeURIComponent(code)}`),
    onSettled: () => { setQ(''); input.current?.focus(); },
  });
  const r = check.data;
  const notFound = check.error instanceof ApiError && check.error.status === 404;
  return (
    <div className="card mb-4 overflow-hidden">
      <form
        className="flex flex-wrap items-center gap-2 border-b border-line bg-surface-2/40 px-3 py-2.5"
        onSubmit={(e) => { e.preventDefault(); if (q.trim()) check.mutate(q.trim()); }}
      >
        <ScanLine className="size-4 text-accent" />
        <span className="text-[13px] font-semibold">Check a member card</span>
        <input
          ref={input}
          className="input !min-h-8 min-w-56 flex-1 !py-1 font-mono text-[13px]"
          placeholder="Scan the card, or type the member number (HC-2026-0012) or phone"
          aria-label="Member number or phone"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <Button type="submit" size="sm" variant="primary" loading={check.isPending} disabled={!q.trim()}>Check</Button>
      </form>
      {(r || check.error) && (
        <div className="p-3">
          {check.error ? (
            <div className="flex items-center gap-3 rounded-xl border border-danger/50 bg-danger/10 px-4 py-3 text-danger">
              <XCircle className="size-6 shrink-0" />
              <div className="text-[13px]">
                <p className="font-bold">{notFound ? 'No member with that number' : 'Could not check the card'}</p>
                <p className="text-fg-muted">{notFound ? 'Do not let them in on this card. Check the number, or enrol them / sell a day pass.' : (check.error as Error).message}</p>
              </div>
            </div>
          ) : r ? (
            <CheckResult r={r} onLetIn={onLetIn} onRenew={onRenew} onOpen={onOpen} />
          ) : null}
        </div>
      )}
    </div>
  );
}

function CheckResult({ r, onLetIn, onRenew, onOpen }: { r: MemberCheckDTO; onLetIn: (m: HealthClubMembershipDTO) => void; onRenew: (m: HealthClubMembershipDTO) => void; onOpen?: (m: HealthClubMembershipDTO) => void }) {
  const t = TONE[r.status];
  const Icon = t.icon;
  const m = r.member;
  return (
    <div className={cn('grid gap-3 rounded-xl border px-4 py-3 sm:grid-cols-[auto_1fr_auto] sm:items-center', t.box)}>
      <Icon className="size-9" />
      <div className="min-w-0 text-fg">
        <p className={cn('text-[12px] font-bold uppercase tracking-wider', t.box.split(' ').find((c) => c.startsWith('text-')))}>{t.label}</p>
        <p className="truncate text-[16px] font-bold">{m.memberName} <span className="font-mono text-[13px] text-fg-muted">{m.membershipNo}</span></p>
        <p className="text-[12.5px] text-fg-muted">
          {m.packageName ?? 'Membership'} · {SERVICE_LABEL[m.service]} · {shortDay(dayOf(m.startDate))} → <b className="text-fg">{shortDay(dayOf(m.endDate))}</b>
          {r.daysLeft > 0 ? ` · ${r.daysLeft} day${r.daysLeft === 1 ? '' : 's'} left` : ''}
        </p>
        {r.insideSince && <p className="mt-0.5 text-[12.5px] font-semibold text-warning">Already inside since {dateTime(r.insideSince)} — the same card cannot be used twice at once.</p>}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {canEnter(r.status) && !r.insideSince && <Button variant="primary" icon={<LogIn className="size-4" />} onClick={() => onLetIn(m)}>Let in</Button>}
        {!canEnter(r.status) && r.status !== 'PAUSED' && <Button variant="primary" icon={<RefreshCw className="size-4" />} onClick={() => onRenew(m)}>Renew</Button>}
        {r.status === 'ENDS_SOON' && <Button variant="secondary" icon={<RefreshCw className="size-4" />} onClick={() => onRenew(m)}>Renew</Button>}
        {onOpen && <Button variant="ghost" onClick={() => onOpen(m)}>Details</Button>}
      </div>
    </div>
  );
}

/** Everything about one member: status, card, every paid period with its receipt, recent visits. */
export function MemberDrawer({
  id,
  onClose,
  onLetIn,
  onRenew,
  onEdit,
}: {
  id: string;
  onClose: () => void;
  onLetIn: (m: HealthClubMembershipDTO) => void;
  onRenew: (m: HealthClubMembershipDTO) => void;
  onEdit: (m: HealthClubMembershipDTO) => void;
}) {
  const { data: r, isLoading } = useQuery({ queryKey: ['healthclub', 'member', id], queryFn: () => get<MemberCheckDTO>(`/healthclub/memberships/${id}/check`) });
  const m = r?.member;
  return (
    <Dialog open onClose={onClose} drawer title={m ? `${m.memberName}` : 'Member'} description={m ? <span className="font-mono">{m.membershipNo}</span> : undefined}>
      {isLoading || !r || !m ? (
        <Skeleton className="h-72" />
      ) : (
        <div className="grid gap-5">
          <CheckResult r={r} onLetIn={onLetIn} onRenew={onRenew} />
          <section className="grid gap-2">
            <p className="font-semibold">Member card</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" icon={<IdCard className="size-4" />} onClick={() => printMemberCard(m.id, '80MM')}>Print card (receipt printer)</Button>
              <Button variant="secondary" icon={<Printer className="size-3.5" />} onClick={() => printMemberCard(m.id, 'A4')}>Card on A4</Button>
              <Button variant="ghost" icon={<Pencil className="size-3.5" />} onClick={() => onEdit(m)}>Edit details</Button>
            </div>
            <p className="text-[12px] text-fg-muted">{m.memberPhone || 'No phone'}{m.memberEmail ? ` · ${m.memberEmail}` : ''} · {m.visitsCount} visit{m.visitsCount === 1 ? '' : 's'} in all</p>
          </section>
          <section className="grid gap-2">
            <p className="font-semibold">Paid periods <span className="font-normal text-fg-muted">— the number stays the same on every renewal</span></p>
            <ul className="divide-y divide-line rounded-xl border border-line text-[12.5px]">
              {r.terms.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span>
                    <Pill tone={t.kind === 'JOIN' ? 'blue' : 'green'}>{t.kind === 'JOIN' ? 'Joined' : 'Renewed'}</Pill>{' '}
                    <b>{t.packageName ?? 'Membership'}</b> · {shortDay(dayOf(t.startDate))} → {shortDay(dayOf(t.endDate))}
                    <span className="block text-[11px] text-fg-muted">{dateTime(t.createdAt)}{t.createdByName ? ` · ${t.createdByName}` : ''}{t.fromPos ? ' · sold at the POS' : ''}{t.paymentMethod ? ` · ${t.paymentMethod.replace('_', ' ').toLowerCase()}` : ''}</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <b className="tabular">{money(t.amountMinor, t.currency)}</b>
                    {t.documentId && <Button size="sm" variant="ghost" icon={<Printer className="size-3" />} onClick={() => printDocument(t.documentId!, '80MM')}>Receipt</Button>}
                  </span>
                </li>
              ))}
            </ul>
          </section>
          <section className="grid gap-2">
            <p className="font-semibold">Recent visits</p>
            {r.recentVisits.length === 0 ? (
              <p className="text-[12.5px] text-fg-muted">No visits yet.</p>
            ) : (
              <ul className="divide-y divide-line rounded-xl border border-line text-[12.5px]">
                {r.recentVisits.map((v) => (
                  <li key={v.id} className="flex items-center justify-between gap-2 px-3 py-1.5">
                    <span>{dateTime(v.checkedInAt)} · {SERVICE_LABEL[v.service]}{v.lockerNumber ? ` · locker ${v.lockerNumber}` : ''}</span>
                    <span className="text-fg-muted">{v.checkedOutAt ? `out ${dateTime(v.checkedOutAt).split(', ').pop()}` : <Pill tone="amber" dot>Inside</Pill>}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </Dialog>
  );
}
