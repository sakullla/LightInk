// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';

import { groupShortcuts, renderCheatsheet, type CheatBinding } from '../help-cheatsheet.js';
import { showLinkDialog, showOpenLinkConfirm } from '../link-dialog.js';

function press(target: Element, extra: KeyboardEventInit = {}): void {
  target.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Enter', bubbles: true, cancelable: true, ...extra,
  }));
}

describe('showLinkDialog', () => {
  it('prefills the selected text and submits the edited address on Enter', async () => {
    const pending = showLinkDialog(document, { initialText: 'Docs', initialHref: 'old.md' });
    const url = document.querySelector<HTMLInputElement>('#lightink-link-href')!;
    expect(document.activeElement).toBe(url);
    expect(url.value).toBe('old.md');
    url.value = '  new.md ';
    press(url, { isComposing: true });
    press(url, { keyCode: 229 });
    expect(url.isConnected).toBe(true);
    press(url);
    await expect(pending).resolves.toEqual({ text: 'Docs', href: 'new.md' });
  });

  it('moves to the address, marks an empty field and clears the error on input', async () => {
    const pending = showLinkDialog(document);
    const text = document.querySelector<HTMLInputElement>('#lightink-link-text')!;
    const url = document.querySelector<HTMLInputElement>('#lightink-link-href')!;
    expect(document.activeElement).toBe(text);
    press(text);
    expect(document.activeElement).toBe(url);
    press(url);
    expect(url.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(url.getAttribute('aria-describedby')!)?.textContent).toBeTruthy();
    url.value = 'relative.md';
    url.dispatchEvent(new Event('input'));
    expect(url.hasAttribute('aria-invalid')).toBe(false);
    document.querySelector<HTMLButtonElement>('.lightink-modal-btn--primary')!.click();
    await expect(pending).resolves.toEqual({ text: 'relative.md', href: 'relative.md' });
  });

  it('removes a link explicitly, retaining the original label', async () => {
    const pending = showLinkDialog(document, {
      initialText: 'Docs', initialHref: 'read.md', labels: { remove: '移除链接' },
    });
    document.querySelector<HTMLInputElement>('#lightink-link-text')!.value = 'Changed';
    document.querySelector<HTMLButtonElement>('.lightink-link-remove')!.click();
    await expect(pending).resolves.toEqual({ text: 'Docs', href: '', remove: true });
  });

  it('closes with no edit and restores the original focus on cancel', async () => {
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();
    const pending = showLinkDialog(document, { initialText: 'a', initialHref: 'https://x' });
    document.querySelector<HTMLButtonElement>('.lightink-modal-btn--plain')!.click();
    await expect(pending).resolves.toBeNull();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });
});

describe('showOpenLinkConfirm', () => {
  it('renders the destination as text and only accepts the topmost dialog’s decision', async () => {
    const url = 'https://example.com/?x=<strong>safe</strong>';
    const pending = showOpenLinkConfirm(document, url);
    expect(document.querySelector('.lightink-link-dialog-target')?.textContent).toBe(url);
    expect(document.querySelector('.lightink-link-dialog-target strong')).toBeNull();
    const edit = showLinkDialog(document);
    const field = document.querySelector<HTMLInputElement>('#lightink-link-href')!;
    field.value = 'new.md';
    press(field);
    await edit;
    document.querySelector<HTMLButtonElement>('.lightink-modal-btn--plain')!.click();
    await expect(pending).resolves.toBe(false);
    const opened = showOpenLinkConfirm(document, url);
    document.querySelector<HTMLButtonElement>('.lightink-modal-btn--primary')!.click();
    await expect(opened).resolves.toBe(true);
  });
});

class HelpFakeEl {
  readonly tagName: string;
  textContent = '';
  className = '';
  children: HelpFakeEl[] = [];
  readonly classList = {
    contains: (c: string): boolean => this.className.split(/\s+/).includes(c),
  };
  append(...kids: HelpFakeEl[]): void {
    this.children.push(...kids);
  }
  appendChild<T extends HelpFakeEl>(child: T): T {
    this.children.push(child);
    return child;
  }
  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }
}

function helpFakeDoc(): Document {
  return { createElement: (tag: string) => new HelpFakeEl(tag) } as unknown as Document;
}

describe('renderCheatsheet', () => {
  it('filters by localized action, category, or either platform’s modifier names', () => {
    const save = { group: '文档', label: '另存为', shortcut: '⌘⇧S' };
    const tab = { group: '导航', label: '上一个标签', shortcut: 'Ctrl+Shift+Tab' };
    const bindings = [save, tab];
    expect(groupShortcuts(bindings, 'ctrl shift s').get('文档')).toEqual([save]);
    expect(groupShortcuts(bindings, '⌘⇧⇥').get('导航')).toEqual([tab]);
    expect(groupShortcuts(bindings, '标签').size).toBe(1);
    expect(groupShortcuts(bindings, '导航').size).toBe(1);
  });

  it('渲染绑定列表，每项含标签与快捷键', () => {
    const bindings: CheatBinding[] = [
      { label: '新建', shortcut: 'Ctrl+N' },
      { label: '保存', shortcut: 'Ctrl+S' },
    ];
    const list = renderCheatsheet(bindings, helpFakeDoc()) as unknown as HelpFakeEl;
    expect(list.tagName).toBe('UL');
    expect(list.classList.contains('lightink-cheatsheet')).toBe(true);
    expect(list.children).toHaveLength(2);
    const first = list.children[0];
    expect(first.children[0].textContent).toBe('新建');
    expect(first.children[1].textContent).toBe('Ctrl+N');
  });

  it('空绑定返回空列表', () => {
    const list = renderCheatsheet([], helpFakeDoc()) as unknown as HelpFakeEl;
    expect(list.children).toHaveLength(0);
  });

  it('renders immersive tab chrome / cycle bindings used by main SHORTCUT_LABELS', () => {
    const bindings: CheatBinding[] = [
      { label: '标签栏显隐', shortcut: 'Alt+T' },
      { label: '下一个标签', shortcut: 'Ctrl+Tab' },
      { label: '上一个标签', shortcut: 'Ctrl+Shift+Tab' },
    ];
    const list = renderCheatsheet(bindings, helpFakeDoc()) as unknown as HelpFakeEl;
    expect(list.children).toHaveLength(3);
    expect(list.children.map((li) => [li.children[0].textContent, li.children[1].textContent])).toEqual([
      ['标签栏显隐', 'Alt+T'],
      ['下一个标签', 'Ctrl+Tab'],
      ['上一个标签', 'Ctrl+Shift+Tab'],
    ]);
  });
});
