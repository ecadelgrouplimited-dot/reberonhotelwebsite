'use client';
import { useCallback, useRef, useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check, Film, ImagePlus, Loader2, Play, Search, Upload } from 'lucide-react';
import type { AdminMediaDTO, MediaAccept } from '@reberon/contracts';
import { t } from '@reberon/contracts/text';
import { api, get, posterOf } from '@/lib/api';
import { isVideoFile, uploadVideo } from '@/lib/upload-video';
import { formatDuration } from './video-player';
import { cn } from '@/lib/cn';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/bits';

type Page = { data: AdminMediaDTO[]; nextCursor: string | null; total: number; folders: { name: string | null; count: number }[] };

/** A video on its way up: how far, and anything worth saying (retrying, carrying on…). */
export interface VideoUploadProgress {
  key: string;
  name: string;
  ratio: number;
  note?: string;
}

export function useUpload(folder?: string) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(0);
  const [videos, setVideos] = useState<VideoUploadProgress[]>([]);
  const upload = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files);
      setBusy((b) => b + list.length);
      const done: AdminMediaDTO[] = [];
      // Photos go up together; videos one after another (each is large), in pieces that can resume.
      const photos = list.filter((f) => !isVideoFile(f));
      const films = list.filter(isVideoFile);
      const filmsDone = (async () => {
        for (const file of films) {
          const key = `${file.name}|${file.size}|${Date.now()}`;
          setVideos((v) => [...v, { key, name: file.name, ratio: 0 }]);
          try {
            done.push(
              await uploadVideo(file, {
                folder,
                onProgress: (ratio, note) => setVideos((v) => v.map((x) => (x.key === key ? { ...x, ratio, note } : x))),
              }),
            );
            qc.invalidateQueries({ queryKey: ['media'] });
          } catch (e) {
            toast.error(`${file.name}: ${(e as Error).message}`, { duration: 10_000 });
          } finally {
            setVideos((v) => v.filter((x) => x.key !== key));
            setBusy((b) => b - 1);
          }
        }
      })();
      await Promise.all([
        filmsDone,
        ...photos.map(async (file) => {
          const fd = new FormData();
          fd.append('file', file);
          if (folder) fd.append('folder', folder);
          fd.append('alt', file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' '));
          try {
            done.push(await api<AdminMediaDTO>('/media', { method: 'POST', body: fd }));
          } catch (e) {
            toast.error(`${file.name}: ${(e as Error).message}`);
          } finally {
            setBusy((b) => b - 1);
          }
        }),
      ]);
      if (done.length) {
        const nVideos = done.filter((d) => d.kind === 'VIDEO').length;
        toast.success(
          nVideos
            ? `${done.length} file${done.length > 1 ? 's' : ''} uploaded — converting ${nVideos > 1 ? 'the videos' : 'the video'} for phones and the web (usually 1–3 minutes each)…`
            : `${done.length} file${done.length > 1 ? 's' : ''} uploaded — processing sizes…`,
        );
        qc.invalidateQueries({ queryKey: ['media'] });
        setTimeout(() => qc.invalidateQueries({ queryKey: ['media'] }), 3000);
      }
      return done;
    },
    [folder, qc],
  );
  return { upload, busy, videos };
}

/** Bars for videos on their way up. */
export function VideoUploads({ videos }: { videos: VideoUploadProgress[] }) {
  if (!videos.length) return null;
  return (
    <ul className="mb-4 grid gap-2">
      {videos.map((v) => (
        <li key={v.key} className="rounded-xl border border-line bg-surface p-3">
          <div className="flex items-center gap-2 text-[12.5px]">
            <Film className="size-4 shrink-0 text-fg-subtle" />
            <span className="min-w-0 flex-1 truncate font-medium">{v.name}</span>
            <span className="tabular text-fg-muted">{Math.round(v.ratio * 100)}%</span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2">
            <div className="h-full rounded-full bg-brand transition-[width] duration-300" style={{ width: `${Math.max(2, v.ratio * 100)}%` }} />
          </div>
          {v.note && <p className="mt-1.5 text-[11.5px] text-fg-muted">{v.note}</p>}
        </li>
      ))}
    </ul>
  );
}

const KIND_QUERY: Record<MediaAccept, string> = { image: 'IMAGE', video: 'VIDEO', visual: 'VISUAL' };
const ACCEPT_ATTR: Record<MediaAccept, string> = { image: 'image/*', video: 'video/*,.mov,.mkv', visual: 'image/*,video/*,.mov,.mkv' };

/** A library tile's picture: the photo, or a video's poster with its length; progress while converting. */
export function MediaThumb({ m, size = 320 }: { m: AdminMediaDTO; size?: 320 | 640 }) {
  if (m.kind === 'VIDEO' && m.status !== 'READY') {
    return (
      <span className="grid size-full place-items-center bg-surface-2 p-2 text-center text-[11px] text-fg-subtle">
        {m.status === 'FAILED' ? (
          <span className="font-semibold text-danger">Couldn’t convert</span>
        ) : (
          <span className="grid justify-items-center gap-1">
            <Loader2 className="size-4 animate-spin" />
            Converting{m.progress ? ` ${m.progress}%` : '…'}
          </span>
        )}
      </span>
    );
  }
  if (m.status !== 'READY') return <span className="grid size-full place-items-center text-[11px] text-fg-subtle">Processing…</span>;
  if (m.kind === 'DOCUMENT') return <span className="grid size-full place-items-center text-[12px] text-fg-subtle">PDF</span>;
  return (
    <>
      <img src={posterOf(m, size)} alt={t(m.alt)} className="size-full object-cover" loading="lazy" />
      {m.kind === 'VIDEO' && (
        <span className="pointer-events-none absolute bottom-1.5 right-1.5 flex items-center gap-1 rounded-full bg-basalt-950/75 px-1.5 py-0.5 text-[10.5px] font-semibold tabular text-white">
          <Play className="size-2.5 fill-current" /> {formatDuration(m.durationMs ?? m.video?.durationMs ?? 0)}
        </span>
      )}
    </>
  );
}

