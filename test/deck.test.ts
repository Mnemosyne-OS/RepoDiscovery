// @vitest-environment node
/**
 * The order of the cards and the off-filter channel (doc 223 §4.2, §4.3).
 * Runs with `--globals`.
 */
import type { RepoCard } from '../src/lib/card';
import { buildDeck, bySpeed, cardFromTrendingRow } from '../src/lib/deck';
import type { Velocity } from '../src/lib/velocity';

function card(fullName: string, velocity: Velocity, stars: number | null = 10): RepoCard {
  return {
    fullName,
    url: `https://github.com/${fullName}`,
    description: null,
    language: null,
    license: null,
    stars,
    forks: null,
    openIssues: null,
    createdAt: null,
    pushedAt: null,
    topics: [],
    archived: null,
    fork: null,
    homepage: null,
    source: 'search',
    velocity,
    offFilter: null,
  };
}
const born = (perDay: number): Velocity => ({ kind: 'newborn', perDay, ageDays: 3 });
const trend = (perDay: number): Velocity => ({ kind: 'trending', count: perDay, period: 'today', perDay });
const unknown: Velocity = { kind: 'unknown', reason: 'FIRST_SIGHT' };

describe('bySpeed', () => {
  it('puts the fastest first, unknown speeds last, then more stars first', () => {
    const cards = [card('a/slow', born(1)), card('a/none', unknown, 999), card('a/fast', born(50)), card('a/none2', unknown, 5)];
    expect(cards.sort(bySpeed).map(c => c.fullName)).toEqual(['a/fast', 'a/slow', 'a/none', 'a/none2']);
  });
});

describe('buildDeck', () => {
  const matched = [card('m/one', born(5)), card('m/two', born(9)), card('m/three', born(1)), card('m/four', born(3))];
  const trending = [
    { ...card('t/rocket', trend(2842)), source: 'trending' as const },
    { ...card('t/slow', trend(12)), source: 'trending' as const },
    { ...card('m/one', trend(900)), source: 'trending' as const },
    { ...card('t/second', trend(400)), source: 'trending' as const },
  ];

  it('without the off-filter channel, shows only matched cards, fastest first', () => {
    const deck = buildDeck({ matched, trending, done: new Set(), offFilterEnabled: false });
    expect(deck.map(c => c.fullName)).toEqual(['m/one', 'm/two', 'm/four', 'm/three']);
    expect(deck.every(c => c.offFilter === null)).toBe(true);
  });

  it('gives a matched repository on the trending page its trending number, not its birth average', () => {
    const deck = buildDeck({ matched, trending, done: new Set(), offFilterEnabled: false });
    expect(deck[0]).toMatchObject({ fullName: 'm/one', velocity: trend(900), source: 'search' });
    expect(deck.find(c => c.fullName === 'm/two')?.velocity).toEqual(born(9));
  });

  it('keeps a gap the app measured over the trending number', () => {
    const gap: Velocity = { kind: 'gap', perDay: 3, delta: 3, hours: 24, since: '2026-11-10T22:00:00.000Z' };
    const deck = buildDeck({ matched: [card('m/one', gap)], trending, done: new Set(), offFilterEnabled: false });
    expect(deck[0].velocity).toEqual(gap);
  });

  it('slips in a trending card above the threshold after every few matched ones, with its reason', () => {
    const deck = buildDeck({ matched, trending, done: new Set(), offFilterEnabled: true, offFilterPerDay: 200, every: 3 });
    expect(deck.map(c => c.fullName)).toEqual(['m/one', 'm/two', 't/rocket', 'm/four', 'm/three', 't/second']);
    expect(deck[2].offFilter).toEqual(trend(2842));
  });

  it('never shows a matched repository a second time as off-filter', () => {
    const deck = buildDeck({ matched, trending, done: new Set(), offFilterEnabled: true, offFilterPerDay: 200 });
    expect(deck.filter(c => c.fullName === 'm/one')).toHaveLength(1);
    expect(deck.find(c => c.fullName === 'm/one')?.offFilter).toBeNull();
  });

  it('leaves out a trending card under the threshold or with no speed', () => {
    const deck = buildDeck({
      matched: [],
      trending: [...trending, card('t/unknown', unknown, 99999)],
      done: new Set(),
      offFilterEnabled: true,
      offFilterPerDay: 200,
    });
    // With no matched card, m/one (900 a day) is off-filter too; t/slow (12) and
    // t/unknown (no speed, however many stars) stay out.
    expect(deck.map(c => c.fullName)).toEqual(['t/rocket', 'm/one', 't/second']);
  });

  it('never brings back a repository passed or kept, whatever its case', () => {
    const deck = buildDeck({
      matched,
      trending,
      done: new Set(['M/TWO', 't/rocket']),
      offFilterEnabled: true,
      offFilterPerDay: 200,
    });
    expect(deck.map(c => c.fullName)).not.toContain('m/two');
    expect(deck.map(c => c.fullName)).not.toContain('t/rocket');
  });

  it('keeps the first of two cards for the same repository', () => {
    const deck = buildDeck({
      matched: [card('a/b', born(1)), card('A/B', born(99))],
      trending: [],
      done: new Set(),
      offFilterEnabled: false,
    });
    expect(deck).toHaveLength(1);
    expect(deck[0].velocity).toEqual(born(1));
  });
});

describe('cardFromTrendingRow', () => {
  it('fills what the page shows and leaves the rest null', () => {
    const c = cardFromTrendingRow({
      fullName: 'meta/astryx',
      description: 'A design system',
      language: 'TypeScript',
      stars: 24847,
      forks: 1941,
      starsInPeriod: 2842,
      period: 'today',
    });
    expect(c).toMatchObject({
      url: 'https://github.com/meta/astryx',
      stars: 24847,
      license: null,
      createdAt: null,
      source: 'trending',
      velocity: { kind: 'trending', count: 2842, period: 'today', perDay: 2842 },
    });
  });
});
