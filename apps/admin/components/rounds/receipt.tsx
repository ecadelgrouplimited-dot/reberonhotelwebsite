'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Copy, Download, MessageCircle, Printer, Share2 } from 'lucide-react';
import type { RoundReceiptDTO } from '@reberon/contracts';
import { get } from '@/lib/api';
import { escapeHtml, printDocument } from '@/lib/print';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/bits';
import { Dialog } from '@/components/ui/dialog';
import { ScanAnswers, ScanFlags, ScanPhoto, StatusPill, dayTimeOf, timeOf } from './scan-bits';

const timing = (t: string) => (t === 'ON_TIME' ? 'On time' : t === 'LATE' ? 'Late' : 'Extra visit');

/** A receipt as a picture: easy to keep, to send on WhatsApp, to print. Drawn on a canvas, so it works on any phone. */
export async function receiptImage(r: RoundReceiptDTO): Promise<Blob> {
  const s = r.scan;
  const W = 760;
  const P = 40;
  const lines: { text: string; font: string; color: string; gap: number }[] = [];
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const wrap = (text: string, font: string, color: string, max: number, gap = 6) => {
    ctx.font = font;
    let line = '';
    for (const w of text.split(/\s+/)) {
      const t = line ? `${line} ${w}` : w;
      if (ctx.measureText(t).width > max && line) {
        lines.push({ text: line, font, color, gap });
        line = w;
      } else line = t;
    }
    if (line) lines.push({ text: line, font, color, gap });
  };
  const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const label = (k: string, v: string) => {
    wrap(k.toUpperCase(), `600 14px ${SANS}`, '#6B7280', W - 2 * P, 10);
    wrap(v, `500 22px ${SANS}`, '#111827', W - 2 * P, 14);
  };
  label('Checkpoint', `${s.checkpointName}${s.zone ? ` · ${s.zone}` : ''}`);
  label('Done by', s.userName);
  label('When', `${dayTimeOf(s.scannedAt)} · ${timing(s.timing)}${s.dueAt ? ` (due ${timeOf(s.dueAt)})` : ''}`);
  label('Result', s.status === 'CONFIRMED' ? `Confirmed by ${s.confirmedByName}${s.confirmedAt ? ` · ${dayTimeOf(s.confirmedAt)}` : ''}` : s.status === 'REJECTED' ? `Rejected by ${s.confirmedByName}${s.confirmNote ? `: ${s.confirmNote}` : ''}` : 'Waiting for a manager to confirm');
  if (s.answers.length) {
    wrap('CHECKLIST', `600 14px ${SANS}`, '#6B7280', W - 2 * P, 6);
    for (const a of s.answers) wrap(`${a.alert ? '⚠ ' : '✓ '}${a.label}: ${a.value === 'YES' ? 'Yes' : a.value === 'NO' ? 'No' : a.value}${a.reason ? ` (${a.reason})` : ''}`, `500 19px ${SANS}`, a.alert ? '#B45309' : '#111827', W - 2 * P, 8);
  }
  wrap(r.link, `500 15px ${SANS}`, '#6B7280', W - 2 * P, 4);
  const head = 150;
  const bodyH = lines.reduce((a, l) => a + parseInt(/(\d+)px/.exec(l.font)![1]!, 10) + l.gap, 0);
  const scale = 2;
  canvas.width = W * scale;
  canvas.height = (head + bodyH + 60) * scale;
  ctx.scale(scale, scale);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, head + bodyH + 60);
  ctx.fillStyle = '#1A1E43';
  ctx.fillRect(0, 0, W, head);
  ctx.fillStyle = '#E88432';
  ctx.fillRect(0, head, W, 5);
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `600 18px ${SANS}`;
  ctx.fillText(`${r.hotelName.toUpperCase()} · DUTY ROUND RECEIPT`, P, 52);
  ctx.fillStyle = '#E88432';
  ctx.font = `700 40px ${SANS}`;
  ctx.fillText(s.number, P, 106);
  let y = head + 44;
  for (const l of lines) {
    const size = parseInt(/(\d+)px/.exec(l.font)![1]!, 10);
    ctx.font = l.font;
    ctx.fillStyle = l.color;
    ctx.fillText(l.text, P, y);
    y += size + l.gap;
  }
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not make the picture'))), 'image/png'));
}

