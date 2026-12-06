import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { z } from 'zod';
import {
  LOW_RATING,
  publicNameOf,
  scoreOfRating,
  type ReviewContextDTO,
  type ReviewDTO,
  type ReviewSource,
  type ReviewStatsDTO,
  type TravelType,
  type zReviewInput,
} from '@reberon/contracts';
import type { Prisma } from '@reberon/db';
import { PrismaService } from '../../common/prisma.service.js';
import { AuditService } from '../../common/audit.service.js';
import type { AuthUser } from '../../common/auth.js';
import { badRequest, conflict, notFound } from '../../common/errors.js';
import { Events } from '../../common/events.js';
import { loadNotificationRules } from '../../common/notification-rules.js';
import { env } from '../../config.js';
import { BookingService } from '../booking/booking.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { iso } from '../booking/inventory.service.js';
import { ReviewsReadService, ratingsOf } from '../content/reviews-read.service.js';

type Input = z.output<typeof zReviewInput>;
const round1 = (n: number) => Math.round(n * 10) / 10;


const reservationInclude = { contact: true, rooms: true } as const;

@Injectable()
export class ReviewsService {
  private readonly log = new Logger('Reviews');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly booking: BookingService,
    private readonly notifications: NotificationsService,
    private readonly events: EventEmitter2,
    private readonly read: ReviewsReadService,
  ) {}

  private roomNames(typeIds: string[]) {
    return this.read.roomNames(typeIds);
  }

  /** A guest may rate while in the house and up to 120 days after leaving. */
  private canReview(r: { status: string; checkedOutAt: Date | null; departure: Date }) {
    if (r.status === 'IN_HOUSE') return true;
    if (r.status !== 'CHECKED_OUT') return false;
    const left = (r.checkedOutAt ?? r.departure).getTime();
    return Date.now() - left < 120 * 86_400_000;
  }

  /* ───────── the guest's form ───────── */

  async context(code: string): Promise<ReviewContextDTO> {
    const r = await this.prisma.reservation.findUnique({ where: { code }, include: { ...reservationInclude, feedback: true } });
    if (!r) throw notFound('Booking');
    const names = await this.roomNames(r.rooms.map((x) => x.roomTypeId));
    const f = r.feedback;
    const first = r.contact.name.trim().split(/\s+/)[0] ?? '';
    return {
      code: r.code,
      firstName: first.charAt(0).toUpperCase() + first.slice(1),
      suggestedName: publicNameOf(r.contact.name),
      arrival: iso(r.arrival),
      departure: iso(r.departure),
      room: r.rooms.map((x) => names.get(x.roomTypeId)).filter(Boolean).join(', ') || null,
      comingFrom: r.comingFrom,
      canReview: this.canReview(r),
      locked: f?.status === 'APPROVED',
      review: f
        ? {
            rating: f.rating,
            ratings: ratingsOf(f.ratings),
            title: f.title ?? undefined,
            comment: f.comment ?? undefined,
            wouldRecommend: f.wouldRecommend ?? undefined,
            travelType: (f.travelType as TravelType | null) ?? undefined,
            displayName: f.displayName ?? undefined,
            comingFrom: f.comingFrom ?? undefined,
            allowPublic: f.allowPublic,
            status: f.status,
          }
        : null,
    };
  }

  /**
   * Save a guest's rating — from their link, the stay page, or the desk tablet.
   * The guest can change it until it is approved; a change sends it back for approval.
   */
  async submit(code: string, body: Input, source: ReviewSource, actor: AuthUser | null = null) {
    const r = await this.prisma.reservation.findUnique({ where: { code }, include: { contact: true, feedback: true } });
    if (!r) throw notFound('Booking');
    if (!actor && !this.canReview(r)) throw badRequest(r.status === 'CHECKED_OUT' ? 'This stay is too long ago to rate now — thank you all the same.' : 'We will ask how it was once you have stayed.');
    if (actor && r.status !== 'IN_HOUSE' && r.status !== 'CHECKED_OUT') throw badRequest('Only a stay that has started can be rated.');
    const prev = r.feedback;
    if (!actor && prev?.status === 'APPROVED') throw conflict('Thank you — your review is already published.');
    const ratings = ratingsOf(body.ratings);
    const data = {
      rating: body.rating,
      score: scoreOfRating(body.rating),
      ratings: ratings as Prisma.InputJsonValue,
      title: body.title ?? null,
      comment: body.comment ?? null,
      wouldRecommend: body.wouldRecommend ?? null,
      travelType: body.travelType ?? null,
      displayName: body.displayName?.trim() || publicNameOf(r.contact.name),
      comingFrom: body.comingFrom ?? r.comingFrom ?? null,
      allowPublic: body.allowPublic,
      source,
    };
    const saved = await this.prisma.feedback.upsert({
      where: { reservationId: r.id },
      create: { reservationId: r.id, ...data },
      // A changed review is looked at again; an approved one only changes when staff change it.
      update: { ...data, ...(prev && prev.status !== 'APPROVED' ? { status: 'PENDING', rejectionReason: null } : {}), handledAt: null, handledById: null },
    });
    const who = data.displayName;
    const words = body.comment ? ` — “${body.comment.slice(0, 120)}${body.comment.length > 120 ? '…' : ''}”` : '';
    await this.booking.change(this.prisma, r.id, 'feedback', `Rated the stay ${body.rating}/5${words}`, actor?.id ?? null);
    const low = body.rating <= LOW_RATING;
    // `feedback.*` raises the guest alert (push); other review activity is not an alert.
    await this.audit.record({
      actor,
      actorType: actor ? 'USER' : 'GUEST',
      action: low ? 'feedback.low_rating' : 'review.submitted',
      entityType: 'Feedback',
      entityId: saved.id,
      summary: `${low ? 'Unhappy guest: ' : ''}${who} (${r.code}) rated the stay ${body.rating}/5${words}`,
    });
    if (low) void this.alertLow(r.code, r.contact.name, r.contact.phone, body.rating, body.comment ?? null, saved.id).catch((e) => this.log.error(e));
    return { ok: true, status: saved.status, id: saved.id };
  }

  /** A low rating reaches the owner and managers by email straight away — call before they post elsewhere. */
  private async alertLow(code: string, guest: string, phone: string | null, rating: number, comment: string | null, id: string) {
    const rules = await loadNotificationRules(this.prisma);
    const rule = rules.find((x) => x.id === 'GUEST_INQUIRY_FEEDBACK');
    if (rule && rule.emailEnabled === false) return;
    const users = await this.prisma.user.findMany({ where: { status: 'ACTIVE', deletedAt: null, OR: [{ role: { in: ['OWNER', 'MANAGER'] } }, { id: { in: rule?.recipientUserIds ?? [] } }] }, select: { email: true } });
    const to = new Set([...users.flatMap((u) => (u.email ? [u.email.toLowerCase()] : [])), ...(rule?.customEmails ?? []).filter((e) => e.includes('@')).map((e) => e.toLowerCase())]);
    for (const email of to)
      await this.notifications.email({
        to: email,
        subject: `Unhappy guest: ${guest} rated ${rating}/5 (${code})`,
        heading: `${guest} rated the stay ${rating} out of 5`,
        paragraphs: [comment ? `“${comment}”` : 'No comment was left.', `Call the guest before they post elsewhere${phone ? ` — ${phone}` : ''}. Then mark it handled in Ratings & Reviews.`],
        action: { label: 'Open the review', url: `${env.ADMIN_URL}/feedback?open=${id}` },
      });
  }

  /* ───────── the House ───────── */

  async list(filter = 'all', q?: string): Promise<ReviewDTO[]> {
    const by: Record<string, Prisma.FeedbackWhereInput> = {
      approve: { status: 'PENDING', allowPublic: true },
      published: { status: 'APPROVED' },
      private: { allowPublic: false, status: { in: ['PENDING', 'APPROVED'] } },
      hidden: { status: { in: ['REJECTED', 'HIDDEN'] } },
      unhappy: { rating: { lte: LOW_RATING }, handledAt: null },
      all: {},
    };
    const where: Prisma.FeedbackWhereInput = { ...(by[filter] ?? {}) };
    const term = q?.trim();
    if (term)
      where.OR = [
        { comment: { contains: term, mode: 'insensitive' } },
        { title: { contains: term, mode: 'insensitive' } },
        { reservation: { code: { contains: term.toUpperCase() } } },
        { reservation: { contact: { name: { contains: term, mode: 'insensitive' } } } },
      ];
    const rows = await this.prisma.feedback.findMany({ where, include: { reservation: { include: reservationInclude } }, orderBy: { createdAt: 'desc' }, take: 300 });
    const [names, people] = await Promise.all([
      this.roomNames(rows.flatMap((f) => f.reservation.rooms.map((x) => x.roomTypeId))),
      this.prisma.user.findMany({ where: { id: { in: rows.flatMap((f) => [f.moderatedById, f.repliedById]).filter((x): x is string => !!x) } }, select: { id: true, name: true } }),
    ]);
    const who = new Map(people.map((p) => [p.id, p.name]));
    return rows.map((f) => ({
      id: f.id,
      rating: f.rating,
      ratings: ratingsOf(f.ratings),
      title: f.title,
      comment: f.comment,
      wouldRecommend: f.wouldRecommend,
      travelType: f.travelType as TravelType | null,
      displayName: f.displayName,
      comingFrom: f.comingFrom,
      allowPublic: f.allowPublic,
      status: f.status,
      source: f.source,
      rejectionReason: f.rejectionReason,
      moderatedBy: f.moderatedById ? (who.get(f.moderatedById) ?? null) : null,
      moderatedAt: f.moderatedAt?.toISOString() ?? null,
      reply: f.reply,
      repliedBy: f.repliedById ? (who.get(f.repliedById) ?? null) : null,
      repliedAt: f.repliedAt?.toISOString() ?? null,
      handledAt: f.handledAt?.toISOString() ?? null,
      createdAt: f.createdAt.toISOString(),
      updatedAt: f.updatedAt.toISOString(),
      reservation: { id: f.reservationId, code: f.reservation.code, arrival: iso(f.reservation.arrival), departure: iso(f.reservation.departure), status: f.reservation.status, room: f.reservation.rooms.map((x) => names.get(x.roomTypeId)).filter(Boolean).join(', ') || null },
      guest: { id: f.reservation.contactId, name: f.reservation.contact.name, phone: f.reservation.contact.phone, email: f.reservation.contact.email, country: f.reservation.contact.country },
    }));
  }

  async stats(): Promise<ReviewStatsDTO> {
    const [summary, toApprove, published, priv, hiddenOrRejected, unhappyOpen, all, replied, months] = await Promise.all([
      this.read.summary({}),
      this.prisma.feedback.count({ where: { status: 'PENDING', allowPublic: true } }),
      this.prisma.feedback.count({ where: { status: 'APPROVED' } }),
      this.prisma.feedback.count({ where: { allowPublic: false, status: { in: ['PENDING', 'APPROVED'] } } }),
      this.prisma.feedback.count({ where: { status: { in: ['REJECTED', 'HIDDEN'] } } }),
      this.prisma.feedback.count({ where: { rating: { lte: LOW_RATING }, handledAt: null } }),
      this.prisma.feedback.count(),
      this.prisma.feedback.count({ where: { status: 'APPROVED', reply: { not: null } } }),
      this.prisma.$queryRaw<{ month: string; average: number; count: bigint }[]>`
        SELECT to_char(date_trunc('month', "createdAt" AT TIME ZONE 'Africa/Kampala'), 'YYYY-MM') AS month, avg(rating)::float AS average, count(*) AS count
        FROM "Feedback" GROUP BY 1 ORDER BY 1 DESC LIMIT 12`,
    ]);
    return {
      summary,
      counts: { toApprove, published, private: priv, hiddenOrRejected, unhappyOpen, all },
      replyRate: published ? Math.round((replied / published) * 100) : null,
      trend: months.reverse().map((m) => ({ month: m.month, average: round1(m.average), count: Number(m.count) })),
    };
  }

  /** Approve (publish when the guest agreed), reject with a reason, hide, or send back to "to approve". */
  async moderate(id: string, action: 'APPROVE' | 'REJECT' | 'HIDE' | 'RESTORE', reason: string | undefined, actor: AuthUser) {
    const f = await this.prisma.feedback.findUnique({ where: { id }, include: { reservation: { include: { contact: true } } } });
    if (!f) throw notFound('Review');
    if (action === 'APPROVE' && !f.allowPublic) throw badRequest('The guest kept this review private, so it cannot be published.');
    if (action === 'REJECT' && !reason) throw badRequest('Say why it is rejected (only staff see this).');
    const status = action === 'APPROVE' ? 'APPROVED' : action === 'REJECT' ? 'REJECTED' : action === 'HIDE' ? 'HIDDEN' : 'PENDING';
    const name = f.displayName ?? publicNameOf(f.reservation.contact.name);
    await this.prisma.$transaction(async (tx) => {
      let testimonialId = f.testimonialId;
      // The "Guest voices" block keeps reading testimonials: an approved review with words is one.
      if (status === 'APPROVED' && f.comment && !testimonialId) {
        const tm = await tx.testimonial.create({ data: { author: name, origin: f.comingFrom ?? f.reservation.contact.country, text: { en: f.comment }, rating: f.rating, isPublished: true } });
        testimonialId = tm.id;
      }
      if (status !== 'APPROVED' && testimonialId) {
        await tx.testimonial.deleteMany({ where: { id: testimonialId } });
        testimonialId = null;
      }
      await tx.feedback.update({
        where: { id },
        data: { status, testimonialId, moderatedById: actor.id, moderatedAt: new Date(), rejectionReason: action === 'REJECT' ? reason! : null, ...(action === 'APPROVE' && !f.handledAt ? { handledAt: new Date(), handledById: actor.id } : {}) },
      });
    });
    const verb = { APPROVE: 'Published', REJECT: 'Rejected', HIDE: 'Hid', RESTORE: 'Sent back for approval' }[action];
    await this.audit.record({ actor, action: `review.${action.toLowerCase()}`, entityType: 'Feedback', entityId: id, summary: `${verb} ${name}'s ${f.rating}★ review (${f.reservation.code})${reason ? ` — ${reason}` : ''}`, before: { status: f.status }, after: { status } });
    await this.events.emitAsync(Events.ContentChanged, { tags: ['voices', 'reviews'] });
    return { ok: true, status };
  }

  /** The hotel's public answer, shown under the review. Empty text removes it. */
  async reply(id: string, text: string, actor: AuthUser) {
    const f = await this.prisma.feedback.findUnique({ where: { id }, select: { id: true, reply: true, reservation: { select: { code: true } } } });
    if (!f) throw notFound('Review');
    const reply = text.trim() || null;
    await this.prisma.feedback.update({ where: { id }, data: { reply, repliedById: reply ? actor.id : null, repliedAt: reply ? new Date() : null } });
    await this.audit.record({ actor, action: 'review.reply', entityType: 'Feedback', entityId: id, summary: reply ? `Replied to the review on ${f.reservation.code}` : `Removed the reply on ${f.reservation.code}`, before: { reply: f.reply }, after: { reply } });
    await this.events.emitAsync(Events.ContentChanged, { tags: ['reviews'] });
    return { ok: true };
  }

  async handled(id: string, actor: AuthUser) {
    const f = await this.prisma.feedback.update({ where: { id }, data: { handledAt: new Date(), handledById: actor.id }, select: { reservation: { select: { code: true } } } });
    await this.audit.record({ actor, action: 'review.handled', entityType: 'Feedback', entityId: id, summary: `Marked the review on ${f.reservation.code} as dealt with` });
    return { ok: true };
  }
}
