/**
 * velocity — how fast a repository gains stars, from three named sources
 * (doc 223 §3). The three are never blended into one number: the card says
 * which one it shows.
 *
 * Measured on 2026-11-11 (doc 223 §2):
 *  - GitHub no longer shows WHEN a third-party repository got its stars
 *    (REST 404, GraphQL returns no date), so there is no per-repo curve to
 *    read. Speed is either GitHub's own trending number, an average since
 *    birth, or the gap between two counts this app saw itself.
 *  - meta/astryx gained +2 in 5 min 38 s on a day GitHub announced +2 842:
 *    a speed taken over a few minutes means nothing, hence MIN_GAP_MS.
 *
 * Pure: no I/O, no clock. `now` is always passed in.
 */

export const DAY_MS = 24 * 60 * 60_000;

/** Two counts closer than this give no speed (§3.3). */
export const MIN_GAP_MS = 60 * 60_000;

/** Older than this, a repository is not a newborn and gets no birth average (§3.2). */
export const NEWBORN_MAX_AGE_DAYS = 30;

export type TrendingPeriod = 'today' | 'this week' | 'this month';

const PERIOD_DAYS: Record<TrendingPeriod, number> = {
  today: 1,
  'this week': 7,
  'this month': 30,
};

export type UnknownReason =
  | 'FIRST_SIGHT' // one count only: the next pass will tell
  | 'TOO_SOON' // two counts, less than MIN_GAP_MS apart
  | 'NO_COUNT' // the source gave no star count
  | 'BAD_DATE' // the creation date did not parse
  | 'TOO_OLD' // older than NEWBORN_MAX_AGE_DAYS
  | 'NOT_TRENDING'; // the trending row had no "N stars today"

export type Velocity =
  | { kind: 'trending'; count: number; period: TrendingPeriod; perDay: number }
  | { kind: 'newborn'; perDay: number; ageDays: number }
  | { kind: 'gap'; perDay: number; delta: number; hours: number; since: string }
  | { kind: 'unknown'; reason: UnknownReason };

export interface Sighting {
  stars: number;
  /** ISO instant of the read. */
  at: string;
}

/** Per repository, at most two sightings: an anchor and the newest. */
export type StarHistory = Record<string, Sighting[]>;

/** GitHub's own number from the trending page. */
export function trendingVelocity(count: number | null, period: TrendingPeriod | null): Velocity {
  if (count === null || period === null) return { kind: 'unknown', reason: 'NOT_TRENDING' };
  return { kind: 'trending', count, period, perDay: count / PERIOD_DAYS[period] };
}

/**
 * Stars divided by age, for a repository younger than `maxAgeDays`. An
 * average since birth, never the speed of the day: the card words it so.
 * Age is floored at one day, or a repository born an hour ago with 40 stars
 * would read as 960 a day.
 */
export function newbornVelocity(
  stars: number | null,
  createdAt: string | null,
  now: number,
  maxAgeDays = NEWBORN_MAX_AGE_DAYS,
): Velocity {
  if (stars === null) return { kind: 'unknown', reason: 'NO_COUNT' };
  const born = createdAt === null ? NaN : Date.parse(createdAt);
  if (!Number.isFinite(born)) return { kind: 'unknown', reason: 'BAD_DATE' };
  const ageDays = Math.max(0, (now - born) / DAY_MS);
  if (ageDays > maxAgeDays) return { kind: 'unknown', reason: 'TOO_OLD' };
  return { kind: 'newborn', perDay: stars / Math.max(1, ageDays), ageDays };
}

/**
 * Add one read to a repository's history.
 *
 * - A missing or invalid count changes nothing: the known count is kept
 *   (doc 193 §10.1 point 5, the 40 phantom stars).
 * - Two sightings are kept: the newest, and an anchor. The anchor is the
 *   latest older sighting at least `minGapMs` before the newest, so reopening
 *   the window ten minutes later does not throw away the read from yesterday.
 *   Without such a sighting, the oldest one is kept: it becomes a valid
 *   anchor once enough time has passed.
 */
