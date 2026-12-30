// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

import {
  createEditorEmptyState,
  filterRecentMarkdownPaths,
} from '../editor-empty-state.js';

describe('filterRecentMarkdownPaths', () => {
  it('keeps only Markdown extensions and caps count', () => {
    expect(
      filterRecentMarkdownPaths([
        'C:/Books/dune.epub',
        'C:/Notes/one.md',
        'C:/Notes/two.MARKDOWN',
        'C:/Books/comic.cbz',
        'C:/Notes/three.md',
      ], 2),
    ).toEqual(['C:/Notes/one.md', 'C:/Notes/two.MARKDOWN']);
  });
});

describe('createEditorEmptyState', () => {
  it('mounts when zero tabs are open, renders recent Markdown files, and detaches when tabs open', async () => {
    const host = document.createElement('div');
    const onNew = vi.fn();
    const onOpen = vi.fn();
    const onOpenRecent = vi.fn();

    const empty = createEditorEmptyState(host, {
      labels: () => ({
        title: '暂无打开的文档',
        hint: '新建或打开文档',
        newDoc: '新建',
        newShortcut: 'Ctrl+N',
        openDoc: '打开',
        openShortcut: 'Ctrl+O',
        recentHeading: '最近文档',
      }),
      onNew,
      onOpen,
      listRecents: async () => ['C:/Books/dune.txt', 'C:/Notes/design.md'],
      onOpenRecent,
    });

    empty.sync(false);
    expect(host.children).toHaveLength(1);
    const root = empty.element;
    expect(root.querySelector('h2')?.id).toBe(root.getAttribute('aria-labelledby'));
    root.querySelector<HTMLButtonElement>('.lightink-editor-empty__btn:not(.lightink-editor-empty__btn--primary)')?.click();
    expect(onOpen).toHaveBeenCalledOnce();
    expect(root.hidden).toBe(false);

    root.querySelector<HTMLButtonElement>('.lightink-editor-empty__btn--primary')?.click();
    expect(onNew).toHaveBeenCalledOnce();

    await Promise.resolve();
    await Promise.resolve();
    const recentItem = root.querySelector<HTMLButtonElement>('.lightink-editor-empty__recent-item');
    expect(recentItem).not.toBeNull();
    expect(recentItem?.textContent).toContain('design.md');
    recentItem?.click();
    expect(onOpenRecent).toHaveBeenCalledWith('C:/Notes/design.md');

    empty.sync(true);
    expect(root.hidden).toBe(true);
    expect(host.children).toHaveLength(0);
  });
});
