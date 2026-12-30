/**
 * Reader TOC and typography sheets.
 *
 * The book is the live preview. Common controls stay in the first group
 * while paragraph and measure options can be expanded in the same sheet.
 */

import { createIcon } from '../ui/icons.js';
import { bindToolbarNavigation } from '../ui/toolbar-navigation.js';
import { bindSheetDrag } from '../ui/touch/sheet-drag.js';
import {
  filterOutlineItems,
  lastCurrentOutlineIndex,
  outlineItemIsCurrent,
  outlineSearchKeyAction,
  outlineSearchKeyIsComposing,
  scrollChildIntoScroller,
  type OutlineItem,
  type OutlineLocation,
} from '../outline/outline-model.js';

export {
  filterOutlineItems,
  outlineItemMatchesQuery,
} from '../outline/outline-model.js';
import {
  READER_FONT_FAMILY_PRESETS,
  READER_PAGE_MARGINS,
  READER_PARAGRAPH_SPACINGS,
  READER_TEXT_ALIGNS,
  readerFontScaleSteps,
  readerFontSizeLabel,
  type ReaderFontFamilyPreset,
  type ReaderPageMargin,
  type ReaderParagraphSpacing,
  type ReaderTextAlign,
  type ReaderTypography,
} from './reader-typography.js';
import type { ReaderFlowLayout } from './reader-layout.js';
import { READER_THEMES, READER_THEME_INLINE_VARS, type ReaderThemeId } from './reader-theme.js';
import {
  COMIC_STRIP_GAPS,
  COMIC_STRIP_WIDTHS,
  type ComicPreferences,
  type ComicStripGap,
  type ComicStripWidth,
} from './comic-preferences.js';
import type {
  PdfEyeFilter,
  PdfFitMode,
  PdfRotation,
  PdfViewMode,
} from './pdf-prefs.js';
import { PDF_THUMB_MAX_EDGE } from './formats/pdf.js';
import { observeLoadMore } from './search-panel.js';

export const READER_TYPE_LINE_HEIGHTS = [1.5, 1.65, 1.8, 2] as const;
export const READER_TYPE_MEASURE_REMS = [16, 18, 22, 26, 32] as const;

/**
 * 字族分段控件的段序：原文 / 宋体 / 黑体 / 等宽。
 */
export const READER_FONT_SEGMENT_ORDER: readonly ReaderFontFamilyPreset[] = [
  'body',
  'serif',
  'sans',
  'mono',
];

/** IME-safe debounce for the contents search box. */
export const READER_TOC_SEARCH_DEBOUNCE_MS = 200;
/** Above this many visible rows the contents sheet renders in batches. */
export const READER_TOC_BATCH_THRESHOLD = 500;
/** Rows painted per batch (first paint plus each scroll-append). */
export const READER_TOC_RENDER_BATCH = 200;

const READER_SHEET_HANDLE_CLASS = 'lightink-reader-sheet-handle';

function takeSheetHandle(panel: HTMLElement): HTMLElement | null {
  return panel.querySelector<HTMLElement>(`.${READER_SHEET_HANDLE_CLASS}`);
}

function restoreSheetHandle(panel: HTMLElement, handle: HTMLElement | null): void {
  if (handle === null || handle.parentElement === panel) {
    return;
  }
  panel.insertBefore(handle, panel.firstChild);
}

/**
 * Format gate for the typography sheet: flow gets every control, pdf keeps
 * only theme, comic maps existing comic preferences.
 * Anything unrecognized falls back to the full flow sheet.
 */
export type ReaderTypographyFormatKind = 'flow' | 'pdf' | 'comic';

/** Existing comic capabilities injected by the reader; the sheet adds none. */
export interface ReaderTypographyComicControls {
  readonly preferences: ComicPreferences;
  readonly onPreferences: (patch: Partial<ComicPreferences>) => void;
}

/** R6: PDF typography/view capabilities injected by the reader. */
export interface ReaderTypographyPdfControls {
  readonly scalePercent: number;
  readonly fitMode: PdfFitMode;
  readonly viewMode: PdfViewMode;
  readonly effectiveViewMode?: PdfViewMode;
  readonly rotation: PdfRotation;
  readonly filter: PdfEyeFilter;
  readonly canZoomIn?: boolean;
  readonly canZoomOut?: boolean;
  readonly onZoomIn: () => void;
  readonly onZoomOut: () => void;
  readonly onResetScale: () => void;
  readonly onFitMode: (mode: 'width' | 'page') => void;
  readonly onViewMode: (mode: PdfViewMode) => void;
  readonly onRotateCw: () => void;
  readonly onFilter: (filter: PdfEyeFilter) => void;
}

export interface ReaderChromePanelComicCopy {
  direction: string;
  spread: string;
  /** Host copy may still send the v2 key; the sheet treats it as strip. */
  vertical: string;
  strip?: string;
  paged: string;
  leftToRight: string;
  rightToLeft: string;
  singlePage: string;
  doublePage: string;
  autoPage?: string;
  spreadOffset?: string;
  coverAlone?: string;
  coverPaired?: string;
  fit?: string;
  fitWidth: string;
  fitScreen?: string;
  fitHeight?: string;
  fitOriginal?: string;
  cropMargins?: string;
  keepMargins?: string;
  margins?: string;
  stripWidth?: string;
  stripGap?: string;
}

export interface ReaderChromePanelCopy {
  tocTitle: string;
  tocEmpty: string;
  tocSearch?: string;
  tocEmptySearch?: string;
  tocSearchCount?: string;
  /** 标题行右侧的章节总数（{n} 占位），缺省不显示。 */
  tocCount?: string;
  /** PDF 目录：大纲 / 缩略图切换。 */
  tocOutline?: string;
  tocThumbs?: string;
  /** 缩略图页码（{n} 占位）。 */
  tocPage?: string;
  /** 标题行右侧的页总数（{n} 占位），缩略图模式用。 */
  tocPages?: string;
  typeTitle: string;
  close?: string;
  moreLayout?: string;
  theme: string;
  size: string;
  font: string;
  lineHeight: string;
  measure: string;
  layout: string;
  paginated: string;
  scroll: string;
  smaller: string;
  larger: string;
  fonts: Readonly<Record<ReaderFontFamilyPreset, string>>;
  lineHeights: readonly string[];
  measures: readonly string[];
  themes: Readonly<Record<ReaderThemeId, string>>;
  comic?: Readonly<ReaderChromePanelComicCopy>;
}

/** Labels mirror the comic toolbar wording in formats/cbz.ts. */
export function defaultReaderChromePanelComicCopy(): ReaderChromePanelComicCopy {
  return {
    direction: '方向',
    spread: '页面',
    vertical: '连续条',
    strip: '连续条',
    paged: '横向翻页',
    leftToRight: '从左到右',
    rightToLeft: '从右到左',
    singlePage: '单页',
    doublePage: '双页',
    fit: '适配',
    fitWidth: '适合宽度',
    fitScreen: '适合屏幕',
    fitHeight: '适合高度',
    fitOriginal: '原图',
    cropMargins: '裁白边',
    keepMargins: '保留边距',
    margins: '边距',
  };
}

export function defaultReaderChromePanelCopy(): ReaderChromePanelCopy {
  return {
    tocTitle: '目录',
    tocEmpty: '暂无目录',
    tocSearch: '搜索',
    tocEmptySearch: '没有匹配的条目',
    tocSearchCount: '{n} 条匹配',
    tocCount: '{n} 章',
    tocOutline: '大纲',
    tocThumbs: '缩略图',
    tocPage: '第 {n} 页',
    tocPages: '{n} 页',
    typeTitle: '排版',
    close: '关闭',
    moreLayout: '段落与页边距',
    theme: '纸张',
    size: '字号',
    font: '字体',
    lineHeight: '行距',
    measure: '行长',
    layout: '版式',
    paginated: '翻页',
    scroll: '滚动',
    smaller: '缩小',
    larger: '放大',
    fonts: {
      body: '原文',
      sans: '黑体',
      serif: '宋体',
      mono: '等宽',
    },
    lineHeights: ['紧', '适中', '宽松', '更宽'],
    measures: ['更窄', '窄', '适中', '宽', '更宽'],
    themes: {
      white: '宣纸白',
      sepia: '暖羊皮',
      gray: '石墨灰',
      night: '静夜',
    },
    comic: defaultReaderChromePanelComicCopy(),
  };
}

let tocSearchSeq = 0;

const tocPanelTeardown = new WeakMap<HTMLElement, () => void>();

function formatOutlineSearchCount(template: string, count: number): string {
  return template.replace(/\{n\}/g, String(count));
}

export type ReaderTocMode = 'outline' | 'thumbs';

/** PDF 目录缩略图：页数、当前页、按需预览、点选跳页。 */
export interface ReaderTocPdfPages {
  readonly totalPages: number;
  readonly page: number;
  readonly preview: (
    page: number,
    canvas: HTMLCanvasElement,
    cssEdge?: number,
    dpr?: number,
  ) => Promise<boolean>;
  readonly cancelPreview?: (canvas: HTMLCanvasElement) => void;
  readonly onSelectPage: (page: number) => void;
}

/** Canvas starts hidden so clientWidth is 0; measure the visible thumb frame. */
function measureTocThumbCssEdge(button: HTMLButtonElement): number {
  const frame = button.querySelector<HTMLElement>('.lightink-reader-toc-thumb-frame');
  const width = frame?.clientWidth ?? 0;
  const height = frame?.clientHeight ?? 0;
  const edge = Math.max(width, height);
  return edge > 0 ? edge : PDF_THUMB_MAX_EDGE;
}

function resolveReaderTocMode(
  pdfPages: ReaderTocPdfPages | null,
  outlineCount: number,
  remembered: string | undefined,
): ReaderTocMode {
  if (pdfPages === null) {
    return 'outline';
  }
  if (remembered === 'outline' || remembered === 'thumbs') {
    return remembered;
  }
  return outlineCount === 0 ? 'thumbs' : 'outline';
}

