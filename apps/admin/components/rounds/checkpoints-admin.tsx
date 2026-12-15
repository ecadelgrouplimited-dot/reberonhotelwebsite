'use client';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowUp, BedDouble, Copy, Pause, Play, MapPin, Pencil, Plus, Printer, QrCode, RefreshCw, Share2, Trash2, X } from 'lucide-react';
import { checkpointCodeOf } from '@reberon/contracts';
import type { CheckItem, CheckpointDTO, CheckpointOptions, ChecklistTemplateDTO, HotelDepartmentDTO, RoundSchedule } from '@reberon/contracts';
import { ApiError, del, get, patch, post } from '@/lib/api';
import { useCan } from '@/lib/providers';
import { cn } from '@/lib/cn';
import { printDoc } from '@/lib/documents';
import { Button } from '@/components/ui/button';
import { Empty, Pill, Skeleton } from '@/components/ui/bits';
import { Dialog } from '@/components/ui/dialog';
import { SelectInput, Switch, TextArea, TextInput } from '@/components/ui/field';
import { useConfirm } from '@/components/ui/confirm';
import { PRESETS } from './presets';
import { nfcAvailable, writeTag } from './nfc';
import { dayTimeOf } from './scan-bits';
import { AreaEditor, useAreas } from './areas-admin';

const errText = (e: unknown) => (e instanceof ApiError ? e.message : (e as Error).message);
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

