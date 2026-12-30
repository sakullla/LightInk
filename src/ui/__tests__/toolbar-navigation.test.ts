// @vitest-environment jsdom
import { expect, it } from 'vitest';

import { bindToolbarNavigation } from '../toolbar-navigation.js';

it('moves between available controls and leaves input and composition events alone', () => {
  const bar = document.createElement('div');
  bar.innerHTML = `
    <button>A</button><button disabled>B</button><span hidden><button>C</button></span>
    <button style="display: none">D</button><button>E</button><input />
  `;
  document.body.append(bar);
  const key = (key: string, init: KeyboardEventInit = {}) =>
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', {
      key, ...init, bubbles: true, cancelable: true,
    }));
  try {
    bindToolbarNavigation(bar);
    const [a, , , , e] = bar.querySelectorAll('button');
    a!.focus();
    expect(key('ArrowRight')).toBe(false);
    expect(document.activeElement).toBe(e);
    key('ArrowRight');
    expect(document.activeElement).toBe(a);
    key('ArrowLeft');
    expect(document.activeElement).toBe(e);
    key('Home');
    expect(document.activeElement).toBe(a);
    key('End');
    expect(document.activeElement).toBe(e);
    expect(key('Home', { isComposing: true })).toBe(true);
    expect(key('ArrowRight', { altKey: true })).toBe(true);
    expect(document.activeElement).toBe(e);
    const input = bar.querySelector('input')!;
    input.focus();
    expect(key('ArrowLeft')).toBe(true);
    expect(document.activeElement).toBe(input);
  } finally {
    bar.remove();
  }
});
