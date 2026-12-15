'use client';
import { useEffect, useState } from 'react';
import { UserRound } from 'lucide-react';
import type { RoundScanDTO } from '@reberon/contracts';
import { cn } from '@/lib/cn';
import { Pill } from '@/components/ui/bits';
import { privateImage } from './capture';

const kampala = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Kampala', ...o }).format(new Date(iso));
export const timeOf = (iso: string) => kampala(iso, { hour: '2-digit', minute: '2-digit' });
export const dayTimeOf = (iso: string) => kampala(iso, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const FLAG: Record<string, string> = {
  ITEM_FAILED: 'Problem reported',
  OFF_RADIUS: 'Away from the sticker',
  NO_GPS: 'No position',
  WEAK_GPS: 'Weak GPS',
  CLOCK: 'Phone clock wrong',
  NO_PHOTO: 'No photo',
  AUTO: 'From House records',
  TAPPED: 'NFC tag tapped',
  PHOTO_DELETED: 'Photo deleted (retention)',
  TOO_SOON: 'Too soon after the last visit',
};

export function ScanFlags({ s }: { s: Pick<RoundScanDTO, 'flags' | 'distanceM'> }) {
  if (!s.flags.length) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {s.flags.map((f) => (
        <Pill key={f} tone={f === 'ITEM_FAILED' || f === 'OFF_RADIUS' || f === 'TOO_SOON' ? 'amber' : 'neutral'}>
          {FLAG[f] ?? f}{f === 'OFF_RADIUS' && s.distanceM != null ? ` · ${s.distanceM} m` : ''}
        </Pill>
      ))}
    </div>
  );
}

export function ScanAnswers({ s }: { s: Pick<RoundScanDTO, 'answers' | 'note'> }) {
  if (!s.answers.length && !s.note) return null;
  return (
    <ul className="grid gap-1 text-[12.5px]">
      {s.answers.map((a) => (
        <li key={a.itemId} className={cn('flex flex-wrap justify-between gap-x-3 rounded-lg px-2 py-1', a.alert ? 'bg-warning/10' : 'bg-surface-2/60')}>
          <span>{a.label}</span>
          <b className={a.alert ? 'text-warning' : ''}>{a.value === 'YES' ? 'Yes' : a.value === 'NO' ? 'No' : a.value}</b>
          {a.reason && <span className="w-full text-fg-muted">Why: {a.reason}</span>}
        </li>
      ))}
      {s.note && <li className="px-2 text-fg-muted">Note: {s.note}</li>}
    </ul>
  );
}

export function StatusPill({ status }: { status: RoundScanDTO['status'] }) {
  return status === 'CONFIRMED' ? <Pill tone="green" dot>Confirmed</Pill> : status === 'REJECTED' ? <Pill tone="red" dot>Rejected</Pill> : <Pill tone="amber" dot>To confirm</Pill>;
}

/** The scan's photo (private: fetched through the API, never a public link). */
export function ScanPhoto({ scanId, which = 'scan', className }: { scanId: string; which?: 'scan' | 'confirm'; className?: string }) {
  const [url, setUrl] = useState<string | null | 'loading'>('loading');
  useEffect(() => {
    let live = true;
    let made: string | null = null;
    void privateImage(`/rounds/scans/${scanId}/photo${which === 'confirm' ? '?which=confirm' : ''}`).then((u) => {
      made = u;
      if (live) setUrl(u);
    });
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [scanId, which]);
  return (
    <span className={cn('grid shrink-0 place-items-center overflow-hidden rounded-xl bg-surface-2 text-fg-subtle', className ?? 'size-12')}>
      {url && url !== 'loading' ? <img src={url} alt="Photo taken at the scan" className="size-full object-cover" /> : <UserRound className="size-5" />}
    </span>
  );
}
