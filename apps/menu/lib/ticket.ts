import QRCode from 'qrcode';
import { OCCASION_STATUS_LABELS, type GuestMenuTheme, type OccasionMineDTO, type OccasionPublicDTO } from '@reberon/contracts';
import { MONOGRAM_PATHS, MONOGRAM_VIEWBOX } from '@/components/monogram-paths';
import { dayDate, lineText, ugx } from './format';

/**
 * The reservation ticket as one picture (1080 px wide, as tall as it needs): drawn here, so what is
 * saved is exactly what is shown and nothing needs cropping.
 */
export async function drawTicket(o: OccasionPublicDTO, r: OccasionMineDTO, theme: GuestMenuTheme): Promise<Blob> {
  const css = getComputedStyle(document.documentElement);
  const fam = (v: string, fallback: string) => `${css.getPropertyValue(v).trim() || fallback}, ${fallback}`;
  const slab = fam('--f-slab', 'Georgia');
  const sans = fam('--f-sans', 'sans-serif');
  await Promise.all([document.fonts.load(`40px ${slab}`), document.fonts.load(`600 40px ${sans}`), document.fonts.load(`800 40px ${sans}`)]).catch(() => undefined);

  const c = theme.colors;
  const W = 1080;
  const pad = 84;
  const day = o.config.days.find((d) => d.id === r.dayId);
  const shown = r.lines.slice(0, 14);
  const more = r.lines.length - shown.length;
  const paid = BigInt(r.paidMinor);
  const total = BigInt(r.totalMinor);
  const H = 1330 + shown.length * 50 + (more > 0 ? 50 : 0) + (r.lines.length ? 70 : 0) + (total > 0n ? 190 : 0) + 130;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d')!;
  const bg = g.createRadialGradient(W, 0, 0, W, 0, H);
  bg.addColorStop(0, c.bg2);
  bg.addColorStop(0.7, c.bg);
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  g.fillStyle = c.band;
  g.fillRect(0, 0, W, 18);
  g.fillRect(0, H - 18, W, 18);

  const text = (t: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = 'left', max = W - pad * 2) => {
    g.font = font;
    g.fillStyle = color;
    g.textAlign = align;
    let s = t;
    while (s.length > 3 && g.measureText(s).width > max) s = `${s.replace(/…$/, '').slice(0, -1).trimEnd()}…`;
    g.fillText(s, x, y);
  };
  const fit = (t: string, font: (px: number) => string, px: number, max: number) => {
    let s = px;
    g.font = font(s);
    while (s > 20 && g.measureText(t).width > max) g.font = font((s -= 2));
    return font(s);
  };
  const rule = (y: number) => {
    g.strokeStyle = c.accent;
    g.globalAlpha = 0.45;
    g.setLineDash([4, 12]);
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(pad, y);
    g.lineTo(W - pad, y);
    g.stroke();
    g.setLineDash([]);
    g.globalAlpha = 1;
  };

  // The hotel, the day
  const vb = MONOGRAM_VIEWBOX;
  const k = 110 / vb.h;
  g.save();
  g.translate(W / 2 - (vb.w * k) / 2 - vb.x * k, 66 - vb.y * k);
  g.scale(k, k);
  g.fillStyle = c.accent;
  for (const d of MONOGRAM_PATHS) g.fill(new Path2D(d));
  g.restore();
  text('REBERON HOTEL · KAPCHORWA', W / 2, 226, `600 28px ${sans}`, c.muted, 'center');
  text(o.name, W / 2, 304, fit(o.name, (s) => `${s}px ${slab}`, 66, W - pad * 2), c.ink, 'center');
  if (day) text([day.label, dayDate(day.date), day.time].filter(Boolean).join(' · '), W / 2, 362, fit([day.label, dayDate(day.date), day.time].filter(Boolean).join(' · '), (s) => `600 ${s}px ${sans}`, 32, W - pad * 2), c.accent, 'center');

  // The code: the reservation number, which the hotel scans or types
  const box = 440;
  const bx = (W - box) / 2;
  const by = 410;
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.roundRect(bx, by, box, box, 36);
  g.fill();
  const qr = QRCode.create(r.number, { errorCorrectionLevel: 'Q' }).modules;
  const cell = Math.floor((box - 72) / qr.size);
  const off = (box - cell * qr.size) / 2;
  g.fillStyle = '#0b0b12';
  for (let y = 0; y < qr.size; y++) for (let x = 0; x < qr.size; x++) if (qr.get(y, x)) g.fillRect(bx + off + x * cell, by + off + y * cell, cell, cell);
  text('RESERVATION NUMBER', W / 2, 920, `600 26px ${sans}`, c.muted, 'center');
  text(r.number, W / 2, 1020, `${104}px ${slab}`, c.accent, 'center');

  rule(1070);
  let y = 1140;
  text(r.name, pad, y, `800 42px ${sans}`, c.ink, 'left', 620);
  text(`${r.partySize} guest${r.partySize === 1 ? '' : 's'}`, W - pad, y, `800 42px ${sans}`, c.ink, 'right');
  y += 56;
  text(OCCASION_STATUS_LABELS[r.status], pad, y, `600 30px ${sans}`, c.accent);
  y += 54;
  if (shown.length) {
    y += 20;
    for (const l of shown) {
      text(`${l.qty} ×`, pad, y, `800 30px ${sans}`, c.accent);
      text(lineText(l), pad + 90, y, `500 30px ${sans}`, c.ink, 'left', 600);
      text(l.unitMinor ? ugx(BigInt(l.unitMinor) * BigInt(l.qty)) : 'On the day', W - pad, y, `600 30px ${sans}`, c.muted, 'right');
      y += 50;
    }
    if (more > 0) {
      text(`and ${more} more`, pad + 90, y, `500 28px ${sans}`, c.muted);
      y += 50;
    }
  }
  if (total > 0n) {
    rule(y);
    y += 60;
    for (const [a, b] of [['Total', total], ['Paid', paid], ['To pay', total > paid ? total - paid : 0n]] as const) {
      text(a, pad, y, `600 30px ${sans}`, c.muted);
      text(`UGX ${ugx(b)}`, W - pad, y, `800 32px ${sans}`, c.ink, 'right');
      y += 46;
    }
  }
  text('Show this ticket or read out the number when you arrive.', W / 2, H - 92, `600 27px ${sans}`, c.ink, 'center');
  const now = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Kampala' }).format(new Date());
  text(`As it was on ${now}. The hotel has the latest.`, W / 2, H - 52, `500 22px ${sans}`, c.muted, 'center');
  return new Promise((ok, no) => cv.toBlob((b) => (b ? ok(b) : no(new Error('Could not make the picture'))), 'image/png'));
}
