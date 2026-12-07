import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { BookingModule } from '../booking/booking.module.js';
import { LaunchController } from './launch.controller.js';
import { LaunchService } from './launch.service.js';

/** Start the money side fresh (ADR-065). */
@Module({ imports: [AuthModule, BookingModule], controllers: [LaunchController], providers: [LaunchService] })
export class LaunchModule {}
