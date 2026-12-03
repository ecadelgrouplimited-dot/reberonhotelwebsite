import { z } from 'zod';

/**
 * The hotel's computers (ADR-063): The House Desktop on each one checks in with its own
 * credential; a manager sets what it should have and sends it things to do.
 * The printer and pole shapes mirror the desktop's own (src-tauri print/mod.rs, pole.rs) exactly.
 */

export const zPrinterTarget = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('network'), host: z.string().trim().min(1).max(120), port: z.number().int().min(1).max(65535).default(9100) }),
  z.object({ kind: z.literal('device'), path: z.string().trim().min(1).max(200) }),
  z.object({ kind: z.literal('cups'), queue: z.string().trim().min(1).max(200) }),
]);

export const zManagedPrinter = z.object({
  id: z.string().trim().min(1).max(60),
  name: z.string().trim().min(1).max(60),
  target: zPrinterTarget,
  paper: z.enum(['mm58', 'mm80']).default('mm80'),
  receipts: z.boolean().default(false),
  tickets: z.boolean().default(false),
  stations: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
  drawer: z.boolean().default(false),
  logo: z.boolean().default(true),
  ticketCopies: z.number().int().min(1).max(5).default(1),
});

export const zManagedPrintSettings = z.object({
  printers: z.array(zManagedPrinter).max(12),
  autoTickets: z.boolean().default(true),
  receiptOnSettle: z.boolean().default(true),
  drawerOnCash: z.boolean().default(true),
});

export const zManagedPole = z.object({
  enabled: z.boolean(),
  port: z.string().trim().max(60),
  baud: z.union([z.literal(1200), z.literal(2400), z.literal(4800), z.literal(9600), z.literal(19200), z.literal(38400), z.literal(57600), z.literal(115200)]),
  kind: z.enum(['led8', 'vfd']),
});

/**
 * What a manager decides for a computer. Each key is optional: a key that is present is
 * *managed* (the computer applies it and its own screen shows it as managed); absent = left to
 * the computer.
 */
export const zManagedConfig = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  kiosk: z.boolean().optional(),
  autostart: z.boolean().optional(),
  /** null = make sure it is NOT in till mode */
  till: z.object({ outlet: z.string().trim().min(1).max(40), screen: z.enum(['till', 'kitchen']) }).nullable().optional(),
  printers: zManagedPrintSettings.optional(),
  pole: zManagedPole.optional(),
  display: z.object({ auto: z.boolean(), monitor: z.string().trim().max(120).nullable() }).optional(),
});
export type ManagedConfig = z.infer<typeof zManagedConfig>;

export const DEVICE_COMMANDS = ['identify', 'scan_printers', 'test_print', 'lock', 'check_update', 'install_update', 'message'] as const;
export type DeviceCommandKind = (typeof DEVICE_COMMANDS)[number];

export const zDeviceCommandInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('identify') }),
  z.object({ kind: z.literal('scan_printers') }),
  z.object({ kind: z.literal('test_print'), printer: zManagedPrinter }),
  z.object({ kind: z.literal('lock') }),
  z.object({ kind: z.literal('check_update') }),
  z.object({ kind: z.literal('install_update') }),
  z.object({ kind: z.literal('message'), text: z.string().trim().min(1).max(280) }),
]);

export const zDeviceEnrollInput = z.object({
  deviceId: z.string().uuid(),
  name: z.string().trim().min(1).max(60),
  platform: z.string().trim().max(40).optional(),
  version: z.string().trim().max(40).optional(),
});

/** What a computer reports at each check-in. */
export const zDeviceCheckin = z.object({
  name: z.string().trim().min(1).max(60),
  version: z.string().trim().max(40).optional(),
  platform: z.string().trim().max(40).optional(),
  localIps: z.array(z.string().trim().max(60)).max(16).default([]),
  state: z.record(z.string(), z.unknown()).default({}),
  appliedVersion: z.number().int().min(0).default(0),
  appliedError: z.string().max(500).nullable().optional(),
  results: z
    .array(z.object({ id: z.string().uuid(), ok: z.boolean(), result: z.unknown().optional() }))
    .max(20)
    .default([]),
});

export const zDeviceManagedPatch = z.object({ managed: zManagedConfig, notes: z.string().trim().max(500).nullable().optional() });

export const zDeviceCopyInput = z.object({
  fromId: z.string().uuid(),
  toIds: z.array(z.string().uuid()).min(1).max(100),
  /** What to copy */
  parts: z.array(z.enum(['printers', 'pole', 'display', 'kiosk', 'till'])).min(1),
});

export interface DiscoveredPrinterDTO {
  host: string;
  port: number;
  /** What the printer said it is (GS I), when it answers */
  model: string | null;
}

export interface DeviceCommandDTO {
  id: string;
  kind: DeviceCommandKind;
  args: Record<string, unknown>;
  status: 'PENDING' | 'SENT' | 'DONE' | 'FAILED' | 'EXPIRED';
  result: unknown;
  createdByName: string | null;
  createdAt: string;
  doneAt: string | null;
}

export interface DeviceDTO {
  id: string;
  name: string;
  platform: string | null;
  version: string | null;
  online: boolean;
  lastSeenAt: string | null;
  lastIp: string | null;
  localIps: string[];
  enrolledByName: string | null;
  enrolledAt: string;
  revoked: boolean;
  state: {
    signedIn?: string | null;
    locked?: boolean;
    kiosk?: boolean;
    till?: { outlet: string; screen: string } | null;
    autostart?: boolean;
    printers?: z.infer<typeof zManagedPrintSettings>;
    pole?: z.infer<typeof zManagedPole>;
    display?: { auto: boolean; monitor: string | null };
    systemPrinters?: string[];
    serialPorts?: string[];
    monitors?: string[];
    waiting?: number;
    failed?: number;
    online?: boolean;
  };
  managed: ManagedConfig;
  managedVersion: number;
  appliedVersion: number;
  appliedError: string | null;
  discovered: DiscoveredPrinterDTO[];
  discoveredAt: string | null;
  notes: string | null;
  commands: DeviceCommandDTO[];
}

/** The answer to a check-in. */
export interface DeviceCheckinReplyDTO {
  managed: ManagedConfig;
  managedVersion: number;
  commands: { id: string; kind: DeviceCommandKind; args: Record<string, unknown> }[];
  /** Seconds until the next check-in */
  next: number;
}
