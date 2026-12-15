export const dynamic = 'force-dynamic';

/** Which build the server is running now: an open app compares it with its own to offer the update. */
export function GET() {
  return Response.json({ version: process.env.NEXT_PUBLIC_APP_VERSION ?? 'dev' }, { headers: { 'cache-control': 'no-store' } });
}
