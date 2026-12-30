import 'server-only';
import type { GuestMenuPublicDTO, GuestMenuScanDTO, OccasionMineDTO, OccasionPublicDTO } from '@reberon/contracts';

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

/* ───────────── Reservations for special days (ADR-113) ───────────── */

export async function currentOccasion(): Promise<OccasionPublicDTO | null> {
  try {
    const res = await fetch(`${API}/v1/public/occasions/current`, { cache: 'no-store' });
    return res.ok ? ((await res.json()) as { occasion: OccasionPublicDTO | null }).occasion : null;
  } catch {
    return null;
  }
}

/** 'gone' = no such page; null = the hotel's server could not be reached. */
export async function readOccasion(slug: string, preview: string | null): Promise<OccasionPublicDTO | 'gone' | null> {
  try {
    const res = await fetch(`${API}/v1/public/occasions/${encodeURIComponent(slug)}${preview ? `?preview=${encodeURIComponent(preview)}` : ''}`, { cache: 'no-store' });
    if (res.status === 404) return 'gone';
    return res.ok ? ((await res.json()) as OccasionPublicDTO) : null;
  } catch {
    return null;
  }
}

/** A guest's action, passed on with their own address so limits count them and not this server. */
export function occasionPost(path: string, body: unknown, ip: string | null) {
  return fetch(`${API}/v1/public/occasions/${path}`, {
    method: 'POST',
    cache: 'no-store',
    headers: { 'content-type': 'application/json', ...(ip ? { 'x-forwarded-for': ip } : {}) },
    body: JSON.stringify(body),
  });
}

export async function openReservation(token: string, ip: string | null): Promise<{ slug: string; mine: OccasionMineDTO } | null> {
  try {
    const res = await occasionPost('open', { token }, ip);
    return res.ok ? ((await res.json()) as { slug: string; mine: OccasionMineDTO }) : null;
  } catch {
    return null;
  }
}

/** The guest's address as our own web server saw it (x-forwarded-for can be made up by the caller). */
export const guestIp = (h: Headers) => h.get('x-real-ip') ?? h.get('x-forwarded-for')?.split(',').at(-1)?.trim() ?? null;
export const reservationCookie = (slug: string) => `rb-res-${slug}`;
