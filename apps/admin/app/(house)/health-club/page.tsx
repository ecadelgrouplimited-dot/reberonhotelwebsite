'use client';

import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CheckCircle2, Dumbbell, IdCard, LogIn, LogOut, Pencil, Plus, Printer, RefreshCw, Search, Tag, Trash2, UserPlus, Users } from 'lucide-react';
import type { HealthClubAccessLogDTO, HealthClubDashboardDTO, HealthClubMembershipDTO, HealthClubPackageDTO } from '@reberon/contracts';
import { ApiError, del, get, patch } from '@/lib/api';
import { money } from '@/lib/money';
import { dateTime } from '@/lib/format';
import { useCan } from '@/lib/providers';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Empty, PageHeader, Pill, Skeleton, Tabs } from '@/components/ui/bits';
import { Dialog } from '@/components/ui/dialog';
import { TextInput } from '@/components/ui/field';
import { printDocument } from '@/components/documents/documents-panel';
import {
  CheckInDialog, EditMemberDialog, EnrollDialog, PackageDialog, SERVICE_LABEL, dayOf, lengthLabel, printMemberCard, shortDay, todayYmd,
} from '@/components/health-club/club-dialogs';
import { MemberDoorCheck, MemberDrawer } from '@/components/health-club/member-check';

type Tab = 'LOGS' | 'MEMBERS' | 'PACKAGES';
const errText = (e: unknown, f: string) => (e instanceof ApiError ? e.message : f);

