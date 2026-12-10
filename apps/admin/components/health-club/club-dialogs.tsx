'use client';
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { IdCard, Printer } from 'lucide-react';
import type {
  CurrencyCode,
  HealthClubAccessLogDTO,
  HealthClubMembershipDTO,
  HealthClubPackageDTO,
  HealthClubService,
  PosInHouseGuestDTO,
} from '@reberon/contracts';
import { ApiError, del, get, patch, post } from '@/lib/api';
import { RoomGuestPicker } from '@/components/pos/room-guest';
import { money, toMinorStr } from '@/lib/money';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { SelectInput, Switch, TextArea, TextInput } from '@/components/ui/field';
import { printDocument } from '@/components/documents/documents-panel';
import { printDoc } from '@/lib/documents';
import { toMajorStr } from '@/components/pos/pos-kit';

export const SERVICE_LABEL: Record<HealthClubService, string> = {
  GYM_ONLY: 'Gym only',
  STEAM_ONLY: 'Steam bath',
  SAUNA_ONLY: 'Dry sauna',
  STEAM_SAUNA: 'Steam + sauna',
  FULL_COMBO: 'Full club (gym, steam, sauna)',
};

export const lengthLabel = (days: number) =>
  days === 1 ? '1 day' : days === 7 ? '1 week' : days === 30 ? '1 month' : days === 90 ? '3 months' : days === 180 ? '6 months' : days === 365 ? '1 year' : `${days} days`;

const kampalaDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(d);
export const todayYmd = () => kampalaDay(new Date());
/** A stored instant → the Kampala calendar day it falls on (YYYY-MM-DD). */
export const dayOf = (iso: string) => kampalaDay(new Date(iso));
export const shortDay = (ymd: string) =>
  new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);
const refresh = (qc: ReturnType<typeof useQueryClient>) => {
  for (const k of ['healthclub', 'inventory']) qc.invalidateQueries({ queryKey: [k] });
  qc.invalidateQueries({ queryKey: ['pos', 'outlets'] });
};

/** What a package costs in a currency, less a typed discount. null while the typing isn't a number or there is no price in that currency. */
export function priceOf(pkg: HealthClubPackageDTO | undefined, currency: CurrencyCode, discountText: string) {
  if (!pkg) return null;
  const list = currency === 'USD' ? pkg.priceMinorUSD : pkg.priceMinorUGX;
  if (list === null) return { list: null as bigint | null, discount: 0n, total: null as bigint | null, bad: false };
  const d = discountText.trim() ? toMinorStr(discountText, currency) : '0';
  const discount = d === null ? 0n : BigInt(d);
  const bad = d === null || discount > BigInt(list);
  return { list: BigInt(list), discount, total: bad ? null : BigInt(list) - discount, bad };
}

function CurrencyToggle({ value, onChange, usdOk }: { value: CurrencyCode; onChange: (c: CurrencyCode) => void; usdOk: boolean }) {
  return (
    <div role="radiogroup" aria-label="Currency" className="inline-flex rounded-lg border border-line bg-surface p-0.5 text-xs">
      {(['UGX', 'USD'] as const).map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value === c}
          disabled={c === 'USD' && !usdOk}
          title={c === 'USD' && !usdOk ? 'This package has no dollar price' : undefined}
          onClick={() => onChange(c)}
          className={cn('rounded-md px-2.5 py-1 font-medium transition disabled:opacity-40', value === c ? 'bg-fg text-bg' : 'text-fg-muted hover:text-fg')}
        >
          {c}
        </button>
      ))}
    </div>
  );
}

/** Radio cards: pick a package and see its price at once. */
function PackagePicker({ packages, value, onChange, currency }: { packages: HealthClubPackageDTO[]; value: string; onChange: (id: string) => void; currency: CurrencyCode }) {
  return (
    <div role="radiogroup" aria-label="Package" className="grid gap-1.5 sm:grid-cols-2">
      {packages.map((p) => {
        const price = currency === 'USD' ? p.priceMinorUSD : p.priceMinorUGX;
        const on = value === p.id;
        return (
          <button
            key={p.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(p.id)}
            className={cn('rounded-xl border p-2.5 text-left transition', on ? 'border-fg bg-surface-2 ring-1 ring-fg' : 'border-line bg-surface hover:border-fg/40')}
          >
            <span className="block text-[13px] font-semibold text-fg">{p.name}</span>
            <span className="block text-[11.5px] text-fg-muted">{SERVICE_LABEL[p.service]} · {lengthLabel(p.days)}</span>
            <span className="mt-1 block font-mono text-[13px] font-semibold tabular text-fg">{price === null ? 'No price in ' + currency : money(price, currency)}</span>
          </button>
        );
      })}
    </div>
  );
}

