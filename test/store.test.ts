// @vitest-environment node
/**
 * The durable state (doc 223 §6.1): read field by field, one byte budget,
 * kept repositories never sacrificed, writes in order. Runs with `--globals`.
 */
import {
  NOTE_MAX_CHARS,
  createSaver,
  decided,
  defaultSaved,
  fitSaved,
  loadSaved,
  memoryIdOf,
  readSaved,
  withToForget,
  withoutToForget,
  stateBytes,
  withKept,
  withModelAnswer,
  withNote,
  withPassed,
  withoutDecision,
  type KeptRepo,
  type Saved,
} from '../src/lib/store';

const NOW = Date.UTC(2026, 10, 11, 22, 0, 0);
const iso = (ms: number) => new Date(ms).toISOString();

const kept = (fullName: string, note = ''): KeptRepo => ({
  fullName,
  keptAt: iso(NOW),
  note,
  description: null,
  language: null,
  license: null,
  stars: 10,
  velocity: { kind: 'newborn', perDay: 2, ageDays: 5 },
  offFilter: false,
  matchedBy: ['memory mcp'],
});

describe('readSaved', () => {
  it('starts with no keyword: nothing of this project is shipped as a stand-in', () => {
    expect(readSaved(null)).toEqual(defaultSaved());
    expect(defaultSaved().keywords).toBe('');
  });

  it('falls back field by field and clamps the settings', () => {
    const s = readSaved({ keywords: 'a\nb', settings: { windowDays: 9999, minStars: -5, offFilter: 'yes', every: 1 } });
    expect(s.keywords).toBe('a\nb');
    expect(s.settings).toMatchObject({ windowDays: 365, minStars: 0, offFilter: true, every: 2 });
    // A zero-day window would search nothing and age every newborn at zero.
    expect(readSaved({ settings: { windowDays: 0 } }).settings.windowDays).toBe(1);
    expect(readSaved({ settings: { windowDays: -7 } }).settings.windowDays).toBe(1);
  });

  it('drops kept entries that are not repositories, and repeats', () => {
    const s = readSaved({ kept: [kept('a/b'), { fullName: '../x', keptAt: 'x' }, kept('A/B'), 3] });
    expect(s.kept.map(k => k.fullName)).toEqual(['a/b']);
  });

  it('cuts an over-long note and replaces an unreadable speed by an unknown one', () => {
    const s = readSaved({ kept: [{ ...kept('a/b'), note: 'x'.repeat(NOTE_MAX_CHARS + 10), velocity: { kind: 'rocket' } }] });
    expect(s.kept[0].note).toHaveLength(NOTE_MAX_CHARS);
    expect(s.kept[0].velocity).toEqual({ kind: 'unknown', reason: 'NO_COUNT' });
  });

  it('keeps only valid sightings, two at most, and lower-cases passed names', () => {
    const s = readSaved({
      passed: ['Meta/Astryx', 'meta/astryx', 7],
      history: { 'a/b': [{ stars: 1, at: iso(NOW - 3e6) }, { stars: 'x', at: iso(NOW) }, { stars: 2, at: iso(NOW - 2e6) }, { stars: 3, at: iso(NOW) }], 'c/d': 'nope' },
    });
    expect(s.passed).toEqual(['meta/astryx']);
    expect(s.history).toEqual({ 'a/b': [{ stars: 2, at: iso(NOW - 2e6) }, { stars: 3, at: iso(NOW) }] });
  });
});

describe('the memory state read back', () => {
  it('turns a write interrupted by a closed window into something to retry', () => {
    const s = readSaved({ kept: [
      { ...kept('a/one'), memory: { status: 'pending', id: 7 } },
      { ...kept('a/two'), memory: { status: 'pending', id: null } },
      { ...kept('a/three'), memory: { status: 'written', id: 0 } },
      { ...kept('a/four'), memory: { status: 'written', id: 12 } },
      { ...kept('a/five'), memory: { status: 'no-id' } },
    ] });
    expect(s.kept.map(k => k.memory)).toEqual([
      { status: 'stale', id: 7, code: 'INTERRUPTED' },
      { status: 'failed', code: 'INTERRUPTED' },
      undefined,
      { status: 'written', id: 12 },
      { status: 'no-id' },
    ]);
  });

  it('keeps the forget queue to positive ids, once each', () => {
    expect(readSaved({ toForget: [3, 3, 0, -1, 2.5, '4', 9] }).toForget).toEqual([3, 9]);
  });

  it('queues and unqueues ids, and finds the id a kept repository holds', () => {
    let s = withToForget(defaultSaved(), [5, null, 5, 6]);
    expect(s.toForget).toEqual([5, 6]);
    s = withoutToForget(s, [5]);
    expect(s.toForget).toEqual([6]);
    expect(memoryIdOf({ ...kept('a/b'), memory: { status: 'stale', id: 4, code: 'X' } })).toBe(4);
    expect(memoryIdOf({ ...kept('a/b'), memory: { status: 'pending', id: null } })).toBeNull();
    expect(memoryIdOf({ ...kept('a/b'), memory: { status: 'no-id' } })).toBeNull();
    expect(memoryIdOf(undefined)).toBeNull();
  });
});

