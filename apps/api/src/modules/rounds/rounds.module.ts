import { Module } from '@nestjs/common';
import { HouseModule } from '../house/house.module.js';
import { RoundsController } from './rounds.controller.js';
import { RoundsService } from './rounds.service.js';

/** Duty Rounds (M23, ADR-095): QR checkpoints, checklists, manager confirmation at the place. */
@Module({
  imports: [HouseModule],
  controllers: [RoundsController],
  providers: [RoundsService],
  exports: [RoundsService],
})
export class RoundsModule {}
