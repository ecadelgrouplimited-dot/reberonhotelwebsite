'use client';
/**
 * Resumable video upload (ADR-092). The file goes up in 8 MB pieces; a piece that fails is sent again
 * (up to six times, waiting longer each time), and a page that was closed can carry on where it stopped
 * because the server remembers which pieces arrived. Only the pieces still missing are sent.
 */
import type { AdminMediaDTO, MediaUploadSessionDTO, MediaVideoSupportDTO } from '@reberon/contracts';
import { ApiError, get, post } from './api';

const KEY = 'rb.videoUploads';
type Saved = Record<string, { uploadId: string; at: number }>;
const fingerprint = (f: File) => `${f.name}|${f.size}|${f.lastModified}`;
const saved = (): Saved => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Saved;
  } catch {
    return {};
  }
};
const remember = (f: File, uploadId: string | null) => {
  const s = saved();
  if (uploadId) s[fingerprint(f)] = { uploadId, at: Date.now() };
  else delete s[fingerprint(f)];
  // Forget anything older than the server keeps (two days).
  for (const [k, v] of Object.entries(s)) if (Date.now() - v.at > 2 * 86_400_000) delete s[k];
  localStorage.setItem(KEY, JSON.stringify(s));
};

let support: Promise<MediaVideoSupportDTO> | null = null;
export const videoSupport = () => (support ??= get<MediaVideoSupportDTO>('/media/video-support').catch((e) => ((support = null), Promise.reject(e))));

export const isVideoFile = (f: File) => f.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv|3gp)$/i.test(f.name);

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function sendPiece(uploadId: string, index: number, blob: Blob): Promise<void> {
  // fetch (not XMLHttpRequest): the House Desktop routes fetch to the server; progress moves piece by piece.
  const fd = new FormData();
  fd.append('chunk', blob, `${index}`);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10 * 60_000);
  let res: Response;
  try {
    res = await fetch(`/v1/admin/media/uploads/${uploadId}/${index}`, { method: 'PUT', headers: { 'x-reberon-client': 'admin' }, body: fd, credentials: 'include', signal: ctl.signal });
  } catch {
    throw new ApiError(0, 'OFFLINE', 'The connection dropped', []);
  } finally {
    clearTimeout(timer);
  }
  if (res.ok) return;
  let msg = `Piece ${index + 1} was refused (${res.status})`;
  try {
    msg = ((await res.json()) as { detail?: string }).detail ?? msg;
  } catch {
    /* keep the plain message */
  }
  throw new ApiError(res.status, 'UPLOAD', msg, []);
}

export async function uploadVideo(
  file: File,
  opts: { folder?: string; alt?: string; onProgress?: (ratio: number, note?: string) => void; signal?: AbortSignal } = {},
): Promise<AdminMediaDTO> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new ApiError(0, 'OFFLINE', 'Videos need an internet connection to upload.', []);
  const sup = await videoSupport();
  if (!sup.available) throw new ApiError(400, 'NO_VIDEO', 'This server can’t convert videos yet. Ask the engineer to install ffmpeg.', []);
  if (file.size > sup.maxBytes) throw new ApiError(400, 'TOO_BIG', `${file.name} is ${Math.round(file.size / 1048576)} MB; the most is ${Math.round(sup.maxBytes / 1048576)} MB.`, []);

  // Carry on an upload this computer started before, if the server still has it.
  let session: MediaUploadSessionDTO | null = null;
  const prev = saved()[fingerprint(file)];
  if (prev) session = await get<MediaUploadSessionDTO>(`/media/uploads/${prev.uploadId}`).catch(() => null);
  session ??= await post<MediaUploadSessionDTO>('/media/uploads', {
    name: file.name,
    type: file.type || '',
    bytes: file.size,
    folder: opts.folder ?? null,
    alt: opts.alt ?? file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' '),
  });
  remember(file, session.uploadId);

  const done = new Set(session.received);
  const sizeOf = (i: number) => Math.min(session!.chunkBytes, file.size - i * session!.chunkBytes);
  let sent = [...done].reduce((a, i) => a + sizeOf(i), 0);
  opts.onProgress?.(sent / file.size, done.size ? 'Carrying on where it stopped' : undefined);

  for (let i = 0; i < session.chunks; i++) {
    if (done.has(i)) continue;
    const blob = file.slice(i * session.chunkBytes, i * session.chunkBytes + sizeOf(i));
    for (let attempt = 0; ; attempt++) {
      if (opts.signal?.aborted) throw new ApiError(0, 'CANCELLED', 'Upload stopped', []);
      try {
        await sendPiece(session.uploadId, i, blob);
        break;
      } catch (e) {
        const err = e as ApiError;
        if (err.status === 401) await get(`/media/uploads/${session.uploadId}`).catch(() => undefined); // signs in again
        else if (err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) throw err;
        if (attempt >= 5) throw new ApiError(0, 'UPLOAD', `${file.name}: the connection kept dropping. Try again — it will continue from ${Math.round((sent / file.size) * 100)}%.`, []);
        opts.onProgress?.(sent / file.size, 'Connection lost — trying again…');
        await wait(Math.min(30_000, 1500 * 2 ** attempt));
      }
    }
    sent += sizeOf(i);
    opts.onProgress?.(sent / file.size);
  }
  opts.onProgress?.(1, 'Checking the video…');
  const dto = await post<AdminMediaDTO>(`/media/uploads/${session.uploadId}/complete`);
  remember(file, null);
  return dto;
}
