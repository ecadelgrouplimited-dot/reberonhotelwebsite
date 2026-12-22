import QRCode from 'qrcode';
import { MONOGRAM_PATHS, MONOGRAM_VIEWBOX } from './monogram';

/**
 * Branded QR codes for the guest menu (ADR-106): rounded dots, framed corner eyes and the RH monogram
 * in the middle. Error correction H (30%) so the logo never stops a phone reading it; the logo covers
 * well under that.
 */
export interface QrStyle {
  /** Dots and eyes */
  fg: string;
  /** Paper */
  bg: string;
  /** The corner eyes' centres and the logo */
  accent: string;
  dots: 'round' | 'square';
  logo: boolean;
}

export const QR_STYLES: Record<string, { name: string; style: QrStyle }> = {
  classic: { name: 'Reberon maroon', style: { fg: '#3a0c12', bg: '#ffffff', accent: '#e11d2a', dots: 'round', logo: true } },
  gold: { name: 'Maroon & gold', style: { fg: '#3a0c12', bg: '#fff8ea', accent: '#b8860b', dots: 'round', logo: true } },
  ink: { name: 'Black (prints anywhere)', style: { fg: '#000000', bg: '#ffffff', accent: '#000000', dots: 'square', logo: true } },
  christmas: { name: 'Christmas', style: { fg: '#0d2619', bg: '#ffffff', accent: '#c41e3a', dots: 'round', logo: true } },
  night: { name: 'Midnight', style: { fg: '#0b1024', bg: '#ffffff', accent: '#b8892c', dots: 'round', logo: true } },
};

export function qrSvg(text: string, style: QrStyle, px = 512): string {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'H' });
  const n = qr.modules.size;
  const quiet = 3;
  const total = n + quiet * 2;
  const at = (r: number, c: number) => qr.modules.get(r, c) === 1;
  const inEye = (r: number, c: number) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
  // A clear square in the middle for the logo: about 22% of the code
  const logoSpan = style.logo ? Math.max(5, Math.round(n * 0.22) | 1) : 0;
  const lo = Math.floor((n - logoSpan) / 2);
  const inLogo = (r: number, c: number) => style.logo && r >= lo - 1 && r < lo + logoSpan + 1 && c >= lo - 1 && c < lo + logoSpan + 1;

  const parts: string[] = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!at(r, c) || inEye(r, c) || inLogo(r, c)) continue;
      const x = c + quiet;
      const y = r + quiet;
      parts.push(style.dots === 'round' ? `<circle cx="${x + 0.5}" cy="${y + 0.5}" r="0.43"/>` : `<rect x="${x}" y="${y}" width="1.02" height="1.02"/>`);
    }
  }
  const eye = (r: number, c: number) => {
    const x = c + quiet;
    const y = r + quiet;
    const rr = style.dots === 'round' ? 2 : 0;
    return (
      `<rect x="${x + 0.5}" y="${y + 0.5}" width="6" height="6" rx="${rr}" fill="none" stroke="${style.fg}" stroke-width="1"/>` +
      `<rect x="${x + 2}" y="${y + 2}" width="3" height="3" rx="${rr ? 0.9 : 0}" fill="${style.accent}"/>`
    );
  };
  let logo = '';
  if (style.logo) {
    const x = lo + quiet - 0.5;
    const s = logoSpan + 1;
    const vb = MONOGRAM_VIEWBOX;
    const k = (s * 0.72) / Math.max(vb.w, vb.h);
    const ox = x + (s - vb.w * k) / 2 - vb.x * k;
    const oy = x + (s - vb.h * k) / 2 - vb.y * k;
    logo =
      `<rect x="${x}" y="${x}" width="${s}" height="${s}" rx="${s * 0.22}" fill="${style.bg}" stroke="${style.accent}" stroke-width="0.35"/>` +
      `<g transform="translate(${ox} ${oy}) scale(${k})" fill="${style.accent}">${MONOGRAM_PATHS.map((d) => `<path d="${d}"/>`).join('')}</g>`;
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${px}" height="${px}" shape-rendering="geometricPrecision">` +
    `<rect width="${total}" height="${total}" rx="${style.dots === 'round' ? 1.6 : 0}" fill="${style.bg}"/>` +
    `<g fill="${style.fg}">${parts.join('')}</g>` +
    eye(0, 0) +
    eye(0, n - 7) +
    eye(n - 7, 0) +
    logo +
    `</svg>`
  );
}

const fileName = (label: string, ext: string) => `reberon-menu-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'qr'}.${ext}`;

