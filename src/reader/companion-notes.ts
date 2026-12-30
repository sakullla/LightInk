/**
 * `companion-notes` — 桌面端左读右写分屏伴读工作室控制器（R9 / ADR-5）。
 *
 * 核心契约：
 * - 仅桌面端且窗口宽度 ≥ 900px 允许并排开启；窄窗点击给出友好提示，开启后
 *   窗口缩窄至 < 900px 自动平滑收起并保留未保存草稿在 TabManager 中；Android 隐藏。
 * - 右栏 `#lightink-companion-pane` 挂载独立 `mountEditor` 实例（独立 ProseMirror
 *   撤销栈与滚动条），与 `TabManager` 中的关联 Markdown 标签双向同步，完整复用
 *   未保存脏标、崩溃快照、自动保存与 WebDAV 受管同步。
 * - 右栏通过 `setReaderThemeTone(tone)` 与左侧阅读纸张（white / sepia / gray / night）
 *   使用同一主题。顶栏切换笔记，正文上方插入格式与位置，底栏显示字数和保存状态。
 * - 拖拽分隔条 `#lightink-companion-resizer` 持久化分栏比例到
 *   `lightink.companion.splitRatio`（默认 `0.42`，钳制 `0.28–0.58`），松手与
 *   开关伴读均触发 `onViewportRefresh` 重排左侧阅读区。
 * - 左侧划选「插入引用」调用 `insertQuote(markdown)` 将引用块 + R10 深链追加至
 *   右侧光标处或文末，不丢焦点与未保存内容。
 */

import type { EditorInstance } from '../editor/types.js';
import { bindToolbarNavigation } from '../ui/toolbar-navigation.js';
import { applyReaderTheme, parseReaderTheme } from './reader-theme.js';

export const COMPANION_MIN_WINDOW_WIDTH = 900;
export const COMPANION_SPLIT_RATIO_KEY = 'lightink.companion.splitRatio';
export const COMPANION_BOOK_NOTES_KEY = 'lightink.companion.bookNotes.v1';
export const COMPANION_DEFAULT_SPLIT_RATIO = 0.42;
export const COMPANION_MIN_SPLIT_RATIO = 0.28;
export const COMPANION_MAX_SPLIT_RATIO = 0.58;

export type CompanionReaderThemeTone = 'white' | 'sepia' | 'gray' | 'night';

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
  readonly save?: string;
  readonly saved?: string;
  readonly toolbar?: string;
  readonly toolHeading?: string;
  readonly toolBold?: string;
  readonly boldPlaceholder?: string;
  readonly toolQuote?: string;
  readonly toolList?: string;
  readonly toolTask?: string;
  readonly taskPlaceholder?: string;
  readonly insertLocation?: string;
  readonly insertLocationTitle?: string;
  readonly emptyPlaceholder?: string;
  readonly wordCount?: (count: number) => string;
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
  readonly onSaveTab?: (tabId: string) => Promise<boolean> | boolean | void;
  readonly onInsertCurrentLocation?: () => Promise<string | null> | string | null;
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
  setReaderThemeTone(tone: CompanionReaderThemeTone): void;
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

const BOOK_EXT_PATTERN =
  /\.(?:epub|txt|pdf|cbz|cbr|cb7|mobi|azw3|azw|fb2|md|markdown|rar|7z)$/i;

/**
 * 清理书名尾部的常见电子书/文档扩展名，避免伴读笔记标题泄露 `.txt` / `.epub` 等文件名后缀。
 */
export function sanitizeCompanionBookTitle(rawTitle: string): string {
  const trimmed = rawTitle.trim();
  if (trimmed === '') return '';
  const stripped = trimmed.replace(BOOK_EXT_PATTERN, '').trim();
  return stripped !== '' ? stripped : trimmed;
}

/**
 * 统计伴读笔记正文字数（中文字按字计、拉丁/数字词按词计），并剔除 Markdown
 * 链接地址（如 `lightink-book://...` 深链）与纯语法符号，避免插链接后字数虚高。
 */
