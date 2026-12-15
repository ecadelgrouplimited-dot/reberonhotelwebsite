import type { RoundDueDTO, RoundSchedule, RoundTiming } from '@reberon/contracts';

/**
 * Due times of a checkpoint (ADR-095). Kampala is UTC+3 all year, so a business date and a clock
 * time make one exact instant. A night round (to ≤ from) runs into the next morning and belongs
 * to the date it starts on. Due times are worked out, never stored.
 */

const OFFSET_MS = 3 * 3600_000;

export const kampalaYmd = (d: Date) => new Date(d.getTime() + OFFSET_MS).toISOString().slice(0, 10);
export const at = (ymd: string, hhmm: string) => new Date(`${ymd}T${hhmm}:00+03:00`);
const weekday = (ymd: string) => new Date(`${ymd}T12:00:00Z`).getUTCDay();
export const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export function windowOf(s: RoundSchedule) {
  return s.mode === 'ANY' ? { onTimeMin: 0, lateMin: 0 } : { onTimeMin: s.onTimeMin, lateMin: s.lateMin };
}

/** The due times that belong to one business date. */
export function dueTimesOn(s: RoundSchedule, ymd: string): Date[] {
  if (s.mode === 'ANY' || !s.days.includes(weekday(ymd))) return [];
  if ((s.startDate && ymd < s.startDate) || (s.endDate && ymd > s.endDate) || s.skipDates?.includes(ymd)) return [];
  if (s.mode === 'AT') return [...new Set(s.times)].sort().map((t) => at(ymd, t));
  const start = at(ymd, s.from);
  let end = at(ymd, s.to);
  if (end <= start) end = new Date(end.getTime() + 86_400_000);
  const out: Date[] = [];
  for (let t = start.getTime(); t <= end.getTime() && out.length < 500; t += s.everyMin * 60_000) out.push(new Date(t));
  return out;
}

/** Every due time falling in [from, to), whichever business date it belongs to. */
export function duesBetween(s: RoundSchedule, from: Date, to: Date): Date[] {
  const first = addDays(kampalaYmd(from), -1);
  const days = Math.ceil((to.getTime() - from.getTime()) / 86_400_000) + 2;
  const out: Date[] = [];
  for (let i = 0; i <= days; i++) for (const d of dueTimesOn(s, addDays(first, i))) if (d >= from && d < to) out.push(d);
  return out.sort((a, b) => a.getTime() - b.getTime());
}

/** The due time a scan at `t` counts for, and whether it was on time or late. */
export function matchDue(s: RoundSchedule, t: Date, taken: Set<number> = new Set()): { dueAt: Date | null; timing: RoundTiming } {
  if (s.mode === 'ANY') return { dueAt: null, timing: 'EXTRA' };
  const { onTimeMin, lateMin } = windowOf(s);
  const around = duesBetween(s, new Date(t.getTime() - 86_400_000), new Date(t.getTime() + 86_400_000));
  let best: { d: Date; gap: number } | null = null;
  for (const d of around) {
    if (taken.has(d.getTime())) continue;
    const diff = (t.getTime() - d.getTime()) / 60_000; // + after due, − before
    if (diff < -onTimeMin || diff > lateMin) continue;
    const gap = Math.abs(diff);
    if (!best || gap < best.gap) best = { d, gap };
  }
  if (!best) return { dueAt: null, timing: 'EXTRA' };
  const diff = (t.getTime() - best.d.getTime()) / 60_000;
  return { dueAt: best.d, timing: diff <= onTimeMin ? 'ON_TIME' : 'LATE' };
}

/**
 * A duty done from a House record ("by this time I must do this"): it counts for the next due time
 * not yet done whose late limit it beats — on time up to the due time's on-time margin, late after.
 */
export function matchDeadline(s: RoundSchedule, t: Date, taken: Set<number> = new Set()): { dueAt: Date | null; timing: RoundTiming } {
  if (s.mode === 'ANY') return { dueAt: null, timing: 'EXTRA' };
  const { onTimeMin, lateMin } = windowOf(s);
  const next = duesBetween(s, new Date(t.getTime() - lateMin * 60_000), new Date(t.getTime() + 86_400_000)).find((d) => !taken.has(d.getTime()));
  if (!next) return { dueAt: null, timing: 'EXTRA' };
  return { dueAt: next, timing: t.getTime() <= next.getTime() + onTimeMin * 60_000 ? 'ON_TIME' : 'LATE' };
}

export function dueState(
  s: RoundSchedule,
  dueAt: Date,
  now: Date,
  scan: { id: string; timing: string; status: string } | null,
  missNote: { action: string; reason: string } | null,
): Pick<RoundDueDTO, 'state' | 'scanId' | 'confirmed' | 'missNote'> {
  const { onTimeMin, lateMin } = windowOf(s);
  if (scan) return { state: scan.timing === 'LATE' ? 'LATE' : 'DONE', scanId: scan.id, confirmed: scan.status === 'CONFIRMED', missNote: null };
  if (missNote?.action === 'EXCUSED') return { state: 'EXCUSED', scanId: null, confirmed: false, missNote: missNote.reason };
  const t = now.getTime();
  if (t < dueAt.getTime() - onTimeMin * 60_000) return { state: 'UPCOMING', scanId: null, confirmed: false, missNote: null };
  if (t <= dueAt.getTime() + lateMin * 60_000) return { state: 'DUE', scanId: null, confirmed: false, missNote: null };
  return { state: 'MISSED', scanId: null, confirmed: false, missNote: missNote?.reason ?? null };
}

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function daysText(days: number[]) {
  const set = [...new Set(days)].sort();
  if (set.length === 7) return 'daily';
  if (set.join() === '1,2,3,4,5') return 'weekdays';
  if (set.join() === '0,6') return 'weekends';
  return set.map((d) => DAY[d]).join(', ');
}

function seasonText(s: { startDate?: string; endDate?: string; skipDates?: string[] }) {
  const r = s.startDate || s.endDate ? ` · ${s.startDate ?? '…'} to ${s.endDate ?? '…'}` : '';
  return r + (s.skipDates?.length ? ` · skips ${s.skipDates.length} date${s.skipDates.length === 1 ? '' : 's'}` : '');
}

export function scheduleText(s: RoundSchedule): string {
  if (s.mode === 'ANY') return 'Any time';
  if (s.mode === 'AT') return `At ${[...s.times].sort().join(', ')} · ${daysText(s.days)}${seasonText(s)}`;
  const every = s.everyMin % 60 === 0 ? `${s.everyMin / 60 === 1 ? 'Hourly' : `Every ${s.everyMin / 60} h`}` : `Every ${s.everyMin} min`;
  return `${every}, ${s.from}–${s.to} · ${daysText(s.days)}${seasonText(s)}`;
}

/** Metres between two positions (haversine). */
export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6_371_000;
  const toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}
