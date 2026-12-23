/**
 * `reader-annotation-surface` — reader-view 拆分（T5-kernel-split）的标注表面域：
 * sessionAnnotation 供数回调装配（侧栏 DOM/portal/焦点机械 + 搜索 marks 让位）、
 * 标注写路径（追加/移除/笔记更新 + tombstone）、划选工具栏与笔记弹层、
 * currentPositionLocator、跳转 jumpToAnnotation、侧栏 portal 接线
 * （ensureSidebar/pinSidebarOverlay/syncSidebarOverlayDom）与 flow 正文高亮
 * renderHighlights（PDF 文本层分派到 reader-paged-stage）。写队列与显隐裁决
 * 唯一实现在 session-annotation。纯移动自 reader-view.ts，行为不变。
 */

import {
  filterAnnotations,
  removeAnnotation,
  restoreAnnotation,
  updateAnnotationNote,
  type Annotation,
  type AnnotationColor,
  type AnnotationKind,
  type Locator,
} from '../annotations.js';
import {
  annotationMarkFromEventTarget,
  flowLocatorFromSelection,
  resolveTextQuoteRange,
} from '../annotation-locator.js';
import {
  annotationMarkSpec,
  paintAnnotationOverlays,
  renderAnnotationMarks,
  removeAnnotationMarks,
  type AnnotationMarkSpec,
} from '../annotation-render.js';
import { createAnnotationPanel, annotationLocationText } from '../annotation-panel.js';
import {
  formatCompanionQuoteMarkdown,
  isPortableBookId,
} from '../book-deep-link.js';
import {
  createSelectionToolbar,
  selectionClientRect,
} from '../selection-toolbar.js';
import {
  aiTranslateTargetLang,
  createLookupPanel,
  formatLookupEntries,
  initialTranslateSections,
  invokeAiTranslateConfig,
  invokeAiTranslateSelection,
  invokeWiktionaryLookup,
  lookupQuoteTooLong,
  lookupTooLongCopy,
  readerAidErrorMessage,
  readerAiErrorMessage,
  readerAidLocale,
  READER_AI_CONFIGURED_EVENT,
  type LookupPanel,
  type LookupTranslateSection,
  type LookupTranslateSource,
} from '../lookup-panel.js';
import { showNoteDialog } from '../note-dialog.js';
import { sessionCapabilitiesForExtension } from '../session/adapters.js';
import type { SessionAnnotationHost } from '../session/session-annotation.js';
import type { ReaderTarget } from '../sources/types.js';
import { mapFrameClientRect, revealPagedElement } from '../flow-renderer.js';
import { showToast } from '../../ui/toast.js';
import {
  concealSheet,
  revealSheet,
} from '../../ui/touch/sheet-transition.js';
import {
  mountReaderOverlay,
  pinFixedOverlay,
  unpinFixedOverlay,
} from '../reader-chrome-panels.js';
import { cssEscape, readerChromeTouchMode } from './reader-dom.js';
import { SEARCH_MARK_LINGER_MS } from './reader-search-surface.js';
import { PAGE_EXTS, type ReaderViewContext } from './reader-context.js';
import type { MessageKey } from '../../i18n/messages.js';

/** 仅用于稳定标注 id（无加密强度需求）。 */
function newAnnotationId(): string {
  const c = globalThis.crypto;
  if (c !== undefined && typeof c.randomUUID === 'function') {
    return c.randomUUID().slice(0, 8);
  }
  return `a-${Date.now().toString(36)}`;
}

export interface ReaderAnnotationSurface {
  createSessionHost(): SessionAnnotationHost;
  saveAnnotations(): Promise<void>;
  removeAnnotationById(id: string): void;
  setSelectionToolbarOpen(open: boolean): void;
  hideSelectionToolbar(): void;
  keepCommittedSelection(): boolean;
  openNote(annotation: Annotation): void;
  annotationFromMark(target: EventTarget | null): Annotation | null;
  ensureSelectionToolbar(): void;
  isLookupPanelVisible(): boolean;
  hideLookupPanel(): void;
  destroyLookupPanel(): void;
  currentPositionLocator(): Locator;
  appendAnnotation(
    kind: AnnotationKind,
    locator: Locator,
    quote: string | undefined,
    note: string | undefined,
    color?: AnnotationColor,
  ): void;
  addAnnotation(kind: AnnotationKind): void;
  jumpToAnnotation(annotation: Annotation): void;
  /** R10：深链回跳引擎（精准跳章/跳页/定位文本并可选 1.8s 脉冲高亮）。 */
  jumpToLocator(
    locator: Locator,
    options?: { readonly highlight?: boolean },
  ): Promise<boolean>;
  ensureSidebar(): void;
  renderSidebarAnnotations(): void;
  pinSidebarOverlay(): void;
  syncSidebarOverlayDom(): void;
  setSidebarVisible(visible: boolean): void;
  renderHighlights(): void;
  onFlowSelectionMouseUp(
    selection: Selection | null,
    chapter: number,
    body: HTMLElement,
    frame: HTMLIFrameElement,
  ): void;
  loadAnnotationsForSession(
    target: ReaderTarget,
    context: { signal: AbortSignal; isCurrent: () => boolean },
  ): Promise<void>;
  closeOpenNoteDialog(): void;
  /**
   * 直接派发标注生命周期 toast（书签开关复用通道；走与高亮/笔记相同的节流与
   * i18n 翻译，避开 appendAnnotation 跳过 bookmark 分支导致的 toast 漏发）。
   */
  notifyAnnotationChanged(kind: 'added' | 'removed', annotation: Annotation): void;
}

