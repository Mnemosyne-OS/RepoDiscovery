/**
 * search — keyword lines to GitHub repository searches, and their answers to
 * cards (doc 223 §4.1).
 *
 * Measured on 2026-11-11:
 *  - keywords sorted by stars WITHOUT a date window return the giants
 *    (affaan-m/ECC 301 323, deer-flow, mem0): useless for discovery;
 *  - with `created:>` and a star floor, `memory mcp` returned 24 on-topic
 *    repositories; the window and the floor are the point of the query;
 *  - `sort=created` does not exist for repository search: results come back
 *    by relevance. Only `stars` is used here;
 *  - a search item already carries every field a card shows, so a card costs
 *    no extra call.
 *
 * Pure: the caller fetches (`social.fetch`, no token), this builds and parses.
 */
import {
  countOrNull,
  httpUrlOrNull,
  isFullName,
  isoOrNull,
  repoUrl,
  textOrNull,
  type RepoCard,
} from './card';
import { NEWBORN_MAX_AGE_DAYS, newbornVelocity, type Velocity } from './velocity';

/**
 * Ten lines at most: one read must fit the anonymous search quota, 10 a
 * minute per address (measured 2026-11-11). Lines 11 and 12 of a 12-line
 * list would hit the 403 on every read.
 */
export const MAX_KEYWORD_LINES = 10;
export const DEFAULT_WINDOW_DAYS = 30;
export const DEFAULT_MIN_STARS = 20;
export const PER_PAGE = 100;

export interface KeywordLines {
  lines: string[];
  /** Lines past MAX_KEYWORD_LINES, counted so the screen can say it. */
  dropped: number;
}

/**
 * One line, one search. Whitespace is collapsed, empty lines go, a line that
 * repeats another (ignoring case) goes. Words inside a line are never split
 * into separate searches: "agent memory" is one query, not two.
 */
export function parseKeywordLines(text: string): KeywordLines {
  const seen = new Set<string>();
  const all: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    const key = line.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    all.push(line);
  }
  return { lines: all.slice(0, MAX_KEYWORD_LINES), dropped: Math.max(0, all.length - MAX_KEYWORD_LINES) };
}

export interface SearchQuery {
  words: string;
  /** `YYYY-MM-DD`: repositories created strictly after this day. */
  createdAfter: string;
  minStars: number;
  language?: string | null;
  topic?: string | null;
}

/** `YYYY-MM-DD`, `days` before `now`, in UTC: GitHub dates are UTC. */
export function windowStart(now: number, days = DEFAULT_WINDOW_DAYS): string {
  return new Date(now - days * 24 * 60 * 60_000).toISOString().slice(0, 10);
}

/** Wrap a qualifier value in quotes when it holds a space (`language:"Jupyter Notebook"`). */
function qualifierValue(v: string): string {
  const t = v.trim().replace(/"/g, '');
  return /\s/.test(t) ? `"${t}"` : t;
}

export function buildSearchQ(q: SearchQuery): string {
  const parts = [
    q.words.replace(/\s+/g, ' ').trim(),
    'in:name,description,topics',
    `created:>${q.createdAfter}`,
    `stars:>${Math.max(0, Math.floor(q.minStars))}`,
  ];
  if (q.language && q.language.trim()) parts.push(`language:${qualifierValue(q.language)}`);
  if (q.topic && q.topic.trim()) parts.push(`topic:${qualifierValue(q.topic)}`);
  return parts.filter(Boolean).join(' ');
}

export function buildSearchUrl(q: SearchQuery, perPage = PER_PAGE): string {
  const params = new URLSearchParams({
    q: buildSearchQ(q),
    sort: 'stars',
    order: 'desc',
    per_page: String(Math.min(100, Math.max(1, Math.floor(perPage)))),
  });
  return `https://api.github.com/search/repositories?${params.toString()}`;
}

export type SearchParse =
  | { status: 'ok'; cards: RepoCard[]; total: number | null; incomplete: boolean; skipped: number }
  | { status: 'unreadable'; reason: 'NOT_JSON' | 'NO_ITEMS' };

/**
 * A search answer to cards. An item without a valid `full_name` is skipped
 * and counted; every other missing field stays `null` on the card. The
 * velocity set here is the birth average (§3.2); the caller replaces it with
 * a measured gap when it has one.
 */
export function parseSearch(body: string | unknown, now: number, maxAgeDays = NEWBORN_MAX_AGE_DAYS): SearchParse {
  let data: unknown = body;
  if (typeof body === 'string') {
    try {
      data = JSON.parse(body);
    } catch {
      // Not JSON: an HTML error page, a proxy page. Said, never treated as zero results.
      return { status: 'unreadable', reason: 'NOT_JSON' };
    }
  }
  const items = (data as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return { status: 'unreadable', reason: 'NO_ITEMS' };
  const cards: RepoCard[] = [];
  let skipped = 0;
  for (const it of items) {
    const card = cardFromSearchItem(it, now, maxAgeDays);
    if (card) cards.push(card);
    else skipped += 1;
  }
  const d = data as { total_count?: unknown; incomplete_results?: unknown };
  return {
    status: 'ok',
    cards,
    total: countOrNull(d.total_count),
    incomplete: d.incomplete_results === true,
    skipped,
  };
}

/**
 * `maxAgeDays` is the search window: a repository the window let in always
 * gets its birth average, whatever the window (a 90-day window must not show
 * "too old" on its own results).
 */
export function cardFromSearchItem(raw: unknown, now: number, maxAgeDays = NEWBORN_MAX_AGE_DAYS): RepoCard | null {
  if (!raw || typeof raw !== 'object') return null;
  const it = raw as Record<string, unknown>;
  if (!isFullName(it.full_name)) return null;
  const stars = countOrNull(it.stargazers_count);
  const createdAt = isoOrNull(it.created_at);
  const license = (it.license as { spdx_id?: unknown } | null | undefined)?.spdx_id;
  const velocity: Velocity = newbornVelocity(stars, createdAt, now, maxAgeDays);
  return {
    fullName: it.full_name,
    url: repoUrl(it.full_name),
    description: textOrNull(it.description),
    language: textOrNull(it.language),
    license: textOrNull(license),
    stars,
    forks: countOrNull(it.forks_count),
    openIssues: countOrNull(it.open_issues_count),
    createdAt,
    pushedAt: isoOrNull(it.pushed_at),
    topics: Array.isArray(it.topics) ? it.topics.filter((t): t is string => typeof t === 'string') : [],
    archived: typeof it.archived === 'boolean' ? it.archived : null,
    fork: typeof it.fork === 'boolean' ? it.fork : null,
    homepage: httpUrlOrNull(it.homepage),
    source: 'search',
    velocity,
    offFilter: null,
  };
}
