import { z } from 'zod';
import type { MediaRef } from './dto.js';

/**
 * The guest menu (ADR-106): what guests see when they scan a QR code at menu.reberonhotel.com.
 * Kept apart from the POS menu on purpose — it is the printed menu, made alive, and edited in the House.
 */

/* ───────────── Themes ───────────── */

export const GUEST_MENU_THEMES = ['classic', 'midnight', 'sunrise', 'christmas', 'newyear', 'valentine', 'easter', 'independence'] as const;
export type GuestMenuThemeKey = (typeof GUEST_MENU_THEMES)[number];

/** Everyday looks; the occasions below take over on their dates when the menu is on automatic. */
export const GUEST_MENU_BASE_THEMES = ['classic', 'midnight', 'sunrise'] as const satisfies readonly GuestMenuThemeKey[];

export const GUEST_MENU_OCCASIONS = ['christmas', 'newyear', 'valentine', 'easter', 'independence'] as const satisfies readonly GuestMenuThemeKey[];
export type GuestMenuOccasion = (typeof GUEST_MENU_OCCASIONS)[number];

export type GuestMenuEffect = 'none' | 'embers' | 'stars' | 'snow' | 'fireworks' | 'hearts' | 'petals' | 'confetti';

export interface GuestMenuTheme {
  key: GuestMenuThemeKey;
  name: string;
  /** One line for the House's theme picker */
  blurb: string;
  dark: boolean;
  /** Page, raised surface, text, quiet text, prices and headings, the band (the printed menu's red), hairlines */
  colors: { bg: string; bg2: string; ink: string; muted: string; accent: string; band: string; bandInk: string; line: string };
  effect: GuestMenuEffect;
  /** Particle colours for the effect */
  sparks: string[];
  /** Shown on the welcome card; {year} becomes the year being welcomed */
  greeting: string | null;
  subline: string | null;
  /** When automatic, the dates it runs (Africa/Kampala), for the House to show */
  window?: string;
}

export const GUEST_MENU_THEME_PRESETS: Record<GuestMenuThemeKey, GuestMenuTheme> = {
  classic: {
    key: 'classic',
    name: 'Reberon Classic',
    blurb: 'The printed menu: deep maroon, the red band and gold.',
    dark: true,
    colors: { bg: '#3a0c12', bg2: '#4a1219', ink: '#fff7ef', muted: '#dcc2b8', accent: '#e4b54e', band: '#e11d2a', bandInk: '#ffffff', line: 'rgba(228,181,78,0.26)' },
    effect: 'embers',
    sparks: ['#e4b54e', '#ffcf73', '#e11d2a'],
    greeting: null,
    subline: null,
  },
  midnight: {
    key: 'midnight',
    name: 'Elgon Midnight',
    blurb: 'Ink-blue evenings with gold and a sky of stars.',
    dark: true,
    colors: { bg: '#0b1024', bg2: '#141a35', ink: '#f4efe4', muted: '#a9aec6', accent: '#d9b56b', band: '#8d1b2c', bandInk: '#ffffff', line: 'rgba(217,181,107,0.22)' },
    effect: 'stars',
    sparks: ['#ffffff', '#d9b56b', '#9fb4ff'],
    greeting: null,
    subline: null,
  },
  sunrise: {
    key: 'sunrise',
    name: 'Kapchorwa Sunrise',
    blurb: 'Light cream and terracotta — easy to read in the sun.',
    dark: false,
    colors: { bg: '#fbf4ea', bg2: '#ffffff', ink: '#2b1611', muted: '#7d5d52', accent: '#a5641b', band: '#c8102e', bandInk: '#ffffff', line: 'rgba(165,100,27,0.22)' },
    effect: 'none',
    sparks: [],
    greeting: null,
    subline: null,
  },
  christmas: {
    key: 'christmas',
    name: 'Merry Christmas',
    blurb: 'Pine green, crimson and gold, with falling snow and fairy lights.',
    dark: true,
    colors: { bg: '#0d2619', bg2: '#123222', ink: '#fdf8ee', muted: '#bcd0c1', accent: '#ecc45c', band: '#c41e3a', bandInk: '#ffffff', line: 'rgba(236,196,92,0.26)' },
    effect: 'snow',
    sparks: ['#ffffff', '#e8f1ff', '#ecc45c'],
    greeting: 'Merry Christmas',
    subline: 'Season’s greetings from all of us at Reberon',
    window: '1 – 26 December',
  },
  newyear: {
    key: 'newyear',
    name: 'Happy New Year',
    blurb: 'Midnight and champagne gold, with fireworks.',
    dark: true,
    colors: { bg: '#07070f', bg2: '#12121f', ink: '#fbf7ea', muted: '#aaa7ba', accent: '#f1d28a', band: '#b8892c', bandInk: '#0b0b12', line: 'rgba(241,210,138,0.24)' },
    effect: 'fireworks',
    sparks: ['#f1d28a', '#ff6b6b', '#7ad7ff', '#ffffff', '#c792ea'],
    greeting: 'Happy New Year {year}',
    subline: 'Here’s to a year of good food and great company',
    window: '27 December – 6 January',
  },
  valentine: {
    key: 'valentine',
    name: 'Valentine’s',
    blurb: 'Rose and blush, with hearts drifting up.',
    dark: true,
    colors: { bg: '#3a0a1e', bg2: '#4c0f29', ink: '#fff1f5', muted: '#e9b8c8', accent: '#ffb4c8', band: '#e0245e', bandInk: '#ffffff', line: 'rgba(255,180,200,0.24)' },
    effect: 'hearts',
    sparks: ['#ff4d7d', '#ffb4c8', '#ffffff'],
    greeting: 'Happy Valentine’s',
    subline: 'A table for two, made special',
    window: '7 – 14 February',
  },
  easter: {
    key: 'easter',
    name: 'Happy Easter',
    blurb: 'Spring pastels with drifting petals.',
    dark: false,
    colors: { bg: '#f7f3e8', bg2: '#ffffff', ink: '#2b2a1e', muted: '#6d6a57', accent: '#8a6b18', band: '#6f9a37', bandInk: '#ffffff', line: 'rgba(111,154,55,0.25)' },
    effect: 'petals',
    sparks: ['#f6c1d6', '#ffe08a', '#c9e7a7', '#c8b6ff'],
    greeting: 'Happy Easter',
    subline: 'Wishing you joy and new beginnings',
    window: 'Holy Wednesday – Easter Monday',
  },
  independence: {
    key: 'independence',
    name: 'Independence Day',
    blurb: 'Uganda’s black, yellow and red, with confetti.',
    dark: true,
    colors: { bg: '#101010', bg2: '#1b1b1b', ink: '#fffbea', muted: '#cbc5a7', accent: '#fcdc04', band: '#d90000', bandInk: '#ffffff', line: 'rgba(252,220,4,0.24)' },
    effect: 'confetti',
    sparks: ['#fcdc04', '#d90000', '#111111', '#ffffff'],
    greeting: 'Happy Independence Day',
    subline: 'For God and My Country — 9 October',
    window: '3 – 9 October',
  },
};

