'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { MapPinned, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import { areaCodeOf, type HotelDepartmentDTO, type RoundAreaDTO } from '@reberon/contracts';
import { ApiError, del, get, patch, post } from '@/lib/api';
import { useCan } from '@/lib/providers';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Empty, Pill, Skeleton } from '@/components/ui/bits';
import { Dialog } from '@/components/ui/dialog';
import { SelectInput, Switch, TextInput } from '@/components/ui/field';
import { useConfirm } from '@/components/ui/confirm';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message);

/** A sensible start for a hotel; each can be renamed or removed. */
const SUGGESTED: { name: string; code: string; dept?: RegExp }[] = [
  { name: 'Reception and lobby', code: 'REC', dept: /front|reception/i },
  { name: 'Ground floor', code: 'GF' },
  { name: 'First floor', code: 'FF', dept: /house ?keep/i },
  { name: 'Second floor', code: 'SF', dept: /house ?keep/i },
  { name: 'Kitchen', code: 'KIT', dept: /kitchen/i },
  { name: 'Restaurant and bar', code: 'RB', dept: /bar|restaurant|f ?& ?b/i },
  { name: 'Health club', code: 'HC', dept: /health|gym|spa/i },
  { name: 'Laundry', code: 'LDY', dept: /laundry/i },
  { name: 'Plant room and generator', code: 'PLT', dept: /mainten|engineer/i },
  { name: 'Grounds and parking', code: 'GRD', dept: /secur/i },
];

export const useAreas = () => useQuery({ queryKey: ['rounds', 'areas'], queryFn: () => get<RoundAreaDTO[]>('/rounds/areas') });
const useDeps = () => useQuery({ queryKey: ['rounds', 'departments'], queryFn: () => get<Pick<HotelDepartmentDTO, 'code' | 'name' | 'isActive'>[]>('/rounds/departments') });

