/**
 * watch — the background watch of Repo Discovery (doc 223 §4.5, lot 4),
 * declared to the host's watch (doc 72, `main/watch/cartridgeWatch.ts`).
 *
 * Host behaviours read in its code on 2026-11-12, each shaping a rule here:
 *  - twelve targets at most, https only, one pass every `intervalMin`
 *    (5 min to 24 h), 5 s between two targets;
 *  - the ids already seen are kept PER URL, and the first pass of a URL
 *    announces nothing: a URL that changes is a silent pass;
 *  - only 429 and 503 put a host on pause; a 403 from GitHub's anonymous
 *    search quota is recorded as `HTTP_403` and shown;
 *  - the notification reads "N new — <target label>" with the first item's
 *    label under it, so a target's label is what the person sees.
 *
 * Changed in the host on 2026-11-12 (doc 72), after the cold review of doc
 * 223: a readable empty answer is a look, so a repository's first release
 * is news; a re-register with the same urls keeps the last pass's error. A
 * host from before keeps neither. The first release stays silent there, and
 * the cartridge keeps the last error itself (`WatchDates.failed`).
 *
 * Hence:
 *  - one target per keyword line, with a start date frozen for the month
 *    (`created:>` the first day of the previous month), sorted by stars,
 *    100 a page: a recomputed daily window would be a silent watch forever;
 *  - when the start date moves, the previous month's URL stays one more pass
 *    beside the new one, while the budget allows, so what arrived between
 *    two passes is not swallowed by the new URL's silent first sight;
 *  - one target per followed repository, on its releases;
 *  - ten searches per pass at most: the host sends its targets 5 s apart, so
 *    twelve searches fall inside one minute of GitHub's ten-a-minute quota;
 *  - a search page holds the 100 most starred: a line with more results only
 *    sees a newcomer once it outranks the 100th (`WATCH_PAGE`).
 *
 * Pure.
 */
import { isFullName } from './card';
import { buildSearchQ } from './search';

export const WATCH_TARGETS_MAX = 12;
export const WATCH_INTERVAL_MIN = 60;
export const RELEASES_PER_PAGE = 10;
/** One search page of the watch; a newcomer below its last entry is not seen. */
export const WATCH_PAGE = 100;
/** GitHub's anonymous search quota is ten a minute, and one pass spends its searches within one. */
export const SEARCHES_PER_PASS = 10;

export interface WatchSpec {
  mode: 'json';
  arrayPath: string;
  idField: string;
  labelField: string;
}

export interface WatchTarget {
  url: string;
  spec: WatchSpec;
  /** What the notification names: the keyword line, or `owner/repo`. */
  label: string;
}

/** The month's start date of the watch: the first day of the PREVIOUS month, UTC. */
export function watchAnchor(now: number): string {
  const d = new Date(now);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
}

/** The error of one pass, as the cartridge keeps it: the pass's instant and its code. */
export interface WatchFailure {
  at: string;
  code: string;
}

/** Kept in the durable state: the start dates and when the latest one took over. */
export interface WatchDates {
  anchor: string;
  /** The month before, still watched until a pass ran with both. */
  previous: string | null;
  /** ISO instant the anchor moved; a pass after it ends the overlap. */
  movedAt: string | null;
  /** The last pass's error, kept for a host that forgets it on registration. Absent: none seen. */
  failed?: WatchFailure;
}

/** What the host says of its last pass. */
export interface WatchRun {
  lastRunAt: string | null;
  lastError: string | null;
}

/**
 * The error of the newest pass: the host's, or the one the cartridge kept
 * for that same pass (a host from before 2026-11-12 clears it on every
 * registration). A newer pass makes the kept one stale.
 */
export function passError(run: WatchRun | null, kept: WatchFailure | null | undefined): string | null {
  if (run?.lastError) return run.lastError;
  return kept && run?.lastRunAt && kept.at === run.lastRunAt ? kept.code : null;
}

