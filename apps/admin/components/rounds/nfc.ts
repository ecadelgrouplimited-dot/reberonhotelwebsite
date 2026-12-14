'use client';

/**
 * NFC tags for critical checkpoints (Web NFC: Chrome on Android). The tag holds the sticker's link;
 * its factory serial number is what proves it was tapped — it can't be copied from a photo.
 */

interface Reading {
  serialNumber: string;
  message: { records: { recordType: string; data?: DataView }[] };
}
interface Ndef {
  scan(o?: { signal?: AbortSignal }): Promise<void>;
  write(m: { records: { recordType: string; data: string }[] }, o?: { signal?: AbortSignal }): Promise<void>;
  onreading: ((e: Reading) => void) | null;
  onreadingerror: (() => void) | null;
}
declare global {
  interface Window {
    NDEFReader?: new () => Ndef;
  }
}

export const nfcAvailable = () => typeof window !== 'undefined' && !!window.NDEFReader;

export interface TagRead {
  serial: string;
  url: string | null;
}

function withTag<T>(handle: (r: Ndef, e: Reading, signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    if (!window.NDEFReader) return reject(new Error('This phone cannot read NFC tags (use Chrome on Android)'));
    const ac = new AbortController();
    const reader = new window.NDEFReader();
    const stop = () => {
      clearTimeout(timer);
      ac.abort();
    };
    const timer = setTimeout(() => {
      stop();
      reject(new Error('No tag read. Hold the back of the phone against the tag.'));
    }, ms);
    reader.onreadingerror = () => {
      stop();
      reject(new Error('That tag could not be read'));
    };
    reader.onreading = (e) => {
      handle(reader, e, ac.signal).then(
        (v) => {
          stop();
          resolve(v);
        },
        (err) => {
          stop();
          reject(err as Error);
        },
      );
    };
    reader.scan({ signal: ac.signal }).catch(() => {
      stop();
      reject(new Error('Allow NFC for this site, and switch NFC on in the phone’s settings'));
    });
  });
}

export function readTag(ms = 20_000): Promise<TagRead> {
  return withTag(async (_r, e) => {
    const rec = e.message.records.find((x) => x.recordType === 'url' || x.recordType === 'absolute-url');
    return { serial: e.serialNumber, url: rec?.data ? new TextDecoder().decode(rec.data) : null };
  }, ms);
}

/** Write the sticker's link onto a tag and return its serial (to bind it to the checkpoint). */
export function writeTag(url: string, ms = 30_000): Promise<string> {
  return withTag(async (r, e, signal) => {
    if (!e.serialNumber) throw new Error('This tag has no serial number; use another one');
    await r.write({ records: [{ recordType: 'url', data: url }] }, { signal });
    return e.serialNumber;
  }, ms);
}