function TotalBox({ lines, total, currency }: { lines: [string, string][]; total: bigint | null; currency: CurrencyCode }) {
  return (
    <div className="rounded-xl border border-line bg-surface-2/50 p-3" aria-live="polite">
      {lines.map(([k, v]) => (
        <p key={k} className="flex justify-between text-[12px] text-fg-muted"><span>{k}</span><span className="tabular">{v}</span></p>
      ))}
      <p className="mt-1 flex items-baseline justify-between border-t border-line pt-1.5">
        <span className="text-[12px] font-semibold text-fg">To pay</span>
        <span className="font-mono text-lg font-bold tabular text-fg" data-testid="club-total">{total === null ? '—' : money(total, currency)}</span>
      </p>
    </div>
  );
}

/* ───────────────────────── Package (the club's price list) ───────────────────────── */

const LENGTHS = [1, 7, 30, 90, 180, 365];

export function PackageDialog({ pkg, onClose }: { pkg: HealthClubPackageDTO | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({
    name: pkg?.name ?? '',
    description: pkg?.description ?? '',
    service: (pkg?.service ?? 'FULL_COMBO') as HealthClubService,
    days: String(pkg?.days ?? 1),
    ugx: pkg ? toMajorStr(pkg.priceMinorUGX, 'UGX') : '',
    usd: pkg?.priceMinorUSD ? toMajorStr(pkg.priceMinorUSD, 'USD') : '',
    isAvailable: pkg?.isAvailable ?? true,
  });
  const ugx = toMinorStr(f.ugx, 'UGX');
  const usd = f.usd.trim() ? toMinorStr(f.usd, 'USD') : null;
  const days = Number(f.days);
  const valid = f.name.trim().length >= 2 && ugx !== null && !(f.usd.trim() && usd === null) && Number.isInteger(days) && days >= 1 && days <= 3650;

  const save = useMutation({
    mutationFn: () => {
      const body = { name: f.name.trim(), description: f.description.trim() || null, service: f.service, days, priceMinorUGX: ugx!, priceMinorUSD: usd, isAvailable: f.isAvailable };
      return pkg ? patch(`/healthclub/packages/${pkg.id}`, body) : post('/healthclub/packages', body);
    },
    onSuccess: () => { toast.success(pkg ? `${f.name} saved — the POS menu has the new price too` : `${f.name} added to the club and the POS menu`); refresh(qc); onClose(); },
    onError: (e) => toast.error(errText(e, 'Could not save the package')),
  });

  return (
    <Dialog open onClose={onClose} size="md" title={pkg ? `Edit · ${pkg.name}` : 'New package'} description="One price list: the same package is sold at the POS, and here when enrolling members.">
      <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); if (valid) save.mutate(); }}>
        <TextInput label="Name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Full Club — Monthly" />
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectInput label="Facilities" value={f.service} onChange={(e) => setF({ ...f, service: e.target.value as HealthClubService })}>
            {Object.entries(SERVICE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </SelectInput>
          <TextInput label="Valid for (days)" type="number" min={1} max={3650} value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} hint={Number.isInteger(days) && days >= 1 ? lengthLabel(days) : undefined} />
        </div>
        <div className="flex flex-wrap gap-1.5" aria-label="Common lengths">
          {LENGTHS.map((d) => (
            <button key={d} type="button" onClick={() => setF({ ...f, days: String(d) })} className={cn('rounded-full border px-2.5 py-0.5 text-[11.5px]', Number(f.days) === d ? 'border-fg bg-fg text-bg' : 'border-line text-fg-muted hover:text-fg')}>{lengthLabel(d)}</button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput label="Price (UGX)" required inputMode="numeric" value={f.ugx} onChange={(e) => setF({ ...f, ugx: e.target.value })} error={f.ugx && ugx === null ? 'Numbers only' : undefined} />
          <TextInput label="Price (USD) — optional" inputMode="decimal" value={f.usd} onChange={(e) => setF({ ...f, usd: e.target.value })} error={f.usd.trim() && usd === null ? 'Not a valid amount' : undefined} hint="Leave empty to sell in shillings only" />
        </div>
        <TextArea label="What’s included" rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="e.g. Unlimited gym, steam and sauna, locker, 2 towels" />
        <Switch checked={f.isAvailable} onChange={(v) => setF({ ...f, isAvailable: v })} label="On sale" hint="Switched off, it disappears from the POS and can’t be picked for new members" />
        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={save.isPending} disabled={!valid}>{pkg ? 'Save' : 'Add package'}</Button>
        </div>
      </form>
    </Dialog>
  );
}

/* ───────────────────────── Enrol / renew ───────────────────────── */

/** Print a member's card: the receipt printer (80 mm) or an A4 sheet. */
export function printMemberCard(id: string, paper: '80MM' | 'A4' = '80MM') {
  void printDoc(`/v1/admin/healthclub/memberships/${id}/card?paper=${paper}`);
}

const phoneKey = (p: string | null | undefined) => (p ?? '').replace(/\D/g, '').slice(-9);

export function EnrollDialog({
  packages,
  renewing,
  memberships = [],
  onClose,
  onRenewInstead,
}: {
  packages: HealthClubPackageDTO[];
  renewing: HealthClubMembershipDTO | null;
  /** To spot a phone that already belongs to a member (renew them instead of a second number) */
  memberships?: HealthClubMembershipDTO[];
  onClose: () => void;
  onRenewInstead?: (m: HealthClubMembershipDTO) => void;
}) {
  const qc = useQueryClient();
  const options = useMemo(() => packages.filter((p) => p.days > 1 && p.isAvailable), [packages]);
  const [f, setF] = useState({
    name: renewing?.memberName ?? '', phone: renewing?.memberPhone ?? '', email: renewing?.memberEmail ?? '',
    packageId: renewing?.packageId && options.some((p) => p.id === renewing.packageId) ? renewing.packageId : (options[0]?.id ?? ''),
    discount: '', method: 'CASH' as 'CASH' | 'MOBILE_MONEY' | 'CARD' | 'BANK_TRANSFER', notes: '',
  });
  const [currency, setCurrency] = useState<CurrencyCode>('UGX');
  const [done, setDone] = useState<HealthClubMembershipDTO | null>(null);
  // A renewal carries on from the end of what the member already has (or today, when that has passed).
  const oldEnd = renewing ? addDays(dayOf(renewing.endDate), 1) : null;
  const [start, setStart] = useState(oldEnd && oldEnd > todayYmd() ? oldEnd : todayYmd());
  const pkg = options.find((p) => p.id === f.packageId);
  useEffect(() => { if (pkg && currency === 'USD' && !pkg.priceMinorUSD) setCurrency('UGX'); }, [pkg, currency]);
  const price = priceOf(pkg, currency, f.discount);
  const end = pkg ? addDays(start, pkg.days - 1) : start;
  const ok = f.name.trim().length >= 2 && f.phone.trim().length >= 7 && !!pkg && price?.total != null;
  const already = !renewing && phoneKey(f.phone).length === 9 ? memberships.find((m) => phoneKey(m.memberPhone) === phoneKey(f.phone)) : undefined;

  const save = useMutation({
    mutationFn: () =>
      renewing
        ? post<HealthClubMembershipDTO>(`/healthclub/memberships/${renewing.id}/renew`, {
            packageId: f.packageId, currency, discountMinor: price?.discount.toString() ?? '0', startDate: start, paymentMethod: f.method, notes: f.notes.trim() || undefined,
          })
        : post<HealthClubMembershipDTO>('/healthclub/memberships', {
            memberName: f.name.trim(), memberPhone: f.phone.trim(), memberEmail: f.email.trim() || undefined, packageId: f.packageId, currency,
            discountMinor: price?.discount.toString() ?? '0', startDate: start, paymentMethod: f.method, notes: f.notes.trim() || undefined,
          }),
    onSuccess: (mem) => {
      toast.success(`${renewing ? 'Renewed' : 'Enrolled'} ${mem.memberName} · ${mem.membershipNo}`);
      refresh(qc);
      setDone(mem);
    },
    onError: (e) => toast.error(errText(e, renewing ? 'Could not renew the member' : 'Could not enrol the member')),
  });

  if (done) {
    return (
      <Dialog
        open
        onClose={onClose}
        size="sm"
        title={renewing ? 'Renewed — same member number' : 'Member enrolled'}
        footer={<Button variant="primary" onClick={onClose}>Done</Button>}
      >
        <div className="grid gap-3">
          <div className="rounded-2xl border border-line bg-surface-2/50 p-4 text-center">
            <p className="text-[15px] font-bold">{done.memberName}</p>
            <p className="mt-1 font-mono text-2xl font-extrabold tracking-wider text-accent">{done.membershipNo}</p>
            <p className="mt-1 text-[12.5px] text-fg-muted">{done.packageName} · valid {shortDay(dayOf(done.startDate))} → <b className="text-fg">{shortDay(dayOf(done.endDate))}</b></p>
          </div>
          <p className="text-[12.5px] text-fg-muted">Give the member their card. They show it at the Health Club desk on every visit; it is scanned or the number typed before they go in.</p>
          <Button variant="primary" size="lg" icon={<IdCard className="size-4" />} onClick={() => printMemberCard(done.id, '80MM')}>Print member card (receipt printer)</Button>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" icon={<Printer className="size-3.5" />} onClick={() => printMemberCard(done.id, 'A4')}>Card on A4</Button>
            <Button variant="secondary" icon={<Printer className="size-3.5" />} disabled={!done.documentId} onClick={() => done.documentId && printDocument(done.documentId, '80MM')}>Receipt</Button>
          </div>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={renewing ? `Renew · ${renewing.memberName} (${renewing.membershipNo})` : 'Enrol a member'}
      description={renewing ? 'They keep their member number and card; the new period is added after the current one.' : 'Choose the package — the price, dates, receipt and member card follow from it.'}
    >
      {options.length === 0 ? (
        <p className="rounded-lg border border-line bg-surface-2/50 p-3 text-[13px] text-fg-muted">There are no membership packages on sale yet. Add one under <b>Packages &amp; prices</b>.</p>
      ) : (
        <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); if (ok) save.mutate(); }}>
          {renewing ? (
            <p className="rounded-lg bg-surface-2 p-2.5 text-[12.5px]">
              <b>{renewing.memberName}</b> · {renewing.memberPhone || 'no phone'} · {renewing.isActive ? `valid until ${shortDay(dayOf(renewing.endDate))}` : renewing.paused ? 'paused' : `ended ${shortDay(dayOf(renewing.endDate))}`}
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-3">
              <TextInput label="Full name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
              <TextInput label="Phone" required placeholder="+256 77…" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
              <TextInput label="Email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
            </div>
          )}
          {already && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/50 bg-warning/10 px-3 py-2 text-[12.5px]">
              <span>This phone belongs to <b>{already.memberName}</b> ({already.membershipNo}). A returning member keeps their number.</span>
              {onRenewInstead && <Button size="sm" variant="secondary" onClick={() => onRenewInstead(already)}>Renew {already.membershipNo} instead</Button>}
            </div>
          )}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[12px] font-medium text-fg">Package</span>
              <CurrencyToggle value={currency} onChange={setCurrency} usdOk={options.some((p) => p.priceMinorUSD)} />
            </div>
            <PackagePicker packages={options} value={f.packageId} onChange={(id) => setF({ ...f, packageId: id })} currency={currency} />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <TextInput label="Starts" type="date" value={start} onChange={(e) => e.target.value && setStart(e.target.value)} hint={pkg ? `Valid until ${shortDay(end)}` : undefined} />
            <TextInput label={`Discount (${currency})`} inputMode="decimal" value={f.discount} onChange={(e) => setF({ ...f, discount: e.target.value })} error={price?.bad ? 'Not more than the price' : undefined} placeholder="0" />
            <SelectInput label="Paid by" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value as typeof f.method })}>
              <option value="CASH">Cash</option><option value="MOBILE_MONEY">Mobile money</option><option value="CARD">Card</option><option value="BANK_TRANSFER">Bank transfer</option>
            </SelectInput>
          </div>
          <TotalBox
            currency={currency}
            total={price?.total ?? null}
            lines={pkg && price?.list != null ? [[pkg.name, money(price.list, currency)], ...(price.discount > 0n ? ([['Discount', `− ${money(price.discount, currency)}`]] as [string, string][]) : [])] : []}
          />
          <div className="flex justify-end gap-2 border-t border-line pt-3">
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary" loading={save.isPending} disabled={!ok}>{renewing ? 'Renew' : 'Enrol'} &amp; issue receipt</Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

