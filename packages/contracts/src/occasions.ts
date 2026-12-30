import { z } from 'zod';
import type { MediaRef } from './dto.js';
import { GUEST_MENU_THEMES, type GuestMenuThemeKey } from './guest-menu.js';

/**
 * Reservations for a special day (ADR-113): New Year first, then any day the hotel sets up.
 * Guests choose a day, say how many are coming and pick what they want at menu.reberonhotel.com/reserve;
 * the hotel gets the numbers to plan with. They get a reservation number that they show at the door and
 * type as the reference when they pay by mobile money.
 */

export const OCCASION_STATUSES = ['PENDING', 'CONFIRMED', 'ARRIVED', 'CANCELLED', 'NO_SHOW'] as const;
export type OccasionStatus = (typeof OCCASION_STATUSES)[number];
export const OCCASION_STATUS_LABELS: Record<OccasionStatus, string> = {
  PENDING: 'Waiting for payment',
  CONFIRMED: 'Confirmed',
  ARRIVED: 'Arrived',
  CANCELLED: 'Cancelled',
  NO_SHOW: 'Did not come',
};
/** Reservations that count towards the numbers to plan for. */
export const OCCASION_EXPECTED: readonly OccasionStatus[] = ['PENDING', 'CONFIRMED', 'ARRIVED'];

export const OCCASION_PAY_METHODS = ['MOBILE_MONEY', 'CASH', 'CARD', 'BANK_TRANSFER'] as const;
export type OccasionPayMethod = (typeof OCCASION_PAY_METHODS)[number];
export const OCCASION_PAY_LABELS: Record<OccasionPayMethod, string> = { MOBILE_MONEY: 'Mobile money', CASH: 'Cash', CARD: 'Card', BANK_TRANSFER: 'Bank transfer' };
/** CLAIMED = the guest says they paid; it counts only once staff have seen the money. */
export type OccasionPaymentStatus = 'CLAIMED' | 'CONFIRMED' | 'REJECTED' | 'VOID';

const minor = z.string().regex(/^\d{1,12}$/, 'Whole shillings');
const optText = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v ? v : null));
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date');
const localTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Choose a date and time');
const shortId = z.string().regex(/^[a-z0-9-]{1,40}$/);

export const zOccasionDay = z.object({
  id: shortId,
  label: z.string().trim().min(2).max(60),
  date: ymd,
  /** Free text, as guests should read it: "From 7 pm" */
  time: optText(60),
  note: optText(200),
  /** Most guests to take by reservation; null = no limit */
  capacity: z.number().int().min(1).max(20000).nullable(),
  /** Guests expected to come without reserving, for the hotel's own planning */
  walkIns: z.number().int().min(0).max(20000).default(0),
  isOpen: z.boolean().default(true),
});
export type OccasionDay = z.infer<typeof zOccasionDay>;

/** Something offered only for the day: a package, a platter, a table. */
export const zOccasionOption = z.object({
  id: shortId,
  name: z.string().trim().min(2).max(100),
  description: optText(400),
  priceMinor: minor,
  /** PERSON suggests one for each guest; EACH starts at one */
  per: z.enum(['PERSON', 'EACH']).default('PERSON'),
  isAvailable: z.boolean().default(true),
});
export type OccasionOption = z.infer<typeof zOccasionOption>;

/* ───────────── The day's banner on the website (ADR-114) ───────────── */

/** Where on a page it shows. Pages without sections (a room, the gallery) show the inline ones above the footer. */
export const OCCASION_BANNER_PLACES = ['TOP', 'UNDER_OPENING', 'MIDDLE', 'BOTTOM', 'POPUP'] as const;
export type OccasionBannerPlace = (typeof OCCASION_BANNER_PLACES)[number];
export const OCCASION_BANNER_PLACE_LABELS: Record<OccasionBannerPlace, { name: string; hint: string }> = {
  TOP: { name: 'Strip at the top', hint: 'A slim line above the menu' },
  UNDER_OPENING: { name: 'Under the opening section', hint: 'A large card after the first photo' },
  MIDDLE: { name: 'Middle of the page', hint: 'A large card halfway down' },
  BOTTOM: { name: 'Above the footer', hint: 'A large card at the end' },
  POPUP: { name: 'Pop-up', hint: 'Opens once for each visitor' },
};

