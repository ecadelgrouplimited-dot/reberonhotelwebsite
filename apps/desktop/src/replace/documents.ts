/**
 * Desktop replacement for apps/admin/lib/documents.ts — same exports.
 *
 * Hotel documents are HTML pages from the API with the letterhead. Here:
 * - Print opens the document in its own print window with the system print dialog;
 * - PDF is made from the same page and saved into Documents/Reberon/<area>/ (Open / Show in folder);
 * - Share has no desktop equivalent, so it saves the PDF instead.
 */
import { slipWidthCss } from '@/lib/slip-width';
import { toast } from 'sonner';
import { saveBlob } from '../bridge';
import { autoSavePrinted, folderOf, kindOf, pdfFromHtml, pdfName, printableHtml, titleOf } from '../filing';
import { native } from '../native';
import { printDocumentSlip, printPosSlip } from '../counter';

export type Paper = 'A4' | '80MM';

const strip = (url: string) => {
  const u = new URL(url, location.origin);
  u.searchParams.delete('autoprint');
  return u.pathname + u.search;
};

async function fetchDoc(url: string) {
  const res = await fetch(strip(url));
  const html = await res.text();
  if (!res.ok) {
    let detail = '';
    try {
      detail = JSON.parse(html).detail;
    } catch {
      /* not JSON */
    }
    throw new Error(detail || (res.status === 503 ? 'You’re offline, and this document hasn’t been opened on this computer yet.' : 'This document could not be opened'));
  }
  if (!/class="[^"]*\bsheet\b/.test(html)) throw new Error('This document could not be opened');
  return { html, title: titleOf(html) };
}

/**
 * Thermal first: POS tickets and bills, and receipts not asked for on A4, go straight to the
 * receipt printer set up on this computer — no dialog. Anything else (or no such printer, or
 * it failed) opens in a print window.
 */
async function thermal(url: string, fallback: () => void): Promise<boolean> {
  const u = new URL(url, location.origin);
  const pos = /^\/v1\/admin\/pos\/orders\/([^/]+)\/print$/.exec(u.pathname);
  if (pos) return (await printPosSlip(pos[1]!, u.searchParams.get('kind')?.toUpperCase() === 'BILL' ? 'BILL' : 'KOT', { fallback, ticket: u.searchParams.get('ticket') ?? undefined })) !== 'no-printer';
  const doc = /^\/v1\/admin\/documents\/([^/]+)\/print$/.exec(u.pathname);
  if (doc && u.searchParams.get('paper') !== 'A4') return (await printDocumentSlip(doc[1]!, fallback)) !== 'no-printer';
  return false;
}

/** Print a hotel document: the receipt printer, or its own window with the system print dialog. */
export async function printDoc(url: string) {
  if (await thermal(url, () => void printInWindow(url)).catch(() => false)) return;
  return printInWindow(url);
}

async function printInWindow(url: string) {
  const id = toast.loading('Preparing to print…');
  try {
    const { html, title } = await fetchDoc(url);
    // A narrow slip on a till whose paper width is pinned (POS → paper width).
    const pinned = slipWidthCss();
    const ready = pinned && /\.sheet\b[^{]*\{[^}]*width:\s*(?:44|72|74)mm/.test(html) ? html.replace(/<\/head>/i, `<style>${pinned}</style></head>`) : html;
    await native.openPrint(printableHtml(ready), title, true);
    toast.dismiss(id);
    // A PDF copy in the filing folder, when this kind is switched on.
    void autoSavePrinted(html, title, url);
  } catch (e) {
    toast.error((e as Error).message, { id });
  }
}

/** One click: the PDF, named after the document, in its kind's folder (Receipts/Receipt RCT-2026-00012.pdf). */
export async function downloadDoc(url: string, name: string) {
  const id = toast.loading('Making the PDF…');
  try {
    const { html, title } = await fetchDoc(url.includes('/documents/') && !url.includes('purpose=') ? `${url}${url.includes('?') ? '&' : '?'}purpose=pdf` : url);
    const kind = kindOf(title, url);
    const blob = await pdfFromHtml(html, title || name);
    toast.dismiss(id);
    await saveBlob(blob, pdfName(title || name, kind), folderOf(kind, title || name, url));
  } catch (e) {
    toast.error((e as Error).message || 'Could not make the PDF', { id });
  }
}

/** The desktop has no share sheet: screens hide Share, and fall back to saving. */
export const canShareFiles = () => false;

export async function shareDoc(url: string, name: string, _text?: string) {
  return downloadDoc(url, name);
}
