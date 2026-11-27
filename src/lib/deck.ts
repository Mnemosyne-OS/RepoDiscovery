/**
 * deck — the order of the cards in exploration mode (doc 223 §4.2, §4.3).
 *
 * - Cards that match a keyword come first, fastest first. Speed is only used
 *   to ORDER; each card still names the source of its number.
 * - A trending card that matches no keyword enters the deck only when its
 *   speed reaches the off-filter threshold, and carries why (`offFilter`).
 *   One such card is slipped in after every `every - 1` matched cards.
 * - A repository passed (←) or kept (→) never comes back.
 *
 * Pure.
 */
import { repoUrl, type RepoCard } from './card';
import type { TrendingRow } from './trending';
import { perDayOf, pickVelocity, trendingVelocity } from './velocity';

/** Off-filter threshold by default, in stars per day (a setting, §9 q3). */
export const DEFAULT_OFF_FILTER_PER_DAY = 200;
/** One off-filter card in this many (§9 q3). */
export const DEFAULT_OFF_FILTER_EVERY = 5;

/** A trending row as a card. Fields the page does not show stay `null`. */
export function cardFromTrendingRow(row: TrendingRow): RepoCard {
  return {
    fullName: row.fullName,
    url: repoUrl(row.fullName),
    description: row.description,
    language: row.language,
    license: null,
    stars: row.stars,
    forks: row.forks,
    openIssues: null,
    createdAt: null,
    pushedAt: null,
    topics: [],
    archived: null,
    fork: null,
    homepage: null,
    source: 'trending',
    velocity: trendingVelocity(row.starsInPeriod, row.period),
    offFilter: null,
  };
}

/** Faster first; unknown speeds after every known one, then by stars. */
export function bySpeed(a: RepoCard, b: RepoCard): number {
  const va = perDayOf(a.velocity);
  const vb = perDayOf(b.velocity);
  if (va !== null && vb !== null && va !== vb) return vb - va;
  if (va !== null && vb === null) return -1;
  if (va === null && vb !== null) return 1;
  return (b.stars ?? -1) - (a.stars ?? -1);
}

export interface DeckInput {
  matched: RepoCard[];
  trending: RepoCard[];
  /** `owner/repo` already passed or kept. */
  done: ReadonlySet<string>;
  offFilterEnabled: boolean;
  offFilterPerDay?: number;
  every?: number;
}

export function buildDeck(input: DeckInput): RepoCard[] {
  const threshold = input.offFilterPerDay ?? DEFAULT_OFF_FILTER_PER_DAY;
  const every = Math.max(2, Math.floor(input.every ?? DEFAULT_OFF_FILTER_EVERY));
  const key = (c: RepoCard) => c.fullName.toLowerCase();
  const done = new Set([...input.done].map(s => s.toLowerCase()));

  // A matched repository that is also on the trending page shows the speed
  // `pickVelocity` ranks first: a gap the app measured, else GitHub's trending
  // number, which beats a birth average. Without this, a card at 900 today
  // sorted behind one at 9 a day because only its search copy was kept.
  const trendingByKey = new Map(dedupe(input.trending).map(t => [key(t), t.velocity] as const));
  const matched = dedupe(input.matched.filter(c => !done.has(key(c))))
    .map(c => {
      const t = trendingByKey.get(key(c));
      return t ? { ...c, velocity: pickVelocity(c.velocity, t) } : c;
    })
    .sort(bySpeed);
  const matchedKeys = new Set(matched.map(key));

  const off: RepoCard[] = [];
  if (input.offFilterEnabled) {
    for (const c of dedupe(input.trending)) {
      if (done.has(key(c)) || matchedKeys.has(key(c))) continue;
      const v = c.velocity;
      if (v.kind === 'unknown' || v.perDay < threshold) continue;
      off.push({ ...c, offFilter: v });
    }
    off.sort(bySpeed);
  }

  const deck: RepoCard[] = [];
  let m = 0;
  let o = 0;
  while (m < matched.length || o < off.length) {
    for (let i = 0; i < every - 1 && m < matched.length; i += 1) deck.push(matched[m++]);
    if (o < off.length) deck.push(off[o++]);
  }
  return deck;
}

/** The first occurrence of each repository wins (the caller passes its best source first). */
function dedupe(cards: RepoCard[]): RepoCard[] {
  const seen = new Set<string>();
  const out: RepoCard[] = [];
  for (const c of cards) {
    const k = c.fullName.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(c);
  }
  return out;
}
