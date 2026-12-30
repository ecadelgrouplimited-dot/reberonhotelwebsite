import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import {
  zGuestMenuInput,
  zGuestMenuItemInput,
  zGuestMenuQrBulkInput,
  zGuestMenuQrInput,
  zGuestMenuReorderInput,
  zGuestMenuSectionInput,
  zGuestMenuSettingsInput,
} from '@reberon/contracts';
import type { z } from 'zod';
import { CurrentUser, Requires, type AuthUser } from '../../common/auth.js';
import { ZodPipe } from '../../common/zod.pipe.js';
import { badRequest } from '../../common/errors.js';
import { GuestMenuService } from './guest-menu.service.js';

/** The House side of the guest menu (ADR-106): content, QR codes, look. */
@Controller('v1/admin/guest-menu')
@Requires('menu:manage')
export class GuestMenuAdminController {
  constructor(private readonly menu: GuestMenuService) {}

  @Get()
  overview() {
    return this.menu.admin();
  }

  @Patch('settings')
  saveSettings(@Body(new ZodPipe(zGuestMenuSettingsInput)) body: z.infer<typeof zGuestMenuSettingsInput>, @CurrentUser() user: AuthUser) {
    return this.menu.saveSettings(body, user);
  }

  @Post('menus')
  createMenu(@Body(new ZodPipe(zGuestMenuInput)) body: z.infer<typeof zGuestMenuInput>, @CurrentUser() user: AuthUser) {
    return this.menu.createMenu(body, user);
  }

  @Patch('menus/:id')
  updateMenu(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(zGuestMenuInput.partial())) body: Partial<z.infer<typeof zGuestMenuInput>>, @CurrentUser() user: AuthUser) {
    return this.menu.updateMenu(id, body, user);
  }

  @Delete('menus/:id')
  deleteMenu(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.menu.deleteMenu(id, user);
  }

  @Post('sections')
  createSection(@Body(new ZodPipe(zGuestMenuSectionInput)) body: z.infer<typeof zGuestMenuSectionInput>, @CurrentUser() user: AuthUser) {
    return this.menu.createSection(body, user);
  }

  @Patch('sections/:id')
  updateSection(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(zGuestMenuSectionInput.partial())) body: Partial<z.infer<typeof zGuestMenuSectionInput>>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.menu.updateSection(id, body, user);
  }

  @Delete('sections/:id')
  deleteSection(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.menu.deleteSection(id, user);
  }

  @Post('items')
  createItem(@Body(new ZodPipe(zGuestMenuItemInput)) body: z.infer<typeof zGuestMenuItemInput>, @CurrentUser() user: AuthUser) {
    return this.menu.createItem(body, user);
  }

  @Patch('items/:id')
  updateItem(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(zGuestMenuItemInput.partial())) body: Partial<z.infer<typeof zGuestMenuItemInput>>, @CurrentUser() user: AuthUser) {
    return this.menu.updateItem(id, body, user);
  }

  @Post('items/:id/duplicate')
  duplicateItem(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.menu.duplicateItem(id, user);
  }

  @Delete('items/:id')
  deleteItem(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.menu.deleteItem(id, user);
  }

  @Post('reorder/:kind')
  @HttpCode(200)
  reorder(@Param('kind') kind: string, @Body(new ZodPipe(zGuestMenuReorderInput)) body: z.infer<typeof zGuestMenuReorderInput>, @CurrentUser() user: AuthUser) {
    if (kind !== 'menus' && kind !== 'sections' && kind !== 'items') throw badRequest('Reorder menus, sections or items');
    return this.menu.reorder(kind, body.ids, user);
  }

  @Get('qr')
  qrCodes() {
    return this.menu.qrCodes();
  }

  @Get('scans')
  scans(@Query('days') days?: string, @Query('qrId') qrId?: string) {
    const n = Math.min(90, Math.max(1, Number(days) || 14));
    return this.menu.scanHistory(n, qrId || undefined);
  }

  @Post('qr')
  createQr(@Body(new ZodPipe(zGuestMenuQrInput)) body: z.infer<typeof zGuestMenuQrInput>, @CurrentUser() user: AuthUser) {
    return this.menu.createQr(body, user);
  }

  @Post('qr/bulk')
  createQrBulk(@Body(new ZodPipe(zGuestMenuQrBulkInput)) body: z.infer<typeof zGuestMenuQrBulkInput>, @CurrentUser() user: AuthUser) {
    return this.menu.createQrBulk(body, user);
  }

  @Patch('qr/:id')
  updateQr(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(zGuestMenuQrInput.partial())) body: Partial<z.infer<typeof zGuestMenuQrInput>>, @CurrentUser() user: AuthUser) {
    return this.menu.updateQr(id, body, user);
  }

  @Delete('qr/:id')
  deleteQr(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.menu.deleteQr(id, user);
  }
}

/** What a guest's phone reads at menu.reberonhotel.com (the menu app asks from its server). */
@Controller('v1/public/guest-menu')
export class GuestMenuPublicController {
  constructor(private readonly menu: GuestMenuService) {}

  // Every page view comes from the menu app's one address, and the answer is cached.
  @Get()
  @SkipThrottle()
  read() {
    return this.menu.publicMenu();
  }

  @Post('scan/:code')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  scan(@Param('code') code: string) {
    if (!/^[a-z0-9]{4,12}$/i.test(code)) return null;
    return this.menu.scan(code);
  }

  @Post('visit')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  visit() {
    return this.menu.visit();
  }
}
