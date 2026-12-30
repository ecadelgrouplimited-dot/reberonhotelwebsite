import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import {
  zOccasionChangeInput,
  zOccasionClaimInput,
  zOccasionFindInput,
  zOccasionInput,
  zOccasionPaymentInput,
  zOccasionReasonInput,
  zOccasionReserveInput,
  zOccasionStaffInput,
  zOccasionStatusInput,
  zOccasionTokenInput,
  type OccasionInput,
} from '@reberon/contracts';
import type { z } from 'zod';
import { CurrentUser, Requires, type AuthUser } from '../../common/auth.js';
import { ZodPipe } from '../../common/zod.pipe.js';
import { OccasionsService } from './occasions.service.js';

/** Special-day reservations in the House (ADR-113). */
@Controller('v1/admin/occasions')
@Requires('occasions:operate')
export class OccasionsAdminController {
  constructor(private readonly svc: OccasionsService) {}

  @Get()
  list() {
    return this.svc.list();
  }

  @Post()
  @Requires('occasions:manage')
  create(@Body(new ZodPipe(zOccasionInput)) body: OccasionInput, @CurrentUser() user: AuthUser) {
    return this.svc.createOccasion(body, user);
  }

  @Patch('reservations/:rid')
  change(@Param('rid', ParseUUIDPipe) rid: string, @Body(new ZodPipe(zOccasionStaffInput)) body: z.infer<typeof zOccasionStaffInput>, @CurrentUser() user: AuthUser) {
    return this.svc.staffChange(rid, body, user);
  }

  @Post('reservations/:rid/status')
  @HttpCode(200)
  status(@Param('rid', ParseUUIDPipe) rid: string, @Body(new ZodPipe(zOccasionStatusInput)) body: z.infer<typeof zOccasionStatusInput>, @CurrentUser() user: AuthUser) {
    return this.svc.setStatus(rid, body, user);
  }

  @Post('reservations/:rid/payments')
  @Requires('payments:record')
  pay(@Param('rid', ParseUUIDPipe) rid: string, @Body(new ZodPipe(zOccasionPaymentInput)) body: z.infer<typeof zOccasionPaymentInput>, @CurrentUser() user: AuthUser) {
    return this.svc.pay(rid, body, user);
  }

  @Post('payments/:pid/confirm')
  @HttpCode(200)
  @Requires('payments:record')
  confirm(@Param('pid', ParseUUIDPipe) pid: string, @CurrentUser() user: AuthUser) {
    return this.svc.decide(pid, true, null, user);
  }

  @Post('payments/:pid/reject')
  @HttpCode(200)
  @Requires('payments:record')
  reject(@Param('pid', ParseUUIDPipe) pid: string, @Body(new ZodPipe(zOccasionReasonInput)) body: { reason: string }, @CurrentUser() user: AuthUser) {
    return this.svc.decide(pid, false, body.reason, user);
  }

  @Post('payments/:pid/void')
  @HttpCode(200)
  @Requires('payments:refund')
  void(@Param('pid', ParseUUIDPipe) pid: string, @Body(new ZodPipe(zOccasionReasonInput)) body: { reason: string }, @CurrentUser() user: AuthUser) {
    return this.svc.voidPayment(pid, body.reason, user);
  }

  @Get(':id')
  one(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.admin(id);
  }

  @Patch(':id')
  @Requires('occasions:manage')
  update(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(zOccasionInput)) body: OccasionInput, @CurrentUser() user: AuthUser) {
    return this.svc.updateOccasion(id, body, user);
  }

  @Delete(':id')
  @HttpCode(204)
  @Requires('occasions:manage')
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.svc.deleteOccasion(id, user);
  }

  @Get(':id/reservations')
  reservations(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.reservations(id);
  }

  @Post(':id/reservations')
  add(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(zOccasionStaffInput)) body: z.infer<typeof zOccasionStaffInput>, @CurrentUser() user: AuthUser) {
    return this.svc.staffCreate(id, body, user);
  }
}

/**
 * The guest's side, asked for by the menu app's server. A private token opens one reservation; a number alone
 * opens nothing. Limits are per address, and phones on one mobile network share addresses, so they are generous;
 * guessing at a number is stopped per number in the service.
 */
@Controller('v1/public/occasions')
export class OccasionsPublicController {
  constructor(private readonly svc: OccasionsService) {}

  @Get('current')
  @SkipThrottle()
  async current() {
    return { occasion: await this.svc.current() };
  }

  /** For the website: the banner to show now, if any (ADR-114). */
  @Get('website/banner')
  @SkipThrottle()
  async banner() {
    return { banner: await this.svc.banner() };
  }

  @Post('open')
  @HttpCode(200)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  open(@Body(new ZodPipe(zOccasionTokenInput)) body: { token: string }) {
    return this.svc.open(body.token);
  }

  @Post('find')
  @HttpCode(200)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  find(@Body(new ZodPipe(zOccasionFindInput)) body: { number: string; phone: string }) {
    return this.svc.find(body.number, body.phone);
  }

  @Post('change')
  @HttpCode(200)
  @Throttle({ default: { limit: 90, ttl: 60_000 } })
  change(@Body(new ZodPipe(zOccasionChangeInput)) body: z.infer<typeof zOccasionChangeInput>) {
    return this.svc.change(body);
  }

  @Post('cancel')
  @HttpCode(200)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  cancel(@Body(new ZodPipe(zOccasionTokenInput)) body: { token: string }) {
    return this.svc.cancelMine(body.token);
  }

  @Post('claim')
  @HttpCode(200)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  claim(@Body(new ZodPipe(zOccasionClaimInput)) body: z.infer<typeof zOccasionClaimInput>) {
    return this.svc.claim(body);
  }

  @Get(':slug')
  @SkipThrottle()
  bySlug(@Param('slug') slug: string, @Query('preview') preview?: string) {
    return this.svc.publicBySlug(slug, typeof preview === 'string' ? preview : undefined);
  }

  @Post(':slug/reserve')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  reserve(@Param('slug') slug: string, @Body(new ZodPipe(zOccasionReserveInput)) body: z.infer<typeof zOccasionReserveInput>) {
    return this.svc.reserve(slug, body);
  }
}
