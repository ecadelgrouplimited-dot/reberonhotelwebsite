'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { DndContext, PointerSensor, KeyboardSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Check, Copy, ExternalLink, Eye, EyeOff, FolderPlus, GripVertical, ImagePlus, Images, Library, Pencil, Sparkles, Star, Trash2, Type, X } from 'lucide-react';
import type { AdminGalleryAlbumDTO, AdminGalleryDTO, AdminGalleryItemDTO, GalleryLibraryDTO } from '@reberon/contracts';
import { t } from '@reberon/contracts/text';
import { ApiError, WEB_URL, del, get, patch, post, put, posterOf } from '@/lib/api';
import { useCan } from '@/lib/providers';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { PageHeader, Pill, Skeleton } from '@/components/ui/bits';
import { useConfirm } from '@/components/ui/confirm';
import { MediaPicker } from '@/components/media/media-picker';
import { HoverPreview, ReberonVideo, formatDuration, isPlayable } from '@/components/media/video-player';

const KEY = ['gallery'];
const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);
const capOf = (i: AdminGalleryItemDTO) => t(i.caption ?? undefined).trim();

export function GalleryManager() {
  const qc = useQueryClient();
  const can = useCan();
  const write = can('content:write');
  const confirm = useConfirm();
  const [album, setAlbum] = useState<string>('all');
  const [sel, setSel] = useState<string[]>([]);
  const [picker, setPicker] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [albumEdit, setAlbumEdit] = useState<AdminGalleryAlbumDTO | 'new' | null>(null);
  const [textOpen, setTextOpen] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: KEY,
    queryFn: () => get<AdminGalleryDTO>('/gallery'),
    // New uploads finish processing a few seconds later; keep looking until they are all ready.
    refetchInterval: (q) => (q.state.data?.items.some((i) => !i.ready) ? 4000 : false),
  });
  const lib = useQuery({ queryKey: [...KEY, 'library'], queryFn: () => get<GalleryLibraryDTO>('/gallery/library') });
  const refresh = () => qc.invalidateQueries({ queryKey: KEY });
  const fail = (m: string) => (e: unknown) => toast.error(errText(e, m));

  const all = data?.items ?? [];
  const albums = data?.albums ?? [];
  const shown = useMemo(() => all.filter((i) => (album === 'all' ? true : album === 'none' ? !i.albumId : i.albumId === album)), [all, album]);
  const [order, setOrder] = useState<AdminGalleryItemDTO[]>([]);
  useEffect(() => setOrder(shown), [shown]);
  useEffect(() => setSel([]), [album]);

  const add = useMutation({
    mutationFn: (mediaIds: string[]) => post<{ added: number; skipped: number }>('/gallery/items', { mediaIds, albumId: album !== 'all' && album !== 'none' ? album : null }),
    onSuccess: (r) => { toast.success(r.added ? `${r.added} photo${r.added > 1 ? 's' : ''} added${r.skipped ? ` (${r.skipped} already there)` : ''}` : 'Those are already in the gallery'); refresh(); },
    onError: fail('Could not add them'),
  });
  const importAll = useMutation({
    mutationFn: () => post<{ added: number }>('/gallery/import', { albumId: album !== 'all' && album !== 'none' ? album : null }),
    onSuccess: (r) => { toast.success(`${r.added} photographs imported from the Media library`); refresh(); },
    onError: fail('Could not import'),
  });
  const bulk = useMutation({
    mutationFn: (b: { ids: string[]; albumId?: string | null; isVisible?: boolean; featured?: boolean; remove?: boolean }) => post('/gallery/items/bulk', b),
    onSuccess: () => { setSel([]); refresh(); },
    onError: fail('Could not change them'),
  });
  const one = useMutation({
    mutationFn: ({ id, ...body }: { id: string; caption?: Record<string, string> | null; albumId?: string | null; featured?: boolean; isVisible?: boolean }) => patch(`/gallery/items/${id}`, body),
    onSuccess: refresh,
    onError: fail('Could not save'),
  });
  const reorder = useMutation({
    mutationFn: (ids: string[]) => post('/gallery/items/reorder', { ids }),
    onSuccess: () => { toast.success('Order saved: the website follows it'); refresh(); },
    onError: fail('Could not save the order'),
  });

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const next = arrayMove(order, order.findIndex((i) => i.id === e.active.id), order.findIndex((i) => i.id === e.over!.id));
    setOrder(next);
    // In an album the others keep their places: the album's photos take the album's old slots in the new order.
    const full = all.map((i) => i.id);
    const slots = full.map((id, at) => (next.some((n) => n.id === id) ? at : -1)).filter((at) => at >= 0);
    next.forEach((n, k) => { full[slots[k]!] = n.id; });
    reorder.mutate(full);
  };

  const toggleSel = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const editing = all.find((i) => i.id === editId) ?? null;
  const live = all.filter((i) => i.isVisible && i.ready).length;
  const featured = all.filter((i) => i.featured).length;
  const total = lib.data?.real ?? 0;

  const doImport = async () => {
    if (await confirm({ title: `Import ${total} photographs?`, body: 'Every real photograph in the Media library that is not in the gallery yet is added, in file-name order. Drawings and placeholders are left out. You can hide, caption or remove any of them afterwards, and nothing is deleted from the library.', confirm: 'Import them' })) importAll.mutate();
  };

  return (
    <div className="fade-in pb-24">
      <PageHeader
        title="Gallery"
        description="The photographs guests see at reberonhotel.com/gallery. Choose them from the Media library or upload new ones; drag to set the order."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button icon={<Copy className="size-3.5" />} onClick={() => { void navigator.clipboard.writeText(`${WEB_URL}/gallery`); toast.success('Link copied'); }}>Copy link</Button>
            <a href={`${WEB_URL}/gallery`} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[12.5px] font-semibold hover:bg-surface-2"><ExternalLink className="size-3.5" /> View live</a>
            {write && <Button icon={<Type className="size-3.5" />} onClick={() => setTextOpen(true)}>Page words</Button>}
            {write && <Button variant="primary" icon={<ImagePlus className="size-4" />} onClick={() => setPicker(true)}>Add photos</Button>}
          </div>
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ['In the gallery', all.length, Images],
          ['Showing on the site', live, Eye],
          ['Featured on the opening', featured, Sparkles],
          ['Albums', albums.length, FolderPlus],
        ].map(([label, n, Icon]) => (
          <div key={label as string} className="card flex items-center gap-3 p-3.5">
            <span className="grid size-9 place-items-center rounded-lg bg-accent/10 text-accent">{(() => { const I = Icon as typeof Images; return <I className="size-4.5" />; })()}</span>
            <div><p className="text-[22px] font-semibold leading-none tabular-nums">{n as number}</p><p className="mt-1 text-[11.5px] text-fg-muted">{label as string}</p></div>
          </div>
        ))}
      </div>

      {/* Albums */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {[{ id: 'all', title: 'Everything', count: all.length }, ...albums.map((a) => ({ id: a.id, title: t(a.title), count: a.count })), ...(albums.length ? [{ id: 'none', title: 'No album', count: all.filter((i) => !i.albumId).length }] : [])].map((a) => (
          <button key={a.id} type="button" onClick={() => setAlbum(a.id)} className={cn('rounded-full border px-3.5 py-1.5 text-[12.5px] font-medium transition-colors', album === a.id ? 'border-fg bg-fg text-bg' : 'border-line-strong text-fg-muted hover:border-fg hover:text-fg')}>
            {a.title} <span className="ml-1 tabular-nums opacity-60">{a.count}</span>
          </button>
        ))}
        {write && (
          <>
            <button type="button" onClick={() => setAlbumEdit('new')} className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-line-strong px-3.5 py-1.5 text-[12.5px] font-medium text-fg-muted hover:border-fg hover:text-fg"><FolderPlus className="size-3.5" /> New album</button>
            {albums.find((a) => a.id === album) && <button type="button" onClick={() => setAlbumEdit(albums.find((a) => a.id === album)!)} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] text-fg-muted hover:bg-surface-2 hover:text-fg"><Pencil className="size-3.5" /> Edit album</button>}
          </>
        )}
        {write && total > 0 && all.length > 0 && (
          <button type="button" onClick={() => void doImport()} className="ml-auto inline-flex items-center gap-1.5 text-[12.5px] font-medium text-accent hover:underline"><Library className="size-3.5" /> Import {total} more from the library</button>
        )}
      </div>

      {isLoading && <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">{Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="aspect-[4/3]" />)}</div>}

      {!isLoading && !all.length && (
        <div className="card grid place-items-center gap-4 px-6 py-16 text-center">
          <span className="grid size-14 place-items-center rounded-2xl bg-accent/10 text-accent"><Images className="size-7" /></span>
          <div>
            <h2 className="text-[17px] font-semibold">The gallery is empty</h2>
            <p className="mx-auto mt-1 max-w-md text-[13px] text-fg-muted">Bring in photographs from the Media library, or upload new ones. Guests see this page at reberonhotel.com/gallery.</p>
          </div>
          {write && (
            <div className="flex flex-wrap justify-center gap-2">
              {total > 0 && <Button variant="primary" size="lg" icon={<Library className="size-4" />} loading={importAll.isPending} onClick={() => void doImport()}>Import all {total} real photographs</Button>}
              <Button size="lg" icon={<ImagePlus className="size-4" />} onClick={() => setPicker(true)}>Choose or upload photos and videos</Button>
            </div>
          )}
        </div>
      )}

      {!!order.length && (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={order.map((i) => i.id)} strategy={rectSortingStrategy}>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
              {order.map((item) => (
                <TileCard key={item.id} item={item} albums={albums} selected={sel.includes(item.id)} selecting={sel.length > 0} write={write}
                  onSelect={() => toggleSel(item.id)} onOpen={() => (sel.length ? toggleSel(item.id) : setEditId(item.id))}
                  onFeature={() => one.mutate({ id: item.id, featured: !item.featured })} onVisible={() => one.mutate({ id: item.id, isVisible: !item.isVisible })} />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      )}

      {/* Several at once */}
      {sel.length > 0 && write && (
        <div className="fixed inset-x-0 bottom-24 z-30 mx-auto flex w-fit max-w-[96vw] flex-wrap items-center gap-2 rounded-2xl border border-line-strong bg-surface px-4 py-2.5 shadow-[var(--shadow-lift)]">
          <span className="text-[13px] font-semibold">{sel.length} selected</span>
          <button type="button" className="text-[12px] text-fg-muted hover:text-fg" onClick={() => setSel(order.map((i) => i.id))}>Select all {order.length}</button>
          <select className="input !h-8 !w-auto !py-0 text-[12.5px]" value="" onChange={(e) => { if (e.target.value) bulk.mutate({ ids: sel, albumId: e.target.value === '__none' ? null : e.target.value }); }} aria-label="Move to album">
            <option value="">Move to album…</option>
            {albums.map((a) => <option key={a.id} value={a.id}>{t(a.title)}</option>)}
            <option value="__none">No album</option>
          </select>
          <Button size="sm" icon={<Star className="size-3.5" />} onClick={() => bulk.mutate({ ids: sel, featured: true })}>Feature</Button>
          <Button size="sm" icon={<EyeOff className="size-3.5" />} onClick={() => bulk.mutate({ ids: sel, isVisible: false })}>Hide</Button>
          <Button size="sm" icon={<Eye className="size-3.5" />} onClick={() => bulk.mutate({ ids: sel, isVisible: true })}>Show</Button>
          <Button size="sm" variant="danger" icon={<Trash2 className="size-3.5" />} onClick={async () => (await confirm({ title: `Take ${sel.length} photo${sel.length > 1 ? 's' : ''} out of the gallery?`, body: 'They stay in the Media library.', confirm: 'Take out', danger: true })) && bulk.mutate({ ids: sel, remove: true })}>Remove</Button>
          <button type="button" className="grid size-8 place-items-center rounded-full text-fg-muted hover:bg-surface-2" onClick={() => setSel([])} aria-label="Clear selection"><X className="size-4" /></button>
        </div>
      )}

      <MediaPicker open={picker} onClose={() => setPicker(false)} multiple accept="visual" onPick={(ids) => ids.length && add.mutate(ids)} />
      {editing && <ItemDialog item={editing} albums={albums} onClose={() => setEditId(null)} onSaved={refresh} onRemove={() => bulk.mutate({ ids: [editing.id], remove: true }, { onSuccess: () => setEditId(null) })} />}
      {albumEdit && <AlbumDialog album={albumEdit === 'new' ? null : albumEdit} onClose={() => setAlbumEdit(null)} onSaved={(id) => { refresh(); if (id) setAlbum(id); }} onDeleted={() => { setAlbum('all'); refresh(); }} />}
      {textOpen && data && <TextDialog text={data.text} onClose={() => setTextOpen(false)} onSaved={refresh} />}
      <p className="mt-10 text-center text-[12px] text-fg-subtle">Want it in the menus? <Link href="/website/navigation" className="underline">Website → Menus</Link>. The photographs themselves live in the <Link href="/media" className="underline">Media library</Link>.</p>
    </div>
  );
}

function TileCard({ item, albums, selected, selecting, write, onSelect, onOpen, onFeature, onVisible }: {
  item: AdminGalleryItemDTO; albums: AdminGalleryAlbumDTO[]; selected: boolean; selecting: boolean; write: boolean;
  onSelect: () => void; onOpen: () => void; onFeature: () => void; onVisible: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id, disabled: !write });
  const cap = capOf(item);
  const album = albums.find((a) => a.id === item.albumId);
  const [hover, setHover] = useState(false);
  const video = item.media.kind === 'VIDEO';
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cn('group relative', isDragging && 'z-10 opacity-90')}>
      <div className={cn('relative overflow-hidden rounded-xl border bg-surface-2 ring-offset-2 ring-offset-bg transition', selected ? 'ring-2 ring-accent' : 'border-line', !item.isVisible && 'opacity-55')}>
        <button type="button" onClick={onOpen} onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)} className="relative block aspect-[4/3] w-full overflow-hidden" style={{ background: item.media.dominantColor ?? undefined }} aria-label={cap || (video ? 'Edit video' : 'Edit photo')}>
          {item.ready ? <img src={posterOf(item.media, 640)} alt="" loading="lazy" className="size-full object-cover transition duration-500 group-hover:scale-[1.04]" /> : <span className="grid size-full place-items-center text-[11px] text-fg-subtle">{video ? 'Converting… (shows on the website when ready)' : 'Processing…'}</span>}
          {isPlayable(item.media) && <HoverPreview media={item.media} active={hover} />}
          {video && item.ready && (
            <span className="pointer-events-none absolute bottom-1.5 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[10.5px] font-semibold tabular text-white">
              ▶ {formatDuration(item.media.video?.durationMs ?? 0)}
            </span>
          )}
        </button>
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between p-1.5">
          {write ? (
            <button type="button" onClick={onSelect} aria-pressed={selected} aria-label="Select" className={cn('pointer-events-auto grid size-6 place-items-center rounded-md border bg-black/35 text-white backdrop-blur transition', selected ? 'border-accent bg-accent opacity-100' : 'border-white/60 opacity-0 group-hover:opacity-100', selecting && !selected && 'opacity-100')}>
              {selected && <Check className="size-3.5" />}
            </button>
          ) : <span />}
          <div className="pointer-events-auto flex gap-1 opacity-0 transition group-hover:opacity-100 [@media(hover:none)]:opacity-100">
            {write && <button type="button" onClick={onFeature} aria-pressed={item.featured} aria-label={item.featured ? 'Unfeature' : 'Feature on the opening'} title={item.featured ? 'Featured on the opening' : 'Feature on the opening'} className={cn('grid size-6 place-items-center rounded-md backdrop-blur', item.featured ? 'bg-amber-400 text-black' : 'bg-black/45 text-white')}><Star className={cn('size-3.5', item.featured && 'fill-current')} /></button>}
            {write && <button type="button" onClick={onVisible} aria-label={item.isVisible ? 'Hide from the site' : 'Show on the site'} title={item.isVisible ? 'Hide from the site' : 'Show on the site'} className="grid size-6 place-items-center rounded-md bg-black/45 text-white backdrop-blur">{item.isVisible ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}</button>}
          </div>
        </div>
        {item.featured && <span className="pointer-events-none absolute bottom-1.5 left-1.5 grid size-5 place-items-center rounded-full bg-amber-400 text-black group-hover:opacity-0"><Star className="size-3 fill-current" /></span>}
        {write && (
          <button type="button" {...attributes} {...listeners} aria-label="Drag to reorder" className="absolute bottom-1.5 right-1.5 grid size-7 cursor-grab place-items-center rounded-md bg-black/45 text-white opacity-0 backdrop-blur transition group-hover:opacity-100 active:cursor-grabbing [@media(hover:none)]:opacity-100">
            <GripVertical className="size-4" />
          </button>
        )}
      </div>
      <div className="mt-1.5 flex items-center gap-1.5 px-0.5">
        <p className={cn('min-w-0 flex-1 truncate text-[12px]', cap ? 'text-fg' : 'text-fg-subtle')}>{cap || 'No caption'}</p>
        {!item.isVisible && <Pill>hidden</Pill>}
        {album && <Pill tone="blue">{t(album.title)}</Pill>}
      </div>
    </li>
  );
}

