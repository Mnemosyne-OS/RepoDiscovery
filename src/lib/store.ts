/**
 * store — what Repo Discovery keeps between two openings, in the host's
 * mirror of the cartridge state (doc 73: `state.get` / `state.set`, ungated,
 * 256 KB, survives the frame's origin changing).
 *
 *  - the keyword lines, as the person typed them;
 *  - the settings (window, star floor, off-filter channel);
 *  - the repositories passed (they never come back) and kept (with a note);
 *  - the star history that gives the gap speed (§3.3).
 *
 * One byte budget over the WHOLE state. When it overflows, the history gives
 * way first, then the oldest passed names. Kept repositories and their notes
 * never do: a state they alone overflow is refused, and the screen says so.
 *
 * A state that cannot be read is NOT an empty one: the caller shows the error
 * and writes nothing over it.
 *
 * Pure, except `loadSaved` / `createSaver`, which take the host call injected.
 */
import { countOrNull, isFullName } from './card';
import type { HostInvoke } from './invoke';
import { trimHistory, type Sighting, type StarHistory, type Velocity } from './velocity';
import { DEFAULT_MIN_STARS, DEFAULT_WINDOW_DAYS } from './search';
import { DEFAULT_OFF_FILTER_EVERY, DEFAULT_OFF_FILTER_PER_DAY } from './deck';
import type { WatchDates } from './watch';

/** The host refuses above 256 KiB (`TOO_LARGE`); a margin stays for its envelope. */
export const STATE_MAX_BYTES = 250_000;
/** Names passed are remembered up to this many; the oldest go first. */
export const PASSED_CAP = 5_000;
/**
 * A note longer than this is cut: the screen's field has the same limit. It
 * is sized so the longest chronicle still fits under the host's re-chunk
 * (memory.ts CHRONICLE_LIMIT), where the note is never cut.
 */
export const NOTE_MAX_CHARS = 800;
/** Chronicle ids waiting to be forgotten, at most this many are remembered. */
export const TO_FORGET_CAP = 500;
export const HOST_TIMEOUT_MS = 20_000;
/**
 * A removal from the kept list waits this long before it happens, with
 * « Undo » on screen: a removal takes the note and the chronicle with it
 * (doc 223 §17, choice 2).
 */
export const REMOVE_UNDO_MS = 5_000;

export interface Settings {
  windowDays: number;
  minStars: number;
  offFilter: boolean;
  offFilterPerDay: number;
  every: number;
  /**
   * The background watch (lot 4): off until the first follow, so the first
   * opening asks no permission before any gesture (doc 223 §17, choice 3).
   */
  watch: boolean;
}

export interface KeptRepo {
  fullName: string;
  keptAt: string;
  note: string;
  /**
   * A model answer the person chose to keep, apart from the note: it was fed
   * by a stranger's README, so it never enters « My note » nor the chronicle,
   * which has no PromptShield (doc 223 §17, choice 5). Capped like the note.
   */
  modelAnswer?: string;
  description: string | null;
  language: string | null;
  license: string | null;
  /** Stars and speed on the day it was kept, as they were that day (never refreshed). */
  stars: number | null;
  velocity: Velocity;
  offFilter: boolean;
  /** The keyword lines that found it; empty for an off-filter card. */
  matchedBy: string[];
  /** Its chronicle in the app's sandbox vault (lot 3). Absent: never tried. */
  memory?: MemoryState;
}

/**
 * - `pending`: a write is on its way.
 * - `written`: the chronicle holds the current note; `id` forgets it.
 * - `no-id`: written, but the host gave no id, so it can never be forgotten
 *   from here. Said on screen, never stored as 0.
 * - `stale`: an older chronicle (`id`) is in memory, the last rewrite failed.
 * - `failed`: nothing of this repository is in memory.
 */
export type MemoryState =
  | { status: 'pending'; id: number | null }
  | { status: 'written'; id: number }
  | { status: 'no-id' }
  | { status: 'stale'; id: number; code: string }
  | { status: 'failed'; code: string };

export interface Saved {
  v: 1;
  keywords: string;
  settings: Settings;
  /** Lower-cased `owner/repo`, oldest first. */
  passed: string[];
  /** Newest first. */
  kept: KeptRepo[];
  history: StarHistory;
  /**
   * Chronicle ids to forget: a repository removed or undone, the older
   * chronicle of a rewritten note. Kept until the host says they are gone,
   * so a refused or failed forget is retried, never lost.
   */
  toForget: number[];
  /** `owner/repo` followed for their releases (lot 4), oldest first. */
  followed: string[];
  /** The watch's start dates (lot 4); null before the first registration. */
  watchDates: WatchDates | null;
}

