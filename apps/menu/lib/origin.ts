import type { NextRequest } from 'next/server';

/** Behind nginx the request URL says 127.0.0.1: rebuild the address the guest used. */
export function publicOrigin(req: NextRequest) {
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
  const proto = req.headers.get('x-forwarded-proto') ?? (host?.startsWith('localhost') ? 'http' : 'https');
  return host ? `${proto}://${host}` : req.nextUrl.origin;
}
