import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { currentOccasion } from '@/lib/api';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Reservations' };

/** The short address for posters and messages: goes to the day being reserved now. */
export default async function Page({ searchParams }: { searchParams: Promise<{ link?: string }> }) {
  const [{ link }, o] = await Promise.all([searchParams, currentOccasion()]);
  if (o && !link) redirect(`/reserve/${o.slug}`);
  return (
    <main className="down">
      <h1>{link ? 'This link does not open a reservation' : 'No reservations are open right now'}</h1>
      <p>{link ? 'It may have been cut short when it was copied.' : 'Please check back soon, or ask at the hotel.'}</p>
      <p>{o ? <a href={`/reserve/${o.slug}`}>Find my reservation with its number</a> : <a href="/">See our menu</a>}</p>
    </main>
  );
}