export const zOccasionBanner = z
  .object({
    isOn: z.boolean().default(false),
    places: z.array(z.enum(OCCASION_BANNER_PLACES)).max(5).default(['TOP', 'UNDER_OPENING']),
    pages: z.array(z.string().regex(/^\/[a-z0-9/-]*$/, 'Choose a page')).max(60).default([]),
    /** null = the special day's own theme */
    theme: z.enum(GUEST_MENU_THEMES).nullish().transform((v) => v ?? null),
    /** null = the day's greeting and line */
    title: optText(80),
    text: optText(240),
    showDays: z.boolean().default(true),
    showPhoto: z.boolean().default(true),
    /** null = the day's photo */
    imageId: z.string().uuid().nullish().transform((v) => v ?? null),
    /** RESERVE shows only while reservations are open */
    buttonTo: z.enum(['RESERVE', 'MENU', 'LINK', 'NONE']).default('RESERVE'),
    buttonLabel: optText(40),
    buttonUrl: z.string().trim().max(300).nullish().transform((v) => v || null),
    /** Snow, stars, confetti: whatever the theme brings */
    effects: z.boolean().default(true),
    /** Visitors can close the strip at the top */
    canClose: z.boolean().default(true),
    /** Kampala time; null = now */
    startsAt: localTime.nullish().transform((v) => v ?? null),
    /** Kampala time; null = until the last day is over */
    endsAt: localTime.nullish().transform((v) => v ?? null),
  })
  .superRefine((v, ctx) => {
    if (v.isOn && !v.places.length) ctx.addIssue({ code: 'custom', path: ['places'], message: 'Choose at least one place for the banner' });
    if (v.buttonTo === 'LINK' && !/^(\/(?![\/\\])|https:\/\/)\S*$/.test(v.buttonUrl ?? '')) ctx.addIssue({ code: 'custom', path: ['buttonUrl'], message: 'Start the link with / or https://' });
    if (v.startsAt && v.endsAt && v.endsAt <= v.startsAt) ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'The banner must end after it starts' });
  });
export type OccasionBanner = z.infer<typeof zOccasionBanner>;

/** BEHIND = on, but another special day that ends sooner has the website. */
export type OccasionBannerState = 'OFF' | 'SCHEDULED' | 'LIVE' | 'BEHIND' | 'ENDED';

/** What the website needs to draw it. */
export interface OccasionBannerDTO {
  /** Changes when the banner does, so a visitor who closed the old one sees the new one */
  key: string;
  theme: GuestMenuThemeKey;
  title: string;
  text: string | null;
  days: { label: string; date: string; time: string | null }[];
  image: MediaRef | null;
  button: { label: string; href: string } | null;
  effects: boolean;
  canClose: boolean;
  places: OccasionBannerPlace[];
  pages: string[];
}

export const zOccasionConfig = z
  .object({
    theme: z.enum(GUEST_MENU_THEMES),
    greeting: optText(80),
    subline: optText(160),
    message: optText(800),
    coverId: z.string().uuid().nullish().transform((v) => v ?? null),
    /** Reservation numbers read NY-48213 */
    prefix: z.string().trim().toUpperCase().regex(/^[A-Z]{2,4}$/, 'Two to four letters'),
    days: z.array(zOccasionDay).min(1, 'Add at least one day').max(10),
    options: z.array(zOccasionOption).max(60).default([]),
    /** Let guests also pick from the everyday guest menu */
    useMenu: z.boolean().default(true),
    maxParty: z.number().int().min(1).max(500).default(20),
    /** No new reservations after this (Kampala time); null = until each day is over */
    closesAt: localTime.nullish().transform((v) => v ?? null),
    /** Guests can change their picks until this (Kampala time); null = until their day is over or they arrive */
    editUntil: localTime.nullish().transform((v) => v ?? null),
    deposit: z.object({ kind: z.enum(['NONE', 'PERCENT', 'PER_GUEST']), value: z.number().int().min(0).max(100_000_000) }),
    /** Mobile money numbers guests pay to */
    payTo: z.array(z.object({ network: z.string().trim().min(2).max(40), number: z.string().trim().min(4).max(30), name: optText(60) })).max(6).default([]),
    payNote: optText(300),
    phone: optText(30),
    whatsapp: optText(30),
    terms: optText(1000),
    /** Absent on days set up before the banner existed */
    banner: zOccasionBanner.default(() => zOccasionBanner.parse({})),
  })
  .superRefine((v, ctx) => {
    const unique = (list: { id: string }[], path: string) => new Set(list.map((x) => x.id)).size === list.length || ctx.addIssue({ code: 'custom', path: [path], message: 'Two entries share an id' });
    unique(v.days, 'days');
    unique(v.options, 'options');
    if (v.deposit.kind === 'PERCENT' && v.deposit.value > 100) ctx.addIssue({ code: 'custom', path: ['deposit', 'value'], message: 'At most 100%' });
  });
