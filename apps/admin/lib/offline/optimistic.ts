'use client';
import { skuFromName, unitCodeFrom } from '@reberon/contracts';
import type { OutboxItem } from './idb';

/**
 * Offline changes show up on screen straight away.
 *
 * For a queued `PATCH …/<id>[/status]` every object anywhere in the cached data
 * with that id gets the new values (only fields it already has, only plain values).
 * For a queued `DELETE …/<id>` that object disappears from lists. The same patch
 * is re-applied to every saved copy the service worker serves until it syncs, so
 * a reload offline still shows the change.
 */
const ID = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-z]{20,})$/i;
const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const isValue = (v: unknown) => v === null || ['string', 'number', 'boolean'].includes(typeof v);

type Op = { kind: 'merge'; id: string; fields: Record<string, unknown> } | { kind: 'remove'; id: string };

export function opFor(item: Pick<OutboxItem, 'method' | 'path' | 'body' | 'form'>): Op | null {
  const parts = item.path.split('?')[0]!.split('/').filter(Boolean);
  const idIdx = parts.findLastIndex((p) => ID.test(p));
  if (idIdx < 0) return null;
  const id = parts[idIdx]!;
  const tail = parts.slice(idIdx + 1);
  if (item.method === 'DELETE' && tail.length === 0) return { kind: 'remove', id };
  // Actions whose result is a known status change.
  if (item.method === 'POST' && tail.length === 1) {
    const b = isPlain(item.body) ? item.body : {};
    const ACTIONS: Record<string, Record<string, unknown>> = {
      'check-in': { status: 'IN_HOUSE' },
      'check-out': { status: 'CHECKED_OUT' },
      'no-show': { status: 'NO_SHOW' },
      cancel: { status: 'CANCELLED' },
      confirm: { status: 'CONFIRMED', holdExpiresAt: null },
      settle: { status: 'COMPLETED', ...(typeof b.paymentMethod === 'string' ? { paymentMethod: b.paymentMethod } : {}) },
    };
    const f = ACTIONS[tail[0]!];
    if (f) return { kind: 'merge', id, fields: f };
  }
  if ((item.method === 'PATCH' || item.method === 'PUT') && (tail.length === 0 || (tail.length === 1 && tail[0] === 'status')) && isPlain(item.body)) {
    const fields = Object.fromEntries(Object.entries(item.body).filter(([, v]) => isValue(v)));
    return Object.keys(fields).length ? { kind: 'merge', id, fields } : null;
  }
  return null;
}

function walk(v: unknown, op: Op): unknown {
  if (Array.isArray(v)) {
    let changed = false;
    const out: unknown[] = [];
    for (const x of v) {
      if (op.kind === 'remove' && isPlain(x) && x.id === op.id) {
        changed = true;
        continue;
      }
      const y = walk(x, op);
      if (y !== x) changed = true;
      out.push(y);
    }
    return changed ? out : v;
  }
  if (!isPlain(v)) return v;
  let next: Record<string, unknown> | null = null;
  if (op.kind === 'merge' && (v.id === op.id || v.roomId === op.id)) {
    for (const [k, val] of Object.entries(op.fields)) {
      // Only fields the object already has; `roomId` matches touch room fields (hkStatus) only.
      if (k in v && v[k] !== val && (v.id === op.id || k === 'hkStatus')) {
        next ??= { ...v };
        next[k] = val;
      }
    }
    if (next) next.__offline = true;
  }
  for (const [k, child] of Object.entries(v)) {
    if (child && typeof child === 'object') {
      const c = walk(child, op);
      if (c !== child) {
        next ??= { ...v };
        next[k] = c;
      }
    }
  }
  return next ?? v;
}

/**
 * Things made offline appear in the lists they belong to straight away.
 *
 * `CLIENT_ID_CREATES` are the creates the server lets the device number itself (the body carries an
 * `id`, which api.ts sets to the write's Idempotency-Key). That same id is what later offline edits
 * of the new row point at, so they sync in order without a 404.
 */
export const CLIENT_ID_CREATES = ['/inventory/items', '/inventory/units', '/inventory/locations', '/inventory/categories'];

type Create = { post: string; get: RegExp; list: (d: unknown) => unknown[] | null; set: (d: unknown, rows: unknown[]) => unknown; build: (id: string, b: Record<string, unknown>, rows: Record<string, unknown>[]) => Record<string, unknown> | null };
const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);
const num = (v: unknown, d = 0) => (typeof v === 'number' ? v : d);
const nowIso = () => new Date().toISOString();

