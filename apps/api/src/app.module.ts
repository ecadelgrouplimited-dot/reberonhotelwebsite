import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { PushModule } from './modules/push/push.module.js';
import { IdempotencyInterceptor } from './common/idempotency.interceptor.js';
import { OfflineConflictInterceptor } from './common/offline-conflict.interceptor.js';
import { SyncController } from './modules/sync/sync.controller.js';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppThrottlerGuard } from './common/throttler.guard.js';
import { CommonModule } from './common/common.module.js';
import { AdminGuard } from './common/auth.js';
import { ProblemFilter } from './common/problem.filter.js';
import { ContentModule } from './modules/content/content.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { InboxModule } from './modules/inbox/inbox.module.js';
import { MediaModule } from './modules/media/media.module.js';
import { BookingModule } from './modules/booking/booking.module.js';
import { HouseModule } from './modules/house/house.module.js';
import { IntegrationsModule } from './modules/integrations/integrations.module.js';
import { OperationsModule } from './modules/operations/operations.module.js';
import { HrModule } from './modules/hr/hr.module.js';
import { PublicLifeModule } from './modules/public-life/public-life.module.js';
import { ConciergeModule } from './modules/concierge/concierge.module.js';
import { DevicesModule } from './modules/devices/devices.module.js';
import { LaunchModule } from './modules/launch/launch.module.js';
import { StockModule } from './modules/stock/stock.module.js';
import { RoundsModule } from './modules/rounds/rounds.module.js';
import { GuestMenuModule } from './modules/guest-menu/guest-menu.module.js';
import { OccasionsModule } from './modules/occasions/occasions.module.js';
import { HealthController } from './modules/health.controller.js';

@Module({
  imports: [
    EventEmitterModule.forRoot(),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 300 }]),
    CommonModule,
    IntegrationsModule,
    NotificationsModule,
    PushModule,
    ContentModule,
    AuthModule,
    InboxModule,
    MediaModule,
    BookingModule,
    HouseModule,
    OperationsModule,
    HrModule,
    ConciergeModule,
    DevicesModule,
    LaunchModule,
    RoundsModule,
    GuestMenuModule,
    OccasionsModule,
    StockModule,
    PublicLifeModule,
  ],
  controllers: [HealthController, SyncController],
  providers: [
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
    { provide: APP_GUARD, useClass: AdminGuard },
    // Before idempotency: a refused stale offline edit must not be remembered as an answer.
    { provide: APP_INTERCEPTOR, useClass: OfflineConflictInterceptor },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
    { provide: APP_FILTER, useClass: ProblemFilter },
  ],
})
export class AppModule {}
