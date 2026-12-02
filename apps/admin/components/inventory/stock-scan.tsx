'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Barcode, Camera, ClipboardCheck, Link2, Minus, PackagePlus, Plus, Trash2, TriangleAlert } from 'lucide-react';
import { normalizeBarcode, type InventoryItemDTO, type StockBatchResultDTO } from '@reberon/contracts';
import { ApiError, OfflineQueuedError, patch, post } from '@/lib/api';
import { money, toMinorStr } from '@/lib/money';
import { cn } from '@/lib/cn';
import { scanBeep, useBarcodeScanner } from '@/lib/barcode-scan';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { useConfirm } from '@/components/ui/confirm';
import { SelectInput, TextInput } from '@/components/ui/field';
import { CameraScanDialog, cameraScanAvailable } from '@/components/ui/camera-scan';

/**
 * Scan stock in (a delivery) or count it (a stock take), ADR-057.
 *
 * Every scan adds the barcode's units to that item's line (a crate's barcode adds 24). Unknown
 * barcodes wait in their own list until they're given to an item, new or existing. Nothing is
 * saved until "Record": then the whole list goes in one request, on the server in one
 * transaction. The list is kept on this device meanwhile, so a closed tab or a power cut
 * doesn't lose a half-done count.
 */

export type ScanMode = 'RECEIVE' | 'COUNT';

interface Line {
  itemId: string;
  qty: number;
  /** cost per unit typed in major units (shillings), receive only */
  cost: string;
  at: number;
}

interface Draft {
  mode: ScanMode;
  lines: Line[];
  unknown: string[];
  reference: string;
  supplier: string;
  notes: string;
}

const KEY = 'rb-stock-scan';
const empty = (mode: ScanMode): Draft => ({ mode, lines: [], unknown: [], reference: '', supplier: '', notes: '' });

function loadDraft(): Draft | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Draft) : null;
  } catch {
    return null;
  }
}
function saveDraft(d: Draft | null) {
  try {
    if (!d || (!d.lines.length && !d.unknown.length)) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify(d));
  } catch {
    /* private window: the list just isn't kept */
  }
}

