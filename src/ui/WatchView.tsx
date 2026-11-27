/**
 * WatchView — what the background watch brought (doc 223 §4.5, lot 4): new
 * repositories for the keyword lines, new releases of the followed ones,
 * and the state of the passes, said as it is (the first pass, the last
 * error, what the twelve targets left out).
 */
import type { Lang, Translate } from '../i18n/strings';
import { formatDate, formatTime } from '../lib/format';
import { WATCH_PAGE, type Arrival, type WatchPlan, type WatchStatus } from '../lib/watch';
import { IconExternal, IconKeep } from './icons';

export type WatchInfo =
  | { status: 'loading' }
  | { status: 'off' }
  | { status: 'error'; code: string }
  | { status: 'ok'; arrivals: Arrival[]; watch: WatchStatus | null; plan: WatchPlan | null };

interface Props {
  info: WatchInfo;
  /** Keyword lines whose last read counted more results than one watch page holds. */
  wideLines: string[];
  lang: Lang;
  t: Translate;
  onSeen: (ids: string[]) => void;
  onOpen: (url: string) => void;
}

function releaseUrl(a: Arrival): string | null {
  if (!a.fullName) return null;
  return a.label ? `https://github.com/${a.fullName}/releases/tag/${encodeURIComponent(a.label)}` : `https://github.com/${a.fullName}/releases`;
}

export function WatchView({ info, wideLines, lang, t, onSeen, onOpen }: Props) {
  if (info.status === 'loading') return <div className="surface empty"><span className="lab reading">{t('read.loading')}</span></div>;
  if (info.status === 'off') return <div className="surface empty"><h2>{t('watch.off')}</h2></div>;
  if (info.status === 'error') return <div className="surface empty" role="alert"><h2>{t('watch.failed', { code: info.code })}</h2></div>;

  const { arrivals, watch, plan } = info;
  const repos = arrivals.filter(a => a.kind === 'repo');
  const releases = arrivals.filter(a => a.kind === 'release');

  const row = (a: Arrival) => {
    const url = a.kind === 'release' ? releaseUrl(a) : a.fullName ? `https://github.com/${a.fullName}` : null;
    return (
      <li key={`${a.kind}:${a.id}`} className="surface kept">
        <span className="lab">{a.at ? formatDate(lang, a.at) : t('card.unknown')}</span>
        <h3>{a.kind === 'release' ? `${a.fullName ?? a.sources[0]} · ${a.label ?? ''}` : (a.label ?? a.sources[0])}</h3>
        {a.kind === 'repo' && (
          <div className="tags">
            <span className="lab">{t('card.foundBy')}</span>
            {a.sources.map(s => <span key={s} className="topic">{s}</span>)}
          </div>
        )}
        <div className="actions">
          {url && (
            <button type="button" onClick={() => onOpen(url)} title={url}>
              <IconExternal />
              {a.kind === 'release' ? t('watch.release') : t('action.open')}
            </button>
          )}
          <button type="button" onClick={() => onSeen([a.id])}>
            <IconKeep />
            {t('watch.seen')}
          </button>
        </div>
      </li>
    );
  };

  return (
    <div className="watch">
      <section className="surface panel">
        <div className="tags">
          {watch && watch.intervalMin > 0 && <span className="lab">{t('watch.every', { n: watch.intervalMin })}</span>}
          {watch?.lastRunAt && <span className="lab">{t('watch.lastRun', { time: formatTime(lang, watch.lastRunAt) })}</span>}
          {watch && <span className="lab">{t('watch.targets', { n: watch.targets })}</span>}
        </div>
        {watch && watch.targets === 0 && <span className="lab">{t('watch.noTarget')}</span>}
        {watch && watch.targets > 0 && !watch.lastRunAt && <span className="lab warning-ink">{t('watch.firstPass')}</span>}
        {watch?.lastError && <span className="lab danger-ink">{t('watch.lastError', { code: watch.lastError })}</span>}
        {plan && plan.unwatchedFollowed.length > 0 && (
          <div className="tags">
            <span className="lab warning-ink">{t('watch.unwatched', { n: plan.unwatchedFollowed.length })}</span>
            {plan.unwatchedFollowed.map(n => <span key={n} className="topic">{n}</span>)}
          </div>
        )}
        {plan && plan.overlapDropped > 0 && <span className="lab warning-ink">{t('watch.overlapDropped', { n: plan.overlapDropped })}</span>}
        {wideLines.map(line => <span key={line} className="lab warning-ink">{t('watch.wide', { line, n: WATCH_PAGE })}</span>)}
        {arrivals.length > 0 && (
          <button type="button" onClick={() => onSeen(arrivals.map(a => a.id))}>{t('watch.allSeen')}</button>
        )}
      </section>

      {arrivals.length === 0 && <div className="surface empty"><h2>{t('watch.empty')}</h2></div>}
      {repos.length > 0 && (
        <>
          <span className="lab">{t('watch.newRepos')}</span>
          <ul className="g-grid">{repos.map(row)}</ul>
        </>
      )}
      {releases.length > 0 && (
        <>
          <span className="lab">{t('watch.newReleases')}</span>
          <ul className="g-grid">{releases.map(row)}</ul>
        </>
      )}
    </div>
  );
}
