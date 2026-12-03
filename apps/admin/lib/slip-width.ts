'use client';
/**
 * Thermal slip width on this till (ADR-064). "fit" lets the slip take the width the printer's
 * driver reports — right for most. Some drivers report 80 mm paper but print less, which cuts the
 * right side off: then pin the width the head really prints. Kept on this device.
 */
export type SlipWidth = 'fit' | '72' | '64' | '48';
const KEY = 'rb-slip-width';

export const SLIP_WIDTHS: { value: SlipWidth; label: string }[] = [
  { value: 'fit', label: 'Fit the printer (recommended)' },
  { value: '72', label: '80 mm paper · 72 mm print' },
  { value: '64', label: '80 mm paper · 64 mm print (narrow drivers)' },
  { value: '48', label: '58 mm paper · 48 mm print' },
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

/** CSS that pins a narrow slip's printed width, or '' when it fits the printer. */
export function slipWidthCss(): string {
  const w = getSlipWidth();
  if (w === 'fit') return '';
  return `@media print { .sheet { width: ${w}mm !important; max-width: ${w}mm !important; margin: 0 !important; } } .sheet { width: ${w}mm !important; }`;
}

/** Apply to a loaded document (the House's print frame). CSSOM is allowed under the document's CSP. */
export function applySlipWidth(doc: Document) {
  const css = slipWidthCss();
  const sheet = doc.querySelector('.sheet');
  if (!css || !sheet || sheet.getBoundingClientRect().width > 420) return; // A4 documents are left alone
  const target = doc.styleSheets[doc.styleSheets.length - 1] as CSSStyleSheet | undefined;
  if (!target) return;
  try {
    target.insertRule(`@media print { .sheet { width: ${getSlipWidth()}mm !important; max-width: ${getSlipWidth()}mm !important; margin: 0 !important; } }`, target.cssRules.length);
  } catch {
    /* a browser that refuses: the slip still fits the printer */
  }
}
