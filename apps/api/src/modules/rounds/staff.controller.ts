import { Body, CanActivate, Controller, Delete, ExecutionContext, Get, HttpCode, Injectable, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { zRoundScanInput, zRoundsSettingsInput, zStaffLoginInput, zStaffPhoneDecision, zStaffPinBulkInput, zStaffPinInput } from '@reberon/contracts';
import { CurrentUser, has, type AuthUser } from '../../common/auth.js';
import { forbidden } from '../../common/errors.js';
import { ZodPipe } from '../../common/zod.pipe.js';
import { RoundsService } from './rounds.service.js';
import { StaffAccessService } from './staff-access.service.js';

/** A custom header forces a CORS preflight, so another site cannot post with the phone's cookie. */
function staffClient(req: Request) {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-reberon-client'] !== 'staff') throw forbidden('Missing client header');
}

@Injectable()
export class StaffGuard implements CanActivate {
  constructor(private readonly access: StaffAccessService) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    staffClient(req);
    req.user = (await this.access.session(req)).user;
    return true;
  }
}

/** Signing in by employee number and PIN (ADR-096). */
@Controller('v1/staff')
export class StaffAuthController {
  constructor(private readonly access: StaffAccessService) {}

  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 15 * 60_000 } })
  login(@Body(new ZodPipe(zStaffLoginInput)) body: z.infer<typeof zStaffLoginInput>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    staffClient(req);
    return this.access.login(body.employeeNumber, body.pin, req, res);
  }

  @Post('logout')
  @HttpCode(200)
  logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    staffClient(req);
    this.access.logout(res);
    return { ok: true };
  }

  @Get('me')
  async me(@Req() req: Request) {
    return this.access.meDTO((await this.access.session(req)).staff);
  }
}

/** The only thing a PIN sign-in opens: the person's own rounds. */
@Controller('v1/staff/rounds')
@UseGuards(StaffGuard)
export class StaffRoundsController {
  constructor(private readonly rounds: RoundsService) {}

  @Get('mine')
  mine(@CurrentUser() user: AuthUser) {
    return this.rounds.mine(user);
  }

  @Get('at')
  at(@Query('t') token: string | undefined, @Query('id') id: string | undefined, @CurrentUser() user: AuthUser) {
    return this.rounds.check(user, token || undefined, id && /^[0-9a-f-]{36}$/i.test(id) ? id : undefined);
  }

  @Post('scans')
  scan(@Body(new ZodPipe(zRoundScanInput)) body: z.infer<typeof zRoundScanInput>, @CurrentUser() user: AuthUser) {
    return this.rounds.scan(body, user);
  }
}

/** HR and managers: who has a PIN, whose phones wait, how long photos are kept. */
@Controller('v1/admin/rounds/access')
export class StaffAccessAdminController {
  constructor(private readonly access: StaffAccessService) {}

  private allow(user: AuthUser) {
    if (!has(user, 'hr:manage') && !has(user, 'rounds:manage')) throw forbidden();
  }

  @Get()
  overview(@CurrentUser() user: AuthUser) {
    this.allow(user);
    return this.access.overview();
  }

  @Post('pins')
  @HttpCode(200)
  bulk(@Body(new ZodPipe(zStaffPinBulkInput)) body: z.infer<typeof zStaffPinBulkInput>, @CurrentUser() user: AuthUser) {
    this.allow(user);
    return this.access.setPins(body.staffIds, user);
  }

  @Post(':staffId/pin')
  @HttpCode(200)
  setPin(@Param('staffId', ParseUUIDPipe) id: string, @Body(new ZodPipe(zStaffPinInput)) body: z.infer<typeof zStaffPinInput>, @CurrentUser() user: AuthUser) {
    this.allow(user);
    return this.access.setPin(id, body.pin, user);
  }

  @Delete(':staffId/pin')
  clearPin(@Param('staffId', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    this.allow(user);
    return this.access.clearPin(id, user);
  }

  @Patch('phones/:id')
  decide(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(zStaffPhoneDecision)) body: z.infer<typeof zStaffPhoneDecision>, @CurrentUser() user: AuthUser) {
    this.allow(user);
    return this.access.decidePhone(id, body.status, user);
  }

  @Delete('phones/:id')
  forget(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    this.allow(user);
    return this.access.removePhone(id, user);
  }

  @Patch('settings')
  settings(@Body(new ZodPipe(zRoundsSettingsInput)) body: z.infer<typeof zRoundsSettingsInput>, @CurrentUser() user: AuthUser) {
    if (!has(user, 'rounds:manage')) throw forbidden();
    return this.access.setPhotoDays(body.photoDays, user);
  }

  /** Run the photo clean-up now (it also runs every night). */
  @Post('purge-photos')
  @HttpCode(200)
  async purge(@CurrentUser() user: AuthUser) {
    if (!has(user, 'rounds:manage')) throw forbidden();
    return { removed: await this.access.purgePhotos() };
  }
}
