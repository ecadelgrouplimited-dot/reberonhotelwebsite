import { TEAR_FEED_HTML, THERMAL_CSS } from './letterhead.js';
import type { DocumentData } from '@reberon/contracts';
import { formatMoney, type Currency } from '@reberon/utils';
import { renderQrSvg } from './qr.js';

export type Paper = 'A4' | '80MM';

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const money = (m: string | bigint, c: string) => formatMoney(BigInt(m), c as Currency).replace(/\.00$/, '');
const day = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${iso.slice(0, 10)}T12:00:00Z`),
  );
const stamp = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Kampala',
  }).format(new Date(iso));

export interface RenderInput {
  kind: 'RECEIPT' | 'REFUND' | 'INVOICE' | 'STATEMENT' | 'QUOTATION';
  number: string;
  issuedAt: string;
  currency: string;
  amountMinor: string;
  issuedTo: { name: string; phone?: string | null; email?: string | null };
  data: DocumentData;
  checkCode: string | null;
  voided: { at: string; reason: string } | null;
  /** 0 = the original; n = the nth copy. */
  copy: number;
  paper: Paper;
  autoprint: boolean;
  nonce: string;
  verifyUrl: string | null;
  /** Direct QR target URL override (e.g. for statements). */
  qrUrlOverride?: string | null;
  /** The same document on the other paper size (keeps any access token). */
  altPaperUrl: string;
}

/** One HTML page per document. Print it, or save it as a PDF from the print dialog. */
export function renderDocument(d: RenderInput): string {
  const narrow = d.paper === '80MM';
  const x = d.data;
  const cur = d.currency;
  const isInvoice = d.kind === 'INVOICE' || d.kind === 'STATEMENT' || d.kind === 'QUOTATION';
  const isQuotation = d.kind === 'QUOTATION';

  const qrTarget =
    d.qrUrlOverride ??
    (d.checkCode && d.verifyUrl
      ? narrow
        ? `https://${d.verifyUrl.replace(/^https?:\/\//, '')}?n=${encodeURIComponent(d.number)}&c=${encodeURIComponent(d.checkCode)}`
        : `https://${d.verifyUrl.replace(/^https?:\/\//, '')}?number=${encodeURIComponent(d.number)}&check=${encodeURIComponent(d.checkCode)}`
      : null);
  const qrSvg = qrTarget ? renderQrSvg(qrTarget, narrow ? 112 : 108) : '';

  const redundantLegal =
    narrow && x.hotel.legalName && x.hotel.legalName.toLowerCase().includes(x.hotel.name.toLowerCase());
  const hotelLines = [
    x.hotel.legalName && x.hotel.legalName !== x.hotel.name && !redundantLegal ? x.hotel.legalName : null,
    x.hotel.address,
    (narrow ? [x.hotel.phone || x.hotel.email] : [x.hotel.phone, x.hotel.email]).filter(Boolean).join(' · ') || null,
    x.hotel.tin ? `TIN ${x.hotel.tin}` : null,
  ].filter(Boolean);

  const rows = (lines: { date: string; description: string; amountMinor: string }[], negate = false) =>
    lines
      .map(
        (l) =>
          `<tr><td class="d">${esc(day(l.date))}</td><td>${esc(l.description)}</td><td class="n">${esc(money(negate ? -BigInt(l.amountMinor) : BigInt(l.amountMinor), cur))}</td></tr>`,
      )
      .join('');

  const body = isInvoice
    ? `
      <table class="lines"><thead><tr><th class="d">Date</th><th>${isQuotation ? 'Package / Item Description' : 'Item'}</th><th class="n">Amount</th></tr></thead><tbody>${rows(x.lines)}</tbody>
        <tfoot>
          <tr class="sum"><td></td><td>${isQuotation ? 'Total Quoted' : 'Total Charges'}</td><td class="n">${esc(money(x.totals.chargesMinor, cur))}</td></tr>
          ${x.vat ? `<tr class="vat"><td></td><td>Includes VAT ${x.vat.ratePercent}%</td><td class="n">${esc(money(x.vat.includedMinor, cur))}</td></tr>` : ''}
        </tfoot>
      </table>
      ${x.payments.length ? `<h3>Payments Received</h3><table class="lines"><tbody>${rows(x.payments, true)}</tbody></table>` : ''}
      <div class="total"><span>${isQuotation ? 'Total Quotation Amount' : BigInt(x.totals.balanceMinor) > 0n ? 'Balance due' : BigInt(x.totals.balanceMinor) < 0n ? 'In credit' : 'Paid in full'}</span><b>${esc(money(BigInt(x.totals.balanceMinor) < 0n ? -BigInt(x.totals.balanceMinor) : BigInt(x.totals.balanceMinor), cur))}</b></div>
      ${x.amountInWords ? `<p class="words">${esc(x.amountInWords)}</p>` : ''}`
    : `
      <div class="amount"><span>${d.kind === 'REFUND' ? 'Refunded' : 'Amount Received'}</span><b>${esc(money(d.amountMinor, cur))}</b></div>
      <p class="words">${esc(x.amountInWords)}</p>
      ${
        x.lines && x.lines.length > 0
          ? `<h3>Itemized Breakdown</h3><table class="lines"><thead><tr><th class="d">Date</th><th>Description</th><th class="n">Amount</th></tr></thead><tbody>${rows(x.lines)}</tbody></table>`
          : ''
      }
      <dl class="facts">
        ${x.payment && !(x.lines && x.lines.length > 0) ? `<div><dt>Purpose</dt><dd>${esc(x.payment.purpose)}</dd></div>` : ''}
        ${x.payment ? `<div><dt>Payment Method</dt><dd>${esc(x.payment.method)}${x.payment.reference ? ` · Ref: ${esc(x.payment.reference)}` : ''}</dd></div>` : ''}
        ${x.reservation ? `<div><dt>Balance after this payment</dt><dd><b>${esc(money(BigInt(x.totals.balanceMinor) > 0n ? x.totals.balanceMinor : '0', cur))}</b></dd></div>` : ''}
      </dl>`;

  const recipientLabel =
    d.kind === 'REFUND' ? 'Refunded to' : isQuotation ? 'Prepared for' : isInvoice ? 'Billed to' : 'Received from';

  const contextSection = x.reservation
    ? isQuotation
      ? `<div><h4>Event &amp; Venue</h4><p><b>${esc(x.reservation.code)}</b> · ${esc(x.reservation.room)}</p><p>${
          x.reservation.arrival === x.reservation.departure
            ? esc(day(x.reservation.arrival))
            : `${esc(day(x.reservation.arrival))} → ${esc(day(x.reservation.departure))}`
        }</p><p>${esc(x.reservation.guests)}</p></div>`
      : `<div><h4>Stay Details</h4><p><b>${esc(x.reservation.code)}</b> · ${esc(x.reservation.room)}</p><p>${esc(day(x.reservation.arrival))} → ${esc(day(x.reservation.departure))} · ${x.reservation.nights} night${x.reservation.nights === 1 ? '' : 's'}</p><p>${esc(x.reservation.guests)}</p></div>`
    : '';

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(x.title)} ${esc(d.number)}</title>
<style nonce="${d.nonce}">
  @page { size: ${narrow ? '80mm auto' : 'A4'}; margin: ${narrow ? '4mm' : '14mm'}; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #F4F5F7; color: #1A1E43; font: ${narrow ? '12px' : '13.5px'}/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .sheet { position: relative; width: ${narrow ? '72mm' : '180mm'}; min-height: ${narrow ? 'auto' : '250mm'}; margin: 24px auto; background: #fff; padding: ${narrow ? '4mm' : '14mm 16mm'}; box-shadow: 0 10px 40px -20px rgb(0 0 0 / .35); overflow: hidden; }
  header { display: flex; ${narrow ? 'flex-direction: column; text-align: center; gap: 2mm;' : 'justify-content: space-between; gap: 10mm;'} border-bottom: 2px solid #1A1E43; padding-bottom: ${narrow ? '3mm' : '6mm'}; }
  .brand-head { display: inline-flex; align-items: center; ${narrow ? 'justify-content: center;' : ''} gap: 8px; margin-bottom: 3px; }
  .brand-logo { width: ${narrow ? '28px' : '38px'}; height: ${narrow ? '28px' : '36px'}; flex-shrink: 0; }
  .brand b { display: block; font: 600 ${narrow ? '17px' : '23px'}/1.1 Georgia, "Times New Roman", serif; letter-spacing: .01em; }
  .brand span { display: block; color: #424867; font-size: ${narrow ? '10.5px' : '12px'}; }
  .doc { text-align: ${narrow ? 'center' : 'right'}; }
  .doc .t { font-size: ${narrow ? '13px' : '12px'}; letter-spacing: .18em; text-transform: uppercase; color: #D76E1B; font-weight: 700; }
  .doc .no { font: 600 ${narrow ? '15px' : '18px'}/1.3 ui-monospace, "SFMono-Regular", Menlo, monospace; }
  .doc .dt { color: #424867; font-size: 12px; }
  .copy { display: inline-block; margin-top: 1mm; padding: 1px 8px; border: 1px solid #1A1E43; font-size: 10.5px; letter-spacing: .15em; font-weight: 700; }
  .to { display: grid; grid-template-columns: ${narrow ? '1fr' : '1fr 1fr'}; gap: 4mm; margin: ${narrow ? '3mm 0' : '7mm 0'}; }
  .to h4, h3 { margin: 0 0 1mm; font-size: 10.5px; letter-spacing: .14em; text-transform: uppercase; color: #6E7491; font-weight: 600; }
  .to p { margin: 0; }
  .amount { display: flex; justify-content: space-between; align-items: baseline; border: 1.5px solid #1A1E43; background: #F4F5F7; padding: ${narrow ? '3mm' : '5mm 6mm'}; margin-top: ${narrow ? '2mm' : '4mm'}; }
  .amount span { color: #424867; font-weight: 600; text-transform: uppercase; font-size: 11px; letter-spacing: .1em; }
  .amount b { font-size: ${narrow ? '20px' : '28px'}; font-variant-numeric: tabular-nums; }
  .words { margin: 2mm 0 0; font-style: italic; color: #33372F; }
  .facts { margin: ${narrow ? '3mm' : '6mm'} 0 0; display: grid; gap: 1.5mm; }
  .facts div { display: flex; justify-content: space-between; gap: 4mm; border-bottom: 1px dotted #D5D6D6; padding-bottom: 1.5mm; }
  .facts dt { color: #424867; } .facts dd { margin: 0; text-align: right; }
  table.lines { width: 100%; border-collapse: collapse; margin-top: 3mm; }
  .lines th { text-align: left; font-size: 10.5px; letter-spacing: .12em; text-transform: uppercase; color: #6E7491; font-weight: 600; border-bottom: 1px solid #1A1E43; padding: 1.5mm 0; }
  .lines td { padding: 1.6mm 0; border-bottom: 1px solid #E4E6EC; vertical-align: top; }
  .lines .d { width: ${narrow ? '18mm' : '28mm'}; color: #424867; white-space: nowrap; padding-right: 3mm; }
  .lines .n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; padding-left: 3mm; }
  .lines tfoot td { border: 0; }
  .lines .sum td { font-weight: 700; border-top: 1px solid #1A1E43; padding-top: 2mm; }
  .lines .vat td { color: #424867; font-size: 12px; }
  h3 { margin-top: 5mm; }
  .total { display: flex; justify-content: space-between; align-items: baseline; margin-top: 4mm; padding: 3mm 0; border-top: 2px solid #1A1E43; font-size: ${narrow ? '14px' : '16px'}; }
  .total b { font-size: ${narrow ? '17px' : '22px'}; }
  footer { margin-top: ${narrow ? '4mm' : '10mm'}; padding-top: 4mm; border-top: 1px solid #D5D6D6; color: #424867; font-size: 11.5px; ${narrow ? 'text-align:center;' : 'display:flex; justify-content:space-between; align-items:center; gap:6mm;'} }
  footer p { margin: 0 0 1.2mm; }
  footer a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
  .qr-box { ${narrow ? 'margin: 3mm auto 0;' : 'flex-shrink: 0;'} text-align: center; }
  .qr-box a { text-decoration: none; color: inherit; display: inline-block; }
  .qr-box svg { border: 1.5px solid #1A1E43; border-radius: 6px; background: #fff; display: block; margin: 0 auto; }
  .qr-box span { display: block; font-size: 9.5px; font-weight: 600; color: #1A1E43; letter-spacing: .06em; text-transform: uppercase; margin-top: 3px; }
  .credit { margin-top: 2.5mm; font-size: 10px; color: #7C786E; }
  .check { font-family: ui-monospace, monospace; font-weight: 700; letter-spacing: .08em; color: #1A1E43; background: #EAECEF; padding: 1px 5px; border-radius: 3px; }
  .note { margin-top: 4mm; padding: 2.5mm 3.5mm; background: #EAECEF; border-left: 3px solid #1A1E43; font-size: 12px; }
  .void { position: absolute; inset: 0; display: grid; place-items: center; pointer-events: none; }
  .void span { transform: rotate(-24deg); font: 700 ${narrow ? '42px' : '110px'}/1 Georgia, serif; color: rgb(158 42 43 / .18); border: 6px solid rgb(158 42 43 / .18); padding: 0 6mm; letter-spacing: .1em; }
  .voidnote { color: #D76E1B; font-weight: 600; }
  .toolbar { position: sticky; top: 0; display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; padding: 10px; background: rgb(236 232 223 / .92); backdrop-filter: blur(6px); z-index: 10; border-bottom: 1px solid #D8D3C8; }
  .toolbar button, .toolbar a { font: 600 13px system-ui, sans-serif; padding: 8px 16px; border-radius: 999px; border: 1px solid #1A1E43; background: #1A1E43; color: #fff; cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; gap: 6px; }
  .toolbar a { background: transparent; color: #1A1E43; }
  .toolbar button:hover { background: #D76E1B; }
  .toolbar a:hover { background: #E2DED4; }
  html.embedded .toolbar { display: none; }
  html.embedded body { background: #fff; }
  html.embedded .sheet { margin: 0 auto; box-shadow: none; }
  @media print {
    body { background: #fff !important; }
    .sheet { margin: 0 !important; box-shadow: none !important; width: 100% !important; min-height: 0 !important; padding: ${narrow ? '0' : '2mm 0'} !important; }
    .toolbar { display: none !important; }
  }
  ${narrow ? THERMAL_CSS : ''}
</style></head>
<body>
  <script nonce="${d.nonce}">if (window.self !== window.top) document.documentElement.classList.add('embedded');</script>
  <div class="toolbar">
    <button type="button" id="print"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 14h12v8H6z"/></svg>Print / Save PDF</button>
    <a href="${esc(d.altPaperUrl)}">${narrow ? 'Switch to A4 Page' : 'Switch to 80 mm Thermal'}</a>
    ${qrTarget ? `<a href="${esc(qrTarget)}" target="_blank" rel="noopener">Verify Authenticity ↗</a>` : ''}
  </div>
  <main class="sheet">
    ${d.voided ? '<div class="void" aria-hidden="true"><span>VOID</span></div>' : ''}
    <header>
      <div class="brand">
        <div class="brand-head">
          <svg viewBox="214 65 168 160" class="brand-logo" fill="none" aria-hidden="true">
            <path d="M 291.980469 154.832031 C 317.710938 156.78125 334.457031 187.140625 334.457031 216.847656 L 348.960938 216.847656 C 348.960938 163.941406 303.910156 158.609375 297.710938 150.070312 L 286.855469 150.070312 C 287.464844 152.484375 289.21875 154.550781 291.980469 154.832031 " fill="#D76E1B" fill-rule="nonzero"/><path d="M 273.332031 75.683594 L 299.234375 75.683594 C 315.636719 75.683594 325.996094 86.527344 325.996094 109.511719 C 325.996094 132.496094 300.613281 139 290.773438 142.039062 C 289.527344 142.429688 288.585938 143.160156 287.910156 144.066406 L 299 144.066406 C 307.558594 136.039062 340.675781 133.546875 340.675781 104.089844 C 340.675781 78.71875 322.199219 73.300781 299.578125 73.300781 L 256.410156 73.300781 C 256.238281 73.515625 256.238281 73.515625 256.238281 73.949219 C 259 75.683594 259 81.757812 259 86.527344 L 259 144.066406 L 273.332031 144.066406 Z M 273.332031 75.683594 " fill="#D76E1B" fill-rule="nonzero"/><path d="M 259.003906 203.621094 C 259.003906 208.175781 259.003906 214.246094 256.242188 216.195312 L 256.414062 216.847656 L 275.921875 216.847656 L 276.097656 216.195312 C 273.332031 214.246094 273.332031 208.175781 273.332031 203.621094 L 273.332031 150.070312 L 259.003906 150.070312 Z M 259.003906 203.621094 " fill="#D76E1B" fill-rule="nonzero"/><path d="M 373.617188 209.238281 C 373.796875 209.417969 373.796875 209.773438 373.441406 209.773438 L 353.164062 209.773438 C 352.808594 209.773438 352.808594 209.417969 352.988281 209.238281 C 355.859375 207.621094 355.859375 202.597656 355.859375 198.832031 L 355.859375 148.234375 L 239.941406 148.234375 L 239.941406 198.832031 C 239.941406 202.597656 239.941406 207.621094 242.632812 209.238281 C 242.992188 209.417969 242.992188 209.773438 242.632812 209.773438 L 222.179688 209.773438 C 222 209.773438 221.820312 209.417969 222.179688 209.238281 C 225.050781 207.621094 225.050781 202.597656 225.050781 198.832031 L 225.050781 101.945312 C 225.050781 98 225.050781 92.976562 222.179688 91.539062 C 221.820312 91.359375 222 91 222.179688 91 L 242.632812 91 C 242.992188 91 242.992188 91.359375 242.632812 91.539062 C 239.941406 92.976562 239.941406 98 239.941406 101.945312 L 239.941406 145.902344 L 355.859375 145.902344 L 355.859375 101.945312 C 355.859375 98 355.859375 92.976562 352.988281 91.539062 C 352.808594 91.359375 352.808594 91 353.164062 91 L 373.441406 91 C 373.796875 91 373.796875 91.359375 373.617188 91.539062 C 370.75 92.976562 370.75 98 370.75 101.945312 L 370.75 198.832031 C 370.75 202.597656 370.75 207.621094 373.617188 209.238281 " fill="#D76E1B" fill-rule="nonzero"/>
          </svg>
          <b>${esc(x.hotel.name)}</b>
        </div>
        ${hotelLines.map((l) => `<span>${esc(l)}</span>`).join('')}
      </div>
      <div class="doc">
        <div class="t">${esc(x.title)}</div>
        <div class="no">${esc(d.number)}</div>
        <div class="dt">${esc(stamp(d.issuedAt))}</div>
        ${d.copy > 0 ? `<span class="copy">COPY ${d.copy + 1}</span>` : d.kind !== 'STATEMENT' ? '<span class="copy">ORIGINAL</span>' : ''}
      </div>
    </header>
    <section class="to">
      <div><h4>${recipientLabel}</h4><p><b>${esc(d.issuedTo.name)}</b></p>${d.issuedTo.phone ? `<p>${esc(d.issuedTo.phone)}</p>` : ''}${d.issuedTo.email ? `<p>${esc(d.issuedTo.email)}</p>` : ''}</div>
      ${contextSection}
    </section>
    ${body}
    ${x.note ? `<p class="note">${esc(x.note)}</p>` : ''}
    ${narrow && qrSvg ? `<div class="qr-box"><a href="${esc(qrTarget ?? '#')}" target="_blank" rel="noopener" title="Scan or click to verify">${qrSvg}<span>Scan to verify</span></a></div>` : ''}
    <footer>
      <div>
        ${d.voided ? `<p class="voidnote">Voided ${esc(stamp(d.voided.at))}: ${esc(d.voided.reason)}</p>` : ''}
        ${x.issuedBy ? `<p>Issued by <b>${esc(x.issuedBy)}</b></p>` : ''}
        ${x.footer ? `<p>${esc(x.footer)}</p>` : ''}
        ${d.checkCode ? `<p>Code: <span class="check">${esc(d.checkCode)}</span>${d.verifyUrl ? ` · <a href="${esc(qrTarget ?? `https://${d.verifyUrl}`)}" target="_blank" rel="noopener">${esc(d.verifyUrl)}</a>` : ''}</p>` : ''}
        ${d.kind === 'STATEMENT' ? '<p><b>Guest bill — please pay at the front desk. This is not a receipt: a numbered receipt is given for every payment.</b></p>' : ''}
        ${d.kind === 'QUOTATION' ? '<p><b>Official Pro-Forma Quotation — subject to terms &amp; validity stated above.</b></p>' : ''}
        <p class="credit">Technology by <a href="https://ecadelgroup.com" target="_blank" rel="noopener">ECADEL GROUP LIMITED</a></p>
      </div>
      ${!narrow && qrSvg ? `<div class="qr-box"><a href="${esc(qrTarget ?? '#')}" target="_blank" rel="noopener" title="Scan or click to verify">${qrSvg}<span>Scan to verify</span></a></div>` : ''}
    </footer>
    ${narrow ? TEAR_FEED_HTML : ''}
  </main>
  <script nonce="${d.nonce}">
    document.getElementById('print').addEventListener('click', function () { window.print(); });
    ${d.autoprint ? "window.addEventListener('load', function () { setTimeout(function () { window.print(); }, 250); });" : ''}
  </script>
</body></html>`;
}
