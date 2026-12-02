/**
 * A print window: shows one document (folio, invoice, receipt, quotation, end of day, tag…) as
 * the window's own page — so every page of it prints, not a scrolled box — with a small bar on
 * top that never prints. Rust opens the system print dialog for the window (macOS's webview
 * has no window.print()).
 */
import { getCurrentWindow } from '@tauri-apps/api/window';
import { native } from '../native';

const BAR_CSS = `
  #rb-print-bar { position: sticky; top: 0; z-index: 2147483000; display: flex; gap: 8px; align-items: center; padding: 8px 12px; background: #1A1E43; color: #fff; font: 13px system-ui, sans-serif; }
  #rb-print-bar strong { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  #rb-print-bar button { border: 1px solid rgba(255,255,255,.3); background: transparent; color: #fff; border-radius: 6px; padding: 5px 12px; font: inherit; cursor: pointer; }
  #rb-print-bar button.primary { background: #D76E1B; border-color: #D76E1B; }
  @media print { #rb-print-bar { display: none !important; } }
`;

export async function mountPrint(id: string) {
  const job = await native.printJob(id).catch(() => null);
  const win = getCurrentWindow();
  void win.onCloseRequested(() => void native.printDone(id));
  if (!job) {
    document.body.innerHTML = '<p style="padding:40px;font:14px system-ui">This document is no longer available. Print it again from The House.</p>';
    return;
  }
  document.open();
  document.write(job.html);
  document.close();
  document.documentElement.classList.add('embedded');
  document.title = job.title;

  const style = document.createElement('style');
  style.textContent = BAR_CSS;
  document.head.appendChild(style);
  const bar = document.createElement('div');
  bar.id = 'rb-print-bar';
  const title = document.createElement('strong');
  title.textContent = job.title;
  const printBtn = document.createElement('button');
  printBtn.className = 'primary';
  printBtn.textContent = 'Print…';
  const closeBtn = document.createElement('button');
  closeBtn.textContent = 'Close';
  bar.append(title, printBtn, closeBtn);
  document.body.prepend(bar);

  const print = () => void native.printWindow().catch((e) => alert(String(e)));
  printBtn.addEventListener('click', print);
  closeBtn.addEventListener('click', () => void win.close());
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      print();
    }
    if (e.key === 'Escape') void win.close();
  });
  if (job.auto_print) {
    await Promise.race([document.fonts?.ready, new Promise((r) => setTimeout(r, 1500))]);
    setTimeout(print, 300);
  }
}
