import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { z } from 'zod';
import { STICKER_DESIGNS, type StickerDesign } from './stickers.js';
import { zRoundAreaInput, zCheckpointInput, zCheckpointPatch, zCheckpointTagInput, zChecklistTemplateInput, zRoomCheckpointsInput, zRoundConfirmInput, zRoundMissInput, zRoundScanInput } from '@reberon/contracts';
import { CurrentUser, Requires, type AuthUser } from '../../common/auth.js';
import { ZodPipe } from '../../common/zod.pipe.js';
import { sendDocument } from '../documents/letterhead.js';
import { RoundsService } from './rounds.service.js';

const ymd = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);

/** Duty Rounds (M23, ADR-095). The API is the wall: scan, confirm and set up are separate rights. */
const idList = (ids: string | undefined) => (ids ?? '').split(',').filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 200);

@Controller('v1/admin/rounds')
export class RoundsController {
  constructor(private readonly rounds: RoundsService) {}

  /* staff */

  @Get('mine')
  @Requires('rounds:scan')
  mine(@CurrentUser() user: AuthUser) {
    return this.rounds.mine(user);
  }

  /** After scanning a sticker (t=token) or opening a duty (id=…): the checklist, the due time, work to confirm. */
  @Get('at')
  @Requires('rounds:scan')
  at(@Query('t') token: string | undefined, @Query('id') id: string | undefined, @CurrentUser() user: AuthUser) {
    return this.rounds.check(user, token || undefined, id && /^[0-9a-f-]{36}$/i.test(id) ? id : undefined);
  }

  @Post('scans')
  @Requires('rounds:scan')
  scan(@Body(new ZodPipe(zRoundScanInput)) body: z.infer<typeof zRoundScanInput>, @CurrentUser() user: AuthUser) {
    return this.rounds.scan(body, user);
  }

  /* managers */

  @Post('confirm')
  @HttpCode(200)
  @Requires('rounds:confirm')
  confirm(@Body(new ZodPipe(zRoundConfirmInput)) body: z.infer<typeof zRoundConfirmInput>, @CurrentUser() user: AuthUser) {
    return this.rounds.confirm(body, user);
  }

  @Get('today')
  @Requires('rounds:confirm')
  today(@Query('date') date: string | undefined, @CurrentUser() user: AuthUser) {
    return this.rounds.today(user, ymd(date));
  }

