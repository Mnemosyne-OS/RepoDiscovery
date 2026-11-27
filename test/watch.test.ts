// @vitest-environment node
/**
 * The background watch (doc 223 §4.5, lot 4): the month's start date, the
 * overlap when it moves, the twelve-target budget, the inbox read back.
 * Runs with `--globals`.
 */
import { nextWatchDates, passError, planWatch, readArrivals, releasesUrl, searchWatchUrl, watchAnchor, SEARCHES_PER_PASS, WATCH_TARGETS_MAX } from '../src/lib/watch';
import { defaultSaved, isFollowed, readSaved, withFollow, withoutFollow } from '../src/lib/store';

const at = (y: number, m: number, d: number, h = 12) => Date.UTC(y, m - 1, d, h);
const iso = (ms: number) => new Date(ms).toISOString();
const run = (lastRunAt: string | null, lastError: string | null = null) => ({ lastRunAt, lastError });

describe('watchAnchor', () => {
  it('starts the watch on the first day of the previous month, UTC', () => {
    expect(watchAnchor(at(2026, 11, 12))).toBe('2026-10-01');
    expect(watchAnchor(at(2027, 1, 5))).toBe('2026-12-01');
    expect(watchAnchor(at(2026, 12, 31, 23))).toBe('2026-11-01');
  });
});

describe('nextWatchDates', () => {
  it('sets the anchor on the first registration', () => {
    expect(nextWatchDates(null, at(2026, 11, 12), null)).toEqual({ anchor: '2026-10-01', previous: null, movedAt: null });
  });

  it('keeps the same dates within a month', () => {
    const d = { anchor: '2026-10-01', previous: null, movedAt: null };
    expect(nextWatchDates(d, at(2026, 11, 28), run(iso(at(2026, 11, 27))))).toBe(d);
  });

  it('moves the anchor in a new month and keeps the old one beside it', () => {
    const d = nextWatchDates({ anchor: '2026-10-01', previous: null, movedAt: null }, at(2026, 12, 2), run(iso(at(2026, 11, 30))));
    expect(d).toEqual({ anchor: '2026-11-01', previous: '2026-10-01', movedAt: iso(at(2026, 12, 2)) });
  });

  it('ends the overlap only once a pass ran after the move', () => {
    const moved = { anchor: '2026-11-01', previous: '2026-10-01', movedAt: iso(at(2026, 12, 2)) };
    expect(nextWatchDates(moved, at(2026, 12, 3), run(iso(at(2026, 12, 1))))).toBe(moved);
    expect(nextWatchDates(moved, at(2026, 12, 3), null)).toBe(moved);
    expect(nextWatchDates(moved, at(2026, 12, 3), run(iso(at(2026, 12, 2, 13))))).toEqual({ anchor: '2026-11-01', previous: null, movedAt: null });
  });

  it('keeps the overlap after a pass the quota refused: that pass did not serve it', () => {
    const moved = { anchor: '2026-11-01', previous: '2026-10-01', movedAt: iso(at(2026, 12, 2)) };
    const refused = iso(at(2026, 12, 2, 13));
    const after403 = nextWatchDates(moved, at(2026, 12, 3), run(refused, 'HTTP_403'));
    expect(after403).toEqual({ ...moved, failed: { at: refused, code: 'HTTP_403' } });
    // The same pass, its error forgotten by an older host's registration: still not served.
    expect(nextWatchDates(after403, at(2026, 12, 3, 14), run(refused))).toBe(after403);
    // A newer clean pass ends it, and the kept error goes with it.
    expect(nextWatchDates(after403, at(2026, 12, 4), run(iso(at(2026, 12, 3, 15))))).toEqual({ anchor: '2026-11-01', previous: null, movedAt: null });
  });
});

describe('passError', () => {
  it("shows the host's error, or the one kept for the same pass, never a stale one", () => {
    const kept = { at: '2026-11-12T01:00:00.000Z', code: 'HTTP_403' };
    expect(passError(run('2026-11-12T01:00:00.000Z', 'RATE_LIMITED_429'), kept)).toBe('RATE_LIMITED_429');
    expect(passError(run('2026-11-12T01:00:00.000Z'), kept)).toBe('HTTP_403');
    expect(passError(run('2026-11-12T02:00:00.000Z'), kept)).toBeNull();
    expect(passError(null, kept)).toBeNull();
    expect(passError(run('2026-11-12T01:00:00.000Z'), undefined)).toBeNull();
  });
});

