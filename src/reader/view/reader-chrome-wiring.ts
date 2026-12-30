/**
 * `reader-chrome-wiring` — reader-view 拆分（T5-kernel-split）的 chrome 装配域：
 * createReaderChrome 装配与 reveal 属性同步（syncChromeRevealAttr，变化才写）、
 * 目录/排版面板开合（openChromePanel/closeChromePanel + 触屏 sheet 过渡）、
 * Escape 链（dismissReaderOverlayStep/onDocumentEscapeCapture/setTabActive）、
 * 进度同步与刻度跳转、主题/排版域（applyTypographyPatch/applyFlowLayout/
 * applyPaperTheme/onThemeChange）与 returnToShelf。纯移动自 reader-view.ts，
 * 行为不变；R5 增 AI 助手面板互斥接线（openAssistantPanel/closeAssistantPanel
 * × Escape 链 × isOverlayOpen × setTabActive/returnToShelf/destroy 清理挂点）。
 */

import type { MessageKey } from '../../i18n/messages.js';
import {
  createReaderChrome,
  isApplicationModalTarget,
  type ReaderChromeLabels,
} from '../reader-chrome.js';
import { hasActiveModalOverlay } from '../../ui/shortcuts.js';
import { alignText, capturePosition } from './reader-position.js';
import {
  ASSISTANT_AI_CONFIGURED_EVENT,
  invokeAiTranslateConfig,
} from '../../assistant/assistant-error.js';
import { containTabKey } from '../../ui/modal-focus.js';
import { syncReaderTitlebarReveal } from '../../ui/window-titlebar.js';
import { syncSystemBarsVisible } from '../system-bars.js';
import {
  activateReaderTocPanel,
  adoptReaderOverlayTheme,
  fillReaderTocPanel,
  fillReaderTypographyPanel,
  mountReaderOverlay,
  pinFixedOverlay,
  positionReaderChromePanel,
  unpinFixedOverlay,
  type ReaderChromePanelCopy,
  type ReaderTocPdfPages,
  type ReaderTypographyComicControls,
  type ReaderTypographyPdfControls,
} from '../reader-chrome-panels.js';
import { formatReadingDuration } from '../reading-stats.js';
import { PDF_SCALE_STEPS } from '../formats/pdf.js';
import { concealSheet, revealSheet } from '../../ui/touch/sheet-transition.js';
import {
  formatReaderLocation,
  readerBookmarkTickItems,
  readerProgressTickFractions,
  remainingText,
  resolveReaderChapterTitle,
  resolveScrubberPreview,
  stampReadingProgressTitle,
} from '../reader-progress-ui.js';
import {
  DEFAULT_READER_TYPOGRAPHY,
  loadReaderTypography,
  nextReaderFontScaleStep,
  saveReaderTypography,
  type ReaderTypography,
} from '../reader-typography.js';
import {
  applyReaderTheme,
  loadReaderTheme,
  saveReaderTheme,
  type ReaderThemeId,
} from '../reader-theme.js';
import {
  applyReaderDocumentLayout,
  DEFAULT_READER_FLOW_LAYOUT,
  readerTextMeasurePx,
  applyReaderLayout,
  loadReaderLayout,
  parseReaderLayout,
  saveReaderLayout,
  type ReaderFlowLayout,
} from '../reader-layout.js';
import { outlineLocationFromReader } from '../../outline/outline-model.js';
import {
  comicLocaleLabels,
  dispatchReaderFlowLayoutPref,
  notifyReaderWindowChrome,
  readerChromeTouchMode,
} from './reader-dom.js';
import { htmlToSearchText } from '../search-panel.js';
import { invoke } from '@tauri-apps/api/core';
import {
  createAssistantPanel,
  syncAssistantHostTheme,
  type AssistantChapterContext,
  type AssistantPanel,
} from '../../assistant/assistant-panel.js';
import { loadAssistantPermissionMode } from '../../assistant/assistant-permission.js';
import {
  createAssistantToolSession,
  resolveAssistantLocatorJump,
  type AssistantChapterBody,
  type AssistantChapterTarget,
  type AssistantToolSelection,
} from '../../assistant/assistant-tools.js';
import { PAGE_EXTS, type ReaderViewContext } from './reader-context.js';

function readerChromeCopy(
  t: (key: MessageKey, vars?: Readonly<Record<string, string>>) => string,
): Partial<ReaderChromeLabels> {
  const take = (key: MessageKey, field: keyof ReaderChromeLabels): Partial<ReaderChromeLabels> => {
    const value = t(key);
    return value === key ? {} : { [field]: value };
  };
  return {
    ...take('reader.chrome.backToShelf', 'backToShelf'),
    ...take('reader.chrome.toc', 'toc'),
    ...take('reader.chrome.typography', 'typography'),
    ...take('reader.chrome.bookmark', 'bookmark'),
    ...take('reader.chrome.search', 'search'),
    ...take('reader.chrome.toolbar', 'toolbar'),
    ...take('reader.chrome.progress', 'progress'),
    ...take('reader.chrome.footer', 'footer'),
    ...take('reader.chrome.bookmarkTick', 'bookmarkTick'),
    ...take('reader.chrome.assistant', 'assistant'),
    ...take('reader.chrome.prevChapter', 'prevChapter'),
    ...take('reader.chrome.nextChapter', 'nextChapter'),
  };
}

function canMountReaderChrome(): boolean {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return false;
  }
  const probe = document.createElement('div');
  return typeof probe.classList?.toggle === 'function';
}

function dispatchReaderTypographyPref(typography: ReaderTypography): void {
  if (
    typeof document === 'undefined' ||
    typeof document.dispatchEvent !== 'function' ||
    typeof CustomEvent !== 'function'
  ) {
    return;
  }
  document.dispatchEvent(new CustomEvent('lightink:reader-typography', { detail: typography }));
}

export interface ReaderChromeWiringSurface {
  watchPageChrome(): void;
  pinChromeDocks(): void;
  syncChromeProgress(): void;
  goToPrevChapter(): boolean;
  goToNextChapter(): boolean;
  openTypographyPanel(): void;
  isExternalOverlayOpen(): boolean;
  syncChromeRevealAttr(): void;
  closeChromePanel(): boolean;
  /** Touch: drop the tall footer after any overlay (TOC/Aa/search/assistant) closes. */
  releaseImmersiveChrome(): void;
  dismissReaderOverlayStep(): boolean;
  onDocumentEscapeCapture(event: KeyboardEvent): void;
  setTabActive(active: boolean): void;
  returnToShelf(): void;
  applyTypographyPatch(patch: Partial<ReaderTypography>): void;
  applyFlowLayout(layout: ReaderFlowLayout): void;
  syncOpenOverlayThemes(): void;
  syncTypographySummary(): void;
  applyPaperTheme(theme: ReaderThemeId): void;
  onThemeChange(): void;
  mountReaderChrome(): void;
  /** AI 助手面板（R5）：互斥打开（先收 chrome 面板与标注侧栏）。 */
  openAssistantPanel(): void;
  /** 关闭助手面板；返回是否原本打开（Escape 链/清理挂点用）。 */
  closeAssistantPanel(): boolean;
  isAssistantPanelVisible(): boolean;
  /** 选区快捷动作（工具栏「解释/总结」）：打开面板并立即发起。 */
  askAssistantWithSelection(action: 'explain' | 'summarize', quote: string): void;
  /** 销毁收尾（reader-view destroy 与换书 beginOpen）：停流、摘监听、移除 DOM。 */
  destroyAssistantPanel(): void;
}

/** 工具搜索等待会话 idle（pending/searching 皆非 true）时的状态切片。 */
export interface AssistantSessionSearchIdleState {
  readonly pending?: boolean;
  readonly searching?: boolean;
  readonly done?: boolean;
}

/** query_book.search 只读入口：run / hitViews / hitsState，禁止 activateKey。 */
export interface AssistantSessionSearchHandle {
  readonly run: (query: string) => void | Promise<void>;
  readonly hitsState: () => AssistantSessionSearchIdleState;
  readonly hitViews?: () => readonly unknown[];
  readonly generation?: () => number;
}

/** 已 run 但仍非 pending/searching/done 时，短等扫描启动，避免死等。 */
const ASSISTANT_SESSION_SEARCH_START_WAIT_MS = 50;