function ItemDialog({ item, albums, onClose, onSaved, onRemove }: { item: AdminGalleryItemDTO; albums: AdminGalleryAlbumDTO[]; onClose: () => void; onSaved: () => void; onRemove: () => void }) {
  const can = useCan();
  const write = can('content:write');
  const [caption, setCaption] = useState(capOf(item));
  const [albumId, setAlbumId] = useState(item.albumId ?? '');
  const [featured, setFeatured] = useState(item.featured);
  const [visible, setVisible] = useState(item.isVisible);
  const save = useMutation({
    mutationFn: () => patch(`/gallery/items/${item.id}`, { caption: caption.trim() ? { en: caption.trim() } : null, albumId: albumId || null, featured, isVisible: visible }),
    onSuccess: () => { toast.success('Saved'); onSaved(); onClose(); },
    onError: (e) => toast.error(errText(e, 'Could not save')),
  });
  return (
    <Dialog open onClose={onClose} size="lg" title={item.media.kind === 'VIDEO' ? 'This video' : 'This photograph'}
      footer={<>
        {write && <Button variant="ghost" className="mr-auto text-danger" icon={<Trash2 className="size-3.5" />} onClick={onRemove}>Take out of gallery</Button>}
        <Button variant="ghost" onClick={onClose}>Close</Button>
        {write && <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Save</Button>}
      </>}>
      <fieldset disabled={!write} className="grid gap-5 sm:grid-cols-[1.2fr_1fr]">
        <div className="overflow-hidden rounded-xl bg-surface-2" style={{ background: item.media.dominantColor ?? undefined }}>
          {isPlayable(item.media) ? (
            <ReberonVideo media={item.media} dark className="aspect-video w-full" />
          ) : item.ready ? (
            <img src={posterOf(item.media, 960)} alt="" className="max-h-[60vh] w-full object-contain" />
          ) : (
            <p className="grid h-60 place-items-center text-[12px] text-fg-subtle">Still processing…</p>
          )}
        </div>
        <div className="grid content-start gap-4">
          <label className="grid gap-1.5 text-[12.5px] font-medium">Words under the {item.media.kind === 'VIDEO' ? 'video' : 'photograph'}
            <textarea className="input min-h-24" maxLength={160} placeholder="e.g. Breakfast on the terrace, Mount Elgon behind" value={caption} onChange={(e) => setCaption(e.target.value)} />
            <span className="text-[11.5px] font-normal text-fg-subtle">Shown on hover and in the viewer. Leave empty for no words.</span>
          </label>
          <label className="grid gap-1.5 text-[12.5px] font-medium">Album
            <select className="input" value={albumId} onChange={(e) => setAlbumId(e.target.value)}>
              <option value="">No album</option>
              {albums.map((a) => <option key={a.id} value={a.id}>{t(a.title)}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={featured} onChange={(e) => setFeatured(e.target.checked)} /> Feature on the opening slideshow and the story</label>
          <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} /> Show on the website</label>
        </div>
      </fieldset>
    </Dialog>
  );
}

function AlbumDialog({ album, onClose, onSaved, onDeleted }: { album: AdminGalleryAlbumDTO | null; onClose: () => void; onSaved: (id?: string) => void; onDeleted: () => void }) {
  const confirm = useConfirm();
  const [title, setTitle] = useState(album ? t(album.title) : '');
  const [blurb, setBlurb] = useState(album?.blurb ? t(album.blurb) : '');
  const [visible, setVisible] = useState(album?.isVisible ?? true);
  const body = () => ({ title: { en: title.trim() }, blurb: blurb.trim() ? { en: blurb.trim() } : null, isVisible: visible });
  const save = useMutation({
    mutationFn: () => (album ? patch(`/gallery/albums/${album.id}`, body()).then(() => ({ id: album.id })) : post<{ id: string }>('/gallery/albums', body())),
    onSuccess: (r) => { onSaved(r.id); onClose(); },
    onError: (e) => toast.error(errText(e, 'Could not save')),
  });
  const remove = useMutation({ mutationFn: () => del(`/gallery/albums/${album!.id}`), onSuccess: () => { onDeleted(); onClose(); } });
  return (
    <Dialog open onClose={onClose} size="md" title={album ? 'Edit album' : 'New album'} description="Albums are the filters above the photographs, e.g. Rooms, Restaurant, The mountain."
      footer={<>
        {album && <Button variant="ghost" className="mr-auto text-danger" onClick={async () => (await confirm({ title: `Delete “${t(album.title)}”?`, body: 'Its photographs stay in the gallery, without an album.', confirm: 'Delete album', danger: true })) && remove.mutate()}>Delete album</Button>}
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" loading={save.isPending} disabled={!title.trim()} onClick={() => save.mutate()}>Save</Button>
      </>}>
      <div className="grid gap-4">
        <label className="grid gap-1.5 text-[12.5px] font-medium">Name<input className="input" maxLength={40} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus /></label>
        <label className="grid gap-1.5 text-[12.5px] font-medium">A line about it (optional)<textarea className="input min-h-20" maxLength={240} value={blurb} onChange={(e) => setBlurb(e.target.value)} /></label>
        <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} /> Show this album on the website</label>
      </div>
    </Dialog>
  );
}

