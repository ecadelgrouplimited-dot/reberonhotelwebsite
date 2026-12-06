import { Module } from '@nestjs/common';
import { OperationsModule } from '../operations/operations.module.js';
import { DeepSeekClient } from '../concierge/deepseek.client.js';
import { StockController } from './stock.controller.js';
import { StockService } from './stock.service.js';
import { StockAiService } from './stock-ai.service.js';

@Module({
  imports: [OperationsModule],
  controllers: [StockController],
  providers: [StockService, StockAiService, DeepSeekClient],
  exports: [StockService],
})
export class StockModule {}
