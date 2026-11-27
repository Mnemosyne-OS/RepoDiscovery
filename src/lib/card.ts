/**
 * card — the one shape every source turns a repository into (doc 223 §7).
 *
 * A card carries GitHub's numbers as read, never a derived score. Every
 * number is `null` when the source did not give it: an absent count is not
 * zero, and treating it as zero is how GitHub Watch once fabricated 40
 * phantom stars (doc 193 §10.1, point 5).
 *
 * Pure: no I/O, no React, no bridge.
 */
import type { Velocity } from './velocity';

export type CardSource = 'search' | 'trending';

export interface RepoCard {
  /** `owner/repo`, validated by `isFullName`. */
  fullName: string;
  /** Always `https://github.com/<fullName>`, built here, never read from a page. */
  url: string;
  description: string | null;
  language: string | null;
  /** SPDX id (`MIT`, `Apache-2.0`), `NOASSERTION` kept as GitHub says it. */
  license: string | null;
  stars: number | null;
  forks: number | null;
  openIssues: number | null;
  createdAt: string | null;
  pushedAt: string | null;
  topics: string[];
  archived: boolean | null;
  fork: boolean | null;
  /** http(s) only; anything else is dropped so it can never become a link. */
  homepage: string | null;
  /**
   * Which reader built the card. Neither the screen nor the chronicle
   * shows it: the speed names its own source. Kept for the tests and the
   * live pass.
   */
  source: CardSource;
  /** The speed shown on the card, with the source that produced it (§3). */
  velocity: Velocity;
  /** Set when the card entered the deck WITHOUT matching a keyword (§4.3). */
  offFilter: Velocity | null;
}

/**
 * GitHub's own rules, a little looser on the repo part: owner is letters,
 * digits and dashes; repo adds dots and underscores. Anything else is not a
 * repository we will build a URL for.
 */
const FULL_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

export function isFullName(s: unknown): s is string {
  return typeof s === 'string' && FULL_NAME.test(s) && !s.endsWith('/.') && !s.endsWith('/..');
}

export function repoUrl(fullName: string): string {
  return `https://github.com/${fullName}`;
}

/** A finite, non-negative integer, or `null`. Never coerces a missing field to 0. */
export function countOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null;
}

export function textOrNull(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim();
  return t.length > 0 ? t : null;
}

export function httpUrlOrNull(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return /^https?:\/\/[^\s]+$/i.test(t) ? t : null;
}

/** An ISO instant GitHub wrote, kept only when it parses. */
export function isoOrNull(v: unknown): string | null {
  return typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null;
}

/**
 * A list a person can propose a line to (§7). Read from GitHub's own topics
 * or the conventional `awesome-` prefix; the card only shows a label.
 */
export function isAwesomeList(card: Pick<RepoCard, 'fullName' | 'topics'>): boolean {
  if (card.topics.some(t => t === 'awesome-list' || t === 'awesome')) return true;
  const repo = card.fullName.split('/')[1] ?? '';
  return /^awesome([-_.]|$)/i.test(repo);
}
