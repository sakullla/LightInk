/**
 * `reader-chrome` — 读书页常驻控件（R1 / R4 / R5）。
 *
 * 文字书与 PDF 打开时顶栏、底栏已经展开。窄窗和分屏时，返回、目录和排版
 * 常驻顶栏，其他操作收进同一组按钮组成的菜单。触屏命中高度 48px。
 * 书签是一等开关：对当前位置添加/取消书签，按钮按当前位置是否已书签呈现
 * 两态（aria-pressed + is-bookmarked）；进度轨在 TOC 刻度之外再画书签刻度
 *（可点击跳转）。搜索打开同一套标注侧栏（列表 + 书内搜索），不再另放
 *「本书标注」。底栏是单行：章节名 | 进度轨道 | 位置/百分比。
 *
 * Escape 一次只退一步且永不调用 `returnToShelf`：选区工具条 → 标注侧栏 →
 * 其它浮层。没有这些层时返回 false，留给窗口级 leftover（合书 / 结束编辑）。
 * 24px 边缘带仍可调用 reveal，但看见顶栏不再依赖它。漫画继续用漫画条，
 * 小说 chrome 由宿主 CSS 藏起。
 */

import {
  applyConcealScene,
  CONCEAL_SCENE_CHOICES,
  concealSceneOf,
  type ConcealPrefs,
  type ConcealSceneChoice,
} from '../conceal/conceal-prefs.js';
import {
  concealCustomEffect,
  concealSceneResult,
  type ConcealEffectLabels,
  type ConcealSceneResultLabels,
} from '../conceal/conceal-status.js';
import { formatReaderPercent } from './reader-progress-ui.js';
import { hasActiveModalOverlay, isModalTarget } from '../ui/shortcuts.js';
import { createIcon } from '../ui/icons.js';

let moreToolsSeq = 0;

const READER_OWNED_OVERLAY_CLASSES = [
  'lightink-reader-chrome-panel',
  'lightink-reader-chrome-popover',
  'lightink-reader-sidebar',
  'lightink-reader-lookup-panel',
  'lightink-reader-assistant-panel',
  'lightink-reader-comic-jump',
] as const;

/**
 * Whether a keyboard event target belongs to an application-level modal
 * (`.lightink-modal-overlay` such as Command Palette / confirm dialog, or a
 * non-reader `aria-modal="true"` dialog) rather than a reader-owned overlay
 * whose Escape dismissal is handled by the reader itself.
 */
export function isApplicationModalTarget(target: unknown): boolean {
  if (!isModalTarget(target)) {
    return false;
  }
  let current = target as {
    hidden?: boolean;
    getAttribute?: (name: string) => string | null;
    classList?: { contains?: (name: string) => boolean };
    parentElement?: unknown;
    parentNode?: unknown;
  } | null;
  const visited = new Set<unknown>();
  while (current !== null && typeof current === 'object' && !visited.has(current)) {
    visited.add(current);
    if (
      current.classList?.contains?.('lightink-modal-overlay') === true &&
      current.hidden !== true
    ) {
      return true;
    }
    const isReaderOwned = READER_OWNED_OVERLAY_CLASSES.some(
      (name) => current?.classList?.contains?.(name) === true,
    );
    if (current.getAttribute?.('aria-modal') === 'true' && !isReaderOwned) {
      return true;
    }
    current = (current.parentElement ?? current.parentNode ?? null) as typeof current;
  }
  return false;
}

export type ReaderChromeLocale = 'en' | 'zh-CN';

export type ReaderChromeAction =
  | 'backToShelf'
  | 'toc'
  | 'typography'
  | 'bookmark'
  | 'search'
  | 'assistant'
  | 'immersive';

export interface ReaderChromeLabels {
  readonly backToShelf: string;
  readonly toc: string;
  readonly typography: string;
  readonly bookmark: string;
  readonly search: string;
  /** AI 助手面板入口（R3/R5）。 */
  readonly assistant: string;
  /** R9 桌面分屏伴读笔记入口。 */
  readonly companion: string;
  /** R2 统一设置中心入口。 */
  readonly settings: string;
  /** R8 沉浸式阅读显式切换入口。 */
  readonly immersive: string;
  /** Markdown immersive chrome: enter in-place edit (not desktop workspace). */
  readonly edit: string;
  /** Markdown immersive chrome: save via saveActiveTab and return to read-only. */
  readonly done: string;
  readonly toolbar: string;
  readonly progress: string;
  readonly footer: string;
  /** 书签刻度按钮的 aria-label（进度轨上的可点击书签刻度）。 */
  readonly bookmarkTick: string;
  readonly prevChapter: string;
  readonly nextChapter: string;
}

export interface ReaderChromeProgress {
  readonly chapterTitle: string;
  /** Book-level title shown in the top bar; empty keeps the bar title-free. */
  readonly bookTitle?: string;
  readonly location: string;
  readonly progress: number;
  readonly ticks?: readonly number[];
  /** 书签刻度（0..1 全书比例）：区别于章节刻度的样式，点击跳对应书签。 */
  readonly bookmarkTicks?: readonly number[];
  /** 与 bookmarkTicks 同序的可读位置提示（用于 title / aria-label / 悬停聚焦气泡）。 */
  readonly bookmarkTickLabels?: readonly string[];
  /** 上一章/下一章直达按钮可用态（首/末边界 false 时禁用）。 */
  readonly canPrevChapter?: boolean;
  readonly canNextChapter?: boolean;
  /** 可选覆盖上一章/下一章文案（如 PDF 无目录时切为「上一页/下一页」）。 */
  readonly prevChapterLabel?: string;
  readonly nextChapterLabel?: string;
  /** R8 阅读时长紧凑展示（如「今日 12 分钟」），空串隐藏。 */
  readonly readingDuration?: string;
  /** R8 阅读时长完整悬浮说明（如「今日 12 分钟 · 累计 1 小时 20 分」）。 */
  readonly readingDurationTitle?: string;
}

export const READER_CHROME_ACTIONS: readonly ReaderChromeAction[] = [
  'backToShelf',
  'toc',
  'typography',
  'bookmark',
  'search',
  'assistant',
  'immersive',
];

/**
 * 历史空闲收起窗口（3.5s）。顶栏与底栏改为常驻后不再用它隐藏控件；
 * 常量保留，便于测试锁定「经过这段时间仍然展开」。
 */
export const READER_CHROME_HIDE_DELAY_MS = 3500;
/**
 * 顶/底悬停唤出带：24px。必须完整覆盖 y≤24（含 22）——capture-ui.mjs 的
 * revealReaderChrome 舞蹈终点是 y=22，这是 §5.6 验证过的兼容约束。
 */
export const READER_CHROME_EDGE_PX = 24;
/** Touch-primary hit target for top-bar actions (R5 / R1). */
export const READER_CHROME_TOUCH_HIT_PX = 48;
/** Minimum gap between adjacent touch-primary chrome actions (R5). */
export const READER_CHROME_TOUCH_GAP_PX = 8;

export const READER_CHROME_LABELS: Record<ReaderChromeLocale, ReaderChromeLabels> = {
  en: {
    backToShelf: 'Back to Shelf',
    toc: 'Contents',
    typography: 'Typography',
    bookmark: 'Bookmark',
    search: 'Search',
    assistant: 'Assistant',
    companion: 'Companion Notes',
    settings: 'Settings',
    immersive: 'Immersive',
    edit: 'Edit',
    done: 'Done',
    toolbar: 'Reading controls',
    progress: 'Reading progress',
    footer: 'Reading progress',
    bookmarkTick: 'Jump to bookmark',
    prevChapter: 'Previous chapter',
    nextChapter: 'Next chapter',
  },
  'zh-CN': {
    backToShelf: '返回书架',
    toc: '目录',
    typography: '排版',
    bookmark: '书签',
    search: '搜索',
    assistant: '助手',
    companion: '伴读笔记',
    settings: '设置',
    immersive: '沉浸',
    edit: '编辑',
    done: '完成',
    toolbar: '阅读控件',
    progress: '阅读进度',
    footer: '阅读进度',
    bookmarkTick: '跳到书签',
    prevChapter: '上一章',
    nextChapter: '下一章',
  },
};

export interface ReaderChromeBounds {
  readonly top: number;
  readonly height: number;
}

/**
 * R7 鼠标移出隐藏 × reader-chrome 的接管通道（单写者保留在 syncDom）：
 *   - 'auto'   默认：原 reveal/idle 自动隐藏机制全权；
 *   - 'held'   强制显示该带，且抑制 idle 自动隐藏（R7 开 + 指针在带内）；
 *   - 'hidden' 强制隐藏该带（R7 开 + 指针已离开）。
 * conceal-controller 调用；所有 bar/footer/whisper 的 DOM 写入仍收敛在
 * syncDom 单点，不引入第二套状态机。
 */
export type ReaderChromeConcealZone = 'auto' | 'held' | 'hidden';

export interface ReaderChromeDeps {
  host?: HTMLElement;
  locale?: ReaderChromeLocale;
  labels?: Partial<ReaderChromeLabels>;
  hideDelayMs?: number;
  edgePx?: number;
  schedule?: (fn: () => void, ms: number) => number;
  cancel?: (id: number) => void;
  returnToShelf: () => void;
  openOutline?: () => void;
  openTypography?: () => void;
  /** 顶栏搜索一等入口：桌面走标注侧栏搜索，触屏走独立底栏搜索层。 */
  openSearch?: () => void;
  /** AI 助手面板入口（R5）：打开阅读器助手面板。 */
  openAssistant?: () => void;
  /** 书签一等开关：对当前阅读位置添加/取消书签（宿主裁决两态）。 */
  toggleBookmark?: () => void;
  /** 当前位置是否已书签（按钮 aria-pressed 与视觉态同步源）。 */
  isBookmarked?: () => boolean;
  /** 点击进度轨书签刻度（fraction 与 setProgress 的 bookmarkTicks 同源）。 */
  onBookmarkTick?: (fraction: number) => void;
  toggleSidebar?: () => void;
  isOverlayOpen?: () => boolean;
  dismissOverlay?: () => boolean;
  isSidebarVisible?: () => boolean;
  isSelectionToolbarVisible?: () => boolean;
  hideSelectionToolbar?: () => void;
  /** When true, an already-revealed bar does not auto-hide (e.g. scroll at top). */
  stayRevealed?: () => boolean;
  /**
   * Comic session: hide the novel bar as well as the flow footer/whisper.
   * Page/slider live on the comic overlay. isRevealed() is false for the
   * whole session so the titlebar follows comic chrome only.
   */
  suppressProgressDock?: () => boolean;
  /**
   * Touch-primary platform (data-android / data-touch-primary). Disables the
   * idle auto-hide timer and edge-hover reveal; dismissal happens only via
   * center tap, Escape, or closing an overlay. Primary actions use a 48×48
   * hit target with 8px gaps. Desktop passes false/omits.
   */
  touchMode?: boolean;
  /** Drag the footer scrubber to a 0..1 book position. */
  onSeekProgress?: (progress: number) => void;
  /** Resolve real-time hover/drag preview label for a 0..1 progress fraction. */
  describeProgress?: (
    progress: number,
  ) => { readonly title: string; readonly percent: string } | null;
  /** Direct previous/next chapter (or PDF page/section) navigation in footer. */
  onPrevChapter?: () => void;
  onNextChapter?: () => void;
  /** R6：PDF 底栏页码点击直达输入（返回当前页与总页数；null 表示不可跳页）。 */
  pageJumpRange?: () => { readonly current: number; readonly total: number } | null;
  onJumpToPage?: (page: number) => void;
  /** R8/R9：桌面分屏伴读开启时，中央单击不误触收起顶底栏。 */
  isCompanionOpen?: () => boolean;
  /** R9：桌面端顶栏伴读笔记开关（缺省时不渲染按钮）。 */
  onToggleCompanion?: () => void;
  /** R2：顶栏统一设置中心入口（缺省时不渲染按钮）。 */
  onOpenSettings?: () => void;
  /**
   * AI 助手入口：密钥未配置时为假，按钮自摘除。
   * 省略时保持显示，便于 chrome 单测。
   */
  assistantAvailable?: () => boolean;
  /** R3：AI 助手是否已完成配置；false 时按钮保留温和可见态（.is-unconfigured）。 */
  assistantConfigured?: () => boolean;
  /**
   * Markdown immersive chrome only. When set, a top-bar 编辑/完成 control
   * is added; EPUB/PDF/comic chrome omit these deps and stay unchanged.
   */
  onMarkdownEdit?: () => void;
  onMarkdownFinish?: () => void | Promise<void>;
  markdownEditing?: () => boolean;
  /**
   * 有效显隐变化通知（合成 conceal 接管后的 barShown，变化才回调）。
   * Android 阅读态用它成对显隐系统栏；桌面宿主可忽略。
   */
  onRevealChange?: (shown: boolean) => void;
  onDestroy?: () => void;
}

