import { spawn } from 'node:child_process';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import { dirname } from 'node:path';

/** What a video upload may be (ADR-092): phones (MP4/MOV/3GP), WebM and MKV from cameras and editors. */
export const ALLOWED_VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-matroska', 'video/3gpp', 'video/x-m4v', 'video/mpeg'];
export const VIDEO_MAX_BYTES = 500 * 1024 * 1024;
export const VIDEO_MAX_SECONDS = 5 * 60;
/** Size of one upload piece: small enough for a weak connection to retry, under every proxy's limit. */
export const VIDEO_CHUNK_BYTES = 8 * 1024 * 1024;
/** The short side of each converted size; only sizes no larger than the original are made. */
export const VIDEO_RUNGS = [1080, 720] as const;

export interface ProbedVideo {
  durationMs: number;
  /** As displayed (rotation from phones applied) */
  width: number;
  height: number;
  hasAudio: boolean;
}

export interface ConvertedVideo {
  sources: { file: string; width: number; height: number; bytes: number }[];
  preview: string | null;
}

function run(cmd: string, args: string[], { timeoutMs = 45 * 60_000, onLine }: { timeoutMs?: number; onLine?: (line: string) => void } = {}) {
  return new Promise<string>((resolve, reject) => {
    // Converting is slow work: lower priority so the website and the House stay quick.
    const p = spawn('nice', ['-n', '10', cmd, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let buf = '';
    p.stdout.on('data', (d: Buffer) => {
      const s = d.toString();
      out += s;
      if (onLine) {
        buf += s;
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        lines.forEach(onLine);
      }
    });
    p.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-4000)));
    const timer = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(`${cmd} failed (${code}): ${err.trim().split('\n').slice(-3).join(' ')}`));
    });
  });
}

/** Is ffmpeg on this machine? (The House says so instead of failing uploads.) */
export async function videoToolsAvailable(): Promise<boolean> {
  try {
    await run('ffprobe', ['-version'], { timeoutMs: 10_000 });
    await run('ffmpeg', ['-version'], { timeoutMs: 10_000 });
    return true;
  } catch {
    return false;
  }
}

export async function probeVideo(path: string): Promise<ProbedVideo> {
  const json = JSON.parse(await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path], { timeoutMs: 60_000 })) as {
    format?: { duration?: string };
    streams?: { codec_type?: string; width?: number; height?: number; duration?: string; tags?: { rotate?: string }; side_data_list?: { rotation?: number }[] }[];
  };
  const v = json.streams?.find((s) => s.codec_type === 'video' && s.width && s.height);
  if (!v) throw new Error('No picture in this file');
  const seconds = Number(json.format?.duration ?? v.duration ?? 0);
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('Could not read how long this video is');
  const rotation = Math.abs(Number(v.tags?.rotate ?? v.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0)) % 180;
  const [width, height] = rotation === 90 ? [v.height!, v.width!] : [v.width!, v.height!];
  return { durationMs: Math.round(seconds * 1000), width, height, hasAudio: !!json.streams?.some((s) => s.codec_type === 'audio') };
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
/** Fit to a short side, keeping proportions (even numbers, as H.264 needs). */
function fit(w: number, h: number, short: number) {
  if (Math.min(w, h) <= short) return { width: even(w), height: even(h) };
  const k = short / Math.min(w, h);
  return { width: even(w * k), height: even(h * k) };
}

/** One frame as a JPEG, at `atMs` (default: a tenth of the way in, after any fade from black). */
export async function grabFrame(input: string, probed: ProbedVideo, atMs?: number): Promise<Buffer> {
  const at = Math.min(Math.max(0, atMs ?? Math.min(probed.durationMs * 0.1, 3000)), Math.max(0, probed.durationMs - 100)) / 1000;
  const out = `${input}.frame.jpg`;
  try {
    await run('ffmpeg', ['-y', '-v', 'error', '-ss', at.toFixed(2), '-i', input, '-frames:v', '1', '-q:v', '2', out], { timeoutMs: 120_000 });
    return await readFile(out);
  } finally {
    await rm(out, { force: true });
  }
}

/**
 * Convert to MP4 (H.264 + AAC, "faststart" so it plays while loading) at each size up to the
 * original, plus a silent 4-second low-size loop. `outPath(file)` says where each file goes.
 * `onProgress` gets 0..1 across the whole job.
 */
export async function convertVideo(
  input: string,
  probed: ProbedVideo,
  outPath: (file: string) => string,
  onProgress?: (ratio: number) => void,
): Promise<ConvertedVideo> {
  const shortSide = Math.min(probed.width, probed.height);
  const rungs = VIDEO_RUNGS.filter((r) => r <= shortSide);
  const targets = rungs.length ? rungs.map((r) => ({ name: `${r}.mp4`, ...fit(probed.width, probed.height, r) })) : [{ name: `${even(shortSide)}.mp4`, ...fit(probed.width, probed.height, shortSide) }];
  const sources: ConvertedVideo['sources'] = [];
  const total = targets.length + 0.2;
  let done = 0;
  for (const t of targets) {
    const out = outPath(t.name);
    await mkdir(dirname(out), { recursive: true });
    const args = [
      '-y', '-v', 'error', '-i', input,
      '-map', '0:v:0', '-map', '0:a:0?',
      '-vf', `scale=${t.width}:${t.height}:flags=lanczos,format=yuv420p`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', t.height >= 1080 || t.width >= 1920 ? '23' : '24', '-profile:v', 'high', '-maxrate', t.height >= 1080 || t.width >= 1920 ? '6M' : '3M', '-bufsize', '8M',
      '-threads', '2',
      '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
      '-movflags', '+faststart',
      '-progress', 'pipe:1', '-nostats',
      out,
    ];
    await run('ffmpeg', args, {
      onLine: (line) => {
        const m = /^out_time_(?:us|ms)=(\d+)/.exec(line);
        if (m && onProgress) onProgress(Math.min(1, (done + Number(m[1]) / 1000 / probed.durationMs) / total));
      },
    });
    sources.push({ file: t.name, width: t.width, height: t.height, bytes: (await stat(out)).size });
    done += 1;
  }
  // The preview: four silent seconds from a third of the way in, small enough to play on hover.
  let preview: string | null = 'preview.mp4';
  try {
    const p = fit(probed.width, probed.height, 360);
    const start = probed.durationMs > 6000 ? (probed.durationMs / 3 / 1000).toFixed(2) : '0';
    await run('ffmpeg', ['-y', '-v', 'error', '-ss', start, '-i', input, '-t', '4', '-an', '-vf', `scale=${p.width}:${p.height},format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-threads', '2', '-movflags', '+faststart', outPath(preview)]);
  } catch {
    preview = null;
  }
  onProgress?.(1);
  return { sources: sources.sort((a, b) => b.height * b.width - a.height * a.width), preview };
}