/** The places checkpoints belong to; their codes start the checkpoint codes (ADR-102). */
export function AreasAdmin() {
  const can = useCan();
  const manage = can('rounds:manage');
  const qc = useQueryClient();
  const confirm = useConfirm();
  const q = useAreas();
  const deps = useDeps();
  const [editing, setEditing] = useState<RoundAreaDTO | 'new' | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['rounds'] });
  const list = q.data ?? [];

  const remove = useMutation({ mutationFn: (id: string) => del(`/rounds/areas/${id}`), onSuccess: () => { toast.success('Area deleted'); refresh(); }, onError: (e) => toast.error(errText(e)) });
  const suggest = useMutation({
    mutationFn: async () => {
      const have = new Set(list.map((a) => a.name.toLowerCase()));
      const codes = new Set(list.map((a) => a.code));
      let n = 0;
      for (const s of SUGGESTED) {
        if (have.has(s.name.toLowerCase())) continue;
        const dep = s.dept ? deps.data?.find((d) => s.dept!.test(d.name) || s.dept!.test(d.code)) : undefined;
        await post('/rounds/areas', { name: s.name, code: codes.has(s.code) ? undefined : s.code, departmentCode: dep?.code ?? null });
        n++;
      }
      return n;
    },
    onSuccess: (n) => { toast.success(n ? `${n} areas added — rename or remove any you don’t need` : 'You already have them all'); refresh(); },
    onError: (e) => { toast.error(errText(e)); refresh(); },
  });

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[12.5px] text-fg-muted">{list.length} area{list.length === 1 ? '' : 's'} · each checkpoint belongs to one; the area code starts its sticker code</p>
        {manage && (
          <div className="flex flex-wrap gap-1.5">
            <Button size="sm" variant="secondary" icon={<Sparkles className="size-3.5" />} loading={suggest.isPending} onClick={() => suggest.mutate()}>Add the usual areas</Button>
            <Button size="sm" variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setEditing('new')}>New area</Button>
          </div>
        )}
      </div>
      {q.isLoading ? (
        <Skeleton className="h-48" />
      ) : !list.length ? (
        <Empty title="No areas yet" body="Areas group your checkpoints (Ground floor, Kitchen, Grounds…). Start with the usual ones and rename them." action={manage ? <Button variant="primary" loading={suggest.isPending} onClick={() => suggest.mutate()}>Add the usual areas</Button> : undefined} />
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((a) => (
            <li key={a.id} className={cn('card grid gap-2 p-3.5', !a.isActive && 'opacity-60')}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-[15px] font-semibold leading-tight"><MapPinned className="size-4 shrink-0 text-fg-muted" /> <span className="truncate">{a.name}</span></p>
                  <p className="mt-0.5 text-[12px] text-fg-muted">Code {a.code} · {a.checkpoints} checkpoint{a.checkpoints === 1 ? '' : 's'}{a.departmentName ? ` · ${a.departmentName}` : ''}</p>
                  {a.description && <p className="mt-1 text-[12px] text-fg-subtle">{a.description}</p>}
                </div>
                {!a.isActive && <Pill>Off</Pill>}
              </div>
              {manage && (
                <div className="flex gap-1.5">
                  <Button size="sm" variant="secondary" icon={<Pencil className="size-3.5" />} onClick={() => setEditing(a)}>Edit</Button>
                  <Button size="sm" variant="ghost" aria-label={`Delete ${a.name}`} icon={<Trash2 className="size-3.5 text-danger" />} disabled={a.checkpoints > 0} onClick={async () => { if (await confirm({ title: `Delete ${a.name}?`, confirm: 'Delete', danger: true })) remove.mutate(a.id); }} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && <AreaEditor area={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); }} />}
    </div>
  );
}

export function AreaEditor({ area, initialName, onClose, onSaved }: { area: RoundAreaDTO | null; initialName?: string; onClose: () => void; onSaved: (a: RoundAreaDTO) => void }) {
  const deps = useDeps();
  const [f, setF] = useState({ name: area?.name ?? initialName ?? '', code: area?.code ?? '', description: area?.description ?? '', departmentCode: area?.departmentCode ?? '', isActive: area?.isActive ?? true });
  const auto = areaCodeOf(f.name);
  const save = useMutation({
    mutationFn: () => {
      const body = { name: f.name.trim(), code: f.code.trim().toUpperCase() || undefined, description: f.description.trim() || undefined, departmentCode: f.departmentCode || null, isActive: f.isActive };
      return area ? patch<RoundAreaDTO>(`/rounds/areas/${area.id}`, body) : post<RoundAreaDTO>('/rounds/areas', body);
    },
    onSuccess: (a) => { toast.success(area ? 'Saved' : `${a.name} added (code ${a.code})`); onSaved(a); },
    onError: (e) => toast.error(errText(e)),
  });
  const ok = f.name.trim().length >= 2 && /^[A-Za-z0-9]{0,6}$/.test(f.code.trim());
  return (
    <Dialog open onClose={onClose} size="sm" title={area ? `Edit ${area.name}` : 'New area'} description={area && area.checkpoints ? `Renaming updates its ${area.checkpoints} checkpoint${area.checkpoints === 1 ? '' : 's'}. Existing sticker codes stay as they are.` : 'A place in the hotel that checkpoints belong to.'}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} disabled={!ok} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid gap-3">
        <TextInput label="Name" autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ground floor" />
        <TextInput label="Code" value={f.code} maxLength={6} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })} placeholder={f.name.trim() ? `${auto} (automatic)` : 'Made from the name'} hint="Starts the code of each new checkpoint here, e.g. GF-GENTS-TOILET" />
        <SelectInput label="Usually done by" value={f.departmentCode} onChange={(e) => setF({ ...f, departmentCode: e.target.value })} hint="Filled in for new checkpoints in this area">
          <option value="">Anyone on duty</option>
          {deps.data?.filter((d) => d.isActive !== false).map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
        </SelectInput>
        <TextInput label="Description (optional)" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="East wing, rooms 101–120" />
        {area && <Switch label="In use" hint="Off: not offered for new checkpoints" checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} />}
      </div>
    </Dialog>
  );
}
