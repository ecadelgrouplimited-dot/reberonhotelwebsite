import { zCheckpointOptions, zRoundSchedule, type CheckpointOptions, type RoundDueDTO, type RoundSchedule } from '@reberon/contracts';
import type { PrismaClient } from '@reberon/db';
import { addDays, at, dueState, duesBetween, kampalaYmd, windowOf } from './schedule.js';

/**
 * A day of duty rounds worked out from checkpoints, scans and miss notes (ADR-095). Plain functions on
 * Prisma, so Rounds, Close the Day and the Owner Brief all count the same way without module cycles.
 */

type Db = Pick<PrismaClient, 'checkpoint' | 'roundScan' | 'roundMissNote'>;

export const scheduleOf = (c: { schedule: unknown }): RoundSchedule => {
  const p = zRoundSchedule.safeParse(c.schedule);
  return p.success ? p.data : { mode: 'ANY' };
};

export const optionsOf = (c: { options?: unknown }): CheckpointOptions => {
  const p = zCheckpointOptions.safeParse(c.options ?? {});
  return p.success ? p.data : zCheckpointOptions.parse({});
};

export const dayBounds = (ymd: string) => ({ from: at(ymd, '00:00'), to: at(addDays(ymd, 1), '00:00') });

/** The due times of one checkpoint in [from, to), each with its state. Rounds due before the checkpoint existed don't count. */
export function duesFor(
  c: { id: string; createdAt: Date; schedule: unknown },
  scans: { id: string; dueAt: Date | null; timing: string; status: string }[],
  notes: { dueAt: Date; action: string; reason: string }[],
  from: Date,
  to: Date,
  now: Date,
): RoundDueDTO[] {
  const s = scheduleOf(c);
  const byDue = new Map(scans.filter((x) => x.dueAt && x.status !== 'REJECTED').map((x) => [x.dueAt!.getTime(), x]));
  const noteBy = new Map(notes.map((n) => [n.dueAt.getTime(), n]));
  const since = c.createdAt.getTime() - windowOf(s).onTimeMin * 60_000;
  return duesBetween(s, from, to)
    .filter((d) => d.getTime() >= since)
    .map((d) => ({ checkpointId: c.id, dueAt: d.toISOString(), ...dueState(s, d, now, byDue.get(d.getTime()) ?? null, noteBy.get(d.getTime()) ?? null) }));
}

export interface RoundsDaySummary {
  date: string;
  due: number;
  done: number;
  confirmed: number;
  missed: number;
  waiting: number;
  issues: number;
  compliance: number;
  confirmedRate: number;
  missedBy: { id: string; name: string; count: number; times: string[] }[];
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 100);

/** One business date at a glance: due so far, done, confirmed, missed (by checkpoint), waiting, problems. */
export async function roundsDaySummary(db: Db, ymd = kampalaYmd(new Date()), now = new Date()): Promise<RoundsDaySummary> {
  const { from, to } = dayBounds(ymd);
  const [cps, scans, notes] = await Promise.all([
    db.checkpoint.findMany({ where: { isActive: true }, select: { id: true, name: true, createdAt: true, schedule: true } }),
    db.roundScan.findMany({ where: { scannedAt: { gte: new Date(from.getTime() - 86_400_000), lt: to } }, select: { id: true, checkpointId: true, dueAt: true, timing: true, status: true, issue: true, scannedAt: true } }),
    db.roundMissNote.findMany({ where: { dueAt: { gte: from, lt: to } } }),
  ]);
  let due = 0;
  let done = 0;
  let confirmed = 0;
  const missedBy: RoundsDaySummary['missedBy'] = [];
  for (const c of cps) {
    const dues = duesFor(c, scans.filter((s) => s.checkpointId === c.id), notes.filter((n) => n.checkpointId === c.id), from, to, now);
    const counted = dues.filter((d) => d.state === 'DONE' || d.state === 'LATE' || d.state === 'MISSED');
    due += counted.length;
    done += dues.filter((d) => d.state === 'DONE' || d.state === 'LATE').length;
    confirmed += dues.filter((d) => d.confirmed).length;
    const m = dues.filter((d) => d.state === 'MISSED');
    if (m.length) missedBy.push({ id: c.id, name: c.name, count: m.length, times: m.map((d) => d.dueAt) });
  }
  const today = scans.filter((s) => s.scannedAt >= from);
  const missed = missedBy.reduce((a, m) => a + m.count, 0);
  return {
    date: ymd,
    due,
    done,
    confirmed,
    missed,
    waiting: today.filter((s) => s.status === 'SUBMITTED').length,
    issues: today.filter((s) => s.issue).length,
    compliance: pct(done, due),
    confirmedRate: pct(confirmed, due),
    missedBy: missedBy.sort((a, b) => b.count - a.count),
  };
}
