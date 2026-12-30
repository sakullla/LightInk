// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createContextMenu, type MenuItem } from '../context-menu.js';

const position = { x: 320, y: 180 };
const items: MenuItem[] = [
  { id: 'copy', label: 'Copy', action: vi.fn() },
  { id: 'cut', label: 'Cut', enabled: () => false, action: vi.fn() },
  { id: 'paste', label: 'Paste', action: vi.fn() },
];

function key(key: string, init: KeyboardEventInit = {}): boolean {
  return document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', {
    key, ...init, bubbles: true, cancelable: true,
  }));
}

afterEach(() => {
  key('Escape');
  document.body.replaceChildren();
});

describe('context menu focus', () => {
  it('keeps a selection through caret scrolling, skips disabled items and restores focus', () => {
    const input = document.createElement('textarea');
    input.value = 'Chapter One';
    document.body.append(input);
    input.focus();
    input.setSelectionRange(0, 7);
    const { element } = createContextMenu(items, position);
    input.dispatchEvent(new Event('scroll'));
    expect(element.isConnected).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(key('ArrowDown', { isComposing: true })).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(key('ArrowDown')).toBe(false);
    expect(document.activeElement).toBe(element.querySelector('[data-menu-item="copy"]'));
    key('ArrowDown');
    expect(document.activeElement).toBe(element.querySelector('[data-menu-item="paste"]'));
    key('Home');
    key('ArrowUp');
    expect(document.activeElement).toBe(element.querySelector('[data-menu-item="paste"]'));
    expect(key('Escape')).toBe(false);
    expect(document.activeElement).toBe(input);
    expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('Chapter');
  });

  it('adopts the shelf theme and closes only on a wheel gesture outside the menu', () => {
    const shelf = document.createElement('div');
    shelf.className = 'lightink-library';
    shelf.dataset.libraryTheme = 'ink';
    document.body.append(shelf);
    const onClose = vi.fn();
    const original = createContextMenu(items, position, document, { onClose });
    const { element } = createContextMenu(items, position);
    expect(original.element.isConnected).toBe(false);
    expect(onClose).toHaveBeenCalledOnce();
    expect(element.dataset.libraryTheme).toBe('ink');
    element.dispatchEvent(new WheelEvent('wheel'));
    expect(element.isConnected).toBe(true);
    shelf.dispatchEvent(new WheelEvent('wheel'));
    expect(element.isConnected).toBe(false);
  });
});
