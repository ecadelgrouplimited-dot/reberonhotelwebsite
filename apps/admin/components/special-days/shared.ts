import type { OccasionReservationAdminDTO, OccasionStatus } from '@reberon/contracts';
import type { Tone } from '@/components/ui/bits';

export const STATUS_TONES: Record<OccasionStatus, Tone> = { PENDING: 'amber', CONFIRMED: 'green', ARRIVED: 'dark', CANCELLED: 'neutral', NO_SHOW: 'red' };

/** What the money looks like at a glance. */
export function payState(r: Pick<OccasionReservationAdminDTO, 'totalMinor' | 'paidMinor' | 'payments'>): { label: string; tone: Tone } {
  if (r.payments.some((p) => p.status === 'CLAIMED')) return { label: 'Check payment', tone: 'red' };
  const total = BigInt(r.totalMinor);
  const paid = BigInt(r.paidMinor);
  if (paid === 0n) return { label: total ? 'Not paid' : 'Nothing to pay', tone: 'neutral' };
  return paid >= total ? { label: 'Paid', tone: 'green' } : { label: 'Part paid', tone: 'amber' };
}

export const dayDate = (ymd: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Africa/Kampala' }).format(new Date(`${ymd}T12:00:00+03:00`));
