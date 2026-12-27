/**
 * A PDF of printable HTML (a House document, a report or a printed screen).
 *
 * Long reports are drawn a few pages at a time: a single picture of the whole document passes the
 * webview's size limit after some hundred rows and comes out blank. Pages break between rows, never
 * through one, and a table that runs on repeats its headings.
 */
import { native, b64ToBytes } from './native';
import { printableHtml } from './filing';
// The PNG: this SVG has no size of its own, and the PDF's drawing step crops it.
import logo from '../../admin/public/brand/logo-horizontal-light.png';

const MARGIN = 12;
/** Tallest picture drawn in one go, in canvas pixels (webviews stop between 16k and 32k). */
const MAX_BAND = 12_000;

/** Logos and photos written into the page, so the PDF's picture can include them. */
async function inlineImages(doc: Document) {
  const read = async (src: string): Promise<Blob | null> => {
    const u = new URL(src, doc.baseURI);
    const ok = (b: Blob) => (b.type.startsWith('image/') ? b : null);
    const server = new URL(globalThis.__RB_SERVER__).origin;
    // The letterhead's logo ships with the app, so it is there offline. Everything else comes from the server, through Rust.
    if (u.pathname === '/brand/logo-horizontal-light.svg') return ok(await (await fetch(logo)).blob());
    if (u.origin === server || u.origin === location.origin) {
      const r = await native.request({ method: 'GET', path: u.pathname + u.search, headers: [], body: null });
      if (r.status !== 200) return null;
      return ok(new Blob([b64ToBytes(r.body) as BlobPart], { type: r.headers.find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '' }));
    }
    return null;
  };
  await Promise.all(
    [...doc.images].map(async (img) => {
      const src = img.getAttribute('src');
      if (!src || src.startsWith('data:')) return;
      try {
        const blob = src.startsWith('blob:') ? await (await fetch(src)).blob() : await read(src);
        if (!blob) throw new Error('not an image');
        const data = await new Promise<string>((resolve, reject) => {
          const fr = new FileReader();
          fr.onload = () => resolve(String(fr.result));
          fr.onerror = reject;
          fr.readAsDataURL(blob);
        });
        img.setAttribute('src', data);
        await img.decode().catch(() => undefined);
      } catch {
        img.remove();
      }
    }),
  );
}

type PageCut = { from: number; to: number; head: HTMLElement | null };
/** Where each page starts and ends, in the document's own pixels. */
function cutPages(sheet: HTMLElement, pageH: number): PageCut[] {
  const top0 = sheet.getBoundingClientRect().top;
  const box = (el: Element) => {
    const r = el.getBoundingClientRect();
    return { top: r.top - top0, bottom: r.bottom - top0 };
  };
  const total = sheet.scrollHeight;
  const whole = [...sheet.querySelectorAll('tr, li, img, svg, h1, h2, h3, p, .rb-facts, .rb-end')].map((el) => ({ el, ...box(el) })).filter((b) => b.bottom - b.top > 0 && b.bottom - b.top < pageH * 0.6).sort((a, b) => a.top - b.top);
  const tables = [...sheet.querySelectorAll('table')].flatMap((t) => {
    const head = t.tHead;
    return head ? [{ head, ...box(t), h: head.getBoundingClientRect().height }] : [];
  });
  const forced = [...sheet.querySelectorAll('.rb-break')].map((el) => box(el).top);
  const pages: PageCut[] = [];
  let from = 0;
  while (from < total - 2 && pages.length < 400) {
    // A table still running from the page before: its headings again.
    const run = tables.find((t) => t.top + t.h < from - 1 && t.bottom > from + 2);
    const head = run && run.h < pageH / 4 ? run.head : null;
    const limit = from + pageH - (head ? run!.h : 0);
    let to = Math.min(limit, total);
    const must = forced.find((y) => y > from + 4 && y <= to);
    if (must !== undefined) to = must;
    else if (to < total) {
      for (let again = true; again; ) {
        again = false;
        for (const b of whole) {
          if (b.top >= to) break;
          if (b.bottom > to + 0.5 && b.top > from + 20) {
            to = b.top;
            again = true;
          }
        }
        // A group's heading belongs with its first row.
        const last = whole.filter((b) => Math.abs(b.bottom - to) < 1.5 && b.top > from + 20).find((b) => b.el.matches('tr.rb-group, h2, h3') || b.el.closest('thead'));
        if (last) {
          to = last.top;
          again = true;
        }
      }
    }
    pages.push({ from, to, head });
    from = to;
  }
  return pages;
}

