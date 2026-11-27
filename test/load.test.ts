// @vitest-environment node
/**
 * One read of the sources, with the host answering like `social.fetch`
 * (throws HTTP_<code> on a non-2xx, flags a truncated body). Real pages of
 * 2026-11-11 as answers. Runs with `--globals`.
 */
import { readFileSync } from 'node:fs';
import { hostAnswerText, hostText, readSources, type ReadDeps } from '../src/lib/load';
import { DEFAULT_SETTINGS } from '../src/lib/store';

const NOW = Date.UTC(2026, 10, 11, 22, 0, 0);
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf-8');
const SEARCH = fixture('search-memory-mcp-2026-11-11.json');
const TRENDING = fixture('trending-daily-2026-11-11.html');

function deps(answer: (url: string) => string | Error, now = NOW): ReadDeps & { urls: string[]; slept: number[] } {
  const urls: string[] = [];
  const slept: number[] = [];
  return {
    urls,
    slept,
    now: () => now,
    sleep: async ms => { slept.push(ms); },
    fetchText: async url => {
      urls.push(url);
      const a = answer(url);
      if (a instanceof Error) throw a;
      return a;
    },
  };
}
const isTrending = (url: string) => url.startsWith('https://github.com/trending');

describe('hostAnswerText', () => {
  it('refuses a truncated body, a non-2xx and a missing body', () => {
    expect(() => hostAnswerText({ status: 200, body: 'x', truncated: true })).toThrow('HOST_FETCH_TRUNCATED');
    expect(() => hostAnswerText({ status: 404, body: 'x' })).toThrow('HTTP_404');
    expect(() => hostAnswerText({ status: 200 })).toThrow('HOST_FETCH_NO_BODY');
    expect(hostAnswerText({ status: 200, body: 'ok' })).toBe('ok');
    // "été" in UTF-8 bytes, base64-encoded the way the host sends a binary-typed body.
    expect(hostAnswerText({ status: 200, body: 'w6l0w6k=', encoding: 'base64' })).toBe('été');
  });

  it('asks social.fetch with the url', async () => {
    const calls: unknown[] = [];
    const text = await hostText(async (action, payload) => { calls.push([action, payload]); return { status: 200, body: 'b' }; }, 'https://x.y');
    expect(text).toBe('b');
    expect(calls).toEqual([['social.fetch', { url: 'https://x.y' }]]);
  });
});