function save(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function downloadSvg(text: string, label: string, style: QrStyle) {
  save(new Blob([qrSvg(text, style, 1024)], { type: 'image/svg+xml' }), fileName(label, 'svg'));
}

/** A PNG big enough for a poster (2048 px). */
export async function downloadPng(text: string, label: string, style: QrStyle, px = 2048) {
  const svg = qrSvg(text, style, px);
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = px;
  canvas.height = px;
  canvas.getContext('2d')!.drawImage(img, 0, 0, px, px);
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
  if (blob) save(blob, fileName(label, 'png'));
}

export interface PrintCard {
  label: string;
  url: string;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);

/**
 * Table cards to print and stand on tables: A6 cards, four to an A4 sheet, cut along the marks.
 * "classic" is the printed menu's maroon and red; "light" saves ink.
 */
export function printCards(cards: PrintCard[], look: 'classic' | 'light', style: QrStyle, menuHost: string) {
  const w = window.open('', '_blank');
  if (!w) return false;
  const dark = look === 'classic';
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Reberon menu QR cards</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Alfa+Slab+One&family=Great+Vibes&family=Montserrat:wght@500;600;700&display=swap" rel="stylesheet">
<style>
@page { size: A4; margin: 0; }
* { box-sizing: border-box; }
body { margin: 0; font-family: Montserrat, Arial, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.sheet { width: 210mm; height: 297mm; display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr; page-break-after: always; }
.sheet:last-child { page-break-after: auto; }
.card { position: relative; overflow: hidden; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center;
  padding: 9mm 10mm; border: 0.2mm dashed #bbb;
  background: ${dark ? 'radial-gradient(120% 70% at 100% 0%, #6b1520, transparent 60%), #3a0c12' : '#fffaf2'}; color: ${dark ? '#fff7ef' : '#3a0c12'}; }
.band { position: absolute; left: 0; top: 0; bottom: 0; width: 9mm; background: linear-gradient(180deg, #e11d2a, ${dark ? '#5a1019' : '#f6c8cb'}); }
.band::after { content: ''; position: absolute; left: 2mm; right: 2mm; top: 6mm; height: 18mm; background-image: radial-gradient(circle, #fff 0.55mm, transparent 0.65mm); background-size: 2.6mm 2.6mm; opacity: .7; }
.kicker { font-family: 'Alfa Slab One', Georgia, serif; font-size: 7.5mm; letter-spacing: .08em; text-transform: uppercase; color: ${dark ? '#e4b54e' : '#a5641b'}; line-height: 1; }
.script { font-family: 'Great Vibes', cursive; font-size: 7mm; margin-top: 1mm; color: ${dark ? '#fff7ef' : '#3a0c12'}; }
.qr { margin: 4mm 0 3mm; padding: 2.5mm; border-radius: 4mm; background: #fff; box-shadow: 0 0 0 0.6mm ${dark ? '#e4b54e' : '#e11d2a'}; }
.qr svg { display: block; width: 52mm; height: 52mm; }
.label { font-family: 'Alfa Slab One', Georgia, serif; font-size: 8mm; line-height: 1.1; }
.hint { margin-top: 1.5mm; font-size: 3.2mm; font-weight: 600; letter-spacing: .02em; opacity: .85; }
.host { margin-top: 2.5mm; font-size: 2.8mm; letter-spacing: .06em; opacity: .7; }
.foot { position: absolute; bottom: 4mm; left: 9mm; right: 0; font-size: 2.4mm; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; color: ${dark ? '#e4b54e' : '#a5641b'}; }
@media screen { body { background: #888; } .sheet { margin: 10mm auto; background: #fff; box-shadow: 0 4px 30px rgba(0,0,0,.4); } .bar { position: sticky; top: 0; z-index: 2; padding: 10px; text-align: center; background: #222; color: #fff; font: 600 14px Montserrat, sans-serif; } .bar button { margin-left: 10px; padding: 8px 16px; border: 0; border-radius: 8px; background: #e11d2a; color: #fff; font: inherit; cursor: pointer; } }
@media print { .bar { display: none; } }
</style></head><body>
<div class="bar">${cards.length} card${cards.length === 1 ? '' : 's'} · A4, four per sheet · cut along the dashed lines <button onclick="print()">Print</button></div>
${chunk(cards, 4)
  .map(
    (group) =>
      `<section class="sheet">${group
        .map(
          (c) => `<div class="card"><span class="band"></span>
  <div class="kicker">Our menu</div>
  <div class="script">Scan, browse, enjoy</div>
  <div class="qr">${qrSvg(c.url, style, 400)}</div>
  <div class="label">${esc(c.label)}</div>
  <div class="hint">Point your phone camera at the code</div>
  <div class="host">${esc(menuHost)}</div>
  <div class="foot">Reberon Hotel · Great food · Excellent service</div>
</div>`,
        )
        .join('')}</section>`,
  )
  .join('')}
<script>document.fonts && document.fonts.ready.then(function(){ setTimeout(function(){ window.print(); }, 300); });</script>
</body></html>`;
  w.document.open();
  w.document.write(html);
  w.document.close();
  return true;
}

function chunk<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}
