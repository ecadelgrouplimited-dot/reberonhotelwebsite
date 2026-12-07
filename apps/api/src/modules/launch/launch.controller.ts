import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { zLaunchClearInput, zLaunchLockInput, zLaunchPreviewQuery, zLaunchRecordsQuery } from '@reberon/contracts';
import { CurrentUser, Requires, type AuthUser } from '../../common/auth.js';
import { ZodPipe } from '../../common/zod.pipe.js';
import { LaunchService } from './launch.service.js';

/** Start the money side fresh — owner only (ADR-065). */
@Controller('v1/admin/launch')
export class LaunchController {
  constructor(private readonly launch: LaunchService) {}

  /** What clearing up to a moment would delete. Changes nothing. */
  @Get('preview')
  @Requires('launch:reset')
  preview(@Query(new ZodPipe(zLaunchPreviewQuery)) q: z.infer<typeof zLaunchPreviewQuery>) {
    return this.launch.preview(q.cutoff, q.includeOpenBills === '1');
  }

  /** The individual records of one kind, to tick the ones to delete. Changes nothing. */
  @Get('records')
  @Requires('launch:reset')
  records(@Query(new ZodPipe(zLaunchRecordsQuery)) q: z.infer<typeof zLaunchRecordsQuery>) {
    return this.launch.records(q.part, q.includeOpenBills === '1', q.cutoff);
  }

  @Post('clear')
  @HttpCode(200)
  @Requires('launch:reset')
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  clear(@Body(new ZodPipe(zLaunchClearInput)) body: z.infer<typeof zLaunchClearInput>, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.launch.clear(body, user, req);
  }

  /** Lock the tools once the hotel is live; unlocking needs the password. */
  @Post('lock')
  @HttpCode(200)
  @Requires('launch:reset')
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  lock(@Body(new ZodPipe(zLaunchLockInput)) body: z.infer<typeof zLaunchLockInput>, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.launch.setLock(body.locked, body.secret, user, req);
  }

  @Get('backups/:id')
  @Requires('launch:reset')
  async backup(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser, @Req() req: Request, @Res() res: Response) {
    const f = await this.launch.backupFile(id, user, req);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${f.name}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(f.buf);
  }
}
