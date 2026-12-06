import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import {
  REVIEW_CATEGORIES,
  TRAVEL_TYPES,
  publicNameOf,
  t,
  type PublicReviewDTO,
  type PublicReviewsDTO,
  type ReviewCategory,
  type ReviewSummaryDTO,
  type TravelType,
  type zPublicReviewsQuery,
} from '@reberon/contracts';
import type { Prisma } from '@reberon/db';
import { PrismaService } from '../../common/prisma.service.js';
import { lt } from './mappers.js';

type Ratings = Partial<Record<ReviewCategory, number>>;

/** Only approved reviews the guest agreed to share are ever public (ADR-079). */
export const PUBLIC_REVIEWS: Prisma.FeedbackWhereInput = { status: 'APPROVED', allowPublic: true };
const CATEGORY_KEYS = new Set<string>(REVIEW_CATEGORIES.map((c) => c.key));
const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const round1 = (n: number) => Math.round(n * 10) / 10;
const reservationInclude = { contact: true, rooms: true } as const;

/** What guests talk about, as themes: a review "mentions" a theme when any of its words appear. */
const THEMES: [string, RegExp][] = [
  ['the views', /\b(views?|clouds?|sunrise|sunset|scenery|elgon|mountain|escarpment|panorama)\b/],
  ['Sipi Falls', /\bsipi\b|\bfalls?\b|waterfall/],
  ['friendly staff', /\b(staff|team|friendly|welcom\w*|hospitab\w*|helpful|kind|reception\w*)\b/],
  ['the food', /\b(food|breakfast|dinner|lunch|meals?|chef|kitchen|menu|delicious|tasty)\b/],
  ['coffee', /\bcoffee\b/],
  ['clean rooms', /\b(clean\w*|spotless|tidy|fresh)\b/],
  ['comfortable beds', /\b(beds?|comfort\w*|mattress|pillows?|blankets?|sle(?:pt|ep))\b/],
  ['quiet & peaceful', /\b(quiet|peace\w*|calm|serene|tranquil|relax\w*)\b/],
  ['hot shower', /\b(shower|hot water|bath\w*)\b/],
  ['warm & cosy', /\b(warm\w*|cos[yi]\w*|fire\w*|heater)\b/],
  ['value', /\b(value|price\w*|afford\w*|worth)\b/],
  ['Wi-Fi', /\b(wi-?fi|internet|signal)\b/],
  ['the location', /\b(location|located|road|drive|access)\b/],
  ['running & hikes', /\b(run\w*|hik\w*|trek\w*|walk\w*|trail\w*|athlet\w*|altitude)\b/],
];

export const ratingsOf = (v: unknown): Ratings => {
  const out: Ratings = {};
  if (v && typeof v === 'object') for (const [k, n] of Object.entries(v as Record<string, unknown>)) if (CATEGORY_KEYS.has(k) && typeof n === 'number' && n >= 1 && n <= 5) out[k as ReviewCategory] = n;
  return out;
};


/** Reading reviews: the website's list and summary, and the House's figures. No writes here. */
@Injectable()
export class ReviewsReadService {
  constructor(private readonly prisma: PrismaService) {}

  async roomNames(typeIds: string[]) {
    const rows = typeIds.length ? await this.prisma.roomType.findMany({ where: { id: { in: [...new Set(typeIds)] } }, select: { id: true, name: true } }) : [];
    return new Map(rows.map((r) => [r.id, t(lt(r.name)) || null]));
  }

