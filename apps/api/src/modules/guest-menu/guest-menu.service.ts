import { Injectable } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import type { Prisma, MediaAsset } from '@reberon/db';
import {
  GUEST_MENU_DEFAULT_SETTINGS,
  GUEST_MENU_ICONS,
  GUEST_MENU_TAGS,
  kampalaYmd,
  zGuestMenuSettingsInput,
  type GuestMenuAdminDTO,
  type GuestMenuDTO,
  type GuestMenuIcon,
  type GuestMenuItemDTO,
  type GuestMenuPlacement,
  type GuestMenuPublicDTO,
  type GuestMenuQrDTO,
  type GuestMenuScanDTO,
  type GuestMenuSectionDTO,
  type GuestMenuSettings,
  type GuestMenuTag,
  type zGuestMenuInput,
  type zGuestMenuItemInput,
  type zGuestMenuQrBulkInput,
  type zGuestMenuQrInput,
  type zGuestMenuSectionInput,
} from '@reberon/contracts';
import type { z } from 'zod';
import { PrismaService } from '../../common/prisma.service.js';
import { CacheService } from '../../common/cache.service.js';
import { AuditService } from '../../common/audit.service.js';
import type { AuthUser } from '../../common/auth.js';
import { badRequest, notFound } from '../../common/errors.js';
import { env } from '../../config.js';
import { toMediaRef } from '../content/mappers.js';

const SETTINGS_KEY = 'guestMenu';
const TAG = 'guestmenu';
const TTL = 300;
/** No 0/o, 1/l/i: a code someone reads off a sticker can be typed back. */
const CODE_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';