function TextDialog({ text, onClose, onSaved }: { text: AdminGalleryDTO['text']; onClose: () => void; onSaved: () => void }) {
  const [eyebrow, setEyebrow] = useState(t(text.eyebrow));
  const [heading, setHeading] = useState(t(text.heading));
  const [intro, setIntro] = useState(t(text.intro));
  const save = useMutation({
    mutationFn: () => put('/gallery/text', { eyebrow: { en: eyebrow.trim() }, heading: { en: heading.trim() }, intro: { en: intro.trim() } }),
    onSuccess: () => { toast.success('Saved'); onSaved(); onClose(); },
    onError: (e) => toast.error(errText(e, 'Could not save')),
  });
  return (
    <Dialog open onClose={onClose} size="md" title="Words at the top of the gallery"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} disabled={!heading.trim()} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid gap-4">
        <label className="grid gap-1.5 text-[12.5px] font-medium">Small line above<input className="input" maxLength={40} value={eyebrow} onChange={(e) => setEyebrow(e.target.value)} /></label>
        <label className="grid gap-1.5 text-[12.5px] font-medium">Heading<input className="input" maxLength={80} value={heading} onChange={(e) => setHeading(e.target.value)} /></label>
        <label className="grid gap-1.5 text-[12.5px] font-medium">Introduction<textarea className="input min-h-24" maxLength={280} value={intro} onChange={(e) => setIntro(e.target.value)} /></label>
      </div>
    </Dialog>
  );
}
