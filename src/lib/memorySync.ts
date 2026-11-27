/**
 * memorySync — keeps the sandbox vault in step with the kept list
 * (doc 223 §5). The list in the durable state is the source; the vault is
 * its copy for the person's memory.
 *
 * Rules, each held by a test:
 *  - A rewrite writes the new chronicle FIRST, then queues the old id for
 *    forgetting (as the Hermes inbox does, doc 52): a failed write never loses
 *    what memory held. The old id is queued only when the host returned a
 *    different one (identical content returns the existing row).
 *  - A repository removed or undone while its write was in flight: the
 *    chronicle that lands is queued for forgetting at once. Nobody owns it.
 *  - One write at a time per repository; a note changed during a write gets
 *    one more write afterwards, with the newest text.
 *  - An id is dropped from the forget queue only when the host says the
 *    forget succeeded. A refusal arrives as an answer, not a throw.
 *  - The sandbox's name is asked once per opening; a refusal (the permission
 *    prompt said no) is asked again on the next write. It is asked before a
 *    forget too: a cold sandbox stays unmounted until something opens it
 *    (doc 58 lazy mount), and the host refuses a forget there with
 *    SANDBOX_NOT_MOUNTED, so the queue would never empty.
 *  - Writes and forgets go through ONE chain. Identical text returns the
 *    existing row, so a note set back to an earlier text can get back an id
 *    that still waits in the forget queue: a write takes its own id out of
 *    the queue, and no forget can be in flight meanwhile.
 *
 * The host call, the state and the chronicle text are injected.
 */
import type { HostInvoke } from './invoke';
import { ensureVault, forgetChronicles, writeChronicle } from './memory';
import {
  keptOf,
  memoryIdOf,
  withMemory,
  withToForget,
  withoutToForget,
  type KeptRepo,
  type Saved,
} from './store';

/** At most this many ids per forget call. */
export const FORGET_BATCH = 100;

export interface SyncDeps {
  invoke: HostInvoke;
  /** The newest state, read after every await. */
  getSaved: () => Saved | null;
  commit: (next: Saved) => void;
  chronicle: (k: KeptRepo) => string;
}

export interface ForgetReport {
  forgotten: number;
  left: number;
  code?: string;
}

const codeOf = (err: unknown) => {
  const m = err instanceof Error ? err.message : String(err);
  return m.length > 120 ? `${m.slice(0, 117)}…` : m;
};

export function createMemorySync(deps: SyncDeps) {
  let vault: Promise<string> | null = null;
  const running = new Map<string, Promise<void>>();
  const dirty = new Set<string>();
  let chain: Promise<unknown> = Promise.resolve();
  /**
   * One host operation at a time, writes and forgets alike. The caller gets
   * `run` with its error; the chain alone drops it, so one failed operation
   * never blocks the next.
   */
  const exclusive = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => undefined);
    return run;
  };

  const vaultName = () => {
    if (!vault) {
      vault = ensureVault(deps.invoke).catch(err => {
        vault = null;
        throw err;
      });
    }
    return vault;
  };

  async function once(name: string): Promise<void> {
    const s0 = deps.getSaved();
    const k0 = s0 ? keptOf(s0, name) : undefined;
    if (!s0 || !k0) return;
    const oldId = k0.memory?.status === 'written' || k0.memory?.status === 'stale' ? k0.memory.id : null;
    deps.commit(withMemory(s0, name, { status: 'pending', id: oldId }));
    await exclusive(() => writeStep(name, oldId));
  }

  async function writeStep(name: string, oldId: number | null): Promise<void> {
    try {
      const v = await vaultName();
      const before = deps.getSaved();
      const latest = before ? keptOf(before, name) : undefined;
      // Removed while the vault was being asked: its id was queued by the removal.
      if (!latest) return;
      const id = await writeChronicle(deps.invoke, v, latest, deps.chronicle(latest));
      const s1 = deps.getSaved();
      const still = s1 ? keptOf(s1, name) : undefined;
      if (!s1) return;
      if (!still) {
        // Undone or removed while writing: what landed belongs to nobody.
        deps.commit(withToForget(s1, [id]));
        return;
      }
      let next = withMemory(s1, name, id === null ? { status: 'no-id' } : { status: 'written', id });
      // The row now holds the current note: it must never be forgotten.
      if (id !== null) next = withoutToForget(next, [id]);
      if (oldId !== null && oldId !== id) next = withToForget(next, [oldId]);
      deps.commit(next);
      if (still.note !== latest.note) dirty.add(name);
    } catch (err) {
      const code = codeOf(err);
      console.error('[mnemo-repo-discovery] chronicle not written', name, code);
      const s2 = deps.getSaved();
      if (!s2 || !keptOf(s2, name)) return;
      deps.commit(withMemory(s2, name, oldId !== null ? { status: 'stale', id: oldId, code } : { status: 'failed', code }));
    }
  }

  /** Write (or rewrite) one kept repository's chronicle. Resolves when memory has the newest note or said why not. */
  function sync(fullName: string): Promise<void> {
    const name = fullName.toLowerCase();
    const current = running.get(name);
    if (current) {
      dirty.add(name);
      return current;
    }
    const run = (async () => {
      do {
        dirty.delete(name);
        await once(fullName);
      } while (dirty.has(name));
    })().finally(() => running.delete(name));
    running.set(name, run);
    return run;
  }

  /** Forget the queued ids, a batch at a time; an id leaves the queue only on the host's success. */
  async function drain(): Promise<ForgetReport> {
    let forgotten = 0;
    for (;;) {
      const s = deps.getSaved();
      if (!s || s.toForget.length === 0) return { forgotten, left: 0 };
      let code: string | undefined;
      let ids: number[] = [];
      try {
        const done = await exclusive(async () => {
          // Read the queue inside the chain: a write may just have taken an id out.
          const now = deps.getSaved();
          ids = now ? now.toForget.slice(0, FORGET_BATCH) : [];
          if (!ids.length) return true;
          await vaultName();
          const answer = await forgetChronicles(deps.invoke, ids);
          if (!answer.success) {
            code = answer.error ?? 'FORGET_REFUSED';
            return false;
          }
          const latest = deps.getSaved();
          if (latest) deps.commit(withoutToForget(latest, ids));
          return true;
        });
        if (done) {
          if (!ids.length) return { forgotten, left: 0 };
          forgotten += ids.length;
          continue;
        }
      } catch (err) {
        code = codeOf(err);
      }
      console.error('[mnemo-repo-discovery] chronicles not forgotten', code);
      return { forgotten, left: deps.getSaved()?.toForget.length ?? 0, code };
    }
  }

  return { sync, drain };
}

/** Remove a kept repository from the list and queue its chronicle for forgetting. */
export function removeKept(saved: Saved, fullName: string, remove: (s: Saved, name: string) => Saved): Saved {
  return withToForget(remove(saved, fullName), [memoryIdOf(keptOf(saved, fullName))]);
}