function nextFailure(run: WatchRun | null, kept: WatchFailure | undefined): WatchFailure | undefined {
  if (!run?.lastRunAt) return kept;
  if (run.lastError) return { at: run.lastRunAt, code: run.lastError };
  return kept && kept.at === run.lastRunAt ? kept : undefined;
}

/** The host's status with the pass error the cartridge kept, for the screen. */
export function shownStatus(status: WatchStatus | null, kept: WatchFailure | null | undefined): WatchStatus | null {
  return status ? { ...status, lastError: passError(status, kept) } : null;
}

/**
 * The start dates for this opening. A new month moves the anchor and keeps
 * the old one beside it; the old one goes once the host reports a pass that
 * ran after the move WITHOUT an error. A pass refused by the quota counts as
 * a run for the host, not as the overlap having served.
 */
export function nextWatchDates(prev: WatchDates | null, now: number, run: WatchRun | null): WatchDates {
  const anchor = watchAnchor(now);
  const failed = nextFailure(run, prev?.failed);
  const make = (d: { anchor: string; previous: string | null; movedAt: string | null }): WatchDates => (failed ? { ...d, failed } : d);
  if (!prev) return make({ anchor, previous: null, movedAt: null });
  if (prev.anchor !== anchor) {
    return make({ anchor, previous: prev.anchor, movedAt: new Date(now).toISOString() });
  }
  const lastRunAt = run?.lastRunAt ?? null;
  const served = !!prev.previous && !!prev.movedAt && !!lastRunAt
    && Date.parse(lastRunAt) > Date.parse(prev.movedAt) && !passError(run, prev.failed);
  const next = served ? make({ anchor, previous: null, movedAt: null }) : make({ anchor, previous: prev.previous, movedAt: prev.movedAt });
  return JSON.stringify(next) === JSON.stringify(prev) ? prev : next;
}

const SEARCH_SPEC: WatchSpec = { mode: 'json', arrayPath: 'items', idField: 'id', labelField: 'full_name' };
const RELEASE_SPEC: WatchSpec = { mode: 'json', arrayPath: '', idField: 'id', labelField: 'tag_name' };

export function searchWatchUrl(line: string, anchor: string, minStars: number): string {
  const params = new URLSearchParams({
    q: buildSearchQ({ words: line, createdAfter: anchor, minStars }),
    sort: 'stars',
    order: 'desc',
    per_page: '100',
  });
  return `https://api.github.com/search/repositories?${params.toString()}`;
}

export function releasesUrl(fullName: string): string {
  return `https://api.github.com/repos/${fullName}/releases?per_page=${RELEASES_PER_PAGE}`;
}

export interface WatchPlan {
  targets: WatchTarget[];
  /** Followed repositories the twelve targets left out, newest follow first. */
  unwatchedFollowed: string[];
  /** Keyword lines whose previous month could not be kept one more pass. */
  overlapDropped: number;
}

/**
 * Twelve targets, in this order: the keyword lines, then the followed
 * repositories, newest follow first, then the previous month's lines for the
 * overlap. Ten of them at most are searches (`SEARCHES_PER_PASS`): the
 * eleventh search of a pass would land in the same minute as the first and
 * be refused. What does not fit is counted, never silently dropped.
 */
export function planWatch(input: { lines: string[]; minStars: number; followed: string[]; dates: WatchDates }): WatchPlan {
  const targets: WatchTarget[] = [];
  let searches = 0;
  const room = () => WATCH_TARGETS_MAX - targets.length;
  const searchRoom = () => Math.min(room(), SEARCHES_PER_PASS - searches);
  const watched: string[] = [];
  for (const line of input.lines) {
    if (searchRoom() === 0) break;
    targets.push({ url: searchWatchUrl(line, input.dates.anchor, input.minStars), spec: SEARCH_SPEC, label: line });
    searches += 1;
    watched.push(line);
  }
  const followed = input.followed.filter(isFullName);
  const unwatchedFollowed: string[] = [];
  for (const name of [...followed].reverse()) {
    if (room() === 0) { unwatchedFollowed.push(name); continue; }
    targets.push({ url: releasesUrl(name), spec: RELEASE_SPEC, label: name });
  }
  let overlapDropped = 0;
  if (input.dates.previous) {
    for (const line of watched) {
      if (searchRoom() === 0) { overlapDropped += 1; continue; }
      targets.push({ url: searchWatchUrl(line, input.dates.previous, input.minStars), spec: SEARCH_SPEC, label: line });
      searches += 1;
    }
  }
  return { targets, unwatchedFollowed, overlapDropped };
}