/** Set up checkpoints: what is checked, when, by whom; print and re-issue stickers (ADR-095). */
export function CheckpointsAdmin() {
  const can = useCan();
  const manage = can('rounds:manage');
  const qc = useQueryClient();
  const confirm = useConfirm();
  const q = useQuery({ queryKey: ['rounds', 'checkpoints'], queryFn: () => get<CheckpointDTO[]>('/rounds/checkpoints') });
  const [editing, setEditing] = useState<CheckpointDTO | 'new' | null>(null);
  const [copyOf, setCopyOf] = useState<CheckpointDTO | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [roomsOpen, setRoomsOpen] = useState(false);
  const [sticker, setSticker] = useState<CheckpointDTO | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['rounds'] });
  const reissue = useMutation({ mutationFn: (id: string) => post<CheckpointDTO>(`/rounds/checkpoints/${id}/reissue`), onSuccess: (c) => { toast.success(`New sticker for ${c.name}: print it and replace the old one`); refresh(); }, onError: (e) => toast.error(errText(e)) });
  const remove = useMutation({ mutationFn: (id: string) => del<{ deleted: boolean }>(`/rounds/checkpoints/${id}`), onSuccess: (r) => { toast.success(r.deleted ? 'Checkpoint deleted' : 'It has scans, so it was switched off instead'); refresh(); }, onError: (e) => toast.error(errText(e)) });
  const bulk = useMutation({
    mutationFn: async (on: boolean) => { for (const id of picked) await patch<CheckpointDTO>(`/rounds/checkpoints/${id}`, { isActive: on }); return on; },
    onSuccess: (on) => { toast.success(`${picked.size} checkpoint${picked.size === 1 ? '' : 's'} ${on ? 'switched on' : 'paused'}`); setPicked(new Set()); refresh(); },
    onError: (e) => { toast.error(errText(e)); refresh(); },
  });
  const print = (ids: string[], layout: 'SHEET' | 'PAGE') => void printDoc(`/v1/admin/rounds/stickers?ids=${ids.join(',')}&layout=${layout}`);
  const list = q.data ?? [];
  const stickerIds = [...picked].filter((id) => list.find((c) => c.id === id)?.kind !== 'DUTY');

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[12.5px] text-fg-muted">{list.length} checkpoint{list.length === 1 ? '' : 's'} · tick several to print their stickers together</p>
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="secondary" icon={<Printer className="size-3.5" />} disabled={!stickerIds.length} onClick={() => print(stickerIds, 'SHEET')}>Print stickers (A4 sheet)</Button>
          <Button size="sm" variant="secondary" icon={<Printer className="size-3.5" />} disabled={!stickerIds.length} onClick={() => print(stickerIds, 'PAGE')}>One per page</Button>
          {manage && picked.size > 0 && <Button size="sm" variant="secondary" icon={<Pause className="size-3.5" />} loading={bulk.isPending && bulk.variables === false} onClick={() => bulk.mutate(false)}>Pause {picked.size}</Button>}
          {manage && picked.size > 0 && <Button size="sm" variant="secondary" icon={<Play className="size-3.5" />} loading={bulk.isPending && bulk.variables === true} onClick={() => bulk.mutate(true)}>Switch on {picked.size}</Button>}
          {manage && <Button size="sm" variant="secondary" icon={<BedDouble className="size-3.5" />} onClick={() => setRoomsOpen(true)}>A checkpoint for every room</Button>}
          {manage && <Button size="sm" variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setEditing('new')}>New checkpoint</Button>}
        </div>
      </div>
      {q.isLoading ? (
        <Skeleton className="h-64" />
      ) : !list.length ? (
        <Empty title="No checkpoints yet" body="Start from one of the ready lists (public toilet, guest room, health club, kitchen, laundry, bar stock, requisitions)." action={manage ? <Button variant="primary" onClick={() => setEditing('new')}>New checkpoint</Button> : undefined} />
      ) : (
        <div className="card hidden overflow-x-auto md:block">
          <table className="w-full min-w-[760px] text-left text-[13px]">
            <thead className="border-b border-line bg-surface-2/40 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
              <tr><th className="w-8 px-3 py-2" /><th className="px-3 py-2">Checkpoint</th><th className="px-3 py-2">Who</th><th className="px-3 py-2">When</th><th className="px-3 py-2">Today</th><th className="px-3 py-2">Last scan</th><th className="px-3 py-2" /></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.map((c) => (
                <tr key={c.id} className={cn('align-middle', !c.isActive && 'opacity-55')}>
                  <td className="px-3 py-2"><input type="checkbox" aria-label={`Pick ${c.name}`} checked={picked.has(c.id)} onChange={(e) => { const n = new Set(picked); if (e.target.checked) n.add(c.id); else n.delete(c.id); setPicked(n); }} /></td>
                  <td className="px-3 py-2">
                    <button type="button" className="text-left font-semibold hover:underline" onClick={() => setEditing(c)} disabled={!manage}>{c.name}</button>{c.options.priority === 'CRITICAL' && <Pill tone="red" className="ml-1.5">Critical</Pill>}
                    <span className="block text-[11.5px] text-fg-muted">{c.code}{c.zone ? ` · ${c.zone}` : ''} · {c.kind === 'DUTY' ? (c.autoSource ? `Duty · ticked from ${c.autoSource === 'STOCK_COUNT' ? 'stock counts' : 'requisitions'}` : 'Duty (no sticker)') : c.kind === 'CLOCK' ? 'Clock in / out' : c.kind === 'SCAN' ? 'Scan only' : `${c.items.length} checks`}{c.roomNumber ? ` · room ${c.roomNumber}` : ''}{c.kind !== 'DUTY' && c.lat === null ? ' · pin set by first scan' : ''}</span>
                  </td>
                  <td className="px-3 py-2">{c.departmentName ?? 'Anyone'}</td>
                  <td className="px-3 py-2 text-[12px]">{c.scheduleText}{!c.needsConfirm && <span className="block text-fg-subtle">No confirmation</span>}</td>
                  <td className="px-3 py-2 tabular text-[12px]">{c.today.due ? `${c.today.done}/${c.today.due} · ${c.today.confirmed} ✓` : '—'}{c.today.missed ? <Pill tone="red" className="ml-1">{c.today.missed} missed</Pill> : null}</td>
                  <td className="px-3 py-2 text-[12px] text-fg-muted">{c.lastScanAt ? dayTimeOf(c.lastScanAt) : '—'}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    {c.kind !== 'DUTY' && <Button size="sm" variant="ghost" icon={<Printer className="size-3" />} onClick={() => print([c.id], 'SHEET')}>Sticker</Button>}
                    {manage && c.kind !== 'DUTY' && (
                      <Button size="sm" variant="ghost" icon={<RefreshCw className="size-3" />} onClick={async () => { if (await confirm({ title: `Re-issue the sticker of ${c.name}?`, body: 'The old sticker stops working at once. Print the new one and put it up.', confirm: 'Re-issue' })) reissue.mutate(c.id); }}>Re-issue</Button>
                    )}
                    {manage && <Button size="sm" variant="ghost" aria-label={`Copy ${c.name}`} icon={<Copy className="size-3" />} onClick={() => setCopyOf(c)}>Copy</Button>}
                    {manage && <Button size="sm" variant="ghost" aria-label={`Delete ${c.name}`} icon={<Trash2 className="size-3.5 text-danger" />} onClick={async () => { if (await confirm({ title: `Delete ${c.name}?`, body: 'If it has scans it is switched off instead, so the history stays.', confirm: 'Delete', danger: true })) remove.mutate(c.id); }} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!q.isLoading && list.length > 0 && (
        <ul className="grid gap-2.5 md:hidden">
          {list.map((c) => (
            <li key={c.id} className={cn('card grid gap-2.5 p-3.5', !c.isActive && 'opacity-60')}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold leading-tight">{c.name}</p>
                  <p className="text-[12px] text-fg-muted">
                    {c.code}{c.zone ? ` · ${c.zone}` : ''} · {c.kind === 'DUTY' ? 'Duty (no sticker)' : c.kind === 'CLOCK' ? 'Clock in / out' : c.kind === 'SCAN' ? 'Scan only' : `${c.items.length} checks`}{c.roomNumber ? ` · room ${c.roomNumber}` : ''}
                  </p>
                </div>
                {c.options.priority === 'CRITICAL' && <Pill tone="red">Critical</Pill>}
                {!c.isActive && <Pill>Off</Pill>}
                {c.today.missed > 0 && <Pill tone="red">{c.today.missed} missed</Pill>}
              </div>
              <p className="text-[12.5px] text-fg-muted">{c.departmentName ?? 'Anyone'} · {c.scheduleText}{!c.needsConfirm ? ' · no confirmation' : ''}</p>
              <p className="text-[12px] text-fg-subtle">{c.today.due ? `Today ${c.today.done}/${c.today.due} done · ${c.today.confirmed} confirmed` : 'Nothing due today'}{c.lastScanAt ? ` · last scan ${dayTimeOf(c.lastScanAt)}` : ''}{c.hasTag ? ' · NFC tag' : ''}</p>
              <div className="flex flex-wrap gap-1.5">
                {manage && <Button size="sm" variant="secondary" icon={<Pencil className="size-3.5" />} onClick={() => setEditing(c)}>Edit</Button>}
                {c.kind !== 'DUTY' && <Button size="sm" variant="secondary" icon={<QrCode className="size-3.5" />} onClick={() => setSticker(c)}>Sticker</Button>}
                {manage && <Button size="sm" variant="ghost" icon={<Copy className="size-3.5" />} onClick={() => setCopyOf(c)}>Copy</Button>}
                {manage && c.kind !== 'DUTY' && <Button size="sm" variant="ghost" icon={<RefreshCw className="size-3.5" />} onClick={async () => { if (await confirm({ title: `Re-issue the sticker of ${c.name}?`, body: 'The old sticker stops working at once. Print the new one and put it up.', confirm: 'Re-issue' })) reissue.mutate(c.id); }}>Re-issue</Button>}
                {manage && <Button size="sm" variant="ghost" aria-label={`Delete ${c.name}`} icon={<Trash2 className="size-3.5 text-danger" />} onClick={async () => { if (await confirm({ title: `Delete ${c.name}?`, body: 'If it has scans it is switched off instead, so the history stays.', confirm: 'Delete', danger: true })) remove.mutate(c.id); }} />}
              </div>
            </li>
          ))}
        </ul>
      )}
      {sticker && <StickerSheet cp={sticker} onClose={() => setSticker(null)} />}
      {roomsOpen && <RoomsDialog onClose={() => setRoomsOpen(false)} onDone={() => { setRoomsOpen(false); refresh(); }} />}
      {editing && <CheckpointEditor cp={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh(); }} />}
      {copyOf && <CheckpointEditor cp={null} copy={copyOf} onClose={() => setCopyOf(null)} onSaved={() => { setCopyOf(null); refresh(); }} />}
    </div>
  );
}

/** The sticker on screen (to read the QR, print, or send the link to whoever prints) — for phones. */
function StickerSheet({ cp, onClose }: { cp: CheckpointDTO; onClose: () => void }) {
  const url = cp.url ?? '';
  // The sticker page is A4 (794 px wide): shrink it to the screen.
  const box = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(0.45);
  useEffect(() => {
    const fit = () => box.current && setK(Math.min(1, box.current.clientWidth / 794));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  const share = async () => {
    try {
      if (navigator.share) await navigator.share({ title: `Sticker: ${cp.name}`, text: `${cp.name} (${cp.code}) duty-round sticker link`, url });
      else await navigator.clipboard.writeText(url).then(() => toast.success('Link copied'));
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast.error((e as Error).message);
    }
  };
  return (
    <Dialog open onClose={onClose} drawer title={cp.name} description={`${cp.code}${cp.zone ? ` · ${cp.zone}` : ''}`}>
      <div className="grid gap-3">
        <div ref={box} className="overflow-hidden rounded-xl border border-line bg-white" style={{ height: 1123 * k }}>
          <iframe title={`Sticker ${cp.code}`} src={`/v1/admin/rounds/stickers?ids=${cp.id}&layout=PAGE`} className="block border-0 bg-white" style={{ width: 794, height: 1123, transform: `scale(${k})`, transformOrigin: 'top left' }} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="primary" size="touch" icon={<Printer className="size-4" />} onClick={() => void printDoc(`/v1/admin/rounds/stickers?ids=${cp.id}&layout=SHEET`)}>Print / PDF</Button>
          <Button size="touch" icon={<Share2 className="size-4" />} onClick={() => void share()}>Share link</Button>
        </div>
        <Button variant="ghost" icon={<Copy className="size-4" />} onClick={() => void navigator.clipboard.writeText(url).then(() => toast.success('Link copied'))}>Copy the sticker link</Button>
        <p className="text-[11.5px] text-fg-subtle">Print it on any printer and stick it at the place. Anyone who scans it still has to be signed in, so the sticker is safe to put up.</p>
      </div>
    </Dialog>
  );
}

/** Who usually does a ready list, matched against the hotel's own department names. */
const PRESET_DEPT: Record<string, RegExp> = {
  'public-toilet': /house ?keep/i,
  'guest-room': /house ?keep/i,
  'health-club': /health|gym|spa/i,
  kitchen: /kitchen/i,
  'cold-room': /kitchen/i,
  laundry: /laundry/i,
  'bar-stock': /bar/i,
  'fire-safety': /secur|mainten/i,
  generator: /mainten|engineer/i,
  'night-patrol': /secur/i,
  lobby: /front|reception/i,
};

const DEFAULT_OPTIONS: CheckpointOptions = { photo: 'OPTIONAL', priority: 'NORMAL', minGapMin: 0, autoWorkOrder: false, noteRequired: false, lateRefused: false };

function CheckpointEditor({ cp, copy, onClose, onSaved }: { cp: CheckpointDTO | null; copy?: CheckpointDTO; onClose: () => void; onSaved: () => void }) {
  const src = cp ?? copy ?? null;
  const [opt, setOpt] = useState<CheckpointOptions>({ ...DEFAULT_OPTIONS, ...(src?.options ?? {}) });
  const deps = useQuery({ queryKey: ['rounds', 'departments'], queryFn: () => get<Pick<HotelDepartmentDTO, 'code' | 'name' | 'isActive'>[]>('/rounds/departments') });
  const templates = useQuery({ queryKey: ['rounds', 'templates'], queryFn: () => get<ChecklistTemplateDTO[]>('/rounds/templates') });
  const [f, setF] = useState({
    name: cp?.name ?? (copy ? `${copy.name} (copy)` : ''),
    code: cp?.code ?? '',
    kind: src?.kind ?? 'CHECKLIST',
    zone: src?.zone ?? '',
    areaId: src?.areaId ?? '',
    departmentCode: src?.departmentCode ?? '',
    needsConfirm: src?.needsConfirm ?? true,
    isActive: src?.isActive ?? true,
    radiusM: String(src?.radiusM ?? 40),
    offRadius: src?.offRadius ?? 'FLAG',
    requireTap: cp?.requireTap ?? false,
    roomId: cp?.roomId ?? '',
    autoSource: src?.autoSource ?? '',
    autoDepartment: src?.autoDepartment ?? '',
  });
  const rooms = useQuery({ queryKey: ['rounds', 'rooms'], queryFn: () => get<{ name: string; rooms: { id: string; number: string; isActive: boolean }[] }[]>('/rounds/rooms') });
  const [items, setItems] = useState<CheckItem[]>((src?.items ?? []).map((i) => ({ ...i })));
  const [sch, setSch] = useState<RoundSchedule>(src?.schedule ?? { mode: 'EVERY', everyMin: 60, from: '07:00', to: '19:00', days: ALL_DAYS, onTimeMin: 10, lateMin: 20 });
  const [resetPin, setResetPin] = useState(false);
  const [tplName, setTplName] = useState('');
  const areas = useAreas();
  const [newArea, setNewArea] = useState(false);
  const area = areas.data?.find((a) => a.id === f.areaId);
  const autoCode = checkpointCodeOf(f.name || 'Point', area?.code, area?.name);
  const pickArea = (id: string) => {
    if (id === '__new') return setNewArea(true);
    const a = areas.data?.find((x) => x.id === id);
    setF((v) => ({ ...v, areaId: id, zone: a?.name ?? '', departmentCode: v.departmentCode || a?.departmentCode || '' }));
  };
  const pickRoom = (id: string) => {
    const r = rooms.data?.flatMap((t) => t.rooms).find((x) => x.id === id);
    const was = rooms.data?.flatMap((t) => t.rooms).find((x) => x.id === f.roomId);
    setF((v) => ({ ...v, roomId: id, name: r && (!v.name.trim() || (was && v.name === `Room ${was.number}`)) ? `Room ${r.number}` : v.name }));
    if (r && !items.length) setItems((PRESETS.find((p) => p.key === 'guest-room')?.items ?? []).map((i) => ({ ...i })));
  };

  const start = (key: string) => {
    const p = PRESETS.find((x) => x.key === key);
    if (p) {
      setItems(p.items.map((i) => ({ ...i })));
      setSch(p.schedule);
      setOpt({ ...DEFAULT_OPTIONS, ...(p.options ?? {}) });
      const dep = PRESET_DEPT[p.key] ? deps.data?.find((d) => d.isActive !== false && (PRESET_DEPT[p.key]!.test(d.name) || PRESET_DEPT[p.key]!.test(d.code))) : undefined;
      const near = (a: string, b: string) => a.toLowerCase().includes(b.toLowerCase()) || b.toLowerCase().includes(a.toLowerCase());
      const ar = [p.name, p.zone].filter((x): x is string => !!x).map((x) => areas.data?.find((a) => a.isActive && near(a.name, x))).find(Boolean);
      setF((v) => ({ ...v, kind: p.kind, name: v.name || p.name, ...(ar && !v.areaId ? { areaId: ar.id, zone: ar.name } : {}), departmentCode: v.departmentCode || dep?.code || ar?.departmentCode || '', autoSource: p.autoSource ?? '', autoDepartment: p.autoDepartment ?? '', needsConfirm: p.needsConfirm ?? true }));
      return;
    }
    const t = templates.data?.find((x) => x.id === key);
    if (t) setItems(t.items.map((i) => ({ ...i })));
  };

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: f.name.trim(),
        code: f.code.trim().toUpperCase() || undefined,
        areaId: f.areaId || null,
        kind: f.kind,
        zone: f.zone.trim() || undefined,
        departmentCode: f.departmentCode || undefined,
        items: f.kind === 'SCAN' || f.kind === 'CLOCK' ? [] : items,
        roomId: f.roomId || null,
        autoSource: f.kind === 'DUTY' && f.autoSource ? (f.autoSource as 'STOCK_COUNT' | 'REQUISITION') : null,
        autoDepartment: f.kind === 'DUTY' && f.autoSource ? f.autoDepartment || null : null,
        schedule: sch,
        options: { ...opt, instructions: opt.instructions?.trim() || undefined },
        radiusM: Number(f.radiusM) || 40,
        offRadius: f.offRadius,
        needsConfirm: f.needsConfirm,
        requireTap: f.kind !== 'DUTY' && f.requireTap,
        isActive: f.isActive,
        ...(resetPin ? { resetLocation: true } : {}),
      };
      return cp ? patch<CheckpointDTO>(`/rounds/checkpoints/${cp.id}`, { ...body, zone: body.zone ?? null, departmentCode: body.departmentCode ?? null }) : post<CheckpointDTO>('/rounds/checkpoints', body);
    },
    onSuccess: (c) => { toast.success(cp ? 'Saved' : `${c.name} added — print its sticker from the list`); onSaved(); },
    onError: (e) => toast.error(errText(e)),
  });
  const saveTpl = useMutation({
    mutationFn: () => post<ChecklistTemplateDTO>('/rounds/templates', { name: tplName.trim(), items }),
    onSuccess: () => { toast.success('Checklist saved for other checkpoints'); setTplName(''); void templates.refetch(); },
    onError: (e) => toast.error(errText(e)),
  });

  const ok = f.name.trim().length >= 2 && /^([A-Za-z0-9-]{2,30})?$/.test(f.code.trim()) && (f.kind !== 'CHECKLIST' || items.length > 0) && (f.kind === 'SCAN' || f.kind === 'CLOCK' || items.every((i) => i.label.trim().length >= 2));
  const setItem = (i: number, p: Partial<CheckItem>) => setItems(items.map((x, k) => (k === i ? { ...x, ...p } : x)));

  return (
    <Dialog open onClose={onClose} size="xl" title={cp ? `Edit ${cp.name}` : copy ? `Copy of ${copy.name}` : 'New checkpoint'} description="Where it is, what is checked, when and by whom. The sticker stays valid when you change any of this."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} disabled={!ok} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid gap-5">
        {!cp && !copy && (
          <SelectInput label="Start from a ready list (optional)" value="" onChange={(e) => e.target.value && start(e.target.value)}>
            <option value="">— Choose —</option>
            {PRESETS.map((p) => <option key={p.key} value={p.key}>{p.name}{p.kind === 'DUTY' ? ' (duty)' : ''}</option>)}
            {templates.data?.map((t) => <option key={t.id} value={t.id}>Saved: {t.name}</option>)}
          </SelectInput>
        )}

        <section className="grid gap-3 sm:grid-cols-2">
          <TextInput label="Name (what staff see)" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Gents toilet · Ground floor" />
          <TextInput label="Code (printed on the sticker)" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '') })} placeholder={cp ? cp.code : `${autoCode} (automatic)`} hint={cp ? undefined : 'Leave empty: made from the area and the name'} />
          <SelectInput label="Area" value={f.areaId} onChange={(e) => pickArea(e.target.value)} hint={!f.areaId && f.zone ? `Was typed as “${f.zone}”: pick its area` : !areas.data?.length ? 'Add areas in the Areas tab, or here' : undefined}>
            <option value="">No area</option>
            {areas.data?.filter((a) => a.isActive || a.id === f.areaId).map((a) => <option key={a.id} value={a.id}>{a.name} ({a.code})</option>)}
            <option value="__new">+ New area…</option>
          </SelectInput>
          <SelectInput label="Done by" value={f.departmentCode} onChange={(e) => setF({ ...f, departmentCode: e.target.value })}>
            <option value="">Anyone on duty</option>
            {deps.data?.filter((d) => d.isActive !== false).map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
          </SelectInput>
          <div className="grid gap-1.5 sm:col-span-2">
            <span className="text-[12px] font-medium">Type</span>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {([['CHECKLIST', 'Scan + checklist'], ['SCAN', 'Scan only'], ['DUTY', 'Duty (no place)'], ['CLOCK', 'Clock in / out']] as const).map(([k, l]) => (
                <button key={k} type="button" onClick={() => setF({ ...f, kind: k })} className={cn('rounded-xl border px-3 py-2 text-[12.5px] font-semibold', f.kind === k ? 'border-fg bg-fg text-bg' : 'border-line-strong text-fg-muted')}>{l}</button>
              ))}
            </div>
            {f.kind === 'DUTY' && <p className="text-[12px] text-fg-muted">A duty has no sticker: staff mark it done from their rounds list (e.g. “Bar stock taken”). A manager still confirms it.</p>}
            {f.kind === 'CLOCK' && <p className="text-[12px] text-fg-muted">For the staff entrance: a scan clocks the person in on today’s roster shift (late if more than 10 minutes after its start), the next one clocks them out. The roster’s attendance fills itself.</p>}
          </div>
          {f.kind === 'DUTY' && (
            <>
              <SelectInput label="Tick it automatically" value={f.autoSource} onChange={(e) => setF({ ...f, autoSource: e.target.value })}>
                <option value="">No — staff mark it done</option>
                <option value="STOCK_COUNT">When a stock count is closed in Inventory</option>
                <option value="REQUISITION">When a requisition is raised</option>
              </SelectInput>
              {f.autoSource ? (
                <SelectInput label="…from this department" value={f.autoDepartment} onChange={(e) => setF({ ...f, autoDepartment: e.target.value })}>
                  <option value="">Any department</option>
                  {[['BAR', 'Bar'], ['KITCHEN', 'Kitchen'], ['HOUSEKEEPING', 'Housekeeping'], ['HEALTH_CLUB', 'Health club'], ['FRONT_DESK', 'Front desk'], ['CONFERENCE', 'Conference'], ['MAINTENANCE', 'Maintenance'], ['ENERGY_UTILITIES', 'Energy & utilities'], ['ADMIN_GENERAL', 'Admin']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </SelectInput>
              ) : <span />}
            </>
          )}
          {(f.kind === 'CHECKLIST' || f.kind === 'SCAN') && (
            <SelectInput label="Guest room (optional)" value={f.roomId} onChange={(e) => pickRoom(e.target.value)} hint={f.roomId ? 'A scan marks the room’s cleaning task done; the manager’s confirmation is its inspection.' : undefined}>
              <option value="">Not a guest room</option>
              {rooms.data?.flatMap((t) => t.rooms.filter((r) => r.isActive).map((r) => <option key={r.id} value={r.id}>Room {r.number} · {t.name}</option>))}
            </SelectInput>
          )}
        </section>

        {f.kind !== 'SCAN' && f.kind !== 'CLOCK' && (
          <section className="grid gap-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[13px] font-semibold">Checklist ({items.length})</p>
              <Button size="sm" variant="secondary" icon={<Plus className="size-3.5" />} onClick={() => setItems([...items, { id: `i${Date.now().toString(36)}`, label: '', type: 'YES_NO', required: true, alertOn: ['NO'], options: [] }])}>Add item</Button>
            </div>
            {items.map((it, i) => (
              <div key={it.id} className="grid gap-2 rounded-xl border border-line p-2.5 sm:grid-cols-[1fr_9rem_auto] sm:items-end">
                <TextInput label={`Item ${i + 1}`} value={it.label} onChange={(e) => setItem(i, { label: e.target.value })} placeholder="Floor mopped" />
                <SelectInput label="Answer" value={it.type} onChange={(e) => { const t = e.target.value as CheckItem['type']; setItem(i, t === 'CHOICE' ? { type: t, options: ['Good', 'Fair', 'Bad'], alertOn: ['Bad'] } : t === 'RATING' ? { type: t, options: [], alertOn: ['1', '2'] } : { type: t, alertOn: t === 'YES_NO' ? ['NO'] : [], options: [] }); }}>
                  <option value="YES_NO">Yes / No</option><option value="RATING">Rating 1–5</option><option value="NUMBER">Number</option><option value="CHOICE">Choice</option><option value="TEXT">Text</option>
                </SelectInput>
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" aria-label="Move up" disabled={i === 0} icon={<ArrowUp className="size-3.5" />} onClick={() => { const n = [...items]; [n[i - 1], n[i]] = [n[i]!, n[i - 1]!]; setItems(n); }} />
                  <Button size="sm" variant="ghost" aria-label="Remove" icon={<X className="size-3.5" />} onClick={() => setItems(items.filter((_, k) => k !== i))} />
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[12px] sm:col-span-3">
                  <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={it.required} onChange={(e) => setItem(i, { required: e.target.checked })} /> Required</label>
                  {it.type === 'YES_NO' && (
                    <label className="inline-flex items-center gap-1.5">Problem when
                      <select className="input !min-h-7 !w-24 !py-0.5 text-[12px]" value={it.alertOn[0] ?? ''} onChange={(e) => setItem(i, { alertOn: e.target.value ? [e.target.value] : [] })}><option value="NO">No</option><option value="YES">Yes</option><option value="">Never</option></select>
                    </label>
                  )}
                  {it.type === 'RATING' && (
                    <label className="inline-flex items-center gap-1.5">Problem at or below
                      <select className="input !min-h-7 !w-20 !py-0.5 text-[12px]" value={String(it.alertOn.length)} onChange={(e) => setItem(i, { alertOn: ['1', '2', '3', '4'].slice(0, Number(e.target.value)) })}><option value="0">Never</option><option value="1">1</option><option value="2">2</option><option value="3">3</option><option value="4">4</option></select>
                    </label>
                  )}
                  {it.type === 'NUMBER' && (
                    <>
                      <label className="inline-flex items-center gap-1">Min <input className="input !min-h-7 !w-16 !py-0.5 text-[12px]" inputMode="decimal" value={it.min ?? ''} onChange={(e) => setItem(i, { min: e.target.value === '' ? undefined : Number(e.target.value) })} /></label>
                      <label className="inline-flex items-center gap-1">Max <input className="input !min-h-7 !w-16 !py-0.5 text-[12px]" inputMode="decimal" value={it.max ?? ''} onChange={(e) => setItem(i, { max: e.target.value === '' ? undefined : Number(e.target.value) })} /></label>
                      <label className="inline-flex items-center gap-1">Unit <input className="input !min-h-7 !w-16 !py-0.5 text-[12px]" value={it.unit ?? ''} onChange={(e) => setItem(i, { unit: e.target.value })} /></label>
                    </>
                  )}
                  {it.type === 'CHOICE' && (
                    <>
                      <label className="inline-flex items-center gap-1">Options <input className="input !min-h-7 !w-48 !py-0.5 text-[12px]" value={it.options.join(', ')} onChange={(e) => setItem(i, { options: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} /></label>
                      <label className="inline-flex items-center gap-1">Problem when <input className="input !min-h-7 !w-32 !py-0.5 text-[12px]" value={it.alertOn.join(', ')} onChange={(e) => setItem(i, { alertOn: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} /></label>
                    </>
                  )}
                  <label className="inline-flex min-w-0 flex-1 items-center gap-1">Help <input className="input !min-h-7 min-w-0 flex-1 !py-0.5 text-[12px]" maxLength={200} placeholder="How to check it (optional)" value={it.hint ?? ''} onChange={(e) => setItem(i, { hint: e.target.value })} /></label>
                </div>
              </div>
            ))}
            {items.length > 0 && (
              <div className="flex flex-wrap items-end gap-2">
                <TextInput label="Save this list for other checkpoints" value={tplName} onChange={(e) => setTplName(e.target.value)} placeholder="Toilet cleaning" />
                <Button size="sm" variant="secondary" loading={saveTpl.isPending} disabled={tplName.trim().length < 2 || items.some((i) => i.label.trim().length < 2)} onClick={() => saveTpl.mutate()}>Save list</Button>
              </div>
            )}
          </section>
        )}

        <ScheduleEditor value={sch} onChange={setSch} />

        <section className="grid gap-3 sm:grid-cols-2">
          <p className="text-[13px] font-semibold sm:col-span-2">Rules for staff</p>
          <div className="sm:col-span-2"><TextArea rows={2} label="Instructions (shown before they start)" maxLength={800} value={opt.instructions ?? ''} onChange={(e) => setOpt({ ...opt, instructions: e.target.value })} placeholder="e.g. Check both cubicles and the hand dryer. Restock from the cleaners’ store." /></div>
          {f.kind !== 'DUTY' && (
            <SelectInput label="Photo of the person" value={opt.photo} onChange={(e) => setOpt({ ...opt, photo: e.target.value as CheckpointOptions['photo'] })}>
              <option value="OPTIONAL">Taken if the camera allows (flagged if missing)</option>
              <option value="REQUIRED">Required: no photo, no scan</option>
              <option value="OFF">No photo</option>
            </SelectInput>
          )}
          <SelectInput label="Priority" value={opt.priority} onChange={(e) => setOpt({ ...opt, priority: e.target.value as CheckpointOptions['priority'] })} hint={opt.priority === 'CRITICAL' ? 'A missed round is alerted as CRITICAL' : undefined}>
            <option value="NORMAL">Normal</option>
            <option value="CRITICAL">Critical (fire exits, gas, generator…)</option>
          </SelectInput>
          <SelectInput label="A second visit counts as too soon within" value={String(opt.minGapMin)} onChange={(e) => setOpt({ ...opt, minGapMin: Number(e.target.value) })} hint="Catches scanning twice to fill the board">
            {[0, 5, 10, 15, 30, 45, 60, 120].map((m) => <option key={m} value={m}>{m ? `${m} minutes (flagged)` : 'Off'}</option>)}
          </SelectInput>
          <div className="grid gap-2 sm:col-span-2">
            {f.kind !== 'SCAN' && f.kind !== 'CLOCK' && <Switch label="Problems go to maintenance automatically" hint="A failed check opens a job without asking the person" checked={opt.autoWorkOrder} onChange={(v) => setOpt({ ...opt, autoWorkOrder: v })} />}
            <Switch label="A note is required on every visit" checked={opt.noteRequired} onChange={(v) => setOpt({ ...opt, noteRequired: v })} />
            {sch.mode !== 'ANY' && <Switch label="Refuse late scans" hint="Off: late scans count as late. On: they are refused and the round shows as missed." checked={opt.lateRefused} onChange={(v) => setOpt({ ...opt, lateRefused: v })} />}
          </div>
        </section>

        <section className="grid gap-3 sm:grid-cols-2">
          {f.kind !== 'DUTY' && (
            <>
              <TextInput label="Counts as “at the place” within (metres)" inputMode="numeric" value={f.radiusM} onChange={(e) => setF({ ...f, radiusM: e.target.value.replace(/\D/g, '') })} hint="25–40 m suits most buildings; GPS indoors can drift" />
              <SelectInput label="A scan further away" value={f.offRadius} onChange={(e) => setF({ ...f, offRadius: e.target.value as 'FLAG' | 'REFUSE' })}>
                <option value="FLAG">Accept and flag it (recommended)</option>
                <option value="REFUSE">Refuse it</option>
              </SelectInput>
              {cp && (
                <p className="flex items-center gap-2 text-[12.5px] text-fg-muted sm:col-span-2">
                  <MapPin className="size-4" /> {cp.lat !== null ? `Pin set (${cp.lat.toFixed(5)}, ${cp.lng?.toFixed(5)})` : 'No pin yet: the first scan with good GPS sets it.'}
                  {cp.lat !== null && <label className="ml-2 inline-flex items-center gap-1.5"><input type="checkbox" checked={resetPin} onChange={(e) => setResetPin(e.target.checked)} /> Clear it (sticker moved)</label>}
                </p>
              )}
            </>
          )}
          {f.kind !== 'DUTY' && <NfcSection cp={cp} requireTap={f.requireTap} onRequire={(v) => setF({ ...f, requireTap: v })} />}
          <Switch label="A manager confirms each visit at the place" hint="The client’s rule. Switch off only for e.g. a clock-in point." checked={f.needsConfirm} onChange={(v) => setF({ ...f, needsConfirm: v })} />
          <Switch label="Active" hint="Off: stops the rounds, keeps the history" checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} />
        </section>
      </div>
      {newArea && <AreaEditor area={null} onClose={() => setNewArea(false)} onSaved={(a) => { setNewArea(false); void areas.refetch(); setF((v) => ({ ...v, areaId: a.id, zone: a.name, departmentCode: v.departmentCode || a.departmentCode || '' })); }} />}
    </Dialog>
  );
}

function ScheduleEditor({ value, onChange }: { value: RoundSchedule; onChange: (s: RoundSchedule) => void }) {
  const mode = value.mode;
  const days = mode === 'ANY' ? ALL_DAYS : value.days;
  const win = mode === 'ANY' ? { onTimeMin: 10, lateMin: 20 } : { onTimeMin: value.onTimeMin, lateMin: value.lateMin };
  const setMode = (m: RoundSchedule['mode']) =>
    onChange(m === 'ANY' ? { mode: 'ANY' } : m === 'AT' ? { mode: 'AT', times: ['08:00', '13:00', '18:00'], days, ...win } : { mode: 'EVERY', everyMin: 60, from: '07:00', to: '19:00', days, ...win });
  return (
    <section className="grid gap-2.5">
      <p className="text-[13px] font-semibold">When</p>
      <div className="grid grid-cols-3 gap-1.5">
        {([['EVERY', 'Every … minutes'], ['AT', 'At set times'], ['ANY', 'Any time']] as const).map(([k, l]) => (
          <button key={k} type="button" onClick={() => setMode(k)} className={cn('rounded-xl border px-3 py-2 text-[12.5px] font-semibold', mode === k ? 'border-fg bg-fg text-bg' : 'border-line-strong text-fg-muted')}>{l}</button>
        ))}
      </div>
      {value.mode === 'EVERY' && (
        <div className="grid grid-cols-3 gap-2">
          <SelectInput label="Every" value={String(value.everyMin)} onChange={(e) => onChange({ ...value, everyMin: Number(e.target.value) })}>
            {[15, 30, 45, 60, 90, 120, 180, 240].map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} h`}</option>)}
          </SelectInput>
          <TextInput label="From" type="time" value={value.from} onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })} />
          <TextInput label="To" type="time" value={value.to} onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })} hint={value.to <= value.from ? 'Runs past midnight (night round)' : undefined} />
        </div>
      )}
      {value.mode === 'AT' && (
        <TextInput label="Times (comma-separated)" value={value.times.join(', ')} onChange={(e) => { const t = e.target.value.split(',').map((x) => x.trim()).filter((x) => /^([01]\d|2[0-3]):[0-5]\d$/.test(x)); if (t.length) onChange({ ...value, times: t }); }} hint="e.g. 07:00, 12:30, 17:00" />
      )}
      {value.mode !== 'ANY' && (
        <>
          <div className="flex flex-wrap gap-1">
            {DAYS.map((d, i) => (
              <button key={d} type="button" onClick={() => { const set = new Set(value.days); if (set.has(i)) set.delete(i); else set.add(i); if (set.size) onChange({ ...value, days: [...set].sort() }); }} className={cn('rounded-lg border px-2.5 py-1 text-[12px] font-semibold', value.days.includes(i) ? 'border-fg bg-fg text-bg' : 'border-line-strong text-fg-muted')}>{d}</button>
            ))}
          </div>
          <DuePreview value={value} />
          <div className="grid grid-cols-2 gap-2">
            <TextInput label="Only from (optional)" type="date" value={value.startDate ?? ''} onChange={(e) => onChange({ ...value, startDate: e.target.value || undefined })} />
            <TextInput label="Until (optional)" type="date" value={value.endDate ?? ''} onChange={(e) => onChange({ ...value, endDate: e.target.value || undefined })} hint="For seasonal points" />
          </div>
          <SkipDates value={value.skipDates ?? []} onChange={(d) => onChange({ ...value, skipDates: d })} />
          <div className="grid grid-cols-2 gap-2">
            <TextInput label="On time if within ± minutes" inputMode="numeric" value={String(value.onTimeMin)} onChange={(e) => onChange({ ...value, onTimeMin: Math.max(1, Number(e.target.value.replace(/\D/g, '')) || 1) })} />
            <TextInput label="Late up to (minutes after); then missed" inputMode="numeric" value={String(value.lateMin)} onChange={(e) => onChange({ ...value, lateMin: Math.max(1, Number(e.target.value.replace(/\D/g, '')) || 1) })} />
          </div>
        </>
      )}
    </section>
  );
}

/** The rounds a schedule makes in a day, so the person setting it sees what staff will face. */
function DuePreview({ value }: { value: Exclude<RoundSchedule, { mode: 'ANY' }> }) {
  let times: string[] = [];
  if (value.mode === 'AT') times = [...new Set(value.times)].sort();
  else {
    const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    const a = toMin(value.from);
    let b = toMin(value.to);
    if (b <= a) b += 1440;
    for (let m = a; m <= b && times.length < 200; m += value.everyMin) times.push(`${String(Math.floor((m % 1440) / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  }
  const days = value.days.length;
  return (
    <p className="rounded-xl bg-surface-2 px-3 py-2 text-[12px] text-fg-muted">
      <span className="font-semibold text-fg">{times.length} round{times.length === 1 ? '' : 's'} a day</span>, {times.length * days} a week{times.length ? `: ${times.slice(0, 12).join(', ')}${times.length > 12 ? ` … ${times[times.length - 1]}` : ''}` : ''}
    </p>
  );
}

function SkipDates({ value, onChange }: { value: string[]; onChange: (d: string[]) => void }) {
  const [d, setD] = useState('');
  return (
    <div className="grid gap-1.5">
      <div className="flex items-end gap-2">
        <TextInput label="No rounds on (holidays, closures)" type="date" value={d} onChange={(e) => setD(e.target.value)} />
        <Button size="sm" variant="secondary" disabled={!d || value.includes(d) || value.length >= 60} onClick={() => { onChange([...value, d].sort()); setD(''); }}>Add date</Button>
      </div>
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {value.map((x) => (
            <button key={x} type="button" className="inline-flex items-center gap-1 rounded-lg border border-line-strong px-2 py-0.5 text-[12px]" onClick={() => onChange(value.filter((y) => y !== x))} aria-label={`Remove ${x}`}>{x} <X className="size-3" /></button>
          ))}
        </div>
      )}
    </div>
  );
}

/** One checkpoint per guest room with the guest-room checklist; rooms that already have one are left alone. */
function RoomsDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const deps = useQuery({ queryKey: ['rounds', 'departments'], queryFn: () => get<Pick<HotelDepartmentDTO, 'code' | 'name' | 'isActive'>[]>('/rounds/departments') });
  const preset = PRESETS.find((p) => p.key === 'guest-room')!;
  const [dept, setDept] = useState('');
  const m = useMutation({
    mutationFn: () => post<{ created: number; skipped: number }>('/rounds/checkpoints/rooms', { items: preset.items, schedule: { mode: 'ANY' }, departmentCode: dept || undefined, needsConfirm: true }),
    onSuccess: (r) => { toast.success(`${r.created} room checkpoint${r.created === 1 ? '' : 's'} added${r.skipped ? ` · ${r.skipped} room${r.skipped === 1 ? '' : 's'} already had one` : ''}. Print their stickers from the list.`); onDone(); },
    onError: (e) => toast.error(errText(e)),
  });
  return (
    <Dialog open onClose={onClose} size="sm" title="A checkpoint for every guest room"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={m.isPending} onClick={() => m.mutate()}>Add them</Button></>}>
      <div className="grid gap-3 text-[13px]">
        <p>Each room gets its own sticker (code <b>RM-101</b>…) with the guest-room checklist: {preset.items.map((i) => i.label.toLowerCase()).join(', ')}.</p>
        <p className="text-fg-muted">The attendant scans it when the room is done — the room’s cleaning task is marked clean. The manager’s confirmation at the room is its inspection; a rejection sends it back to be cleaned.</p>
        <SelectInput label="Done by" value={dept} onChange={(e) => setDept(e.target.value)}>
          <option value="">Anyone on duty</option>
          {deps.data?.filter((d) => d.isActive !== false).map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
        </SelectInput>
      </div>
    </Dialog>
  );
}

/** Bind an NFC tag to a saved checkpoint, and require the tap for critical ones. */
function NfcSection({ cp, requireTap, onRequire }: { cp: CheckpointDTO | null; requireTap: boolean; onRequire: (v: boolean) => void }) {
  const qc = useQueryClient();
  const [hasTag, setHasTag] = useState(cp?.hasTag ?? false);
  const [busy, setBusy] = useState(false);
  const save = async (serial: string | null) => {
    await post(`/rounds/checkpoints/${cp!.id}/tag`, { serial });
    setHasTag(!!serial);
    if (!serial) onRequire(false);
    void qc.invalidateQueries({ queryKey: ['rounds'] });
  };
  const write = async () => {
    setBusy(true);
    try {
      await save(await writeTag(cp!.url!));
      toast.success('Tag written and bound. Stick it at the place.');
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-2 rounded-xl border border-line p-3 sm:col-span-2">
      <p className="text-[13px] font-semibold">NFC tag <span className="font-normal text-fg-muted">(for critical points: a photo of a tag can’t be used from elsewhere)</span></p>
      {!cp ? (
        <p className="text-[12.5px] text-fg-muted">Save the checkpoint first, then open it again to write its tag.</p>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
          {hasTag ? <Pill tone="green" dot>Tag bound</Pill> : <Pill tone="neutral">No tag</Pill>}
          {nfcAvailable() ? (
            <Button size="sm" variant="secondary" loading={busy} onClick={() => void write()}>{busy ? 'Hold a tag to the phone…' : hasTag ? 'Write a new tag' : 'Write a tag'}</Button>
          ) : (
            <span className="text-fg-muted">Open this on an Android phone with NFC (Chrome) to write the tag.</span>
          )}
          {hasTag && <Button size="sm" variant="ghost" onClick={() => void save(null).catch((e) => toast.error(errText(e)))}>Remove tag</Button>}
        </div>
      )}
      <Switch label="Require the tap (the QR alone is refused)" hint={hasTag ? 'Staff and managers need an Android phone with NFC at this point; iPhones cannot.' : 'Bind a tag first'} checked={requireTap} onChange={(v) => hasTag && onRequire(v)} />
    </div>
  );
}
