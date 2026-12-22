// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest';
import type { ReaderViewContext } from '../view/reader-context.js';
import { setupReaderHistory } from '../view/reader-history.js';

function createHarness(load?: () => Promise<void>) {
  const footer = document.createElement('footer');
  let index = 0;
  const notify = vi.fn();
  const history = setupReaderHistory({
    t: (key: string) => key,
    readerChrome: { footer },
    dom: { chapterFrame: () => null },
    deps: { notify },
    exportChapters: [{}, {}, {}, { load }],
    flowChapterCount: 4,
    sessionProgress: {
      snapshot: () => ({ kind: 'flow', index, ratio: 0, title: 'ABCD'[index] }),
      stage: (progress: { index: number }) => { index = progress.index; },
      applyPendingWithRetry: vi.fn(),
      schedulePersist: vi.fn(),
      discardPending: vi.fn(),
    },
    flow: { syncFlowState: vi.fn() },
    sessionSearch: { cancelReveal: vi.fn(), generation: () => 1 },
  } as unknown as ReaderViewContext);
  return {
    history,
    notify,
    current: () => 'ABCD'[index],
    go: (chapter: number) => history.jump({ chapter }, () => { index = chapter; }),
    reveal: (chapter: number, success = true) => {
      history.startSearch();
      index = chapter;
      history.finishSearch(success);
    },
    button: (direction: 'back' | 'forward') =>
      footer.querySelector<HTMLButtonElement>(`[data-history="${direction}"]`),
  };
}

describe('reader history', () => {
  it('groups C and D from the same search, returns to B then A, and branches on a fresh jump', () => {
    const h = createHarness();
    h.go(1);
    h.reveal(2);
    h.reveal(3);
    expect(h.button('back')?.textContent).toContain('· B');
    h.button('back')!.click();
    expect(h.current()).toBe('B');
    h.button('back')!.click();
    expect(h.current()).toBe('A');
    expect(h.button('back')).toBeNull();
    h.button('forward')!.click();
    expect(h.current()).toBe('B');
    expect(h.button('forward')?.textContent).toContain('· D');
    h.go(2);
    expect(h.button('forward')).toBeNull();
  });

  it('retains the source on a failed search and a remote chapter load error', async () => {
    const h = createHarness(async () => { throw new Error('offline'); });
    h.go(1);
    h.reveal(2, false);
    h.go(3);
    await Promise.resolve();
    expect(h.current()).toBe('B');
    expect(h.notify).toHaveBeenCalledOnce();
    h.button('back')!.click();
    expect(h.current()).toBe('A');
  });

  it('ignores a late chapter completion after a newer jump or a book switch', async () => {
    const h = createHarness(() => Promise.resolve());
    h.go(3);
    h.go(1);
    await Promise.resolve();
    expect(h.current()).toBe('B');
    h.go(3);
    h.history.reset();
    await Promise.resolve();
    expect(h.current()).toBe('B');
    expect(h.button('back')).toBeNull();
  });
});