const imageOf = (m: MediaAsset | null) => (m && !m.deletedAt ? toMediaRef(m) : null);
const ymd = () => {
  const { y, m, d } = kampalaYmd();
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

type SectionRow = Prisma.GuestMenuSectionGetPayload<{ include: { image: true; items: { include: { image: true } } } }>;
type MenuRow = Prisma.GuestMenuGetPayload<{ include: { sections: { include: { image: true; items: { include: { image: true } } } } } }>;
type ItemRow = Prisma.GuestMenuItemGetPayload<{ include: { image: true } }>;

const menuInclude = {
  sections: {
    orderBy: { sortOrder: 'asc' },
    include: { image: true, items: { orderBy: { sortOrder: 'asc' }, include: { image: true } } },
  },
} as const satisfies Prisma.GuestMenuInclude;

/** One price per column of the section: pad with "not served", drop extras. */
function alignPrices(raw: unknown, columns: number): (string | null)[] {
  const list = Array.isArray(raw) ? raw : [];
  const n = Math.max(1, columns);
  return Array.from({ length: n }, (_, i) => {
    const v = list[i];
    return typeof v === 'string' && /^\d+$/.test(v) ? v : null;
  });
}

function toItem(i: ItemRow, columns: number): GuestMenuItemDTO {
  return {
    id: i.id,
    sectionId: i.sectionId,
    name: i.name,
    size: i.size,
    description: i.description,
    prices: alignPrices(i.prices, columns),
    currency: 'UGX',
    tags: i.tags.filter((t): t is GuestMenuTag => (GUEST_MENU_TAGS as readonly string[]).includes(t)),
    image: imageOf(i.image),
    isAvailable: i.isAvailable,
    isHidden: i.isHidden,
    sortOrder: i.sortOrder,
  };
}

const iconOf = (v: string | null): GuestMenuIcon | null => ((GUEST_MENU_ICONS as readonly string[]).includes(v ?? '') ? (v as GuestMenuIcon) : null);

function toSection(s: SectionRow, guests = false): GuestMenuSectionDTO {
  return {
    id: s.id,
    menuId: s.menuId,
    title: s.title,
    subtitle: s.subtitle,
    icon: iconOf(s.icon),
    priceLabels: s.priceLabels,
    note: s.note,
    image: imageOf(s.image),
    isActive: s.isActive,
    sortOrder: s.sortOrder,
    items: s.items.filter((i) => !guests || !i.isHidden).map((i) => toItem(i, s.priceLabels.length)),
  };
}

function toMenu(m: MenuRow, guests = false): GuestMenuDTO {
  return {
    id: m.id,
    slug: m.slug,
    name: m.name,
    tagline: m.tagline,
    icon: iconOf(m.icon),
    isActive: m.isActive,
    sortOrder: m.sortOrder,
    sections: m.sections
      .filter((s) => !guests || s.isActive)
      .map((s) => toSection(s, guests))
      .filter((s) => !guests || s.items.length > 0 || !!s.note),
  };
}

const slugify = (v: string) =>
  v
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'menu';

@Injectable()
export class GuestMenuService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly audit: AuditService,
  ) {}

  /* ───────────── Reads ───────────── */

  async settings(): Promise<GuestMenuSettings> {
    const row = await this.prisma.setting.findUnique({ where: { key: SETTINGS_KEY } });
    const stored = (row?.value ?? {}) as Partial<GuestMenuSettings>;
    return { ...GUEST_MENU_DEFAULT_SETTINGS, ...stored, occasions: { ...GUEST_MENU_DEFAULT_SETTINGS.occasions, ...(stored.occasions ?? {}) } };
  }

  async admin(): Promise<GuestMenuAdminDTO> {
    const today = ymd();
    const [menus, settings, scans, scansToday] = await Promise.all([
      this.prisma.guestMenu.findMany({ orderBy: { sortOrder: 'asc' }, include: menuInclude }),
      this.settings(),
      this.prisma.guestMenuScan.count(),
      this.prisma.guestMenuScan.count({ where: { day: today } }),
    ]);
    const all = menus.flatMap((m) => m.sections.flatMap((s) => s.items));
    return {
      menus: menus.map((m) => toMenu(m)),
      settings,
      menuUrl: env.MENU_URL,
      stats: { items: all.length, hidden: all.filter((i) => i.isHidden).length, soldOut: all.filter((i) => !i.isAvailable).length, scans, scansToday },
    };
  }

  /** The guests' menu: active menus and sections, items not hidden. Cached; any edit clears it. */
  publicMenu(): Promise<GuestMenuPublicDTO> {
    return this.cache.wrap('guestmenu:public', [TAG], TTL, async () => {
      const [menus, s] = await Promise.all([
        this.prisma.guestMenu.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' }, include: menuInclude }),
        this.settings(),
      ]);
      const { announcementUntil, ...settings } = s;
      // An announcement with an end date stops on its own (checked again when the cache refreshes).
      if (announcementUntil && announcementUntil < ymd()) settings.announcement = null;
      const stamps = menus.flatMap((m) => [m.updatedAt, ...m.sections.flatMap((x) => [x.updatedAt, ...x.items.map((i) => i.updatedAt)])]);
      const latest = stamps.reduce((a, b) => (b > a ? b : a), new Date(0));
      return {
        settings,
        menus: menus.map((m) => toMenu(m, true)).filter((m) => m.sections.length > 0),
        updatedAt: latest.toISOString(),
      };
    });
  }

  private changed() {
    return this.cache.bust([TAG]);
  }

  private async record(actor: AuthUser, action: string, entityType: string, entityId: string | null, summary: string) {
    await this.audit.record({ actor, action, entityType, entityId, summary });
    await this.changed();
  }

  /* ───────────── Settings ───────────── */

  async saveSettings(input: z.infer<typeof zGuestMenuSettingsInput>, actor: AuthUser) {
    const value = zGuestMenuSettingsInput.parse(input);
    await this.prisma.setting.upsert({
      where: { key: SETTINGS_KEY },
      create: { key: SETTINGS_KEY, value: value as unknown as Prisma.InputJsonValue, group: 'GENERAL', updatedById: actor.staffOnly ? null : actor.id },
      update: { value: value as unknown as Prisma.InputJsonValue, updatedById: actor.staffOnly ? null : actor.id },
    });
    await this.record(actor, 'guestmenu.settings', 'Setting', SETTINGS_KEY, `Guest menu look and details saved (theme ${value.themeMode === 'AUTO' ? `automatic, everyday ${value.baseTheme}` : value.fixedTheme})`);
    return this.settings();
  }

  /* ───────────── Menus ───────────── */

  async createMenu(input: z.infer<typeof zGuestMenuInput>, actor: AuthUser) {
    const slug = await this.freeSlug(input.slug || slugify(input.name));
    const last = await this.prisma.guestMenu.aggregate({ _max: { sortOrder: true } });
    const m = await this.prisma.guestMenu.create({
      data: { slug, name: input.name, tagline: input.tagline ?? null, icon: input.icon ?? null, isActive: input.isActive ?? true, sortOrder: (last._max.sortOrder ?? 0) + 10 },
    });
    await this.record(actor, 'guestmenu.menu.create', 'GuestMenu', m.id, `Added the guest menu ${m.name}`);
    return m;
  }

  async updateMenu(id: string, input: Partial<z.infer<typeof zGuestMenuInput>>, actor: AuthUser) {
    const before = await this.prisma.guestMenu.findUnique({ where: { id } });
    if (!before) throw notFound('Menu');
    const slug = input.slug && input.slug !== before.slug ? await this.freeSlug(input.slug) : undefined;
    const m = await this.prisma.guestMenu.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(slug ? { slug } : {}),
        ...(input.tagline !== undefined ? { tagline: input.tagline } : {}),
        ...(input.icon !== undefined ? { icon: input.icon } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });
    await this.record(actor, 'guestmenu.menu.update', 'GuestMenu', id, `Updated the guest menu ${m.name}${input.isActive === false ? ' (hidden from guests)' : ''}`);
    return m;
  }

  async deleteMenu(id: string, actor: AuthUser) {
    const m = await this.prisma.guestMenu.findUnique({ where: { id }, include: { sections: { select: { _count: { select: { items: true } } } } } });
    if (!m) throw notFound('Menu');
    const items = m.sections.reduce((n, s) => n + s._count.items, 0);
    await this.prisma.guestMenu.delete({ where: { id } });
    await this.record(actor, 'guestmenu.menu.delete', 'GuestMenu', id, `Deleted the guest menu ${m.name} (${m.sections.length} sections, ${items} items)`);
    return { ok: true };
  }

  private async freeSlug(base: string) {
    let slug = slugify(base);
    for (let n = 2; await this.prisma.guestMenu.findUnique({ where: { slug } }); n++) slug = `${slugify(base).slice(0, 36)}-${n}`;
    return slug;
  }

  /* ───────────── Sections ───────────── */

  async createSection(input: z.infer<typeof zGuestMenuSectionInput>, actor: AuthUser) {
    const menu = await this.prisma.guestMenu.findUnique({ where: { id: input.menuId } });
    if (!menu) throw notFound('Menu');
    const last = await this.prisma.guestMenuSection.aggregate({ where: { menuId: menu.id }, _max: { sortOrder: true } });
    const s = await this.prisma.guestMenuSection.create({
      data: {
        menuId: menu.id,
        title: input.title,
        subtitle: input.subtitle ?? null,
        icon: input.icon ?? null,
        priceLabels: input.priceLabels,
        note: input.note ?? null,
        imageId: input.imageId ?? null,
        isActive: input.isActive ?? true,
        sortOrder: (last._max.sortOrder ?? 0) + 10,
      },
    });
    await this.record(actor, 'guestmenu.section.create', 'GuestMenuSection', s.id, `Added the section ${s.title} to ${menu.name}`);
    return s;
  }

  async updateSection(id: string, input: Partial<z.infer<typeof zGuestMenuSectionInput>>, actor: AuthUser) {
    const before = await this.prisma.guestMenuSection.findUnique({ where: { id } });
    if (!before) throw notFound('Section');
    if (input.menuId && !(await this.prisma.guestMenu.findUnique({ where: { id: input.menuId } }))) throw notFound('Menu');
    const s = await this.prisma.guestMenuSection.update({
      where: { id },
      data: {
        ...(input.menuId !== undefined ? { menuId: input.menuId } : {}),
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.subtitle !== undefined ? { subtitle: input.subtitle } : {}),
        ...(input.icon !== undefined ? { icon: input.icon } : {}),
        ...(input.priceLabels !== undefined ? { priceLabels: input.priceLabels } : {}),
        ...(input.note !== undefined ? { note: input.note } : {}),
        ...(input.imageId !== undefined ? { imageId: input.imageId } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });
    const cols = input.priceLabels && input.priceLabels.join('|') !== before.priceLabels.join('|') ? ` · price columns ${input.priceLabels.join(', ') || 'one price'}` : '';
    await this.record(actor, 'guestmenu.section.update', 'GuestMenuSection', id, `Updated the section ${s.title}${cols}${input.isActive === false ? ' (hidden from guests)' : ''}`);
    return s;
  }

  async deleteSection(id: string, actor: AuthUser) {
    const s = await this.prisma.guestMenuSection.findUnique({ where: { id }, include: { _count: { select: { items: true } } } });
    if (!s) throw notFound('Section');
    await this.prisma.guestMenuSection.delete({ where: { id } });
    await this.record(actor, 'guestmenu.section.delete', 'GuestMenuSection', id, `Deleted the section ${s.title} (${s._count.items} items)`);
    return { ok: true };
  }

  /* ───────────── Items ───────────── */

  private async sectionFor(id: string) {
    const s = await this.prisma.guestMenuSection.findUnique({ where: { id } });
    if (!s) throw notFound('Section');
    return s;
  }

  private checkPrices(prices: (string | null)[], columns: number) {
    if (prices.length > Math.max(1, columns)) throw badRequest(`This section has ${Math.max(1, columns)} price column${columns > 1 ? 's' : ''}`);
  }

  async createItem(input: z.infer<typeof zGuestMenuItemInput>, actor: AuthUser) {
    const section = await this.sectionFor(input.sectionId);
    this.checkPrices(input.prices, section.priceLabels.length);
    const last = await this.prisma.guestMenuItem.aggregate({ where: { sectionId: section.id }, _max: { sortOrder: true } });
    const i = await this.prisma.guestMenuItem.create({
      data: {
        sectionId: section.id,
        name: input.name,
        size: input.size ?? null,
        description: input.description ?? null,
        prices: alignPrices(input.prices, section.priceLabels.length),
        tags: input.tags,
        imageId: input.imageId ?? null,
        isAvailable: input.isAvailable ?? true,
        isHidden: input.isHidden ?? false,
        sortOrder: (last._max.sortOrder ?? 0) + 10,
      },
      include: { image: true },
    });
    await this.record(actor, 'guestmenu.item.create', 'GuestMenuItem', i.id, `Added ${i.name}${i.size ? ` ${i.size}` : ''} to ${section.title}`);
    return toItem(i, section.priceLabels.length);
  }

  async updateItem(id: string, input: Partial<z.infer<typeof zGuestMenuItemInput>>, actor: AuthUser) {
    const before = await this.prisma.guestMenuItem.findUnique({ where: { id }, include: { section: true } });
    if (!before) throw notFound('Item');
    const section = input.sectionId && input.sectionId !== before.sectionId ? await this.sectionFor(input.sectionId) : before.section;
    if (input.prices) this.checkPrices(input.prices, section.priceLabels.length);
    const i = await this.prisma.guestMenuItem.update({
      where: { id },
      data: {
        ...(input.sectionId !== undefined ? { sectionId: section.id } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.size !== undefined ? { size: input.size } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.prices !== undefined ? { prices: alignPrices(input.prices, section.priceLabels.length) } : {}),
        ...(input.tags !== undefined ? { tags: input.tags } : {}),
        ...(input.imageId !== undefined ? { imageId: input.imageId } : {}),
        ...(input.isAvailable !== undefined ? { isAvailable: input.isAvailable } : {}),
        ...(input.isHidden !== undefined ? { isHidden: input.isHidden } : {}),
      },
      include: { image: true },
    });
    const what: string[] = [];
    if (input.prices && JSON.stringify(alignPrices(before.prices, section.priceLabels.length)) !== JSON.stringify(alignPrices(input.prices, section.priceLabels.length))) {
      what.push(`price ${alignPrices(before.prices, section.priceLabels.length).map((p) => p ?? '—').join('/')} → ${alignPrices(input.prices, section.priceLabels.length).map((p) => p ?? '—').join('/')}`);
    }
    if (input.isAvailable !== undefined && input.isAvailable !== before.isAvailable) what.push(input.isAvailable ? 'back on' : 'sold out');
    if (input.isHidden !== undefined && input.isHidden !== before.isHidden) what.push(input.isHidden ? 'hidden' : 'shown');
    if (section.id !== before.sectionId) what.push(`moved to ${section.title}`);
    await this.record(actor, 'guestmenu.item.update', 'GuestMenuItem', id, `Updated ${i.name}${what.length ? ` · ${what.join(' · ')}` : ''}`);
    return toItem(i, section.priceLabels.length);
  }

  async duplicateItem(id: string, actor: AuthUser) {
    const src = await this.prisma.guestMenuItem.findUnique({ where: { id }, include: { section: true } });
    if (!src) throw notFound('Item');
    // Right after the original: push the rest down.
    await this.prisma.guestMenuItem.updateMany({ where: { sectionId: src.sectionId, sortOrder: { gt: src.sortOrder } }, data: { sortOrder: { increment: 10 } } });
    const i = await this.prisma.guestMenuItem.create({
      data: {
        sectionId: src.sectionId,
        name: `${src.name} (copy)`.slice(0, 100),
        size: src.size,
        description: src.description,
        prices: src.prices ?? [],
        tags: src.tags,
        imageId: src.imageId,
        isAvailable: src.isAvailable,
        isHidden: true,
        sortOrder: src.sortOrder + 5,
      },
      include: { image: true },
    });
    await this.record(actor, 'guestmenu.item.duplicate', 'GuestMenuItem', i.id, `Copied ${src.name} (the copy starts hidden)`);
    return toItem(i, src.section.priceLabels.length);
  }

  async deleteItem(id: string, actor: AuthUser) {
    const i = await this.prisma.guestMenuItem.findUnique({ where: { id } });
    if (!i) throw notFound('Item');
    await this.prisma.guestMenuItem.delete({ where: { id } });
    await this.record(actor, 'guestmenu.item.delete', 'GuestMenuItem', id, `Deleted ${i.name}${i.size ? ` ${i.size}` : ''} from the guest menu`);
    return { ok: true };
  }

  /** The new order of menus, of a menu's sections, or of a section's items: ids in order. */
  async reorder(kind: 'menus' | 'sections' | 'items', ids: string[], actor: AuthUser) {
    const unique = [...new Set(ids)];
    await this.prisma.$transaction(
      unique.map((id, n) => {
        const data = { sortOrder: (n + 1) * 10 };
        if (kind === 'menus') return this.prisma.guestMenu.update({ where: { id }, data });
        if (kind === 'sections') return this.prisma.guestMenuSection.update({ where: { id }, data });
        return this.prisma.guestMenuItem.update({ where: { id }, data });
      }),
    );
    await this.record(actor, `guestmenu.${kind}.reorder`, kind === 'menus' ? 'GuestMenu' : kind === 'sections' ? 'GuestMenuSection' : 'GuestMenuItem', null, `Reordered ${unique.length} guest menu ${kind}`);
    return { ok: true };
  }

  /* ───────────── QR codes ───────────── */

  private qrDto(q: { id: string; code: string; label: string; placement: string; menuSlug: string | null; isActive: boolean; scans: number; lastScannedAt: Date | null; createdAt: Date }): GuestMenuQrDTO {
    return {
      id: q.id,
      code: q.code,
      label: q.label,
      placement: q.placement as GuestMenuPlacement,
      menuSlug: q.menuSlug,
      isActive: q.isActive,
      scans: q.scans,
      lastScannedAt: q.lastScannedAt?.toISOString() ?? null,
      createdAt: q.createdAt.toISOString(),
      url: `${env.MENU_URL}/q/${q.code}`,
    };
  }

  async qrCodes() {
    const rows = await this.prisma.guestMenuQr.findMany({ orderBy: [{ placement: 'asc' }, { createdAt: 'asc' }] });
    // "Table 2" before "Table 10"
    const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
    return rows.sort((a, b) => a.placement.localeCompare(b.placement) || collator.compare(a.label, b.label)).map((q) => this.qrDto(q));
  }

  /** Scans by day for the last N days (Kampala dates), all codes or one. */
  async scanHistory(days = 14, qrId?: string) {
    const since = new Date(Date.now() - days * 86_400_000);
    const rows = await this.prisma.guestMenuScan.groupBy({ by: ['day'], where: { at: { gte: since }, ...(qrId ? { qrId } : {}) }, _count: { _all: true }, orderBy: { day: 'asc' } });
    return rows.map((r) => ({ day: r.day, scans: r._count._all }));
  }

  private async newCode() {
    for (let tries = 0; tries < 20; tries++) {
      const code = Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
      if (!(await this.prisma.guestMenuQr.findUnique({ where: { code } }))) return code;
    }
    throw badRequest('Could not make a new code, try again');
  }

  private async checkMenuSlug(slug: string | null | undefined) {
    if (!slug) return null;
    if (!(await this.prisma.guestMenu.findUnique({ where: { slug } }))) throw badRequest(`There is no menu "${slug}"`);
    return slug;
  }

  async createQr(input: z.infer<typeof zGuestMenuQrInput>, actor: AuthUser) {
    const menuSlug = await this.checkMenuSlug(input.menuSlug);
    const q = await this.prisma.guestMenuQr.create({
      data: { code: await this.newCode(), label: input.label, placement: input.placement, menuSlug, isActive: input.isActive ?? true },
    });
    await this.audit.record({ actor, action: 'guestmenu.qr.create', entityType: 'GuestMenuQr', entityId: q.id, summary: `Made the menu QR code ${q.label} (${q.code})` });
    return this.qrDto(q);
  }

  async createQrBulk(input: z.infer<typeof zGuestMenuQrBulkInput>, actor: AuthUser) {
    const menuSlug = await this.checkMenuSlug(input.menuSlug);
    const existing = new Set((await this.prisma.guestMenuQr.findMany({ select: { label: true } })).map((q) => q.label.toLowerCase()));
    const made = [];
    for (let n = input.from; n <= input.to; n++) {
      const label = `${input.prefix} ${n}`;
      if (existing.has(label.toLowerCase())) continue;
      made.push(await this.prisma.guestMenuQr.create({ data: { code: await this.newCode(), label, placement: input.placement, menuSlug } }));
    }
    await this.audit.record({ actor, action: 'guestmenu.qr.bulk', entityType: 'GuestMenuQr', entityId: null, summary: `Made ${made.length} menu QR codes: ${input.prefix} ${input.from}–${input.to}` });
    return made.map((q) => this.qrDto(q));
  }

  async updateQr(id: string, input: Partial<z.infer<typeof zGuestMenuQrInput>>, actor: AuthUser) {
    if (!(await this.prisma.guestMenuQr.findUnique({ where: { id } }))) throw notFound('QR code');
    const menuSlug = input.menuSlug !== undefined ? await this.checkMenuSlug(input.menuSlug) : undefined;
    const q = await this.prisma.guestMenuQr.update({
      where: { id },
      data: {
        ...(input.label !== undefined ? { label: input.label } : {}),
        ...(input.placement !== undefined ? { placement: input.placement } : {}),
        ...(menuSlug !== undefined ? { menuSlug } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });
    await this.audit.record({ actor, action: 'guestmenu.qr.update', entityType: 'GuestMenuQr', entityId: id, summary: `Updated the menu QR code ${q.label}${input.isActive === false ? ' (switched off)' : ''}` });
    return this.qrDto(q);
  }

  async deleteQr(id: string, actor: AuthUser) {
    const q = await this.prisma.guestMenuQr.findUnique({ where: { id } });
    if (!q) throw notFound('QR code');
    await this.prisma.guestMenuQr.delete({ where: { id } });
    await this.audit.record({ actor, action: 'guestmenu.qr.delete', entityType: 'GuestMenuQr', entityId: id, summary: `Deleted the menu QR code ${q.label} (${q.code}, ${q.scans} scans)` });
    return { ok: true };
  }

  /** A guest scanned a printed code: count it and say where it sits. A switched-off code still opens the menu, without a place. */
  async scan(code: string): Promise<GuestMenuScanDTO | null> {
    const q = await this.prisma.guestMenuQr.findUnique({ where: { code: code.toLowerCase() } });
    if (!q || !q.isActive) {
      await this.prisma.guestMenuScan.create({ data: { day: ymd() } });
      return null;
    }
    await this.prisma.$transaction([
      this.prisma.guestMenuQr.update({ where: { id: q.id }, data: { scans: { increment: 1 }, lastScannedAt: new Date() } }),
      this.prisma.guestMenuScan.create({ data: { qrId: q.id, day: ymd() } }),
    ]);
    return { label: q.label, placement: q.placement as GuestMenuPlacement, menuSlug: q.menuSlug };
  }

  /** Someone opened the plain menu address (the general QR code, or a shared link). */
  async visit() {
    await this.prisma.guestMenuScan.create({ data: { day: ymd() } });
    return { ok: true };
  }
}
