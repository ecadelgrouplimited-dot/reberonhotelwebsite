'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check, EyeOff, MapPin, Pencil, Plus, Ruler, Trash2, X } from 'lucide-react';
import type { HotelDepartmentDTO, InventoryUnitDTO, StoreLocationDTO } from '@reberon/contracts';
import { ApiError, del, get, patch, post } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useCan } from '@/lib/providers';
import { Button } from '@/components/ui/button';
import { Empty, PageHeader, Skeleton } from '@/components/ui/bits';
import { SelectInput, TextInput } from '@/components/ui/field';
import { LOCATIONS_KEY, UNITS_KEY } from './pickers';

type Row = { id: string; name: string; isActive: boolean; itemCount: number; isSeed: boolean; __offline?: boolean } & Partial<InventoryUnitDTO & StoreLocationDTO>;

/**
 * One tidy manager for the short pick-lists the stock forms use (ADR-080). A quick-add line sits on top,
 * so a new shelf or unit takes a few keystrokes; rows rename in place, hide when items use them, and
 * delete when nothing does. Works offline: adds and renames show at once and sync later.
 */
function LookupManager({ kind }: { kind: 'unit' | 'location' }) {
  const unit = kind === 'unit';
  const base = unit ? '/inventory/units' : '/inventory/locations';
  const key = unit ? UNITS_KEY : LOCATIONS_KEY;
  const can = useCan();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: key, queryFn: () => get<Row[]>(base) });
  const depts = useQuery({ queryKey: ['departments'], queryFn: () => get<HotelDepartmentDTO[]>('/departments'), enabled: !unit });
  const [name, setName] = useState('');
  const [dept, setDept] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [filter, setFilter] = useState('');
  const manage = can('inventory:manage');
  const inval = () => qc.invalidateQueries({ queryKey: key });

  const add = useMutation({
    mutationFn: () => post(base, unit ? { name: name.trim() } : { name: name.trim(), departmentCode: dept || null }),
    onSuccess: () => { setName(''); toast.success(`${unit ? 'Unit' : 'Location'} added`); },
    onSettled: () => { setName(''); void inval(); },
  });
  const rename = useMutation({
    mutationFn: ({ id, ...b }: { id: string; name?: string; isActive?: boolean }) => patch(`${base}/${id}`, b),
    onSettled: () => { setEditing(null); void inval(); },
  });
  const remove = useMutation({
    mutationFn: (id: string) => del(`${base}/${id}`),
    onSuccess: () => toast.success('Removed'),
    onSettled: () => void inval(),
    onError: (e) => e instanceof ApiError && toast.error(e.message),
  });

  const rows = (q.data ?? []).filter((r) => !filter || r.name.toLowerCase().includes(filter.toLowerCase()) || (r.code ?? '').toLowerCase().includes(filter.toLowerCase()));
  const deptName = (c?: string | null) => depts.data?.find((d) => d.code === c)?.name ?? c ?? '';
  const noun = unit ? 'unit' : 'store location';

  return (
    <div className="fade-in">
      <PageHeader
        crumbs={[{ label: 'Inventory', href: '/inventory' }, { label: unit ? 'Units' : 'Store locations' }]}
        title={unit ? 'Units of measure' : 'Store locations'}
        description={unit ? 'The units items are counted and bought in. They appear as a pick-list when you add or edit an item.' : 'Where stock is kept — store room, bar fridge, kitchen shelf. They appear as a pick-list on every item.'}
      />
      {manage && (
        <form
          className="card mb-4 flex flex-wrap items-end gap-2.5 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) add.mutate();
          }}
        >
          <TextInput wrapClassName="min-w-56 flex-1" label={`New ${noun}`} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder={unit ? 'e.g. Half crate, Tray, Sachet' : 'e.g. Kitchen dry store, Bar fridge 2'} />
          {!unit && (
            <SelectInput wrapClassName="w-52" label="Department (optional)" value={dept} onChange={(e) => setDept(e.target.value)}>
              <option value="">— Any —</option>
              {(depts.data ?? []).map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
            </SelectInput>
          )}
          <Button type="submit" variant="primary" icon={<Plus className="size-4" />} disabled={!name.trim()} loading={add.isPending}>Add</Button>
        </form>
      )}
      <div className="mb-3 flex items-center justify-between gap-3">
        <input className="input max-w-64" placeholder={`Search ${unit ? 'units' : 'locations'}…`} value={filter} onChange={(e) => setFilter(e.target.value)} />
        <span className="text-xs text-fg-subtle">{(q.data ?? []).filter((r) => r.isActive).length} in use · {(q.data ?? []).filter((r) => !r.isActive).length} hidden</span>
      </div>
      {q.isLoading ? (
        <Skeleton className="h-40" />
      ) : rows.length === 0 ? (
        <Empty icon={unit ? <Ruler className="size-4" /> : <MapPin className="size-4" />} title={filter ? 'Nothing matches' : `No ${noun}s yet`} body={`Add one above — it will be offered whenever you add or edit an item.`} />
      ) : (
        <ul className="card divide-y divide-line overflow-hidden">
          {rows.map((r) => (
            <li key={r.id} className={cn('flex flex-wrap items-center gap-3 px-4 py-2.5', !r.isActive && 'opacity-55')}>
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-2 text-fg-subtle">{unit ? <Ruler className="size-4" /> : <MapPin className="size-4" />}</span>
              {editing === r.id ? (
                <form className="flex flex-1 items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) rename.mutate({ id: r.id, name: draft.trim() }); }}>
                  <input autoFocus className="input max-w-72" value={draft} maxLength={80} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setEditing(null)} />
                  <Button type="submit" size="sm" variant="primary" icon={<Check className="size-3.5" />}>Save</Button>
                  <Button type="button" size="sm" variant="ghost" icon={<X className="size-3.5" />} onClick={() => setEditing(null)} aria-label="Cancel" />
                </form>
              ) : (
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {r.name} {unit && <span className="ml-1.5 rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-fg-subtle">{r.code}</span>}
                    {r.__offline && <span className="ml-2 text-[11px] font-normal text-amber-600">saved on this device</span>}
                  </p>
                  <p className="text-xs text-fg-subtle">
                    {r.itemCount ? `${r.itemCount} item${r.itemCount > 1 ? 's' : ''}` : 'Not used yet'}
                    {!unit && r.departmentCode ? ` · ${deptName(r.departmentCode)}` : ''}
                    {!r.isActive ? ' · hidden from pick-lists' : ''}
                  </p>
                </div>
              )}
              {manage && editing !== r.id && (
                <div className="flex items-center gap-1">
                  <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" />} onClick={() => { setEditing(r.id); setDraft(r.name); }} aria-label={`Rename ${r.name}`} />
                  <Button size="sm" variant="ghost" icon={<EyeOff className="size-3.5" />} onClick={() => rename.mutate({ id: r.id, isActive: !r.isActive })} aria-label={r.isActive ? 'Hide' : 'Show'}>{r.isActive ? 'Hide' : 'Show'}</Button>
                  <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => { if (confirm(r.itemCount ? `${r.name} is used by ${r.itemCount} items, so it will be hidden instead of deleted.` : `Delete ${r.name}?`)) remove.mutate(r.id); }} aria-label={`Delete ${r.name}`} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export const UnitsManager = () => <LookupManager kind="unit" />;
export const LocationsManager = () => <LookupManager kind="location" />;
