'use client';
import { use, useEffect, useState } from 'react';
import { BadgeCheck, CircleAlert, Clock } from 'lucide-react';
import type { PublicRoundReceiptDTO } from '@reberon/contracts';
import { Skeleton } from '@/components/ui/bits';

const when = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Kampala', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

/** A shared duty-round receipt: opens for anyone with the link, shows no photo or position. */
export default function ReceiptPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  const [r, setR] = useState<PublicRoundReceiptDTO | null | 'loading'>('loading');
  useEffect(() => {
    fetch(`/v1/staff/receipt/${encodeURIComponent(code)}`)
      .then((x) => (x.ok ? (x.json() as Promise<PublicRoundReceiptDTO>) : null))
      .then(setR)
      .catch(() => setR(null));
  }, [code]);

  if (r === 'loading') return <main className="mx-auto max-w-md px-4 py-8"><Skeleton className="h-96" /></main>;
  if (!r) return <main className="mx-auto max-w-md px-4 py-12 text-center"><p className="text-[18px] font-bold">Receipt not found</p><p className="mt-1 text-[13px] text-fg-muted">The link is incomplete or was changed.</p></main>;
  const tone = r.status === 'CONFIRMED' ? 'text-success' : r.status === 'REJECTED' ? 'text-danger' : 'text-warning';
  return (
    <main className="mx-auto max-w-md px-4 py-6">
      <article className="card overflow-hidden">
        <div className="bg-[#1A1E43] px-5 py-4 text-white">
          <p className="text-[12px] font-semibold uppercase tracking-wider text-white/70">{r.hotelName} · Duty round receipt</p>
          <p className="mt-1 text-[28px] font-bold text-[#E88432]">{r.number}</p>
        </div>
        <div className="grid gap-4 p-5">
          <p className={`flex items-center gap-2 text-[15px] font-semibold ${tone}`}>
            {r.status === 'CONFIRMED' ? <BadgeCheck className="size-5" /> : r.status === 'REJECTED' ? <CircleAlert className="size-5" /> : <Clock className="size-5" />}
            {r.status === 'CONFIRMED' ? `Confirmed by ${r.confirmedByName}` : r.status === 'REJECTED' ? `Rejected by ${r.confirmedByName}` : 'Waiting for a manager to confirm'}
          </p>
          {r.confirmedAt && <p className="-mt-3 text-[12.5px] text-fg-muted">{when(r.confirmedAt)}</p>}
          <dl className="grid gap-3 text-[14px]">
            <div><dt className="text-[11.5px] font-semibold uppercase text-fg-subtle">Checkpoint</dt><dd className="font-medium">{r.checkpointName}{r.zone ? ` · ${r.zone}` : ''}</dd></div>
            <div><dt className="text-[11.5px] font-semibold uppercase text-fg-subtle">Done by</dt><dd className="font-medium">{r.userName}</dd></div>
            <div><dt className="text-[11.5px] font-semibold uppercase text-fg-subtle">When</dt><dd className="font-medium">{when(r.scannedAt)} · {r.timing === 'ON_TIME' ? 'on time' : r.timing === 'LATE' ? 'late' : 'extra visit'}</dd></div>
          </dl>
          {r.confirmNote && <p className="rounded-xl bg-surface-2 p-3 text-[13px]">{r.confirmNote}</p>}
          {r.answers.length > 0 && (
            <ul className="grid gap-1 text-[13px]">
              {r.answers.map((a, i) => (
                <li key={i} className={`flex justify-between gap-3 rounded-lg px-2 py-1 ${a.alert ? 'bg-warning/10' : 'bg-surface-2/60'}`}>
                  <span>{a.label}</span>
                  <b className={a.alert ? 'text-warning' : ''}>{a.value === 'YES' ? 'Yes' : a.value === 'NO' ? 'No' : a.value}</b>
                </li>
              ))}
            </ul>
          )}
        </div>
      </article>
      <p className="mt-3 text-center text-[11.5px] text-fg-subtle">This page is the hotel’s record of the round. It carries no photo or position.</p>
    </main>
  );
}