export function setupReaderAnnotationSurface(ctx: ReaderViewContext): ReaderAnnotationSurface {
  /** 触屏点结果关面板时保留查询；× / 下拉关闭仍清会话。 */
  let preserveSearchOnNextHide = false;
  /** 点搜索结果关面板：不要立刻 remasure+snap，否则 0 视口会把滚动吸回章首。 */
  let skipVisibleFrameSyncOnce = false;

  // —— 标注生命周期 feedback toast 节流（R17/R22）：500ms 内的多次派发合并
  // 为最后一次；added/removed 各持一份 timer 与待发标注。书签的成功反馈经
  // 书签开关处直派（同通道，复用同一节流与 i18n 翻译）。
  const ANNOTATION_TOAST_THROTTLE_MS = 500;
  type ToastKind = 'added' | 'removed';
  const toastTimers: Record<ToastKind, ReturnType<typeof setTimeout> | null> = {
    added: null,
    removed: null,
  };
  const pendingToast: Record<
    ToastKind,
    { readonly annotation: Annotation; readonly generation: number } | null
  > = {
    added: null,
    removed: null,
  };
  const annotationToastKey = (
    annotation: Annotation,
    kind: ToastKind,
  ): MessageKey => {
    if (annotation.kind === 'highlight') {
      return kind === 'added'
        ? 'annotation.toast.highlighted'
        : 'annotation.toast.unhighlighted';
    }
    if (annotation.kind === 'note') {
      return kind === 'added' ? 'annotation.toast.noteAdded' : 'annotation.toast.noteRemoved';
    }
    return kind === 'added' ? 'bookmark.toast.added' : 'bookmark.toast.removed';
  };
  const syncAnnotationBadge = (): void => {
    ctx.readerChrome?.setAnnotationBadge(filterAnnotations(ctx.annotations).length);
  };
  const restoreRemovedAnnotation = (snapshot: Annotation, generation: number): void => {
    if (ctx.destroyed) {
      return;
    }
    if (ctx.sessionLoad !== undefined && generation !== ctx.sessionLoad.generation()) {
      return;
    }
    ctx.annotations = restoreAnnotation(ctx.annotations, snapshot);
    renderHighlights();
    renderSidebarAnnotations();
    ctx.bookmarks.syncBookmarkIndicators();
    ctx.bookmarks.syncChromeBookmarkState();
    syncAnnotationBadge();
    void saveAnnotations();
  };
  const dispatchAnnotationToast = (kind: ToastKind, annotation: Annotation): void => {
    const generation = ctx.sessionLoad?.generation?.() ?? 0;
    pendingToast[kind] = { annotation, generation };
    if (toastTimers[kind] !== null) {
      return; // 窗口内多次派发：保留最后一次，到时一并派发（last-write-wins）
    }
    toastTimers[kind] = setTimeout(() => {
      toastTimers[kind] = null;
      const target = pendingToast[kind];
      pendingToast[kind] = null;
      if (
        target === null ||
        ctx.destroyed ||
        (ctx.sessionLoad !== undefined && target.generation !== ctx.sessionLoad.generation())
      ) {
        return;
      }
      const locale = readerAidLocale(ctx.t);
      if (kind === 'removed') {
        showToast('success', ctx.t(annotationToastKey(target.annotation, kind)), undefined, {
          locale,
          action: {
            label: ctx.t('edit.undo'),
            onClick: () => restoreRemovedAnnotation(target.annotation, target.generation),
          },
        });
        return;
      }
      showToast('success', ctx.t(annotationToastKey(target.annotation, kind)), undefined, {
        locale,
      });
    }, ANNOTATION_TOAST_THROTTLE_MS);
  };

  // —— 标注宿主会话（session-annotation）：启用判定（标注存储 × adapter
  // 能力声明 × 身份可用）、写队列与侧栏显隐策略唯一实现在核心；本壳只按
  // host 供数（侧栏 DOM/portal/焦点机械）并消费其裁决。 ——
  const host: SessionAnnotationHost = {
    storage: {
      readAnnotations: ctx.deps.readAnnotations,
      writeAnnotations: ctx.deps.writeAnnotations,
      getContentHash: ctx.deps.getContentHash,
    },
    notifySaveFailed: () => ctx.deps.notify?.(ctx.t('annotation.saveFailed')),
    notifyAnnotationChanged: (kind, annotation) => dispatchAnnotationToast(kind, annotation),
    isDestroyed: () => ctx.destroyed,
    ensureSidebarDom: () => ensureSidebar(),
    syncSidebarDom: () => syncSidebarOverlayDom(),
    isNarrowViewport: () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 700px)').matches,
    focusSidebarClose: () => {
      ctx.sidebar?.element
        .querySelector<HTMLButtonElement>('.lightink-reader-sidebar-close')
        ?.focus();
    },
    sidebarHoldsFocus: () =>
      ctx.sidebar !== null && ctx.sidebar.element.contains(document.activeElement),
    focusReaderRoot: () => ctx.root.focus(),
    closeChromePanel: () => ctx.chrome.closeChromePanel(),
    resetSearch: () => ctx.search.resetReaderSearch(),
    preserveSearchOnHide: () => {
      const keep = preserveSearchOnNextHide;
      preserveSearchOnNextHide = false;
      return keep;
    },
    releaseSearchMarks: () => {
      ctx.search.cancelSearchMarkLinger();
      ctx.searchMarkLingerTimer = setTimeout(() => {
        ctx.searchMarkLingerTimer = null;
        if (!ctx.destroyed) {
          ctx.sessionSearch.dropMarks();
        }
      }, SEARCH_MARK_LINGER_MS);
    },
    afterSidebarSync: () => {
      const sidebarClosed = !ctx.sessionAnnotation.sidebarVisibility().shown;
      if (skipVisibleFrameSyncOnce) {
        skipVisibleFrameSyncOnce = false;
        if (sidebarClosed) {
          ctx.chrome?.releaseImmersiveChrome();
        }
        return;
      }
      ctx.flow.syncVisibleFlowFrames();
      if (sidebarClosed) {
        ctx.chrome?.releaseImmersiveChrome();
      }
    },
    sidebarSearchQuery: () => ctx.sidebar?.getSearchQuery() ?? '',
    renderSidebarList: () => ctx.sidebar?.render(ctx.annotations),
  };
  const createSessionHost = (): SessionAnnotationHost => host;

  /** 写队列策略唯一实现在 session-annotation（按当前身份串行写入，失败提示带会话守卫）。 */
  const saveAnnotations = async (): Promise<void> => {
    await ctx.sessionAnnotation.save(ctx.annotations);
  };

  /** 移除标注（侧栏/划选工具栏共用）：v3 删除产 tombstone（同步合并按记录级
   * LWW 收敛，防复活），更新集合、经共享引擎清正文 mark、刷新书签表面、保存。
   * 派发 success toast：highlight/note 走通知通道（节流）；bookmark 由
   * 书签开关 reader-bookmarks 直派，避免重复提示。 */
  const removeAnnotationById = (id: string): void => {
    const removed = ctx.annotations.find((item) => item.id === id) ?? null;
    ctx.annotations = removeAnnotation(ctx.annotations, id);
    for (const doc of ctx.dom.flowDocuments()) {
      removeAnnotationMarks(doc.body, id);
      paintAnnotationOverlays(doc);
    }
    for (const layer of ctx.pageHost.querySelectorAll('.pdfViewer .textLayer')) {
      removeAnnotationMarks(layer, id);
    }
    renderSidebarAnnotations();
    ctx.bookmarks.syncBookmarkIndicators();
    ctx.bookmarks.syncChromeBookmarkState();
    syncAnnotationBadge();
    void saveAnnotations();
    if (removed !== null && removed.deletedAt === undefined) {
      host.notifyAnnotationChanged?.('removed', removed);
    }
  };

  const setSelectionToolbarOpen = (open: boolean): void => {
    if (open) {
      ctx.root.dataset.selectionToolbar = 'open';
      return;
    }
    delete ctx.root.dataset.selectionToolbar;
  };

  const hideSelectionToolbar = (preserveSource = false): void => {
    const pending = ctx.pendingSelection;
    ctx.pendingSelection = null;
    ctx.selectionToolbar?.hide();
    setSelectionToolbarOpen(false);
    if (preserveSource) return;
    if (pending?.frame !== null && pending?.frame !== undefined) {
      pending.frame.contentWindow?.getSelection()?.removeAllRanges();
    } else if (typeof window !== 'undefined') {
      window.getSelection()?.removeAllRanges();
    }
  };

  const keepCommittedSelection = (): boolean =>
    ctx.selectionToolbar?.isVisible() === true && ctx.pendingSelection !== null;

  const openNote = (annotation: Annotation): void => {
    if (annotation.kind !== 'note') {
      return;
    }
    void (async () => {
      const generation = ctx.sessionLoad.generation();
      const input = await showNoteDialog(
        document,
        annotation.note ?? '',
        { t: ctx.t, editing: true },
        annotation.quote,
      );
      if (input === null || ctx.destroyed || generation !== ctx.sessionLoad.generation()) {
        return;
      }
      ctx.annotations = updateAnnotationNote(ctx.annotations, annotation.id, input);
      renderSidebarAnnotations();
      void saveAnnotations();
    })();
  };

  const annotationFromMark = (target: EventTarget | null): Annotation | null => {
    const id = annotationMarkFromEventTarget(target)?.getAttribute('data-annotation-id') ?? '';
    if (id === '') {
      return null;
    }
    return ctx.annotations.find((item) => item.id === id) ?? null;
  };

  let lookupPanel: LookupPanel | null = null;
  let lookupEpoch = 0;
  let lookupAnchor: { left: number; top: number; width: number; height: number } | undefined;
  // AI 提供商态（R3）：四要素完备才显示工具栏 AI 翻译;目标语言覆盖项随取随用。
  let aiConfigured = false;
  let aiTargetLang: string | undefined;
  /** 译文面板当场切换的目标语言（覆盖 Manage 配置，仅本阅读会话）。 */
  let translateTargetLang: string | undefined;
  let aiMissing: readonly string[] = [];
  let aiConfiguredEpoch = 0;
  /** 译文视图会话：同一引文下的段级请求令牌（epoch 随面板级请求递增）。 */
  let translateSession: {
    quote: string;
    epoch: number;
    seq: Record<LookupTranslateSource, number>;
  } | null = null;

  const applyTranslateEnabled = (): void => {
    ctx.selectionToolbar?.setAiTranslateEnabled(aiConfigured);
    ctx.selectionToolbar?.setAiAssistEnabled(aiConfigured);
  };

  const refreshAiConfigured = async (): Promise<void> => {
    const epoch = ++aiConfiguredEpoch;
    let next: { configured: boolean; targetLang?: string; missing: readonly string[] };
    try {
      next = await invokeAiTranslateConfig();
    } catch {
      next = { configured: false, missing: [] };
    }
    if (ctx.destroyed || epoch !== aiConfiguredEpoch) {
      return;
    }
    aiConfigured = next.configured;
    aiTargetLang = next.targetLang;
    aiMissing = next.missing;
    applyTranslateEnabled();
  };

  /** Manage 页 AI 分组广播：事件只带 configured,目标语言覆盖项需重取全量配置。 */
  const onAiConfigured = (event: Event): void => {
    const configured = (event as CustomEvent<{ configured?: boolean }>).detail?.configured;
    if (typeof configured === 'boolean') {
      aiConfiguredEpoch += 1;
      aiConfigured = configured;
      applyTranslateEnabled();
    }
    void refreshAiConfigured();
  };
  if (typeof document !== 'undefined') {
    document.addEventListener(READER_AI_CONFIGURED_EVENT, onAiConfigured);
  }
  void refreshAiConfigured();

  const hideLookupPanel = (): void => {
    lookupEpoch += 1;
    translateSession = null;
    lookupAnchor = undefined;
    lookupPanel?.hide();
  };

  const destroyLookupPanel = (): void => {
    lookupEpoch += 1;
    translateSession = null;
    if (typeof document !== 'undefined') {
      document.removeEventListener(READER_AI_CONFIGURED_EVENT, onAiConfigured);
    }
    lookupPanel?.destroy();
    lookupPanel = null;
  };

  const ensureLookupPanel = (): LookupPanel => {
    if (lookupPanel !== null) {
      return lookupPanel;
    }
    lookupPanel = createLookupPanel({
      t: ctx.t,
      onDismiss: () => hideLookupPanel(),
      // 段内重试/idle 段触发（R3）：只重跑该来源段，其他段状态不受影响。
      onRetryTranslate: (source) => {
        if (translateSession === null) {
          return;
        }
        runTranslateSection(source, ctx.sessionLoad.generation());
      },
      onChangeTargetLang: (lang, quote) => {
        translateTargetLang = lang;
        runTranslate(quote, ctx.sessionLoad.generation());
      },
    });
    return lookupPanel;
  };

  const lookupRequestStale = (epoch: number, generation: number): boolean =>
    ctx.destroyed || generation !== ctx.sessionLoad.generation() || epoch !== lookupEpoch;

  const runLookup = (
    quote: string,
    generation: number,
    anchor?: { left: number; top: number; width: number; height: number },
  ): void => {
    if (anchor !== undefined) {
      lookupAnchor = anchor;
    }
    const epoch = ++lookupEpoch;
    translateSession = null;
    const panel = ensureLookupPanel();
    const locale = readerAidLocale(ctx.t);
    const trimmed = quote.trim();
    if (lookupQuoteTooLong(trimmed)) {
      panel.show(
        {
          kind: 'lookup',
          quote: trimmed,
          status: 'error',
          message: lookupTooLongCopy(ctx.t, aiConfigured),
          ...(lookupAnchor === undefined ? {} : { anchor: lookupAnchor }),
        },
        ctx.root,
      );
      return;
    }
    panel.show(
      {
        kind: 'lookup',
        quote: trimmed,
        status: 'loading',
        message: ctx.t('reader.lookup.loading'),
        ...(lookupAnchor === undefined ? {} : { anchor: lookupAnchor }),
      },
      ctx.root,
    );
    void (async () => {
      try {
        const entries = await invokeWiktionaryLookup(trimmed, locale);
        if (lookupRequestStale(epoch, generation)) {
          return;
        }
        const lines = formatLookupEntries(entries);
        if (lines.length === 0) {
          panel.show(
            {
              kind: 'lookup',
              quote: trimmed,
              status: 'empty',
              message: ctx.t('reader.lookup.empty'),
              ...(lookupAnchor === undefined ? {} : { anchor: lookupAnchor }),
            },
            ctx.root,
          );
          return;
        }
        panel.show(
          {
            kind: 'lookup',
            quote: trimmed,
            status: 'ready',
            lines,
            ...(lookupAnchor === undefined ? {} : { anchor: lookupAnchor }),
          },
          ctx.root,
        );
      } catch (error) {
        if (lookupRequestStale(epoch, generation)) {
          return;
        }
        panel.show(
          {
            kind: 'lookup',
            quote: trimmed,
            status: 'error',
            message: readerAidErrorMessage(ctx.t, error),
            ...(lookupAnchor === undefined ? {} : { anchor: lookupAnchor }),
          },
          ctx.root,
        );
      }
    })();
  };

  /**
   * 译文视图（R3）：打开面板并立即请求 AI 段；失败段可段内重试。
   */
  const runTranslate = (
    quote: string,
    generation: number,
    anchor?: { left: number; top: number; width: number; height: number },
  ): void => {
    if (anchor !== undefined) {
      lookupAnchor = anchor;
    }
    const epoch = ++lookupEpoch;
    const panel = ensureLookupPanel();
    const trimmed = quote.trim();
    if (trimmed === '') {
      translateSession = null;
      panel.show(
        {
          kind: 'translate',
          quote: trimmed,
          status: 'error',
          message: ctx.t('reader.lookup.translateTooLong'),
          ...(lookupAnchor === undefined ? {} : { anchor: lookupAnchor }),
        },
        ctx.root,
      );
      return;
    }
    translateSession = { quote: trimmed, epoch, seq: { ai: 0 } };
    panel.showTranslate(
      {
        quote: trimmed,
        sections: initialTranslateSections(ctx.t, aiConfigured),
        targetLang: translateTargetLang ?? aiTargetLang ?? 'auto',
        ...(lookupAnchor === undefined ? {} : { anchor: lookupAnchor }),
      },
      ctx.root,
    );
    if (aiConfigured) {
      runTranslateSection('ai', generation);
    }
  };

  /** 跑一个来源段：段级 seq 令牌保证只有该段最新请求的结果落盘。 */
  const runTranslateSection = (source: LookupTranslateSource, generation: number): void => {
    const session = translateSession;
    if (session === null) {
      return;
    }
    const quote = session.quote;
    const seq = ++session.seq[source];
    const panel = ensureLookupPanel();
    panel.updateTranslateSection({
      source,
      status: 'loading',
      message: ctx.t('reader.lookup.translateLoading'),
    });
    void (async () => {
      const stale = (): boolean =>
        ctx.destroyed ||
        generation !== ctx.sessionLoad.generation() ||
        translateSession === null ||
        translateSession.quote !== quote ||
        translateSession.epoch !== session.epoch ||
        translateSession.seq[source] !== seq;
      let section: LookupTranslateSection;
      const targetLang = aiTranslateTargetLang(
        ctx.t,
        readerAidLocale(ctx.t),
        translateTargetLang ?? aiTargetLang,
      );
      try {
        const result = await invokeAiTranslateSelection(quote, targetLang);
        section =
          result.text === ''
            ? { source, status: 'error', message: ctx.t('reader.ai.error.failed') }
            : { source, status: 'ready', lines: [result.text], truncated: result.truncated };
      } catch (error) {
        section = { source, status: 'error', message: readerAiErrorMessage(ctx.t, error, aiMissing) };
      }
      if (stale()) {
        // 会话已翻页（文档切换等）时不得把该段留在 loading——回到 idle，
        // 面板若仍可见，该段可再次触发（同会话内更新的 seq 由新调用接管）。
        if (!ctx.destroyed && generation !== ctx.sessionLoad.generation()) {
          panel.updateTranslateSection({ source, status: 'idle' });
        }
        return;
      }
      panel.updateTranslateSection(section);
    })();
  };

  /** 工具栏动作派发（R3）：确认后才创建/移除标注；复制始终可用。 */
  const ensureSelectionToolbar = (): void => {
    if (ctx.selectionToolbar !== null) {
      applyTranslateEnabled();
      void refreshAiConfigured();
      return;
    }
    ctx.selectionToolbar = createSelectionToolbar({
      t: ctx.t,
      onDismiss: () => hideSelectionToolbar(),
      onAction: (action, detail) => {
        const pending = ctx.pendingSelection;
        hideSelectionToolbar(action === 'aiTranslate' || action === 'explain' || action === 'summarize');
        if (pending === null) {
          return;
        }
        // 确认后清空来源选区（flow 为 iframe 选区，PDF 为主文档选区）。
        const clearSourceSelection = (): void => {
          if (pending.frame !== null) {
            pending.frame.contentWindow?.getSelection()?.removeAllRanges();
          } else {
            window.getSelection()?.removeAllRanges();
          }
        };
        if (action === 'lookup' || action === 'aiTranslate') {
          const generation = ctx.sessionLoad.generation();
          if (action === 'lookup') {
            runLookup(pending.quote, generation, pending.rect);
          } else {
            runTranslate(pending.quote, generation, pending.rect);
          }
          return;
        }
        if (action === 'explain' || action === 'summarize') {
          // R5：选区快捷动作——以选中文本为上下文在助手面板发起（不产生标注）。
          ctx.chrome.askAssistantWithSelection(action, pending.quote);
          return;
        }
        if (action === 'removeHighlight') {
          clearSourceSelection();
          if (pending.existingHighlightId !== null) {
            removeAnnotationById(pending.existingHighlightId);
          }
          return;
        }
        if (action === 'copy') {
          void navigator.clipboard?.writeText(pending.quote).catch(() => undefined);
          return;
        }
        if (action === 'insertQuote') {
          clearSourceSelection();
          const rawBookId = ctx.deps.bookId?.() ?? ctx.sessionAnnotation.contentHash();
          const portableBookId = isPortableBookId(rawBookId) ? rawBookId : null;
          const locationLabel = annotationLocationText(
            {
              id: '',
              kind: 'highlight',
              locator: pending.locator,
              quote: pending.quote,
              createdAt: 0,
            },
            ctx.t,
          );
          const locale = readerAidLocale(ctx.t);
          const markdown = formatCompanionQuoteMarkdown({
            quote: pending.quote,
            locator: pending.locator,
            bookId: portableBookId,
            bookTitle: ctx.loadedTitle,
            locationLabel,
            locale,
          });
          ctx.deps.onInsertCompanionQuote?.({
            quote: pending.quote,
            locator: pending.locator,
            bookId: portableBookId,
            bookTitle: ctx.loadedTitle,
            locationLabel,
            markdown,
          });
          return;
        }
        if (action === 'note') {
          void (async () => {
            const generation = ctx.sessionLoad.generation();
            const input = await showNoteDialog(document, '', { t: ctx.t }, pending.quote);
            if (input === null) {
              return; // 取消：保留选区、不产生标注
            }
            if (ctx.destroyed || generation !== ctx.sessionLoad.generation()) {
              return; // 弹层期间已切换文档/销毁：丢弃迟到保存
            }
            clearSourceSelection();
            appendAnnotation('note', pending.locator, pending.quote, input);
          })();
          return;
        }
        clearSourceSelection();
        appendAnnotation('highlight', pending.locator, pending.quote, undefined, detail?.color);
      },
    });
    applyTranslateEnabled();
    void refreshAiConfigured();
    mountReaderOverlay(ctx.selectionToolbar.element, ctx.root);
  };

  /** 当前阅读位置的定位器（书签/笔记用）。 */
  const currentPositionLocator = (): Locator => {
    if (ctx.pdfHandle !== null) {
      return { format: 'pdf', page: ctx.pdfHandle.controller.page, quote: '' };
    }
    if (ctx.cbzHandle !== null) {
      return { format: 'cbz', page: ctx.cbzHandle.currentPage };
    }
    const chapter = ctx.dom.firstVisibleChapter();
    const article = ctx.scrollHost.querySelector<HTMLElement>(
      `.lightink-reader-chapter[data-chapter-index="${chapter}"]`,
    );
    const body = article?.querySelector<HTMLIFrameElement>('.lightink-reader-chapter-frame')
      ?.contentDocument?.body;
    const text = body?.textContent ?? '';
    const visibleOffset = Math.max(0, ctx.scrollHost.scrollTop - (article?.offsetTop ?? 0));
    const progress =
      article === null || article === undefined || article.offsetHeight <= 0
        ? 0
        : Math.min(1, visibleOffset / article.offsetHeight);
    const start = Math.floor(text.length * progress);
    const anchor = {
      start,
      end: start,
      quote: '',
      prefix: text.slice(Math.max(0, start - 32), start),
      suffix: text.slice(start, start + 32),
    };
    if (ctx.loadedExt === 'txt') {
      return { format: 'text', chapter, ...anchor };
    }
    return { format: 'flow', chapter, ...anchor };
  };

  /** 追加标注并同步正文高亮/侧栏/书签表面/持久化；highlight/note 派发
   * success toast（节流）；bookmark 由 reader-bookmarks 直派避免重复提示。 */
  const appendAnnotation = (
    kind: AnnotationKind,
    locator: Locator,
    quote: string | undefined,
    note: string | undefined,
    color?: AnnotationColor,
  ): void => {
    const annotation: Annotation = {
      id: newAnnotationId(),
      kind,
      locator,
      quote,
      note,
      createdAt: Date.now(),
      color,
    };
    ctx.annotations = [...ctx.annotations, annotation];
    renderHighlights();
    renderSidebarAnnotations();
    ctx.bookmarks.syncBookmarkIndicators();
    ctx.bookmarks.syncChromeBookmarkState();
    syncAnnotationBadge();
    void saveAnnotations();
    if (annotation.kind !== 'bookmark') {
      host.notifyAnnotationChanged?.('added', annotation);
    }
  };

  /** 添加书签或笔记（笔记经多行弹层输入，取消不创建）。 */
  const addAnnotation = (kind: AnnotationKind): void => {
    if (kind === 'note') {
      void (async () => {
        const generation = ctx.sessionLoad.generation();
        const input = await showNoteDialog(document, '', { t: ctx.t });
        if (input === null) {
          return;
        }
        if (ctx.destroyed || generation !== ctx.sessionLoad.generation()) {
          return; // 弹层期间已切换文档/销毁：丢弃迟到保存
        }
        const pending = ctx.pendingSelection;
        if (pending !== null && pending.quote.trim() !== '') {
          ctx.pendingSelection = null;
          if (pending.frame !== null) {
            pending.frame.contentWindow?.getSelection()?.removeAllRanges();
          } else {
            window.getSelection()?.removeAllRanges();
          }
          appendAnnotation('note', pending.locator, pending.quote, input);
          return;
        }
        appendAnnotation('note', currentPositionLocator(), undefined, input);
      })();
      return;
    }
    appendAnnotation(kind, currentPositionLocator(), undefined, undefined);
  };

  /** 翻页分栏用 scrollLeft 对齐；滚动模式仍走 scrollIntoView。 */
  const revealFlowAnnotationTarget = (target: HTMLElement): void => {
    if (!ctx.flowIsPaginated()) {
      target.scrollIntoView?.({ block: 'center' });
      return;
    }
    const frameElement = target.ownerDocument.defaultView?.frameElement;
    const frame = frameElement instanceof HTMLIFrameElement ? frameElement : null;
    const article = frame?.closest<HTMLElement>('.lightink-reader-chapter') ?? null;
    const markChapter = Number(article?.dataset.chapterIndex);
    if (Number.isSafeInteger(markChapter)) {
      ctx.flow.setActiveChapter(markChapter);
    }
    if (
      frame !== null &&
      revealPagedElement(frame, target.ownerDocument, target, (nextFrame, nextDocument, options) => {
        ctx.flow.applyPaginatedDocument(nextFrame, nextDocument, options);
      })
    ) {
      return;
    }
    target.scrollIntoView?.({ block: 'center' });
  };

  /** 跳到标注位置（面板行跳转与进度轨书签刻度共用）：pdf/cbz 按页，flow/text 优先定位 mark。 */
  const jumpToAnnotation = (annotation: Annotation): void => {
    const loc = annotation.locator;
    const target = loc.format === 'pdf' || loc.format === 'cbz'
      ? { page: loc.page }
      : { chapter: loc.chapter };
    ctx.history.jump(target, () => {
      const chapter = target.chapter;
      if (chapter !== undefined) {
        ctx.flowRenderer.ensureChapter(chapter);
        if (ctx.dom.chapterFrame(chapter)?.dataset.frameReady !== 'true') {
          ctx.history.whenReady(chapter, () => revealAnnotation(annotation));
        }
      }
      revealAnnotation(annotation);
    });
  };

  const revealAnnotation = (annotation: Annotation): void => {
    const loc = annotation.locator;
    if (loc.format === 'pdf' && ctx.pdfHandle !== null) {
      ctx.pdfHandle.scrollToPage(loc.page);
      ctx.paged.syncPageState();
      ctx.pageHost
        .querySelector<HTMLElement>(`[data-annotation-id="${cssEscape(annotation.id)}"]`)
        ?.scrollIntoView({ block: 'center' });
      return;
    }
    if (loc.format === 'cbz') {
      ctx.cbzHandle?.scrollToPage(loc.page);
      ctx.paged.syncPageState();
      return;
    }
    // flow / text：优先定位到该条高亮的 <mark>，否则到章节。
    const chapter =
      loc.format === 'flow'
        ? loc.chapter
        : loc.format === 'text'
          ? loc.chapter
          : ctx.dom.firstVisibleChapter();
    if (chapter !== undefined && ctx.flowIsPaginated()) {
      ctx.flow.setActiveChapter(chapter);
    }
    const mark = Array.from(
      ctx.scrollHost.querySelectorAll<HTMLIFrameElement>('.lightink-reader-chapter-frame'),
    )
      .map(
        (frame) =>
          frame.contentDocument?.querySelector<HTMLElement>(
            `[data-annotation-id="${cssEscape(annotation.id)}"]`,
          ) ?? null,
      )
      .find((candidate): candidate is HTMLElement => candidate !== null);
    if (mark !== undefined) {
      revealFlowAnnotationTarget(mark);
      return;
    }
    if (loc.format === 'flow' || loc.format === 'text') {
      const frames =
        chapter === undefined
          ? Array.from(
              ctx.scrollHost.querySelectorAll<HTMLIFrameElement>('.lightink-reader-chapter-frame'),
            )
          : [
              ctx.scrollHost.querySelector<HTMLIFrameElement>(
                `.lightink-reader-chapter-frame[data-chapter-index="${chapter}"]`,
              ),
            ].filter((frame): frame is HTMLIFrameElement => frame !== null);
      for (const frame of frames) {
        const range =
          frame.contentDocument === null || frame.contentDocument === undefined
            ? null
            : resolveTextQuoteRange(frame.contentDocument.body, loc);
        const boundary = range?.startContainer;
        const raw =
          boundary instanceof HTMLElement
            ? boundary
            : boundary?.parentElement ?? null;
        if (raw !== null) {
          revealFlowAnnotationTarget(raw);
          return;
        }
      }
    }
    if (chapter !== undefined) {
      ctx.scrollHost
        .querySelector<HTMLElement>(`[data-chapter-index="${chapter}"]`)
        ?.scrollIntoView({ block: 'center' });
    }
  };

  const JUMP_PULSE_MS = 1800;

  const pulseElement = (target: HTMLElement | null | undefined): void => {
    if (target === null || target === undefined) {
      return;
    }
    target.classList.remove('lightink-reader-jump-pulse');
    void target.offsetWidth;
    target.classList.add('lightink-reader-jump-pulse');
    setTimeout(() => {
      target.classList.remove('lightink-reader-jump-pulse');
    }, JUMP_PULSE_MS);
  };

  const pulseRangeInRoot = (range: Range): HTMLElement | null => {
    try {
      const doc = range.startContainer.ownerDocument;
      if (doc === null) return null;
      if (range.startContainer === range.endContainer && range.startContainer.nodeType === 3) {
        const span = doc.createElement('span');
        span.className = 'lightink-reader-jump-pulse';
        range.surroundContents(span);
        setTimeout(() => {
          const parent = span.parentNode;
          if (parent === null) return;
          while (span.firstChild !== null) {
            parent.insertBefore(span.firstChild, span);
          }
          span.remove();
        }, JUMP_PULSE_MS);
        return span;
      }
      const boundary = range.startContainer;
      const el = boundary instanceof HTMLElement ? boundary : boundary.parentElement;
      pulseElement(el);
      return el;
    } catch {
      const boundary = range.startContainer;
      const el = boundary instanceof HTMLElement ? boundary : boundary.parentElement;
      pulseElement(el);
      return el;
    }
  };

  const waitForChapterFrameReady = (
    chapter: number,
    timeoutMs = 1200,
  ): Promise<HTMLIFrameElement | null> => {
    const existing = ctx.dom.chapterFrame(chapter);
    if (existing !== null && existing.dataset.frameReady === 'true') {
      return Promise.resolve(existing);
    }
    return new Promise((resolve) => {
      let settled = false;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(ctx.dom.chapterFrame(chapter));
      };
      const timer = setTimeout(finish, timeoutMs);
      ctx.history.whenReady(chapter, finish);
    });
  };

  const jumpToLocator = async (
    locator: Locator,
    options?: { readonly highlight?: boolean },
  ): Promise<boolean> => {
    if (ctx.destroyed) {
      return false;
    }
    ctx.sessionProgress.discardPending();
    const generation = ctx.sessionLoad.generation();
    const highlight = options?.highlight !== false;
    if (locator.format === 'pdf') {
      if (ctx.pdfHandle === null) {
        return false;
      }
      const total = ctx.pdfHandle.controller.totalPages;
      if (total <= 0) {
        return false;
      }
      const page = Math.min(total, Math.max(1, Math.floor(locator.page) || 1));
      ctx.pdfHandle.scrollToPage(page);
      ctx.paged.syncPageState();
      if (highlight) {
        const layer = ctx.pageHost.querySelector<HTMLElement>(
          `.pdfViewer .page[data-page-number="${page}"] .textLayer`,
        );
        const anchor = locator.anchor;
        const range =
          layer !== null && anchor !== undefined && (anchor.quote ?? '').trim() !== ''
            ? resolveTextQuoteRange(layer, anchor)
            : null;
        if (range !== null) {
          const target = pulseRangeInRoot(range);
          target?.scrollIntoView({ block: 'center' });
        } else {
          const pageEl = ctx.pageHost.querySelector<HTMLElement>(
            `.pdfViewer .page[data-page-number="${page}"]`,
          );
          pulseElement(pageEl);
        }
      }
      return true;
    }
    if (locator.format === 'cbz') {
      if (ctx.cbzHandle === null || ctx.cbzHandle.totalPages <= 0) {
        return false;
      }
      const page = Math.min(ctx.cbzHandle.totalPages, Math.max(1, Math.floor(locator.page) || 1));
      ctx.cbzHandle.scrollToPage(page);
      ctx.paged.syncPageState();
      if (highlight) {
        const slot = ctx.pageHost.querySelector<HTMLElement>(
          `.lightink-reader-cbz-slot[data-page-index="${page - 1}"]`,
        );
        pulseElement(slot);
      }
      return true;
    }
    if (ctx.flowChapterCount <= 0) {
      return false;
    }
    const rawChapter = locator.chapter ?? 0;
    const chapter = Math.min(ctx.flowChapterCount - 1, Math.max(0, Math.floor(rawChapter)));
    ctx.flowRenderer.ensureChapter(chapter);
    if (ctx.flowIsPaginated()) {
      ctx.flow.setActiveChapter(chapter);
    }
    const frame = await waitForChapterFrameReady(chapter);
    if (ctx.destroyed || ctx.sessionLoad.generation() !== generation) {
      return false;
    }
    const body = frame?.contentDocument?.body ?? null;
    if (body !== null && (locator.quote ?? '').trim() !== '') {
      const range = resolveTextQuoteRange(body, locator);
      if (range !== null) {
        const target = highlight
          ? pulseRangeInRoot(range)
          : range.startContainer instanceof HTMLElement
            ? range.startContainer
            : range.startContainer.parentElement;
        if (target !== null) {
          revealFlowAnnotationTarget(target);
          ctx.flow.syncFlowState();
          return true;
        }
      }
    }
    const article = ctx.scrollHost.querySelector<HTMLElement>(
      `.lightink-reader-chapter[data-chapter-index="${chapter}"]`,
    );
    if (article !== null) {
      if (!ctx.flowIsPaginated()) {
        article.scrollIntoView({ block: 'center' });
      }
      if (highlight) {
        pulseElement(body?.querySelector<HTMLElement>('p, h1, h2, h3') ?? article);
      }
      ctx.flow.syncFlowState();
      return true;
    }
    return false;
  };

  const ensureSidebar = (): void => {
    if (ctx.sidebar !== null) {
      return;
    }
    ctx.sidebarBackdrop = document.createElement('button');
    ctx.sidebarBackdrop.type = 'button';
    ctx.sidebarBackdrop.className = 'lightink-reader-sidebar-backdrop';
    ctx.sidebarBackdrop.tabIndex = -1;
    ctx.sidebarBackdrop.setAttribute('aria-hidden', 'true');
    ctx.sidebarBackdrop.hidden = !ctx.sessionAnnotation.sidebarVisibility().shown;
    ctx.sidebarBackdrop.addEventListener('click', () => setSidebarVisible(false));
    ctx.sidebar = createAnnotationPanel({
      t: ctx.t,
      onClose: () => setSidebarVisible(false),
      ...(ctx.deps.exportAnnotations !== undefined
        ? {
            onExport: (select, options, clearFilters) => {
              const generation = ctx.sessionLoad.generation();
              const scope = select();
              const rawBookId = ctx.deps.bookId?.() ?? ctx.sessionAnnotation.contentHash();
              return ctx.deps.exportAnnotations?.({
                title: ctx.loadedTitle,
                bookId: isPortableBookId(rawBookId) ? rawBookId : null,
                annotations: scope.matches,
                scope,
                options,
                clearFilters,
                current: () => ctx.destroyed || ctx.sessionLoad.generation() !== generation
                  ? null
                  : select(ctx.annotations),
              });
            },
          }
        : {}),
      // 漫画等位图格式无文本层：正文搜索固定为「不支持」空态（能力矩阵声明）。
      isDocumentSearchUnsupported: () => {
        if (ctx.loadedExt === '') {
          return false;
        }
        return sessionCapabilitiesForExtension(ctx.loadedExt)?.textSearch == null;
      },
      search: {
        onQuery: (nextQuery) => {
          if (nextQuery.trim() === '') {
            ctx.sessionSearch.clear();
            ctx.sidebar?.render(ctx.annotations);
            return;
          }
          ctx.sessionSearch.run(nextQuery);
        },
        onJump: (key) => {
          // 触屏：先关全页搜索再跳。搜索层盖住阅读器时量到的分栏/命中矩形
          // 不可用；关面板的 afterSidebarSync 还会 applyPaginatedDocument 把
          // 滚动吸回原页。先关、跳过这次 remasure，落点以命中为准。
          if (readerChromeTouchMode()) {
            preserveSearchOnNextHide = true;
            skipVisibleFrameSyncOnce = true;
            setSidebarVisible(false);
          }
          ctx.sessionSearch.activateKey(key);
        },
        onNext: () => ctx.sessionSearch.step(1),
        onPrev: () => ctx.sessionSearch.step(-1),
        onClear: () => {
          ctx.sessionSearch.clear();
          ctx.sidebar?.render(ctx.annotations);
        },
        onLoadMore: () => ctx.sessionSearch.loadMore(),
      },
      onJump: (annotation) => {
        jumpToAnnotation(annotation);
        if (readerChromeTouchMode()) {
          setSidebarVisible(false);
        }
      },
      onRemove: (annotation) => {
        removeAnnotationById(annotation.id);
      },
      onEditNote: (annotation) => {
        openNote(annotation);
      },
    });
    const { visible, shown } = ctx.sessionAnnotation.sidebarVisibility();
    ctx.sidebarShown = shown;
    ctx.sidebar.element.setAttribute('aria-hidden', visible ? 'false' : 'true');
    ctx.sidebar.element.hidden = !shown;
    ctx.root.append(ctx.sidebarBackdrop, ctx.sidebar.element);
    renderSidebarAnnotations();
  };

  const renderSidebarAnnotations = (): void => {
    // 搜索查询让位判定在 session-annotation 核心；DOM 渲染留视图。
    ctx.sessionAnnotation.syncSidebarList();
  };

  const pinSidebarOverlay = (): void => {
    if (ctx.sidebar === null || ctx.sidebar.element.hidden) {
      return;
    }
    if (readerChromeTouchMode()) {
      mountReaderOverlay(ctx.sidebar.element, ctx.root);
      pinFixedOverlay(ctx.sidebar.element, ctx.dom.closestPane() ?? ctx.root);
      if (ctx.sidebarShown && ctx.sidebar.element.dataset.open === undefined) {
        // 进场过渡：pin（is-touch-sheet 几何）落地后再挂 data-open，关闭位
        // 先经强制回流成为当前 computed style（退场窗口内不回补，防僵尸重开）。
        revealSheet(ctx.sidebar.element);
      }
      return;
    }
    if (ctx.flowIsPaginated()) {
      unpinFixedOverlay(ctx.sidebar.element);
      return;
    }
    pinFixedOverlay(ctx.sidebar.element, ctx.dom.closestPane() ?? ctx.root);
  };

  /** 侧栏覆盖层（含 portal 到共享 chrome 的部分）与当前显隐状态同步。 */
  const syncSidebarOverlayDom = (): void => {
    const { visible, shown } = ctx.sessionAnnotation.sidebarVisibility();
    ctx.sidebarShown = shown;
    ctx.root.classList.toggle('lightink-reader--sidebar', visible);
    // chromeHost（#lightink-main）是所有标签共享的，只在侧栏真正显示时占类。
    ctx.dom.chromeHost().classList.toggle('lightink-reader--sidebar', shown);
    ctx.dom.closestPane()?.classList.toggle('lightink-reader--sidebar', visible);
    ctx.sidebar?.element.setAttribute('aria-hidden', shown ? 'false' : 'true');
    if (ctx.sidebar !== null) {
      if (shown) {
        ctx.sidebar.element.hidden = false;
      } else if (!ctx.sidebar.element.hidden) {
        // 触屏退场：摘 data-open 滑出（220ms），收尾后置 hidden 并对称 unpin；
        // 桌面/jsdom 无过渡样式时同步落地，与既有行为一致。
        if (readerChromeTouchMode()) {
          const panel = ctx.sidebar.element;
          concealSheet(panel, () => {
            panel.hidden = true;
            if (readerChromeTouchMode()) {
              unpinFixedOverlay(panel);
            }
          });
        } else {
          ctx.sidebar.element.hidden = true;
          unpinFixedOverlay(ctx.sidebar.element);
        }
      } else {
        ctx.sidebar.element.hidden = true;
      }
    }
    if (ctx.sidebarBackdrop !== null) {
      ctx.sidebarBackdrop.hidden = !shown;
    }
    pinSidebarOverlay();
    ctx.chrome.pinChromeDocks();
  };

  /** 切换侧栏显隐（显隐策略唯一实现在 session-annotation 核心）。 */
  const setSidebarVisible = (visible: boolean): void => {
    ctx.sessionAnnotation.setSidebarVisible(visible);
  };

  /** 在 sandbox 正文文本节点中包裹高亮 quote（flow/txt，共享幂等引擎）；PDF 走文本层渲染。 */
  const renderHighlights = (): void => {
    if (ctx.loadedExt === 'pdf') {
      ctx.paged.renderPdfHighlights();
      return;
    }
    if (PAGE_EXTS.has(ctx.loadedExt)) {
      return;
    }
    const byChapter = new Map<number, AnnotationMarkSpec[]>();
    const unchaptered: AnnotationMarkSpec[] = [];
    for (const hl of ctx.annotations) {
      if (hl.deletedAt !== undefined) {
        continue; // tombstone 不渲染（v3：删除是带时钟的记录，不是缺席）
      }
      if ((hl.kind !== 'highlight' && hl.kind !== 'note') || hl.quote === undefined) {
        continue;
      }
      const locator = hl.locator;
      if (locator.format !== 'flow' && locator.format !== 'text') {
        continue;
      }
      const spec: AnnotationMarkSpec = annotationMarkSpec(hl, locator);
      const chapter = locator.format === 'flow' ? locator.chapter : locator.chapter;
      if (chapter === undefined) {
        unchaptered.push(spec);
        continue;
      }
      const list = byChapter.get(chapter);
      if (list === undefined) {
        byChapter.set(chapter, [spec]);
      } else {
        list.push(spec);
      }
    }
    const paintFrame = (doc: Document, specs: readonly AnnotationMarkSpec[]): void => {
      renderAnnotationMarks(doc.body, specs);
      paintAnnotationOverlays(doc);
    };
    for (const [chapter, specs] of byChapter) {
      const frame = ctx.scrollHost.querySelector<HTMLIFrameElement>(
        `.lightink-reader-chapter-frame[data-chapter-index="${chapter}"]`,
      );
      const doc = frame?.contentDocument;
      if (doc === null || doc === undefined) {
        continue;
      }
      paintFrame(doc, specs);
    }
    if (unchaptered.length > 0) {
      for (const frame of ctx.scrollHost.querySelectorAll<HTMLIFrameElement>(
        '.lightink-reader-chapter-frame',
      )) {
        const doc = frame.contentDocument;
        if (doc === null || doc.body === null) {
          continue;
        }
        paintFrame(doc, unchaptered);
      }
    }
  };

  /**
   * 划选确认（flow/txt，iframe 内）：桌面 mouseup 与触屏 selectionchange/touchend
   * 稳定后共用同一入口。捕获待确认划选并唤起既有工具栏，不新造 UI。
   */
  const onFlowSelectionMouseUp = (
    selection: Selection | null,
    chapter: number,
    body: HTMLElement,
    frame: HTMLIFrameElement,
  ): void => {
    const text = selection?.toString().trim() ?? '';
    if (selection === null || selection.rangeCount === 0 || text.length === 0) {
      // Keep the committed quote while the host toolbar is up. Clicking a
      // parent overlay blurs the iframe and collapses the live selection
      // (Kindle / Apple Books / epub.js snapshot the range on toolbar show).
      if (!keepCommittedSelection()) {
        hideSelectionToolbar();
      }
      return;
    }
    const locator = flowLocatorFromSelection(
      body,
      selection,
      chapter,
      ctx.loadedExt === 'txt' ? 'text' : 'flow',
    );
    if (locator === null) {
      hideSelectionToolbar();
      return;
    }
    // 选区锚点落在已有高亮 <mark data-annotation-id> 内时提供"取消高亮"。
    const anchorNode = selection.anchorNode;
    const anchorElement =
      anchorNode === null
        ? null
        : anchorNode.nodeType === 1
          ? (anchorNode as Element)
          : anchorNode.parentElement;
    const existingMark = anchorElement?.closest('[data-annotation-id][data-annotation-kind="highlight"]') ?? null;
    const rect = mapFrameClientRect(frame, selectionClientRect(selection.getRangeAt(0)));
    ctx.pendingSelection = {
      locator,
      quote: text,
      existingHighlightId: existingMark?.getAttribute('data-annotation-id') ?? null,
      frame,
      rect,
    };
    ensureSelectionToolbar();
    if (ctx.selectionToolbar === null) {
      return;
    }
    // iframe 内 rect 是 frame 视口坐标，叠加 frame 偏移换算为外层 client 坐标。
    // 分栏里 bounding rect 会横跨左右页，改用最后一行盒子锚定工具栏。
    ctx.selectionToolbar.showAt(
      rect,
      {
        canRemoveHighlight: existingMark !== null,
        aiTranslateEnabled: aiConfigured,
        aiAssistEnabled: aiConfigured,
        companionEnabled: ctx.companionActive || ctx.deps.isCompanionActive?.() === true,
      },
    );
    setSelectionToolbarOpen(true);
  };

  /** 会话管线标注装载钩子：启用判定/身份解析/读取/解析唯一实现在 session-annotation。 */
  const loadAnnotationsForSession = async (
    target: ReaderTarget,
    context: { signal: AbortSignal; isCurrent: () => boolean },
  ): Promise<void> => {
    const nextAnnotations = await ctx.sessionAnnotation.load(ctx.loadedExt, target, context);
    if (nextAnnotations === null) {
      return; // 未启用/过期（销毁/取消/世代失配）：不改状态（beforeCommit 已复位视图集合）
    }
    ctx.annotations = nextAnnotations;
    renderHighlights(); // flow/txt 正文与 PDF 文本层（含旧 anchor 数据重渲染）
    ctx.bookmarks.syncBookmarkIndicators(); // 页内书签角标随装载落位
    ctx.bookmarks.syncChromeBookmarkState();
    syncAnnotationBadge();
    ensureSidebar();
  };

  /** 关闭可能打开中的笔记弹层（切换/销毁时经 Escape 走正规 release，恢复背景 inert）。 */
  const closeOpenNoteDialog = (): void => {
    if (
      typeof document !== 'undefined' &&
      typeof document.querySelector === 'function' &&
      document.querySelector('.lightink-note-dialog') !== null &&
      typeof KeyboardEvent !== 'undefined'
    ) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    }
  };

  return {
    createSessionHost,
    saveAnnotations,
    removeAnnotationById,
    setSelectionToolbarOpen,
    hideSelectionToolbar,
    keepCommittedSelection,
    openNote,
    annotationFromMark,
    ensureSelectionToolbar,
    isLookupPanelVisible: () => lookupPanel?.isVisible() === true,
    hideLookupPanel,
    destroyLookupPanel,
    currentPositionLocator,
    appendAnnotation,
    addAnnotation,
    jumpToAnnotation,
    jumpToLocator,
    ensureSidebar,
    renderSidebarAnnotations,
    pinSidebarOverlay,
    syncSidebarOverlayDom,
    setSidebarVisible,
    renderHighlights,
    onFlowSelectionMouseUp,
    loadAnnotationsForSession,
    closeOpenNoteDialog,
    notifyAnnotationChanged: (kind, annotation) => dispatchAnnotationToast(kind, annotation),
  };
}