export async function pdfFromHtml(html: string, title: string): Promise<Blob> {
  const landscape = /class="[^"]*\brb-landscape\b/.test(html) || /@page[^}]*\blandscape\b/.test(html);
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = `position:fixed;left:-12000px;top:0;width:${landscape ? 1240 : 900}px;height:1300px;border:0;opacity:0;pointer-events:none`;
  document.body.appendChild(frame);
  try {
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
    const [{ jsPDF }, { default: html2canvas }] = await Promise.all([import('jspdf'), import('html2canvas-pro')]);
    const sheet = doc.querySelector<HTMLElement>('.sheet, .rb-page') ?? doc.body;
    const width = sheet.getBoundingClientRect().width;
    const narrow = width < 420;
    const scale = narrow ? 3 : 2.2;
    const draw = (el: HTMLElement, y: number, height: number) => html2canvas(el, { scale, y, height, backgroundColor: '#ffffff', useCORS: true, logging: false });
    const jpeg = (c: HTMLCanvasElement) => {
      const url = c.toDataURL('image/jpeg', 0.9);
      if (url.length < 100) throw new Error('This document is too large to turn into a PDF. Export it to Excel instead.');
      return url;
    };
    let pdf: InstanceType<typeof jsPDF>;
    if (narrow) {
      const height = Math.min(sheet.scrollHeight, Math.floor(30_000 / scale));
      const canvas = await draw(sheet, 0, height);
      const w = 80;
      const h = Math.max(60, (canvas.height / canvas.width) * (w - 6) + 6);
      pdf = new jsPDF({ unit: 'mm', format: [w, h], compress: true });
      pdf.addImage(jpeg(canvas), 'JPEG', 3, 3, w - 6, h - 6);
    } else {
      pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: landscape ? 'landscape' : 'portrait', compress: true });
      const [pw, ph] = landscape ? [297, 210] : [210, 297];
      const w = pw - MARGIN * 2;
      const perMm = width / w;
      const pages = cutPages(sheet, Math.floor((ph - MARGIN * 2) * perMm));
      const heads = new Map<HTMLElement, HTMLCanvasElement>();
      for (let i = 0; i < pages.length; ) {
        // As many whole pages as fit in one picture.
        let n = i + 1;
        while (n < pages.length && (pages[n]!.to - pages[i]!.from) * scale <= MAX_BAND) n++;
        const start = pages[i]!.from;
        const band = await draw(sheet, start, pages[n - 1]!.to - start);
        for (; i < n; i++) {
          const page = pages[i]!;
          if (page.head && !heads.has(page.head)) heads.set(page.head, await draw(page.head, 0, page.head.getBoundingClientRect().height));
          const head = page.head ? heads.get(page.head)! : null;
          const part = document.createElement('canvas');
          part.width = band.width;
          const bodyH = Math.max(1, Math.round((page.to - page.from) * scale));
          part.height = bodyH + (head?.height ?? 0);
          const g = part.getContext('2d')!;
          g.fillStyle = '#ffffff';
          g.fillRect(0, 0, part.width, part.height);
          if (head) g.drawImage(head, Math.round((page.head!.getBoundingClientRect().left - sheet.getBoundingClientRect().left) * scale), 0);
          g.drawImage(band, 0, Math.round((page.from - start) * scale), band.width, bodyH, 0, head?.height ?? 0, band.width, bodyH);
          if (i > 0) pdf.addPage();
          pdf.addImage(jpeg(part), 'JPEG', MARGIN, MARGIN, w, part.height / scale / perMm);
          pdf.setFontSize(7.5);
          pdf.setTextColor(100, 116, 139);
          if (pages.length > 1) pdf.text(`Page ${i + 1} of ${pages.length}`, pw - MARGIN, ph - 6, { align: 'right' });
          part.width = 0; // give the memory back before the next page
        }
        band.width = 0;
      }
    }
    pdf.setProperties({ title, creator: 'The House · Reberon Hotel' });
    return pdf.output('blob');
  } finally {
    frame.remove();
  }
}
