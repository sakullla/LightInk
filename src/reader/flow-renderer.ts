/**
 * `flow-renderer` — 流式章节 iframe 的渲染与生命周期（T5 自 reader-view 拆出）。
 *
 * 负责：章节 <article>/<iframe> 创建（sandbox/CSP srcdoc）、frame load 后的
 * chrome 应用（阅读流式键默认翻页，与编辑器 lightink.reading.layout 分键；
 * 栏度量走 readerFlowSpreadFromTypography + 共享 --lightink-reader-column-*
 * 应用器）、帧高度同步、帧内 click/mouseup/keydown/wheel 接线与释放、
 * 远程图授权配对释放。
 * 编排壳（reader-view）保留生命周期/状态机/进度/接线，经 hooks 回调。
 * 可观察行为（sandbox、CSS 内联顺序、进度语义）与拆出前一致。
 * T8：章节资源钩子（EPUB 懒物化图片）按 IntersectionObserver 视口窗口
 * resolve/release；无 IO 环境退化为帧加载即物化。
 */

import type { MessageKey } from '../i18n/messages.js';
import { displayChapterTitle, markDuplicateChapterHeading } from './chapter-title.js';
import type { ReaderChapter } from './formats/types.js';
import { sanitizeReaderCss } from './sanitize-css.js';
import { ANNOTATION_HIGHLIGHT_API_CSS, paintAnnotationOverlays } from './annotation-render.js';
import {
  bindBlockedRemoteImages,
  type RemoteImagePolicy,
} from '../media/remote-image-policy.js';
import {
  advancePagedScroller,
  applyPagedPageStep,
  applyPagedProgress,
  applyPagedSpreadVars,
  cancelPagedTouchSlide,
  scrollPagedScrollerToEdge,
  clearPagedSpreadVars,
  createPagedGestureLock,
  createPagedWheelGate,
  isReadingNavKey,
  pagedColumnStep,
  pagedFrameStep,
  pagedGlyphInView,
  pagedProgressRatio,
  pagedScrollLeftForClientX,
  realPagedFragmentBox,
  type PagedScrollMotion,
  readingNavDirection,
  settlePagedRelease,
  snapPagedScroller,
} from '../ui/reading-layout.js';
import { playReaderPageBoundaryBounce } from './reader-progress-ui.js';
import { effectiveReaderPageTurnEffect } from './reader-prefs.js';
import {
  DEFAULT_SHORTCUTS,
  matchEvent,
  pagingShouldIgnoreTarget,
  READER_WHEEL_IGNORE_SELECTOR,
  wheelHitsPinnedReaderOverlay,
  wheelPagingShouldIgnoreEvent,
} from '../ui/shortcuts.js';
import {
  bindClickPaging,
  bindPointerTapPaging,
  bindTouchPaging,
  resolveTapPageDirection,
  TOUCH_TAP_NEXT_RATIO,
  TOUCH_TAP_PREV_RATIO,
} from '../ui/touch/reader-touch.js';
import {
  applyReaderDocumentLayout,
  clampReaderPageExtent,
  readerPageInnerPadPx,
  readerSurfaceIsCompact,
  applyReaderLayout,
  loadReaderLayout,
  parseReaderLayout,
  readerFlowSpreadFromTypography,
  readerTextMeasurePx,
} from './reader-layout.js';
import {
  READER_TYPOGRAPHY_VARS,
  applyReaderTypography,
  loadReaderTypography,
  normalizePageMargin,
  normalizeParagraphSpacing,
  normalizeReaderTypography,
  normalizeTextAlign,
  readerTypographyFontSizePx,
  resolveReaderFontFamily,
  type ReaderTypography,
} from './reader-typography.js';

/** Prefetch ±2; evict beyond this so a long book cannot keep every iframe. */
export const FLOW_CHAPTER_KEEP_RADIUS = 3;
/** 滚动停稳后再回收远章，避免换章当帧改 scrollTop 打断原生惯性。 */
export const FLOW_CHAPTER_EVICT_IDLE_MS = 160;

