import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { zDrawerOpenInput, zPosTicketStatusInput, zPosTicketsClearInput } from '@reberon/contracts';
import {
  zAppendPosOrderItemsInput,
  zAdjustStockCountInput,
  zCheckInHealthClubInput,
  zCheckOutHealthClubInput,
  zConvertQuotationToInvoiceInput,
  zCreateAnnouncementInput,
  zCreateCategoryInput,
  zCreateUnitInput,
  zUpdateUnitInput,
  zCreateLocationInput,
  zUpdateLocationInput,
  zCreateDepartmentInput,
  zCreateExpenseCategoryInput,
  zCreateExpenseInput,
  zCreateInventoryItemInput,
  zCreateMembershipInput,
  zRenewMembershipInput,
  zChargeOpenBillsInput,
  zHealthClubPackageInput,
  zUpdateHealthClubPackageInput,
  zUpdateMembershipInput,
  zCreatePosCategoryInput,
  zCreatePosItemInput,
  zCreatePosOrderInput,
  zCreateQuotationInput,
  zCreateRequisitionInput,
  zCreateSupplierInput,
  zHandoverPosShiftInput,
  zRecordStockMovementInput,
  zReceiveStockInput,
  zStockCountBatchInput,
  zReviewRequisitionInput,
  zSettlePosOrderInput,
  zTogglePosItemInput,
  zUpdateCategoryInput,
  zUpdateDepartmentInput,
  zUpdateExpenseCategoryInput,
  zUpdateExpenseInput,
  zUpdateInventoryItemInput,
  zUpdatePosOrderInput,
  zUpdatePosOrderStatusInput,
  zUpdateQuotationStatusInput,
  zUpdateSupplierInput,
  zPosTableInput,
  zPosTablePatch,
} from '@reberon/contracts';
import { CurrentUser, Requires, has, type AuthUser } from '../../common/auth.js';
import { forbidden } from '../../common/errors.js';
import { ZodPipe } from '../../common/zod.pipe.js';
import { env } from '../../config.js';
import { DocumentsService } from '../documents/documents.service.js';
import type { Paper } from '../documents/render.js';
import { sendDocument } from '../documents/letterhead.js';
import { OperationsService } from './operations.service.js';

const zReorderTables = z.object({ ids: z.array(z.string().uuid()).min(1).max(500) });

const uuidOrUndefined = (v: string | undefined) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : undefined);

@Controller('v1/admin')
export class OperationsController {
  constructor(
    private readonly ops: OperationsService,
    private readonly docs: DocumentsService,
  ) {}

  /* ───── POS (Kitchen, Bar, Health Club, Conference) ───── */

  @Get('pos/outlets')
  @Requires('pos:operate')
  outlets() {
    return this.ops.outlets();
  }

  /** Room guests who can be billed — for the tills, the health club and the desk. */
  @Get('pos/in-house-guests')
  inHouseGuests(@CurrentUser() user: AuthUser) {
    if (!has(user, 'pos:operate') && !has(user, 'healthclub:operate') && !has(user, 'desk:operate')) throw forbidden();
    return this.ops.inHouseGuests();
  }

