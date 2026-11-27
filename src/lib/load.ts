/**
 * load — one read of the sources, from the keyword lines to the cards
 * (doc 223 §3, §4.1, §6.1).
 *
 * Everything goes through the host's `social.fetch` without a token:
 *  - it answers `{ status, body, encoding, truncated }` on a 2xx only and
 *    THROWS `HTTP_<code>` on anything else (the body is lost);
 *  - `truncated: true` means the body is a prefix: refused, never parsed;
 *  - the anonymous search quota is 10 a minute per address (measured on
 *    2026-11-11). The first 403 or 429 stops the searches: the lines not read
 *    are named, never shown as "no result".
 *
 * Pure: the host call, the sleep and the clock are injected.
 */
import { cardFromTrendingRow } from './deck';
import type { RepoCard } from './card';
import type { HostInvoke } from './invoke';
import { buildSearchUrl, parseSearch, windowStart } from './search';
import type { Settings } from './store';
import { parseTrending, trendingUrl } from './trending';
import { gapVelocity, pickVelocity, recordSighting, trimHistory, type StarHistory } from './velocity';

/** Between two searches; the quota is per minute, this only avoids a burst. */
export const SEARCH_SPACING_MS = 1_000;
/** The share of the state the history may take after a read (the store trims again on write). */
export const HISTORY_BUDGET_BYTES = 150_000;

export type LineStatus = 'ok' | 'unreadable' | 'error' | 'rate-limited' | 'not-read';

export interface LineReport {
  line: string;
  status: LineStatus;
  count: number;
  total: number | null;
  incomplete?: boolean;
  /** The host's or the parser's code: `HTTP_403`, `NOT_JSON`, `FETCH_TIMEOUT`… */
  code?: string;
}

export type TrendingStatus = 'rows' | 'empty' | 'unreadable' | 'error';

export interface TrendingReport {
  status: TrendingStatus;
  count: number;
  code?: string;
}

export interface ReadResult {
  at: string;
  lines: LineReport[];
  trending: TrendingReport;
  matched: RepoCard[];
  trendingCards: RepoCard[];
  /** Lower-cased `owner/repo` → the keyword lines that found it. */
  matchedBy: Record<string, string[]>;
  history: StarHistory;
}

interface HostFetchAnswer {
  status?: number;
  body?: string;
  encoding?: 'utf8' | 'base64';
  truncated?: boolean;
}

function base64Text(body: string): string {
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8').decode(bytes);
}

/** The text of a `social.fetch` answer. A prefix, a non-2xx or a missing body is an error. */
export function hostAnswerText(answer: unknown): string {
  const a = (answer && typeof answer === 'object' ? answer : {}) as HostFetchAnswer;
  if (a.truncated === true) throw new Error('HOST_FETCH_TRUNCATED');
  if (typeof a.status === 'number' && (a.status < 200 || a.status >= 300)) throw new Error(`HTTP_${a.status}`);
  if (typeof a.body !== 'string') throw new Error('HOST_FETCH_NO_BODY');
  return a.encoding === 'base64' ? base64Text(a.body) : a.body;
}

/**
 * Text through the host. `social.fetch` is gated by `vault:read`: its first
 * call can wait on the host's permission prompt, so it keeps the SDK's own
 * human-paced bound (the host gives up the network itself at 12 s).
 */
export async function hostText(invoke: HostInvoke, url: string): Promise<string> {
  return hostAnswerText(await invoke('social.fetch', { url }));
}

export function codeOf(err: unknown): string {
  const m = err instanceof Error ? err.message : String(err);
  return m.length > 120 ? `${m.slice(0, 117)}…` : m;
}

const isRateLimit = (code: string) => /\bHTTP_(403|429)\b/.test(code);

export interface ReadDeps {
  fetchText: (url: string) => Promise<string>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

export async function readSources(
  deps: ReadDeps,
  input: { lines: string[]; settings: Settings; history: StarHistory },
): Promise<ReadResult> {
  const now = deps.now();
  const at = new Date(now).toISOString();
  const lines: LineReport[] = [];
  const matched: RepoCard[] = [];
  const matchedBy: Record<string, string[]> = {};
  let stopped: string | null = null;

  for (let i = 0; i < input.lines.length; i += 1) {
    const line = input.lines[i];
    if (stopped) {
      lines.push({ line, status: 'not-read', count: 0, total: null, code: stopped });
      continue;
    }
    if (i > 0) await deps.sleep(SEARCH_SPACING_MS);
    const url = buildSearchUrl({
      words: line,
      createdAfter: windowStart(now, input.settings.windowDays),
      minStars: input.settings.minStars,
    });
    try {
      const parsed = parseSearch(await deps.fetchText(url), now, input.settings.windowDays);
      if (parsed.status === 'unreadable') {
        lines.push({ line, status: 'unreadable', count: 0, total: null, code: parsed.reason });
        continue;
      }
      lines.push({ line, status: 'ok', count: parsed.cards.length, total: parsed.total, incomplete: parsed.incomplete });
      for (const c of parsed.cards) {
        matched.push(c);
        const k = c.fullName.toLowerCase();
        const by = (matchedBy[k] ??= []);
        if (!by.includes(line)) by.push(line);
      }
    } catch (err) {
      const code = codeOf(err);
      if (isRateLimit(code)) {
        stopped = code;
        lines.push({ line, status: 'rate-limited', count: 0, total: null, code });
      } else {
        lines.push({ line, status: 'error', count: 0, total: null, code });
      }
    }
  }

  let trending: TrendingReport;
  let trendingCards: RepoCard[] = [];
  try {
    const parsed = parseTrending(await deps.fetchText(trendingUrl('daily')));
    if (parsed.status === 'rows') {
      trendingCards = parsed.rows.map(cardFromTrendingRow);
      trending = { status: 'rows', count: trendingCards.length };
    } else if (parsed.status === 'empty') {
      trending = { status: 'empty', count: 0 };
    } else {
      trending = { status: 'unreadable', count: 0, code: parsed.reason };
    }
  } catch (err) {
    trending = { status: 'error', count: 0, code: codeOf(err) };
  }

  // One sighting per repository and per read, whichever source saw it; then
  // the gap speed, when the history has a read at least an hour older. A card
  // of the trending page keeps GitHub's number: it is the one its off-filter
  // tag shows and the threshold judges (doc 223 §4.3, §17 choice 4). A card a
  // line found takes the gap, and the deck still prefers it for the same
  // repository found both ways.
  const history: StarHistory = { ...input.history };
  const sighted = new Set<string>();
  for (const c of [...matched, ...trendingCards]) {
    const k = c.fullName.toLowerCase();
    if (sighted.has(k)) continue;
    sighted.add(k);
    const next = recordSighting(history[k], c.stars, at);
    if (next) history[k] = next;
  }
  const withGap = (c: RepoCard): RepoCard => {
    const gap = gapVelocity(history[c.fullName.toLowerCase()]);
    return gap.kind === 'gap' ? { ...c, velocity: pickVelocity(gap, c.velocity) } : c;
  };

  return {
    at,
    lines,
    trending,
    matched: matched.map(withGap),
    trendingCards,
    matchedBy,
    history: trimHistory(history, now, HISTORY_BUDGET_BYTES),
  };
}