export const DEFAULT_SETTINGS: Settings = {
  windowDays: DEFAULT_WINDOW_DAYS,
  minStars: DEFAULT_MIN_STARS,
  offFilter: true,
  offFilterPerDay: DEFAULT_OFF_FILTER_PER_DAY,
  every: DEFAULT_OFF_FILTER_EVERY,
  watch: false,
};

/** No keyword is shipped: with none, the first screen is the trending deck alone. */
export const defaultSaved = (): Saved => ({
  v: 1, keywords: '', settings: { ...DEFAULT_SETTINGS }, passed: [], kept: [], history: {}, toForget: [], followed: [], watchDates: null,
});

/** Followed repositories at most: twelve watch targets, ten of them for keyword lines at most. */
export const FOLLOWED_CAP = 50;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function readWatchDates(raw: unknown): WatchDates | null {
  if (!raw || typeof raw !== 'object') return null;
  const w = raw as { anchor?: unknown; previous?: unknown; movedAt?: unknown; failed?: unknown };
  if (typeof w.anchor !== 'string' || !DAY.test(w.anchor)) return null;
  const previous = typeof w.previous === 'string' && DAY.test(w.previous) ? w.previous : null;
  const movedAt = typeof w.movedAt === 'string' && Number.isFinite(Date.parse(w.movedAt)) ? w.movedAt : null;
  const dates: WatchDates = { anchor: w.anchor, previous: previous && movedAt ? previous : null, movedAt: previous && movedAt ? movedAt : null };
  const f = (w.failed && typeof w.failed === 'object' ? w.failed : {}) as { at?: unknown; code?: unknown };
  if (typeof f.at === 'string' && Number.isFinite(Date.parse(f.at)) && typeof f.code === 'string' && f.code) {
    dates.failed = { at: f.at, code: f.code.slice(0, 120) };
  }
  return dates;
}

const positiveId = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;

/** A memory state read back; a `pending` one from an earlier opening never finished, so it is retried. */
function readMemory(raw: unknown): MemoryState | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const m = raw as { status?: unknown; id?: unknown; code?: unknown };
  const code = typeof m.code === 'string' ? m.code : 'UNKNOWN';
  switch (m.status) {
    case 'written':
      return positiveId(m.id) ? { status: 'written', id: m.id } : undefined;
    case 'no-id':
      return { status: 'no-id' };
    case 'stale':
      return positiveId(m.id) ? { status: 'stale', id: m.id, code } : { status: 'failed', code };
    case 'failed':
      return { status: 'failed', code };
    case 'pending':
      return positiveId(m.id) ? { status: 'stale', id: m.id, code: 'INTERRUPTED' } : { status: 'failed', code: 'INTERRUPTED' };
    default:
      return undefined;
  }
}