export function fillReaderTocPanel(
  panel: HTMLElement,
  items: readonly OutlineItem[],
  copy: ReaderChromePanelCopy,
  current: OutlineLocation,
  onSelect: (item: OutlineItem) => void,
  onDismiss?: () => void,
  pdfPages?: ReaderTocPdfPages | null,
): void {
  let outlineQuery =
    panel.querySelector<HTMLInputElement>('.lightink-reader-toc-search')?.value ?? '';
  const rememberedMode = panel.dataset.readerTocMode;
  tocPanelTeardown.get(panel)?.();
  tocPanelTeardown.delete(panel);
  const sheetHandle = takeSheetHandle(panel);
  panel.replaceChildren();
  restoreSheetHandle(panel, sheetHandle);
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', copy.tocTitle);

  const pages =
    pdfPages !== null &&
    pdfPages !== undefined &&
    Number.isFinite(pdfPages.totalPages) &&
    pdfPages.totalPages > 0
      ? pdfPages
      : null;
  let mode = resolveReaderTocMode(pages, items.length, rememberedMode);
  if (pages !== null) {
    panel.dataset.readerTocMode = mode;
  } else {
    delete panel.dataset.readerTocMode;
  }

  const head = document.createElement('div');
  head.className = 'lightink-reader-toc-head';
  const heading = document.createElement('h2');
  heading.className = 'lightink-reader-chrome-panel-title';
  heading.textContent = copy.tocTitle;
  head.appendChild(heading);
  const count = document.createElement('span');
  count.className = 'lightink-reader-toc-count';
  const syncCount = (): void => {
    if (mode === 'thumbs' && pages !== null && copy.tocPages !== undefined) {
      count.textContent = formatOutlineSearchCount(copy.tocPages, pages.totalPages);
      if (count.parentElement !== head) {
        head.appendChild(count);
      }
      return;
    }
    if (items.length > 0 && copy.tocCount !== undefined) {
      count.textContent = formatOutlineSearchCount(copy.tocCount, items.length);
      if (count.parentElement !== head) {
        head.appendChild(count);
      }
      return;
    }
    count.remove();
  };
  syncCount();
  if (onDismiss) head.append(readerPanelClose(copy, onDismiss));
  panel.appendChild(head);

  let bodyTeardown: () => void = () => undefined;
  const keepNodes = new Set<HTMLElement>();
  keepNodes.add(head);
  if (sheetHandle !== null) {
    keepNodes.add(sheetHandle);
  }

  const clearBody = (): void => {
    const search = panel.querySelector<HTMLInputElement>('.lightink-reader-toc-search');
    if (search !== null) {
      outlineQuery = search.value;
    }
    bodyTeardown();
    bodyTeardown = () => undefined;
    for (const node of [...panel.children]) {
      if (node instanceof HTMLElement && keepNodes.has(node)) {
        continue;
      }
      node.remove();
    }
  };

  const paintOutline = (): void => {
    if (items.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'lightink-reader-chrome-panel-empty';
      empty.textContent = copy.tocEmpty;
      panel.appendChild(empty);
      return;
    }
    const listId = `lightink-reader-toc-list-${(tocSearchSeq += 1)}`;
    const search = document.createElement('input');
    search.type = 'search';
    search.dataset.tip = '';
    search.className = 'lightink-reader-toc-search';
    search.autocomplete = 'off';
    search.placeholder = copy.tocSearch ?? '搜索';
    search.setAttribute('role', 'combobox');
    search.setAttribute('aria-autocomplete', 'list');
    search.setAttribute('aria-expanded', 'true');
    search.setAttribute('aria-controls', listId);
    search.setAttribute('aria-label', copy.tocSearch ?? copy.tocTitle);
    search.value = outlineQuery;
    search.addEventListener('click', (event) => event.stopPropagation());
    search.addEventListener('pointerdown', (event) => event.stopPropagation());
    const field = document.createElement('div');
    field.className = 'lightink-reader-toc-field';
    field.append(createIcon(document, 'search'), search);
    panel.appendChild(field);
    const live = document.createElement('div');
    live.className = 'lightink-reader-toc-live';
    live.setAttribute('aria-live', 'polite');
    panel.appendChild(live);
    const list = document.createElement('nav');
    list.id = listId;
    list.className = 'lightink-reader-toc-list';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', copy.tocTitle);
    panel.appendChild(list);

    let visibleItems: OutlineItem[] = [];
    let activeIndex = 0;
    let renderedCount = 0;
    let loadMoreSentinel: HTMLElement | null = null;
    let disconnectLoadMore: () => void = () => undefined;

    const optionButtons = (): HTMLButtonElement[] =>
      [...list.querySelectorAll<HTMLButtonElement>('.lightink-reader-toc-item')];

    const setActive = (index: number, scroll: boolean): void => {
      const buttons = optionButtons();
      if (buttons.length === 0) {
        activeIndex = -1;
        search.removeAttribute('aria-activedescendant');
        return;
      }
      activeIndex = Math.max(0, Math.min(index, buttons.length - 1));
      buttons.forEach((button, optionIndex) => {
        const selected = optionIndex === activeIndex;
        button.classList.toggle('is-active', selected);
        button.setAttribute('aria-selected', selected ? 'true' : 'false');
      });
      const active = buttons[activeIndex]!;
      search.setAttribute('aria-activedescendant', active.id);
      if (scroll) {
        scrollChildIntoScroller(list, active);
      }
    };

    const buildItemButton = (item: OutlineItem, index: number): HTMLButtonElement => {
      const button = document.createElement('button');
      button.type = 'button';
      button.id = `${listId}-opt-${index}`;
      button.className = 'lightink-reader-toc-item';
      button.setAttribute('role', 'option');
      button.dataset.outlineLevel = String(item.level);
      button.style.setProperty('--lightink-reader-toc-level', String(Math.max(0, item.level - 1)));
      button.textContent = item.text;
      if (outlineItemIsCurrent(item, current)) {
        button.setAttribute('aria-current', 'location');
        button.classList.add('is-current');
      }
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        onSelect(item);
      });
      return button;
    };

    const renderNextBatch = (): void => {
      if (loadMoreSentinel === null || renderedCount >= visibleItems.length) {
        return;
      }
      const nextCount = Math.min(renderedCount + READER_TOC_RENDER_BATCH, visibleItems.length);
      for (let index = renderedCount; index < nextCount; index += 1) {
        list.insertBefore(buildItemButton(visibleItems[index]!, index), loadMoreSentinel);
      }
      renderedCount = nextCount;
      if (renderedCount >= visibleItems.length) {
        disconnectLoadMore();
        disconnectLoadMore = () => undefined;
        loadMoreSentinel.remove();
        loadMoreSentinel = null;
      }
    };

    const appendLoadMoreSentinel = (): void => {
      const sentinel = document.createElement('div');
      sentinel.className = 'lightink-reader-toc-load-more';
      sentinel.setAttribute('aria-hidden', 'true');
      list.appendChild(sentinel);
      loadMoreSentinel = sentinel;
      disconnectLoadMore = observeLoadMore(list, sentinel, renderNextBatch);
    };

    const paintItems = (query: string): void => {
      disconnectLoadMore();
      disconnectLoadMore = () => undefined;
      loadMoreSentinel = null;
      list.replaceChildren();
      const visible = filterOutlineItems(items, query);
      visibleItems = visible;
      if (visible.length === 0) {
        renderedCount = 0;
        const empty = document.createElement('p');
        empty.className = 'lightink-reader-chrome-panel-empty';
        empty.textContent = copy.tocEmptySearch ?? copy.tocEmpty;
        list.appendChild(empty);
        live.textContent = copy.tocEmptySearch ?? copy.tocEmpty;
        search.removeAttribute('aria-activedescendant');
        activeIndex = -1;
        return;
      }
      live.textContent = formatOutlineSearchCount(copy.tocSearchCount ?? '{n}', visible.length);
      const currentIndex = lastCurrentOutlineIndex(visible, current);
      const baseCount =
        visible.length > READER_TOC_BATCH_THRESHOLD ? READER_TOC_RENDER_BATCH : visible.length;
      // The first paint must cover the current row; otherwise is-current is never
      // rendered and setActive clamps to the rendered prefix, so highlight,
      // aria-activedescendant and the open-scroll all land on the wrong row.
      const coverCurrent =
        currentIndex >= 0
          ? Math.ceil((currentIndex + 1) / READER_TOC_RENDER_BATCH) * READER_TOC_RENDER_BATCH
          : 0;
      renderedCount = Math.min(visible.length, Math.max(baseCount, coverCurrent));
      for (let index = 0; index < renderedCount; index += 1) {
        list.appendChild(buildItemButton(visible[index]!, index));
      }
      if (renderedCount < visible.length) {
        appendLoadMoreSentinel();
      }
      setActive(
        currentIndex >= 0 ? currentIndex : 0,
        query.trim() === '' && panel.hidden !== true,
      );
    };

    // IME-safe debounce (bindImeSafeQuery pattern): composition never paints;
    // compositionend paints immediately, steady typing repaints after the pause.
    // paintNow also cancels a pending debounce so Escape-clear cannot be undone.
    let searchComposing = false;
    let skipTrailingInput = false;
    let searchDebounce: ReturnType<typeof setTimeout> | null = null;

    const paintNow = (query: string): void => {
      if (searchDebounce !== null) {
        clearTimeout(searchDebounce);
        searchDebounce = null;
      }
      paintItems(query);
    };

    search.addEventListener('compositionstart', () => {
      searchComposing = true;
      skipTrailingInput = false;
    });
    search.addEventListener('compositionend', () => {
      searchComposing = false;
      skipTrailingInput = true;
      paintNow(search.value);
      setTimeout(() => {
        skipTrailingInput = false;
      }, 0);
    });
    search.addEventListener('input', (event) => {
      if (skipTrailingInput) {
        skipTrailingInput = false;
        return;
      }
      if (searchComposing || (event instanceof InputEvent && event.isComposing)) {
        return;
      }
      if (searchDebounce !== null) {
        clearTimeout(searchDebounce);
        searchDebounce = null;
      }
      const query = search.value;
      if (query.trim() === '') {
        paintItems(query);
        return;
      }
      searchDebounce = setTimeout(() => {
        searchDebounce = null;
        paintItems(query);
      }, READER_TOC_SEARCH_DEBOUNCE_MS);
    });

    search.addEventListener('keydown', (event) => {
      const action = outlineSearchKeyAction(
        event.key,
        search.value,
        outlineSearchKeyIsComposing(event),
      );
      if (action === null) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (action.kind === 'clear') {
        search.value = '';
        paintNow('');
        return;
      }
      if (action.kind === 'dismiss') {
        onDismiss?.();
        return;
      }
      if (action.kind === 'move') {
        setActive(activeIndex + action.delta, true);
        return;
      }
      if (action.kind === 'select') {
        const item = visibleItems[activeIndex];
        if (item !== undefined) {
          onSelect(item);
        }
      }
    });
    paintItems(outlineQuery);
    bodyTeardown = () => {
      if (searchDebounce !== null) {
        clearTimeout(searchDebounce);
        searchDebounce = null;
      }
      disconnectLoadMore();
      disconnectLoadMore = () => undefined;
    };
  };

  const paintThumbs = (): void => {
    if (pages === null) {
      return;
    }
    const total = Math.max(1, Math.floor(pages.totalPages));
    const currentPage = Math.min(total, Math.max(1, Math.floor(pages.page) || 1));
    const listId = `lightink-reader-toc-thumbs-${(tocSearchSeq += 1)}`;
    const list = document.createElement('nav');
    list.id = listId;
    list.className = 'lightink-reader-toc-list is-thumbs';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', copy.tocThumbs ?? copy.tocTitle);
    panel.appendChild(list);

    let renderedCount = 0;
    let loadMoreSentinel: HTMLElement | null = null;
    let disconnectLoadMore: () => void = () => undefined;
    let thumbGen = 0;
    let thumbObserver: IntersectionObserver | null = null;
    const drawTimers = new Set<ReturnType<typeof setTimeout>>();
    const drawTimerByButton = new WeakMap<HTMLButtonElement, ReturnType<typeof setTimeout>>();

    const pageLabel = (page: number): string =>
      formatOutlineSearchCount(copy.tocPage ?? '{n}', page);

    const markCurrent = (page: number): void => {
      for (const button of list.querySelectorAll<HTMLButtonElement>('.lightink-reader-toc-thumb')) {
        const selected = Number(button.dataset.readerTocPage) === page;
        button.classList.toggle('is-current', selected);
        if (selected) {
          button.setAttribute('aria-current', 'page');
        } else {
          button.removeAttribute('aria-current');
        }
      }
    };

    const clearDrawTimer = (button: HTMLButtonElement): void => {
      const timer = drawTimerByButton.get(button);
      if (timer === undefined) {
        return;
      }
      clearTimeout(timer);
      drawTimers.delete(timer);
      drawTimerByButton.delete(button);
    };

    const bumpThumbAttempt = (button: HTMLButtonElement): string => {
      const next = String((Number(button.dataset.thumbAttempt) || 0) + 1);
      button.dataset.thumbAttempt = next;
      return next;
    };

    const cancelThumb = (button: HTMLButtonElement): void => {
      clearDrawTimer(button);
      bumpThumbAttempt(button);
      const canvas = button.querySelector('canvas');
      if (canvas !== null) {
        pages.cancelPreview?.(canvas);
      }
    };

    const drawThumb = async (button: HTMLButtonElement): Promise<void> => {
      const gen = thumbGen;
      if (button.dataset.thumbState === 'ready' || button.dataset.thumbState === 'drawing') {
        return;
      }
      const page = Number(button.dataset.readerTocPage);
      const canvas = button.querySelector('canvas');
      if (!Number.isFinite(page) || canvas === null) {
        return;
      }
      const attempt = bumpThumbAttempt(button);
      button.dataset.thumbState = 'drawing';
      const cssEdge = measureTocThumbCssEdge(button);
      const dpr = typeof window !== 'undefined' ? window.devicePixelRatio : undefined;
      let ok = false;
      try {
        ok = await pages.preview(page, canvas, cssEdge, dpr);
      } catch {
        ok = false;
      }
      if (gen !== thumbGen || button.dataset.thumbAttempt !== attempt) {
        return;
      }
      button.dataset.thumbState = ok ? 'ready' : 'failed';
      button.classList.toggle('is-failed', !ok);
      canvas.hidden = !ok;
    };

    const scheduleDraw = (button: HTMLButtonElement): void => {
      if (button.dataset.thumbState !== 'pending' || drawTimerByButton.has(button)) {
        return;
      }
      const gen = thumbGen;
      const timer = setTimeout(() => {
        drawTimers.delete(timer);
        drawTimerByButton.delete(button);
        if (gen !== thumbGen) {
          return;
        }
        void drawThumb(button);
      }, 0);
      drawTimers.add(timer);
      drawTimerByButton.set(button, timer);
    };

    const watchThumbs = (buttons: readonly HTMLButtonElement[]): void => {
      if (typeof IntersectionObserver === 'undefined') {
        const around = Math.min(total, Math.max(1, Math.floor(pages.page) || 1));
        for (const button of buttons) {
          const page = Number(button.dataset.readerTocPage);
          if (page >= around - 2 && page <= around + 6) {
            scheduleDraw(button);
          }
        }
        return;
      }
      if (thumbObserver === null) {
        thumbObserver = new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              const target = entry.target;
              if (!(target instanceof HTMLButtonElement)) {
                continue;
              }
              if (!entry.isIntersecting) {
                if (target.dataset.thumbState === 'drawing') {
                  cancelThumb(target);
                  target.dataset.thumbState = 'cancelled';
                } else {
                  clearDrawTimer(target);
                }
                continue;
              }
              if (
                target.dataset.thumbState === 'ready' ||
                target.dataset.thumbState === 'failed' ||
                target.dataset.thumbState === 'drawing'
              ) {
                continue;
              }
              if (target.dataset.thumbState === 'cancelled') {
                target.dataset.thumbState = 'pending';
              }
              scheduleDraw(target);
            }
          },
          { root: list, rootMargin: '80px' },
        );
      }
      for (const button of buttons) {
        thumbObserver.observe(button);
      }
    };

    const buildThumbButton = (page: number): HTMLButtonElement => {
      const button = document.createElement('button');
      button.type = 'button';
      button.id = `${listId}-p-${page}`;
      button.className = 'lightink-reader-toc-thumb';
      button.setAttribute('role', 'option');
      button.dataset.readerTocPage = String(page);
      button.dataset.thumbState = 'pending';
      button.setAttribute('aria-label', pageLabel(page));
      const frame = document.createElement('span');
      frame.className = 'lightink-reader-toc-thumb-frame';
      frame.setAttribute('aria-hidden', 'true');
      const canvas = document.createElement('canvas');
      canvas.hidden = true;
      frame.appendChild(canvas);
      const label = document.createElement('span');
      label.className = 'lightink-reader-toc-thumb-label';
      label.textContent = pageLabel(page);
      button.append(frame, label);
      if (page === currentPage) {
        button.classList.add('is-current');
        button.setAttribute('aria-current', 'page');
      }
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        markCurrent(page);
        pages.onSelectPage(page);
      });
      return button;
    };

    const renderNextBatch = (): void => {
      if (loadMoreSentinel === null || renderedCount >= total) {
        return;
      }
      const nextCount = Math.min(renderedCount + READER_TOC_RENDER_BATCH, total);
      const added: HTMLButtonElement[] = [];
      for (let index = renderedCount; index < nextCount; index += 1) {
        const button = buildThumbButton(index + 1);
        list.insertBefore(button, loadMoreSentinel);
        added.push(button);
      }
      renderedCount = nextCount;
      watchThumbs(added);
      if (renderedCount >= total) {
        disconnectLoadMore();
        disconnectLoadMore = () => undefined;
        loadMoreSentinel.remove();
        loadMoreSentinel = null;
      }
    };

    const currentIndex = currentPage - 1;
    const baseCount = total > READER_TOC_BATCH_THRESHOLD ? READER_TOC_RENDER_BATCH : total;
    const coverCurrent = Math.ceil((currentIndex + 1) / READER_TOC_RENDER_BATCH) * READER_TOC_RENDER_BATCH;
    renderedCount = Math.min(total, Math.max(baseCount, coverCurrent));
    const firstBatch: HTMLButtonElement[] = [];
    for (let index = 0; index < renderedCount; index += 1) {
      const button = buildThumbButton(index + 1);
      list.appendChild(button);
      firstBatch.push(button);
    }
    if (renderedCount < total) {
      const sentinel = document.createElement('div');
      sentinel.className = 'lightink-reader-toc-load-more';
      sentinel.setAttribute('aria-hidden', 'true');
      list.appendChild(sentinel);
      loadMoreSentinel = sentinel;
      disconnectLoadMore = observeLoadMore(list, sentinel, renderNextBatch);
    }
    watchThumbs(firstBatch);
    const currentButton = list.querySelector<HTMLElement>('.lightink-reader-toc-thumb.is-current');
    if (currentButton !== null && panel.hidden !== true) {
      scrollChildIntoScroller(list, currentButton);
    }

    bodyTeardown = () => {
      thumbGen += 1;
      for (const button of list.querySelectorAll<HTMLButtonElement>('.lightink-reader-toc-thumb')) {
        if (button.dataset.thumbState === 'drawing') {
          cancelThumb(button);
          button.dataset.thumbState = 'cancelled';
        } else {
          clearDrawTimer(button);
        }
      }
      for (const timer of drawTimers) {
        clearTimeout(timer);
      }
      drawTimers.clear();
      thumbObserver?.disconnect();
      thumbObserver = null;
      disconnectLoadMore();
      disconnectLoadMore = () => undefined;
    };
  };

  const paintBody = (): void => {
    clearBody();
    syncCount();
    if (mode === 'thumbs' && pages !== null) {
      paintThumbs();
      return;
    }
    paintOutline();
  };

  if (pages !== null) {
    const modes = document.createElement('div');
    modes.className = 'lightink-reader-toc-modes';
    modes.setAttribute('role', 'group');
    modes.setAttribute('aria-label', copy.tocTitle);
    const addMode = (kind: ReaderTocMode, label: string): void => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'lightink-reader-toc-mode';
      button.dataset.tocMode = kind;
      button.textContent = label;
      button.setAttribute('aria-pressed', kind === mode ? 'true' : 'false');
      button.classList.toggle('is-active', kind === mode);
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (kind === mode) {
          return;
        }
        mode = kind;
        panel.dataset.readerTocMode = kind;
        for (const item of modes.querySelectorAll<HTMLButtonElement>('.lightink-reader-toc-mode')) {
          const selected = item.dataset.tocMode === kind;
          item.classList.toggle('is-active', selected);
          item.setAttribute('aria-pressed', selected ? 'true' : 'false');
        }
        paintBody();
      });
      modes.appendChild(button);
    };
    addMode('outline', copy.tocOutline ?? '大纲');
    addMode('thumbs', copy.tocThumbs ?? '缩略图');
    panel.appendChild(modes);
    keepNodes.add(modes);
  }

  paintBody();
  tocPanelTeardown.set(panel, () => {
    bodyTeardown();
    bodyTeardown = () => undefined;
  });
}