/** Easter Sunday (Gregorian), as [month 1–12, day]: the Anonymous Gregorian algorithm. */
export function easterSunday(year: number): [number, number] {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return [month, day];
}

/** Today's date in Kampala as y/m/d (business dates are Kampala dates). */
export function kampalaYmd(at: Date = new Date()): { y: number; m: number; d: number } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return { y: get('year'), m: get('month'), d: get('day') };
}

/** The occasion running on a Kampala date, if any. */
export function occasionOn(ymd: { y: number; m: number; d: number }): GuestMenuOccasion | null {
  const { y, m, d } = ymd;
  const md = m * 100 + d;
  if (md >= 1201 && md <= 1226) return 'christmas';
  if (md >= 1227 || md <= 106) return 'newyear';
  if (md >= 207 && md <= 214) return 'valentine';
  if (md >= 1003 && md <= 1009) return 'independence';
  const [em, ed] = easterSunday(y);
  const easter = Date.UTC(y, em - 1, ed);
  const today = Date.UTC(y, m - 1, d);
  const diff = Math.round((today - easter) / 86_400_000);
  if (diff >= -4 && diff <= 1) return 'easter';
  return null;
}

/** The look the menu wears now: a fixed choice, or the occasion of the day, or the everyday look. */
export function resolveGuestMenuTheme(
  s: Pick<GuestMenuSettings, 'themeMode' | 'baseTheme' | 'fixedTheme' | 'occasions' | 'greetingOverride'>,
  at: Date = new Date(),
): { theme: GuestMenuTheme; greeting: string | null; subline: string | null } {
  const ymd = kampalaYmd(at);
  let key: GuestMenuThemeKey = s.baseTheme;
  if (s.themeMode === 'FIXED') key = s.fixedTheme;
  else {
    const occ = occasionOn(ymd);
    if (occ && s.occasions[occ] !== false) key = occ;
  }
  const theme = GUEST_MENU_THEME_PRESETS[key] ?? GUEST_MENU_THEME_PRESETS.classic;
  // New Year greets the year that has begun, or the one about to (late December).
  const year = ymd.m === 12 ? ymd.y + 1 : ymd.y;
  const greeting = (s.greetingOverride?.trim() || theme.greeting)?.replace('{year}', String(year)) ?? null;
  return { theme, greeting, subline: theme.subline };
}

