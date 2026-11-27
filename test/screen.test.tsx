/**
 * The screen's pieces mounted alone (jsdom), for the rules that live in the
 * rendering (doc 223 cold review, 2026-11-12): the watch says only what it
 * knows, a followed repository left out says so, the cost is written where
 * touch and keyboard see it, "Add" searches nothing, a cleared number field
 * takes its value back. Runs with `--globals`.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { translate, type Key } from '../src/i18n/strings';
import { defaultSaved, type KeptRepo } from '../src/lib/store';
import type { WatchStatus } from '../src/lib/watch';
import { AnswerBlock } from '../src/ui/AnswerBlock';
import { KeptList } from '../src/ui/KeptList';
import { KeywordsPanel } from '../src/ui/KeywordsPanel';
import { WatchView } from '../src/ui/WatchView';

const t = (k: Key, v?: Record<string, string | number>) => translate('en', k, v);
const noop = () => undefined;

const status = (over: Partial<WatchStatus> = {}): WatchStatus => ({
  registered: true, targets: 3, intervalMin: 60, lastRunAt: null, lastError: null, unread: 0, ...over,
});

describe('WatchView', () => {
  const arrival = { id: '7', kind: 'repo' as const, sources: ['memory mcp', 'local llm'], label: 'a/b', at: '2026-11-12T02:00:00Z', fullName: 'a/b' };

  it('says there is nothing to watch, and no first pass, no default cadence, with no target', () => {
    render(
      <WatchView
        info={{ status: 'ok', arrivals: [], watch: status({ targets: 0, intervalMin: 0 }), plan: null }}
        wideLines={[]} lang="en" t={t} onSeen={noop} onOpen={noop}
      />,
    );
    expect(screen.getByText(t('watch.noTarget'))).toBeTruthy();
    expect(screen.queryByText(t('watch.firstPass'))).toBeNull();
    expect(screen.queryByText(/A pass every/)).toBeNull();
  });

  it('says the first pass and the cadence when there are targets', () => {
    render(<WatchView info={{ status: 'ok', arrivals: [], watch: status(), plan: null }} wideLines={[]} lang="en" t={t} onSeen={noop} onOpen={noop} />);
    expect(screen.getByText(t('watch.firstPass'))).toBeTruthy();
    expect(screen.getByText(t('watch.every', { n: 60 }))).toBeTruthy();
    expect(screen.queryByText(t('watch.noTarget'))).toBeNull();
  });

  it('names the followed repositories left out, the wide lines, and both lines of one arrival', () => {
    const onSeen = vi.fn();
    render(
      <WatchView
        info={{ status: 'ok', arrivals: [arrival], watch: status({ lastRunAt: '2026-11-12T02:00:00Z' }), plan: { targets: [], unwatchedFollowed: ['old/one', 'old/two'], overlapDropped: 0 } }}
        wideLines={['ai agent']} lang="en" t={t} onSeen={onSeen} onOpen={noop}
      />,
    );
    expect(screen.getByText('old/one')).toBeTruthy();
    expect(screen.getByText('old/two')).toBeTruthy();
    expect(screen.getByText(t('watch.wide', { line: 'ai agent', n: 100 }))).toBeTruthy();
    expect(screen.getByText('memory mcp')).toBeTruthy();
    expect(screen.getByText('local llm')).toBeTruthy();
    fireEvent.click(screen.getByText(t('watch.seen')));
    expect(onSeen).toHaveBeenCalledWith(['7']);
  });
});

describe('KeptList', () => {
  const kept = (fullName: string): KeptRepo => ({
    fullName, keptAt: '2026-11-12T01:00:00Z', note: '', description: null, language: null, license: null, stars: 3,
    velocity: { kind: 'unknown', reason: 'FIRST_SIGHT' }, offFilter: false, matchedBy: [],
  });

  it('says "followed, not watched" for a follow the twelve targets left out', () => {
    render(
      <KeptList
        kept={[kept('a/watched'), kept('b/left')]} lang="en" t={t} onNote={noop} onRemove={noop} onOpen={noop}
        onRetryMemory={noop} advice={{}} onAsk={noop} onKeepAnswer={noop} removing={[]} onCancelRemove={noop}
        followed={['a/watched', 'b/left']} unwatched={['B/LEFT']} onToggleFollow={noop}
      />,
    );
    expect(screen.getAllByText(t('kept.followed'))).toHaveLength(1);
    expect(screen.getAllByText(t('kept.followedUnwatched'))).toHaveLength(1);
  });

  it('shows a removal waiting for its undo as one line, and undoes it (doc 223 §17, choice 2)', () => {
    const onCancelRemove = vi.fn();
    const onRemove = vi.fn();
    render(
      <KeptList
        kept={[kept('a/going'), kept('b/staying')]} lang="en" t={t} onNote={noop} onRemove={onRemove} onOpen={noop}
        onRetryMemory={noop} advice={{}} onAsk={noop} onKeepAnswer={noop} removing={['A/GOING']} onCancelRemove={onCancelRemove}
        followed={[]} unwatched={[]} onToggleFollow={noop}
      />,
    );
    expect(screen.getByText(t('kept.removing', { name: 'a/going' }))).toBeTruthy();
    // The note field of the repository being removed is gone; the other one stays.
    expect(screen.queryByLabelText(`${t('kept.note')} · a/going`)).toBeNull();
    expect(screen.getByLabelText(`${t('kept.note')} · b/staying`)).toBeTruthy();
    fireEvent.click(screen.getByText(t('kept.removeUndo')));
    expect(onCancelRemove).toHaveBeenCalledWith('a/going');
    expect(onRemove).not.toHaveBeenCalled();
  });

  it('keeps a model answer in its own block, never in the note (doc 223 §17, choice 5)', () => {
    const onKeepAnswer = vi.fn();
    const answer = { text: 'Use it for X', sources: [] };
    render(
      <KeptList
        kept={[{ ...kept('a/b'), note: 'mine', modelAnswer: 'kept earlier' }]} lang="en" t={t} onNote={noop} onRemove={noop}
        onOpen={noop} onRetryMemory={noop} advice={{ 'a/b': { status: 'ok', answer } }} onAsk={noop}
        onKeepAnswer={onKeepAnswer} removing={[]} onCancelRemove={noop} followed={[]} unwatched={[]} onToggleFollow={noop}
      />,
    );
    expect(screen.getByLabelText(`${t('advice.kept')} · a/b`).textContent).toContain('kept earlier');
    expect((screen.getByLabelText(`${t('kept.note')} · a/b`) as HTMLTextAreaElement).value).toBe('mine');
    fireEvent.click(screen.getByText(t('advice.keep')));
    expect(onKeepAnswer).toHaveBeenLastCalledWith(expect.objectContaining({ fullName: 'a/b' }), 'Use it for X');
    fireEvent.click(screen.getByText(t('advice.drop')));
    expect(onKeepAnswer).toHaveBeenLastCalledWith(expect.objectContaining({ fullName: 'a/b' }), '');
  });
});

describe('AnswerBlock', () => {
  it('writes the cost beside the button and asks on a click only', () => {
    const onAsk = vi.fn();
    render(<AnswerBlock t={t} state={undefined} onAsk={onAsk} />);
    expect(screen.getByText(t('advice.cost'))).toBeTruthy();
    const button = screen.getByText(t('advice.ask'));
    fireEvent.mouseOver(button);
    fireEvent.focus(button);
    expect(onAsk).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(onAsk).toHaveBeenCalledTimes(1);
  });
});

describe('KeywordsPanel', () => {
  const props = () => ({
    t, draft: 'memory mcp', onDraft: vi.fn(), onApply: vi.fn(), applyHot: false, busy: false, lines: null, trending: null,
    settings: defaultSaved().settings, onSettings: vi.fn(), onPropose: vi.fn(), onTogglePick: vi.fn(), onAddPicked: vi.fn(),
  });

  it('adds the picked lines without searching, and writes the cost of the memory button', () => {
    const p = props();
    render(<KeywordsPanel {...p} proposals={{ status: 'ok', lines: ['agent memory'], picked: ['agent memory'], sources: [] }} />);
    expect(screen.getByText(t('keywords.proposeCost'))).toBeTruthy();
    fireEvent.click(screen.getByText(t('keywords.add')));
    expect(p.onAddPicked).toHaveBeenCalledTimes(1);
    expect(p.onApply).not.toHaveBeenCalled();
    expect(p.onPropose).not.toHaveBeenCalled();
  });

  it('gives a cleared number field its value back instead of storing nothing', () => {
    const p = props();
    const { container } = render(<KeywordsPanel {...p} proposals={{ status: 'idle' }} />);
    const field = container.querySelector('#rd-window') as HTMLInputElement;
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.blur(field);
    expect(p.onSettings).not.toHaveBeenCalled();
    expect(field.value).toBe(String(defaultSaved().settings.windowDays));
    fireEvent.change(field, { target: { value: '14' } });
    fireEvent.blur(field);
    expect(p.onSettings).toHaveBeenCalledWith(expect.objectContaining({ windowDays: 14 }));
  });
});