export type OccasionConfig = z.infer<typeof zOccasionConfig>;

export const zOccasionInput = z.object({
  name: z.string().trim().min(3).max(80),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Letters, numbers and dashes').max(40),
  isOpen: z.boolean(),
  config: zOccasionConfig,
});
export type OccasionInput = z.infer<typeof zOccasionInput>;

/** A pick: an option of the day, or a guest-menu item at one of its price columns. */
export const zOccasionPick = z.object({
  kind: z.enum(['OPTION', 'MENU']),
  id: z.string().min(1).max(40),
  priceIdx: z.number().int().min(0).max(3).default(0),
  qty: z.number().int().min(1).max(500),
});
export type OccasionPick = z.infer<typeof zOccasionPick>;

export interface OccasionLine {
  kind: 'OPTION' | 'MENU';
  id: string;
  priceIdx: number;
  name: string;
  /** Size or price column ("500ml", "Glass") */
  detail: string | null;
  /** Section of the menu, for the kitchen's and the bar's totals */
  group: string;
  qty: number;
  /** null = priced on the day ("Ask") */
  unitMinor: string | null;
}

const zPicks = z.array(zOccasionPick).max(120);
const guestFields = {
  dayId: shortId,
  partySize: z.number().int().min(1, 'At least one guest').max(500),
  name: z.string().trim().min(2, 'Enter a name').max(80),
  phone: z.string().trim().min(7, 'Enter a phone number').max(24),
  email: z.union([z.literal(''), z.string().trim().email('Check the email address').max(160)]).nullish().transform((v) => v || null),
  note: optText(500),
  picks: zPicks.default([]),
};
export const zOccasionReserveInput = z.object({ ...guestFields, requestId: z.string().uuid() });
export const zOccasionChangeInput = z.object({ ...guestFields, token: z.string().max(80) });
export const zOccasionTokenInput = z.object({ token: z.string().max(80) });
export const zOccasionFindInput = z.object({ number: z.string().trim().min(3).max(16), phone: z.string().trim().min(7).max(24) });
export const zOccasionClaimInput = z.object({ token: z.string().max(80), amountMinor: minor, reference: z.string().trim().min(4, 'Enter the transaction ID').max(40), payerPhone: optText(24) });
/** Made or changed by staff: a guest on the phone may not know their picks yet. */
export const zOccasionStaffInput = z.object(guestFields);
export const zOccasionStatusInput = z.object({ status: z.enum(['CONFIRMED', 'ARRIVED', 'CANCELLED', 'NO_SHOW']), arrivedGuests: z.number().int().min(1).max(2000).nullish(), reason: optText(200) });
export const zOccasionPaymentInput = z.object({
  method: z.enum(OCCASION_PAY_METHODS),
  amountMinor: minor.refine((v) => BigInt(v) > 0n, 'Enter an amount'),
  reference: optText(40),
  payerPhone: optText(24),
  note: optText(200),
});
export const zOccasionReasonInput = z.object({ reason: z.string().trim().min(3, 'Say why').max(200) });

export interface OccasionPaymentDTO {
  id: string;
  method: OccasionPayMethod;
  amountMinor: string;
  reference: string | null;
  payerPhone: string | null;
  note: string | null;
  status: OccasionPaymentStatus;
  recordedByName: string | null;
  createdAt: string;
}

