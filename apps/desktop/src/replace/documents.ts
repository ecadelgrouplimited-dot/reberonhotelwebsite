/**
 * Desktop replacement for apps/admin/lib/documents.ts — same exports.
 *
 * Hotel documents are HTML pages from the API with the letterhead. Here:
 * - Print opens the document in its own print window with the system print dialog;
 * - PDF is made from the same page and saved into Documents/Reberon/<area>/ (Open / Show in folder);
 * - Share has no desktop equivalent, so it saves the PDF instead.
 */
import { toast } from 'sonner';
import { folderFor, printableHtml, saveBlob, titleOf } from '../bridge';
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

/** Logos and photos fetched through Rust (kept for offline) so the PDF canvas stays clean. */
async function inlineImages(doc: Document) {
  await Promise.all(
    [...doc.images].map(async (img) => {
      const src = img.getAttribute('src');
      if (!src || src.startsWith('data:') || src.startsWith('blob:')) return;
      try {
        const abs = new URL(src, doc.baseURI).href;
        const blob = await (await fetch(abs)).blob();
        const data = await new Promise<string>((resolve, reject) => {
          const fr = new FileReader();
          fr.onload = () => resolve(String(fr.result));
          fr.onerror = reject;
          fr.readAsDataURL(blob);
        });
        img.setAttribute('src', data);
      } catch {
        img.remove();
      }
    }),
  );
}

async function loadFrame(url: string): Promise<HTMLIFrameElement> {
  const { html } = await fetchDoc(url);
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;left:-12000px;top:0;width:900px;height:1300px;border:0;opacity:0;pointer-events:none';
  document.body.appendChild(frame);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The document took too long to load')), 30_000);
    frame.onload = () => {
      clearTimeout(timer);
      resolve();
    };
    frame.srcdoc = printableHtml(html);
  });
  const doc = frame.contentDocument!;
  doc.documentElement.classList.add('embedded');
  await inlineImages(doc);
  await Promise.race([doc.fonts?.ready, new Promise((r) => setTimeout(r, 1500))]);
  await new Promise((r) => setTimeout(r, 120));
  return frame;
}

/**
 * Thermal first: POS tickets and bills, and receipts not asked for on A4, go straight to the
 * receipt printer set up on this computer — no dialog. Anything else (or no such printer, or
 * it failed) opens in a print window.
 */
async function thermal(url: string, fallback: () => void): Promise<boolean> {
  const u = new URL(url, location.origin);
  const pos = /^\/v1\/admin\/pos\/orders\/([^/]+)\/print$/.exec(u.pathname);
  if (pos) return (await printPosSlip(pos[1]!, u.searchParams.get('kind')?.toUpperCase() === 'BILL' ? 'BILL' : 'KOT', { fallback })) !== 'no-printer';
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
    await native.openPrint(printableHtml(html), title, true);
    toast.dismiss(id);
  } catch (e) {
    toast.error((e as Error).message, { id });
  }
}

async function makePdf(url: string, title: string): Promise<Blob> {
  const frame = await loadFrame(url);
  try {
    const [{ jsPDF }, { default: html2canvas }] = await Promise.all([import('jspdf'), import('html2canvas-pro')]);
    const sheet = frame.contentDocument!.querySelector<HTMLElement>('.sheet')!;
    const narrow = sheet.getBoundingClientRect().width < 420;
    const canvas = await html2canvas(sheet, { scale: narrow ? 3 : 2.4, backgroundColor: '#ffffff', useCORS: true, logging: false });
    const img = (c: HTMLCanvasElement) => c.toDataURL('image/jpeg', 0.94);
    let pdf: InstanceType<typeof jsPDF>;
    if (narrow) {
      const w = 80;
      const h = Math.max(60, (canvas.height / canvas.width) * (w - 6) + 6);
      pdf = new jsPDF({ unit: 'mm', format: [w, h], compress: true });
      pdf.addImage(img(canvas), 'JPEG', 3, 3, w - 6, h - 6);
    } else {
      pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
      const margin = 12;
      const w = 210 - margin * 2;
      const pageH = 297 - margin * 2;
      const pxPerMm = canvas.width / w;
      const slicePx = Math.floor(pageH * pxPerMm);
      for (let y = 0, page = 0; y < canvas.height; y += slicePx, page++) {
        const part = document.createElement('canvas');
        part.width = canvas.width;
        part.height = Math.min(slicePx, canvas.height - y);
        part.getContext('2d')!.drawImage(canvas, 0, y, canvas.width, part.height, 0, 0, canvas.width, part.height);
        if (page > 0) pdf.addPage();
        pdf.addImage(img(part), 'JPEG', margin, margin, w, part.height / pxPerMm);
      }
    }
    pdf.setProperties({ title, creator: 'The House · Reberon Hotel' });
    return pdf.output('blob');
  } finally {
    frame.remove();
  }
}

const fileName = (name: string) => `${name.replace(/[^\w.-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'document'}.pdf`;

/** One click: the PDF is saved into Documents/Reberon/<area>/ (e.g. Receipts/RCT-2026-00012.pdf). */
export async function downloadDoc(url: string, name: string) {
  const id = toast.loading('Making the PDF…');
  try {
    const blob = await makePdf(url, name);
    toast.dismiss(id);
    await saveBlob(blob, fileName(name), folderFor(`${url} ${name}`));
  } catch (e) {
    toast.error((e as Error).message || 'Could not make the PDF', { id });
  }
}

/** The desktop has no share sheet: screens hide Share, and fall back to saving. */
export const canShareFiles = () => false;

export async function shareDoc(url: string, name: string, _text?: string) {
  return downloadDoc(url, name);
}
