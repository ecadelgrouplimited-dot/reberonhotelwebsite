import { Module } from '@nestjs/common';
import { HouseModule } from '../house/house.module.js';
import { RoundsController } from './rounds.controller.js';
import { RoundsService } from './rounds.service.js';
import { StaffAccessService } from './staff-access.service.js';
import { StaffCompanionService } from './staff-companion.service.js';
import { StaffAccessAdminController, StaffCompanionController, RoundReceiptPublicController, StaffAuthController, StaffGuard, StaffRoundsController } from './staff.controller.js';

/** Duty Rounds (M23, ADR-095): QR checkpoints, checklists, manager confirmation at the place. */
@Module({
  imports: [HouseModule],
  controllers: [RoundsController, StaffAccessAdminController, StaffAuthController, StaffRoundsController, StaffCompanionController, RoundReceiptPublicController],
  providers: [RoundsService, StaffAccessService, StaffCompanionService, StaffGuard],
  exports: [RoundsService],
})
export class RoundsModule {}
