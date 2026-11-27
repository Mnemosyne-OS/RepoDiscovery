// @vitest-environment node
/**
 * The screen's decisions outside React (doc 223 lot 2): the deck order with
 * and without keywords, the undo that brings a card back on top, what a kept
 * card remembers, when a read counts as failed, the viewer's read cache, the
 * speeds in words, and the three written languages. Runs with `--globals`.
 */
import type { RepoCard } from '../src/lib/card';
import { formatSpeed, daysSince } from '../src/lib/format';
import type { CachedRead } from '../src/lib/readCache';
import { READ_CACHE_KEY, READ_FRESH_MS, loadCachedRead, readFingerprint, storeCachedRead } from '../src/lib/readCache';
import { deckFor, readFailed, snapshotFor } from '../src/lib/session';
import { DEFAULT_SETTINGS, defaultSaved, withPassed } from '../src/lib/store';
import type { Velocity } from '../src/lib/velocity';
import { WRITTEN, translate } from '../src/i18n/strings';

const NOW = Date.UTC(2026, 10, 11, 22, 0, 0);
const born = (perDay: number): Velocity => ({ kind: 'newborn', perDay, ageDays: 3 });
const trend = (perDay: number): Velocity => ({ kind: 'trending', count: perDay, period: 'today', perDay });

function card(fullName: string, velocity: Velocity, source: 'search' | 'trending' = 'search'): RepoCard {
  return {
    fullName, url: `https://github.com/${fullName}`, description: 'd', language: 'Go', license: 'MIT', stars: 10, forks: null,
    openIssues: null, createdAt: null, pushedAt: null, topics: [], archived: null, fork: null, homepage: null, source, velocity, offFilter: null,
  };
}

function read(partial: Partial<CachedRead>): CachedRead {
  return {
    at: new Date(NOW).toISOString(),
    lines: [{ line: 'memory mcp', status: 'ok', count: 2, total: 2 }],
    trending: { status: 'rows', count: 2 },
    matched: [card('m/a', born(5)), card('m/b', born(9))],
    trendingCards: [card('t/rocket', trend(2842), 'trending'), card('t/slow', trend(12), 'trending')],
    matchedBy: { 'm/a': ['memory mcp'], 'm/b': ['memory mcp'] },
    ...partial,
  };
}

describe('deckFor', () => {
  it('with keywords: matched cards, then an off-filter card above the threshold', () => {
    const deck = deckFor(read({}), defaultSaved(), null);
    expect(deck.map(c => c.fullName)).toEqual(['m/b', 'm/a', 't/rocket']);
    expect(deck[2].offFilter).toEqual(trend(2842));
  });

  it('without any keyword: every trending card, none labelled off filter', () => {
    const deck = deckFor(read({ lines: [], matched: [] }), defaultSaved(), null);
    expect(deck.map(c => c.fullName)).toEqual(['t/rocket', 't/slow']);
    expect(deck.every(c => c.offFilter === null)).toBe(true);
  });

  it('honours the off-filter switch and the decisions already made', () => {
    const saved = withPassed({ ...defaultSaved(), settings: { ...DEFAULT_SETTINGS, offFilter: false } }, 'M/B');
    expect(deckFor(read({}), saved, null).map(c => c.fullName)).toEqual(['m/a']);
  });

  it('brings the card of an undo back on top', () => {
    expect(deckFor(read({}), defaultSaved(), 't/rocket').map(c => c.fullName)).toEqual(['t/rocket', 'm/b', 'm/a']);
    expect(deckFor(read({}), defaultSaved(), 'gone/away').map(c => c.fullName)).toEqual(['m/b', 'm/a', 't/rocket']);
  });
});

describe('snapshotFor', () => {
  it('keeps the numbers of the day and the lines that found it', () => {
    const k = snapshotFor(card('m/a', born(5)), ['memory mcp'], NOW);
    expect(k).toMatchObject({ fullName: 'm/a', keptAt: new Date(NOW).toISOString(), note: '', stars: 10, velocity: born(5), offFilter: false, matchedBy: ['memory mcp'] });
  });

  it('marks an off-filter card and gives it no keyword', () => {
    const k = snapshotFor({ ...card('t/rocket', trend(2842), 'trending'), offFilter: trend(2842) }, ['memory mcp'], NOW);
    expect(k.offFilter).toBe(true);
    expect(k.matchedBy).toEqual([]);
  });
});

