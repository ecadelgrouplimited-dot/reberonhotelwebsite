import type { Response } from 'express';
import { env } from '../../config.js';
import type { PrismaService } from '../../common/prisma.service.js';
import { t } from '@reberon/contracts';
import { lt } from '../content/mappers.js';

/**
 * One letterhead for everything the House prints: receipts and invoices, POS bills
 * and kitchen tickets, requisition vouchers. Hotel details come from Settings
 * (name, legal name, address, phones, email, TIN, footer), never from code.
 */
export interface Hotel {
  name: string;
  legalName: string | null;
  tin: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  whatsapp: string | null;
  tagline: string | null;
  footer: string | null;
  website: string;
}

export async function loadHotel(prisma: Pick<PrismaService, 'setting'>): Promise<Hotel> {
  const keys = ['hotel.name', 'hotel.legalName', 'hotel.tagline', 'contact.address', 'contact.phones', 'contact.email', 'contact.whatsapp', 'receipts.tin', 'receipts.footer'];
  const s = Object.fromEntries((await prisma.setting.findMany({ where: { key: { in: keys } } })).map((r) => [r.key, r.value]));
  const text = (v: unknown) => (typeof v === 'string' ? v : t(lt(v))) || null;
  return {
    name: text(s['hotel.name']) ?? 'Reberon Hotel',
    legalName: text(s['hotel.legalName']),
    tin: text(s['receipts.tin']),
    address: text(s['contact.address']),
    phone: (s['contact.phones'] as string[] | undefined)?.[0] ?? null,
    email: text(s['contact.email']),
    whatsapp: text(s['contact.whatsapp']),
    tagline: text(s['hotel.tagline']),
    footer: text(s['receipts.footer']),
    website: env.WEB_URL.replace(/^https?:\/\//, '').replace(/\/$/, ''),
  };
}

export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** The RH monogram in brand copper (or black for thermal paper). */
export const monogram = (px: number, color = '#D76E1B') =>
  `<svg viewBox="214 65 168 160" width="${px}" height="${Math.round(px * 0.95)}" fill="none" aria-hidden="true" class="mono">${MONO_PATHS.replace(/#D76E1B/g, color)}</svg>`;

const MONO_PATHS = `<path d="M 291.980469 154.832031 C 317.710938 156.78125 334.457031 187.140625 334.457031 216.847656 L 348.960938 216.847656 C 348.960938 163.941406 303.910156 158.609375 297.710938 150.070312 L 286.855469 150.070312 C 287.464844 152.484375 289.21875 154.550781 291.980469 154.832031 " fill="#D76E1B" fill-rule="nonzero"/><path d="M 273.332031 75.683594 L 299.234375 75.683594 C 315.636719 75.683594 325.996094 86.527344 325.996094 109.511719 C 325.996094 132.496094 300.613281 139 290.773438 142.039062 C 289.527344 142.429688 288.585938 143.160156 287.910156 144.066406 L 299 144.066406 C 307.558594 136.039062 340.675781 133.546875 340.675781 104.089844 C 340.675781 78.71875 322.199219 73.300781 299.578125 73.300781 L 256.410156 73.300781 C 256.238281 73.515625 256.238281 73.515625 256.238281 73.949219 C 259 75.683594 259 81.757812 259 86.527344 L 259 144.066406 L 273.332031 144.066406 Z M 273.332031 75.683594 " fill="#D76E1B" fill-rule="nonzero"/><path d="M 259.003906 203.621094 C 259.003906 208.175781 259.003906 214.246094 256.242188 216.195312 L 256.414062 216.847656 L 275.921875 216.847656 L 276.097656 216.195312 C 273.332031 214.246094 273.332031 208.175781 273.332031 203.621094 L 273.332031 150.070312 L 259.003906 150.070312 Z M 259.003906 203.621094 " fill="#D76E1B" fill-rule="nonzero"/><path d="M 373.617188 209.238281 C 373.796875 209.417969 373.796875 209.773438 373.441406 209.773438 L 353.164062 209.773438 C 352.808594 209.773438 352.808594 209.417969 352.988281 209.238281 C 355.859375 207.621094 355.859375 202.597656 355.859375 198.832031 L 355.859375 148.234375 L 239.941406 148.234375 L 239.941406 198.832031 C 239.941406 202.597656 239.941406 207.621094 242.632812 209.238281 C 242.992188 209.417969 242.992188 209.773438 242.632812 209.773438 L 222.179688 209.773438 C 222 209.773438 221.820312 209.417969 222.179688 209.238281 C 225.050781 207.621094 225.050781 202.597656 225.050781 198.832031 L 225.050781 101.945312 C 225.050781 98 225.050781 92.976562 222.179688 91.539062 C 221.820312 91.359375 222 91 222.179688 91 L 242.632812 91 C 242.992188 91 242.992188 91.359375 242.632812 91.539062 C 239.941406 92.976562 239.941406 98 239.941406 101.945312 L 239.941406 145.902344 L 355.859375 145.902344 L 355.859375 101.945312 C 355.859375 98 355.859375 92.976562 352.988281 91.539062 C 352.808594 91.359375 352.808594 91 353.164062 91 L 373.441406 91 C 373.796875 91 373.796875 91.359375 373.617188 91.539062 C 370.75 92.976562 370.75 98 370.75 101.945312 L 370.75 198.832031 C 370.75 202.597656 370.75 207.621094 373.617188 209.238281 " fill="#D76E1B" fill-rule="nonzero"/>`;

export const BRAND = { navy: '#1A1E43', copper: '#D76E1B', mist: '#F4F5F7', line: '#E4E6EC', muted: '#5B6180' } as const;

/** The top of every document: logo, hotel identity, and the document's own title block. */
export function letterhead(h: Hotel, o: { title: string; number?: string; date?: string; badge?: string; badgeTone?: 'ok' | 'warn' | 'bad'; narrow: boolean; thermal?: boolean }) {
  // On thermal slips, skip legalName when it merely repeats the hotel name (e.g. "Reberon Hotel Limited").
  const redundantLegal =
    o.thermal && h.legalName && h.legalName.toLowerCase().includes(h.name.toLowerCase());
  const contact = o.thermal
    ? [h.phone, !h.phone ? h.email : null].filter(Boolean).join(' · ')
    : [h.phone, h.email].filter(Boolean).join(' · ');
  const id = [
    h.legalName && h.legalName !== h.name && !redundantLegal ? h.legalName : null,
    h.address,
    contact || null,
    h.tin ? `TIN ${h.tin}` : null,
  ].filter(Boolean);
  return `<header class="lh">
    <div class="lh-brand">
      <div class="lh-name">${monogram(o.narrow ? 24 : 40, o.thermal ? '#000' : BRAND.copper)}<b>${esc(h.name)}</b></div>
      ${id.map((l) => `<span>${esc(l)}</span>`).join('')}
    </div>
    <div class="lh-doc">
      <div class="lh-t">${esc(o.title)}</div>
      ${o.number ? `<div class="lh-no">${esc(o.number)}</div>` : ''}
      ${o.date ? `<div class="lh-dt">${esc(o.date)}</div>` : ''}
      ${o.badge ? `<span class="lh-badge ${o.badgeTone ?? ''}">${esc(o.badge)}</span>` : ''}
    </div>
  </header>`;
}

/** Uncollapsible, unskippable 32 mm bottom feed zone so POS58 GDI drivers advance past the tear teeth. */
export const TEAR_FEED_HTML = `<div class="tear-feed" aria-hidden="true"><div class="tear-cut">- - - - - - - - - - - - - - -</div><p>·</p><p>·</p><p>·</p><p>·</p><p>·</p><p>·</p></div>`;

/** Footer: the hotel's own footer note and website, plus any document-specific lines. */
export function docFooter(h: Hotel, lines: string[] = [], o: { internal?: boolean; thermal?: boolean } = {}) {
  // On thermal slips, avoid stacking two thank-you paragraphs (prefer document-specific line if given).
  const showHotelFooter = Boolean(h.footer && !o.internal && !(o.thermal && lines.length > 0));
  return `<footer class="lh-foot">
    ${lines.map((l) => `<p>${l}</p>`).join('')}
    ${showHotelFooter ? `<p>${esc(h.footer)}</p>` : ''}
    <p class="lh-web">${o.thermal ? esc(h.website) : `${esc(h.tagline ?? h.name)} · ${esc(h.website)}`}</p>
  </footer>${o.thermal ? TEAR_FEED_HTML : ''}`;
}

/**
 * A complete page. The House prints it in place (hidden frame) or saves it as a
 * PDF from the \`.sheet\`; opened directly, a small toolbar offers Print.
 */
/**
 * Every 80 mm document — POS bills, kitchen tickets, receipts, tags — as a thermal printer can
 * print it (ADR-064). Laid out at 72 mm, the printable width of an 80 mm head (576 dots), with no
 * page margin so the printer's own origin lines up; a narrow sans-serif instead of a wide
 * monospace; black only (grey dithers into faint dots); everything may wrap, so nothing runs
 * off the paper whatever the driver does. Applied last, over a document's own styles.
 */
export const THERMAL_CSS = `
  /* Hierarchical pyramid thermal layout: 44 mm safe-zone fits POS58 (58 mm paper / 48 mm head +
     Windows driver offset) with ZERO right-edge clipping, and scales cleanly when pinned wider. */
  @page { size: auto; margin: 0; }
  body { font: 9.5px/1.28 Arial, "Helvetica Neue", Helvetica, "Liberation Sans", sans-serif !important; color: #000 !important; }
  .sheet { width: 44mm !important; max-width: 44mm !important; padding: 1.5mm 1mm 2mm !important; overflow: visible !important; height: auto !important; min-height: 0 !important; }
  .sheet * { font-family: inherit !important; color: #000 !important; border-color: #000 !important; background-color: transparent !important; letter-spacing: normal !important; text-shadow: none !important; min-width: 0; overflow-wrap: break-word; word-break: break-word; box-shadow: none !important; }
  .sheet .li, .sheet .hero-tot, .sheet .qr, .sheet .qr-box, .sheet .lh-foot, .sheet footer, .sheet .amount, .sheet .total { break-inside: avoid; page-break-inside: avoid; }
  .sheet svg { max-width: 100%; height: auto; }
  .sheet table { width: 100%; table-layout: fixed; }
  /* Tier 1 — Centered pyramid brand crown */
  .sheet .lh { gap: .6mm !important; padding-bottom: 1.5mm !important; border-bottom: 1px solid #000 !important; text-align: center !important; }
  .sheet .lh-brand, .sheet .lh-doc { text-align: center !important; width: 100%; }
  .sheet .lh-name { flex-direction: column !important; gap: 2px !important; margin-bottom: 1px !important; justify-content: center !important; }
  .sheet .lh-name b { font-size: 11.5px !important; letter-spacing: .06em !important; }
  .sheet .lh-name svg { width: 20px !important; height: 19px !important; }
  .sheet .lh-brand span, .sheet .lh-dt, .sheet footer, .sheet .lh-foot, .sheet small, .sheet .sub { font-size: 8px !important; line-height: 1.25 !important; text-align: center !important; }
  .sheet .lh-t { font-size: 9px !important; font-weight: 800 !important; letter-spacing: .05em !important; margin-top: .8mm; }
  .sheet .lh-no { font-size: 10.5px !important; font-weight: 700 !important; }
  .sheet .lh-badge { font-size: 8px !important; padding: 1px 6px !important; margin-top: 2px !important; border-radius: 999px !important; border: 1px solid #000 !important; }
  .sheet .lh-foot, .sheet footer { margin-top: 1.5mm !important; padding-top: 1.2mm !important; border-top: 1px dashed #000 !important; display: block !important; text-align: center !important; }
  .sheet .lh-foot p, .sheet footer p, .sheet .credit { font-size: 7.5px !important; line-height: 1.22 !important; margin: 0 0 .6mm !important; text-align: center !important; }
  .sheet .check { font-size: 7.5px !important; padding: 0 2px !important; }
  .sheet .note { margin: 1.2mm 0 !important; padding: .8mm 1.2mm !important; border-left: 2px solid #000 !important; font-size: 8.5px !important; line-height: 1.2 !important; }
  /* Physical POS58 head-to-tear-bar distance (~24 mm): a visible black glyph 28 mm below the footer
     prevents Windows GDI drivers from cropping bottom whitespace, pushing the entire slip & QR code
     completely out above the metal tear teeth before the motor stops. */
  .sheet .tear-feed { display: none !important; }
  /* 28 mm borderless QR (ECC-M, 4-module quiet zone): ~5.5 thermal dots/module at 203 dpi, scans instantly. */
  .sheet .qr, .sheet .qr-box { margin: 2mm auto 1.5mm !important; text-align: center !important; }
  .sheet .qr svg, .sheet .qr-box svg { width: 28mm !important; height: 28mm !important; padding: 0 !important; border: 0 !important; border-radius: 0 !important; display: block !important; margin: 0 auto !important; }
  .sheet .qr span, .sheet .qr-box span { font-size: 7.5px !important; margin-top: .5mm !important; }
  .sheet .void span { opacity: .18; }
  /* Receipts/Invoices (render.ts) — hierarchical stacked blocks, never clipped */
  .sheet header { border-bottom: 1px solid #000 !important; padding-bottom: 1.5mm !important; }
  .sheet .brand-head { flex-direction: column !important; gap: 2px !important; }
  .sheet .brand-logo { width: 20px !important; height: 19px !important; }
  .sheet .brand b { font-size: 11.5px !important; }
  .sheet .brand span { font-size: 8px !important; }
  .sheet .doc .t { font-size: 9px !important; }
  .sheet .doc .no { font-size: 10.5px !important; }
  .sheet .doc .dt { font-size: 8px !important; }
  .sheet .copy { font-size: 7.5px !important; padding: 0 5px !important; border-radius: 999px !important; }
  .sheet .to { gap: 1.5mm !important; margin: 1.5mm 0 !important; text-align: center !important; }
  .sheet .to h4, .sheet h3 { font-size: 7.5px !important; text-align: center !important; margin-top: 1.5mm !important; }
  .sheet .to p { font-size: 8.5px !important; }
  .sheet .amount { flex-direction: column !important; align-items: center !important; text-align: center !important; gap: .4mm; padding: 1.5mm 1mm !important; margin-top: 1.5mm !important; border-left: 0 !important; border-right: 0 !important; border-top: 1.5px solid #000 !important; border-bottom: 1.5px solid #000 !important; }
  .sheet .amount span { font-size: 7.5px !important; }
  .sheet .amount b { font-size: 13px !important; white-space: nowrap; }
  .sheet .words { font-size: 8px !important; text-align: center !important; margin-top: 1mm !important; }
  .sheet .facts { gap: 1mm !important; margin-top: 1.5mm !important; }
  .sheet .facts div { display: flex !important; flex-direction: column !important; align-items: flex-start !important; gap: 0 !important; padding-bottom: 1mm !important; border-bottom: 1px dotted #000 !important; }
  .sheet .facts dt { font-size: 7.5px !important; text-transform: uppercase; font-weight: 700; }
  .sheet .facts dd { font-size: 9px !important; text-align: left !important; }
  .sheet .lines th { font-size: 7.5px !important; }
  .sheet .lines .d, .sheet .lines th:first-child:not(:only-child) { display: none !important; }
  .sheet .lines td, .sheet .lines th { padding: 1mm 0 !important; font-size: 8.5px !important; }
  .sheet .lines .n { width: 16mm; text-align: right; white-space: nowrap; font-weight: 700; padding-left: 1mm !important; }
  .sheet .total { flex-direction: column !important; align-items: center !important; text-align: center !important; gap: .3mm; padding: 1.5mm 0 !important; font-size: 9px !important; }
  .sheet .total b { font-size: 13px !important; white-space: nowrap; }
  /* Logos drawn in brand copper print black (a colour can only dither on thermal paper). */
  .sheet svg [fill]:not([fill="none"]):not([fill="#fff"]):not([fill="#ffffff"]):not([fill="#FFF"]):not([fill="#FFFFFF"]):not([fill="white"]) { fill: #000 !important; }
  .sheet svg [stroke]:not([stroke="none"]) { stroke: #000 !important; }
  @media print {
    html, body { width: 44mm !important; height: auto !important; overflow: visible !important; margin: 0 !important; background: #fff !important; }
    .sheet { width: 44mm !important; max-width: 44mm !important; height: auto !important; overflow: visible !important; margin: 0 !important; padding: .5mm .5mm 1mm !important; }
    /* Padding + explicit 4.5 mm dot-anchored rows never collapse at page breaks and defeat GDI blank-line skipping. */
    .sheet .tear-feed { display: block !important; padding-top: 5mm !important; margin: 0 !important; text-align: center !important; color: #000 !important; }
    .sheet .tear-feed .tear-cut { font-size: 8px !important; line-height: 1 !important; letter-spacing: .1em !important; padding-bottom: 2mm !important; font-weight: 700 !important; }
    .sheet .tear-feed p { display: block !important; margin: 0 !important; padding: 0 !important; height: 4.5mm !important; line-height: 4.5mm !important; font-size: 7px !important; font-weight: 700 !important; text-align: center !important; }
  }
`;

export function docShell(o: { title: string; nonce: string; narrow: boolean; thermal?: boolean; body: string; css?: string; autoprint?: boolean }) {
  const n = o.narrow;
  const ink = o.thermal ? '#000' : BRAND.navy;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(o.title)}</title>
<style nonce="${o.nonce}">
  @page { size: ${n ? '80mm auto' : 'A4'}; margin: ${n ? '3mm' : '12mm'}; }
  * { box-sizing: border-box; }
  body { margin: 0; background: ${BRAND.mist}; color: ${ink}; font: ${n ? '11.5px' : '13px'}/1.45 ${o.thermal ? 'ui-monospace, "Cascadia Mono", Menlo, "Courier New", monospace' : 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'}; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .sheet { position: relative; width: ${n ? '74mm' : '186mm'}; ${n ? '' : 'min-height: 260mm;'} margin: 20px auto; background: #fff; padding: ${n ? '4mm 3mm' : '12mm 14mm'}; box-shadow: 0 10px 40px -20px rgb(0 0 0 / .35); }
  .lh { display: flex; ${n ? 'flex-direction: column; align-items: center; text-align: center; gap: 2mm;' : 'justify-content: space-between; align-items: flex-end; gap: 10mm;'} padding-bottom: ${n ? '2.5mm' : '5mm'}; border-bottom: ${n ? '1.5px dashed' : '2.5px solid'} ${ink}; }
  .lh-name { display: flex; align-items: center; ${n ? 'justify-content: center;' : ''} gap: 8px; margin-bottom: 3px; }
  .lh-name b { font: 700 ${n ? '16px' : '22px'}/1.1 ${o.thermal ? 'inherit' : 'Georgia, "Times New Roman", serif'}; letter-spacing: .01em; ${o.thermal ? 'text-transform: uppercase;' : ''} }
  .lh-brand span { display: block; color: ${o.thermal ? '#000' : BRAND.muted}; font-size: ${n ? '10px' : '11.5px'}; }
  .lh-doc { text-align: ${n ? 'center' : 'right'}; }
  .lh-t { font-size: ${n ? '11px' : '11.5px'}; letter-spacing: .16em; text-transform: uppercase; color: ${o.thermal ? '#000' : BRAND.copper}; font-weight: 800; }
  .lh-no { font: 700 ${n ? '14px' : '17px'}/1.3 ui-monospace, Menlo, monospace; }
  .lh-dt { color: ${o.thermal ? '#000' : BRAND.muted}; font-size: ${n ? '10.5px' : '12px'}; }
  .lh-badge { display: inline-block; margin-top: 3px; padding: 1px 8px; border: 1.5px solid; border-radius: 4px; font-size: 10.5px; font-weight: 800; letter-spacing: .1em; text-transform: uppercase; }
  .lh-badge.ok { color: ${o.thermal ? '#000' : '#15803d'}; } .lh-badge.bad { color: ${o.thermal ? '#000' : '#b91c1c'}; } .lh-badge.warn { color: ${o.thermal ? '#000' : '#b45309'}; }
  .qr { margin: 3mm auto 0; text-align: center; } .qr svg { display: block; margin: 0 auto; } .qr span { display: block; margin-top: 1mm; font-size: 9px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; }
  .lh-foot { margin-top: ${n ? '4mm' : '9mm'}; padding-top: ${n ? '2.5mm' : '4mm'}; border-top: ${n ? '1.5px dashed' : '1px solid #D5D6D6'} ${o.thermal ? '#000' : ''}; color: ${o.thermal ? '#000' : BRAND.muted}; font-size: ${n ? '10px' : '11px'}; text-align: ${n ? 'center' : 'left'}; }
  .lh-foot p { margin: 0 0 1mm; }
  .lh-web { font-weight: 600; color: ${ink}; }
  .toolbar { position: sticky; top: 0; z-index: 10; display: flex; justify-content: center; gap: 8px; padding: 10px; background: rgb(244 245 247 / .92); backdrop-filter: blur(6px); border-bottom: 1px solid ${BRAND.line}; }
  .toolbar button { font: 600 13px system-ui, sans-serif; padding: 8px 18px; border-radius: 999px; border: 0; background: ${BRAND.navy}; color: #fff; cursor: pointer; }
  .toolbar button:hover { background: ${BRAND.copper}; }
  html.embedded .toolbar { display: none; }
  html.embedded body { background: #fff; }
  html.embedded .sheet { margin: 0 auto; box-shadow: none; }
  @media print {
    body { background: #fff !important; }
    .sheet { margin: 0 !important; box-shadow: none !important; width: 100% !important; min-height: 0 !important; padding: ${n ? '0' : '0'} !important; }
    .toolbar { display: none !important; }
  }
  ${o.css ?? ''}
  ${n ? THERMAL_CSS : ''}
</style></head>
<body>
  <script nonce="${o.nonce}">if (window.self !== window.top) document.documentElement.classList.add('embedded');</script>
  <div class="toolbar"><button type="button" id="rb-print">Print</button></div>
  <main class="sheet">${o.body}</main>
  <script nonce="${o.nonce}">
    document.getElementById('rb-print').addEventListener('click', function () { window.print(); });
    ${o.autoprint ? "window.addEventListener('load', function () { setTimeout(function () { window.print(); }, 250); });" : ''}
  </script>
</body></html>`;
}

/** Send a printable page with its own strict policy: only its nonce'd style and script run; only the House and the site may frame it. */
export function sendDocument(res: Response, out: { html: string; nonce: string }) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'nonce-${out.nonce}'; script-src 'nonce-${out.nonce}'; img-src data: https:; base-uri 'none'; form-action 'none'; frame-ancestors 'self' ${env.WEB_URL} ${env.ADMIN_URL}`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.send(out.html);
}
