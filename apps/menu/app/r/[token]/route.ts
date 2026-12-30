import { NextResponse, type NextRequest } from 'next/server';
import { guestIp, openReservation, reservationCookie } from '@/lib/api';
import { publicOrigin } from '@/lib/origin';

/** A guest's private reservation link: remember it on this phone, then show the ticket at a clean address. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const hit = await openReservation(token, guestIp(req.headers));
  const res = NextResponse.redirect(new URL(hit ? `/reserve/${hit.slug}` : '/reserve?link=old', publicOrigin(req)), 302);
  if (hit) res.cookies.set(reservationCookie(hit.slug), hit.mine.token, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 86_400 });
  res.headers.set('Cache-Control', 'no-store');
  res.headers.set('Referrer-Policy', 'no-referrer');
  res.headers.set('X-Robots-Tag', 'noindex');
  return res;
}
