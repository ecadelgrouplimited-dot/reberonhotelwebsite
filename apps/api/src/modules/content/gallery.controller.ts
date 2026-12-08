import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { z } from 'zod';
import {
  GALLERY_TEXT_DEFAULT, zGalleryAddInput, zGalleryAlbumInput, zGalleryBulkInput, zGalleryImportInput, zGalleryItemInput, zGalleryTextInput, zReorderInput,
  type AdminGalleryDTO, type GalleryDTO, type GalleryLibraryDTO, type GalleryTextDTO,
} from '@reberon/contracts';
import { slugify } from '@reberon/utils';
import { Prisma } from '@reberon/db';
import { PrismaService } from '../../common/prisma.service.js';
import { CacheService } from '../../common/cache.service.js';
import { CurrentUser, Requires, type AuthUser } from '../../common/auth.js';
import { ZodPipe } from '../../common/zod.pipe.js';
import { badRequest, notFound } from '../../common/errors.js';
import { ContentOps } from './catalog.admin.controller.js';
import { lt, toMediaRef } from './mappers.js';

const TTL = 300;
const TAGS = ['gallery', 'media'];
const TEXT_KEYS = ['eyebrow', 'heading', 'intro'] as const;

async function readText(prisma: PrismaService): Promise<GalleryTextDTO> {
  const rows = await prisma.setting.findMany({ where: { key: { in: TEXT_KEYS.map((k) => `gallery.${k}`) } } });
  const out: GalleryTextDTO = { ...GALLERY_TEXT_DEFAULT };
  for (const r of rows) {
    const k = r.key.slice('gallery.'.length) as (typeof TEXT_KEYS)[number];
    const v = lt(r.value);
    if (Object.keys(v).length) out[k] = v;
  }
  return out;
}

/** What guests see: visible photos that are processed, in the House's order, with their albums. */
@Controller('v1/public')
export class PublicGalleryController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  @Get('gallery')
  gallery(): Promise<GalleryDTO> {
    return this.cache.wrap('gallery', TAGS, TTL, async () => {
      const [text, albums, rows] = await Promise.all([
        readText(this.prisma),
        this.prisma.galleryAlbum.findMany({ where: { isVisible: true }, orderBy: { order: 'asc' } }),
        this.prisma.galleryItem.findMany({
          where: { isVisible: true, media: { deletedAt: null, status: 'READY', kind: { in: ['IMAGE', 'VIDEO'] } } },
          include: { media: true },
          orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
        }),
      ]);
      const live = new Set(albums.map((a) => a.id));
      const items = rows.map((r) => ({
        id: r.id,
        media: toMediaRef(r.media),
        caption: r.caption ? lt(r.caption) : null,
        albumId: r.albumId && live.has(r.albumId) ? r.albumId : null,
        featured: r.featured,
      }));
      const counts = new Map<string, number>();
      for (const i of items) if (i.albumId) counts.set(i.albumId, (counts.get(i.albumId) ?? 0) + 1);
      const newest = rows.reduce<Date | null>((m, r) => (!m || r.updatedAt > m ? r.updatedAt : m), null);
      return {
        text,
        albums: albums.filter((a) => counts.get(a.id)).map((a) => ({ id: a.id, slug: a.slug, title: lt(a.title), blurb: a.blurb ? lt(a.blurb) : null, count: counts.get(a.id)! })),
        items,
        updatedAt: newest?.toISOString() ?? null,
      };
    });
  }
}