describe('decisions', () => {
  it('passes, keeps, notes and undoes by name, whatever the case', () => {
    let s = withPassed(defaultSaved(), 'Meta/Astryx');
    s = withKept(s, kept('x/y'));
    s = withNote(s, 'X/Y', 'try it on the voice pipeline');
    expect(decided(s)).toEqual(new Set(['meta/astryx', 'x/y']));
    expect(s.kept[0].note).toBe('try it on the voice pipeline');
    s = withoutDecision(s, 'meta/ASTRYX');
    s = withoutDecision(s, 'x/y');
    expect(decided(s).size).toBe(0);
  });

  it('keeps a model answer apart from the note, capped, and takes it away on an empty text', () => {
    let s = withKept(defaultSaved(), kept('x/y', 'mine'));
    s = withModelAnswer(s, 'X/Y', `  ${'a'.repeat(NOTE_MAX_CHARS + 50)}  `);
    expect(s.kept[0].note).toBe('mine');
    expect(s.kept[0].modelAnswer).toHaveLength(NOTE_MAX_CHARS);
    expect(readSaved(JSON.parse(JSON.stringify(s))).kept[0].modelAnswer).toHaveLength(NOTE_MAX_CHARS);
    s = withModelAnswer(s, 'x/y', '   ');
    expect('modelAnswer' in s.kept[0]).toBe(false);
    expect(readSaved({ kept: [{ ...kept('a/b'), modelAnswer: 7 }] }).kept[0].modelAnswer).toBeUndefined();
  });

  it('keeps the newest first and never twice', () => {
    let s = withKept(defaultSaved(), kept('a/one'));
    s = withKept(s, kept('a/two'));
    s = withKept(s, kept('A/ONE', 'again'));
    expect(s.kept.map(k => [k.fullName, k.note])).toEqual([['A/ONE', 'again'], ['a/two', '']]);
  });
});

describe('fitSaved', () => {
  const bigHistory = Object.fromEntries(
    Array.from({ length: 400 }, (_, i) => [`owner${i}/repo${i}`, [{ stars: i, at: iso(NOW - i * 60_000) }]]),
  );

  it('writes a state that fits as it is', () => {
    const s = defaultSaved();
    expect(fitSaved(s, NOW)).toEqual({ ok: true, saved: s, trimmed: false });
  });

  it('lets the history give way first, and keeps every kept repository and note', () => {
    const s: Saved = { ...defaultSaved(), kept: [kept('a/b', 'my note')], history: bigHistory };
    const max = stateBytes({ ...s, history: {} }) + 2_000;
    const fit = fitSaved(s, NOW, max);
    expect(fit.ok).toBe(true);
    if (!fit.ok) return;
    expect(fit.trimmed).toBe('history');
    expect(stateBytes(fit.saved)).toBeLessThanOrEqual(max);
    expect(fit.saved.kept).toEqual(s.kept);
    expect(Object.keys(fit.saved.history).length).toBeGreaterThan(0);
    expect(Object.keys(fit.saved.history).length).toBeLessThan(400);
    // The most recently seen stay: owner0 was seen last.
    expect(fit.saved.history['owner0/repo0']).toBeDefined();
  });

  it('then drops the oldest passed names', () => {
    const passed = Array.from({ length: 1000 }, (_, i) => `old${i}/repo`);
    const s: Saved = { ...defaultSaved(), passed, kept: [kept('a/b')] };
    const max = stateBytes({ ...s, passed: passed.slice(500) });
    const fit = fitSaved(s, NOW, max);
    if (!fit.ok) throw new Error('fit expected');
    expect(fit.trimmed).toBe('passed');
    expect(fit.saved.passed.at(-1)).toBe('old999/repo');
    expect(fit.saved.passed).not.toContain('old0/repo');
    expect(fit.saved.kept).toEqual(s.kept);
  });

  it('refuses rather than drop a kept repository or a note', () => {
    const s: Saved = { ...defaultSaved(), kept: [kept('a/b', 'x'.repeat(500))] };
    expect(fitSaved(s, NOW, 200)).toMatchObject({ ok: false, reason: 'TOO_LARGE' });
  });
});

describe('loadSaved', () => {
  it('reads the host state', async () => {
    const s = await loadSaved(async () => ({ state: { keywords: 'mcp' }, updatedAt: null }));
    expect(s.keywords).toBe('mcp');
  });

  it('throws when the host cannot read it, so nothing is written over it', async () => {
    await expect(loadSaved(async () => { throw new Error('Host did not reply'); })).rejects.toThrow('Host did not reply');
  });
});

describe('createSaver', () => {
  it('writes one at a time and sends only the newest state asked meanwhile', async () => {
    const written: string[] = [];
    let release: () => void = () => {};
    const invoke = (action: string, payload?: unknown) => {
      if (action !== 'state.set') return Promise.resolve(null);
      written.push((payload as { state: Saved }).state.keywords);
      return written.length === 1 ? new Promise(r => { release = () => r(null); }) : Promise.resolve(null);
    };
    const saver = createSaver(invoke, () => NOW);
    const first = saver.save({ ...defaultSaved(), keywords: 'one' });
    void saver.save({ ...defaultSaved(), keywords: 'two' });
    void saver.save({ ...defaultSaved(), keywords: 'three' });
    release();
    await first;
    expect(written).toEqual(['one', 'three']);
    expect(saver.error()).toBeNull();
  });

  it('says why a state was not written', async () => {
    const saver = createSaver(async () => { throw new Error('TOO_LARGE'); }, () => NOW);
    await saver.save(defaultSaved());
    expect(saver.error()).toBe('TOO_LARGE');
  });
});
