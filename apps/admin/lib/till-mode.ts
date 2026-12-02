'use client';
/**
 * Till mode: this screen becomes a dedicated till — the POS, full screen, nothing else of the
 * House on view or reachable. Kept on this device (it survives reloads and restarts); leaving it
 * needs the person's PIN or password (POST /auth/me/verify).
 *
 * The House Desktop listens for `rb:till` to make its window full screen and refuse to close.
 */
import { useSyncExternalStore } from 'react';

const KEY = 'rb-till';
const EVENT = 'rb:till';

export interface TillMode {
  /** The outlet the till opened on. */
  outlet: string;
  since: string;
  /** 'till' sells; 'kitchen' is the kitchen/bar screen (the order queue only). */
  screen?: 'till' | 'kitchen';
}

function read(): TillMode | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as TillMode) : null;
  } catch {
    return null;
  }
}

let snapshot: TillMode | null | undefined;
const get = () => (snapshot === undefined ? (snapshot = read()) : snapshot);
const subscribe = (fn: () => void) => {
  const on = () => {
    snapshot = read();
    fn();
  };
  window.addEventListener(EVENT, on);
  window.addEventListener('storage', on);
  return () => {
    window.removeEventListener(EVENT, on);
    window.removeEventListener('storage', on);
  };
};

export function useTillMode(): TillMode | null {
  return useSyncExternalStore(subscribe, get, () => null);
}

function announce(value: TillMode | null) {
  snapshot = value;
  window.dispatchEvent(new CustomEvent(EVENT, { detail: value }));
}

/** Call from a click (browsers only allow full screen from a gesture). */
export function enterTill(outlet: string, screen: 'till' | 'kitchen' = 'till') {
  const value: TillMode = { outlet, since: new Date().toISOString(), screen };
  try {
    localStorage.setItem(KEY, JSON.stringify(value));
  } catch {
    /* private mode: still on for this page */
  }
  announce(value);
  goFullScreen();
}

export function exitTill() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nothing kept */
  }
  announce(null);
  if (!process.env.NEXT_PUBLIC_DESKTOP && document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
}

/** Browser full screen (the desktop app does its own, through `rb:till`). */
export function goFullScreen() {
  if (process.env.NEXT_PUBLIC_DESKTOP || document.fullscreenElement) return;
  void document.documentElement.requestFullscreen?.().catch(() => undefined);
}

/** On start: tell the desktop again (it keeps its own copy, but this is the source). */
export function reannounceTill() {
  const t = read();
  if (t) window.dispatchEvent(new CustomEvent(EVENT, { detail: t }));
}
