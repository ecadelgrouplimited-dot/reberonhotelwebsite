/**
 * Plain helpers for videos from the Media library (ADR-092), safe on the server and in the browser.
 * Kept identical in apps/web/lib/video-media.ts and apps/admin/lib/video-media.ts.
 */
import type { MediaRef } from '@reberon/contracts';

export const formatDuration = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

/** A converted video that can play (a video still converting has no sources yet). */
export const isPlayable = (m: MediaRef | null | undefined): m is MediaRef & { video: NonNullable<MediaRef['video']> } =>
  !!m && m.kind === 'VIDEO' && !!m.video && m.video.sources.length > 0;