function isAssistantSessionSearchBusy(state: AssistantSessionSearchIdleState): boolean {
  return state.pending === true || state.searching === true;
}

function waitForAssistantSessionSearchPredicate(
  check: () => boolean,
  timeoutMs: number,
): Promise<boolean> {
  return new Promise((resolve) => {
    const deadline = Date.now() + timeoutMs;
    const poll = (): void => {
      if (check()) {
        resolve(true);
        return;
      }
      if (Date.now() >= deadline) {
        resolve(false);
        return;
      }
      setTimeout(poll, 0);
    };
    poll();
  });
}

/**
 * 等 sessionSearch 不再 pending/searching。query_book.search 只 run + 读命中，
 * 不得 activateKey。
 */
export function waitForAssistantSessionSearchIdle(
  hitsState: () => AssistantSessionSearchIdleState,
): Promise<void> {
  return new Promise((resolve) => {
    const poll = (): void => {
      if (!isAssistantSessionSearchBusy(hitsState())) {
        resolve();
        return;
      }
      setTimeout(poll, 0);
    };
    poll();
  });
}

/**
 * 发起一次书内搜索并等到扫描结束；不激活命中、不改阅读位置。
 * run() 后已 pending/searching 则等到二者皆非；已 done 则立即返回；
 * 仍非 busy 且非 done 时短等 pending/searching/done，busy 再等到 idle。
 */
export async function runAssistantSessionSearch(
  session: AssistantSessionSearchHandle,
  query: string,
): Promise<readonly unknown[]> {
  await session.run(query);

  const hitsState = (): AssistantSessionSearchIdleState => session.hitsState();
  const hitViews = (): readonly unknown[] => session.hitViews?.() ?? [];

  const state = hitsState();
  if (isAssistantSessionSearchBusy(state)) {
    await waitForAssistantSessionSearchIdle(hitsState);
    return hitViews();
  }
  if (state.done === true) {
    return hitViews();
  }

  await waitForAssistantSessionSearchPredicate(
    () => {
      const next = hitsState();
      return isAssistantSessionSearchBusy(next) || next.done === true;
    },
    ASSISTANT_SESSION_SEARCH_START_WAIT_MS,
  );
  if (isAssistantSessionSearchBusy(hitsState())) {
    await waitForAssistantSessionSearchIdle(hitsState);
  }
  return hitViews();
}