export function MediaPicker({ open, onClose, onPick, multiple, initial = [], accept = 'image' }: { open: boolean; onClose: () => void; onPick: (ids: string[]) => void; multiple?: boolean; initial?: string[]; accept?: MediaAccept }) {
  const [q, setQ] = useState('');
  const [folder, setFolder] = useState('');
  const [selected, setSelected] = useState<string[]>(initial);
  const [drag, setDrag] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const { upload, busy, videos } = useUpload(folder || undefined);
  const qs = new URLSearchParams({ limit: '48', kind: KIND_QUERY[accept], ...(q ? { q } : {}), ...(folder ? { folder } : {}) });
  const media = useInfiniteQuery({
    queryKey: ['media', 'picker', qs.toString()],
    queryFn: ({ pageParam }) => get<Page>(`/media?${qs}${pageParam ? `&cursor=${pageParam}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (p) => p.nextCursor,
    enabled: open,
    // Converting videos show their progress.
    refetchInterval: (q) => (q.state.data?.pages.some((p) => p.data.some((m) => m.status === 'PROCESSING')) ? 3000 : false),
  });
  const items = media.data?.pages.flatMap((p) => p.data) ?? [];
  const folders = media.data?.pages[0]?.folders ?? [];

  const toggle = (id: string) => {
    if (!multiple) return setSelected([id]);
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="xl"
      title={accept === 'video' ? (multiple ? 'Choose videos' : 'Choose a video') : accept === 'visual' ? (multiple ? 'Choose photos or videos' : 'Choose a photo or video') : multiple ? 'Choose images' : 'Choose an image'}
      description={accept === 'image' ? 'Placeholders and drawings are marked; real photographs replace them as the house is finished.' : 'Videos can be chosen while they convert; the website shows them once they are ready.'}
      footer={
        <>
          <span className="mr-auto text-[12.5px] text-fg-muted">{selected.length ? `${selected.length} selected` : 'Nothing selected'}</span>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!selected.length && !multiple}
            onClick={() => {
              onPick(selected);
              onClose();
            }}
          >
            Use {multiple ? 'these' : 'this'}
          </Button>
        </>
      }
    >
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={async (e) => {
          e.preventDefault();
          setDrag(false);
          const up = await upload(e.dataTransfer.files);
          if (up.length) setSelected((s) => (multiple ? [...s, ...up.map((u) => u.id)] : [up[0]!.id]));
        }}
        className={cn('relative', drag && 'after:absolute after:inset-0 after:rounded-2xl after:border-2 after:border-dashed after:border-brand after:bg-brand/5')}
      >
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <label className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
            <input className="input pl-9" placeholder="Search by name, alt text or tag" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <select className="input !w-auto" value={folder} onChange={(e) => setFolder(e.target.value)} aria-label="Folder">
            <option value="">All folders</option>
            {folders.filter((f) => f.name).map((f) => (
              <option key={f.name} value={f.name!}>{f.name} ({f.count})</option>
            ))}
          </select>
          <input ref={file} type="file" accept={ACCEPT_ATTR[accept]} multiple hidden onChange={async (e) => {
            if (!e.target.files) return;
            const up = await upload(e.target.files);
            if (up.length) setSelected((s) => (multiple ? [...s, ...up.map((u) => u.id)] : [up[0]!.id]));
            e.target.value = '';
          }} />
          <Button icon={<Upload className="size-4" />} loading={busy > 0} onClick={() => file.current?.click()}>
            {busy ? `Uploading ${busy}…` : 'Upload'}
          </Button>
        </div>
        <VideoUploads videos={videos} />
        <ul className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 lg:grid-cols-6">
          {media.isLoading && Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="aspect-square" />)}
          {items.map((m) => {
            const idx = selected.indexOf(m.id);
            return (
              <li key={m.id}>
                <button type="button" onClick={() => toggle(m.id)} className={cn('group relative block aspect-square w-full overflow-hidden rounded-xl ring-offset-2 ring-offset-surface transition', idx >= 0 ? 'ring-2 ring-accent' : 'hover:ring-2 hover:ring-line-strong')} style={{ background: m.dominantColor ?? undefined }} title={t(m.alt)}>
                  <MediaThumb m={m} />
                  {idx >= 0 && (
                    <span className="absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-full bg-accent text-[11px] font-semibold text-white">
                      {multiple ? idx + 1 : <Check className="size-3.5" />}
                    </span>
                  )}
                  {m.isRendering && <span className="absolute bottom-1.5 left-1.5 rounded bg-basalt-950/70 px-1.5 text-[10px] font-semibold uppercase text-white">Drawing</span>}
                </button>
              </li>
            );
          })}
        </ul>
        {!media.isLoading && !items.length && (
          <div className="grid place-items-center py-16 text-center text-fg-muted">
            <ImagePlus className="mb-3 size-8 text-fg-subtle" />
            {accept === 'video' ? 'Drop videos here, or use Upload.' : accept === 'visual' ? 'Drop photos or videos here, or use Upload.' : 'Drop photos here, or use Upload.'}
          </div>
        )}
        {media.hasNextPage && (
          <div className="mt-4 text-center">
            <Button size="sm" loading={media.isFetchingNextPage} onClick={() => media.fetchNextPage()}>Load more</Button>
          </div>
        )}
      </div>
    </Dialog>
  );
}
