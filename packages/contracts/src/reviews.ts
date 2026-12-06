import { z } from 'zod';

/* ADR-079 — ratings & reviews: what a guest can rate, how they're moderated, what the website shows. */

export const REVIEW_CATEGORIES = [
  { key: 'cleanliness', label: 'Cleanliness' },
  { key: 'comfort', label: 'Comfort & sleep' },
  { key: 'service', label: 'Staff & service' },
  { key: 'food', label: 'Food & drink' },
  { key: 'location', label: 'Location & views' },
  { key: 'value', label: 'Value for money' },
  { key: 'wifi', label: 'Wi-Fi' },
] as const;
export type ReviewCategory = (typeof REVIEW_CATEGORIES)[number]['key'];
const CATEGORY_KEYS = REVIEW_CATEGORIES.map((c) => c.key) as [ReviewCategory, ...ReviewCategory[]];

export const TRAVEL_TYPES = ['COUPLE', 'FAMILY', 'FRIENDS', 'BUSINESS', 'SOLO'] as const;
export type TravelType = (typeof TRAVEL_TYPES)[number];
export const TRAVEL_TYPE_LABEL: Record<TravelType, string> = { COUPLE: 'Couple', FAMILY: 'Family', FRIENDS: 'Friends', BUSINESS: 'Business', SOLO: 'Solo' };

export const REVIEW_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'HIDDEN'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
export const REVIEW_SOURCES = ['DESK_TABLET', 'EMAIL_LINK', 'WHATSAPP_LINK', 'STAY_PORTAL', 'CONCIERGE'] as const;
export type ReviewSource = (typeof REVIEW_SOURCES)[number];
export const REVIEW_SOURCE_LABEL: Record<ReviewSource, string> = { DESK_TABLET: 'At the desk', EMAIL_LINK: 'Email link', WHATSAPP_LINK: 'WhatsApp link', STAY_PORTAL: 'Stay page', CONCIERGE: 'Sipi' };

/** The words for each star, shown as the guest taps. */
export const STAR_WORDS = ['', 'Poor', 'Disappointing', 'Fine', 'Very good', 'Wonderful'] as const;

/** A low overall score alerts the owner and managers straight away. */
export const LOW_RATING = 3;

/** Old three-step scores, kept in step for older screens. */
export const scoreOfRating = (rating: number): 'GOOD' | 'OK' | 'BAD' => (rating >= 4 ? 'GOOD' : rating === 3 ? 'OK' : 'BAD');

/** "Amina Nakato" → "Amina N." */
export function publicNameOf(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'A guest';
  const first = parts[0]!.charAt(0).toUpperCase() + parts[0]!.slice(1);
  return parts.length > 1 ? `${first} ${parts.at(-1)!.charAt(0).toUpperCase()}.` : first;
}

const optText = (max: number) => z.string().trim().max(max).optional().or(z.literal('').transform(() => undefined));
const star = z.coerce.number().int().min(1).max(5);

export const zReviewInput = z.object({
  rating: star,
  ratings: z.partialRecord(z.enum(CATEGORY_KEYS), star).default({}),
  title: optText(100),
  comment: optText(3000),
  wouldRecommend: z.boolean().optional(),
  travelType: z.enum(TRAVEL_TYPES).optional(),
  displayName: optText(60),
  comingFrom: optText(80),
  allowPublic: z.boolean().default(false),
});
export type ReviewInput = z.input<typeof zReviewInput>;

/** From the guest's own link: the stay token proves it is their booking. */
export const zPublicReviewInput = zReviewInput.extend({
  t: z.string().min(10).max(64),
  source: z.enum(['EMAIL_LINK', 'WHATSAPP_LINK', 'STAY_PORTAL']).default('STAY_PORTAL'),
});

export const zReviewModerateInput = z.object({
  action: z.enum(['APPROVE', 'REJECT', 'HIDE', 'RESTORE']),
  reason: optText(300),
});
export const zReviewReplyInput = z.object({ reply: z.string().trim().max(2000) });

export const zPublicReviewsQuery = z.object({
  sort: z.enum(['newest', 'highest', 'lowest']).default('newest'),
  travelType: z.enum(TRAVEL_TYPES).optional(),
  min: z.coerce.number().int().min(1).max(5).optional(),
  q: z.string().trim().max(60).optional(),
  offset: z.coerce.number().int().min(0).max(5000).default(0),
  limit: z.coerce.number().int().min(1).max(48).default(12),
});

export interface ReviewSummaryDTO {
  count: number;
  average: number | null;
  distribution: Record<1 | 2 | 3 | 4 | 5, number>;
  categories: { key: ReviewCategory; label: string; average: number; count: number }[];
  recommendPercent: number | null;
  /** Towns and countries guests came from, most first */
  from: string[];
  travelTypes: { type: TravelType; count: number }[];
  /** Words guests use most in published reviews */
  highlights: { word: string; count: number }[];
}

export interface PublicReviewDTO {
  id: string;
  rating: number;
  ratings: Partial<Record<ReviewCategory, number>>;
  title: string | null;
  comment: string | null;
  name: string;
  from: string | null;
  travelType: TravelType | null;
  /** "November 2026" */
  stayed: string;
  nights: number;
  room: string | null;
  wouldRecommend: boolean | null;
  reply: string | null;
  repliedAt: string | null;
  createdAt: string;
}

export interface PublicReviewsDTO {
  summary: ReviewSummaryDTO;
  items: PublicReviewDTO[];
  total: number;
}

/** What the guest's review form needs: who they are, the stay, and what they already wrote. */
export interface ReviewContextDTO {
  code: string;
  firstName: string;
  suggestedName: string;
  arrival: string;
  departure: string;
  room: string | null;
  comingFrom: string | null;
  canReview: boolean;
  /** Approved reviews can no longer be changed by the guest */
  locked: boolean;
  review: (z.output<typeof zReviewInput> & { status: ReviewStatus }) | null;
}

export interface ReviewDTO {
  id: string;
  rating: number;
  ratings: Partial<Record<ReviewCategory, number>>;
  title: string | null;
  comment: string | null;
  wouldRecommend: boolean | null;
  travelType: TravelType | null;
  displayName: string | null;
  comingFrom: string | null;
  allowPublic: boolean;
  status: ReviewStatus;
  source: ReviewSource;
  rejectionReason: string | null;
  moderatedBy: string | null;
  moderatedAt: string | null;
  reply: string | null;
  repliedBy: string | null;
  repliedAt: string | null;
  handledAt: string | null;
  createdAt: string;
  updatedAt: string;
  reservation: { id: string; code: string; arrival: string; departure: string; status: string; room: string | null };
  guest: { id: string; name: string; phone: string | null; email: string | null; country: string | null };
}

export interface ReviewStatsDTO {
  summary: ReviewSummaryDTO;
  counts: { toApprove: number; published: number; private: number; hiddenOrRejected: number; unhappyOpen: number; all: number };
  /** Share of published reviews with a hotel reply */
  replyRate: number | null;
  /** Average rating per month, oldest first (last 12 months with reviews) */
  trend: { month: string; average: number; count: number }[];
}
