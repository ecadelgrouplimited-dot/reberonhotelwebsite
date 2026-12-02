'use client';

import { useEffect, useRef } from 'react';
import { normalizeBarcode } from '@reberon/contracts';

/**
 * Barcode scanners (ADR-057).
 *
 * A USB or Bluetooth scanner is a keyboard: it "types" the code in a few milliseconds and presses
 * Enter. People can't type that fast, so a burst of keys less than GAP_MS apart that ends in
 * Enter is a scan — wherever focus is. If the burst landed in a text field (the customer's name,
 * a note), the field gets its old text back, so a scan never leaves digits in the wrong place.
 *
 * Fields made for barcodes carry `data-scan-field`: there the scan stays in the field and the
 * field's own Enter handles it.
 */

const GAP_MS = 45; // between keys of a scan (scanners: 1–20 ms; people: 80 ms and up)
const END_MS = 120; // from the last key to Enter
const MIN_LEN = 4;

type Snapshot = { el: HTMLInputElement | HTMLTextAreaElement; value: string; start: number | null; end: number | null };

const isTextField = (el: EventTarget | null): el is HTMLInputElement | HTMLTextAreaElement =>
  (el instanceof HTMLInputElement && /^(text|search|tel|number|email|url|password|)$/.test(el.type)) ||
  el instanceof HTMLTextAreaElement;

/** Put a React-controlled field back to how it was (React listens for the input event). */
function restore(s: Snapshot) {
  const proto = s.el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(s.el, s.value);
  s.el.dispatchEvent(new Event('input', { bubbles: true }));
  try {
    if (s.start !== null) s.el.setSelectionRange(s.start, s.end ?? s.start);
  } catch {
    /* number fields have no selection */
  }
}

// One listener for the whole app; the newest screen or dialog that listens gets the scan
// (an open "New item" dialog takes it before the POS behind it).
const stack: { current: (code: string) => void }[] = [];
let listening = false;

/**
 * Outside text fields the House has single-key shortcuts (N = new bill, digits…), and a scan is
 * letters and digits too. So while something listens for scans, a key pressed outside a field is
 * held back for a moment: if more keys follow at scanner speed it was a scan and they're dropped;
 * otherwise the key is replayed as it was, 80 ms late, which nobody notices.
 */
const HOLD_MS = 80;
const NO_SUFFIX_MIN = 6; // a scanner set up without Enter: a burst this long, then silence

const isField = (el: EventTarget | null) =>
  el instanceof Element && !!el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]');

function listen() {
  if (listening) return;
  listening = true;
  let buf = '';
  let last = 0;
  let snap: Snapshot | null = null;
  let held: { target: EventTarget; init: KeyboardEventInit }[] = [];
  let timer = 0;
  const replayed = new WeakSet<Event>();

  const deliver = (raw: string) => {
    const code = normalizeBarcode(raw);
    if (code.length >= MIN_LEN) stack[stack.length - 1]?.current(code);
  };
  const release = () => {
    window.clearTimeout(timer);
    const keys = held;
    held = [];
    for (const h of keys) {
      const ev = new KeyboardEvent('keydown', { ...h.init, bubbles: true, cancelable: true, composed: true });
      replayed.add(ev);
      h.target.dispatchEvent(ev);
    }
  };
  const onSilence = () => {
    // Every key of a long burst was held (so none reached a field): a scanner without Enter.
    if (held.length >= NO_SUFFIX_MIN && held.length === buf.length) {
      held = [];
      const code = buf;
      buf = '';
      snap = null;
      deliver(code);
      return;
    }
    release();
  };

  window.addEventListener(
    'keydown',
    (e: KeyboardEvent) => {
      if (replayed.has(e)) return;
      if (!stack.length || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) {
        if (held.length) release();
        return;
      }
      const t = e.target as HTMLElement | null;
      if (t?.closest?.('[data-scan-field]')) return; // a barcode field takes its own scans
      // When the key arrived, not when we got to it: a busy page (a slow till redrawing after the
      // first digit) must not split one scan into two.
      const now = e.timeStamp || performance.now();
      const gap = now - last;

      if (e.key === 'Enter' || e.key === 'Tab') {
        const scanned = buf.length >= MIN_LEN && gap <= END_MS;
        const code = buf;
        const s = snap;
        buf = '';
        snap = null;
        if (!scanned) {
          if (held.length) release(); // the held key first, then this Enter, in order
          return;
        }
        window.clearTimeout(timer);
        held = [];
        e.preventDefault(); // no form submit, no focus jump
        e.stopImmediatePropagation();
        if (s && s.el === t) restore(s);
        deliver(code);
        return;
      }
      if (e.key === 'Shift') return; // scanners press Shift for capitals
      if (e.key.length !== 1 || e.key === ' ') {
        if (held.length) release();
        return;
      }
      if (gap > GAP_MS || !buf) {
        if (held.length) release();
        buf = '';
        // Before the first key of what may be a scan lands, remember the field as it was.
        snap = isTextField(t) ? { el: t, value: t.value, start: t.selectionStart, end: t.selectionEnd } : null;
      }
      buf += e.key;
      last = now;
      if (!isField(t)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        held.push({ target: t ?? document.body, init: { key: e.key, code: e.code, shiftKey: e.shiftKey, repeat: e.repeat } });
        window.clearTimeout(timer);
        timer = window.setTimeout(onSilence, HOLD_MS);
      }
    },
    // Capture on window: before any other handler (shortcuts, search boxes' own Enter).
    true,
  );
}

export function useBarcodeScanner(onScan: (code: string) => void, { enabled = true }: { enabled?: boolean } = {}) {
  const cb = useRef(onScan);
  cb.current = onScan;

  useEffect(() => {
    if (!enabled) return;
    listen();
    const entry = { get current() { return cb.current; } };
    stack.push(entry);
    return () => {
      const i = stack.lastIndexOf(entry);
      if (i >= 0) stack.splice(i, 1);
    };
  }, [enabled]);
}

// ── Feedback: a short beep, like a supermarket till ──

let ctx: AudioContext | null = null;

export function scanBeep(kind: 'ok' | 'unknown' | 'error' = 'ok') {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx ??= new AC();
    if (ctx.state === 'suspended') void ctx.resume();
    const tones = kind === 'ok' ? [1760] : kind === 'unknown' ? [660, 440] : [220];
    tones.forEach((f, i) => {
      const o = ctx!.createOscillator();
      const g = ctx!.createGain();
      const t0 = ctx!.currentTime + i * 0.13;
      o.type = kind === 'ok' ? 'square' : 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.12, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + (kind === 'ok' ? 0.08 : 0.12));
      o.connect(g).connect(ctx!.destination);
      o.start(t0);
      o.stop(t0 + 0.15);
    });
  } catch {
    /* sound is a nicety */
  }
  try {
    navigator.vibrate?.(kind === 'ok' ? 40 : [60, 40, 60]);
  } catch {
    /* no vibration */
  }
}

/** Index barcodes → products, so a scan resolves instantly and offline. */
export function barcodeIndex<T>(items: T[], codes: (t: T) => { code: string; packQuantity: number }[]) {
  const map = new Map<string, { item: T; pack: number }[]>();
  for (const it of items) {
    for (const b of codes(it)) {
      const list = map.get(b.code) ?? [];
      list.push({ item: it, pack: b.packQuantity });
      map.set(b.code, list);
    }
  }
  return map;
}
