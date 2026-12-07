'use client';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check, X } from 'lucide-react';
import { unitCodeFrom, type InventoryUnitDTO, type ItemCategoryDTO, type StoreLocationDTO } from '@reberon/contracts';
import { ApiError, OfflineQueuedError, api, get } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { SelectInput, TextInput } from '@/components/ui/field';

const NEW = '__new__';

export const UNITS_KEY = ['inventory-units'];
export const LOCATIONS_KEY = ['inventory-locations'];
/** A category's colour (its tone), as Inventory → Categories shows it */
export const CATEGORY_TONE_CLASSES: Record<string, string> = {
  neutral: 'bg-neutral-100 text-neutral-800 dark:bg-neutral-800 dark:text-neutral-200 border-neutral-300 dark:border-neutral-700',
  emerald: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800',
  sky: 'bg-sky-50 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 border-sky-300 dark:border-sky-800',
  rose: 'bg-rose-50 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border-rose-300 dark:border-rose-800',
  amber: 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-300 dark:border-amber-800',
  indigo: 'bg-indigo-50 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 border-indigo-300 dark:border-indigo-800',
  violet: 'bg-violet-50 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300 border-violet-300 dark:border-violet-800',
};

/** Shared with Inventory → Categories, so a category added there shows here at once. */
export const CATEGORIES_KEY = ['item-categories'];

/** The categories from Inventory → Categories (ADR-088), kept warm for the forms and labels. */
export function useItemCategories() {
  return useQuery({ queryKey: CATEGORIES_KEY, queryFn: () => get<ItemCategoryDTO[]>('/inventory/categories'), staleTime: 60_000 });
}

/**
 * A pick-list with a quick "Add new…" at the bottom. The new entry is saved (or queued offline, where it
 * shows at once) and selected, so nobody has to leave the form to set up a unit or a shelf.
 */
function QuickPick({ label, value, onChange, options, current, noun, placeholder, emptyLabel, onAdd, hint }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  current: string;
  noun: string;
  placeholder: string;
  emptyLabel?: string;
  hint?: string;
  onAdd: (text: string) => Promise<string>;
}) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  // An old value that is no longer in the list (renamed, hidden, typed before lists existed) stays selectable.
  const known = options.some((o) => o.value.toLowerCase() === current.toLowerCase());
  const shown = current && !known ? [{ value: current, label: current }, ...options] : options;
  const sel = shown.find((o) => o.value.toLowerCase() === current.toLowerCase())?.value ?? '';

  async function add() {
    if (!text.trim()) return;
    setBusy(true);
    try {
      onChange(await onAdd(text.trim()));
      setText('');
      setAdding(false);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : `Could not add the ${noun}`);
    } finally {
      setBusy(false);
    }
  }

  if (adding)
    return (
      <div className="grid gap-1.5">
        <TextInput
          label={label}
          autoFocus
          value={text}
          maxLength={80}
          placeholder={placeholder}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void add();
            }
            if (e.key === 'Escape') setAdding(false);
          }}
          aside={
            <span className="flex gap-1">
              <Button type="button" size="sm" variant="secondary" icon={<Check className="size-3.5" />} loading={busy} disabled={!text.trim()} onClick={() => void add()}>Add</Button>
              <Button type="button" size="sm" variant="ghost" icon={<X className="size-3.5" />} onClick={() => setAdding(false)} aria-label="Cancel" />
            </span>
          }
        />
      </div>
    );

  return (
    <SelectInput label={label} hint={hint} value={sel} onChange={(e) => (e.target.value === NEW ? setAdding(true) : onChange(e.target.value))}>
      {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
      {shown.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
      <option value={NEW}>＋ Add new {noun}…</option>
    </SelectInput>
  );
}

export function UnitSelect({ label = 'Unit', value, onChange, emptyLabel, hint }: { label?: string; value: string; onChange: (v: string) => void; emptyLabel?: string; hint?: string }) {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: UNITS_KEY, queryFn: () => get<InventoryUnitDTO[]>('/inventory/units'), staleTime: 60_000 });
  const options = (data ?? []).filter((u) => u.isActive).map((u) => ({ value: u.code, label: u.name === u.code ? u.code : `${u.name} (${u.code})` }));
  return (
    <QuickPick
      label={label} value={value} current={value} onChange={onChange} options={options} noun="unit" placeholder="e.g. Half crate" emptyLabel={emptyLabel} hint={hint}
      onAdd={async (text) => {
        const code = unitCodeFrom(text);
        if (!code) throw new ApiError(400, 'BAD', 'Use letters or numbers', []);
        try {
          await api<InventoryUnitDTO>('/inventory/units', { method: 'POST', body: { name: text }, quiet: true });
        } catch (e) {
          if (!(e instanceof OfflineQueuedError)) throw e;
        }
        void qc.invalidateQueries({ queryKey: UNITS_KEY });
        return code;
      }}
    />
  );
}

export function LocationSelect({ label = 'Store location', value, onChange }: { label?: string; value: string; onChange: (v: string) => void }) {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: LOCATIONS_KEY, queryFn: () => get<StoreLocationDTO[]>('/inventory/locations'), staleTime: 60_000 });
  const options = (data ?? []).filter((l) => l.isActive).map((l) => ({ value: l.name, label: l.name }));
  return (
    <QuickPick
      label={label} value={value} current={value} onChange={onChange} options={options} noun="location" placeholder="e.g. Kitchen dry store" emptyLabel="— Not set —"
      onAdd={async (text) => {
        try {
          await api<StoreLocationDTO>('/inventory/locations', { method: 'POST', body: { name: text }, quiet: true });
        } catch (e) {
          if (!(e instanceof OfflineQueuedError)) throw e;
        }
        void qc.invalidateQueries({ queryKey: LOCATIONS_KEY });
        return text;
      }}
    />
  );
}

/** The item's category: the list from Inventory → Categories, with "Add new category…" at the bottom.
 *  `onPicked` hands over the category, so the form can take its default unit and par level. */
export function CategorySelect({ label = 'Category', value, onChange, onPicked }: { label?: string; value: string; onChange: (v: string) => void; onPicked?: (c: ItemCategoryDTO) => void }) {
  const qc = useQueryClient();
  const { data } = useItemCategories();
  const options = (data ?? []).filter((c) => c.isActive).map((c) => ({ value: c.code, label: c.name }));
  // A category that has since been switched off still shows by name on an item that has it.
  const off = (data ?? []).find((c) => c.code === value && !c.isActive);
  return (
    <QuickPick
      label={label} value={value} current={value} noun="category" placeholder="e.g. Gym equipment"
      options={off ? [{ value: off.code, label: `${off.name} (switched off)` }, ...options] : options}
      onChange={(v) => {
        onChange(v);
        const c = (data ?? []).find((x) => x.code === v);
        if (c) onPicked?.(c);
      }}
      onAdd={async (text) => {
        const code = unitCodeFrom(text).slice(0, 40);
        if (code.length < 2) throw new ApiError(400, 'BAD', 'Use at least two letters or numbers', []);
        if (text.trim().length < 2) throw new ApiError(400, 'BAD', 'Give the category a name', []);
        try {
          await api<ItemCategoryDTO>('/inventory/categories', { method: 'POST', body: { code, name: text.trim() }, quiet: true });
        } catch (e) {
          if (!(e instanceof OfflineQueuedError)) throw e;
        }
        await qc.invalidateQueries({ queryKey: CATEGORIES_KEY });
        return code;
      }}
    />
  );
}