describe('readFailed', () => {
  it('is false as soon as one line or the trending page answered', () => {
    expect(readFailed(read({}))).toBe(false);
    expect(readFailed(read({ lines: [{ line: 'x', status: 'error', count: 0, total: null, code: 'HTTP_500' }] }))).toBe(false);
    expect(readFailed(read({ lines: [], trending: { status: 'empty', count: 0 } }))).toBe(false);
  });

  it('is true when nothing answered', () => {
    expect(readFailed(read({
      lines: [{ line: 'x', status: 'rate-limited', count: 0, total: null, code: 'HTTP_403' }],
      trending: { status: 'error', count: 0, code: 'FETCH_TIMEOUT' },
    }))).toBe(true);
  });
});

describe('the read cache', () => {
  const store = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
  };
  const fp = readFingerprint(['memory mcp'], DEFAULT_SETTINGS);
  const full = { ...read({}), history: { 'm/a': [{ stars: 1, at: new Date(NOW).toISOString() }] } };

  it('answers for the same lines and settings while fresh, without the history', () => {
    const s = store();
    storeCachedRead(s, fp, full);
    expect(JSON.parse(s.m.get(READ_CACHE_KEY) ?? '{}').read.history).toBeUndefined();
    expect(loadCachedRead(s, fp, NOW + 60_000)?.matched).toHaveLength(2);
  });

  it('does not answer once stale, for other lines or other search settings', () => {
    const s = store();
    storeCachedRead(s, fp, full);
    expect(loadCachedRead(s, fp, NOW + READ_FRESH_MS)).toBeNull();
    expect(loadCachedRead(s, readFingerprint(['other'], DEFAULT_SETTINGS), NOW)).toBeNull();
    expect(loadCachedRead(s, readFingerprint(['memory mcp'], { ...DEFAULT_SETTINGS, minStars: 50 }), NOW)).toBeNull();
  });

  it('ignores the off-filter settings, which only change the order', () => {
    const offFilterChanged = { ...DEFAULT_SETTINGS, offFilter: false, offFilterPerDay: 5, every: 9 };
    expect(readFingerprint(['a'], offFilterChanged)).toBe(readFingerprint(['a'], DEFAULT_SETTINGS));
  });

  it('survives a broken entry and a refusing storage', () => {
    const s = store();
    s.setItem(READ_CACHE_KEY, '{not json');
    expect(loadCachedRead(s, fp, NOW)).toBeNull();
    expect(() => storeCachedRead({ getItem: () => null, setItem: () => { throw new Error('QuotaExceeded'); } }, fp, full)).not.toThrow();
    expect(loadCachedRead(null, fp, NOW)).toBeNull();
  });
});

describe('speeds in words', () => {
  const t = (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate('fr', k, v);
  it('names the source of every speed', () => {
    expect(formatSpeed('fr', trend(2842), t)).toBe("2 842 étoiles aujourd'hui · trending GitHub");
    expect(formatSpeed('fr', born(4.25), t)).toBe('4,3 par jour depuis sa naissance');
    expect(formatSpeed('fr', { kind: 'gap', perDay: 3, delta: 30, hours: 240, since: '' }, t)).toBe("+30 en 240 h · vu par l'app");
    expect(formatSpeed('fr', { kind: 'unknown', reason: 'FIRST_SIGHT' }, t)).toBe('Inconnue : premier regard');
  });

  it('counts whole days, and nothing for a missing date', () => {
    expect(daysSince(new Date(NOW - 3.7 * 86_400_000).toISOString(), NOW)).toBe(3);
    expect(daysSince(null, NOW)).toBeNull();
  });
});

describe('strings', () => {
  const keys = Object.keys(WRITTEN.en);

  it('writes every key in fr and es', () => {
    for (const lang of ['fr', 'es'] as const) {
      expect(keys.filter(k => !(k in WRITTEN[lang])), lang).toEqual([]);
    }
  });

  it('keeps every placeholder in every written language', () => {
    const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
    for (const k of keys) {
      const en = vars((WRITTEN.en as Record<string, string>)[k]);
      for (const lang of ['fr', 'es'] as const) {
        expect(vars((WRITTEN[lang] as Record<string, string>)[k]), `${lang} ${k}`).toBe(en);
      }
    }
  });

  it('has a word for every unknown-speed reason', () => {
    for (const r of ['FIRST_SIGHT', 'TOO_SOON', 'NO_COUNT', 'BAD_DATE', 'TOO_OLD', 'NOT_TRENDING']) {
      expect(keys).toContain(`speed.${r}`);
    }
  });

  it('falls back to English and leaves an unknown placeholder visible', () => {
    expect(translate('de', 'action.keep')).toBe('Keep');
    expect(translate('en', 'deck.left', {})).toContain('{n}');
  });
});