function readerPanelClose(copy: ReaderChromePanelCopy, dismiss: () => void): HTMLButtonElement {
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'lightink-reader-panel-close';
  close.title = copy.close ?? 'Close';
  close.setAttribute('aria-label', close.title);
  close.append(createIcon(document, 'close'));
  close.addEventListener('click', (event) => {
    event.stopPropagation();
    dismiss();
  });
  return close;
}

let readerTypePanelSeq = 0;

/** Keep the current item visible without summoning the on-screen keyboard. */
export function activateReaderTocPanel(panel: HTMLElement): void {
  const list = panel.querySelector<HTMLElement>('.lightink-reader-toc-list');
  const target =
    list?.querySelector<HTMLElement>('.lightink-reader-toc-item.is-active') ??
    list?.querySelector<HTMLElement>('.is-current');
  if (list !== null && list !== undefined && target !== null && target !== undefined) {
    scrollChildIntoScroller(list, target);
  }
  const search = panel.querySelector<HTMLInputElement>('.lightink-reader-toc-search');
  if (isTouchReaderChrome()) {
    panel.tabIndex = -1;
    panel.focus({ preventScroll: true });
    return;
  }
  if (search === null || typeof search.focus !== 'function') {
    panel.querySelector<HTMLElement>('.lightink-reader-panel-close')?.focus({ preventScroll: true });
    return;
  }
  try {
    search.focus({ preventScroll: true });
  } catch {
    search.focus();
  }
}

