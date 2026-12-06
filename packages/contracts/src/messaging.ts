import { z } from 'zod';

/* Integrations vault (M22) and guest messaging (M09, M10). */

export const INTEGRATION_KINDS = ['PESAPAL', 'SMS_AFRICASTALKING', 'WHATSAPP_CLOUD', 'SMTP', 'IMAP', 'DEEPSEEK'] as const;
export type IntegrationKind = (typeof INTEGRATION_KINDS)[number];
export const MESSAGE_CHANNELS = ['EMAIL', 'SMS', 'WHATSAPP'] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];
export const OUTBOUND_STATUSES = ['QUEUED', 'SENT', 'FAILED', 'NOT_CONNECTED', 'SKIPPED'] as const;
export type OutboundStatus = (typeof OUTBOUND_STATUSES)[number];

export interface IntegrationFieldDef {
  name: string;
  label: string;
  secret?: boolean;
  required?: boolean;
  placeholder?: string;
  help?: string;
}

export interface IntegrationDef {
  kind: IntegrationKind;
  label: string;
  purpose: string;
  /** Where the owner gets the keys. */
  getKeys: string;
  testLabel: string;
  liveLabel: string;
  fields: IntegrationFieldDef[];
}

/** One definition drives the API's validation and the owner's form. */
export const INTEGRATIONS: IntegrationDef[] = [
  {
    kind: 'PESAPAL',
    label: 'Pesapal',
    purpose: 'Card and mobile money payments on the website and payment links.',
    getKeys: 'Pesapal merchant dashboard → Settings → API keys. Sandbox keys come from developer.pesapal.com.',
    testLabel: 'Sandbox',
    liveLabel: 'Live (real money)',
    fields: [
      { name: 'consumerKey', label: 'Consumer key', secret: true, required: true },
      { name: 'consumerSecret', label: 'Consumer secret', secret: true, required: true },
    ],
  },
  {
    kind: 'SMS_AFRICASTALKING',
    label: "SMS (Africa's Talking)",
    purpose: 'Confirmations, pre-arrival notes and one-time codes by text message.',
    getKeys: "africastalking.com → your app → Settings → API key. The sandbox username is always \"sandbox\". A sender ID must be approved by Africa's Talking.",
    testLabel: 'Sandbox',
    liveLabel: 'Live',
    fields: [
      { name: 'username', label: 'Username', required: true, placeholder: 'sandbox' },
      { name: 'apiKey', label: 'API key', secret: true, required: true },
      { name: 'senderId', label: 'Sender ID', placeholder: 'REBERON', help: 'Optional until approved; messages then come from a shared short code.' },
    ],
  },
  {
    kind: 'WHATSAPP_CLOUD',
    label: 'WhatsApp Cloud API',
    purpose: 'Send confirmations and reminders from the hotel number. Until connected, staff get a one-tap wa.me link instead.',
    getKeys: 'developers.facebook.com → your app → WhatsApp → API setup: phone number ID and a permanent system-user token. Message templates must be approved in WhatsApp Manager.',
    testLabel: 'Test number',
    liveLabel: 'Live number',
    fields: [
      { name: 'phoneNumberId', label: 'Phone number ID', required: true },
      { name: 'businessAccountId', label: 'WhatsApp business account ID' },
      { name: 'accessToken', label: 'Access token', secret: true, required: true },
      { name: 'templateLanguage', label: 'Template language', placeholder: 'en' },
    ],
  },
  {
    kind: 'SMTP',
    label: 'Email (SMTP)',
    purpose: 'Every email the house sends. Without this, the server settings in the environment are used.',
    getKeys: 'From your email provider (Google Workspace, Zoho, Brevo, Postmark…): host, port, username and an app password.',
    testLabel: 'Test',
    liveLabel: 'Live',
    fields: [
      { name: 'host', label: 'Host', required: true, placeholder: 'smtp.example.com' },
      { name: 'port', label: 'Port', required: true, placeholder: '587' },
      { name: 'user', label: 'Username' },
      { name: 'pass', label: 'Password', secret: true },
      { name: 'from', label: 'From', placeholder: 'Reberon Hotel <alerts@reberonhotel.com>' },
    ],
  },
  {
    kind: 'IMAP',
    label: 'Incoming Email (IMAP)',
    purpose: 'Receives guest email replies to alerts@reberonhotel.com and automatically threads them into conversations in the inbox.',
    getKeys: 'From Hostinger webmail settings: host (imap.hostinger.com), port 993, alerts@reberonhotel.com and password.',
    testLabel: 'Test & Sync',
    liveLabel: 'Live Ingestion',
    fields: [
      { name: 'host', label: 'IMAP Host', required: true, placeholder: 'imap.hostinger.com' },
      { name: 'port', label: 'Port', required: true, placeholder: '993' },
      { name: 'user', label: 'Mailbox Email', required: true, placeholder: 'alerts@reberonhotel.com' },
      { name: 'pass', label: 'Mailbox Password', secret: true, required: true },
      { name: 'mailbox', label: 'Mailbox Folder', placeholder: 'INBOX' },
    ],
  },
  {
    kind: 'DEEPSEEK',
    label: 'DeepSeek AI (Sipi Concierge)',
    purpose: 'Powers Sipi Concierge AI — autonomous guest assistance, room checks, rates, bookings, and mountain guidance.',
    getKeys: 'From platform.deepseek.com → API Keys. Copy your secret API key (starts with sk-).',
    testLabel: 'Standard (api.deepseek.com)',
    liveLabel: 'Production',
    fields: [
      { name: 'apiKey', label: 'DeepSeek API Key', secret: true, required: true, placeholder: 'sk-...' },
      { name: 'baseUrl', label: 'API Base URL', placeholder: 'https://api.deepseek.com', help: 'Leave empty for official https://api.deepseek.com' },
      { name: 'model', label: 'Model Name', placeholder: 'deepseek-chat', help: 'deepseek-chat (DeepSeek-V3 fast agent) or deepseek-reasoner (R1)' },
      { name: 'temperature', label: 'Temperature (0.0 to 1.0)', placeholder: '0.3', help: 'Recommended 0.2 - 0.4 for accurate booking calculations' },
      { name: 'systemPromptExtra', label: 'Custom Concierge Instructions', help: 'Optional seasonal notes, special offers, or custom host instructions.' },
    ],
  },
];

