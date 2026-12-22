'use client';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import type { GuestMenuAdminDTO } from '@reberon/contracts';
import { get } from '@/lib/api';
import { PageHeader, Tabs } from '@/components/ui/bits';
import { MenuEditor } from '@/components/guest-menu/menu-editor';
import { QrCodes } from '@/components/guest-menu/qr-codes';
import { LookAndFeel } from '@/components/guest-menu/look-and-feel';

type Tab = 'menu' | 'qr' | 'look';

/** Guest Menu & QR (ADR-106): the menu guests open on their phones at menu.reberonhotel.com. */
export default function GuestMenuPage() {
  const [tab, setTab] = useState<Tab>('menu');
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab') as Tab | null;
    if (t && ['menu', 'qr', 'look'].includes(t)) setTab(t);
  }, []);
  const q = useQuery({ queryKey: ['guest-menu'], queryFn: () => get<GuestMenuAdminDTO>('/guest-menu') });
  const d = q.data;

  return (
    <div className="fade-in">
      <PageHeader
        title="Guest Menu & QR"
        description="The menu guests open by scanning a code: what’s on it, the codes on tables and rooms, and how it looks"
        actions={
          d && (
            <a href={d.menuUrl} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-[13px] font-semibold hover:border-line-strong">
              {d.menuUrl.replace(/^https?:\/\//, '')} <ExternalLink className="size-3.5" />
            </a>
          )
        }
      />
      {d && (
        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
          {[
            ['Items on show', d.stats.items - d.stats.hidden],
            ['Sold out today', d.stats.soldOut],
            ['Hidden', d.stats.hidden],
            ['Scans today', d.stats.scansToday],
            ['Scans in all', d.stats.scans],
          ].map(([l, v]) => (
            <div key={l} className="card px-3.5 py-2.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-fg-subtle">{l}</div>
              <div className="mt-0.5 text-xl font-semibold tabular">{Number(v).toLocaleString()}</div>
            </div>
          ))}
        </div>
      )}
      <Tabs
        className="mb-4"
        value={tab}
        onChange={(t) => { setTab(t); window.history.replaceState(null, '', t === 'menu' ? '/guest-menu' : `/guest-menu?tab=${t}`); }}
        items={[
          { value: 'menu', label: 'Menu', count: d ? d.stats.items : undefined },
          { value: 'qr', label: 'QR codes' },
          { value: 'look', label: 'Look & feel' },
        ]}
      />
      {q.isLoading ? (
        <div className="card p-10 text-center text-sm text-fg-muted">Loading the menu…</div>
      ) : q.isError || !d ? (
        <div className="card p-10 text-center text-sm text-danger">Could not load the guest menu. {(q.error as Error)?.message}</div>
      ) : tab === 'menu' ? (
        <MenuEditor data={d} onChanged={() => void q.refetch()} />
      ) : tab === 'qr' ? (
        <QrCodes data={d} />
      ) : (
        <LookAndFeel data={d} />
      )}
    </div>
  );
}
