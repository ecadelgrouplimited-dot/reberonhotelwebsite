/**
 * Boot. Print windows render their document. The main window installs the bridge FIRST (the
 * House's code reads the server and patches nothing itself), then loads the House.
 */
import './desktop.css';
import { FONT_CLASSES } from '@/lib/fonts';
import { TYPO_CACHE } from '@/lib/typography-boot';

const params = new URLSearchParams(location.search);
const printId = params.get('print');
const isDisplay = params.get('display') === '1';
const embedded = window.self !== window.top;

// What the House's root layout does before paint: theme and last-known typography.
const root = document.documentElement;
root.classList.add('rb-desktop', ...FONT_CLASSES.split(' '));
if (embedded) root.classList.add('rb-frame');
try {
  root.setAttribute('data-theme', localStorage.getItem('rb-admin-theme') === 'dark' ? 'dark' : 'light');
  const v = JSON.parse(localStorage.getItem(TYPO_CACHE) ?? 'null') as Record<string, string> | null;
  if (v) for (const k in v) root.style.setProperty(k, v[k]!);
} catch {
  root.setAttribute('data-theme', 'light');
}

async function boot() {
  if (isDisplay) {
    const { mountDisplay } = await import('./display/Display');
    return mountDisplay();
  }
  if (printId) {
    const { mountPrint } = await import('./print/PrintWindow');
    return mountPrint(printId);
  }
  const { installBridge } = await import('./bridge');
  let info;
  try {
    info = await installBridge();
  } catch (e) {
    document.getElementById('root')!.innerHTML = `<div style="padding:48px;font:15px system-ui">Open The House from its app window. (${String(e).replace(/</g, '&lt;')})</div>`;
    return;
  }
  const { mount } = await import('./App');
  mount(info, embedded);
}

void boot();