/* ───────────────────────── Edit a member ───────────────────────── */

export function EditMemberDialog({ member, canDelete, onClose, onRenew }: { member: HealthClubMembershipDTO; canDelete: boolean; onClose: () => void; onRenew: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({
    name: member.memberName, phone: member.memberPhone, email: member.memberEmail ?? '', notes: member.notes ?? '',
    start: dayOf(member.startDate), end: dayOf(member.endDate), paused: member.paused,
  });
  const save = useMutation({
    mutationFn: () => patch(`/healthclub/memberships/${member.id}`, {
      memberName: f.name.trim(), memberPhone: f.phone.trim(), memberEmail: f.email.trim(), notes: f.notes.trim() || null,
      startDate: f.start, endDate: f.end, isActive: !f.paused,
    }),
    onSuccess: () => { toast.success(`${f.name} saved`); refresh(qc); onClose(); },
    onError: (e) => toast.error(errText(e, 'Could not save')),
  });
  const remove = useMutation({
    mutationFn: () => del(`/healthclub/memberships/${member.id}`),
    onSuccess: () => { toast.success(`${member.memberName} removed`); refresh(qc); onClose(); },
    onError: (e) => toast.error(errText(e, 'Could not remove the member')),
  });
  const ok = f.name.trim().length >= 2 && f.phone.trim().length >= 7 && f.end >= f.start;
  return (
    <Dialog open onClose={onClose} size="md" title={`${member.membershipNo} · ${member.memberName}`} description={`${member.packageName ?? SERVICE_LABEL[member.service]} · paid ${money(member.amountMinor, member.currency)}`}>
      <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); if (ok) save.mutate(); }}>
        <TextInput label="Full name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput label="Phone" required value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
          <TextInput label="Email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput label="Starts" type="date" value={f.start} onChange={(e) => e.target.value && setF({ ...f, start: e.target.value })} />
          <TextInput label="Ends" type="date" value={f.end} onChange={(e) => e.target.value && setF({ ...f, end: e.target.value })} error={f.end < f.start ? 'Before the start' : undefined} hint="Move it to extend or end early" />
        </div>
        <TextArea label="Notes" rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        <Switch checked={f.paused} onChange={(v) => setF({ ...f, paused: v })} label="Pause this membership" hint="A paused member can’t check in until it’s resumed" />
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <div className="flex gap-2">
            <Button type="button" variant="secondary" onClick={onRenew}>Renew</Button>
            {canDelete && <Button type="button" variant="danger" loading={remove.isPending} onClick={() => { if (confirm(`Remove ${member.memberName} (${member.membershipNo})? Their visits stay in the log and the receipt stays with the accounts.`)) remove.mutate(); }}>Remove</Button>}
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary" loading={save.isPending} disabled={!ok}>Save</Button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}