export const zIntegrationInput = z.object({
  enabled: z.boolean(),
  mode: z.enum(['TEST', 'LIVE']),
  /** Plain fields and secrets together; an empty secret means "keep the stored one". */
  values: z.record(z.string(), z.string().max(2000)),
});

export interface IntegrationDTO {
  kind: IntegrationKind;
  enabled: boolean;
  mode: 'TEST' | 'LIVE';
  /** Non-secret values. */
  config: Record<string, string>;
  /** Secret name → last four characters (or null when unset). */
  secrets: Record<string, string | null>;
  /** Where the running configuration comes from. */
  source: 'VAULT' | 'ENVIRONMENT' | 'NONE';
  lastTest: { at: string; ok: boolean; message: string } | null;
  updatedAt: string | null;
}

/* ───────── Travel routes (setting `travel.routes`, docs/planning/15 C.1) ───────── */

const optS = (n: number) => z.string().trim().max(n).nullable().optional().transform((v) => v || null);
export const zTravelRoute = z.object({
  name: z.string().trim().min(2).max(60),
  aliases: z.array(z.string().trim().min(2).max(40)).max(12).default([]),
  distanceKm: z.number().int().min(0).max(5000).nullable().optional().transform((v) => v ?? null),
  driveTime: optS(40),
  /** "06:30" — when to leave to arrive in daylight */
  leaveBy: optS(20),
  advice: optS(600),
  roadNotes: optS(300),
  stops: optS(200),
  transport: optS(300),
});
export const zTravelRoutes = z.array(zTravelRoute).max(40);
export type TravelRoute = z.output<typeof zTravelRoute>;

const fold = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
/** The route for what a guest typed ("from Mbale town" → Mbale), by name or alias; null when unknown. */
export function matchRoute(routes: TravelRoute[], from: string | null | undefined): TravelRoute | null {
  if (!from?.trim()) return null;
  const f = ` ${fold(from)} `;
  let best: { r: TravelRoute; len: number } | null = null;
  for (const r of routes) {
    for (const k of [r.name, ...r.aliases]) {
      const kk = fold(k);
      if (kk && f.includes(` ${kk} `) && (!best || kk.length > best.len)) best = { r, len: kk.length };
    }
  }
  return best?.r ?? null;
}

/* ───────── Message templates ───────── */

export interface TemplateVar {
  name: string;
  label: string;
  sample: string;
}

export interface TemplateDef {
  key: string;
  label: string;
  when: string;
  channels: MessageChannel[];
  vars: TemplateVar[];
  /** Whether an email shows the booking facts table under the text. */
  facts?: boolean;
  /** Whether an email carries the stay sections: requests, getting here, reach us (docs/planning/15 C.2). */
  sections?: boolean;
}

