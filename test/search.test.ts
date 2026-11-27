// @vitest-environment node
/**
 * Keyword lines, the search query and the search answer, on a real answer
 * of 2026-11-11 (doc 223 §2, §4.1). Runs with `--globals`.
 */
import { readFileSync } from 'node:fs';
import {
  MAX_KEYWORD_LINES,
  buildSearchQ,
  buildSearchUrl,
  cardFromSearchItem,
  parseKeywordLines,
  parseSearch,
  windowStart,
} from '../src/lib/search';
import { newbornVelocity } from '../src/lib/velocity';

const NOW = Date.UTC(2026, 10, 11, 22, 0, 0);
const answer = readFileSync(new URL('./fixtures/search-memory-mcp-2026-11-11.json', import.meta.url), 'utf-8');

describe('parseKeywordLines', () => {
  it('makes one search per line, collapses spaces, drops blanks and repeats', () => {
    expect(parseKeywordLines('agent memory\n\n   mcp    server  \r\nAgent Memory\n')).toEqual({
      lines: ['agent memory', 'mcp server'],
      dropped: 0,
    });
  });

  it('never splits the words of a line into separate searches', () => {
    expect(parseKeywordLines('follow karpathy').lines).toEqual(['follow karpathy']);
  });

  it('keeps ten lines, what one read can search under the anonymous quota, and counts the rest', () => {
    expect(MAX_KEYWORD_LINES).toBe(10);
    const text = Array.from({ length: 14 }, (_, i) => `topic ${i}`).join('\n');
    const r = parseKeywordLines(text);
    expect(r.lines).toHaveLength(10);
    expect(r.dropped).toBe(4);
  });
});

describe('the query', () => {
  it('starts the window 30 days back, in UTC', () => {
    expect(windowStart(NOW)).toBe('2026-10-12');
    expect(windowStart(NOW, 7)).toBe('2026-11-04');
  });

  it('never lets the oldest repository of the window read as too old for a birth average', () => {
    for (const hour of [0, 1, 12, 23]) {
      const now = Date.UTC(2026, 10, 11, hour, 59, 0);
      const oldest = `${windowStart(now)}T00:00:00Z`;
      // created:> excludes the start day itself: the oldest match is born the next midnight.
      const nextDay = new Date(Date.parse(oldest) + 24 * 60 * 60_000).toISOString();
      expect(newbornVelocity(10, nextDay, now).kind).toBe('newborn');
    }
  });

  it('carries the date window and the star floor that keep the giants out', () => {
    expect(buildSearchQ({ words: ' memory   mcp ', createdAfter: '2026-10-12', minStars: 20 })).toBe(
      'memory mcp in:name,description,topics created:>2026-10-12 stars:>20',
    );
  });

  it('quotes a language with a space and floors the star count', () => {
    expect(
      buildSearchQ({ words: 'notebook', createdAfter: '2026-10-12', minStars: 20.9, language: 'Jupyter Notebook', topic: 'llm' }),
    ).toBe('notebook in:name,description,topics created:>2026-10-12 stars:>20 language:"Jupyter Notebook" topic:llm');
  });

  it('asks the API by stars, 100 per page', () => {
    const url = new URL(buildSearchUrl({ words: 'memory mcp', createdAfter: '2026-10-12', minStars: 20 }));
    expect(url.origin + url.pathname).toBe('https://api.github.com/search/repositories');
    expect(url.searchParams.get('q')).toBe('memory mcp in:name,description,topics created:>2026-10-12 stars:>20');
    expect(url.searchParams.get('sort')).toBe('stars');
    expect(url.searchParams.get('order')).toBe('desc');
    expect(url.searchParams.get('per_page')).toBe('100');
    expect(new URL(buildSearchUrl({ words: 'x', createdAfter: '2026-10-12', minStars: 1 }, 500)).searchParams.get('per_page')).toBe('100');
  });
});

