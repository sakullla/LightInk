// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorInstance } from '../../editor/types.js';
import {
  COMPANION_BOOK_NOTES_KEY,
  COMPANION_DEFAULT_SPLIT_RATIO,
  COMPANION_MAX_SPLIT_RATIO,
  COMPANION_MIN_SPLIT_RATIO,
  COMPANION_SPLIT_RATIO_KEY,
  clampCompanionSplitRatio,
  countCompanionWords,
  createCompanionNotesController,
  isCompanionPaneTarget,
  loadCompanionSplitRatio,
  sanitizeCompanionBookTitle,
  saveCompanionSplitRatio,
  type CompanionLabels,
  type CompanionNoteTabInfo,
} from '../companion-notes.js';
import { formatCompanionQuoteMarkdown } from '../book-deep-link.js';
import { createFlowRenderer } from '../flow-renderer.js';
import { sessionRemoteImagePolicy } from '../../media/remote-image-policy.js';

function createMemoryStorage(): {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  values: Map<string, string>;
} {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

function makeFakeEditor(
  initial: string,
  onChange: () => void,
  options?: { selectedText?: () => string; onToggleMark?: (mark: string) => void },
): EditorInstance & {
  simulateUserEdit(next: string): void;
} {
  let content = initial;
  return {
    ready: Promise.resolve(),
    setMarkdown(md: string) {
      content = md;
    },
    getMarkdown: () => content,
    getSelection: () => null,
    getSelectedText: () => options?.selectedText?.() ?? '',
    getCursorPosition: () => null,
    getLinkAtCursor: () => null,
    getLinkAtPoint: () => null,
    setEditable: () => undefined,
    isEditable: () => true,
    toggleMark: (mark) => {
      options?.onToggleMark?.(mark);
    },
    setLink: () => undefined,
    insertImage: () => undefined,
    insertMarkdown(md: string) {
      content = `${content}${md}`;
      onChange();
      return true;
    },
    isInTable: () => false,
    runTableOp: () => false,
    focus: vi.fn(),
    selectAll: () => undefined,
    undo: () => undefined,
    redo: () => undefined,
    toggleFoldAtOrdinal: () => undefined,
    getFoldedOrdinals: () => [],
    destroy: vi.fn(async () => undefined),
    simulateUserEdit(next: string) {
      content = next;
      onChange();
    },
  };
}

const LABELS: CompanionLabels = {
  title: '伴读笔记',
  narrowWindow: '窗口宽度不足 900px',
  autoCollapsed: '窗口变窄，已自动收起伴读',
  noteTitle: (title) => `《${title}》· 读书笔记`,
  newNote: '为本书新建笔记',
  openExistingNote: '打开已有 Markdown 文件…',
  selectNote: '切换伴读笔记',
  openFullEditor: '在完整编辑器中打开',
  close: '关闭伴读分栏',
  unsaved: '有未保存更改',
  resize: '调整伴读分栏宽度',
  save: '保存笔记',
  saved: '已保存',
  toolbar: '笔记格式工具栏',
  toolHeading: '插入标题',
  toolBold: '加粗',
  boldPlaceholder: '重点',
  toolQuote: '插入引用块',
  toolList: '插入无序列表',
  toolTask: '插入任务清单',
  taskPlaceholder: '待办',
  insertLocation: '标记位置',
  insertLocationTitle: '插入当前阅读位置链接',
  emptyPlaceholder: '记录阅读想法，或在左侧划选文字点击「插入引用」…',
  wordCount: (count) => `${count} 字`,
};

describe('companion-notes (R9)', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('strips common book extensions from titles and counts words cleanly without deep-link URLs', () => {
    expect(sanitizeCompanionBookTitle('dune.txt')).toBe('dune');
    expect(sanitizeCompanionBookTitle('沙丘.EPUB')).toBe('沙丘');
    expect(sanitizeCompanionBookTitle('Design Patterns.pdf')).toBe('Design Patterns');
    expect(sanitizeCompanionBookTitle('One Piece Vol 1.cbz')).toBe('One Piece Vol 1');
    expect(sanitizeCompanionBookTitle('notes.azw3')).toBe('notes');
    expect(sanitizeCompanionBookTitle('plain title')).toBe('plain title');

    expect(countCompanionWords('')).toBe(0);
    expect(countCompanionWords('   \n  ')).toBe(0);
    expect(countCompanionWords('Hello world from Dune')).toBe(4);
    expect(countCompanionWords('你好世界')).toBe(4);
    // Deep link URL payload must NOT inflate word count
    const withDeepLink =
      '> [📖 第一章 · 25%](lightink-book://managed%3Aabcdef0123456789?loc=eyJrIjoiZmxvdyIsImMiOjB9)';
    expect(countCompanionWords(withDeepLink)).toBe(4);
  });

  it('clamps and persists split ratio within [0.28, 0.58]', () => {
    const storage = createMemoryStorage();
    expect(loadCompanionSplitRatio(storage)).toBe(COMPANION_DEFAULT_SPLIT_RATIO);

    expect(clampCompanionSplitRatio(0.1)).toBe(COMPANION_MIN_SPLIT_RATIO);
    expect(clampCompanionSplitRatio(0.95)).toBe(COMPANION_MAX_SPLIT_RATIO);
    expect(clampCompanionSplitRatio(Number.NaN)).toBe(COMPANION_DEFAULT_SPLIT_RATIO);

    expect(saveCompanionSplitRatio(storage, 0.15)).toBe(COMPANION_MIN_SPLIT_RATIO);
    expect(storage.values.get(COMPANION_SPLIT_RATIO_KEY)).toBe('0.2800');
    expect(loadCompanionSplitRatio(storage)).toBe(COMPANION_MIN_SPLIT_RATIO);

    expect(saveCompanionSplitRatio(storage, 0.51)).toBe(0.51);
    expect(loadCompanionSplitRatio(storage)).toBe(0.51);
  });

  it('hides and refuses to open on Android', async () => {
    const mainRow = document.createElement('div');
    const resizer = document.createElement('div');
    const pane = document.createElement('aside');
    resizer.hidden = true;
    pane.hidden = true;
    mainRow.append(resizer, pane);
    document.body.append(mainRow);

    const mountEditor = vi.fn();
    const notify = vi.fn();
    const controller = createCompanionNotesController({
      mainRow,
      resizer,
      pane,
      isAndroid: () => true,
      labels: () => LABELS,
      listMarkdownTabs: () => [],
      createNoteTab: vi.fn(),
      openNotePath: vi.fn(),
      syncTabMarkdown: vi.fn(),
      mountEditor,
      onOpenInFullEditor: vi.fn(),
      notify,
    });

    expect(controller.isSupported()).toBe(false);
    const opened = await controller.openForBook({ bookId: 'managed:abc', bookTitle: 'Dune' });
    expect(opened).toBe(false);
    expect(controller.isOpen()).toBe(false);
    expect(mountEditor).not.toHaveBeenCalled();
    expect(pane.hidden).toBe(true);
    await controller.destroy();
  });

  it('rejects narrow windows (< 900px) with toast and collapses on resize while preserving draft', async () => {
    const mainRow = document.createElement('div');
    const resizer = document.createElement('div');
    const pane = document.createElement('aside');
    resizer.id = 'lightink-companion-resizer';
    pane.id = 'lightink-companion-pane';
    resizer.hidden = true;
    pane.hidden = true;
    mainRow.append(resizer, pane);
    document.body.append(mainRow);

    const storage = createMemoryStorage();
    const tabs: Array<CompanionNoteTabInfo & { markdown: string; dirty: boolean }> = [];
    let liveEditor: ReturnType<typeof makeFakeEditor> | null = null;
    const listeners = new Map<string, Set<EventListener>>();
    const fakeWin = {
      innerWidth: 800,
      addEventListener: (type: string, fn: EventListener) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: EventListener) => {
        listeners.get(type)?.delete(fn);
      },
    };
    const notify = vi.fn();
    const onStateChange = vi.fn();
    const onViewportRefresh = vi.fn();

    const controller = createCompanionNotesController({
      mainRow,
      resizer,
      pane,
      win: fakeWin,
      storage,
      isAndroid: () => false,
      labels: () => LABELS,
      listMarkdownTabs: () => tabs,
      createNoteTab: async (title) => {
        const created = { id: `tab-${tabs.length + 1}`, title, filePath: null, dirty: false, markdown: '' };
        tabs.push(created);
        return created;
      },
      openNotePath: async () => null,
      syncTabMarkdown: (tabId, md) => {
        const t = tabs.find((item) => item.id === tabId);
        if (t) {
          t.markdown = md;
          t.dirty = md !== '';
        }
      },
      mountEditor: async (_host, opts) => {
        liveEditor = makeFakeEditor(opts.initialMarkdown, opts.onContentChanged);
        return liveEditor;
      },
      onOpenInFullEditor: vi.fn(),
      onStateChange,
      onViewportRefresh,
      notify,
    });

    // Narrow window click shows toast and stays closed
    expect(await controller.openForBook({ bookId: 'managed:book1', bookTitle: '三体.epub' })).toBe(false);
    expect(notify).toHaveBeenCalledWith(LABELS.narrowWindow, 'warning');
    expect(controller.isOpen()).toBe(false);

    // Widen to desktop (>= 900px) -> opens and auto-creates clean extension-stripped book note tab
    fakeWin.innerWidth = 1280;
    expect(await controller.openForBook({ bookId: 'managed:book1', bookTitle: '三体.epub' })).toBe(true);
    expect(controller.isOpen()).toBe(true);
    expect(pane.hidden).toBe(false);
    expect(resizer.hidden).toBe(false);
    expect(mainRow.classList.contains('is-companion-open')).toBe(true);
    expect(tabs[0]?.title).toBe('《三体》· 读书笔记');
    expect(onStateChange).toHaveBeenLastCalledWith(true);
    expect(onViewportRefresh).toHaveBeenCalled();

    const resizeWith = (key: string) => resizer.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
    );
    resizeWith('Home');
    expect(controller.getSplitRatio()).toBe(COMPANION_MIN_SPLIT_RATIO);
    resizeWith('ArrowLeft');
    expect(controller.getSplitRatio()).toBeCloseTo(0.30);
    resizeWith('End');
    expect(controller.getSplitRatio()).toBe(COMPANION_MAX_SPLIT_RATIO);
    expect(resizer.getAttribute('aria-valuenow')).toBe('58');
    resizeWith('Enter');
    expect(controller.getSplitRatio()).toBe(COMPANION_DEFAULT_SPLIT_RATIO);
    resizeWith('ArrowRight');
    resizer.dispatchEvent(new MouseEvent('dblclick'));
    expect(controller.getSplitRatio()).toBe(COMPANION_DEFAULT_SPLIT_RATIO);
    // User types draft in companion editor -> synced to TabManager tab
    liveEditor!.simulateUserEdit('# 读书笔记\n\n第一段思考');
    expect(tabs[0]?.markdown).toBe('# 读书笔记\n\n第一段思考');
    expect(tabs[0]?.dirty).toBe(true);

    // Window resizes below 900px -> smoothly collapses while keeping draft in TabManager
    fakeWin.innerWidth = 640;
    controller.handleWindowResize();
    await vi.waitFor(() => {
      expect(notify).toHaveBeenLastCalledWith(LABELS.autoCollapsed, 'info');
    });
    expect(controller.isOpen()).toBe(false);
    expect(pane.hidden).toBe(true);
    expect(tabs[0]?.markdown).toBe('# 读书笔记\n\n第一段思考');
    expect(tabs[0]?.dirty).toBe(true);
    expect(storage.values.get(COMPANION_BOOK_NOTES_KEY)).toContain('managed:book1');

    await controller.destroy();
  });

  it('syncs reader theme tone onto companion pane and resizer', async () => {
    const mainRow = document.createElement('div');
    const resizer = document.createElement('div');
    const pane = document.createElement('aside');
    mainRow.append(resizer, pane);
    document.body.append(mainRow);

    const controller = createCompanionNotesController({
      mainRow,
      resizer,
      pane,
      isAndroid: () => false,
      labels: () => LABELS,
      listMarkdownTabs: () => [],
      createNoteTab: vi.fn(),
      openNotePath: vi.fn(),
      syncTabMarkdown: vi.fn(),
      mountEditor: vi.fn(),
      onOpenInFullEditor: vi.fn(),
      notify: vi.fn(),
    });

    expect(pane.dataset.companionTone).toBe('sepia');
    expect(resizer.dataset.companionTone).toBe('sepia');

    for (const tone of ['white', 'gray', 'night', 'sepia'] as const) {
      controller.setReaderThemeTone(tone);
      expect(pane.dataset.companionTone).toBe(tone);
      expect(resizer.dataset.companionTone).toBe(tone);
      expect(pane.dataset.readerTheme).toBe(tone);
      expect(pane.style.getPropertyValue('--lightink-bg')).not.toBe('');
      expect(resizer.style.getPropertyValue('--lightink-accent')).toBe(
        pane.style.getPropertyValue('--lightink-accent'),
      );
    }

    await controller.destroy();
  });

  it('uses custom accessible note switcher menu instead of native select and handles switching/creating/opening', async () => {
    const mainRow = document.createElement('div');
    const resizer = document.createElement('div');
    const pane = document.createElement('aside');
    resizer.hidden = true;
    pane.hidden = true;
    mainRow.append(resizer, pane);
    document.body.append(mainRow);

    const tabs: Array<CompanionNoteTabInfo & { markdown: string; dirty: boolean }> = [
      { id: 'tab-1', title: '《Dune》· 读书笔记', filePath: null, dirty: true, markdown: 'Draft 1' },
      { id: 'tab-2', title: '书摘整理', filePath: '/notes/excerpts.md', dirty: false, markdown: 'Excerpt 2' },
    ];
    const pickExistingNote = vi.fn(async () => {
      const picked = { id: 'tab-3', title: '外部笔记', filePath: '/notes/ext.md', dirty: false, markdown: 'External' };
      tabs.push(picked);
      return picked;
    });

    const controller = createCompanionNotesController({
      mainRow,
      resizer,
      pane,
      win: { innerWidth: 1280, addEventListener: vi.fn(), removeEventListener: vi.fn() },
      isAndroid: () => false,
      labels: () => LABELS,
      listMarkdownTabs: () => tabs,
      createNoteTab: async (title) => {
        const created = { id: `tab-new-${tabs.length + 1}`, title, filePath: null, dirty: false, markdown: '' };
        tabs.push(created);
        return created;
      },
      openNotePath: async () => null,
      pickExistingNote,
      syncTabMarkdown: vi.fn(),
      mountEditor: async (_host, opts) => makeFakeEditor(opts.initialMarkdown, opts.onContentChanged),
      onOpenInFullEditor: vi.fn(),
      notify: vi.fn(),
    });

    await controller.openForBook({ bookId: 'managed:dune', bookTitle: 'Dune.txt' });

    // Zero ugly native <select>
    expect(pane.querySelector('select')).toBeNull();

    const trigger = pane.querySelector<HTMLButtonElement>('.lightink-companion-switcher-btn')!;
    const menu = pane.querySelector<HTMLElement>('.lightink-companion-menu')!;
    const titleEl = pane.querySelector<HTMLElement>('.lightink-companion-switcher-title')!;
    expect(titleEl.textContent).toBe('《Dune》· 读书笔记');
    expect(menu.hidden).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    // Open menu
    trigger.click();
    expect(menu.hidden).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    // Switch to tab-2 via menu item
    const tab2Item = menu.querySelector<HTMLButtonElement>('[data-companion-note-id="tab-2"]')!;
    expect(tab2Item.getAttribute('role')).toBe('menuitemradio');
    tab2Item.click();
    await vi.waitFor(() => {
      expect(controller.getActiveTabId()).toBe('tab-2');
      expect(titleEl.textContent).toBe('书摘整理');
    });
    expect(menu.hidden).toBe(true);

    // Create a new note via menu action
    trigger.click();
    menu.querySelector<HTMLButtonElement>('[data-companion-menu-action="new-note"]')!.click();
    await vi.waitFor(() => {
      expect(controller.getActiveTabId()).toBe('tab-new-3');
      expect(titleEl.textContent).toBe('《Dune》· 读书笔记 (2)');
    });

    // Open existing note via menu action
    trigger.click();
    menu.querySelector<HTMLButtonElement>('[data-companion-menu-action="open-existing"]')!.click();
    await vi.waitFor(() => {
      expect(pickExistingNote).toHaveBeenCalledTimes(1);
      expect(controller.getActiveTabId()).toBe('tab-3');
    });

    // Escape dismisses open menu
    trigger.click();
    expect(menu.hidden).toBe(false);
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(menu.hidden).toBe(true);

    await controller.destroy();
  });

  it('supports save button, micro-toolbar tools, insert-current-location, empty placeholder toggle, and live word count', async () => {
    const mainRow = document.createElement('div');
    const resizer = document.createElement('div');
    const pane = document.createElement('aside');
    resizer.hidden = true;
    pane.hidden = true;
    mainRow.append(resizer, pane);
    document.body.append(mainRow);

    const tabs: Array<CompanionNoteTabInfo & { markdown: string; dirty: boolean }> = [];
    let liveEditor: ReturnType<typeof makeFakeEditor> | null = null;
    let fakeSelectedText = '';
    const onToggleMark = vi.fn();
    const onSaveTab = vi.fn(async (tabId: string) => {
      const t = tabs.find((item) => item.id === tabId);
      if (t) t.dirty = false;
      return true;
    });
    const onInsertCurrentLocation = vi.fn(
      async () => '> [📖 第一章 潮汐 · 25%](lightink-book://managed%3Adune?loc=eyJrIjoiZmxvdyIsImMiOjB9)\n',
    );

    const controller = createCompanionNotesController({
      mainRow,
      resizer,
      pane,
      win: { innerWidth: 1280, addEventListener: vi.fn(), removeEventListener: vi.fn() },
      isAndroid: () => false,
      labels: () => LABELS,
      listMarkdownTabs: () => tabs,
      createNoteTab: async (title) => {
        const created = { id: 'tab-studio', title, filePath: null, dirty: false, markdown: '' };
        tabs.push(created);
        return created;
      },
      openNotePath: async () => null,
      syncTabMarkdown: (tabId, md) => {
        const t = tabs.find((item) => item.id === tabId);
        if (t) {
          t.markdown = md;
          t.dirty = true;
        }
      },
      mountEditor: async (_host, opts) => {
        liveEditor = makeFakeEditor(opts.initialMarkdown, opts.onContentChanged, {
          selectedText: () => fakeSelectedText,
          onToggleMark,
        });
        return liveEditor;
      },
      onOpenInFullEditor: vi.fn(),
      onSaveTab,
      onInsertCurrentLocation,
      notify: vi.fn(),
    });

    await controller.openForBook({ bookId: 'managed:dune', bookTitle: 'dune.txt' });

    const placeholder = pane.querySelector<HTMLElement>('.lightink-companion-placeholder')!;
    const wordCount = pane.querySelector<HTMLElement>('.lightink-companion-wordcount')!;
    const saveBtn = pane.querySelector<HTMLButtonElement>('[data-companion-action="save"]')!;

    // Initially empty -> placeholder visible, 0 words, clean save button
    expect(placeholder.hidden).toBe(false);
    expect(placeholder.textContent).toBe(LABELS.emptyPlaceholder);
    expect(wordCount.textContent).toBe('0 字');
    expect(saveBtn.classList.contains('is-dirty')).toBe(false);

    // Click bold with no selection -> inserts **重点**, hides placeholder, updates word count and dirty save button
    pane.querySelector<HTMLButtonElement>('[data-companion-tool="bold"]')!.click();
    expect(tabs[0]!.markdown).toContain('**重点**');
    expect(placeholder.hidden).toBe(true);
    expect(wordCount.textContent).toBe('2 字');
    expect(saveBtn.classList.contains('is-dirty')).toBe(true);

    // Click bold WITH selection -> calls toggleMark('strong') directly
    fakeSelectedText = 'selected phrase';
    pane.querySelector<HTMLButtonElement>('[data-companion-tool="bold"]')!.click();
    expect(onToggleMark).toHaveBeenCalledWith('strong');
    fakeSelectedText = '';

    // Click heading, quote, list, task micro-toolbar actions
    pane.querySelector<HTMLButtonElement>('[data-companion-tool="heading"]')!.click();
    expect(tabs[0]!.markdown).toContain('## ');
    pane.querySelector<HTMLButtonElement>('[data-companion-tool="quote"]')!.click();
    expect(tabs[0]!.markdown).toContain('> ');
    pane.querySelector<HTMLButtonElement>('[data-companion-tool="list"]')!.click();
    expect(tabs[0]!.markdown).toContain('- ');
    pane.querySelector<HTMLButtonElement>('[data-companion-tool="task"]')!.click();
    expect(tabs[0]!.markdown).toContain('- [ ] 待办');

    // Click insert-current-location button -> invokes callback and inserts portable deep link
    pane.querySelector<HTMLButtonElement>('[data-companion-action="insert-location"]')!.click();
    await vi.waitFor(() => {
      expect(onInsertCurrentLocation).toHaveBeenCalledTimes(1);
      expect(tabs[0]!.markdown).toContain('lightink-book://managed%3Adune?loc=');
    });

    // Click Save button -> calls onSaveTab and clears dirty indicator
    saveBtn.click();
    await vi.waitFor(() => {
      expect(onSaveTab).toHaveBeenCalledWith('tab-studio');
      expect(saveBtn.classList.contains('is-dirty')).toBe(false);
    });

    // Clearing all text brings back the gentle placeholder and resets word count
    liveEditor!.simulateUserEdit('   ');
    expect(placeholder.hidden).toBe(false);
    expect(wordCount.textContent).toBe('0 字');

    await controller.destroy();
  });

  it('inserts formatted quote with deep link and isolates companion DOM events', async () => {
    const mainRow = document.createElement('div');
    const readerArea = document.createElement('div');
    const resizer = document.createElement('div');
    const pane = document.createElement('aside');
    resizer.id = 'lightink-companion-resizer';
    pane.id = 'lightink-companion-pane';
    resizer.hidden = true;
    pane.hidden = true;
    mainRow.append(readerArea, resizer, pane);
    document.body.append(mainRow);

    const tabs: Array<CompanionNoteTabInfo & { markdown: string; dirty: boolean }> = [];
    const onOpenInFullEditor = vi.fn();
    const controller = createCompanionNotesController({
      mainRow,
      resizer,
      pane,
      win: { innerWidth: 1280, addEventListener: vi.fn(), removeEventListener: vi.fn() },
      isAndroid: () => false,
      labels: () => LABELS,
      listMarkdownTabs: () => tabs,
      createNoteTab: async (title) => {
        const created = { id: 'tab-note-1', title, filePath: null, dirty: false, markdown: '已有笔记' };
        tabs.push(created);
        return created;
      },
      openNotePath: async () => null,
      syncTabMarkdown: (tabId, md) => {
        const t = tabs.find((item) => item.id === tabId);
        if (t) {
          t.markdown = md;
          t.dirty = true;
        }
      },
      mountEditor: async (_host, opts) => makeFakeEditor(opts.initialMarkdown, opts.onContentChanged),
      onOpenInFullEditor,
      notify: vi.fn(),
    });

    await controller.openForBook({ bookId: 'managed:deadbeef', bookTitle: 'Dune' });
    const quoteMd = formatCompanionQuoteMarkdown({
      quote: 'Fear is the mind-killer.',
      locator: { format: 'flow', chapter: 2, start: 0, end: 24, quote: 'Fear is the mind-killer.', prefix: '', suffix: '' },
      bookId: 'managed:deadbeef',
      bookTitle: 'Dune',
      locationLabel: 'Chapter 3',
      locale: 'en',
    });
    expect(controller.insertQuote(quoteMd)).toBe(true);
    expect(tabs[0]?.markdown).toContain('已有笔记');
    expect(tabs[0]?.markdown).toContain('> Fear is the mind-killer.');
    expect(tabs[0]?.markdown).toContain('lightink-book://managed%3Adeadbeef?loc=');

    // Event target isolation check
    const innerNode = pane.querySelector('button')!;
    expect(isCompanionPaneTarget(innerNode)).toBe(true);
    expect(isCompanionPaneTarget(resizer)).toBe(true);
    expect(isCompanionPaneTarget(readerArea)).toBe(false);

    // Clicking "Expand to Full Editor" icon button closes companion and activates bound tab
    pane.querySelector<HTMLButtonElement>('[data-companion-action="expand"]')!.click();
    await vi.waitFor(() => {
      expect(onOpenInFullEditor).toHaveBeenCalledWith('tab-note-1');
    });
    expect(controller.isOpen()).toBe(false);
    await controller.destroy();
  });

  it('appends quotes at end on untouched/initial-caret non-empty notes and inserts at cursor when user actively positioned caret', async () => {
    const mainRow = document.createElement('div');
    const resizer = document.createElement('div');
    const pane = document.createElement('aside');
    resizer.id = 'lightink-companion-resizer';
    pane.id = 'lightink-companion-pane';
    resizer.hidden = true;
    pane.hidden = true;
    mainRow.append(resizer, pane);
    document.body.append(mainRow);

    const tabs: Array<CompanionNoteTabInfo & { markdown: string; dirty: boolean }> = [
      { id: 'tab-1', title: '《Dune》· 读书笔记', filePath: null, dirty: false, markdown: '# Reading Notes' },
    ];
    let selection = { from: 1, to: 1, empty: true };
    const insertMarkdownSpy = vi.fn();

    const controller = createCompanionNotesController({
      mainRow,
      resizer,
      pane,
      win: { innerWidth: 1280, addEventListener: vi.fn(), removeEventListener: vi.fn() },
      isAndroid: () => false,
      labels: () => LABELS,
      listMarkdownTabs: () => tabs,
      createNoteTab: vi.fn(),
      openNotePath: async () => null,
      syncTabMarkdown: (tabId, md) => {
        const t = tabs.find((item) => item.id === tabId);
        if (t) {
          t.markdown = md;
          t.dirty = true;
        }
      },
      mountEditor: async (_host, opts) => {
        let content = opts.initialMarkdown;
        return {
          ...makeFakeEditor(opts.initialMarkdown, opts.onContentChanged),
          setMarkdown(md: string) {
            content = md;
          },
          getMarkdown: () => content,
          getSelection: () => selection,
          insertMarkdown(md: string) {
            insertMarkdownSpy(md);
            content = `${content.slice(0, 15)}${md}${content.slice(15)}`;
            opts.onContentChanged();
            return true;
          },
        };
      },
      onOpenInFullEditor: vi.fn(),
      notify: vi.fn(),
    });

    await controller.openForBook({ bookId: 'managed:dune', bookTitle: 'Dune' });

    // Case 1: User has NOT interacted (default caret at pos 1) -> must append after `# Reading Notes`, NOT overwrite or prepend
    expect(controller.insertQuote('> First quote')).toBe(true);
    expect(insertMarkdownSpy).not.toHaveBeenCalled();
    expect(tabs[0]!.markdown).toBe('# Reading Notes\n\n> First quote\n');

    // Case 2: User clicks inside editorHost and moves caret to pos 15 -> inserts via insertMarkdown at cursor
    const editorHost = pane.querySelector<HTMLElement>('.lightink-companion-editor-host')!;
    editorHost.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    selection = { from: 15, to: 15, empty: true };
    expect(controller.insertQuote('> Inline quote')).toBe(true);
    expect(insertMarkdownSpy).toHaveBeenCalledTimes(1);
    expect(tabs[0]!.markdown).toContain('# Reading Notes');
    expect(tabs[0]!.markdown).toContain('> Inline quote');

    await controller.destroy();
  });

  it('ignores wheel events over #lightink-companion-pane in paginated flow renderer', () => {
    const mainRow = document.createElement('div');
    mainRow.dataset.workspaceSurface = 'reader';
    const readerRoot = document.createElement('div');
    readerRoot.className = 'lightink-reader';
    readerRoot.dataset.readingLayout = 'paginated';
    readerRoot.dataset.workspaceSurface = 'reader';
    const scrollHost = document.createElement('div');
    scrollHost.className = 'lightink-reader-scroll';
    readerRoot.appendChild(scrollHost);

    const pane = document.createElement('aside');
    pane.id = 'lightink-companion-pane';
    pane.className = 'lightink-companion-pane';
    const inner = document.createElement('div');
    inner.textContent = 'Companion note text';
    pane.appendChild(inner);

    mainRow.append(readerRoot, pane);
    document.body.appendChild(mainRow);

    const advancePagedWheel = vi.fn(() => true);
    const renderer = createFlowRenderer(scrollHost, readerRoot, {
      t: (key) => key,
      remoteImagePolicy: sessionRemoteImagePolicy,
      syncState: vi.fn(),
      applyPendingRestore: vi.fn(),
      renderHighlights: vi.fn(),
      handleNoteMarkClick: () => false,
      onSelectionMouseUp: vi.fn(),
      openSearch: vi.fn(),
      advanceReading: vi.fn(() => false),
      scrollContainer: () => scrollHost,
      advancePagedWheel,
      dismissSelectionToolbar: () => false,
      isLayoutSwitching: () => false,
    });
    renderer.render([{ title: 'Ch 1', html: '<p>Text</p>' }]);

    const wheelEvent = new WheelEvent('wheel', {
      deltaY: 120,
      bubbles: true,
      cancelable: true,
    });
    inner.dispatchEvent(wheelEvent);

    expect(advancePagedWheel).not.toHaveBeenCalled();
    expect(wheelEvent.defaultPrevented).toBe(false);

    // Sanity check: wheel over the reader scrollHost itself IS captured for paginated turning
    const readerWheel = new WheelEvent('wheel', {
      deltaY: 120,
      bubbles: true,
      cancelable: true,
    });
    scrollHost.dispatchEvent(readerWheel);
    expect(advancePagedWheel).toHaveBeenCalledTimes(1);
    expect(readerWheel.defaultPrevented).toBe(true);

    renderer.clear();
  });

  it('recovers cleanly when bound tab is closed externally and reloads disk content without re-dirtying', async () => {
    const mainRow = document.createElement('div');
    const resizer = document.createElement('div');
    const pane = document.createElement('aside');
    resizer.id = 'lightink-companion-resizer';
    pane.id = 'lightink-companion-pane';
    resizer.hidden = true;
    pane.hidden = true;
    mainRow.append(resizer, pane);
    document.body.append(mainRow);

    const tabs: Array<CompanionNoteTabInfo & { markdown: string; dirty: boolean }> = [
      { id: 'tab-1', title: '《Dune》· 读书笔记', filePath: '/notes/dune.md', dirty: false, markdown: 'Note 1' },
      { id: 'tab-2', title: 'Other Note', filePath: '/notes/other.md', dirty: false, markdown: 'Note 2' },
    ];
    const syncTabMarkdown = vi.fn((tabId: string, md: string) => {
      const t = tabs.find((item) => item.id === tabId);
      if (t) {
        t.markdown = md;
        t.dirty = true;
      }
    });
    let liveEditor: ReturnType<typeof makeFakeEditor> | null = null;

    const controller = createCompanionNotesController({
      mainRow,
      resizer,
      pane,
      win: { innerWidth: 1280, addEventListener: vi.fn(), removeEventListener: vi.fn() },
      isAndroid: () => false,
      labels: () => LABELS,
      listMarkdownTabs: () => tabs,
      createNoteTab: vi.fn(),
      openNotePath: async () => null,
      syncTabMarkdown,
      mountEditor: async (_host, opts) => {
        liveEditor = makeFakeEditor(opts.initialMarkdown, opts.onContentChanged);
        return liveEditor;
      },
      onOpenInFullEditor: vi.fn(),
      notify: vi.fn(),
    });

    await controller.openForBook({ bookId: 'managed:dune', bookTitle: 'Dune' });
    expect(controller.getActiveTabId()).toBe('tab-1');

    // External reload pushes fresh disk markdown into live companion editor without calling syncTabMarkdown
    expect(controller.reloadActiveTabContent('Reloaded from disk')).toBe(true);
    expect(liveEditor!.getMarkdown()).toBe('Reloaded from disk');
    expect(syncTabMarkdown).not.toHaveBeenCalled();

    // Closing bound tab-1 while tab-2 remains switches activeTabId to tab-2 and mounts tab-2 content
    tabs.splice(0, 1);
    controller.refreshTabs();
    await vi.waitFor(() => {
      expect(controller.getActiveTabId()).toBe('tab-2');
      expect(liveEditor!.getMarkdown()).toBe('Note 2');
    });

    // Closing the last remaining tab closes companion cleanly
    tabs.splice(0, 1);
    controller.refreshTabs();
    await vi.waitFor(() => {
      expect(controller.isOpen()).toBe(false);
      expect(controller.getActiveTabId()).toBeNull();
    });

    await controller.destroy();
  });
});
