import { qrSvg, type QrStyle } from './qr-art';

/**
 * Table cards for the guest menu (ADR-106), drawn on a canvas so the PNG, every PDF page and the
 * preview are the same picture: A6 (105 × 148 mm) at 300 dpi, edge to edge, nothing to crop.
 * Fonts are bundled with the House (web and desktop) and loaded before drawing.
 */
export interface Card {
  label: string;
  url: string;
}
export type CardLook = 'classic' | 'light';
export type Paper = 'a6' | 'a5' | 'a4' | 'a4x4';

export const PAPERS: Record<Paper, { name: string; hint: string }> = {
  a6: { name: 'A6 card', hint: 'One card per page, card-sized: for a print shop or card printer' },
  a5: { name: 'A5', hint: 'One card per page, bigger: for stands and frames' },
  a4: { name: 'A4 poster', hint: 'One big card per page: for walls and the entrance' },
  a4x4: { name: 'A4, four cards', hint: 'Four cards per page with cut marks: for an office printer' },
};

export const CARD_MM = { w: 105, h: 148 };
const DPI = 300;
const PX = DPI / 25.4; // pixels per mm
export const CARD_PX = { w: Math.round(CARD_MM.w * PX), h: Math.round(CARD_MM.h * PX) };

const LOOKS: Record<CardLook, { bg: [string, string]; ink: string; muted: string; accent: string; band: [string, string]; dots: string; frame: string }> = {
  classic: { bg: ['#6b1520', '#3a0c12'], ink: '#fff7ef', muted: 'rgba(255,247,239,0.78)', accent: '#e4b54e', band: ['#e11d2a', '#7a1420'], dots: 'rgba(255,255,255,0.75)', frame: '#e4b54e' },
  light: { bg: ['#ffffff', '#fbf3e6'], ink: '#3a0c12', muted: 'rgba(58,12,18,0.72)', accent: '#a5641b', band: ['#e11d2a', '#f3b5ba'], dots: 'rgba(255,255,255,0.85)', frame: '#e11d2a' },
};

const F = { slab: 'RbCardSlab', script: 'RbCardScript', sans: 'RbCardSans' };
let fontsReady: Promise<void> | null = null;

/** Loads the card fonts once (bundled files, so it works offline and in the desktop app). */
export function loadCardFonts() {
  fontsReady ??= (async () => {
    const faces = [
      new FontFace(F.slab, `url(${new URL('./fonts/alfa-slab-one.woff2', import.meta.url).href})`),
      new FontFace(F.script, `url(${new URL('./fonts/great-vibes.woff2', import.meta.url).href})`),
      new FontFace(F.sans, `url(${new URL('./fonts/montserrat.woff2', import.meta.url).href})`, { weight: '100 900' }),
    ];
    await Promise.all(
      faces.map(async (f) => {
        try {
          document.fonts.add(await f.load());
        } catch {
          /* falls back to a system font rather than failing the export */
        }
      }),
    );
  })();
  return fontsReady;
}

