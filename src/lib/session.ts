/**
 * session — the decisions the screen makes from a read and the saved state,
 * kept out of React so they are tested (the cartridge has no component
 * runner until its install, doc 223 §11).
 */
import type { RepoCard } from './card';
import { buildDeck } from './deck';
import type { CachedRead } from './readCache';
import { decided, type KeptRepo, type Saved } from './store';

/**
 * The cards in the order they are shown.
 *
 * - Without any keyword line there is no filter to be outside of: every
 *   trending card is shown, none carries the off-filter label.
 * - `front` is the repository just brought back by an undo: it returns on
 *   top, not at its sorted place further down.
 */
export function deckFor(read: CachedRead, saved: Saved, front: string | null): RepoCard[] {
  const noKeywords = read.lines.length === 0;
  const deck = buildDeck({
    matched: noKeywords ? read.trendingCards : read.matched,
    trending: noKeywords ? [] : read.trendingCards,
    done: decided(saved),
    offFilterEnabled: !noKeywords && saved.settings.offFilter,
    offFilterPerDay: saved.settings.offFilterPerDay,
    every: saved.settings.every,
  });
  if (!front) return deck;
  const i = deck.findIndex(c => c.fullName.toLowerCase() === front.toLowerCase());
  return i > 0 ? [deck[i], ...deck.slice(0, i), ...deck.slice(i + 1)] : deck;
}

/** What the list keeps of a card on the day it is kept. */
export function snapshotFor(card: RepoCard, matchedBy: string[], now: number): KeptRepo {
  return {
    fullName: card.fullName,
    keptAt: new Date(now).toISOString(),
    note: '',
    description: card.description,
    language: card.language,
    license: card.license,
    stars: card.stars,
    velocity: card.velocity,
    offFilter: card.offFilter !== null,
    matchedBy: card.offFilter ? [] : matchedBy,
  };
}

/**
 * Nothing could be read at all: every line failed or was not read, and the
 * trending page neither listed rows nor said it had none. The screen shows an
 * error then, never an empty deck.
 */
export function readFailed(read: CachedRead): boolean {
  const anyLine = read.lines.some(l => l.status === 'ok');
  const trendingAnswered = read.trending.status === 'rows' || read.trending.status === 'empty';
  return !anyLine && !trendingAnswered;
}
