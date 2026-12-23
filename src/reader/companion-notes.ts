/**
 * `companion-notes` — 桌面端左读右写分屏伴读控制器（R9 / ADR-5）。
 *
 * 核心契约：
 * - 仅桌面端且窗口宽度 ≥ 900px 允许并排开启；窄窗点击给出友好提示，开启后
 *   窗口缩窄至 < 900px 自动平滑收起并保留未保存草稿在 TabManager 中；Android 隐藏。
 * - 右栏 `#lightink-companion-pane` 挂载独立 `mountEditor` 实例（独立 ProseMirror
 *   撤销栈与滚动条），与 `TabManager` 中的关联 Markdown 标签双向同步，完整复用
 *   未保存脏标、崩溃快照、自动保存与 WebDAV 受管同步。
 * - 拖拽分隔条 `#lightink-companion-resizer` 持久化分栏比例到
 *   `lightink.companion.splitRatio`（默认 `0.42`，钳制 `0.28–0.58`），松手与
 *   开关伴读均触发 `onViewportRefresh` 重排左侧阅读区。
 * - 左侧划选「插入引用」调用 `insertQuote(markdown)` 将引用块 + R10 深链追加至
 *   右侧光标处或文末，不丢焦点与未保存内容。
 */

import type { EditorInstance } from '../editor/types.js';

export const COMPANION_MIN_WINDOW_WIDTH = 900;
export const COMPANION_SPLIT_RATIO_KEY = 'lightink.companion.splitRatio';
export const COMPANION_BOOK_NOTES_KEY = 'lightink.companion.bookNotes.v1';
export const COMPANION_DEFAULT_SPLIT_RATIO = 0.42;
export const COMPANION_MIN_SPLIT_RATIO = 0.28;
export const COMPANION_MAX_SPLIT_RATIO = 0.58;

export interface CompanionStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface CompanionNoteTabInfo {
  readonly id: string;
  readonly title: string;
  readonly filePath: string | null;
  readonly dirty: boolean;
  readonly markdown: string;
}

export interface CompanionBookContext {
  readonly bookId: string;
  readonly bookTitle: string;
}

export interface CompanionLabels {
  readonly title: string;
  readonly narrowWindow: string;
  readonly autoCollapsed: string;
  readonly noteTitle: (bookTitle: string) => string;
  readonly newNote: string;
  readonly openExistingNote: string;
  readonly selectNote: string;
  readonly openFullEditor: string;
  readonly close: string;
  readonly unsaved: string;
  readonly resize: string;
}

interface StoredBookNoteRef {
  readonly tabId?: string;
  readonly filePath?: string;
  readonly title?: string;
}

export interface CompanionNotesDeps {
  readonly mainRow: HTMLElement;
  readonly resizer: HTMLElement;
  readonly pane: HTMLElement;
  readonly doc?: Document;
  readonly win?: Pick<Window, 'innerWidth' | 'addEventListener' | 'removeEventListener'>;
  readonly storage?: CompanionStorageLike | null;
  readonly isAndroid: () => boolean;
  readonly labels: () => CompanionLabels;
  readonly listMarkdownTabs: () => readonly CompanionNoteTabInfo[];
  readonly createNoteTab: (title: string) => Promise<CompanionNoteTabInfo>;
  readonly openNotePath: (path: string) => Promise<CompanionNoteTabInfo | null>;
  readonly pickExistingNote?: () => Promise<CompanionNoteTabInfo | null>;
  readonly syncTabMarkdown: (tabId: string, markdown: string) => void;
  readonly mountEditor: (
    container: HTMLElement,
    options: {
      readonly initialMarkdown: string;
      readonly onContentChanged: () => void;
      readonly onLinkNavigate?: (href: string) => void;
    },
  ) => Promise<EditorInstance>;
  readonly onLinkNavigate?: (href: string) => void;
  readonly onOpenInFullEditor: (tabId: string) => void;
  readonly onStateChange?: (open: boolean) => void;
  readonly onViewportRefresh?: () => void;
  readonly notify: (message: string, kind?: 'info' | 'warning' | 'success' | 'error') => void;
}

