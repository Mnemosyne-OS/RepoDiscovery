/**
 * readCache — the last read, kept in this viewer's localStorage so that
 * opening the window twice in a minute does not spend the anonymous search
 * quota twice (10 a minute, doc 223 §2). A convenience only: a missing or
 * stale cache means one more read, never a wrong screen.
 *
 * The cache answers only for the SAME keyword lines and search settings it
 * was read with, and only while it is fresh. The star history is not in it:
 * the durable state owns that.
 */
import type { ReadResult } from './load';
import type { Settings } from './store';

export const READ_CACHE_KEY = 'mnemo-repo-discovery:last-read';
export const READ_FRESH_MS = 15 * 60_000;

export type CachedRead = Omit<ReadResult, 'history'>;

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** What a read depends on: the lines and the two search settings. */
export function readFingerprint(lines: string[], settings: Pick<Settings, 'windowDays' | 'minStars'>): string {
  return JSON.stringify([lines, settings.windowDays, settings.minStars]);
}

export function loadCachedRead(store: KeyValueStore | null, fingerprint: string, now: number): CachedRead | null {
  if (!store) return null;
  try {
    const raw = store.getItem(READ_CACHE_KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as { fp?: unknown; read?: CachedRead };
    if (c.fp !== fingerprint || !c.read || typeof c.read.at !== 'string') return null;
    const age = now - Date.parse(c.read.at);
    if (!(age >= 0 && age < READ_FRESH_MS)) return null;
    if (!Array.isArray(c.read.matched) || !Array.isArray(c.read.trendingCards) || !Array.isArray(c.read.lines)) return null;
    return c.read;
  } catch (err) {
    console.warn('[mnemo-repo-discovery] last read not reused', err);
    return null;
  }
}

export function storeCachedRead(store: KeyValueStore | null, fingerprint: string, read: ReadResult): void {
  if (!store) return;
  const { history: _history, ...rest } = read;
  void _history;
  try {
    store.setItem(READ_CACHE_KEY, JSON.stringify({ fp: fingerprint, read: rest }));
  } catch (err) {
    console.warn('[mnemo-repo-discovery] last read not cached', err);
  }
}

/** localStorage when the frame may use it, else null (private window, blocked storage). */
export function browserStore(): KeyValueStore | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch (err) {
    console.warn('[mnemo-repo-discovery] localStorage unavailable', err);
    return null;
  }
}
