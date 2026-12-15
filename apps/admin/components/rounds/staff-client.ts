import type { RoundsClient } from './client';

/**
 * Calls for the PIN sign-in page. A scan made without signal is kept on the phone (with its photo)
 * and sent when the connection is back; the server records it once. The last answer for each
 * checkpoint is kept, so a known sticker still opens offline.
 */

export class StaffError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
/** Kept on the phone, to be sent later. */
export class StaffQueued extends Error {}

const QUEUE = 'rb.staff.queue';
const CACHE = 'rb.staff.cache.';

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: { 'x-reberon-client': 'staff', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new StaffError(0, 'OFFLINE', 'No connection');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !url.endsWith('/login') && !url.endsWith('/me')) window.dispatchEvent(new Event('rb:staff-signed-out'));
    throw new StaffError(res.status, data.code ?? 'ERROR', data.detail ?? 'Something went wrong');
  }
  return data as T;
}

export const staffApi = {
  /** Straight to the server, nothing kept on the phone (pay, PIN, leave). */
  get: <T>(path: string) => call<T>('GET', `/v1/staff${path}`),
  post: <T>(path: string, body?: unknown) => call<T>('POST', `/v1/staff${path}`, body ?? {}),
  del: <T>(path: string) => call<T>('DELETE', `/v1/staff${path}`),
  me: <T>() => call<T>('GET', '/v1/staff/me'),
  login: <T>(employeeNumber: string, pin: string) => call<T>('POST', '/v1/staff/login', { employeeNumber, pin }),
  logout: async () => {
    await call('POST', '/v1/staff/logout', {}).catch(() => undefined);
    // The next person to use this phone must not see anything of this one.
    Object.keys(localStorage).filter((k) => k.startsWith(CACHE)).forEach((k) => localStorage.removeItem(k));
    navigator.serviceWorker?.controller?.postMessage('clear');
  },
};

const readQueue = (): unknown[] => {
  try {
    return JSON.parse(localStorage.getItem(QUEUE) ?? '[]') as unknown[];
  } catch {
    return [];
  }
};
const writeQueue = (q: unknown[]) => {
  try {
    localStorage.setItem(QUEUE, JSON.stringify(q));
    window.dispatchEvent(new Event('rb:staff-queue'));
    return true;
  } catch {
    return false; // storage full
  }
};
export const queuedCount = () => readQueue().length;

/** Send what waited. Refused scans (not a connection problem) are dropped with their reason. */
export async function flushQueue(): Promise<{ sent: number; refused: string[] }> {
  let sent = 0;
  const refused: string[] = [];
  for (;;) {
    const q = readQueue();
    if (!q.length) break;
    try {
      await call('POST', '/v1/staff/rounds/scans', q[0]);
      sent++;
    } catch (e) {
      const err = e as StaffError;
      if (err.status === 0 || err.status === 401 || err.status >= 500 || err.status === 429) break;
      refused.push(err.message);
    }
    writeQueue(readQueue().slice(1));
  }
  return { sent, refused };
}

export const staffClient: RoundsClient = {
  staff: true,
  async get<T>(path: string) {
    const key = CACHE + path;
    try {
      const data = await call<T>('GET', `/v1/staff${path}`);
      try {
        localStorage.setItem(key, JSON.stringify(data));
      } catch {
        /* cache only */
      }
      return data;
    } catch (e) {
      if ((e as StaffError).status === 0) {
        const saved = localStorage.getItem(key);
        if (saved) return JSON.parse(saved) as T;
      }
      throw e;
    }
  },
  async post<T>(path: string, body?: unknown) {
    try {
      return await call<T>('POST', `/v1/staff${path}`, body);
    } catch (e) {
      if ((e as StaffError).status === 0 && path === '/rounds/scans') {
        if (!writeQueue([...readQueue(), body])) throw new Error('No connection, and the phone is full. Try again where there is signal.');
        throw new StaffQueued('Saved on this phone');
      }
      throw e;
    }
  },
};
