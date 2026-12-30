import { Module } from '@nestjs/common';
import { OccasionsAdminController, OccasionsPublicController } from './occasions.controller.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { OccasionsService } from './occasions.service.js';

/** Reservations for New Year and other special days (ADR-113). */
@Module({ imports: [NotificationsModule], controllers: [OccasionsAdminController, OccasionsPublicController], providers: [OccasionsService] })
export class OccasionsModule {}
