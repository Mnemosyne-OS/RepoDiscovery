/**
 * KeptList — the repositories kept, newest first, each with its note
 * (doc 223 §4.4). The note is written when the field loses focus, not on
 * every key. Lot 3 adds the memory; this list lives in the durable state.
 */
import type { Key, Lang, Translate } from '../i18n/strings';
import type { AskState } from '../lib/advice';
import { formatCount, formatDate, formatSpeed } from '../lib/format';
import { NOTE_MAX_CHARS, type KeptRepo, type MemoryState } from '../lib/store';
import { AnswerBlock } from './AnswerBlock';
import { IconExternal, IconFollow, IconRemove } from './icons';

interface Props {
  kept: KeptRepo[];
  lang: Lang;
  t: Translate;
  onNote: (fullName: string, note: string) => void;
  onRemove: (fullName: string) => void;
  onOpen: (url: string) => void;
  onRetryMemory: (fullName: string) => void;
  advice: Record<string, AskState>;
  onAsk: (k: KeptRepo) => void;
  /** Keep the answer on screen apart from the note (empty text: take it away). */
  onKeepAnswer: (k: KeptRepo, text: string) => void;
  followed: string[];
  /** Followed repositories the watch's twelve targets left out. */
  unwatched: string[];
  onToggleFollow: (fullName: string) => void;
  /** Repositories whose removal waits for its undo delay: shown as one line with « Undo ». */
  removing: string[];
  onCancelRemove: (fullName: string) => void;
}

/** The memory line of a kept repository: what memory holds, in words, and whether a retry is offered. */
function memoryLine(t: Translate, m: MemoryState | undefined): { text: string; cls: string; retry: boolean } {
  if (!m) return { text: t('memory.failed', { code: '—' }), cls: 'warning-ink', retry: true };
  switch (m.status) {
    case 'pending':
      return { text: t('memory.pending'), cls: 'reading', retry: false };
    case 'written':
      return { text: t('memory.written'), cls: 'success-ink', retry: false };
    case 'no-id':
      return { text: t('memory.noId'), cls: 'warning-ink', retry: false };
    case 'stale':
      return { text: t('memory.stale', { code: m.code }), cls: 'warning-ink', retry: true };
    default:
      return { text: t('memory.failed' as Key, { code: m.code }), cls: 'danger-ink', retry: true };
  }
}

export function KeptList({ kept, lang, t, onNote, onRemove, onOpen, onRetryMemory, advice, onAsk, onKeepAnswer, followed, unwatched, onToggleFollow, removing, onCancelRemove }: Props) {
  const followedSet = new Set(followed.map(n => n.toLowerCase()));
  const unwatchedSet = new Set(unwatched.map(n => n.toLowerCase()));
  const removingSet = new Set(removing.map(n => n.toLowerCase()));
  if (kept.length === 0) {
    return (
      <div className="surface empty">
        <h2>{t('kept.empty')}</h2>
      </div>
    );
  }
  return (
    <ul className="g-grid">
      {kept.map(k => {
        const [owner, repo] = k.fullName.split('/');
        const url = `https://github.com/${k.fullName}`;
        if (removingSet.has(k.fullName.toLowerCase())) {
          return (
            <li key={k.fullName} className="surface kept removing" role="status">
              <span className="lab">{t('kept.removing', { name: k.fullName })}</span>
              <button type="button" className="primary" onClick={() => onCancelRemove(k.fullName)}>{t('kept.removeUndo')}</button>
            </li>
          );
        }
        return (
          <li key={k.fullName} className="surface kept">
            <span className="lab">{t('kept.at', { date: formatDate(lang, k.keptAt) })}</span>
            <h3>
              <span className="owner">{owner} / </span>
              {repo}
            </h3>
            {k.description && <p>{k.description}</p>}
            <p className="lab">
              {t('kept.when')} · {t('card.stars')} {formatCount(lang, k.stars, t)} · {formatSpeed(lang, k.velocity, t)}
            </p>
            {(k.offFilter || followedSet.has(k.fullName.toLowerCase())) && (
              <div className="tags">
                {followedSet.has(k.fullName.toLowerCase()) && (
                  unwatchedSet.has(k.fullName.toLowerCase())
                    ? <span className="tag warning">{t('kept.followedUnwatched')}</span>
                    : <span className="tag">{t('kept.followed')}</span>
                )}
                {k.offFilter && <span className="tag warning">{t('card.offFilter')}</span>}
              </div>
            )}
            {k.matchedBy.length > 0 && (
              <div className="tags">
                <span className="lab">{t('card.foundBy')}</span>
                {k.matchedBy.map(l => <span key={l} className="topic">{l}</span>)}
              </div>
            )}
            <textarea
              key={k.note}
              className="text-input"
              aria-label={`${t('kept.note')} · ${k.fullName}`}
              placeholder={t('kept.notePlaceholder')}
              defaultValue={k.note}
              maxLength={NOTE_MAX_CHARS}
              onBlur={e => {
                if (e.target.value !== k.note) onNote(k.fullName, e.target.value);
              }}
            />
            {(() => {
              const m = memoryLine(t, k.memory);
              return (
                <div className="tags">
                  <span className={`lab ${m.cls}`}>{m.text}</span>
                  {m.retry && <button type="button" onClick={() => onRetryMemory(k.fullName)}>{t('memory.retry')}</button>}
                </div>
              );
            })()}
            <AnswerBlock
              t={t}
              state={advice[k.fullName.toLowerCase()]}
              onAsk={() => onAsk(k)}
              extra={(() => {
                const a = advice[k.fullName.toLowerCase()];
                return a?.status === 'ok'
                  ? <button type="button" onClick={() => onKeepAnswer(k, a.answer.text)}>{t('advice.keep')}</button>
                  : null;
              })()}
            />
            {k.modelAnswer && (
              <section className="answer kept-answer" aria-label={`${t('advice.kept')} · ${k.fullName}`}>
                <span className="lab">{t('advice.kept')} · {t('advice.keptHint')}</span>
                <p>{k.modelAnswer}</p>
                <span className="row">
                  <button type="button" onClick={() => onKeepAnswer(k, '')}>{t('advice.drop')}</button>
                </span>
              </section>
            )}
            <div className="actions">
              <button type="button" onClick={() => onOpen(url)} title={url}>
                <IconExternal />
                {t('action.open')}
              </button>
              <button type="button" onClick={() => onToggleFollow(k.fullName)} aria-pressed={followedSet.has(k.fullName.toLowerCase())}>
                <IconFollow />
                {followedSet.has(k.fullName.toLowerCase()) ? t('action.unfollow') : t('action.follow')}
              </button>
              <button type="button" onClick={() => onRemove(k.fullName)}>
                <IconRemove />
                {t('kept.remove')}
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
