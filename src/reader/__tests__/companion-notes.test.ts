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
  createCompanionNotesController,
  isCompanionPaneTarget,
  loadCompanionSplitRatio,
  saveCompanionSplitRatio,
  type CompanionLabels,
  type CompanionNoteTabInfo,
} from '../companion-notes.js';
import { formatCompanionQuoteMarkdown } from '../book-deep-link.js';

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

function makeFakeEditor(initial: string, onChange: () => void): EditorInstance & {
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
    getSelectedText: () => '',
    getCursorPosition: () => null,
    getLinkAtCursor: () => null,
    getLinkAtPoint: () => null,
    setEditable: () => undefined,
    isEditable: () => true,
    toggleMark: () => undefined,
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
  noteTitle: (title) => `《${title}》- 读书笔记`,
  newNote: '为本书新建笔记',
  openExistingNote: '打开已有 Markdown 文件…',
  selectNote: '切换伴读笔记',
  openFullEditor: '在完整编辑器中打开',
  close: '关闭伴读分栏',
  unsaved: '有未保存更改',
  resize: '调整伴读分栏宽度',
};

describe('companion-notes (R9)', () => {
  afterEach(() => {
    document.body.replaceChildren();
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
    expect(await controller.openForBook({ bookId: 'managed:book1', bookTitle: '三体' })).toBe(false);
    expect(notify).toHaveBeenCalledWith(LABELS.narrowWindow, 'warning');
    expect(controller.isOpen()).toBe(false);

    // Widen to desktop (>= 900px) -> opens and auto-creates localized book note tab
    fakeWin.innerWidth = 1280;
    expect(await controller.openForBook({ bookId: 'managed:book1', bookTitle: '三体' })).toBe(true);
    expect(controller.isOpen()).toBe(true);
    expect(pane.hidden).toBe(false);
    expect(resizer.hidden).toBe(false);
    expect(mainRow.classList.contains('is-companion-open')).toBe(true);
    expect(tabs[0]?.title).toBe('《三体》- 读书笔记');
    expect(onStateChange).toHaveBeenLastCalledWith(true);
    expect(onViewportRefresh).toHaveBeenCalled();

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

    // Clicking "Open in Full Editor" closes companion and activates bound tab
    pane.querySelector<HTMLButtonElement>('[data-companion-action="open-full"]')!.click();
    await vi.waitFor(() => {
      expect(onOpenInFullEditor).toHaveBeenCalledWith('tab-note-1');
    });
    expect(controller.isOpen()).toBe(false);
    await controller.destroy();
  });
});
