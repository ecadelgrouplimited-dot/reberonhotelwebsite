import { Module } from '@nestjs/common';
import { DeviceCheckinController, DevicesAdminController } from './devices.controller.js';
import { DevicesService } from './devices.service.js';

/** The hotel's computers (ADR-063). */
@Module({ controllers: [DevicesAdminController, DeviceCheckinController], providers: [DevicesService] })
export class DevicesModule {}
