import { NextResponse, type NextRequest } from 'next/server';
import { guestIp, occasionPost, reservationCookie } from '@/lib/api';

const ACTIONS = ['reserve', 'change', 'cancel', 'claim', 'find', 'open', 'forget'];

/** The guest's buttons. Their private token stays in a cookie that page scripts and other sites cannot use. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const slug = typeof body?.slug === 'string' && /^[a-z0-9-]{1,40}$/.test(body.slug) ? body.slug : null;
  if (!ACTIONS.includes(action) || !body || !slug) return NextResponse.json({ detail: 'Something went wrong. Please refresh the page.' }, { status: 400 });
  const { slug: _s, ...rest } = body;
  if (action === 'forget') {
    const res = NextResponse.json({ ok: true });
    res.cookies.delete(reservationCookie(slug));
    return res;
  }
  const token = req.cookies.get(reservationCookie(slug))?.value ?? '';
  const path = action === 'reserve' ? `${slug}/reserve` : action;
  let api: Response;
  try {
    api = await occasionPost(path, action === 'reserve' || action === 'find' ? rest : { ...rest, token }, guestIp(req.headers));
  } catch {
    return NextResponse.json({ detail: 'We could not reach the hotel just now. Nothing is lost: please try again.' }, { status: 503 });
  }
  const data = (await api.json().catch(() => ({}))) as Record<string, unknown>;
  if (!api.ok) return NextResponse.json({ detail: api.status === 429 ? 'Too many tries. Please wait a minute.' : (data.detail ?? 'Something went wrong. Please try again.'), errors: data.errors }, { status: api.status });
  // find and open answer { slug, mine }; the rest answer the reservation itself
  const found = action === 'find' || action === 'open';
  const mine = (found ? data.mine : data) as { token: string };
  const at = found ? String(data.slug) : slug;
  const res = NextResponse.json({ slug: at, mine });
  res.cookies.set(reservationCookie(at), mine.token, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 86_400 });
  res.headers.set('Cache-Control', 'no-store');
  return res;
}
