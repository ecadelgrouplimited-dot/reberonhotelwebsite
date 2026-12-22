import { Module } from '@nestjs/common';
import { GuestMenuAdminController, GuestMenuPublicController } from './guest-menu.controller.js';
import { GuestMenuService } from './guest-menu.service.js';

/** The guest menu at menu.reberonhotel.com (ADR-106). */
@Module({ controllers: [GuestMenuAdminController, GuestMenuPublicController], providers: [GuestMenuService] })
export class GuestMenuModule {}