  /** Bills still open on a stay (linked, or named after its rooms) — for the desk at check-out and the till. */
  @Get('pos/stays/:reservationId/open-bills')
  stayOpenBills(@Param('reservationId', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    if (!has(user, 'desk:operate') && !has(user, 'pos:operate')) throw forbidden();
    return this.ops.stayOpenBills(id);
  }

  /** Put a stay's open bills on its room bill (each settled to the room, ADR-093). */
  @Post('pos/stays/:reservationId/charge-open-bills')
  @HttpCode(200)
  chargeOpenBills(
    @Param('reservationId', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(zChargeOpenBillsInput)) body: z.infer<typeof zChargeOpenBillsInput>,
    @CurrentUser() user: AuthUser,
  ) {
    if (!has(user, 'desk:operate') && !has(user, 'pos:operate')) throw forbidden();
    return this.ops.chargeOpenBills(id, body.orderIds, user);
  }

  @Get('pos/stock-items')
  @Requires('pos:operate')
  posStockItems() {
    return this.ops.posStockItems();
  }

  @Get('pos/orders')
  @Requires('pos:operate')
  orders(@Query('outletId') outletId?: string, @Query('status') status?: string, @Query('day') day?: string) {
    return this.ops.orders({ outletId, status, day });
  }

  @Post('pos/orders')
  @Requires('pos:operate')
  createOrder(
    @Body(new ZodPipe(zCreatePosOrderInput)) body: z.infer<typeof zCreatePosOrderInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.createOrder(body, user);
  }

  @Post('pos/orders/:id/items')
  @HttpCode(200)
  @Requires('pos:operate')
  appendOrderItems(
    @Param('id') id: string,
    @Body(new ZodPipe(zAppendPosOrderItemsInput)) body: z.infer<typeof zAppendPosOrderItemsInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.appendOrderItems(id, body, user);
  }

  @Post('pos/orders/:id/settle')
  @HttpCode(200)
  @Requires('pos:operate')
  settleOrder(
    @Param('id') id: string,
    @Body(new ZodPipe(zSettlePosOrderInput)) body: z.infer<typeof zSettlePosOrderInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.settleOrder(id, body, user);
  }

  @Get('pos/orders/:id/print')
  @Requires('pos:operate')
  async printPosOrder(
    @Param('id') id: string,
    @Query('kind') kind: string | undefined,
    @Query('autoprint') autoprint: string | undefined,
    @Query('ticket') ticket: string | undefined,
    @Res() res: Response,
  ) {
    const k = kind?.toUpperCase() === 'BILL' ? 'BILL' : 'KOT';
    const out = await this.ops.renderPosOrderPrintHtml(id, k, autoprint === '1', uuidOrUndefined(ticket));
    sendDocument(res, out);
  }

  /** The ticket or bill for The House Desktop's receipt printers. `last`: only the last N items (added to an open order). */
  @Get('pos/orders/:id/slip')
  @Requires('pos:operate')
  posSlip(@Param('id', ParseUUIDPipe) id: string, @Query('kind') kind: string | undefined, @Query('last') last: string | undefined, @Query('ticket') ticket: string | undefined) {
    const n = last ? Math.min(500, Math.max(0, Number.parseInt(last, 10) || 0)) : undefined;
    return this.ops.posOrderSlip(id, kind?.toUpperCase() === 'BILL' ? 'BILL' : 'KOT', n, uuidOrUndefined(ticket));
  }

  /** One kitchen ticket (KOT) moves on — Start, Ready, Served — recording who did it. */
  @Post('pos/tickets/:id/status')
  @HttpCode(200)
  @Requires('pos:operate')
  ticketStatus(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(zPosTicketStatusInput)) body: z.infer<typeof zPosTicketStatusInput>, @CurrentUser() user: AuthUser) {
    return this.ops.updateTicketStatus(id, body.status, user);
  }

  /** Clear many old kitchen tickets off the board at once (marked served). Managers only. */
  @Post('pos/tickets/clear')
  @HttpCode(200)
  @Requires('pos:manage')
  clearTickets(@Body(new ZodPipe(zPosTicketsClearInput)) body: z.infer<typeof zPosTicketsClearInput>, @CurrentUser() user: AuthUser) {
    return this.ops.clearTickets(body.ids, user);
  }

  /** Every opening of a desktop till's cash drawer is recorded here (queued while offline). */
  @Post('pos/drawer')
  @HttpCode(200)
  @Requires('pos:operate')
  drawer(@Body(new ZodPipe(zDrawerOpenInput)) body: z.infer<typeof zDrawerOpenInput>, @CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.ops.recordDrawerOpen(body, user, req);
  }

  @Patch('pos/orders/:id')
  @Requires('pos:operate')
  updateOrder(
    @Param('id') id: string,
    @Body(new ZodPipe(zUpdatePosOrderInput)) body: z.infer<typeof zUpdatePosOrderInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.updateOrder(id, body, user);
  }

  @Post('pos/orders/handover-shift')
  @HttpCode(200)
  @Requires('pos:operate')
  handoverShift(
    @Body(new ZodPipe(zHandoverPosShiftInput)) body: z.infer<typeof zHandoverPosShiftInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.handoverShift(body, user);
  }

