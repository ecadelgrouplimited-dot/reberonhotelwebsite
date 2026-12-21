'use client';
import { useEffect, useMemo, useState } from 'react';
import { Boxes, Check, PenLine, Search } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { PosCategoryDTO, PosItemDTO, PosOutletDTO } from '@reberon/contracts';
import { ApiError, post, patch } from '@/lib/api';
import { money, toMinorStr } from '@/lib/money';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { SelectInput, Switch, TextInput } from '@/components/ui/field';
import { BarcodeField, type BarcodeRow } from '@/components/ui/barcode-field';
import { toMajorStr } from './pos-kit';

export interface PosStockItem {
  id: string;
  sku: string;
  name: string;
  category: string;
  department: string;
  onHand: number;
  unit: string;
  /** Cost per stock unit (average purchase cost, else the set unit cost), minor units */
  costMinor?: string;
  currency?: string;
  barcodes: BarcodeRow[];
}

const unitLabel = (u: string) => u.toLowerCase().replace(/_/g, ' ');

/** Who already uses a barcode, for the menu item dialog to link or refuse it before saving. */
export type BarcodeOwner = { kind: 'stock'; id: string; name: string } | { kind: 'menu'; id: string; name: string };

const blankForm = {
  categoryId: '',
  sku: '',
  name: '',
  description: '',
  priceUGX: '',
  priceUSD: '',
  prepMinutes: '10',
  inventoryItemId: '',
  isAvailable: true,
  clubService: 'FULL_COMBO',
  clubDays: '',
  barcodes: [] as BarcodeRow[],
};

