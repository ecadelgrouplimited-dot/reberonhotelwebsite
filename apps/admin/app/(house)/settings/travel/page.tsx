'use client';
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowDown, ArrowUp, MapPin, Plus, Trash2 } from 'lucide-react';
import { type TravelRoute } from '@reberon/contracts';
import { ApiError, get, patch } from '@/lib/api';
import { useCan } from '@/lib/providers';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Empty, PageHeader, Skeleton } from '@/components/ui/bits';
import { TextArea, TextInput } from '@/components/ui/field';
import { useConfirm } from '@/components/ui/confirm';

type Settings = Record<string, { value: unknown; group: string }>;
/** Form state keeps aliases and distance as text so typing is natural. */
type Row = Omit<TravelRoute, 'aliases' | 'distanceKm'> & { aliases: string; distanceKm: string };

const toRow = (r: TravelRoute): Row => ({ ...r, aliases: (r.aliases ?? []).join(', '), distanceKm: r.distanceKm == null ? '' : String(r.distanceKm) });
const fromRow = (r: Row) => ({
  name: r.name.trim(),
  aliases: r.aliases.split(',').map((s) => s.trim()).filter((s) => s.length >= 2),
  distanceKm: r.distanceKm.trim() ? Number(r.distanceKm) : null,
  driveTime: r.driveTime?.trim() || null,
  leaveBy: r.leaveBy?.trim() || null,
  advice: r.advice?.trim() || null,
  roadNotes: r.roadNotes?.trim() || null,
  stops: r.stops?.trim() || null,
  transport: r.transport?.trim() || null,
});
const blank: Row = { name: '', aliases: '', distanceKm: '', driveTime: null, leaveBy: null, advice: null, roadNotes: null, stops: null, transport: null };