/* ───────────────────────── Check in ───────────────────────── */

export function CheckInDialog({ packages, memberships, presetMemberId, onClose }: { packages: HealthClubPackageDTO[]; memberships: HealthClubMembershipDTO[]; presetMemberId?: string; onClose: () => void }) {
  const qc = useQueryClient();
  const passes = useMemo(() => packages.filter((p) => p.days === 1 && p.isAvailable), [packages]);
  const active = useMemo(() => memberships.filter((x) => x.isActive), [memberships]);
  const preset = presetMemberId ? active.find((x) => x.id === presetMemberId) : undefined;
  const [mode, setMode] = useState<'WALK_IN' | 'MEMBER' | 'RESIDENT'>(preset ? 'MEMBER' : 'WALK_IN');
  const [membershipId, setMembershipId] = useState(preset?.id ?? '');
  const [guestName, setGuestName] = useState(preset?.memberName ?? '');
  const [guestPhone, setGuestPhone] = useState(preset?.memberPhone ?? '');
  // A room guest: included in the stay, or charged to the room bill (ADR-093)
  const [reservationId, setReservationId] = useState('');
  const [roomPays, setRoomPays] = useState<'INCLUDED' | 'ROOM'>('INCLUDED');
  const guests = useQuery({ queryKey: ['pos', 'in-house-guests'], queryFn: () => get<PosInHouseGuestDTO[]>('/pos/in-house-guests'), enabled: mode === 'RESIDENT' });
  const [packageId, setPackageId] = useState(passes[0]?.id ?? '');
  const [currency, setCurrency] = useState<CurrencyCode>('UGX');
  const [discount, setDiscount] = useState('');
  const [method, setMethod] = useState<'CASH' | 'MOBILE_MONEY' | 'CARD'>('CASH');
  const [towels, setTowels] = useState('1');
  const [sandals, setSandals] = useState(true);
  const [cap, setCap] = useState(true);
  const [rope, setRope] = useState(false);
  const [locker, setLocker] = useState('');

  const pass = passes.find((p) => p.id === packageId);
  const member = active.find((x) => x.id === membershipId);
  useEffect(() => { if (pass && currency === 'USD' && !pass.priceMinorUSD) setCurrency('UGX'); }, [pass, currency]);
  const price = priceOf(pass, currency, discount);
  const pays = mode === 'WALK_IN';
  const toRoom = mode === 'RESIDENT' && roomPays === 'ROOM';
  const ok = (mode === 'WALK_IN' || guestName.trim().length >= 2) && (mode === 'MEMBER' ? !!member : !!pass) && (!pays || price?.total != null) && (mode !== 'RESIDENT' || !!reservationId);

  const save = useMutation({
    mutationFn: () => post<HealthClubAccessLogDTO>('/healthclub/checkin', {
      membershipId: mode === 'MEMBER' ? membershipId : undefined,
      packageId: mode === 'MEMBER' ? undefined : packageId,
      guestName: mode === 'WALK_IN' ? undefined : guestName.trim(), guestPhone: mode === 'WALK_IN' ? undefined : guestPhone.trim() || undefined,
      service: (mode === 'MEMBER' ? member?.service : pass?.service) ?? 'FULL_COMBO',
      tier: mode === 'MEMBER' ? member?.tier : mode === 'RESIDENT' ? 'RESIDENT_GUEST' : 'DAILY_PASS',
      reservationId: mode === 'RESIDENT' ? reservationId : undefined,
      currency, discountMinor: pays ? (price?.discount.toString() ?? '0') : '0',
      paymentMethod: pays ? method : toRoom ? 'ROOM_FOLIO' : 'MEMBER_PASS',
      gymTowelsIssued: Number(towels) || 0, sandalsIssued: sandals, showerCapIssued: cap, ropeIssued: rope, lockerNumber: locker.trim() || undefined,
    }),
    onSuccess: (log) => {
      toast.success(`${log.guestName} checked in`, log.documentId ? { action: { label: 'Print 80mm', onClick: () => printDocument(log.documentId!, '80MM') } } : undefined);
      refresh(qc);
      onClose();
    },
    onError: (e) => toast.error(errText(e, 'Check-in failed')),
  });

  return (
    <Dialog open onClose={onClose} size="lg" title="Health club check-in">
      <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); if (ok) save.mutate(); }}>
        <div role="radiogroup" aria-label="Who is checking in" className="grid grid-cols-3 gap-1.5">
          {(['WALK_IN', 'MEMBER', 'RESIDENT'] as const).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={mode === k} onClick={() => setMode(k)} className={cn('rounded-lg border px-2.5 py-1.5 text-[12px] font-semibold', mode === k ? 'border-fg bg-fg text-bg' : 'border-line bg-surface-2 text-fg-muted')}>
              {k === 'WALK_IN' ? 'Day pass (pays now)' : k === 'MEMBER' ? 'Member' : 'Room guest (included)'}
            </button>
          ))}
        </div>

        {mode === 'MEMBER' && (
          <SelectInput label="Member" value={membershipId} onChange={(e) => {
            setMembershipId(e.target.value);
            const x = active.find((a) => a.id === e.target.value);
            if (x) { setGuestName(x.memberName); setGuestPhone(x.memberPhone); }
          }}>
            <option value="">— Choose a member —</option>
            {active.map((x) => <option key={x.id} value={x.id}>{x.membershipNo} · {x.memberName} ({x.packageName ?? SERVICE_LABEL[x.service]}, until {shortDay(dayOf(x.endDate))})</option>)}
          </SelectInput>
        )}

        {mode === 'RESIDENT' && (
          <div className="grid gap-2">
            <span className="text-[12px] font-medium text-fg">Room guest</span>
            <RoomGuestPicker
              guests={guests.data ?? []}
              value={reservationId}
              billCurrency={toRoom ? currency : undefined}
              autoFocus
              onChange={(g) => { setReservationId(g?.reservationId ?? ''); if (g) { setGuestName(g.guestName); setGuestPhone(g.guestPhone ?? ''); } }}
            />
            <div role="radiogroup" aria-label="Who pays" className="grid grid-cols-2 gap-1.5">
              {(['INCLUDED', 'ROOM'] as const).map((k) => (
                <button key={k} type="button" role="radio" aria-checked={roomPays === k} onClick={() => setRoomPays(k)} className={cn('rounded-lg border px-2.5 py-1.5 text-[12px] font-semibold', roomPays === k ? 'border-fg bg-fg text-bg' : 'border-line bg-surface-2 text-fg-muted')}>
                  {k === 'INCLUDED' ? 'Included in the stay' : 'Charge to the room bill'}
                </button>
              ))}
            </div>
          </div>
        )}

        {mode === 'WALK_IN' ? (
          <div className="grid gap-3 sm:grid-cols-[2fr_1fr] sm:items-end">
            <p className="rounded-lg bg-surface-2 p-2.5 text-[12.5px] text-fg-muted">No name needed. The receipt carries its own unique tag.</p>
            <TextInput label="Locker #" value={locker} onChange={(e) => setLocker(e.target.value)} placeholder="L-14" />
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-3">
            <TextInput label="Guest name" required value={guestName} onChange={(e) => setGuestName(e.target.value)} />
            <TextInput label="Phone" value={guestPhone} onChange={(e) => setGuestPhone(e.target.value)} />
            <TextInput label="Locker #" value={locker} onChange={(e) => setLocker(e.target.value)} placeholder="L-14" />
          </div>
        )}

        {mode !== 'MEMBER' && (
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[12px] font-medium text-fg">{mode === 'RESIDENT' ? 'Facilities' : 'Day pass'}</span>
              {pays && <CurrencyToggle value={currency} onChange={setCurrency} usdOk={passes.some((p) => p.priceMinorUSD)} />}
            </div>
            {passes.length === 0 ? <p className="rounded-lg border border-line bg-surface-2/50 p-3 text-[13px] text-fg-muted">No day passes are on sale. Add one under Packages &amp; prices.</p> : <PackagePicker packages={passes} value={packageId} onChange={setPackageId} currency={currency} />}
          </div>
        )}

        {pays && (
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_1.2fr]">
            <TextInput label={`Discount (${currency})`} inputMode="decimal" placeholder="0" value={discount} onChange={(e) => setDiscount(e.target.value)} error={price?.bad ? 'Not more than the price' : undefined} />
            <SelectInput label="Paid by" value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
              <option value="CASH">Cash (auto-receipt)</option><option value="MOBILE_MONEY">Mobile money</option><option value="CARD">Card</option>
            </SelectInput>
            <div className="sm:pt-5"><TotalBox currency={currency} total={price?.total ?? null} lines={[]} /></div>
          </div>
        )}
        {mode === 'MEMBER' && member && <p className="rounded-lg bg-surface-2 p-2.5 text-[12.5px] text-fg-muted">Covered by {member.packageName ?? 'the membership'} until <b className="text-fg">{shortDay(dayOf(member.endDate))}</b> — nothing to pay.</p>}
        {mode === 'RESIDENT' && (
          <p className="rounded-lg bg-surface-2 p-2.5 text-[12.5px] text-fg-muted">
            {toRoom ? <>The pass price{price?.total != null ? <> (<b className="text-fg">{money(price.total, currency)}</b>)</> : ''} goes on the room bill and is paid at check-out.</> : 'Included in the room stay — nothing to pay.'}
          </p>
        )}

        <div className="grid grid-cols-2 items-center gap-3 rounded-lg border border-line p-3">
          <TextInput label="Gym towels issued" type="number" min={0} max={5} value={towels} onChange={(e) => setTowels(e.target.value)} />
          <div className="space-y-1.5 pt-2">
            <Switch label="Spa sandals" checked={sandals} onChange={setSandals} />
            <Switch label="Shower cap" checked={cap} onChange={setCap} />
            <Switch label="Skipping rope" checked={rope} onChange={setRope} />
          </div>
        </div>
        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={save.isPending} disabled={!ok}>Check in{pays && price?.total != null && price.total > 0n ? ` · ${money(price.total, currency)}` : ''}</Button>
        </div>
      </form>
    </Dialog>
  );
}
