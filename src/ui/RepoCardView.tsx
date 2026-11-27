/**
 * RepoCardView — one repository, the way exploration mode shows it
 * (doc 223 §4.2): GitHub's numbers, the speed with its source, the README
 * excerpt as text. A drag past DRAG_DECIDE_PX decides like the buttons do:
 * right keeps, left passes. The only motion is the hand's (style §7).
 */
import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { Lang, Translate } from '../i18n/strings';
import { isAwesomeList, type RepoCard } from '../lib/card';
import { daysSince, formatCount, formatDays, formatSpeed } from '../lib/format';
import type { AskState } from '../lib/advice';
import { AnswerBlock } from './AnswerBlock';
import { IconExternal } from './icons';

// Not exported: a constant exported beside a component turns off Fast Refresh.
const DRAG_DECIDE_PX = 120;
const DRAG_SHOW_PX = 40;

export type ReadmeState =
  | { status: 'loading' }
  | { status: 'ok'; text: string }
  | { status: 'none' }
  | { status: 'error'; code: string };

interface Props {
  card: RepoCard;
  matchedBy: string[];
  readme: ReadmeState | undefined;
  lang: Lang;
  t: Translate;
  now: number;
  onPass: () => void;
  onKeep: () => void;
  onOpen: (url: string) => void;
  onRetryReadme: () => void;
  advice: AskState | undefined;
  onAsk: () => void;
}

/** Elements that keep their own pointer: a drag never starts on them. */
const OWN_POINTER = 'button, a, input, textarea, .desc, .readme p, .answer p';

export function RepoCardView({ card, matchedBy, readme, lang, t, now, onPass, onKeep, onOpen, onRetryReadme, advice, onAsk }: Props) {
  const [dx, setDx] = useState(0);
  const start = useRef<{ x: number; id: number } | null>(null);
  const [owner, repo] = card.fullName.split('/');
  const dragging = dx !== 0;

  const down = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as Element).closest(OWN_POINTER)) return;
    start.current = { x: e.clientX, id: e.pointerId };
    // Capture keeps the drag when the pointer leaves the card. It is a comfort:
    // the browser refuses it for a pointer it no longer tracks (seen with a
    // pointer released before React handled the event), and the drag still works.
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch (err) {
      console.debug('[mnemo-repo-discovery] pointer not captured', err);
    }
  };
  const move = (e: ReactPointerEvent<HTMLElement>) => {
    if (start.current?.id === e.pointerId) setDx(e.clientX - start.current.x);
  };
  const up = (e: ReactPointerEvent<HTMLElement>) => {
    if (start.current?.id !== e.pointerId) return;
    const d = e.clientX - start.current.x;
    start.current = null;
    setDx(0);
    if (d >= DRAG_DECIDE_PX) onKeep();
    else if (d <= -DRAG_DECIDE_PX) onPass();
  };
  const cancel = () => {
    start.current = null;
    setDx(0);
  };

  const age = daysSince(card.createdAt, now);
  const pushed = daysSince(card.pushedAt, now);

  return (
    <article
      className={`surface repo${card.offFilter ? ' off-filter' : ''}${dragging ? ' dragging' : ''}`}
      style={dx ? { transform: `translateX(${dx}px) rotate(${dx / 30}deg)` } : undefined}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={cancel}
      aria-label={card.fullName}
    >
      {dx >= DRAG_SHOW_PX && <span className="stamp keep">{t('action.keep')}</span>}
      {dx <= -DRAG_SHOW_PX && <span className="stamp pass">{t('action.pass')}</span>}

      {(card.offFilter || isAwesomeList(card) || card.archived || card.fork) && (
        <div className="tags">
          {card.offFilter && <span className="tag warning">{t('card.offFilter')}</span>}
          {isAwesomeList(card) && <span className="tag">{t('card.awesome')}</span>}
          {card.archived && <span className="tag muted">{t('card.archived')}</span>}
          {card.fork && <span className="tag muted">{t('card.fork')}</span>}
        </div>
      )}

      <h2>
        <span className="owner">{owner} / </span>
        {repo}
      </h2>
      <p className={`desc${card.description ? '' : ' none'}`}>{card.description ?? t('card.noDescription')}</p>

      <div className="speed">
        <span className="lab">{t('card.speed')}</span>
        <span className="v">{formatSpeed(lang, card.velocity, t)}</span>
      </div>

      <dl className="stats">
        <div><dt className="lab">{t('card.stars')}</dt><dd>{formatCount(lang, card.stars, t)}</dd></div>
        <div><dt className="lab">{t('card.age')}</dt><dd>{formatDays(age, t)}</dd></div>
        <div><dt className="lab">{t('card.forks')}</dt><dd>{formatCount(lang, card.forks, t)}</dd></div>
        <div><dt className="lab">{t('card.issues')}</dt><dd>{formatCount(lang, card.openIssues, t)}</dd></div>
        <div><dt className="lab">{t('card.pushed')}</dt><dd>{formatDays(pushed, t)}</dd></div>
        <div><dt className="lab">{t('card.language')}</dt><dd>{card.language ?? t('card.unknown')}</dd></div>
        <div><dt className="lab">{t('card.license')}</dt><dd>{card.license ?? t('card.unknown')}</dd></div>
      </dl>

      {matchedBy.length > 0 && (
        <div className="tags">
          <span className="lab">{t('card.foundBy')}</span>
          {matchedBy.map(l => <span key={l} className="topic">{l}</span>)}
        </div>
      )}
      {card.topics.length > 0 && (
        <div className="tags">{card.topics.slice(0, 10).map(tp => <span key={tp} className="topic">{tp}</span>)}</div>
      )}

      <section className="readme">
        <span className="lab">{t('readme.label')}</span>
        {(!readme || readme.status === 'loading') && <span className="lab reading">{t('readme.loading')}</span>}
        {readme?.status === 'ok' && <p>{readme.text}</p>}
        {readme?.status === 'none' && <span className="lab">{t('readme.none')}</span>}
        {readme?.status === 'error' && (
          <span className="row">
            <span className="lab danger-ink">{t('readme.failed', { code: readme.code })}</span>
            <button type="button" onClick={onRetryReadme}>{t('read.retry')}</button>
          </span>
        )}
      </section>

      <AnswerBlock t={t} state={advice} onAsk={onAsk} />

      <div className="tags">
        <button type="button" onClick={() => onOpen(card.url)} title={card.url}>
          <IconExternal />
          {t('action.open')}
        </button>
        {card.homepage && (
          <button type="button" onClick={() => card.homepage && onOpen(card.homepage)} title={card.homepage}>
            <IconExternal />
            {t('action.site')}
          </button>
        )}
      </div>
    </article>
  );
}
