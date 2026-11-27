/**
 * AnswerBlock — "What can I do with it?" and its answer (doc 223 §5). The
 * cost is written beside the button, where touch and keyboard see it too:
 * one model call, billed on a cloud route, on a click only. The
 * answer is shown as text, with the vaults it read, or the plain fact that it
 * read none.
 */
import type { ReactNode } from 'react';
import type { Translate } from '../i18n/strings';
import type { AskState } from '../lib/advice';

interface Props {
  t: Translate;
  state: AskState | undefined;
  onAsk: () => void;
  /** Shown under a good answer (the kept list's "add to the note"). */
  extra?: ReactNode;
}

export function AnswerBlock({ t, state, onAsk, extra }: Props) {
  return (
    <section className="answer">
      {(!state || state.status === 'error') && (
        <span className="row">
          <button type="button" onClick={onAsk}>{t('advice.ask')}</button>
          <span className="lab">{t('advice.cost')}</span>
        </span>
      )}
      {state?.status === 'loading' && <span className="lab reading">{t('advice.loading')}</span>}
      {state?.status === 'error' && <span className="lab danger-ink">{t('advice.failed', { code: state.code })}</span>}
      {state?.status === 'ok' && (
        <>
          <p>{state.answer.text}</p>
          <span className="lab">
            {state.answer.sources.length
              ? t('advice.readIn', { vaults: state.answer.sources.map(s => `${s.vault} (${s.count})`).join(' · ') })
              : t('advice.noMemory')}
          </span>
          {extra}
        </>
      )}
    </section>
  );
}
