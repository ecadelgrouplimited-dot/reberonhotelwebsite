'use client';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { MessageCircle, Printer, Share2 } from 'lucide-react';
import type { RoundScanDTO, RoundsTodayDTO } from '@reberon/contracts';
import { get } from '@/lib/api';
import { escapeHtml as e, printDocument } from '@/lib/print';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/bits';
import { Dialog } from '@/components/ui/dialog';
import { dayTimeOf, timeOf } from './scan-bits';

const dayLong = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const timing = (t: string) => (t === 'ON_TIME' ? 'on time' : t === 'LATE' ? 'late' : 'extra');
const STATUS = { CONFIRMED: 'Confirmed', REJECTED: 'Rejected', SUBMITTED: 'To confirm' } as const;

function summaryText(d: RoundsTodayDTO) {
  const worst = d.checkpoints.filter((c) => c.today.missed > 0).sort((a, b) => b.today.missed - a.today.missed).slice(0, 5);
  return [
    `Duty rounds · ${dayLong(d.date)}`,
    `Done ${d.compliance}% (${d.done} of ${d.due}) · Confirmed ${d.confirmedRate}% (${d.confirmed}) · Missed ${d.missed} · Waiting ${d.waitingConfirmation} · Problems ${d.issues}`,
    worst.length ? `Most missed: ${worst.map((c) => `${c.name} ${c.today.missed}`).join(', ')}` : 'Nothing missed.',
  ].join('\n');
}

function reportHtml(d: RoundsTodayDTO, scans: RoundScanDTO[]) {
  const cp = d.checkpoints
    .filter((c) => c.today.due || c.today.done)
    .map((c) => `<tr><td>${e(c.name)}${c.zone ? `<br><small>${e(c.zone)}</small>` : ''}</td><td>${c.today.due}</td><td>${c.today.done}</td><td>${c.today.confirmed}</td><td>${c.today.missed}</td></tr>`)
    .join('');
  const sc = scans
    .map((s) => `<tr><td>${e(s.number)}</td><td>${e(timeOf(s.scannedAt))}</td><td>${e(s.checkpointName)}</td><td>${e(s.userName)}</td><td>${e(timing(s.timing))}${s.issue ? ' · problem' : ''}</td><td>${STATUS[s.status]}${s.confirmedByName && s.status !== 'SUBMITTED' ? `<br><small>${e(s.confirmedByName)}</small>` : ''}</td></tr>`)
    .join('');
  return `<table><tbody>
    <tr><td>Done on time or late</td><td><b>${d.compliance}%</b> (${d.done} of ${d.due} due)</td></tr>
    <tr><td>Confirmed by a manager</td><td><b>${d.confirmedRate}%</b> (${d.confirmed})</td></tr>
    <tr><td>Missed</td><td><b>${d.missed}</b></td></tr>
    <tr><td>Waiting for confirmation</td><td><b>${d.waitingConfirmation}</b></td></tr>
    <tr><td>Problems reported</td><td><b>${d.issues}</b></td></tr>
  </tbody></table>
  <h3>By checkpoint</h3>
  <table><thead><tr><th>Checkpoint</th><th>Due</th><th>Done</th><th>Confirmed</th><th>Missed</th></tr></thead><tbody>${cp || '<tr><td colspan="5">No rounds were due.</td></tr>'}</tbody></table>
  <h3>Every scan (${scans.length})</h3>
  <table><thead><tr><th>Number</th><th>Time</th><th>Checkpoint</th><th>Who</th><th>Timing</th><th>Result</th></tr></thead><tbody>${sc || '<tr><td colspan="6">No scans.</td></tr>'}</tbody></table>`;
}

/** The day's rounds as a report to print, save as PDF, or send as a message. */
export function DayReportSheet({ date, onClose }: { date: string; onClose: () => void }) {
  const q = useQuery({
    queryKey: ['rounds', 'day-report', date],
    queryFn: async () => {
      const [today, scans] = await Promise.all([get<RoundsTodayDTO>(`/rounds/today?date=${date}`), get<RoundScanDTO[]>(`/rounds/scans?from=${date}&to=${date}`)]);
      return { today, scans: [...scans].sort((a, b) => a.scannedAt.localeCompare(b.scannedAt)) };
    },
  });
  const d = q.data?.today;
  const text = d ? summaryText(d) : '';
  const share = async () => {
    try {
      if (navigator.share) await navigator.share({ title: `Duty rounds ${date}`, text });
      else {
        await navigator.clipboard.writeText(text);
        toast.success('Copied. Paste it into a message.');
      }
    } catch (x) {
      if ((x as Error).name !== 'AbortError') toast.error((x as Error).message);
    }
  };
  return (
    <Dialog open onClose={onClose} drawer title="Day report" description={dayLong(date)}>
      {!d || !q.data ? (
        <Skeleton className="h-48" />
      ) : (
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-2 text-center">
            {[['Done', `${d.compliance}%`], ['Confirmed', `${d.confirmedRate}%`], ['Missed', d.missed], ['Waiting', d.waitingConfirmation]].map(([k, v]) => (
              <div key={k} className="card p-3"><p className="text-[22px] font-bold">{v}</p><p className="text-[11.5px] text-fg-muted">{k}</p></div>
            ))}
          </div>
          <pre className="whitespace-pre-wrap rounded-xl bg-surface-2 p-3 text-[12.5px]">{text}</pre>
          <p className="text-[12.5px] text-fg-muted">{q.data.scans.length} scan{q.data.scans.length === 1 ? '' : 's'} with their round numbers go into the printed report.</p>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="primary" size="touch" icon={<Printer className="size-4" />} onClick={() => void printDocument({ title: 'Duty rounds report', subtitle: dayLong(date), html: reportHtml(d, q.data!.scans), filename: `duty-rounds-${date}` })}>Print / PDF</Button>
            <Button size="touch" icon={<Share2 className="size-4" />} onClick={() => void share()}>Share</Button>
          </div>
          <Button icon={<MessageCircle className="size-4" />} href={`https://wa.me/?text=${encodeURIComponent(text)}`}>Send on WhatsApp</Button>
        </div>
      )}
    </Dialog>
  );
}