export interface OccasionReservationDTO {
  id: string;
  number: string;
  dayId: string;
  partySize: number;
  name: string;
  phone: string;
  email: string | null;
  note: string | null;
  lines: OccasionLine[];
  totalMinor: string;
  depositMinor: string;
  paidMinor: string;
  balanceMinor: string;
  status: OccasionStatus;
  arrivedGuests: number | null;
  arrivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface OccasionReservationAdminDTO extends OccasionReservationDTO {
  source: string;
  createdByName: string | null;
  payments: OccasionPaymentDTO[];
  /** The guest's private link, to send them again */
  link: string;
  /** Another live reservation for this occasion has the same phone */
  samePhone: boolean;
}

/** What the guest who holds the private link sees. */
export interface OccasionMineDTO extends OccasionReservationDTO {
  token: string;
  canEdit: boolean;
  payments: Pick<OccasionPaymentDTO, 'id' | 'amountMinor' | 'reference' | 'status' | 'createdAt'>[];
}

export interface OccasionPublicDTO {
  /** Opened from the House before it is switched on: nothing can be sent */
  preview: boolean;
  slug: string;
  name: string;
  /** Taking reservations now */
  isOpen: boolean;
  closedReason: string | null;
  config: Omit<OccasionConfig, 'days' | 'coverId' | 'banner'> & { days: (Omit<OccasionDay, 'walkIns' | 'capacity'> & { left: number | null; isPast: boolean })[] };
  cover: MediaRef | null;
}

export interface OccasionDayPlan {
  dayId: string;
  reservations: number;
  reserved: number;
  walkIns: number;
  /** reserved + walk-ins: the number to cook and staff for */
  planFor: number;
  capacity: number | null;
  arrivedGuests: number;
  expectedMinor: string;
  paidMinor: string;
  items: { kind: 'OPTION' | 'MENU'; name: string; detail: string | null; group: string; qty: number; amountMinor: string }[];
}
export interface OccasionRowDTO {
  id: string;
  slug: string;
  name: string;
  isOpen: boolean;
  firstDay: string;
  lastDay: string;
  reservations: number;
  guests: number;
}
export interface OccasionAdminDTO extends OccasionInput {
  id: string;
  url: string;
  /** Shows the page before it is open */
  previewUrl: string;
  cover: MediaRef | null;
  bannerImage: MediaRef | null;
  bannerState: OccasionBannerState;
  plan: OccasionDayPlan[];
  /** Payments guests say they made, waiting for staff to check */
  toCheck: number;
  updatedAt: string;
}

/* ───────────── Sums and rules shared by the API, the guest's phone and the House ───────────── */

export const linesTotal = (lines: Pick<OccasionLine, 'qty' | 'unitMinor'>[]) => lines.reduce((t, l) => t + (l.unitMinor ? BigInt(l.unitMinor) * BigInt(l.qty) : 0n), 0n);

export function depositDue(d: OccasionConfig['deposit'], total: bigint, guests: number): bigint {
  if (d.kind === 'NONE') return 0n;
  if (d.kind === 'PER_GUEST') return BigInt(d.value) * BigInt(guests);
  return (total * BigInt(d.value) + 99n) / 100n;
}

/** What a guest might type or a phone company might print: "ny 48213", "NY48213" → "NY-48213". */
export function normalizeReservationNumber(v: string): string | null {
  const m = /^([A-Z]{2,4})(\d{5})$/.exec(v.toUpperCase().replace(/[^A-Z0-9]/g, ''));
  return m ? `${m[1]}-${m[2]}` : null;
}

/** Kampala is UTC+3 all year. */
export const kampalaLocal = (v: string) => new Date(`${v}:00+03:00`);

/**
 * What a mobile money message says, for the payment form: amount, transaction ID and reservation number.
 * Staff read and correct it before saving; wording differs between networks.
 */
export function readMoneyMessage(text: string): { amountMinor: string | null; reference: string | null; number: string | null } {
  const amount = /\b(?:UGX|USH|SHS?)\.?\s*([\d,]{3,})/i.exec(text) ?? /\b([\d,]{4,})\s*(?:UGX|USH|SHS)\b/i.exec(text);
  const ref = /\b(?:transaction|trans|txn|financial transaction|tid)\s*(?:id|no|number)?\s*[.:#]*\s*([A-Z0-9]{6,20})\b/i.exec(text) ?? /\bID\s*[.:#]*\s*([A-Z0-9]*\d[A-Z0-9]{5,19})\b/i.exec(text);
  const num = /\b([A-Z]{2,4})[\s-]?(\d{5})\b/i.exec(text.replace(/\b(?:UGX|USH|SHS?)\.?\s*[\d,]+/gi, ' '));
  return { amountMinor: amount ? amount[1]!.replace(/,/g, '') : null, reference: ref ? ref[1]!.toUpperCase() : null, number: num ? normalizeReservationNumber(num[0]) : null };
}