describe('readSources', () => {
  it('reads each line, then the trending page, and reports each', async () => {
    const d = deps(url => (isTrending(url) ? TRENDING : SEARCH));
    const r = await readSources(d, { lines: ['memory mcp', 'agent memory'], settings: DEFAULT_SETTINGS, history: {} });
    expect(d.urls).toHaveLength(3);
    expect(d.urls[0]).toContain('created%3A%3E2026-10-12');
    expect(d.slept).toEqual([1_000]);
    expect(r.lines.map(l => [l.line, l.status, l.count, l.total])).toEqual([
      ['memory mcp', 'ok', 3, 24],
      ['agent memory', 'ok', 3, 24],
    ]);
    expect(r.trending).toEqual({ status: 'rows', count: 3 });
    expect(r.matchedBy['graphicle-ai/graphicle']).toEqual(['memory mcp', 'agent memory']);
  });

  it('stops the searches at the first 403 and names the lines not read', async () => {
    let n = 0;
    const d = deps(url => (isTrending(url) ? TRENDING : ++n === 2 ? new Error('HTTP_403') : SEARCH));
    const r = await readSources(d, { lines: ['a', 'b', 'c', 'd'], settings: DEFAULT_SETTINGS, history: {} });
    expect(r.lines.map(l => [l.status, l.code ?? null])).toEqual([
      ['ok', null],
      ['rate-limited', 'HTTP_403'],
      ['not-read', 'HTTP_403'],
      ['not-read', 'HTTP_403'],
    ]);
    expect(d.urls.filter(u => !isTrending(u))).toHaveLength(2);
    // The trending page is not the search quota: it is still read.
    expect(r.trending.status).toBe('rows');
  });

  it('stops at a 429 too, the other answer of the search quota', async () => {
    let n = 0;
    const d = deps(url => (isTrending(url) ? TRENDING : ++n === 1 ? new Error('HTTP_429') : SEARCH));
    const r = await readSources(d, { lines: ['a', 'b'], settings: DEFAULT_SETTINGS, history: {} });
    expect(r.lines.map(l => [l.status, l.code ?? null])).toEqual([['rate-limited', 'HTTP_429'], ['not-read', 'HTTP_429']]);
    expect(d.urls.filter(u => !isTrending(u))).toHaveLength(1);
  });

  it('keeps going after another error and says which', async () => {
    let n = 0;
    const d = deps(url => (isTrending(url) ? TRENDING : ++n === 1 ? new Error('FETCH_TIMEOUT') : '<html>proxy</html>'));
    const r = await readSources(d, { lines: ['a', 'b'], settings: DEFAULT_SETTINGS, history: {} });
    expect(r.lines.map(l => [l.status, l.code])).toEqual([
      ['error', 'FETCH_TIMEOUT'],
      ['unreadable', 'NOT_JSON'],
    ]);
  });

  it('says the trending page failed instead of showing nothing', async () => {
    const d = deps(url => (isTrending(url) ? new Error('HTTP_503') : SEARCH));
    expect((await readSources(d, { lines: [], settings: DEFAULT_SETTINGS, history: {} })).trending).toEqual({
      status: 'error',
      count: 0,
      code: 'HTTP_503',
    });
    const d2 = deps(url => (isTrending(url) ? '<html>changed</html>' : SEARCH));
    expect((await readSources(d2, { lines: [], settings: DEFAULT_SETTINGS, history: {} })).trending).toEqual({
      status: 'unreadable',
      count: 0,
      code: 'NO_ROWS',
    });
  });

  it('records one sighting per repository; a trending card keeps its trending number', async () => {
    const d = deps(url => (isTrending(url) ? TRENDING : SEARCH));
    const history = {
      'meta/astryx': [{ stars: 22_847, at: new Date(NOW - 24 * 3_600_000).toISOString() }],
      'graphicle-ai/graphicle': [{ stars: 560, at: new Date(NOW - 10 * 60_000).toISOString() }],
    };
    const r = await readSources(d, { lines: ['memory mcp'], settings: DEFAULT_SETTINGS, history });
    // A trending card keeps GitHub's number, the one its off-filter tag shows (doc 223 §17, choice 4).
    const astryx = r.trendingCards.find(c => c.fullName === 'meta/astryx');
    expect(astryx?.velocity.kind).toBe('trending');
    expect(r.history['meta/astryx'][0]).toMatchObject({ stars: 22_847 });
    // Ten minutes is too soon: the search card keeps its birth average.
    expect(r.matched.find(c => c.fullName === 'Graphicle-AI/graphicle')?.velocity.kind).toBe('newborn');
    expect(r.history['meta/astryx']).toHaveLength(2);
    expect(r.history['graphicle-ai/graphicle']).toHaveLength(2);
    expect(Object.keys(r.history)).toHaveLength(6);
  });

  it('records one sighting for a repository found by a line AND on the trending page', async () => {
    // meta/astryx is in the trending fixture; here a search finds it too.
    const both = JSON.stringify({
      total_count: 1,
      incomplete_results: false,
      items: [{ full_name: 'meta/astryx', stargazers_count: 24_847, created_at: '2026-01-09T00:00:00Z' }],
    });
    const d = deps(url => (isTrending(url) ? TRENDING : both));
    const r = await readSources(d, { lines: ['design system'], settings: DEFAULT_SETTINGS, history: {} });
    expect(r.history['meta/astryx']).toHaveLength(1);
    // A first sight says so, never "less than an hour" from two reads of the same instant.
    expect(r.trendingCards.find(c => c.fullName === 'meta/astryx')?.velocity.kind).toBe('trending');
    expect(r.matched[0].velocity).toEqual({ kind: 'unknown', reason: 'TOO_OLD' });
  });

  it('reads ten lines without touching the quota guard', async () => {
    const d = deps(url => (isTrending(url) ? TRENDING : SEARCH));
    const lines = Array.from({ length: 10 }, (_, i) => `topic ${i}`);
    const r = await readSources(d, { lines, settings: DEFAULT_SETTINGS, history: {} });
    expect(r.lines.every(l => l.status === 'ok')).toBe(true);
    expect(d.slept).toHaveLength(9);
  });

  it('gives a matched card its birth average up to the window of the person', async () => {
    const old = JSON.stringify({ items: [{ full_name: 'a/b', stargazers_count: 600, created_at: new Date(NOW - 60 * 86_400_000).toISOString() }] });
    const d = deps(url => (isTrending(url) ? TRENDING : old));
    const r = await readSources(d, { lines: ['x'], settings: { ...DEFAULT_SETTINGS, windowDays: 90 }, history: {} });
    expect(r.matched[0].velocity).toMatchObject({ kind: 'newborn', perDay: 10 });
  });

  it('searches with the settings of the person', async () => {
    const d = deps(url => (isTrending(url) ? TRENDING : SEARCH));
    await readSources(d, { lines: ['x'], settings: { ...DEFAULT_SETTINGS, windowDays: 7, minStars: 50 }, history: {} });
    const q = new URL(d.urls[0]).searchParams.get('q');
    expect(q).toBe('x in:name,description,topics created:>2026-11-04 stars:>50');
  });
});
