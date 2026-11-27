/**
 * trending — read github.com/trending (doc 223 §3.1).
 *
 * The page is HTML with no contract. Measured on 2026-11-11: 10 rows a day,
 * 13 a week, 14 on /trending/typescript, 0 with `spoken_language_code=fr`;
 * each row is an `<article class="Box-row">` with the name in its `<h2>`,
 * an optional description `<p class="col-9 …">`, an optional
 * `itemprop="programmingLanguage"`, the star and fork counts as links to
 * `/stargazers` and `/forks`, and "N stars today" (or "this week"). robots.txt
 * does not disallow /trending for `User-agent: *`.
 *
 * Three outcomes, never confused:
 *  - `rows`: what the page listed;
 *  - `empty`: GitHub itself says there is nothing for these choices
 *    (the "blankslate" it renders, measured on the fr page);
 *  - `unreadable`: neither rows nor that message. The markup changed or the
 *    page is not the page. The screen says "unreadable", NEVER "nothing is
 *    rising".
 *
 * Pure: the caller fetches (`social.fetch`), this only parses.
 */
import { countOrNull, isFullName } from './card';
import type { TrendingPeriod } from './velocity';

export type TrendingSince = 'daily' | 'weekly' | 'monthly';

export interface TrendingRow {
  fullName: string;
  description: string | null;
  language: string | null;
  stars: number | null;
  forks: number | null;
  /** "N stars today / this week / this month": GitHub's number, as written. */
  starsInPeriod: number | null;
  period: TrendingPeriod | null;
}

export type TrendingParse =
  | { status: 'rows'; rows: TrendingRow[]; skipped: number }
  | { status: 'empty' }
  | { status: 'unreadable'; reason: 'NO_ROWS' | 'NO_READABLE_ROW' };

/**
 * The page for a period and an optional language. The language slug is
 * GitHub's: lower case, spaces as dashes, the rest percent-encoded (`c#`
 * becomes `c%23`). Only `typescript` was measured.
 */
export function trendingUrl(since: TrendingSince, language?: string | null): string {
  const lang = (language ?? '').trim();
  const path = lang ? `/trending/${encodeURIComponent(lang.toLowerCase().replace(/\s+/g, '-'))}` : '/trending';
  return `https://github.com${path}?since=${since}`;
}

const ARTICLE = /<article\b[^>]*class="[^"]*\bBox-row\b[^"]*"[^>]*>([\s\S]*?)<\/article>/g;
const NAME = /<h2\b[^>]*>[\s\S]*?<a\b[^>]*?\bhref="\/([^"?#]+)"/;
const DESCRIPTION = /<p\b[^>]*class="[^"]*\bcol-9\b[^"]*"[^>]*>([\s\S]*?)<\/p>/;
const LANGUAGE = /itemprop="programmingLanguage"[^>]*>([^<]*)</;
const PERIOD = /([\d,]+)\s+stars?\s+(today|this week|this month)/;

export function parseTrending(html: string): TrendingParse {
  const articles = [...html.matchAll(ARTICLE)].map(m => m[1]);
  if (articles.length === 0) {
    return /\bblankslate\b/.test(html) && /trending repositories/i.test(html)
      ? { status: 'empty' }
      : { status: 'unreadable', reason: 'NO_ROWS' };
  }
  const rows: TrendingRow[] = [];
  let skipped = 0;
  for (const a of articles) {
    const row = parseRow(a);
    if (row) rows.push(row);
    else skipped += 1;
  }
  if (rows.length === 0) return { status: 'unreadable', reason: 'NO_READABLE_ROW' };
  return { status: 'rows', rows, skipped };
}

function parseRow(article: string): TrendingRow | null {
  const name = NAME.exec(article)?.[1]?.trim();
  if (!isFullName(name)) return null;
  const desc = DESCRIPTION.exec(article)?.[1];
  const lang = LANGUAGE.exec(article)?.[1];
  const period = PERIOD.exec(article);
  return {
    fullName: name,
    description: desc === undefined ? null : htmlToText(desc),
    language: lang === undefined ? null : htmlToText(lang),
    stars: linkCount(article, name, 'stargazers'),
    forks: linkCount(article, name, 'forks'),
    starsInPeriod: period ? parseCount(period[1]) : null,
    period: period ? (period[2] as TrendingPeriod) : null,
  };
}

/** The number GitHub prints at the end of the `/stargazers` or `/forks` link. */
function linkCount(article: string, fullName: string, tail: 'stargazers' | 'forks'): number | null {
  const href = `href="/${fullName}/${tail}"`;
  const i = article.indexOf(href);
  if (i < 0) return null;
  const close = article.indexOf('</a>', i);
  if (close < 0) return null;
  const inner = article.slice(i, close).replace(/<svg[\s\S]*?<\/svg>/g, '');
  const m = />\s*([\d,]+)\s*$/.exec(inner);
  return m ? parseCount(m[1]) : null;
}

function parseCount(s: string): number | null {
  return countOrNull(Number(s.replace(/,/g, '')));
}

/**
 * Tags out, entities decoded, whitespace collapsed. The result is TEXT and is
 * rendered as text: nothing from GitHub ever reaches the DOM as HTML
 * (doc 193 §11). `null` when nothing is left.
 */
export function htmlToText(fragment: string): string | null {
  const text = decodeEntities(fragment.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
  return text.length > 0 ? text : null;
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED[body.toLowerCase()] ?? whole;
  });
}