export function recordSighting(
  known: Sighting[] | undefined,
  stars: number | null | undefined,
  at: string,
  minGapMs = MIN_GAP_MS,
): Sighting[] | undefined {
  if (typeof stars !== 'number' || !Number.isFinite(stars) || stars < 0) return known;
  if (!Number.isFinite(Date.parse(at))) return known;
  const all = [...(known ?? []), { stars, at }]
    .filter(s => Number.isFinite(Date.parse(s.at)))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const newest = all[all.length - 1];
  const older = all.slice(0, -1);
  if (older.length === 0) return [newest];
  const cutoff = Date.parse(newest.at) - minGapMs;
  const qualifying = older.filter(s => Date.parse(s.at) <= cutoff);
  const anchor = qualifying.length > 0 ? qualifying[qualifying.length - 1] : older[0];
  return [anchor, newest];
}

/**
 * The gap between the anchor and the newest read, divided by the REAL time
 * between them. The app may have stayed closed three days: dividing by the
 * planned cadence would invent a speed. A count that went down stays
 * negative (stars removed), it is never clamped to zero.
 */
export function gapVelocity(sightings: Sighting[] | undefined, minGapMs = MIN_GAP_MS): Velocity {
  if (!sightings || sightings.length < 2) return { kind: 'unknown', reason: 'FIRST_SIGHT' };
  const a = sightings[0];
  const b = sightings[sightings.length - 1];
  const gap = Date.parse(b.at) - Date.parse(a.at);
  if (!(gap >= minGapMs)) return { kind: 'unknown', reason: 'TOO_SOON' };
  const delta = b.stars - a.stars;
  return { kind: 'gap', perDay: delta / (gap / DAY_MS), delta, hours: gap / 3_600_000, since: a.at };
}

/**
 * The speed a card shows when several are known: what this app measured
 * itself first, then GitHub's trending number, then the birth average.
 * Only for choosing what to SHOW; the card names the source either way.
 */
export function pickVelocity(...candidates: Velocity[]): Velocity {
  const order: Velocity['kind'][] = ['gap', 'trending', 'newborn'];
  for (const kind of order) {
    const hit = candidates.find(v => v.kind === kind);
    if (hit) return hit;
  }
  return candidates.find(v => v.kind === 'unknown') ?? { kind: 'unknown', reason: 'NO_COUNT' };
}

/** `perDay` of a known speed, `null` for an unknown one. */
export function perDayOf(v: Velocity): number | null {
  return v.kind === 'unknown' ? null : v.perDay;
}

/**
 * Forget repositories not seen for `forgetAfterDays`, then drop the least
 * recently seen until the JSON fits `maxBytes`. The cartridge's durable
 * state is capped at 256 KB (`state/cartridgeState.ts`, doc 73); the
 * history must leave room for the rest.
 */
export function trimHistory(
  history: StarHistory,
  now: number,
  maxBytes: number,
  forgetAfterDays = 30,
): StarHistory {
  const lastSeen = (s: Sighting[]) => Date.parse(s[s.length - 1]?.at ?? '');
  const entries = Object.entries(history)
    .filter(([, s]) => s.length > 0 && Number.isFinite(lastSeen(s)) && now - lastSeen(s) <= forgetAfterDays * DAY_MS)
    .sort((x, y) => lastSeen(y[1]) - lastSeen(x[1]));
  // Each entry's share of the JSON is measured once (`"key":[...],`), so the
  // trim is linear: re-serialising the whole map per dropped entry was
  // quadratic on a history of a few thousand repositories.
  const enc = new TextEncoder();
  const sizes = entries.map(([k, s]) => enc.encode(`${JSON.stringify(k)}:${JSON.stringify(s)},`).length);
  let total = 2 + sizes.reduce((a, b) => a + b, 0);
  let keep = entries.length;
  while (keep > 0 && total > maxBytes) {
    keep -= 1;
    total -= sizes[keep];
  }
  return Object.fromEntries(entries.slice(0, keep));
}
