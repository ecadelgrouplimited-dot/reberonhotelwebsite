import { BRAND, esc, monogram, type Hotel } from '../documents/letterhead.js';
import { renderQrSvg } from '../documents/qr.js';

/**
 * Checkpoint stickers, plaques, thermal labels and engraving plates (ADR-103). Everything is drawn in
 * millimetres so what is printed is the size on the screen. The QR only carries the checkpoint's
 * token: the checklist, schedule and rules can change any time without reprinting.
 */

export const STICKER_DESIGNS = ['SHEET', 'PAGE', 'PLAQUE', 'THERMAL', 'ENGRAVE'] as const;
export type StickerDesign = (typeof STICKER_DESIGNS)[number];

export interface StickerOptions {
  design: StickerDesign;
  /** PLAQUE: the finished size */
  size: 'A6' | 'A5' | 'A4';
  /** PLAQUE: on A4 paper with cut marks, or the exact size (a print shop) */
  paper: 'A4' | 'EXACT';
  /** THERMAL: roll width */
  width: '58' | '80';
  /** false: black only (any printer, photocopies) */
  color: boolean;
  autoprint: boolean;
}

export interface StickerPoint {
  name: string;
  code: string;
  zone: string | null;
  url: string;
  schedule: string;
  hasTag: boolean;
}

const PLAQUE_MM = { A6: [105, 148], A5: [148, 210], A4: [210, 297] } as const;

/** The QR drawn at a size in mm, in the given ink (navy scans as well as black). */
function qr(url: string, mm: number, ink = '#000000') {
  return renderQrSvg(url, 600)
    .replace(/width="\d+" height="\d+"/, `width="${mm}mm" height="${mm}mm"`)
    .replace('fill="#000000"', `fill="${ink}"`);
}

const nfcIcon = (mm: number, ink: string) =>
  `<svg viewBox="0 0 24 24" width="${mm}mm" height="${mm}mm" fill="none" stroke="${ink}" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 8.3a6 6 0 0 1 0 7.4"/><path d="M10 5.6a10 10 0 0 1 0 12.8"/><path d="M14 3a14 14 0 0 1 0 18"/></svg>`;

