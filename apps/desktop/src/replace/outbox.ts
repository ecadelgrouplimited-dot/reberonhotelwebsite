/**
 * Desktop replacement for apps/admin/lib/offline/outbox.ts — same exports, backed by the Rust
 * outbox in the encrypted store instead of IndexedDB + a service worker.
 *
 * The House's api.ts still decides what to queue (a write that fails for lack of network) and
 * fixes its Idempotency-Key; this module hands it to Rust, which keeps it across restarts,
 * never stores the same change twice, and replays it oldest-first as the person who made it.
 */
import { listen } from '@tauri-apps/api/event';
import type { OutboxItem } from '@/lib/offline/idb';
import { labelFor } from '@/lib/offline/labels';
import { b64ToBytes, bytesToB64, native, type OutboxRow } from '../native';

export { QUEUED_MESSAGE, labelFor, queueable } from '@/lib/offline/labels';

type Msg = { type: string; [k: string]: unknown };
const listeners = new Set<(m: Msg) => void>();

export function onOutbox(fn: (msg: Msg) => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

function notify(msg: Msg) {
  for (const l of listeners) l(msg);
  window.dispatchEvent(new CustomEvent('rb:outbox', { detail: msg }));
}

const decoder = new TextDecoder();

function toItem(r: OutboxRow): OutboxItem {
  let body: unknown;
  let form: OutboxItem['form'];
  if (r.body && r.contentType?.includes('json')) {
    try {
      body = JSON.parse(decoder.decode(b64ToBytes(r.body)));
    } catch {
      body = undefined;
    }
  } else if (r.contentType?.includes('multipart')) {
    // An upload: shown in the sync centre, never merged into screens.
    form = [];
  }
  return {
    id: r.id,
    method: r.method,
    path: r.path,
    body,
    form,
    label: r.label,
    createdAt: Date.parse(r.createdAt),
    attempts: r.attempts,
    status: r.status,
    error: r.error ?? undefined,
    failedAt: r.failedAt ? Date.parse(r.failedAt) : undefined,
    userId: r.userId,
    userName: r.userName,
    route: r.route ?? undefined,
    conflict: r.conflict ?? false,
    overwrite: r.overwrite ?? false,
  };
}

/** In-memory copy of what is still waiting, so every read can show it applied. */
export let pendingSnapshot: OutboxItem[] = [];

export async function listOutbox() {
  const list = (await native.outboxList()).map(toItem);
  pendingSnapshot = list.filter((i) => i.status !== 'failed');
  return list;
}

if (typeof window !== 'undefined') {
  void listOutbox().catch(() => undefined);
  void listen<Msg>('rb-outbox', (e) => {
    void listOutbox()
      .catch(() => undefined)
      .finally(() => notify(e.payload));
  });
}

export async function enqueue(input: { id: string; method: OutboxItem['method']; path: string; body?: unknown }) {
  let contentType: string | null = null;
  let body: string | null = null;
  if (input.body instanceof FormData) {
    const req = new Request('http://x/', { method: 'POST', body: input.body });
    contentType = req.headers.get('content-type');
    body = bytesToB64(new Uint8Array(await req.arrayBuffer()));
  } else if (input.body !== undefined) {
    contentType = 'application/json';
    body = bytesToB64(new TextEncoder().encode(JSON.stringify(input.body)));
  }
  const row = await native.outboxAdd({
    id: input.id,
    method: input.method,
    path: input.path,
    contentType,
    body,
    label: labelFor(input.method, input.path),
    route: location.pathname,
  });
  const item = toItem(row);
  if (!pendingSnapshot.some((i) => i.id === item.id)) pendingSnapshot = [...pendingSnapshot, item];
  return item;
}

export async function retry(id: string) {
  await native.outboxRetry(id);
  await syncNow();
}

export async function discard(id: string) {
  await native.outboxDiscard(id);
}

/** Rust syncs by itself (every 20 s, and the moment the connection is back). */
export async function requestSync() {
  await native.syncNow().catch(() => undefined);
}

let running: Promise<void> | null = null;
export async function syncNow() {
  running ??= native
    .syncNow()
    .then(() => undefined)
    .catch(() => undefined)
    .finally(() => (running = null));
  return running;
}