export function fillReaderTypographyPanel(
  panel: HTMLElement,
  typography: ReaderTypography,
  theme: ReaderThemeId,
  copy: ReaderChromePanelCopy,
  onTypography: (patch: Partial<ReaderTypography>) => void,
  onTheme: (next: ReaderThemeId) => void,
  onSize: (direction: 'in' | 'out') => void,
  layout: ReaderFlowLayout = 'paginated',
  onLayout: (next: ReaderFlowLayout) => void = () => undefined,
  formatKind: ReaderTypographyFormatKind = 'flow',
  comic: ReaderTypographyComicControls | null = null,
  pdf: ReaderTypographyPdfControls | null = null,
  onDismiss?: () => void,
): void {
  const sheetHandle = takeSheetHandle(panel);
  panel.replaceChildren();
  restoreSheetHandle(panel, sheetHandle);
  panel.classList.add('lightink-reader-type-sheet');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', copy.typeTitle);

  // Undecidable formats fall back to the full flow sheet rather than hiding
  // controls the reader might need; comic needs its injected capabilities.
  const kind: ReaderTypographyFormatKind =
    formatKind === 'pdf' || (formatKind === 'comic' && comic !== null) ? formatKind : 'flow';

  panel.dataset.readerFormat = kind;
  const headingRow = document.createElement('div');
  headingRow.className = 'lightink-reader-type-head';
  const heading = document.createElement('h2');
  heading.className = 'lightink-reader-chrome-panel-title';
  heading.textContent = copy.typeTitle;
  headingRow.append(heading);
  if (onDismiss) headingRow.append(readerPanelClose(copy, onDismiss));
  panel.append(headingRow);
  if (kind === 'comic' && comic !== null) {
    fillComicTypographySections(panel, copy, comic);
    return;
  }
  const flowOnly = kind === 'flow';
  const english = copy.layout === 'Layout' || copy.theme === 'Paper';
  panel.toggleAttribute('data-long-labels', english);

  if (flowOnly) {
    appendSizeSection(panel, typography, copy, onSize, onTypography);
  } else if (kind === 'pdf' && pdf !== null) {
    appendPdfTypographySections(panel, pdf, english);
  }

  const themeSection = section(copy.theme, 'theme', flowOnly);
  const swatches = document.createElement('div');
  swatches.className = 'lightink-reader-theme-swatches';
  swatches.setAttribute('role', 'radiogroup');
  swatches.setAttribute('aria-label', copy.theme);
  for (const preset of READER_THEMES) {
    const swatch = document.createElement('button');
    swatch.type = 'button';
    swatch.className = 'lightink-reader-theme-swatch';
    swatch.dataset.readerTheme = preset.id;
    swatch.setAttribute('role', 'radio');
    swatch.tabIndex = preset.id === theme ? 0 : -1;
    swatch.setAttribute('aria-checked', preset.id === theme ? 'true' : 'false');
    swatch.setAttribute('aria-label', copy.themes[preset.id]);
    swatch.title = copy.themes[preset.id];
    swatch.style.setProperty('--lightink-reader-swatch-page', preset.page);
    swatch.style.setProperty('--lightink-reader-swatch-ink', preset.ink);
    swatch.classList.toggle('is-active', preset.id === theme);
    const page = document.createElement('span');
    page.className = 'lightink-reader-theme-page';
    page.setAttribute('aria-hidden', 'true');
    const specimen = document.createElement('span');
    specimen.className = 'lightink-reader-theme-specimen';
    specimen.textContent = 'Aa';
    page.appendChild(specimen);
    if (preset.id === theme) page.append(createIcon(document, 'check'));
    const name = document.createElement('span');
    name.className = 'lightink-reader-theme-swatch-name';
    name.textContent = copy.themes[preset.id];
    swatch.append(page, name);
    swatch.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      onTheme(preset.id);
    });
    swatches.appendChild(swatch);
  }
  swatches.addEventListener('keydown', (event) => {
    const choices = Array.from(swatches.querySelectorAll('button'));
    const start = choices.indexOf(document.activeElement as HTMLButtonElement);
    const delta = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1
      : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : 0;
    if (start < 0 || delta === 0) return;
    event.preventDefault();
    event.stopPropagation();
    const next = choices[(start + delta + choices.length) % choices.length];
    next?.focus({ preventScroll: true });
    next?.click();
  });
  themeSection.appendChild(swatches);
  panel.appendChild(themeSection);

  if (!flowOnly) {
    return;
  }

  appendFontSection(panel, typography, copy, onTypography);

  const layoutSection = section(copy.layout, 'layout', true);
  const modes = document.createElement('div');
  modes.className = 'lightink-reader-type-modes';
  modes.setAttribute('role', 'group');
  modes.setAttribute('aria-label', copy.layout);
  modes.append(
    modeCard(copy.paginated, 'paginated', layout === 'paginated', () => onLayout('paginated')),
    modeCard(copy.scroll, 'scroll', layout === 'scroll', () => onLayout('scroll')),
  );
  layoutSection.appendChild(modes);
  panel.appendChild(layoutSection);

  panel.appendChild(
    sliderRow(
      copy.lineHeight,
      'spacing',
      READER_TYPE_LINE_HEIGHTS.map((lineHeight, index) => ({
        label: copy.lineHeights[index] ?? String(lineHeight),
        selected: typography.lineHeight === lineHeight,
        apply: () => onTypography({ lineHeight }),
      })),
    ),
  );
  const details = document.createElement('div');
  details.id = 'lightink-reader-layout-options-' + ++readerTypePanelSeq;
  details.className = 'lightink-reader-layout-options';
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'lightink-reader-layout-toggle';
  more.dataset.typeAction = 'details';
  more.textContent = copy.moreLayout ?? (english ? 'Paragraphs and margins' : '段落与页边距');
  more.append(createIcon(document, 'chevronRight'));
  more.setAttribute('aria-controls', details.id);
  const expand = (expanded: boolean): void => {
    details.hidden = !expanded;
    more.setAttribute('aria-expanded', String(expanded));
    panel.dataset.layoutOptions = String(expanded);
  };
  expand(panel.dataset.layoutOptions === 'true');
  more.addEventListener('click', () => {
    expand(details.hidden);
    if (!details.hidden) {
      // Reveal the new controls within the sheet without scrolling the book.
      const height = more.offsetHeight + details.offsetHeight;
      const available = panel.clientHeight - headingRow.offsetHeight - 16;
      panel.scrollTop += Math.max(0, details.getBoundingClientRect().bottom
        - panel.getBoundingClientRect().bottom + 16 - Math.max(0, height - available));
    }
  });
  panel.append(more, details);
  details.appendChild(
    sliderRow(
      copy.measure,
      'measure',
      READER_TYPE_MEASURE_REMS.map((measureRem, index) => ({
        label: copy.measures[index] ?? String(measureRem),
        selected: typography.measureRem === measureRem,
        apply: () => onTypography({ measureRem }),
      })),
    ),
  );
  appendFlowExtraTypographySections(details, typography, onTypography, english);
}

function segmentedSection(
  label: string,
  kind: string,
  choices: readonly {
    readonly id: string;
    readonly label: string;
    readonly selected: boolean;
    readonly apply: () => void;
    readonly dataAttr?: readonly [string, string];
  }[],
  compactRow = false,
): HTMLElement {
  const block = section(label, kind);
  if (compactRow) {
    block.classList.add('lightink-reader-type-row');
  }
  const group = document.createElement('div');
  group.className = 'lightink-reader-type-modes lightink-reader-type-segmented';
  bindToolbarNavigation(group);
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  for (const choice of choices) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'lightink-reader-type-choice lightink-reader-type-seg-btn';
    button.textContent = choice.label;
    button.setAttribute('aria-pressed', choice.selected ? 'true' : 'false');
    button.classList.toggle('is-active', choice.selected);
    if (choice.dataAttr !== undefined) {
      button.dataset[choice.dataAttr[0]] = choice.dataAttr[1];
    }
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      choice.apply();
    });
    group.appendChild(button);
  }
  block.appendChild(group);
  return block;
}

/** R5：可重排文本四项新增排版控制（段间距 / 页边距 / 对齐方式 / 中文首行缩进开关）。 */
function appendFlowExtraTypographySections(
  panel: HTMLElement,
  typography: ReaderTypography,
  onTypography: (patch: Partial<ReaderTypography>) => void,
  english: boolean,
): void {
  const spacingLabels: Record<ReaderParagraphSpacing, string> = english
    ? { compact: 'Compact', normal: 'Normal', relaxed: 'Relaxed', loose: 'Loose' }
    : { compact: '紧', normal: '适中', relaxed: '宽', loose: '更宽' };
  panel.appendChild(
    segmentedSection(
      english ? 'Paragraph' : '段间距',
      'paragraph-spacing',
      READER_PARAGRAPH_SPACINGS.map((preset) => ({
        id: preset,
        label: spacingLabels[preset],
        selected: typography.paragraphSpacing === preset,
        dataAttr: ['paragraphSpacing', preset],
        apply: () => onTypography({ paragraphSpacing: preset }),
      })),
      true,
    ),
  );

  const marginLabels: Record<ReaderPageMargin, string> = english
    ? { narrow: 'Narrow', normal: 'Normal', wide: 'Wide' }
    : { narrow: '窄', normal: '适中', wide: '宽' };
  panel.appendChild(
    segmentedSection(
      english ? 'Margin' : '页边距',
      'page-margin',
      READER_PAGE_MARGINS.map((margin) => ({
        id: margin,
        label: marginLabels[margin],
        selected: typography.pageMargin === margin,
        dataAttr: ['pageMargin', margin],
        apply: () => onTypography({ pageMargin: margin }),
      })),
      true,
    ),
  );

  const alignLabels: Record<ReaderTextAlign, string> = english
    ? { left: 'Left', justify: 'Justify' }
    : { left: '左对齐', justify: '两端对齐' };
  panel.appendChild(
    segmentedSection(
      english ? 'Alignment' : '对齐',
      'text-align',
      READER_TEXT_ALIGNS.map((align) => ({
        id: align,
        label: alignLabels[align],
        selected: typography.textAlign === align,
        dataAttr: ['textAlign', align],
        apply: () => onTypography({ textAlign: align }),
      })),
      true,
    ),
  );

  const indentLabel = english ? 'CJK First-Line Indent' : '中文首行缩进';
  const indentBlock = section(indentLabel, 'text-indent');
  indentBlock.classList.add('lightink-reader-type-switch-row');
  const enabled = typography.textIndent === true;
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'lightink-reader-type-switch';
  toggle.setAttribute('role', 'switch');
  toggle.setAttribute('aria-checked', enabled ? 'true' : 'false');
  toggle.setAttribute('aria-label', indentLabel);
  toggle.dataset.textIndent = enabled ? 'true' : 'false';
  toggle.classList.toggle('is-active', enabled);
  const thumb = document.createElement('span');
  thumb.className = 'lightink-reader-type-switch-thumb';
  thumb.setAttribute('aria-hidden', 'true');
  toggle.appendChild(thumb);
  toggle.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    onTypography({ textIndent: !enabled });
  });
  indentBlock.appendChild(toggle);
  panel.appendChild(indentBlock);
}