async function qrImage(text: string, style: QrStyle, px: number) {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg(text, style, px))}`;
  await img.decode();
  return img;
}

/** Text with letter spacing (drawn letter by letter: canvas letterSpacing isn't everywhere yet). */
function spaced(ctx: CanvasRenderingContext2D, text: string, cx: number, y: number, spacing: number) {
  const widths = [...text].map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + spacing * (text.length - 1);
  let x = cx - total / 2;
  ctx.textAlign = 'left';
  [...text].forEach((ch, i) => {
    ctx.fillText(ch, x, y);
    x += widths[i]! + spacing;
  });
  ctx.textAlign = 'center';
}

/** The largest font size (px) at which the text fits the width. */
function fit(ctx: CanvasRenderingContext2D, text: string, font: (size: number) => string, max: number, maxWidth: number) {
  let size = max;
  ctx.font = font(size);
  while (size > 10 && ctx.measureText(text).width > maxWidth) {
    size -= 2;
    ctx.font = font(size);
  }
  return size;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export interface CardOptions {
  look: CardLook;
  style: QrStyle;
  /** The menu's address, printed small under the code */
  host: string;
  /** Other words than the menu's (a reservations poster) */
  heading?: string;
  script?: string;
}

/** One card, A6 at 300 dpi. */
export async function drawCard(card: Card, o: CardOptions): Promise<HTMLCanvasElement> {
  await loadCardFonts();
  const L = LOOKS[o.look];
  const W = CARD_PX.w;
  const H = CARD_PX.h;
  const mm = (v: number) => v * PX;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'center';

  // Paper
  const bg = ctx.createRadialGradient(W, 0, 0, W, 0, H * 1.1);
  bg.addColorStop(0, L.bg[0]);
  bg.addColorStop(0.65, L.bg[1]);
  bg.addColorStop(1, L.bg[1]);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // The red band, with its dot pattern, as on the printed menu
  const bandW = mm(10);
  const band = ctx.createLinearGradient(0, 0, 0, H);
  band.addColorStop(0, L.band[0]);
  band.addColorStop(1, L.band[1]);
  ctx.fillStyle = band;
  ctx.fillRect(0, 0, bandW, H);
  ctx.fillStyle = L.dots;
  for (let row = 0; row < 8; row++)
    for (let col = 0; col < 3; col++) {
      ctx.beginPath();
      ctx.arc(mm(2.6) + col * mm(2.4), mm(7) + row * mm(2.6), mm(0.55), 0, Math.PI * 2);
      ctx.fill();
    }
  for (let row = 0; row < 8; row++)
    for (let col = 0; col < 3; col++) {
      ctx.beginPath();
      ctx.arc(mm(2.6) + col * mm(2.4), H - mm(7) - row * mm(2.6), mm(0.55), 0, Math.PI * 2);
      ctx.fill();
    }

  const cx = bandW + (W - bandW) / 2;
  const inner = W - bandW - mm(14);

  // Heading
  ctx.fillStyle = L.accent;
  ctx.font = `${mm(9.5)}px ${F.slab}, Georgia, serif`;
  const heading = o.heading ?? 'OUR MENU';
  const hs = fit(ctx, heading, (s) => `${s}px ${F.slab}, Georgia, serif`, mm(9.5), inner - heading.length * mm(0.9));
  ctx.font = `${hs}px ${F.slab}, Georgia, serif`;
  spaced(ctx, heading, cx, mm(24), mm(0.9));
  ctx.fillStyle = L.ink;
  ctx.font = `${mm(8)}px ${F.script}, cursive`;
  ctx.fillText(o.script ?? 'Scan, browse, enjoy', cx, mm(34));

  // The code, on white, framed
  const box = mm(62);
  const bx = cx - box / 2;
  const by = mm(41);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.28)';
  ctx.shadowBlur = mm(3);
  ctx.shadowOffsetY = mm(0.8);
  roundRect(ctx, bx, by, box, box, mm(5));
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = mm(0.8);
  ctx.strokeStyle = L.frame;
  roundRect(ctx, bx, by, box, box, mm(5));
  ctx.stroke();
  const qrSize = box - mm(6);
  ctx.drawImage(await qrImage(card.url, o.style, Math.round(qrSize)), bx + mm(3), by + mm(3), qrSize, qrSize);

  // Where it is
  ctx.fillStyle = L.ink;
  const size = fit(ctx, card.label, (s) => `${s}px ${F.slab}, Georgia, serif`, mm(11), inner);
  ctx.font = `${size}px ${F.slab}, Georgia, serif`;
  ctx.fillText(card.label, cx, mm(117));

  ctx.fillStyle = L.muted;
  ctx.font = `600 ${mm(3.6)}px ${F.sans}, Arial, sans-serif`;
  ctx.fillText('Point your phone camera at the code', cx, mm(125));
  ctx.font = `500 ${mm(3.2)}px ${F.sans}, Arial, sans-serif`;
  spaced(ctx, o.host, cx, mm(131), mm(0.25));

  // Footer rule and line
  ctx.strokeStyle = L.accent;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = mm(0.3);
  ctx.beginPath();
  ctx.moveTo(cx - mm(30), mm(137));
  ctx.lineTo(cx + mm(30), mm(137));
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = L.accent;
  const footer = 'REBERON HOTEL · GREAT FOOD · EXCELLENT SERVICE';
  const fs = fit(ctx, footer, (s) => `700 ${s}px ${F.sans}, Arial, sans-serif`, mm(2.5), inner - footer.length * mm(0.3));
  ctx.font = `700 ${fs}px ${F.sans}, Arial, sans-serif`;
  spaced(ctx, footer, cx, mm(142.5), mm(0.3));
  return c;
}

const toBlob = (c: HTMLCanvasElement, type: string, q?: number) => new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not draw the card'))), type, q));

export const cardFileName = (label: string, ext: string) => `Reberon menu - ${label.replace(/[<>:"/\\|?*]+/g, '-').trim() || 'card'}.${ext}`;

/** Saves a file: a browser download, or in the desktop app the House's own saving (open it at once if asked). */
export function saveFile(blob: Blob, name: string, openNow = false) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  if (openNow) a.dataset.openNow = '1';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

export async function cardPng(card: Card, o: CardOptions) {
  return toBlob(await drawCard(card, o), 'image/png');
}

/** Several card PNGs in one .zip. */
export async function cardsZip(cards: Card[], o: CardOptions) {
  const { zipSync } = await import('fflate');
  const files: Record<string, Uint8Array> = {};
  const used = new Set<string>();
  for (const card of cards) {
    let name = cardFileName(card.label, 'png');
    for (let n = 2; used.has(name); n++) name = cardFileName(`${card.label} (${n})`, 'png');
    used.add(name);
    files[name] = new Uint8Array(await (await cardPng(card, o)).arrayBuffer());
  }
  return new Blob([zipSync(files, { level: 0 }) as BlobPart], { type: 'application/zip' });
}

/** The cards as a PDF laid out for the chosen paper: ready to print as it is. */
export async function cardsPdf(cards: Card[], o: CardOptions, paper: Paper, onProgress?: (done: number) => void) {
  const { jsPDF } = await import('jspdf');
  const page = paper === 'a6' ? [105, 148] : paper === 'a5' ? [148, 210] : [210, 297];
  const pdf = new jsPDF({ unit: 'mm', format: page, orientation: 'portrait', compress: true });
  pdf.setProperties({ title: 'Reberon menu QR cards', creator: 'Reberon House' });
  const img = async (card: Card) => (await drawCard(card, o)).toDataURL('image/jpeg', 0.95);
  const ratio = CARD_MM.h / CARD_MM.w;

  if (paper === 'a4x4') {
    // Four cards that touch, so one cut between them; cut marks in the margin.
    const w = 97;
    const h = w * ratio;
    const x0 = (210 - 2 * w) / 2;
    const y0 = (297 - 2 * h) / 2;
    for (let i = 0; i < cards.length; i++) {
      if (i > 0 && i % 4 === 0) pdf.addPage(page, 'portrait');
      const k = i % 4;
      pdf.addImage(await img(cards[i]!), 'JPEG', x0 + (k % 2) * w, y0 + Math.floor(k / 2) * h, w, h, undefined, 'FAST');
      onProgress?.(i + 1);
      if (k === 3 || i === cards.length - 1) cutMarks(pdf, x0, y0, w, h);
    }
  } else {
    const margin = paper === 'a6' ? 0 : 10;
    const maxW = page[0]! - 2 * margin;
    const maxH = page[1]! - 2 * margin;
    const w = Math.min(maxW, maxH / ratio);
    const h = w * ratio;
    const x = (page[0]! - w) / 2;
    const y = (page[1]! - h) / 2;
    for (let i = 0; i < cards.length; i++) {
      if (i > 0) pdf.addPage(page, 'portrait');
      pdf.addImage(await img(cards[i]!), 'JPEG', x, y, w, h, undefined, 'FAST');
      onProgress?.(i + 1);
    }
  }
  return pdf.output('blob');
}

function cutMarks(pdf: import('jspdf').jsPDF, x0: number, y0: number, w: number, h: number) {
  pdf.setDrawColor(120);
  pdf.setLineWidth(0.2);
  const len = 4;
  const gap = 1.5;
  for (const x of [x0, x0 + w, x0 + 2 * w]) {
    pdf.line(x, y0 - gap - len, x, y0 - gap);
    pdf.line(x, y0 + 2 * h + gap, x, y0 + 2 * h + gap + len);
  }
  for (const y of [y0, y0 + h, y0 + 2 * h]) {
    pdf.line(x0 - gap - len, y, x0 - gap, y);
    pdf.line(x0 + 2 * w + gap, y, x0 + 2 * w + gap + len, y);
  }
}

export const inDesktop = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** Opens a PDF to print: a new browser tab, or in the desktop app the computer's PDF viewer. */
export function openPdf(blob: Blob, name: string) {
  if (inDesktop()) return saveFile(blob, name, true);
  const url = URL.createObjectURL(blob);
  const w = window.open(url, '_blank');
  if (!w) saveFile(blob, name);
  setTimeout(() => URL.revokeObjectURL(url), 10 * 60_000);
}
