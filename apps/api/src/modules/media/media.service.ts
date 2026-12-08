import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { mkdir, open, readFile, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Queue, Worker } from 'bullmq';
import sharp from 'sharp';
import {
  createStorage, mediaKeys, processImage, probeVideo, convertVideo, grabFrame, videoToolsAvailable,
  ALLOWED_IMAGE_TYPES, ALLOWED_DOCUMENT_TYPES, ALLOWED_VIDEO_TYPES, VIDEO_MAX_BYTES, VIDEO_MAX_SECONDS, VIDEO_CHUNK_BYTES,
} from '@reberon/media';
import type { AdminMediaDTO, MediaUploadSessionDTO, MediaVideoSupportDTO } from '@reberon/contracts';
import type { MediaAsset, Prisma } from '@reberon/db';
import { PrismaService } from '../../common/prisma.service.js';
import { RedisService } from '../../common/redis.service.js';
import { badRequest } from '../../common/errors.js';
import { Events } from '../../common/events.js';
import { toMediaRef, type StoredVideo } from '../content/mappers.js';

const QUEUE = 'media';
const VIDEO_QUEUE = 'media-video';
const UPLOAD_TTL = 2 * 24 * 3600;
interface UploadSession {
  userId: string;
  name: string;
  type: string;
  bytes: number;
  chunks: number;
  folder: string | null;
  alt: string;
  isRendering: boolean;
}
const minutes = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