/** R6：PDF 阅读器专属排版面板（缩放/适配、视图/旋转、护眼滤镜）。 */
function appendPdfTypographySections(
  panel: HTMLElement,
  pdf: ReaderTypographyPdfControls,
  english: boolean,
): void {
  const zoomBlock = section(english ? 'Zoom & fit' : '缩放与适配', 'pdf-zoom');
  const zoomRow = document.createElement('div');
  zoomRow.className = 'lightink-reader-pdf-zoom-row';
  bindToolbarNavigation(zoomRow);
  const zoomOut = document.createElement('button');
  zoomOut.type = 'button';
  zoomOut.className = 'lightink-reader-type-choice lightink-reader-type-step';
  zoomOut.textContent = '−';
  zoomOut.dataset.pdfAction = 'zoom-out';
  zoomOut.setAttribute('aria-label', english ? 'Zoom out' : '缩小');
  zoomOut.disabled = pdf.canZoomOut === false;
  zoomOut.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    pdf.onZoomOut();
  });

  const zoomReset = document.createElement('button');
  zoomReset.type = 'button';
  zoomReset.className = 'lightink-reader-type-choice lightink-reader-pdf-zoom-percent';
  zoomReset.dataset.pdfAction = 'zoom-reset';
  zoomReset.textContent = `${Math.round(pdf.scalePercent)}%`;
  zoomReset.title = english ? 'Reset zoom' : '复位缩放';
  zoomReset.setAttribute(
    'aria-label',
    english ? `Reset zoom (${Math.round(pdf.scalePercent)}%)` : `复位缩放（${Math.round(pdf.scalePercent)}%）`,
  );
  zoomReset.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    pdf.onResetScale();
  });

  const zoomIn = document.createElement('button');
  zoomIn.type = 'button';
  zoomIn.className = 'lightink-reader-type-choice lightink-reader-type-step';
  zoomIn.textContent = '+';
  zoomIn.dataset.pdfAction = 'zoom-in';
  zoomIn.setAttribute('aria-label', english ? 'Zoom in' : '放大');
  zoomIn.disabled = pdf.canZoomIn === false;
  zoomIn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    pdf.onZoomIn();
  });
  zoomRow.append(zoomOut, zoomReset, zoomIn);

  const fitGroup = document.createElement('div');
  fitGroup.className = 'lightink-reader-type-modes lightink-reader-pdf-fit-group';
  bindToolbarNavigation(fitGroup);
  fitGroup.setAttribute('role', 'group');
  fitGroup.setAttribute('aria-label', english ? 'Page fit' : '页面适配');
  for (const mode of ['width', 'page'] as const) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lightink-reader-type-choice lightink-reader-type-seg-btn';
    btn.dataset.pdfFit = mode;
    btn.textContent =
      mode === 'width'
        ? english
          ? 'Fit width'
          : '适合页宽'
        : english
          ? 'Fit page'
          : '适合整页';
    const selected = pdf.fitMode === mode;
    btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
    btn.classList.toggle('is-active', selected);
    btn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      pdf.onFitMode(mode);
    });
    fitGroup.appendChild(btn);
  }
  zoomBlock.append(zoomRow, fitGroup);
  panel.appendChild(zoomBlock);

  const viewBlock = section(english ? 'View & rotation' : '视图与方向', 'pdf-view');
  const viewModes = document.createElement('div');
  viewModes.className = 'lightink-reader-type-modes';
  bindToolbarNavigation(viewModes);
  viewModes.setAttribute('role', 'group');
  viewModes.setAttribute('aria-label', english ? 'View mode' : '视图模式');
  const viewEntries: readonly { mode: PdfViewMode; label: string }[] = [
    { mode: 'scroll', label: english ? 'Scroll' : '连续滚动' },
    { mode: 'single', label: english ? 'Single' : '单页' },
    { mode: 'double', label: english ? 'Double' : '双页' },
  ];
  for (const entry of viewEntries) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lightink-reader-type-choice lightink-reader-type-seg-btn';
    btn.dataset.pdfView = entry.mode;
    btn.textContent = entry.label;
    const selected = pdf.viewMode === entry.mode;
    btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
    btn.classList.toggle('is-active', selected);
    btn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      pdf.onViewMode(entry.mode);
    });
    viewModes.appendChild(btn);
  }
  const rotateBtn = document.createElement('button');
  rotateBtn.type = 'button';
  rotateBtn.className = 'lightink-reader-type-choice lightink-reader-pdf-rotate-btn';
  rotateBtn.dataset.pdfAction = 'rotate-cw';
  rotateBtn.textContent = english
    ? `Rotate 90° (${pdf.rotation}°)`
    : `顺时针旋转 90°（${pdf.rotation}°）`;
  rotateBtn.prepend(createIcon(document, 'rotate'));
  rotateBtn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    pdf.onRotateCw();
  });
  viewBlock.append(viewModes, rotateBtn);
  panel.appendChild(viewBlock);

  const filterLabels: Record<PdfEyeFilter, string> = english
    ? { original: 'Original', sepia: 'Sepia', night: 'Night' }
    : { original: '原色', sepia: '羊皮纸', night: '暗色' };
  panel.appendChild(
    segmentedSection(
      english ? 'Eye-care filter' : '护眼滤镜',
      'pdf-filter',
      (['original', 'sepia', 'night'] as const).map((filter) => ({
        id: filter,
        label: filterLabels[filter],
        selected: pdf.filter === filter,
        dataAttr: ['pdfFilter', filter],
        apply: () => pdf.onFilter(filter),
      })),
    ),
  );
}

const FONT_SPECIMENS: Readonly<Record<ReaderFontFamilyPreset, string>> = {
  body: '汉',
  sans: '黑',
  serif: '宋',
  mono: 'Aa',
};

function appendSizeSection(
  panel: HTMLElement,
  typography: ReaderTypography,
  copy: ReaderChromePanelCopy,
  onSize: (direction: 'in' | 'out') => void,
  onTypography: (patch: Partial<ReaderTypography>) => void,
): void {
  const sizes = readerFontScaleSteps();
  const minScale = sizes[0]!;
  const maxScale = sizes[sizes.length - 1]!;
  const sizeSection = section(copy.size, 'size', true);
  const sizeRow = document.createElement('div');
  sizeRow.className = 'lightink-reader-type-hero';
  const smaller = document.createElement('button');
  smaller.type = 'button';
  smaller.className = 'lightink-reader-type-step lightink-reader-type-step--out';
  smaller.textContent = 'A−';
  smaller.setAttribute('aria-label', copy.smaller);
  smaller.dataset.typeAction = 'size-out';
  smaller.disabled = typography.fontScaleStep <= minScale;
  smaller.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    onSize('out');
  });
  const sizeMark = document.createElement('span');
  sizeMark.className = 'lightink-reader-type-step-mark';
  sizeMark.textContent = readerFontSizeLabel(typography.fontScaleStep);
  const larger = document.createElement('button');
  larger.type = 'button';
  larger.className = 'lightink-reader-type-step lightink-reader-type-step--in';
  larger.textContent = 'A+';
  larger.setAttribute('aria-label', copy.larger);
  larger.dataset.typeAction = 'size-in';
  larger.disabled = typography.fontScaleStep >= maxScale;
  larger.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    onSize('in');
  });
  // Preview the chosen size while dragging. Reflow the book only on commit.
  const track = document.createElement('input');
  track.type = 'range';
  track.dataset.tip = '';
  track.className = 'lightink-reader-type-size-track';
  track.dataset.typeAction = 'size';
  track.setAttribute('aria-label', copy.size);
  track.min = '0';
  track.max = String(sizes.length - 1);
  track.step = '1';
  const closest = sizes.reduce((best, value, i) =>
    Math.abs(value - typography.fontScaleStep) < Math.abs(sizes[best]! - typography.fontScaleStep)
      ? i : best, 0);
  track.value = String(closest);
  const showSize = (size: number): void => {
    const text = readerFontSizeLabel(size);
    sizeMark.textContent = text;
    track.setAttribute('aria-valuetext', text);
    track.style.setProperty('--lightink-reader-track-fill',
      `${(Number(track.value) / Math.max(1, sizes.length - 1)) * 100}%`);
  };
  showSize(typography.fontScaleStep);
  track.addEventListener('input', () => showSize(sizes[Number(track.value)]!));
  track.addEventListener('change', () => onTypography({ fontScaleStep: sizes[Number(track.value)]! }));
  track.addEventListener('pointercancel', () => {
    track.value = String(closest);
    showSize(typography.fontScaleStep);
  });
  sizeRow.append(smaller, track, larger, sizeMark);
  sizeSection.append(sizeRow);
  panel.appendChild(sizeSection);
}

