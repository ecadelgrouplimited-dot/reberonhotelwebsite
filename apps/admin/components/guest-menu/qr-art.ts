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
