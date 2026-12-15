'use client';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Copy, Download, Frame, Gem, LayoutGrid, Printer, ReceiptText, Share2, StickyNote } from 'lucide-react';
import type { CheckpointDTO } from '@reberon/contracts';
import { cn } from '@/lib/cn';
import { printDoc } from '@/lib/documents';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';

type Design = 'SHEET' | 'PLAQUE' | 'PAGE' | 'THERMAL' | 'ENGRAVE';
interface Choice { design: Design; size: 'A6' | 'A5' | 'A4'; paper: 'A4' | 'EXACT'; width: '58' | '80'; color: boolean }

const KEY = 'rb.rounds.stickerChoice';
const DEFAULT: Choice = { design: 'PLAQUE', size: 'A5', paper: 'A4', width: '80', color: true };
const PX_PER_MM = 96 / 25.4;

const DESIGNS: { id: Design; title: string; body: string; icon: typeof Frame }[] = [
  { id: 'PLAQUE', title: 'Wall plaque', body: 'Branded card for a glass or acrylic frame on the wall. Slide a new one in when it changes.', icon: Frame },
  { id: 'SHEET', title: 'Sticker sheet', body: 'Six stickers per A4 page, for A4 sticker paper. Cut on the dashed lines.', icon: LayoutGrid },
  { id: 'PAGE', title: 'Poster', body: 'One large A4 per checkpoint, for a notice board or a big frame.', icon: StickyNote },
  { id: 'THERMAL', title: 'Thermal label', body: 'Black label from the receipt or label printer, one per cut.', icon: ReceiptText },
  { id: 'ENGRAVE', title: 'Engraved plate', body: 'Permanent: metal or acrylic, laser-engraved or etched. 110 × 70 mm with four screw holes.', icon: Gem },
];

const SIZES = [
  { id: 'A6', label: 'A6', hint: '105 × 148 mm · small frame' },
  { id: 'A5', label: 'A5', hint: '148 × 210 mm · standard sign holder' },
  { id: 'A4', label: 'A4', hint: '210 × 297 mm · large frame' },
] as const;

function load(): Choice {
  try {
    return { ...DEFAULT, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Choice>) };
  } catch {
    return DEFAULT;
  }
}