/** 置顶、迷你窗口、透明、穿透被拒绝时贴在对应开关旁。与书架同一组键。 */
export const READER_CONCEAL_REFUSAL_KEYS = [
  'transparentMode',
  'alwaysOnTop',
  'miniWindow',
  'clickThrough',
] as const;

export type ReaderConcealRefusalKey = (typeof READER_CONCEAL_REFUSAL_KEYS)[number];

function isReaderConcealRefusalKey(key: ReaderConcealToggleKey): key is ReaderConcealRefusalKey {
  return (READER_CONCEAL_REFUSAL_KEYS as readonly string[]).includes(key);
}

export const READER_CONCEAL_TOGGLE_KEYS = [
  'transparentMode',
  'hideTop',
  'hideBody',
  'hideBottom',
  'alwaysOnTop',
  'miniWindow',
  'clickThrough',
] as const;

export type ReaderConcealToggleKey = (typeof READER_CONCEAL_TOGGLE_KEYS)[number];

export interface ReaderConcealBarLabels extends ConcealSceneResultLabels, ConcealEffectLabels {
  readonly toggle: string;
  readonly toggleLabel: string;
  readonly sceneNormal: string;
  readonly sceneHideOnLeave: string;
  readonly sceneFloating: string;
  readonly sceneCustom: string;
  readonly contentOpacity: string;
  readonly opacityScale: string;
  readonly transparentMode: string;
  readonly hideTop: string;
  readonly hideBody: string;
  readonly hideBottom: string;
  readonly alwaysOnTop: string;
  readonly miniWindow: string;
  readonly clickThrough: string;
  readonly needsTransparent: string;
  readonly clickThroughHint: string;
  /** 含 `{combo}`。 */
  readonly bossKeyActive: string;
}

export interface ReaderConcealBarDeps {
  labels: () => ReaderConcealBarLabels;
  getPrefs: () => ConcealPrefs;
  /** 已按场景表改写的整份偏好，与书架 `update(applyConcealScene(...))` 相同。 */
  applyPrefs: (next: ConcealPrefs) => void;
  previewOpacity: (value: number) => void;
  commitOpacity: (value: number) => void;
  /**
   * 订阅会话内的窗口开关拒绝。空原因表示该键已清除。
   * 订阅时可以重放尚未清除的原因。
   */
  subscribeRefusals?: (
    listener: (key: ReaderConcealRefusalKey, reason: string) => void,
  ) => () => void;
  clearRefusal?: (key: ReaderConcealRefusalKey) => void;
  /** 展开或收起改变了顶栏高度，宿主应重测穿透顶带。 */
  onLayout?: () => void;
}

/**
 * 调节条只挂桌面阅读器。编辑器、Android、书架封面墙不挂。
 * `concealEnabled` 在 Android 和浏览器预览上为假。
 */
export function shouldAttachReaderConcealBar(facts: {
  readonly concealEnabled: boolean;
  readonly android: boolean;
  readonly surface: 'shelf' | 'reader' | 'editor';
}): boolean {
  return facts.concealEnabled && !facts.android && facts.surface === 'reader';
}

/** 调节条滑杆只接受 0–100 的整数。越界、空白、非整数返回 null。 */
export function parseReaderConcealOpacity(raw: string): number | null {
  const text = raw.trim();
  if (!/^\d+$/.test(text)) {
    return null;
  }
  const value = Number(text);
  if (!Number.isInteger(value) || value < 0 || value > 100) {
    return null;
  }
  return value;
}

let readerConcealSeq = 0;

export interface ReaderChrome {
  readonly element: HTMLElement;
  readonly bar: HTMLElement;
  readonly footer: HTMLElement;
  readonly whisper: HTMLElement;
  isRevealed(): boolean;
  reveal(): void;
  dismiss(): void;
  toggle(): void;
  /** 同步书签按钮两态（aria-pressed + is-bookmarked 视觉态）。 */
  setBookmarked(bookmarked: boolean): void;
  /**
   * T5 (R20)：在搜索按钮上挂标注数量徽标。n > 0 渲染计数圆角；n > 99 截断
   * 为 99+；同步把搜索按钮的 aria-label 改成「搜索 · N 条标注 / Search ·
   * N annotations」。n = 0 还原基线 aria-label 并移除徽标。宿主在
   * annotation 列表变化时调用（reader-view / annotation-surface 集成阶段
   * 接管接线；chrome 自身不感知 ctx.annotations）。
   */
  setAnnotationBadge(count: number): void;
  setProgress(snapshot: ReaderChromeProgress): void;
  pinDocks(pane: { getBoundingClientRect(): DOMRect } | null, paginated: boolean): void;
  /** Re-apply stay-revealed (scroll at top) vs idle auto-hide. */
  syncStayRevealed(): void;
  /** 重新根据 assistant 可用性挂摘按钮（配置变更后由宿主调用）。 */
  refreshAvailability(): void;
  /** Re-read `markdownEditing()` and swap 编辑/完成 label. */
  syncMarkdownEdit(): void;
  /**
   * R7：顶带/底带显隐接管（'auto' 还原原机制）。见 ReaderChromeConcealZone。
   */
  setConcealZones(top: ReaderChromeConcealZone, bottom: ReaderChromeConcealZone): void;
  /** 桌面阅读器顶栏的摸鱼调节条。不调用则不渲染。 */
  attachConcealBar(deps: ReaderConcealBarDeps): void;
  /**
   * R15 总开关关闭：卸载调节条（移除按钮与面板、还原顶/底带接管、
   * 退订拒绝回调）；bar 内原有子节点放回 attach 前的直接位置。
   * 未挂载时无操作。
   */
  detachConcealBar(): void;
  /** 重读调节条文案和当前偏好。未挂载时无操作。 */
  syncConcealBar(): void;
  /**
   * One-step back. Never calls `returnToShelf`. True when a layer closed;
   * false when nothing is open (window leftover Escape may 合书).
   */
  handleEscape(): boolean;
  handleSurfaceClick(event: MouseEvent | PointerEvent): void;
  handlePointerMove(event: { clientY: number }, bounds?: ReaderChromeBounds): void;
  handlePointerLeave(): void;
  attach(host: HTMLElement): void;
  detach(): void;
  destroy(): void;
}

export function readerChromeLabels(
  locale: ReaderChromeLocale = 'zh-CN',
  overrides?: Partial<ReaderChromeLabels>,
): ReaderChromeLabels {
  return { ...READER_CHROME_LABELS[locale], ...overrides };
}

/** Pointer is in the top or bottom edge band used to reveal controls. */
export function isReaderChromeEdge(
  clientY: number,
  bounds: ReaderChromeBounds,
  edgePx: number = READER_CHROME_EDGE_PX,
): boolean {
  if (!Number.isFinite(clientY) || !Number.isFinite(bounds.height) || bounds.height <= 0) {
    return false;
  }
  const y = clientY - bounds.top;
  const band = Math.max(0, edgePx);
  return y <= band || y >= bounds.height - band;
}

/**
 * Visible slice of the reading host. Scroll mode grows the host taller than
 * the window; edge-reveal must use the on-screen top/bottom, not the
 * document top that has already scrolled away.
 */
export function visibleReaderChromeBounds(host: HTMLElement | null): ReaderChromeBounds {
  if (host === null || typeof host.getBoundingClientRect !== 'function') {
    return { top: 0, height: 0 };
  }
  const rect = host.getBoundingClientRect();
  const viewportBottom =
    typeof window !== 'undefined' && Number.isFinite(window.innerHeight)
      ? window.innerHeight
      : rect.bottom;
  const top = Math.max(0, rect.top);
  const bottom = Math.min(viewportBottom, rect.bottom);
  return { top, height: Math.max(0, bottom - top) };
}

function isElementHost(value: HTMLElement | ReaderChromeDeps): value is HTMLElement {
  return typeof (value as HTMLElement).appendChild === 'function';
}

function defaultSchedule(fn: () => void, ms: number): number {
  return setTimeout(fn, ms) as unknown as number;
}

function defaultCancel(id: number): void {
  if (typeof clearTimeout !== 'undefined') {
    clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
  }
}

function isTitlebarHovered(): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  const titlebar = document.getElementById('lightink-window-titlebar');
  if (titlebar === null || typeof titlebar.matches !== 'function') {
    return false;
  }
  try {
    return titlebar.matches(':hover');
  } catch {
    return false;
  }
}

function applyOverlayLayout(element: HTMLElement): void {
  // Sticky to the visible scrollport so the bar stays on screen in scroll
  // mode. Height 0 keeps it out of flow (reveal cannot shift the page).
  element.style.position = 'sticky';
  element.style.left = '0';
  element.style.right = '0';
  element.style.top = '0';
  element.style.bottom = 'auto';
  element.style.width = '100%';
  element.style.height = '0';
  element.style.margin = '0';
  element.style.padding = '0';
  element.style.border = '0';
  element.style.pointerEvents = 'none';
  element.style.zIndex = '12';
  element.style.boxSizing = 'border-box';
}

function applyBarLayout(bar: HTMLElement): void {
  bar.style.position = 'absolute';
  bar.style.top = '0';
  bar.style.left = '0';
  bar.style.right = '0';
  bar.style.pointerEvents = 'auto';
  bar.style.boxSizing = 'border-box';
}

function applyButtonLayout(button: HTMLButtonElement, touchHit = false): void {
  button.style.pointerEvents = 'auto';
  button.style.whiteSpace = 'nowrap';
  button.style.flex = '0 0 auto';
  if (!touchHit) {
    return;
  }
  const size = `${READER_CHROME_TOUCH_HIT_PX}px`;
  button.style.boxSizing = 'border-box';
  button.style.minWidth = size;
  button.style.minHeight = size;
  button.dataset.readerChromeHit = String(READER_CHROME_TOUCH_HIT_PX);
}

function isComicReaderSurface(target: EventTarget | null): boolean {
  if (!(target instanceof Element) || typeof target.closest !== 'function') {
    return false;
  }
  return target.closest('[data-comic-reader="true"]') !== null;
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (target === null || typeof (target as Node).nodeType !== 'number') {
    return false;
  }
  const node = target as Node;
  const element = node.nodeType === 1 ? (node as Element) : node.parentElement;
  if (element === null || typeof element.closest !== 'function') {
    return false;
  }
  return element.closest('a, button, input, textarea, select, [contenteditable="true"]') !== null;
}

function hasNonCollapsedSelection(): boolean {
  if (typeof window === 'undefined' || typeof window.getSelection !== 'function') {
    return false;
  }
  const selection = window.getSelection();
  return selection !== null && selection.toString().trim() !== '';
}

function resolveBounds(host: HTMLElement | null, fallback?: ReaderChromeBounds): ReaderChromeBounds {
  if (fallback !== undefined) {
    return fallback;
  }
  return visibleReaderChromeBounds(host);
}

