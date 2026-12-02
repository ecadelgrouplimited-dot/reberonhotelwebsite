import { Injectable, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common';
import type { Request } from 'express';
import { from, switchMap, type Observable } from 'rxjs';
import { PrismaService } from './prisma.service.js';
import { conflict } from './errors.js';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const stamp = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Kampala', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d);

/**
 * "Edited elsewhere": a change made offline (the House's outbox replays it with
 * `x-offline-queued-at`) must not silently overwrite what a colleague changed on the same
 * record meanwhile. For an edit or delete (PATCH/PUT/DELETE) of a record, if the audit log —
 * which records every admin change — shows another person changed it after the offline change
 * was made, the replay is refused with 409 EDITED_ELSEWHERE and kept on the device for the
 * person to decide: "Retry" sends it again with `x-offline-overwrite: 1` (apply mine anyway),
 * or discard it. Changes made live are never affected.
 */
@Injectable()
export class OfflineConflictInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (ctx.getType() !== 'http') return next.handle();
    const req = ctx.switchToHttp().getRequest<Request & { user?: { id: string } }>();
    const queued = req.header('x-offline-queued-at');
    if (!queued || req.header('x-offline-overwrite') === '1' || !['PATCH', 'PUT', 'DELETE'].includes(req.method) || !req.path.startsWith('/v1/admin/') || !req.user) return next.handle();
    const at = new Date(queued);
    const ids = req.path.match(UUID);
    if (Number.isNaN(at.getTime()) || !ids?.length) return next.handle();
    const id = ids[ids.length - 1]!.toLowerCase();
    const userId = req.user.id;
    return from(
      this.prisma.auditLog.findFirst({
        where: { entityId: id, createdAt: { gt: at }, actorType: 'USER', NOT: { actorId: userId } },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true, summary: true, actor: { select: { name: true } } },
      }),
    ).pipe(
      switchMap((hit) => {
        if (!hit) return next.handle();
        const who = hit.actor?.name ?? 'Someone';
        throw conflict(
          `${who} changed this at ${stamp(hit.createdAt)} while you were offline${hit.summary ? ` (“${hit.summary.slice(0, 120)}”)` : ''}. Retry to apply yours over theirs, or discard yours.`,
          'EDITED_ELSEWHERE',
        );
      }),
    );
  }
}