const v = (name: string, label: string, sample: string): TemplateVar => ({ name, label, sample });
const GUEST = v('guestFirstName', 'Guest first name', 'Amina');
const CODE = v('code', 'Booking code', 'RB-7KQ2M');
const ARRIVE = v('arrival', 'Arrival date', 'Fri 16 October 2026');
const LEAVE = v('departure', 'Departure date', 'Sun 18 October 2026');
const ROOM = v('room', 'Room', 'Elgon View King');
const HOTEL = v('hotelName', 'Hotel name', 'Reberon Hotel');
const WA = v('whatsapp', 'Hotel WhatsApp', '+256 700 000 000');
const LINK = v('stayLink', 'Link to their stay page', 'https://reberonhotel.com/stay?code=RB-7KQ2M&t=…');
const CHECKIN = v('checkInTime', 'Check-in time', '14:00');
const CHECKOUT = v('checkOutTime', 'Check-out time', '10:30');
const FROM = v('comingFrom', 'Travelling from', 'Mbale');
const TRAVEL = [
  FROM,
  v('driveTime', 'Drive time from there', 'about 1.5 hours'),
  v('distanceKm', 'Distance (km)', '65'),
  v('bestTimeToLeave', 'Best time to leave', '06:30'),
  v('routeAdvice', 'Route advice', 'Take the Kapchorwa road north-east past Sipi Falls…'),
];
const REQS = [v('specialRequests', 'Their requests', 'Early check-in; a celebration — anniversary'), v('eta', 'Arriving around', '16:00'), v('guests', 'Guests', '2 adults')];
const REACH = [
  v('phone', 'Hotel phone', '+256 700 000 000'),
  v('email', 'Hotel email', 'hello@reberonhotel.com'),
  v('address', 'Hotel address', 'Kapchorwa, on the Mbale–Kapchorwa road'),
  v('mapLink', 'Map / directions link', 'https://www.google.com/maps/dir/?api=1&destination=1.396,34.45'),
  v('whatsappLink', 'One-tap WhatsApp link', 'https://wa.me/256700000000'),
  v('callLink', 'One-tap call link', 'tel:+256700000000'),
];

export const TEMPLATES: TemplateDef[] = [
  { key: 'booking.confirmed', label: 'Booking confirmed', when: 'The moment a booking is confirmed (paid online, or confirmed by staff).', channels: ['EMAIL', 'SMS', 'WHATSAPP'], facts: true, sections: true, vars: [GUEST, CODE, ARRIVE, LEAVE, v('nights', 'Nights', '2'), ROOM, v('total', 'Total', 'UGX 640,000'), v('paid', 'Paid', 'UGX 192,000'), v('balance', 'Balance', 'UGX 448,000'), CHECKIN, CHECKOUT, v('cancellationPolicy', 'Cancellation policy', 'Free cancellation up to 7 days before arrival.'), LINK, HOTEL, WA, ...TRAVEL, ...REQS, ...REACH] },
  { key: 'booking.payment_failed', label: 'Payment did not go through', when: 'A payment attempt fails while the rooms are still held.', channels: ['EMAIL', 'SMS'], vars: [GUEST, CODE, v('holdUntil', 'Hold ends', '15:40'), LINK, WA] },
  { key: 'booking.hold_expired', label: 'Hold ended', when: 'Nobody paid in time and the rooms were released.', channels: ['EMAIL', 'SMS'], vars: [GUEST, CODE, v('bookAgainLink', 'Link to start again', 'https://reberonhotel.com/book?…'), WA] },
  { key: 'booking.cancelled', label: 'Booking cancelled', when: 'A confirmed booking is cancelled.', channels: ['EMAIL', 'SMS'], vars: [GUEST, CODE, ARRIVE, LEAVE, v('refund', 'Refund due', 'UGX 192,000'), WA] },
  { key: 'stay.pre_arrival', label: 'Before you come', when: 'Sent automatically the day before arrival, at 10:00.', channels: ['EMAIL', 'SMS', 'WHATSAPP'], sections: true, vars: [GUEST, CODE, ARRIVE, CHECKIN, ROOM, HOTEL, v('balance', 'Balance', 'UGX 448,000'), v('directionsLink', 'Directions link', 'https://reberonhotel.com/kapchorwa/getting-here'), LINK, WA, ...TRAVEL, ...REQS, ...REACH] },
  { key: 'stay.running_late', label: 'Are you still coming?', when: 'Sent by the desk when a guest has not arrived by evening.', channels: ['SMS', 'WHATSAPP'], vars: [GUEST, CODE, HOTEL, WA, FROM, v('mapLink', 'Map / directions link', 'https://www.google.com/maps/dir/?api=1&destination=1.396,34.45'), v('phone', 'Hotel phone', '+256 700 000 000')] },
  { key: 'stay.thank_you', label: 'Thank you & rate your stay', when: 'After check-out, unless the guest already left a rating at the desk.', channels: ['EMAIL', 'SMS', 'WHATSAPP'], vars: [GUEST, v('reviewLink', 'Rate-your-stay link', 'https://reberonhotel.com/review?code=…'), v('feedbackLink', 'Stay page link (feedback card)', 'https://reberonhotel.com/stay?…#feedback'), HOTEL, CODE] },
  { key: 'stay.review_reminder', label: 'Rating reminder', when: 'Two days after check-out, once, if the guest has not rated the stay yet.', channels: ['EMAIL', 'SMS', 'WHATSAPP'], vars: [GUEST, v('reviewLink', 'Rate-your-stay link', 'https://reberonhotel.com/review?code=…'), HOTEL, CODE] },
  { key: 'document.issued', label: 'Receipt or invoice', when: 'When a receipt, refund note or invoice is sent to a guest (automatically after an online payment, or by the desk).', channels: ['EMAIL', 'SMS', 'WHATSAPP'], vars: [GUEST, v('documentName', 'Document', 'receipt RCT-2026-00042'), v('amount', 'Amount', 'UGX 448,000'), v('documentLink', 'Link to the document', 'https://api.reberonhotel.com/v1/public/documents/…'), CODE, HOTEL] },
  { key: 'stay.otp', label: 'One-time code', when: 'A guest looks up their stay by phone (only when SMS is live).', channels: ['SMS'], vars: [v('otp', 'Code', '482913'), HOTEL] },
];