describe('planWatch', () => {
  const dates = { anchor: '2026-10-01', previous: null, movedAt: null };

  it('watches each line with the frozen start date, sorted by stars, a hundred a page', () => {
    const plan = planWatch({ lines: ['memory mcp'], minStars: 20, followed: [], dates });
    expect(plan.targets).toHaveLength(1);
    const url = new URL(plan.targets[0].url);
    expect(url.searchParams.get('q')).toBe('memory mcp in:name,description,topics created:>2026-10-01 stars:>20');
    expect(url.searchParams.get('sort')).toBe('stars');
    expect(url.searchParams.get('per_page')).toBe('100');
    expect(plan.targets[0]).toMatchObject({ label: 'memory mcp', spec: { mode: 'json', arrayPath: 'items', idField: 'id', labelField: 'full_name' } });
  });

  it('watches the releases of each followed repository, named on the notification', () => {
    const plan = planWatch({ lines: [], minStars: 20, followed: ['meta/astryx'], dates });
    expect(plan.targets).toEqual([{
      url: 'https://api.github.com/repos/meta/astryx/releases?per_page=10',
      spec: { mode: 'json', arrayPath: '', idField: 'id', labelField: 'tag_name' },
      label: 'meta/astryx',
    }]);
    expect(releasesUrl('a/b')).toBe('https://api.github.com/repos/a/b/releases?per_page=10');
  });

  it('keeps twelve targets: lines, then the newest follows, and counts what is left out', () => {
    const lines = Array.from({ length: 10 }, (_, i) => `line ${i}`);
    const followed = ['a/one', 'a/two', 'a/three', 'a/four'];
    const plan = planWatch({ lines, minStars: 20, followed, dates });
    expect(plan.targets).toHaveLength(WATCH_TARGETS_MAX);
    expect(plan.targets.slice(10).map(t => t.label)).toEqual(['a/four', 'a/three']);
    expect(plan.unwatchedFollowed).toEqual(['a/two', 'a/one']);
  });

  it('keeps the previous month one more pass while the budget allows, and counts the rest', () => {
    const moved = { anchor: '2026-11-01', previous: '2026-10-01', movedAt: iso(at(2026, 12, 2)) };
    const small = planWatch({ lines: ['x', 'y'], minStars: 5, followed: ['a/b'], dates: moved });
    expect(small.targets.map(t => new URL(t.url).searchParams.get('q') ?? t.label)).toEqual([
      'x in:name,description,topics created:>2026-11-01 stars:>5',
      'y in:name,description,topics created:>2026-11-01 stars:>5',
      'a/b',
      'x in:name,description,topics created:>2026-10-01 stars:>5',
      'y in:name,description,topics created:>2026-10-01 stars:>5',
    ]);
    expect(small.overlapDropped).toBe(0);
    // Eight lines leave two searches for the overlap, whatever room the twelve targets have.
    const big = planWatch({ lines: Array.from({ length: 8 }, (_, i) => `l${i}`), minStars: 5, followed: ['a/b'], dates: moved });
    expect(big.targets).toHaveLength(11);
    expect(big.overlapDropped).toBe(6);
  });

  it('never declares more than ten searches, even with more lines than the screen allows', () => {
    const plan = planWatch({ lines: Array.from({ length: 15 }, (_, i) => `l${i}`), minStars: 1, followed: ['a/b'], dates });
    const searches = plan.targets.filter(t => t.url.includes('/search/'));
    expect(searches).toHaveLength(SEARCHES_PER_PASS);
    expect(plan.targets.map(t => t.label).at(-1)).toBe('a/b');
    expect(plan.unwatchedFollowed).toEqual([]);
  });

  it('counts the overlap of a line never watched as nothing to drop', () => {
    const moved = { anchor: '2026-11-01', previous: '2026-10-01', movedAt: iso(at(2026, 12, 2)) };
    const plan = planWatch({ lines: Array.from({ length: 12 }, (_, i) => `l${i}`), minStars: 1, followed: [], dates: moved });
    expect(plan.targets.filter(t => t.url.includes('/search/'))).toHaveLength(SEARCHES_PER_PASS);
    expect(plan.overlapDropped).toBe(10);
    expect(plan.targets.length).toBeLessThanOrEqual(WATCH_TARGETS_MAX);
  });

  it('skips a followed name that is not a repository', () => {
    expect(planWatch({ lines: [], minStars: 1, followed: ['../x', 'a/b'], dates }).targets.map(t => t.label)).toEqual(['a/b']);
  });

  it('uses the same query builder as the screen', () => {
    expect(searchWatchUrl('a b', '2026-10-01', 3)).toContain('created%3A%3E2026-10-01');
  });
});

