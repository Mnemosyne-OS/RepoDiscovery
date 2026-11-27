/**
 * keys — what a key press does on the screen (doc 223 §4.2). Pure, so the
 * routing is tested without mounting the screen.
 *
 * ← passes, → keeps, Enter keeps and follows, Ctrl+Z (Cmd+Z) undoes the
 * last gesture. All four act on the Explore view only, where the card and the
 * undo button are: on the kept list, Ctrl+Z took the last kept repository
 * away, with its note and its chronicle, from a screen that shows none of
 * that. A field with the focus keeps every key.
 *
 * ↑ and ↓ are left to the page: ↑ used to follow, and scrolling up a long
 * card followed the repository on top (doc 223 §17, choice 1). Enter on a
 * button or a link is that control's own click, never a follow.
 */
export type ScreenView = 'explore' | 'kept' | 'watch';
export type KeyAction = 'pass' | 'keep' | 'follow' | 'undo';

export interface KeyPress {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

/** True when the key goes to a field: an input, a text area, a select, an editable block. */
export function typingIn(target: unknown): boolean {
  const el = target as { isContentEditable?: boolean; tagName?: unknown } | null;
  if (!el || typeof el !== 'object') return false;
  return el.isContentEditable === true || (typeof el.tagName === 'string' && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
}

/** True when Enter clicks the focused element: a button or a link. */
export function clicksOnEnter(target: unknown): boolean {
  const el = target as { tagName?: unknown } | null;
  if (!el || typeof el !== 'object') return false;
  return typeof el.tagName === 'string' && /^(BUTTON|A|SUMMARY)$/.test(el.tagName);
}

/** The gesture a key press asks for, or null when the key is not the screen's. */
export function keyAction(e: KeyPress, view: ScreenView, typing: boolean, onControl = false): KeyAction | null {
  if (typing || view !== 'explore' || e.altKey) return null;
  const mod = !!(e.ctrlKey || e.metaKey);
  if (mod) return !e.shiftKey && e.key.toLowerCase() === 'z' ? 'undo' : null;
  switch (e.key) {
    case 'ArrowLeft':
      return 'pass';
    case 'ArrowRight':
      return 'keep';
    case 'Enter':
      return onControl || e.shiftKey ? null : 'follow';
    default:
      return null;
  }
}
