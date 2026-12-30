// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { revealFindMatch, showSourceMatch, sourceMatchRange } from '../find-visibility.js';
import { createFindReplacePanel } from '../plugins/find-replace.js';

afterEach(() => {
  document.body.replaceChildren();
});

function setupPanel() {
  const handlers = {
    onQueryChange: vi.fn(), onNext: vi.fn(), onPrev: vi.fn(),
    onReplace: vi.fn(), onReplaceAll: vi.fn(), onClose: vi.fn(),
  };
  const panel = createFindReplacePanel(document, {
    findPlaceholder: 'Find', replacePlaceholder: 'Replace with', prev: 'Prev', next: 'Next',
    replace: 'Replace', replaceAll: 'Replace all', close: 'Close', empty: 'No matches',
    count: (active, total) => `${active + 1}/${total}`,
  }, handlers);
  document.body.append(panel.element);
  panel.open();
  const input = panel.element.querySelector<HTMLInputElement>('.lightink-find-input')!;
  return { panel, handlers, input };
}

describe('find and replace panel', () => {
  it('waits for the committed IME input and consumes Escape on navigation buttons', () => {
    const { input, panel, handlers } = setupPanel();
    input.dispatchEvent(new CompositionEvent('compositionstart'));
    input.value = 'mo';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(handlers.onQueryChange).not.toHaveBeenCalled();
    expect(handlers.onNext).not.toHaveBeenCalled();
    expect(panel.isOpen()).toBe(true);
    input.value = '墨';
    input.dispatchEvent(new CompositionEvent('compositionend'));
    input.dispatchEvent(new Event('input'));
    expect(handlers.onQueryChange).toHaveBeenCalledExactlyOnceWith('墨', false);
    panel.openReplace();
    expect(document.activeElement).toBe(panel.element.querySelector('.lightink-replace-input'));
    const next = panel.element.querySelector<HTMLButtonElement>('.lightink-find-next')!;
    next.focus();
    next.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(handlers.onClose).toHaveBeenCalledOnce();
    panel.open();
    expect(panel.element.classList.contains('is-replace-open')).toBe(false);
    panel.close();
  });

  it('leaves typing focus in Find while marking text across syntax and Unicode boundaries', () => {
    const { input, panel } = setupPanel();
    const host = document.createElement('div');
    host.innerHTML = '<pre class="lightink-source-highlight"><code>🪶 <span>轻</span><b>墨笔记</b></code></pre><textarea></textarea>';
    document.body.append(host);
    const code = host.querySelector('code')!;
    const ta = host.querySelector('textarea')!;
    ta.value = code.textContent!;
    expect(sourceMatchRange(code, 3, 5)?.toString()).toBe('轻墨');
    expect(sourceMatchRange(code, 3, 8)).toBeNull();
    showSourceMatch(ta, { start: 3, end: 5 }, true);
    expect(document.activeElement).toBe(input);
    expect(ta.value.slice(ta.selectionStart, ta.selectionEnd)).toBe('轻墨');
    showSourceMatch(ta, { start: 5, end: 7 }, false);
    expect(ta.selectionStart).toBe(3);
    panel.close();
  });

  it('reserves the measured height of the replacement row even in a short window', () => {
    const { panel } = setupPanel();
    const scroller = document.createElement('main');
    scroller.scrollTop = 500;
    scroller.getBoundingClientRect = () => new DOMRect(0, 80, 480, 220);
    panel.element.getBoundingClientRect = () => new DOMRect(40, 88, 420, 92);
    revealFindMatch(scroller, { top: 125, bottom: 145 });
    expect(scroller.scrollTop).toBe(420);
    revealFindMatch(scroller, { top: 215, bottom: 235 });
    expect(scroller.scrollTop).toBe(420);
    panel.close();
  });
});
