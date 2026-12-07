'use client';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import type { MoneyByCurrency } from '@reberon/contracts';
import { get } from '@/lib/api';
import { money } from '@/lib/money';
import { Section, Skeleton } from '@/components/ui/bits';
import { DataTable, Kpi, big, mm } from './finance-ui';

export type RemovedDTO = {
  from: string;
  to: string;
  bookingsDeleted: number;
  deletedValue: MoneyByCurrency;
  paidOnDeleted: MoneyByCurrency;
  clearOuts: number;
  staysReset: number;
  rows: { id: string; at: string; kind: 'BOOKING' | 'CLEAR_OUT'; by: string; summary: string; reason: string | null; code: string | null; guest: string | null; stay: string | null; status: string | null; currency: string | null; totalMinor: string | null; paidMinor: string | null }[];
  resets: { id: string; at: string; reservationId: string; code: string; guest: string; currency: string; totalMinor: string; summary: string }[];
};

const when = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Kampala' }).format(new Date(iso));

/** What was deleted or cleared in the period — so a number that moved can always be explained. */
export function RemovedRecords({ from, to }: { from: string; to: string }) {
  const { data: d, isLoading } = useQuery({ queryKey: ['removed', from, to], queryFn: () => get<RemovedDTO>(`/reports/removed?from=${from}&to=${to}`) });
  if (isLoading || !d) return <Skeleton className="h-48 w-full" />;
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Bookings deleted" value={d.bookingsDeleted} sub="removed for good, each one recorded below" />
        <Kpi label="Value of deleted bookings" value={mm(d.deletedValue)} />
        <Kpi label="Payments on deleted bookings" value={mm(d.paidOnDeleted)} tone={big(d.paidOnDeleted.UGX) ? 'bad' : undefined} sub="no longer in cash reports" />
        <Kpi label="Stays reset to unpaid" value={d.staysReset} sub={`${d.clearOuts} launch clear-out${d.clearOuts === 1 ? '' : 's'}`} />
      </div>
      <p className="rounded-xl border border-line bg-surface-2/40 px-4 py-3 text-[12.5px] text-fg-muted">
        Deleted bookings and cleared test payments leave the revenue, cash and owed figures. This page keeps the record: who removed what, when and why. A stay whose test payments were cleared stays on the books with nothing paid, so it appears as owed until it is paid or deleted.
      </p>
      <Section title="Deleted bookings and clear-outs" description="Newest first. Taken from the audit trail, which cannot be edited">
        <DataTable
          head={['When', 'What', 'Guest', 'Stay', 'Total', 'Paid', 'By', 'Reason']}
          rows={d.rows.map((r) => [
            when(r.at),
            r.kind === 'BOOKING' ? <span key="k" className="font-mono">{r.code}</span> : <span key="k" className="text-fg-muted">Launch clear-out</span>,
            r.guest ?? '—',
            r.stay ?? '—',
            r.totalMinor && r.currency ? money(r.totalMinor, r.currency) : '—',
            r.paidMinor && r.currency ? money(r.paidMinor, r.currency) : '—',
            r.by,
            r.kind === 'BOOKING' ? (r.reason ?? '—') : r.summary,
          ])}
          empty="Nothing has been deleted in this period."
        />
      </Section>
      {d.resets.length > 0 && (
        <Section title="Stays whose test payments were cleared" description="Still on the books, now showing nothing paid — pay, cancel or delete them">
          <DataTable
            head={['When', 'Booking', 'Guest', 'Total']}
            rows={d.resets.map((r) => [when(r.at), <Link key="c" href={`/reservations/${r.reservationId}`} className="font-mono hover:underline">{r.code}</Link>, r.guest, money(r.totalMinor, r.currency)])}
            empty=""
          />
        </Section>
      )}
    </>
  );
}

/** A quiet line on the owner brief when records were removed this month. */
export function RemovedNote({ from, to }: { from: string; to: string }) {
  const { data: d } = useQuery({ queryKey: ['removed', from, to], queryFn: () => get<RemovedDTO>(`/reports/removed?from=${from}&to=${to}`) });
  if (!d || (!d.bookingsDeleted && !d.staysReset)) return null;
  return (
    <Link href="/reports?tab=REMOVED" className="flex items-start gap-2.5 rounded-xl border border-line bg-surface-2/40 p-3 text-[12.5px] transition hover:border-line-strong">
      <Trash2 className="mt-0.5 size-4 shrink-0 text-fg-subtle" aria-hidden />
      <span className="min-w-0 flex-1 text-fg-muted">
        <b className="text-fg">Removed this month: </b>
        {d.bookingsDeleted} deleted booking{d.bookingsDeleted === 1 ? '' : 's'}{big(d.paidOnDeleted.UGX) ? ` (${mm(d.paidOnDeleted)} paid on them)` : ''}
        {d.staysReset ? `, ${d.staysReset} stay${d.staysReset === 1 ? '' : 's'} reset to unpaid` : ''}. These are not in the money figures. See who removed what.
      </span>
    </Link>
  );
}