function appendFontSection(
  panel: HTMLElement,
  typography: ReaderTypography,
  copy: ReaderChromePanelCopy,
  onTypography: (patch: Partial<ReaderTypography>) => void,
): void {
  const fontSection = section(copy.font, 'font', true);
  const fonts = document.createElement('div');
  fonts.className = 'lightink-reader-type-fonts';
  fonts.setAttribute('role', 'group');
  fonts.setAttribute('aria-label', copy.font);
  for (const family of READER_FONT_SEGMENT_ORDER) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'lightink-reader-type-font';
    button.dataset.fontPreset = family;
    // 分段按钮直接以该预设字族渲染（glyph + 名称都是活字样）。
    button.style.fontFamily = READER_FONT_FAMILY_PRESETS[family];
    button.setAttribute('aria-pressed', (
      typography.fontFamily === family ||
      typography.fontFamily === READER_FONT_FAMILY_PRESETS[family]
    ) ? 'true' : 'false');
    button.classList.toggle(
      'is-active',
      typography.fontFamily === family ||
        typography.fontFamily === READER_FONT_FAMILY_PRESETS[family],
    );
    const glyph = document.createElement('span');
    glyph.className = 'lightink-reader-type-font-glyph';
    glyph.setAttribute('aria-hidden', 'true');
    glyph.textContent = FONT_SPECIMENS[family];
    const name = document.createElement('span');
    name.className = 'lightink-reader-type-font-name';
    name.textContent = copy.fonts[family];
    button.append(glyph, name);
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      onTypography({ fontFamily: family });
    });
    fonts.appendChild(button);
  }
  fontSection.appendChild(fonts);
  panel.appendChild(fontSection);
}

/**
 * Comic sheet: ComicPreferences (mode, direction, spread, spreadOffset, stripWidth, stripGap, fit, cropMargins).
 * No flow controls, and hidden items are not rendered — no disabled placeholders.
 */
function fillComicTypographySections(
  panel: HTMLElement,
  copy: ReaderChromePanelCopy,
  comic: ReaderTypographyComicControls,
): void {
  const comicCopy = copy.comic ?? defaultReaderChromePanelComicCopy();
  const defaults = defaultReaderChromePanelComicCopy();
  const preferences = comic.preferences;
  const stripLabel = comicCopy.strip ?? comicCopy.vertical;
  const english = copy.layout === 'Layout' || copy.theme === 'Paper' || comicCopy.paged !== '横向翻页';
  panel.toggleAttribute('data-long-labels', english);

  const layoutSection = section(copy.layout, 'layout');
  const modes = document.createElement('div');
  modes.className = 'lightink-reader-type-modes';
  modes.setAttribute('role', 'group');
  modes.setAttribute('aria-label', copy.layout);
  modes.append(
    modeCard(comicCopy.paged, 'paginated', preferences.mode === 'paged', () =>
      comic.onPreferences({ mode: 'paged' }),
    ),
    modeCard(stripLabel, 'scroll', preferences.mode === 'strip', () =>
      comic.onPreferences({ mode: 'strip' }),
    ),
  );
  bindToolbarNavigation(modes);
  layoutSection.appendChild(modes);
  panel.appendChild(layoutSection);

  panel.appendChild(
    comicChoiceSection(comicCopy.direction, 'comic-direction', [
      {
        label: comicCopy.leftToRight,
        selected: preferences.direction === 'ltr',
        icon: '<path d="M5 12h14m-5-5 5 5-5 5" />',
        apply: () => comic.onPreferences({ direction: 'ltr' }),
      },
      {
        label: comicCopy.rightToLeft,
        selected: preferences.direction === 'rtl',
        icon: '<path d="M19 12H5m5-5-5 5 5 5" />',
        apply: () => comic.onPreferences({ direction: 'rtl' }),
      },
    ]),
  );
  panel.appendChild(
    comicChoiceSection(comicCopy.spread, 'comic-spread', [
      {
        label: comicCopy.singlePage,
        selected: preferences.spread === 'single',
        icon: '<rect x="6" y="4" width="12" height="16" rx="1.5" />',
        apply: () => comic.onPreferences({ spread: 'single' }),
      },
      {
        label: comicCopy.doublePage,
        selected: preferences.spread === 'double',
        icon: '<rect x="3" y="5" width="8" height="14" rx="1.2" /><rect x="13" y="5" width="8" height="14" rx="1.2" />',
        apply: () => comic.onPreferences({ spread: 'double' }),
      },
      {
        label: comicCopy.autoPage ?? (english ? 'Auto' : '自动'),
        selected: preferences.spread === 'auto',
        icon: '<rect x="3" y="6" width="10" height="12" rx="1.2" /><path d="M16 9h5M16 12h5M16 15h3" />',
        apply: () => comic.onPreferences({ spread: 'auto' }),
      },
    ]),
  );
  if (preferences.mode === 'paged' && preferences.spread !== 'single') {
    panel.appendChild(
      comicChoiceSection(
        comicCopy.spreadOffset ?? (english ? 'Cover pairing' : '双页封面偏移'),
        'comic-spread-offset',
        [
          {
            label: comicCopy.coverAlone ?? (english ? 'Cover solo' : '封面单独'),
            selected: preferences.spreadOffset !== true,
            apply: () => comic.onPreferences({ spreadOffset: false }),
          },
          {
            label: comicCopy.coverPaired ?? (english ? 'Offset +1' : '偏移配对'),
            selected: preferences.spreadOffset === true,
            apply: () => comic.onPreferences({ spreadOffset: true }),
          },
        ],
      ),
    );
  }
  if (preferences.mode === 'strip') {
    const widthLabels: Record<ComicStripWidth, string> = english
      ? { full: 'Full', wide: 'Wide', medium: 'Medium', narrow: 'Narrow' }
      : { full: '全宽', wide: '宽', medium: '适中', narrow: '窄' };
    panel.appendChild(
      comicChoiceSection(
        comicCopy.stripWidth ?? (english ? 'Strip width' : '条漫版心'),
        'comic-strip-width',
        COMIC_STRIP_WIDTHS.map((width) => ({
          label: widthLabels[width],
          selected: preferences.stripWidth === width,
          dataAttr: ['comicStripWidth', width],
          apply: () => comic.onPreferences({ stripWidth: width }),
        })),
      ),
    );
    const gapLabels: Record<ComicStripGap, string> = english
      ? { none: 'Seamless', compact: 'Compact', normal: 'Spaced' }
      : { none: '无缝', compact: '紧凑', normal: '留缝' };
    panel.appendChild(
      comicChoiceSection(
        comicCopy.stripGap ?? (english ? 'Page gap' : '页间缝隙'),
        'comic-strip-gap',
        COMIC_STRIP_GAPS.map((gap) => ({
          label: gapLabels[gap],
          selected: preferences.stripGap === gap,
          dataAttr: ['comicStripGap', gap],
          apply: () => comic.onPreferences({ stripGap: gap }),
        })),
      ),
    );
  }
  panel.appendChild(
    comicChoiceSection(comicCopy.fit ?? defaults.fit ?? '适配', 'comic-fit', [
      {
        label: comicCopy.fitScreen ?? defaults.fitScreen ?? comicCopy.fitWidth,
        selected: preferences.fit === 'screen',
        apply: () => comic.onPreferences({ fit: 'screen' }),
      },
      {
        label: comicCopy.fitWidth,
        selected: preferences.fit === 'width',
        apply: () => comic.onPreferences({ fit: 'width' }),
      },
      {
        label: comicCopy.fitHeight ?? defaults.fitHeight ?? comicCopy.fitWidth,
        selected: preferences.fit === 'height',
        apply: () => comic.onPreferences({ fit: 'height' }),
      },
      {
        label: comicCopy.fitOriginal ?? defaults.fitOriginal ?? comicCopy.fitWidth,
        selected: preferences.fit === 'original',
        apply: () => comic.onPreferences({ fit: 'original' }),
      },
    ]),
  );
  panel.appendChild(
    comicChoiceSection(comicCopy.margins ?? defaults.margins ?? '边距', 'comic-margins', [
      {
        label: comicCopy.keepMargins ?? defaults.keepMargins ?? '保留边距',
        selected: preferences.cropMargins !== true,
        apply: () => comic.onPreferences({ cropMargins: false }),
      },
      {
        label: comicCopy.cropMargins ?? defaults.cropMargins ?? '裁白边',
        selected: preferences.cropMargins === true,
        apply: () => comic.onPreferences({ cropMargins: true }),
      },
    ]),
  );
}

const PANEL_SVG_NS = 'http://www.w3.org/2000/svg';

function comicChoiceSection(
  label: string,
  kind: string,
  choices: readonly {
    label: string;
    selected: boolean;
    apply: () => void;
    icon?: string;
    dataAttr?: readonly [string, string];
  }[],
): HTMLElement {
  const block = section(label, kind);
  const group = document.createElement('div');
  group.className = 'lightink-reader-type-comic-group';
  bindToolbarNavigation(group);
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  for (const choice of choices) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'lightink-reader-type-choice lightink-reader-type-seg-btn lightink-reader-type-comic-choice';
    if (choice.icon !== undefined) {
      const svg = document.createElementNS(PANEL_SVG_NS, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('focusable', 'false');
      svg.classList.add('lightink-reader-type-comic-icon');
      svg.innerHTML = choice.icon;
      const text = document.createElement('span');
      text.textContent = choice.label;
      button.append(svg, text);
    } else {
      button.textContent = choice.label;
    }
    if (choice.dataAttr !== undefined) {
      button.dataset[choice.dataAttr[0]] = choice.dataAttr[1];
    }
    button.setAttribute('aria-pressed', choice.selected ? 'true' : 'false');
    button.classList.toggle('is-active', choice.selected);
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      choice.apply();
    });
    group.appendChild(button);
  }
  block.appendChild(group);
  return block;
}

/**
 * Copy reader paper tokens onto a portaled overlay so it does not inherit
 * the editor / markdown theme on document.body.
 */
export function adoptReaderOverlayTheme(overlay: HTMLElement, host: HTMLElement): void {
  if (typeof getComputedStyle !== 'function') {
    return;
  }
  const style = getComputedStyle(host);
  for (const name of READER_THEME_INLINE_VARS) {
    const value = style.getPropertyValue(name).trim();
    if (value !== '') overlay.style.setProperty(name, value);
    else overlay.style.removeProperty(name);
  }
  const theme = host.dataset.readerTheme;
  if (theme !== undefined && theme !== '') overlay.dataset.readerTheme = theme;
  if (style.color !== '') overlay.style.color = style.color;
  const colorScheme = style.colorScheme?.trim() ?? '';
  if (colorScheme !== '') overlay.style.colorScheme = colorScheme;
  overlay.style.fontFamily = 'var(--lightink-font-ui)';
  overlay.style.lineHeight = '1.35';
  overlay.style.setProperty('--lightink-reader-font-scale', '1');
  overlay.style.setProperty('--lightink-reader-line-height', '1.35');
  // Non-book hosts (for instance, a preview) may provide only paper and ink.
  if (!host.style.getPropertyValue('--lightink-accent')) {
    const ink = overlay.style.getPropertyValue('--lightink-fg').trim() || style.color;
    if (ink) {
      overlay.style.setProperty('--lightink-accent', ink);
      overlay.style.setProperty('--lightink-accent-ink', ink);
    }
    const elevated = overlay.style.getPropertyValue('--lightink-bg-elevated').trim();
    if (elevated) overlay.style.setProperty('--lightink-accent-soft', elevated);
  }
}

