// @vitest-environment node
/**
 * The three speeds of doc 223 §3 and the traps of §3.3. Runs with `--globals`.
 */
import {
  DAY_MS,
  gapVelocity,
  newbornVelocity,
  pickVelocity,
  recordSighting,
  trendingVelocity,
  trimHistory,
  type Sighting,
  type StarHistory,
} from '../src/lib/velocity';

const NOW = Date.UTC(2026, 10, 11, 22, 0, 0);
const iso = (ms: number) => new Date(ms).toISOString();
const HOUR = 3_600_000;

describe('trendingVelocity', () => {
  it('copies GitHub number and spreads a week over seven days', () => {
    expect(trendingVelocity(2842, 'today')).toEqual({ kind: 'trending', count: 2842, period: 'today', perDay: 2842 });
    expect(trendingVelocity(700, 'this week')).toMatchObject({ perDay: 100 });
    expect(trendingVelocity(300, 'this month')).toMatchObject({ perDay: 10 });
  });

  it('is unknown without a number', () => {
    expect(trendingVelocity(null, 'today')).toEqual({ kind: 'unknown', reason: 'NOT_TRENDING' });
    expect(trendingVelocity(5, null)).toEqual({ kind: 'unknown', reason: 'NOT_TRENDING' });
  });
});

describe('newbornVelocity', () => {
  it('divides stars by age in days', () => {
    expect(newbornVelocity(100, iso(NOW - 10 * DAY_MS), NOW)).toMatchObject({ kind: 'newborn', perDay: 10 });
  });

  it('floors age at one day so an hour-old repository does not read as a rocket', () => {
    expect(newbornVelocity(40, iso(NOW - HOUR), NOW)).toMatchObject({ perDay: 40 });
  });

  it('refuses a repository older than the newborn age', () => {
    expect(newbornVelocity(100, iso(NOW - 31 * DAY_MS), NOW)).toEqual({ kind: 'unknown', reason: 'TOO_OLD' });
    expect(newbornVelocity(100, iso(NOW - 31 * DAY_MS), NOW, 60)).toMatchObject({ kind: 'newborn' });
  });

  it('keeps a missing count or date unknown, never zero', () => {
    expect(newbornVelocity(null, iso(NOW), NOW)).toEqual({ kind: 'unknown', reason: 'NO_COUNT' });
    expect(newbornVelocity(10, 'not a date', NOW)).toEqual({ kind: 'unknown', reason: 'BAD_DATE' });
    expect(newbornVelocity(10, null, NOW)).toEqual({ kind: 'unknown', reason: 'BAD_DATE' });
  });
});

describe('recordSighting', () => {
  const yesterday: Sighting = { stars: 100, at: iso(NOW - DAY_MS) };

  it('starts a history on the first read', () => {
    expect(recordSighting(undefined, 100, iso(NOW))).toEqual([{ stars: 100, at: iso(NOW) }]);
  });

  it('keeps the known count when the read has none (the 40 phantom stars of doc 193)', () => {
    const known = [yesterday];
    expect(recordSighting(known, null, iso(NOW))).toBe(known);
    expect(recordSighting(known, undefined, iso(NOW))).toBe(known);
    expect(recordSighting(known, Number.NaN, iso(NOW))).toBe(known);
    expect(recordSighting(known, -3, iso(NOW))).toBe(known);
    expect(recordSighting(known, 120, 'garbage')).toBe(known);
  });

  it('keeps yesterday as anchor when the window reopens ten minutes later', () => {
    const first = recordSighting([yesterday], 150, iso(NOW));
    const again = recordSighting(first, 151, iso(NOW + 10 * 60_000));
    expect(again).toEqual([yesterday, { stars: 151, at: iso(NOW + 10 * 60_000) }]);
  });

  it('moves the anchor to the latest read at least an hour old', () => {
    const h = recordSighting([yesterday, { stars: 150, at: iso(NOW) }], 170, iso(NOW + 2 * HOUR));
    expect(h).toEqual([{ stars: 150, at: iso(NOW) }, { stars: 170, at: iso(NOW + 2 * HOUR) }]);
  });

  it('keeps the oldest read when none is an hour old yet, so it can become the anchor', () => {
    const h = recordSighting([{ stars: 10, at: iso(NOW) }, { stars: 11, at: iso(NOW + 20 * 60_000) }], 12, iso(NOW + 40 * 60_000));
    expect(h?.[0]).toEqual({ stars: 10, at: iso(NOW) });
    expect(h).toHaveLength(2);
  });

  it('sorts a read that arrives out of order', () => {
    const h = recordSighting([{ stars: 200, at: iso(NOW) }], 100, iso(NOW - DAY_MS));
    expect(h).toEqual([{ stars: 100, at: iso(NOW - DAY_MS) }, { stars: 200, at: iso(NOW) }]);
  });
});

