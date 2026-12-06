import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { z } from 'zod';
import { zPublicReviewInput, zPublicReviewsQuery, zReviewInput, zReviewModerateInput, zReviewReplyInput } from '@reberon/contracts';
import { CurrentUser, Public, Requires, type AuthUser } from '../../common/auth.js';
import { ZodPipe } from '../../common/zod.pipe.js';
import { notFound } from '../../common/errors.js';
import { BookingService } from '../booking/booking.service.js';
import { ReviewsService } from './reviews.service.js';
import { ReviewsReadService } from '../content/reviews-read.service.js';

/** Ratings & Reviews in the House (ADR-079). Seeing needs guests:read; approving, replying and hiding need feedback:manage. */
@Controller('v1/admin')
export class ReviewsAdminController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get('reviews')
  @Requires('guests:read')
  list(@Query('filter') filter?: string, @Query('q') q?: string) {
    return this.reviews.list(filter, q);
  }

  @Get('reviews/stats')
  @Requires('guests:read')
  stats() {
    return this.reviews.stats();
  }

  @Post('reviews/:id/moderate')
  @HttpCode(200)
  @Requires('feedback:manage')
  moderate(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(zReviewModerateInput)) body: z.infer<typeof zReviewModerateInput>, @CurrentUser() user: AuthUser) {
    return this.reviews.moderate(id, body.action, body.reason, user);
  }

  @Post('reviews/:id/reply')
  @HttpCode(200)
  @Requires('feedback:manage')
  reply(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(zReviewReplyInput)) body: z.infer<typeof zReviewReplyInput>, @CurrentUser() user: AuthUser) {
    return this.reviews.reply(id, body.reply, user);
  }

  @Post('reviews/:id/handled')
  @HttpCode(200)
  @Requires('feedback:manage')
  handled(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.reviews.handled(id, user);
  }

  /** The desk hands the tablet to the guest at check-out; the guest fills the rating card themselves. */
  @Post('reservations/:code/review')
  @HttpCode(200)
  @Requires('desk:operate')
  desk(@Param('code') code: string, @Body(new ZodPipe(zReviewInput)) body: z.infer<typeof zReviewInput>, @CurrentUser() user: AuthUser) {
    return this.reviews.submit(code, body, 'DESK_TABLET', user);
  }
}

@Controller('v1/public')
export class ReviewsPublicController {
  constructor(
    private readonly reviews: ReviewsService,
    private readonly read: ReviewsReadService,
    private readonly booking: BookingService,
  ) {}

  /** Approved reviews the guests agreed to share — nothing else ever leaves. */
  @Public()
  @Get('reviews')
  list(@Query(new ZodPipe(zPublicReviewsQuery)) q: z.infer<typeof zPublicReviewsQuery>) {
    return this.read.publicList(q);
  }

  @Public()
  @Get('bookings/:code/review')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  context(@Param('code') code: string, @Query('t') t?: string) {
    if (!this.booking.verifyAccess(code, t)) throw notFound('Booking');
    return this.reviews.context(code);
  }

  @Public()
  @Post('bookings/:code/review')
  @HttpCode(200)
  @Throttle({ default: { limit: 6, ttl: 60_000 } })
  submit(@Param('code') code: string, @Body(new ZodPipe(zPublicReviewInput)) body: z.infer<typeof zPublicReviewInput>) {
    if (!this.booking.verifyAccess(code, body.t)) throw notFound('Booking');
    return this.reviews.submit(code, body, body.source);
  }
}