export function countCompanionWords(markdown: string): number {
  if (markdown.trim() === '') return 0;
  const cleaned = markdown
    // 保留链接可见文本，去掉 URL 目标
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    // 去掉行首标题/引用/任务/列表标记
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s*|[-*+]\s+\[[ xX]\]\s*|[-*+]\s+|\d+\.\s+)/gm, ' ')
    // 去掉强调/行内代码等语法字符
    .replace(/[`*_~]/g, ' ');

  const cjkMatches = cleaned.match(/[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/g);
  const cjkCount = cjkMatches !== null ? cjkMatches.length : 0;

  const nonCjk = cleaned.replace(/[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/g, ' ');
  const latinMatches = nonCjk.match(/[A-Za-z0-9]+(?:['’_-][A-Za-z0-9]+)*/g);
  const latinCount = latinMatches !== null ? latinMatches.length : 0;

  return cjkCount + latinCount;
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

const SVG_NS = 'http://www.w3.org/2000/svg';

interface SvgIconSpec {
  readonly viewBox?: string;
  readonly size?: number;
  readonly strokeWidth?: number;
  readonly paths?: readonly string[];
  readonly circles?: readonly { readonly cx: number; readonly cy: number; readonly r: number }[];
}

function createSvgIcon(doc: Document, spec: SvgIconSpec, className?: string): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  const size = spec.size ?? 15;
  svg.setAttribute('viewBox', spec.viewBox ?? '0 0 16 16');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', String(spec.strokeWidth ?? 1.6));
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  if (className !== undefined) {
    svg.setAttribute('class', className);
  }
  for (const d of spec.paths ?? []) {
    const path = doc.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  for (const c of spec.circles ?? []) {
    const circle = doc.createElementNS(SVG_NS, 'circle');
    circle.setAttribute('cx', String(c.cx));
    circle.setAttribute('cy', String(c.cy));
    circle.setAttribute('r', String(c.r));
    svg.appendChild(circle);
  }
  return svg;
}

const ICONS = {
  notebook: {
    size: 15,
    strokeWidth: 1.5,
    paths: [
      'M3.5 2.5h8a1.5 1.5 0 0 1 1.5 1.5v8.5a1.5 1.5 0 0 1-1.5 1.5h-8a1 1 0 0 1-1-1v-9.5a1 1 0 0 1 1-1Z',
      'M5.5 2.5v11.5',
      'M8 6h2.8',
      'M8 8.8h2.2',
    ],
  },
  chevronDown: {
    size: 12,
    strokeWidth: 1.7,
    paths: ['M4.2 6.2 8 10l3.8-3.8'],
  },
  check: {
    size: 13,
    strokeWidth: 1.9,
    paths: ['M3.2 8.4 6.4 11.5 12.8 4.8'],
  },
  plus: {
    size: 13,
    strokeWidth: 1.7,
    paths: ['M8 3.2v9.6', 'M3.2 8h9.6'],
  },
  folderOpen: {
    size: 13,
    strokeWidth: 1.55,
    paths: [
      'M2.2 4.5a1.2 1.2 0 0 1 1.2-1.2h3l1.3 1.4h4.9a1.2 1.2 0 0 1 1.2 1.2v5.4a1.2 1.2 0 0 1-1.2 1.2H3.4a1.2 1.2 0 0 1-1.2-1.2V4.5Z',
    ],
  },
  save: {
    size: 15,
    strokeWidth: 1.55,
    paths: [
      'M3 3.4A1.4 1.4 0 0 1 4.4 2h6.2L13 4.4v8.2A1.4 1.4 0 0 1 11.6 14H4.4A1.4 1.4 0 0 1 3 12.6V3.4Z',
      'M5.4 2v3.6h4.6V2',
      'M5.4 14v-4.2h5.2V14',
    ],
  },
  expand: {
    size: 15,
    strokeWidth: 1.6,
    paths: [
      'M9.5 2.8h3.7v3.7',
      'M13.2 2.8 8.8 7.2',
      'M6.5 13.2H2.8V9.5',
      'M2.8 13.2 7.2 8.8',
    ],
  },
  close: {
    size: 18,
    strokeWidth: 1.4,
    paths: ['M2 2.5h12v11H2Z', 'M10 2.5v11', 'M5 6l2 2-2 2'],
  },
  heading: {
    size: 14,
    strokeWidth: 1.75,
    paths: ['M4 3.5v9', 'M12 3.5v9', 'M4 8h8'],
  },
  bold: {
    size: 14,
    strokeWidth: 1.9,
    paths: [
      'M4.8 3.5h4a2.25 2.25 0 0 1 0 4.5h-4V3.5Z',
      'M4.8 8h4.5a2.25 2.25 0 0 1 0 4.5H4.8V8Z',
    ],
  },
  quote: {
    size: 14,
    strokeWidth: 1.65,
    paths: ['M3.4 3.6v8.8', 'M6.8 5.2h6', 'M6.8 8.2h5.2', 'M6.8 11.2h3.8'],
  },
  list: {
    size: 14,
    strokeWidth: 1.65,
    paths: [
      'M6.4 4.5h6.6',
      'M6.4 8h6.6',
      'M6.4 11.5h6.6',
    ],
    circles: [
      { cx: 3.3, cy: 4.5, r: 0.7 },
      { cx: 3.3, cy: 8, r: 0.7 },
      { cx: 3.3, cy: 11.5, r: 0.7 },
    ],
  },
  task: {
    size: 14,
    strokeWidth: 1.6,
    paths: [
      'M3.2 4.7a1.5 1.5 0 0 1 1.5-1.5h6.6a1.5 1.5 0 0 1 1.5 1.5v6.6a1.5 1.5 0 0 1-1.5 1.5H4.7a1.5 1.5 0 0 1-1.5-1.5V4.7Z',
      'M5.7 8.1 7.3 9.7 10.5 6.4',
    ],
  },
  locationPin: {
    size: 13,
    strokeWidth: 1.6,
    paths: [
      'M8 13.8s4.4-3.8 4.4-7.1a4.4 4.4 0 1 0-8.8 0C3.6 10 8 13.8 8 13.8Z',
    ],
    circles: [{ cx: 8, cy: 6.7, r: 1.4 }],
  },
} as const satisfies Record<string, SvgIconSpec>;

type MicroToolId = 'heading' | 'bold' | 'quote' | 'list' | 'task';

export function createCompanionNotesController(
  deps: CompanionNotesDeps,
): CompanionNotesController {
  const doc = deps.doc ?? document;
  const win = deps.win ?? window;
  const storage = deps.storage ?? null;

  let open = false;
  let menuOpen = false;
  let splitRatio = loadCompanionSplitRatio(storage);
  let activeBook: CompanionBookContext | null = null;
  let activeTabId: string | null = null;
  let editor: EditorInstance | null = null;
  let mountGeneration = 0;
  let syncingFromCompanion = false;
  let recoveringMissingTab = false;
  let userInteractedWithEditor = false;
  let destroyed = false;

  const setReaderThemeTone = (tone: CompanionReaderThemeTone): void => {
    deps.pane.dataset.companionTone = tone;
    applyReaderTheme(deps.pane, tone);
    deps.resizer.dataset.companionTone = tone;
    for (const name of ['--lightink-accent', '--lightink-border']) {
      deps.resizer.style.setProperty(name, deps.pane.style.getPropertyValue(name));
    }
  };
  setReaderThemeTone(parseReaderTheme(deps.pane.dataset.companionTone));

  // ── 1. 笔记切换与分屏控制 ─────────────────────────────────────────
  const header = doc.createElement('div');
  header.className = 'lightink-companion-header';

  const switcher = doc.createElement('div');
  switcher.className = 'lightink-companion-switcher';

  const switcherBtn = doc.createElement('button');
  switcherBtn.type = 'button';
  switcherBtn.className = 'lightink-companion-switcher-btn';
  switcherBtn.dataset.companionAction = 'switch-note';
  switcherBtn.setAttribute('aria-haspopup', 'menu');
  switcherBtn.setAttribute('aria-expanded', 'false');

  const switcherIcon = createSvgIcon(doc, ICONS.notebook, 'lightink-companion-switcher-icon');

  const switcherTitle = doc.createElement('span');
  switcherTitle.className = 'lightink-companion-switcher-title';

  const dirtyDot = doc.createElement('span');
  dirtyDot.className = 'lightink-companion-dirty-dot';
  dirtyDot.hidden = true;
  dirtyDot.setAttribute('aria-hidden', 'true');

  const switcherChevron = createSvgIcon(
    doc,
    ICONS.chevronDown,
    'lightink-companion-switcher-chevron',
  );

  switcherBtn.append(switcherIcon, switcherTitle, dirtyDot, switcherChevron);

  const switcherMenu = doc.createElement('div');
  switcherMenu.className = 'lightink-companion-menu';
  switcherMenu.setAttribute('role', 'menu');
  switcherMenu.hidden = true;

  switcher.append(switcherBtn, switcherMenu);

  const actions = doc.createElement('div');
  actions.className = 'lightink-companion-actions';

  const saveBtn = doc.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'lightink-companion-icon-btn lightink-companion-icon-btn--save';
  saveBtn.dataset.companionAction = 'save';
  const saveLabel = doc.createElement('span');
  saveBtn.append(createSvgIcon(doc, ICONS.save), saveLabel);

  const expandBtn = doc.createElement('button');
  expandBtn.type = 'button';
  expandBtn.className = 'lightink-companion-icon-btn lightink-companion-icon-btn--expand';
  expandBtn.dataset.companionAction = 'expand';
  expandBtn.appendChild(createSvgIcon(doc, ICONS.expand));

  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'lightink-companion-icon-btn lightink-companion-icon-btn--close';
  closeBtn.dataset.companionAction = 'close';
  closeBtn.appendChild(createSvgIcon(doc, ICONS.close));

  header.append(switcher, closeBtn);

  // ── 2. 格式、位置与保存 ──────────────────────────────────────────
  const toolbar = doc.createElement('div');
  toolbar.className = 'lightink-companion-toolbar';
  toolbar.setAttribute('role', 'toolbar');

  const toolbarGroup = doc.createElement('div');
  toolbarGroup.className = 'lightink-companion-toolbar-group';

  const makeToolBtn = (tool: MicroToolId, icon: SvgIconSpec): HTMLButtonElement => {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'lightink-companion-tool-btn';
    btn.dataset.companionTool = tool;
    btn.appendChild(createSvgIcon(doc, icon));
    // 防止点击格式工具按钮时先抢走 ProseMirror 选区焦点（确保加粗能作用于已选文字）。
    btn.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });
    return btn;
  };

  const headingBtn = makeToolBtn('heading', ICONS.heading);
  const boldBtn = makeToolBtn('bold', ICONS.bold);
  const quoteBtn = makeToolBtn('quote', ICONS.quote);
  const listBtn = makeToolBtn('list', ICONS.list);
  const taskBtn = makeToolBtn('task', ICONS.task);

  const toolbarDivider = doc.createElement('span');
  toolbarDivider.className = 'lightink-companion-toolbar-divider';
  toolbarDivider.setAttribute('aria-hidden', 'true');

  const locationBtn = doc.createElement('button');
  locationBtn.type = 'button';
  locationBtn.className = 'lightink-companion-location-btn';
  locationBtn.dataset.companionAction = 'insert-location';
  const locationLabelEl = doc.createElement('span');
  locationLabelEl.className = 'lightink-companion-location-label';
  locationBtn.append(
    createSvgIcon(doc, ICONS.locationPin, 'lightink-companion-location-icon'),
    locationLabelEl,
  );
  locationBtn.addEventListener('mousedown', (event) => {
    event.preventDefault();
  });

  toolbarGroup.append(
    headingBtn,
    boldBtn,
    quoteBtn,
    listBtn,
    taskBtn,
    toolbarDivider,
    locationBtn,
  );

  const wordCountEl = doc.createElement('span');
  wordCountEl.className = 'lightink-companion-wordcount';
  toolbar.append(toolbarGroup);
  bindToolbarNavigation(toolbar);
  actions.append(wordCountEl, expandBtn, saveBtn);

  // ── 3. 编辑画布 + 温和空态写作引导 ───────────────────────────────────
  const editorScroll = doc.createElement('div');
  editorScroll.className = 'lightink-companion-editor-scroll';

  const editorCanvas = doc.createElement('div');
  editorCanvas.className = 'lightink-companion-editor-canvas';

  const placeholderEl = doc.createElement('div');
  placeholderEl.className = 'lightink-companion-placeholder';
  placeholderEl.setAttribute('aria-hidden', 'true');

  const editorHost = doc.createElement('div');
  editorHost.className = 'lightink-companion-editor-host';

  editorCanvas.append(placeholderEl, editorHost);
  editorScroll.appendChild(editorCanvas);

  const markEditorInteracted = (): void => {
    userInteractedWithEditor = true;
  };
  editorHost.addEventListener('pointerdown', markEditorInteracted);
  editorHost.addEventListener('keydown', markEditorInteracted);

  const onCanvasBlankClick = (event: MouseEvent): void => {
    if (event.target === editorScroll || event.target === editorCanvas) {
      userInteractedWithEditor = true;
      editor?.focus();
    }
  };
  editorScroll.addEventListener('click', onCanvasBlankClick);

  deps.pane.replaceChildren(header, toolbar, editorScroll, actions);
  deps.resizer.tabIndex = 0;

  const viewportWidth = (): number =>
    Number.isFinite(win.innerWidth) ? win.innerWidth : COMPANION_MIN_WINDOW_WIDTH;

  const currentMarkdown = (): string => {
    if (editor !== null) {
      try {
        return editor.getMarkdown();
      } catch {
        return '';
      }
    }
    const active = deps.listMarkdownTabs().find((t) => t.id === activeTabId);
    return active?.markdown ?? '';
  };

  const formatWordCount = (count: number): string => {
    const l = deps.labels();
    if (l.wordCount !== undefined) {
      return l.wordCount(count);
    }
    return `${count} 字`;
  };

  const syncCanvasMeta = (markdownOverride?: string): void => {
    const md = markdownOverride ?? currentMarkdown();
    const isEmpty = md.trim() === '';
    placeholderEl.hidden = !isEmpty;
    editorCanvas.classList.toggle('is-empty', isEmpty);
    wordCountEl.textContent = formatWordCount(countCompanionWords(md));
  };

  const minRatio = (): number =>
    Math.max(COMPANION_MIN_SPLIT_RATIO, 280 / Math.max(COMPANION_MIN_WINDOW_WIDTH, viewportWidth()));

  const applySplitLayout = (): void => {
    const pct = (splitRatio * 100).toFixed(2);
    deps.pane.style.flex = `0 0 ${pct}%`;
    deps.pane.style.width = `${pct}%`;
    deps.resizer.setAttribute('aria-valuenow', String(Math.round(Math.max(minRatio(), splitRatio) * 100)));
    deps.resizer.setAttribute('aria-valuemin', String(Math.round(minRatio() * 100)));
    deps.resizer.setAttribute('aria-valuemax', String(Math.round(COMPANION_MAX_SPLIT_RATIO * 100)));
  };

  const setMenuOpen = (nextOpen: boolean, restoreFocus = false): void => {
    if (menuOpen === nextOpen) return;
    menuOpen = nextOpen;
    switcherMenu.hidden = !nextOpen;
    switcherBtn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
    switcher.classList.toggle('is-open', nextOpen);
    if (restoreFocus) {
      switcherBtn.focus();
    }
  };

  const updateSaveButtonState = (tab: CompanionNoteTabInfo | null): void => {
    const l = deps.labels();
    const dirty = tab?.dirty === true;
    const saveText = l.save ?? '保存笔记';
    saveBtn.classList.toggle('is-dirty', dirty);
    saveLabel.textContent = !dirty && tab?.filePath ? (l.saved ?? saveText) : saveText;
    saveBtn.title = dirty ? l.unsaved : saveText;
    saveBtn.setAttribute('aria-label', saveText);
  };

  const applyLabels = (): void => {
    const l = deps.labels();
    deps.pane.setAttribute('aria-label', l.title);
    switcherBtn.setAttribute('aria-label', l.selectNote);
    switcherMenu.setAttribute('aria-label', l.selectNote);
    expandBtn.title = l.openFullEditor;
    expandBtn.setAttribute('aria-label', l.openFullEditor);
    closeBtn.title = l.close;
    closeBtn.setAttribute('aria-label', l.close);
    dirtyDot.title = l.unsaved;
    deps.resizer.title = l.resize;
    deps.resizer.setAttribute('aria-label', l.resize);

    toolbar.setAttribute('aria-label', l.toolbar ?? l.title);
    const headingLabel = l.toolHeading ?? '插入标题';
    headingBtn.title = headingLabel;
    headingBtn.setAttribute('aria-label', headingLabel);

    const boldLabel = l.toolBold ?? '加粗';
    boldBtn.title = boldLabel;
    boldBtn.setAttribute('aria-label', boldLabel);

    const quoteLabel = l.toolQuote ?? '插入引用块';
    quoteBtn.title = quoteLabel;
    quoteBtn.setAttribute('aria-label', quoteLabel);

    const listLabel = l.toolList ?? '插入无序列表';
    listBtn.title = listLabel;
    listBtn.setAttribute('aria-label', listLabel);

    const taskLabel = l.toolTask ?? '插入任务清单';
    taskBtn.title = taskLabel;
    taskBtn.setAttribute('aria-label', taskLabel);

    const locText = l.insertLocation ?? '标记位置';
    const locTitle = l.insertLocationTitle ?? locText;
    locationLabelEl.textContent = locText;
    locationBtn.title = locTitle;
    locationBtn.setAttribute('aria-label', locTitle);

    placeholderEl.textContent =
      l.emptyPlaceholder ?? '记录阅读想法，或在左侧划选文字点击「插入引用」…';

    const activeTab = deps.listMarkdownTabs().find((t) => t.id === activeTabId) ?? null;
    updateSaveButtonState(activeTab);
    syncCanvasMeta();
  };

  const createNewNoteForActiveBook = (): void => {
    if (activeBook === null) return;
    const cleanTitle = sanitizeCompanionBookTitle(activeBook.bookTitle);
    const baseTitle = deps.labels().noteTitle(cleanTitle);
    const existingTitles = new Set(deps.listMarkdownTabs().map((t) => t.title));
    let nextTitle = baseTitle;
    let suffix = 2;
    while (existingTitles.has(nextTitle)) {
      nextTitle = `${baseTitle} (${suffix})`;
      suffix += 1;
    }
    void deps.createNoteTab(nextTitle).then((tab) => bindTab(tab));
  };

  const renderSwitcherMenu = (tabs: readonly CompanionNoteTabInfo[]): void => {
    const l = deps.labels();
    const focused = switcherMenu.contains(doc.activeElement)
      ? (doc.activeElement as HTMLElement).dataset
      : null;
    switcherMenu.replaceChildren();

    for (const tab of tabs) {
      const item = doc.createElement('button');
      item.type = 'button';
      item.className = 'lightink-companion-menu-item';
      item.setAttribute('role', 'menuitemradio');
      const isActive = tab.id === activeTabId;
      item.setAttribute('aria-checked', isActive ? 'true' : 'false');
      item.classList.toggle('is-active', isActive);
      item.dataset.companionNoteId = tab.id;

      const checkSlot = doc.createElement('span');
      checkSlot.className = 'lightink-companion-menu-check';
      checkSlot.setAttribute('aria-hidden', 'true');
      if (isActive) {
        checkSlot.appendChild(createSvgIcon(doc, ICONS.check));
      }

      const labelSpan = doc.createElement('span');
      labelSpan.className = 'lightink-companion-menu-label';
      labelSpan.textContent = tab.title;

      item.append(checkSlot, labelSpan);

      if (tab.dirty) {
        const dot = doc.createElement('span');
        dot.className = 'lightink-companion-menu-dirty';
        dot.title = l.unsaved;
        dot.setAttribute('aria-hidden', 'true');
        item.appendChild(dot);
      }

      item.addEventListener('click', () => {
        setMenuOpen(false, true);
        if (tab.id !== activeTabId) {
          void bindTab(tab);
        }
      });
      switcherMenu.appendChild(item);
    }

    if (tabs.length > 0) {
      const divider = doc.createElement('div');
      divider.className = 'lightink-companion-menu-divider';
      divider.setAttribute('role', 'separator');
      switcherMenu.appendChild(divider);
    }

    const newItem = doc.createElement('button');
    newItem.type = 'button';
    newItem.className = 'lightink-companion-menu-item lightink-companion-menu-item--action';
    newItem.setAttribute('role', 'menuitem');
    newItem.dataset.companionMenuAction = 'new-note';
    const newIconSlot = doc.createElement('span');
    newIconSlot.className = 'lightink-companion-menu-check';
    newIconSlot.appendChild(createSvgIcon(doc, ICONS.plus));
    const newLabel = doc.createElement('span');
    newLabel.className = 'lightink-companion-menu-label';
    newLabel.textContent = l.newNote;
    newItem.append(newIconSlot, newLabel);
    newItem.addEventListener('click', () => {
      setMenuOpen(false, true);
      createNewNoteForActiveBook();
    });
    switcherMenu.appendChild(newItem);

    if (deps.pickExistingNote !== undefined) {
      const openItem = doc.createElement('button');
      openItem.type = 'button';
      openItem.className = 'lightink-companion-menu-item lightink-companion-menu-item--action';
      openItem.setAttribute('role', 'menuitem');
      openItem.dataset.companionMenuAction = 'open-existing';
      const openIconSlot = doc.createElement('span');
      openIconSlot.className = 'lightink-companion-menu-check';
      openIconSlot.appendChild(createSvgIcon(doc, ICONS.folderOpen));
      const openLabel = doc.createElement('span');
      openLabel.className = 'lightink-companion-menu-label';
      openLabel.textContent = l.openExistingNote;
      openItem.append(openIconSlot, openLabel);
      openItem.addEventListener('click', () => {
        setMenuOpen(false, true);
        void deps.pickExistingNote?.().then((tab) => {
          if (tab !== null) {
            return bindTab(tab);
          }
          refreshTabs();
          return undefined;
        });
      });
      switcherMenu.appendChild(openItem);
    }
    if (focused !== null) {
      const items = Array.from(switcherMenu.querySelectorAll('button'));
      const target = items.find((item) =>
        item.dataset.companionNoteId === focused.companionNoteId &&
        item.dataset.companionMenuAction === focused.companionMenuAction,
      );
      (target ?? items[0])?.focus();
    }
  };

  const refreshTabs = (): void => {
    const l = deps.labels();
    const tabs = deps.listMarkdownTabs();
    if (menuOpen) renderSwitcherMenu(tabs);

    const currentTab = tabs.find((t) => t.id === activeTabId) ?? null;
    if (currentTab !== null) {
      switcherTitle.textContent = currentTab.title;
      switcherBtn.title = currentTab.title;
      dirtyDot.hidden = !currentTab.dirty;
      updateSaveButtonState(currentTab);
    } else if (open && activeTabId !== null && !recoveringMissingTab) {
      // Bound tab was closed externally: switch cleanly to fallback tab or close companion.
      const fallback = tabs[0] ?? null;
      activeTabId = null;
      dirtyDot.hidden = true;
      updateSaveButtonState(null);
      recoveringMissingTab = true;
      if (fallback !== null) {
        switcherTitle.textContent = fallback.title;
        switcherBtn.title = fallback.title;
        void bindTab(fallback).finally(() => {
          recoveringMissingTab = false;
        });
      } else {
        switcherTitle.textContent = l.title;
        switcherBtn.title = l.title;
        void close().finally(() => {
          recoveringMissingTab = false;
        });
      }
    } else {
      switcherTitle.textContent = l.title;
      switcherBtn.title = l.title;
      dirtyDot.hidden = true;
      updateSaveButtonState(null);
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
    syncCanvasMeta(tab.markdown);

    const instance = await deps.mountEditor(editorHost, {
      initialMarkdown: tab.markdown,
      onContentChanged: () => {
        if (destroyed || gen !== mountGeneration || activeTabId !== tab.id || syncingFromCompanion) {
          return;
        }
        let nextMd = '';
        try {
          nextMd = instance.getMarkdown();
          syncingFromCompanion = true;
          deps.syncTabMarkdown(tab.id, nextMd);
        } finally {
          syncingFromCompanion = false;
        }
        syncCanvasMeta(nextMd);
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
    syncCanvasMeta(instance.getMarkdown());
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
    const cleanTitle = sanitizeCompanionBookTitle(context.bookTitle);
    const defaultTitle = deps.labels().noteTitle(cleanTitle);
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
      setMenuOpen(false);
      deps.pane.style.flex = '';
      deps.pane.style.width = '';
    }
  };

  const close = async (): Promise<void> => {
    if (!open && editor === null) {
      return;
    }
    mountGeneration += 1;
    setMenuOpen(false);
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
    activeBook = {
      bookId: context.bookId,
      bookTitle: sanitizeCompanionBookTitle(context.bookTitle),
    };
    applyLabels();
    setOpenVisible(true);
    const tab = await resolveOrCreateNoteForBook(activeBook);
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
    syncCanvasMeta(editor.getMarkdown());
    refreshTabs();
    editor.focus();
    return true;
  };

  const insertMicroToolSnippet = (tool: MicroToolId): void => {
    if (!open || editor === null || activeTabId === null) {
      return;
    }
    const l = deps.labels();
    userInteractedWithEditor = true;

    if (tool === 'bold') {
      const selectedText = editor.getSelectedText?.() ?? '';
      if (selectedText.trim() !== '') {
        editor.toggleMark('strong');
        flushActiveContentToTab();
        syncCanvasMeta(editor.getMarkdown());
        refreshTabs();
        editor.focus();
        return;
      }
      const boldText = `**${l.boldPlaceholder ?? '重点'}**`;
      if (!editor.insertMarkdown(boldText)) {
        const current = editor.getMarkdown();
        const sep = current.trim() === '' ? '' : '\n\n';
        editor.setMarkdown(`${current.trimEnd()}${sep}${boldText}`);
      }
      flushActiveContentToTab();
      syncCanvasMeta(editor.getMarkdown());
      refreshTabs();
      editor.focus();
      return;
    }

    let snippet: string;
    if (tool === 'heading') {
      snippet = '## ';
    } else if (tool === 'quote') {
      snippet = '> ';
    } else if (tool === 'list') {
      snippet = '- ';
    } else {
      snippet = `- [ ] ${l.taskPlaceholder ?? '待办'}`;
    }

    const current = editor.getMarkdown();
    const sel = editor.getSelection();
    const atDefaultInitialCaret = sel === null || (sel.empty && sel.from <= 1);
    if (current.trim() !== '' && atDefaultInitialCaret) {
      editor.setMarkdown(`${current.trimEnd()}\n\n${snippet}`);
    } else if (!editor.insertMarkdown(snippet)) {
      const sep = current.trim() === '' ? '' : '\n\n';
      editor.setMarkdown(`${current.trimEnd()}${sep}${snippet}`);
    }
    flushActiveContentToTab();
    syncCanvasMeta(editor.getMarkdown());
    refreshTabs();
    editor.focus();
  };

  const reloadActiveTabContent = (markdown: string): boolean => {
    if (!open || editor === null || activeTabId === null) {
      return false;
    }
    if (editor.getMarkdown() === markdown) {
      syncCanvasMeta(markdown);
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
    syncCanvasMeta(markdown);
    refreshTabs();
    return true;
  };

  // ── 顶栏 & 自定义菜单交互 ───────────────────────────────────────────
  switcherBtn.addEventListener('click', (event) => {
    const next = !menuOpen;
    if (next) {
      renderSwitcherMenu(deps.listMarkdownTabs());
    }
    setMenuOpen(next);
    if (next && event.detail === 0) {
      const selected = switcherMenu.querySelector<HTMLButtonElement>('[aria-checked="true"]');
      (selected ?? switcherMenu.querySelector('button'))?.focus();
    }
  });

  switcherBtn.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      if (!menuOpen) renderSwitcherMenu(deps.listMarkdownTabs());
      setMenuOpen(true);
      const items = switcherMenu.querySelectorAll('button');
      items[event.key === 'ArrowDown' ? 0 : items.length - 1]?.focus();
    } else if (event.key === 'Escape' && menuOpen) {
      event.preventDefault();
      event.stopPropagation();
      setMenuOpen(false);
    }
  });

  switcherMenu.addEventListener('keydown', (event) => {
    const items = Array.from(switcherMenu.querySelectorAll<HTMLButtonElement>('button'));
    if (items.length === 0) return;
    const currentIndex = items.indexOf(doc.activeElement as HTMLButtonElement);
    if (event.key === 'Tab') {
      setMenuOpen(false, true);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setMenuOpen(false, true);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      const next = items[(currentIndex + 1 + items.length) % items.length];
      next?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      const prev = items[(currentIndex - 1 + items.length) % items.length];
      prev?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      items[items.length - 1]?.focus();
    }
    if (event.defaultPrevented) event.stopPropagation();
  });

  const onDocumentPointerDown = (event: PointerEvent): void => {
    if (!menuOpen) return;
    const target = event.target as Node | null;
    if (target !== null && switcher.contains(target)) {
      return;
    }
    setMenuOpen(false);
  };
  doc.addEventListener('pointerdown', onDocumentPointerDown);

  saveBtn.addEventListener('click', () => {
    const targetId = activeTabId;
    if (targetId === null) return;
    flushActiveContentToTab();
    if (deps.onSaveTab !== undefined) {
      void Promise.resolve(deps.onSaveTab(targetId)).finally(() => {
        refreshTabs();
      });
    }
  });

  expandBtn.addEventListener('click', () => {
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

  // ── 微工具栏交互 ────────────────────────────────────────────────────
  headingBtn.addEventListener('click', () => insertMicroToolSnippet('heading'));
  boldBtn.addEventListener('click', () => insertMicroToolSnippet('bold'));
  quoteBtn.addEventListener('click', () => insertMicroToolSnippet('quote'));
  listBtn.addEventListener('click', () => insertMicroToolSnippet('list'));
  taskBtn.addEventListener('click', () => insertMicroToolSnippet('task'));

  locationBtn.addEventListener('click', () => {
    if (!open || editor === null || activeTabId === null || deps.onInsertCurrentLocation === undefined) {
      return;
    }
    void Promise.resolve(deps.onInsertCurrentLocation()).then((snippet) => {
      if (destroyed || !open || snippet === null || snippet.trim() === '') {
        return;
      }
      insertQuote(snippet);
    });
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

  const resetSplitRatio = (): void => {
    if (!open) return;
    setSplitRatio(COMPANION_DEFAULT_SPLIT_RATIO);
    deps.onViewportRefresh?.();
  };

  const onResizerKeyDown = (event: KeyboardEvent): void => {
    if (!open || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    let next: number;
    switch (event.key) {
      case 'ArrowLeft': next = Math.max(splitRatio, minRatio()) + 0.02; break;
      case 'ArrowRight': next = splitRatio - 0.02; break;
      case 'Home': next = COMPANION_MIN_SPLIT_RATIO; break;
      case 'End': next = COMPANION_MAX_SPLIT_RATIO; break;
      case 'Enter': next = COMPANION_DEFAULT_SPLIT_RATIO; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    setSplitRatio(next);
    deps.onViewportRefresh?.();
  };

  deps.resizer.addEventListener('pointerdown', onResizerPointerDown);
  win.addEventListener('pointermove', onResizerPointerMove as EventListener);
  win.addEventListener('pointerup', finishDrag as EventListener);
  win.addEventListener('pointercancel', finishDrag as EventListener);
  deps.resizer.addEventListener('keydown', onResizerKeyDown);
  deps.resizer.addEventListener('dblclick', resetSplitRatio);

  // ── 窄窗自动收起（保留未保存草稿在 TabManager） ─────────────────
  const handleWindowResize = (): void => {
    if (destroyed || !open) return;
    if (viewportWidth() < COMPANION_MIN_WINDOW_WIDTH) {
      void close().then(() => {
        deps.notify(deps.labels().autoCollapsed, 'info');
      });
    } else {
      applySplitLayout();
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
    setReaderThemeTone,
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
      doc.removeEventListener('pointerdown', onDocumentPointerDown);
      editorScroll.removeEventListener('click', onCanvasBlankClick);
      editorHost.removeEventListener('pointerdown', markEditorInteracted);
      editorHost.removeEventListener('keydown', markEditorInteracted);
      win.removeEventListener('resize', handleWindowResize as EventListener);
      win.removeEventListener('pointermove', onResizerPointerMove as EventListener);
      win.removeEventListener('pointerup', finishDrag as EventListener);
      win.removeEventListener('pointercancel', finishDrag as EventListener);
      deps.resizer.removeEventListener('pointerdown', onResizerPointerDown);
      deps.resizer.removeEventListener('keydown', onResizerKeyDown);
      deps.resizer.removeEventListener('dblclick', resetSplitRatio);
      await close();
    },
  };
}