export function StockScanDialog({
  open,
  items,
  initialMode,
  firstCode,
  onClose,
  onDone,
  onCreateItem,
}: {
  open: boolean;
  items: InventoryItemDTO[];
  initialMode: ScanMode;
  /** The scan that opened this sheet */
  firstCode?: string | null;
  onClose: () => void;
  onDone: () => void;
  /** Start a new stock item for an unknown barcode; resolves with the item once saved */
  onCreateItem: (code: string) => Promise<InventoryItemDTO | null>;
}) {
  const [d, setD] = useState<Draft>(() => empty(initialMode));
  const [camera, setCamera] = useState(false);
  const [entry, setEntry] = useState('');
  const [flash, setFlash] = useState<string | null>(null);
  const [linking, setLinking] = useState<string | null>(null);
  const [linkTo, setLinkTo] = useState('');
  const [addPick, setAddPick] = useState('');
  const handled = useRef<string | null>(null);
  const confirm = useConfirm();

  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const byCode = useMemo(() => {
    const m = new Map<string, { item: InventoryItemDTO; pack: number; label: string | null }>();
    for (const i of items) for (const b of i.barcodes) m.set(b.code, { item: i, pack: b.packQuantity, label: b.label });
    for (const i of items) if (!m.has(i.sku.toUpperCase())) m.set(i.sku.toUpperCase(), { item: i, pack: 1, label: null });
    return m;
  }, [items]);

  // Open: carry on with the list kept on this device, or start one.
  useEffect(() => {
    if (!open) return;
    const kept = loadDraft();
    setD(kept && (kept.lines.length || kept.unknown.length) ? kept : empty(initialMode));
    if (kept && (kept.lines.length || kept.unknown.length)) {
      toast.info(`Carrying on with the ${kept.mode === 'COUNT' ? 'count' : 'delivery'} you started (${kept.lines.length} item${kept.lines.length === 1 ? '' : 's'})`);
    }
    handled.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (open) saveDraft(d);
  }, [d, open]);

  const addItem = (itemId: string, units: number) => {
    setD((p) => {
      const i = p.lines.findIndex((l) => l.itemId === itemId);
      const lines = [...p.lines];
      if (i >= 0) lines[i] = { ...lines[i]!, qty: lines[i]!.qty + units, at: Date.now() };
      else lines.push({ itemId, qty: units, cost: '', at: Date.now() });
      return { ...p, lines };
    });
    setFlash(itemId);
    window.setTimeout(() => setFlash((f) => (f === itemId ? null : f)), 700);
  };

  const scan = (raw: string) => {
    const code = normalizeBarcode(raw);
    if (!code) return;
    const hit = byCode.get(code);
    if (hit) {
      scanBeep('ok');
      addItem(hit.item.id, hit.pack);
      if (hit.pack > 1) toast.success(`${hit.label ?? 'Pack'}: ${hit.pack} × ${hit.item.name}`, { id: 'stock-scan', duration: 1500 });
      return;
    }
    scanBeep('unknown');
    setD((p) => (p.unknown.includes(code) ? p : { ...p, unknown: [code, ...p.unknown] }));
  };

  // The scan that opened the sheet, once.
  useEffect(() => {
    if (open && firstCode && handled.current !== firstCode) {
      handled.current = firstCode;
      // after the kept draft has loaded
      window.setTimeout(() => scan(firstCode), 0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, firstCode]);

  useBarcodeScanner(scan, { enabled: open && !camera && !linking });

  const setQty = (itemId: string, qty: number) =>
    setD((p) => ({ ...p, lines: p.lines.map((l) => (l.itemId === itemId ? { ...l, qty: Math.max(0, qty) } : l)) }));
  const removeLine = (itemId: string) => setD((p) => ({ ...p, lines: p.lines.filter((l) => l.itemId !== itemId) }));
  const dropUnknown = (code: string) => setD((p) => ({ ...p, unknown: p.unknown.filter((c) => c !== code) }));

  const lines = [...d.lines].sort((a, b) => b.at - a.at);
  const receive = d.mode === 'RECEIVE';
  const units = d.lines.reduce((a, l) => a + l.qty, 0);
  const badCost = receive && d.lines.some((l) => l.cost.trim() && toMinorStr(l.cost, 'UGX') === null);

  const linkCode = useMutation({
    mutationFn: async ({ code, itemId }: { code: string; itemId: string }) => {
      const it = byId.get(itemId)!;
      const barcodes = [...it.barcodes.map(({ code, packQuantity, label }) => ({ code, packQuantity, label })), { code, packQuantity: 1, label: null }];
      await patch(`/inventory/items/${itemId}`, { barcodes });
      return { code, it };
    },
    onSuccess: ({ code, it }) => {
      toast.success(`${code} is now ${it.name}'s barcode`);
      dropUnknown(code);
      addItem(it.id, 1);
      setLinking(null);
      setLinkTo('');
      onDone(); // refresh the list so the next scan of it is known
    },
    onError: (e, { code, itemId }) => {
      if (e instanceof OfflineQueuedError) {
        dropUnknown(code);
        addItem(itemId, 1);
        setLinking(null);
        return;
      }
      toast.error(e instanceof ApiError ? e.message : 'Could not add the barcode');
    },
  });

  const record = useMutation({
    mutationFn: () => {
      const todo = d.lines.filter((l) => (receive ? l.qty > 0 : true));
      return receive
        ? post<StockBatchResultDTO>('/inventory/receive', {
            reference: d.reference.trim() || undefined,
            supplier: d.supplier.trim() || undefined,
            notes: d.notes.trim() || undefined,
            lines: todo.map((l) => ({
              itemId: l.itemId,
              quantity: l.qty,
              ...(l.cost.trim() ? { unitCostMinor: toMinorStr(l.cost, 'UGX')! } : {}),
            })),
          })
        : post<StockBatchResultDTO>('/inventory/count', {
            notes: d.notes.trim() || undefined,
            lines: todo.map((l) => ({ itemId: l.itemId, actualCount: l.qty })),
          });
    },
    onSuccess: (r) => {
      if (receive) {
        toast.success(`Delivery recorded · ${r.lines.reduce((a, l) => a + l.quantity, 0)} units of ${r.lines.length} item${r.lines.length === 1 ? '' : 's'}`);
      } else {
        const off = r.lines.filter((l) => l.quantity !== 0);
        toast.success(off.length ? `Count saved · ${off.length} item${off.length === 1 ? '' : 's'} corrected` : 'Count saved · everything matched');
      }
      finish();
    },
    onError: (e) => {
      if (e instanceof OfflineQueuedError) {
        toast.success(receive ? 'Delivery saved on this computer · it will sync' : 'Count saved on this computer · it will sync');
        finish();
        return;
      }
      toast.error(e instanceof ApiError ? e.message : 'Could not save');
    },
  });

  function finish() {
    saveDraft(null);
    setD(empty(d.mode));
    onDone();
    onClose();
  }

  const switchMode = async (mode: ScanMode) => {
    if (mode === d.mode) return;
    // Counted numbers aren't delivery numbers: switching starts the quantities again.
    if (
      d.lines.length &&
      !(await confirm({
        title: mode === 'COUNT' ? 'Switch to counting?' : 'Switch to receiving?',
        body: `The ${d.lines.length} item${d.lines.length === 1 ? '' : 's'} on this list will be cleared.`,
        confirm: 'Switch',
      }))
    )
      return;
    setD((p) => ({ ...p, mode, lines: [] }));
  };

  const discard = async () => {
    if (!(await confirm({ title: 'Clear this list?', body: 'Nothing has been saved from it yet.', confirm: 'Clear', danger: true }))) return;
    saveDraft(null);
    setD(empty(d.mode));
  };

  const linkable = useMemo(() => [...items].sort((a, b) => a.name.localeCompare(b.name)), [items]);

  return (
    <>
      <Dialog
        open={open}
        onClose={onClose}
        size="lg"
        title={receive ? 'Receive a delivery' : 'Count stock'}
        description={
          receive
            ? 'Scan each item as it comes in — or the crate’s barcode once. Nothing changes until you record it.'
            : 'Scan every item on the shelf. Only the items on this list are changed when you save.'
        }
        footer={
          <>
            <Button variant="ghost" className="mr-auto" icon={<Trash2 className="size-3.5" />} onClick={discard} disabled={!d.lines.length && !d.unknown.length}>
              Clear
            </Button>
            <Button variant="ghost" onClick={onClose}>
              Later
            </Button>
            <Button
              variant="primary"
              loading={record.isPending}
              disabled={!d.lines.length || badCost || (receive && units === 0)}
              icon={receive ? <PackagePlus className="size-4" /> : <ClipboardCheck className="size-4" />}
              onClick={() => record.mutate()}
            >
              {receive ? `Record delivery · ${units} unit${units === 1 ? '' : 's'}` : `Save count · ${d.lines.length} item${d.lines.length === 1 ? '' : 's'}`}
            </Button>
          </>
        }
      >
        <div className="grid gap-3">
          {/* mode */}
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-surface-2 p-1 text-[13px] font-semibold">
            {(['RECEIVE', 'COUNT'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => switchMode(m)}
                className={cn('rounded-lg py-1.5 transition', d.mode === m ? 'bg-surface text-fg shadow-sm' : 'text-fg-muted hover:text-fg')}
              >
                {m === 'RECEIVE' ? 'Receive a delivery' : 'Count stock'}
              </button>
            ))}
          </div>

          {/* scan box */}
          <div className="flex gap-1.5" data-scan-field>
            <label className="relative block flex-1">
              <Barcode className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
              <input
                autoFocus
                className="input !min-h-11 pl-9 font-mono text-[14px]"
                placeholder="Scan now — or type a barcode or SKU and press Enter"
                value={entry}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setEntry(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && entry.trim()) {
                    e.preventDefault();
                    scan(entry);
                    setEntry('');
                  }
                }}
              />
            </label>
            {cameraScanAvailable() && (
              <Button size="lg" className="!h-11" icon={<Camera className="size-4" />} onClick={() => setCamera(true)}>
                Camera
              </Button>
            )}
          </div>

          {/* unknown barcodes */}
          {d.unknown.length > 0 && (
            <div className="rounded-xl border border-warning/40 bg-warning/5 p-2.5">
              <p className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-semibold text-fg">
                <TriangleAlert className="size-3.5 text-warning" />
                {d.unknown.length === 1 ? 'A barcode we don’t know yet' : `${d.unknown.length} barcodes we don’t know yet`}
              </p>
              <ul className="grid gap-1.5">
                {d.unknown.map((code) => (
                  <li key={code} className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
                    <span className="mr-auto font-mono font-semibold">{code}</span>
                    <Button
                      size="sm"
                      variant="primary"
                      icon={<Plus className="size-3.5" />}
                      onClick={async () => {
                        const it = await onCreateItem(code);
                        if (it) {
                          dropUnknown(code);
                          addItem(it.id, 1);
                        }
                      }}
                    >
                      New item
                    </Button>
                    <Button size="sm" icon={<Link2 className="size-3.5" />} onClick={() => setLinking(code)}>
                      It’s an item we have
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => dropUnknown(code)} aria-label={`Ignore ${code}`}>
                      Ignore
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* lines */}
          {lines.length === 0 ? (
            <div className="grid place-items-center gap-1 rounded-xl border border-dashed border-line py-10 text-center text-[13px] text-fg-muted">
              <Barcode className="size-7 text-fg-subtle" />
              Ready — scan the first item.
              <span className="text-[12px]">A USB scanner works straight away, wherever the cursor is.</span>
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-line">
              <table className="w-full text-[12.5px]">
                <thead className="bg-surface-2 text-left text-[11px] uppercase tracking-wide text-fg-muted">
                  <tr>
                    <th className="px-2.5 py-1.5 font-semibold">Item</th>
                    <th className="px-2 py-1.5 text-right font-semibold">Now</th>
                    <th className="px-2 py-1.5 text-center font-semibold">{receive ? 'Received' : 'Counted'}</th>
                    <th className="px-2 py-1.5 text-right font-semibold">{receive ? 'After' : 'Difference'}</th>
                    {receive && <th className="hidden px-2 py-1.5 text-right font-semibold sm:table-cell">Unit cost</th>}
                    <th className="w-8" />
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => {
                    const it = byId.get(l.itemId);
                    if (!it) return null;
                    const diff = l.qty - it.onHand;
                    const costBad = !!l.cost.trim() && toMinorStr(l.cost, 'UGX') === null;
                    return (
                      <tr key={l.itemId} className={cn('border-t border-line transition-colors', flash === l.itemId && 'bg-success/10')}>
                        <td className="px-2.5 py-1.5">
                          <p className="font-semibold leading-tight">{it.name}</p>
                          <p className="font-mono text-[11px] text-fg-muted">
                            {it.sku} · {it.unit.toLowerCase()}
                          </p>
                        </td>
                        <td className="px-2 py-1.5 text-right tabular text-fg-muted">{it.onHand}</td>
                        <td className="px-2 py-1.5">
                          <div className="mx-auto flex w-fit items-center gap-0.5">
                            <button type="button" className="grid size-7 place-items-center rounded-md hover:bg-surface-2" onClick={() => setQty(l.itemId, l.qty - 1)} aria-label="One less">
                              <Minus className="size-3.5" />
                            </button>
                            <input
                              type="number"
                              min={0}
                              className="input !min-h-7 w-16 px-1 py-0 text-center font-semibold tabular"
                              value={l.qty}
                              onChange={(e) => setQty(l.itemId, Math.floor(Number(e.target.value) || 0))}
                            />
                            <button type="button" className="grid size-7 place-items-center rounded-md hover:bg-surface-2" onClick={() => setQty(l.itemId, l.qty + 1)} aria-label="One more">
                              <Plus className="size-3.5" />
                            </button>
                          </div>
                        </td>
                        <td className={cn('px-2 py-1.5 text-right font-semibold tabular', !receive && (diff < 0 ? 'text-danger' : diff > 0 ? 'text-success' : 'text-fg-muted'))}>
                          {receive ? it.onHand + l.qty : diff === 0 ? '✓' : diff > 0 ? `+${diff}` : diff}
                        </td>
                        {receive && (
                          <td className="hidden px-2 py-1.5 sm:table-cell">
                            <input
                              inputMode="numeric"
                              className={cn('input !min-h-7 ml-auto w-24 px-1.5 py-0 text-right tabular', costBad && 'border-danger')}
                              placeholder={money(it.unitCostMinor, 'UGX')}
                              title="New cost per unit from the delivery note (leave blank to keep the current one)"
                              value={l.cost}
                              onChange={(e) => setD((p) => ({ ...p, lines: p.lines.map((x) => (x.itemId === l.itemId ? { ...x, cost: e.target.value } : x)) }))}
                            />
                          </td>
                        )}
                        <td className="pr-1.5">
                          <button type="button" className="grid size-7 place-items-center rounded-md text-fg-subtle hover:bg-danger/10 hover:text-danger" onClick={() => removeLine(l.itemId)} aria-label={`Remove ${it.name}`}>
                            <Trash2 className="size-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* an item without a barcode */}
          <SelectInput
            label="Add an item without a barcode"
            value={addPick}
            onChange={(e) => {
              if (e.target.value) addItem(e.target.value, receive ? 1 : 0);
              setAddPick('');
            }}
          >
            <option value="">— Choose an item —</option>
            {linkable.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name} ({i.sku})
              </option>
            ))}
          </SelectInput>

          {receive ? (
            <div className="grid gap-2.5 sm:grid-cols-3">
              <TextInput label="Delivery note / invoice no." value={d.reference} maxLength={80} onChange={(e) => setD((p) => ({ ...p, reference: e.target.value }))} />
              <TextInput label="Supplier" value={d.supplier} maxLength={80} onChange={(e) => setD((p) => ({ ...p, supplier: e.target.value }))} />
              <TextInput label="Note" value={d.notes} maxLength={300} onChange={(e) => setD((p) => ({ ...p, notes: e.target.value }))} />
            </div>
          ) : (
            <TextInput label="Note" placeholder="e.g. Month-end count, bar store" value={d.notes} maxLength={300} onChange={(e) => setD((p) => ({ ...p, notes: e.target.value }))} />
          )}
        </div>
      </Dialog>

      {/* give an unknown barcode to an item we have */}
      <Dialog
        open={!!linking}
        onClose={() => setLinking(null)}
        size="sm"
        title="Which item is it?"
        description={linking ? `Barcode ${linking} will belong to the item you choose, for good.` : undefined}
        footer={
          <>
            <Button variant="ghost" onClick={() => setLinking(null)}>
              Back
            </Button>
            <Button variant="primary" disabled={!linkTo} loading={linkCode.isPending} onClick={() => linking && linkCode.mutate({ code: linking, itemId: linkTo })}>
              Save barcode
            </Button>
          </>
        }
      >
        <SelectInput label="Item" value={linkTo} onChange={(e) => setLinkTo(e.target.value)} autoFocus>
          <option value="">— Choose —</option>
          {linkable.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name} ({i.sku}){i.barcodes.length ? ` · ${i.barcodes.length} barcode${i.barcodes.length === 1 ? '' : 's'}` : ''}
            </option>
          ))}
        </SelectInput>
      </Dialog>

      <CameraScanDialog
        open={camera}
        continuous
        onClose={() => setCamera(false)}
        onScan={scan}
        title={receive ? 'Scan the delivery' : 'Scan the shelf'}
        hint="Keep scanning — each item is added as you go. Tap Done when finished."
      />
    </>
  );
}
