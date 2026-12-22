// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { createMenuBar } from '../menus.js';

it('collapses menus using the available title bar space and restores a single keyboard entry', () => {
  let update = (): void => undefined;
  vi.stubGlobal('ResizeObserver', class {
    constructor(fn: () => void) { update = fn; }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  });
  const bar = createMenuBar({ menus: ['File', 'Edit'].map((id) => ({
    id, label: id, items: [{ id: id + '-command', label: id, action: vi.fn() }],
  })) });
  const drag = document.createElement('div');
  document.body.append(bar.element, drag);
  const buttons = [...bar.element.querySelectorAll<HTMLButtonElement>('.lightink-menu-trigger')];
  const [first, , overflow] = buttons;
  const rect = (width: number): DOMRect => new DOMRect(0, 0, width, 32);
  let available = 128;
  Object.defineProperty(bar.element, 'clientWidth', { value: 128 });
  bar.element.getBoundingClientRect = () => rect(available);
  for (const button of buttons) button.getBoundingClientRect = () => rect(60);
  const release = bar.watchSpace(drag);
  try {
    update();
    expect(bar.element.dataset.fit).toBe('full');
    first.focus();
    first.click();
    available = 98;
    update();
    expect(first.getAttribute('aria-expanded')).toBe('false');
    expect(bar.element.dataset.fit).toBe('compact');
    expect(document.activeElement).toBe(overflow);
    expect(buttons.map((item) => item.tabIndex)).toEqual([-1, -1, 0]);
    overflow.click();
    overflow.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true }));
    expect(overflow.getAttribute('aria-expanded')).toBe('true');
    available = 124;
    update();
    expect(document.activeElement).toBe(first);
    expect(buttons.map((item) => item.tabIndex)).toEqual([0, -1, -1]);
  } finally {
    release();
    bar.element.remove();
    drag.remove();
    vi.unstubAllGlobals();
  }
});
