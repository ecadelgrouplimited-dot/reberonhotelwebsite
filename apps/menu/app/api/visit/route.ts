import { NextResponse, type NextRequest } from 'next/server';
import { recordVisit } from '@/lib/api';

/** The plain menu address was opened (not from a table's code): one count per browser session. */
export async function POST(req: NextRequest) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? req.headers.get('x-real-ip');
  await recordVisit(ip);
  return NextResponse.json({ ok: true });
}
