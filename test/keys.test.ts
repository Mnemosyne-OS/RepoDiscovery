// @vitest-environment node
/**
 * The keys of the screen (doc 223 §4.2): the gestures on Explore only, never
 * in a field. Ctrl+Z on the kept list used to take the last kept repository
 * away with its note and its chronicle. Runs with `--globals`.
 */
import { clicksOnEnter, keyAction, typingIn } from '../src/lib/keys';

describe('keyAction', () => {
  it('passes, keeps, follows and undoes on Explore', () => {
    expect(keyAction({ key: 'ArrowLeft' }, 'explore', false)).toBe('pass');
    expect(keyAction({ key: 'ArrowRight' }, 'explore', false)).toBe('keep');
    expect(keyAction({ key: 'Enter' }, 'explore', false)).toBe('follow');
    expect(keyAction({ key: 'z', ctrlKey: true }, 'explore', false)).toBe('undo');
    expect(keyAction({ key: 'Z', metaKey: true }, 'explore', false)).toBe('undo');
  });

  it('does nothing on the kept list or the watch, Ctrl+Z included', () => {
    for (const view of ['kept', 'watch'] as const) {
      expect(keyAction({ key: 'z', ctrlKey: true }, view, false)).toBeNull();
      expect(keyAction({ key: 'ArrowLeft' }, view, false)).toBeNull();
      expect(keyAction({ key: 'ArrowRight' }, view, false)).toBeNull();
      expect(keyAction({ key: 'Enter' }, view, false)).toBeNull();
    }
  });

  it('leaves the up arrow to the page: scrolling never follows (doc 223 §17, choice 1)', () => {
    expect(keyAction({ key: 'ArrowUp' }, 'explore', false)).toBeNull();
  });

  it('leaves Enter to a focused button or link', () => {
    expect(keyAction({ key: 'Enter' }, 'explore', false, true)).toBeNull();
    expect(keyAction({ key: 'Enter', shiftKey: true }, 'explore', false)).toBeNull();
  });

  it('leaves every key to a field with the focus', () => {
    expect(keyAction({ key: 'z', ctrlKey: true }, 'explore', true)).toBeNull();
    expect(keyAction({ key: 'ArrowRight' }, 'explore', true)).toBeNull();
  });

  it('leaves the other keys and combinations alone', () => {
    expect(keyAction({ key: 'ArrowDown' }, 'explore', false)).toBeNull();
    expect(keyAction({ key: 'ArrowLeft', ctrlKey: true }, 'explore', false)).toBeNull();
    expect(keyAction({ key: 'z', ctrlKey: true, shiftKey: true }, 'explore', false)).toBeNull();
    expect(keyAction({ key: 'z', ctrlKey: true, altKey: true }, 'explore', false)).toBeNull();
    expect(keyAction({ key: 'z' }, 'explore', false)).toBeNull();
  });
});

describe('clicksOnEnter', () => {
  it('knows the controls Enter clicks', () => {
    expect(clicksOnEnter({ tagName: 'BUTTON' })).toBe(true);
    expect(clicksOnEnter({ tagName: 'A' })).toBe(true);
    expect(clicksOnEnter({ tagName: 'DIV' })).toBe(false);
    expect(clicksOnEnter({ tagName: 'BODY' })).toBe(false);
    expect(clicksOnEnter(null)).toBe(false);
  });
});

describe('typingIn', () => {
  it('knows a field from the rest of the page', () => {
    expect(typingIn({ tagName: 'INPUT' })).toBe(true);
    expect(typingIn({ tagName: 'TEXTAREA' })).toBe(true);
    expect(typingIn({ tagName: 'SELECT' })).toBe(true);
    expect(typingIn({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(typingIn({ tagName: 'BUTTON' })).toBe(false);
    expect(typingIn({ tagName: 'DIV', isContentEditable: false })).toBe(false);
    expect(typingIn(null)).toBe(false);
  });
});