export default function HealthClubPage() {
  const qc = useQueryClient();
  const can = useCan();
  const canManagePackages = can('pos:manage');
  const canDelete = can('records:delete');
  const [tab, setTab] = useState<Tab>('LOGS');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'INSIDE' | 'TOWELS_OUT'>('ALL');
  const [memberFilter, setMemberFilter] = useState<'ALL' | 'ACTIVE' | 'ENDING' | 'EXPIRED'>('ALL');
  const [search, setSearch] = useState('');
  const [checkInOpen, setCheckInOpen] = useState<{ memberId?: string } | false>(false);
  const [drawerId, setDrawerId] = useState<string | null>(null);
  const [enroll, setEnroll] = useState<{ renewing: HealthClubMembershipDTO | null } | null>(null);
  const [editMember, setEditMember] = useState<HealthClubMembershipDTO | null>(null);
  const [pkgEditing, setPkgEditing] = useState<HealthClubPackageDTO | 'new' | null>(null);
  const [reconcileLog, setReconcileLog] = useState<HealthClubAccessLogDTO | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['healthclub'],
    queryFn: () => get<HealthClubDashboardDTO>('/healthclub'),
    refetchInterval: 15000,
  });
  const stats = data?.stats;
  const packages = data?.packages ?? [];
  const refresh = () => { for (const k of ['healthclub', 'inventory']) qc.invalidateQueries({ queryKey: [k] }); qc.invalidateQueries({ queryKey: ['pos', 'outlets'] }); };

  const removeLog = useMutation({
    mutationFn: (id: string) => del(`/healthclub/access/${id}`),
    onSuccess: () => { toast.success('Visit deleted'); refresh(); },
    onError: (e) => toast.error(errText(e, 'Could not delete the visit')),
  });
  const removePkg = useMutation({
    mutationFn: (p: HealthClubPackageDTO) => del<{ archived: boolean }>(`/healthclub/packages/${p.id}`),
    onSuccess: (r) => { toast.success(r?.archived ? 'It has been sold, so it was switched off instead of deleted' : 'Package deleted'); refresh(); },
    onError: (e) => toast.error(errText(e, 'Could not delete the package')),
  });
  const toggleMember = useMutation({
    mutationFn: (m: HealthClubMembershipDTO) => patch(`/healthclub/memberships/${m.id}`, { isActive: m.paused }),
    onSuccess: refresh,
    onError: (e) => toast.error(errText(e, 'Could not update the member')),
  });

  const q = search.trim().toLowerCase();
  const filteredLogs = useMemo(() => (data?.accessLogs ?? []).filter((l) => {
    if (statusFilter === 'INSIDE' && l.checkedOutAt) return false;
    if (statusFilter === 'TOWELS_OUT' && l.gymTowelsIssued - l.gymTowelsReturned <= 0) return false;
    return !q || l.guestName.toLowerCase().includes(q) || (l.guestPhone ?? '').toLowerCase().includes(q) || (l.lockerNumber ?? '').toLowerCase().includes(q);
  }), [data?.accessLogs, statusFilter, q]);

  const soon = dayOfPlus(7);
  const filteredMembers = useMemo(() => (data?.memberships ?? []).filter((m) => {
    if (memberFilter === 'ACTIVE' && !m.isActive) return false;
    if (memberFilter === 'EXPIRED' && m.isActive) return false;
    if (memberFilter === 'ENDING' && !(m.isActive && dayOf(m.endDate) <= soon)) return false;
    return !q || m.memberName.toLowerCase().includes(q) || m.membershipNo.toLowerCase().includes(q) || m.memberPhone.toLowerCase().includes(q) || (m.packageName ?? '').toLowerCase().includes(q);
  }), [data?.memberships, memberFilter, q, soon]);

  const filteredPackages = packages.filter((p) => !q || p.name.toLowerCase().includes(q) || SERVICE_LABEL[p.service].toLowerCase().includes(q));
  const noun = tab === 'PACKAGES' ? 'packages' : tab === 'MEMBERS' ? 'members' : 'visits';

  return (
    <div className="fade-in">
      <PageHeader
        title="Health Club & Spa · Gym, Steam & Sauna"
        description="Packages and prices, members and visits — one price list shared with the POS"
        actions={
          <div className="flex items-center gap-1.5">
            {canManagePackages && <Button variant="secondary" icon={<Plus className="size-3.5" />} onClick={() => { setTab('PACKAGES'); setPkgEditing('new'); }}>New package</Button>}
            <Button variant="secondary" icon={<UserPlus className="size-3.5" />} onClick={() => setEnroll({ renewing: null })}>Enrol member</Button>
            <Button variant="primary" icon={<LogIn className="size-3.5" />} onClick={() => setCheckInOpen({})}>Check in guest</Button>
          </div>
        }
      />

      <MemberDoorCheck
        onLetIn={(m) => setCheckInOpen({ memberId: m.id })}
        onRenew={(m) => setEnroll({ renewing: m })}
        onOpen={(m) => setDrawerId(m.id)}
      />

      <div className="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
        <Stat label="Inside now" value={stats?.currentlyInside ?? 0} />
        <Stat label="Gym towels out" value={stats?.towelsOutNow ?? 0} pill={(stats?.towelsOutNow ?? 0) > 0 ? 'Out' : undefined} />
        <Stat label="Today’s visits" value={stats?.todayVisits ?? 0} />
        <Stat label="Active members" value={stats?.activeMembers ?? 0} />
        <Stat label="Today’s revenue" value={money(stats?.todayRevenueUGX ?? '0', 'UGX')} />
      </div>

      <div className="card overflow-hidden">
        <Tabs
          className="px-3"
          value={tab}
          onChange={setTab}
          items={[
            { value: 'LOGS', label: 'Check-in & towel log', count: data?.accessLogs.length ?? 0 },
            { value: 'MEMBERS', label: 'Members', count: data?.memberships.length ?? 0 },
            { value: 'PACKAGES', label: 'Packages & prices', count: packages.length },
          ]}
        />

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface-2/30 px-3 py-2">
          {tab === 'LOGS' ? (
            <Chips value={statusFilter} onChange={setStatusFilter} items={[['ALL', 'All visits'], ['INSIDE', 'Inside now'], ['TOWELS_OUT', 'Unreturned towels']]} />
          ) : tab === 'MEMBERS' ? (
            <Chips value={memberFilter} onChange={setMemberFilter} items={[['ALL', 'Everyone'], ['ACTIVE', 'Active'], ['ENDING', 'Ending in 7 days'], ['EXPIRED', 'Expired / paused']]} />
          ) : (
            <span className="text-[11.5px] text-fg-muted">Change a price here or on the POS menu — it is the same list. {canManagePackages ? '' : 'You can view prices; ask a manager to change them.'}</span>
          )}
          <label className="relative w-56">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" />
            <input className="input !min-h-7 !py-1 pl-8 text-[12px]" aria-label={`Search ${noun}`} placeholder={`Search ${noun}…`} value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
        </div>

        {isLoading ? (
          <div className="p-4"><Skeleton className="h-52" /></div>
        ) : tab === 'LOGS' ? (
          !filteredLogs.length ? <Empty icon={<Dumbbell className="size-4" />} title="No visits match" /> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-left text-[12.5px]">
                <thead className={thead}><tr>
                  <th className="px-3.5 py-2">Guest</th><th className="px-3.5 py-2">Pass</th><th className="px-3.5 py-2">Facility</th><th className="px-3.5 py-2">Locker</th><th className="px-3.5 py-2">Gym towels</th><th className="px-3.5 py-2">Gear issued</th><th className="px-3.5 py-2 text-right">Fee</th><th className="px-3.5 py-2 text-right">Actions</th>
                </tr></thead>
                <tbody className="divide-y divide-line">
                  {filteredLogs.map((log) => {
                    const unreturned = log.gymTowelsIssued - log.gymTowelsReturned;
                    return (
                      <tr key={log.id} className="align-middle hover:bg-surface-2/30">
                        <td className="px-3.5 py-2.5"><p className="font-semibold">{log.guestName}</p><p className="text-[11px] text-fg-subtle">{dateTime(log.checkedInAt)}{log.guestPhone ? ` · ${log.guestPhone}` : ''}</p></td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap"><Pill tone="neutral">{log.packageName ?? (log.tier === 'RESIDENT_GUEST' ? 'Room guest' : log.tier === 'DAILY_PASS' ? 'Day pass' : 'Member')}</Pill></td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap"><Pill tone="blue">{SERVICE_LABEL[log.service]}</Pill></td>
                        <td className="px-3.5 py-2.5 font-mono text-[12px]">{log.lockerNumber ? `#${log.lockerNumber}` : '—'}</td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap"><div className="flex items-center gap-1.5"><span className="font-mono text-[12px]">{log.gymTowelsReturned}/{log.gymTowelsIssued}</span>{unreturned > 0 ? <Pill tone="amber" dot>{unreturned} out</Pill> : log.gymTowelsIssued > 0 ? <Pill tone="green">OK</Pill> : null}</div></td>
                        <td className="px-3.5 py-2.5 text-[11.5px] text-fg-muted">{[log.sandalsIssued && 'Sandals', log.showerCapIssued && 'Cap', log.ropeIssued && 'Rope'].filter(Boolean).join(', ') || '—'}</td>
                        <td className="px-3.5 py-2.5 text-right font-mono tabular whitespace-nowrap">{BigInt(log.amountPaidMinor) > 0n ? money(log.amountPaidMinor, log.currency) : 'Included'}</td>
                        <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {log.documentId && <Button size="sm" variant="ghost" icon={<Printer className="size-3" />} onClick={() => printDocument(log.documentId!, '80MM')}>80mm</Button>}
                            {!log.checkedOutAt ? <Button size="sm" variant="primary" icon={<LogOut className="size-3" />} onClick={() => setReconcileLog(log)}>Check out</Button> : <Pill tone="neutral"><CheckCircle2 className="size-3" /> Out</Pill>}
                            {canDelete && <Button size="sm" variant="ghost" aria-label={`Delete the visit of ${log.guestName}`} icon={<Trash2 className="size-3.5 text-danger" />} onClick={() => { if (confirm(`Delete the visit of ${log.guestName}? Its receipt stays with the accounts.`)) removeLog.mutate(log.id); }} />}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : tab === 'MEMBERS' ? (
          !filteredMembers.length ? <Empty icon={<Users className="size-4" />} title="No members found" body="Enrol a member to see them here." /> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-[12.5px]">
                <thead className={thead}><tr>
                  <th className="px-3.5 py-2">Member #</th><th className="px-3.5 py-2">Name & contact</th><th className="px-3.5 py-2">Package</th><th className="px-3.5 py-2">Valid</th><th className="px-3.5 py-2 text-right">Visits</th><th className="px-3.5 py-2 text-right">Paid</th><th className="px-3.5 py-2">Status</th><th className="px-3.5 py-2 text-right">Actions</th>
                </tr></thead>
                <tbody className="divide-y divide-line">
                  {filteredMembers.map((m) => {
                    const ends = dayOf(m.endDate);
                    const left = Math.round((Date.parse(`${ends}T00:00:00Z`) - Date.parse(`${todayYmd()}T00:00:00Z`)) / 86_400_000);
                    return (
                      <tr key={m.id} className="align-middle hover:bg-surface-2/30">
                        <td className="px-3.5 py-2.5 font-mono text-[12px] font-bold text-accent"><button type="button" className="hover:underline" onClick={() => setDrawerId(m.id)}>{m.membershipNo}</button>{m.termsCount > 1 && <span className="block font-sans text-[10.5px] font-medium text-fg-subtle">{m.termsCount - 1} renewal{m.termsCount === 2 ? '' : 's'}</span>}</td>
                        <td className="px-3.5 py-2.5"><p className="font-semibold">{m.memberName}</p><p className="text-[11px] text-fg-subtle">{m.memberPhone || <button type="button" className="font-medium text-warning hover:underline" onClick={() => setEditMember(m)}>Add phone number</button>}{m.memberEmail ? ` · ${m.memberEmail}` : ''}</p></td>
                        <td className="px-3.5 py-2.5"><p>{m.packageName ?? 'Membership'}{m.fromPos && <Pill tone="blue" className="ml-1.5">Sold at POS</Pill>}</p><p className="text-[11px] text-fg-subtle">{SERVICE_LABEL[m.service]}</p></td>
                        <td className="px-3.5 py-2.5 text-[11.5px] text-fg-muted whitespace-nowrap">{shortDay(dayOf(m.startDate))} → {shortDay(ends)}{m.isActive && <span className={cn('block', left <= 7 ? 'font-semibold text-warning' : 'text-fg-subtle')}>{left <= 0 ? 'ends today' : `${left} day${left === 1 ? '' : 's'} left`}</span>}</td>
                        <td className="px-3.5 py-2.5 text-right font-mono font-semibold tabular">{m.visitsCount}</td>
                        <td className="px-3.5 py-2.5 text-right font-mono font-semibold tabular">{money(m.amountMinor, m.currency)}</td>
                        <td className="px-3.5 py-2.5"><Pill tone={m.isActive ? 'green' : m.paused ? 'amber' : 'neutral'} dot>{m.isActive ? 'Active' : m.paused ? 'Paused' : 'Expired'}</Pill></td>
                        <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <Button size="sm" variant="ghost" icon={<IdCard className="size-3" />} onClick={() => printMemberCard(m.id, '80MM')}>Card</Button>
                            {m.documentId && <Button size="sm" variant="ghost" icon={<Printer className="size-3" />} onClick={() => printDocument(m.documentId!, '80MM')}>Receipt</Button>}
                            <Button size="sm" variant="ghost" icon={<RefreshCw className="size-3" />} onClick={() => setEnroll({ renewing: m })}>Renew</Button>
                            <Button size="sm" variant="ghost" icon={<Pencil className="size-3" />} onClick={() => setEditMember(m)}>Edit</Button>
                            {m.paused && <Button size="sm" variant="ghost" loading={toggleMember.isPending} onClick={() => toggleMember.mutate(m)}>Resume</Button>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : !filteredPackages.length ? (
          <Empty icon={<Tag className="size-4" />} title="No packages yet" body="Add the day passes and memberships you sell. They appear on the POS menu too." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-[12.5px]">
              <thead className={thead}><tr>
                <th className="px-3.5 py-2">Package</th><th className="px-3.5 py-2">Facilities</th><th className="px-3.5 py-2">Valid for</th><th className="px-3.5 py-2 text-right">Price (UGX)</th><th className="px-3.5 py-2 text-right">Price (USD)</th><th className="px-3.5 py-2 text-right">Members</th><th className="px-3.5 py-2">On sale</th>{canManagePackages && <th className="px-3.5 py-2" />}
              </tr></thead>
              <tbody className="divide-y divide-line">
                {filteredPackages.map((p) => (
                  <tr key={p.id} className={cn('align-middle hover:bg-surface-2/30', !p.isAvailable && 'opacity-60')}>
                    <td className="px-3.5 py-2.5"><p className="font-semibold">{p.name}</p>{p.description && <p className="max-w-xs truncate text-[11px] text-fg-subtle">{p.description}</p>}</td>
                    <td className="px-3.5 py-2.5"><Pill tone="blue">{SERVICE_LABEL[p.service]}</Pill></td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap">{lengthLabel(p.days)}</td>
                    <td className="px-3.5 py-2.5 text-right font-mono font-semibold tabular">{money(p.priceMinorUGX, 'UGX')}</td>
                    <td className="px-3.5 py-2.5 text-right font-mono tabular text-fg-muted">{p.priceMinorUSD ? money(p.priceMinorUSD, 'USD') : '—'}</td>
                    <td className="px-3.5 py-2.5 text-right tabular">{p.days === 1 ? '—' : `${p.activeMembers} active${p.members > p.activeMembers ? ` · ${p.members} ever` : ''}`}</td>
                    <td className="px-3.5 py-2.5"><Pill tone={p.isAvailable ? 'green' : 'neutral'} dot>{p.isAvailable ? 'Yes' : 'Off'}</Pill></td>
                    {canManagePackages && (
                      <td className="px-3.5 py-2 text-right whitespace-nowrap">
                        <Button size="sm" variant="ghost" icon={<Pencil className="size-3" />} onClick={() => setPkgEditing(p)}>Edit</Button>
                        {canDelete && <Button size="sm" variant="ghost" aria-label={`Delete ${p.name}`} icon={<Trash2 className="size-3.5 text-danger" />} onClick={() => { if (confirm(`Delete ${p.name}? If it has been sold it is switched off instead, so history stays intact.`)) removePkg.mutate(p); }} />}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {checkInOpen && <CheckInDialog packages={packages} memberships={data?.memberships ?? []} presetMemberId={checkInOpen.memberId} onClose={() => setCheckInOpen(false)} />}
      {enroll && (
        <EnrollDialog
          key={enroll.renewing?.id ?? 'new'}
          packages={packages}
          renewing={enroll.renewing}
          memberships={data?.memberships ?? []}
          onRenewInstead={(m) => setEnroll({ renewing: m })}
          onClose={() => { setEnroll(null); qc.invalidateQueries({ queryKey: ['healthclub'] }); }}
        />
      )}
      {drawerId && (
        <MemberDrawer
          id={drawerId}
          onClose={() => setDrawerId(null)}
          onLetIn={(m) => { setDrawerId(null); setCheckInOpen({ memberId: m.id }); }}
          onRenew={(m) => { setDrawerId(null); setEnroll({ renewing: m }); }}
          onEdit={(m) => { setDrawerId(null); setEditMember(m); }}
        />
      )}
      {editMember && <EditMemberDialog member={editMember} canDelete={canDelete} onClose={() => setEditMember(null)} onRenew={() => { setEnroll({ renewing: editMember }); setEditMember(null); }} />}
      {pkgEditing && <PackageDialog pkg={pkgEditing === 'new' ? null : pkgEditing} onClose={() => setPkgEditing(null)} />}
      {reconcileLog && (
        <ReconcileCheckoutDialog
          log={reconcileLog}
          open
          onClose={() => setReconcileLog(null)}
          onSuccess={() => { setReconcileLog(null); refresh(); }}
        />
      )}
    </div>
  );
}

const thead = 'border-b border-line bg-surface-2/40 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle';
const dayOfPlus = (n: number) => new Date(Date.parse(`${todayYmd()}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

function Stat({ label, value, pill }: { label: string; value: React.ReactNode; pill?: string }) {
  return (
    <div className="card px-3.5 py-2.5">
      <span className="text-[11px] font-medium text-fg-muted">{label}</span>
      <div className="mt-0.5 flex items-center gap-2"><span className="text-[1.25rem] font-bold tabular">{value}</span>{pill && <Pill tone="amber">{pill}</Pill>}</div>
    </div>
  );
}

function Chips<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: [T, string][] }) {
  return (
    <div className="flex items-center gap-1">
      {items.map(([k, label]) => (
        <button key={k} type="button" onClick={() => onChange(k)} className={cn('rounded-md px-2 py-1 text-[11.5px] font-medium transition-colors', value === k ? 'bg-fg text-bg' : 'text-fg-muted hover:bg-surface-2 hover:text-fg')}>{label}</button>
      ))}
    </div>
  );
}

function ReconcileCheckoutDialog({
  log,
  open,
  onClose,
  onSuccess,
}: {
  log: HealthClubAccessLogDTO;
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [returned, setReturned] = useState(String(log.gymTowelsIssued));
  const m = useMutation({
    mutationFn: () =>
      patch(`/healthclub/access/${log.id}/checkout`, {
        gymTowelsReturned: Number(returned) || 0,
      }),
    onSuccess: () => {
      toast.success(`${log.guestName} checked out`);
      onSuccess();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Checkout failed'),
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title={`Check Out · ${log.guestName}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={m.isPending} onClick={() => m.mutate()}>
            Confirm Return
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <div className="rounded-lg bg-surface-2 p-2.5 text-[12.5px]">
          <p>
            Gym Towels Issued: <strong>{log.gymTowelsIssued}</strong>
            {log.lockerNumber ? ` · Locker #${log.lockerNumber}` : ''}
          </p>
        </div>
        <TextInput
          label="Gym Towels Returned"
          type="number"
          min={0}
          max={log.gymTowelsIssued}
          value={returned}
          onChange={(e) => setReturned(e.target.value)}
        />
      </div>
    </Dialog>
  );
}