/* ───────────── Content ───────────── */

/** Icons a section can wear (the apps map them to drawings). */
export const GUEST_MENU_ICONS = [
  'utensils', 'egg', 'soup', 'salad', 'drumstick', 'beef', 'fish', 'flame', 'pizza', 'sandwich', 'burger', 'chef',
  'baby', 'cake', 'icecream', 'coffee', 'tea', 'cup', 'juice', 'milk', 'soda', 'beer', 'wine', 'martini', 'whiskey', 'leaf', 'sparkles',
] as const;
export type GuestMenuIcon = (typeof GUEST_MENU_ICONS)[number];

export const GUEST_MENU_TAGS = ['SIGNATURE', 'POPULAR', 'NEW', 'VEGETARIAN', 'VEGAN', 'SPICY', 'KIDS', 'GLUTEN_FREE', 'ALCOHOL_FREE'] as const;
export type GuestMenuTag = (typeof GUEST_MENU_TAGS)[number];
export const GUEST_MENU_TAG_LABELS: Record<GuestMenuTag, string> = {
  SIGNATURE: 'Chef’s pick',
  POPULAR: 'Popular',
  NEW: 'New',
  VEGETARIAN: 'Vegetarian',
  VEGAN: 'Vegan',
  SPICY: 'Spicy',
  KIDS: 'For kids',
  GLUTEN_FREE: 'Gluten free',
  ALCOHOL_FREE: 'Alcohol free',
};

export const GUEST_MENU_PLACEMENTS = ['TABLE', 'ROOM', 'BAR', 'LOUNGE', 'POOL', 'LOBBY', 'EVENT', 'TAKEAWAY', 'OTHER'] as const;
export type GuestMenuPlacement = (typeof GUEST_MENU_PLACEMENTS)[number];

export interface GuestMenuSettings {
  themeMode: 'AUTO' | 'FIXED';
  baseTheme: GuestMenuThemeKey;
  fixedTheme: GuestMenuThemeKey;
  occasions: Record<GuestMenuOccasion, boolean>;
  effects: boolean;
  greetingOverride: string | null;
  welcomeTitle: string;
  welcomeMessage: string;
  announcement: string | null;
  /** The announcement stops showing after this Kampala date (YYYY-MM-DD) */
  announcementUntil: string | null;
  footerLine: string;
  priceNote: string;
  allergyNote: string;
  wifiName: string | null;
  wifiPassword: string | null;
  phone: string | null;
  whatsapp: string | null;
  picksEnabled: boolean;
}

export const GUEST_MENU_DEFAULT_SETTINGS: GuestMenuSettings = {
  themeMode: 'AUTO',
  baseTheme: 'classic',
  fixedTheme: 'classic',
  occasions: { christmas: true, newyear: true, valentine: true, easter: true, independence: true },
  effects: true,
  greetingOverride: null,
  welcomeTitle: 'Welcome to Reberon',
  welcomeMessage: 'Stay in comfort, leave with memories. Take your time — your server is happy to help you choose.',
  announcement: null,
  announcementUntil: null,
  footerLine: 'Reberon Hotel · Great food · Excellent service',
  priceNote: 'All prices are in Uganda shillings (UGX) and include VAT.',
  allergyNote: 'Allergies or a special diet? Please tell your server before you order.',
  wifiName: null,
  wifiPassword: null,
  phone: null,
  whatsapp: null,
  picksEnabled: true,
};

export interface GuestMenuItemDTO {
  id: string;
  sectionId: string;
  name: string;
  size: string | null;
  description: string | null;
  /** Minor units (UGX), one per price column of the section; null = not served that way */
  prices: (string | null)[];
  currency: 'UGX';
  tags: GuestMenuTag[];
  image: MediaRef | null;
  isAvailable: boolean;
  isHidden: boolean;
  sortOrder: number;
}

export interface GuestMenuSectionDTO {
  id: string;
  menuId: string;
  title: string;
  subtitle: string | null;
  icon: GuestMenuIcon | null;
  /** Column names when items have more than one price ("Bottle", "Glass", "Shot"); empty = one price */
  priceLabels: string[];
  note: string | null;
  image: MediaRef | null;
  isActive: boolean;
  sortOrder: number;
  items: GuestMenuItemDTO[];
}