/** Escape #lightink-editor-area overflow:hidden by mounting on document.body. */
export function mountReaderOverlay(overlay: HTMLElement, host: HTMLElement): void {
  adoptReaderOverlayTheme(overlay, host);
  const layer = host.ownerDocument?.body ?? (typeof document !== 'undefined' ? document.body : null);
  if (layer !== null && overlay.parentNode !== layer) {
    layer.appendChild(overlay);
  }
}

export function readerChromeFooterInset(
  root: ParentNode | null = typeof document !== 'undefined' ? document : null,
): number {
  const footer = root?.querySelector<HTMLElement>('.lightink-reader-chrome-footer');
  if (footer == null || footer.hidden) return 0;
  const height = footer.getBoundingClientRect().height;
  return Number.isFinite(height) ? Math.max(0, Math.round(height)) : 0;
}

/** Anchor a sheet under its toolbar button, clamped to the reading host. */
export function positionReaderChromePanel(
  panel: HTMLElement,
  host: HTMLElement,
  anchor: HTMLElement | null,
): void {
  if (isTouchReaderChrome()) {
    pinFixedOverlay(panel, host);
    return;
  }
  if (typeof host.getBoundingClientRect !== 'function') {
    return;
  }
  const hostBox = host.getBoundingClientRect();
  const viewportWidth =
    typeof window !== 'undefined' && Number.isFinite(window.innerWidth)
      ? window.innerWidth
      : hostBox.width;
  const viewportHeight =
    typeof window !== 'undefined' && Number.isFinite(window.innerHeight)
      ? window.innerHeight
      : hostBox.height;
  panel.style.setProperty('--reader-panel-width', `${Math.max(160, hostBox.width - 16)}px`);
  const panelWidth = Math.min(panel.offsetWidth || 320, Math.max(160, hostBox.width - 16));
  const gap = 8;
  let left = Math.max(8, hostBox.left + 12);
  let top = Math.max(8, Math.max(0, hostBox.top) + 44);
  let arrow = 18;
  if (anchor !== null && typeof anchor.getBoundingClientRect === 'function') {
    const box = anchor.getBoundingClientRect();
    left = box.left;
    const toolbar = anchor.closest?.('.lightink-reader-chrome-bar, .lightink-reader-comic-topbar');
    top = Math.max(box.bottom, toolbar?.getBoundingClientRect().bottom ?? 0) + gap;
    arrow = Math.max(12, box.left + box.width / 2 - left);
  }
  const maxLeft = Math.max(8, Math.min(hostBox.right, viewportWidth) - panelWidth - 8);
  const maxTop = Math.max(8, viewportHeight - 24);
  const nextLeft = Math.min(Math.max(8, left), maxLeft);
  if (anchor !== null && typeof anchor.getBoundingClientRect === 'function') {
    const box = anchor.getBoundingClientRect();
    arrow = Math.max(12, Math.min(panelWidth - 12, box.left + box.width / 2 - nextLeft));
  }
  panel.classList.add('lightink-reader-chrome-popover');
  panel.style.position = 'fixed';
  panel.style.top = `${Math.min(Math.max(8, top), maxTop)}px`;
  panel.style.setProperty('--reader-panel-top', panel.style.top);
  panel.style.left = `${nextLeft}px`;
  panel.style.right = 'auto';
  panel.style.setProperty('--lightink-reader-popover-arrow', `${Math.round(arrow)}px`);
}

const sheetDragUnbinds = new WeakMap<HTMLElement, () => void>();

/**
 * Touch sheets re-pin when the keyboard state flips (safe-area.ts toggles
 * `data-keyboard` on <html> at the >=80px inset threshold): keyboard-open
 * geometry double-anchors top/bottom, keyboard-closed keeps the footer gap.
 */
const touchSheetPins = new Map<
  HTMLElement,
  {
    pane: { getBoundingClientRect(): DOMRect } | null;
    viewport: { innerWidth: number; innerHeight: number };
  }
>();
let touchSheetKeyboardObserver: MutationObserver | null = null;

function trackTouchSheetPin(
  overlay: HTMLElement,
  pane: { getBoundingClientRect(): DOMRect } | null,
  viewport: { innerWidth: number; innerHeight: number },
): void {
  touchSheetPins.set(overlay, { pane, viewport });
  if (touchSheetKeyboardObserver !== null || typeof MutationObserver !== 'function') {
    return;
  }
  const root = overlay.ownerDocument?.documentElement ?? null;
  if (root === null) {
    return;
  }
  try {
    touchSheetKeyboardObserver = new MutationObserver(() => {
      for (const [sheet, pin] of touchSheetPins) {
        pinFixedOverlay(sheet, pin.pane, pin.viewport);
      }
    });
    touchSheetKeyboardObserver.observe(root, {
      attributes: true,
      attributeFilter: ['data-keyboard'],
    });
  } catch {
    // Fake documents in unit tests are not MutationObserver targets.
    touchSheetKeyboardObserver = null;
  }
}

function releaseTouchSheetPin(overlay: HTMLElement): void {
  touchSheetPins.delete(overlay);
  if (touchSheetPins.size === 0 && touchSheetKeyboardObserver !== null) {
    touchSheetKeyboardObserver.disconnect();
    touchSheetKeyboardObserver = null;
  }
}

/** Pin an overlay to the visible reading pane so scroll mode cannot carry it away. */
function isTouchReaderChrome(
  root: HTMLElement | null = typeof document !== 'undefined' ? document.documentElement : null,
): boolean {
  return root !== null && (root.hasAttribute('data-android') || root.hasAttribute('data-touch-primary'));
}

function releaseTouchSheetDrag(overlay: HTMLElement): void {
  const unbind = sheetDragUnbinds.get(overlay);
  if (unbind !== undefined) {
    unbind();
    sheetDragUnbinds.delete(overlay);
  }
  overlay.querySelector<HTMLElement>(`.${READER_SHEET_HANDLE_CLASS}[data-reader-pin-handle]`)?.remove();
  overlay.style.removeProperty('transform');
  overlay.style.removeProperty('transition');
}

/**
 * 拖拽关闭的兜底直落：仅当 closer.click / host click+Escape 都没能把 sheet
 * 关掉、且没有过渡接管（data-open 仍在）时才走到这里。同步摘 data-open 再
 * 置 hidden 并对称 unpin（unpinFixedOverlay 幕等），避免「已隐藏但
 * data-open 残留」的僵尸态（下次 reveal 不播进场过渡）与 pin/观察者/把手
 * 残留。data-open 已摘除则 concealSheet 已接管退场（hidden 延迟到
 * transitionend/兜底 timer 落地），直接返回——不得把退场过渡截断成瞬跳
 * （T3-A2 FB2）。
 */
function forceSettleTouchSheet(sheet: HTMLElement): void {
  if (sheet.dataset.open === undefined) {
    // concealSheet 接管中：退场过渡进行中，收尾由它自己的 settle 负责。
    return;
  }
  delete sheet.dataset.open;
  sheet.hidden = true;
  unpinFixedOverlay(sheet);
}

function closePinnedTouchSheet(sheet: HTMLElement): void {
  // 拖拽留下的内联 transform 与 snapBack 的内联 transition 一并清掉：后者会
  // 覆盖 class 的 transform+opacity 退场（opacity 无过渡直跳 0）（FB4）。
  sheet.style.removeProperty('transform');
  sheet.style.removeProperty('transition');
  const closer = sheet.querySelector<HTMLElement>('.lightink-reader-sidebar-close, .lightink-reader-panel-close');
  if (closer !== null) {
    closer.click();
    return;
  }
  const host =
    (typeof sheet.closest === 'function' ? sheet.closest<HTMLElement>('.lightink-reader') : null) ??
    sheet.ownerDocument?.querySelector<HTMLElement>('.lightink-reader') ??
    null;
  if (host === null) {
    forceSettleTouchSheet(sheet);
    return;
  }
  // Host click — never `.lightink-reader-page` (comic tap at 0,0 can advancePage).
  host.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  if (sheet.hidden) {
    return;
  }
  // Comic hosts swallow surface clicks; Escape is the same dismissOverlay owner.
  host.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  if (!sheet.hidden) {
    forceSettleTouchSheet(sheet);
  }
}

function bindTouchSheetDrag(overlay: HTMLElement): void {
  const existingUnbind = sheetDragUnbinds.get(overlay);
  if (existingUnbind !== undefined) {
    existingUnbind();
    sheetDragUnbinds.delete(overlay);
  }
  let handle = overlay.querySelector<HTMLElement>(`.${READER_SHEET_HANDLE_CLASS}`);
  if (handle === null) {
    handle = overlay.ownerDocument.createElement('div');
    handle.className = READER_SHEET_HANDLE_CLASS;
    handle.dataset.readerPinHandle = '';
    handle.setAttribute('aria-hidden', 'true');
    overlay.insertBefore(handle, overlay.firstChild);
  }
  const unbind = bindSheetDrag(handle, {
    sheet: overlay,
    onClose: () => {
      closePinnedTouchSheet(overlay);
    },
  });
  sheetDragUnbinds.set(overlay, unbind);
}

