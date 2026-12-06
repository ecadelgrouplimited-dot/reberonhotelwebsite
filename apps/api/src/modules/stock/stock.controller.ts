import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  zPurchaseRequisitionInput,
  zReceiveRequisitionInput,
  zRecipeInput,
  zRecordWasteInput,
  zStockAskInput,
  zStockPeriodQuery,
  zStockSummaryInput,
} from '@reberon/contracts';
import { CurrentUser, Requires, has, type AuthUser } from '../../common/auth.js';
import { ZodPipe } from '../../common/zod.pipe.js';
import { forbidden } from '../../common/errors.js';
import { StockService } from './stock.service.js';
import { StockAiService } from './stock-ai.service.js';

/**
 * Gaps, margins and money are for whoever reads the reports (owner, managers, accounts).
 * Kitchen and bar staff manage stock too, so recipes and waste are open to them — the analysis is not.
 */
const canSee = (u: AuthUser) => {
  if (!has(u, 'reports:read')) throw forbidden('Stock analysis is for managers and the owner.');
};
const canRecipes = (u: AuthUser) => {
  if (!has(u, 'reports:read') && !has(u, 'inventory:manage')) throw forbidden();
};

@Controller('v1/admin/stock')
export class StockController {
  constructor(
    private readonly stock: StockService,
    private readonly ai: StockAiService,
  ) {}

  @Get('reconciliation')
  reconcile(@Query(new ZodPipe(zStockPeriodQuery)) q: z.infer<typeof zStockPeriodQuery>, @CurrentUser() user: AuthUser) {
    canSee(user);
    return this.stock.reconcile(q.from, q.to, q.department);
  }

  @Get('items/:id/story')
  story(@Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(zStockPeriodQuery)) q: z.infer<typeof zStockPeriodQuery>, @CurrentUser() user: AuthUser) {
    canSee(user);
    return this.stock.itemStory(id, q.from, q.to);
  }

  @Get('insights')
  insights(@Query('open') open: string | undefined, @CurrentUser() user: AuthUser) {
    canSee(user);
    return this.stock.listInsights({ open: open === '1' });
  }

  @Post('insights/refresh')
  @HttpCode(200)
  async refresh(@Body(new ZodPipe(zStockPeriodQuery)) q: z.infer<typeof zStockPeriodQuery>, @CurrentUser() user: AuthUser) {
    canSee(user);
    return this.stock.refreshInsights(q.from, q.to);
  }

  @Post('insights/:id/acknowledge')
  @HttpCode(200)
  acknowledge(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    canSee(user);
    return this.stock.acknowledge(id, user);
  }

  /** Names only — for the "bought from" pickers (the full supplier book stays with Expenses). */
  @Get('suppliers')
  suppliers(@CurrentUser() user: AuthUser) {
    if (!has(user, 'reports:read') && !has(user, 'inventory:manage') && !has(user, 'requisitions:approve')) throw forbidden();
    return this.stock.supplierNames();
  }

  @Get('menu')
  menu(@CurrentUser() user: AuthUser) {
    canRecipes(user);
    return this.stock.menu();
  }

  @Put('menu/:posItemId/recipe')
  @Requires('inventory:manage')
  setRecipe(@Param('posItemId', ParseUUIDPipe) id: string, @Body(new ZodPipe(zRecipeInput)) body: z.infer<typeof zRecipeInput>, @CurrentUser() user: AuthUser) {
    return this.stock.setRecipe(id, body, user);
  }

  @Post('waste')
  @HttpCode(200)
  @Requires('inventory:manage')
  waste(@Body(new ZodPipe(zRecordWasteInput)) body: z.infer<typeof zRecordWasteInput>, @CurrentUser() user: AuthUser) {
    return this.stock.recordWaste(body, user);
  }

  @Post('requisitions/:id/purchase')
  @HttpCode(200)
  @Requires('requisitions:approve')
  purchase(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(zPurchaseRequisitionInput)) body: z.infer<typeof zPurchaseRequisitionInput>, @CurrentUser() user: AuthUser) {
    return this.stock.purchaseRequisition(id, body, user);
  }

  @Post('requisitions/:id/receive')
  @HttpCode(200)
  receive(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(zReceiveRequisitionInput)) body: z.infer<typeof zReceiveRequisitionInput>, @CurrentUser() user: AuthUser) {
    return this.stock.receiveRequisition(id, body, user);
  }

  @Post('ask')
  @HttpCode(200)
  @Requires('reports:read')
  ask(@Body(new ZodPipe(zStockAskInput)) body: z.infer<typeof zStockAskInput>, @CurrentUser() user: AuthUser) {
    return this.ai.ask(body, user);
  }

  @Post('summary')
  @HttpCode(200)
  @Requires('reports:read')
  summary(@Body(new ZodPipe(zStockSummaryInput)) body: z.infer<typeof zStockSummaryInput>, @CurrentUser() user: AuthUser) {
    return this.ai.summary(body.from, body.to, user);
  }
}