  @Patch('pos/orders/:id/status')
  @Requires('pos:operate')
  updateOrderStatus(
    @Param('id') id: string,
    @Body(new ZodPipe(zUpdatePosOrderStatusInput)) body: z.infer<typeof zUpdatePosOrderStatusInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.updateOrderStatus(id, body.status, user);
  }

  @Post('pos/categories')
  @Requires('pos:operate')
  createCategory(
    @Body(new ZodPipe(zCreatePosCategoryInput)) body: z.infer<typeof zCreatePosCategoryInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.createCategory(body, user);
  }

  @Delete('pos/categories/:id')
  @Requires('pos:operate')
  deletePosCategory(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.ops.deletePosCategory(id, user);
  }

  @Post('pos/items')
  @Requires('pos:operate')
  createItem(
    @Body(new ZodPipe(zCreatePosItemInput)) body: z.infer<typeof zCreatePosItemInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.createItem(body, user);
  }

  @Patch('pos/items/:id')
  @Requires('pos:operate')
  toggleItem(
    @Param('id') id: string,
    @Body(new ZodPipe(zTogglePosItemInput)) body: z.infer<typeof zTogglePosItemInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.toggleItem(id, body, user);
  }

  /** Items removed from the menu but kept for the past bills that name them. */
  @Get('pos/items/removed')
  @Requires('pos:manage')
  removedItems() {
    return this.ops.removedItems();
  }

  @Post('pos/items/:id/restore')
  @HttpCode(200)
  @Requires('pos:manage')
  restoreItem(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.ops.restoreItem(id, user);
  }

  @Delete('pos/items/:id')
  @Requires('pos:operate')
  deleteItem(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.ops.deleteItem(id, user);
  }

  @Get('pos/tables')
  @Requires('pos:operate')
  tables(@Query('all') all?: string) {
    return this.ops.tables(all === '1');
  }

  @Post('pos/tables')
  @Requires('pos:operate')
  createTable(
    @Body(new ZodPipe(zPosTableInput)) body: z.infer<typeof zPosTableInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.createTable(body, user);
  }

  @Post('pos/tables/reorder')
  @HttpCode(200)
  @Requires('pos:operate')
  reorderTables(
    @Body(new ZodPipe(zReorderTables)) body: z.infer<typeof zReorderTables>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.reorderTables(body.ids, user);
  }

  @Patch('pos/tables/:id')
  @Requires('pos:operate')
  updateTable(
    @Param('id') id: string,
    @Body(new ZodPipe(zPosTablePatch)) body: z.infer<typeof zPosTablePatch>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.updateTable(id, body, user);
  }

  @Delete('pos/tables/:id')
  @Requires('pos:operate')
  deleteTable(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.ops.deleteTable(id, user);
  }

  @Get('pos/staff')
  @Requires('pos:operate')
  posStaff() {
    return this.ops.posStaff();
  }

  /* ───── Health Club & Spa (Gym, Steam, Sauna) ───── */

  @Get('healthclub')
  @Requires('healthclub:operate')
  healthClub() {
    return this.ops.healthClubDashboard();
  }

  @Post('healthclub/memberships')
  @Requires('healthclub:operate')
  createMembership(
    @Body(new ZodPipe(zCreateMembershipInput)) body: z.infer<typeof zCreateMembershipInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.createMembership(body, user);
  }

  @Patch('healthclub/memberships/:id')
  @Requires('healthclub:operate')
  updateMembership(
    @Param('id') id: string,
    @Body(new ZodPipe(zUpdateMembershipInput)) body: z.infer<typeof zUpdateMembershipInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.updateMembership(id, body, user);
  }

