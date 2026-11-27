/**
 * One real pass against GitHub, outside the app (doc 223 §8, lot 1).
 *
 * It fetches the way the cartridge will through `social.fetch`: a browser
 * User-Agent, NO token. So the quota it spends is the anonymous one of this
 * machine's address: 2 search calls, 1 trending page, a few raw README reads.
 *
 * Run from this folder with a borrowed tsx:
 *   ../mnemo-budget/node_modules/.bin/tsx scripts/live-pass.ts "memory mcp" "local llm"
 */
import { buildDeck, cardFromTrendingRow } from '../src/lib/deck';
import { readmeCandidates, readmeExcerpt } from '../src/lib/readme';
import { DEFAULT_MIN_STARS, buildSearchUrl, parseKeywordLines, parseSearch, windowStart } from '../src/lib/search';
import { parseTrending, trendingUrl } from '../src/lib/trending';
import type { RepoCard } from '../src/lib/card';
import type { Velocity } from '../src/lib/velocity';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const TIMEOUT_MS = 12_000;

async function get(url: string): Promise<{ status: number; body: string; remaining: string | null }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctrl.signal });
    return { status: r.status, body: await r.text(), remaining: r.headers.get('x-ratelimit-remaining') };
  } finally {
    clearTimeout(timer);
  }
}

function speed(v: Velocity): string {
  switch (v.kind) {
    case 'trending':
      return `${v.count} ${v.period} (trending page)`;
    case 'newborn':
      return `${v.perDay.toFixed(1)}/day since birth (${v.ageDays.toFixed(1)} d)`;
    case 'gap':
      return `${v.delta >= 0 ? '+' : ''}${v.delta} in ${v.hours.toFixed(1)} h (seen by the app)`;
    default:
      return `unknown (${v.reason})`;
  }
}

async function main(): Promise<void> {
  const now = Date.now();
  const { lines } = parseKeywordLines(process.argv.slice(2).join('\n') || 'memory mcp');

  const matched: RepoCard[] = [];
  for (const words of lines) {
    const url = buildSearchUrl({ words, createdAfter: windowStart(now), minStars: DEFAULT_MIN_STARS });
    const res = await get(url);
    const parsed = parseSearch(res.body, now);
    console.log(`search "${words}": HTTP ${res.status}, quota left ${res.remaining ?? '?'},`,
      parsed.status === 'ok' ? `${parsed.cards.length} cards of ${parsed.total ?? '?'}` : `UNREADABLE ${parsed.reason}`);
    if (parsed.status === 'ok') matched.push(...parsed.cards);
  }

  const page = await get(trendingUrl('daily'));
  const trending = parseTrending(page.body);
  console.log(`trending daily: HTTP ${page.status}, ${page.body.length} chars,`,
    trending.status === 'rows' ? `${trending.rows.length} rows, ${trending.skipped} skipped` : JSON.stringify(trending));

  const deck = buildDeck({
    matched,
    trending: trending.status === 'rows' ? trending.rows.map(cardFromTrendingRow) : [],
    done: new Set(),
    offFilterEnabled: true,
  });
  console.log(`\ndeck: ${deck.length} cards\n`);
  for (const c of deck.slice(0, 12)) {
    console.log(`${c.offFilter ? '[off-filter] ' : ''}${c.fullName}  ★${c.stars ?? '?'}  ${speed(c.velocity)}  ${c.language ?? '-'}  ${c.license ?? '-'}`);
  }

  const first = deck[0];
  if (first) {
    for (const url of readmeCandidates(first.fullName)) {
      const r = await get(url);
      if (r.status !== 200) {
        console.log(`\nREADME ${url.split('/HEAD/')[1]}: HTTP ${r.status}`);
        continue;
      }
      console.log(`\nREADME of ${first.fullName} (${url.split('/HEAD/')[1]}):\n${readmeExcerpt(r.body, 400) ?? '(nothing readable)'}`);
      break;
    }
  }
}

main().catch(err => {
  console.error('live pass failed:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