export interface CompanionNotesController {
  isSupported(): boolean;
  isOpen(): boolean;
  getActiveTabId(): string | null;
  getActiveBookId(): string | null;
  getSplitRatio(): number;
  setSplitRatio(ratio: number): number;
  openForBook(context: CompanionBookContext): Promise<boolean>;
  toggleForBook(context: CompanionBookContext): Promise<boolean>;
  close(): Promise<void>;
  insertQuote(markdown: string): boolean;
  /** 外部磁盘重载关联 Markdown 后，将最新内容同步回伴读编辑区（不标脏）。 */
  reloadActiveTabContent(markdown: string): boolean;
  refreshTabs(): void;
  retranslate(): void;
  handleWindowResize(): void;
  destroy(): Promise<void>;
}

/** 钳制伴读分栏宽度比例到安全区间 `[0.28, 0.58]`。 */
export function clampCompanionSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) {
    return COMPANION_DEFAULT_SPLIT_RATIO;
  }
  return Math.min(COMPANION_MAX_SPLIT_RATIO, Math.max(COMPANION_MIN_SPLIT_RATIO, ratio));
}

export function loadCompanionSplitRatio(
  storage: CompanionStorageLike | null | undefined,
): number {
  if (storage == null) return COMPANION_DEFAULT_SPLIT_RATIO;
  try {
    const raw = storage.getItem(COMPANION_SPLIT_RATIO_KEY);
    if (raw === null || raw.trim() === '') return COMPANION_DEFAULT_SPLIT_RATIO;
    const parsed = Number.parseFloat(raw);
    return clampCompanionSplitRatio(parsed);
  } catch {
    return COMPANION_DEFAULT_SPLIT_RATIO;
  }
}

export function saveCompanionSplitRatio(
  storage: CompanionStorageLike | null | undefined,
  ratio: number,
): number {
  const clamped = clampCompanionSplitRatio(ratio);
  if (storage != null) {
    try {
      storage.setItem(COMPANION_SPLIT_RATIO_KEY, clamped.toFixed(4));
    } catch {
      // 隐私模式或存储配额异常时仅保留内存态。
    }
  }
  return clamped;
}

function loadBookNoteMap(
  storage: CompanionStorageLike | null | undefined,
): Record<string, StoredBookNoteRef> {
  if (storage == null) return {};
  try {
    const raw = storage.getItem(COMPANION_BOOK_NOTES_KEY);
    if (raw === null || raw === '') return {};
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return { ...(parsed as Record<string, StoredBookNoteRef>) };
  } catch {
    return {};
  }
}

function saveBookNoteRef(
  storage: CompanionStorageLike | null | undefined,
  bookId: string,
  ref: StoredBookNoteRef,
): void {
  if (storage == null || bookId.trim() === '') return;
  try {
    const map = loadBookNoteMap(storage);
    map[bookId] = ref;
    // 防止映射无限增长：保留最近 200 条记录。
    const keys = Object.keys(map);
    if (keys.length > 200) {
      for (const oldKey of keys.slice(0, keys.length - 200)) {
        delete map[oldKey];
      }
    }
    storage.setItem(COMPANION_BOOK_NOTES_KEY, JSON.stringify(map));
  } catch {
    // 忽略存储异常。
  }
}

/**
 * 判断 DOM 事件目标是否位于伴读右栏或拖拽分隔条内。
 * 供窗口级滚轮/键盘翻页监听调用，避免右侧打字/滚动触发左侧翻页。
 */
export function isCompanionPaneTarget(target: EventTarget | null): boolean {
  if (target === null || typeof (target as Node).nodeType !== 'number') {
    return false;
  }
  const node = target as Node;
  const el = node.nodeType === 1 ? (node as Element) : node.parentElement;
  if (el === null || typeof el.closest !== 'function') {
    return false;
  }
  return el.closest('#lightink-companion-pane, #lightink-companion-resizer') !== null;
}

const OPTION_NEW_NOTE = '__companion_new__';
const OPTION_OPEN_EXISTING = '__companion_open__';