describe('gapVelocity', () => {
  it('is unknown on the first sight and below the minimum gap', () => {
    expect(gapVelocity(undefined)).toEqual({ kind: 'unknown', reason: 'FIRST_SIGHT' });
    expect(gapVelocity([{ stars: 1, at: iso(NOW) }])).toEqual({ kind: 'unknown', reason: 'FIRST_SIGHT' });
    expect(gapVelocity([{ stars: 1, at: iso(NOW) }, { stars: 9, at: iso(NOW + 30 * 60_000) }])).toEqual({
      kind: 'unknown',
      reason: 'TOO_SOON',
    });
  });

  it('divides by the real time elapsed, not by a planned cadence', () => {
    const v = gapVelocity([{ stars: 100, at: iso(NOW) }, { stars: 400, at: iso(NOW + 3 * DAY_MS) }]);
    expect(v).toEqual({ kind: 'gap', perDay: 100, delta: 300, hours: 72, since: iso(NOW) });
  });

  it('keeps a falling count negative', () => {
    expect(gapVelocity([{ stars: 500, at: iso(NOW) }, { stars: 490, at: iso(NOW + DAY_MS) }])).toMatchObject({
      perDay: -10,
      delta: -10,
    });
  });
});

describe('pickVelocity', () => {
  const gap = gapVelocity([{ stars: 0, at: iso(NOW) }, { stars: 10, at: iso(NOW + DAY_MS) }]);
  const trend = trendingVelocity(50, 'today');
  const born = newbornVelocity(10, iso(NOW - DAY_MS), NOW);

  it('shows what the app measured, then GitHub trending number, then the birth average', () => {
    expect(pickVelocity(born, trend, gap).kind).toBe('gap');
    expect(pickVelocity(born, trend).kind).toBe('trending');
    expect(pickVelocity(born, { kind: 'unknown', reason: 'FIRST_SIGHT' }).kind).toBe('newborn');
  });

  it('returns the first unknown when nothing is known', () => {
    expect(pickVelocity({ kind: 'unknown', reason: 'TOO_SOON' }, { kind: 'unknown', reason: 'NO_COUNT' })).toEqual({
      kind: 'unknown',
      reason: 'TOO_SOON',
    });
  });
});

describe('trimHistory', () => {
  const at = (daysAgo: number) => iso(NOW - daysAgo * DAY_MS);
  const history: StarHistory = {
    'a/fresh': [{ stars: 1, at: at(0) }],
    'b/week': [{ stars: 2, at: at(7) }],
    'c/old': [{ stars: 3, at: at(40) }],
  };

  it('forgets a repository not seen for 30 days', () => {
    expect(Object.keys(trimHistory(history, NOW, 1_000_000))).toEqual(['a/fresh', 'b/week']);
  });

  it('drops the least recently seen first until it fits, and fits', () => {
    const full = trimHistory(history, NOW, 1_000_000);
    const oneEntry = new TextEncoder().encode(JSON.stringify({ 'a/fresh': full['a/fresh'] })).length;
    const trimmed = trimHistory(history, NOW, oneEntry + 5);
    expect(Object.keys(trimmed)).toEqual(['a/fresh']);
    expect(new TextEncoder().encode(JSON.stringify(trimmed)).length).toBeLessThanOrEqual(oneEntry + 5);
    expect(trimHistory(history, NOW, 3)).toEqual({});
  });
});
