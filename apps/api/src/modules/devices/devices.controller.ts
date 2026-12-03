import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { z } from 'zod';
import { zDeviceCheckin, zDeviceCommandInput, zDeviceCopyInput, zDeviceEnrollInput, zDeviceManagedPatch } from '@reberon/contracts';
import { CurrentUser, Requires, type AuthUser } from '../../common/auth.js';
import { ZodPipe } from '../../common/zod.pipe.js';
import { forbidden } from '../../common/errors.js';
import { DevicesService } from './devices.service.js';

/** The hotel's computers, for managers (ADR-063). */
@Controller('v1/admin/computers')
export class DevicesAdminController {
  constructor(private readonly devices: DevicesService) {}

  /** Any signed-in person enrols the desktop they are on (only The House Desktop asks). */
  @Post('enroll')
  @HttpCode(200)
  enroll(@Req() req: Request, @Body(new ZodPipe(zDeviceEnrollInput)) body: z.infer<typeof zDeviceEnrollInput>, @CurrentUser() user: AuthUser) {
    if (req.header('x-reberon-client') !== 'desktop') throw forbidden('Only The House Desktop enrols a computer');
    return this.devices.enroll(body, user, req.ip);
  }

  @Get()
  @Requires('devices:manage')
  list() {
    return this.devices.list();
  }

  @Get(':id')
  @Requires('devices:manage')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.devices.get(id);
  }

  @Patch(':id')
  @Requires('devices:manage')
  manage(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(zDeviceManagedPatch)) body: z.infer<typeof zDeviceManagedPatch>, @CurrentUser() user: AuthUser) {
    return this.devices.setManaged(id, body.managed, body.notes, user);
  }

  @Post(':id/commands')
  @Requires('devices:manage')
  command(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(zDeviceCommandInput)) body: z.infer<typeof zDeviceCommandInput>, @CurrentUser() user: AuthUser) {
    return this.devices.command(id, body, user);
  }

  @Post('copy')
  @HttpCode(200)
  @Requires('devices:manage')
  copy(@Body(new ZodPipe(zDeviceCopyInput)) body: z.infer<typeof zDeviceCopyInput>, @CurrentUser() user: AuthUser) {
    return this.devices.copy(body, user);
  }

  @Delete(':id')
  @HttpCode(200)
  @Requires('devices:manage')
  revoke(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.devices.revoke(id, user);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @Requires('devices:manage')
  restore(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.devices.revoke(id, user, true);
  }
}

/** The computer itself, with its own credential — no person needs to be signed in. */
@Controller('v1/device')
export class DeviceCheckinController {
  constructor(private readonly devices: DevicesService) {}

  @Post('checkin')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async checkin(@Req() req: Request, @Body(new ZodPipe(zDeviceCheckin)) body: z.infer<typeof zDeviceCheckin>) {
    const d = await this.devices.authenticate(req.header('x-reberon-device-id'), req.header('authorization'));
    return this.devices.checkin(d, body, req.ip);
  }
}