  /** Performance over a period: people, departments, managers, checkpoints, the checks that fail most. */
  @Get('performance')
  @Requires('rounds:confirm')
  async performance(@Query('from') from: string | undefined, @Query('to') to: string | undefined) {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date());
    await this.rounds.syncAutoDuties();
    return this.rounds.performance(ymd(from) ?? today, ymd(to) ?? today);
  }

  /** Tick duties from stock counts and requisitions now (it also runs every 10 minutes). */
  @Post('sync')
  @HttpCode(200)
  @Requires('rounds:confirm')
  async sync() {
    await this.rounds.syncAutoDuties();
    return { ok: true };
  }

  /** Whether alerts pop up and chime in the app: the owner's rule for Duty Rounds. */
  @Get('alert-prefs')
  @Requires('rounds:confirm')
  alertPrefs() {
    return this.rounds.alertPrefs();
  }

  /** Lookups for the checkpoint editor, so a PIN session needs nothing outside Duty Rounds. */
  @Get('departments')
  @Requires('rounds:confirm')
  departments() {
    return this.rounds.departments();
  }

  @Get('rooms')
  @Requires('rounds:confirm')
  rooms() {
    return this.rounds.roomChoices();
  }

  @Get('waiting')
  @Requires('rounds:confirm')
  waiting(@CurrentUser() user: AuthUser) {
    return this.rounds.waiting(user);
  }

  @Get('scans')
  @Requires('rounds:confirm')
  log(
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Query('checkpointId') checkpointId: string | undefined,
    @Query('userId') userId: string | undefined,
    @Query('status') status: string | undefined,
    @Query('issues') issues: string | undefined,
    @Query('q') q: string | undefined,
  ) {
    const uuid = (v: string | undefined) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : undefined);
    return this.rounds.log({ from: ymd(from), to: ymd(to), checkpointId: uuid(checkpointId), userId: uuid(userId), status: ['SUBMITTED', 'CONFIRMED', 'REJECTED'].includes(status ?? '') ? status : undefined, issues: issues === '1', number: q?.trim() ? q.trim().slice(0, 40) : undefined });
  }

  @Get('scans/:id/receipt')
  @Requires('rounds:confirm')
  receipt(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.rounds.receipt(id, user);
  }

  @Get('scans/:id/photo')
  @Requires('rounds:confirm')
  async photo(@Param('id', ParseUUIDPipe) id: string, @Query('which') which: string | undefined, @CurrentUser() user: AuthUser, @Res() res: Response) {
    const body = await this.rounds.photo(id, which === 'confirm' ? 'confirm' : 'scan', user);
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(body);
  }

  @Post('missed')
  @HttpCode(200)
  @Requires('rounds:confirm')
  missed(@Body(new ZodPipe(zRoundMissInput)) body: z.infer<typeof zRoundMissInput>, @CurrentUser() user: AuthUser) {
    return this.rounds.missNote(body, user);
  }

  /* set up */

  @Get('checkpoints')
  @Requires('rounds:confirm')
  list(@CurrentUser() user: AuthUser) {
    return this.rounds.list(user);
  }

  @Post('checkpoints')
  @Requires('rounds:manage')
  create(@Body(new ZodPipe(zCheckpointInput)) body: z.infer<typeof zCheckpointInput>, @CurrentUser() user: AuthUser) {
    return this.rounds.create(body, user);
  }

  /** One checkpoint per guest room, same checklist and schedule. */
  @Post('checkpoints/rooms')
  @HttpCode(200)
  @Requires('rounds:manage')
  forRooms(@Body(new ZodPipe(zRoomCheckpointsInput)) body: z.infer<typeof zRoomCheckpointsInput>, @CurrentUser() user: AuthUser) {
    return this.rounds.createForRooms(body, user);
  }

  @Patch('checkpoints/:id')
  @Requires('rounds:manage')
  update(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(zCheckpointPatch)) body: z.infer<typeof zCheckpointPatch>, @CurrentUser() user: AuthUser) {
    return this.rounds.update(id, body, user);
  }

  @Delete('checkpoints/:id')
  @Requires('rounds:manage')
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.rounds.remove(id, user);
  }

  @Post('checkpoints/:id/reissue')
  @HttpCode(200)
  @Requires('rounds:manage')
  reissue(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.rounds.reissue(id, user);
  }

  @Post('checkpoints/:id/tag')
  @HttpCode(200)
  @Requires('rounds:manage')
  tag(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(zCheckpointTagInput)) body: z.infer<typeof zCheckpointTagInput>, @CurrentUser() user: AuthUser) {
    return this.rounds.setTag(id, body.serial, user);
  }

  /**
   * ids=a,b,c · design=SHEET (A4, six stickers) | PAGE (one A4 poster each) | PLAQUE (size=A6|A5|A4, paper=A4|EXACT)
   * | THERMAL (width=58|80) | ENGRAVE · color=0 for black only. layout=PAGE (old links) means design=PAGE.
   */
  @Get('stickers')
  @Requires('rounds:manage')
  async stickers(@Query() q: Record<string, string | undefined>, @Res() res: Response) {
    const design = (STICKER_DESIGNS as readonly string[]).includes(q.design ?? '') ? (q.design as StickerDesign) : q.layout === 'PAGE' ? 'PAGE' : 'SHEET';
    sendDocument(
      res,
      await this.rounds.stickers(idList(q.ids), {
        design,
        size: q.size === 'A6' || q.size === 'A4' ? q.size : 'A5',
        paper: q.paper === 'EXACT' ? 'EXACT' : 'A4',
        width: q.width === '80' ? '80' : '58',
        color: q.color !== '0',
        autoprint: q.autoprint === '1',
      }),
    );
  }

  @Get('stickers.svg')
  @Requires('rounds:manage')
  async stickersSvg(@Query('ids') ids: string | undefined, @Res() res: Response) {
    const svg = await this.rounds.stickersSvg(idList(ids));
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="duty-round-plates-${new Date().toISOString().slice(0, 10)}.svg"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(svg);
  }

  @Get('areas')
  @Requires('rounds:confirm')
  areas() {
    return this.rounds.areas();
  }

  @Post('areas')
  @Requires('rounds:manage')
  addArea(@Body(new ZodPipe(zRoundAreaInput)) body: z.infer<typeof zRoundAreaInput>, @CurrentUser() user: AuthUser) {
    return this.rounds.saveArea(null, body, user);
  }

  @Patch('areas/:id')
  @Requires('rounds:manage')
  editArea(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(zRoundAreaInput)) body: z.infer<typeof zRoundAreaInput>, @CurrentUser() user: AuthUser) {
    return this.rounds.saveArea(id, body, user);
  }

  @Delete('areas/:id')
  @Requires('rounds:manage')
  removeArea(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.rounds.removeArea(id, user);
  }

  @Get('templates')
  @Requires('rounds:confirm')
  templates() {
    return this.rounds.templates();
  }

  @Post('templates')
  @Requires('rounds:manage')
  addTemplate(@Body(new ZodPipe(zChecklistTemplateInput)) body: z.infer<typeof zChecklistTemplateInput>, @CurrentUser() user: AuthUser) {
    return this.rounds.saveTemplate(null, body, user);
  }

  @Patch('templates/:id')
  @Requires('rounds:manage')
  editTemplate(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(zChecklistTemplateInput)) body: z.infer<typeof zChecklistTemplateInput>, @CurrentUser() user: AuthUser) {
    return this.rounds.saveTemplate(id, body, user);
  }

  @Delete('templates/:id')
  @Requires('rounds:manage')
  removeTemplate(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.rounds.removeTemplate(id, user);
  }
}