function shell(title: string, nonce: string, css: string, body: string, autoprint: boolean) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style nonce="${nonce}">
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { background: #E9EBF0; }
  body { font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; color: ${BRAND.navy}; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .page { background: #fff; margin: 8mm auto; box-shadow: 0 8px 30px -14px rgb(0 0 0 / .35); position: relative; overflow: hidden; }
  .toolbar { position: sticky; top: 0; z-index: 10; display: flex; justify-content: center; gap: 8px; padding: 10px; background: rgb(233 235 240 / .92); backdrop-filter: blur(6px); }
  .toolbar button { font: 600 13px system-ui, sans-serif; padding: 8px 18px; border-radius: 999px; border: 0; background: ${BRAND.navy}; color: #fff; cursor: pointer; }
  html.embedded .toolbar { display: none; }
  html.embedded .page { margin: 0 auto 6mm; }
  @media print {
    html, body { background: #fff; }
    .toolbar { display: none !important; }
    .page { margin: 0 !important; box-shadow: none !important; break-after: page; }
    .page:last-child { break-after: auto; }
  }
  ${css}
</style></head>
<body>
  <script nonce="${nonce}">if (window.self !== window.top) document.documentElement.classList.add('embedded');</script>
  <div class="toolbar"><button type="button" id="rb-print">Print</button></div>
  <main class="sheet">${body}</main>
  <script nonce="${nonce}">
    document.getElementById('rb-print').addEventListener('click', function () { window.print(); });
    ${autoprint ? "window.addEventListener('load', function () { setTimeout(function () { window.print(); }, 300); });" : ''}
  </script>
</body></html>`;
}

const chunk = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/* ───────── A4 sheet: six cut-out stickers (94 × 91 mm) ───────── */

function sheet(points: StickerPoint[], h: Hotel, o: StickerOptions) {
  const c = o.color;
  const ink = c ? BRAND.navy : '#000';
  const accent = c ? BRAND.copper : '#000';
  const one = (p: StickerPoint) => `
    <article class="lb">
      <header>${monogram(26, c ? BRAND.copper : '#000')}<div><b>${esc(h.name)}</b><i>Duty round checkpoint</i></div></header>
      <div class="q">${qr(p.url, 46, c ? BRAND.navy : '#000')}</div>
      <h2>${esc(p.name)}</h2>
      <p class="meta">${p.zone ? `${esc(p.zone)} · ` : ''}<b>${esc(p.code)}</b></p>
      <footer><span>Open <b>Duty Rounds</b> and scan</span>${p.hasTag ? `<span class="tap">${nfcIcon(3.6, c ? '#fff' : '#000')} or tap</span>` : ''}</footer>
    </article>`;
  const css = `
    @page { size: A4; margin: 0; }
    .page { width: 210mm; height: 297mm; padding: 8mm; }
    .grid { display: grid; grid-template-columns: repeat(2, 94mm); grid-auto-rows: 91mm; gap: 4mm 6mm; }
    .lb { position: relative; display: flex; flex-direction: column; align-items: center; border: ${c ? `0.7mm solid ${ink}` : '0.5mm solid #000'}; border-radius: 4mm; overflow: hidden; outline: 0.2mm dashed #B9BDC9; outline-offset: 1.5mm; }
    .lb header { width: 100%; display: flex; align-items: center; gap: 2.5mm; padding: 2.4mm 4mm; background: ${c ? ink : '#fff'}; color: ${c ? '#fff' : '#000'}; ${c ? '' : 'border-bottom: 0.4mm solid #000;'} }
    .lb header .mono { width: 7mm; height: auto; flex: none; }
    .lb header b { display: block; font: 700 3.6mm/1.1 Georgia, "Times New Roman", serif; letter-spacing: .02em; }
    .lb header i { display: block; font-style: normal; font-size: 2.3mm; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; color: ${c ? '#F2B27E' : '#000'}; }
    .lb .q { margin-top: 3mm; line-height: 0; }
    .lb h2 { margin: 2mm 4mm 0; font-size: 4.6mm; line-height: 1.12; font-weight: 800; text-align: center; color: ${ink}; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .lb .meta { margin-top: 1mm; font-size: 2.9mm; color: ${c ? BRAND.muted : '#000'}; }
    .lb .meta b { color: ${ink}; font-family: ui-monospace, Menlo, monospace; letter-spacing: .04em; }
    .lb footer { margin-top: auto; width: 100%; display: flex; justify-content: space-between; align-items: center; padding: 1.8mm 4mm; border-top: 0.6mm solid ${accent}; font-size: 2.6mm; color: ${c ? BRAND.muted : '#000'}; }
    .lb footer b { color: ${ink}; }
    .lb .tap { display: inline-flex; align-items: center; gap: 1mm; padding: 0.6mm 2mm; border-radius: 99px; background: ${c ? accent : '#fff'}; color: ${c ? '#fff' : '#000'}; ${c ? '' : 'border: 0.3mm solid #000;'} font-weight: 700; }`;
  const body = chunk(points, 6).map((g) => `<section class="page"><div class="grid">${g.map(one).join('')}</div></section>`).join('');
  return { css, body };
}

/* ───────── wall plaque (A6 / A5 / A4) and the A4 poster: the same design, scaled ───────── */

function plaque(points: StickerPoint[], h: Hotel, o: StickerOptions, size: 'A6' | 'A5' | 'A4', paper: 'A4' | 'EXACT') {
  const [w, ht] = PLAQUE_MM[size];
  const u = w / 148; // designed at A5
  const m = (mm: number) => `${(mm * u).toFixed(2)}mm`;
  const c = o.color;
  const ink = c ? BRAND.navy : '#000';
  const accent = c ? BRAND.copper : '#000';
  const onA4 = paper === 'A4' && size !== 'A4';
  const one = (p: StickerPoint) => `
    <div class="pl">
      <div class="top">
        ${monogram(60, c ? BRAND.copper : '#000')}
        <b>${esc(h.name)}</b>
        <i>Duty round checkpoint</i>
      </div>
      <div class="rule"></div>
      <div class="mid">
        <div class="card">${qr(p.url, Number((84 * u).toFixed(2)), c ? BRAND.navy : '#000')}</div>
        <h1>${esc(p.name)}</h1>
        <p class="meta">${p.zone ? `${esc(p.zone)} · ` : ''}<b>${esc(p.code)}</b></p>
        <p class="when">${esc(p.schedule)}</p>
        <ol>
          <li><span>1</span>Open Duty Rounds</li>
          <li><span>2</span>Scan this code${p.hasTag ? ' or tap' : ''}</li>
          <li><span>3</span>Answer and send</li>
        </ol>
      </div>
      <div class="bot"><span>${esc(h.website)}</span>${p.hasTag ? `<span class="nfc">${nfcIcon(Number((4.2 * u).toFixed(2)), c ? '#fff' : '#000')} NFC</span>` : `<span>${esc(p.code)}</span>`}</div>
    </div>`;
  const css = `
    @page { size: ${onA4 ? 'A4' : `${w}mm ${ht}mm`}; margin: 0; }
    .page { width: ${onA4 ? '210mm' : `${w}mm`}; height: ${onA4 ? '297mm' : `${ht}mm`}; display: flex; align-items: center; justify-content: center; }
    .slot { position: relative; width: ${w}mm; height: ${ht}mm; }
    .crop { position: absolute; background: #000; }
    .pl { width: ${w}mm; height: ${ht}mm; display: flex; flex-direction: column; background: #fff; ${c ? '' : 'border: 0.5mm solid #000;'} }
    .top { flex: none; height: ${m(46)}; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: ${m(1)}; background: ${c ? ink : '#fff'}; color: ${c ? '#fff' : '#000'}; ${c ? `background-image: radial-gradient(circle at 85% -20%, rgb(215 110 27 / .35), transparent 55%);` : 'border-bottom: 0.5mm solid #000;'} }
    .top .mono { width: ${m(16)}; height: auto; }
    .top b { font: 700 ${m(7.2)}/1.05 Georgia, "Times New Roman", serif; letter-spacing: .03em; }
    .top i { font-style: normal; font-size: ${m(2.8)}; font-weight: 700; letter-spacing: .28em; text-transform: uppercase; color: ${c ? '#F2B27E' : '#000'}; }
    .rule { flex: none; height: ${m(1.6)}; background: ${accent}; }
    .mid { flex: 1; display: flex; flex-direction: column; align-items: center; padding: ${m(6)} ${m(9)} ${m(4)}; text-align: center; }
    .card { line-height: 0; padding: ${m(3)}; border-radius: ${m(4)}; border: ${m(0.5)} solid ${c ? BRAND.line : '#000'}; ${c ? 'box-shadow: 0 0.6mm 2mm rgb(26 30 67 / .12);' : ''} }
    h1 { margin-top: ${m(5)}; font-size: ${m(8.4)}; line-height: 1.08; font-weight: 800; color: ${ink}; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .meta { margin-top: ${m(1.6)}; font-size: ${m(4)}; color: ${c ? BRAND.muted : '#000'}; }
    .meta b { color: ${ink}; font-family: ui-monospace, Menlo, monospace; letter-spacing: .05em; }
    .when { margin-top: ${m(2)}; display: inline-block; padding: ${m(0.8)} ${m(3)}; border-radius: 99px; font-size: ${m(3.2)}; font-weight: 600; color: ${ink}; background: ${c ? BRAND.mist : '#fff'}; ${c ? '' : 'border: 0.3mm solid #000;'} }
    ol { list-style: none; margin-top: auto; width: 100%; display: grid; grid-template-columns: repeat(3, 1fr); gap: ${m(2)}; padding-top: ${m(4)}; }
    ol li { display: flex; flex-direction: column; align-items: center; gap: ${m(1.2)}; font-size: ${m(3)}; font-weight: 600; line-height: 1.15; color: ${ink}; }
    ol li span { width: ${m(6.5)}; height: ${m(6.5)}; border-radius: 50%; display: grid; place-items: center; font-size: ${m(3.4)}; font-weight: 800; color: #fff; background: ${accent}; }
    .bot { flex: none; height: ${m(12)}; display: flex; align-items: center; justify-content: space-between; padding: 0 ${m(8)}; background: ${c ? ink : '#fff'}; color: ${c ? '#fff' : '#000'}; ${c ? '' : 'border-top: 0.5mm solid #000;'} font-size: ${m(3.2)}; font-weight: 600; letter-spacing: .04em; }
    .bot .nfc { display: inline-flex; align-items: center; gap: ${m(1.2)}; font-weight: 800; letter-spacing: .12em; }`;
  // Cut marks: 5 mm lines 2 mm outside each corner (classes: the page's CSP blocks inline styles).
  const MARKS = [
    [-7, 0, 5, 0.2], [w + 2, 0, 5, 0.2], [-7, ht, 5, 0.2], [w + 2, ht, 5, 0.2],
    [0, -7, 0.2, 5], [w, -7, 0.2, 5], [0, ht + 2, 0.2, 5], [w, ht + 2, 0.2, 5],
  ];
  const markCss = onA4 ? MARKS.map(([x, y, ww, hh], i) => `.crop.k${i} { left:${x}mm; top:${y}mm; width:${ww}mm; height:${hh}mm; }`).join('\n') : '';
  const markHtml = onA4 ? MARKS.map((_, i) => `<i class="crop k${i}"></i>`).join('') : '';
  const body = points.map((p) => `<section class="page"><div class="slot">${markHtml}${one(p)}</div></section>`).join('');
  return { css: css + markCss, body };
}

/* ───────── thermal label (58 / 80 mm roll): black, bold, one label per cut ───────── */

function thermal(points: StickerPoint[], h: Hotel, o: StickerOptions) {
  const W = o.width === '80' ? 72 : 46; // what the head really prints
  const css = `
    @page { size: ${o.width}mm auto; margin: 0; }
    .page { width: ${o.width}mm; padding: 3mm ${(Number(o.width) - W) / 2}mm 2mm; color: #000; font-family: ui-sans-serif, system-ui, Arial, sans-serif; }
    .t { width: ${W}mm; text-align: center; }
    .t .hd { display: flex; align-items: center; justify-content: center; gap: 1.5mm; font-weight: 800; font-size: ${o.width === '80' ? 3.6 : 3}mm; letter-spacing: .06em; text-transform: uppercase; }
    .t .hd .mono { width: ${o.width === '80' ? 6 : 5}mm; height: auto; }
    .t .sub { font-size: 2.4mm; font-weight: 700; letter-spacing: .2em; text-transform: uppercase; border-bottom: 0.5mm solid #000; padding-bottom: 1.5mm; margin-bottom: 2mm; }
    .t .q { line-height: 0; display: flex; justify-content: center; }
    .t h2 { margin-top: 2mm; font-size: ${o.width === '80' ? 6 : 4.6}mm; line-height: 1.1; font-weight: 900; }
    .t .meta { margin-top: 1mm; font-size: ${o.width === '80' ? 3.4 : 3}mm; font-weight: 700; }
    .t .meta b { font-family: ui-monospace, Menlo, monospace; }
    .t .how { margin-top: 1.5mm; font-size: 2.8mm; font-weight: 600; }
    .t .cut { margin-top: 3mm; border-top: 0.4mm dashed #000; padding-top: 0.5mm; font-size: 2mm; letter-spacing: .3em; }
    .sheet { width: ${o.width}mm; margin: 0 auto; }
    @media screen { .page { margin: 4mm auto; } }`;
  const one = (p: StickerPoint) => `
    <section class="page"><div class="t">
      <div class="hd">${monogram(20, '#000')}<span>${esc(h.name)}</span></div>
      <div class="sub">Duty round</div>
      <div class="q">${qr(p.url, W - 4)}</div>
      <h2>${esc(p.name)}</h2>
      <p class="meta">${p.zone ? `${esc(p.zone)} · ` : ''}<b>${esc(p.code)}</b></p>
      <p class="how">Open Duty Rounds and scan${p.hasTag ? ' or tap' : ''}</p>
      <div class="cut">CUT</div>
    </div></section>`;
  return { css, body: points.map(one).join('') };
}

/* ───────── engraving plate (110 × 70 mm): one colour, vector, cut line in red ───────── */

const PLATE = { w: 110, h: 70 } as const;

/** Words onto at most `lines` lines of about `max` characters (SVG text does not wrap). */
function wrap(text: string, max: number, lines: number) {
  const out: string[] = [];
  let cur = '';
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= max) cur += ' ' + w;
    else {
      out.push(cur);
      cur = w;
    }
  }
  if (cur) out.push(cur);
  if (out.length > lines) {
    const kept = out.slice(0, lines);
    kept[lines - 1] = `${kept[lines - 1]!.slice(0, max - 1)}…`;
    return kept;
  }
  return out;
}

/** One plate as SVG elements, placed at (x, y) in mm. Black = engrave, red hairline = cut. */
export function plateSvg(p: StickerPoint, h: Hotel, x: number, y: number) {
  const q = renderQrSvg(p.url, 600)
    .replace(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" /, `<svg x="${x + 9}" y="${y + 9}" width="52" height="52" `)
    .replace(/ width="600" height="600"/, '')
    .replace(/<rect width="100%" height="100%" fill="#ffffff"\/>/, '');
  const name = wrap(p.name, 13, 3);
  const font = `font-family="Helvetica, Arial, sans-serif"`;
  const tx = x + 66;
  const mono = monogram(40, '#000000').replace('<svg viewBox="214 65 168 160" width="40" height="38"', `<svg viewBox="214 65 168 160" x="${tx}" y="${y + 9}" width="9" height="8.6"`);
  return `
  <g>
    <rect x="${x}" y="${y}" width="${PLATE.w}" height="${PLATE.h}" rx="4" fill="none" stroke="#FF0000" stroke-width="0.1"/>
    ${[[5, 5], [PLATE.w - 5, 5], [5, PLATE.h - 5], [PLATE.w - 5, PLATE.h - 5]].map(([cx, cy]) => `<circle cx="${x + cx!}" cy="${y + cy!}" r="1.75" fill="none" stroke="#FF0000" stroke-width="0.1"/>`).join('')}
    ${q}
    ${mono}
    <text x="${tx + 11}" y="${y + 13.2}" ${font} font-size="3.4" font-weight="700" fill="#000">${esc(h.name)}</text>
    <text x="${tx + 11}" y="${y + 17}" ${font} font-size="2.2" font-weight="700" letter-spacing="0.5" fill="#000">DUTY ROUND</text>
    <line x1="${tx}" y1="${y + 21}" x2="${x + PLATE.w - 8}" y2="${y + 21}" stroke="#000" stroke-width="0.4"/>
    ${name.map((l, i) => `<text x="${tx}" y="${y + 28 + i * 5.6}" ${font} font-size="5" font-weight="700" fill="#000">${esc(l)}</text>`).join('')}
    ${p.zone ? `<text x="${tx}" y="${y + 29.5 + name.length * 5.6}" ${font} font-size="3" fill="#000">${esc(p.zone.slice(0, 22))}</text>` : ''}
    <text x="${tx}" y="${y + 60}" font-family="Menlo, Consolas, monospace" font-size="3.6" font-weight="700" fill="#000">${esc(p.code)}</text>
    <text x="${tx}" y="${y + 64.5}" ${font} font-size="2.3" fill="#000">Scan with Duty Rounds${p.hasTag ? ' or tap' : ''}</text>
  </g>`;
}

/** Every plate on one SVG (two across), ready for the engraver's software. */
export function platesSvg(points: StickerPoint[], h: Hotel) {
  const gap = 6;
  const cols = Math.min(2, points.length);
  const rows = Math.ceil(points.length / 2);
  const W = cols * PLATE.w + (cols - 1) * gap;
  const H = rows * PLATE.h + (rows - 1) * gap;
  const plates = points.map((p, i) => plateSvg(p, h, (i % 2) * (PLATE.w + gap), Math.floor(i / 2) * (PLATE.h + gap))).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}">
  <!-- ${esc(h.name)} duty round plates. Black: engrave. Red hairline: cut (plate outline and 3.5 mm mounting holes). Convert text to outlines before sending to the machine if fonts differ. -->
  ${plates}
</svg>`;
}

function engrave(points: StickerPoint[], h: Hotel) {
  const css = `
    @page { size: A4; margin: 0; }
    .page { width: 210mm; height: 297mm; padding: 12mm 0; display: flex; flex-direction: column; align-items: center; gap: 8mm; }
    .page svg.plate { width: ${PLATE.w}mm; height: ${PLATE.h}mm; }
    .note { width: 170mm; font-size: 3mm; color: #333; line-height: 1.4; }
    .note b { color: #000; }`;
  const note = `<p class="note"><b>Engraving plates · ${PLATE.w} × ${PLATE.h} mm, actual size.</b> Black is engraved or etched; the red hairline is the cut (outline and four 3.5 mm screw holes). For a laser, CNC or etching shop, send the SVG file (Download for engraving) rather than this page.</p>`;
  const body = chunk(points, 3)
    .map((g, i) => `<section class="page">${i === 0 ? note : ''}${g.map((p) => `<svg class="plate" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PLATE.w} ${PLATE.h}">${plateSvg(p, h, 0, 0)}</svg>`).join('')}</section>`)
    .join('');
  return { css, body };
}

export function renderStickers(points: StickerPoint[], h: Hotel, o: StickerOptions, nonce: string) {
  const title = `Duty round ${o.design === 'PLAQUE' ? 'plaques' : o.design === 'THERMAL' ? 'labels' : o.design === 'ENGRAVE' ? 'plates' : 'stickers'} (${points.length})`;
  const part =
    o.design === 'SHEET'
      ? sheet(points, h, o)
      : o.design === 'PAGE'
        ? plaque(points, h, o, 'A4', 'EXACT')
        : o.design === 'PLAQUE'
          ? plaque(points, h, o, o.size, o.paper)
          : o.design === 'THERMAL'
            ? thermal(points, h, o)
            : engrave(points, h);
  return shell(title, nonce, part.css, part.body, o.autoprint);
}