export function createReaderChrome(
  hostOrDeps: HTMLElement | ReaderChromeDeps,
  maybeDeps?: ReaderChromeDeps,
): ReaderChrome {
  const initialHost = isElementHost(hostOrDeps) ? hostOrDeps : hostOrDeps.host;
  const deps: ReaderChromeDeps = isElementHost(hostOrDeps)
    ? (maybeDeps ?? { returnToShelf: () => undefined })
    : hostOrDeps;

  const labels = readerChromeLabels(deps.locale ?? 'zh-CN', deps.labels);
  const hideDelayMs = deps.hideDelayMs ?? READER_CHROME_HIDE_DELAY_MS;
  const edgePx = deps.edgePx ?? READER_CHROME_EDGE_PX;
  const touchMode = deps.touchMode === true;
  const schedule = deps.schedule ?? defaultSchedule;
  const cancel = deps.cancel ?? defaultCancel;

  const element = document.createElement('div');
  element.className = 'lightink-reader-chrome';
  element.setAttribute('data-reader-chrome', 'overlay');
  applyOverlayLayout(element);

  const bar = document.createElement('div');
  bar.className = 'lightink-reader-chrome-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', labels.toolbar);
  bar.setAttribute('data-tauri-drag-region', '');
  applyBarLayout(bar);

  const markdownEditEnabled = typeof deps.onMarkdownEdit === 'function';

  // T5 (R20)：顶栏六个常驻按钮内嵌 24x24 inline SVG；触屏分支 CSS 隐藏
  // label span，只剩图标居中保留 48×48 thumb hit area。aria-label 仍走
  // 原 label 文本（屏幕阅读器宣告「目录 / 排版 / 搜索」完整词）。
  type ActionIconShape =
    | { readonly kind: 'path'; readonly d: string }
    | { readonly kind: 'circle'; readonly cx: number; readonly cy: number; readonly r: number };

  const ACTION_ICON_SHAPES: Partial<Record<string, readonly ActionIconShape[]>> = {
    backToShelf: [
      { kind: 'path', d: 'M19 12H5' },
      { kind: 'path', d: 'M11.5 5.5 5 12l6.5 6.5' },
    ],
    toc: [
      { kind: 'path', d: 'M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11' },
    ],
    markdownEdit: [
      { kind: 'path', d: 'M15 5l4 4M4 16l-1 5 5-1L21 7l-4-4Z' },
    ],
    typography: [
      { kind: 'path', d: 'M4 6.5h11' },
      { kind: 'path', d: 'M9.5 6.5V19' },
      { kind: 'path', d: 'M14.5 11.5h6' },
      { kind: 'path', d: 'M17.5 11.5V19' },
    ],
    bookmark: [
      { kind: 'path', d: 'M6.5 4.5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1V20l-5.5-3.8L6.5 20V4.5Z' },
    ],
    search: [
      { kind: 'circle', cx: 11, cy: 11, r: 6.5 },
      { kind: 'path', d: 'M16 16 20.5 20.5' },
    ],
    assistant: [
      { kind: 'path', d: 'm12 3.5 2.1 6.4L20.5 12l-6.4 2.1L12 20.5l-2.1-6.4L3.5 12l6.4-2.1Z' },
    ],
    companion: [
      { kind: 'path', d: 'M4.5 5.5A1.5 1.5 0 0 1 6 4h12a1.5 1.5 0 0 1 1.5 1.5v13A1.5 1.5 0 0 1 18 20H6a1.5 1.5 0 0 1-1.5-1.5v-13Z' },
      { kind: 'path', d: 'M13.5 4v16' },
    ],
    settings: [
      { kind: 'circle', cx: 12, cy: 12, r: 3 },
      {
        kind: 'path',
        d: 'M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
      },
    ],
    immersive: [
      { kind: 'path', d: 'M4.5 9V5.5H8M19.5 9V5.5H16M4.5 15v3.5H8M19.5 15v3.5H16' },
    ],
  };

  const SVG_NS = 'http://www.w3.org/2000/svg';

  const makeActionIcon = (action: string): SVGElement | null => {
    const shapes = ACTION_ICON_SHAPES[action];
    if (shapes === undefined) {
      return null;
    }
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.classList.add('lightink-reader-chrome-action-icon');
    for (const shape of shapes) {
      if (shape.kind === 'circle') {
        const circle = document.createElementNS(SVG_NS, 'circle');
        circle.setAttribute('cx', String(shape.cx));
        circle.setAttribute('cy', String(shape.cy));
        circle.setAttribute('r', String(shape.r));
        svg.appendChild(circle);
      } else {
        const path = document.createElementNS(SVG_NS, 'path');
        path.setAttribute('d', shape.d);
        svg.appendChild(path);
      }
    }
    return svg;
  };

  const makeButton = (action: string, label: string): HTMLButtonElement => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `lightink-reader-chrome-action lightink-reader-chrome-action--${action}`;
    button.dataset.readerChromeAction = action;
    const icon = makeActionIcon(action);
    if (icon !== null) {
      button.appendChild(icon);
    }
    const labelSpan = document.createElement('span');
    labelSpan.className = 'lightink-reader-chrome-action-label';
    labelSpan.textContent = label;
    button.appendChild(labelSpan);
    button.setAttribute('aria-label', label);
    button.title = label;
    if (action === 'toc' || action === 'typography' || action === 'assistant') {
      button.setAttribute('aria-haspopup', 'dialog');
      button.setAttribute('aria-expanded', 'false');
    }
    if (action === 'bookmark' || action === 'immersive' || action === 'companion') {
      // 开关按钮：aria-pressed 承载两态（is-bookmarked / is-active 类只是视觉态）。
      button.setAttribute('aria-pressed', 'false');
    }
    applyButtonLayout(button, touchMode);
    return button;
  };

  const backButton = makeButton('backToShelf', labels.backToShelf);
  const editButton = markdownEditEnabled ? makeButton('markdownEdit', labels.edit) : null;
  const tocButton = makeButton('toc', labels.toc);
  const typographyButton = makeButton('typography', labels.typography);
  const bookmarkButton = makeButton('bookmark', labels.bookmark);
  const searchButton = makeButton('search', labels.search);
  const assistantButton = makeButton('assistant', labels.assistant);
  const companionButton =
    typeof deps.onToggleCompanion === 'function' ? makeButton('companion', labels.companion) : null;
  const settingsButton =
    typeof deps.onOpenSettings === 'function' ? makeButton('settings', labels.settings) : null;
  const immersiveButton = makeButton('immersive', labels.immersive);
  const drag = document.createElement('div');
  drag.className = 'lightink-reader-chrome-drag';
  drag.setAttribute('data-tauri-drag-region', '');
  drag.setAttribute('aria-hidden', 'true');
  // 书名胶囊：夹在返回与工具之间，桌面可见当前在读哪本书。
  // 空字符串时不占布局；setProgress 时随 bookTitle 填充。
  const barTitle = document.createElement('span');
  barTitle.className = 'lightink-reader-chrome-title';
  barTitle.setAttribute('aria-hidden', 'true');
  const tools = document.createElement('div');
  tools.className = 'lightink-reader-chrome-tools';
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'lightink-reader-chrome-more';
  more.title = deps.locale === 'en' ? 'More reading tools' : '更多阅读工具';
  more.setAttribute('aria-label', more.title);
  more.setAttribute('aria-expanded', 'false');
  more.append(createIcon(document, 'more'));
  applyButtonLayout(more, touchMode);
  const extraTools = document.createElement('div');
  extraTools.className = 'lightink-reader-chrome-extra';
  extraTools.id = 'lightink-reader-tools-' + ++moreToolsSeq;
  extraTools.setAttribute('role', 'group');
  extraTools.setAttribute('aria-label', more.title);
  more.setAttribute('aria-controls', extraTools.id);
  extraTools.append(
    bookmarkButton,
    searchButton,
    assistantButton,
    ...(companionButton !== null ? [companionButton] : []),
    ...(settingsButton !== null ? [settingsButton] : []),
    immersiveButton,
  );
  tools.append(tocButton, typographyButton, more, extraTools);
  // One set of controls, including live bookmark, notes and companion state, at every width.
  const moreOpen = (): boolean => more.getAttribute('aria-expanded') === 'true';
  const closeMore = (restoreFocus = false): boolean => {
    if (!moreOpen()) return false;
    more.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outsideMore, true);
    document.removeEventListener('focusin', outsideMore, true);
    window.removeEventListener('blur', leaveMore);
    if (restoreFocus) more.focus({ preventScroll: true });
    return true;
  };
  function leaveMore(): void {
    closeMore();
  }
  function outsideMore(event: Event): void {
    if (event.target instanceof Node && !extraTools.contains(event.target) && !more.contains(event.target)) {
      closeMore();
    }
  }
  const moreItems = (): HTMLButtonElement[] =>
    Array.from(extraTools.querySelectorAll<HTMLButtonElement>('button:not([hidden]):not(:disabled)'));
  const openMore = (last = false): void => {
    more.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', outsideMore, true);
    document.addEventListener('focusin', outsideMore, true);
    window.addEventListener('blur', leaveMore);
    const items = moreItems();
    items[last ? items.length - 1 : 0]?.focus();
  };
  more.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!closeMore(true)) openMore();
  });
  more.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    event.stopPropagation();
    openMore(event.key === 'ArrowUp');
  });
  extraTools.addEventListener('keydown', (event) => {
    if (!moreOpen() || event.isComposing) return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Escape'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') {
      closeMore(true);
      return;
    }
    const items = moreItems();
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 :
      (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  });
  extraTools.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('button')) closeMore(true);
  }, true);
  const moreResize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
    if (moreOpen() && more.getClientRects().length === 0) closeMore();
  });
  moreResize?.observe(more);
  if (touchMode) {
    const hit = `${READER_CHROME_TOUCH_HIT_PX}px`;
    const gap = `${READER_CHROME_TOUCH_GAP_PX}px`;
    element.dataset.touchMode = 'true';
    bar.dataset.touchMode = 'true';
    bar.style.minHeight = hit;
    bar.style.flexWrap = 'wrap';
    bar.style.maxWidth = '100%';
    bar.style.overflowX = 'clip';
    tools.classList.add('lightink-reader-chrome-thumb');
    tools.style.flexWrap = 'wrap';
    tools.style.maxWidth = '100%';
    tools.style.justifyContent = 'flex-start';
    tools.style.gap = gap;
    tools.style.minHeight = hit;
    element.style.setProperty('--lightink-reader-chrome-hit', hit);
    element.style.setProperty('--lightink-reader-chrome-gap', gap);
  }
  bar.append(backButton, barTitle, tools, drag);
  if (editButton !== null) {
    backButton.after(editButton);
  }
  element.appendChild(bar);

  const footer = document.createElement('div');
  footer.className = 'lightink-reader-chrome-footer';
  footer.setAttribute('role', 'group');
  footer.setAttribute('aria-label', labels.footer);
  const footerChapter = document.createElement('span');
  footerChapter.className = 'lightink-reader-chrome-chapter';
  const chapterNavEnabled =
    typeof deps.onPrevChapter === 'function' || typeof deps.onNextChapter === 'function';
  const makeChapterNavButton = (
    direction: 'prev' | 'next',
    label: string,
  ): HTMLButtonElement => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `lightink-reader-chrome-chapter-nav lightink-reader-chrome-chapter-nav--${direction}`;
    button.dataset.readerChapterNav = direction;
    button.setAttribute('aria-label', label);
    button.title = label;
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.classList.add('lightink-reader-chrome-chapter-nav-icon');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute(
      'd',
      direction === 'prev'
        ? 'M14.7 6.3 9 12l5.7 5.7 1.4-1.4L11.8 12l4.3-4.3z'
        : 'M9.3 6.3 7.9 7.7 12.2 12l-4.3 4.3 1.4 1.4L15 12z',
    );
    svg.appendChild(path);
    button.appendChild(svg);
    button.hidden = !chapterNavEnabled;
    button.disabled = true;
    return button;
  };
  const prevChapterButton = makeChapterNavButton('prev', labels.prevChapter);
  const footerChapterTitle = document.createElement('span');
  footerChapterTitle.className = 'lightink-reader-chrome-chapter-title';
  const nextChapterButton = makeChapterNavButton('next', labels.nextChapter);
  if (chapterNavEnabled) {
    footerChapter.classList.add('has-chapter-nav');
    footerChapter.append(prevChapterButton, footerChapterTitle, nextChapterButton);
  } else {
    footerChapter.append(footerChapterTitle);
  }
  const footerStats = document.createElement('span');
  footerStats.className = 'lightink-reader-chrome-footer-stats';
  const footerLocation = document.createElement('span');
  footerLocation.className = 'lightink-reader-chrome-location';
  const footerJumpForm = document.createElement('form');
  footerJumpForm.className = 'lightink-reader-chrome-page-jump';
  footerJumpForm.hidden = true;
  const footerJumpInput = document.createElement('input');
  footerJumpInput.type = 'text';
  footerJumpInput.inputMode = 'numeric';
  footerJumpInput.autocomplete = 'off';
  footerJumpInput.className = 'lightink-reader-chrome-page-jump-input';
  footerJumpInput.setAttribute(
    'aria-label',
    (deps.locale ?? 'zh-CN') === 'en' ? 'Go to page' : '跳转到页',
  );
  const footerJumpError = document.createElement('span');
  footerJumpError.className = 'lightink-reader-chrome-page-jump-error';
  footerJumpError.setAttribute('role', 'alert');
  footerJumpError.hidden = true;
  footerJumpForm.append(footerJumpInput, footerJumpError);
  const footerPercent = document.createElement('span');
  footerPercent.className = 'lightink-reader-chrome-percent';
  const footerDuration = document.createElement('span');
  footerDuration.className = 'lightink-reader-chrome-duration';
  footerDuration.hidden = true;
  footerStats.append(footerLocation, footerJumpForm, footerPercent, footerDuration);
  const scrubber = document.createElement('div');
  scrubber.className = 'lightink-reader-chrome-scrubber';
  const footerTrack = document.createElement('div');
  footerTrack.className = 'lightink-reader-chrome-track';
  footerTrack.setAttribute('aria-hidden', 'true');
  const footerFill = document.createElement('div');
  footerFill.className = 'lightink-reader-chrome-fill';
  const footerTicks = document.createElement('div');
  footerTicks.className = 'lightink-reader-chrome-ticks';
  footerTrack.append(footerFill);
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.className = 'lightink-reader-chrome-progress';
  slider.min = '0';
  slider.max = '1000';
  slider.step = '1';
  slider.value = '0';
  slider.setAttribute('aria-label', labels.progress);
  const scrubberPreview = document.createElement('div');
  scrubberPreview.className = 'lightink-reader-chrome-scrubber-preview';
  scrubberPreview.setAttribute('aria-hidden', 'true');
  scrubberPreview.hidden = true;
  const scrubberPreviewTitle = document.createElement('span');
  scrubberPreviewTitle.className = 'lightink-reader-chrome-scrubber-preview-title';
  const scrubberPreviewPercent = document.createElement('span');
  scrubberPreviewPercent.className = 'lightink-reader-chrome-scrubber-preview-percent';
  scrubberPreview.append(scrubberPreviewTitle, scrubberPreviewPercent);
  scrubber.append(footerTrack, footerTicks, slider, scrubberPreview);
  if (touchMode) {
    footer.dataset.touchMode = 'true';
    footer.style.setProperty('--lightink-reader-chrome-hit', `${READER_CHROME_TOUCH_HIT_PX}px`);
    footer.style.setProperty('--lightink-reader-chrome-gap', `${READER_CHROME_TOUCH_GAP_PX}px`);
  }
  footer.append(footerChapter, scrubber, footerStats);

  const whisper = document.createElement('div');
  whisper.className = 'lightink-reader-chrome-whisper';
  whisper.setAttribute('aria-live', 'polite');
  const whisperChapter = document.createElement('span');
  whisperChapter.className = 'lightink-reader-chrome-whisper-chapter';
  const whisperScrubber = document.createElement('div');
  whisperScrubber.className = 'lightink-reader-chrome-scrubber lightink-reader-chrome-scrubber--whisper';
  whisperScrubber.setAttribute('aria-hidden', 'true');
  const whisperTrack = document.createElement('div');
  whisperTrack.className = 'lightink-reader-chrome-track lightink-reader-chrome-track--whisper';
  const whisperFill = document.createElement('div');
  whisperFill.className = 'lightink-reader-chrome-fill';
  const whisperTicks = document.createElement('div');
  whisperTicks.className = 'lightink-reader-chrome-ticks';
  whisperTrack.append(whisperFill);
  whisperScrubber.append(whisperTrack, whisperTicks);
  const whisperProgress = document.createElement('span');
  whisperProgress.className = 'lightink-reader-chrome-whisper-progress';
  whisper.append(whisperChapter, whisperScrubber, whisperProgress);

  let revealed = true;
  let pointerInsideBar = false;
  let hideTimer: number | null = null;
  let attachedHost: HTMLElement | null = null;
  let destroyed = false;
  // R7 接管态（默认 'auto' = 原机制全权）；摸鱼面板展开时临时强制为 'held'。
  let concealTop: ReaderChromeConcealZone = 'auto';
  // 展开的摸鱼面板需要保持可操作；保存控制器请求的顶栏状态，收起后恢复。
  let requestedConcealTop: ReaderChromeConcealZone = 'auto';
  let concealBottom: ReaderChromeConcealZone = 'auto';

  const overlayOpen = (): boolean => deps.isOverlayOpen?.() === true;
  const stayRevealed = (): boolean => deps.stayRevealed?.() === true;
  const suppressProgressDock = (): boolean => deps.suppressProgressDock?.() === true;

  const clearHideTimer = (): void => {
    if (hideTimer !== null) {
      cancel(hideTimer);
      hideTimer = null;
    }
  };

  // 只在值变化时写属性：reader-view 用 MutationObserver 监听 element 的
  // data-revealed/class 并回调进 setProgress→syncDom；等值 setAttribute 仍会
  // 产生 mutation record，会形成永不排空的微任务死循环（主线程 100% 卡死）。
  const writeAttr = (target: HTMLElement, name: string, value: string): void => {
    if (target.getAttribute(name) !== value) {
      target.setAttribute(name, value);
    }
  };

  let concealMounted = false;
  let concealDeps: ReaderConcealBarDeps | null = null;
  let concealUnsubscribe: (() => void) | null = null;
  let concealToggle: HTMLButtonElement | null = null;
  let concealPanel: HTMLElement | null = null;
  let concealOpacity: HTMLInputElement | null = null;
  let concealOpacityText: HTMLElement | null = null;
  let concealOpacityScale: HTMLElement | null = null;
  let concealOpacityValue: HTMLElement | null = null;
  let concealCustom: HTMLElement | null = null;
  let concealLayoutKey = '';
  let concealBoss: HTMLParagraphElement | null = null;
  let concealOpacityDirty = false;
  let concealOpacityDragging = false;
  const concealRefusals = new Map<ReaderConcealRefusalKey, string>();
  const concealSceneButtons = new Map<ConcealSceneChoice, HTMLButtonElement>();
  const concealSceneResults = new Map<ConcealSceneChoice, HTMLElement>();
  let concealCustomEffectNode: HTMLElement | null = null;
  const concealToggles = new Map<
    ReaderConcealToggleKey,
    { readonly input: HTMLInputElement; readonly reason: HTMLParagraphElement }
  >();

  let lastChromeShown: boolean | null = null;

  const syncDom = (): void => {
    // R7 接管态与原机制合成（单写者仍在本函数）：
    //   漫画会话整段藏起小说栏，标题栏只跟漫画栏。
    //   barShown  = 非漫画 && (held 强制显示 ‖ (revealed 且未被 hidden 强制隐藏))
    //   footerShown/whisperShown 同理按 bottom 合成。
    const comicSession = suppressProgressDock();
    const barShown =
      !comicSession && (concealTop === 'held' || (revealed && concealTop !== 'hidden'));
    if (barShown !== lastChromeShown) {
      lastChromeShown = barShown;
      deps.onRevealChange?.(barShown);
    }
    if (element.hidden === barShown) {
      element.hidden = !barShown;
    }
    writeAttr(element, 'aria-hidden', barShown ? 'false' : 'true');
    writeAttr(element, 'data-revealed', barShown ? 'true' : 'false');
    element.classList.toggle('is-revealed', barShown);
    bar.hidden = !barShown;
    if (!barShown) closeMore();
    writeAttr(bar, 'aria-hidden', barShown ? 'false' : 'true');
    bar.style.display = barShown ? 'flex' : 'none';
    if (barShown) {
      bar.setAttribute('data-tauri-drag-region', '');
      drag.setAttribute('data-tauri-drag-region', '');
      bar.style.setProperty('-webkit-app-region', 'drag');
    } else {
      bar.removeAttribute('data-tauri-drag-region');
      drag.removeAttribute('data-tauri-drag-region');
      bar.style.setProperty('-webkit-app-region', 'no-drag');
    }
    const hideProgress = comicSession;
    const footerShown =
      concealBottom === 'held' ||
      (revealed && !hideProgress && concealBottom !== 'hidden');
    const hideFooter = !footerShown;
    footer.hidden = hideFooter;
    writeAttr(footer, 'aria-hidden', hideFooter ? 'true' : 'false');
    // whisper：bottom 被接管隐藏时一并隐藏；'held' 时 footer 已可见，
    // whisper 按「与 footer 互斥」的原口径保持隐藏；'auto' 时与原规则一致。
    // 滚动模式（ui-redesign §3.6）不再整行藏起——CSS 把它压成底部 2px 进度
    // 发丝线（章节名/百分比仍隐藏），原生滚动条之外保留常显进度反馈。
    const hideWhisper =
      hideProgress ||
      revealed ||
      footerShown ||
      concealBottom === 'hidden';
    whisper.hidden = hideWhisper;
    writeAttr(whisper, 'aria-hidden', hideWhisper ? 'true' : 'false');
    for (const button of [
      backButton,
      tocButton,
      typographyButton,
      bookmarkButton,
      searchButton,
      assistantButton,
      ...(companionButton !== null ? [companionButton] : []),
      ...(settingsButton !== null ? [settingsButton] : []),
      immersiveButton,
    ]) {
      button.hidden = !barShown;
    }
    immersiveButton.setAttribute('aria-pressed', barShown ? 'false' : 'true');
    if (companionButton !== null) {
      const companionActive = deps.isCompanionOpen?.() === true;
      companionButton.setAttribute('aria-pressed', companionActive ? 'true' : 'false');
      companionButton.classList.toggle('is-active', companionActive);
    }
    barTitle.hidden = !barShown || barTitle.dataset.hasTitle === 'false';
    if (editButton !== null) {
      const editing = deps.markdownEditing?.() === true;
      const label = editing ? labels.done : labels.edit;
      // T5：editButton 经 makeButton 已带 label span（无 SVG），更新时写
      // span.textContent 而不是 button.textContent——后者会清空 SVG。
      const editLabelSpan = editButton.querySelector<HTMLSpanElement>(
        '.lightink-reader-chrome-action-label',
      );
      if (editLabelSpan !== null) {
        if (editLabelSpan.textContent !== label) {
          editLabelSpan.textContent = label;
        }
      } else if (editButton.textContent !== label) {
        editButton.textContent = label;
      }
      writeAttr(editButton, 'aria-label', label);
      writeAttr(editButton, 'data-markdown-editing', editing ? 'true' : 'false');
      editButton.hidden = !barShown;
    }
    if (concealToggle !== null) {
      concealToggle.hidden = !barShown;
    }
    // 助手未配置时：当 assistantAvailable 返回 false 则自摘除；否则温和可见并用
    // .is-unconfigured / data-ai-configured 标记未配置态（R3）。
    const assistantOn = deps.assistantAvailable?.() !== false;
    const assistantReady = deps.assistantConfigured?.() !== false;
    assistantButton.hidden = !barShown || !assistantOn;
    assistantButton.classList.toggle('is-unconfigured', !assistantReady);
    assistantButton.dataset.aiConfigured = assistantReady ? 'true' : 'false';
    if (!assistantOn) {
      assistantButton.remove();
    } else if (!tools.contains(assistantButton)) {
      const anchorBefore = companionButton ?? settingsButton ?? immersiveButton;
      extraTools.insertBefore(assistantButton, anchorBefore);
    }
  };

  const isChromeChrome = (target: EventTarget | null): boolean => {
    if (!(target instanceof Node)) {
      return false;
    }
    return element.contains(target) || footer.contains(target) || whisper.contains(target);
  };

  const shouldKeepChromeUp = (): boolean =>
    destroyed ||
    touchMode ||
    !revealed ||
    pointerInsideBar ||
    scrubberDragging ||
    overlayOpen() ||
    stayRevealed() ||
    deps.markdownEditing?.() === true ||
    concealTop === 'held' ||
    concealBottom === 'held' ||
    concealPanel?.hidden === false;

  const scheduleHide = (): void => {
    // R8：取消桌面 3.5s 强行自动隐栏；顶底栏默认常驻，仅通过沉浸按钮、
    // 快捷键 F 或正文中央单击显式隐藏/唤出。
    clearHideTimer();
    void hideDelayMs;
    void edgePx;
    void schedule;
    void isTitlebarHovered;
    void shouldKeepChromeUp;
  };

  // 角标挂在按钮内右上角，aria-hidden 避免和 aria-label 重复宣告。
  // 复用现有 badge 节点避免连续切换时反复 create/remove。
  const ensureActionBadge = (
    button: HTMLButtonElement,
    variantClass: string,
  ): { readonly badge: HTMLElement; readonly created: boolean } => {
    const desired = `lightink-reader-chrome-badge ${variantClass}`;
    const existing = button.querySelector<HTMLElement>('.lightink-reader-chrome-badge');
    if (existing !== null) {
      if (existing.className !== desired) {
        existing.className = desired;
      }
      return { badge: existing, created: false };
    }
    const badge = document.createElement('span');
    badge.className = desired;
    badge.setAttribute('aria-hidden', 'true');
    button.appendChild(badge);
    return { badge, created: true };
  };

  const removeActionBadge = (button: HTMLButtonElement): void => {
    button.querySelectorAll('.lightink-reader-chrome-badge').forEach((badge) => badge.remove());
  };

  const setBookmarked = (bookmarked: boolean): void => {
    bookmarkButton.setAttribute('aria-pressed', bookmarked ? 'true' : 'false');
    bookmarkButton.classList.toggle('is-bookmarked', bookmarked);
    // T5 (R22 角标)：已书签时按钮右上角挂 accent 圆点；取消书签移除圆点。
    // aria-hidden 让屏幕阅读器只读 aria-label，不重复读数字。
    if (bookmarked) {
      ensureActionBadge(bookmarkButton, 'lightink-reader-chrome-badge--dot');
    } else {
      removeActionBadge(bookmarkButton);
    }
  };

  // T5 (R20 标注徽标)：搜索按钮右上挂计数徽标；n > 99 截断为 99+；
  // aria-label 追加「搜索 · N 条标注 / Search · N annotations」让屏幕
  // 阅读器在打开前就知晓标注量。n = 0 时还原基线 aria-label 并清角标。
  // 调用方（reader-view / annotation-surface）由集成阶段接管。
  const setAnnotationBadge = (n: number): void => {
    const locale = deps.locale ?? 'zh-CN';
    if (n > 0) {
      const display = n > 99 ? '99+' : String(n);
      const { badge } = ensureActionBadge(searchButton, 'lightink-reader-chrome-badge--count');
      badge.textContent = display;
      const noun = locale === 'zh-CN' ? `${n} 条标注` : `${n} annotations`;
      searchButton.setAttribute('aria-label', `${labels.search} · ${noun}`);
    } else {
      removeActionBadge(searchButton);
      searchButton.setAttribute('aria-label', labels.search);
    }
  };

  /** 按钮态向宿主事实对齐（揭示/进度刷新时重读，点击后由宿主回写）。 */
  const syncBookmarkState = (): void => {
    const bookmarked = deps.isBookmarked?.();
    if (bookmarked !== undefined) {
      setBookmarked(bookmarked);
    }
  };

  const reveal = (): void => {
    if (destroyed) {
      return;
    }
    revealed = true;
    syncBookmarkState();
    syncDom();
    if (overlayOpen() || pointerInsideBar) {
      clearHideTimer();
      return;
    }
    scheduleHide();
  };

  const dismiss = (): void => {
    if (destroyed) {
      return;
    }
    clearHideTimer();
    if (suppressProgressDock()) {
      syncDom();
      return;
    }
    if (revealed) {
      revealed = false;
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && element.contains(focused)) {
        focused.blur();
      }
      syncDom();
    }
  };

  const handleEscape = (): boolean => {
    if (destroyed) {
      return false;
    }
    if (concealPanel?.hidden === false) {
      setConcealExpanded(false);
      concealToggle?.focus({ preventScroll: true });
      return true;
    }
    if (closeMore(true)) return true;
    if (deps.isSelectionToolbarVisible?.() === true) {
      deps.hideSelectionToolbar?.();
      return true;
    }
    if (deps.isSidebarVisible?.() === true) {
      deps.toggleSidebar?.();
      return true;
    }
    if (overlayOpen()) {
      deps.dismissOverlay?.();
      scheduleHide();
      return true;
    }
    if (deps.markdownEditing?.() === true) {
      return false;
    }
    if (revealed && !suppressProgressDock()) {
      dismiss();
      return true;
    }
    return false;
  };

  const handleSurfaceClick = (event: MouseEvent | PointerEvent): void => {
    if (destroyed || event.defaultPrevented) {
      return;
    }
    const target = event.target;
    if (isChromeChrome(target)) {
      if (target instanceof Node && whisper.contains(target) && !revealed) {
        reveal();
      }
      return;
    }
    if (concealPanel?.hidden === false) {
      setConcealExpanded(false);
      return;
    }
    if (closeMore()) return;
    if (
      target instanceof Element &&
      typeof target.closest === 'function' &&
      target.closest('.lightink-reader-chrome-panel')
    ) {
      return;
    }
    if (isComicReaderSurface(target)) {
      return;
    }
    if (isInteractiveTarget(target) || hasNonCollapsedSelection()) {
      return;
    }
    if (overlayOpen()) {
      deps.dismissOverlay?.();
      scheduleHide();
      return;
    }
    if (deps.isCompanionOpen?.() === true) {
      return;
    }
    if (revealed) {
      dismiss();
    } else {
      reveal();
    }
  };

  const handlePointerMove = (_event: { clientY: number }, _bounds?: ReaderChromeBounds): void => {
    // R8：取消 24px 边缘热区自动弹出，避免鼠标靠近边缘误触；显隐完全交由
    // 沉浸按钮、快捷键 F 与正文中央单击（与摸鱼 setConcealZones 正交）。
    void resolveBounds;
  };

  const handlePointerLeave = (): void => {
    pointerInsideBar = false;
    scheduleHide();
  };

  const onHostClick = (event: Event): void => {
    handleSurfaceClick(event as MouseEvent);
  };

  const onHostPointerMove = (event: Event): void => {
    if (isComicReaderSurface(event.target)) {
      return;
    }
    handlePointerMove(event as PointerEvent);
  };

  const onHostPointerLeave = (): void => {
    handlePointerLeave();
  };

  const onHostKeyDown = (event: Event): void => {
    const keyEvent = event as KeyboardEvent;
    if (
      keyEvent.key !== 'Escape' ||
      keyEvent.defaultPrevented ||
      keyEvent.isComposing ||
      keyEvent.keyCode === 229
    ) {
      return;
    }
    const target = keyEvent.target;
    const doc = element.ownerDocument ?? (typeof document === 'undefined' ? null : document);
    if (hasActiveModalOverlay(doc) || isApplicationModalTarget(target)) {
      return;
    }
    const targetElement =
      target instanceof Element
        ? target
        : target instanceof Node
          ? target.parentElement
          : null;
    if (
      targetElement !== null &&
      typeof targetElement.closest === 'function' &&
      targetElement.closest('.lightink-reader-comic-jump') !== null
    ) {
      return;
    }
    if (doc !== null && typeof doc.querySelector === 'function' && doc.querySelector('.lightink-reader-comic-jump') !== null) {
      return;
    }
    if (handleEscape()) {
      keyEvent.preventDefault();
      if (typeof keyEvent.stopPropagation === 'function') {
        keyEvent.stopPropagation();
      }
    }
  };

  const detach = (): void => {
    if (attachedHost === null) {
      return;
    }
    attachedHost.removeEventListener('click', onHostClick);
    attachedHost.removeEventListener('pointermove', onHostPointerMove);
    attachedHost.removeEventListener('pointerleave', onHostPointerLeave);
    attachedHost.removeEventListener('keydown', onHostKeyDown, true);
    attachedHost = null;
  };

  const attach = (host: HTMLElement): void => {
    detach();
    attachedHost = host;
    if (typeof host.insertBefore === 'function') {
      if (host.firstChild !== element) {
        host.insertBefore(element, host.firstChild);
      }
    } else if (element.parentNode !== host) {
      host.appendChild(element);
    }
    if (footer.parentNode !== host) {
      host.appendChild(footer);
    }
    if (whisper.parentNode !== host) {
      host.appendChild(whisper);
    }
    host.addEventListener('click', onHostClick);
    host.addEventListener('pointermove', onHostPointerMove);
    host.addEventListener('pointerleave', onHostPointerLeave);
    host.addEventListener('keydown', onHostKeyDown, true);
    syncDom();
    if (revealed && !touchMode) {
      scheduleHide();
    }
  };

  backButton.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    deps.returnToShelf();
  });
  editButton?.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (deps.markdownEditing?.() === true) {
      void deps.onMarkdownFinish?.();
      return;
    }
    deps.onMarkdownEdit?.();
  });
  tocButton.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    deps.openOutline?.();
  });
  typographyButton.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    deps.openTypography?.();
  });
  searchButton.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    deps.openSearch?.();
  });
  assistantButton.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    deps.openAssistant?.();
  });
  companionButton?.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    deps.onToggleCompanion?.();
    syncDom();
  });
  settingsButton?.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    deps.onOpenSettings?.();
  });
  immersiveButton.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (revealed) {
      dismiss();
    } else {
      reveal();
    }
  });
  bookmarkButton.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    deps.toggleBookmark?.();
    syncBookmarkState();
  });

  // R6：PDF 底栏页码点击直达输入与越界/非数字纠错。
  const closeFooterPageJump = (): void => {
    if (footerJumpForm.hidden) {
      return;
    }
    footerJumpForm.hidden = true;
    footerLocation.hidden = false;
    footerJumpInput.removeAttribute('aria-invalid');
    footerJumpError.hidden = true;
    footerJumpError.textContent = '';
  };

  const openFooterPageJump = (): void => {
    const range = deps.pageJumpRange?.();
    if (range === null || range === undefined || range.total <= 0 || deps.onJumpToPage === undefined) {
      return;
    }
    footerLocation.hidden = true;
    footerJumpForm.hidden = false;
    footerJumpInput.value = String(range.current);
    footerJumpInput.removeAttribute('aria-invalid');
    footerJumpError.hidden = true;
    footerJumpError.textContent = '';
    footerJumpInput.focus();
    footerJumpInput.select();
  };

  footerLocation.addEventListener('click', (event) => {
    if (deps.onJumpToPage === undefined || deps.pageJumpRange?.() == null) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    openFooterPageJump();
  });
  footerLocation.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') {
      return;
    }
    if (deps.onJumpToPage === undefined || deps.pageJumpRange?.() == null) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    openFooterPageJump();
  });
  footerJumpInput.addEventListener('input', () => {
    footerJumpInput.removeAttribute('aria-invalid');
    footerJumpError.hidden = true;
    footerJumpError.textContent = '';
  });
  footerJumpInput.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      closeFooterPageJump();
      footerLocation.focus();
    }
  });
  footerJumpInput.addEventListener('blur', () => {
    if (footerJumpInput.getAttribute('aria-invalid') !== 'true') {
      closeFooterPageJump();
    }
  });
  footerJumpForm.addEventListener('submit', (event) => {
    event.preventDefault();
    event.stopPropagation();
    const range = deps.pageJumpRange?.();
    if (range === null || range === undefined || range.total <= 0) {
      closeFooterPageJump();
      return;
    }
    const raw = footerJumpInput.value.trim();
    const parsed = /^[0-9]+$/.test(raw) ? Number.parseInt(raw, 10) : Number.NaN;
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > range.total) {
      footerJumpInput.setAttribute('aria-invalid', 'true');
      const locale = deps.locale ?? 'zh-CN';
      footerJumpError.textContent =
        locale === 'en'
          ? `Enter 1–${range.total}`
          : `请输入 1–${range.total}`;
      footerJumpError.hidden = false;
      footerJumpInput.focus();
      footerJumpInput.select();
      return;
    }
    closeFooterPageJump();
    deps.onJumpToPage?.(parsed);
  });

  prevChapterButton.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (prevChapterButton.disabled) {
      return;
    }
    deps.onPrevChapter?.();
  });
  nextChapterButton.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (nextChapterButton.disabled) {
      return;
    }
    deps.onNextChapter?.();
  });

  const onDockEnter = (): void => {
    pointerInsideBar = true;
    clearHideTimer();
    reveal();
  };
  const onDockLeave = (): void => {
    pointerInsideBar = false;
    scheduleHide();
  };
  bar.addEventListener('pointerenter', onDockEnter);
  bar.addEventListener('pointerleave', onDockLeave);
  footer.addEventListener('pointerenter', onDockEnter);
  footer.addEventListener('pointerleave', onDockLeave);

  let scrubberDragging = false;
  let scrubberHovered = false;
  let detachDragEnd: (() => void) | null = null;

  const hideScrubberPreview = (): void => {
    scrubberPreview.hidden = true;
    delete scrubberPreview.dataset.visible;
  };

  const positionScrubberPreview = (fraction: number): void => {
    const clamped = Math.min(1, Math.max(0, fraction));
    const pct = clamped * 100;
    const scrubberRect =
      typeof scrubber.getBoundingClientRect === 'function'
        ? scrubber.getBoundingClientRect()
        : null;
    const previewRect =
      typeof scrubberPreview.getBoundingClientRect === 'function'
        ? scrubberPreview.getBoundingClientRect()
        : null;
    const viewportWidth =
      typeof window !== 'undefined' && Number.isFinite(window.innerWidth) && window.innerWidth > 0
        ? window.innerWidth
        : 0;
    if (
      scrubberRect !== null &&
      scrubberRect.width > 0 &&
      previewRect !== null &&
      previewRect.width > 0 &&
      viewportWidth > 0
    ) {
      const half = previewRect.width / 2;
      const edgePad = 8;
      const rawCenter = scrubberRect.left + clamped * scrubberRect.width;
      const minCenter = Math.min(viewportWidth / 2, edgePad + half);
      const maxCenter = Math.max(viewportWidth / 2, viewportWidth - edgePad - half);
      const clampedCenter = Math.min(maxCenter, Math.max(minCenter, rawCenter));
      scrubberPreview.style.left = `${(clampedCenter - scrubberRect.left).toFixed(1)}px`;
      delete scrubberPreview.dataset.align;
      return;
    }
    scrubberPreview.style.left = `${pct.toFixed(2)}%`;
    if (pct <= 12) {
      scrubberPreview.dataset.align = 'start';
    } else if (pct >= 88) {
      scrubberPreview.dataset.align = 'end';
    } else {
      delete scrubberPreview.dataset.align;
    }
  };

  const showScrubberPreviewAt = (
    fraction: number,
    override?: { readonly title: string; readonly percent: string },
  ): void => {
    const clamped = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
    const resolved =
      override ??
      (deps.describeProgress !== undefined
        ? deps.describeProgress(clamped)
        : {
            title: footerChapterTitle.textContent?.trim() ?? '',
            percent: formatReaderPercent(clamped),
          });
    if (resolved === null) {
      hideScrubberPreview();
      return;
    }
    scrubberPreviewTitle.textContent = resolved.title;
    scrubberPreviewTitle.hidden = resolved.title === '';
    scrubberPreviewPercent.textContent = resolved.percent;
    scrubberPreviewPercent.hidden = resolved.percent === '';
    scrubberPreview.hidden = false;
    scrubberPreview.dataset.visible = 'true';
    positionScrubberPreview(clamped);
  };

  const fractionFromPointerEvent = (event: { clientX?: number }): number | null => {
    if (typeof event.clientX !== 'number' || !Number.isFinite(event.clientX)) {
      return null;
    }
    if (typeof scrubber.getBoundingClientRect !== 'function') {
      return null;
    }
    const rect = scrubber.getBoundingClientRect();
    if (!Number.isFinite(rect.width) || rect.width <= 0) {
      return null;
    }
    return Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
  };

  const currentSliderFraction = (): number => {
    const value = Number.parseInt(slider.value, 10);
    return Number.isFinite(value) ? Math.min(1, Math.max(0, value / 1000)) : 0;
  };

  const endScrubberDrag = (): void => {
    scrubberDragging = false;
    detachDragEnd?.();
    detachDragEnd = null;
    if (!scrubberHovered) {
      hideScrubberPreview();
      pointerInsideBar = false;
      scheduleHide();
    }
  };

  scrubber.addEventListener('pointerenter', (event) => {
    scrubberHovered = true;
    const target = event.target;
    if (target instanceof Element && target.closest('.lightink-reader-chrome-tick--bookmark') !== null) {
      return;
    }
    if (!scrubberDragging) {
      const fraction = fractionFromPointerEvent(event);
      if (fraction !== null) {
        showScrubberPreviewAt(fraction);
      }
    }
  });
  scrubber.addEventListener('pointermove', (event) => {
    scrubberHovered = true;
    if (scrubberDragging) {
      return;
    }
    const target = event.target;
    if (target instanceof Element && target.closest('.lightink-reader-chrome-tick--bookmark') !== null) {
      return;
    }
    const fraction = fractionFromPointerEvent(event);
    if (fraction !== null) {
      showScrubberPreviewAt(fraction);
    }
  });
  scrubber.addEventListener('pointerleave', () => {
    scrubberHovered = false;
    if (!scrubberDragging) {
      hideScrubberPreview();
    }
  });

  slider.addEventListener('pointerdown', (event) => {
    event.stopPropagation();
    pointerInsideBar = true;
    clearHideTimer();
    scrubberDragging = true;
    const fraction = fractionFromPointerEvent(event) ?? currentSliderFraction();
    showScrubberPreviewAt(fraction);
    detachDragEnd?.();
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      const onEnd = (): void => endScrubberDrag();
      window.addEventListener('pointerup', onEnd, { once: true });
      window.addEventListener('pointercancel', onEnd, { once: true });
      detachDragEnd = () => {
        window.removeEventListener('pointerup', onEnd);
        window.removeEventListener('pointercancel', onEnd);
      };
    }
  });
  slider.addEventListener('pointerup', endScrubberDrag);
  slider.addEventListener('pointercancel', endScrubberDrag);
  slider.addEventListener('change', () => {
    if (!scrubberHovered) {
      hideScrubberPreview();
    }
  });
  slider.addEventListener('blur', () => {
    if (!scrubberHovered && !scrubberDragging) {
      hideScrubberPreview();
    }
  });

  const paintRatio = (ratio: number, percent: string): void => {
    const writeProgress = (dock: HTMLElement): void => {
      const style = dock.style;
      if (style !== undefined && typeof style.setProperty === 'function') {
        style.setProperty('--lightink-reader-progress', String(ratio));
      }
    };
    writeProgress(footer);
    writeProgress(whisper);
    footerPercent.textContent = percent;
    whisperProgress.textContent = percent;
  };

  slider.addEventListener('input', () => {
    const progress = currentSliderFraction();
    paintRatio(progress, formatReaderPercent(progress));
    showScrubberPreviewAt(progress);
    deps.onSeekProgress?.(progress);
  });

  const paintTicks = (
    host: HTMLElement,
    ticks: readonly number[],
    bookmarkTicks: readonly number[] = [],
    bookmarkTickLabels: readonly string[] = [],
  ): void => {
    if (typeof host.replaceChildren !== 'function') {
      return;
    }
    host.replaceChildren();
    for (const fraction of ticks) {
      if (!Number.isFinite(fraction) || fraction <= 0 || fraction >= 1) {
        continue;
      }
      const tick = document.createElement('i');
      tick.className = 'lightink-reader-chrome-tick';
      tick.setAttribute('aria-hidden', 'true');
      tick.style.left = `${(fraction * 100).toFixed(2)}%`;
      host.appendChild(tick);
    }
    for (let index = 0; index < bookmarkTicks.length; index += 1) {
      const fraction = bookmarkTicks[index]!;
      if (!Number.isFinite(fraction) || fraction <= 0 || fraction >= 1) {
        continue;
      }
      const tickLabel = bookmarkTickLabels[index]?.trim() || labels.bookmarkTick;
      // 书签刻度可点击（跳对应书签）；章节刻度仍是纯装饰。
      const tick = document.createElement('button');
      tick.type = 'button';
      tick.className = 'lightink-reader-chrome-tick lightink-reader-chrome-tick--bookmark';
      tick.style.left = `${(fraction * 100).toFixed(2)}%`;
      tick.setAttribute('aria-label', tickLabel);
      tick.title = tickLabel;
      const showBookmarkHint = (): void => {
        showScrubberPreviewAt(fraction, {
          title: tickLabel,
          percent: formatReaderPercent(fraction),
        });
      };
      const hideBookmarkHint = (): void => {
        if (!scrubberDragging && !scrubberHovered) {
          hideScrubberPreview();
        }
      };
      tick.addEventListener('pointerenter', showBookmarkHint);
      tick.addEventListener('focus', showBookmarkHint);
      tick.addEventListener('pointerleave', hideBookmarkHint);
      tick.addEventListener('blur', hideBookmarkHint);
      tick.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        deps.onBookmarkTick?.(fraction);
      });
      host.appendChild(tick);
    }
  };

  const setProgress = (snapshot: ReaderChromeProgress): void => {
    const title = snapshot.chapterTitle.trim();
    const location = snapshot.location.trim();
    const bookTitle = (snapshot.bookTitle ?? '').trim();
    barTitle.textContent = bookTitle;
    barTitle.dataset.hasTitle = bookTitle === '' ? 'false' : 'true';
    if (bookTitle === '') barTitle.removeAttribute('title');
    else barTitle.title = bookTitle;
    const percent = formatReaderPercent(snapshot.progress);
    const ratio = Number.isFinite(snapshot.progress) ? Math.min(1, Math.max(0, snapshot.progress)) : 0;
    footerChapterTitle.textContent = title;
    footerChapterTitle.title = title;
    if (chapterNavEnabled) {
      const prevLabel = snapshot.prevChapterLabel?.trim() || labels.prevChapter;
      const nextLabel = snapshot.nextChapterLabel?.trim() || labels.nextChapter;
      prevChapterButton.setAttribute('aria-label', prevLabel);
      prevChapterButton.title = prevLabel;
      nextChapterButton.setAttribute('aria-label', nextLabel);
      nextChapterButton.title = nextLabel;
      prevChapterButton.disabled = snapshot.canPrevChapter !== true;
      nextChapterButton.disabled = snapshot.canNextChapter !== true;
    }
    footerLocation.textContent = location;
    const jumpable = deps.onJumpToPage !== undefined && deps.pageJumpRange?.() != null;
    footerLocation.classList.toggle('is-clickable', jumpable);
    if (jumpable) {
      footerLocation.setAttribute('role', 'button');
      footerLocation.tabIndex = 0;
      const hint = (deps.locale ?? 'zh-CN') === 'en' ? 'Click to jump to page' : '点击输入页码跳转';
      footerLocation.title = hint;
    } else {
      footerLocation.removeAttribute('role');
      footerLocation.removeAttribute('tabindex');
      footerLocation.removeAttribute('title');
      closeFooterPageJump();
    }
    const durationText = (snapshot.readingDuration ?? '').trim();
    footerDuration.textContent = durationText;
    footerDuration.hidden = durationText === '';
    if (snapshot.readingDurationTitle !== undefined && snapshot.readingDurationTitle !== '') {
      footerDuration.title = snapshot.readingDurationTitle;
    } else {
      footerDuration.removeAttribute('title');
    }
    whisperChapter.textContent = title;
    whisper.setAttribute('aria-label', [title, location, percent].filter((part) => part !== '').join(' · '));
    paintRatio(ratio, percent);
    const ticks = snapshot.ticks ?? [];
    paintTicks(footerTicks, ticks, snapshot.bookmarkTicks ?? [], snapshot.bookmarkTickLabels ?? []);
    paintTicks(whisperTicks, []);
    if (typeof document === 'undefined' || document.activeElement !== slider) {
      slider.value = String(Math.round(ratio * 1000));
    }
    syncBookmarkState();
    syncDom();
  };

  let lastPinKey = '';
  /**
   * R7 接管通道：'held' 时把内部 revealed 对齐为 true（切回 'auto' 后原
   * 机制从已显示态自然续接），随后统一经 syncDom 单点写 DOM；回到 'auto'
   * 时重挂 idle 自动隐藏计时（R7「开关关闭→立即显示」由原机制呈现）。
   */
  const setConcealZones = (top: ReaderChromeConcealZone, bottom: ReaderChromeConcealZone): void => {
    if (destroyed) {
      return;
    }
    requestedConcealTop = top;
    concealTop = concealPanel?.hidden === false ? 'held' : top;
    concealBottom = bottom;
    if (concealTop === 'held') {
      // 仅顶带 'held' 对齐 revealed=true（切回 'auto' 后原机制从已显示态
      // 续接）；底栏 'held' 独立强制显示 footer，不影响顶栏。
      clearHideTimer();
      revealed = true;
    } else if (bottom === 'held') {
      clearHideTimer();
    }
    syncDom();
    if (top !== 'held' && bottom !== 'held' && revealed && !touchMode) {
      scheduleHide();
    }
  };
  const pinDocks = (
    pane: { getBoundingClientRect(): DOMRect } | null,
    paginated: boolean,
  ): void => {
    const clearPin = (dock: HTMLElement): void => {
      const style = dock.style;
      if (style === undefined || typeof style.removeProperty !== 'function') {
        return;
      }
      style.removeProperty('position');
      style.removeProperty('left');
      style.removeProperty('right');
      style.removeProperty('bottom');
      style.removeProperty('width');
    };
    if (paginated || pane === null || typeof pane.getBoundingClientRect !== 'function') {
      lastPinKey = '';
      clearPin(footer);
      clearPin(whisper);
      return;
    }
    const box = pane.getBoundingClientRect();
    const viewportWidth =
      typeof window !== 'undefined' && Number.isFinite(window.innerWidth) ? window.innerWidth : 0;
    const viewportHeight =
      typeof window !== 'undefined' && Number.isFinite(window.innerHeight)
        ? window.innerHeight
        : 0;
    const pinKey = `${box.left},${box.top},${box.width},${box.height},${viewportWidth},${viewportHeight}`;
    if (pinKey === lastPinKey) {
      return;
    }
    lastPinKey = pinKey;
    for (const dock of [footer, whisper]) {
      const style = dock.style;
      if (style === undefined) {
        continue;
      }
      style.position = 'fixed';
      style.left = `${Math.max(0, box.left)}px`;
      style.width = `${Math.max(0, box.width)}px`;
      style.right = `${Math.max(0, viewportWidth - box.right)}px`;
      style.bottom = `${Math.max(0, viewportHeight - box.bottom)}px`;
    }
  };

  const renderConcealBar = (): void => {
    if (destroyed || concealDeps === null || concealToggle === null || concealPanel === null) {
      return;
    }
    const texts = concealDeps.labels();
    const prefs = concealDeps.getPrefs();
    const scene = concealSceneOf(prefs);
    if (concealToggle.textContent !== texts.toggle) {
      concealToggle.textContent = texts.toggle;
    }
    writeAttr(concealToggle, 'aria-label', texts.toggleLabel);
    writeAttr(concealToggle, 'title', texts.toggleLabel);
    concealPanel.setAttribute('aria-label', texts.toggleLabel);
    const scenes = concealPanel.querySelector<HTMLElement>('.lightink-reader-conceal-scenes');
    if (scenes !== null) {
      scenes.setAttribute('aria-label', texts.toggleLabel);
    }
    for (const [choice, button] of concealSceneButtons) {
      const label = texts[
        choice === 'normal' ? 'sceneNormal' : choice === 'hideOnLeave' ? 'sceneHideOnLeave' : 'sceneFloating'
      ];
      if (button.textContent !== label) {
        button.textContent = label;
      }
      writeAttr(button, 'aria-label', label);
      const selected = scene === choice;
      button.tabIndex = selected || (scene === 'custom' && choice === 'normal') ? 0 : -1;
      writeAttr(button, 'aria-checked', selected ? 'true' : 'false');
      button.classList.toggle('is-active', selected);
    }
    if (concealCustom !== null) {
      if (concealCustom.textContent !== texts.sceneCustom) {
        concealCustom.textContent = texts.sceneCustom;
      }
      concealCustom.classList.toggle('is-active', scene === 'custom');
      writeAttr(concealCustom, 'aria-current', scene === 'custom' ? 'true' : 'false');
    }
    for (const [choice, result] of concealSceneResults) {
      const sentence = concealSceneResult(choice, texts);
      result.hidden = scene !== choice;
      const button = concealSceneButtons.get(choice);
      if (button) writeAttr(button, 'title', sentence);
      if (result.textContent !== sentence) {
        result.textContent = sentence;
      }
    }
    if (concealCustomEffectNode !== null) {
      const showEffect = scene === 'custom';
      const effect = showEffect ? concealCustomEffect(prefs, texts) : '';
      concealCustomEffectNode.hidden = !showEffect;
      if (concealCustomEffectNode.textContent !== effect) {
        concealCustomEffectNode.textContent = effect;
      }
    }
    for (const [prefKey, toggle] of concealToggles) {
      const locked =
        !prefs.transparentMode &&
        (prefKey === 'hideTop' || prefKey === 'hideBody' || prefKey === 'clickThrough');
      toggle.input.disabled = locked;
      toggle.input.checked = prefs[prefKey] === true;
      const label =
        prefKey === 'transparentMode'
          ? texts.transparentMode
          : prefKey === 'hideTop'
            ? texts.hideTop
            : prefKey === 'hideBody'
              ? texts.hideBody
              : prefKey === 'hideBottom'
                ? texts.hideBottom
                : prefKey === 'alwaysOnTop'
                  ? texts.alwaysOnTop
                  : prefKey === 'miniWindow'
                    ? texts.miniWindow
                    : texts.clickThrough;
      const text = toggle.input.parentElement?.querySelector('span');
      if (text !== null && text !== undefined && text.textContent !== label) {
        text.textContent = label;
      }
      const refused = isReaderConcealRefusalKey(prefKey) ? concealRefusals.get(prefKey) : undefined;
      let reason = '';
      let error = false;
      if (locked) {
        reason = texts.needsTransparent;
      } else if (refused !== undefined && prefs[prefKey] !== true) {
        reason = refused;
        error = true;
      } else if (prefKey === 'clickThrough' && prefs.transparentMode) {
        reason = texts.clickThroughHint;
      }
      // Keep each switch's accessible explanation, with one shared visual hint.
      toggle.reason.hidden = reason === '' || locked;
      toggle.input.parentElement?.setAttribute('title', locked ? reason : '');
      if (toggle.reason.textContent !== reason) {
        toggle.reason.textContent = reason;
      }
      toggle.reason.classList.toggle('is-error', error);
    }
    const hint = concealPanel.querySelector<HTMLElement>('.lightink-reader-conceal-hint');
    if (hint) {
      hint.hidden = prefs.transparentMode;
      if (hint.textContent !== texts.needsTransparent) hint.textContent = texts.needsTransparent;
    }
    if (concealOpacityText !== null && concealOpacityText.textContent !== texts.contentOpacity) {
      concealOpacityText.textContent = texts.contentOpacity;
    }
    if (concealOpacityScale !== null && concealOpacityScale.textContent !== texts.opacityScale) {
      concealOpacityScale.textContent = texts.opacityScale;
    }
    if (concealOpacity !== null) {
      writeAttr(concealOpacity, 'aria-label', texts.contentOpacity);
      const parsed = parseReaderConcealOpacity(concealOpacity.value);
      // 拖动中的合法整数留在滑杆上；松开、收起或非法值回到已提交的偏好。
      if (!(concealOpacityDragging && parsed !== null) && concealOpacity.value !== String(prefs.contentOpacity)) {
        concealOpacity.value = String(prefs.contentOpacity);
      }
      if (concealOpacityValue) concealOpacityValue.textContent = `${concealOpacity.value}%`;
    }
    if (concealBoss !== null) {
      const boss = texts.bossKeyActive.replace('{combo}', prefs.bossPrimary);
      if (concealBoss.textContent !== boss) {
        concealBoss.textContent = boss;
      }
    }
    // 拒绝原因或自定义说明改变顶栏高度时，顶带要按新的 bar 矩形重测。
    const layoutKey = [
      scene,
      prefs.transparentMode ? 'transparent' : '',
      ...READER_CONCEAL_TOGGLE_KEYS.map((key) => {
        const reason = concealToggles.get(key)?.reason;
        return reason === undefined || reason.hidden ? '' : reason.textContent ?? '';
      }),
    ].join('\n');
    if (layoutKey !== concealLayoutKey) {
      const previous = concealLayoutKey;
      concealLayoutKey = layoutKey;
      if (previous !== '' && concealPanel.hidden === false) {
        concealDeps.onLayout?.();
      }
    }
  };

  const commitConcealOpacity = (): void => {
    if (concealDeps === null || concealOpacity === null) {
      return;
    }
    const value = parseReaderConcealOpacity(concealOpacity.value);
    concealOpacityDirty = false;
    concealOpacityDragging = false;
    if (value === null) {
      renderConcealBar();
      return;
    }
    concealDeps.commitOpacity(value);
    renderConcealBar();
  };

  function outsideConceal(event: Event): void {
    if (event.target instanceof Node && !concealPanel?.contains(event.target) && !concealToggle?.contains(event.target)) {
      setConcealExpanded(false);
    }
  }
  function leaveConceal(): void {
    if (document.activeElement?.tagName === 'IFRAME') setConcealExpanded(false);
  }
  const stopConcealDismissal = (): void => {
    document.removeEventListener('pointerdown', outsideConceal, true);
    document.removeEventListener('focusin', outsideConceal, true);
    window.removeEventListener('blur', leaveConceal);
  };

  const setConcealExpanded = (expanded: boolean): void => {
    if (concealPanel === null || concealToggle === null) {
      return;
    }
    if (!expanded && concealOpacityDirty) {
      commitConcealOpacity();
    }
    concealPanel.hidden = !expanded;
    concealTop = expanded ? 'held' : requestedConcealTop;
    if (concealTop === 'held') {
      clearHideTimer();
      revealed = true;
    }
    writeAttr(concealToggle, 'aria-expanded', expanded ? 'true' : 'false');
    if (expanded) {
      closeMore();
      renderConcealBar();
      concealPanel.scrollTop = 0;
      document.addEventListener('pointerdown', outsideConceal, true);
      document.addEventListener('focusin', outsideConceal, true);
      window.addEventListener('blur', leaveConceal);
    } else {
      stopConcealDismissal();
    }
    syncDom();
    if (!expanded && concealTop !== 'held' && concealBottom !== 'held' && revealed && !touchMode) {
      scheduleHide();
    }
    concealDeps?.onLayout?.();
  };

  const attachConcealBar = (next: ReaderConcealBarDeps): void => {
    if (destroyed) {
      return;
    }
    concealDeps = next;
    concealUnsubscribe?.();
    concealRefusals.clear();
    concealUnsubscribe =
      next.subscribeRefusals?.((key, reason) => {
        if (reason === '') {
          concealRefusals.delete(key);
        } else {
          concealRefusals.set(key, reason);
        }
        renderConcealBar();
      }) ?? null;
    if (!concealMounted) {
      readerConcealSeq += 1;
      const panelId = `lightink-reader-conceal-${readerConcealSeq}`;
      const row = document.createElement('div');
      row.className = 'lightink-reader-chrome-bar-row';
      while (bar.firstChild !== null) {
        row.appendChild(bar.firstChild);
      }
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'lightink-reader-conceal-toggle';
      toggle.dataset.concealReaderToggle = 'true';
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-controls', panelId);
      const panel = document.createElement('div');
      panel.id = panelId;
      panel.className = 'lightink-reader-conceal-panel';
      panel.dataset.concealReaderBar = 'true';
      panel.hidden = true;
      panel.setAttribute('role', 'region');
      const scenesRow = document.createElement('div');
      scenesRow.className = 'lightink-reader-conceal-scenes-row';
      const scenes = document.createElement('div');
      scenes.className = 'lightink-reader-conceal-scenes';
      scenes.setAttribute('role', 'radiogroup');
      for (const choice of CONCEAL_SCENE_CHOICES) {
        const sceneButton = document.createElement('button');
        sceneButton.type = 'button';
        sceneButton.className = 'lightink-reader-conceal-scene';
        sceneButton.dataset.concealScene = choice;
        sceneButton.setAttribute('role', 'radio');
        sceneButton.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          const current = concealDeps;
          if (current === null) {
            return;
          }
          concealOpacityDirty = false;
          concealOpacityDragging = false;
          for (const key of READER_CONCEAL_REFUSAL_KEYS) {
            concealRefusals.delete(key);
            current.clearRefusal?.(key);
          }
          current.applyPrefs(applyConcealScene(current.getPrefs(), choice));
          renderConcealBar();
        });
        const sceneResult = document.createElement('p');
        sceneResult.className = 'lightink-reader-conceal-scene-result';
        sceneResult.dataset.concealSceneResult = choice;
        sceneResult.id = `${panelId}-${choice}`;
        sceneButton.setAttribute('aria-describedby', sceneResult.id);
        const sceneItem = document.createElement('div');
        sceneItem.className = 'lightink-reader-conceal-scene-item';
        sceneItem.append(sceneButton, sceneResult);
        concealSceneButtons.set(choice, sceneButton);
        concealSceneResults.set(choice, sceneResult);
        scenes.append(sceneItem);
      }
      scenes.addEventListener('keydown', (event) => {
        if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
        const buttons = [...concealSceneButtons.values()];
        const index = buttons.indexOf(event.target as HTMLButtonElement);
        if (index < 0) return;
        let nextIndex: number;
        switch (event.key) {
          case 'ArrowRight': case 'ArrowDown': nextIndex = (index + 1) % buttons.length; break;
          case 'ArrowLeft': case 'ArrowUp': nextIndex = (index + buttons.length - 1) % buttons.length; break;
          case 'Home': nextIndex = 0; break;
          case 'End': nextIndex = buttons.length - 1; break;
          default: return;
        }
        event.preventDefault();
        event.stopPropagation();
        buttons[nextIndex]?.focus();
        buttons[nextIndex]?.click();
      });
      const custom = document.createElement('span');
      custom.className = 'lightink-reader-conceal-scene is-readonly';
      custom.dataset.concealScene = 'custom';
      concealCustom = custom;
      const customEffect = document.createElement('p');
      customEffect.className = 'lightink-reader-conceal-custom-effect';
      customEffect.dataset.concealCustomEffect = 'true';
      customEffect.hidden = true;
      concealCustomEffectNode = customEffect;
      const customItem = document.createElement('div');
      customItem.className = 'lightink-reader-conceal-scene-item';
      customItem.append(custom, customEffect);
      scenes.append(customItem);
      scenesRow.append(scenes);
      const opacityField = document.createElement('label');
      opacityField.className = 'lightink-reader-conceal-opacity';
      const opacityText = document.createElement('span');
      const opacityValue = document.createElement('span');
      opacityValue.className = 'lightink-reader-conceal-value';
      opacityValue.setAttribute('aria-hidden', 'true');
      const opacityScale = document.createElement('span');
      opacityScale.className = 'lightink-reader-conceal-opacity-scale';
      opacityScale.dataset.concealReaderOpacityScale = 'true';
      const slider = document.createElement('input');
      slider.type = 'range';
      slider.min = '0';
      slider.max = '100';
      slider.step = '1';
      slider.dataset.concealReaderOpacity = 'true';
      slider.addEventListener('pointerdown', (event) => {
        event.stopPropagation();
      });
      const finishOpacity = (): void => {
        if (concealOpacityDirty) {
          commitConcealOpacity();
          return;
        }
        // 没有预览过的松开（含被滑杆夹成别的数）回到已提交的整数。
        renderConcealBar();
      };
      slider.addEventListener('input', () => {
        const value = parseReaderConcealOpacity(slider.value);
        if (value === null || concealDeps === null) {
          return;
        }
        concealOpacityDirty = true;
        concealOpacityDragging = true;
        opacityValue.textContent = `${value}%`;
        concealDeps.previewOpacity(value);
      });
      slider.addEventListener('change', finishOpacity);
      slider.addEventListener('pointerup', finishOpacity);
      slider.addEventListener('blur', finishOpacity);
      opacityField.append(opacityText, slider, opacityValue, opacityScale);
      const toggleNodes: HTMLElement[] = [];
      for (const prefKey of READER_CONCEAL_TOGGLE_KEYS) {
        const wrap = document.createElement('div');
        wrap.className = 'lightink-reader-conceal-switch';
        wrap.dataset.concealReaderSwitch = prefKey;
        const switchLabel = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.dataset.concealReaderToggle = prefKey;
        const text = document.createElement('span');
        const reason = document.createElement('p');
        reason.className = 'lightink-reader-conceal-switch-reason';
        reason.dataset.concealReaderSwitchReason = prefKey;
        reason.id = `${panelId}-${prefKey}`;
        input.setAttribute('aria-describedby', reason.id);
        reason.hidden = true;
        switchLabel.append(input, text);
        wrap.append(switchLabel, reason);
        input.addEventListener('pointerdown', (event) => {
          event.stopPropagation();
        });
        input.addEventListener('change', () => {
          const current = concealDeps;
          if (current === null || input.disabled) {
            renderConcealBar();
            return;
          }
          const requested = input.checked;
          if (isReaderConcealRefusalKey(prefKey)) {
            concealRefusals.delete(prefKey);
            current.clearRefusal?.(prefKey);
          }
          current.applyPrefs({ ...current.getPrefs(), [prefKey]: requested });
          renderConcealBar();
        });
        concealToggles.set(prefKey, { input, reason });
        toggleNodes.push(wrap);
      }
      const transparentNode = toggleNodes[0];
      const restNodes = toggleNodes.slice(1);
      const boss = document.createElement('p');
      boss.className = 'lightink-reader-conceal-boss';
      boss.dataset.concealReaderBoss = 'true';
      const hint = document.createElement('p');
      hint.className = 'lightink-reader-conceal-hint';
      const status = document.createElement('div');
      status.className = 'lightink-reader-conceal-status';
      status.append(hint, boss);
      panel.append(scenesRow, transparentNode, opacityField, ...restNodes, status);
      toggle.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        setConcealExpanded(concealPanel?.hidden !== false);
      });
      row.append(toggle);
      bar.append(row, panel);
      bar.dataset.concealReaderBarHost = 'true';
      bar.style.flexWrap = 'wrap';
      concealToggle = toggle;
      concealPanel = panel;
      concealOpacity = slider;
      concealOpacityText = opacityText;
      concealOpacityScale = opacityScale;
      concealOpacityValue = opacityValue;
      concealBoss = boss;
      concealMounted = true;
    }
    syncDom();
    renderConcealBar();
    next.onLayout?.();
  };

  /**
   * R15：调节条整体卸载。挂起时合入的包裹行（row）与面板一并移除，
   * 按钮原位置回 bar 直接子级；若面板处于展开/held，接管还原因
   * concealTop/concealBottom 归零而回到 'auto' 语义。
   */
  const detachConcealBar = (): void => {
    concealUnsubscribe?.();
    concealUnsubscribe = null;
    concealDeps = null;
    concealRefusals.clear();
    if (!concealMounted) {
      return;
    }
    const row = concealToggle?.parentElement ?? null;
    if (row !== null && row.classList.contains('lightink-reader-chrome-bar-row')) {
      while (row.firstChild !== null) {
        if (row.firstChild === concealToggle) {
          row.removeChild(row.firstChild);
          continue;
        }
        bar.insertBefore(row.firstChild, row);
      }
      row.remove();
    } else {
      concealToggle?.remove();
    }
    stopConcealDismissal();
    concealPanel?.remove();
    concealMounted = false;
    concealToggle = null;
    concealPanel = null;
    concealOpacity = null;
    concealOpacityText = null;
    concealOpacityScale = null;
    concealOpacityValue = null;
    concealCustom = null;
    concealCustomEffectNode = null;
    concealBoss = null;
    concealSceneButtons.clear();
    concealSceneResults.clear();
    concealToggles.clear();
    concealLayoutKey = '';
    concealOpacityDirty = false;
    concealOpacityDragging = false;
    concealTop = 'auto';
    concealBottom = 'auto';
    requestedConcealTop = 'auto';
    delete bar.dataset.concealReaderBarHost;
    bar.style.flexWrap = touchMode ? 'wrap' : '';
    syncDom();
  };

  syncDom();

  if (initialHost !== undefined) {
    attach(initialHost);
  }

  return {
    element,
    bar,
    footer,
    whisper,
    isRevealed: () => revealed && !suppressProgressDock(),
    setProgress,
    setBookmarked,
    setAnnotationBadge,
    pinDocks,
    reveal,
    syncStayRevealed: () => {
      if (stayRevealed()) {
        reveal();
        return;
      }
      syncDom();
      scheduleHide();
    },
    refreshAvailability: () => {
      syncDom();
    },
    syncMarkdownEdit: () => {
      syncDom();
    },
    setConcealZones,
    attachConcealBar,
    detachConcealBar,
    syncConcealBar: () => {
      renderConcealBar();
    },
    dismiss,
    toggle() {
      if (revealed) {
        dismiss();
      } else {
        reveal();
      }
    },
    handleEscape,
    handleSurfaceClick,
    handlePointerMove,
    handlePointerLeave,
    attach,
    detach,
    destroy() {
      destroyed = true;
      clearHideTimer();
      detachDragEnd?.();
      detachDragEnd = null;
      concealUnsubscribe?.();
      concealUnsubscribe = null;
      if (concealMounted) stopConcealDismissal();
      closeMore();
      moreResize?.disconnect();
      deps.onDestroy?.();
      detach();
      element.remove();
      footer.remove();
      whisper.remove();
      revealed = false;
      syncDom();
    },
  };
}
