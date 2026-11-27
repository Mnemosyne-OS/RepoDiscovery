/**
 * format — numbers, dates and speeds in words, for the card (doc 223 §3:
 * every speed names its source). Pure: the translate function is passed in.
 */
import type { Key, Lang } from '../i18n/strings';
import type { Velocity } from './velocity';

type T = (key: Key, vars?: Record<string, string | number>) => string;

const DAY_MS = 24 * 60 * 60_000;

/** A count in the reader's digits, or the unknown word when GitHub gave none. */
export function formatCount(lang: Lang, n: number | null, t: T): string {
  if (n === null) return t('card.unknown');
  return new Intl.NumberFormat(lang).format(n);
}

/** Up to one decimal under 10, whole numbers above: "4.2", "205". */
export function formatRate(lang: Lang, n: number): string {
  const digits = Math.abs(n) < 10 ? 1 : 0;
  return new Intl.NumberFormat(lang, { maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(n);
}

/** A speed in words, naming its source: trending page, birth average or measured gap (§3). */
export function formatSpeed(lang: Lang, v: Velocity, t: T): string {
  switch (v.kind) {
    case 'trending': {
      const n = new Intl.NumberFormat(lang).format(v.count);
      return t(v.period === 'today' ? 'speed.today' : v.period === 'this week' ? 'speed.week' : 'speed.month', { n });
    }
    case 'newborn':
      return t('speed.newborn', { n: formatRate(lang, v.perDay) });
    case 'gap': {
      const delta = `${v.delta >= 0 ? '+' : ''}${new Intl.NumberFormat(lang).format(v.delta)}`;
      return t('speed.gap', { delta, hours: formatRate(lang, v.hours) });
    }
    default:
      return t(`speed.${v.reason}` as Key);
  }
}

/** Whole days since an ISO instant, or null when it does not parse. */
export function daysSince(iso: string | null, now: number): number | null {
  if (!iso) return null;
  const at = Date.parse(iso);
  return Number.isFinite(at) ? Math.max(0, Math.floor((now - at) / DAY_MS)) : null;
}

/** A number of days in words, or the unknown word. */
export function formatDays(n: number | null, t: T): string {
  return n === null ? t('card.unknown') : t('card.days', { n });
}

/** Hour and minute of an ISO instant; the raw text when it does not parse. */
export function formatTime(lang: Lang, iso: string): string {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit' }).format(d) : iso;
}

/** Day, month and year of an ISO instant; the raw text when it does not parse. */
export function formatDate(lang: Lang, iso: string): string {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric' }).format(d) : iso;
}