export function setupReaderChromeWiring(ctx: ReaderViewContext): ReaderChromeWiringSurface {
  const watchPageChrome = (): void => {
    ctx.pageChromeObserver?.disconnect();
    if (typeof MutationObserver !== 'function') {
      return;
    }
    ctx.pageChromeObserver = new MutationObserver(syncChromeRevealAttr);
    try {
      ctx.pageChromeObserver.observe(ctx.pageHost, {
        attributes: true,
        attributeFilter: ['data-comic-chrome', 'data-comic-reader'],
      });
    } catch {
      ctx.pageChromeObserver = null;
    }
  };

  const pinChromeDocks = (): void => {
    ctx.readerChrome?.pinDocks(ctx.dom.closestPane() ?? ctx.root, ctx.flowIsPaginated());
  };

  const locationFallback = (kind: 'chapter' | 'page', n: number): string => {
    return kind === 'page'
      ? ctx.t('annotation.location.page', { page: String(n) })
      : ctx.t('reader.chapter', { n: String(n) });
  };

  // T7 / R24：底栏"还剩 N 章 / 还剩 N 页"提示挂载点。chrome 不感知该
  // span，wiring 端懒创建并附到 footerStats，让其继承 muted 色与 flex gap，
  // 无样式表新增；null 时设 hidden 让现有 footer 单行不增高度。
  let footerRemaining: HTMLSpanElement | null = null;
  const ensureFooterRemaining = (): HTMLSpanElement | null => {
    if (footerRemaining !== null && footerRemaining.isConnected) {
      return footerRemaining;
    }
    const chrome = ctx.readerChrome;
    if (chrome === null) {
      return null;
    }
    const span = document.createElement('span');
    span.className = 'lightink-reader-chrome-remaining';
    const stats = chrome.footer.querySelector('.lightink-reader-chrome-footer-stats');
    if (stats !== null) {
      stats.appendChild(span);
    } else {
      chrome.footer.appendChild(span);
    }
    footerRemaining = span;
    return span;
  };

  const resolveChapterNavigation = (): {
    readonly canPrev: boolean;
    readonly canNext: boolean;
    readonly prevLabel: string;
    readonly nextLabel: string;
    readonly prevItem: { readonly page?: number; readonly chapter?: number } | null;
    readonly nextItem: { readonly page?: number; readonly chapter?: number } | null;
  } => {
    const prevChapterLabel = ctx.t('reader.chrome.prevChapter');
    const nextChapterLabel = ctx.t('reader.chrome.nextChapter');
    if (ctx.pdfHandle !== null) {
      const total = ctx.pdfHandle.controller.totalPages;
      const current = ctx.pdfHandle.controller.page;
      if (total <= 1 || current < 1) {
        return {
          canPrev: false,
          canNext: false,
          prevLabel: ctx.t('reader.chrome.prevPage'),
          nextLabel: ctx.t('reader.chrome.nextPage'),
          prevItem: null,
          nextItem: null,
        };
      }
      const outlinePages = [
        ...new Set(
          ctx.readerOutline
            .map((item) => item.page)
            .filter(
              (page): page is number =>
                typeof page === 'number' && Number.isSafeInteger(page) && page >= 1 && page <= total,
            ),
        ),
      ].sort((left, right) => left - right);
      if (outlinePages.length >= 2) {
        let prevPage: number | null = null;
        for (let i = outlinePages.length - 1; i >= 0; i -= 1) {
          if (outlinePages[i]! < current) {
            prevPage = outlinePages[i]!;
            break;
          }
        }
        const nextPage = outlinePages.find((page) => page > current) ?? null;
        return {
          canPrev: prevPage !== null,
          canNext: nextPage !== null,
          prevLabel: prevChapterLabel,
          nextLabel: nextChapterLabel,
          prevItem: prevPage === null ? null : { page: prevPage },
          nextItem: nextPage === null ? null : { page: nextPage },
        };
      }
      const prevPage = current > 1 ? current - 1 : null;
      const nextPage = current < total ? current + 1 : null;
      return {
        canPrev: prevPage !== null,
        canNext: nextPage !== null,
        prevLabel: ctx.t('reader.chrome.prevPage'),
        nextLabel: ctx.t('reader.chrome.nextPage'),
        prevItem: prevPage === null ? null : { page: prevPage },
        nextItem: nextPage === null ? null : { page: nextPage },
      };
    }
    if (ctx.cbzHandle === null && ctx.flowChapterCount > 0) {
      const total = ctx.flowChapterCount;
      const currentIndex =
        ctx.readerState.locationKind === 'chapter' && ctx.readerState.current > 0
          ? Math.min(total - 1, Math.max(0, ctx.readerState.current - 1))
          : Math.min(total - 1, Math.max(0, ctx.dom.firstVisibleChapter()));
      const prevIndex = currentIndex > 0 ? currentIndex - 1 : null;
      const nextIndex = currentIndex < total - 1 ? currentIndex + 1 : null;
      return {
        canPrev: prevIndex !== null,
        canNext: nextIndex !== null,
        prevLabel: prevChapterLabel,
        nextLabel: nextChapterLabel,
        prevItem: prevIndex === null ? null : { chapter: prevIndex },
        nextItem: nextIndex === null ? null : { chapter: nextIndex },
      };
    }
    return {
      canPrev: false,
      canNext: false,
      prevLabel: prevChapterLabel,
      nextLabel: nextChapterLabel,
      prevItem: null,
      nextItem: null,
    };
  };

  const stepChapter = (direction: -1 | 1): boolean => {
    if (ctx.destroyed) {
      return false;
    }
    const nav = resolveChapterNavigation();
    const target = direction < 0 ? nav.prevItem : nav.nextItem;
    if (target === null) {
      return false;
    }
    ctx.history.cancel();
    if (target.chapter !== undefined) {
      ctx.sessionNavigation.jumpToOutlineItem({
        level: 1,
        text: '',
        anchor: target.chapter,
        chapter: target.chapter,
      });
    } else if (target.page !== undefined) {
      ctx.sessionNavigation.jumpToOutlineItem({
        level: 1,
        text: '',
        anchor: target.page,
        page: target.page,
      });
    } else {
      return false;
    }
    if (ctx.chromePanel === 'toc') {
      renderTocPanel();
    }
    return true;
  };

  const goToPrevChapter = (): boolean => stepChapter(-1);
  const goToNextChapter = (): boolean => stepChapter(1);

  const syncChromeProgress = (): void => {
    const kind = ctx.readerState.locationKind;
    const current = ctx.readerState.current;
    const total = ctx.readerState.total;
    const location =
      kind === 'page' && total > 0 && current > 0
        ? ctx.t('reader.progress.pageOf', { current: String(current), total: String(total) })
        : kind === 'chapter' && total > 0 && current > 0
          ? ctx.t('reader.progress.chapterOf', { current: String(current), total: String(total) })
          : formatReaderLocation(current, total);
    const ticks = readerProgressTickFractions(ctx.readerOutline, total, kind, ctx.annotations);
    const bookmarkTickItems = readerBookmarkTickItems(
      ctx.annotations,
      total,
      ctx.readerOutline,
      ctx.t,
    );
    const chapterNav = resolveChapterNavigation();
    const durations = ctx.sessionProgress.getReadingDurations();
    const locale: 'zh-CN' | 'en' =
      ctx.t('reader.chrome.bookmark') === 'Bookmark' ? 'en' : 'zh-CN';
    const readingDuration =
      durations.todayMs >= 60_000
        ? locale === 'en'
          ? `Today ${formatReadingDuration(durations.todayMs, 'en')}`
          : `今日 ${formatReadingDuration(durations.todayMs, 'zh-CN')}`
        : durations.totalMs >= 60_000
          ? formatReadingDuration(durations.totalMs, locale)
          : '';
    const readingDurationTitle =
      durations.totalMs > 0
        ? locale === 'en'
          ? `Today: ${formatReadingDuration(durations.todayMs, 'en')} · Total: ${formatReadingDuration(durations.totalMs, 'en')}`
          : `今日阅读 ${formatReadingDuration(durations.todayMs, 'zh-CN')} · 累计 ${formatReadingDuration(durations.totalMs, 'zh-CN')}`
        : '';
    ctx.readerChrome?.setProgress({
      chapterTitle: resolveReaderChapterTitle(ctx.readerState, ctx.readerOutline, locationFallback),
      bookTitle: ctx.loadedTitle,
      location,
      progress: ctx.readerState.progress,
      ticks: ticks.chapters,
      bookmarkTicks: bookmarkTickItems.map((item) => item.fraction),
      bookmarkTickLabels: bookmarkTickItems.map((item) => item.label),
      canPrevChapter: chapterNav.canPrev,
      canNextChapter: chapterNav.canNext,
      prevChapterLabel: chapterNav.prevLabel,
      nextChapterLabel: chapterNav.nextLabel,
      readingDuration,
      readingDurationTitle,
    });
    // T7：流式按章节总数 / PDF 按页总数派生"还剩"。漫画与无效输入由
    // remainingText 返 null。chapter 计数与 PDF 页数都来自当前 state，
    // 因为 ctx.readerState.total 与 locationKind 一致时即事实源。
    const remainingSpan = ensureFooterRemaining();
    if (remainingSpan !== null) {
      const remaining = remainingText(
        ctx.readerState,
        ctx.flowChapterCount > 0 ? ctx.flowChapterCount : total,
        ctx.pdfHandle !== null ? ctx.pdfHandle.controller.totalPages : total,
        ctx.t,
      );
      if (remaining === null) {
        remainingSpan.textContent = '';
        remainingSpan.hidden = true;
      } else {
        remainingSpan.textContent = remaining.text;
        remainingSpan.hidden = false;
      }
    }
  };

  const goToProgress = (progress: number): void => {
    ctx.history.cancel();
    const clamped = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
    if (ctx.pdfHandle !== null) {
      const total = ctx.pdfHandle.controller.totalPages;
      if (total > 0) {
        ctx.pdfHandle.scrollToPage(Math.max(1, Math.min(total, Math.round(clamped * total) || 1)));
        ctx.paged.syncPageState();
        ctx.sessionProgress.schedulePersist();
      }
      return;
    }
    if (ctx.cbzHandle !== null) {
      if (ctx.cbzHandle.totalPages > 0) {
        ctx.cbzHandle.scrollToProgress(clamped);
        ctx.paged.syncPageState();
        ctx.sessionProgress.schedulePersist();
      }
      return;
    }
    if (ctx.flowChapterCount === 0) {
      return;
    }
    const total = ctx.flowChapterCount;
    const pos = clamped * total;
    const chapterIndex = Math.min(total - 1, Math.max(0, Math.floor(pos)));
    ctx.sessionProgress.stage(
      stampReadingProgressTitle(
        {
          version: 2,
          kind: 'flow',
          index: chapterIndex,
          ratio: Math.min(1, Math.max(0, pos - chapterIndex)),
          total,
          updatedAt: Date.now(),
        },
        ctx.readerOutline,
      ),
    );
    ctx.sessionProgress.applyPendingWithRetry();
    ctx.flow.syncFlowState();
    ctx.sessionProgress.schedulePersist();
  };

  const comicChromeVisible = (): boolean =>
    ctx.pageHost.dataset.comicReader === 'true' && ctx.pageHost.dataset.comicChrome !== 'hidden';

  // 本函数是 chromeRevealObserver/pageChromeObserver 的回调；这里的每次 DOM
  // 属性写都必须是"变化才写"，否则等值 setAttribute 触发新 mutation record，
  // 微任务队列永不排空，渲染主线程死循环卡死（打开漫画时曾整机冻结）。
  const syncChromeRevealAttr = (): void => {
    const chromeShown = ctx.readerChrome?.isRevealed() === true;
    if (ctx.readerChrome !== null) {
      const chromeEl = ctx.readerChrome.element;
      if (chromeEl.hidden === chromeShown) {
        chromeEl.hidden = !chromeShown;
      }
      const ariaHidden = chromeShown ? 'false' : 'true';
      if (chromeEl.getAttribute('aria-hidden') !== ariaHidden) {
        chromeEl.setAttribute('aria-hidden', ariaHidden);
      }
    }
    syncReaderTitlebarReveal(ctx.root, chromeShown || comicChromeVisible());
    syncChromeProgress();
  };

  // —— AI 助手面板（R5 / ADR-6）：懒创建；互斥 = 开助手先收 chrome 面板与
  // 标注侧栏，反向 Escape 链 / setTabActive(false) / returnToShelf / destroy
  // 全部经 closeAssistantPanel 收口。选区解释/总结经 askAssistantWithSelection。
  let assistantPanel: AssistantPanel | null = null;
  // 助手入口仅在密钥配置完成后出现；Manage 保存后经事件即时刷新 chrome。
  let aiConfigured = false;
  let aiConfiguredEpoch = 0;

  const refreshAiConfigured = async (): Promise<void> => {
    const epoch = ++aiConfiguredEpoch;
    let next = false;
    try {
      next = (await invokeAiTranslateConfig()).configured;
    } catch {
      next = false;
    }
    if (epoch !== aiConfiguredEpoch) {
      return;
    }
    aiConfigured = next;
    if (!aiConfigured) {
      closeAssistantPanel();
    }
    ctx.readerChrome?.refreshAvailability();
    syncChromeActionState();
  };

  const onAiConfigured = (event: Event): void => {
    const configured = (event as CustomEvent<{ configured?: boolean }>).detail?.configured;
    if (typeof configured === 'boolean') {
      aiConfiguredEpoch += 1;
      aiConfigured = configured;
      if (!aiConfigured) {
        closeAssistantPanel();
      }
      ctx.readerChrome?.refreshAvailability();
      syncChromeActionState();
    }
    void refreshAiConfigured();
  };

  const assistantOpen = (): boolean => assistantPanel?.isVisible() === true;

  /**
   * 当前章节上下文供数：flow 族优先已挂载章正文，未挂载回退 exportChapters
   * 解析（搜索通路同源）；PDF 用当前页文本层；漫画等无文本层格式为 null。
   */
  const assistantChapterContext = (): AssistantChapterContext | null => {
    if (ctx.cbzHandle !== null) {
      return null;
    }
    if (ctx.pdfHandle !== null) {
      const page = ctx.pdfHandle.controller.page;
      const layer = ctx.pageHost.querySelector<HTMLElement>(
        `.pdfViewer .page[data-page-number="${page}"] .textLayer`,
      );
      const text = (layer?.textContent ?? '').trim();
      if (text === '') {
        return null;
      }
      return {
        kind: 'pdf',
        title: ctx.t('reader.progress.pageOf', {
          current: String(page),
          total: String(ctx.pdfHandle.controller.totalPages),
        }),
        text,
      };
    }
    const chapter = ctx.dom.firstVisibleChapter();
    const article = ctx.scrollHost.querySelector<HTMLElement>(
      `.lightink-reader-chapter[data-chapter-index="${chapter}"]`,
    );
    const mounted =
      article?.querySelector<HTMLIFrameElement>('.lightink-reader-chapter-frame')?.contentDocument
        ?.body?.textContent ?? '';
    if (mounted.trim() !== '') {
      return {
        kind: 'flow',
        title: resolveReaderChapterTitle(ctx.readerState, ctx.readerOutline, locationFallback),
        text: mounted,
      };
    }
    const html = ctx.exportChapters[chapter]?.html ?? '';
    const text = htmlToSearchText(html);
    if (text.trim() === '') {
      return null;
    }
    return {
      kind: 'flow',
      title: resolveReaderChapterTitle(ctx.readerState, ctx.readerOutline, locationFallback),
      text,
    };
  };

  const assistantPdfPageText = (page: number): AssistantChapterBody => {
    const layer = ctx.pageHost.querySelector<HTMLElement>(
      `.pdfViewer .page[data-page-number="${page}"] .textLayer`,
    );
    const text = (layer?.textContent ?? '').trim();
    if (text === '') {
      return { text: '', page, reason: 'page_not_ready' };
    }
    return { text, page };
  };

  const assistantFlowChapterText = async (
    index: number,
    title?: string,
  ): Promise<AssistantChapterBody> => {
    const mounted = ctx.dom.chapterFrame(index)?.contentDocument?.body?.textContent ?? '';
    if (mounted.trim() !== '') {
      return { text: mounted, chapter: index, ...(title !== undefined ? { title } : {}) };
    }
    const source = ctx.exportChapters[index];
    if (source === undefined) {
      return { text: '', chapter: index, reason: 'no_text', ...(title !== undefined ? { title } : {}) };
    }
    if (source.load !== undefined && source.html.trim() === '') {
      try {
        await source.load();
      } catch {
        return { text: '', chapter: index, reason: 'no_text', ...(title !== undefined ? { title } : {}) };
      }
    }
    const text = htmlToSearchText(source.html);
    if (text.trim() === '') {
      return { text: '', chapter: index, reason: 'no_text', ...(title !== undefined ? { title } : {}) };
    }
    return {
      text,
      chapter: index,
      title: title ?? source.title,
    };
  };

  const assistantChapterText = async (
    target: AssistantChapterTarget,
  ): Promise<AssistantChapterBody> => {
    if (ctx.cbzHandle !== null) {
      return { text: '', reason: 'no_text', ...target };
    }
    if (ctx.pdfHandle !== null) {
      const page = target.page;
      if (page === undefined) {
        return { text: '', reason: 'page_not_ready', ...target };
      }
      return assistantPdfPageText(page);
    }
    if (target.chapter === undefined) {
      return { text: '', reason: 'no_text', ...target };
    }
    return assistantFlowChapterText(target.chapter, target.title);
  };

  const assistantToolSelection = (): AssistantToolSelection | null => {
    const pending = ctx.pendingSelection;
    const quote = pending?.quote.trim() ?? '';
    if (quote === '' || pending === undefined || pending === null) {
      return quote === '' ? null : { quote };
    }
    return { quote, locator: pending.locator };
  };

  const ensureAssistantPanel = (): AssistantPanel => {
    if (assistantPanel !== null) {
      return assistantPanel;
    }
    assistantPanel = createAssistantPanel({
      t: ctx.t,
      host: () => ctx.root,
      // Surface 注入：阅读器接管 portal 挂载/主题采纳与右栏钉位、触屏 sheet 判定。
      surface: {
        mount: (panel, host) => {
          // 阅读器令牌原样抄入，不把强调色改写成正文色。
          syncAssistantHostTheme(panel, host);
          const layer = host.ownerDocument?.body ?? document.body;
          if (panel.parentNode !== layer) {
            layer.appendChild(panel);
          }
        },
        pin: (panel, host) => {
          const pane =
            typeof host.closest === 'function'
              ? (host.closest<HTMLElement>('#lightink-editor-area') ?? host)
              : host;
          pinFixedOverlay(panel, pane);
        },
        unpin: (panel) => {
          unpinFixedOverlay(panel);
        },
        touchMode: readerChromeTouchMode,
        requestClose: () => closeAssistantPanel(),
      },
      chapterContext: assistantChapterContext,
      showPermissionMode: true,
      // 未配置引导：回合架并打开 Manage（main.ts 监听 lightink:open-manage）。
      openSettings: () => {
        closeAssistantPanel();
        ctx.deps.onReturnToShelf?.();
        if (typeof document !== 'undefined' && typeof CustomEvent === 'function') {
          document.dispatchEvent(new CustomEvent('lightink:open-manage'));
        }
      },
      // 摘要保存为标注（章节级空 quote 锚点，note 文本 = 摘要）。
      saveAnnotation: (text) => {
        if (text === '') {
          return;
        }
        ctx.annotation.appendAnnotation(
          'note',
          ctx.annotation.currentPositionLocator(),
          undefined,
          text,
        );
      },
      readHistory: ctx.deps.readAssistantHistory,
      writeHistory: ctx.deps.writeAssistantHistory,
      clearHistory: ctx.deps.clearAssistantHistory,
      historyKey: () => ctx.sessionAnnotation.contentHash(),
      currentSelection: () => ctx.pendingSelection?.quote.trim() ?? '',
      currentPage: () =>
        ctx.pdfHandle !== null ? ctx.pdfHandle.controller.page : undefined,
      createToolSession: () =>
        createAssistantToolSession({
          outline: () => ctx.readerOutline,
          currentChapter: () => {
            const current = assistantChapterContext();
            if (current === null) {
              return null;
            }
            return {
              text: current.text,
              title: current.title,
              ...(current.kind === 'pdf'
                ? { page: ctx.pdfHandle?.controller.page }
                : {
                    chapter:
                      ctx.readerState.locationKind === 'chapter' && ctx.readerState.current > 0
                        ? ctx.readerState.current - 1
                        : ctx.dom.firstVisibleChapter(),
                  }),
            };
          },
          chapterText: assistantChapterText,
          search: {
            run: async (query) => {
              await runAssistantSessionSearch(ctx.sessionSearch, query);
            },
            hitViews: () =>
              ctx.sessionSearch.hitViews().map((hit) => ({
                snippet: hit.snippet,
                location: hit.location,
                key: hit.key,
                payload: hit.payload,
              })),
            hitsState: () => ({ hasMore: ctx.sessionSearch.hitsState().hasMore }),
          },
          selection: assistantToolSelection,
          bookInfo: () => ({ title: ctx.loadedTitle }),
          currentLocator: () => ctx.annotation.currentPositionLocator(),
          appendAnnotation: (kind, locator, quote, note) => {
            ctx.annotation.appendAnnotation(kind, locator, quote, note);
          },
          permissionMode: loadAssistantPermissionMode(
            typeof localStorage === 'undefined' ? null : localStorage,
          ),
        }),
      jumpToLocator: (target) => {
        const resolved = resolveAssistantLocatorJump(ctx.readerOutline, target);
        if (resolved === null) {
          return;
        }
        if ('text' in resolved && 'anchor' in resolved) {
          ctx.jumpToOutlineItem(resolved);
          return;
        }
        if (resolved.page !== undefined) {
          if (ctx.pdfHandle !== null) {
            ctx.pdfHandle.scrollToPage(Math.max(1, resolved.page));
            ctx.paged.syncPageState();
            return;
          }
        }
        if (resolved.chapter !== undefined) {
          ctx.jumpToOutlineItem({
            level: 1,
            text: '',
            anchor: resolved.chapter,
            chapter: resolved.chapter,
          });
        }
      },
      openExternalLink: (href) => {
        void invoke('open_in_browser', { url: href }).catch(() => undefined);
      },
    });
    return assistantPanel;
  };

  const openAssistantPanel = (): void => {
    closeChromePanel();
    if (ctx.sessionAnnotation.sidebarVisibility().visible) {
      ctx.annotation.setSidebarVisible(false);
    }
    ensureAssistantPanel().open();
    syncChromeActionState();
  };

  const closeAssistantPanel = (): boolean => {
    if (!assistantOpen()) {
      return false;
    }
    assistantPanel?.close();
    syncChromeActionState();
    releaseImmersiveChrome();
    return true;
  };

  const askAssistantWithSelection = (action: 'explain' | 'summarize', quote: string): void => {
    if (!aiConfigured || quote.trim() === '') {
      return;
    }
    closeChromePanel();
    if (ctx.sessionAnnotation.sidebarVisibility().visible) {
      ctx.annotation.setSidebarVisible(false);
    }
    ensureAssistantPanel().askWithSelection(action, quote);
    syncChromeActionState();
  };

  const destroyAssistantPanel = (): void => {
    assistantPanel?.destroy();
    assistantPanel = null;
  };

  const syncChromeActionState = (): void => {
    if (typeof ctx.root.querySelector !== 'function') {
      return;
    }
    for (const action of ['toc', 'typography', 'assistant'] as const) {
      const button = ctx.root.querySelector<HTMLButtonElement>(
        `[data-reader-chrome-action="${action}"]`,
      );
      if (button === null) {
        continue;
      }
      const open = action === 'assistant' ? assistantOpen() : ctx.chromePanel === action;
      button.classList.toggle('is-open', open);
      button.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    const comicTypeButton = ctx.pageHost.querySelector<HTMLButtonElement>(
      '.lightink-reader-comic-typography',
    );
    if (comicTypeButton !== null) {
      const open = ctx.chromePanel === 'typography';
      comicTypeButton.classList.toggle('is-open', open);
      comicTypeButton.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener(ASSISTANT_AI_CONFIGURED_EVENT, onAiConfigured);
  }
  void refreshAiConfigured();

  const activeDoc = (): Document | null =>
    ctx.root.ownerDocument ?? (typeof document === 'undefined' ? null : document);

  const isExternalOverlayOpen = (): boolean =>
    ctx.sessionAnnotation.sidebarVisibility().visible ||
    ctx.chromePanel !== null ||
    assistantOpen() ||
    ctx.annotation.isLookupPanelVisible() ||
    hasActiveModalOverlay(activeDoc());

  const releaseImmersiveChrome = (): void => {
    if (readerChromeTouchMode()) {
      ctx.readerChrome?.dismiss();
    } else {
      ctx.readerChrome?.syncStayRevealed();
    }
    ctx.cbzHandle?.scheduleChromeHide?.();
    ctx.zoom.refreshViewport();
  };

  let panelAnchor: HTMLElement | null = null;
  const closeChromePanel = (): boolean => {
    if (ctx.chromePanel === null) {
      return false;
    }
    const closing = ctx.chromePanel === 'toc' ? ctx.tocPanel : ctx.typePanel;
    const returnFocus = closing.contains(document.activeElement) && !readerChromeTouchMode();
    const anchor = panelAnchor;
    panelAnchor = null;
    const other = ctx.chromePanel === 'toc' ? ctx.typePanel : ctx.tocPanel;
    ctx.chromePanel = null;
    // 触屏 sheet 经 pinFixedOverlay 进入模块级 touchSheetPins（强引用 Map +
    // 键盘 MutationObserver）；关闭必须对称 unpin，否则观察者跨会话存活并
    // 回写已隐藏/已 detach 的面板。桌面端不 pin，保持原口径不动。
    if (readerChromeTouchMode()) {
      // 触屏退场：摘 data-open 走 220ms 出场过渡，收尾后置 hidden 并对称
      // unpin；桌面/jsdom 无过渡样式时同步落地（既有行为合同不变）。
      concealSheet(closing, () => {
        closing.hidden = true;
        if (readerChromeTouchMode()) {
          unpinFixedOverlay(closing);
        }
      });
      other.hidden = true;
      unpinFixedOverlay(other);
    } else {
      ctx.tocPanel.hidden = true;
      ctx.typePanel.hidden = true;
    }
    syncChromeActionState();
    releaseImmersiveChrome();
    if (returnFocus && anchor?.isConnected) anchor.focus({ preventScroll: true });
    return true;
  };

  const isInsideComicPageJump = (target: EventTarget | null): boolean => {
    const element =
      target instanceof Element
        ? target
        : target instanceof Node
          ? target.parentElement
          : null;
    return (
      element !== null &&
      typeof element.closest === 'function' &&
      element.closest('.lightink-reader-comic-jump') !== null
    );
  };

  const hasOpenComicPageJump = (): boolean => {
    const doc = activeDoc();
    return doc !== null && typeof doc.querySelector === 'function'
      ? doc.querySelector('.lightink-reader-comic-jump') !== null
      : false;
  };

  const dismissReaderOverlayStep = (): boolean => {
    // 漫画页码跳转弹窗以 aria-modal 挂于 body 最顶层：开启时必须最先退让，
    // 不得越过弹窗直接关闭底下的侧栏或排版浮层。
    if (hasOpenComicPageJump() && ctx.cbzHandle?.hideChrome() === true) {
      return true;
    }
    if (ctx.annotation.isLookupPanelVisible()) {
      ctx.annotation.hideLookupPanel();
      return true;
    }
    if (ctx.readerChrome !== null) {
      const closed = ctx.readerChrome.handleEscape();
      syncChromeRevealAttr();
      if (closed) return true;
    }
    if (ctx.selectionToolbar?.isVisible() === true) {
      ctx.annotation.hideSelectionToolbar();
      return true;
    }
    if (ctx.sessionAnnotation.sidebarVisibility().visible) {
      ctx.annotation.setSidebarVisible(false);
      return true;
    }
    if (closeAssistantPanel()) {
      return true;
    }
    if (closeChromePanel()) {
      return true;
    }
    if (ctx.cbzHandle?.hideChrome() === true) {
      return true;
    }
    return false;
  };

  const onDocumentEscapeCapture = (event: KeyboardEvent): void => {
    if (
      event.key !== 'Escape' ||
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      ctx.destroyed
    ) {
      return;
    }
    if (!ctx.sessionAnnotation.tabActive()) {
      return;
    }
    const target = event.target;
    if (hasActiveModalOverlay(activeDoc()) || isApplicationModalTarget(target)) {
      return;
    }
    // Search fields clear the query first. A second Escape closes the panel.
    if (target instanceof Element && target.closest('.lightink-reader-toc-search, .lightink-reader-annotation-panel')) return;
    // 漫画跳页弹窗自带 IME 安全 Escape 分层（输入框非空先清空、再关闭）；
    // 目标在弹窗内时放行给弹窗自身处理，不抢先调 hideChrome 或关闭底层面板。
    if (isInsideComicPageJump(target)) {
      return;
    }
    // 根内按键仍走 root keydown；body 上的排版/目录 sheet 才在捕获期消费，
    // 避免 Android 侧滑返回落到 leftover 直接合书。
    if (target instanceof Node && ctx.root.contains(target)) {
      return;
    }
    if (dismissReaderOverlayStep()) {
      event.preventDefault();
    }
  };

  /**
   * 标签可见性变化（切换标签时由宿主调用）。侧栏挂在阅读根上，仍要显式同步
   * hidden，避免切标签后操作非活动文档。标签可见状态与侧栏合成策略在
   * session-annotation 核心（只改 shown，不改偏好）；本壳只做覆盖层/搜索/面板收尾。
   */
  const setTabActive = (active: boolean): void => {
    if (!ctx.sessionAnnotation.setTabActive(active)) {
      return;
    }
    if (!active) {
      ctx.sessionProgress.pauseTiming();
      ctx.annotation.hideLookupPanel();
      ctx.annotation.hideSelectionToolbar();
      closeAssistantPanel();
      closeChromePanel();
      ctx.readerChrome?.dismiss();
      syncChromeRevealAttr();
      // 切走标签/回书架：系统栏必须恢复显示，不能停在沉浸隐藏态。
      // 漫画会话的系统栏由 comic chrome 自己成对管理，跳过防双写。
      if (ctx.cbzHandle === null) {
        syncSystemBarsVisible(true);
      }
      return;
    }
    ctx.sessionProgress.resumeTiming();
    // 切回标签时未完成的恢复重新计数重试（无待恢复时为空操作）。
    ctx.sessionProgress.retryPending();
    // 切回阅读标签：按当前 chrome 显隐重推系统栏（chrome 藏起则回沉浸态）。
    if (ctx.cbzHandle === null) {
      syncSystemBarsVisible(ctx.readerChrome?.isRevealed() === true);
    }
  };

  // R4：主题切换（浅↔深）时重应用 flow 帧文字色，消除深底深字/浅底浅字不可读。
  // PDF/CBZ 为栅格/位图，宿主背景走 CSS 变量随主题更新，无需重渲染。
  const onThemeChange = (): void => {
    if (ctx.destroyed) {
      return;
    }
    ctx.flowRenderer.syncTheme();
    syncOpenOverlayThemes();
  };

  const returnToShelf = (): void => {
    ctx.history.cancel();
    ctx.sessionProgress.pauseTiming();
    ctx.sessionProgress.persistNow();
    ctx.annotation.hideLookupPanel();
    closeAssistantPanel();
    closeChromePanel();
    ctx.readerChrome?.dismiss();
    syncChromeRevealAttr();
    ctx.deps.onReturnToShelf?.();
  };

  let undoTypography: { typography: ReaderTypography; layout: ReaderFlowLayout } | null = null;
  const applyTypographyPatch = (patch: Partial<ReaderTypography>): void => {
    const position = capturePosition(ctx);
    undoTypography = null;
    const next = saveReaderTypography(ctx.preferenceStorage, patch);
    dispatchReaderTypographyPref(next);
    ctx.zoom.refreshViewport();
    alignText(ctx, position);
    renderTypographyPanel();
  };

  const applyFlowLayout = (layout: ReaderFlowLayout, restoring = false): void => {
    const position = capturePosition(ctx);
    if (!restoring) undoTypography = null;
    const next = parseReaderLayout(layout);
    saveReaderLayout(ctx.preferenceStorage, next);
    const pdfLive = ctx.pdfHandle !== null || ctx.loadedExt === 'pdf';
    try {
      ctx.flow.holdLayoutSwitching(() => {
        // 直播 PDF：只改 EPUB 存储键，不写 host / html / 广播呈现。
        if (pdfLive) {
          return;
        }
        applyReaderLayout(ctx.root, next);
        if (typeof document !== 'undefined') {
          applyReaderDocumentLayout(document.documentElement, 'reader', next);
        }
        dispatchReaderFlowLayoutPref(next);
        // 先写 data-reading-layout：scroll 时 bindTouchPaging/bindClickPaging
        // 的 enabled()（仅 paginated）立刻为假，点翻失效且不吞纵向滑动。
        if (next === 'scroll') {
          ctx.flowRenderer.remasureScrollFrames();
        } else {
          ctx.flow.remasurePaginatedFrames();
        }
      });
    } finally {
      ctx.zoom.refreshViewport();
      alignText(ctx, position);
      renderTypographyPanel();
      ctx.readerChrome?.syncStayRevealed();
      syncChromeRevealAttr();
    }
  };

  const syncOpenOverlayThemes = (): void => {
    adoptReaderOverlayTheme(ctx.typePanel, ctx.root);
    adoptReaderOverlayTheme(ctx.tocPanel, ctx.root);
    if (ctx.sidebar !== null) {
      adoptReaderOverlayTheme(ctx.sidebar.element, ctx.root);
    }
    if (ctx.selectionToolbar !== null) {
      adoptReaderOverlayTheme(ctx.selectionToolbar.element, ctx.root);
    }
    if (assistantPanel !== null) {
      adoptReaderOverlayTheme(assistantPanel.element, ctx.root);
    }
  };

  const applyPaperTheme = (theme: ReaderThemeId): void => {
    const next = saveReaderTheme(ctx.preferenceStorage, theme);
    applyReaderTheme(ctx.root, next);
    const pane = ctx.dom.closestPane();
    if (pane !== null) {
      applyReaderTheme(pane, next);
    }
    ctx.flowRenderer.syncTheme();
    syncOpenOverlayThemes();
    notifyReaderWindowChrome();
    renderTypographyPanel();
  };

  const readerPanelCopy = (): ReaderChromePanelCopy => {
    const extraComicLabels = comicLocaleLabels(ctx.t);
    return {
    tocTitle: ctx.t('reader.toc.title'),
    tocEmpty: ctx.t('outline.empty'),
    tocSearch: ctx.t('outline.search'),
    tocEmptySearch: ctx.t('outline.emptySearch'),
    tocSearchCount: ctx.t('outline.searchCount'),
    tocCount: ctx.t('reader.toc.count'),
    tocOutline: ctx.t('reader.toc.outline'),
    tocThumbs: ctx.t('reader.toc.thumbs'),
    tocPage: ctx.t('reader.toc.page'),
    tocPages: ctx.t('reader.toc.pages'),
    typeTitle: ctx.t('reader.type.title'),
    close: ctx.t('dialog.close'),
    moreLayout: ctx.t('reader.type.moreLayout'),
    theme: ctx.t('reader.type.theme'),
    size: ctx.t('reader.type.size'),
    font: ctx.t('reader.type.font'),
    lineHeight: ctx.t('reader.type.lineHeight'),
    measure: ctx.t('reader.type.measure'),
    layout: ctx.t('reader.type.layout'),
    paginated: ctx.t('reader.type.paginated'),
    scroll: ctx.t('reader.type.scroll'),
    smaller: ctx.t('view.zoomOut'),
    larger: ctx.t('view.zoomIn'),
    fonts: {
      body: ctx.t('reader.font.body'),
      sans: ctx.t('reader.font.sans'),
      serif: ctx.t('reader.font.serif'),
      mono: ctx.t('reader.font.mono'),
    },
    lineHeights: [
      ctx.t('reader.type.spacing.tight'),
      ctx.t('reader.type.spacing.normal'),
      ctx.t('reader.type.spacing.relaxed'),
      ctx.t('reader.type.spacing.loose'),
    ],
    measures: [
      ctx.t('reader.type.width.narrower'),
      ctx.t('reader.type.width.narrow'),
      ctx.t('reader.type.width.normal'),
      ctx.t('reader.type.width.wide'),
      ctx.t('reader.type.width.wider'),
    ],
    themes: {
      white: ctx.t('reader.theme.white'),
      sepia: ctx.t('reader.theme.sepia'),
      gray: ctx.t('reader.theme.gray'),
      night: ctx.t('reader.theme.night'),
    },
    comic: {
      direction: ctx.t('reader.comic.direction'),
      spread: ctx.t('reader.comic.spread'),
      vertical: ctx.t('reader.comic.vertical'),
      strip: extraComicLabels.strip,
      paged: ctx.t('reader.comic.paged'),
      leftToRight: ctx.t('reader.comic.ltr'),
      rightToLeft: ctx.t('reader.comic.rtl'),
      singlePage: ctx.t('reader.comic.single'),
      doublePage: ctx.t('reader.comic.double'),
      autoPage: extraComicLabels.autoPage,
      fit: extraComicLabels.fit,
      fitWidth: ctx.t('reader.comic.fitWidth'),
      fitScreen: extraComicLabels.fitScreen,
      fitHeight: extraComicLabels.fitHeight,
      fitOriginal: extraComicLabels.fitOriginal,
      cropMargins: ctx.t('reader.comic.cropMargins'),
      keepMargins: ctx.t('reader.comic.keepMargins'),
      margins: ctx.t('reader.comic.margins'),
    },
  };
  };

  const renderTocPanel = (): void => {
    const current = outlineLocationFromReader(ctx.readerState);
    const pdf = ctx.pdfHandle;
    const pdfPages: ReaderTocPdfPages | null =
      pdf === null
        ? null
        : {
            totalPages: pdf.controller.totalPages,
            page: pdf.controller.page,
            preview: (page, canvas, cssEdge, dpr) => pdf.preview(page, canvas, cssEdge, dpr),
            cancelPreview: (canvas) => pdf.cancelPreview(canvas),
            onSelectPage: (page) => {
              ctx.jumpToOutlineItem({ level: 1, text: '', anchor: page, page });
              closeChromePanel();
            },
          };
    fillReaderTocPanel(
      ctx.tocPanel,
      ctx.readerOutline,
      readerPanelCopy(),
      current,
      (item) => {
        ctx.jumpToOutlineItem(item);
        closeChromePanel();
      },
      () => {
        closeChromePanel();
      },
      pdfPages,
    );
  };

  /**
   * Typography panel format gate (R8): live format adapters are the
   * authority, the loaded extension covers the load window before a handle
   * exists, and anything undeterminable conservatively counts as flow.
   */
  const readerFormatKind = (): 'flow' | 'pdf' | 'comic' => {
    if (ctx.pdfHandle !== null || ctx.loadedExt === 'pdf') {
      return 'pdf';
    }
    if (ctx.cbzHandle !== null || (PAGE_EXTS.has(ctx.loadedExt) && ctx.loadedExt !== 'pdf')) {
      return 'comic';
    }
    return 'flow';
  };

  /** Map the comic sheet onto the live cbz handle; no new preference keys. */
  const comicTypographyControls = (): ReaderTypographyComicControls | null => {
    const handle = ctx.cbzHandle;
    if (handle === null) {
      return null;
    }
    return {
      preferences: handle.preferences,
      onPreferences: (patch) => {
        handle.setPreferences(patch);
        renderTypographyPanel();
      },
    };
  };

  /** R6: Map PDF typography controls onto the live pdf handle. */
  const pdfTypographyControls = (): ReaderTypographyPdfControls | null => {
    const handle = ctx.pdfHandle;
    if (handle === null) {
      return null;
    }
    const minScale = PDF_SCALE_STEPS[0] ?? 0.5;
    const maxScale = PDF_SCALE_STEPS[PDF_SCALE_STEPS.length - 1] ?? 3;
    return {
      scalePercent: handle.getScalePercent?.() ?? Math.round(handle.controller.scale * 100),
      fitMode: handle.getFitMode?.() ?? 'width',
      viewMode: handle.getViewMode?.() ?? 'scroll',
      effectiveViewMode: handle.getEffectiveViewMode?.() ?? 'scroll',
      rotation: handle.getRotation?.() ?? 0,
      filter: handle.getFilter?.() ?? 'original',
      canZoomIn: handle.controller.scale < maxScale,
      canZoomOut: handle.controller.scale > minScale,
      onZoomIn: () => {
        const changed = handle.zoomIn?.() ?? handle.controller.zoomIn();
        if (changed) {
          ctx.paged.syncPageState();
          void handle.rerender();
          renderTypographyPanel();
        }
      },
      onZoomOut: () => {
        const changed = handle.zoomOut?.() ?? handle.controller.zoomOut();
        if (changed) {
          ctx.paged.syncPageState();
          void handle.rerender();
          renderTypographyPanel();
        }
      },
      onResetScale: () => {
        if (handle.resetScale !== undefined) {
          handle.resetScale();
        } else {
          handle.controller.resetScale();
        }
        ctx.paged.syncPageState();
        void handle.rerender();
        renderTypographyPanel();
      },
      onFitMode: (mode) => {
        handle.setFitMode?.(mode);
        ctx.paged.syncPageState();
        renderTypographyPanel();
      },
      onViewMode: (mode) => {
        handle.setViewMode?.(mode);
        ctx.paged.syncPageState();
        renderTypographyPanel();
      },
      onRotateCw: () => {
        handle.rotateCw?.();
        ctx.paged.syncPageState();
        renderTypographyPanel();
      },
      onFilter: (filter) => {
        handle.setFilter?.(filter);
        renderTypographyPanel();
      },
    };
  };

  const syncTypographySummary = (): void => {
    const summary = ctx.typePanel.querySelector<HTMLElement>('.lightink-reader-measure-hint');
    if (!summary || readerFormatKind() !== 'flow') return;
    const current = loadReaderTypography(ctx.preferenceStorage);
    const frame = ctx.dom.chapterFrame(ctx.dom.firstVisibleChapter());
    const body = frame?.contentDocument?.body;
    const box = body?.querySelector<HTMLElement>('.lightink-reader-spread');
    const width = ctx.flowIsPaginated()
      ? Number.parseFloat(box?.style.columnWidth ?? '')
      : frame?.clientWidth;
    const fontPx = body?.ownerDocument.defaultView
      ? Number.parseFloat(body.ownerDocument.defaultView.getComputedStyle(body).fontSize)
      : 0;
    const constrained = width && width < readerTextMeasurePx(current.measureRem, fontPx) - 1;
    const fit = ctx.t('annotation.highlight') === '高亮' ? '已适应窗口' : 'Fit to window';
    summary.textContent = constrained ? fit : '';
    summary.hidden = !constrained;
  };

  const renderTypographyPanel = (): void => {
    const current = loadReaderTypography(ctx.preferenceStorage);
    const panel = ctx.typePanel;
    const focused = document.activeElement;
    const focusIndex = Array.from(panel.querySelectorAll('button, input')).indexOf(focused as HTMLElement);
    const scrollTop = panel.scrollTop;
    const layout = loadReaderLayout(ctx.preferenceStorage);
    fillReaderTypographyPanel(
      ctx.typePanel,
      current,
      loadReaderTheme(ctx.preferenceStorage),
      readerPanelCopy(),
      applyTypographyPatch,
      applyPaperTheme,
      (direction) =>
        applyTypographyPatch({
          fontScaleStep: nextReaderFontScaleStep(current.fontScaleStep, direction),
        }),
      layout,
      applyFlowLayout,
      readerFormatKind(),
      comicTypographyControls(),
      pdfTypographyControls(),
      closeChromePanel,
    );
    if (readerFormatKind() === 'flow') {
      const zh = ctx.t('annotation.highlight') === '高亮';
      const heading = panel.querySelector('.lightink-reader-type-head');
      const summary = document.createElement('span');
      summary.setAttribute('role', 'status');
      summary.className = 'lightink-reader-measure-hint';
      const reset = document.createElement('button');
      reset.type = 'button';
      reset.dataset.typeAction = 'reset';
      reset.textContent = undoTypography
        ? (zh ? '撤销重置' : 'Undo reset')
        : (zh ? '恢复默认' : 'Reset');
      reset.title = undoTypography ? reset.textContent : (zh ? '恢复默认排版' : 'Reset typography');
      reset.addEventListener('click', () => {
        const previous = undoTypography;
        undoTypography = previous ? null : { typography: current, layout };
        const next = saveReaderTypography(ctx.preferenceStorage, {
          ...(previous?.typography ?? DEFAULT_READER_TYPOGRAPHY),
          hideStatusBar: current.hideStatusBar,
        });
        dispatchReaderTypographyPref(next);
        applyFlowLayout(previous?.layout ?? DEFAULT_READER_FLOW_LAYOUT, true);
      });
      heading?.insertBefore(reset, heading.querySelector('.lightink-reader-panel-close'));
      panel.querySelector('[data-type-section="measure"]')?.appendChild(summary);
      syncTypographySummary();
    }
    panel.scrollTop = scrollTop;
    if (focusIndex >= 0) {
      const target = panel.querySelectorAll<HTMLInputElement | HTMLButtonElement>('button, input')[focusIndex];
      const fallback = panel.querySelector<HTMLElement>('[data-type-action="size"], .lightink-reader-panel-close');
      (target?.disabled || target?.closest('[hidden]') ? fallback : target)?.focus({ preventScroll: true });
    }
  };

  const openChromePanel = (next: 'toc' | 'typography'): void => {
    if (ctx.chromePanel === next) {
      closeChromePanel();
      return;
    }
    // 覆盖层互斥：助手面板让位给目录/排版 popover（反向开助手亦收 popover）。
    closeAssistantPanel();
    if (ctx.sessionAnnotation.sidebarVisibility().visible) {
      ctx.annotation.setSidebarVisible(false);
    }
    ctx.chromePanel = next;
    // 面板切换：被换下的面板直接隐藏（无退场过渡），同步摘 data-open，
    // 否则残留的 data-open 让下次 reveal 停在打开位（不播进场过渡）。
    // 激活面板先摘 hidden（reveal 契约：调用方负责显隐，助手只管 data-open）。
    if (next !== 'toc') {
      ctx.tocPanel.hidden = true;
      delete ctx.tocPanel.dataset.open;
    } else {
      ctx.tocPanel.hidden = false;
    }
    if (next !== 'typography') {
      ctx.typePanel.hidden = true;
      delete ctx.typePanel.dataset.open;
    } else {
      ctx.typePanel.hidden = false;
    }
    const panel = next === 'toc' ? ctx.tocPanel : ctx.typePanel;
    const action = next === 'toc' ? 'toc' : 'typography';
    const anchor =
      action === 'typography' && ctx.cbzHandle !== null
        ? (ctx.pageHost.querySelector<HTMLElement>('.lightink-reader-comic-typography') ??
          ctx.root.querySelector<HTMLElement>(`[data-reader-chrome-action="${action}"]`))
        : ctx.root.querySelector<HTMLElement>(`[data-reader-chrome-action="${action}"]`);
    panelAnchor = anchor;
    mountReaderOverlay(panel, ctx.root);
    if (next === 'toc') {
      renderTocPanel();
      positionReaderChromePanel(panel, ctx.root, anchor);
      activateReaderTocPanel(ctx.tocPanel);
    } else {
      panel.scrollTop = 0;
      renderTypographyPanel();
      positionReaderChromePanel(panel, ctx.root, anchor);
      if (!readerChromeTouchMode()) {
        panel.querySelector<HTMLElement>('[data-type-action="size"], [aria-pressed="true"], .lightink-reader-theme-swatch.is-active')
          ?.focus({ preventScroll: true });
      }
    }
    if (readerChromeTouchMode()) {
      // 进场过渡：pin（is-touch-sheet 几何）与内容渲染落地后再挂 data-open。
      revealSheet(panel);
    }
    syncChromeActionState();
  };

  const mountReaderChrome = (): void => {
    if (!canMountReaderChrome()) {
      return;
    }
    ctx.readerChrome = createReaderChrome(ctx.root, {
      touchMode: readerChromeTouchMode(),
      locale: ctx.t('reader.chrome.bookmark') === 'Bookmark' ? 'en' : 'zh-CN',
      labels: readerChromeCopy(ctx.t),
      // R3：未配置 AI 时阅读器顶栏入口保持温和可见（点击进入配置向导），与书架/编辑器一致。
      assistantAvailable: () => true,
      assistantConfigured: () => aiConfigured,
      onToggleCompanion: ctx.deps.onToggleCompanion,
      onOpenSettings: ctx.deps.onOpenSettings,
      onDestroy: () => {
        if (typeof document !== 'undefined') {
          document.removeEventListener(ASSISTANT_AI_CONFIGURED_EVENT, onAiConfigured);
        }
      },
      returnToShelf,
      openOutline: () => openChromePanel('toc'),
      openTypography: () => openChromePanel('typography'),
      openSearch: () => {
        closeAssistantPanel(); // 覆盖层互斥对称:开侧栏(搜索)反向收起助手面板
        ctx.search.openSearch();
      },
      openAssistant: () => openAssistantPanel(),
      toggleBookmark: () => ctx.bookmarks.toggleBookmarkAtCurrentPosition(),
      isBookmarked: () => ctx.bookmarks.bookmarkAtStatePosition(ctx.readerState) !== null,
      onBookmarkTick: (fraction) => ctx.bookmarks.jumpToBookmarkTick(fraction),
      toggleSidebar: () => {
        // 同上:侧栏转为可见时对称收起助手,避免两个右缘全高面板叠层。
        if (!ctx.sessionAnnotation.sidebarVisibility().visible) {
          closeAssistantPanel();
        }
        ctx.annotation.setSidebarVisible(!ctx.sessionAnnotation.sidebarVisibility().visible);
      },
      isOverlayOpen: () =>
        ctx.sessionAnnotation.sidebarVisibility().visible ||
        ctx.chromePanel !== null ||
        assistantOpen(),
      // 一次退一层：TOC/排版 → 助手面板 → 标注面板。点空白走同一条链。
      dismissOverlay: () => {
        if (closeChromePanel()) {
          return true;
        }
        if (closeAssistantPanel()) {
          return true;
        }
        if (ctx.sessionAnnotation.sidebarVisibility().visible) {
          ctx.annotation.setSidebarVisible(false);
          return true;
        }
        return false;
      },
      isSidebarVisible: () => ctx.sessionAnnotation.sidebarVisibility().visible,
      isSelectionToolbarVisible: () => ctx.selectionToolbar?.isVisible() === true,
      hideSelectionToolbar: () => ctx.annotation.hideSelectionToolbar(),
      stayRevealed: () =>
        ctx.cbzHandle === null &&
        ctx.pdfHandle === null &&
        !ctx.flowIsPaginated() &&
        ctx.dom.flowScrollContainer().scrollTop <= 16,
      suppressProgressDock: () =>
        ctx.pageHost.dataset.comicReader === 'true' || ctx.root.dataset.comicReader === 'true',
      onSeekProgress: goToProgress,
      describeProgress: (fraction) =>
        resolveScrubberPreview(fraction, ctx.readerState, ctx.readerOutline, ctx.t),
      onPrevChapter: () => {
        goToPrevChapter();
      },
      onNextChapter: () => {
        goToNextChapter();
      },
      pageJumpRange: () => {
        const pdf = ctx.pdfHandle;
        if (pdf === null || pdf.controller.totalPages <= 0) {
          return null;
        }
        return { current: pdf.controller.page, total: pdf.controller.totalPages };
      },
      onJumpToPage: (page) => {
        const pdf = ctx.pdfHandle;
        if (pdf === null) {
          return;
        }
        ctx.history.jump({ page }, () => {
          pdf.scrollToPage(page);
          ctx.paged.syncPageState();
          ctx.sessionProgress.schedulePersist();
        });
      },
      isCompanionOpen: () => ctx.companionActive || ctx.deps.isCompanionActive?.() === true,
      // Android 16 edge-to-edge：chrome 藏起时同步隐藏系统栏进入沉浸阅读，
      // 唤出时恢复。漫画会话的系统栏由 comic chrome 自己成对管理，跳过防双写；
      // 标签不活跃时（切走）保持系统栏显示，由 setTabActive 统一恢复。
      onRevealChange: (shown) => {
        if (ctx.cbzHandle !== null || ctx.pageHost.dataset.comicReader === 'true') {
          return;
        }
        if (!ctx.sessionAnnotation.tabActive()) {
          return;
        }
        syncSystemBarsVisible(shown);
      },
    });
    syncChromeProgress();
    pinChromeDocks();
    for (const panel of [ctx.tocPanel, ctx.typePanel]) {
      panel.addEventListener('keydown', (event) => containTabKey(event, panel));
    }
    ctx.root.append(ctx.tocPanel, ctx.typePanel);
    ctx.root.addEventListener('click', syncChromeRevealAttr);
    ctx.root.addEventListener('pointermove', syncChromeRevealAttr);
    ctx.readerChrome.syncStayRevealed();
    watchPageChrome();
    syncChromeRevealAttr();
    syncChromeActionState();
    if (typeof MutationObserver === 'function') {
      ctx.chromeRevealObserver = new MutationObserver(syncChromeRevealAttr);
      try {
        ctx.chromeRevealObserver.observe(ctx.readerChrome.element, {
          attributes: true,
          attributeFilter: ['data-reader-chrome-revealed', 'data-revealed', 'class'],
        });
      } catch {
        ctx.chromeRevealObserver = null;
      }
    }
  };

  return {
    watchPageChrome,
    pinChromeDocks,
    syncChromeProgress,
    goToPrevChapter,
    goToNextChapter,
    openTypographyPanel: () => openChromePanel('typography'),
    isExternalOverlayOpen,
    syncChromeRevealAttr,
    closeChromePanel,
    releaseImmersiveChrome,
    dismissReaderOverlayStep,
    onDocumentEscapeCapture,
    setTabActive,
    returnToShelf,
    applyTypographyPatch,
    applyFlowLayout,
    syncOpenOverlayThemes,
    syncTypographySummary,
    applyPaperTheme,
    onThemeChange,
    mountReaderChrome,
    openAssistantPanel,
    closeAssistantPanel,
    isAssistantPanelVisible: assistantOpen,
    askAssistantWithSelection,
    destroyAssistantPanel,
  };
}
