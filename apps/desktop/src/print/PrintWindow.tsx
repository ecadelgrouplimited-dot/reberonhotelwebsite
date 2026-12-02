/**
 * A print window: one document (folio, invoice, receipt, report…) with a small bar — Print,
 * Save PDF, Close. The document sits in a frame sized to its full length, so every page prints;
 * the bar never prints. The window's own page is never replaced, so Close (and the window's ×)
 * always work; Rust prints the window (macOS's webview has no window.print()).
 */
import { native } from '../native';

const CSS = `
  html, body { margin: 0; padding: 0 !important; background: #e9eaee; }
  #bar { position: sticky; top: 0; z-index: 10; display: flex; gap: 8px; align-items: center; padding: 8px 12px; background: #1A1E43; color: #fff; font: 13px system-ui, "Segoe UI", sans-serif; }
  #bar strong { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  #bar button { height: 30px; border: 1px solid rgba(255,255,255,.3); background: transparent; color: #fff; border-radius: 6px; padding: 0 12px; font: inherit; cursor: pointer; }
  #bar button:hover { background: rgba(255,255,255,.12); }
  #bar button.primary { background: #D76E1B; border-color: #D76E1B; }
  #doc { display: block; width: 100%; border: 0; background: #fff; }
  @media print {
    #bar { display: none !important; }
    html, body { background: #fff; }
  }
`;

export async function mountPrint(id: string) {
  const job = await native.printJob(id).catch(() => null);
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  document.body.innerHTML = '';
  const close = () => void native.printClose(id).catch(() => window.close());

  const bar = document.createElement('div');
  bar.id = 'bar';
  const title = document.createElement('strong');
  title.textContent = job?.title ?? 'Document';
  const mk = (label: string, primary = false) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (primary) b.className = 'primary';
    return b;
  };
  const printBtn = mk('Print…', true);
  const closeBtn = mk('Close');
  bar.append(title, printBtn, closeBtn);
  document.body.append(bar);
  closeBtn.addEventListener('click', close);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      print();
    }
  });
  if (!job) {
    printBtn.remove();
    const p = document.createElement('p');
    p.style.cssText = 'padding:40px;font:14px system-ui';
    p.textContent = 'This document is no longer available. Print it again from The House.';
    document.body.append(p);
    return;
  }
  document.title = job.title;

  const frame = document.createElement('iframe');
  frame.id = 'doc';
  frame.title = job.title;
  frame.srcdoc = job.html;
  document.body.append(frame);
  // The frame is as tall as the document: one page that scrolls and prints whole.
  const fit = () => {
    const d = frame.contentDocument;
    if (d?.documentElement) frame.style.height = `${Math.max(d.documentElement.scrollHeight, d.body?.scrollHeight ?? 0) + 4}px`;
  };
  let printing = false;
  function print() {
    if (printing) return;
    printing = true;
    fit();
    void native
      .printWindow()
      .catch((e) => alert(String(e)))
      .finally(() => (printing = false));
  }
  printBtn.addEventListener('click', print);
  frame.addEventListener('load', async () => {
    const d = frame.contentDocument;
    d?.documentElement.classList.add('embedded');
    fit();
    // Esc and Ctrl+P work with the focus inside the document too.
    d?.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        print();
      }
    });
    await Promise.race([d?.fonts?.ready, new Promise((r) => setTimeout(r, 1500))]);
    fit();
    new ResizeObserver(fit).observe(d!.documentElement);
    if (job.auto_print) setTimeout(print, 300);
  });
}
