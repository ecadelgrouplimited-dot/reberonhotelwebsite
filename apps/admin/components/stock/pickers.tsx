'use client';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check, X } from 'lucide-react';
import { unitCodeFrom, type InventoryUnitDTO, type StoreLocationDTO } from '@reberon/contracts';
import { ApiError, OfflineQueuedError, api, get } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { SelectInput, TextInput } from '@/components/ui/field';

const NEW = '__new__';

export const UNITS_KEY = ['inventory-units'];
export const LOCATIONS_KEY = ['inventory-locations'];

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
