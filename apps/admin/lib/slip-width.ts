'use client';
/**
 * Thermal slip width on this till (ADR-064). "fit" lets the slip take the width the printer's
 * driver reports — right for most. Some drivers report 80 mm paper but print less, which cuts the
 * right side off: then pin the width the head really prints. Kept on this device.
 */
export type SlipWidth = 'fit' | '72' | '64' | '48';
const KEY = 'rb-slip-width';
const AUTO_PRINT_KEY = 'rb-pos-autoprint';

export function getAutoPrint(): boolean {
  try {
    return localStorage.getItem(AUTO_PRINT_KEY) === '1';
  } catch {
    return false;
  }
}

export function setAutoPrint(v: boolean) {
  try {
    if (v) localStorage.setItem(AUTO_PRINT_KEY, '1');
    else localStorage.removeItem(AUTO_PRINT_KEY);
  } catch {
    /* private window */
  }
}

export const SLIP_WIDTHS: { value: SlipWidth; label: string }[] = [
  { value: 'fit', label: '58 mm · POS58 (44 mm safe)' },
  { value: '48', label: '58 mm · full (48 mm)' },
  { value: '64', label: '80 mm · narrow (64 mm)' },
  { value: '72', label: '80 mm · full (72 mm)' },
];

export function getSlipWidth(): SlipWidth {
  try {
    const v = localStorage.getItem(KEY);
    return v === '72' || v === '64' || v === '48' ? v : 'fit';
  } catch {
    return 'fit';
  }
}

export function setSlipWidth(v: SlipWidth) {
  try {
    if (v === 'fit') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, v);
  } catch {
    /* private window */
  }
}

/** CSS that pins a narrow slip's printed width, or '' when using the 44 mm POS58 safe-zone default. */
export function slipWidthCss(): string {
  const w = getSlipWidth();
  if (w === 'fit') return '';
  return `@media print { html, body, .sheet { width: ${w}mm !important; max-width: ${w}mm !important; margin: 0 !important; } } .sheet { width: ${w}mm !important; max-width: ${w}mm !important; }`;
}

/** Apply width + exact dynamic roll height to a loaded thermal slip so long bills never clip. */
export function applySlipWidth(doc: Document) {
  const sheet = doc.querySelector<HTMLElement>('.sheet');
  if (!sheet || sheet.getBoundingClientRect().width > 420) return; // A4 documents are left alone
  const target = doc.styleSheets[doc.styleSheets.length - 1] as CSSStyleSheet | undefined;
  if (!target) return;
  const w = getSlipWidth();
  const contentMm = w === 'fit' ? 44 : Number(w);
  const paperMm = contentMm <= 48 ? 58 : 80;
  try {
    if (w !== 'fit') {
      target.insertRule(
        `@media print { html, body, .sheet { width: ${contentMm}mm !important; max-width: ${contentMm}mm !important; margin: 0 !important; } }`,
        target.cssRules.length,
      );
      sheet.style.width = `${contentMm}mm`;
      sheet.style.maxWidth = `${contentMm}mm`;
    }
    // Measure actual rendered height (96 CSS px = 25.4 mm) + 12 mm tear buffer, capped at POS58 max roll (3200 mm).
    const heightMm = Math.min(3200, Math.max(80, Math.ceil((sheet.scrollHeight * 25.4) / 96) + 12));
    target.insertRule(`@page { size: ${paperMm}mm ${heightMm}mm; margin: 0; }`, target.cssRules.length);
  } catch {
    /* a browser that refuses: the slip still fits the 44 mm safe-zone */
  }
}