const CREATES: Create[] = [
  {
    post: '/inventory/items',
    get: /^\/inventory$/,
    list: (d) => (isPlain(d) && Array.isArray(d.items) ? d.items : null),
    set: (d, rows) => ({ ...(d as object), items: rows }),
    build: (id, b, rows) => {
      const name = str(b.name).trim();
      if (!name) return null;
      // The code the server will make from the name; a taken one gets -2, -3… as there.
      let sku = str(b.sku).trim().toUpperCase();
      if (!sku) {
        const base = skuFromName(name) || 'ITEM';
        sku = base;
        const taken = new Set(rows.map((r) => str(r.sku)));
        for (let n = 2; taken.has(sku); n++) sku = `${base.slice(0, 36)}-${n}`;
      }
      const cost = str(b.unitCostMinor, '0');
      const onHand = num(b.onHand);
      const par = num(b.parLevel, 10);
      return {
        id, sku, name, category: str(b.category), department: str(b.department), unit: str(b.unit, 'PIECE'),
        onHand, inUseOrLaundry: 0, parLevel: par, unitCostMinor: cost, avgCostMinor: cost, currency: 'UGX',
        lastPurchaseMinor: null, lastPurchasedAt: null,
        packUnit: str(b.packUnit) || null, packSize: typeof b.packSize === 'number' ? b.packSize : null,
        supplierId: str(b.supplierId) || null, supplierName: null, location: str(b.location) || null,
        condition: 'GOOD', isLowStock: str(b.category) !== 'FIXED_ASSET' && onHand <= par, updatedAt: nowIso(), barcodes: [],
      };
    },
  },
  {
    post: '/inventory/units',
    get: /^\/inventory\/units$/,
    list: (d) => (Array.isArray(d) ? d : null),
    set: (_d, rows) => rows,
    build: (id, b, rows) => {
      const name = str(b.name).trim();
      const code = unitCodeFrom(str(b.code) || name);
      if (!code || rows.some((r) => r.code === code)) return null;
      return { id, code, name, isActive: true, sortOrder: num(b.sortOrder, 100), isSeed: false, itemCount: 0 };
    },
  },
  {
    post: '/inventory/locations',
    get: /^\/inventory\/locations$/,
    list: (d) => (Array.isArray(d) ? d : null),
    set: (_d, rows) => rows,
    build: (id, b, rows) => {
      const name = str(b.name).trim();
      if (!name || rows.some((r) => str(r.name).toLowerCase() === name.toLowerCase())) return null;
      return { id, name, notes: str(b.notes) || null, departmentCode: str(b.departmentCode) || null, isActive: true, sortOrder: num(b.sortOrder, 100), isSeed: false, itemCount: 0 };
    },
  },
  {
    post: '/inventory/categories',
    get: /^\/inventory\/categories$/,
    list: (d) => (Array.isArray(d) ? d : null),
    set: (_d, rows) => rows,
    build: (id, b, rows) => {
      const name = str(b.name).trim();
      const code = str(b.code).trim().toUpperCase().replace(/\s+/g, '_');
      if (!name || !code || rows.some((r) => r.code === code)) return null;
      return {
        id, code, name, slug: code.toLowerCase().replace(/_/g, '-'), description: str(b.description) || null, defaultUnit: str(b.defaultUnit, 'PIECE'),
        defaultParLevel: num(b.defaultParLevel, 10), departmentCode: str(b.departmentCode) || null, departmentName: null, tone: str(b.tone, 'neutral'),
        isActive: true, sortOrder: num(b.sortOrder), isSeed: false, itemCount: 0, totalValueMinor: '0', createdAt: nowIso(), updatedAt: nowIso(),
      };
    },
  },
];

function addCreate(data: unknown, it: Pick<OutboxItem, 'id' | 'method' | 'path' | 'body'>, getPath: string): unknown {
  if (it.method !== 'POST') return data;
  const post = it.path.split('?')[0]!;
  const c = CREATES.find((x) => x.post === post && x.get.test(getPath));
  if (!c || !isPlain(it.body)) return data;
  const rows = c.list(data);
  if (!rows) return data;
  const id = str(it.body.id) || it.id;
  if (rows.some((r) => isPlain(r) && r.id === id)) return data; // already synced
  const row = c.build(id, it.body, rows.filter(isPlain));
  return row ? c.set(data, [...rows, { ...row, __offline: true }]) : data;
}

/** `getPath` is the GET being answered (no query); creates are only shown in the lists they belong to. */
export function applyOps<T>(data: T, items: Pick<OutboxItem, 'id' | 'method' | 'path' | 'body' | 'form' | 'status'>[], getPath?: string): T {
  let out: unknown = data;
  for (const it of items) {
    if (it.status === 'failed') continue;
    if (getPath) out = addCreate(out, it, getPath);
    const op = opFor(it);
    if (op) out = walk(out, op);
  }
  return out as T;
}

/** Screens that hold a list a queued create belongs in, by the first part of their query key. */
export const CREATE_LIST_KEYS: Record<string, string> = {
  inventory: '/inventory',
  'inventory-units': '/inventory/units',
  'inventory-locations': '/inventory/locations',
  'item-categories': '/inventory/categories',
};