describe('readArrivals', () => {
  const followed = new Set(['meta/astryx', 'some/release-repo']);

  it('reads a new repository from a keyword line and a release of a followed one', () => {
    const r = readArrivals({
      items: [
        { id: '1131202426', label: 'meta/astryx', source: 'design system', at: '2026-11-12T01:00:00Z' },
        { id: '432208496', label: 'v0.3.0', source: 'meta/astryx', at: '2026-11-12T02:00:00Z' },
        { id: '9', label: 'release/1.0', source: 'some/release-repo', at: '2026-11-12T03:00:00Z' },
        { label: 'no id', source: 'x' },
        { id: '', source: 'x' },
      ],
      status: { registered: true, targets: 3, intervalMin: 60, lastRunAt: '2026-11-12T02:00:00Z', lastError: 'HTTP_403', unread: 3 },
    }, followed);
    expect(r.arrivals).toEqual([
      { id: '1131202426', kind: 'repo', sources: ['design system'], label: 'meta/astryx', at: '2026-11-12T01:00:00Z', fullName: 'meta/astryx' },
      { id: '432208496', kind: 'release', sources: ['meta/astryx'], label: 'v0.3.0', at: '2026-11-12T02:00:00Z', fullName: 'meta/astryx' },
      { id: '9', kind: 'release', sources: ['some/release-repo'], label: 'release/1.0', at: '2026-11-12T03:00:00Z', fullName: 'some/release-repo' },
    ]);
    expect(r.status).toMatchObject({ registered: true, lastError: 'HTTP_403', unread: 3 });
  });

  it('still reads a release from a repository followed no longer, even with a tag shaped like a name', () => {
    const r = readArrivals({ items: [{ id: '5', label: 'v2.0', source: 'old/repo', at: '' }, { id: '6', label: 'release/1.0', source: 'old/repo', at: '' }] }, new Set(), ['memory mcp']);
    expect(r.arrivals.map(a => [a.kind, a.fullName, a.label])).toEqual([['release', 'old/repo', 'v2.0'], ['release', 'old/repo', 'release/1.0']]);
  });

  it('reads a keyword line shaped like a name as a search while it is a line', () => {
    const r = readArrivals({ items: [{ id: '3', label: 'x/y', source: 'ai/ml', at: '' }] }, new Set(), ['AI/ML']);
    expect(r.arrivals[0]).toMatchObject({ kind: 'repo', fullName: 'x/y', sources: ['ai/ml'] });
  });

  it('shows a repository found by two lines once, with both lines', () => {
    const r = readArrivals({
      items: [
        { id: '7', label: 'a/b', source: 'memory mcp', at: '2026-11-12T02:00:00Z' },
        { id: '7', label: 'a/b', source: 'local llm', at: '2026-11-12T02:00:05Z' },
        { id: '7', label: 'a/b', source: 'memory mcp', at: '2026-11-12T03:00:00Z' },
      ],
    }, new Set(), ['memory mcp', 'local llm']);
    expect(r.arrivals).toHaveLength(1);
    expect(r.arrivals[0]).toMatchObject({ id: '7', kind: 'repo', sources: ['memory mcp', 'local llm'], at: '2026-11-12T02:00:00Z' });
  });

  it('says nothing about a status the host did not give', () => {
    expect(readArrivals({ items: [] }, followed).status).toBeNull();
    expect(readArrivals(null, followed)).toEqual({ arrivals: [], status: null });
  });
});

describe('the state of the watch', () => {
  it('starts with the watch off, nothing followed, no dates (doc 223 §17, choice 3)', () => {
    expect(defaultSaved()).toMatchObject({ followed: [], watchDates: null, settings: { watch: false } });
  });

  it('turns the watch on at the first follow, and only then', () => {
    const first = withFollow(defaultSaved(), 'a/b');
    expect(first.settings.watch).toBe(true);
    const off = { ...first, settings: { ...first.settings, watch: false } };
    expect(withFollow(off, 'c/d').settings.watch).toBe(false);
    expect(withFollow(defaultSaved(), 'not a name').settings.watch).toBe(false);
  });

  it('reads followed names once each, and only real dates', () => {
    const s = readSaved({
      followed: ['a/b', 'A/B', '../x', 7, 'c/d'],
      watchDates: { anchor: '2026-10-01', previous: '2026-09-01', movedAt: 'not a date' },
      settings: { watch: false },
    });
    expect(s.followed).toEqual(['a/b', 'c/d']);
    expect(s.watchDates).toEqual({ anchor: '2026-10-01', previous: null, movedAt: null });
    expect(s.settings.watch).toBe(false);
    expect(readSaved({ watchDates: { anchor: 'soon' } }).watchDates).toBeNull();
    const failed = { at: '2026-11-12T01:00:00.000Z', code: 'HTTP_403' };
    expect(readSaved({ watchDates: { anchor: '2026-10-01', failed } }).watchDates).toEqual({ anchor: '2026-10-01', previous: null, movedAt: null, failed });
    expect(readSaved({ watchDates: { anchor: '2026-10-01', failed: { at: 'x', code: 3 } } }).watchDates).toEqual({ anchor: '2026-10-01', previous: null, movedAt: null });
  });

  it('remembers fifty follows at most, the newest', () => {
    let s = defaultSaved();
    for (let i = 0; i < 60; i++) s = withFollow(s, `owner/repo${i}`);
    expect(s.followed).toHaveLength(50);
    expect(s.followed[0]).toBe('owner/repo10');
    expect(readSaved({ followed: Array.from({ length: 60 }, (_, i) => `o/r${i}`) }).followed).toHaveLength(50);
  });

  it('follows and unfollows by name, whatever the case', () => {
    let s = withFollow(defaultSaved(), 'Meta/Astryx');
    s = withFollow(s, 'meta/astryx');
    expect(s.followed).toEqual(['Meta/Astryx']);
    expect(isFollowed(s, 'META/ASTRYX')).toBe(true);
    s = withoutFollow(s, 'meta/ASTRYX');
    expect(s.followed).toEqual([]);
    expect(withFollow(defaultSaved(), 'nope').followed).toEqual([]);
  });
});