@Injectable()
export class MediaService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Media');
  readonly storage = createStorage();
  private queue!: Queue;
  private worker!: Worker;
  private videoQueue!: Queue;
  private videoWorker!: Worker;
  private toolsChecked: Promise<boolean> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly events: EventEmitter2,
  ) {}

  onModuleInit() {
    const connection = this.redis.bullConnection();
    this.queue = new Queue(QUEUE, { connection, defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 5000 }, removeOnComplete: 200 } });
    this.worker = new Worker(QUEUE, (job) => this.process(job.data.id as string), { connection, concurrency: 2 });
    this.worker.on('failed', async (job, err) => {
      this.log.warn(`processing ${job?.data?.id} failed: ${err.message}`);
      if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) await this.prisma.mediaAsset.update({ where: { id: job.data.id }, data: { status: 'FAILED' } }).catch(() => undefined);
    });
    // Videos: one at a time, so a long film never slows the website down.
    this.videoQueue = new Queue(VIDEO_QUEUE, { connection, defaultJobOptions: { attempts: 2, backoff: { type: 'fixed', delay: 30_000 }, removeOnComplete: 100, removeOnFail: 100 } });
    this.videoWorker = new Worker(VIDEO_QUEUE, (job) => this.processVideo(job.data.id as string), { connection, concurrency: 1, lockDuration: 120_000 });
    this.videoWorker.on('failed', async (job, err) => {
      this.log.warn(`video ${job?.data?.id} failed: ${err.message}`);
      if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) await this.failVideo(job.data.id as string, 'The video could not be converted. Try exporting it again as MP4 from the phone or editor.');
    });
  }

  async onModuleDestroy() {
    await this.worker?.close();
    await this.queue?.close();
    await this.videoWorker?.close();
    await this.videoQueue?.close();
  }

  toDTO(m: MediaAsset, usageCount?: number, progress?: number | null): AdminMediaDTO {
    const error = m.kind === 'VIDEO' && m.status === 'FAILED' ? ((m.video as StoredVideo | null)?.error ?? 'The video could not be converted.') : null;
    return {
      ...toMediaRef(m), originalName: m.originalName, mimeType: m.mimeType, bytes: m.bytes, status: m.status, tags: m.tags, folder: m.folder, createdAt: m.createdAt.toISOString(), usageCount,
      ...(m.kind === 'VIDEO' ? { durationMs: m.durationMs, progress: progress ?? null, error } : {}),
    };
  }

  /** How far each converting video has got (0–100), for the library's progress bars. */
  async progressOf(ids: string[]): Promise<Map<string, number>> {
    if (!ids.length) return new Map();
    const vals = await this.redis.client.mget(ids.map((id) => `media:progress:${id}`));
    return new Map(ids.flatMap((id, i) => (vals[i] ? [[id, Number(vals[i])] as const] : [])));
  }

  /* ── videos (ADR-092) ─────────────────────────────────────────────── */

  private path(key: string) {
    if (!this.storage.localPath) throw badRequest('Videos need the server’s own storage.');
    return this.storage.localPath(key);
  }

  async videoSupport(): Promise<MediaVideoSupportDTO> {
    this.toolsChecked ??= videoToolsAvailable();
    const available = (await this.toolsChecked) && !!this.storage.localPath;
    if (!available) this.toolsChecked = null; // installed later: ask again next time
    return { available, maxBytes: VIDEO_MAX_BYTES, maxSeconds: VIDEO_MAX_SECONDS, chunkBytes: VIDEO_CHUNK_BYTES, types: ALLOWED_VIDEO_TYPES };
  }

  private sessionKey = (id: string) => `media:upload:${id}`;
  private async session(id: string, userId: string) {
    const raw = await this.redis.client.get(this.sessionKey(id));
    if (!raw) throw badRequest('This upload has expired. Start it again.');
    const s = JSON.parse(raw) as UploadSession;
    if (s.userId !== userId) throw badRequest('This upload belongs to someone else.');
    return s;
  }
  private async received(id: string) {
    return (await this.redis.client.smembers(`${this.sessionKey(id)}:got`)).map(Number).sort((a, b) => a - b);
  }

  async startUpload(input: { name: string; type: string; bytes: number; folder?: string | null; alt?: string; isRendering?: boolean }, userId: string): Promise<MediaUploadSessionDTO> {
    const support = await this.videoSupport();
    if (!support.available) throw badRequest('Videos can’t be converted on this server yet (ffmpeg is not installed). Photos still work.');
    const type = input.type || (/\.mov$/i.test(input.name) ? 'video/quicktime' : /\.mkv$/i.test(input.name) ? 'video/x-matroska' : '');
    if (!ALLOWED_VIDEO_TYPES.includes(type)) throw badRequest('Upload a video as MP4, MOV, WebM, MKV or 3GP.');
    if (input.bytes > VIDEO_MAX_BYTES) throw badRequest(`That video is ${Math.round(input.bytes / 1048576)} MB; the most is ${VIDEO_MAX_BYTES / 1048576} MB. Trim it or export it smaller.`);
    const uploadId = randomUUID();
    const chunks = Math.ceil(input.bytes / VIDEO_CHUNK_BYTES);
    const s: UploadSession = { userId, name: input.name.slice(0, 200), type, bytes: input.bytes, chunks, folder: input.folder || null, alt: input.alt ?? '', isRendering: !!input.isRendering };
    await this.redis.client.set(this.sessionKey(uploadId), JSON.stringify(s), 'EX', UPLOAD_TTL);
    return { uploadId, chunkBytes: VIDEO_CHUNK_BYTES, chunks, received: [] };
  }

  async uploadStatus(uploadId: string, userId: string): Promise<MediaUploadSessionDTO> {
    const s = await this.session(uploadId, userId);
    return { uploadId, chunkBytes: VIDEO_CHUNK_BYTES, chunks: s.chunks, received: await this.received(uploadId) };
  }

  async putChunk(uploadId: string, index: number, body: Buffer, userId: string) {
    const s = await this.session(uploadId, userId);
    if (!Number.isInteger(index) || index < 0 || index >= s.chunks) throw badRequest('That piece is not part of this upload.');
    const expected = index === s.chunks - 1 ? s.bytes - VIDEO_CHUNK_BYTES * (s.chunks - 1) : VIDEO_CHUNK_BYTES;
    if (body.length !== expected) throw badRequest(`Piece ${index + 1} arrived incomplete (${body.length} of ${expected} bytes). It will be sent again.`);
    await this.storage.put(mediaKeys.uploadPart(uploadId, index), body, 'application/octet-stream');
    await this.redis.client.sadd(`${this.sessionKey(uploadId)}:got`, String(index));
    await this.redis.client.expire(`${this.sessionKey(uploadId)}:got`, UPLOAD_TTL);
    return { received: index };
  }

  /** All pieces are in: join them, check it is a real video of allowed length, and queue the conversion. */
  async completeUpload(uploadId: string, userId: string) {
    const s = await this.session(uploadId, userId);
    const got = new Set(await this.received(uploadId));
    const missing = Array.from({ length: s.chunks }, (_, i) => i).filter((i) => !got.has(i));
    if (missing.length) throw badRequest(`${missing.length} piece${missing.length > 1 ? 's are' : ' is'} still missing.`);
    const ext = (s.name.split('.').pop() ?? 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'mp4';
    const asset = await this.prisma.mediaAsset.create({
      data: {
        kind: 'VIDEO', status: 'PROCESSING', storageKey: 'pending', originalName: s.name, mimeType: s.type, bytes: s.bytes,
        alt: s.alt ? { en: s.alt } : {}, folder: s.folder, isRendering: s.isRendering, uploadedById: userId,
      },
    });
    const key = mediaKeys.original(asset.id, ext);
    const target = this.path(key);
    try {
      await mkdir(dirname(target), { recursive: true });
      const out = await open(target, 'w');
      try {
        for (let i = 0; i < s.chunks; i++) await out.write(await readFile(this.path(mediaKeys.uploadPart(uploadId, i))));
      } finally {
        await out.close();
      }
      let probed;
      try {
        probed = await probeVideo(target);
      } catch {
        throw badRequest('That file is not a video we can read. Export it again as MP4.');
      }
      if (probed.durationMs > (VIDEO_MAX_SECONDS + 1) * 1000) throw badRequest(`That video is ${minutes(probed.durationMs / 1000)} long; the most is ${VIDEO_MAX_SECONDS / 60} minutes. Trim it and upload again.`);
      const updated = await this.prisma.mediaAsset.update({ where: { id: asset.id }, data: { storageKey: key, durationMs: probed.durationMs, width: probed.width, height: probed.height } });
      await this.videoQueue.add('convert', { id: asset.id });
      return this.toDTO(updated, undefined, 0);
    } catch (e) {
      await this.prisma.mediaAsset.delete({ where: { id: asset.id } }).catch(() => undefined);
      await rm(target, { force: true });
      throw e;
    } finally {
      await this.storage.remove(mediaKeys.uploadDir(uploadId));
      await this.redis.client.del(this.sessionKey(uploadId), `${this.sessionKey(uploadId)}:got`);
    }
  }

  private async failVideo(id: string, error: string) {
    const m = await this.prisma.mediaAsset.findUnique({ where: { id } });
    if (!m) return;
    await this.prisma.mediaAsset.update({ where: { id }, data: { status: 'FAILED', video: { ...((m.video as object | null) ?? {}), error } as Prisma.InputJsonValue } });
    await this.redis.client.del(`media:progress:${id}`);
  }

  async processVideo(id: string) {
    const asset = await this.prisma.mediaAsset.findUnique({ where: { id } });
    if (!asset || asset.deletedAt) return;
    const input = this.path(asset.storageKey);
    const probed = await probeVideo(input);
    const progressKey = `media:progress:${id}`;
    let last = -1;
    const onProgress = (r: number) => {
      const pct = Math.min(99, Math.floor(r * 100));
      if (pct !== last) {
        last = pct;
        void this.redis.client.set(progressKey, String(pct), 'EX', 3600);
      }
    };
    await this.redis.client.set(progressKey, '0', 'EX', 3600);
    // The poster is an ordinary image (all sizes, placeholder, colour), so every photo slot can show it.
    const poster = await processImage(id, await grabFrame(input, probed), this.storage);
    const converted = await convertVideo(input, probed, (file) => this.path(mediaKeys.video(id, file)), onProgress);
    const video: StoredVideo = { sources: converted.sources, preview: converted.preview, hasAudio: probed.hasAudio };
    await this.prisma.mediaAsset.update({
      where: { id },
      data: {
        status: 'READY', durationMs: probed.durationMs, width: poster.width, height: poster.height, lqip: poster.lqip, dominantColor: poster.dominantColor,
        variants: poster.variants as unknown as Prisma.InputJsonValue, video: video as unknown as Prisma.InputJsonValue,
      },
    });
    await this.redis.client.del(progressKey);
    this.log.log(`converted ${asset.originalName} (${probed.width}×${probed.height}, ${minutes(probed.durationMs / 1000)}) → ${converted.sources.map((s) => s.file).join(', ')}`);
    await this.events.emitAsync(Events.ContentChanged, { tags: ['media', 'gallery'] });
  }

  /** Use another moment of the video as its poster. */
  async setPoster(id: string, atMs: number) {
    const asset = await this.prisma.mediaAsset.findFirst({ where: { id, deletedAt: null } });
    if (!asset || asset.kind !== 'VIDEO') throw badRequest('Only a video has poster frames.');
    if (asset.status !== 'READY') throw badRequest('Wait until the video has finished converting.');
    const input = this.path(asset.storageKey);
    const probed = await probeVideo(input);
    const poster = await processImage(id, await grabFrame(input, probed, atMs), this.storage);
    const video = { ...((asset.video as object | null) ?? {}), posterV: Date.now().toString(36) };
    const updated = await this.prisma.mediaAsset.update({
      where: { id },
      data: { lqip: poster.lqip, dominantColor: poster.dominantColor, variants: poster.variants as unknown as Prisma.InputJsonValue, video: video as Prisma.InputJsonValue },
    });
    await this.events.emitAsync(Events.ContentChanged, { tags: ['media', 'gallery'] });
    return this.toDTO(updated);
  }

  /** Convert again (after a failure, or once ffmpeg is installed). */
  async retryVideo(id: string) {
    const asset = await this.prisma.mediaAsset.findFirst({ where: { id, deletedAt: null } });
    if (!asset || asset.kind !== 'VIDEO') throw badRequest('Only a video can be converted.');
    const updated = await this.prisma.mediaAsset.update({ where: { id }, data: { status: 'PROCESSING' } });
    await this.videoQueue.add('convert', { id });
    return this.toDTO(updated, undefined, 0);
  }

  async upload(file: Express.Multer.File, meta: { folder?: string; alt?: string; isRendering?: boolean }, userId: string) {
    // Trust the bytes, not the browser's declared type.
    const isImage = ALLOWED_IMAGE_TYPES.includes(file.mimetype);
    const isDoc = ALLOWED_DOCUMENT_TYPES.includes(file.mimetype) && file.buffer.subarray(0, 5).toString() === '%PDF-';
    if (!isImage && !isDoc) {
      if (ALLOWED_VIDEO_TYPES.includes(file.mimetype)) throw badRequest('Videos upload in pieces: use the Media library’s Upload button.');
      throw badRequest('Upload photos (JPEG, PNG, WebP, HEIC), videos (MP4, MOV, WebM) or PDF documents.');
    }
    if (isImage) {
      try {
        await sharp(file.buffer).metadata();
      } catch {
        throw badRequest('That file is not a readable image.');
      }
    }
    const ext = (file.originalname.split('.').pop() ?? (isDoc ? 'pdf' : 'jpg')).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5);
    const asset = await this.prisma.mediaAsset.create({
      data: {
        kind: isImage ? 'IMAGE' : 'DOCUMENT',
        status: isImage ? 'PROCESSING' : 'READY',
        storageKey: 'pending',
        originalName: file.originalname.slice(0, 200),
        mimeType: file.mimetype,
        bytes: file.size,
        alt: meta.alt ? { en: meta.alt } : {},
        folder: meta.folder || null,
        isRendering: meta.isRendering ?? false,
        uploadedById: userId,
      },
    });
    const key = mediaKeys.original(asset.id, ext);
    await this.storage.put(key, file.buffer, file.mimetype);
    if (isDoc) await this.storage.put(mediaKeys.file(asset.id, file.originalname.replace(/[^\w.-]/g, '_')), file.buffer, file.mimetype);
    const updated = await this.prisma.mediaAsset.update({ where: { id: asset.id }, data: { storageKey: key, originalName: isDoc ? file.originalname.replace(/[^\w.-]/g, '_') : asset.originalName } });
    if (isImage) await this.queue.add('process', { id: asset.id });
    return this.toDTO(updated);
  }

  async process(id: string) {
    const asset = await this.prisma.mediaAsset.findUniqueOrThrow({ where: { id } });
    const original = await this.storage.get(asset.storageKey);
    const p = await processImage(id, original, this.storage);
    await this.prisma.mediaAsset.update({
      where: { id },
      data: { status: 'READY', width: p.width, height: p.height, lqip: p.lqip, dominantColor: p.dominantColor, variants: p.variants as unknown as Prisma.InputJsonValue },
    });
    this.log.log(`processed ${asset.originalName} (${p.width}×${p.height})`);
    await this.events.emitAsync(Events.ContentChanged, { tags: ['media'] });
  }

  /** Every place a media asset is referenced, so nobody deletes a photo the site still shows. */
  async usages(id: string) {
    const like = `%${id}%`;
    const [rooms, facilities, dests, progress, pages, settings] = await Promise.all([
      this.prisma.roomType.findMany({ where: { deletedAt: null, OR: [{ heroMediaId: id }, { floorPlanMediaId: id }, { galleryIds: { has: id } }] }, select: { id: true, name: true } }),
      this.prisma.facility.findMany({ where: { deletedAt: null, mediaIds: { has: id } }, select: { id: true, name: true } }),
      this.prisma.$queryRaw<{ id: string; name: unknown }[]>`SELECT id, name FROM "Destination" WHERE "deletedAt" IS NULL AND ("heroMediaId" = ${id}::uuid OR ${id} = ANY("galleryIds") OR blocks::text LIKE ${like})`,
      this.prisma.progressUpdate.findMany({ where: { deletedAt: null, mediaIds: { has: id } }, select: { id: true, title: true } }),
      this.prisma.$queryRaw<{ id: string; title: unknown; slug: string }[]>`
        SELECT DISTINCT p.id, p.title, p.slug FROM "Page" p LEFT JOIN "PageVersion" v ON v.id = p."publishedVersionId"
        WHERE p."deletedAt" IS NULL AND (p."draftBlocks"::text LIKE ${like} OR p."draftSeo"::text LIKE ${like} OR v.blocks::text LIKE ${like})`,
      this.prisma.$queryRaw<{ key: string }[]>`SELECT key FROM "Setting" WHERE value::text LIKE ${like}`,
    ]);
    const label = (v: unknown) => (v && typeof v === 'object' ? ((v as Record<string, string>).en ?? '') : '');
    return [
      ...rooms.map((r) => ({ type: 'Room type', id: r.id, label: label(r.name), href: `/website/rooms/${r.id}` })),
      ...facilities.map((r) => ({ type: 'Facility', id: r.id, label: label(r.name), href: `/website/facilities/${r.id}` })),
      ...dests.map((r) => ({ type: 'Destination', id: r.id, label: label(r.name), href: `/website/destinations/${r.id}` })),
      ...progress.map((r) => ({ type: 'Progress update', id: r.id, label: label(r.title), href: `/website/rising/${r.id}` })),
      ...pages.map((r) => ({ type: 'Page', id: r.id, label: `${label(r.title)} (/${r.slug})`, href: `/website/pages/${r.id}` })),
      ...settings.map((s) => ({ type: 'Setting', id: s.key, label: s.key, href: '/settings' })),
    ];
  }

  async remove(asset: MediaAsset) {
    await this.prisma.mediaAsset.update({ where: { id: asset.id }, data: { deletedAt: new Date() } });
    await this.storage.remove(`public/i/${asset.id}`);
    await this.storage.remove(`public/f/${asset.id}`);
    if (asset.kind === 'VIDEO') {
      await this.storage.remove(`public/v/${asset.id}`);
      // Originals of videos are large; nothing needs them once the video is gone.
      if (asset.storageKey !== 'pending') await this.storage.remove(asset.storageKey);
    }
  }
}
