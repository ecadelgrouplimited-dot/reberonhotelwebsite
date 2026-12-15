import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import { env } from '../../config.js';
import { kampalaYmd } from './schedule.js';

/** The number people quote for a scan: RND-26-000123 (year the scan arrived, then the running number). */
export const roundNumber = (seq: number, arrived: Date) => `RND-${kampalaYmd(arrived).slice(2, 4)}-${String(seq).padStart(6, '0')}`;

/** "RND-26-000123", "123" or "000123" → 123 */
export function seqFromQuery(q: string): number | null {
  const m = /(\d{1,9})\s*$/.exec(q.trim());
  return m ? Number(m[1]) : null;
}

const key = Buffer.from(hkdfSync('sha256', env.DATA_KEY ?? env.JWT_SECRET, 'reberon', 'round-receipt-v1', 32));
const mac = (raw: Buffer) => createHmac('sha256', key).update(raw).digest().subarray(0, 12);

/** A link code for one scan that cannot be guessed or changed to open another scan. */
export function receiptCode(scanId: string) {
  const raw = Buffer.from(scanId.replace(/-/g, ''), 'hex');
  return `${raw.toString('base64url')}.${mac(raw).toString('base64url')}`;
}

export function scanIdOfCode(code: string): string | null {
  const [a, b] = code.split('.');
  if (!a || !b) return null;
  const raw = Buffer.from(a, 'base64url');
  const sig = Buffer.from(b, 'base64url');
  const want = raw.length === 16 ? mac(raw) : null;
  if (!want || sig.length !== want.length || !timingSafeEqual(sig, want)) return null;
  const h = raw.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
