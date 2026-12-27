/** Typed wrappers around the Rust commands (src-tauri/src/lib.rs). */
import { invoke } from '@tauri-apps/api/core';

export const isTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export interface DesktopInfo {
  version: string;
  platform: string;
  server: string;
  deviceId: string;
  deviceName: string;
  kiosk: boolean;
  filing: boolean;
  online: boolean;
  userId: string | null;
  userName: string | null;
  locked: boolean;
  waiting: number;
  failed: number;
  lastSyncAt: string | null;
  warmedAt: string | null;
  cache: { entries: number; bytes: number; newest: string | null };
  dataFolder: string;
  displayAuto: boolean;
  displayMonitor: string | null;
  offlineSince: string | null;
  /** Settings the hotel manages on this computer (ADR-063): name, kiosk, autostart, till, printers, pole, display */
  managed: Record<string, unknown> | null;
}

export interface OutboxRow {
  id: string;
  userId: string;
  userName: string | null;
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  contentType: string | null;
  body: string | null;
  label: string;
  route: string | null;
  createdAt: string;
  attempts: number;
  status: 'pending' | 'syncing' | 'failed';
  error: string | null;
  failedAt: string | null;
  conflict?: boolean;
  overwrite?: boolean;
}

export interface ApiResp {
  status: number;
  headers: [string, string][];
  body: string;
}

export type PrinterTarget = { kind: 'network'; host: string; port: number } | { kind: 'device'; path: string } | { kind: 'cups'; queue: string };

export interface PrinterCfg {
  id: string;
  name: string;
  target: PrinterTarget;
  paper: 'mm58' | 'mm80';
  receipts: boolean;
  tickets: boolean;
  stations: string[];
  drawer: boolean;
  logo: boolean;
  ticketCopies: number;
}

export interface PrintSettings {
  printers: PrinterCfg[];
  autoTickets: boolean;
  receiptOnSettle: boolean;
  drawerOnCash: boolean;
}

export interface PoleSettings {
  enabled: boolean;
  port: string;
  baud: number;
  kind: 'led8' | 'vfd';
}

export const native = {
  info: () => invoke<DesktopInfo>('desktop_info'),
  request: (req: { method: string; path: string; headers: [string, string][]; body: string | null }) => invoke<ApiResp>('api_request', { req }),
  outboxAdd: (item: { id: string; method: string; path: string; contentType: string | null; body: string | null; label: string; route: string | null }) => invoke<OutboxRow>('outbox_add', { item }),
  outboxList: () => invoke<OutboxRow[]>('outbox_list'),
  outboxRetry: (id?: string) => invoke<void>('outbox_retry', { id: id ?? null }),
  outboxDiscard: (id: string) => invoke<void>('outbox_discard', { id }),
  syncNow: () => invoke<{ done: number; failed: number; left: number }>('sync_now'),
  cacheClear: (everyone = false) => invoke<void>('cache_clear', { everyone }),
  setServer: (server: string) => invoke<string>('set_server', { server }),
  setDevice: (o: { name?: string; kiosk?: boolean; filing?: boolean }) => invoke<void>('set_device', { name: o.name ?? null, kiosk: o.kiosk ?? null, filing: o.filing ?? null }),
  /** `ask`: the system's Save window. 'CANCELLED' when it was closed without saving. */
  saveFile: (folder: string, name: string, data: string, autoFile?: boolean, ask = false) => invoke<string>('save_file', { folder, name, data, autoFile: autoFile ?? null, ask }),
  copySaved: (path: string) => invoke<string>('copy_saved', { path }),
  recentFiles: () => invoke<{ path: string; at: string; there: boolean }[]>('recent_files'),
  openSaved: (path: string, reveal = false) => invoke<void>('open_saved', { path, reveal }),
  documentsFolder: () => invoke<string>('documents_folder'),
  openPrint: (html: string, title: string, autoPrint = true) => invoke<string>('open_print', { html, title, autoPrint }),
  printJob: (id: string) => invoke<{ html: string; title: string; auto_print: boolean } | null>('print_job', { id }),
  printDone: (id: string) => invoke<void>('print_done', { id }),
  printWindow: () => invoke<void>('print_window'),
  filingGet: () => invoke<{ on: boolean; folder: string; custom: boolean; byMonth: boolean; kinds: string[] }>('filing_get'),
  filingSet: (o: { on: boolean; folder: string | null; byMonth: boolean; kinds: string[] }) => invoke<void>('filing_set', o),
  printClose: (id: string) => invoke<void>('print_close', { id }),
  printersGet: () => invoke<{ settings: PrintSettings; systemPrinters: string[]; devices: string[] }>('printers_get'),
  printersSave: (settings: PrintSettings) => invoke<void>('printers_save', { settings }),
  printSlip: (slip: unknown, kick = false, orderId?: string) => invoke<{ printer: string; drawer: boolean }>('print_slip', { slip, kick, orderId: orderId ?? null }),
  printTest: (printer: PrinterCfg, drawer = false) => invoke<void>('print_test', { printer, drawer }),
  drawerNoSale: (note: string, secret: string) => invoke<{ printer: string; confirmedWith: string }>('drawer_no_sale', { note, secret }),
  displayMonitors: () => invoke<{ name: string; width: number; height: number; main: boolean }[]>('display_monitors'),
  displayOpen: (monitor: string | null, remember = true) => invoke<void>('display_open', { monitor, remember }),
  displayClose: () => invoke<void>('display_close'),
  displayAuto: (on: boolean) => invoke<void>('display_auto', { on }),
  backupsList: () => invoke<{ name: string; bytes: number; madeAt: string }[]>('backups_list'),
  backupNow: () => invoke<string>('backup_now'),
  backupRestore: (name: string) => invoke<void>('backup_restore', { name }),
  backupExport: (name: string) => invoke<string>('backup_export', { name }),
  poleGet: () => invoke<{ settings: PoleSettings; ports: string[] }>('pole_get'),
  poleSave: (settings: PoleSettings) => invoke<void>('pole_save', { settings }),
  poleTest: (settings: PoleSettings) => invoke<void>('pole_test', { settings }),
  poleShow: (show: { what: 'idle' | 'total' | 'collect' | 'change' | 'price'; amount: string; currency: string }) => invoke<void>('pole_show', { show }),
  drawerSale: (orderId?: string) => invoke<{ printer: string; drawer: boolean }>('drawer_sale', { orderId: orderId ?? null }),
};

export function bytesToB64(bytes: Uint8Array): string {
  let s = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(s);
}

export function b64ToBytes(b64: string): Uint8Array {
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
