import { z } from 'zod';

/**
 * Duty Rounds (M23, ADR-095, docs/planning/16-duty-rounds.md): QR checkpoints scanned on a schedule,
 * with a checklist and a photo; nothing counts as done until a manager confirms it at the place.
 */

export const CHECKPOINT_KINDS = ['SCAN', 'CHECKLIST', 'DUTY'] as const;
export type CheckpointKind = (typeof CHECKPOINT_KINDS)[number];

export const CHECK_ITEM_TYPES = ['YES_NO', 'NUMBER', 'CHOICE', 'TEXT'] as const;
export type CheckItemType = (typeof CHECK_ITEM_TYPES)[number];

const optText = (max: number) => z.string().trim().max(max).optional().or(z.literal('').transform(() => undefined));
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');

export const zCheckItem = z.object({
  id: z.string().trim().min(1).max(40),
  label: z.string().trim().min(2).max(120),
  type: z.enum(CHECK_ITEM_TYPES).default('YES_NO'),
  required: z.boolean().default(true),
  /** YES_NO: the answer that is a problem ('NO' usually). CHOICE: the options that are a problem. */
  alertOn: z.array(z.string().trim().max(60)).max(20).default(['NO']),
  /** CHOICE options */
  options: z.array(z.string().trim().min(1).max(60)).max(12).default([]),
  /** NUMBER range; outside it is a problem */
  min: z.number().optional(),
  max: z.number().optional(),
  unit: optText(12),
});
export type CheckItem = z.infer<typeof zCheckItem>;

export const zRoundSchedule = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('EVERY'),
    everyMin: z.number().int().min(15).max(720),
    from: hhmm,
    to: hhmm,
    days: z.array(z.number().int().min(0).max(6)).min(1).default([0, 1, 2, 3, 4, 5, 6]),
    onTimeMin: z.number().int().min(1).max(120).default(10),
    lateMin: z.number().int().min(1).max(240).default(20),
  }),
  z.object({
    mode: z.literal('AT'),
    times: z.array(hhmm).min(1).max(48),
    days: z.array(z.number().int().min(0).max(6)).min(1).default([0, 1, 2, 3, 4, 5, 6]),
    onTimeMin: z.number().int().min(1).max(120).default(10),
    lateMin: z.number().int().min(1).max(240).default(20),
  }),
  z.object({ mode: z.literal('ANY') }),
]);
export type RoundSchedule = z.infer<typeof zRoundSchedule>;

export const zCheckpointInput = z.object({
  name: z.string().trim().min(2).max(120),
  code: z.string().trim().min(2).max(30).regex(/^[A-Za-z0-9-]+$/, 'Letters, numbers and dashes'),
  kind: z.enum(CHECKPOINT_KINDS).default('CHECKLIST'),
  zone: optText(80).nullable(),
  /** Who scans it; empty = anyone on duty */
  departmentCode: optText(40).nullable(),
  roomId: z.string().uuid().optional().nullable(),
  items: z.array(zCheckItem).max(40).default([]),
  schedule: zRoundSchedule.default({ mode: 'ANY' }),
  radiusM: z.number().int().min(10).max(500).default(40),
  offRadius: z.enum(['FLAG', 'REFUSE']).default('FLAG'),
  /** A manager must confirm each scan at the place (the client's rule; off only for e.g. a clock-in point) */
  needsConfirm: z.boolean().default(true),
  isActive: z.boolean().default(true),
  /** Clear the pin so the next good scan sets it again */
  resetLocation: z.boolean().optional(),
});
export const zCheckpointPatch = zCheckpointInput.partial();

export const zChecklistTemplateInput = z.object({
  name: z.string().trim().min(2).max(80),
  items: z.array(zCheckItem).min(1).max(40),
});

const zPosition = {
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  accuracyM: z.number().min(0).max(100000).optional(),
};

export const zRoundScanInput = z.object({
  /** From the sticker (SCAN / CHECKLIST); a DUTY has none and is named by checkpointId */
  token: z.string().trim().max(80).optional(),
  checkpointId: z.string().uuid().optional(),
  /** When the phone scanned (kept when an offline scan is sent later) */
  scannedAt: z.string().datetime(),
  ...zPosition,
  answers: z
    .array(z.object({ itemId: z.string().max(40), value: z.string().max(400), reason: optText(400) }))
    .max(40)
    .default([]),
  note: optText(600),
  /** A small JPEG of the person, as a data: URL (kept private) */
  photo: z.string().max(90_000).optional(),
  /** Report the problems on this scan to maintenance as a work order */
  reportIssue: z.boolean().default(false),
});