  async summary(where: Prisma.FeedbackWhereInput): Promise<ReviewSummaryDTO> {
    const rows = await this.prisma.feedback.findMany({
      where,
      select: { rating: true, ratings: true, wouldRecommend: true, comingFrom: true, travelType: true, title: true, comment: true, reservation: { select: { contact: { select: { country: true } } } } },
      take: 5000,
    });
    const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } as ReviewSummaryDTO['distribution'];
    const cat = new Map<string, { sum: number; n: number }>();
    const from = new Map<string, number>();
    const types = new Map<string, number>();
    const words = new Map<string, number>();
    let rec = 0;
    let recN = 0;
    for (const r of rows) {
      distribution[Math.min(5, Math.max(1, r.rating)) as 1] += 1;
      for (const [k, v] of Object.entries(ratingsOf(r.ratings))) {
        const c = cat.get(k) ?? { sum: 0, n: 0 };
        c.sum += v;
        c.n += 1;
        cat.set(k, c);
      }
      if (r.wouldRecommend != null) {
        recN += 1;
        if (r.wouldRecommend) rec += 1;
      }
      const place = r.comingFrom?.trim() || countryName(r.reservation.contact.country);
      if (place) from.set(place, (from.get(place) ?? 0) + 1);
      if (r.travelType) types.set(r.travelType, (types.get(r.travelType) ?? 0) + 1);
      // Each theme counts once per review, so one long review can't dominate.
      const text = `${r.title ?? ''} ${r.comment ?? ''}`.toLowerCase();
      for (const [label, re] of THEMES) if (re.test(text)) words.set(label, (words.get(label) ?? 0) + 1);
    }
    const count = rows.length;
    return {
      count,
      average: count ? round1(rows.reduce((s, r) => s + r.rating, 0) / count) : null,
      distribution,
      categories: REVIEW_CATEGORIES.filter((c) => cat.get(c.key)?.n).map((c) => ({ key: c.key, label: c.label, average: round1(cat.get(c.key)!.sum / cat.get(c.key)!.n), count: cat.get(c.key)!.n })),
      recommendPercent: recN ? Math.round((rec / recN) * 100) : null,
      from: [...from.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([p]) => p),
      travelTypes: TRAVEL_TYPES.filter((x) => types.get(x)).map((x) => ({ type: x, count: types.get(x)! })),
      highlights: [...words.entries()].filter(([, n]) => n >= (count >= 8 ? 2 : 1)).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([word, n]) => ({ word, count: n })),
    };
  }

  async publicList(q: z.output<typeof zPublicReviewsQuery>): Promise<PublicReviewsDTO> {
    const where: Prisma.FeedbackWhereInput = { ...PUBLIC_REVIEWS };
    if (q.travelType) where.travelType = q.travelType;
    if (q.min) where.rating = { gte: q.min };
    if (q.q) where.OR = [{ comment: { contains: q.q, mode: 'insensitive' } }, { title: { contains: q.q, mode: 'insensitive' } }];
    const orderBy: Prisma.FeedbackOrderByWithRelationInput[] = q.sort === 'highest' ? [{ rating: 'desc' }, { createdAt: 'desc' }] : q.sort === 'lowest' ? [{ rating: 'asc' }, { createdAt: 'desc' }] : [{ createdAt: 'desc' }];
    const [summary, total, rows] = await Promise.all([
      this.summary(PUBLIC_REVIEWS),
      this.prisma.feedback.count({ where }),
      this.prisma.feedback.findMany({ where, orderBy, skip: q.offset, take: q.limit, include: { reservation: { include: reservationInclude } } }),
    ]);
    const names = await this.roomNames(rows.flatMap((f) => f.reservation.rooms.map((x) => x.roomTypeId)));
    const items: PublicReviewDTO[] = rows.map((f) => ({
      id: f.id,
      rating: f.rating,
      ratings: ratingsOf(f.ratings),
      title: f.title,
      comment: f.comment,
      name: f.displayName || publicNameOf(f.reservation.contact.name),
      from: f.comingFrom || countryName(f.reservation.contact.country),
      travelType: f.travelType as TravelType | null,
      stayed: MONTH.format(f.reservation.arrival),
      nights: Math.max(1, Math.round((f.reservation.departure.getTime() - f.reservation.arrival.getTime()) / 86_400_000)),
      room: f.reservation.rooms.map((x) => names.get(x.roomTypeId)).filter(Boolean).join(', ') || null,
      wouldRecommend: f.wouldRecommend,
      reply: f.reply,
      repliedAt: f.repliedAt?.toISOString() ?? null,
      createdAt: f.createdAt.toISOString(),
    }));
    return { summary, items, total };
  }
}

export function countryName(code: string | null | undefined) {
  if (!code) return null;
  if (code.length !== 2) return code;
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}