export function createCompanionNotesController(
  deps: CompanionNotesDeps,
): CompanionNotesController {
  const doc = deps.doc ?? document;
  const win = deps.win ?? window;
  const storage = deps.storage ?? null;

  let open = false;
  let splitRatio = loadCompanionSplitRatio(storage);
  let activeBook: CompanionBookContext | null = null;
  let activeTabId: string | null = null;
  let editor: EditorInstance | null = null;
  let mountGeneration = 0;
  let syncingFromCompanion = false;
  let recoveringMissingTab = false;
  let userInteractedWithEditor = false;
  let destroyed = false;

  // ── 构建伴读右栏 DOM ──────────────────────────────────────────────
  const header = doc.createElement('div');
  header.className = 'lightink-companion-header';

  const selectWrap = doc.createElement('div');
  selectWrap.className = 'lightink-companion-select-wrap';

  const dirtyDot = doc.createElement('span');
  dirtyDot.className = 'lightink-companion-dirty-dot';
  dirtyDot.hidden = true;
  dirtyDot.setAttribute('aria-hidden', 'true');

  const noteSelect = doc.createElement('select');
  noteSelect.className = 'lightink-companion-note-select';

  selectWrap.append(dirtyDot, noteSelect);

  const actions = doc.createElement('div');
  actions.className = 'lightink-companion-actions';

  const fullEditorBtn = doc.createElement('button');
  fullEditorBtn.type = 'button';
  fullEditorBtn.className = 'lightink-companion-btn lightink-companion-btn--full';
  fullEditorBtn.dataset.companionAction = 'open-full';

  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'lightink-companion-btn lightink-companion-btn--close';
  closeBtn.dataset.companionAction = 'close';
  closeBtn.textContent = '×';

  actions.append(fullEditorBtn, closeBtn);
  header.append(selectWrap, actions);

  const editorScroll = doc.createElement('div');
  editorScroll.className = 'lightink-companion-editor-scroll';

  const editorHost = doc.createElement('div');
  editorHost.className = 'lightink-companion-editor-host';
  editorScroll.appendChild(editorHost);

  const markEditorInteracted = (): void => {
    userInteractedWithEditor = true;
  };
  editorHost.addEventListener('pointerdown', markEditorInteracted);
  editorHost.addEventListener('keydown', markEditorInteracted);

  deps.pane.replaceChildren(header, editorScroll);
  deps.resizer.tabIndex = 0;

  const viewportWidth = (): number =>
    Number.isFinite(win.innerWidth) ? win.innerWidth : COMPANION_MIN_WINDOW_WIDTH;

  const applySplitLayout = (): void => {
    const pct = (splitRatio * 100).toFixed(2);
    deps.pane.style.flex = `0 0 ${pct}%`;
    deps.pane.style.width = `${pct}%`;
    deps.resizer.setAttribute('aria-valuenow', String(Math.round(splitRatio * 100)));
    deps.resizer.setAttribute('aria-valuemin', String(Math.round(COMPANION_MIN_SPLIT_RATIO * 100)));
    deps.resizer.setAttribute('aria-valuemax', String(Math.round(COMPANION_MAX_SPLIT_RATIO * 100)));
  };

  const applyLabels = (): void => {
    const l = deps.labels();
    deps.pane.setAttribute('aria-label', l.title);
    noteSelect.setAttribute('aria-label', l.selectNote);
    fullEditorBtn.textContent = l.openFullEditor;
    fullEditorBtn.title = l.openFullEditor;
    fullEditorBtn.setAttribute('aria-label', l.openFullEditor);
    closeBtn.title = l.close;
    closeBtn.setAttribute('aria-label', l.close);
    dirtyDot.title = l.unsaved;
    deps.resizer.title = l.resize;
    deps.resizer.setAttribute('aria-label', l.resize);
  };

  const refreshTabs = (): void => {
    const l = deps.labels();
    const tabs = deps.listMarkdownTabs();
    noteSelect.replaceChildren();

    for (const tab of tabs) {
      const opt = doc.createElement('option');
      opt.value = tab.id;
      opt.textContent = tab.dirty ? `● ${tab.title}` : tab.title;
      noteSelect.appendChild(opt);
    }

    const newOpt = doc.createElement('option');
    newOpt.value = OPTION_NEW_NOTE;
    newOpt.textContent = `+ ${l.newNote}`;
    noteSelect.appendChild(newOpt);

    if (deps.pickExistingNote !== undefined) {
      const openOpt = doc.createElement('option');
      openOpt.value = OPTION_OPEN_EXISTING;
      openOpt.textContent = l.openExistingNote;
      noteSelect.appendChild(openOpt);
    }

    const currentTab = tabs.find((t) => t.id === activeTabId) ?? null;
    if (currentTab !== null) {
      noteSelect.value = currentTab.id;
      dirtyDot.hidden = !currentTab.dirty;
    } else if (open && activeTabId !== null && !recoveringMissingTab) {
      // Bound tab was closed externally: switch cleanly to fallback tab or close companion.
      const fallback = tabs[0] ?? null;
      activeTabId = null;
      dirtyDot.hidden = true;
      recoveringMissingTab = true;
      if (fallback !== null) {
        noteSelect.value = fallback.id;
        void bindTab(fallback).finally(() => {
          recoveringMissingTab = false;
        });
      } else {
        void close().finally(() => {
          recoveringMissingTab = false;
        });
      }
    } else {
      dirtyDot.hidden = true;
    }
  };

  const flushActiveContentToTab = (): void => {
    if (editor === null || activeTabId === null || syncingFromCompanion) {
      return;
    }
    try {
      const md = editor.getMarkdown();
      syncingFromCompanion = true;
      deps.syncTabMarkdown(activeTabId, md);
    } catch {
      // 编辑器已销毁时静默忽略。
    } finally {
      syncingFromCompanion = false;
    }
  };

  const destroyMountedEditor = async (): Promise<void> => {
    const prev = editor;
    editor = null;
    userInteractedWithEditor = false;
    if (prev !== null) {
      await prev.destroy().catch(() => undefined);
    }
    editorHost.replaceChildren();
  };

  const rememberBinding = (tab: CompanionNoteTabInfo): void => {
    if (activeBook === null) return;
    saveBookNoteRef(storage, activeBook.bookId, {
      tabId: tab.id,
      ...(tab.filePath !== null ? { filePath: tab.filePath } : {}),
      title: tab.title,
    });
  };

  const bindTab = async (tab: CompanionNoteTabInfo): Promise<void> => {
    const gen = ++mountGeneration;
    flushActiveContentToTab();
    await destroyMountedEditor();
    if (destroyed || gen !== mountGeneration || !open) {
      return;
    }
    activeTabId = tab.id;
    rememberBinding(tab);
    refreshTabs();

    const instance = await deps.mountEditor(editorHost, {
      initialMarkdown: tab.markdown,
      onContentChanged: () => {
        if (destroyed || gen !== mountGeneration || activeTabId !== tab.id || syncingFromCompanion) {
          return;
        }
        try {
          syncingFromCompanion = true;
          deps.syncTabMarkdown(tab.id, instance.getMarkdown());
        } finally {
          syncingFromCompanion = false;
        }
        refreshTabs();
      },
      onLinkNavigate: deps.onLinkNavigate,
    });
    await instance.ready;
    if (destroyed || gen !== mountGeneration || !open) {
      await instance.destroy().catch(() => undefined);
      return;
    }
    editor = instance;
    refreshTabs();
  };

  const resolveOrCreateNoteForBook = async (
    context: CompanionBookContext,
  ): Promise<CompanionNoteTabInfo> => {
    const tabs = deps.listMarkdownTabs();
    const stored = loadBookNoteMap(storage)[context.bookId];
    if (stored !== undefined) {
      if (stored.tabId !== undefined) {
        const byId = tabs.find((t) => t.id === stored.tabId);
        if (byId !== undefined) return byId;
      }
      if (stored.filePath !== undefined && stored.filePath !== '') {
        const byPath = tabs.find((t) => t.filePath === stored.filePath);
        if (byPath !== undefined) return byPath;
        const reopened = await deps.openNotePath(stored.filePath).catch(() => null);
        if (reopened !== null) return reopened;
      }
    }
    const defaultTitle = deps.labels().noteTitle(context.bookTitle);
    const byTitle = tabs.find((t) => t.title === defaultTitle);
    if (byTitle !== undefined) {
      return byTitle;
    }
    return deps.createNoteTab(defaultTitle);
  };

  const setOpenVisible = (nextOpen: boolean): void => {
    open = nextOpen;
    deps.resizer.hidden = !nextOpen;
    deps.pane.hidden = !nextOpen;
    deps.mainRow.classList.toggle('is-companion-open', nextOpen);
    if (nextOpen) {
      applySplitLayout();
    } else {
      deps.pane.style.flex = '';
      deps.pane.style.width = '';
    }
  };

  const close = async (): Promise<void> => {
    if (!open && editor === null) {
      return;
    }
    mountGeneration += 1;
    flushActiveContentToTab();
    setOpenVisible(false);
    await destroyMountedEditor();
    activeTabId = null;
    deps.onStateChange?.(false);
    deps.onViewportRefresh?.();
  };

  const openForBook = async (context: CompanionBookContext): Promise<boolean> => {
    if (destroyed || deps.isAndroid()) {
      return false;
    }
    if (viewportWidth() < COMPANION_MIN_WINDOW_WIDTH) {
      deps.notify(deps.labels().narrowWindow, 'warning');
      return false;
    }
    activeBook = context;
    applyLabels();
    setOpenVisible(true);
    const tab = await resolveOrCreateNoteForBook(context);
    if (destroyed || !open) {
      return false;
    }
    await bindTab(tab);
    if (!open) {
      return false;
    }
    deps.onStateChange?.(true);
    deps.onViewportRefresh?.();
    return true;
  };

  const toggleForBook = async (context: CompanionBookContext): Promise<boolean> => {
    if (open) {
      await close();
      return false;
    }
    return openForBook(context);
  };

  const insertQuote = (markdown: string): boolean => {
    if (!open || editor === null || activeTabId === null) {
      return false;
    }
    const clean = markdown.trim();
    if (clean === '') {
      return false;
    }
    const current = editor.getMarkdown();
    const sel = editor.getSelection();
    const atDefaultInitialCaret = sel === null || (sel.empty && sel.from <= 1);
    const shouldAppendAtEnd =
      current.trim() !== '' && (!userInteractedWithEditor || atDefaultInitialCaret);
    if (shouldAppendAtEnd) {
      const separator = current.trim() === '' ? '' : '\n\n';
      editor.setMarkdown(`${current.trimEnd()}${separator}${clean}\n`);
    } else {
      const snippet = `\n${clean}\n`;
      const inserted = editor.insertMarkdown(snippet);
      if (!inserted) {
        const separator = current.trim() === '' ? '' : '\n\n';
        editor.setMarkdown(`${current.trimEnd()}${separator}${clean}\n`);
      }
    }
    flushActiveContentToTab();
    refreshTabs();
    editor.focus();
    return true;
  };

  const reloadActiveTabContent = (markdown: string): boolean => {
    if (!open || editor === null || activeTabId === null) {
      return false;
    }
    if (editor.getMarkdown() === markdown) {
      refreshTabs();
      return false;
    }
    syncingFromCompanion = true;
    try {
      editor.setMarkdown(markdown);
    } finally {
      syncingFromCompanion = false;
    }
    userInteractedWithEditor = false;
    refreshTabs();
    return true;
  };

  // ── 头部交互 ─────────────────────────────────────────────────────
  noteSelect.addEventListener('change', () => {
    const selected = noteSelect.value;
    if (selected === OPTION_NEW_NOTE) {
      if (activeBook === null) return;
      const baseTitle = deps.labels().noteTitle(activeBook.bookTitle);
      const existingTitles = new Set(deps.listMarkdownTabs().map((t) => t.title));
      let nextTitle = baseTitle;
      let suffix = 2;
      while (existingTitles.has(nextTitle)) {
        nextTitle = `${baseTitle} (${suffix})`;
        suffix += 1;
      }
      void deps.createNoteTab(nextTitle).then((tab) => bindTab(tab));
      return;
    }
    if (selected === OPTION_OPEN_EXISTING) {
      if (deps.pickExistingNote === undefined) return;
      void deps.pickExistingNote().then((tab) => {
        if (tab !== null) {
          return bindTab(tab);
        }
        refreshTabs();
        return undefined;
      });
      return;
    }
    const target = deps.listMarkdownTabs().find((t) => t.id === selected);
    if (target !== undefined) {
      void bindTab(target);
    }
  });

  fullEditorBtn.addEventListener('click', () => {
    const targetId = activeTabId;
    if (targetId === null) return;
    flushActiveContentToTab();
    void close().then(() => {
      deps.onOpenInFullEditor(targetId);
    });
  });

  closeBtn.addEventListener('click', () => {
    void close();
  });

  // ── 拖拽调节宽度比例 ─────────────────────────────────────────────
  let dragging = false;

  const setSplitRatio = (ratio: number): number => {
    splitRatio = saveCompanionSplitRatio(storage, ratio);
    if (open) {
      applySplitLayout();
    }
    return splitRatio;
  };

  const onResizerPointerDown = (event: PointerEvent): void => {
    if (!open || event.button !== 0) return;
    event.preventDefault();
    dragging = true;
    deps.resizer.classList.add('is-dragging');
    if (typeof deps.resizer.setPointerCapture === 'function') {
      try {
        deps.resizer.setPointerCapture(event.pointerId);
      } catch {
        // jsdom / 合成事件不支持 pointer capture。
      }
    }
  };

  const onResizerPointerMove = (event: PointerEvent): void => {
    if (!dragging || !open) return;
    const rect = deps.mainRow.getBoundingClientRect();
    if (!Number.isFinite(rect.width) || rect.width <= 0) return;
    const rightWidth = rect.right - event.clientX;
    splitRatio = clampCompanionSplitRatio(rightWidth / rect.width);
    applySplitLayout();
  };

  const finishDrag = (): void => {
    if (!dragging) return;
    dragging = false;
    deps.resizer.classList.remove('is-dragging');
    saveCompanionSplitRatio(storage, splitRatio);
    deps.onViewportRefresh?.();
  };

  const onResizerKeyDown = (event: KeyboardEvent): void => {
    if (!open) return;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setSplitRatio(splitRatio + 0.02);
      deps.onViewportRefresh?.();
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      setSplitRatio(splitRatio - 0.02);
      deps.onViewportRefresh?.();
    }
  };

  deps.resizer.addEventListener('pointerdown', onResizerPointerDown);
  win.addEventListener('pointermove', onResizerPointerMove as EventListener);
  win.addEventListener('pointerup', finishDrag as EventListener);
  win.addEventListener('pointercancel', finishDrag as EventListener);
  deps.resizer.addEventListener('keydown', onResizerKeyDown);

  // ── 窄窗自动收起（保留未保存草稿在 TabManager） ─────────────────
  const handleWindowResize = (): void => {
    if (destroyed || !open) return;
    if (viewportWidth() < COMPANION_MIN_WINDOW_WIDTH) {
      void close().then(() => {
        deps.notify(deps.labels().autoCollapsed, 'info');
      });
    }
  };

  win.addEventListener('resize', handleWindowResize as EventListener);

  applyLabels();

  return {
    isSupported: () => !deps.isAndroid(),
    isOpen: () => open,
    getActiveTabId: () => activeTabId,
    getActiveBookId: () => activeBook?.bookId ?? null,
    getSplitRatio: () => splitRatio,
    setSplitRatio,
    openForBook,
    toggleForBook,
    close,
    insertQuote,
    reloadActiveTabContent,
    refreshTabs,
    retranslate: () => {
      applyLabels();
      refreshTabs();
    },
    handleWindowResize,
    destroy: async () => {
      destroyed = true;
      editorHost.removeEventListener('pointerdown', markEditorInteracted);
      editorHost.removeEventListener('keydown', markEditorInteracted);
      win.removeEventListener('resize', handleWindowResize as EventListener);
      win.removeEventListener('pointermove', onResizerPointerMove as EventListener);
      win.removeEventListener('pointerup', finishDrag as EventListener);
      win.removeEventListener('pointercancel', finishDrag as EventListener);
      deps.resizer.removeEventListener('pointerdown', onResizerPointerDown);
      deps.resizer.removeEventListener('keydown', onResizerKeyDown);
      await close();
    },
  };
}
