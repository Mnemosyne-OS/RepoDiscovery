/**
 * memory — a kept repository, written into the app's own sandbox vault
 * (doc 223 §5, doc 58). The vault stays walled off until the person makes it
 * permanent in the Vault Manager.
 *
 * Host behaviours this module is shaped by (read in the host and in
 * MnemoReader's `readerVault.ts`, which met them first):
 *
 *  - An UPPER_SNAKE spine of the app's own takes the DOCUMENT path: exact
 *    SHA-256 dedup only, no near-dedup, no PromptShield (`socialHandlers.ts`,
 *    resolveSpineType). The shield is skipped, so what GitHub wrote is marked
 *    as GitHub's words and the README is not written at all.
 *  - Without an inline vector the host re-chunks at 2000 characters
 *    (core-engine `dev-vault.ts`, `SemanticChunker.chunk(content, 2000)`) and
 *    returns only the FIRST id: every chronicle stays under CHRONICLE_LIMIT,
 *    or its other pieces could never be forgotten.
 *  - Identical content returns the existing row's id.
 *  - `vault.sandbox.forget` answers its envelope and does not reject on a
 *    refusal: the answer is read.
 *
 * Pure except the transport, which takes the host call injected.
 */
import type { Lang, Translate } from '../i18n/strings';
import { formatSpeed } from './format';
import type { HostInvoke } from './invoke';
import type { KeptRepo } from './store';

export const KEPT_SPINE = 'REPO_KEPT';
/** Under the host's 2000-character re-chunk, with the margin MnemoReader keeps. */
export const CHRONICLE_LIMIT = 1800;
/** Each piece GitHub wrote is cut to this before it may be cut further. */
export const DESCRIPTION_MAX = 360;
export const FOUND_BY_MAX = 240;

/** A positive safe integer id, from a number or a digit string; null otherwise. */
export function rowId(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export const sourceRefOf = (fullName: string) => `repo:${fullName.toLowerCase()}`;

/** GitHub's language and licence fields, bounded like everything else in the chronicle. */
export const FIELD_MAX = 40;

function cut(s: string, max: number): string {
  if (s.length <= max) return s;
  return `${s.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/**
 * The chronicle of one kept repository. The note is never cut: the store
 * caps it so the worst case fits (tested). GitHub's description and the
 * keyword lines give way first when the budget is short.
 */
export function chronicleFor(k: KeptRepo, lang: Lang, t: Translate): string {
  const head = [
    t('chronicle.title', { name: k.fullName }),
    `${t('chronicle.link')}: https://github.com/${k.fullName}`,
    `${t('chronicle.kept')}: ${k.keptAt.slice(0, 10)}`,
    [
      k.language ? `${t('card.language')}: ${cut(k.language, FIELD_MAX)}` : null,
      k.license ? `${t('card.license')}: ${cut(k.license, FIELD_MAX)}` : null,
      k.stars !== null ? `${t('chronicle.stars')}: ${k.stars}` : null,
      `${t('card.speed')}: ${formatSpeed(lang, k.velocity, t)}`,
    ].filter(Boolean).join(' · '),
    k.offFilter ? t('chronicle.offFilter') : null,
  ].filter((l): l is string => !!l);
  const note = k.note.trim() ? `${t('chronicle.note')}: ${k.note.trim()}` : null;
  const join = (parts: (string | null)[]) => parts.filter((p): p is string => !!p).join('\n');

  let description = k.description ? cut(k.description, DESCRIPTION_MAX) : null;
  let foundBy = k.matchedBy.length ? cut(k.matchedBy.join(' · '), FOUND_BY_MAX) : null;
  const build = () => join([
    ...head,
    description ? `${t('chronicle.description')}: ${description}` : null,
    foundBy ? `${t('card.foundBy')}: ${foundBy}` : null,
    note,
  ]);
  let text = build();
  // Over budget: the keyword lines first, then GitHub's words, never the note.
  if (text.length > CHRONICLE_LIMIT && foundBy) {
    foundBy = null;
    text = build();
  }
  if (text.length > CHRONICLE_LIMIT && description) {
    const room = description.length - (text.length - CHRONICLE_LIMIT);
    description = room > 40 ? cut(description, room) : null;
    text = build();
  }
  return text;
}

/** The sandbox's name (`APP-…`). Throws when the host refuses (permission, no vault root). */
export async function ensureVault(invoke: HostInvoke): Promise<string> {
  const answer = (await invoke('vault.sandbox.ensure', {})) as { vault?: unknown } | null;
  if (typeof answer?.vault !== 'string' || !answer.vault) throw new Error('NO_SANDBOX_VAULT');
  return answer.vault;
}

/**
 * One chronicle written; its id, or null when the host gave none (the row
 * exists and can never be forgotten from here: the caller says so).
 */
export async function writeChronicle(invoke: HostInvoke, vault: string, k: KeptRepo, text: string): Promise<number | null> {
  const answer = (await invoke('mnemosyne.ingest', {
    vault,
    content: text,
    spineType: KEPT_SPINE,
    sourceRef: sourceRefOf(k.fullName),
  })) as { chronicleId?: unknown } | null;
  return rowId(answer?.chronicleId);
}

export interface ForgetAnswer {
  success: boolean;
  forgotten?: number;
  error?: string;
}

/** Forget rows of the app's own sandbox. The host binds the app id. */
export async function forgetChronicles(invoke: HostInvoke, ids: number[]): Promise<ForgetAnswer> {
  const answer = (await invoke('vault.sandbox.forget', { ids })) as
    | { success?: unknown; forgotten?: unknown; error?: unknown }
    | null;
  return {
    success: answer?.success === true,
    ...(typeof answer?.forgotten === 'number' ? { forgotten: answer.forgotten } : {}),
    ...(typeof answer?.error === 'string' ? { error: answer.error } : {}),
  };
}