/** Choose how checkpoint codes are made physical, see it at real proportions, then print or send it (ADR-103). */
export function StickerStudio({ points, onClose }: { points: CheckpointDTO[]; onClose: () => void }) {
  const [c, setC] = useState<Choice>(DEFAULT);
  useEffect(() => setC(load()), []);
  const set = (p: Partial<Choice>) =>
    setC((v) => {
      const n = { ...v, ...p };
      try {
        localStorage.setItem(KEY, JSON.stringify(n));
      } catch {
        /* private window */
      }
      return n;
    });

  const ids = points.map((p) => p.id).join(',');
  const q = new URLSearchParams({ ids, design: c.design, color: c.color ? '1' : '0', size: c.size, paper: c.paper, width: c.width });
  const url = `/v1/admin/rounds/stickers?${q}`;

  // The page drawn at its real width, shrunk to the box.
  const pageMm = c.design === 'THERMAL' ? Number(c.width) : c.design === 'PLAQUE' && c.paper === 'EXACT' ? { A6: 105, A5: 148, A4: 210 }[c.size] : 210;
  const pagePx = Math.round(pageMm * PX_PER_MM) + 24;
  const box = useRef<HTMLDivElement>(null);
  const [boxW, setBoxW] = useState(360);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBoxW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const k = Math.min(1, boxW / pagePx);
  const boxH = 520;

  const downloadSvg = async () => {
    try {
      const r = await fetch(`/v1/admin/rounds/stickers.svg?ids=${ids}`, { credentials: 'include' });
      if (!r.ok) throw new Error('Could not make the file');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await r.blob());
      a.download = `duty-round-plates-${points.length === 1 ? points[0]!.code : points.length}.svg`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  const one = points.length === 1 ? points[0]! : null;
  const share = async () => {
    if (!one?.url) return;
    try {
      if (navigator.share) await navigator.share({ title: `Sticker: ${one.name}`, text: `${one.name} (${one.code}) duty-round code`, url: one.url });
      else await navigator.clipboard.writeText(one.url).then(() => toast.success('Link copied'));
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast.error((e as Error).message);
    }
  };

  const colourable = c.design === 'SHEET' || c.design === 'PLAQUE' || c.design === 'PAGE';
  const seg = (on: boolean) => cn('rounded-xl border px-3 py-2 text-[12.5px] font-semibold', on ? 'border-fg bg-fg text-bg' : 'border-line-strong text-fg-muted');

  return (
    <Dialog open onClose={onClose} size="xl" title={one ? `Print ${one.name}` : `Print ${points.length} checkpoints`} description="The code only identifies the place: change the checklist, times or rules any time without reprinting."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Close</Button>
          {c.design === 'ENGRAVE' && <Button variant="secondary" icon={<Download className="size-4" />} onClick={() => void downloadSvg()}>Download for engraving (SVG)</Button>}
          <Button variant="primary" icon={<Printer className="size-4" />} onClick={() => void printDoc(url)}>Print / PDF</Button>
        </>
      }>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]">
        <div className="grid content-start gap-3">
          <div role="radiogroup" aria-label="Design" className="grid gap-1.5">
            {DESIGNS.map((d) => (
              <button key={d.id} type="button" role="radio" aria-checked={c.design === d.id} onClick={() => set({ design: d.id })} className={cn('flex items-start gap-2.5 rounded-xl border p-2.5 text-left transition', c.design === d.id ? 'border-accent bg-accent/8 ring-1 ring-accent' : 'border-line hover:border-line-strong')}>
                <d.icon className={cn('mt-0.5 size-4.5 shrink-0', c.design === d.id ? 'text-accent' : 'text-fg-muted')} />
                <span className="min-w-0">
                  <span className="block text-[13px] font-semibold">{d.title}</span>
                  <span className="block text-[11.5px] leading-snug text-fg-muted">{d.body}</span>
                </span>
              </button>
            ))}
          </div>

          {c.design === 'PLAQUE' && (
            <>
              <div className="grid gap-1.5">
                <span className="text-[12px] font-medium">Size</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {SIZES.map((s) => <button key={s.id} type="button" onClick={() => set({ size: s.id })} className={seg(c.size === s.id)}>{s.label}</button>)}
                </div>
                <span className="text-[11.5px] text-fg-subtle">{SIZES.find((s) => s.id === c.size)!.hint}</span>
              </div>
              {c.size !== 'A4' && (
                <div className="grid gap-1.5">
                  <span className="text-[12px] font-medium">Paper</span>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button type="button" onClick={() => set({ paper: 'A4' })} className={seg(c.paper === 'A4')}>A4 + cut marks</button>
                    <button type="button" onClick={() => set({ paper: 'EXACT' })} className={seg(c.paper === 'EXACT')}>Exact size</button>
                  </div>
                  <span className="text-[11.5px] text-fg-subtle">{c.paper === 'A4' ? 'Print on the office printer and trim on the marks.' : 'For a print shop or a printer loaded with that size; save as PDF and send it.'}</span>
                </div>
              )}
            </>
          )}

          {c.design === 'THERMAL' && (
            <div className="grid gap-1.5">
              <span className="text-[12px] font-medium">Roll</span>
              <div className="grid grid-cols-2 gap-1.5">
                <button type="button" onClick={() => set({ width: '58' })} className={seg(c.width === '58')}>58 mm</button>
                <button type="button" onClick={() => set({ width: '80' })} className={seg(c.width === '80')}>80 mm</button>
              </div>
              <span className="text-[11.5px] text-fg-subtle">Thermal paper fades in sun and heat: use it indoors, or laminate it.</span>
            </div>
          )}

          {colourable && (
            <div className="grid gap-1.5">
              <span className="text-[12px] font-medium">Ink</span>
              <div className="grid grid-cols-2 gap-1.5">
                <button type="button" onClick={() => set({ color: true })} className={seg(c.color)}>Colour</button>
                <button type="button" onClick={() => set({ color: false })} className={seg(!c.color)}>Black only</button>
              </div>
            </div>
          )}

          {c.design === 'ENGRAVE' && <p className="rounded-xl bg-surface-2 p-2.5 text-[11.5px] text-fg-muted">Send the SVG to a laser, CNC or etching shop: black is engraved, the red hairline is cut (outline and screw holes). On dark anodised metal the code comes out light; most phones still read it.</p>}

          {one?.url && (
            <div className="grid grid-cols-2 gap-1.5">
              <Button size="sm" variant="secondary" icon={<Share2 className="size-3.5" />} onClick={() => void share()}>Share link</Button>
              <Button size="sm" variant="ghost" icon={<Copy className="size-3.5" />} onClick={() => void navigator.clipboard.writeText(one.url!).then(() => toast.success('Link copied'))}>Copy link</Button>
            </div>
          )}
        </div>

        <div ref={box} className="relative overflow-hidden rounded-xl border border-line bg-[#E9EBF0]" style={{ height: boxH }}>
          <iframe key={url} title="Preview" src={url} className="absolute top-0 block border-0" style={{ left: Math.max(0, (boxW - pagePx * k) / 2), width: pagePx, height: boxH / k, transform: `scale(${k})`, transformOrigin: 'top left' }} />
        </div>
      </div>
    </Dialog>
  );
}