@Controller('v1/admin/gallery')
export class GalleryAdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ops: ContentOps,
  ) {}

  @Get()
  @Requires('content:read')
  async list(): Promise<AdminGalleryDTO> {
    const [text, albums, rows] = await Promise.all([
      readText(this.prisma),
      this.prisma.galleryAlbum.findMany({ orderBy: { order: 'asc' }, include: { _count: { select: { items: true } } } }),
      this.prisma.galleryItem.findMany({ where: { media: { deletedAt: null } }, include: { media: true }, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] }),
    ]);
    return {
      text,
      albums: albums.map((a) => ({ id: a.id, slug: a.slug, title: lt(a.title), blurb: a.blurb ? lt(a.blurb) : null, count: a._count.items, order: a.order, isVisible: a.isVisible })),
      items: rows.map((r) => ({
        id: r.id, media: toMediaRef(r.media), caption: r.caption ? lt(r.caption) : null, albumId: r.albumId, featured: r.featured,
        order: r.order, isVisible: r.isVisible, ready: r.media.status === 'READY',
      })),
    };
  }

  /** Put photographs from the Media library (or just uploaded there) into the gallery, after the ones already there. */
  @Post('items')
  @Requires('content:write')
  async add(@Body(new ZodPipe(zGalleryAddInput)) body: z.infer<typeof zGalleryAddInput>, @CurrentUser() user: AuthUser, @Req() req: Request) {
    if (body.albumId && !(await this.prisma.galleryAlbum.findUnique({ where: { id: body.albumId } }))) throw notFound('Album');
    const ids = [...new Set(body.mediaIds)];
    const media = await this.prisma.mediaAsset.findMany({ where: { id: { in: ids }, deletedAt: null, kind: { in: ['IMAGE', 'VIDEO'] } }, select: { id: true } });
    const have = new Set((await this.prisma.galleryItem.findMany({ where: { mediaId: { in: ids } }, select: { mediaId: true } })).map((r) => r.mediaId));
    const fresh = ids.filter((id) => media.some((m) => m.id === id) && !have.has(id));
    if (!fresh.length) return { added: 0, skipped: ids.length };
    const last = await this.prisma.galleryItem.aggregate({ _max: { order: true } });
    const start = (last._max.order ?? -1) + 1;
    await this.prisma.galleryItem.createMany({ data: fresh.map((mediaId, i) => ({ mediaId, albumId: body.albumId ?? null, order: start + i })) });
    await this.ops.done(user, req, 'gallery.add', 'GalleryItem', fresh[0]!, `Added ${fresh.length} photo${fresh.length > 1 ? 's or videos' : ' or video'} to the gallery`, TAGS);
    return { added: fresh.length, skipped: ids.length - fresh.length };
  }

  /** How many library photographs are not in the gallery yet (real photographs, and drawings apart). */
  @Get('library')
  @Requires('content:read')
  async library(): Promise<GalleryLibraryDTO> {
    const where = { deletedAt: null, kind: { in: ['IMAGE', 'VIDEO'] as ('IMAGE' | 'VIDEO')[] }, status: 'READY' as const, galleryItems: { none: {} } };
    const [real, drawings] = await Promise.all([
      this.prisma.mediaAsset.count({ where: { ...where, isRendering: false } }),
      this.prisma.mediaAsset.count({ where: { ...where, isRendering: true } }),
    ]);
    return { real, drawings };
  }

  /** Every library photograph not yet in the gallery, in file-name order (camera sequences stay together). */
  @Post('import')
  @HttpCode(200)
  @Requires('content:write')
  async importLibrary(@Body(new ZodPipe(zGalleryImportInput)) body: z.infer<typeof zGalleryImportInput>, @CurrentUser() user: AuthUser, @Req() req: Request) {
    if (body.albumId && !(await this.prisma.galleryAlbum.findUnique({ where: { id: body.albumId } }))) throw notFound('Album');
    const rows = await this.prisma.mediaAsset.findMany({
      where: { deletedAt: null, kind: { in: ['IMAGE', 'VIDEO'] }, status: 'READY', galleryItems: { none: {} }, ...(body.includeDrawings ? {} : { isRendering: false }) },
      select: { id: true },
      orderBy: [{ originalName: 'asc' }, { createdAt: 'asc' }],
      take: 1000,
    });
    if (!rows.length) return { added: 0 };
    const last = await this.prisma.galleryItem.aggregate({ _max: { order: true } });
    const start = (last._max.order ?? -1) + 1;
    await this.prisma.galleryItem.createMany({ data: rows.map((r, i) => ({ mediaId: r.id, albumId: body.albumId ?? null, order: start + i })), skipDuplicates: true });
    await this.ops.done(user, req, 'gallery.import', 'GalleryItem', rows[0]!.id, `Imported ${rows.length} photographs and videos from the Media library into the gallery`, TAGS);
    return { added: rows.length };
  }

  @Patch('items/:id')
  @Requires('content:write')
  async update(@Param('id') id: string, @Body(new ZodPipe(zGalleryItemInput)) body: z.infer<typeof zGalleryItemInput>, @CurrentUser() user: AuthUser, @Req() req: Request) {
    if (body.albumId && !(await this.prisma.galleryAlbum.findUnique({ where: { id: body.albumId } }))) throw notFound('Album');
    const data: Prisma.GalleryItemUncheckedUpdateInput = {};
    if (body.albumId !== undefined) data.albumId = body.albumId;
    if (body.featured !== undefined) data.featured = body.featured;
    if (body.isVisible !== undefined) data.isVisible = body.isVisible;
    if (body.caption !== undefined) data.caption = body.caption && Object.values(body.caption).some((v) => v.trim()) ? body.caption : Prisma.DbNull;
    const row = await this.prisma.galleryItem.update({ where: { id }, data }).catch(() => null);
    if (!row) throw notFound('Photo');
    await this.ops.done(user, req, 'gallery.update', 'GalleryItem', id, 'Edited a gallery photo', TAGS);
    return { ok: true };
  }

  @Post('items/bulk')
  @HttpCode(200)
  @Requires('content:write')
  async bulk(@Body(new ZodPipe(zGalleryBulkInput)) body: z.infer<typeof zGalleryBulkInput>, @CurrentUser() user: AuthUser, @Req() req: Request) {
    if (body.albumId && !(await this.prisma.galleryAlbum.findUnique({ where: { id: body.albumId } }))) throw notFound('Album');
    const where = { id: { in: body.ids } };
    if (body.remove) {
      const r = await this.prisma.galleryItem.deleteMany({ where });
      await this.ops.done(user, req, 'gallery.remove', 'GalleryItem', body.ids[0]!, `Took ${r.count} photo${r.count === 1 ? '' : 's'} out of the gallery`, TAGS);
      return { count: r.count };
    }
    const data: Prisma.GalleryItemUncheckedUpdateManyInput = {};
    if (body.albumId !== undefined) data.albumId = body.albumId;
    if (body.isVisible !== undefined) data.isVisible = body.isVisible;
    if (body.featured !== undefined) data.featured = body.featured;
    if (!Object.keys(data).length) throw badRequest('Nothing to change');
    const r = await this.prisma.galleryItem.updateMany({ where, data });
    await this.ops.done(user, req, 'gallery.update', 'GalleryItem', body.ids[0]!, `Changed ${r.count} gallery photo${r.count === 1 ? '' : 's'}`, TAGS);
    return { count: r.count };
  }

  @Delete('items/:id')
  @HttpCode(204)
  @Requires('content:write')
  async remove(@Param('id') id: string, @CurrentUser() user: AuthUser, @Req() req: Request) {
    await this.prisma.galleryItem.delete({ where: { id } }).catch(() => { throw notFound('Photo'); });
    await this.ops.done(user, req, 'gallery.remove', 'GalleryItem', id, 'Took a photo out of the gallery (it stays in the Media library)', TAGS);
  }

  /** The order the website shows. Ids not listed keep their place after the listed ones. */
  @Post('items/reorder')
  @HttpCode(200)
  @Requires('content:write')
  async reorder(@Body(new ZodPipe(zReorderInput)) body: z.infer<typeof zReorderInput>, @CurrentUser() user: AuthUser, @Req() req: Request) {
    await this.prisma.$transaction(body.ids.map((id, order) => this.prisma.galleryItem.updateMany({ where: { id }, data: { order } })));
    await this.ops.done(user, req, 'gallery.reorder', 'GalleryItem', body.ids[0]!, 'Reordered the gallery', TAGS);
    return { ok: true };
  }

  @Post('albums')
  @Requires('content:write')
  async createAlbum(@Body(new ZodPipe(zGalleryAlbumInput)) body: z.infer<typeof zGalleryAlbumInput>, @CurrentUser() user: AuthUser, @Req() req: Request) {
    const name = (body.title.en ?? Object.values(body.title)[0] ?? '').trim();
    if (!name) throw badRequest('Give the album a name');
    let slug = slugify(name) || 'album';
    for (let n = 2; await this.prisma.galleryAlbum.findUnique({ where: { slug } }); n++) slug = `${slugify(name)}-${n}`;
    const last = await this.prisma.galleryAlbum.aggregate({ _max: { order: true } });
    const a = await this.prisma.galleryAlbum.create({ data: { slug, title: body.title, blurb: body.blurb ?? undefined, isVisible: body.isVisible ?? true, order: (last._max.order ?? -1) + 1 } });
    await this.ops.done(user, req, 'gallery.album.create', 'GalleryAlbum', a.id, `Created gallery album “${name}”`, TAGS);
    return { id: a.id, slug: a.slug };
  }

  @Patch('albums/:id')
  @Requires('content:write')
  async updateAlbum(@Param('id') id: string, @Body(new ZodPipe(zGalleryAlbumInput.partial())) body: Partial<z.infer<typeof zGalleryAlbumInput>>, @CurrentUser() user: AuthUser, @Req() req: Request) {
    const a = await this.prisma.galleryAlbum.update({ where: { id }, data: { ...body, blurb: body.blurb === null ? undefined : body.blurb } }).catch(() => null);
    if (!a) throw notFound('Album');
    await this.ops.done(user, req, 'gallery.album.update', 'GalleryAlbum', id, 'Edited a gallery album', TAGS);
    return { ok: true };
  }

  /** Its photos stay in the gallery, just without an album. */
  @Delete('albums/:id')
  @HttpCode(204)
  @Requires('content:write')
  async deleteAlbum(@Param('id') id: string, @CurrentUser() user: AuthUser, @Req() req: Request) {
    await this.prisma.galleryAlbum.delete({ where: { id } }).catch(() => { throw notFound('Album'); });
    await this.ops.done(user, req, 'gallery.album.delete', 'GalleryAlbum', id, 'Deleted a gallery album', TAGS);
  }

  @Post('albums/reorder')
  @HttpCode(200)
  @Requires('content:write')
  async reorderAlbums(@Body(new ZodPipe(zReorderInput)) body: z.infer<typeof zReorderInput>, @CurrentUser() user: AuthUser, @Req() req: Request) {
    await this.prisma.$transaction(body.ids.map((id, order) => this.prisma.galleryAlbum.updateMany({ where: { id }, data: { order } })));
    await this.ops.done(user, req, 'gallery.album.reorder', 'GalleryAlbum', body.ids[0]!, 'Reordered the gallery albums', TAGS);
    return { ok: true };
  }

  /** The heading and introduction at the top of the public page. */
  @Put('text')
  @Requires('content:write')
  async setText(@Body(new ZodPipe(zGalleryTextInput)) body: z.infer<typeof zGalleryTextInput>, @CurrentUser() user: AuthUser, @Req() req: Request) {
    await this.prisma.$transaction(TEXT_KEYS.map((k) => this.prisma.setting.upsert({
      where: { key: `gallery.${k}` }, create: { key: `gallery.${k}`, value: body[k], group: 'GENERAL', updatedById: user.id }, update: { value: body[k], updatedById: user.id },
    })));
    await this.ops.done(user, req, 'gallery.text', 'Setting', 'gallery', 'Edited the gallery heading and introduction', TAGS);
    return { ok: true };
  }
}