export type ArrivalKind = 'repo' | 'release';

export interface Arrival {
  /** The host's inbox id: what "seen" clears. */
  id: string;
  kind: ArrivalKind;
  /** The keyword lines that brought it (one repository can answer two), or the followed `owner/repo`. */
  sources: string[];
  /** A new repository's `owner/repo`, or a release's tag. */
  label: string | null;
  at: string;
  /** The repository to open: the new one, or the followed one. Null when unknown. */
  fullName: string | null;
}

export interface WatchStatus {
  registered: boolean;
  targets: number;
  intervalMin: number;
  lastRunAt: string | null;
  lastError: string | null;
  unread: number;
}

/**
 * The host's inbox as arrivals. The kind is read from the source, never from
 * the label: a release tag can look like a name (`release/1.0`). A source
 * that is a current keyword line is a search; a followed repository, or any
 * other `owner/repo`, is a release (a repository followed no longer still
 * has its releases waiting). A removed keyword line shaped like a name is the
 * one case read wrong. One repository found by two lines is the host's two
 * entries with one id: it is shown once, with both lines. An item the host
 * wrote without an id is left out.
 */
export function readArrivals(
  answer: unknown,
  followed: ReadonlySet<string>,
  lines: readonly string[] = [],
): { arrivals: Arrival[]; status: WatchStatus | null } {
  const a = (answer && typeof answer === 'object' ? answer : {}) as { items?: unknown; status?: unknown };
  const lineSet = new Set(lines.map(l => l.toLowerCase()));
  const arrivals: Arrival[] = [];
  const byKey = new Map<string, Arrival>();
  for (const raw of Array.isArray(a.items) ? a.items : []) {
    const it = (raw && typeof raw === 'object' ? raw : {}) as { id?: unknown; label?: unknown; source?: unknown; at?: unknown };
    if (typeof it.id !== 'string' || !it.id || typeof it.source !== 'string') continue;
    const label = typeof it.label === 'string' && it.label ? it.label : null;
    const src = it.source.toLowerCase();
    const release = followed.has(src) || (isFullName(it.source) && !lineSet.has(src));
    const kind: ArrivalKind = release ? 'release' : 'repo';
    const same = byKey.get(`${kind}:${it.id}`);
    if (same) {
      if (!same.sources.includes(it.source)) same.sources.push(it.source);
      continue;
    }
    const arrival: Arrival = {
      id: it.id,
      kind,
      sources: [it.source],
      label,
      at: typeof it.at === 'string' ? it.at : '',
      fullName: release ? (isFullName(it.source) ? it.source : null) : label && isFullName(label) ? label : null,
    };
    byKey.set(`${kind}:${it.id}`, arrival);
    arrivals.push(arrival);
  }
  const s = a.status as Partial<WatchStatus> | null | undefined;
  const status: WatchStatus | null = s && typeof s === 'object'
    ? {
      registered: s.registered === true,
      targets: typeof s.targets === 'number' ? s.targets : 0,
      intervalMin: typeof s.intervalMin === 'number' ? s.intervalMin : 0,
      lastRunAt: typeof s.lastRunAt === 'string' ? s.lastRunAt : null,
      lastError: typeof s.lastError === 'string' ? s.lastError : null,
      unread: typeof s.unread === 'number' ? s.unread : arrivals.length,
    }
    : null;
  return { arrivals, status };
}
