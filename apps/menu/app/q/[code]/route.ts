import { NextResponse, type NextRequest } from 'next/server';
import { recordScan } from '@/lib/api';

/** A printed QR code: count the scan, then open the menu at its place ("Table 4") and its first menu. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? req.headers.get('x-real-ip');
  const hit = /^[a-z0-9]{4,12}$/i.test(code) ? await recordScan(code, ip) : null;
  const url = new URL('/', publicOrigin(req));
  if (hit?.menuSlug) url.searchParams.set('m', hit.menuSlug);
  if (hit?.label) url.searchParams.set('at', hit.label);
  const res = NextResponse.redirect(url, 302);
  res.headers.set('Cache-Control', 'no-store');
  return res;
}

/** Behind nginx the request URL says 127.0.0.1: rebuild the address the guest used. */
function publicOrigin(req: NextRequest) {
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
  const proto = req.headers.get('x-forwarded-proto') ?? (host?.startsWith('localhost') ? 'http' : 'https');
  return host ? `${proto}://${host}` : req.nextUrl.origin;
}
