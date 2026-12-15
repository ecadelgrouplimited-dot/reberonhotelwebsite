'use client';
import { useEffect, useState } from 'react';
import { useCan } from '@/lib/providers';
import { PageHeader, Tabs } from '@/components/ui/bits';
import { MyRounds } from '@/components/rounds/my-rounds';
import { TodayBoard } from '@/components/rounds/today-board';
import { CheckpointsAdmin } from '@/components/rounds/checkpoints-admin';
import { AreasAdmin } from '@/components/rounds/areas-admin';
import { ScanLog } from '@/components/rounds/scan-log';
import { Performance } from '@/components/rounds/performance';
import { StaffAccess } from '@/components/rounds/staff-access';

type Tab = 'MINE' | 'TODAY' | 'CHECKPOINTS' | 'AREAS' | 'LOG' | 'REPORT' | 'SIGNIN';

/** Duty Rounds (M23, ADR-095): staff scan and tick; a manager confirms at the place; the day is accountable. */
export default function RoundsPage() {
  const can = useCan();
  const manager = can('rounds:confirm');
  const [tab, setTab] = useState<Tab>('MINE');
  const [openToken, setOpenToken] = useState<string | null>(null);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const t = p.get('t');
    if (t) {
      setOpenToken(t);
      setTab('MINE');
      window.history.replaceState(null, '', '/rounds');
    } else if (manager && p.get('tab') !== 'mine') setTab((p.get('tab')?.toUpperCase() as Tab) || 'TODAY');
  }, [manager]);

  return (
    <div className="fade-in">
      <PageHeader title="Duty Rounds" description={manager ? 'Checkpoints scanned on time, checked and confirmed by a manager at the place' : 'Your rounds today: scan the sticker at each place and answer its checks'} />
      {manager && (
        <Tabs
          className="mb-4"
          value={tab}
          onChange={setTab}
          items={[
            { value: 'TODAY', label: 'Today' },
            { value: 'MINE', label: 'Scan & confirm' },
            { value: 'CHECKPOINTS', label: 'Checkpoints' },
            { value: 'AREAS', label: 'Areas' },
            { value: 'LOG', label: 'Scan log' },
            { value: 'REPORT', label: 'Performance' },
            ...(can('rounds:manage') || can('hr:manage') ? [{ value: 'SIGNIN' as const, label: 'Staff sign-in' }] : []),
          ]}
        />
      )}
      {tab === 'MINE' || !manager ? <MyRounds key={openToken ?? 'mine'} openToken={openToken} /> : tab === 'TODAY' ? <TodayBoard /> : tab === 'CHECKPOINTS' ? <CheckpointsAdmin /> : tab === 'AREAS' ? <AreasAdmin /> : tab === 'REPORT' ? <Performance /> : tab === 'SIGNIN' ? <StaffAccess /> : <ScanLog />}
    </div>
  );
}
