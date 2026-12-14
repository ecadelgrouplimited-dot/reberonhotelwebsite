/**
 * What the outbox calls things, and which writes may be kept for later. Shared by the browser
 * outbox (outbox.ts) and The House Desktop's (apps/desktop/src/replace/outbox.ts).
 */
/** Shown instead of an error when a change is kept on the device for later. */
export const QUEUED_MESSAGE = 'Saved on this device — it will sync automatically when the connection is back.';

/** Plain-language names for what is waiting to sync. */
const LABELS: [RegExp, string][] = [
  [/^POST \/reservations\/[^/]+\/payments$/, 'Payment recorded'],
  [/^POST \/reservations\/[^/]+\/refunds$/, 'Refund recorded'],
  [/^POST \/reservations\/[^/]+\/cancel$/, 'Booking cancelled'],
  [/^POST \/reservations\/[^/]+\/amend$/, 'Booking changed'],
  [/^POST \/reservations\/[^/]+\/confirm$/, 'Booking confirmed'],
  [/^POST \/reservations\/[^/]+\/extend-hold$/, 'Hold extended'],
  [/^POST \/reservations$/, 'New reservation'],
  [/^PATCH \/reservations\/[^/]+$/, 'Booking notes'],
  [/^POST \/desk\/reservations\/[^/]+\/check-in$/, 'Check-in'],
  [/^POST \/desk\/reservations\/[^/]+\/check-out$/, 'Check-out'],
  [/^POST \/desk\/reservations\/[^/]+\/assign$/, 'Room given'],
  [/^POST \/desk\/reservations\/[^/]+\/move$/, 'Room move'],
  [/^POST \/desk\/reservations\/[^/]+\/charges$/, 'Charge on a bill'],
  [/^POST \/desk\/reservations\/[^/]+\/no-show$/, 'No-show'],
  [/^POST \/desk\/reservations\/[^/]+\/room-charges$/, 'Room charges on/off'],
  [/^POST \/pos\/stays\/[^/]+\/charge-open-bills$/, 'Bills put on a room'],
  [/^POST \/healthclub\/memberships\/[^/]+\/renew$/, 'Membership renewal'],
  [/^PATCH \/rack\/[^/]+\/status$/, 'Room status'],
  [/^(POST|PATCH|DELETE) \/housekeeping/, 'Housekeeping update'],
  [/^(POST|PATCH) \/pos.*\/(settle|pay)/, 'POS payment'],
  [/^(POST|PATCH|DELETE) \/pos/, 'POS order'],
  [/^(POST|PATCH|DELETE) \/expenses/, 'Expense'],
  [/^(POST|PATCH|DELETE) \/requisitions/, 'Requisition'],
  [/^(POST|PATCH|DELETE) \/inventory/, 'Stock update'],
  [/^(POST|PATCH|DELETE) \/health-club/, 'Health club'],
  [/^(POST|PATCH|DELETE) \/(conversations|inbox)/, 'Inbox reply'],
  [/^(POST|PATCH|DELETE) \/waitlist/, 'Waitlist update'],
  [/^(POST|PATCH|DELETE) \/guests/, 'Guest profile'],
  [/^(POST|PATCH|DELETE) \/(hr|staff|leave|shifts|payroll)/, 'HR update'],
  [/^(POST|PATCH|DELETE) \/quotations/, 'Quotation'],
  [/^(POST|PATCH|DELETE) \/receipts/, 'Receipt'],
];
export function labelFor(method: string, path: string) {
  const sig = `${method} ${path.split('?')[0]}`;
  const hit = LABELS.find(([re]) => re.test(sig));
  if (hit) return hit[1];
  const seg = path.split('/').filter(Boolean)[0] ?? 'change';
  return `${method === 'DELETE' ? 'Delete' : method === 'POST' ? 'New' : 'Update'} · ${seg.replace(/-/g, ' ')}`;
}

/** Writes that must happen live (signing in, devices) are never queued. */
/** Not queued when offline: signing in, push, and the launch clear-out — a delete must never wait in a queue and fire later. */
// Video uploads (ADR-092) need the connection: hundreds of megabytes don't wait in the outbox.
export const queueable = (method: string, path: string) => method !== 'GET' && !/^\/(auth|push|launch)\/|^\/media\/(uploads|[^/]+\/(poster|convert))|^\/rounds\/access/.test(path);
