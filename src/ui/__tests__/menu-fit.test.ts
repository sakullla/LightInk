// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { createMenuBar } from '../menus.js';
import { fitMenuPanel, menuFlyoutSide } from '../menu-layout.js';

it('keeps a short menu inside the window and chooses a side with enough space', () => {
  const panel = document.createElement('div');
  panel.getBoundingClientRect = () => new DOMRect(94, 81, 252, 680);
  fitMenuPanel(panel, { innerWidth: 320, innerHeight: 360 } as Window);
  expect(panel.style.left).toBe('-34px');
  expect(panel.style.maxHeight).toBe('271px');
  expect(menuFlyoutSide(new DOMRect(48, 41, 224, 500), 480)).toBe('inline');
  expect(menuFlyoutSide(new DOMRect(48, 41, 224, 500), 640)).toBe('right');
  expect(menuFlyoutSide(new DOMRect(310, 41, 224, 500), 640)).toBe('left');
});

it('routes compact submenus in place, with a keyboard path back through both levels', async () => {
  const bar = createMenuBar({ menus: [{
    id: 'file', label: 'File',
    items: [{
      id: 'file-recents', label: 'Recent', action: vi.fn(),
      submenu: () => [{ id: 'first', label: '✓ Draft.md', action: vi.fn() }],
    }],
  }] });
  const release = bar.watchSpace(document.createElement('div'));
  document.body.append(bar.element);
  try {
    const root = bar.element;
    root.dataset.fit = 'compact';
    const file = root.querySelector<HTMLElement>('.lightink-menu-panel[data-menu-id="file"]')!;
    file.getBoundingClientRect = () => new DOMRect(8, 41, window.innerWidth - 16, 330);
    const overflow = root.querySelector<HTMLButtonElement>('[data-menu-id="overflow"]')!;
    const key = (key: string) => document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
    );
    overflow.focus();
    key('ArrowDown');
    key('ArrowRight');
    const recent = root.querySelector('[data-item-id="file-recents"]')!;
    expect(document.activeElement).toBe(recent);
    key('ArrowRight');
    await Promise.resolve();
    expect(file.dataset.nested).toBe('true');
    expect(document.activeElement).toBe(root.querySelector('[data-item-id="first"]'));
    expect(document.activeElement?.textContent).toContain('✓ Draft.md');
    expect(document.activeElement?.getAttribute('role')).toBe('menuitem');
    key('ArrowLeft');
    expect(file.dataset.nested).toBeUndefined();
    expect(document.activeElement).toBe(recent);
    key('ArrowLeft');
    expect(document.activeElement).toBe(root.querySelector('[data-item-id="overflow-file"]'));
    key('Escape');
    expect(document.activeElement).toBe(overflow);
  } finally {
    release();
    bar.element.remove();
  }
});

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