function receiptHtml(r: RoundReceiptDTO) {
  const s = r.scan;
  const e = escapeHtml;
  const rows = s.answers.map((a) => `<tr><td>${e(a.label)}</td><td><b>${e(a.value === 'YES' ? 'Yes' : a.value === 'NO' ? 'No' : a.value)}</b>${a.reason ? ` — ${e(a.reason)}` : ''}</td></tr>`).join('');
  return `<h2 style="margin:0 0 4px">${e(s.number)}</h2>
  <table><tbody>
    <tr><td>Checkpoint</td><td><b>${e(s.checkpointName)}</b>${s.zone ? ` · ${e(s.zone)}` : ''}</td></tr>
    <tr><td>Done by</td><td>${e(s.userName)}</td></tr>
    <tr><td>When</td><td>${e(dayTimeOf(s.scannedAt))} · ${e(timing(s.timing))}</td></tr>
    <tr><td>Result</td><td>${e(s.status === 'CONFIRMED' ? `Confirmed by ${s.confirmedByName} · ${s.confirmedAt ? dayTimeOf(s.confirmedAt) : ''}` : s.status === 'REJECTED' ? `Rejected by ${s.confirmedByName}` : 'Waiting for confirmation')}</td></tr>
  </tbody></table>
  ${rows ? `<h3>Checklist</h3><table><tbody>${rows}</tbody></table>` : ''}
  <p style="font-size:11px">Verify: ${e(r.link)}</p>`;
}

/** One scan's receipt: look, send, save, print. */
export function ReceiptSheet({ scanId, onClose }: { scanId: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['rounds', 'receipt', scanId], queryFn: () => get<RoundReceiptDTO>(`/rounds/scans/${scanId}/receipt`), staleTime: 60_000 });
  const [busy, setBusy] = useState(false);
  const r = q.data;
  const s = r?.scan;

  const share = async () => {
    if (!r) return;
    setBusy(true);
    try {
      const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
      const file = new File([await receiptImage(r)], `${r.scan.number}.png`, { type: 'image/png' });
      if (nav.canShare?.({ files: [file] })) await nav.share({ files: [file], text: r.shareText, title: r.scan.number });
      else if (nav.share) await nav.share({ text: r.shareText, title: r.scan.number });
      else {
        await navigator.clipboard.writeText(r.shareText);
        toast.success('Copied. Paste it into a message.');
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    if (!r) return;
    setBusy(true);
    try {
      const url = URL.createObjectURL(await receiptImage(r));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${r.scan.number}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={onClose} drawer title={s ? s.number : 'Receipt'} description={s ? `${s.checkpointName} · ${s.userName} · ${dayTimeOf(s.scannedAt)}` : undefined}>
      {!r || !s ? (
        <Skeleton className="h-64" />
      ) : (
        <div className="grid gap-4">
          <div className="flex gap-3">
            <ScanPhoto scanId={s.id} className="size-28" />
            <div className="grid content-start gap-1.5 text-[13px]">
              <StatusPill status={s.status} />
              <p>{timing(s.timing)}{s.dueAt ? ` · due ${timeOf(s.dueAt)}` : ''}</p>
              <p className="text-fg-muted">{s.distanceM != null ? `${s.distanceM} m from the sticker` : 'No distance'}</p>
              {s.confirmedAt && <p>{s.status === 'REJECTED' ? 'Rejected' : 'Confirmed'} by <b>{s.confirmedByName}</b> · {dayTimeOf(s.confirmedAt)}</p>}
            </div>
          </div>
          <ScanFlags s={s} />
          <ScanAnswers s={s} />
          {s.confirmNote && <p className="rounded-xl bg-surface-2 p-3 text-[13px]">{s.confirmNote}</p>}

          <div className="grid grid-cols-2 gap-2">
            <Button variant="primary" size="touch" loading={busy} icon={<Share2 className="size-4" />} onClick={() => void share()}>Share</Button>
            <Button size="touch" icon={<MessageCircle className="size-4" />} href={`https://wa.me/?text=${encodeURIComponent(r.shareText)}`}>WhatsApp</Button>
            <Button size="touch" icon={<Download className="size-4" />} loading={busy} onClick={() => void save()}>Save picture</Button>
            <Button size="touch" icon={<Printer className="size-4" />} onClick={() => void printDocument({ title: `Duty round ${s.number}`, subtitle: s.checkpointName, html: receiptHtml(r), filename: s.number })}>Print / PDF</Button>
          </div>
          <Button variant="ghost" icon={<Copy className="size-4" />} onClick={() => void navigator.clipboard.writeText(r.link).then(() => toast.success('Link copied'))}>Copy the link</Button>
          <p className="text-[11.5px] text-fg-subtle">The link shows this receipt (no photo, no position) to anyone who has it. Opening it proves the round is on record.</p>
        </div>
      )}
    </Dialog>
  );
}
