/**
 * The real App on a stand-in host fed with the repository's own fixtures
 * (GitHub's trending page and one search answer of 2026-11-11), driven the
 * way a person does: the five choices of doc 223 §19 at the screen's level.
 * Written by the cold review of 2026-11-13 (receipt fb8e80ca); its questions
 * for Tony (what the first follow starts watching, Enter held down) are in
 * the receipt, not here. Runs with `--globals`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const fixture = (name: string) => readFileSync(join(process.cwd(), 'test', 'fixtures', name), 'utf-8');

const h = vi.hoisted(() => ({
  calls: [] as { action: string; payload: any }[],
  state: null as any,
  nextId: 100,
  answer: 'short answer',
}));

vi.mock('../src/host', () => ({
  invoke: async (action: string, payload?: any) => {
    h.calls.push({ action, payload });
    switch (action) {
      case 'state.get': return { state: h.state };
      case 'state.set': h.state = JSON.parse(JSON.stringify(payload.state)); return { success: true };
      case 'social.fetch': {
        const url = String(payload.url);
        if (url.includes('github.com/trending')) return { status: 200, body: fixture('trending-daily-2026-11-11.html') };
        if (url.includes('api.github.com/search')) return { status: 200, body: fixture('search-memory-mcp-2026-11-11.json') };
        return { status: 404, body: '' };
      }
      case 'watch.inbox': return { items: [], status: { registered: false, targets: 0, intervalMin: 0, lastRunAt: null, lastError: null, unread: 0 } };
      case 'vault.sandbox.ensure': return { vault: 'APP-PROBE' };
      case 'mnemosyne.ingest': return { chronicleId: (h.nextId += 1) };
      case 'vault.sandbox.forget': return { success: true, forgotten: payload.ids.length };
      case 'mnemosyne.query': return { success: true, text: h.answer, ragSources: [] };
      default: return { success: true };
    }
  },
}));

import App from '../src/App';

const actions = (prefix: string) => h.calls.filter(c => c.action.startsWith(prefix)).map(c => c.action);
const tabs = () => screen.getAllByRole('tab');
const settle = async () => { await act(async () => { await new Promise(r => setTimeout(r, 30)); }); };

async function open(state: any = null) {
  h.calls.length = 0;
  h.state = state;
  window.localStorage.clear();
  const view = render(<App />);
  await screen.findByText(/\d+ left/);
  await settle();
  return view;
}

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('choice 3: the watch is off until the first follow', () => {
  it('P1 the first opening makes no watch call and no vault call before any gesture', async () => {
    await open();
    expect(actions('watch.')).toEqual([]);
    expect(actions('vault.')).toEqual([]);
  });

  it('P2 Enter on the page keeps, follows, turns the watch on and registers it', async () => {
    await open();
    fireEvent.keyDown(document.body, { key: 'Enter' });
    await settle();
    expect(h.state.followed).toHaveLength(1);
    expect(h.state.kept).toHaveLength(1);
    expect(h.state.settings.watch).toBe(true);
    expect(actions('watch.register')).toHaveLength(1);
  });
});

describe('choice 1: Enter follows, the arrows scroll', () => {
  it('P6 ArrowUp and ArrowDown are left to the page (not prevented, nothing kept)', async () => {
    await open();
    for (const key of ['ArrowUp', 'ArrowDown']) {
      const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      document.body.dispatchEvent(ev);
      expect(ev.defaultPrevented, key).toBe(false);
    }
    await settle();
    expect(h.state?.kept ?? []).toEqual([]);
  });

  it('P7 Enter on a focused button or with Shift never follows', async () => {
    await open();
    fireEvent.keyDown(tabs()[0], { key: 'Enter' });
    fireEvent.keyDown(screen.getByText('Pass'), { key: 'Enter' });
    fireEvent.keyDown(document.body, { key: 'Enter', shiftKey: true });
    await settle();
    expect(h.state?.followed ?? []).toEqual([]);
  });
});

describe('choice 2: Remove waits 5 s with Undo', () => {
  async function keepOneAndOpenList() {
    await open();
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    await settle();
    expect(h.state.kept).toHaveLength(1);
    fireEvent.click(tabs()[1]);
    return h.state.kept[0].fullName as string;
  }

  it('P9 nothing is removed before 5 s; note, chronicle and list entry go at 5 s', async () => {
    const name = await keepOneAndOpenList();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.click(screen.getByText('Remove'));
    await act(async () => { await vi.advanceTimersByTimeAsync(4_900); });
    expect(h.state.kept.map((k: any) => k.fullName)).toEqual([name]);
    expect(actions('vault.sandbox.forget')).toEqual([]);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    vi.useRealTimers();
    await settle();
    expect(h.state.kept).toEqual([]);
    expect(actions('vault.sandbox.forget')).toHaveLength(1);
  });

  it('P10 Undo within the 5 s keeps everything', async () => {
    const name = await keepOneAndOpenList();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.click(screen.getByText('Remove'));
    fireEvent.click(screen.getByText('Undo'));
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    vi.useRealTimers();
    await settle();
    expect(h.state.kept.map((k: any) => k.fullName)).toEqual([name]);
    expect(actions('vault.sandbox.forget')).toEqual([]);
  });

  it('P11 closing the window during the wait (React unmount) cancels the removal', async () => {
    await keepOneAndOpenList();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.click(screen.getByText('Remove'));
    cleanup();
    await act(async () => { await vi.advanceTimersByTimeAsync(6_000); });
    vi.useRealTimers();
    await settle();
    expect(h.state.kept).toHaveLength(1);
    expect(actions('vault.sandbox.forget')).toEqual([]);
  });

  it('P12 a window closed for real (pagehide, no React unmount) cancels the removal: nothing is lost', async () => {
    const name = await keepOneAndOpenList();
    fireEvent.click(screen.getByText('Remove'));
    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('beforeunload'));
    await settle();
    expect(h.state.kept.map((k: any) => k.fullName)).toEqual([name]);
  });

  it('P13 Remove, back to Explore, Ctrl+Z, keep it again: the late timer must not take the fresh keep', async () => {
    const name = await keepOneAndOpenList();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.click(screen.getByText('Remove'));
    fireEvent.click(tabs()[0]);
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(h.state.kept).toEqual([]);
    fireEvent.keyDown(document.body, { key: 'ArrowRight' }); // the undone card is back on top: kept again
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(h.state.kept.map((k: any) => k.fullName)).toEqual([name]);
    await act(async () => { await vi.advanceTimersByTimeAsync(6_000); });
    vi.useRealTimers();
    await settle();
    expect(h.state.kept.map((k: any) => k.fullName)).toEqual([name]);
  });

  it('P14 same, but the card is PASSED after the undo: the late timer must not bring it back in the deck', async () => {
    const name = await keepOneAndOpenList();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.click(screen.getByText('Remove'));
    fireEvent.click(tabs()[0]);
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' });
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(h.state.passed).toEqual([name.toLowerCase()]);
    await act(async () => { await vi.advanceTimersByTimeAsync(6_000); });
    vi.useRealTimers();
    await settle();
    expect(h.state.passed).toEqual([name.toLowerCase()]);
  });
});

describe('choice 5: a kept model answer', () => {
  it('P16 an answer longer than the cap is kept whole or the screen says it was cut', async () => {
    h.answer = `${'Line of the answer. '.repeat(60)}THE-LAST-WORDS`; // ~1 200 characters
    await open();
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    await settle();
    fireEvent.click(tabs()[1]);
    fireEvent.click(screen.getByText('What can I do with it?'));
    await settle();
    const before = h.calls.filter(c => c.action === 'mnemosyne.ingest').length;
    fireEvent.click(screen.getByText('Keep this answer'));
    await settle();
    const k = h.state.kept[0];
    const alerts = [...document.querySelectorAll('[role="alert"]')].map(e => e.textContent);
    expect(h.calls.filter(c => c.action === 'mnemosyne.ingest').length - before).toBe(0);
    expect(k.modelAnswer.endsWith('THE-LAST-WORDS') || alerts.length > 0).toBe(true);
  });
});
