'use client';

/**
 * What a scan records from the phone (ADR-095): its position and a small photo of the person.
 * Both are best effort; the server flags NO_GPS / NO_PHOTO when they are missing.
 */

export interface Position {
  lat: number;
  lng: number;
  accuracyM: number;
}

/** The phone's position now (high accuracy, at most `ms` to wait). */
export function getPosition(ms = 8000): Promise<Position | null> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return resolve(null);
    const done = setTimeout(() => resolve(null), ms + 500);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        clearTimeout(done);
        resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracyM: Math.round(p.coords.accuracy) });
      },
      () => {
        clearTimeout(done);
        resolve(null);
      },
      { enableHighAccuracy: true, timeout: ms, maximumAge: 15_000 },
    );
  });
}

/**
 * One still from the front camera, 320 px, as a small JPEG data URL. Staff are told a photo is taken
 * (the browser also shows the camera is on); it is never kept on the phone.
 */
export async function takeSelfie(): Promise<string | undefined> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return undefined;
  let stream: MediaStream | null = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 640 } }, audio: false });
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
    // Let the exposure settle a moment.
    await new Promise((r) => setTimeout(r, 450));
    const side = Math.min(video.videoWidth, video.videoHeight) || 320;
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 320;
    canvas.getContext('2d')!.drawImage(video, (video.videoWidth - side) / 2, (video.videoHeight - side) / 2, side, side, 0, 0, 320, 320);
    for (const q of [0.62, 0.5, 0.4]) {
      const url = canvas.toDataURL('image/jpeg', q);
      if (url.length < 80_000) return url;
    }
    return undefined;
  } catch {
    return undefined;
  } finally {
    stream?.getTracks().forEach((t) => t.stop());
  }
}

/** The sticker's token from what the scanner read: the House link `…/r/<token>`, or the bare token. */
export function tokenFrom(code: string): string | null {
  const t = code.trim();
  const m = /\/r\/([A-Za-z0-9_-]{16,80})(?:[?#].*)?$/.exec(t);
  if (m) return m[1]!;
  return /^[A-Za-z0-9_-]{16,80}$/.test(t) ? t : null;
}

/** Fetch a private image (a scan photo) the way the House calls the API, and give back an object URL. */
export async function privateImage(path: string): Promise<string | null> {
  try {
    const res = await fetch(`/v1/admin${path}`, { headers: { 'x-reberon-client': 'admin' } });
    if (!res.ok) return null;
    return URL.createObjectURL(await res.blob());
  } catch {
    return null;
  }
}
