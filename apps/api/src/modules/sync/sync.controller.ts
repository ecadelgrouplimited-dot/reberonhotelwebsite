import { Body, Controller, Get, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { env } from '../../config.js';
import { PrismaService } from '../../common/prisma.service.js';
import { badRequest } from '../../common/errors.js';

const MAX = 500;
const MAX_BATCH = 50;

interface OutboxBatchItem {
  id: string;
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  body?: unknown;
  queuedAt?: string;
  overwrite?: boolean;
}

/**
 * Offline sync endpoints for The House (desktop & PWA):
 * - `GET /v1/admin/sync/changes?since=&area=`: returns changed entity keys since a cursor (with
 *   `deleted: true` tombstones from delete/remove actions), never exposing entity payloads.
 * - `POST /v1/admin/sync/outbox`: replays a batch of queued offline writes in order through the
 *   standard guarded routes (preserving per-route permissions, validation, conflict checks and
 *   idempotency keys).
 */
@Controller('v1/admin/sync')
export class SyncController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('changes')
  async changes(@Query('since') since: string | undefined, @Query('area') area: string | undefined) {
    const now = new Date();
    const from = since ? new Date(since) : new Date(now.getTime() - 60_000);
    if (Number.isNaN(from.getTime())) throw badRequest('since must be a date-time');
    const types = area
      ? area
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;
    const rows = await this.prisma.auditLog.findMany({
      where: {
        createdAt: { gt: from, lte: now },
        entityId: { not: null },
        ...(types?.length ? { entityType: { in: types } } : {}),
      },
      orderBy: { createdAt: 'asc' },
      take: MAX + 1,
      select: { entityType: true, entityId: true, action: true, createdAt: true },
    });
    const more = rows.length > MAX;
    const seen = new Map<string, { type: string; id: string; at: string; deleted: boolean }>();
    for (const r of rows.slice(0, MAX)) {
      const deleted = r.action.endsWith('.delete') || r.action.endsWith('.remove');
      seen.set(`${r.entityType}:${r.entityId}`, {
        type: r.entityType,
        id: r.entityId!,
        at: r.createdAt.toISOString(),
        deleted,
      });
    }
    const changes = [...seen.values()];
    // With more than MAX, the cursor stops at the last one returned, so nothing is skipped.
    return { now: more ? rows[MAX - 1]!.createdAt.toISOString() : now.toISOString(), changes, more };
  }

  @Post('outbox')
  async pushOutbox(@Req() req: Request, @Body() payload: { items?: OutboxBatchItem[] }) {
    const items = payload?.items;
    if (!Array.isArray(items) || items.length > MAX_BATCH) {
      throw badRequest(`items must be an array of up to ${MAX_BATCH} queued writes`);
    }
    const auth = req.header('authorization');
    const cookie = req.header('cookie');
    const client = req.header('x-reberon-client') ?? 'desktop';
    const device = req.header('x-reberon-device');
    const deviceId = req.header('x-reberon-device-id');
    const results: { id: string; status: number; body: unknown }[] = [];

    for (const it of items) {
      if (
        !it ||
        typeof it.id !== 'string' ||
        !it.id ||
        !['POST', 'PATCH', 'PUT', 'DELETE'].includes(it.method) ||
        typeof it.path !== 'string' ||
        !it.path.startsWith('/') ||
        it.path.startsWith('//') ||
        it.path.includes('..') ||
        it.path.startsWith('/auth/') ||
        it.path.startsWith('/sync/outbox')
      ) {
        results.push({ id: String(it?.id ?? ''), status: 400, body: { code: 'BAD_OUTBOX_ITEM', detail: 'Invalid outbox item.' } });
        continue;
      }
      const headers: Record<string, string> = {
        'x-reberon-client': client,
        'idempotency-key': it.id,
      };
      if (auth) headers['authorization'] = auth;
      if (cookie) headers['cookie'] = cookie;
      if (device) headers['x-reberon-device'] = device;
      if (deviceId) headers['x-reberon-device-id'] = deviceId;
      if (it.queuedAt) headers['x-offline-queued-at'] = it.queuedAt;
      if (it.overwrite) headers['x-offline-overwrite'] = '1';
      let rawBody: string | undefined;
      if (it.body !== undefined) {
        headers['content-type'] = 'application/json';
        rawBody = JSON.stringify(it.body);
      }
      const res = await fetch(`http://127.0.0.1:${env.PORT}/v1/admin${it.path}`, {
        method: it.method,
        headers,
        body: rawBody,
      });
      const parsed = await res.json().catch(() => null);
      results.push({ id: it.id, status: res.status, body: parsed });
      if (res.status === 401 || res.status >= 500) break;
    }

    return { results };
  }
}