  /** Renew: same member number, a new paid period with its own receipt. */
  @Post('healthclub/memberships/:id/renew')
  @Requires('healthclub:operate')
  renewMembership(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(zRenewMembershipInput)) body: z.infer<typeof zRenewMembershipInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.renewMembership(id, body, user);
  }

  /** The door check: a scanned or typed member number (or phone) → may they come in? */
  @Get('healthclub/check')
  @Requires('healthclub:operate')
  checkMember(@Query('q') q: string | undefined) {
    return this.ops.checkMember(q ?? '');
  }

  @Get('healthclub/memberships/:id/check')
  @Requires('healthclub:operate')
  memberCheckById(@Param('id', ParseUUIDPipe) id: string) {
    return this.ops.memberCheckById(id);
  }

  /** The member card to print (80 mm receipt printer or A4). */
  @Get('healthclub/memberships/:id/card')
  @Requires('healthclub:operate')
  async memberCard(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('paper') paper: string | undefined,
    @Query('autoprint') autoprint: string | undefined,
    @Res() res: Response,
  ) {
    const out = await this.ops.renderMemberCardHtml(id, paper?.toUpperCase() === 'A4' ? 'A4' : '80MM', autoprint === '1');
    sendDocument(res, out);
  }

  @Delete('healthclub/memberships/:id')
  @Requires('healthclub:operate')
  deleteMembership(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.ops.deleteMembership(id, user);
  }

  @Delete('healthclub/access/:id')
  @Requires('healthclub:operate')
  deleteAccessLog(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.ops.deleteAccessLog(id, user);
  }

  /** The package catalogue is the Health Club outlet's POS menu — editing it needs the same right as editing the menu. */
  @Post('healthclub/packages')
  @Requires('pos:manage')
  createClubPackage(
    @Body(new ZodPipe(zHealthClubPackageInput)) body: z.infer<typeof zHealthClubPackageInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.createClubPackage(body, user);
  }

  @Patch('healthclub/packages/:id')
  @Requires('pos:manage')
  updateClubPackage(
    @Param('id') id: string,
    @Body(new ZodPipe(zUpdateHealthClubPackageInput)) body: z.infer<typeof zUpdateHealthClubPackageInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.updateClubPackage(id, body, user);
  }

  @Delete('healthclub/packages/:id')
  @Requires('pos:manage')
  deleteClubPackage(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.ops.deleteClubPackage(id, user);
  }

  @Post('healthclub/checkin')
  @Requires('healthclub:operate')
  checkInHealthClub(
    @Body(new ZodPipe(zCheckInHealthClubInput)) body: z.infer<typeof zCheckInHealthClubInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.checkInHealthClub(body, user);
  }

  @Patch('healthclub/access/:id/checkout')
  @Requires('healthclub:operate')
  checkOutHealthClub(
    @Param('id') id: string,
    @Body(new ZodPipe(zCheckOutHealthClubInput)) body: z.infer<typeof zCheckOutHealthClubInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.checkOutHealthClub(id, body.gymTowelsReturned, user);
  }

  /* ───── Quotations & Events (Quotation ➔ Invoice ➔ Payment ➔ Receipt) ───── */

  @Get('quotations')
  @Requires('quotations:manage')
  quotations() {
    return this.ops.quotations();
  }

  @Post('quotations')
  @Requires('quotations:manage')
  createQuotation(
    @Body(new ZodPipe(zCreateQuotationInput)) body: z.infer<typeof zCreateQuotationInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.createQuotation(body, user);
  }

  @Patch('quotations/:id')
  @Requires('quotations:manage')
  updateQuotation(
    @Param('id') id: string,
    @Body(new ZodPipe(zCreateQuotationInput)) body: z.infer<typeof zCreateQuotationInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.updateQuotation(id, body, user);
  }

  @Delete('quotations/:id')
  @Requires('quotations:manage')
  deleteQuotation(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.ops.deleteQuotation(id, user);
  }

  @Patch('quotations/:id/status')
  @Requires('quotations:manage')
  updateQuotationStatus(
    @Param('id') id: string,
    @Body(new ZodPipe(zUpdateQuotationStatusInput)) body: z.infer<typeof zUpdateQuotationStatusInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.updateQuotationStatus(id, body.status, user);
  }

  @Post('quotations/:id/convert')
  @HttpCode(200)
  @Requires('quotations:manage')
  convertQuotation(
    @Param('id') id: string,
    @Body(new ZodPipe(zConvertQuotationToInvoiceInput)) body: z.infer<typeof zConvertQuotationToInvoiceInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.convertQuotationToInvoice(id, body, user);
  }

  @Get('quotations/:id/print')
  @Requires('quotations:manage')
  async printQuotation(
    @Param('id') id: string,
    @Query('paper') paper: string | undefined,
    @Query('autoprint') autoprint: string | undefined,
    @Res() res: Response,
  ) {
    const p: Paper = paper?.toUpperCase() === '80MM' ? '80MM' : 'A4';
    const out = await this.docs.renderQuotationHtml(id, p, autoprint === '1');
    sendDocument(res, out);
  }

  /* ───── Inventory, Segregated Linen & Fixed Assets ───── */

  @Get('operations/inventory')
  @Requires('rooms:status')
  operationsInventory(@Query('category') category?: string) {
    return this.ops.listInventoryByCategory(category);
  }

  @Get('inventory')
  @Requires('inventory:manage')
  inventory() {
    return this.ops.inventoryDashboard();
  }

  @Post('inventory/items')
  @Requires('inventory:manage')
  createInventoryItem(
    @Body(new ZodPipe(zCreateInventoryItemInput)) body: z.infer<typeof zCreateInventoryItemInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.createInventoryItem(body, user);
  }

  @Patch('inventory/items/:id')
  @Requires('inventory:manage')
  updateInventoryItem(
    @Param('id') id: string,
    @Body(new ZodPipe(zUpdateInventoryItemInput)) body: z.infer<typeof zUpdateInventoryItemInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.updateInventoryItem(id, body, user);
  }

  @Delete('inventory/items/:id')
  @Requires('inventory:manage')
  deleteInventoryItem(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.ops.deleteInventoryItem(id, user);
  }

  @Post('inventory/items/:id/adjust')
  @Requires('inventory:manage')
  adjustStockCount(
    @Param('id') id: string,
    @Body(new ZodPipe(zAdjustStockCountInput)) body: z.infer<typeof zAdjustStockCountInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.adjustStockCount(id, body, user);
  }

  @Get('inventory/items/:id/movements')
  @Requires('inventory:manage')
  getItemMovements(@Param('id') id: string) {
    return this.ops.getItemMovements(id);
  }

  @Post('inventory/movements')
  @Requires('inventory:manage')
  recordMovement(
    @Body(new ZodPipe(zRecordStockMovementInput)) body: z.infer<typeof zRecordStockMovementInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.recordStockMovement(body, user);
  }

  @Post('inventory/receive')
  @Requires('inventory:manage')
  receiveStock(
    @Body(new ZodPipe(zReceiveStockInput)) body: z.infer<typeof zReceiveStockInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.receiveStock(body, user);
  }

  @Post('inventory/count')
  @Requires('inventory:manage')
  countStock(
    @Body(new ZodPipe(zStockCountBatchInput)) body: z.infer<typeof zStockCountBatchInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.countStockBatch(body, user);
  }

  /* ───── Inventory Categories ───── */

  @Get('inventory/categories')
  @Requires('inventory:manage')
  listItemCategories() {
    return this.ops.listItemCategories();
  }

  @Post('inventory/categories')
  @Requires('inventory:manage')
  createItemCategory(
    @Body(new ZodPipe(zCreateCategoryInput)) body: z.infer<typeof zCreateCategoryInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.createItemCategory(body, user);
  }

  @Patch('inventory/categories/:id')
  @Requires('inventory:manage')
  updateItemCategory(
    @Param('id') id: string,
    @Body(new ZodPipe(zUpdateCategoryInput)) body: z.infer<typeof zUpdateCategoryInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.updateItemCategory(id, body, user);
  }

  @Delete('inventory/categories/:id')
  @Requires('inventory:manage')
  deleteItemCategory(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.ops.deleteItemCategory(id, user);
  }

  /* ───── Units & store locations (ADR-080) ───── */

  @Get('inventory/units')
  @Requires('inventory:manage')
  listUnits() {
    return this.ops.listUnits();
  }

  @Post('inventory/units')
  @Requires('inventory:manage')
  createUnit(@Body(new ZodPipe(zCreateUnitInput)) body: z.infer<typeof zCreateUnitInput>, @CurrentUser() user: AuthUser) {
    return this.ops.createUnit(body, user);
  }

  @Patch('inventory/units/:id')
  @Requires('inventory:manage')
  updateUnit(@Param('id') id: string, @Body(new ZodPipe(zUpdateUnitInput)) body: z.infer<typeof zUpdateUnitInput>, @CurrentUser() user: AuthUser) {
    return this.ops.updateUnit(id, body, user);
  }

  @Delete('inventory/units/:id')
  @Requires('inventory:manage')
  deleteUnit(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.ops.deleteUnit(id, user);
  }

  @Get('inventory/locations')
  @Requires('inventory:manage')
  listLocations() {
    return this.ops.listLocations();
  }

  @Post('inventory/locations')
  @Requires('inventory:manage')
  createLocation(@Body(new ZodPipe(zCreateLocationInput)) body: z.infer<typeof zCreateLocationInput>, @CurrentUser() user: AuthUser) {
    return this.ops.createLocation(body, user);
  }

  @Patch('inventory/locations/:id')
  @Requires('inventory:manage')
  updateLocation(@Param('id') id: string, @Body(new ZodPipe(zUpdateLocationInput)) body: z.infer<typeof zUpdateLocationInput>, @CurrentUser() user: AuthUser) {
    return this.ops.updateLocation(id, body, user);
  }

  @Delete('inventory/locations/:id')
  @Requires('inventory:manage')
  deleteLocation(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.ops.deleteLocation(id, user);
  }

  /* ───── Hotel Departments & Cost Centers ───── */

  @Get('departments')
  @Requires('dashboard:view')
  listDepartments() {
    return this.ops.listDepartments();
  }

  @Post('departments')
  @Requires('hr:manage')
  createDepartment(
    @Body(new ZodPipe(zCreateDepartmentInput)) body: z.infer<typeof zCreateDepartmentInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.createDepartment(body, user);
  }

  @Patch('departments/:id')
  @Requires('hr:manage')
  updateDepartment(
    @Param('id') id: string,
    @Body(new ZodPipe(zUpdateDepartmentInput)) body: z.infer<typeof zUpdateDepartmentInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.updateDepartment(id, body, user);
  }

  @Delete('departments/:id')
  @Requires('hr:manage')
  deleteDepartment(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.ops.deleteDepartment(id, user);
  }

  /* ───── Requisitions, Internal Comms & Devices ───── */

  @Get('requisitions')
  @Requires('requisitions:request')
  requisitions(@Query() q: Record<string, string>, @CurrentUser() user: AuthUser) {
    return this.ops.requisitions(q, user);
  }

  @Get('requisitions/:id')
  @Requires('requisitions:request')
  getRequisition(@Param('id') id: string) {
    return this.ops.getRequisition(id);
  }

  @Get('requisitions/:id/print')
  @Requires('requisitions:request')
  async printRequisition(
    @Param('id') id: string,
    @Query('paper') paper: string | undefined,
    @Query('autoprint') autoprint: string | undefined,
    @Res() res: Response,
  ) {
    const p = paper === '80MM' ? '80MM' : 'A4';
    const out = await this.ops.renderRequisitionPrintHtml(id, p, autoprint === '1');
    sendDocument(res, out);
  }

  @Post('requisitions')
  @Requires('requisitions:request')
  createRequisition(
    @Body(new ZodPipe(zCreateRequisitionInput)) body: z.infer<typeof zCreateRequisitionInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.createRequisition(body, user);
  }

  @Post('requisitions/:id/review')
  @HttpCode(200)
  @Requires('requisitions:request')
  reviewRequisition(
    @Param('id') id: string,
    @Body(new ZodPipe(zReviewRequisitionInput)) body: z.infer<typeof zReviewRequisitionInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.reviewRequisition(id, body, user);
  }

  @Delete('requisitions/:id')
  @Requires('requisitions:request')
  deleteRequisition(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.ops.deleteRequisition(id, user);
  }

  @Get('announcements')
  @Requires('dashboard:view')
  announcements() {
    return this.ops.announcements();
  }

  @Post('announcements')
  @Requires('dashboard:view')
  createAnnouncement(
    @Body(new ZodPipe(zCreateAnnouncementInput)) body: z.infer<typeof zCreateAnnouncementInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.createAnnouncement(body, user);
  }

  @Delete('announcements/:id')
  @Requires('dashboard:view')
  deleteAnnouncement(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.ops.deleteAnnouncement(id, user);
  }

  @Post('announcements/:id/pin')
  @Requires('dashboard:view')
  pinAnnouncement(@Param('id') id: string, @Body() body: { pinned?: boolean }, @CurrentUser() user: AuthUser) {
    return this.ops.pinAnnouncement(id, body?.pinned !== false, user);
  }

  @Get('devices')
  @Requires('dashboard:view')
  devices() {
    return this.ops.devices();
  }

  /* ───── Expenses, Categories & Suppliers ───── */

  private assertCanReadExpenses(user: AuthUser) {
    const perms = user.perms ?? [];
    if (!perms.includes('reports:read') && !perms.includes('expenses:manage')) {
      throw forbidden('You do not have access to hotel expenses.');
    }
  }

  @Get('expenses/categories')
  @Requires('dashboard:view')
  listExpenseCategories(@CurrentUser() user: AuthUser) {
    this.assertCanReadExpenses(user);
    return this.ops.listExpenseCategories();
  }

  @Post('expenses/categories')
  @Requires('expenses:manage')
  createExpenseCategory(
    @Body(new ZodPipe(zCreateExpenseCategoryInput)) body: z.infer<typeof zCreateExpenseCategoryInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.createExpenseCategory(body, user);
  }

  @Patch('expenses/categories/:id')
  @Requires('expenses:manage')
  updateExpenseCategory(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(zUpdateExpenseCategoryInput)) body: z.infer<typeof zUpdateExpenseCategoryInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.updateExpenseCategory(id, body, user);
  }

  @Delete('expenses/categories/:id')
  @Requires('expenses:manage')
  deleteExpenseCategory(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.ops.deleteExpenseCategory(id, user);
  }

  @Get('expenses/suppliers')
  @Requires('dashboard:view')
  listSuppliers(@CurrentUser() user: AuthUser) {
    this.assertCanReadExpenses(user);
    return this.ops.listSuppliers();
  }

  @Post('expenses/suppliers')
  @Requires('expenses:manage')
  createSupplier(
    @Body(new ZodPipe(zCreateSupplierInput)) body: z.infer<typeof zCreateSupplierInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.createSupplier(body, user);
  }

  @Patch('expenses/suppliers/:id')
  @Requires('expenses:manage')
  updateSupplier(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(zUpdateSupplierInput)) body: z.infer<typeof zUpdateSupplierInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.updateSupplier(id, body, user);
  }

  @Delete('expenses/suppliers/:id')
  @Requires('expenses:manage')
  deleteSupplier(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.ops.deleteSupplier(id, user);
  }

  @Get('expenses')
  @Requires('dashboard:view')
  expenses(
    @CurrentUser() user: AuthUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('department') department?: string,
    @Query('category') category?: string,
    @Query('supplierId') supplierId?: string,
    @Query('paymentStatus') paymentStatus?: string,
  ) {
    this.assertCanReadExpenses(user);
    return this.ops.expenses({ from, to, department, category, supplierId, paymentStatus });
  }

  @Post('expenses')
  @Requires('expenses:manage')
  createExpense(
    @Body(new ZodPipe(zCreateExpenseInput)) body: z.infer<typeof zCreateExpenseInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.createExpense(body, user);
  }

  @Patch('expenses/:id')
  @Requires('expenses:manage')
  updateExpense(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(zUpdateExpenseInput)) body: z.infer<typeof zUpdateExpenseInput>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.ops.updateExpense(id, body, user);
  }

  @Delete('expenses/:id')
  @Requires('expenses:manage')
  deleteExpense(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.ops.deleteExpense(id, user);
  }
}
