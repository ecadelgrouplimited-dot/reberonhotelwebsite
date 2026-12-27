/**
 * Where files go, and what they're called — one place for every save in the desktop.
 *
 * - Downloads and exports: the filing folder › the screen they came from ("Reservations", …).
 * - Printed documents: a PDF copy, named after the document ("Receipt RCT-2026-00148.pdf"),
 *   in a folder for its kind (Receipts, Invoices, Quotations, Folios & statements, POS bills,
 *   Reports…), when that kind is switched on in This computer → Saving files.
 * The folder and monthly sub-folders are decided in Rust (save_file).
 */
import { toast } from 'sonner';
import { NAV } from '@/components/shell/nav';
import { bytesToB64, native } from './native';
import { pdfFromHtml } from './pdf';
import { showSaved } from './saved';

export { pdfFromHtml } from './pdf';

declare global {
  // eslint-disable-next-line no-var
  var __RB_SERVER__: string;
}

/* ───────── names and folders ───────── */

const ILLEGAL = /[<>:"/\\|?*\u0000-\u001f]+/g;
export const cleanName = (s: string) => s.replace(ILLEGAL, '-').replace(/\s+/g, ' ').replace(/^[\s.-]+|[\s.-]+$/g, '').slice(0, 120) || 'document';

/** The House screen we're on, by its name in the sidebar ("Reservations", "Reports"…). */
export function screenName(pathname = location.pathname) {
  const items = NAV.flatMap((g) => g.items);
  const hit = items
    .filter((i) => {
      const href = i.href.split('?')[0]!;
      return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
    })
    .sort((a, b) => b.href.length - a.href.length)[0];
  if (hit) return cleanName(hit.label);
  const seg = pathname.split('/').filter(Boolean)[0];
  return seg ? cleanName(seg.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase())) : 'Home';
}

export type Kind = 'receipts' | 'invoices' | 'quotations' | 'folios' | 'pos' | 'reports' | 'other';
export const KINDS: { key: Kind; folder: string; label: string }[] = [
  { key: 'receipts', folder: 'Receipts', label: 'Receipts and refunds' },
  { key: 'invoices', folder: 'Invoices', label: 'Invoices' },
  { key: 'quotations', folder: 'Quotations', label: 'Quotations' },
  { key: 'folios', folder: 'Folios & statements', label: 'Folios and statements' },
  { key: 'pos', folder: 'POS bills', label: 'POS bills' },
  { key: 'reports', folder: 'Reports', label: 'Reports and printed screens' },
  { key: 'other', folder: '', label: 'Everything else (end of day, requisitions, tags…)' },
];

const OTHER: [RegExp, string][] = [
  [/day-close|end of day/, 'End of day'],
  [/requisition/, 'Requisitions'],
  [/lost-found|lost & found/, 'Lost & found'],
  [/payroll|payslip/, 'Payroll'],
  [/events|registrations/, 'Events'],
  [/careers|applications/, 'Careers'],
];

/** The folder for a printed document of this kind ("Everything else" by what it is, or the screen). */
export function folderOf(kind: Kind, title: string, url = '') {
  const k = KINDS.find((x) => x.key === kind)!;
  if (k.folder) return k.folder;
  const t = `${title} ${url}`.toLowerCase();
  return OTHER.find(([re]) => re.test(t))?.[1] ?? screenName();
}

/** What a printed document is, from its title and where it came from. */
export function kindOf(title: string, url = ''): Kind {
  const t = `${title} ${url}`.toLowerCase();
  if (/\/pos\/orders\//.test(t)) return 'pos';
  if (/receipt|refund|\brct-|\bref-/.test(t)) return 'receipts';
  if (/invoice|\binv-/.test(t)) return 'invoices';
  if (/quotation|\bquo-|\bqt-/.test(t)) return 'quotations';
  if (/statement|folio/.test(t)) return 'folios';
  if (!url || !url.includes('/v1/')) return 'reports';
  return 'other';
}

const stamp = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}`;
};

/** "Receipt RCT-2026-00148.pdf"; a report or screen gets the date: "Occupancy 2026-12-02 14.05.pdf". */
export function pdfName(title: string, kind: Kind) {
  const base = cleanName(title.replace(/\s*[·|]\s*The House.*$/i, ''));
  // An export already carries its dates ("…-2026-12-01-to-2026-12-27"); a second one only makes it harder to read.
  const dated = /\d{4}-\d{2}-\d{2}$/.test(base);
  return `${!dated && (kind === 'reports' || !/\d/.test(base)) ? `${base} ${stamp()}` : base}.pdf`;
}

/* ───────── documents as HTML, PDFs ───────── */

/** Printable HTML from the API, ready for srcdoc / a print window: absolute assets, no scripts. */
export function printableHtml(html: string) {
  const base = `<base href="${globalThis.__RB_SERVER__}/">`;
  const clean = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  return /<head[^>]*>/i.test(clean) ? clean.replace(/<head([^>]*)>/i, `<head$1>${base}`) : base + clean;
}

/** A document's <title>, entities decoded ("Lost &amp; found" → "Lost & found"). */
export function titleOf(html: string, fallback = 'Document') {
  const raw = /<title>([^<]*)<\/title>/i.exec(html)?.[1]?.trim();
  if (!raw) return fallback;
  return new DOMParser().parseFromString(`<p>${raw}</p>`, 'text/html').body.textContent || fallback;
}

/* ───────── saving ───────── */

/** Saves into the filing folder without asking (auto-filing), and says where. */
async function saveQuietly(blob: Blob, name: string, folder: string) {
  const data = bytesToB64(new Uint8Array(await blob.arrayBuffer()));
  const path = await native.saveFile(folder, name, data, true);
  showSaved(path, { title: 'PDF copy kept', brief: true });
  return path;
}

let filingCache: { on: boolean; kinds: string[]; at: number } | null = null;
export const forgetFiling = () => void (filingCache = null);
async function filing() {
  if (!filingCache || Date.now() - filingCache.at > 60_000) {
    const f = await native.filingGet();
    filingCache = { on: f.kinds.length > 0, kinds: f.kinds, at: Date.now() };
  }
  return filingCache;
}

/** After printing: a PDF copy in the filing folder, when that kind is switched on. Never blocks printing. */
export async function autoSavePrinted(html: string, title: string, url = '') {
  try {
    const f = await filing();
    const kind = kindOf(title, url);
    if (!f.on || !f.kinds.includes(kind)) return;
    const pdf = await pdfFromHtml(html, title);
    await saveQuietly(pdf, pdfName(title, kind), folderOf(kind, title, url));
  } catch (e) {
    // Printing worked; say so when the copy didn't, or a missing file is only noticed weeks later.
    toast.error('The PDF copy wasn’t saved', { description: String((e as Error)?.message ?? e), duration: 12_000 });
  }
}