describe('parseSearch on the real answer', () => {
  const parsed = parseSearch(answer, NOW);

  it('turns every item into a card', () => {
    expect(parsed.status).toBe('ok');
    if (parsed.status !== 'ok') return;
    expect(parsed.total).toBe(24);
    expect(parsed.incomplete).toBe(false);
    expect(parsed.skipped).toBe(0);
    expect(parsed.cards.map(c => c.fullName)).toEqual([
      'Graphicle-AI/graphicle',
      'Glen-Web-App/best-agent-memory-mcp',
      'Riley-Coyote/mnemos-mcp',
    ]);
  });

  it('reads the fields as GitHub gave them and builds the link itself', () => {
    if (parsed.status !== 'ok') throw new Error('ok expected');
    const c = parsed.cards[0];
    expect(c).toMatchObject({
      url: 'https://github.com/Graphicle-AI/graphicle',
      stars: 561,
      license: 'Apache-2.0',
      source: 'search',
      offFilter: null,
    });
    expect(c.topics).toContain('agent-memory');
  });

  it('gives a newborn the birth average', () => {
    if (parsed.status !== 'ok') throw new Error('ok expected');
    const v = parsed.cards[0].velocity;
    expect(v.kind).toBe('newborn');
    if (v.kind !== 'newborn') return;
    expect(v.ageDays).toBeGreaterThan(28);
    expect(v.ageDays).toBeLessThan(29);
    expect(v.perDay).toBeCloseTo(561 / v.ageDays, 6);
  });
});

describe('parseSearch on what is not an answer', () => {
  it('says unreadable for a page that is not JSON, never zero results', () => {
    expect(parseSearch('<html>rate limited</html>', NOW)).toEqual({ status: 'unreadable', reason: 'NOT_JSON' });
  });

  it('says unreadable for a JSON error without items', () => {
    expect(parseSearch('{"message":"API rate limit exceeded"}', NOW)).toEqual({ status: 'unreadable', reason: 'NO_ITEMS' });
  });

  it('accepts an already parsed object', () => {
    expect(parseSearch({ total_count: 0, incomplete_results: false, items: [] }, NOW)).toMatchObject({ status: 'ok', cards: [] });
  });
});

describe('cardFromSearchItem', () => {
  it('skips an item whose name is not a repository', () => {
    expect(cardFromSearchItem({ full_name: '../../etc' }, NOW)).toBeNull();
    expect(cardFromSearchItem(null, NOW)).toBeNull();
    expect(parseSearch({ items: [{ full_name: 'a/b' }, { full_name: 'nope' }] }, NOW)).toMatchObject({ skipped: 1 });
  });

  it('keeps missing numbers null and their speed unknown', () => {
    const c = cardFromSearchItem({ full_name: 'a/b', created_at: '2026-11-10T00:00:00Z' }, NOW);
    expect(c).toMatchObject({ stars: null, forks: null, openIssues: null, license: null, archived: null });
    expect(c?.velocity).toEqual({ kind: 'unknown', reason: 'NO_COUNT' });
  });

  it('gives the birth average to anything the window let in, whatever the window', () => {
    const sixtyDaysOld = { full_name: 'a/b', stargazers_count: 600, created_at: new Date(NOW - 60 * 86_400_000).toISOString() };
    expect(cardFromSearchItem(sixtyDaysOld, NOW)?.velocity).toEqual({ kind: 'unknown', reason: 'TOO_OLD' });
    expect(cardFromSearchItem(sixtyDaysOld, NOW, 90)?.velocity).toMatchObject({ kind: 'newborn', perDay: 10 });
    expect(parseSearch({ items: [sixtyDaysOld] }, NOW, 90)).toMatchObject({ cards: [{ velocity: { kind: 'newborn' } }] });
  });

  it('drops a homepage that is not http(s) and topics that are not strings', () => {
    const c = cardFromSearchItem(
      { full_name: 'a/b', homepage: 'javascript:alert(1)', topics: ['ok', 3, null, 'fine'] },
      NOW,
    );
    expect(c?.homepage).toBeNull();
    expect(c?.topics).toEqual(['ok', 'fine']);
  });
});