export const templateDef = (key: string) => TEMPLATES.find((t) => t.key === key);

export const zTemplateInput = z.object({
  subject: z.string().max(200).nullable().optional(),
  heading: z.string().max(200).nullable().optional(),
  body: z.string().min(1).max(4000),
  actionLabel: z.string().max(60).nullable().optional(),
  providerTemplate: z.string().max(120).nullable().optional(),
  isActive: z.boolean().optional(),
});

export interface MessageTemplateDTO {
  id: string;
  key: string;
  channel: MessageChannel;
  locale: string;
  subject: string | null;
  heading: string | null;
  body: string;
  actionLabel: string | null;
  providerTemplate: string | null;
  isActive: boolean;
  updatedAt: string;
}

export interface OutboundMessageDTO {
  id: string;
  channel: MessageChannel;
  to: string;
  templateKey: string | null;
  subject: string | null;
  body: string;
  status: OutboundStatus;
  provider: string | null;
  error: string | null;
  fallbackUrl: string | null;
  reservation: { id: string; code: string } | null;
  sentBy: string | null;
  createdAt: string;
  sentAt: string | null;
}

export const zSendMessageInput = z.object({
  templateKey: z.string().max(60),
  channel: z.enum(MESSAGE_CHANNELS),
});

export const zTestMessageInput = z.object({ to: z.string().min(3).max(200) });

/** {{name}} placeholders, in order of first appearance. */
export function templateVars(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\{\{\s*([a-zA-Z][a-zA-Z0-9]*)\s*\}\}/g)) if (!out.includes(m[1]!)) out.push(m[1]!);
  return out;
}

export function fillTemplate(text: string, vars: Record<string, string | number | null | undefined>): string {
  return text.replace(/\{\{\s*([a-zA-Z][a-zA-Z0-9]*)\s*\}\}/g, (_, k: string) => String(vars[k] ?? ''));
}

/** GSM-7 messages are 160 characters (153 per part when split); anything else is 70 (67). */
export function smsParts(text: string): { chars: number; parts: number; unicode: boolean } {
  const gsm = /^[\n\r @£$¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ!"#¤%&'()*+,\-./0-9:;<=>?¡A-ZÄÖÑÜ§¿a-zäöñüà^{}\\[~\]|€]*$/.test(text);
  const chars = text.length;
  const [one, many] = gsm ? [160, 153] : [70, 67];
  return { chars, unicode: !gsm, parts: chars <= one ? 1 : Math.ceil(chars / many) };
}
