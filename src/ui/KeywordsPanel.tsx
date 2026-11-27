/**
 * KeywordsPanel — the keyword lines, what each search answered, the
 * trending page's answer, and the settings (doc 223 §4.1, §4.3).
 * A line that was not read says why: never an empty count.
 */
import { useEffect, useState } from 'react';
import type { Translate } from '../i18n/strings';
import type { ProposalState } from '../lib/advice';
import type { LineReport, TrendingReport } from '../lib/load';
import { MAX_KEYWORD_LINES, parseKeywordLines } from '../lib/search';
import type { Settings } from '../lib/store';

interface Props {
  t: Translate;
  draft: string;
  onDraft: (text: string) => void;
  onApply: () => void;
  applyHot: boolean;
  busy: boolean;
  lines: LineReport[] | null;
  trending: TrendingReport | null;
  settings: Settings;
  onSettings: (next: Settings) => void;
  proposals: ProposalState;
  onPropose: () => void;
  onTogglePick: (line: string) => void;
  onAddPicked: () => void;
}

function lineResult(t: Translate, l: LineReport): { text: string; cls: string } {
  switch (l.status) {
    case 'ok': {
      const base = l.total === null ? t('line.okNoTotal', { count: l.count }) : t('line.ok', { count: l.count, total: l.total });
      return { text: l.incomplete ? `${base} · ${t('line.partial')}` : base, cls: 'info-ink' };
    }
    case 'unreadable':
      return { text: t('line.unreadable'), cls: 'danger-ink' };
    case 'rate-limited':
      return { text: t('line.rateLimited'), cls: 'warning-ink' };
    case 'not-read':
      return { text: t('line.notRead'), cls: 'warning-ink' };
    default:
      return { text: t('line.error', { code: l.code ?? '?' }), cls: 'danger-ink' };
  }
}

function trendingResult(t: Translate, r: TrendingReport): { text: string; cls: string } {
  switch (r.status) {
    case 'rows':
      return { text: t('trending.rows', { n: r.count }), cls: 'info-ink' };
    case 'empty':
      return { text: t('trending.empty'), cls: '' };
    case 'unreadable':
      return { text: t('trending.unreadable'), cls: 'danger-ink' };
    default:
      return { text: t('trending.error', { code: r.code ?? '?' }), cls: 'danger-ink' };
  }
}

/**
 * A number setting typed freely and applied when the field is left or Enter
 * is pressed. An empty or non-numeric entry gives the last value back: a
 * cleared field never stores 0 (the caller clamps the rest).
 */
