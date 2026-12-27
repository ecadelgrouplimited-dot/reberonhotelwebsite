import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { BookingModule } from '../booking/booking.module.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { DeskService } from './desk.service.js';
import { RackService } from './rack.service.js';
import { GuestsService } from './guests.service.js';
import { ReportsService } from './reports.service.js';
import { FinanceService } from './finance.service.js';
import { SalesLedgerService } from './sales-ledger.service.js';
import { DayCloseService } from './day-close.service.js';
import { DayCloseController, DeskController, GuestsController, LostFoundController, MaintenanceController, PublicFeedbackController, RoomsHouseController } from './house.controllers.js';
import { UpkeepService } from './upkeep.service.js';
import { ReviewsService } from './reviews.service.js';
import { ReviewsAdminController, ReviewsPublicController } from './reviews.controller.js';
import { PushModule } from '../push/push.module.js';
import { ContentModule } from '../content/content.module.js';

/** Movement IV — the House. */
@Module({
  imports: [NotificationsModule, BookingModule, DocumentsModule, PushModule, ContentModule],
  controllers: [DayCloseController, DeskController, RoomsHouseController, GuestsController, PublicFeedbackController, MaintenanceController, LostFoundController, ReviewsAdminController, ReviewsPublicController],
  providers: [ReviewsService, DeskService, RackService, GuestsService, ReportsService, FinanceService, SalesLedgerService, DayCloseService, UpkeepService],
  exports: [DayCloseService, UpkeepService, RackService],
})
export class HouseModule {}