export function pinFixedOverlay(
  overlay: HTMLElement,
  pane: { getBoundingClientRect(): DOMRect } | null,
  viewport: { innerWidth: number; innerHeight: number } = typeof window !== 'undefined'
    ? window
    : { innerWidth: 0, innerHeight: 0 },
): void {
  if (pane === null || typeof pane.getBoundingClientRect !== 'function') {
    return;
  }
  if (isTouchReaderChrome()) {
    const box = pane.getBoundingClientRect();
    const keyboardOpen =
      typeof document !== 'undefined' && document.documentElement.hasAttribute('data-keyboard');
    overlay.classList.add('is-touch-sheet');
    overlay.classList.remove('lightink-reader-chrome-popover');
    overlay.style.position = 'fixed';
    overlay.style.left = `${Math.max(0, box.left)}px`;
    overlay.style.right = `${Math.max(0, viewport.innerWidth - box.right)}px`;
    overlay.classList.remove('is-touch-search-page');
    if (overlay.classList.contains('lightink-reader-assistant-panel')) {
      // Keep the panel stationary as streaming replies and pending tool cards arrive.
      overlay.style.top = keyboardOpen ? 'var(--lightink-safe-top, 0px)' : 'auto';
      overlay.style.bottom = 'var(--lightink-keyboard-inset, 0px)';
      overlay.style.height = keyboardOpen ? 'auto' : 'min(86dvh, calc(100dvh - var(--lightink-safe-top, 0px)))';
      overlay.style.maxHeight = 'none';
    } else if (keyboardOpen && overlay.classList.contains('lightink-reader-annotation-panel')) {
      // 标注/搜索全页窗口：键盘弹起只把底缘抬到键盘上方，顶缘仍贴视口顶，
      // 不能像底栏面板那样让出顶部 chrome（否则整页窗口会“下塌”露出阅读器顶栏）。
      overlay.style.top = '0px';
      overlay.style.right = '0px';
      overlay.style.left = '0px';
      overlay.style.bottom = 'var(--lightink-keyboard-inset, 0px)';
      overlay.style.maxHeight = 'none';
      overlay.style.height = 'auto';
    } else if (keyboardOpen) {
      // Keyboard up: double-anchor between the safe top and the keyboard top;
      // the keyboard already covers the footer, so no footer inset is added.
      overlay.style.top = 'calc(var(--lightink-safe-top, 0px) + 4.5rem)';
      overlay.style.bottom = 'var(--lightink-keyboard-inset, 0px)';
      overlay.style.maxHeight = 'none';
      overlay.style.height = 'auto';
    } else if (overlay.classList.contains('lightink-reader-annotation-panel')) {
      // 标注/搜索是新开的全页窗口：铺满视口，不留阅读器底栏。
      overlay.style.top = '0px';
      overlay.style.right = '0px';
      overlay.style.bottom = '0px';
      overlay.style.left = '0px';
      overlay.style.maxHeight = 'none';
      overlay.style.height = '100dvh';
    } else {
      const inset = readerChromeFooterInset(overlay.ownerDocument);
      const bottomGap = Math.max(0, viewport.innerHeight - box.bottom);
      overlay.style.top = 'auto';
      overlay.style.bottom = `calc(${bottomGap + inset}px + var(--lightink-keyboard-inset, 0px))`;
      overlay.style.removeProperty('max-height');
      overlay.style.height = 'auto';
    }
    overlay.style.width = 'auto';
    overlay.style.zIndex = '50';
    trackTouchSheetPin(overlay, pane, viewport);
    bindTouchSheetDrag(overlay);
    return;
  }
  releaseTouchSheetPin(overlay);
  releaseTouchSheetDrag(overlay);
  overlay.classList.remove('is-touch-sheet');
  overlay.classList.remove('is-touch-search-page');
  const box = pane.getBoundingClientRect();
  const titlebar = titlebarOffsetPx();
  overlay.style.position = 'fixed';
  overlay.style.top = `${Math.max(titlebar, Math.max(0, box.top))}px`;
  overlay.style.right = `${Math.max(0, viewport.innerWidth - box.right)}px`;
  overlay.style.bottom = `${Math.max(0, viewport.innerHeight - box.bottom)}px`;
  overlay.style.left = 'auto';
  overlay.style.height = 'auto';
}

function titlebarOffsetPx(): number {
  if (typeof getComputedStyle !== 'function' || typeof document === 'undefined') {
    return 0;
  }
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(
      '--lightink-titlebar-height',
    );
    const value = Number.parseFloat(raw);
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

export function unpinFixedOverlay(overlay: HTMLElement): void {
  releaseTouchSheetPin(overlay);
  releaseTouchSheetDrag(overlay);
  overlay.classList.remove('is-touch-sheet');
  overlay.classList.remove('is-touch-search-page');
  overlay.style.removeProperty('position');
  overlay.style.removeProperty('top');
  overlay.style.removeProperty('right');
  overlay.style.removeProperty('bottom');
  overlay.style.removeProperty('left');
  overlay.style.removeProperty('width');
  overlay.style.removeProperty('height');
  overlay.style.removeProperty('max-height');
  overlay.style.removeProperty('z-index');
}

function section(label: string, kind?: string, hideLabel = false): HTMLElement {
  const block = document.createElement('section');
  block.className = 'lightink-reader-type-section';
  if (kind !== undefined) {
    block.dataset.typeSection = kind;
  }
  const title = document.createElement('h3');
  title.className = hideLabel
    ? 'lightink-reader-type-label lightink-reader-type-label--hidden'
    : 'lightink-reader-type-label';
  title.textContent = label;
  block.appendChild(title);
  return block;
}

function modeCard(
  label: string,
  kind: 'paginated' | 'scroll',
  selected: boolean,
  apply: () => void,
): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `lightink-reader-type-choice lightink-reader-type-mode lightink-reader-type-mode--${kind}`;
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-pressed', selected ? 'true' : 'false');
  button.classList.toggle('is-active', selected);
  const art = document.createElement('span');
  art.className = 'lightink-reader-type-mode-art';
  art.setAttribute('aria-hidden', 'true');
  if (kind === 'paginated') {
    art.append(document.createElement('i'), document.createElement('i'));
  } else {
    art.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
  }
  const name = document.createElement('span');
  name.className = 'lightink-reader-type-mode-name';
  name.textContent = label;
  button.append(art, name);
  button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    apply();
  });
  return button;
}

function sliderRow(
  label: string,
  kind: string,
  choices: readonly {
    label: string;
    selected: boolean;
    apply: () => void;
  }[],
): HTMLElement {
  const block = section(label, kind);
  block.classList.add('lightink-reader-type-slider', 'lightink-reader-type-row');
  const track = document.createElement('div');
  track.className = 'lightink-reader-type-track lightink-reader-type-seg-track';
  track.setAttribute('role', 'group');
  track.setAttribute('aria-label', label);
  const active = Math.max(0, choices.findIndex((choice) => choice.selected));
  track.style.setProperty('--lightink-reader-track-fill', `${(active / Math.max(1, choices.length - 1)) * 100}%`);
  for (const choice of choices) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'lightink-reader-type-choice lightink-reader-type-tick';
    button.textContent = choice.label;
    button.setAttribute('aria-label', choice.label);
    button.setAttribute('aria-pressed', choice.selected ? 'true' : 'false');
    button.title = choice.label;
    button.classList.toggle('is-active', choice.selected);
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      choice.apply();
    });
    track.appendChild(button);
  }
  bindDiscreteTrackDrag(track, choices);
  block.appendChild(track);
  return block;
}

function discreteTrackIndex(track: HTMLElement, clientX: number, count: number): number {
  if (count <= 1) {
    return 0;
  }
  const rect = track.getBoundingClientRect();
  if (!Number.isFinite(rect.width) || rect.width <= 0) {
    return 0;
  }
  const t = (clientX - rect.left) / rect.width;
  return Math.max(0, Math.min(count - 1, Math.floor(t * count)));
}

function previewDiscreteTrack(
  track: HTMLElement,
  choices: readonly { label: string }[],
  index: number,
): void {
  const ticks = track.querySelectorAll('.lightink-reader-type-tick');
  ticks.forEach((tick, tickIndex) => {
    const selected = tickIndex === index;
    tick.classList.toggle('is-active', selected);
    tick.setAttribute('aria-pressed', selected ? 'true' : 'false');
  });
  track.style.setProperty(
    '--lightink-reader-track-fill',
    `${(index / Math.max(1, choices.length - 1)) * 100}%`,
  );
}

function bindDiscreteTrackDrag(
  track: HTMLElement,
  choices: readonly { label: string; apply: () => void }[],
): void {
  if (choices.length === 0) {
    return;
  }
  let dragging = false;
  const initialIndex = Array.from(track.querySelectorAll('.lightink-reader-type-tick'))
    .findIndex((tick) => tick.classList.contains('is-active'));
  let lastIndex = -1;
  let activePointerId: number | null = null;
  const doc = track.ownerDocument;
  const view = doc.defaultView;

  const pick = (clientX: number): number => discreteTrackIndex(track, clientX, choices.length);

  const samePointer = (event: PointerEvent): boolean =>
    dragging &&
    (activePointerId === null ||
      typeof event.pointerId !== 'number' ||
      event.pointerId === activePointerId);

  const previewAt = (clientX: number): void => {
    lastIndex = pick(clientX);
    previewDiscreteTrack(track, choices, lastIndex);
  };

  const releaseCapture = (pointerId: number | null): void => {
    if (
      pointerId === null ||
      typeof track.releasePointerCapture !== 'function'
    ) {
      return;
    }
    try {
      if (track.hasPointerCapture?.(pointerId) === true) {
        track.releasePointerCapture(pointerId);
      }
    } catch {
      // jsdom / already-released pointers
    }
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (!samePointer(event)) {
      return;
    }
    previewAt(event.clientX);
  };

  const detachWindow = (): void => {
    view?.removeEventListener('pointermove', onPointerMove);
    view?.removeEventListener('pointerup', onPointerUp);
    view?.removeEventListener('pointercancel', onPointerUp);
  };

  const onPointerUp = (event: PointerEvent): void => {
    if (!samePointer(event)) {
      return;
    }
    const pointerId = activePointerId;
    dragging = false;
    activePointerId = null;
    track.classList.remove('is-dragging');
    detachWindow();
    releaseCapture(pointerId);
    if (event.type === 'pointercancel') {
      previewDiscreteTrack(track, choices, initialIndex);
      return;
    }
    previewAt(event.clientX);
    // apply() rebuilds the sheet; window listeners must already be gone.
    choices[lastIndex]?.apply();
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (typeof event.button === 'number' && event.button !== 0) {
      return;
    }
    event.stopPropagation();
    dragging = true;
    activePointerId = typeof event.pointerId === 'number' ? event.pointerId : null;
    track.classList.add('is-dragging');
    previewAt(event.clientX);
    if (typeof track.setPointerCapture === 'function' && activePointerId !== null) {
      try {
        track.setPointerCapture(activePointerId);
      } catch {
        // jsdom / already-released pointers — window listeners still finish the drag
      }
    }
    view?.addEventListener('pointermove', onPointerMove);
    view?.addEventListener('pointerup', onPointerUp);
    view?.addEventListener('pointercancel', onPointerUp);
    // Touch: keep the sheet from scrolling. Mouse: do not cancel, or
    // <button> ticks swallow the drag (implicit capture + suppressed move).
    if (event.pointerType !== 'mouse') {
      event.preventDefault();
    }
  };

  track.addEventListener('pointerdown', onPointerDown);
  track.addEventListener('pointermove', onPointerMove);
  track.addEventListener('pointerup', onPointerUp);
  track.addEventListener('pointercancel', onPointerUp);
}
