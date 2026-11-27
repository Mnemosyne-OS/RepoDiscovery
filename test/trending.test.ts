// @vitest-environment node
/**
 * Trending page parser, on rows of the real page fetched on 2026-11-11
 * (doc 223 §2). Runs with `--globals`: this cartridge has no runner of its
 * own until its install (memory: cartridge-without-vitest-borrow-one-with-globals).
 */
import { readFileSync } from 'node:fs';
import { decodeEntities, htmlToText, parseTrending, trendingUrl } from '../src/lib/trending';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf-8');

describe('parseTrending on the real daily page', () => {
  const parsed = parseTrending(fixture('trending-daily-2026-11-11.html'));

  it('reads the three rows kept from the page', () => {
    expect(parsed.status).toBe('rows');
    if (parsed.status !== 'rows') return;
    expect(parsed.rows.map(r => r.fullName)).toEqual([
      'meta/astryx',
      'shadcn/improve',
      'GoogleChrome/modern-web-guidance-src',
    ]);
    expect(parsed.skipped).toBe(0);
  });

  it('reads every field of a full row, as GitHub printed it', () => {
    if (parsed.status !== 'rows') throw new Error('rows expected');
    expect(parsed.rows[0]).toEqual({
      fullName: 'meta/astryx',
      description: "An open source design system that's fully customizable and agent ready",
      language: 'TypeScript',
      stars: 24847,
      forks: 1941,
      starsInPeriod: 2842,
      period: 'today',
    });
  });

  it('keeps a missing language as null, never as a guess', () => {
    if (parsed.status !== 'rows') throw new Error('rows expected');
    const row = parsed.rows[1];
    expect(row.language).toBeNull();
    expect(row.stars).toBe(10804);
    expect(row.description).toMatch(/^Use your most capable model/);
  });

  it('keeps a missing description as null', () => {
    if (parsed.status !== 'rows') throw new Error('rows expected');
    const row = parsed.rows[2];
    expect(row.description).toBeNull();
    expect(row.language).toBe('TypeScript');
    expect(row.stars).toBe(1696);
    expect(row.forks).toBe(137);
  });
});

describe('parseTrending outcomes', () => {
  it('reads "this week" on the weekly page', () => {
    const parsed = parseTrending(fixture('trending-weekly-2026-11-11.html'));
    if (parsed.status !== 'rows') throw new Error('rows expected');
    expect(parsed.rows).toHaveLength(2);
    for (const r of parsed.rows) {
      expect(r.period).toBe('this week');
      expect(r.starsInPeriod).toBeGreaterThan(0);
    }
  });

  it('tells GitHub saying "nothing for these choices" apart from an unreadable page', () => {
    expect(parseTrending(fixture('trending-empty-2026-11-11.html'))).toEqual({ status: 'empty' });
    expect(parseTrending('<html><body><main>Something else entirely</main></body></html>')).toEqual({
      status: 'unreadable',
      reason: 'NO_ROWS',
    });
  });

  it('says unreadable when rows exist but none carries a repository name', () => {
    const html = '<article class="Box-row"><h3>no link here</h3></article>';
    expect(parseTrending(html)).toEqual({ status: 'unreadable', reason: 'NO_READABLE_ROW' });
  });

  it('skips and counts a row whose name is not a repository', () => {
    const good = '<article class="Box-row"><h2><a href="/a/b">a / b</a></h2></article>';
    const bad = '<article class="Box-row"><h2><a href="/login?return_to=x">x</a></h2></article>';
    const parsed = parseTrending(good + bad);
    expect(parsed).toMatchObject({ status: 'rows', skipped: 1 });
  });

  it('leaves counts null when the links are missing, never 0', () => {
    const parsed = parseTrending('<article class="Box-row"><h2><a href="/a/b">a / b</a></h2></article>');
    if (parsed.status !== 'rows') throw new Error('rows expected');
    expect(parsed.rows[0]).toMatchObject({ stars: null, forks: null, starsInPeriod: null, period: null });
  });

  it('reads the singular "1 star today"', () => {
    const parsed = parseTrending(
      '<article class="Box-row"><h2><a href="/a/b">a / b</a></h2><span>1 star today</span></article>',
    );
    if (parsed.status !== 'rows') throw new Error('rows expected');
    expect(parsed.rows[0]).toMatchObject({ starsInPeriod: 1, period: 'today' });
  });
});

describe('text out of GitHub HTML', () => {
  it('drops tags, keeps emoji and decodes entities', () => {
    expect(htmlToText('<g-emoji alias="rocket">🚀</g-emoji> Fast &amp; small')).toBe('🚀 Fast & small');
    expect(htmlToText('<img src=x onerror=alert(1)>Hi')).toBe('Hi');
    expect(htmlToText('   <b> </b> ')).toBeNull();
  });

  it('decodes numeric entities and leaves unknown ones as written', () => {
    expect(decodeEntities('it&#39;s &#x2014; &unknown;')).toBe("it's — &unknown;");
  });
});

describe('trendingUrl', () => {
  it('builds the page for a period and a language', () => {
    expect(trendingUrl('daily')).toBe('https://github.com/trending?since=daily');
    expect(trendingUrl('weekly', 'TypeScript')).toBe('https://github.com/trending/typescript?since=weekly');
    expect(trendingUrl('daily', 'C#')).toBe('https://github.com/trending/c%23?since=daily');
    expect(trendingUrl('monthly', '  ')).toBe('https://github.com/trending?since=monthly');
  });
});