/** A manager at the place: scans the same sticker (or opens the duty) and confirms or rejects what staff did. */
export const zRoundConfirmInput = z.object({
  token: z.string().trim().max(80).optional(),
  scannedAt: z.string().datetime(),
  ...zPosition,
  photo: z.string().max(90_000).optional(),
  decisions: z
    .array(z.object({ scanId: z.string().uuid(), decision: z.enum(['CONFIRM', 'REJECT']), note: optText(400) }))
    .min(1)
    .max(50),
});

export const zRoundMissInput = z.object({
  checkpointId: z.string().uuid(),
  dueAt: z.string().datetime(),
  action: z.enum(['EXCUSED', 'FOLLOWED_UP']),
  reason: z.string().trim().min(3).max(300),
});

export type RoundTiming = 'ON_TIME' | 'LATE' | 'EXTRA';
export type RoundScanStatus = 'SUBMITTED' | 'CONFIRMED' | 'REJECTED';

export interface CheckpointDTO {
  id: string;
  code: string;
  name: string;
  kind: CheckpointKind;
  zone: string | null;
  departmentCode: string | null;
  departmentName: string | null;
  roomId: string | null;
  roomNumber: string | null;
  items: CheckItem[];
  schedule: RoundSchedule;
  /** The QR's address (managers only) */
  url: string | null;
  tokenIssuedAt: string;
  lat: number | null;
  lng: number | null;
  radiusM: number;
  offRadius: 'FLAG' | 'REFUSE';
  needsConfirm: boolean;
  isActive: boolean;
  scheduleText: string;
  today: { due: number; done: number; confirmed: number; missed: number };
  lastScanAt: string | null;
}

export interface RoundScanDTO {
  id: string;
  checkpointId: string;
  checkpointName: string;
  checkpointCode: string;
  zone: string | null;
  userId: string;
  userName: string;
  departmentCode: string | null;
  scannedAt: string;
  receivedAt: string;
  dueAt: string | null;
  timing: RoundTiming;
  distanceM: number | null;
  accuracyM: number | null;
  hasPhoto: boolean;
  answers: { itemId: string; label: string; value: string; alert: boolean; reason: string | null }[];
  note: string | null;
  flags: string[];
  issue: boolean;
  status: RoundScanStatus;
  confirmedByName: string | null;
  confirmedAt: string | null;
  confirmNote: string | null;
  workOrderId: string | null;
}

/** One due time of one checkpoint today. */
export interface RoundDueDTO {
  checkpointId: string;
  dueAt: string;
  /** UPCOMING · DUE (in its window now) · DONE · LATE (done late) · MISSED · EXCUSED */
  state: 'UPCOMING' | 'DUE' | 'DONE' | 'LATE' | 'MISSED' | 'EXCUSED';
  scanId: string | null;
  confirmed: boolean;
  missNote: string | null;
}

export interface MyRoundsDTO {
  date: string;
  items: { checkpoint: Pick<CheckpointDTO, 'id' | 'code' | 'name' | 'kind' | 'zone' | 'scheduleText' | 'needsConfirm'>; next: RoundDueDTO | null; doneToday: number; dueToday: number }[];
  recent: RoundScanDTO[];
  /** Managers: scans waiting for their confirmation */
  toConfirm: number;
}

export interface RoundsTodayDTO {
  date: string;
  scansToday: number;
  scansYesterdayByNow: number;
  due: number;
  done: number;
  confirmed: number;
  missed: number;
  waitingConfirmation: number;
  issues: number;
  /** done ÷ due (excused left out), 0–100 */
  compliance: number;
  /** confirmed ÷ due, 0–100 */
  confirmedRate: number;
  byHour: { hour: number; due: number; done: number }[];
  checkpoints: (CheckpointDTO & { dues: RoundDueDTO[] })[];
  latest: RoundScanDTO[];
  people: { userId: string; name: string; scans: number; lastAt: string }[];
}

export interface CheckpointCheckDTO {
  checkpoint: CheckpointDTO;
  /** The due time this scan would count for, if any */
  dueNow: RoundDueDTO | null;
  /** For a manager: staff scans here waiting for confirmation */
  pending: RoundScanDTO[];
  canConfirm: boolean;
}

export interface ChecklistTemplateDTO {
  id: string;
  name: string;
  items: CheckItem[];
}