function NumField({ id, value, min, max, disabled, onCommit }: {
  id: string;
  value: number;
  min: number;
  max?: number;
  disabled?: boolean;
  onCommit: (n: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const n = draft.trim() === '' ? NaN : Number(draft);
    if (Number.isFinite(n) && n !== value) onCommit(n);
    else setDraft(String(value));
  };
  return (
    <input
      id={id}
      className="num-input"
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      value={draft}
      disabled={disabled}
      onChange={e => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={e => {
        if (e.key === 'Enter') commit();
      }}
    />
  );
}

export function KeywordsPanel({ t, draft, onDraft, onApply, applyHot, busy, lines, trending, settings, onSettings, proposals, onPropose, onTogglePick, onAddPicked }: Props) {
  const { dropped } = parseKeywordLines(draft);
  return (
    <div className="side">
      <section className="surface panel">
        <div className="panel-head">
          <span className="lab">{t('keywords.label')}</span>
          <span className="row">
            <button type="button" onClick={onPropose} disabled={proposals.status === 'loading'}>
              {t('keywords.propose')}
            </button>
            <button type="button" className={applyHot ? 'primary' : ''} onClick={onApply} disabled={busy}>
              {t('keywords.apply')}
            </button>
          </span>
        </div>
        <span className="lab">{t('keywords.proposeCost')}</span>
        <textarea
          className="text-input"
          value={draft}
          placeholder={t('keywords.placeholder')}
          aria-label={t('keywords.label')}
          spellCheck={false}
          onChange={e => onDraft(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              if (!busy) onApply();
            }
          }}
        />
        {dropped > 0 && <span className="lab warning-ink">{t('keywords.dropped', { n: dropped, max: MAX_KEYWORD_LINES })}</span>}
        {proposals.status === 'loading' && <span className="lab reading">{t('advice.loading')}</span>}
        {proposals.status === 'error' && <span className="lab danger-ink">{t('keywords.proposeFailed', { code: proposals.code })}</span>}
        {proposals.status === 'ok' && (
          <div className="proposals">
            {proposals.lines.length === 0 ? (
              <span className="lab">{t('keywords.noProposal')}</span>
            ) : (
              <>
                <span className="lab">{t('keywords.proposals')}</span>
                <div className="tags">
                  {proposals.lines.map(l => (
                    <button
                      key={l}
                      type="button"
                      className={`chip-tile${proposals.picked.includes(l) ? ' chosen' : ''}`}
                      aria-pressed={proposals.picked.includes(l)}
                      onClick={() => onTogglePick(l)}
                    >
                      {l}
                    </button>
                  ))}
                </div>
                <button type="button" onClick={onAddPicked} disabled={proposals.picked.length === 0}>
                  {t('keywords.add')}
                </button>
              </>
            )}
            <span className="lab">
              {proposals.sources.length
                ? t('advice.readIn', { vaults: proposals.sources.map(s => `${s.vault} (${s.count})`).join(' · ') })
                : t('advice.noMemory')}
            </span>
          </div>
        )}
        {lines && (
          <ul className="lines">
            {lines.length === 0 && <li><span className="q lab">{t('keywords.none')}</span></li>}
            {lines.map(l => {
              const r = lineResult(t, l);
              return (
                <li key={l.line}>
                  <span className="q">{l.line}</span>
                  <span className={`r ${r.cls}`}>{r.text}</span>
                </li>
              );
            })}
            {trending && (
              <li>
                <span className="q lab">{t('trending.label')}</span>
                <span className={`r ${trendingResult(t, trending).cls}`}>{trendingResult(t, trending).text}</span>
              </li>
            )}
          </ul>
        )}
      </section>

      <section className="surface panel">
        <span className="lab">{t('settings.label')}</span>
        <div className="settings">
          <label htmlFor="rd-window">{t('settings.window')}</label>
          <NumField id="rd-window" value={settings.windowDays} min={1} max={365} onCommit={n => onSettings({ ...settings, windowDays: n })} />
          <label htmlFor="rd-min">{t('settings.minStars')}</label>
          <NumField id="rd-min" value={settings.minStars} min={0} onCommit={n => onSettings({ ...settings, minStars: n })} />
          <label className="check" htmlFor="rd-off">
            <input
              id="rd-off"
              type="checkbox"
              checked={settings.offFilter}
              onChange={e => onSettings({ ...settings, offFilter: e.target.checked })}
            />
            {t('settings.offFilter')}
          </label>
          <span />
          <label className="check" htmlFor="rd-watch">
            <input
              id="rd-watch"
              type="checkbox"
              checked={settings.watch}
              onChange={e => onSettings({ ...settings, watch: e.target.checked })}
            />
            {t('settings.watch')}
          </label>
          <span />
          <label htmlFor="rd-per-day">{t('settings.offFilterPerDay')}</label>
          <NumField id="rd-per-day" value={settings.offFilterPerDay} min={1} disabled={!settings.offFilter} onCommit={n => onSettings({ ...settings, offFilterPerDay: n })} />
          <label htmlFor="rd-every">{t('settings.every')}</label>
          <NumField id="rd-every" value={settings.every} min={2} max={50} disabled={!settings.offFilter} onCommit={n => onSettings({ ...settings, every: n })} />
        </div>
      </section>
    </div>
  );
}