export interface GuestMenuDTO {
  id: string;
  slug: string;
  name: string;
  tagline: string | null;
  icon: GuestMenuIcon | null;
  isActive: boolean;
  sortOrder: number;
  sections: GuestMenuSectionDTO[];
}

export interface GuestMenuQrDTO {
  id: string;
  code: string;
  label: string;
  placement: GuestMenuPlacement;
  menuSlug: string | null;
  isActive: boolean;
  scans: number;
  lastScannedAt: string | null;
  createdAt: string;
  /** The address the code opens */
  url: string;
}

/** Everything the House editor needs in one read. */
export interface GuestMenuAdminDTO {
  menus: GuestMenuDTO[];
  settings: GuestMenuSettings;
  menuUrl: string;
  stats: { items: number; hidden: number; soldOut: number; scans: number; scansToday: number };
}

/** What a guest's phone gets: only what is on show. */
export interface GuestMenuPublicDTO {
  settings: Omit<GuestMenuSettings, 'announcementUntil'>;
  menus: GuestMenuDTO[];
  updatedAt: string;
}

export interface GuestMenuScanDTO {
  label: string;
  placement: GuestMenuPlacement;
  menuSlug: string | null;
}

/* ───────────── Inputs ───────────── */

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

const minor = z.string().regex(/^\d{1,12}$/, 'Whole shillings');

export const zGuestMenuInput = z.object({
  name: z.string().trim().min(2).max(60),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Letters, numbers and dashes')
    .max(40)
    .optional(),
  tagline: optText(140),
  icon: z.enum(GUEST_MENU_ICONS).nullish(),
  isActive: z.boolean().optional(),
});

export const zGuestMenuSectionInput = z.object({
  menuId: z.string().uuid(),
  title: z.string().trim().min(2).max(80),
  subtitle: optText(160),
  icon: z.enum(GUEST_MENU_ICONS).nullish(),
  priceLabels: z.array(z.string().trim().min(1).max(16)).max(4).default([]),
  note: optText(280),
  imageId: z.string().uuid().nullish(),
  isActive: z.boolean().optional(),
});

export const zGuestMenuItemInput = z.object({
  sectionId: z.string().uuid(),
  name: z.string().trim().min(2).max(100),
  size: optText(24),
  description: optText(400),
  prices: z.array(minor.nullable()).max(4).default([]),
  tags: z.array(z.enum(GUEST_MENU_TAGS)).max(6).default([]),
  imageId: z.string().uuid().nullish(),
  isAvailable: z.boolean().optional(),
  isHidden: z.boolean().optional(),
});

export const zGuestMenuReorderInput = z.object({ ids: z.array(z.string().uuid()).min(1).max(500) });

export const zGuestMenuMoveItemInput = z.object({ sectionId: z.string().uuid() });

export const zGuestMenuQrInput = z.object({
  label: z.string().trim().min(1).max(60),
  placement: z.enum(GUEST_MENU_PLACEMENTS).default('TABLE'),
  menuSlug: z.string().trim().max(40).nullish(),
  isActive: z.boolean().optional(),
});

/** "Table 1 … Table 20" in one go */
export const zGuestMenuQrBulkInput = z
  .object({
    prefix: z.string().trim().min(1).max(40),
    from: z.number().int().min(0).max(9999),
    to: z.number().int().min(0).max(9999),
    placement: z.enum(GUEST_MENU_PLACEMENTS).default('TABLE'),
    menuSlug: z.string().trim().max(40).nullish(),
  })
  .refine((v) => v.to >= v.from && v.to - v.from < 200, { message: 'Up to 200 codes at a time', path: ['to'] });

const themeKey = z.enum(GUEST_MENU_THEMES);
export const zGuestMenuSettingsInput = z.object({
  themeMode: z.enum(['AUTO', 'FIXED']),
  baseTheme: themeKey,
  fixedTheme: themeKey,
  occasions: z.object({
    christmas: z.boolean(),
    newyear: z.boolean(),
    valentine: z.boolean(),
    easter: z.boolean(),
    independence: z.boolean(),
  }),
  effects: z.boolean(),
  greetingOverride: optText(80),
  welcomeTitle: z.string().trim().min(2).max(80),
  welcomeMessage: z.string().trim().max(400),
  announcement: optText(240),
  announcementUntil: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
    .nullish()
    .transform((v) => v ?? null),
  footerLine: z.string().trim().max(120),
  priceNote: z.string().trim().max(200),
  allergyNote: z.string().trim().max(200),
  wifiName: optText(60),
  wifiPassword: optText(60),
  phone: optText(30),
  whatsapp: optText(30),
  picksEnabled: z.boolean(),
});