export default function TravelRoutesPage() {
  const qc = useQueryClient();
  const can = useCan();
  const confirm = useConfirm();
  const edit = can('settings:write');
  const { data } = useQuery({ queryKey: ['settings'], queryFn: () => get<Settings>('/settings') });
  const saved = (data?.['travel.routes']?.value as TravelRoute[] | undefined) ?? [];
  const [rows, setRows] = useState<Row[] | null>(null);
  const [open, setOpen] = useState(0);
  useEffect(() => { if (data && rows === null) setRows(saved.map(toRow)); }, [data, rows, saved]);

  const out = (rows ?? []).map(fromRow);
  const dirty = rows !== null && JSON.stringify(out) !== JSON.stringify(saved.map((r) => fromRow(toRow(r))));
  const bad = out.findIndex((r) => r.name.length < 2 || (r.distanceKm != null && !Number.isInteger(r.distanceKm)));

  const save = useMutation({
    mutationFn: () => patch<Settings>('/settings', { 'travel.routes': out }),
    onSuccess: (d) => { qc.setQueryData(['settings'], d); setRows(((d['travel.routes']?.value as TravelRoute[]) ?? []).map(toRow)); toast.success('Saved. New confirmations use these directions.'); },
    onError: (e) => toast.error(e instanceof ApiError ? (e.errors[0] ? `${e.errors[0].path ?? ''} ${e.errors[0].message}`.trim() : e.message) : 'Could not save'),
  });

  const set = (i: number, p: Partial<Row>) => setRows((rs) => rs!.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const move = (i: number, d: -1 | 1) => setRows((rs) => { const a = [...rs!]; const [x] = a.splice(i, 1); a.splice(i + d, 0, x!); setOpen(i + d); return a; });

  return (
    <div className="fade-in">
      <PageHeader
        title="Travel routes"
        crumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Travel routes' }]}
        description="When a guest says where they are travelling from, the booking confirmation and the day-before message give them the matching directions: distance, drive time, when to leave, road notes and how to come without a car."
        actions={edit && (
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" icon={<Plus className="size-3.5" />} onClick={() => { setRows((rs) => [...(rs ?? []), { ...blank }]); setOpen(rows?.length ?? 0); }}>Add a route</Button>
            <Button size="sm" variant="primary" disabled={!dirty || bad >= 0} loading={save.isPending} onClick={() => save.mutate()}>{dirty ? 'Save routes' : 'All saved'}</Button>
          </div>
        )}
      />
      {!rows ? (
        <Skeleton className="h-96" />
      ) : !rows.length ? (
        <Empty icon={<MapPin className="size-5" />} title="No routes yet" body="Add the towns most guests come from. The website booking form suggests them, and messages use the directions you write here." />
      ) : (
        <div className="grid gap-3">
          {rows.map((r, i) => (
            <div key={i} className="card overflow-hidden">
              <button type="button" onClick={() => setOpen(open === i ? -1 : i)} className="flex w-full items-center gap-3 px-5 py-3.5 text-left hover:bg-surface-2/50">
                <MapPin className="size-4 text-fg-subtle" />
                <span className={cn('font-medium', !r.name && 'text-fg-subtle')}>{r.name || 'New route'}</span>
                <span className="text-[12.5px] text-fg-muted">{[r.distanceKm && `${r.distanceKm} km`, r.driveTime, r.leaveBy && `leave by ${r.leaveBy}`].filter(Boolean).join(' · ')}</span>
                {i === bad && <span className="text-[12px] text-danger">needs a name</span>}
              </button>
              {open === i && (
                <div className="grid gap-4 border-t border-line p-5">
                  <div className="grid items-start gap-4 md:grid-cols-[1fr_1.4fr]">
                    <TextInput label="Town or place" value={r.name} onChange={(e) => set(i, { name: e.target.value })} disabled={!edit} placeholder="Mbale" />
                    <TextInput label="Also matches" value={r.aliases} onChange={(e) => set(i, { aliases: e.target.value })} disabled={!edit} placeholder="Mbale city, Mbale town" hint="Other ways guests write it, separated by commas." />
                  </div>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <TextInput label="Distance (km)" inputMode="numeric" value={r.distanceKm} onChange={(e) => set(i, { distanceKm: e.target.value.replace(/\D/g, '') })} disabled={!edit} placeholder="64" />
                    <TextInput label="Drive time" value={r.driveTime ?? ''} onChange={(e) => set(i, { driveTime: e.target.value })} disabled={!edit} placeholder="About 1 h 30 min" />
                    <TextInput label="Leave by" value={r.leaveBy ?? ''} onChange={(e) => set(i, { leaveBy: e.target.value })} disabled={!edit} placeholder="15:00 to arrive in daylight" />
                  </div>
                  <TextArea label="Advice for the guest" rows={3} value={r.advice ?? ''} onChange={(e) => set(i, { advice: e.target.value })} disabled={!edit} placeholder="Take the Mbale–Sironko–Kapchorwa road. The last climb has sharp bends, so plan to arrive before dark." />
                  <div className="grid gap-4 md:grid-cols-3">
                    <TextArea label="Road notes" rows={2} value={r.roadNotes ?? ''} onChange={(e) => set(i, { roadNotes: e.target.value })} disabled={!edit} placeholder="Tarmac all the way; fog after 6 pm" />
                    <TextArea label="Good stops" rows={2} value={r.stops ?? ''} onChange={(e) => set(i, { stops: e.target.value })} disabled={!edit} placeholder="Sipi Falls viewpoint" />
                    <TextArea label="Without a car" rows={2} value={r.transport ?? ''} onChange={(e) => set(i, { transport: e.target.value })} disabled={!edit} placeholder="Taxis leave Mbale taxi park for Kapchorwa all day" />
                  </div>
                  {edit && (
                    <div className="flex flex-wrap gap-2 border-t border-line pt-4">
                      <Button size="sm" variant="ghost" icon={<ArrowUp className="size-3.5" />} disabled={i === 0} onClick={() => move(i, -1)}>Up</Button>
                      <Button size="sm" variant="ghost" icon={<ArrowDown className="size-3.5" />} disabled={i === rows.length - 1} onClick={() => move(i, 1)}>Down</Button>
                      <Button size="sm" variant="ghost" className="ml-auto text-danger" icon={<Trash2 className="size-3.5" />} onClick={async () => { if (await confirm({ title: `Remove ${r.name || 'this route'}?`, body: 'Guests from there get the general directions instead. Saved when you press Save routes.', confirm: 'Remove' })) { setRows((rs) => rs!.filter((_, j) => j !== i)); setOpen(-1); } }}>Remove</Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
          <p className="text-[12.5px] text-fg-muted">The order here is the order the website suggests them in “Travelling from”.</p>
        </div>
      )}
    </div>
  );
}