const FLOW_FRAME_CSP = [
  "default-src 'none'",
  "img-src data: blob: http: https:",
  "style-src 'unsafe-inline'",
  "font-src data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const FLOW_FRAME_CSS = `
:root { color-scheme: light dark; }
html, body {
  margin: 0;
  width: auto !important;
  max-width: none !important;
  color: var(--lightink-fg, inherit);
  background: var(--lightink-bg, transparent) !important;
  border: 0 !important;
  outline: none;
  box-shadow: none !important;
  -webkit-user-select: text;
  user-select: text;
}
html[data-reading-layout='paginated'] body div:not(.lightink-reader-spread),
html[data-reading-layout='paginated'] body section,
html[data-reading-layout='paginated'] body article,
html[data-reading-layout='paginated'] body main {
  width: auto !important;
  max-width: none !important;
  float: none !important;
  column-count: unset !important;
  column-width: unset !important;
  columns: unset !important;
  background-color: transparent !important;
  background-image: none !important;
  box-shadow: none !important;
}
body {
  color: inherit;
  font: inherit;
  line-height: var(--lightink-reader-line-height, 1.8);
  -webkit-touch-callout: none;
  -webkit-text-size-adjust: 100%;
  text-size-adjust: 100%;
  line-break: strict;
  overflow-wrap: anywhere;
}
/* R5 受控覆盖出版商正文样式：p/li/dd/blockquote 稳定响应用户的字号、行距、
   段间距、首行缩进与对齐偏好，同时显式保护标题、代码、表格与插图结构。 */
body p,
body li,
body dd,
body blockquote {
  font-family: var(--lightink-reader-font-family, inherit) !important;
  font-size: 1em !important;
  line-height: var(--lightink-reader-line-height, 1.8) !important;
}
body p {
  margin-top: 0 !important;
  margin-bottom: var(--lightink-reader-paragraph-spacing, 0.65em) !important;
  text-align: var(--lightink-reader-text-align, left) !important;
  text-indent: var(--lightink-reader-text-indent, 0) !important;
  orphans: 2;
  widows: 2;
}
body li,
body dd {
  margin-bottom: calc(var(--lightink-reader-paragraph-spacing, 0.65em) * 0.6);
  text-align: var(--lightink-reader-text-align, left);
}
body blockquote {
  margin: 0.9em 0;
  padding-left: 1em;
  border-left: 2px solid color-mix(in srgb, currentColor 24%, transparent);
  text-align: var(--lightink-reader-text-align, left);
}
p:has(> img:only-child),
p:has(> svg:only-child),
figure p,
figcaption {
  text-indent: 0 !important;
  text-align: center !important;
}
h1, h2, h3, h4, h5, h6 {
  font-weight: 650;
  line-height: 1.45;
  text-align: start;
  text-indent: 0 !important;
  text-wrap: balance;
  break-after: avoid;
}
h1 { font-size: 1.5em; margin: 1.5em 0 1em; }
h2 { font-size: 1.3em; margin: 1.5em 0 0.85em; }
h3 { font-size: 1.12em; margin: 1.4em 0 0.7em; }
pre, code, kbd, samp {
  font-family: var(--lightink-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace) !important;
  text-indent: 0 !important;
  text-align: left !important;
}
pre code {
  font-size: 0.92em !important;
  line-height: 1.55 !important;
}
table, th, td {
  text-indent: 0 !important;
}
@keyframes lightink-reader-jump-pulse {
  0% {
    background-color: color-mix(in srgb, var(--lightink-accent, #9a5828) 46%, transparent);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--lightink-accent, #9a5828) 55%, transparent);
  }
  70% {
    background-color: color-mix(in srgb, var(--lightink-accent, #9a5828) 24%, transparent);
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--lightink-accent, #9a5828) 30%, transparent);
  }
  100% {
    background-color: transparent;
    box-shadow: 0 0 0 0 transparent;
  }
}
.lightink-reader-jump-pulse {
  border-radius: 3px;
  animation: lightink-reader-jump-pulse 1.8s ease-out both;
}
html[data-reading-layout='scroll'],
html[data-reading-layout='scroll'] body {
  box-sizing: border-box;
  width: 100%;
  max-width: 100%;
  height: auto;
  min-height: 0;
  /* hidden：避免 Windows 经典滚动条槽把栏宽挤窄，末行折出 iframe 后再被裁掉。 */
  overflow: hidden;
  scrollbar-width: none;
}
html[data-reading-layout='scroll']::-webkit-scrollbar,
html[data-reading-layout='scroll'] body::-webkit-scrollbar {
  width: 0;
  height: 0;
}
html[data-reading-layout='scroll'] [data-reader-split-heading] {
  display: none !important;
}
/* Style the original block in place. Its text offsets are used for selection and annotations. */
html[data-reading-layout='paginated'] [data-reader-split-heading] {
  font-family: var(--lightink-reader-font-family, inherit) !important;
  font-size: clamp(1.2em, 1.55em, 38px) !important;
  font-weight: 650 !important;
  line-height: 1.4 !important;
  text-align: start !important;
  text-indent: 0 !important;
  text-wrap: balance;
  margin: 0 0 min(1.15em, 5vh) !important;
  padding: min(1.6em, 7vh) 0 0 !important;
  break-after: avoid;
  break-inside: avoid;
}
html[data-reading-layout='paginated'] [data-reader-split-heading]::before {
  content: '';
  display: block;
  width: 1.25em;
  height: 2px;
  border-radius: 2px;
  margin-bottom: 0.65em;
  background: var(--lightink-accent, currentColor);
}
@media (max-height: 380px) {
  html[data-reading-layout='paginated'] [data-reader-split-heading] {
    padding-top: 0 !important;
    margin-bottom: 0.6em !important;
  }
  html[data-reading-layout='paginated'] [data-reader-split-heading]::before {
    display: none;
  }
}
html[data-reading-layout='paginated'] {
  box-sizing: border-box;
  width: 100%;
  max-width: none !important;
  height: 100%;
  margin-inline: 0;
  padding: 0;
  overflow: hidden;
  overscroll-behavior: none;
  background: var(--lightink-bg, transparent) !important;
  border: none !important;
  outline: none !important;
  box-shadow: none !important;
  scrollbar-width: none;
}
/* Columns on a block box, not <html>: the iframe root is the viewport and
   does not create extra pages, so every turn jumped to the next chapter. */
html[data-reading-layout='paginated'] .lightink-reader-spread {
  box-sizing: border-box;
  width: 100% !important;
  height: 100% !important;
  max-height: 100% !important;
  column-width: var(--lightink-reader-column-width, 100%) !important;
  column-count: var(--lightink-reader-column-count, 1) !important;
  column-gap: var(--lightink-reader-column-gap, 0px) !important;
  column-fill: auto !important;
  /* auto, not hidden: WebView/Chromium often keeps scrollWidth == clientWidth
     for multicol + overflow:hidden, so wheel/click paging cannot move.
     Mouse drag-select freezes scrollLeft via bindPagedSelectScrollLock so
     native selection autoscroll cannot page the spread. */
  overflow-x: auto !important;
  overflow-y: hidden !important;
  /* JS owns horizontal turns. Native overflow-x inertia + host/iframe
     swipe handlers stacked several pages on one flick. */
  touch-action: pan-y;
  overscroll-behavior-x: none;
  scrollbar-width: none;
  background: var(--lightink-bg, transparent) !important;
  box-shadow: none !important;
}
html[data-reading-layout='paginated'] .lightink-reader-spread::-webkit-scrollbar {
  width: 0;
  height: 0;
}
html[data-reading-layout='paginated']::-webkit-scrollbar {
  width: 0;
  height: 0;
}
html[data-reading-layout='paginated'] body {
  box-sizing: border-box;
  height: auto;
  min-height: 100%;
  width: auto !important;
  max-width: none !important;
  margin-inline: 0;
  overflow: hidden;
  overflow-wrap: anywhere;
  word-break: break-word;
}
/* 只锁单张图/标题不被拦腰切断。figure 整块 avoid 会把「图+后面文字」一起推到下一栏，左栏变空。 */
img, table, pre, h1, h2, h3, h4, h5, h6 { break-inside: avoid; }
img, svg {
  box-sizing: border-box;
  max-width: 100% !important;
  width: auto !important;
  height: auto !important;
  display: block;
  margin: 1.1rem auto;
  object-fit: contain;
  touch-action: pan-y;
}
/* Scroll: never use vh inside the iframe (Readium). vh is the iframe
   viewport — often 150px — so covers shrink to thumbnails and plates
   either clip or overflow. JS writes absolute px onto these variables. */
html[data-reading-layout='scroll'] img,
html[data-reading-layout='scroll'] svg {
  max-width: min(100%, var(--lightink-reader-image-max-width, 100%)) !important;
  max-height: var(--lightink-reader-image-max-height, none) !important;
}
html[data-reading-layout='scroll'] img.lightink-reader-media--page,
html[data-reading-layout='scroll'] svg.lightink-reader-media--page {
  width: var(--lightink-reader-image-max-width, 100%) !important;
  height: var(--lightink-reader-image-max-height, auto) !important;
  max-width: var(--lightink-reader-image-max-width, 100%) !important;
  max-height: var(--lightink-reader-image-max-height, none) !important;
  margin-top: 0;
  margin-bottom: 0;
  object-fit: contain !important;
}
html[data-reading-layout='paginated'] img,
html[data-reading-layout='paginated'] svg {
  /* 一图一栏：双栏时一页两张。不给 figure 写 avoid，避免整块内容被推走。 */
  max-width: var(--lightink-reader-column-width, 100%) !important;
  max-height: var(--lightink-reader-image-max-height, var(--lightink-reader-page-height, 100%)) !important;
  width: auto !important;
  height: auto !important;
  box-sizing: border-box;
  margin-top: 0;
  margin-bottom: 0;
  break-inside: avoid;
  column-span: none;
}
html[data-reading-layout='paginated'] figure {
  max-width: var(--lightink-reader-column-width, 100%);
  margin: 0 auto;
  break-inside: auto;
}
table { max-width: 100%; border-collapse: collapse; }
th, td { padding: 0.35rem 0.5rem; border: 1px solid currentColor; }
pre { overflow-x: auto; white-space: pre-wrap; }
a { color: inherit; text-decoration: underline; }
mark.lightink-reader-highlight {
  display: inline !important;
  background: var(--lightink-annotation-color, #f2d675);
  color: #111;
  border-radius: 2px;
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
}
.lightink-reader-highlight-layer {
  position: fixed;
  inset: 0;
  z-index: 2;
  pointer-events: none;
}
.lightink-reader-highlight-rect {
  position: absolute;
  pointer-events: none;
  border-radius: 2px;
}
mark.lightink-reader-highlight[data-annotation-kind='note'] {
  background: var(--lightink-annotation-color, #f2d675);
  box-shadow: inset 0 -0.14em 0 var(--lightink-annotation-color, #9a5828);
  cursor: pointer;
}
mark.lightink-reader-highlight[data-annotation-kind='note']::after {
  content: '✎';
  font-size: 0.7em;
  margin-left: 0.15em;
  opacity: 0.8;
}
/* Native inactive selections otherwise become dark text on grey when the
   assistant or the note field takes focus outside the chapter frame. */
@media (forced-colors: none) {
  ::selection {
    color: var(--lightink-fg);
    background-color: color-mix(in srgb, var(--lightink-accent, #88522c) 26%, var(--lightink-bg));
  }
}
/* 搜索命中随主题：--lightink-selection/--lightink-accent 由 applyFlowTypography
   从宿主透传（iframe 是独立文档，变量不会继承），与宿主滚动区/PDF 文本层命中色
   对齐；未透传时回退 warm-light 硬编码档。 */
.lightink-reader-search-mark {
  background: var(--lightink-selection, rgba(154, 88, 40, 0.22));
  border-radius: 2px;
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
  overflow-anchor: none;
}
.lightink-reader-search-mark--current {
  background: color-mix(in srgb, var(--lightink-accent, #9a5828) 45%, transparent);
  box-shadow: inset 0 0 0 1px currentColor;
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
  overflow-anchor: none;
}
.lightink-remote-image-placeholder { display: flex; align-items: center; min-height: 2.5rem; }
${ANNOTATION_HIGHLIGHT_API_CSS}
`;

function readerPreferenceStorage(): {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
} | null {
  try {
    if (typeof localStorage === 'undefined') {
      return null;
    }
    return localStorage;
  } catch {
    return null;
  }
}

/** Stamp the flow root from the reader keys when the host has not yet applied them. */
function ensureReaderFlowChrome(root: HTMLElement): void {
  if (root.dataset.readingLayout !== 'scroll' && root.dataset.readingLayout !== 'paginated') {
    applyReaderLayout(root, loadReaderLayout(readerPreferenceStorage()));
  }
  const inlineScale = root.style.getPropertyValue(READER_TYPOGRAPHY_VARS.fontScale).trim();
  const computedScale = getComputedStyle(root).getPropertyValue(READER_TYPOGRAPHY_VARS.fontScale).trim();
  if (inlineScale === '' && computedScale === '') {
    applyReaderTypography(root, loadReaderTypography(readerPreferenceStorage()));
  }
}

function isFlowPaginated(root: HTMLElement): boolean {
  ensureReaderFlowChrome(root);
  return parseReaderLayout(root.dataset.readingLayout) === 'paginated';
}

function elementFromEventTarget(target: EventTarget | null): Element | null {
  if (target === null || typeof target !== 'object') {
    return null;
  }
  if (typeof (target as Element).closest === 'function') {
    return target as Element;
  }
  const parent = (target as Node).parentElement;
  return parent;
}

function isFlowAnnotationMarkTarget(target: EventTarget | null): boolean {
  return elementFromEventTarget(target)?.closest('[data-annotation-id], .lightink-reader-highlight') !== null;
}

/**
 * Host-side chapter titles, margins, and pane padding sit outside the iframe.
 * Scroll-mode wheel must still reach the same scroller as in-frame ticks.
 */
export function eventTargetsFlowScroller(
  target: EventTarget | null,
  root: HTMLElement,
): boolean {
  const element = elementFromEventTarget(target);
  if (element === null) {
    return false;
  }
  if (
    element.closest('.lightink-reader-pages') !== null ||
    element.closest(READER_WHEEL_IGNORE_SELECTOR) !== null
  ) {
    return false;
  }
  if (root.contains(element) || element === root) {
    return true;
  }
  const pane =
    typeof root.closest === 'function' ? root.closest('#lightink-editor-area') : null;
  return pane instanceof HTMLElement && (pane === element || pane.contains(element));
}

/**
 * Desktop pointer taps must not swallow EPUB in-book `#` navigation or
 * annotation marks — those still use the existing click path.
 */
export function shouldDeferFlowPointerTap(target: EventTarget | null): boolean {
  const element = elementFromEventTarget(target);
  if (element === null) {
    return false;
  }
  if (isFlowAnnotationMarkTarget(target)) {
    return true;
  }
  const href = element.closest('a[href]')?.getAttribute('href') ?? '';
  return href.startsWith('#');
}

/**
 * iframe 内点击：整章包在 `<a href>` 里时不能先 preventDefault 再丢掉，
 * 否则左右热区和顶栏切换都会没反应。章内 hash 仍走目录跳转。
 */
export function resolveFlowFrameClick(input: {
  href: string | null;
  clientX: number;
  viewportWidth: number;
  paginated: boolean;
}): { kind: 'page'; direction: 1 | -1 } | { kind: 'in-book-nav'; href: string } | { kind: 'surface' } {
  const href = input.href;
  if (href !== null && href.startsWith('#')) {
    return { kind: 'in-book-nav', href };
  }
  if (input.paginated) {
    const direction = resolveTapPageDirection(input.clientX, input.viewportWidth);
    if (direction !== null) {
      return { kind: 'page', direction };
    }
  }
  return { kind: 'surface' };
}

/** Apply an iframe wheel delta to the host scroller (same path as Markdown). */
export function applyFrameWheelToScroller(
  event: { deltaX: number; deltaY: number; deltaMode: number; ctrlKey: boolean; metaKey: boolean },
  scroller: { scrollTop: number; scrollLeft: number; clientHeight: number },
): boolean {
  if (event.ctrlKey || event.metaKey) {
    return false;
  }
  const line = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroller.clientHeight : 1;
  if (event.deltaY === 0 && event.deltaX === 0) {
    return false;
  }
  const beforeTop = scroller.scrollTop;
  const beforeLeft = scroller.scrollLeft;
  scroller.scrollTop += event.deltaY * line;
  scroller.scrollLeft += event.deltaX * line;
  return scroller.scrollTop !== beforeTop || scroller.scrollLeft !== beforeLeft;
}

/** Map an X inside the iframe document to the parent viewport. */
export function mapFrameClientX(frame: HTMLElement, clientX: number): number {
  if (typeof frame.getBoundingClientRect !== 'function') {
    return clientX;
  }
  return frame.getBoundingClientRect().left + clientX;
}

/** Map a Y inside the iframe document to the parent viewport. */
export function mapFrameClientY(frame: HTMLElement, clientY: number): number {
  if (typeof frame.getBoundingClientRect !== 'function') {
    return clientY;
  }
  return frame.getBoundingClientRect().top + clientY;
}

/** Map an iframe-local client rect to the parent viewport. */
export function mapFrameClientRect(
  frame: HTMLElement,
  rect: { left: number; top: number; width: number; height: number },
): { left: number; top: number; width: number; height: number } {
  if (typeof frame.getBoundingClientRect !== 'function') {
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  }
  const frameRect = frame.getBoundingClientRect();
  return {
    left: rect.left + frameRect.left,
    top: rect.top + frameRect.top,
    width: rect.width,
    height: rect.height,
  };
}

/**
 * Swallow a wheel whose pointer sits over a pinned overlay.
 * Used when WebView2 delivers the event to the iframe/host under the overlay.
 * Callers that already matched the overlay as `event.target` should return
 * without this, so the overlay can still scroll natively.
 */
export function swallowWheelOverPinnedOverlay(
  event: WheelEvent,
  frame: HTMLElement | null,
): boolean {
  const fromFrameDocument = frame !== null && event.currentTarget !== frame;
  const hostX = fromFrameDocument && frame !== null
    ? mapFrameClientX(frame, event.clientX)
    : event.clientX;
  const hostY = fromFrameDocument && frame !== null
    ? mapFrameClientY(frame, event.clientY)
    : event.clientY;
  const hostDocument =
    frame?.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  if (!wheelHitsPinnedReaderOverlay(hostX, hostY, hostDocument)) {
    return false;
  }
  event.preventDefault();
  event.stopPropagation();
  return true;
}

function clearPaginatedMediaInline(frameDocument: Document): void {
  for (const media of frameDocument.querySelectorAll<HTMLElement>('img, svg, figure')) {
    media.style.removeProperty('max-height');
    media.style.removeProperty('max-width');
    media.style.removeProperty('width');
    media.style.removeProperty('height');
    media.style.removeProperty('margin-top');
    media.style.removeProperty('margin-bottom');
    media.style.removeProperty('break-before');
    media.style.removeProperty('column-span');
    media.style.removeProperty('object-fit');
    media.classList.remove('lightink-reader-media--page');
  }
}

const PAGED_INLINE_BOX_PROPS = [
  'height',
  'min-height',
  'max-height',
  'width',
  'max-width',
  'margin-inline',
  'margin-left',
  'margin-right',
  'margin-top',
  'margin-bottom',
  'padding-left',
  'padding-right',
  'padding-top',
  'padding-bottom',
  'border',
  'overflow',
  'overflow-x',
  'overflow-y',
  'column-width',
  'column-count',
  'column-gap',
  'column-fill',
  'columns',
  'overscroll-behavior',
  '--lightink-reader-page-height',
  '--lightink-reader-page-step',
] as const;

/** `style.height = 'auto'` cannot beat `setProperty(..., 'important')` from columns. */
function clearPaginatedBoxInline(target: HTMLElement): void {
  clearPagedSpreadVars(target);
  for (const name of PAGED_INLINE_BOX_PROPS) {
    target.style.removeProperty(name);
  }
}

function workspaceModeFromHost(root: HTMLElement): string | undefined {
  const host =
    typeof root.closest === 'function' ? root.closest('[data-workspace-mode]') : null;
  if (host instanceof HTMLElement && host.dataset.workspaceMode) {
    return host.dataset.workspaceMode;
  }
  return root.dataset.workspaceMode;
}

function readerSurfaceActive(root: HTMLElement): boolean {
  const host =
    typeof root.closest === 'function' ? root.closest('[data-workspace-surface]') : null;
  if (host instanceof HTMLElement) {
    return host.dataset.workspaceSurface === 'reader';
  }
  return root.dataset.workspaceSurface === 'reader';
}

/** 宿主 html 上的触屏/Android 旗标（iframe 文档本身不带 data-android）。 */
function hostHasTouchFlags(root: HTMLElement): boolean {
  const fromRoot =
    typeof root.closest === 'function' ? root.closest('html') : null;
  const documentRoot =
    (fromRoot instanceof Element ? fromRoot : null) ??
    (typeof document !== 'undefined' ? document.documentElement : null);
  return (
    documentRoot instanceof Element &&
    (documentRoot.hasAttribute('data-android') ||
      documentRoot.hasAttribute('data-touch-primary'))
  );
}

function ancestorIsHidden(root: HTMLElement): boolean {
  let node: HTMLElement | null = root;
  while (node !== null) {
    if (node.hidden || node.style.display === 'none') {
      return true;
    }
    node = node.parentElement;
  }
  return false;
}

function pageFormatHostActive(root: HTMLElement): boolean {
  return (
    typeof root.querySelector === 'function' &&
    root.querySelector('.lightink-reader-pages[data-reader-active="true"]') !== null
  );
}

/** Visible, connected flow reader — not a hidden tab or PDF/comic host. */
function flowReaderSurfaceActive(root: HTMLElement): boolean {
  if (!root.isConnected || !readerSurfaceActive(root) || ancestorIsHidden(root)) {
    return false;
  }
  return !pageFormatHostActive(root);
}

/** Paginated flow only: host-side wheel/touch turns pages. */
function flowReaderHostActive(root: HTMLElement): boolean {
  return flowReaderSurfaceActive(root) && isFlowPaginated(root);
}

function syncReaderDocumentLayout(root: HTMLElement): void {
  if (typeof document === 'undefined' || document.documentElement == null) {
    return;
  }
  if (workspaceModeFromHost(root) !== 'reader') {
    return;
  }
  // Hidden leftover EPUB must not re-stamp html paginated while Markdown
  // occupies #lightink-editor-area[data-surface=markdown].
  const editorArea = document.getElementById('lightink-editor-area');
  if (editorArea?.dataset.surface === 'markdown') {
    return;
  }
  if (root.isConnected && !flowReaderSurfaceActive(root)) {
    return;
  }
  applyReaderDocumentLayout(
    document.documentElement,
    'reader',
    parseReaderLayout(root.dataset.readingLayout),
  );
}

function resolveReaderTypography(root: HTMLElement): ReaderTypography {
  ensureReaderFlowChrome(root);
  const inline = root.style;
  const computed = getComputedStyle(root);
  const read = (name: string): string =>
    inline.getPropertyValue(name).trim() || computed.getPropertyValue(name).trim();
  const indentRaw = read(READER_TYPOGRAPHY_VARS.textIndent);
  const spacingPresetRaw = read(READER_TYPOGRAPHY_VARS.paragraphSpacingPreset);
  const spacingRaw = read(READER_TYPOGRAPHY_VARS.paragraphSpacing);
  const paragraphSpacing =
    spacingPresetRaw !== ''
      ? normalizeParagraphSpacing(spacingPresetRaw)
      : spacingRaw === '0.35em'
        ? 'compact'
        : spacingRaw === '1em'
          ? 'relaxed'
          : spacingRaw === '1.4em'
            ? 'loose'
            : undefined;
  const pageMarginRaw = read(READER_TYPOGRAPHY_VARS.pageMargin) || root.dataset.readerPageMargin || '';
  return normalizeReaderTypography({
    fontFamily: read(READER_TYPOGRAPHY_VARS.fontFamily) || undefined,
    fontScaleStep: Number.parseFloat(read(READER_TYPOGRAPHY_VARS.fontScale)),
    lineHeight: Number.parseFloat(read(READER_TYPOGRAPHY_VARS.lineHeight)),
    measureRem: Number.parseFloat(
      read(READER_TYPOGRAPHY_VARS.measureRem) || read(READER_TYPOGRAPHY_VARS.measure),
    ),
    paragraphSpacing,
    textIndent: indentRaw !== '' ? indentRaw !== '0' && indentRaw !== '0px' && indentRaw !== '0em' : undefined,
    textAlign: read(READER_TYPOGRAPHY_VARS.textAlign)
      ? normalizeTextAlign(read(READER_TYPOGRAPHY_VARS.textAlign))
      : undefined,
    pageMargin: pageMarginRaw !== '' ? normalizePageMargin(pageMarginRaw) : undefined,
  });
}

const READER_SPREAD_CLASS = 'lightink-reader-spread';

export function readerPagedScroller(frameDocument: Document): HTMLElement {
  return (
    frameDocument.querySelector<HTMLElement>(`.${READER_SPREAD_CLASS}`) ??
    frameDocument.documentElement
  );
}

const pagedSelectScrollLocks = new WeakSet<HTMLElement>();

export function isPagedScrollerSelectLocked(scroller: HTMLElement): boolean {
  return pagedSelectScrollLocks.has(scroller);
}

/**
 * Freeze a paginated spread's horizontal scroll for a mouse/pen drag-select.
 * Chromium auto-scrolls `overflow-x: auto` while the selection is dragged,
 * which pages CSS columns as if the reader were turning. Do not toggle
 * overflow-x: hidden here: multicol + hidden often collapses scrollWidth.
 */
export function lockPagedScrollerForSelect(scroller: HTMLElement): () => void {
  if (pagedSelectScrollLocks.has(scroller)) {
    return () => undefined;
  }
  pagedSelectScrollLocks.add(scroller);
  const left = scroller.scrollLeft;
  const freeze = (): void => {
    if (scroller.scrollLeft !== left) {
      scroller.scrollLeft = left;
    }
  };
  const doc = scroller.ownerDocument;
  scroller.addEventListener('scroll', freeze);
  doc.addEventListener('pointermove', freeze, true);
  doc.addEventListener('mousemove', freeze, true);
  freeze();
  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    scroller.removeEventListener('scroll', freeze);
    doc.removeEventListener('pointermove', freeze, true);
    doc.removeEventListener('mousemove', freeze, true);
    pagedSelectScrollLocks.delete(scroller);
    scroller.scrollLeft = left;
  };
}

/**
 * Lock the paged scroller for the duration of a primary mouse/pen press.
 * Unlock runs in capture so `bindPointerTapPaging` (pointerup) and click
 * paging can still change `scrollLeft` after the freeze is gone. Touch is
 * skipped so swipe paging keeps native overflow-x.
 */
export function bindPagedSelectScrollLock(
  frameDocument: Document,
  options: {
    enabled(): boolean;
    scroller(): HTMLElement;
    hostDocument?: Document | null;
  },
): () => void {
  let unlock: (() => void) | null = null;
  const release = (): void => {
    unlock?.();
    unlock = null;
  };
  const onPointerDown = (event: Event): void => {
    const pointer = event as PointerEvent;
    if (!options.enabled()) {
      return;
    }
    if (typeof pointer.button === 'number' && pointer.button !== 0) {
      return;
    }
    if (pointer.pointerType === 'touch') {
      return;
    }
    release();
    unlock = lockPagedScrollerForSelect(options.scroller());
  };
  const onPointerUp = (): void => {
    release();
  };
  const capture = { capture: true } as const;
  frameDocument.addEventListener('pointerdown', onPointerDown, capture);
  frameDocument.addEventListener('pointerup', onPointerUp, capture);
  frameDocument.addEventListener('pointercancel', onPointerUp, capture);
  const frameWindow = frameDocument.defaultView;
  frameWindow?.addEventListener('pointerup', onPointerUp, capture);
  frameWindow?.addEventListener('pointercancel', onPointerUp, capture);
  const hostDocument =
    options.hostDocument === undefined
      ? (frameWindow?.parent?.document ?? null)
      : options.hostDocument;
  const bindHost = hostDocument !== null && hostDocument !== frameDocument;
  if (bindHost && hostDocument !== null) {
    hostDocument.addEventListener('pointerup', onPointerUp, capture);
    hostDocument.addEventListener('pointercancel', onPointerUp, capture);
    hostDocument.addEventListener('mouseup', onPointerUp, capture);
  }
  return () => {
    release();
    frameDocument.removeEventListener('pointerdown', onPointerDown, capture);
    frameDocument.removeEventListener('pointerup', onPointerUp, capture);
    frameDocument.removeEventListener('pointercancel', onPointerUp, capture);
    frameWindow?.removeEventListener('pointerup', onPointerUp, capture);
    frameWindow?.removeEventListener('pointercancel', onPointerUp, capture);
    if (bindHost && hostDocument !== null) {
      hostDocument.removeEventListener('pointerup', onPointerUp, capture);
      hostDocument.removeEventListener('pointercancel', onPointerUp, capture);
      hostDocument.removeEventListener('mouseup', onPointerUp, capture);
    }
  };
}

function pagedElementGlyphLeft(element: HTMLElement): number {
  try {
    const lineHeight = Number.parseFloat(
      element.ownerDocument.defaultView?.getComputedStyle(element).lineHeight ?? '',
    );
    const boxes = Array.from(element.getClientRects()).map((rect) => ({
      left: rect.left,
      width: rect.width,
      height: rect.height,
    }));
    const real = realPagedFragmentBox(boxes, lineHeight);
    if (real !== null) {
      return real.left;
    }
  } catch {
    /* fall through */
  }
  return element.getBoundingClientRect().left;
}

/**
 * Align a paginated chapter iframe so `element` sits in the visible spread.
 * `scrollIntoView` only moves the vertical axis; CSS columns need scrollLeft.
 */
export function revealPagedElement(
  frame: HTMLIFrameElement,
  frameDocument: Document,
  element: HTMLElement,
  applyColumns: (
    frame: HTMLIFrameElement,
    frameDocument: Document,
    options?: { snap?: boolean },
  ) => void,
): boolean {
  applyColumns(frame, frameDocument, { snap: false });
  const scroller = readerPagedScroller(frameDocument);
  void scroller.offsetWidth;
  const step = pagedFrameStep(scroller);
  if (!(step > 0)) {
    return false;
  }
  const scrollerBox = scroller.getBoundingClientRect();
  const left = pagedElementGlyphLeft(element);
  if (pagedGlyphInView(left, scrollerBox.left, scroller.clientWidth)) {
    return true;
  }
  const target = pagedScrollLeftForClientX(
    left,
    scrollerBox.left,
    scroller.scrollLeft,
    step,
  );
  cancelPagedTouchSlide(scroller);
  scroller.scrollLeft = target;
  snapPagedScroller(scroller, step);
  const after = pagedElementGlyphLeft(element);
  return pagedGlyphInView(
    after,
    scroller.getBoundingClientRect().left,
    scroller.clientWidth,
  );
}

function ensureReaderSpread(frameDocument: Document): HTMLElement {
  const body = frameDocument.body;
  const existing = body.querySelector<HTMLElement>(`:scope > .${READER_SPREAD_CLASS}`);
  if (existing !== null) {
    for (const node of Array.from(body.childNodes)) {
      if (node === existing) {
        continue;
      }
      if (
        node instanceof HTMLElement &&
        node.classList.contains('lightink-reader-highlight-layer')
      ) {
        continue;
      }
      existing.appendChild(node);
    }
    return existing;
  }
  const spread = frameDocument.createElement('div');
  spread.className = READER_SPREAD_CLASS;
  while (body.firstChild !== null) {
    spread.appendChild(body.firstChild);
  }
  body.appendChild(spread);
  return spread;
}

function readerChapterTextIsSparse(frameDocument: Document): boolean {
  const body = frameDocument.body;
  if (body === null) {
    return false;
  }
  const blocks = body.querySelectorAll('p, li, h1, h2, h3, h4, blockquote');
  for (const block of blocks) {
    if ((block.textContent ?? '').replace(/\s+/g, '').length > 0) {
      return false;
    }
  }
  const text = (body.textContent ?? '').replace(/\s+/g, '');
  return text.length < 24;
}

function readerChapterLooksLikeCover(frameDocument: Document): boolean {
  const media = frameDocument.body?.querySelectorAll('img, svg');
  return media !== undefined && media.length === 1 && readerChapterTextIsSparse(frameDocument);
}

/** Consecutive full-page plates: one image per page, or the next one is clipped. */
function readerChapterLooksLikePlates(frameDocument: Document): boolean {
  const media = frameDocument.body?.querySelectorAll('img, svg');
  return media !== undefined && media.length >= 2 && readerChapterTextIsSparse(frameDocument);
}

/**
 * 章节 iframe 的纸色（R5/R6）：默认取阅读主题 --lightink-bg；摸鱼页面背景
 * 改写变量存在（透明或渐变，conceal-controller 写在 <html> 并继承到 root）
 * 时返回 transparent，让宿主层（.lightink-reader 的渐变/透明）透出——
 * iframe 是独立文档，宿主 conceal.css 管不到内部，若仍内联涂纸色会把
 * 渐变/透明全部挡住。正文墨色（--lightink-fg）不受影响。
 */
export function readerFramePaperColor(
  concealPageBackground: string,
  themePaper: string,
): string {
  return concealPageBackground.trim() !== '' ? 'transparent' : themePaper;
}

function readerPaperColor(root: HTMLElement): string {
  const computed = getComputedStyle(root);
  return readerFramePaperColor(
    computed.getPropertyValue('--lightink-conceal-page-background'),
    computed.getPropertyValue('--lightink-bg').trim() || computed.backgroundColor || 'transparent',
  );
}

/** Layout / visual viewport CSS width; NaN when the engine has no usable figure. */
function visualViewportCssWidth(): number {
  if (typeof window === 'undefined') {
    return Number.NaN;
  }
  const visual = window.visualViewport?.width;
  if (typeof visual === 'number' && Number.isFinite(visual) && visual > 0) {
    return visual;
  }
  return Number.isFinite(window.innerWidth) && window.innerWidth > 0
    ? window.innerWidth
    : Number.NaN;
}

/**
 * Compact/touch page width: reader root or visual viewport.
 * Never take an inflated iframe/host box (that path painted column-count:2).
 */
function resolveReaderVisualPageWidth(root: HTMLElement): number {
  const rootWidth = root.clientWidth;
  if (Number.isFinite(rootWidth) && rootWidth > 1) {
    return Math.round(rootWidth);
  }
  if (typeof root.getBoundingClientRect === 'function') {
    const painted = root.getBoundingClientRect().width;
    if (Number.isFinite(painted) && painted > 1) {
      return Math.round(painted);
    }
  }
  const visual = visualViewportCssWidth();
  if (Number.isFinite(visual) && visual > 1) {
    return Math.round(visual);
  }
  return Number.NaN;
}

function resolveFlowPageSpread(
  root: HTMLElement,
  viewport: { width: number; fontPx: number },
  frame: HTMLIFrameElement | null,
): {
  compact: boolean;
  pageWidth: number;
  innerWidth: number;
  widthUsable: boolean;
  pad: number;
  layout: ReturnType<typeof readerFlowSpreadFromTypography>;
} {
  const compact = readerSurfaceIsCompact(root);
  const frameRectWidth = Math.round(frame?.getBoundingClientRect().width || 0);
  const frameClientWidth = Math.round(frame?.clientWidth || 0);
  const frameBoxWidth = Math.max(frameRectWidth, frameClientWidth);
  const chapterEl =
    frame !== null && typeof frame.closest === 'function'
      ? frame.closest('.lightink-reader-chapter')
      : null;
  const chapterWidth =
    chapterEl instanceof HTMLElement
      ? Math.round(chapterEl.clientWidth || chapterEl.getBoundingClientRect().width || 0)
      : 0;
  const containerWidth = chapterWidth > 32 ? chapterWidth : frameBoxWidth;
  // When the outer viewport has real layout dimensions (> 32px), never let
  // pageWidth exceed the actual rendered chapter/frame box; otherwise a wider
  // viewport measurement overflows the iframe horizontally, clips the right
  // column, and shifts the dual-column spine off-center at high resolutions.
  // When viewport.width <= 32 (unlaid-out jsdom host), fall back to containerWidth.
  const desktopPageWidth =
    viewport.width <= 32
      ? Math.max(viewport.width, containerWidth)
      : containerWidth > 32
        ? Math.min(viewport.width, containerWidth)
        : viewport.width;
  const visualWidth = resolveReaderVisualPageWidth(root);
  const pageWidth = compact
    ? containerWidth > 32
      ? Math.min(visualWidth, containerWidth)
      : visualWidth
    : desktopPageWidth;
  const typography = resolveReaderTypography(root);
  const pad = readerPageInnerPadPx(viewport.fontPx, compact, typography.pageMargin);
  const widthUsable = Number.isFinite(pageWidth) && pageWidth > 1;
  const innerWidth = widthUsable ? Math.max(1, pageWidth - pad * 2) : Number.NaN;
  const layout = readerFlowSpreadFromTypography(
    innerWidth,
    viewport.fontPx,
    typography,
    compact,
  );
  return { compact, pageWidth, innerWidth, widthUsable, pad, layout };
}

/**
 * 帧内排版与纸墨色应用（含搜索命中色变量透传）。iframe 是独立文档，宿主的
 * 自定义属性不会继承：--lightink-selection/--lightink-accent 与纸墨色一样由
 * 宿主计算值写入帧 documentElement，使 .lightink-reader-search-mark 随主题；
 * 宿主未定义（空值）时不写入，FLOW_FRAME_CSS 回退 warm-light 档。
 */
export function applyFlowTypography(
  root: HTMLElement,
  frameDocument: Document,
  typography = resolveReaderTypography(root),
): void {
  const computed = getComputedStyle(root);
  const paper = readerPaperColor(root);
  const ink = computed.color || computed.getPropertyValue('--lightink-fg').trim() || 'inherit';
  const selection = computed.getPropertyValue('--lightink-selection').trim();
  const accent = computed.getPropertyValue('--lightink-accent').trim();
  applyReaderTypography(frameDocument.documentElement, typography);
  frameDocument.documentElement.style.setProperty('--lightink-bg', paper);
  frameDocument.documentElement.style.setProperty('--lightink-fg', ink);
  if (selection !== '') {
    frameDocument.documentElement.style.setProperty('--lightink-selection', selection);
  }
  if (accent !== '') {
    frameDocument.documentElement.style.setProperty('--lightink-accent', accent);
  }
  // Custom properties stop at the document boundary, including the body and sans presets.
  for (const token of ['--lightink-font-body', '--lightink-font-ui', '--lightink-font-mono']) {
    const value = computed.getPropertyValue(token).trim();
    if (value) frameDocument.documentElement.style.setProperty(token, value);
    else frameDocument.documentElement.style.removeProperty(token);
  }
  frameDocument.documentElement.style.background = paper;
  frameDocument.documentElement.style.color = ink;
  frameDocument.documentElement.style.colorScheme = computed.colorScheme || '';
  frameDocument.body.style.color = ink;
  frameDocument.body.style.background = paper;
  frameDocument.body.style.fontFamily = resolveReaderFontFamily(typography.fontFamily);
  frameDocument.body.style.fontSize =
    readerTypographyFontSizePx(typography, Number.parseFloat(computed.fontSize)) + 'px';
  frameDocument.body.style.lineHeight = String(typography.lineHeight);
  if (hostHasTouchFlags(root)) {
    frameDocument.body.style.setProperty('-webkit-touch-callout', 'none');
  }
}

function flowFrameSource(html: string, stylesheet = ''): string {
  const publisher = sanitizeReaderCss(stylesheet);
  return (
    '<!doctype html><html><head><meta charset="utf-8">' +
    `<meta http-equiv="Content-Security-Policy" content="${FLOW_FRAME_CSP}">` +
    (publisher === '' ? '' : `<style>${publisher}</style>`) +
    `<style>${FLOW_FRAME_CSS}</style></head><body>${html}</body></html>`
  );
}

/**
 * Empty iframes fire `load` for about:blank. Assigning srcdoc in the same turn
 * (remounting a chapter that already has html) leaves sourceAssigned true, so
 * that blank load binds an empty document and the later srcdoc load is ignored.
 * Chromium srcdoc documents are `about:srcdoc`. jsdom never parses srcdoc and
 * stays on about:blank, so tests still bind on a dispatched load.
 */
export function flowFrameLoadShouldBind(input: {
  sourceAssigned: boolean;
  frameBound: boolean;
  documentUrl: string;
  userAgent: string;
  hasSrcdocChrome: boolean;
}): boolean {
  if (!input.sourceAssigned || input.frameBound) {
    return false;
  }
  if (/jsdom/i.test(input.userAgent)) {
    return true;
  }
  if (input.documentUrl !== 'about:blank') {
    return true;
  }
  return input.hasSrcdocChrome;
}

/**
 * Scroll-mode iframe height: only the inner body content.
 * Never use html.scrollHeight after stretching the iframe — the root
 * viewport is at least as tall as the frame, so a 100000px probe would
 * lock the chapter to a blank page.
 *
 * The last block child's margin-bottom collapses with the (margin-less) body
 * and therefore never shows up in `body.scrollHeight`. Without adding it back
 * the chapter's trailing spacing (paragraph/image bottom margin) gets clipped
 * by the frame's `overflow: hidden`, visually hiding the tail of every chapter.
 *
 * `scrollHeight` can also miss a last wrapped line when the iframe later
 * reserves a classic scrollbar gutter and the line box sits past the
 * previously measured content height. Prefer the last painted box bottom.
 */
export function flowFrameContentHeight(frameDocument: Document): number {
  const body = frameDocument.body;
  if (body === null) {
    return 1;
  }
  const html = frameDocument.documentElement;
  const view = frameDocument.defaultView;
  // 显示态用 overflow:hidden 防滚动条槽；量高时必须暂时 visible，否则
  // 短 iframe 会先裁掉末行，scrollHeight / 绘制底边都会偏短。
  const previousHtmlOverflow = html.style.overflow;
  const previousBodyOverflow = body.style.overflow;
  html.style.overflow = 'visible';
  body.style.overflow = 'visible';
  try {
    const htmlRect = html.getBoundingClientRect();
    let height = Math.max(body.scrollHeight, 1);
    // 沿最后一个子元素向下穿透无 margin 的容器，取第一个非零 margin-bottom
    // （其会与 body 塌陷，故 scrollHeight 未计入）。同时用绘制底边兜住
    // scrollHeight 漏计的末行折行。
    let current: Element | null = body;
    while (current !== null) {
      const last: Element | null = current.lastElementChild;
      if (last === null) {
        break;
      }
      const style = view?.getComputedStyle(last);
      if (style === undefined) {
        break;
      }
      const paintedBottom =
        last.getBoundingClientRect().bottom - htmlRect.top + html.scrollTop;
      if (Number.isFinite(paintedBottom) && paintedBottom > height) {
        height = paintedBottom;
      }
      const marginBottom = Number.parseFloat(style.marginBottom);
      if (Number.isFinite(marginBottom) && marginBottom > 0) {
        height += marginBottom;
        break;
      }
      // last 无 margin：若它自带底部 padding/border，其内部子元素的 margin 已被
      // 容纳进 scrollHeight，不会再塌陷穿透到 body，停止向下。
      const padBottom = Number.parseFloat(style.paddingBottom);
      const borderBottom = Number.parseFloat(style.borderBottomWidth);
      if (
        (Number.isFinite(padBottom) && padBottom > 0) ||
        (Number.isFinite(borderBottom) && borderBottom > 0)
      ) {
        break;
      }
      current = last;
    }
    // 底部安全余量：末行 descender（标题 line-height 1.35 时尤其紧贴 line box 底）
    // 加上字号缩放后的亚像素舍入，会裁掉末行下伸 1–2px，补 0.2em 兜底。
    const bodyStyle = view?.getComputedStyle(body);
    const fontSize = bodyStyle === undefined ? Number.NaN : Number.parseFloat(bodyStyle.fontSize);
    if (Number.isFinite(fontSize) && fontSize > 0) {
      height += fontSize * 0.2;
    }
    return Math.ceil(height);
  } finally {
    html.style.overflow = previousHtmlOverflow;
    body.style.overflow = previousBodyOverflow;
  }
}

/** iframe 内焦点不冒泡到宿主：只转发应用快捷键，不抢复制/全选。 */
export function shouldForwardFrameShortcut(event: KeyboardEvent): boolean {
  if (event.defaultPrevented) {
    return false;
  }
  for (const combo of Object.values(DEFAULT_SHORTCUTS)) {
    if (matchEvent(event, combo)) {
      return true;
    }
  }
  return false;
}

/**
 * 反解 CSS columns 渲染出的总列数 K：scrollWidth = K*columnWidth + (K-1)*gap，
 * 即 K = (scrollWidth + gap) / (columnWidth + gap)。取整容差 scrollWidth 的
 * 亚像素舍入。供分栏末屏补齐（padFinalSpread）与单测共用。
 */
export function totalColumnCount(
  scrollWidth: number,
  columnWidth: number,
  gap: number,
): number {
  if (!Number.isFinite(scrollWidth) || scrollWidth <= 0) {
    return 0;
  }
  const denom = Math.max(1, columnWidth + gap);
  return Math.round((scrollWidth + gap) / denom);
}

/**
 * 宽窗可以开对开，但正文只够一栏时改成单栏铺满，不再补空白右页。
 * measuredColumns ≤ 0 表示还没有可测的列框（jsdom 不排 CSS columns），
 * 保留按宽度算出的栏数。
 */
export function flowSpreadColumnsForContent(
  layoutColumns: number,
  measuredColumns: number,
): number {
  if (layoutColumns <= 1) {
    return 1;
  }
  if (!Number.isFinite(measuredColumns) || measuredColumns <= 0) {
    return layoutColumns;
  }
  if (measuredColumns <= 1) {
    return 1;
  }
  return layoutColumns;
}

/** 相对分栏容器内容盒左缘的文本片段。 */
export interface SpreadFragmentBox {
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

/**
 * 两栏定宽后，内容没溢出客户区时 scrollWidth === clientWidth，空的右栏和
 * 写满的两栏无法区分。片段中心落在第几栏才算占用：只在左栏则为 1。
 * 宽于一栏的盒子（容器自身）忽略。没有任何可测片段时返回 0。
 */
export function spreadColumnsFromFragments(
  fragments: readonly SpreadFragmentBox[],
  columnWidth: number,
  gap: number,
): number {
  if (!Number.isFinite(columnWidth) || columnWidth <= 0) {
    return 0;
  }
  const stride = columnWidth + Math.max(0, gap);
  const maxFragmentWidth = columnWidth + Math.max(0, gap) * 0.5;
  let occupied = 0;
  for (const box of fragments) {
    if (!(box.width > 0) || !(box.height > 0) || box.width > maxFragmentWidth) {
      continue;
    }
    const center = box.left + box.width / 2;
    if (!Number.isFinite(center) || center < 0) {
      continue;
    }
    const columns = Math.floor(center / stride) + 1;
    if (columns > occupied) {
      occupied = columns;
    }
  }
  return occupied;
}

/**
 * 读 spread 里文本片段的列框。clientWidth 为 0（jsdom）时返回 0，
 * 不把「没排出来」误判成只占一栏。
 */
function measuredSpreadColumns(pageBox: HTMLElement, columnWidth: number, gap: number): number {
  if (pageBox.clientWidth <= 0) {
    return 0;
  }
  const doc = pageBox.ownerDocument;
  if (doc.defaultView === null || typeof doc.createRange !== 'function') {
    return 0;
  }
  let rects: DOMRectList;
  try {
    const range = doc.createRange();
    range.selectNodeContents(pageBox);
    rects = range.getClientRects();
  } catch {
    return 0;
  }
  const origin = pageBox.getBoundingClientRect();
  const scrollLeft = pageBox.scrollLeft || 0;
  const fragments: SpreadFragmentBox[] = [];
  for (let i = 0; i < rects.length; i += 1) {
    const rect = rects.item(i);
    if (rect === null) {
      continue;
    }
    fragments.push({
      left: rect.left - origin.left + scrollLeft,
      width: rect.width,
      height: rect.height,
    });
  }
  return spreadColumnsFromFragments(fragments, columnWidth, gap);
}

/** 编排壳注入的回调：状态机/进度/标注/搜索与工具栏均留在 reader-view。 */
export interface FlowRendererHooks {
  /** 翻译 i18n key（章节标题/远程图占位文案）。 */
  t: (key: MessageKey, vars?: Readonly<Record<string, string>>) => string;
  /** 会话级远程图授权策略（与宿主 reader 共用同一实例）。 */
  remoteImagePolicy: RemoteImagePolicy;
  /** 帧高度同步后同步章节指示/进度（reader-view syncFlowState）。 */
  syncState(): void;
  /** 存在待恢复进度时触发一次恢复（reader-view 检查 pendingRestore）。 */
  applyPendingRestore(): void;
  /** 帧就绪后重渲染流式标注高亮（reader-view renderHighlights）。 */
  renderHighlights(): void;
  /** 笔记 mark 点击：返回 true 表示已处理（渲染器跳过后续链接处理）。 */
  handleNoteMarkClick(event: MouseEvent): boolean;
  /** iframe 内划选 mouseup：捕获待确认划选并唤起工具栏。 */
  onSelectionMouseUp(
    selection: Selection | null,
    chapter: number,
    body: HTMLElement,
    frame: HTMLIFrameElement,
  ): void;
  /** iframe 内 Ctrl+F：打开搜索面板。 */
  openSearch(seed?: string): void;
  /** Keep in-book links in the same history as outline/search jumps. */
  onBookLink?(chapter: number, fragment: string): void;
  /** 键盘翻页导航（reader-view advanceReading）。 */
  advanceReading(direction: 1 | -1): boolean;
  /** 帧内快捷键 `[` / `]` 直达上一章 / 下一章。 */
  goToPrevChapter?(): boolean;
  goToNextChapter?(): boolean;
  /** R8：帧内快捷键 `F` 显式切换沉浸阅读模式。 */
  toggleImmersive?(): void;
  /** 流式滚动容器（帧内滚动模式 wheel 转发目标，reader-view flowScrollContainer）。 */
  scrollContainer(): HTMLElement;
  /** iframe 内指针移动：映射到宿主坐标后揭示顶栏（图片挡住宿主 pointermove）。 */
  onFramePointerMove?(event: { clientY: number }): void;
  /** iframe 中间区点击：切换阅读器 chrome（左右热区翻页之后才走到这里）。 */
  onFrameSurfaceClick?(event: MouseEvent): void;
  /** 滚轮翻页导航（含 trackpad 门限；移动后由编排壳隐藏划选工具栏）。 */
  advancePagedWheel(direction: 1 | -1): boolean;
  /**
   * 统一样式翻页动画补播（R1）：帧内键盘/滚轮/触摸直调 advanceFlowPage
   * 的翻页不经 session-navigation，移动成功后经此 hook 与会话路径共用
   * 同一播放函数（编排壳接 playReaderPageTurn）。
   */
  playPageTurn?(direction: 1 | -1): void;
  /** User-initiated scroll in flow scroll mode (cancels a pending restore snap-back). */
  onUserScrollIntent?(): void;
  /** Escape 关闭可见的划选工具栏：返回是否可见并已隐藏。 */
  dismissSelectionToolbar(): boolean;
  /** 划选工具栏是否正在显示（帧内点按取消 / 禁止连带翻页）。 */
  isSelectionToolbarVisible?(): boolean;
  /** 布局切换进行中（remeasure 期间跳过帧高度同步）。 */
  isLayoutSwitching(): boolean;
}

export interface FlowRenderer {
  /** 渲染整本书的章节（作废旧渲染代并释放旧帧监听/远程图授权）。 */
  render(chapters: ReaderChapter[], stylesheet?: string): void;
  /** 作废当前渲染代并释放帧监听与远程图授权（切换页格式/销毁时）。 */
  clear(): void;
  /** 翻页模式下激活指定章节（display 切换），滚动模式无副作用类切换。 */
  setActiveChapter(index: number): void;
  /** 当前可见章节的 frame（翻页模式取活动章，滚动模式取视口相交帧）。 */
  visibleFrame(): HTMLIFrameElement | null;
  /** 翻页布局应用到帧文档（度量走 readerFlowSpreadFromTypography + 共享列变量应用器）。 */
  applyPaginatedDocument(
    frame: HTMLIFrameElement,
    frameDocument: Document,
    options?: { restoreRatio?: number; snap?: boolean },
  ): void;
  /** 滚动布局重测全部帧高度（编排壳在 layoutSwitching 期间调用）。 */
  remasureScrollFrames(): void;
  /** 字号变更后重应用可见帧 chrome（含翻页分栏）。 */
  syncVisibleFrames(): void;
  /** 主题切换后重应用全部就绪帧的文字色（R4）。 */
  syncTheme(): void;
  /** 翻页模式前/后一页（章内 scrollLeft，到头则切章）。 */
  advancePage(direction: 1 | -1): boolean;
  /** Mount a spine item so search can jump to an unloaded chapter. */
  ensureChapter(index: number): void;
}

/**
 * 在 scrollHost 内渲染章节 iframe 并持有其生命周期。
 * root 用于继承宿主排版（color/font 计算值内联进帧）。
 */
export function createFlowRenderer(
  scrollHost: HTMLElement,
  root: HTMLElement,
  hooks: FlowRendererHooks,
): FlowRenderer {
  let flowRenderGeneration = 0;
  let releaseRemoteImages: Array<() => void> = [];

  /** T8：章节资源物化窗口（EPUB 图片按视口可见性 resolve/release，配对 revoke）。 */
  interface ChapterResourceWindow {
    chapter: ReaderChapter;
    heading: HTMLElement;
    frame: HTMLIFrameElement;
    generation: number;
    visible: boolean;
    ready: boolean;
    sourceAssigned: boolean;
    loadPromise: Promise<void> | null;
    stylesheet: string;
    queue: Promise<void>;
    afterResolve: (() => void) | null;
  }
  let resourceWindows: Array<ChapterResourceWindow | undefined> = [];
  let lastScrollWheelStamp = -1;
  let lastAppliedScrollWheel: WheelEvent | null = null;
  const applyScrollModeWheel = (event: WheelEvent): boolean => {
    // One hardware tick can hit every mounted iframe plus the host gap.
    if (lastAppliedScrollWheel === event) {
      event.preventDefault();
      return true;
    }
    if (event.timeStamp > 0 && event.timeStamp === lastScrollWheelStamp) {
      event.preventDefault();
      return true;
    }
    if (applyFrameWheelToScroller(event, hooks.scrollContainer())) {
      lastAppliedScrollWheel = event;
      if (event.timeStamp > 0) {
        lastScrollWheelStamp = event.timeStamp;
      }
      event.preventDefault();
      hooks.onUserScrollIntent?.();
      return true;
    }
    return false;
  };
  let resourceObserver: IntersectionObserver | null = null;
  let ensureChapterMounted: ((index: number) => void) | null = null;
  let evictDistantChapters: ((active: number) => void) | null = null;
  let resumeScrollMounts: (() => void) | null = null;
  let evictTimer: ReturnType<typeof setTimeout> | null = null;

  const visualScrollAnchor = (): HTMLElement | null => {
    const scroller = hooks.scrollContainer();
    const scrollerBox =
      typeof (scroller as HTMLElement).getBoundingClientRect === 'function'
        ? (scroller as HTMLElement).getBoundingClientRect()
        : null;
    const chapters = Array.from(
      scrollHost.querySelectorAll<HTMLElement>('.lightink-reader-chapter'),
    );
    if (scrollerBox !== null && Number.isFinite(scrollerBox.top)) {
      for (const chapter of chapters) {
        const rect = chapter.getBoundingClientRect();
        if (rect.height > 1 && rect.bottom > scrollerBox.top + 1) {
          return chapter;
        }
      }
    }
    return (
      scrollHost.querySelector<HTMLElement>('.lightink-reader-chapter.is-active') ??
      chapters[0] ??
      null
    );
  };
  const preserveScrollAnchor = (mutate: () => void): void => {
    if (isFlowPaginated(root)) {
      mutate();
      return;
    }
    const scroller = hooks.scrollContainer();
    const anchor = visualScrollAnchor();
    const before = anchor?.getBoundingClientRect();
    const useVisual =
      before !== undefined && Number.isFinite(before.top) && before.height > 1;
    mutate();
    if (useVisual && anchor !== null && anchor.isConnected && before !== undefined) {
      const delta = anchor.getBoundingClientRect().top - before.top;
      if (delta !== 0) {
        scroller.scrollTop += delta;
      }
    }
  };

  /** Inflate and attach one lazy EPUB chapter at most once. */
  const ensureChapterFrame = (win: ChapterResourceWindow): void => {
    if (win.sourceAssigned || win.loadPromise !== null) {
      return;
    }
    const assign = (): void => {
      const fallback = hooks.t('reader.chapter', {
        n: String(Number(win.frame.dataset.chapterIndex ?? '0') + 1),
      });
      const title = displayChapterTitle(win.chapter.title, fallback);
      win.heading.textContent = title;
      win.frame.title = title;
      win.sourceAssigned = true;
      win.frame.srcdoc = flowFrameSource(win.chapter.html, win.stylesheet);
    };
    if (win.chapter.load === undefined || win.chapter.html !== '') {
      assign();
      return;
    }
    win.loadPromise = (async () => {
      await win.chapter.load?.();
      if (win.generation !== flowRenderGeneration) {
        return;
      }
      assign();
    })().catch(() => {
      if (win.generation !== flowRenderGeneration) {
        return;
      }
      win.sourceAssigned = true;
      win.frame.srcdoc = flowFrameSource('<p>Chapter could not be loaded.</p>', '');
    });
  };

  const chapterIsActive = (win: ChapterResourceWindow): boolean => {
    const article = win.frame.closest('.lightink-reader-chapter');
    return article instanceof HTMLElement && article.classList.contains('is-active');
  };

  /** 按窗口状态串行执行 resolve/release（每章一个 promise 链，避免快进快出竞态）。 */
  const syncChapterResources = (win: ChapterResourceWindow): void => {
    if (win.chapter.resolveResources === undefined && win.chapter.releaseResources === undefined) {
      return;
    }
    win.queue = win.queue
      .then(async () => {
        if (win.generation !== flowRenderGeneration) {
          return;
        }
        const doc = win.frame.contentDocument;
        if (doc === null) {
          return;
        }
        const hold =
          win.visible ||
          (isFlowPaginated(root) && (chapterIsActive(win) || win.ready));
        if (hold && win.ready) {
          await win.chapter.resolveResources?.(doc);
          win.afterResolve?.();
        } else if (!hold) {
          win.chapter.releaseResources?.(doc);
        }
      })
      // 物化/释放失败（如损坏 zip 条目）不中断该章串行队列：吞错保持后续窗口
      // 同步可用，图片保留包内路径占位 src 呈现为破图（T8 懒物化后 parse 期不再
      // 抛此类错误，损坏条目由 parse 期抛错变为渲染期静默破图，属既定语义）。
      .catch(() => undefined);
  };

  const clear = (): void => {
    flowRenderGeneration += 1;
    unbindHostWheel();
    unbindHostTouchPaging();
    resourceObserver?.disconnect();
    resourceObserver = null;
    ensureChapterMounted = null;
    evictDistantChapters = null;
    resumeScrollMounts = null;
    if (evictTimer !== null) {
      clearTimeout(evictTimer);
      evictTimer = null;
    }
    lastScrollWheelStamp = -1;
    lastAppliedScrollWheel = null;
    const windows = resourceWindows;
    resourceWindows = [];
    releaseRemoteImages.splice(0).forEach((release) => release());
    // 卸载帧配对释放已物化资源（内容级 dispose 由编排壳兜底 revoke）。
    for (const win of windows) {
      if (win === undefined) continue;
      const doc = win.frame.contentDocument;
      if (doc !== null) {
        win.chapter.releaseResources?.(doc);
      }
    }
  };

  const discardChapterSpacers = (): void => {
    for (const spacer of scrollHost.querySelectorAll('.lightink-reader-chapter-spacer')) {
      spacer.remove();
    }
  };

  const setActiveChapter = (index: number): void => {
    if (isFlowPaginated(root)) {
      discardChapterSpacers();
    }
    for (const near of [index - 2, index - 1, index, index + 1, index + 2]) {
      if (near >= 0) {
        ensureChapterMounted?.(near);
      }
    }
    if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
      if (evictTimer !== null) {
        clearTimeout(evictTimer);
      }
      // 翻页模式没有纵向惯性，0ms 即可收窗口；滚动模式等停稳再回收，
      // 否则 evict 会改 scrollTop，换章后第一下滚动被拽回去。
      const evictDelay = isFlowPaginated(root) ? 0 : FLOW_CHAPTER_EVICT_IDLE_MS;
      evictTimer = setTimeout(() => {
        evictTimer = null;
        evictDistantChapters?.(index);
      }, evictDelay);
    } else {
      evictDistantChapters?.(index);
    }
    const chapters = scrollHost.querySelectorAll<HTMLElement>('.lightink-reader-chapter');
    chapters.forEach((chapter) => {
      const current = Number(chapter.dataset.chapterIndex);
      chapter.classList.toggle('is-active', current === index);
      const win = resourceWindows[current];
      if (win !== undefined && Math.abs(current - index) <= 2) {
        if (isFlowPaginated(root)) {
          win.visible = current === index;
        }
        ensureChapterFrame(win);
        syncChapterResources(win);
      }
    });
  };

  const visibleFrame = (): HTMLIFrameElement | null => {
    if (isFlowPaginated(root)) {
      return scrollHost.querySelector<HTMLIFrameElement>(
        '.lightink-reader-chapter.is-active .lightink-reader-chapter-frame',
      );
    }
    const hostRect = scrollHost.getBoundingClientRect();
    for (const frame of scrollHost.querySelectorAll<HTMLIFrameElement>(
      '.lightink-reader-chapter-frame[data-frame-ready="true"]',
    )) {
      const rect = frame.getBoundingClientRect();
      if (rect.bottom > hostRect.top && rect.top < hostRect.bottom) {
        return frame;
      }
    }
    return scrollHost.querySelector<HTMLIFrameElement>('.lightink-reader-chapter-frame');
  };

  const pagedViewport = (): { width: number; height: number; fontPx: number } => {
    const pane =
      typeof root.closest === 'function' ? root.closest('#lightink-editor-area') : null;
    const hostStyle = getComputedStyle(scrollHost);
    const padX = (Number.parseFloat(hostStyle.paddingLeft) || 0) + (Number.parseFloat(hostStyle.paddingRight) || 0);
    const padY = (Number.parseFloat(hostStyle.paddingTop) || 0) + (Number.parseFloat(hostStyle.paddingBottom) || 0);
    const box = (el: Element | null): { w: number; h: number } => {
      if (!(el instanceof HTMLElement)) {
        return { w: 0, h: 0 };
      }
      return { w: el.clientWidth, h: el.clientHeight };
    };
    const paneBox = box(pane);
    const rootBox = box(root);
    const hostBox = box(scrollHost);
    const rawWidth = Math.max(1, Math.round(Math.max(paneBox.w, rootBox.w, hostBox.w) - padX));
    // Never take scrollHost height: it can grow with chapter content and then
    // the "page" is as tall as the chapter (left column full, right empty,
    // every turn jumps a chapter). The editor pane can grow the same way when
    // html[data-reading-layout] is still scroll — cap to the window.
    const visibleHeight =
      paneBox.h >= 80
        ? paneBox.h
        : rootBox.h >= 80
          ? rootBox.h
          : typeof window !== 'undefined' && window.innerHeight > 80
            ? window.innerHeight
            : hostBox.h >= 80
              ? hostBox.h
              : 1;
    const capped = clampReaderPageExtent(
      { width: rawWidth, height: Math.max(1, visibleHeight - padY) },
      {
        innerWidth: typeof window !== 'undefined' ? window.innerWidth : 0,
        innerHeight: typeof window !== 'undefined' ? window.innerHeight : 0,
      },
    );
    const width = capped.width;
    const height = capped.height;
    const typography = resolveReaderTypography(root);
    const basePx = parseFloat(getComputedStyle(root).fontSize);
    const fontPx = readerTypographyFontSizePx(
      typography,
      Number.isFinite(basePx) && basePx > 0 ? basePx : 16,
    );
    return { width, height, fontPx };
  };

  /** Pixel max-size from the parent pane. Never vh — iframe vh is not the window. */
  const applyScrollMediaMetrics = (frameDocument: Document): void => {
    const viewport = pagedViewport();
    const maxWidth = Math.max(1, viewport.width);
    const maxHeight = Math.max(1, Math.round(viewport.height * 0.92));
    const html = frameDocument.documentElement;
    html.style.setProperty('--lightink-reader-image-max-width', `${maxWidth}px`);
    html.style.setProperty('--lightink-reader-image-max-height', `${maxHeight}px`);
    const pageFit =
      readerChapterLooksLikeCover(frameDocument) || readerChapterLooksLikePlates(frameDocument);
    for (const media of frameDocument.querySelectorAll<HTMLElement>('img, svg')) {
      media.style.maxWidth = `${maxWidth}px`;
      media.style.maxHeight = `${maxHeight}px`;
      media.style.objectFit = 'contain';
      if (pageFit) {
        media.style.width = `${maxWidth}px`;
        media.style.height = `${maxHeight}px`;
        media.classList.add('lightink-reader-media--page');
      } else {
        media.style.width = 'auto';
        media.style.height = 'auto';
        media.classList.remove('lightink-reader-media--page');
      }
    }
  };

  /**
   * 双栏末屏单栏收尾时，CSS columns 的 scrollWidth 只到「上一屏右栏 + 单栏」，
   * 滚动到底会把上一屏右栏错位成左栏（重复）。追加一个 break-before:column 的
   * 空列占位，把 scrollWidth 补齐到整页步进的整数倍，使末屏单栏能对齐到左栏。
   */
  const padFinalSpread = (
    html: HTMLElement,
    frameDocument: Document,
    columnWidth: number,
    columns: number,
    gap: number,
  ): void => {
    for (const existing of frameDocument.querySelectorAll('.lightink-reader-column-pad')) {
      existing.remove();
    }
    if (columns <= 1) {
      return;
    }
    // Remove-then-measure must flush: a stale scrollWidth still includes the
    // old pad and looks like an even spread, so the last page is left short.
    void html.offsetWidth;
    // scrollWidth = K*columnWidth + (K-1)*gap，反解总列数 K。
    const totalColumns = totalColumnCount(html.scrollWidth, columnWidth, gap);
    if (totalColumns % columns === 0) {
      return;
    }
    const pad = frameDocument.createElement('div');
    pad.className = 'lightink-reader-column-pad';
    pad.style.width = `${columnWidth}px`;
    pad.style.height = '1px';
    pad.style.fontSize = '0';
    pad.style.lineHeight = '0';
    pad.style.overflow = 'hidden';
    pad.style.breakBefore = 'column';
    pad.style.breakInside = 'avoid';
    html.appendChild(pad);
    void html.offsetWidth;
  };

  const gatePagedWheel = createPagedWheelGate();
  const pagedGesture = createPagedGestureLock();

  /**
   * Touch page turns animate scrollLeft (~200ms). Native horizontal overflow
   * is disabled (`touch-action: pan-y`); touchstart cancels an in-flight
   * slide so a new drag does not fight rAF. Chapter landings stay instant.
   * Bind matchMedia — a raw call throws Illegal invocation in the WebView.
   *
   * R1 统一样式：触屏 scroller 滑入只在生效样式为 slide 时承担翻页动效
   * （fade/curl/none 由宿主 token 或无动画表达，scroller 瞬跳防双动画）；
   * 显式选择 slide 时即使系统 reduce-motion 也按用户选择滑入。
   */
  const pagedTouchSlideMotion = (): PagedScrollMotion | undefined => {
    if (!hostHasTouchFlags(root)) {
      return undefined;
    }
    const media =
      typeof matchMedia === 'function' ? matchMedia.bind(globalThis) : undefined;
    const effect = effectiveReaderPageTurnEffect(media ?? undefined);
    return {
      touchPrimary: true,
      reducedMotion: effect !== 'slide',
    };
  };

  const resolveVisiblePageStep = (
    frame: HTMLIFrameElement | null,
    scroller: { style: { width: string; getPropertyValue(name: string): string }; clientWidth: number } | null,
  ): number => {
    const compact = readerSurfaceIsCompact(root);
    const viewport = pagedViewport();
    const metrics = resolveFlowPageSpread(root, viewport, frame);
    const storedStep = scroller === null ? 0 : pagedFrameStep(scroller);
    return compact && Number.isFinite(metrics.layout.step) && metrics.layout.step > 1
      ? metrics.layout.step
      : storedStep;
  };

  const settleVisiblePagedRelease = (startLeft: number, dx: number): boolean => {
    if (!isFlowPaginated(root)) {
      return false;
    }
    const frame = visibleFrame();
    const scroller =
      frame?.contentDocument === undefined || frame.contentDocument === null
        ? null
        : readerPagedScroller(frame.contentDocument);
    if (scroller === null) {
      return false;
    }
    const step = resolveVisiblePageStep(frame, scroller);
    const motion = pagedTouchSlideMotion();
    const pageBefore = step > 0 ? Math.round(startLeft / step) : 0;
    const settled = settlePagedRelease(scroller, startLeft, dx, step, motion);
    if (settled) {
      if (frame !== null) delete frame.dataset.pagedRestore;
      hooks.syncState();
      hooks.dismissSelectionToolbar();
      // R1 触摸滑动翻页：落位页变化时补播统一样式 token。slide 下 scroller
      // 在飞（scrollLeft 仍在起点附近）不误触发，动画由缓动承担；fade/curl
      // 瞬跳落位、页号已变，由宿主 token 呈现所选过渡；none 内部短路。
      const pageAfter = step > 0 ? Math.round(scroller.scrollLeft / step) : pageBefore;
      if (pageAfter !== pageBefore) {
        hooks.playPageTurn?.(pageAfter > pageBefore ? 1 : -1);
      }
    }
    return settled;
  };

  const snapVisiblePagedScroller = (): void => {
    if (!isFlowPaginated(root)) {
      return;
    }
    const frame = visibleFrame();
    const scroller =
      frame?.contentDocument === undefined || frame.contentDocument === null
        ? null
        : readerPagedScroller(frame.contentDocument);
    if (scroller === null) {
      return;
    }
    const motion = pagedTouchSlideMotion();
    snapPagedScroller(scroller, resolveVisiblePageStep(frame, scroller), motion);
    hooks.syncState();
  };

  const advanceFlowPage = (direction: 1 | -1): boolean => {
    if (!isFlowPaginated(root)) {
      return false;
    }
    const frame = visibleFrame();
    const scroller =
      frame?.contentDocument === undefined || frame.contentDocument === null
        ? null
        : readerPagedScroller(frame.contentDocument);
    const step = resolveVisiblePageStep(frame, scroller);
    const motion = pagedTouchSlideMotion();
    if (
      scroller !== undefined &&
      scroller !== null &&
      advancePagedScroller(scroller, direction, step, motion)
    ) {
      if (frame !== null) delete frame.dataset.pagedRestore;
      snapPagedScroller(scroller, step, motion);
      hooks.syncState();
      hooks.dismissSelectionToolbar();
      const doc = frame?.contentDocument;
      if (doc !== null && doc !== undefined) {
        paintAnnotationOverlays(doc);
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => paintAnnotationOverlays(doc));
        }
      }
      return true;
    }
    const active = scrollHost.querySelector<HTMLElement>('.lightink-reader-chapter.is-active');
    const current = Number(active?.dataset.chapterIndex ?? 0);
    const nextIndex = current + direction;
    if (!Number.isSafeInteger(nextIndex) || nextIndex < 0) {
      // 首章向前：触屏播章界回弹（桌面/reduce 静默），返回值语义不变。
      playReaderPageBoundaryBounce(root, direction);
      return false;
    }
    ensureChapterMounted?.(nextIndex);
    const next = scrollHost.querySelector<HTMLElement>(
      `.lightink-reader-chapter[data-chapter-index="${nextIndex}"]`,
    );
    if (next === null) {
      // 末章向后（或邻章未挂载）：同上，边界反馈而非无声失败。
      playReaderPageBoundaryBounce(root, direction);
      return false;
    }
    const outgoing = visibleFrame();
    const outgoingDoc = outgoing?.contentDocument;
    if (outgoingDoc !== null && outgoingDoc !== undefined) {
      cancelPagedTouchSlide(readerPagedScroller(outgoingDoc));
    }
    setActiveChapter(nextIndex);
    const nextFrame = next.querySelector<HTMLIFrameElement>('.lightink-reader-chapter-frame');
    if (nextFrame !== null) {
      nextFrame.dataset.pagedRestore = direction < 0 ? 'end' : 'start';
    }
    const applyChapterPage = (): boolean => {
      const nextDoc = nextFrame?.contentDocument;
      if (nextFrame === null || nextDoc === undefined || nextDoc === null) {
        return false;
      }
      applyPaginatedDocument(nextFrame, nextDoc, {
        restoreRatio: direction < 0 ? 1 : 0,
      });
      delete nextFrame.dataset.pagedRestore;
      paintAnnotationOverlays(nextDoc);
      return true;
    };
    if (!applyChapterPage() && typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        applyChapterPage();
      });
    }
    hooks.syncState();
    hooks.dismissSelectionToolbar();
    return true;
  };

  /**
   * R1：帧内键盘/滚轮/触摸/点按直调 advanceFlowPage 的翻页不经
   * session-navigation；此包装在移动成功后经 host hook 补播统一样式
   * 翻页动画（编排壳接 playReaderPageTurn，与会话路径同一收口）。
   * 渲染器对外的 advancePage 保持不播——会话策略表自行补播，防双拍。
   */
  const advanceFlowPageWithTurn = (direction: 1 | -1): boolean => {
    const moved = advanceFlowPage(direction);
    if (moved) {
      hooks.playPageTurn?.(direction);
    }
    return moved;
  };

  const applyPaginatedDocument = (
    frame: HTMLIFrameElement,
    frameDocument: Document,
    options?: { restoreRatio?: number; snap?: boolean },
  ): void => {
    if (isFlowPaginated(root)) {
      discardChapterSpacers();
    }
    frame.style.width = '100%';
    frame.style.maxWidth = '100%';
    const viewport = pagedViewport();
    const { pageWidth, innerWidth, widthUsable, pad, layout } = resolveFlowPageSpread(
      root,
      viewport,
      frame,
    );
    const cover = readerChapterLooksLikeCover(frameDocument);
    const plates = readerChapterLooksLikePlates(frameDocument);
    const forceSingle = !widthUsable || cover || plates;
    const spread = forceSingle
      ? {
          ...layout,
          width: widthUsable ? innerWidth : layout.width,
          columns: 1,
          columnWidth: widthUsable ? innerWidth : layout.columnWidth,
          gap: 0,
          step: pagedColumnStep(widthUsable ? innerWidth : Math.max(1, layout.width), 0),
        }
      : layout;
    let { columnWidth, columns, gap, step } = spread;
    const height = viewport.height;
    const pageWidthCss = widthUsable ? `${pageWidth}px` : '100%';
    const spreadWidthCss = widthUsable ? `${spread.width}px` : '100%';
    const columnWidthCss = widthUsable ? `${columnWidth}px` : '100%';
    const html = frameDocument.documentElement;
    const pageBox = ensureReaderSpread(frameDocument);
    const previousRatio = pagedProgressRatio(pageBox);
    html.dataset.readingLayout = 'paginated';
    applyFlowTypography(root, frameDocument);
    html.style.minHeight = '0';
    html.style.overflow = 'hidden';
    html.style.overscrollBehavior = 'none';
    html.style.background = readerPaperColor(root);
    markDuplicateChapterHeading(frameDocument.body, frame.title);
    html.style.border = '0';
    html.style.outline = 'none';
    html.style.boxShadow = 'none';
    html.style.setProperty('height', `${height}px`, 'important');
    html.style.boxSizing = 'border-box';
    html.style.setProperty('width', pageWidthCss, 'important');
    html.style.maxWidth = 'none';
    html.style.paddingLeft = '0';
    html.style.paddingRight = '0';
    html.style.marginLeft = '0';
    html.style.marginRight = '0';
    html.style.removeProperty('column-width');
    html.style.removeProperty('column-count');
    html.style.removeProperty('column-gap');
    html.style.removeProperty('column-fill');
    applyPagedSpreadVars(html, { columnWidth, columns, gap });
    applyPagedPageStep(html, step);
    if (!widthUsable) {
      html.style.setProperty('--lightink-reader-column-width', '100%');
      html.style.setProperty('--lightink-reader-column-count', '1');
      html.style.setProperty('--lightink-reader-column-gap', '0px');
    }
    html.style.setProperty('--lightink-reader-page-height', `${height}px`);
    html.style.setProperty('--lightink-reader-image-max-height', `${height}px`);
    pageBox.style.boxSizing = 'border-box';
    pageBox.style.setProperty('width', spreadWidthCss, 'important');
    // 版心居中：栏宽受行长约束后 spread 可能窄于纸面，margin-inline auto 让
    // 双栏（含其中央栏沟）在纸面居中；与纸面同宽时该声明是空操作。
    pageBox.style.marginInline = 'auto';
    pageBox.style.maxWidth = 'none';
    pageBox.style.setProperty('height', `${height}px`, 'important');
    pageBox.style.setProperty('max-height', `${height}px`, 'important');
    const selectLocked = isPagedScrollerSelectLocked(pageBox);
    pageBox.style.setProperty('overflow-x', 'auto', 'important');
    pageBox.style.setProperty('overflow-y', 'hidden', 'important');
    pageBox.style.touchAction = 'pan-y';
    pageBox.style.overscrollBehaviorX = 'none';
    pageBox.style.scrollbarWidth = 'none';
    pageBox.style.setProperty('column-width', columnWidthCss, 'important');
    pageBox.style.setProperty('column-count', String(columns), 'important');
    pageBox.style.setProperty('column-gap', `${gap}px`, 'important');
    pageBox.style.setProperty('column-fill', 'auto', 'important');
    pageBox.style.paddingLeft = '0';
    pageBox.style.paddingRight = '0';
    applyPagedSpreadVars(pageBox, { columnWidth, columns, gap });
    applyPagedPageStep(pageBox, step);
    if (!widthUsable) {
      pageBox.style.setProperty('--lightink-reader-column-width', '100%');
      pageBox.style.setProperty('--lightink-reader-column-count', '1');
      pageBox.style.setProperty('--lightink-reader-column-gap', '0px');
    }
    // 正文插图锁在本栏。封面铺满整页。连续插图画页各占一页，避免第二张从图缝里被裁掉。
    const mediaMax = cover || plates ? spread.width : columnWidth;
    const mediaMaxCss = widthUsable && Number.isFinite(mediaMax) && mediaMax > 0 ? `${mediaMax}px` : '100%';
    const mediaList = frameDocument.querySelectorAll<HTMLElement>('img, svg');
    mediaList.forEach((media, index) => {
      media.style.maxWidth = mediaMaxCss;
      media.style.maxHeight = `${height}px`;
      media.style.objectFit = 'contain';
      media.style.marginTop = '0';
      media.style.marginBottom = '0';
      media.style.breakInside = 'avoid';
      if (cover || plates) {
        // Contain-fit the page box so a small cover scales up and a
        // large plate scales down (Kindle / Apple Books / Readium).
        media.style.width = mediaMaxCss;
        media.style.height = `${height}px`;
        media.classList.add('lightink-reader-media--page');
      } else {
        media.style.width = 'auto';
        media.style.height = 'auto';
        media.classList.remove('lightink-reader-media--page');
      }
      if (cover) {
        media.style.columnSpan = 'all';
        media.style.marginLeft = 'auto';
        media.style.marginRight = 'auto';
        media.style.removeProperty('break-before');
      } else if (plates && index > 0) {
        media.style.columnSpan = 'none';
        media.style.breakBefore = 'column';
      } else {
        media.style.columnSpan = 'none';
        media.style.removeProperty('break-before');
      }
    });
    for (const figure of frameDocument.querySelectorAll<HTMLElement>('figure')) {
      figure.style.maxWidth = mediaMaxCss;
      figure.style.marginTop = '0';
      figure.style.marginBottom = '0';
      figure.style.breakInside = 'auto';
      figure.style.removeProperty('max-height');
      figure.style.removeProperty('break-before');
      figure.style.removeProperty('column-span');
    }
    frameDocument.body.style.boxSizing = 'border-box';
    frameDocument.body.style.setProperty('height', `${height}px`, 'important');
    frameDocument.body.style.setProperty('min-height', `${height}px`, 'important');
    frameDocument.body.style.setProperty('width', pageWidthCss, 'important');
    frameDocument.body.style.maxWidth = 'none';
    frameDocument.body.style.setProperty('overflow', 'hidden', 'important');
    frameDocument.body.style.marginLeft = '0';
    frameDocument.body.style.marginRight = '0';
    frameDocument.body.style.marginTop = '0';
    frameDocument.body.style.marginBottom = '0';
    frameDocument.body.style.paddingLeft = `${pad}px`;
    frameDocument.body.style.paddingRight = `${pad}px`;
    frameDocument.body.style.paddingTop = '0';
    frameDocument.body.style.paddingBottom = '0';
    frameDocument.body.style.background = readerPaperColor(root);
    frameDocument.body.style.border = '0';
    frame.style.width = '100%';
    frame.style.maxWidth = '100%';
    frame.style.height = `${height}px`;
    frame.style.border = '0';
    frame.style.outline = 'none';
    frame.style.background = readerPaperColor(root);
    if (widthUsable && columns > 1) {
      void pageBox.offsetWidth;
      // scrollWidth 在右栏还空着时也等于客户区，不能用来判断只占一栏。
      const measured = measuredSpreadColumns(pageBox, columnWidth, gap);
      if (flowSpreadColumnsForContent(columns, measured) <= 1) {
        columns = 1;
        gap = 0;
        columnWidth = Math.min(
          innerWidth,
          readerTextMeasurePx(resolveReaderTypography(root).measureRem, viewport.fontPx),
        );
        step = pagedColumnStep(columnWidth, 0);
        const singleWidthCss = `${columnWidth}px`;
        applyPagedSpreadVars(html, { columnWidth, columns, gap });
        applyPagedPageStep(html, step);
        applyPagedSpreadVars(pageBox, { columnWidth, columns, gap });
        applyPagedPageStep(pageBox, step);
        pageBox.style.setProperty('width', singleWidthCss, 'important');
        pageBox.style.setProperty('column-width', singleWidthCss, 'important');
        pageBox.style.setProperty('column-count', '1', 'important');
        pageBox.style.setProperty('column-gap', '0px', 'important');
        if (!cover && !plates) {
          for (const media of mediaList) {
            media.style.maxWidth = singleWidthCss;
          }
          for (const figure of frameDocument.querySelectorAll<HTMLElement>('figure')) {
            figure.style.maxWidth = singleWidthCss;
          }
        }
      }
    }
    const columnMark = String(Math.max(1, columns));
    frame.dataset.readerColumns = columnMark;
    const chapterHost = frame.closest('.lightink-reader-chapter');
    if (chapterHost instanceof HTMLElement) {
      chapterHost.dataset.readerColumns = columnMark;
      chapterHost.dataset.spread = columnMark;
    }
    if (columns <= 1) {
      for (const existing of frameDocument.querySelectorAll('.lightink-reader-column-pad')) {
        existing.remove();
      }
    } else {
      padFinalSpread(pageBox, frameDocument, columnWidth, columns, gap);
    }
    // 搜索跳转：iframe load 的 rAF 重测 / 邻章 pagedRestore=start 会把
    // scrollLeft 吸回章首。hold 期间只重分栏，不恢复、不 snap。
    const searchHold = frame.dataset.pagedSearchHold === 'true';
    if (searchHold) {
      delete frame.dataset.pagedRestore;
    }
    const restoreRatio = searchHold
      ? undefined
      : (options?.restoreRatio ??
        (frame.dataset.pagedRestore === 'end'
          ? 1
          : frame.dataset.pagedRestore === 'start'
            ? 0
            : undefined));
    // Mouse drag-select owns scrollLeft; snapping would fight the freeze.
    if (!selectLocked && restoreRatio !== undefined) {
      applyPagedProgress(pageBox, restoreRatio, step);
      if (restoreRatio >= 1) {
        scrollPagedScrollerToEdge(pageBox, -1, step);
      } else if (restoreRatio <= 0) {
        scrollPagedScrollerToEdge(pageBox, 1, step);
      } else {
        snapPagedScroller(pageBox, step);
      }
    } else if (!selectLocked && options?.snap !== false && !searchHold) {
      snapPagedScroller(pageBox, step);
      if (pageBox.scrollLeft === 0 && previousRatio > 0) {
        applyPagedProgress(pageBox, previousRatio, step);
      }
    }
  };

  const render = (chapters: ReaderChapter[], stylesheet = ''): void => {
    clear();
    bindHostWheel();
    bindHostTouchPaging();
    const renderGeneration = flowRenderGeneration;
    scrollHost.replaceChildren();
    // T8：视口窗口驱动物化/释放；rootMargin 预取一屏邻章。无 IO 环境（jsdom）
    // 时 visible 常 true，退化为帧加载即物化（与原 parse 期物化效果等价）。
    resourceObserver =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(
            (entries) => {
              for (const entry of entries) {
                const index = Number((entry.target as HTMLElement).dataset.chapterIndex);
                const win = resourceWindows[index];
                if (win === undefined || win.generation !== renderGeneration) {
                  continue;
                }
                if (isFlowPaginated(root)) {
                  // Paginated chapters are display:none unless active. IO then
                  // reports the cover as hidden and releaseResources leaves
                  // packaged image paths in place (broken cover, empty page).
                  continue;
                }
                win.visible = entry.isIntersecting;
                if (win.visible) ensureChapterFrame(win);
                syncChapterResources(win);
              }
            },
            { root: hooks.scrollContainer(), rootMargin: '100% 0px' },
          );
    const renderedChapterIndexes = new Set<number>();
    const appendChapter = (chapter: ReaderChapter, chapterIndex: number): void => {
      if (renderedChapterIndexes.has(chapterIndex)) {
        return;
      }
      renderedChapterIndexes.add(chapterIndex);
      const article = document.createElement('article');
      article.className = 'lightink-reader-chapter';
      article.dataset.chapterIndex = String(chapterIndex);
      const heading = document.createElement('h1');
      heading.className = 'lightink-reader-chapter-title';
      const fallbackTitle = hooks.t('reader.chapter', { n: String(chapterIndex + 1) });
      const headingTitle = displayChapterTitle(chapter.title, fallbackTitle);
      heading.textContent = headingTitle;
      const frame = document.createElement('iframe');
      frame.className = 'lightink-reader-chapter-frame';
      frame.dataset.chapterIndex = String(chapterIndex);
      frame.title = headingTitle;
      frame.setAttribute('sandbox', 'allow-same-origin');
      frame.tabIndex = -1;
      frame.setAttribute('scrolling', 'no');
      frame.setAttribute('frameborder', '0');
      frame.style.border = '0';
      frame.style.outline = 'none';
      frame.style.background = readerPaperColor(root);
      frame.referrerPolicy = 'no-referrer';

      const win: ChapterResourceWindow = {
        chapter,
        heading,
        frame,
        generation: renderGeneration,
        visible: resourceObserver === null,
        ready: false,
        sourceAssigned: false,
        loadPromise: null,
        stylesheet,
        queue: Promise.resolve(),
        afterResolve: null,
      };
      resourceWindows[chapterIndex] = win;
      resourceObserver?.observe(article);

      const frameChapter = chapterIndex;
      const onLoad = (): void => {
        if (renderGeneration !== flowRenderGeneration) {
          return;
        }
        // Inserting an empty iframe fires load for about:blank. A once-listener
        // then never sees the real srcdoc, so columns/images/wheel bind to an
        // empty document and the chapter looks random and broken.
        if (!win.sourceAssigned || frame.dataset.frameBound === 'true') {
          return;
        }
        const frameDocument = frame.contentDocument;
        const frameWindow = frame.contentWindow;
        if (frameDocument === null || frameWindow === null) {
          return;
        }
        const documentUrl =
          typeof frameDocument.URL === 'string' && frameDocument.URL !== ''
            ? frameDocument.URL
            : (frameDocument.location?.href ?? '');
        if (
          !flowFrameLoadShouldBind({
            sourceAssigned: true,
            frameBound: false,
            documentUrl,
            userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
            hasSrcdocChrome:
              frameDocument.querySelector('meta[http-equiv="Content-Security-Policy"]') !== null,
          })
        ) {
          return;
        }
        frame.dataset.frameBound = 'true';
        const applyPaginatedMetrics = (): void => {
          applyPaginatedDocument(frame, frameDocument);
        };
        let applyingFrame = false;
        const applyFrameChrome = (): void => {
          const paginated = isFlowPaginated(root);
          frameDocument.documentElement.dataset.readingLayout = paginated ? 'paginated' : 'scroll';
          if (!paginated) {
            applyScrollDocument(frame, frameDocument);
            return;
          }
          applyFlowTypography(root, frameDocument);
          applyPaginatedMetrics();
        };
        applyFrameChrome();
        if (isFlowPaginated(root)) {
          requestAnimationFrame(applyFrameChrome);
        }
        frame.dataset.frameReady = 'true';

        const measureScrollHeight = (): number => flowFrameContentHeight(frameDocument);
        const syncHeight = (): void => {
          if (applyingFrame || hooks.isLayoutSwitching()) {
            return;
          }
          applyingFrame = true;
          let changed = true;
          try {
            if (isFlowPaginated(root)) {
              applyFrameChrome();
            } else {
              const measured = measureScrollHeight();
              const nextHeight = `${measured}px`;
              changed = frame.style.height !== nextHeight;
              if (changed) {
                preserveScrollAnchor(() => {
                  frame.style.height = nextHeight;
                });
              }
            }
          } finally {
            applyingFrame = false;
          }
          if (!changed) {
            return;
          }
          hooks.applyPendingRestore();
          hooks.syncState();
        };
        const frameQuote = (): string => frameWindow.getSelection()?.toString().trim() ?? '';
        const selectionToolbarOpen = (): boolean => hooks.isSelectionToolbarVisible?.() === true;
        let ignorePagingGesture = false;
        const onContentPointerDown = (): void => {
          if (!selectionToolbarOpen()) {
            return;
          }
          hooks.dismissSelectionToolbar();
          ignorePagingGesture = true;
        };
        const onClick = (event: MouseEvent): void => {
          if (hooks.handleNoteMarkClick(event)) {
            return;
          }
          // Highlight glyphs are Text nodes; the click still lands in a tap
          // zone and must not turn the page.
          if (isFlowAnnotationMarkTarget(event.target)) {
            return;
          }
          // 划选结束会合成 click：左右热区绝不能跟着翻页。
          if (frameQuote().length > 0) {
            return;
          }
          if (ignorePagingGesture) {
            ignorePagingGesture = false;
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          const element = elementFromEventTarget(event.target);
          const link = element?.closest<HTMLAnchorElement>('a[href]') ?? null;
          const href = link?.getAttribute('href') ?? null;
          const viewportWidth =
            frameWindow.innerWidth > 0 ? frameWindow.innerWidth : frame.clientWidth;
          const action = resolveFlowFrameClick({
            href,
            clientX: event.clientX,
            viewportWidth,
            paginated: isFlowPaginated(root),
          });
          if (action.kind === 'page') {
            if (advanceFlowPageWithTurn(action.direction)) {
              event.preventDefault();
              event.stopPropagation();
              return;
            }
            hooks.onFrameSurfaceClick?.(event);
            return;
          }
          if (action.kind === 'surface') {
            if (link !== null) {
              event.preventDefault();
            }
            hooks.onFrameSurfaceClick?.(event);
            return;
          }
          event.preventDefault();
          const navHref = action.href;
          if (navHref.startsWith('#lightink-chapter?')) {
            const params = new URLSearchParams(navHref.slice('#lightink-chapter?'.length));
            const chapter = Number(params.get('chapter'));
            if (!Number.isSafeInteger(chapter) || chapter < 0) {
              return;
            }
            if (hooks.onBookLink) {
              hooks.onBookLink(chapter, params.get('target') ?? '');
              return;
            }
            const targetArticle = scrollHost.querySelector<HTMLElement>(
              `.lightink-reader-chapter[data-chapter-index="${chapter}"]`,
            );
            const targetFrame = targetArticle?.querySelector<HTMLIFrameElement>(
              '.lightink-reader-chapter-frame',
            );
            // 翻页模式下非活动章 display:none，scrollIntoView 无效——先激活目标章
            // 并应用分栏，再滚动到章/目标片段。
            const targetDoc = targetFrame?.contentDocument ?? null;
            if (
              isFlowPaginated(root) &&
              targetArticle !== null &&
              targetArticle.classList.contains('is-active') === false
            ) {
              setActiveChapter(chapter);
              if (targetFrame !== null && targetFrame !== undefined && targetDoc !== null) {
                applyPaginatedDocument(targetFrame, targetDoc, { snap: false });
              }
            }
            targetArticle?.scrollIntoView({ block: 'start' });
            const targetId = params.get('target');
            targetDoc?.getElementById(targetId ?? '')?.scrollIntoView({
              block: 'center',
            });
          } else if (navHref.startsWith('#')) {
            let targetId = navHref.slice(1);
            try {
              targetId = decodeURIComponent(targetId);
            } catch {
              return;
            }
            if (hooks.onBookLink) hooks.onBookLink(frameChapter, targetId);
            else frameDocument.getElementById(targetId)?.scrollIntoView({ block: 'center' });
          }
        };
        const notifySelection = (): void => {
          hooks.onSelectionMouseUp(
            frameWindow.getSelection(),
            frameChapter,
            frameDocument.body,
            frame,
          );
        };
        const onMouseUp = (): void => {
          notifySelection();
        };
        let stableSelectionTimer: ReturnType<typeof setTimeout> | null = null;
        const flushStableSelection = (): void => {
          stableSelectionTimer = null;
          notifySelection();
        };
        const scheduleStableSelection = (): void => {
          if (stableSelectionTimer !== null) {
            clearTimeout(stableSelectionTimer);
          }
          // selectionchange 在拖选中连发；停一拍再走既有 onSelectionMouseUp。
          // Desktop/macOS trackpad may finish a selection without mouseup.
          const delay = hostHasTouchFlags(root) ? 80 : 160;
          stableSelectionTimer = setTimeout(flushStableSelection, delay);
        };
        const onSelectionChange = (): void => {
          scheduleStableSelection();
        };
        const onTouchEnd = (): void => {
          scheduleStableSelection();
        };
        const onContextMenu = (event: Event): void => {
          const quote = frameWindow.getSelection()?.toString().trim() ?? '';
          if (hostHasTouchFlags(root) || quote.length > 0) {
            event.preventDefault();
          }
        };
        // 划选发生在 iframe 内，键盘焦点也在 iframe 文档——Escape 需在 frame 内转发。
        let appliedKey: KeyboardEvent | null = null;
        const onKeyDown = (event: KeyboardEvent): void => {
          if (appliedKey === event) {
            return;
          }
          appliedKey = event;
          if (event.key === 'Escape' && hooks.dismissSelectionToolbar()) {
            event.preventDefault();
            return;
          }
          if (
            (event.ctrlKey || event.metaKey) &&
            !event.altKey &&
            !event.shiftKey &&
            event.key.toLowerCase() === 'f'
          ) {
            event.preventDefault();
            hooks.openSearch(frameWindow.getSelection()?.toString());
            return;
          }
          if (
            !event.isComposing &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            !pagingShouldIgnoreTarget(event.target) &&
            (event.key === '[' || event.key === ']')
          ) {
            const moved =
              event.key === '['
                ? hooks.goToPrevChapter?.() === true
                : hooks.goToNextChapter?.() === true;
            if (moved) {
              event.preventDefault();
            }
            return;
          }
          if (
            !event.isComposing &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            !pagingShouldIgnoreTarget(event.target) &&
            (event.key === 'f' || event.key === 'F')
          ) {
            event.preventDefault();
            hooks.toggleImmersive?.();
            return;
          }
          if (!event.ctrlKey && !event.metaKey && !event.altKey && isReadingNavKey(event.key)) {
            const direction = readingNavDirection(event.key, event.shiftKey);
            if (direction === null) {
              return;
            }
            const moved = isFlowPaginated(root)
              ? advanceFlowPageWithTurn(direction)
              : hooks.advanceReading(direction);
            if (moved) {
              event.preventDefault();
            }
            return;
          }
          if (shouldForwardFrameShortcut(event)) {
            event.preventDefault();
            frameWindow.parent.document.dispatchEvent(
              new KeyboardEvent('keydown', {
                key: event.key,
                code: event.code,
                ctrlKey: event.ctrlKey,
                metaKey: event.metaKey,
                altKey: event.altKey,
                shiftKey: event.shiftKey,
                bubbles: true,
                cancelable: true,
              }),
            );
          }
        };
        let appliedWheel: WheelEvent | null = null;
        const onWheel = (event: WheelEvent): void => {
          if (appliedWheel === event) {
            return;
          }
          appliedWheel = event;
          if (swallowWheelOverPinnedOverlay(event, frame)) {
            return;
          }
          if (event.ctrlKey || event.metaKey) {
            if (event.deltaY === 0) {
              return;
            }
            event.preventDefault();
            frameWindow.parent.document.dispatchEvent(
              new WheelEvent('wheel', {
                bubbles: true,
                cancelable: true,
                ctrlKey: event.ctrlKey,
                metaKey: event.metaKey,
                deltaY: event.deltaY,
                clientX: event.clientX,
                clientY: event.clientY,
              }),
            );
            return;
          }
          if (!isFlowPaginated(root)) {
            applyScrollModeWheel(event);
            return;
          }
          const delta =
            Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
          if (delta === 0) {
            return;
          }
          event.preventDefault();
          gatePagedWheel(delta > 0 ? 1 : -1, advanceFlowPageWithTurn);
        };
        const onPointerMove = (event: PointerEvent | MouseEvent): void => {
          hooks.onFramePointerMove?.({
            clientY: mapFrameClientY(frame, event.clientY),
          });
        };
        const onContentPointerUp = (): void => {
          queueMicrotask(() => {
            ignorePagingGesture = false;
          });
        };
        frameDocument.addEventListener('click', onClick);
        frameDocument.addEventListener('pointerdown', onContentPointerDown);
        frame.addEventListener('pointerdown', onContentPointerDown);
        frameDocument.addEventListener('pointerup', onContentPointerUp);
        frame.addEventListener('pointerup', onContentPointerUp);
        frameDocument.addEventListener('mouseup', onMouseUp);
        frameDocument.addEventListener('selectionchange', onSelectionChange);
        frameDocument.addEventListener('touchend', onTouchEnd);
        frameDocument.addEventListener('contextmenu', onContextMenu);
        frameDocument.addEventListener('keydown', onKeyDown);
        frameWindow.addEventListener('keydown', onKeyDown);
        frameDocument.addEventListener('pointermove', onPointerMove);
        // Capture on both: some engines skip window when the target is <img>.
        // The same WheelEvent object is ignored the second time.
        frameWindow.addEventListener('wheel', onWheel, { passive: false, capture: true });
        frameDocument.addEventListener('wheel', onWheel, { passive: false, capture: true });
        // Parent-side iframe target: WebView2 sometimes delivers wheel here
        // instead of into the srcdoc document.
        frame.addEventListener('wheel', onWheel, { passive: false, capture: true });
        const releaseSelectScrollLock = bindPagedSelectScrollLock(frameDocument, {
          enabled: () => isFlowPaginated(root),
          scroller: () => readerPagedScroller(frameDocument),
          hostDocument: frameWindow.parent?.document ?? null,
        });
        // 帧内触控翻页：点按左右热区/横向滑动 → 与滚轮同一 advanceFlowPage 入口；
        // 点按热区非对称（左 20% 上一页、右 30% 下一页），中部 50% 点按不翻页，
        // click 仍走既有 chrome 切换/链接/划选路径。
        // T2：拖拽开始即作废在飞翻页缓动（rAF 写入不得与原生 overflow 拖动争抢）。
        const onCancelTouchSlide = (): void => {
          cancelPagedTouchSlide(readerPagedScroller(frameDocument));
        };
        frameDocument.addEventListener('touchstart', onCancelTouchSlide, { passive: true });
        const releaseFrameTouchPaging = bindTouchPaging(frameDocument, {
          enabled: () => isFlowPaginated(root),
          viewportWidth: () => frame.clientWidth,
          tapPrevRatio: TOUCH_TAP_PREV_RATIO,
          tapNextRatio: TOUCH_TAP_NEXT_RATIO,
          page: (direction) => {
            if (ignorePagingGesture) {
              return true;
            }
            if (frameQuote().length > 0) {
              return false;
            }
            if (selectionToolbarOpen()) {
              hooks.dismissSelectionToolbar();
              return true;
            }
            if (pagedGesture.consumed()) {
              return true;
            }
            const moved = isFlowPaginated(root) && advanceFlowPageWithTurn(direction);
            if (moved) {
              pagedGesture.take();
            }
            return moved;
          },
          pagedScroller: () => readerPagedScroller(frameDocument),
          settleDrag: (startLeft, dx) => {
            if (ignorePagingGesture || frameQuote().length > 0 || selectionToolbarOpen()) {
              return false;
            }
            if (pagedGesture.consumed()) {
              return true;
            }
            const settled = settleVisiblePagedRelease(startLeft, dx);
            if (settled) {
              pagedGesture.take();
            }
            return settled;
          },
          onScrollIdle: () => {
            if (pagedGesture.consumed()) {
              return;
            }
            snapVisiblePagedScroller();
          },
        });
        if (root.tabIndex < 0) {
          root.tabIndex = -1;
        }
        let pointerTapConsumed = false;
        const consumePointerTap = (): boolean => {
          if (pointerTapConsumed) {
            return false;
          }
          pointerTapConsumed = true;
          queueMicrotask(() => {
            pointerTapConsumed = false;
          });
          return true;
        };
        const collapseFrameSelection = (): void => {
          frameWindow.getSelection()?.removeAllRanges();
        };
        const pageFromPointerTap = (direction: 1 | -1): boolean => {
          if (pointerTapConsumed) {
            return true;
          }
          if (ignorePagingGesture || frameQuote().length > 0) {
            consumePointerTap();
            return true;
          }
          const moved = isFlowPaginated(root) && advanceFlowPageWithTurn(direction);
          if (moved) {
            consumePointerTap();
            collapseFrameSelection();
          }
          return moved;
        };
        const onPointerCenterTap = (event: PointerEvent): void => {
          if (ignorePagingGesture || frameQuote().length > 0) {
            consumePointerTap();
            return;
          }
          if (!consumePointerTap()) {
            return;
          }
          collapseFrameSelection();
          hooks.onFrameSurfaceClick?.(event as unknown as MouseEvent);
          try {
            root.focus({ preventScroll: true });
          } catch {
            // jsdom / detached root
          }
        };
        const pointerTapOptions = {
          viewportWidth: () => frame.clientWidth,
          page: pageFromPointerTap,
          onCenterTap: onPointerCenterTap,
          ignore: (event: PointerEvent) => shouldDeferFlowPointerTap(event.target),
        };
        const releaseFramePointerTap = bindPointerTapPaging(frameDocument, pointerTapOptions);
        const releaseHostPointerTap = bindPointerTapPaging(frame, {
          ...pointerTapOptions,
          mapClientX: (clientX) => clientX - frame.getBoundingClientRect().left,
        });
        const releaseImages = bindBlockedRemoteImages(
          frameDocument.body,
          hooks.t('reader.remoteImageLoad'),
          hooks.remoteImagePolicy,
        );
        let lastPagedViewportKey = '';
        const chapterHost = frame.closest('.lightink-reader-chapter');
        const resizeObserver =
          typeof ResizeObserver === 'undefined'
            ? null
            : new ResizeObserver(() => {
                if (applyingFrame || hooks.isLayoutSwitching()) {
                  return;
                }
                // Paginated chrome is viewport-driven. Ignore inner body
                // resizes from column pads; only rerun when the page box size
                // actually changed (first layout often starts at 0×0).
                if (isFlowPaginated(root)) {
                  const viewport = pagedViewport();
                  const chapterBox =
                    chapterHost instanceof HTMLElement
                      ? chapterHost.clientWidth ||
                        Math.round(chapterHost.getBoundingClientRect().width || 0)
                      : 0;
                  const key = `${viewport.width}x${viewport.height}x${chapterBox}`;
                  if (key === lastPagedViewportKey || viewport.width < 32 || viewport.height < 32) {
                    return;
                  }
                  lastPagedViewportKey = key;
                }
                syncHeight();
              });
        resizeObserver?.observe(frameDocument.body);
        resizeObserver?.observe(scrollHost);
        if (chapterHost instanceof HTMLElement) {
          resizeObserver?.observe(chapterHost);
        }
        const onImageLoad = (): void => {
          if (!applyingFrame && !hooks.isLayoutSwitching()) {
            syncHeight();
          }
        };
        const watchFrameImages = (): void => {
          for (const image of Array.from(frameDocument.images)) {
            if (!image.complete) {
              image.addEventListener('load', onImageLoad);
              image.addEventListener('error', onImageLoad);
            }
          }
        };
        watchFrameImages();
        syncHeight();
        requestAnimationFrame(syncHeight);
        const overlayScroller = readerPagedScroller(frameDocument);
        const onHighlightOverlayScroll = (): void => {
          paintAnnotationOverlays(frameDocument);
        };
        overlayScroller.addEventListener('scroll', onHighlightOverlayScroll, { passive: true });
        hooks.renderHighlights();
        // T8：帧就绪——章节引用资源（EPUB 图片）按窗口可见性物化；物化完成后
        // 重新挂图片 load 监听并同步帧高（懒物化的图片此时才开始加载）。
        win.ready = true;
        if (isFlowPaginated(root) && (chapterIsActive(win) || scrollHost.querySelector('.is-active') === null)) {
          win.visible = true;
        }
        win.afterResolve = () => {
          if (win.generation === flowRenderGeneration) {
            watchFrameImages();
            syncHeight();
          }
        };
        syncChapterResources(win);
        releaseRemoteImages.push(() => {
          if (stableSelectionTimer !== null) {
            clearTimeout(stableSelectionTimer);
            stableSelectionTimer = null;
          }
          resizeObserver?.disconnect();
          overlayScroller.removeEventListener('scroll', onHighlightOverlayScroll);
          releaseImages();
          releaseSelectScrollLock();
          releaseFrameTouchPaging();
          frameDocument.removeEventListener('touchstart', onCancelTouchSlide);
          releaseFramePointerTap();
          releaseHostPointerTap();
          frameDocument.removeEventListener('click', onClick);
          frameDocument.removeEventListener('pointerdown', onContentPointerDown);
          frame.removeEventListener('pointerdown', onContentPointerDown);
          frameDocument.removeEventListener('pointerup', onContentPointerUp);
          frame.removeEventListener('pointerup', onContentPointerUp);
          frameDocument.removeEventListener('mouseup', onMouseUp);
          frameDocument.removeEventListener('selectionchange', onSelectionChange);
          frameDocument.removeEventListener('touchend', onTouchEnd);
          frameDocument.removeEventListener('contextmenu', onContextMenu);
          frameDocument.removeEventListener('keydown', onKeyDown);
          frameWindow.removeEventListener('keydown', onKeyDown);
          frameDocument.removeEventListener('pointermove', onPointerMove);
          frameWindow.removeEventListener('wheel', onWheel, true);
          frameDocument.removeEventListener('wheel', onWheel, true);
          frame.removeEventListener('wheel', onWheel, true);
        });
      };
      frame.addEventListener('load', onLoad);
      releaseRemoteImages.push(() => frame.removeEventListener('load', onLoad));
      article.append(heading, frame);
      scrollHost
        .querySelector(`[data-chapter-spacer="${String(chapterIndex)}"]`)
        ?.remove();
      const following = Array.from(
        scrollHost.querySelectorAll<HTMLElement>(
          '.lightink-reader-chapter, .lightink-reader-chapter-spacer',
        ),
      ).find((candidate) => {
        const index = Number(candidate.dataset.chapterIndex ?? candidate.dataset.chapterSpacer);
        return Number.isSafeInteger(index) && index > chapterIndex;
      });
      const insertionPoint = following;
      preserveScrollAnchor(() => {
        if (insertionPoint === null || insertionPoint === undefined) {
          scrollHost.appendChild(article);
        } else {
          scrollHost.insertBefore(article, insertionPoint);
        }
      });
      if (chapterIndex === 0 || chapter.load === undefined || chapter.html !== '') {
        ensureChapterFrame(win);
      }
    };
    ensureChapterMounted = (index): void => {
      const chapter = chapters[index];
      if (chapter !== undefined) appendChapter(chapter, index);
    };
    evictDistantChapters = (active): void => {
      if (chapters.length <= 8) {
        return;
      }
      if (isFlowPaginated(root)) {
        discardChapterSpacers();
      }
      // Prefetch ±2 so the next chapter is already srcdoc'd; evict only
      // beyond ±3 so a turn does not create/destroy an iframe. Scroll mode
      // used to keep every visited iframe (or the sentinel would append the
      // whole spine) and a 2000-chapter TXT would hitch, then stall.
      const keepRadius = FLOW_CHAPTER_KEEP_RADIUS;
      const scroller = hooks.scrollContainer();
      const anchor = scrollHost.querySelector<HTMLElement>(
        `.lightink-reader-chapter[data-chapter-index="${String(active)}"]`,
      );
      const beforeRect = anchor?.getBoundingClientRect();
      const useVisual =
        beforeRect !== undefined &&
        Number.isFinite(beforeRect.top) &&
        beforeRect.height > 1;
      let removedAbove = 0;
      for (const index of [...renderedChapterIndexes]) {
        if (Math.abs(index - active) <= keepRadius) {
          continue;
        }
        const win = resourceWindows[index];
        if (win !== undefined) {
          const article = win.frame.closest('.lightink-reader-chapter');
          const height =
            article instanceof HTMLElement && article.offsetHeight > 0 ? article.offsetHeight : 0;
          if (!isFlowPaginated(root) && index < active && article instanceof HTMLElement) {
            removedAbove += height;
          }
          win.generation = -1;
          const doc = win.frame.contentDocument;
          if (doc !== null) {
            win.chapter.releaseResources?.(doc);
          }
          win.frame.removeAttribute('srcdoc');
          if (!isFlowPaginated(root) && article instanceof HTMLElement && height > 0) {
            const spacer = document.createElement('div');
            spacer.className = 'lightink-reader-chapter-spacer';
            spacer.dataset.chapterSpacer = String(index);
            spacer.style.height = `${height}px`;
            spacer.setAttribute('aria-hidden', 'true');
            article.replaceWith(spacer);
            removedAbove -= height;
          } else {
            article?.remove();
          }
          resourceWindows[index] = undefined;
        }
        renderedChapterIndexes.delete(index);
      }
      if (isFlowPaginated(root)) {
        return;
      }
      // Prefer the painted delta: Chrome scroll-anchoring already reduces
      // scrollTop when nodes above the viewport are removed. Subtracting
      // offsetHeight on top of that jumps the reader backward so a chapter
      // just finished appears again.
      if (useVisual && anchor !== null && beforeRect !== undefined) {
        const delta = anchor.getBoundingClientRect().top - beforeRect.top;
        if (delta !== 0) {
          scroller.scrollTop += delta;
        }
        return;
      }
      if (removedAbove > 0) {
        scroller.scrollTop = Math.max(0, scroller.scrollTop - removedAbove);
      }
    };

    // Keep the initial browsing-context budget bounded. A timer-based background
    // loop still creates every iframe and eventually blocks on large EPUBs.
    // Large books paint two chapter shells first; setActiveChapter slides the
    // window. Scroll mode must not grow via a sentinel.
    const initialCount = Math.min(chapters.length, chapters.length > 8 ? 2 : 8);
    for (let index = 0; index < initialCount; index += 1) {
      appendChapter(chapters[index]!, index);
    }
    resumeScrollMounts = (): void => {
      if (renderGeneration !== flowRenderGeneration || isFlowPaginated(root)) {
        return;
      }
      const activeEl = scrollHost.querySelector<HTMLElement>(
        '.lightink-reader-chapter.is-active',
      );
      const active = Number(activeEl?.dataset.chapterIndex ?? 0);
      const index = Number.isSafeInteger(active) && active >= 0 ? active : 0;
      for (const near of [index - 2, index - 1, index, index + 1, index + 2]) {
        if (near >= 0) {
          ensureChapterMounted?.(near);
        }
      }
    };
  };

  const applyScrollDocument = (frame: HTMLIFrameElement, frameDocument: Document): void => {
    const html = frameDocument.documentElement;
    const body = frameDocument.body;
    html.dataset.readingLayout = 'scroll';
    applyFlowTypography(root, frameDocument);
    for (const pad of frameDocument.querySelectorAll('.lightink-reader-column-pad')) {
      pad.remove();
    }
    clearPaginatedBoxInline(html);
    html.style.height = 'auto';
    html.style.minHeight = '0';
    html.style.width = '100%';
    html.style.maxWidth = '100%';
    html.style.overflow = 'hidden';
    html.scrollLeft = 0;
    const pageBox = frameDocument.querySelector<HTMLElement>(`.${READER_SPREAD_CLASS}`);
    if (pageBox !== null) {
      clearPaginatedBoxInline(pageBox);
      pageBox.style.height = 'auto';
      pageBox.style.width = '100%';
      pageBox.style.overflow = 'visible';
      pageBox.scrollLeft = 0;
    }
    clearPaginatedBoxInline(body);
    body.style.height = 'auto';
    body.style.minHeight = '0';
    body.style.width = '100%';
    body.style.maxWidth = '100%';
    body.style.overflow = 'hidden';
    clearPaginatedMediaInline(frameDocument);
    applyScrollMediaMetrics(frameDocument);
    markDuplicateChapterHeading(body, frame.title);
    frame.style.width = '100%';
    frame.style.removeProperty('min-height');
    frame.style.removeProperty('max-height');
  };

  const remasureScrollFrames = (): void => {
    if (isFlowPaginated(root)) {
      return;
    }
    for (const frame of scrollHost.querySelectorAll<HTMLIFrameElement>(
      '.lightink-reader-chapter-frame[data-frame-ready="true"]',
    )) {
      const frameDocument = frame.contentDocument;
      if (frameDocument === null) {
        continue;
      }
      applyScrollDocument(frame, frameDocument);
      const nextHeight = `${flowFrameContentHeight(frameDocument)}px`;
      if (frame.style.height !== nextHeight) {
        preserveScrollAnchor(() => {
          frame.style.height = nextHeight;
        });
      }
    }
    resumeScrollMounts?.();
    hooks.renderHighlights();
  };

  const syncVisibleFrames = (): void => {
    const hostRect = scrollHost.getBoundingClientRect();
    for (const frame of scrollHost.querySelectorAll<HTMLIFrameElement>(
      '.lightink-reader-chapter-frame[data-frame-ready="true"]',
    )) {
      const rect = frame.getBoundingClientRect();
      const visible = rect.bottom > hostRect.top && rect.top < hostRect.bottom;
      if (!visible) {
        continue;
      }
      const frameDocument = frame.contentDocument;
      if (frameDocument === null) {
        continue;
      }
      applyFlowTypography(root, frameDocument);
      if (isFlowPaginated(root)) {
        applyPaginatedDocument(frame, frameDocument);
      }
    }
  };

  const syncTheme = (): void => {
    for (const frame of scrollHost.querySelectorAll<HTMLIFrameElement>(
      '.lightink-reader-chapter-frame',
    )) {
      const frameDocument = frame.contentDocument;
      if (frameDocument === null || frameDocument.body === null) {
        continue;
      }
      applyFlowTypography(root, frameDocument);
      const paper = readerPaperColor(root);
      frame.style.background = paper;
      const spread = frameDocument.querySelector<HTMLElement>(`.${READER_SPREAD_CLASS}`);
      if (spread !== null) {
        spread.style.background = paper;
        spread.style.boxShadow = 'none';
      }
    }
  };

  const refreshFromPrefs = (): void => {
    syncReaderDocumentLayout(root);
    if (isFlowPaginated(root)) {
      syncVisibleFrames();
    } else {
      remasureScrollFrames();
    }
  };

  const onHostWheel = (event: WheelEvent): void => {
    if (event.ctrlKey || event.metaKey || event.defaultPrevented) {
      return;
    }
    if (!flowReaderSurfaceActive(root)) {
      return;
    }
    if (wheelPagingShouldIgnoreEvent(event)) {
      return;
    }
    const hit = elementFromEventTarget(event.target);
    if (
      hit !== null &&
      (hit.closest('.lightink-reader-pages') !== null ||
        hit.closest(READER_WHEEL_IGNORE_SELECTOR) !== null)
    ) {
      return;
    }
    if (swallowWheelOverPinnedOverlay(event, null)) {
      return;
    }
    if (!isFlowPaginated(root)) {
      if (!eventTargetsFlowScroller(event.target, root)) {
        return;
      }
      if (applyScrollModeWheel(event)) {
        event.stopPropagation();
      }
      return;
    }
    const delta =
      Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (delta === 0) {
      return;
    }
    const moved = gatePagedWheel(delta > 0 ? 1 : -1, (direction) =>
      hooks.advancePagedWheel(direction),
    );
    // Paginated flow always consumes the wheel. A gated burst must not leak
    // to the window listener, which has its own gate and would turn again.
    if (moved || isFlowPaginated(root)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  let hostWheelBound = false;

  // 宿主侧触控翻页（帧外空白/页边区）：与宿主滚轮同一 advancePagedWheel 入口，
  // 同一 flowReaderHostActive 门控（仅可见翻页流式宿主；PDF/漫画宿主不接管）。
  let releaseHostTouchPaging: (() => void) | null = null;

  const bindHostTouchPaging = (): void => {
    if (releaseHostTouchPaging !== null) {
      return;
    }
    const hostPaging = {
      enabled: () => flowReaderHostActive(root),
      viewportWidth: () => scrollHost.clientWidth,
      page: (direction: 1 | -1) => {
        if (pagedGesture.consumed()) {
          return true;
        }
        const moved = hooks.advancePagedWheel(direction);
        if (moved) {
          pagedGesture.take();
        }
        return moved;
      },
      pagedScroller: () => {
        const frame = visibleFrame();
        const doc = frame?.contentDocument;
        return doc === undefined || doc === null ? null : readerPagedScroller(doc);
      },
      settleDrag: (startLeft: number, dx: number) => {
        if (pagedGesture.consumed()) {
          return true;
        }
        const settled = settleVisiblePagedRelease(startLeft, dx);
        if (settled) {
          pagedGesture.take();
        }
        return settled;
      },
      onScrollIdle: () => {
        if (pagedGesture.consumed()) {
          return;
        }
        snapVisiblePagedScroller();
      },
    };
    // 触控点按走非对称热区（显式传值固定绑定合同）；click 兜底
    // （桌面/无 touch 流的 WebView）不传比例，保持对称 TOUCH_TAP_EDGE_RATIO 桌面热区。
    const releaseTouch = bindTouchPaging(scrollHost, {
      ...hostPaging,
      tapPrevRatio: TOUCH_TAP_PREV_RATIO,
      tapNextRatio: TOUCH_TAP_NEXT_RATIO,
    });
    const releaseClick = bindClickPaging(scrollHost, hostPaging);
    releaseHostTouchPaging = () => {
      releaseTouch();
      releaseClick();
    };
  };

  const unbindHostTouchPaging = (): void => {
    releaseHostTouchPaging?.();
    releaseHostTouchPaging = null;
  };

  const bindHostWheel = (): void => {
    if (hostWheelBound) {
      return;
    }
    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') {
      return;
    }
    document.addEventListener('wheel', onHostWheel, { passive: false, capture: true });
    hostWheelBound = true;
  };

  const unbindHostWheel = (): void => {
    if (!hostWheelBound) {
      return;
    }
    if (typeof document === 'undefined' || typeof document.removeEventListener !== 'function') {
      return;
    }
    document.removeEventListener('wheel', onHostWheel, { capture: true });
    hostWheelBound = false;
  };

  const onFlowLayoutPref = (event: Event): void => {
    const detail = (event as CustomEvent<string>).detail;
    if (detail === 'scroll' || detail === 'paginated') {
      applyReaderLayout(root, detail);
    }
    refreshFromPrefs();
  };

  const onTypographyPref = (event: Event): void => {
    const detail = (event as CustomEvent<ReaderTypography>).detail;
    if (detail !== null && detail !== undefined && typeof detail === 'object') {
      applyReaderTypography(root, normalizeReaderTypography(detail));
    }
    refreshFromPrefs();
  };

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('lightink:reader-flow-layout', onFlowLayoutPref);
    document.addEventListener('lightink:reader-typography', onTypographyPref);
  }
  bindHostWheel();
  bindHostTouchPaging();

  syncReaderDocumentLayout(root);

  return {
    render,
    clear,
    setActiveChapter,
    visibleFrame,
    applyPaginatedDocument,
    remasureScrollFrames,
    syncVisibleFrames,
    syncTheme,
    advancePage: advanceFlowPage,
    ensureChapter(index: number): void {
      ensureChapterMounted?.(index);
      const win = resourceWindows[index];
      if (win !== undefined) {
        ensureChapterFrame(win);
      }
    },
  };
}
