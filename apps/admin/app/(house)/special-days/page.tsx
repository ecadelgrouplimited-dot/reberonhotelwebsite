'use client';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ExternalLink, PartyPopper } from 'lucide-react';
import type { OccasionAdminDTO, OccasionReservationAdminDTO, OccasionRowDTO } from '@reberon/contracts';
import { ApiError, get, patch } from '@/lib/api';
import { money } from '@/lib/money';
import { useCan } from '@/lib/providers';
import { Empty, PageHeader, Tabs } from '@/components/ui/bits';
import { Button } from '@/components/ui/button';
import { useConfirm } from '@/components/ui/confirm';
import { SelectInput } from '@/components/ui/field';
import { ReservationsTab } from '@/components/special-days/reservations';
import { PlanTab } from '@/components/special-days/plan';
import { BannerTab } from '@/components/special-days/banner';
import { SetupTab } from '@/components/special-days/setup';

type Tab = 'list' | 'plan' | 'banner' | 'setup';

/** New Year and other special days (ADR-113): who is coming, what to prepare, who has paid. */
export default function SpecialDaysPage() {
  const can = useCan();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [tab, setTab] = useState<Tab>('list');
  const [id, setId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const t = q.get('tab') as Tab | null;
    if (t && ['list', 'plan', 'banner', 'setup'].includes(t)) setTab(t);
    setOpenId(q.get('open'));
  }, []);
  const list = useQuery({ queryKey: ['occasions'], queryFn: () => get<OccasionRowDTO[]>('/occasions') });
  // The next one coming, else the latest
  const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
  const next = list.data?.filter((o) => o.lastDay >= today).at(-1) ?? list.data?.[0];
  const current = id ?? next?.id ?? null;
  const day = useQuery({ queryKey: ['occasions', current], queryFn: () => get<OccasionAdminDTO>(`/occasions/${current}`), enabled: !!current, refetchInterval: 30_000 });
  const rows = useQuery({ queryKey: ['occasions', current, 'reservations'], queryFn: () => get<OccasionReservationAdminDTO[]>(`/occasions/${current}/reservations`), enabled: !!current, refetchInterval: 30_000 });
  const d = day.data;
  const changed = () => void qc.invalidateQueries({ queryKey: ['occasions'] });

  const toggle = async () => {
    if (!d) return;
    const opening = !d.isOpen;
    const warn = opening && !d.config.payTo.length;
    const ok = await confirm({
      title: opening ? `Open reservations for ${d.name}?` : `Close reservations for ${d.name}?`,
      body: opening ? `Guests will see it on the menu and can reserve at ${d.url.replace(/^https?:\/\//, '')}.${warn ? ' No mobile money number is set yet, so guests will be told to pay at the hotel.' : ''}` : 'No new reservations. Guests who have one can still open their ticket.',
      confirm: opening ? 'Open reservations' : 'Close reservations',
    });
    if (!ok) return;
    try {
      await patch(`/occasions/${d.id}`, { name: d.name, slug: d.slug, isOpen: opening, config: d.config });
      toast.success(opening ? 'Reservations are open' : 'Reservations are closed');
      changed();
    } catch (e) {
      toast.error((e as ApiError).message);
    }
  };

  const sum = (f: (p: OccasionAdminDTO['plan'][number]) => number) => d?.plan.reduce((n, p) => n + f(p), 0) ?? 0;
  const cash = (k: 'expectedMinor' | 'paidMinor') => money(d?.plan.reduce((n, p) => n + BigInt(p[k]), 0n) ?? 0n, 'UGX');

  return (
    <div className="fade-in">
      <PageHeader
        title="New Year & Special Days"
        description="Reservations guests make for a special day: how many are coming, what to prepare and who has paid"
        actions={
          <>
            {d && (
              <a href={d.isOpen ? d.url : d.previewUrl} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[12.5px] font-semibold hover:bg-surface-2">
                {d.isOpen ? 'Guest page' : 'Preview guest page'} <ExternalLink className="size-3.5" />
              </a>
            )}
            {can('occasions:manage') && d && !creating && <Button variant={d.isOpen ? 'secondary' : 'primary'} onClick={() => void toggle()}>{d.isOpen ? 'Close reservations' : 'Open reservations'}</Button>}
          </>
        }
      />
      {list.isError ? (
        <div className="card p-10 text-center text-sm text-danger">Could not load special days. {(list.error as Error).message}</div>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-end gap-3">
            {(list.data?.length ?? 0) > 1 && !creating && (
              <SelectInput label="Special day" wrapClassName="w-72" value={current ?? ''} onChange={(e) => setId(e.target.value)}>
                {list.data!.map((o) => <option key={o.id} value={o.id}>{o.name} ({o.firstDay.slice(0, 4)})</option>)}
              </SelectInput>
            )}
            {d && !creating && <p className="pb-1 text-[13px] text-fg-muted"><b className="text-fg">{d.name}</b> · {d.isOpen ? 'Reservations are open' : 'Reservations are closed: guests cannot see this page yet'}</p>}
            {can('occasions:manage') && !creating && list.data && <Button className="ml-auto" variant="ghost" icon={<PartyPopper className="size-3.5" />} onClick={() => { setCreating(true); setTab('setup'); }}>New special day</Button>}
          </div>
          {creating ? (
            <SetupTab key="new" data={null} base={d ?? null} onSaved={(o) => { setCreating(false); setId(o.id); changed(); }} onCancel={() => { setCreating(false); setTab('list'); }} />
          ) : !current && list.data ? (
            <Empty title="No special days yet" body="Add one to start taking reservations." />
          ) : !d ? (
            <div className="card p-10 text-center text-sm text-fg-muted">{day.isError ? (day.error as Error).message : 'Loading…'}</div>
          ) : (
            <>
              <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
                {([
                  ['Guests reserved', sum((p) => p.reserved).toLocaleString()],
                  ['Plan for, with walk-ins', sum((p) => p.planFor).toLocaleString()],
                  ['Arrived', sum((p) => p.arrivedGuests).toLocaleString()],
                  ['Ordered ahead', cash('expectedMinor')],
                  ['Paid ahead', cash('paidMinor')],
                ] as const).map(([l, v]) => (
                  <div key={l} className="card px-3.5 py-2.5">
                    <div className="text-[12px] text-fg-muted">{l}</div>
                    <div className="mt-0.5 text-lg font-semibold tabular">{v}</div>
                  </div>
                ))}
              </div>
              <Tabs
                className="mb-4"
                value={tab}
                onChange={(t) => { setTab(t); window.history.replaceState(null, '', t === 'list' ? '/special-days' : `/special-days?tab=${t}`); }}
                items={[
                  { value: 'list', label: 'Reservations', count: rows.data?.length },
                  { value: 'plan', label: 'What to prepare' },
                  ...(can('occasions:manage') ? [{ value: 'banner' as const, label: 'Website banner' }, { value: 'setup' as const, label: 'Set up' }] : []),
                ]}
              />
              {tab === 'list' ? (
                <ReservationsTab o={d} rows={rows.data} error={rows.error as Error | null} openId={openId} setOpenId={setOpenId} onChanged={changed} />
              ) : tab === 'plan' ? (
                <PlanTab o={d} />
              ) : !can('occasions:manage') ? null : tab === 'banner' ? (
                <BannerTab key={d.id} data={d} onSaved={changed} />
              ) : (
                <SetupTab key={d.id} data={d} base={null} onSaved={changed} onCancel={null} />
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
