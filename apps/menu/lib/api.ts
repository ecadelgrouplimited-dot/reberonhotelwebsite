import 'server-only';
import type { GuestMenuPublicDTO, GuestMenuScanDTO } from '@reberon/contracts';

const API = process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

/** The menu as guests see it. The API caches it and clears the cache on every edit in the House. */
export async function readMenu(): Promise<GuestMenuPublicDTO | null> {
  try {
    const res = await fetch(`${API}/v1/public/guest-menu`, { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as GuestMenuPublicDTO;
  } catch {
    return null;
  }
}

/** A printed QR code was scanned: count it, and learn where it sits. */
export async function recordScan(code: string, ip?: string | null): Promise<GuestMenuScanDTO | null> {
  try {
    const res = await fetch(`${API}/v1/public/guest-menu/scan/${encodeURIComponent(code)}`, {
      method: 'POST',
      cache: 'no-store',
      headers: ip ? { 'x-forwarded-for': ip } : undefined,
    });
    if (!res.ok) return null;
    const text = await res.text();
    return text ? (JSON.parse(text) as GuestMenuScanDTO | null) : null;
  } catch {
    return null;
  }
}

export async function recordVisit(ip?: string | null) {
  try {
    await fetch(`${API}/v1/public/guest-menu/visit`, { method: 'POST', cache: 'no-store', headers: ip ? { 'x-forwarded-for': ip } : undefined });
  } catch {
    /* counting is best effort */
  }
}