/** Add or edit a menu item. Prices are typed in normal units (shillings, dollars). */
export function MenuItemDialog({
  open,
  item,
  outlet,
  defaultCategoryId,
  stockItems,
  canDelete,
  onClose,
  onDelete,
  initialBarcode,
  barcodeOwner,
  outlets = [],
  initialMode = 'manual',
  onOpenExisting,
}: {
  open: boolean;
  /** Every outlet, to spot an item that is already on a menu */
  outlets?: PosOutletDTO[];
  /** A new item typed in, or picked from the inventory and filled from it */
  initialMode?: 'manual' | 'import';
  /** Open an item already on this menu instead of adding it twice */
  onOpenExisting?: (item: PosItemDTO) => void;
  item: PosItemDTO | null;
  /** A new item started from an unknown scan */
  initialBarcode?: string;
  barcodeOwner?: (code: string) => BarcodeOwner | null;
  outlet: PosOutletDTO | undefined;
  defaultCategoryId: string;
  stockItems: PosStockItem[];
  canDelete: boolean;
  onClose: () => void;
  onDelete: (item: PosItemDTO) => void;
}) {
  const qc = useQueryClient();
  const [form, setForm] = useState(blankForm);
  const [mode, setMode] = useState<'manual' | 'import'>('manual');
  const [picked, setPicked] = useState<PosStockItem | null>(null);
  const [query, setQuery] = useState('');
  const categories: PosCategoryDTO[] = outlet?.categories ?? [];

  // Who already sells each stock item, and this outlet's names: to stop the same dish going on twice.
  const { onMenuByStock, skuTaken } = useMemo(() => {
    const byStock = new Map<string, { item: PosItemDTO; outlet: PosOutletDTO }[]>();
    const skus = new Set<string>();
    for (const o of outlets) {
      for (const c of o.categories) {
        for (const it of c.items) {
          skus.add(it.sku.toUpperCase());
          if (!it.inventoryItemId) continue;
          const list = byStock.get(it.inventoryItemId) ?? [];
          list.push({ item: it, outlet: o });
          byStock.set(it.inventoryItemId, list);
        }
      }
    }
    return { onMenuByStock: byStock, skuTaken: skus };
  }, [outlets]);
  const outletItems = useMemo(() => categories.flatMap((c) => c.items), [categories]);
  const onThisMenu = (stockId: string) => onMenuByStock.get(stockId)?.find((x) => x.outlet.id === outlet?.id)?.item;

  useEffect(() => {
    if (!open) return;
    setPicked(null);
    setQuery('');
    setMode(!item && !initialBarcode ? initialMode : 'manual');
    if (item) {
      setForm({
        categoryId: item.categoryId,
        sku: item.sku,
        name: item.name,
        description: item.description ?? '',
        priceUGX: item.priceMinorUGX,
        priceUSD: item.priceMinorUSD ? toMajorStr(item.priceMinorUSD, 'USD') : '',
        prepMinutes: item.prepMinutes !== null ? String(item.prepMinutes) : '',
        inventoryItemId: item.inventoryItemId ?? '',
        isAvailable: item.isAvailable,
        clubService: item.clubService ?? 'FULL_COMBO',
        clubDays: item.clubDays ? String(item.clubDays) : '',
        barcodes: item.barcodes.filter((b) => !b.fromStock).map(({ code, packQuantity, label }) => ({ code, packQuantity, label })),
      });
    } else {
      const prefix = outlet?.code.slice(0, 3).toUpperCase() ?? 'POS';
      setForm({
        ...blankForm,
        categoryId: defaultCategoryId || categories[0]?.id || '',
        sku: `${prefix}-${Math.floor(100 + Math.random() * 900)}`,
      });
      if (initialBarcode) adoptCode(initialBarcode, blankForm.barcodes);
    }
    // Reset only when the dialog opens for a new target.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item]);

  // A barcode that belongs to a stock item links this menu item to it (sales then deduct that
  // stock, and all its barcodes sell this item); otherwise it becomes this item's own.
  function adoptCode(code: string, own: BarcodeRow[]) {
    const owner = barcodeOwner?.(code);
    if (owner?.kind === 'stock') {
      const stock = stockItems.find((s) => s.id === owner.id);
      setForm((f) => ({ ...f, inventoryItemId: owner.id, name: f.name || stock?.name || '' }));
      toast.success(`Linked to the stock item ${owner.name} — its barcodes sell this item`);
      return true;
    }
    setForm((f) => ({ ...f, barcodes: [...own, { code, packQuantity: 1, label: null }] }));
    return true;
  }

  const linkedStock = stockItems.find((s) => s.id === form.inventoryItemId);

  // Fill the form from a stock item: its name, a SKU after it, the stock link (its barcodes sell it).
  function pickStock(s: PosStockItem) {
    const existing = onThisMenu(s.id);
    if (existing) return;
    const prefix = outlet?.code.slice(0, 3).toUpperCase() ?? 'POS';
    const sku = `${prefix}-${s.sku}`.toUpperCase();
    setPicked(s);
    setForm((f) => ({
      ...f,
      name: s.name,
      inventoryItemId: s.id,
      sku: skuTaken.has(sku) ? f.sku : sku,
      // Own barcodes that are the stock item's would clash: its barcodes come with the link.
      barcodes: f.barcodes.filter((b) => !s.barcodes.some((x) => x.code === b.code)),
    }));
  }

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? stockItems.filter(
          (s) =>
            s.name.toLowerCase().includes(q) ||
            s.sku.toLowerCase().includes(q) ||
            s.category.toLowerCase().includes(q) ||
            s.barcodes.some((b) => b.code.toLowerCase() === q),
        )
      : stockItems;
    // Items not yet on this menu first
    return [...list].sort((a, b) => Number(!!onThisMenu(a.id)) - Number(!!onThisMenu(b.id))).slice(0, 60);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, stockItems, onMenuByStock, outlet?.id]);

  // Same checks the API makes: one name per menu, one menu item per stock item per menu.
  const nameKey = form.name.trim().toLowerCase();
  const nameClash =
    nameKey && (!item || nameKey !== item.name.trim().toLowerCase() || form.categoryId !== item.categoryId)
      ? outletItems.find((x) => x.id !== item?.id && x.name.trim().toLowerCase() === nameKey)
      : undefined;
  const stockClash =
    form.inventoryItemId && (!item || form.inventoryItemId !== item.inventoryItemId || form.categoryId !== item.categoryId)
      ? outletItems.find((x) => x.id !== item?.id && x.inventoryItemId === form.inventoryItemId)
      : undefined;
  const costMinor = linkedStock?.costMinor && linkedStock.costMinor !== '0' && (linkedStock.currency ?? 'UGX') === 'UGX' ? BigInt(linkedStock.costMinor) : null;

  const ugx = toMinorStr(form.priceUGX, 'UGX');
  const usd = form.priceUSD.trim() ? toMinorStr(form.priceUSD, 'USD') : null;
  const usdInvalid = !!form.priceUSD.trim() && usd === null;

  // The Health Club outlet's passes and memberships are the club's packages: facilities and length live on the same row.
  const isClub = outlet?.type === 'HEALTH_CLUB';
  const clubDaysN = form.clubDays.trim() ? Number(form.clubDays) : null;
  const clubDaysBad = isClub && !!form.clubDays.trim() && (!Number.isInteger(clubDaysN) || clubDaysN! < 1 || clubDaysN! > 3650);

  const marginHint =
    costMinor !== null
      ? `Cost ${money(costMinor, 'UGX')} a ${unitLabel(linkedStock!.unit)}` +
        (ugx !== null && BigInt(ugx) > 0n ? ` · margin ${Math.round((Number(BigInt(ugx) - costMinor) / Number(ugx)) * 100)}%` : '')
      : undefined;

  const save = useMutation({
    mutationFn: () => {
      const body = {
        categoryId: form.categoryId,
        sku: form.sku.trim(),
        name: form.name.trim(),
        description: form.description.trim() || null,
        priceMinorUGX: ugx!,
        priceMinorUSD: usd,
        prepMinutes: form.prepMinutes ? Number(form.prepMinutes) : null,
        inventoryItemId: form.inventoryItemId || null,
        isAvailable: form.isAvailable,
        ...(isClub ? { clubService: form.clubService, clubDays: clubDaysN } : {}),
        barcodes: form.barcodes.map((b) => b.code),
      };
      return item ? patch(`/pos/items/${item.id}`, body) : post('/pos/items', body);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pos', 'outlets'] });
      qc.invalidateQueries({ queryKey: ['healthclub'] });
      toast.success(item ? `${form.name} updated` : `${form.name} added to the menu`);
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not save menu item'),
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="md"
      title={item ? `Edit · ${item.name}` : 'New menu item'}
      description={outlet?.name}
    >
      <form
        className="grid gap-3.5"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        {!item && (
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-surface-2/60 p-1" role="tablist">
            {(
              [
                ['manual', 'Type it in', PenLine],
                ['import', 'Import from inventory', Boxes],
              ] as const
            ).map(([m, label, Icon]) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                onClick={() => {
                  setMode(m);
                  if (m === 'manual' && picked) setPicked(null);
                }}
                className={cn(
                  'flex h-9 items-center justify-center gap-2 rounded-lg text-[13px] font-semibold transition',
                  mode === m ? 'bg-surface text-fg shadow-sm ring-1 ring-line' : 'text-fg-muted hover:text-fg',
                )}
              >
                <Icon className="size-4" />
                {label}
              </button>
            ))}
          </div>
        )}

        {mode === 'import' && !picked && (
          <div className="grid gap-2">
            <label className="relative block">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  const first = results.find((r) => !onThisMenu(r.id));
                  if (first) pickStock(first);
                }}
                placeholder="Search the inventory by name, SKU or scan a barcode"
                className="h-10 w-full rounded-lg border border-line bg-surface pl-9 pr-3 text-sm outline-none focus:border-accent"
              />
            </label>
            <div className="max-h-[22rem] divide-y divide-line overflow-y-auto rounded-xl border border-line">
              {results.length === 0 ? (
                <p className="p-4 text-center text-[13px] text-fg-muted">
                  {stockItems.length === 0 ? 'Loading the inventory…' : `No stock item matches “${query}”. Type it in instead.`}
                </p>
              ) : (
                results.map((s) => {
                  const here = onThisMenu(s.id);
                  const elsewhere = (onMenuByStock.get(s.id) ?? []).filter((x) => x.outlet.id !== outlet?.id);
                  const cost = s.costMinor && s.costMinor !== '0' ? money(s.costMinor, s.currency ?? 'UGX') : null;
                  return (
                    <div key={s.id} className={cn('flex items-center gap-3 px-3 py-2.5', here && 'bg-surface-2/50')}>
                      <div className="min-w-0 flex-1">
                        <p className={cn('truncate text-[13px] font-semibold', here && 'text-fg-muted')}>{s.name}</p>
                        <p className="truncate text-[11.5px] text-fg-muted">
                          {s.sku} · {s.onHand} {unitLabel(s.unit)} on hand{cost ? ` · cost ${cost}` : ''}
                          {elsewhere.length > 0 && ` · also on ${[...new Set(elsewhere.map((x) => x.outlet.name))].join(', ')}`}
                        </p>
                      </div>
                      {here ? (
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-fg-muted">
                            <Check className="size-3.5" /> On this menu{here.name !== s.name ? ` as ${here.name}` : ''}
                          </span>
                          {onOpenExisting && (
                            <Button type="button" size="sm" variant="ghost" onClick={() => onOpenExisting(here)}>
                              Open
                            </Button>
                          )}
                        </div>
                      ) : (
                        <Button type="button" size="sm" variant="secondary" onClick={() => pickStock(s)}>
                          Import
                        </Button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
            <p className="text-[11.5px] text-fg-muted">
              Items already on the {outlet?.name ?? 'this'} menu can’t be added twice. Pick one, then set its name, price and the rest.
            </p>
          </div>
        )}

        {mode === 'import' && picked && (
          <div className="flex min-w-0 items-center gap-3 rounded-xl border border-line bg-surface-2/50 px-3 py-2.5">
            <Boxes className="size-4 shrink-0 text-fg-muted" />
            <p className="min-w-0 flex-1 truncate text-[12.5px]">
              <span className="text-fg-muted">From inventory: </span>
              <strong>{picked.name}</strong>
              <span className="text-fg-muted">
                {' '}
                · {picked.sku} · {picked.onHand} {unitLabel(picked.unit)} on hand · sales deduct this stock
              </span>
            </p>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setPicked(null);
                setForm((f) => ({ ...f, name: '', inventoryItemId: '' }));
              }}
            >
              Change
            </Button>
          </div>
        )}

        {(mode === 'manual' || picked) && (
        <>
        <TextInput
          label="Name"
          required
          autoFocus={!item}
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          placeholder="e.g. Mount Elgon Iced Caramel Macchiato"
          error={nameClash ? `${nameClash.name} is already on this menu` : undefined}
          hint={picked && !nameClash ? 'Filled from the inventory — rename it for the menu if you like' : undefined}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectInput
            label="Category"
            value={form.categoryId}
            onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
          >
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </SelectInput>
          <TextInput label="SKU" value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} />
        </div>
        <TextInput
          label="Description"
          value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
          placeholder="Shown to staff on the order screen"
        />
        <div className="grid gap-3 sm:grid-cols-3">
          <TextInput
            label="Price (UGX)"
            required
            inputMode="numeric"
            value={form.priceUGX}
            onChange={(e) => setForm({ ...form, priceUGX: e.target.value })}
            placeholder="15000"
            hint={marginHint}
          />
          <TextInput
            label="Price (USD)"
            inputMode="decimal"
            value={form.priceUSD}
            onChange={(e) => setForm({ ...form, priceUSD: e.target.value })}
            placeholder="Optional · e.g. 4.50"
            error={usdInvalid ? 'Enter dollars, e.g. 4.50' : undefined}
            hint={usdInvalid ? undefined : 'Leave blank to sell in UGX only'}
          />
          <TextInput
            label="Prep time (min)"
            inputMode="numeric"
            value={form.prepMinutes}
            onChange={(e) => setForm({ ...form, prepMinutes: e.target.value })}
          />
        </div>
        {isClub && (
          <div className="grid gap-3 rounded-xl border border-line bg-surface-2/40 p-3 sm:grid-cols-2">
            <SelectInput label="Club package · facilities" value={form.clubService} onChange={(e) => setForm({ ...form, clubService: e.target.value })}>
              <option value="GYM_ONLY">Gym only</option>
              <option value="STEAM_ONLY">Steam bath</option>
              <option value="SAUNA_ONLY">Dry sauna</option>
              <option value="STEAM_SAUNA">Steam + sauna</option>
              <option value="FULL_COMBO">Full club (gym, steam, sauna)</option>
            </SelectInput>
            <TextInput
              label="Valid for (days)"
              inputMode="numeric"
              value={form.clubDays}
              onChange={(e) => setForm({ ...form, clubDays: e.target.value })}
              placeholder="1 = day pass, 30 = month"
              error={clubDaysBad ? 'Whole days, 1 or more' : undefined}
              hint={clubDaysBad ? undefined : 'Shows on the Health Club page as a package — change it there or here'}
            />
          </div>
        )}
        <SelectInput
          label="Deduct from stock item"
          value={form.inventoryItemId}
          onChange={(e) => setForm({ ...form, inventoryItemId: e.target.value })}
          error={stockClash ? `Already sold on this menu as ${stockClash.name}` : undefined}
        >
          <option value="">— Not linked to stock —</option>
          {stockItems.map((s) => (
            <option key={s.id} value={s.id}>
              {s.sku} · {s.name} ({s.onHand} {s.unit} on hand)
            </option>
          ))}
        </SelectInput>
        <BarcodeField
          value={form.barcodes}
          onChange={(barcodes) => setForm((f) => ({ ...f, barcodes }))}
          inherited={linkedStock?.barcodes ?? []}
          inheritedNote={linkedStock ? `from ${linkedStock.name}` : undefined}
          intercept={(code) => (barcodeOwner?.(code)?.kind === 'stock' && barcodeOwner(code)!.id !== form.inventoryItemId ? adoptCode(code, form.barcodes) : false)}
          takenBy={(code) => {
            const o = barcodeOwner?.(code);
            if (!o || (o.kind === 'menu' && o.id === item?.id)) return null;
            return o.kind === 'menu' ? `the menu item ${o.name}` : null;
          }}
          hint={
            linkedStock
              ? 'Scan the product to sell it. Barcodes of the stock item work too.'
              : 'Scan the product to sell it. Link a stock item above and its barcodes work too.'
          }
        />
        <Switch
          checked={form.isAvailable}
          onChange={(v) => setForm({ ...form, isAvailable: v })}
          label="Available to order"
          hint="Turn off to mark it sold out (86) without deleting it."
        />
        </>
        )}
        <div className="flex items-center justify-between border-t border-line pt-3">
          {item && canDelete ? (
            <Button type="button" variant="danger" size="sm" onClick={() => onDelete(item)}>
              Delete item
            </Button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={save.isPending}
              disabled={!form.name.trim() || !form.categoryId || ugx === null || usdInvalid || clubDaysBad || !!nameClash || !!stockClash || (mode === 'import' && !picked)}
            >
              {item ? 'Save changes' : 'Add to menu'}
            </Button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}

export function CategoryDialog({
  open,
  outlet,
  onClose,
}: {
  open: boolean;
  outlet: PosOutletDTO | undefined;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [sortOrder, setSortOrder] = useState('10');

  const create = useMutation({
    mutationFn: () =>
      post('/pos/categories', { outletId: outlet!.id, name: name.trim(), sortOrder: Number(sortOrder) || 10 }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pos', 'outlets'] });
      toast.success(`${name.trim()} added`);
      setName('');
      setSortOrder('10');
      onClose();
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not create category'),
  });

  return (
    <Dialog open={open} onClose={onClose} size="sm" title="New menu category" description={outlet?.name}>
      <form
        className="grid gap-3.5"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <TextInput
          label="Name"
          autoFocus
          placeholder="e.g. Desserts & Pastries"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <TextInput
          label="Display order"
          inputMode="numeric"
          hint="Lower numbers show first."
          value={sortOrder}
          onChange={(e) => setSortOrder(e.target.value)}
        />
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={create.isPending} disabled={name.trim().length < 2 || !outlet}>
            Create category
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
