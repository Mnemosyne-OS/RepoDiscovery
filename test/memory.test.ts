// @vitest-environment node
/**
 * The kept repository in the sandbox vault (doc 223 §5): the chronicle, the
 * host calls, and the sync rules, against a fake host that copies the real
 * one's behaviours (MnemoReader's fakeVaultHost, read in socialHandlers.ts and
 * core-engine dev-vault.ts): a string id, exact SHA-256 dedup returning the
 * existing id, a forget that answers its envelope. Runs with `--globals`.
 */
import { CHRONICLE_LIMIT, chronicleFor, ensureVault, forgetChronicles, rowId, sourceRefOf, writeChronicle, KEPT_SPINE } from '../src/lib/memory';
import { createMemorySync, removeKept } from '../src/lib/memorySync';
import { NOTE_MAX_CHARS, defaultSaved, keptOf, withKept, withNote, withoutDecision, type KeptRepo, type Saved } from '../src/lib/store';
import { translate, type Lang } from '../src/i18n/strings';

const NOW = Date.UTC(2026, 10, 11, 22, 0, 0);
const kept = (fullName: string, over: Partial<KeptRepo> = {}): KeptRepo => ({
  fullName,
  keptAt: new Date(NOW).toISOString(),
  note: '',
  description: 'A code graph for agent memory',
  language: 'Rust',
  license: 'Apache-2.0',
  stars: 561,
  velocity: { kind: 'newborn', perDay: 19.7, ageDays: 28.4 },
  offFilter: false,
  matchedBy: ['memory mcp'],
  ...over,
});
const tr = (lang: Lang) => (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate(lang, k, v);

describe('rowId', () => {
  it('reads a positive integer from a number or a digit string, nothing else', () => {
    expect(rowId('42')).toBe(42);
    expect(rowId(7)).toBe(7);
    for (const bad of [0, -1, '0', '4.2', 'abc', '', null, undefined, 2 ** 60]) expect(rowId(bad)).toBeNull();
  });
});

describe('chronicleFor', () => {
  it("names the repository, its link and date, marks GitHub's words and keeps the note", () => {
    const text = chronicleFor(kept('Graphicle-AI/graphicle', { note: 'try it on the code vault' }), 'en', tr('en'));
    expect(text).toContain('Repository kept in Repo Discovery: Graphicle-AI/graphicle');
    expect(text).toContain('https://github.com/Graphicle-AI/graphicle');
    expect(text).toContain('2026-11-11');
    expect(text).toContain("Description (GitHub's words): A code graph for agent memory");
    expect(text).toContain('My note: try it on the code vault');
    expect(text).toContain('Found by: memory mcp');
  });

  it('fits under the re-chunk in the worst case, in every written language, with the whole note', () => {
    const worst = kept(`${'o'.repeat(39)}/${'r'.repeat(100)}`, {
      description: 'd'.repeat(1000),
      language: 'Jupyter Notebook',
      license: 'NOASSERTION',
      stars: 999_999_999,
      offFilter: true,
      matchedBy: Array.from({ length: 10 }, (_, i) => `${'w'.repeat(55)}${i}`),
      note: 'n'.repeat(NOTE_MAX_CHARS - 1) + 'Z',
      velocity: { kind: 'gap', perDay: 123456.7, delta: 999999, hours: 1234.5, since: '' },
    });
    for (const lang of ['en', 'fr', 'es'] as const) {
      const text = chronicleFor(worst, lang, tr(lang));
      expect(text.length, lang).toBeLessThanOrEqual(CHRONICLE_LIMIT);
      expect(text, lang).toContain('n'.repeat(NOTE_MAX_CHARS - 1) + 'Z');
    }
  });

  it("drops the keyword lines before cutting GitHub's words", () => {
    const description = `${'d'.repeat(358)}.!`;
    const k = kept(`${'o'.repeat(39)}/${'r'.repeat(100)}`, {
      description,
      offFilter: true,
      matchedBy: Array.from({ length: 4 }, (_, i) => `${'w'.repeat(55)}${i}`),
      note: 'n'.repeat(NOTE_MAX_CHARS),
    });
    const text = chronicleFor(k, 'en', tr('en'));
    expect(text.length).toBeLessThanOrEqual(CHRONICLE_LIMIT);
    expect(text).not.toContain('Found by');
    expect(text).toContain(description);
  });

  it('writes only the fields it names: a README riding on the record is never written', () => {
    const withReadme = { ...kept('a/b', { note: 'mine' }), readme: 'SECRET README TEXT' } as KeptRepo;
    const text = chronicleFor(withReadme, 'en', tr('en'));
    expect(text).not.toContain('SECRET');
    expect(text).toContain('mine');
  });

  it('never writes a kept model answer: it was fed by a stranger\'s README (doc 223 §17, choice 5)', () => {
    const text = chronicleFor({ ...kept('a/b', { note: 'mine' }), modelAnswer: 'MODEL SAID THIS' }, 'en', tr('en'));
    expect(text).not.toContain('MODEL SAID');
    expect(text).toContain('mine');
  });

  it('bounds the language and the licence, and cuts GitHub\'s words before the note', () => {
    const worst = kept(`${'o'.repeat(39)}/${'r'.repeat(100)}`, {
      description: 'd'.repeat(1000),
      language: 'L'.repeat(500),
      license: 'X'.repeat(500),
      stars: 999_999_999,
      offFilter: true,
      matchedBy: ['m'.repeat(56)],
      note: 'n'.repeat(NOTE_MAX_CHARS - 1) + 'Z',
      velocity: { kind: 'gap', perDay: 123456.7, delta: 999999, hours: 1234.5, since: '' },
    });
    for (const lang of ['en', 'fr', 'es'] as const) {
      const text = chronicleFor(worst, lang, tr(lang));
      expect(text.length, lang).toBeLessThanOrEqual(CHRONICLE_LIMIT);
      expect(text, lang).toContain('n'.repeat(NOTE_MAX_CHARS - 1) + 'Z');
      expect(text, lang).not.toContain('L'.repeat(41));
      expect(text, lang).toContain('d'.repeat(100));
    }
  });
});

/** A host that answers like the real one, with an optional hold on ingest answers. */
function fakeHost() {
  const host = {
    rows: [] as { id: number; content: string; sourceRef?: string }[],
    nextId: 1,
    calls: [] as { action: string; payload: unknown }[],
    hold: false,
    held: [] as (() => void)[],
    refuseForget: null as string | null,
    refuseEnsure: 0,
    holdForget: false,
    heldForget: [] as (() => void)[],
  };
  const invoke = async (action: string, payload?: unknown): Promise<unknown> => {
    host.calls.push({ action, payload });
    await Promise.resolve();
    if (action === 'vault.sandbox.ensure') {
      if (host.refuseEnsure > 0) {
        host.refuseEnsure -= 1;
        throw new Error('Unauthorized: This cartridge does not have the "vault:write" permission.');
      }
      return { vault: 'APP-MNEMO-REPO-DISCOVERY', created: false, unlocked: false };
    }
    if (action === 'mnemosyne.ingest') {
      if (host.hold) await new Promise<void>(r => host.held.push(r));
      const p = payload as { content: string; sourceRef?: string };
      const same = host.rows.find(r => r.content === p.content);
      if (same) return { chronicleId: String(same.id) };
      const id = host.nextId++;
      host.rows.push({ id, content: p.content, sourceRef: p.sourceRef });
      return { chronicleId: String(id) };
    }
    if (action === 'vault.sandbox.forget') {
      if (host.holdForget) await new Promise<void>(r => host.heldForget.push(r));
      if (host.refuseForget) return { success: false, error: host.refuseForget };
      const ids = (payload as { ids: number[] }).ids;
      const before = host.rows.length;
      host.rows = host.rows.filter(r => !ids.includes(r.id));
      return { success: true, forgotten: before - host.rows.length };
    }
    throw new Error(`unexpected ${action}`);
  };
  return { host, invoke };
}

function harness(start: Saved = defaultSaved()) {
  const { host, invoke } = fakeHost();
  let saved: Saved | null = start;
  const sync = createMemorySync({
    invoke,
    getSaved: () => saved,
    commit: s => { saved = s; },
    chronicle: k => chronicleFor(k, 'en', tr('en')),
  });
  return { host, sync, get: () => saved as Saved, set: (s: Saved) => { saved = s; } };
}

describe('the host calls', () => {
  it('writes on the app spine with a source tag, and reads a string id', async () => {
    const { host, invoke } = fakeHost();
    expect(await ensureVault(invoke)).toBe('APP-MNEMO-REPO-DISCOVERY');
    expect(await writeChronicle(invoke, 'APP-X', kept('A/B'), 'text')).toBe(1);
    expect(host.calls[1].payload).toEqual({ vault: 'APP-X', content: 'text', spineType: KEPT_SPINE, sourceRef: sourceRefOf('A/B') });
    expect(sourceRefOf('A/B')).toBe('repo:a/b');
  });

  it('reads a refused forget from its answer', async () => {
    const { host, invoke } = fakeHost();
    host.refuseForget = 'FOREIGN_APP_VAULT';
    expect(await forgetChronicles(invoke, [1])).toEqual({ success: false, error: 'FOREIGN_APP_VAULT' });
  });

  it('reads a forget answer without a success field as not done', async () => {
    expect(await forgetChronicles(async () => ({}), [1])).toEqual({ success: false });
    expect(await forgetChronicles(async () => undefined, [1])).toEqual({ success: false });
  });

  it('refuses a sandbox answer without a name', async () => {
    await expect(ensureVault(async () => ({}))).rejects.toThrow('NO_SANDBOX_VAULT');
  });
});

describe('createMemorySync', () => {
  it('writes a kept repository and keeps its id', async () => {
    const h = harness(withKept(defaultSaved(), kept('a/b')));
    await h.sync.sync('a/b');
    expect(keptOf(h.get(), 'a/b')?.memory).toEqual({ status: 'written', id: 1 });
    expect(h.host.rows).toHaveLength(1);
  });

  it('rewrites a note new-first, then queues the old chronicle and forgets it', async () => {
    const h = harness(withKept(defaultSaved(), kept('a/b')));
    await h.sync.sync('a/b');
    h.set(withNote(h.get(), 'a/b', 'a note'));
    await h.sync.sync('a/b');
    expect(keptOf(h.get(), 'a/b')?.memory).toEqual({ status: 'written', id: 2 });
    expect(h.get().toForget).toEqual([1]);
    expect(await h.sync.drain()).toEqual({ forgotten: 1, left: 0 });
    expect(h.host.rows.map(r => r.id)).toEqual([2]);
    expect(h.get().toForget).toEqual([]);
  });

  it('queues nothing when the host returns the same row for the same text', async () => {
    const h = harness(withKept(defaultSaved(), kept('a/b')));
    await h.sync.sync('a/b');
    await h.sync.sync('a/b');
    expect(keptOf(h.get(), 'a/b')?.memory).toEqual({ status: 'written', id: 1 });
    expect(h.get().toForget).toEqual([]);
  });

  it('queues a chronicle that lands after its repository was undone', async () => {
    const h = harness(withKept(defaultSaved(), kept('a/b')));
    h.host.hold = true;
    const run = h.sync.sync('a/b');
    await new Promise(r => setTimeout(r, 0));
    h.set(removeKept(h.get(), 'a/b', withoutDecision));
    h.host.held.forEach(r => r());
    await run;
    expect(keptOf(h.get(), 'a/b')).toBeUndefined();
    expect(h.get().toForget).toEqual([1]);
    await h.sync.drain();
    expect(h.host.rows).toEqual([]);
  });

  it('writes once more with the newest note when it changed during a write', async () => {
    const h = harness(withKept(defaultSaved(), kept('a/b')));
    h.host.hold = true;
    const run = h.sync.sync('a/b');
    await new Promise(r => setTimeout(r, 0));
    h.set(withNote(h.get(), 'a/b', 'second thought'));
    void h.sync.sync('a/b');
    h.host.hold = false;
    h.host.held.forEach(r => r());
    await run;
    const ingests = h.host.calls.filter(c => c.action === 'mnemosyne.ingest');
    expect(ingests).toHaveLength(2);
    expect((ingests[1].payload as { content: string }).content).toContain('My note: second thought');
    expect(keptOf(h.get(), 'a/b')?.memory).toEqual({ status: 'written', id: 2 });
    expect(h.get().toForget).toEqual([1]);
  });

  it('keeps the older chronicle and says so when a rewrite fails', async () => {
    const h = harness(withKept(defaultSaved(), kept('a/b')));
    await h.sync.sync('a/b');
    h.set(withNote(h.get(), 'a/b', 'new'));
    const failing = createMemorySync({
      invoke: async action => { if (action === 'mnemosyne.ingest') throw new Error('CONTENT_TOO_LARGE'); return { vault: 'APP-X' }; },
      getSaved: () => h.get(),
      commit: s => h.set(s),
      chronicle: k => chronicleFor(k, 'en', tr('en')),
    });
    await failing.sync('a/b');
    expect(keptOf(h.get(), 'a/b')?.memory).toEqual({ status: 'stale', id: 1, code: 'CONTENT_TOO_LARGE' });
    expect(h.get().toForget).toEqual([]);
  });

  it('says a first write failed, and asks the sandbox again on the next one', async () => {
    const h = harness(withKept(defaultSaved(), kept('a/b')));
    h.host.refuseEnsure = 1;
    await h.sync.sync('a/b');
    expect(keptOf(h.get(), 'a/b')?.memory).toMatchObject({ status: 'failed' });
    await h.sync.sync('a/b');
    expect(keptOf(h.get(), 'a/b')?.memory).toEqual({ status: 'written', id: 1 });
    expect(h.host.calls.filter(c => c.action === 'vault.sandbox.ensure')).toHaveLength(2);
  });

  it('marks a write without an id, and never stores 0', async () => {
    let saved: Saved | null = withKept(defaultSaved(), kept('a/b'));
    const sync = createMemorySync({
      invoke: async action => (action === 'vault.sandbox.ensure' ? { vault: 'APP-X' } : {}),
      getSaved: () => saved,
      commit: s => { saved = s; },
      chronicle: () => 'x',
    });
    await sync.sync('a/b');
    expect(keptOf(saved as unknown as Saved, 'a/b')?.memory).toEqual({ status: 'no-id' });
  });

  it('never forgets a row a note set back to its earlier text got back', async () => {
    const h = harness(withKept(defaultSaved(), kept('a/b')));
    await h.sync.sync('a/b'); // row 1, empty note
    h.set(withNote(h.get(), 'a/b', 'x'));
    h.host.refuseForget = 'SANDBOX_NOT_MOUNTED';
    await h.sync.sync('a/b'); // row 2, row 1 queued
    await h.sync.drain(); // refused: row 1 stays queued
    expect(h.get().toForget).toEqual([1]);
    h.set(withNote(h.get(), 'a/b', ''));
    await h.sync.sync('a/b'); // same text as row 1: the host gives row 1 back
    expect(keptOf(h.get(), 'a/b')?.memory).toEqual({ status: 'written', id: 1 });
    expect(h.get().toForget).toEqual([2]);
    h.host.refuseForget = null;
    await h.sync.drain();
    expect(h.host.rows.map(r => r.id)).toEqual([1]);
  });

  it('never lets a forget in flight erase the row a write just got back', async () => {
    const h = harness(withKept(defaultSaved(), kept('a/b')));
    await h.sync.sync('a/b'); // row 1
    h.set(withNote(h.get(), 'a/b', 'x'));
    h.host.refuseForget = 'SANDBOX_NOT_MOUNTED';
    await h.sync.sync('a/b'); // row 2, row 1 queued and not forgotten
    await h.sync.drain();
    h.host.refuseForget = null;
    h.set(withNote(h.get(), 'a/b', '')); // back to row 1's text
    h.host.holdForget = true;
    const draining = h.sync.drain(); // takes [1] and waits in the host
    await new Promise(r => setTimeout(r, 0));
    const writing = h.sync.sync('a/b'); // would get row 1 back
    await new Promise(r => setTimeout(r, 0));
    h.host.holdForget = false;
    h.host.heldForget.forEach(r => r());
    await Promise.all([draining, writing]);
    await h.sync.drain();
    const id = (keptOf(h.get(), 'a/b')?.memory as { id: number }).id;
    expect(h.host.rows.map(r => r.id)).toEqual([id]);
    expect(h.get().toForget).toEqual([]);
  });

  it('opens the sandbox before forgetting, so a cold one is mounted', async () => {
    const h = harness({ ...defaultSaved(), toForget: [9] });
    await h.sync.drain();
    const actions = h.host.calls.map(c => c.action);
    expect(actions.indexOf('vault.sandbox.ensure')).toBeGreaterThanOrEqual(0);
    expect(actions.indexOf('vault.sandbox.ensure')).toBeLessThan(actions.indexOf('vault.sandbox.forget'));
  });

  it('leaves ids in the queue when the host refuses to forget them', async () => {
    const h = harness({ ...defaultSaved(), toForget: [3, 4] });
    h.host.refuseForget = 'NOT_THIS_APP';
    expect(await h.sync.drain()).toEqual({ forgotten: 0, left: 2, code: 'NOT_THIS_APP' });
    expect(h.get().toForget).toEqual([3, 4]);
  });
});
