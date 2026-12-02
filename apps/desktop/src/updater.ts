/**
 * Updates for every installed copy (most are the hotel's Windows PCs).
 *
 * Checked 15 s after start, every hour, and whenever the connection comes back; downloaded and
 * verified against The House's own update key in the background. Then:
 * - the House's "update ready" bar offers Restart to update (installNow);
 * - when nobody is working — no one signed in, or the screen locked — and no change is waiting
 *   to sync, it installs by itself (Windows: a short progress window, then The House reopens).
 * Changes made offline are safe either way: they're in the encrypted store and sync after.
 */
import { listen } from '@tauri-apps/api/event';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { native } from './native';

const HOUR = 3600_000;
let ready: Update | null = null;
let checking = false;
let installing = false;
const subs = new Set<(u: Update | null) => void>();

export const updateReady = () => ready;
export function onUpdateReady(fn: (u: Update | null) => void) {
  subs.add(fn);
  fn(ready);
  return () => void subs.delete(fn);
}

/** Looks for an update now; downloads it if there is one. Returns its version, or null. */
export async function checkNow(): Promise<string | null> {
  if (ready) return ready.version;
  if (checking) return null;
  checking = true;
  try {
    const u = await check();
    if (!u) return null;
    await u.download();
    ready = u;
    subs.forEach((f) => f(u));
    return u.version;
  } finally {
    checking = false;
  }
}

export async function installNow() {
  if (!ready || installing) return;
  installing = true;
  try {
    await ready.install();
    await relaunch();
  } finally {
    installing = false;
  }
}

async function installIfIdle() {
  if (!ready) return;
  const info = await native.info().catch(() => null);
  if (!info || info.waiting > 0) return;
  if (!info.userId || info.locked) await installNow().catch((e) => console.warn('update', e));
}

export function installUpdater() {
  const quiet = () => void checkNow().catch(() => undefined);
  setTimeout(quiet, 15_000);
  setInterval(quiet, HOUR);
  void listen<{ online: boolean }>('rb-net', (e) => e.payload.online && quiet());
  setInterval(() => void installIfIdle(), 60_000);
}