const intIn = (v: unknown, lo: number, hi: number, fallback: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

export function readSettings(raw: unknown): Settings {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Partial<Settings>;
  return {
    windowDays: intIn(s.windowDays, 1, 365, DEFAULT_SETTINGS.windowDays),
    minStars: intIn(s.minStars, 0, 100_000, DEFAULT_SETTINGS.minStars),
    offFilter: typeof s.offFilter === 'boolean' ? s.offFilter : DEFAULT_SETTINGS.offFilter,
    offFilterPerDay: intIn(s.offFilterPerDay, 1, 1_000_000, DEFAULT_SETTINGS.offFilterPerDay),
    every: intIn(s.every, 2, 50, DEFAULT_SETTINGS.every),
    watch: typeof s.watch === 'boolean' ? s.watch : DEFAULT_SETTINGS.watch,
  };
}

const VELOCITY_KINDS = new Set(['trending', 'newborn', 'gap', 'unknown']);

function readVelocity(v: unknown): Velocity {
  const o = (v && typeof v === 'object' ? v : {}) as { kind?: unknown; perDay?: unknown };
  if (typeof o.kind === 'string' && VELOCITY_KINDS.has(o.kind) && (o.kind === 'unknown' || typeof o.perDay === 'number')) {
    return v as Velocity;
  }
  return { kind: 'unknown', reason: 'NO_COUNT' };
}

function readKept(raw: unknown): KeptRepo | null {
  if (!raw || typeof raw !== 'object') return null;
  const k = raw as Record<string, unknown>;
  if (!isFullName(k.fullName) || typeof k.keptAt !== 'string') return null;
  const text = (v: unknown) => (typeof v === 'string' ? v : null);
  const memory = readMemory(k.memory);
  return {
    ...(memory ? { memory } : {}),
    fullName: k.fullName,
    keptAt: k.keptAt,
    note: typeof k.note === 'string' ? k.note.slice(0, NOTE_MAX_CHARS) : '',
    ...(typeof k.modelAnswer === 'string' && k.modelAnswer.trim() ? { modelAnswer: k.modelAnswer.slice(0, NOTE_MAX_CHARS) } : {}),
    description: text(k.description),
    language: text(k.language),
    license: text(k.license),
    stars: countOrNull(k.stars),
    velocity: readVelocity(k.velocity),
    offFilter: k.offFilter === true,
    matchedBy: Array.isArray(k.matchedBy) ? k.matchedBy.filter((x): x is string => typeof x === 'string') : [],
  };
}

function readHistory(raw: unknown): StarHistory {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: StarHistory = {};
  for (const [key, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const ok = list.filter(
      (s): s is Sighting =>
        !!s && typeof s === 'object' && countOrNull((s as Sighting).stars) !== null && Number.isFinite(Date.parse((s as Sighting).at)),
    );
    if (ok.length) out[key] = ok.slice(-2);
  }
  return out;
}

/** A saved state as written by an earlier build or by nobody: anything unknown falls back, field by field. */
export function readSaved(raw: unknown): Saved {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const kept: KeptRepo[] = [];
  const seen = new Set<string>();
  for (const k of Array.isArray(s.kept) ? s.kept : []) {
    const r = readKept(k);
    if (!r || seen.has(r.fullName.toLowerCase())) continue;
    seen.add(r.fullName.toLowerCase());
    kept.push(r);
  }
  const passed = [...new Set((Array.isArray(s.passed) ? s.passed : []).filter((p): p is string => typeof p === 'string').map(p => p.toLowerCase()))];
  return {
    v: 1,
    keywords: typeof s.keywords === 'string' ? s.keywords : '',
    settings: readSettings(s.settings),
    passed: passed.slice(-PASSED_CAP),
    kept,
    history: readHistory(s.history),
    toForget: [...new Set((Array.isArray(s.toForget) ? s.toForget : []).filter(positiveId))].slice(-TO_FORGET_CAP),
    followed: dedupeNames((Array.isArray(s.followed) ? s.followed : []).filter(isFullName)).slice(-FOLLOWED_CAP),
    watchDates: readWatchDates(s.watchDates),
  };
}

export const stateBytes = (s: Saved): number => new TextEncoder().encode(JSON.stringify(s)).length;

/**
 * What gave way to fit: `history` (sightings, so some gap speeds start over)
 * or `passed` (old passed names, which can then come back in the deck, and
 * the screen says so).
 */
export type Trimmed = false | 'history' | 'passed';

export type Fit = { ok: true; saved: Saved; trimmed: Trimmed } | { ok: false; reason: 'TOO_LARGE'; bytes: number };

/**
 * The state that will be written, inside the budget. The history gives way
 * first, then the oldest passed names; kept repositories and notes never do.
 */
export function fitSaved(saved: Saved, now: number, maxBytes = STATE_MAX_BYTES): Fit {
  if (stateBytes(saved) <= maxBytes) return { ok: true, saved, trimmed: false };
  const withoutHistory = { ...saved, history: {} };
  const room = maxBytes - stateBytes(withoutHistory);
  if (room >= 2) {
    return { ok: true, saved: { ...saved, history: trimHistory(saved.history, now, room) }, trimmed: 'history' };
  }
  let passed = saved.passed;
  while (passed.length > 0) {
    passed = passed.slice(Math.max(1, Math.floor(passed.length / 4)));
    const candidate = { ...withoutHistory, passed };
    if (stateBytes(candidate) <= maxBytes) return { ok: true, saved: candidate, trimmed: 'passed' };
  }
  const bare = { ...withoutHistory, passed: [] };
  const bytes = stateBytes(bare);
  return bytes <= maxBytes ? { ok: true, saved: bare, trimmed: 'passed' } : { ok: false, reason: 'TOO_LARGE', bytes };
}

/** Throws when the host cannot read the state: the caller must not treat it as empty. */
export async function loadSaved(invoke: HostInvoke): Promise<Saved> {
  const answer = (await invoke('state.get', undefined, HOST_TIMEOUT_MS)) as { state?: unknown } | null;
  return readSaved(answer?.state ?? null);
}

/**
 * Writes one at a time, the newest state wins. A write asked while another
 * is in flight waits for it, and only the LAST state asked meanwhile is sent:
 * two quick gestures can never land in the wrong order.
 */
export function createSaver(invoke: HostInvoke, now: () => number = Date.now) {
  let running: Promise<void> | null = null;
  let next: Saved | null = null;
  let lastError: string | null = null;
  let lastTrimmed: Trimmed = false;

  async function drain(): Promise<void> {
    while (next) {
      const s = next;
      next = null;
      const fit = fitSaved(s, now());
      if (!fit.ok) {
        lastError = fit.reason;
        continue;
      }
      try {
        await invoke('state.set', { state: fit.saved }, HOST_TIMEOUT_MS);
        lastError = null;
        lastTrimmed = fit.trimmed;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        console.error('[mnemo-repo-discovery] state not written', lastError);
      }
    }
  }

  return {
    save(s: Saved): Promise<void> {
      next = s;
      if (!running) {
        running = drain().finally(() => {
          running = null;
        });
      }
      return running;
    },
    /** The last write's refusal (`TOO_LARGE`, a host error), or null after a good write. */
    error: () => lastError,
    /** What the last good write left out to fit. */
    trimmed: () => lastTrimmed,
  };
}

export function withPassed(saved: Saved, fullName: string): Saved {
  const k = fullName.toLowerCase();
  if (saved.passed.includes(k)) return saved;
  return { ...saved, passed: [...saved.passed, k].slice(-PASSED_CAP) };
}

export function withKept(saved: Saved, repo: KeptRepo): Saved {
  const k = repo.fullName.toLowerCase();
  return { ...saved, kept: [repo, ...saved.kept.filter(r => r.fullName.toLowerCase() !== k)] };
}

/** Undo of a pass or a keep: the repository becomes new again. */
export function withoutDecision(saved: Saved, fullName: string): Saved {
  const k = fullName.toLowerCase();
  return {
    ...saved,
    passed: saved.passed.filter(p => p !== k),
    kept: saved.kept.filter(r => r.fullName.toLowerCase() !== k),
  };
}

export function withNote(saved: Saved, fullName: string, note: string): Saved {
  const k = fullName.toLowerCase();
  return {
    ...saved,
    kept: saved.kept.map(r => (r.fullName.toLowerCase() === k ? { ...r, note: note.slice(0, NOTE_MAX_CHARS) } : r)),
  };
}

/** Keep a model answer apart from the note; an empty text takes it away. */
export function withModelAnswer(saved: Saved, fullName: string, answer: string): Saved {
  const k = fullName.toLowerCase();
  const text = answer.trim().slice(0, NOTE_MAX_CHARS);
  return {
    ...saved,
    kept: saved.kept.map(r => {
      if (r.fullName.toLowerCase() !== k) return r;
      const { modelAnswer: _old, ...rest } = r;
      return text ? { ...rest, modelAnswer: text } : rest;
    }),
  };
}

export function withMemory(saved: Saved, fullName: string, memory: MemoryState): Saved {
  const k = fullName.toLowerCase();
  return { ...saved, kept: saved.kept.map(r => (r.fullName.toLowerCase() === k ? { ...r, memory } : r)) };
}

/** The chronicle id a kept repository holds in memory, whatever its state. */
export function memoryIdOf(r: KeptRepo | undefined): number | null {
  const m = r?.memory;
  if (!m) return null;
  return m.status === 'written' || m.status === 'stale' ? m.id : m.status === 'pending' ? m.id : null;
}

export function withToForget(saved: Saved, ids: (number | null)[]): Saved {
  const add = ids.filter(positiveId);
  if (!add.length) return saved;
  return { ...saved, toForget: [...new Set([...saved.toForget, ...add])].slice(-TO_FORGET_CAP) };
}

export function withoutToForget(saved: Saved, ids: number[]): Saved {
  const gone = new Set(ids);
  return { ...saved, toForget: saved.toForget.filter(id => !gone.has(id)) };
}

export const keptOf = (saved: Saved, fullName: string): KeptRepo | undefined =>
  saved.kept.find(r => r.fullName.toLowerCase() === fullName.toLowerCase());

function dedupeNames(names: string[]): string[] {
  const seen = new Set<string>();
  return names.filter(n => {
    const k = n.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export const isFollowed = (saved: Saved, fullName: string): boolean =>
  saved.followed.some(n => n.toLowerCase() === fullName.toLowerCase());

/**
 * Follow a repository for its releases; the newest follow goes last. The
 * first follow (none followed before) turns the watch on: following asks for
 * releases, and the watch is what reads them. A watch the person turns off
 * stays off while at least one repository is followed; once none is, the
 * next follow turns it on again.
 */
export function withFollow(saved: Saved, fullName: string): Saved {
  if (!isFullName(fullName) || isFollowed(saved, fullName)) return saved;
  const first = saved.followed.length === 0;
  return {
    ...saved,
    followed: [...saved.followed, fullName].slice(-FOLLOWED_CAP),
    settings: first && !saved.settings.watch ? { ...saved.settings, watch: true } : saved.settings,
  };
}

export function withoutFollow(saved: Saved, fullName: string): Saved {
  const k = fullName.toLowerCase();
  return { ...saved, followed: saved.followed.filter(n => n.toLowerCase() !== k) };
}

/** Lower-cased names already decided, for the deck. */
export function decided(saved: Saved): Set<string> {
  return new Set([...saved.passed, ...saved.kept.map(r => r.fullName.toLowerCase())]);
}
