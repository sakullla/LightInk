// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { bindOutlinePanel, type OutlinePanel } from '../outline-panel.js';
import { createOutlineView } from '../outline-view.js';

const cleanup: Array<() => void> = [];
afterEach(() => {
  cleanup.splice(0).forEach((fn) => fn());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function setup() {
  const narrow = Object.assign(new EventTarget(), { matches: true });
  vi.stubGlobal('matchMedia', () => narrow);
  const sidebar = document.createElement('div');
  const trigger = document.createElement('button');
  trigger.setAttribute('aria-label', 'Outline');
  document.body.append(trigger, sidebar);
  let panel: OutlinePanel | undefined;
  const view = createOutlineView({
    doc: document,
    getActiveHost: () => null,
    getActiveMarkdown: () => '# Parent\n\n## Child\n',
    onVisibilityChange: () => panel?.sync(),
    onRequestClose: () => panel?.close(true) ?? false,
  });
  view.setVisibility('rail');
  sidebar.append(view.root);
  panel = bindOutlinePanel(view, sidebar, trigger);
  cleanup.push(() => {
    panel?.destroy();
    view.destroy();
  });
  const search = sidebar.querySelector<HTMLInputElement>('.lightink-outline-search')!;
  const resize = sidebar.querySelector<HTMLElement>('.lightink-outline-resize')!;
  panel.toggle();
  return { view, trigger, sidebar, search, resize, narrow };
}

describe('outline drawer', () => {
  it('clears a query before closing and restores the previous desktop rail', () => {
    const { view, trigger, search, resize, narrow } = setup();
    expect(document.activeElement).toBe(search);
    expect(resize.inert).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    search.value = 'Child';
    search.dispatchEvent(new Event('input'));
    const escape = () => search.dispatchEvent(new KeyboardEvent('keydown',
      { key: 'Escape', bubbles: true, cancelable: true }));
    escape();
    expect(search.value).toBe('');
    expect(view.visibility).toBe('expanded');
    escape();
    expect(document.activeElement).toBe(trigger);
    expect(view.visibility).toBe('rail');
    narrow.matches = false;
    narrow.dispatchEvent(new Event('change'));
    expect(resize.inert).toBe(false);
    expect(view.visibility).toBe('rail');
  });

  it('does not let the scrim take focus after dismissal', () => {
    const { sidebar, trigger } = setup();
    const down = new Event('pointerdown', { cancelable: true, bubbles: true });
    sidebar.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });
});
