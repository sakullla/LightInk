/**
 * `pdf` — PDF 页格式渲染（官方 pdfjs-dist 组件层内核，T3）。
 *
 * `createPdfPageController` 是纯页码/缩放状态机（next/prev/setPage/zoom），headless 可测；
 * `renderPdfInto` 经 `pdfjs-boot` 一次拿到主库与官方组件层（worker/组件层懒加载顺序由
 * 引导模块保证），getDocument 打开链路保持在应用侧（browserLocal 整读、自定义
 * SourceRangeTransport、useWasm/useWorkerFetch 关闭、enforcePageCount），文档交给官方
 * `PDFViewer` 渲染：`EventBus` + `PDFLinkService` + `PDFViewer` 装配后 `setDocument`。
 * 页 DOM（`.pdfViewer > .page[data-page-number]`）、懒渲染/缓冲（PDFPageViewBuffer）、
 * 缩放锚点与 scale 变量（`--scale-factor`→`.page` 级联）全部由官方组件承担；本模块只做
 * 事件接线（页码回写/档位映射/触底钳制/文本层护栏安装）、fit-width 计算、搜索/大纲
 * （面向 PDFDocumentProxy）、目录缩略图按需预览与对称作废。
 *
 * `openPdfTextDocument` 是同一打开链上的无头只读分支（R5 跨书读取）：不装配 viewer，
 * 逐页 `getTextContent({ disableNormalization: true })` 取与文本层同口径的拼接文本，
 * 供库作用域助手在未打开书籍时读取指定页正文。加密 PDF 在两路都抛
 * `PdfEncryptedError`，与「损坏或无法解析」的通用 ParseError 区分。
 *
 * canvas/文本层真实渲染留手工验证（无 jsdom/pdf 样本的 node 测试）。
 */

import '../pdf-viewer.css';

import { isTauriRuntime } from '../../file/browser-file-store.js';
import type { OutlineItem } from '../../outline/outline-model.js';
import { outlineFromPdf } from '../outline.js';
import { ParseError } from './types.js';
import { enforcePageCount } from '../reader-limits.js';
import { findPdfMatches, type PdfSearchMatch } from '../search-panel.js';
import { bindTextLayerSelection } from '../text-layer-selection.js';
import { bindPdfDragPan } from './pdf-drag-pan.js';
import { loadPdfjsComponents } from './pdfjs-boot.js';
import {
  isReaderLoadCancelled,
  ReaderLoadCancelledError,
  throwIfReaderLoadCancelled,
} from '../load-lifecycle.js';
import { isRandomAccessSource, type RandomAccessSource } from '../sources/types.js';
import {
  applyPdfFilter,
  loadPdfPrefs,
  nextPdfRotation,
  normalizePdfRotation,
  resolvePdfEffectiveViewMode,
  savePdfPrefs,
  type PdfEyeFilter,
  type PdfFitMode,
  type PdfPrefs,
  type PdfPrefsStorage,
  type PdfRotation,
  type PdfViewMode,
} from '../pdf-prefs.js';

/** 官方 ScrollMode / SpreadMode 常量（pdf_viewer.mjs 未导出，与 6.2.108 对齐）。 */
const PDF_SCROLL_MODE_VERTICAL = 0;
const PDF_SCROLL_MODE_PAGE = 3;
const PDF_SPREAD_MODE_NONE = 0;
const PDF_SPREAD_MODE_ODD = 1;
/** 双页对开时的页间留白估算（px），用于适合页宽/整页计算。 */
const PDF_DOUBLE_SPREAD_GAP_PX = 16;

/** userZoom 档位。还原 = 1，即适合页宽（fitWidthScale * 1），不是 100% 设备像素。 */
export const PDF_SCALE_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3] as const;
const DEFAULT_SCALE_IDX = 2; // userZoom 1.0 = 适合页宽

/** 官方 TextLayerMode.ENABLE（pdf_viewer.mjs 未导出该常量，字面值 1）。 */
const TEXT_LAYER_MODE_ENABLE = 1;

/** 页宿主内容宽 / 页 CSS 宽；量不到时退回 1，避免 jsdom 零宽把首屏画成空。 */
export function pdfFitWidthScale(hostContentWidth: number, pageCssWidth: number): number {
  if (!(hostContentWidth > 0) || !(pageCssWidth > 0)) {
    return 1;
  }
  return hostContentWidth / pageCssWidth;
}

/**
 * Fit-width box: host content width, never larger than the visual viewport.
 * clientWidth 0 (Android first paint / hidden tab) falls back to the painted
 * rect so pagesinit does not lock onto PDF-point scale 1.
 */
export function pdfHostFitContentWidth(
  host: {
    clientWidth: number;
    getBoundingClientRect?: () => { width: number };
  },
  paddingPx = 0,
  viewportWidth?: number,
): number {
  const client = Number.isFinite(host.clientWidth) ? host.clientWidth : 0;
  const painted =
    typeof host.getBoundingClientRect === 'function' ? host.getBoundingClientRect().width : 0;
  let box = client > 0 ? client : painted > 0 ? painted : 0;
  if (
    typeof viewportWidth === 'number' &&
    Number.isFinite(viewportWidth) &&
    viewportWidth > 0 &&
    box > viewportWidth
  ) {
    box = viewportWidth;
  }
  const pad = Number.isFinite(paddingPx) && paddingPx > 0 ? paddingPx : 0;
  return Math.max(0, box - pad);
}

/** PDF 唯一比例：适合页宽 × 用户档。 */
export function pdfCssScale(fitWidthScale: number, userZoom: number): number {
  return fitWidthScale * userZoom;
}

/** 结合旋转角度与双页对开模式，计算适合页宽的基础比例。 */
export function pdfEffectiveFitWidthScale(
  hostContentWidth: number,
  pageCssWidth: number,
  pageCssHeight: number,
  rotation: PdfRotation,
  effectiveViewMode: PdfViewMode,
): number {
  const rotated = rotation === 90 || rotation === 270;
  const effPageW = rotated && pageCssHeight > 0 ? pageCssHeight : pageCssWidth;
  if (!(hostContentWidth > 0) || !(effPageW > 0)) {
    return 1;
  }
  const availableWidth =
    effectiveViewMode === 'double'
      ? Math.max(1, (hostContentWidth - PDF_DOUBLE_SPREAD_GAP_PX) / 2)
      : hostContentWidth;
  return availableWidth / effPageW;
}

/** 结合旋转角度与双页对开模式，计算适合整页（完整落入可视区）的比例。 */
export function pdfFitPageScale(
  hostContentWidth: number,
  hostContentHeight: number,
  pageCssWidth: number,
  pageCssHeight: number,
  rotation: PdfRotation,
  effectiveViewMode: PdfViewMode,
): number {
  const rotated = rotation === 90 || rotation === 270;
  const effPageW = rotated && pageCssHeight > 0 ? pageCssHeight : pageCssWidth;
  const effPageH = rotated && pageCssWidth > 0 ? pageCssWidth : pageCssHeight;
  if (!(hostContentWidth > 0) || !(effPageW > 0)) {
    return 1;
  }
  const availableWidth =
    effectiveViewMode === 'double'
      ? Math.max(1, (hostContentWidth - PDF_DOUBLE_SPREAD_GAP_PX) / 2)
      : hostContentWidth;
  const widthRatio = availableWidth / effPageW;
  if (!(hostContentHeight > 0) || !(effPageH > 0)) {
    return widthRatio;
  }
  return Math.min(widthRatio, hostContentHeight / effPageH);
}

/** 目录缩略图最长边（CSS 像素）；backing store 为该边 × devicePixelRatio。 */
export const PDF_THUMB_MAX_EDGE = 128;

/** 先按高于最终物理像素的分辨率栅格，再步进缩小（最多 3 次折半）。 */
const PDF_THUMB_OVERSAMPLE = 2;
const PDF_THUMB_DOWNSAMPLE_STEPS = 3;

/** 缩略图绘制所需的 pdf.js 页最小面。 */
export interface PdfThumbPage<TViewport extends { width: number; height: number } = { width: number; height: number }> {
  getViewport(params: { scale: number }): TViewport;
  render(params: {
    canvasContext: CanvasRenderingContext2D;
    viewport: TViewport;
    canvas: HTMLCanvasElement;
  }): { promise: Promise<unknown>; cancel?: () => void };
}

function pdfThumbCssEdge(cssEdge: number | undefined): number {
  return typeof cssEdge === 'number' && Number.isFinite(cssEdge) && cssEdge > 0
    ? cssEdge
    : PDF_THUMB_MAX_EDGE;
}

const inFlightThumbCancels = new WeakMap<HTMLCanvasElement, () => void>();

/** Abort an in-flight `renderPdfThumb` for this canvas; no-op if none. */
export function cancelPdfThumb(canvas: HTMLCanvasElement): void {
  inFlightThumbCancels.get(canvas)?.();
}

function pdfThumbDpr(dpr: number | undefined): number {
  if (typeof dpr === 'number' && Number.isFinite(dpr) && dpr > 0) {
    return dpr;
  }
  const ratio = typeof window !== 'undefined' ? window.devicePixelRatio : undefined;
  return typeof ratio === 'number' && Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
}

function prepareThumbContext(context: CanvasRenderingContext2D): void {
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
}

function createThumbSurface(
  width: number,
  height: number,
): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } | null {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (context === null) {
    return null;
  }
  prepareThumbContext(context);
  return { canvas, context };
}

/** 折半缩小到目标物理像素；中途拿不到 2d 上下文则停在已有位图，绝不放大。 */
function downsampleThumbCanvas(
  source: HTMLCanvasElement,
  targetWidth: number,
  targetHeight: number,
): HTMLCanvasElement | null {
  let current = source;
  for (let step = 0; step < PDF_THUMB_DOWNSAMPLE_STEPS; step += 1) {
    if (current.width <= targetWidth && current.height <= targetHeight) {
      break;
    }
    const nextWidth = Math.max(targetWidth, Math.round(current.width / 2));
    const nextHeight = Math.max(targetHeight, Math.round(current.height / 2));
    if (nextWidth >= current.width && nextHeight >= current.height) {
      break;
    }
    const next = createThumbSurface(nextWidth, nextHeight);
    if (next === null) {
      return current === source ? null : current;
    }
    next.context.drawImage(current, 0, 0, nextWidth, nextHeight);
    current = next.canvas;
  }
  return current;
}

function applyThumbCssSize(canvas: HTMLCanvasElement, cssWidth: number, cssHeight: number): void {
  const style = canvas.style;
  if (style === undefined) {
    return;
  }
  style.width = `${cssWidth}px`;
  style.height = `${cssHeight}px`;
}

/**
 * 把一页画进小画布。backing store 长边 ≥ CSS 长边 × dpr（1px 取整），
 * 先约 2× 栅格再步进缩小；任一步失败返回 false，不抛给目录列表。
 * 真实栅格化留手工验证；本函数供句柄 preview 与纯逻辑单测共用。
 */
export async function renderPdfThumb<TViewport extends { width: number; height: number }>(
  page: PdfThumbPage<TViewport>,
  canvas: HTMLCanvasElement,
  cssEdge?: number,
  dpr?: number,
): Promise<boolean> {
  inFlightThumbCancels.get(canvas)?.();
  const edge = pdfThumbCssEdge(cssEdge);
  const pixelRatio = pdfThumbDpr(dpr);
  let cancelled = false;
  let renderTask: { promise: Promise<unknown>; cancel?: () => void } | undefined;
  const requestCancel = (): void => {
    cancelled = true;
    renderTask?.cancel?.();
  };
  inFlightThumbCancels.set(canvas, requestCancel);
  try {
    const base = page.getViewport({ scale: 1 });
    if (!(base.width > 0) || !(base.height > 0) || cancelled) {
      return false;
    }
    const context = canvas.getContext('2d');
    if (context === null) {
      return false;
    }
    const pageLong = Math.max(base.width, base.height);
    const targetLong = Math.max(1, Math.round(edge * pixelRatio));
    const targetScale = targetLong / pageLong;
    const targetWidth = Math.max(1, Math.round(base.width * targetScale));
    const targetHeight = Math.max(1, Math.round(base.height * targetScale));
    if (!(targetWidth > 0) || !(targetHeight > 0) || cancelled) {
      return false;
    }
    const rasterViewport = page.getViewport({ scale: targetScale * PDF_THUMB_OVERSAMPLE });
    if (!(rasterViewport.width > 0) || !(rasterViewport.height > 0)) {
      return false;
    }
    const rasterWidth = Math.max(1, Math.round(rasterViewport.width));
    const rasterHeight = Math.max(1, Math.round(rasterViewport.height));
    const raster = createThumbSurface(rasterWidth, rasterHeight);
    const paintCanvas = raster?.canvas ?? canvas;
    const paintContext = raster?.context ?? context;
    if (raster === null) {
      canvas.width = rasterWidth;
      canvas.height = rasterHeight;
    }
    renderTask = page.render({
      canvasContext: paintContext,
      viewport: rasterViewport,
      canvas: paintCanvas,
    });
    if (cancelled) {
      renderTask.cancel?.();
      return false;
    }
    await renderTask.promise;
    if (cancelled) {
      return false;
    }
    const reduced = downsampleThumbCanvas(paintCanvas, targetWidth, targetHeight);
    if (cancelled) {
      return false;
    }
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    applyThumbCssSize(canvas, targetWidth / pixelRatio, targetHeight / pixelRatio);
    if (reduced === null || reduced === canvas) {
      return true;
    }
    const output = canvas.getContext('2d');
    if (output === null) {
      return false;
    }
    prepareThumbContext(output);
    output.drawImage(reduced, 0, 0, targetWidth, targetHeight);
    return true;
  } catch {
    return false;
  } finally {
    if (inFlightThumbCancels.get(canvas) === requestCancel) {
      inFlightThumbCancels.delete(canvas);
    }
  }
}

export interface PdfPageController {
  readonly totalPages: number;
  readonly page: number;
  readonly scale: number;
  readonly canPrev: boolean;
  readonly canNext: boolean;
  next(): boolean;
  prev(): boolean;
  setPage(page: number): boolean;
  zoomIn(): boolean;
  zoomOut(): boolean;
  resetScale(): boolean;
  /** 官方 viewer 缩放事件回写：把 chrome 档位吸到最近项，不改写 viewer currentScale。 */
  syncScale(userZoom: number): boolean;
}

/**
 * 创建页码/缩放状态机。所有变更返回是否真正改变（供调用方决定是否重绘）。
 * 纯逻辑、无 DOM，headless 可测。渲染内核接线时页码由 viewer `pagechanging`
 * 事件回写、chrome 档位由 `scalechanging` 回写（syncScale）。捏合提交后
 * syncScale 不得再经 applyScale 改写 viewer 比例。
 */
export function createPdfPageController(totalPages: number): PdfPageController {
  const total = Math.max(1, Math.floor(totalPages));
  let page = 1;
  let scaleIdx = DEFAULT_SCALE_IDX;
  const clampPage = (p: number): number => Math.min(total, Math.max(1, Math.floor(p)));
  return {
    get totalPages() {
      return total;
    },
    get page() {
      return page;
    },
    get scale() {
      return PDF_SCALE_STEPS[scaleIdx]!;
    },
    get canPrev() {
      return page > 1;
    },
    get canNext() {
      return page < total;
    },
    next() {
      if (page < total) {
        page += 1;
        return true;
      }
      return false;
    },
    prev() {
      if (page > 1) {
        page -= 1;
        return true;
      }
      return false;
    },
    setPage(p) {
      const n = clampPage(p);
      if (n === page) {
        return false;
      }
      page = n;
      return true;
    },
    zoomIn() {
      if (scaleIdx < PDF_SCALE_STEPS.length - 1) {
        scaleIdx += 1;
        return true;
      }
      return false;
    },
    zoomOut() {
      if (scaleIdx > 0) {
        scaleIdx -= 1;
        return true;
      }
      return false;
    },
    resetScale() {
      if (scaleIdx === DEFAULT_SCALE_IDX) {
        return false;
      }
      scaleIdx = DEFAULT_SCALE_IDX;
      return true;
    },
    syncScale(userZoom) {
      if (!Number.isFinite(userZoom) || userZoom <= 0) {
        return false;
      }
      let best = scaleIdx;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let i = 0; i < PDF_SCALE_STEPS.length; i += 1) {
        const dist = Math.abs(PDF_SCALE_STEPS[i]! - userZoom);
        if (dist < bestDist) {
          bestDist = dist;
          best = i;
        }
      }
      if (best === scaleIdx) {
        return false;
      }
      scaleIdx = best;
      return true;
    },
  };
}

export interface PdfRenderOptions {
  readonly preferenceStorage?: PdfPrefsStorage | null;
}

export interface PdfRenderHandle {
  readonly controller: PdfPageController;
  /** 容器尺寸变化时重算适合页宽并重设 currentScale；官方组件自管重排与懒渲染。 */
  rerender(): Promise<void>;
  /** 滚动到指定页（1-based），并同步 controller.page。供翻页/侧栏跳转。 */
  scrollToPage(page: number): void;
  /** 当前缩放百分比（相对于适合页宽基线，100 = 适合页宽）。 */
  getScalePercent?(): number;
  getFitMode?(): PdfFitMode;
  setFitMode?(mode: 'width' | 'page'): void;
  zoomIn?(): boolean;
  zoomOut?(): boolean;
  resetScale?(): boolean;
  getRotation?(): PdfRotation;
  setRotation?(rotation: PdfRotation): void;
  rotateCw?(): PdfRotation;
  getViewMode?(): PdfViewMode;
  getEffectiveViewMode?(): PdfViewMode;
  setViewMode?(mode: PdfViewMode): void;
  getFilter?(): PdfEyeFilter;
  setFilter?(filter: PdfEyeFilter): void;
  /** 全文搜索（大小写不敏感）：按页序返回命中（页码 + 该页拼接文本偏移）。 */
  search(
    query: string,
    options?: {
      readonly onProgress?: (matches: PdfSearchMatch[], done: boolean) => void;
    },
  ): Promise<PdfSearchMatch[]>;
  /** PDF 书签树拍平后的大纲（无书签则为空）。 */
  outline(): Promise<OutlineItem[]>;
  /**
   * 按需把 1-based 页画进目录缩略图画布。失败返回 false（调用方占位），
   * 不让单页错误关掉整表。打开目录不得同步渲染全部页。
   * `cssEdge` 为格子 CSS 长边；省略时退回 `PDF_THUMB_MAX_EDGE`。
   */
  preview(
    page: number,
    canvas: HTMLCanvasElement,
    cssEdge?: number,
    dpr?: number,
  ): Promise<boolean>;
  /** 取消该画布上尚未完成的缩略图栅格；无进行中的绘制则为空操作。 */
  cancelPreview(canvas: HTMLCanvasElement): void;
  /** 释放 pdfjs 文档资源 + 摘除全部监听（关闭/重开 PDF 时调用）。 */
  destroy(): Promise<void>;
}

export type { PdfSearchMatch };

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

function hostPaddingPx(host: HTMLElement): number {
  const style = typeof getComputedStyle === 'function' ? getComputedStyle(host) : null;
  if (style === null) {
    return 0;
  }
  return (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
}

function pageHostContentWidth(host: HTMLElement): number {
  const visual = visualViewportCssWidth();
  return pdfHostFitContentWidth(
    host,
    hostPaddingPx(host),
    Number.isFinite(visual) ? visual : undefined,
  );
}

type PdfjsComponents = Awaited<ReturnType<typeof loadPdfjsComponents>>;
type PdfjsMainModule = PdfjsComponents['pdfjs'];
type PdfViewerModule = PdfjsComponents['viewer'];
type PdfViewerInstance = InstanceType<PdfViewerModule['PDFViewer']>;
type PdfEventBusInstance = InstanceType<PdfViewerModule['EventBus']>;

/** PDF 已加密（需密码）：区别于「损坏或无法解析」的明确不可读错误。 */
export class PdfEncryptedError extends ParseError {
  constructor() {
    super('PDF 已加密，需要密码后才能读取');
    this.name = 'PdfEncryptedError';
  }
}

/** pdfjs 对加密文档抛 PasswordException；跨版本/跨 realm 用结构化判定。 */
function isPdfPasswordFailure(error: unknown): boolean {
  if (error === null || typeof error !== 'object') {
    return false;
  }
  const candidate = error as { name?: unknown; message?: unknown; details?: unknown };
  if (candidate.name === 'PasswordException') {
    return true;
  }
  return [candidate.message, candidate.details].some(
    (value) => typeof value === 'string' && /password/i.test(value),
  );
}

/** 已打开的 PDF 文档会话：doc + 幂等释放（range 中止/destroy/源关闭各恰一次）。 */
interface OpenedPdfSession {
  readonly doc: Awaited<ReturnType<PdfjsMainModule['getDocument']>['promise']>;
  dispose(): Promise<void>;
}

/** 官方 viewer 事件载荷（组件层 dispatch 的对象形状，类型未随包导出）。 */
interface ViewerPageEvent {
  readonly pageNumber: number;
}
interface ViewerScaleEvent {
  readonly scale: number;
  readonly presetValue?: string | undefined;
}
interface ViewerTextLayerEvent {
  readonly pageNumber: number;
  readonly error?: unknown;
}

/**
 * 用官方 pdfjs-dist 组件层把 PDF 以**连续垂直滚动**渲染进容器。打开链路
 * （同源 boot worker、browserLocal 整读、SourceRangeTransport 有界随机读、
 * useWasm/useWorkerFetch 关闭、enforcePageCount、取消语义）保持在应用侧；
 * 文档就绪后按顺序装配：宿主 → append `div.pdfViewer` → `EventBus` →
 * `PDFLinkService{eventBus}` → `PDFViewer{container, viewer, eventBus,
 * linkService, textLayerMode:ENABLE}` → `setDocument(doc)`。
 *
 * 真实 canvas/滚动渲染留手工验证（无 jsdom/pdf 样本的 node 测试）。
 */
async function openPdfSession(
  input: Uint8Array | RandomAccessSource,
  signal?: AbortSignal,
): Promise<OpenedPdfSession> {
  throwIfReaderLoadCancelled(signal);
  // 引导（polyfill → 主库 → 幂等挂 globalThis.pdfjsLib → 同源 boot worker →
  // 组件层）一次拿到主库与 viewer 组件；渲染内核只经 pdfjs-boot 取 pdfjs。
  const { pdfjs } = await loadPdfjsComponents();
  throwIfReaderLoadCancelled(signal);

  const randomSource = isRandomAccessSource(input) ? input : null;
  let rangeFailure: unknown = null;
  let rangeController: AbortController | null = null;
  let loadingTask: ReturnType<typeof pdfjs.getDocument>;
  // pdfjs 6 默认从 workerSrc 目录拉 wasm/cmap。boot 没有官方资源目录，
  // 请求会挂起。关掉 wasm 与 worker fetch，解码走 JS 回退。
  const pdfOpenOptions = { useWasm: false as const, useWorkerFetch: false as const };
  const browserLocal =
    randomSource !== null && randomSource.access === 'local' && !isTauriRuntime();
  if (randomSource === null || browserLocal) {
    // 浏览器预览的 File 已在内存里。pdfjs 6 的 range 传输要等 transportReady
    // 挂上 listener 之后才能 onDataRange；首块若提前到达会丢掉，getDocument
    // 一直不 resolve。桌面 Tauri 仍走下面的有界随机读，避免整本跨 IPC。
    const data =
      randomSource === null
        ? (input as Uint8Array)
        : await randomSource.readRange(0, randomSource.size, signal);
    throwIfReaderLoadCancelled(signal);
    loadingTask = pdfjs.getDocument({ data, ...pdfOpenOptions });
  } else {
    rangeController = new AbortController();
    const controller = rangeController;
    class SourceRangeTransport extends pdfjs.PDFDataRangeTransport {
      readonly queued: Array<{ begin: number; chunk: Uint8Array }> = [];
      override transportReady(listener?: unknown): void {
        const parent = super.transportReady as ((next?: unknown) => void) | undefined;
        parent?.call(this, listener);
        for (const item of this.queued) {
          this.onDataRange(item.begin, item.chunk);
        }
        this.queued.length = 0;
      }
      override requestDataRange(begin: number, end: number): void {
        void randomSource!
          .readRange(begin, end - begin, controller.signal)
          .then((chunk) => {
            if (controller.signal.aborted) {
              return;
            }
            try {
              this.onDataRange(begin, chunk);
            } catch {
              this.queued.push({ begin, chunk });
            }
          })
          .catch((error: unknown) => {
            if (!controller.signal.aborted) {
              rangeFailure = error;
              controller.abort();
              void loadingTask.destroy();
            }
          });
      }

      override abort(): void {
        controller.abort();
      }
    }
    loadingTask = pdfjs.getDocument({
      range: new SourceRangeTransport(randomSource.size, null),
      rangeChunkSize: 256 * 1024,
      disableStream: true,
      disableAutoFetch: true,
      ...pdfOpenOptions,
    });
  }
  let doc: OpenedPdfSession['doc'];
  const cancelInitialLoad = (): void => {
    rangeController?.abort();
    void loadingTask.destroy();
  };
  try {
    signal?.addEventListener('abort', cancelInitialLoad, { once: true });
    doc = await loadingTask.promise;
    throwIfReaderLoadCancelled(signal);
  } catch (error) {
    await randomSource?.close().catch(() => undefined);
    if (isReaderLoadCancelled(error, signal)) {
      throw new ReaderLoadCancelledError();
    }
    if (rangeFailure !== null) {
      throw rangeFailure;
    }
    if (isPdfPasswordFailure(error)) {
      throw new PdfEncryptedError();
    }
    // 兜底信息面向用户；原始原因必须落日志，否则打开失败无法定位。
    console.error('[lightink/reader] PDF open failed', error);
    throw new ParseError('PDF 文件损坏或无法解析');
  } finally {
    signal?.removeEventListener('abort', cancelInitialLoad);
  }
  try {
    enforcePageCount('pdf', doc.numPages);
  } catch (error) {
    await loadingTask.destroy().catch(() => undefined);
    await randomSource?.close().catch(() => undefined);
    throw error;
  }
  let disposed = false;
  return {
    doc,
    dispose: async () => {
      if (disposed) {
        return;
      }
      disposed = true;
      rangeController?.abort();
      await loadingTask.destroy().catch(() => undefined);
      await randomSource?.close().catch(() => undefined);
    },
  };
}

function hostPaddingY(host: HTMLElement): number {
  const style = typeof getComputedStyle === 'function' ? getComputedStyle(host) : null;
  if (style === null) {
    return 0;
  }
  return (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0);
}

function pageHostContentHeight(host: HTMLElement): number {
  const client = Number.isFinite(host.clientHeight) ? host.clientHeight : 0;
  const painted =
    typeof host.getBoundingClientRect === 'function' ? host.getBoundingClientRect().height : 0;
  const box = client > 0 ? client : painted > 0 ? painted : 0;
  return Math.max(0, box - hostPaddingY(host));
}

export async function renderPdfInto(
  input: Uint8Array | RandomAccessSource,
  container: HTMLElement,
  signal?: AbortSignal,
  options: PdfRenderOptions = {},
): Promise<PdfRenderHandle> {
  throwIfReaderLoadCancelled(signal);
  // 渲染内核与无头文本共用同一条打开链（引导/range/加密/损坏/页数限额）。
  const session = await openPdfSession(input, signal);
  const doc = session.doc;
  const { viewer: viewerModule } = await loadPdfjsComponents();
  const controller = createPdfPageController(doc.numPages);
  const total = controller.totalPages;
  let destroyed = false;
  const isAborted = (): boolean => signal?.aborted === true;

  // —— 官方装配（顺序合同，测试钉死）——
  // 先 append `div.pdfViewer` 再构造 PDFViewer：reader.css 以
  // `.lightink-reader-pages:has(> .pdfViewer)` 给宿主补 position:absolute（官方
  // 构造器在 offsetParent 存在时校验宿主必须 absolute），顺序颠倒即失去样式
  // 前提；官方构造器另要求 container/viewer 均为 DIV。
  container.replaceChildren();
  const viewerDiv = document.createElement('div');
  viewerDiv.className = 'pdfViewer';
  container.appendChild(viewerDiv);

  // 监听与 viewer 内部 observer 的统一作废信号：EventBus.on 支持 { signal }
  //（组件层无 teardown 方法），PDFViewer 的 abortSignal 同源断开其
  // ResizeObserver 与 scroll 监听。destroy / 载入中止时 abort 一次全摘。
  const teardown = new AbortController();
  const listenOptions = { signal: teardown.signal };

  let eventBus: PdfEventBusInstance;
  let pdfViewer: PdfViewerInstance;
  try {
    eventBus = new viewerModule.EventBus();
    const linkService = new viewerModule.PDFLinkService({ eventBus });
    // 运行时支持 abortSignal（构造器据此断开内部 ResizeObserver/scroll 监听，
    // pdf_viewer.mjs:7910-7919），pdf_viewer.d.ts 的 PDFViewerOptions 未声明该
    // 键，这里以交叉类型补上。
    const viewerOptions: ConstructorParameters<PdfViewerModule['PDFViewer']>[0] & {
      readonly abortSignal?: AbortSignal;
    } = {
      container: container as HTMLDivElement,
      viewer: viewerDiv,
      eventBus,
      linkService,
      textLayerMode: TEXT_LAYER_MODE_ENABLE,
      // 选区观感显式决策（两态 pdf-viewer.css 均已支持）：
      // false = 原生选区 + 应用标注 wash（收窄 wash 规则着色），对齐现行阅读器
      // 选色与主题令牌，且免掉 DrawLayer 选区覆盖层的额外合成；true 则是官方
      // DrawLayer 蓝色覆盖层 + 原生选区护栏态透明。取 false 保持观感延续。
      enableSelectionRendering: false,
      abortSignal: teardown.signal,
    };
    pdfViewer = new viewerModule.PDFViewer(viewerOptions);
  } catch (error) {
    teardown.abort();
    await session.dispose();
    viewerDiv.remove();
    throw error;
  }

  let fitWidthScale = 1;
  /** pagesinit 时量得的第 1 页 CSS 宽高（scale=1 口径；官方 page-fit 同式归一）。 */
  let firstPageCssWidth = 0;
  let firstPageCssHeight = 0;
  const prefStorage = options.preferenceStorage ?? null;
  let prefs: PdfPrefs = loadPdfPrefs(prefStorage);
  let effectiveViewMode: PdfViewMode = resolvePdfEffectiveViewMode(
    prefs.viewMode,
    pageHostContentWidth(container) || undefined,
  );
  applyPdfFilter(container, prefs.filter);
  applyPdfFilter(viewerDiv, prefs.filter);
  container.dataset.pdfViewMode = effectiveViewMode;

  const persistPrefs = (patch: Partial<PdfPrefs>): void => {
    prefs = savePdfPrefs(prefStorage, { ...prefs, ...patch });
  };

  const applyViewerModes = (): void => {
    const hostW = pageHostContentWidth(container);
    const nextEffective = resolvePdfEffectiveViewMode(prefs.viewMode, hostW > 0 ? hostW : undefined);
    effectiveViewMode = nextEffective;
    container.dataset.pdfViewMode = nextEffective;
    viewerDiv.classList.toggle('singlePageView', nextEffective === 'single');
    const mutable = pdfViewer as {
      scrollMode?: number;
      spreadMode?: number;
      pagesRotation?: number;
    };
    try {
      if (nextEffective === 'single') {
        if ('spreadMode' in mutable) mutable.spreadMode = PDF_SPREAD_MODE_NONE;
        if ('scrollMode' in mutable) mutable.scrollMode = PDF_SCROLL_MODE_PAGE;
      } else if (nextEffective === 'double') {
        if ('scrollMode' in mutable) mutable.scrollMode = PDF_SCROLL_MODE_VERTICAL;
        if ('spreadMode' in mutable) mutable.spreadMode = PDF_SPREAD_MODE_ODD;
      } else {
        if ('spreadMode' in mutable) mutable.spreadMode = PDF_SPREAD_MODE_NONE;
        if ('scrollMode' in mutable) mutable.scrollMode = PDF_SCROLL_MODE_VERTICAL;
      }
      if ('pagesRotation' in mutable && mutable.pagesRotation !== prefs.rotation) {
        mutable.pagesRotation = prefs.rotation;
      }
    } catch {
      // Lightweight test stubs without scrollMode/spreadMode/pagesRotation setters stay safe.
    }
  };

  // PDF 只在页宿主连续竖滚；不按 html[data-reading-layout] 切到 editor-area。
  // 触屏环境：单指原生双轴滚动；捏合进行中只做 CSS 预览，松手才写
  // currentScale（避免每帧重栅格卡死）。scalechanging 只 syncScale 更新
  // chrome 档位，不得 applyScale 把 viewer 比例改回档位。
  let gestureScaleHold: { viewerScale: number; controllerScaleAtCommit: number } | null = null;
  const dragPan = bindPdfDragPan(container, {
    scale: {
      getCurrentScale: () => pdfViewer.currentScale,
      setCurrentScale: (scale: number): void => {
        if (prefs.fitMode === 'page') {
          persistPrefs({ fitMode: 'custom' });
        }
        gestureScaleHold = {
          viewerScale: scale,
          controllerScaleAtCommit: controller.scale,
        };
        pdfViewer.currentScale = scale;
      },
      getFitWidthScale: () => fitWidthScale,
      steps: PDF_SCALE_STEPS,
    },
  });
  /** 每页拼接文本缓存（原始字形坐标系，与官方文本层 DOM 拼接文本一致；懒填充）。 */
  const pageTexts: string[] = [];
  /** 文本层选区护栏卸载函数（层根键控）：官方渲染缓冲驱逐/模块注册表 prune 掉
   * detached 层后按连接性对称摘除，防已作废卸载闭包滞留到 destroy。 */
  const textLayerUnbinds = new Map<HTMLElement, () => void>();

  /** 修剪已脱离文档的层根条目（unbind 幂等，模块侧已执行过也无副作用）。 */
  const pruneDetachedTextLayerUnbinds = (): void => {
    for (const [layer, unbind] of textLayerUnbinds) {
      if (!layer.isConnected) {
        textLayerUnbinds.delete(layer);
        try {
          unbind();
        } catch {
          // 层根已被官方回收时卸载可能失效，忽略。
        }
      }
    }
  };

  const refreshFitWidth = (): void => {
    fitWidthScale = pdfEffectiveFitWidthScale(
      pageHostContentWidth(container),
      firstPageCssWidth,
      firstPageCssHeight,
      prefs.rotation,
      effectiveViewMode,
    );
  };

  const nearestScaleStep = (userZoom: number): number => {
    let best: (typeof PDF_SCALE_STEPS)[number] = PDF_SCALE_STEPS[DEFAULT_SCALE_IDX]!;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const step of PDF_SCALE_STEPS) {
      const dist = Math.abs(step - userZoom);
      if (dist < bestDist) {
        bestDist = dist;
        best = step;
      }
    }
    return best;
  };

  /** 手势刚写入的 currentScale：chrome 吸档不得再经本函数改回档位。 */
  const shouldHoldGestureScale = (): boolean => {
    if (gestureScaleHold === null) {
      return false;
    }
    const current = pdfViewer.currentScale;
    if (!(Number.isFinite(current) && Math.abs(current - gestureScaleHold.viewerScale) < 1e-9)) {
      gestureScaleHold = null;
      return false;
    }
    if (controller.scale === gestureScaleHold.controllerScaleAtCommit) {
      return true;
    }
    const userZoom =
      fitWidthScale > 0 ? gestureScaleHold.viewerScale / fitWidthScale : gestureScaleHold.viewerScale;
    if (controller.scale === nearestScaleStep(userZoom)) {
      return true;
    }
    gestureScaleHold = null;
    return false;
  };

  /** 档位 → currentScale：官方自管重排、懒渲染与滚动锚点。 */
  const applyScale = (): void => {
    if (shouldHoldGestureScale()) {
      return;
    }
    if (prefs.fitMode === 'page') {
      const pageScale = pdfFitPageScale(
        pageHostContentWidth(container),
        pageHostContentHeight(container),
        firstPageCssWidth,
        firstPageCssHeight,
        prefs.rotation,
        effectiveViewMode,
      );
      pdfViewer.currentScale = pageScale;
      if (fitWidthScale > 0) {
        controller.syncScale(pageScale / fitWidthScale);
      }
      return;
    }
    pdfViewer.currentScale = pdfCssScale(fitWidthScale, controller.scale);
  };

  let fitRetryHandle: number | null = null;
  let fitRetryCount = 0;
  const MAX_FIT_RETRIES = 8;
  const cancelFitRetry = (): void => {
    if (fitRetryHandle !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(fitRetryHandle);
    }
    fitRetryHandle = null;
  };
  const tryApplyFitWidth = (): void => {
    if (destroyed) {
      return;
    }
    const hostWidth = pageHostContentWidth(container);
    if (hostWidth > 0 && firstPageCssWidth > 0) {
      fitRetryCount = 0;
      applyViewerModes();
      refreshFitWidth();
      applyScale();
      dragPan.sync();
      return;
    }
    if (fitRetryCount >= MAX_FIT_RETRIES || typeof requestAnimationFrame !== 'function') {
      return;
    }
    fitRetryCount += 1;
    fitRetryHandle = requestAnimationFrame(() => {
      fitRetryHandle = null;
      tryApplyFitWidth();
    });
  };

  // pagesinit：第 1 页已就位（官方在 firstPagePromise 后建页并写 --scale-factor），
  // 量页宽定适合页宽并落初始比例；文本层/画布渲染由官方渲染队列自管。
  // 宿主仍为 0 宽时不落 PDF 点阵 1:1（手机上比屏宽、必须捏合），下一帧再量。
  const onPagesInit = (): void => {
    if (destroyed) {
      return;
    }
    const first = pdfViewer.getPageView(0) as
      | { width?: unknown; height?: unknown; scale?: unknown }
      | undefined;
    if (
      first !== undefined &&
      typeof first.width === 'number' &&
      typeof first.scale === 'number' &&
      first.scale > 0
    ) {
      firstPageCssWidth = first.width / first.scale;
      if (typeof first.height === 'number' && first.height > 0) {
        firstPageCssHeight = first.height / first.scale;
      }
    }
    applyViewerModes();
    tryApplyFitWidth();
  };

  // 页码回写：viewer 以可见度选中当前页；触底钳制保留现行语义——缩小后多页
  // 同屏时末页顶边永远到不了视口顶，滚到底直接采纳末页（看着最后一页却显示
  // n-1/n）。
  const onPageChanging = (evt: ViewerPageEvent): void => {
    if (destroyed) {
      return;
    }
    const maxScrollTop = container.scrollHeight - container.clientHeight;
    const page =
      maxScrollTop > 0 && container.scrollTop >= maxScrollTop - 2 ? total : evt.pageNumber;
    controller.setPage(page);
  };

  // 官方自发的缩放变化回写 chrome 档位（不写 currentScale）；捏合提交后若
  // 官方再次重锚滚动，用同一锚点再覆盖一次。
  const onScaleChanging = (evt: ViewerScaleEvent): void => {
    if (destroyed) {
      return;
    }
    if (fitWidthScale > 0) {
      controller.syncScale(evt.scale / fitWidthScale);
    }
    dragPan.reapplyPinchAnchor();
    dragPan.sync();
  };

  // 官方 TextLayerBuilder 生命周期：渲染完成后对层根装现有选区护栏（其内部
  // 适配属 T4；此处只保证调用点与层根正确）。失败/取消由官方记录并降级纯
  // canvas，不重复报错。
  const onTextLayerRendered = (evt: ViewerTextLayerEvent): void => {
    if (destroyed || evt.error != null) {
      return;
    }
    // 新层渲染 = 缓冲刚换页的时刻：顺手修剪被官方驱逐层的滞留条目。
    pruneDetachedTextLayerUnbinds();
    const layerDiv = (
      pdfViewer.getPageView(evt.pageNumber - 1) as { textLayer?: { div?: unknown } } | undefined
    )?.textLayer?.div;
    if (layerDiv instanceof HTMLElement) {
      textLayerUnbinds.set(layerDiv, bindTextLayerSelection(layerDiv));
    }
  };

  eventBus.on('pagesinit', onPagesInit, listenOptions);
  eventBus.on('pagechanging', onPageChanging, listenOptions);
  eventBus.on('scalechanging', onScaleChanging, listenOptions);
  eventBus.on('textlayerrendered', onTextLayerRendered, listenOptions);

  pdfViewer.setDocument(doc);

  const releaseTextLayerBindings = (): void => {
    for (const [layer, unbind] of textLayerUnbinds) {
      textLayerUnbinds.delete(layer);
      try {
        unbind();
      } catch {
        // 页视图已被官方回收时层根随之失效。
      }
    }
  };

  /**
   * 官方清空路径：`setDocument(null)` 同步 dispatch `pagesdestroy` →
   * `_cancelRendering` → `_resetView`——abort `#eventAC`（摘除 setDocument 在
   * document 上以 {signal} 注册的 copy 监听）、移除 `#hiddenCopyElement`、
   * 清空 viewer DOM 与全部页视图对象图（`cleanup` 只 reset 非 FINISHED 页，
   * 已渲染页的全分辨率 canvas 只有本路径能释放）。teardown.abort 之后调用
   * 安全：清空路径只触实例字段与 viewer DOM，不依赖未中止的信号。类型上
   * d.ts 的 setDocument 形参未声明 null（运行时官方清空分支支持），以窄化
   * 断言传入。
   */
  const clearViewerDocument = (): void => {
    (pdfViewer.setDocument as (pdfDocument: unknown) => void)(null);
  };

  const onAbort = (): void => {
    cancelFitRetry();
    teardown.abort();
    dragPan.release();
    releaseTextLayerBindings();
    try {
      clearViewerDocument();
    } catch {
      // 官方清空路径只触实例字段与 viewer DOM；极端抛错不阻断其余清理。
    }
    void session.dispose();
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  throwIfReaderLoadCancelled(signal);

  const rerender = async (): Promise<void> => {
    if (destroyed) {
      return;
    }
    tryApplyFitWidth();
    // Same scale after a hidden-tab unseal is a no-op on currentScale;
    // pdf.js then leaves blank canvases. Force visible pages to redraw.
    const update = (pdfViewer as { update?: () => void }).update;
    if (typeof update === 'function') {
      update.call(pdfViewer);
    }
  };

  const scrollToPage = (page: number): void => {
    const target = Math.min(total, Math.max(1, Math.floor(page)));
    controller.setPage(target);
    pdfViewer.scrollPageIntoView({ pageNumber: target });
  };

  /**
   * 懒取某页拼接文本（缓存优先；未渲染过的页经 getPage/getTextContent 补齐）。
   * 坐标系合同（T4 P1）：必须与官方 TextLayer DOM 同为**原始字形串**。默认
   * getTextContent 会让 worker normalizeUnicode（pdf.worker.mjs:722-726）展开
   * ﬁ/ﬂ/ﬀ/ﬆ 及希伯来/阿拉伯呈现形式（文本变长），命中 offset 映射到层 DOM 即
   * 错位/整页缺失。官方 TextLayerBuilder（pdf_viewer.mjs:6068-6071
   * streamTextContent disableNormalization:true）与 PDFFindController
   * #extractText（pdf_viewer.mjs:1160-1163）同口径取原始字形串；连字查询命中
   * 能力（"fi" 命中 "ﬁ"）由 findPdfTextHits 的规范化视图在匹配层保全。
   */
  const ensurePageText = async (index: number): Promise<string> => {
    const cached = pageTexts[index];
    if (cached !== undefined) {
      return cached;
    }
    const page = await doc.getPage(index + 1);
    const content = await page.getTextContent({ disableNormalization: true });
    const text = content.items.map((item) => ('str' in item ? item.str : '')).join('');
    pageTexts[index] = text;
    return text;
  };

  const search = async (
    query: string,
    options?: {
      readonly onProgress?: (matches: PdfSearchMatch[], done: boolean) => void;
    },
  ): Promise<PdfSearchMatch[]> => {
    if (query.trim().length === 0 || destroyed || isAborted()) {
      return [];
    }
    // 逐页懒取文本后复用 findPdfMatches；每几页交出一帧，避免整本扫描锁死输入。
    const texts: string[] = [];
    let matches: PdfSearchMatch[] = [];
    for (let index = 0; index < total && !destroyed && !isAborted(); index += 1) {
      texts.push(await ensurePageText(index));
      const done = index === total - 1;
      if (done || (index + 1) % 2 === 0) {
        matches = findPdfMatches(texts, query);
        options?.onProgress?.(matches, done);
        if (!done) {
          await new Promise<void>((resolve) => {
            setTimeout(resolve, 0);
          });
        }
      }
    }
    return matches;
  };

  const outline = async (): Promise<OutlineItem[]> => {
    if (destroyed || isAborted()) {
      return [];
    }
    return outlineFromPdf(doc);
  };

  const previewCanvases = new Set<HTMLCanvasElement>();
  const previewGeneration = new WeakMap<HTMLCanvasElement, number>();

  const bumpPreviewGeneration = (canvas: HTMLCanvasElement): number => {
    const next = (previewGeneration.get(canvas) ?? 0) + 1;
    previewGeneration.set(canvas, next);
    return next;
  };

  const cancelPreview = (canvas: HTMLCanvasElement): void => {
    bumpPreviewGeneration(canvas);
    cancelPdfThumb(canvas);
  };

  const preview = async (
    page: number,
    canvas: HTMLCanvasElement,
    cssEdge?: number,
    dpr?: number,
  ): Promise<boolean> => {
    const seq = bumpPreviewGeneration(canvas);
    cancelPdfThumb(canvas);
    if (destroyed || isAborted()) {
      return false;
    }
    const target = Math.min(total, Math.max(1, Math.floor(page)));
    if (!Number.isFinite(target) || target < 1) {
      return false;
    }
    previewCanvases.add(canvas);
    try {
      const pdfPage = await doc.getPage(target);
      if (destroyed || isAborted() || previewGeneration.get(canvas) !== seq) {
        return false;
      }
      return await renderPdfThumb(pdfPage, canvas, cssEdge, dpr);
    } catch {
      return false;
    } finally {
      previewCanvases.delete(canvas);
    }
  };

  const getScalePercent = (): number => {
    const current = pdfViewer.currentScale;
    if (Number.isFinite(current) && current > 0 && fitWidthScale > 0) {
      return Math.max(10, Math.round((current / fitWidthScale) * 100));
    }
    return Math.round(controller.scale * 100);
  };

  const setFitMode = (mode: 'width' | 'page'): void => {
    if (destroyed) {
      return;
    }
    gestureScaleHold = null;
    persistPrefs({ fitMode: mode });
    if (mode === 'width') {
      controller.resetScale();
    }
    refreshFitWidth();
    applyScale();
    dragPan.sync();
  };

  const zoomIn = (): boolean => {
    if (destroyed || !controller.zoomIn()) {
      return false;
    }
    gestureScaleHold = null;
    persistPrefs({ fitMode: 'custom' });
    refreshFitWidth();
    applyScale();
    dragPan.sync();
    return true;
  };

  const zoomOut = (): boolean => {
    if (destroyed || !controller.zoomOut()) {
      return false;
    }
    gestureScaleHold = null;
    persistPrefs({ fitMode: 'custom' });
    refreshFitWidth();
    applyScale();
    dragPan.sync();
    return true;
  };

  const resetScale = (): boolean => {
    if (destroyed) {
      return false;
    }
    const changed = controller.resetScale() || prefs.fitMode !== 'width';
    gestureScaleHold = null;
    persistPrefs({ fitMode: 'width' });
    refreshFitWidth();
    applyScale();
    dragPan.sync();
    return changed;
  };

  const setRotation = (rotation: PdfRotation): void => {
    if (destroyed) {
      return;
    }
    const next = normalizePdfRotation(rotation);
    persistPrefs({ rotation: next });
    applyViewerModes();
    refreshFitWidth();
    applyScale();
    dragPan.sync();
  };

  const rotateCw = (): PdfRotation => {
    const next = nextPdfRotation(prefs.rotation);
    setRotation(next);
    return next;
  };

  const setViewMode = (mode: PdfViewMode): void => {
    if (destroyed) {
      return;
    }
    persistPrefs({ viewMode: mode });
    applyViewerModes();
    refreshFitWidth();
    applyScale();
    dragPan.sync();
  };

  const setFilter = (filter: PdfEyeFilter): void => {
    if (destroyed) {
      return;
    }
    persistPrefs({ filter });
    applyPdfFilter(container, prefs.filter);
    applyPdfFilter(viewerDiv, prefs.filter);
  };

  return {
    controller,
    rerender,
    scrollToPage,
    getScalePercent,
    getFitMode: () => prefs.fitMode,
    setFitMode,
    zoomIn,
    zoomOut,
    resetScale,
    getRotation: () => prefs.rotation,
    setRotation,
    rotateCw,
    getViewMode: () => prefs.viewMode,
    getEffectiveViewMode: () => effectiveViewMode,
    setViewMode,
    getFilter: () => prefs.filter,
    setFilter,
    search,
    outline,
    preview,
    cancelPreview,
    destroy: async () => {
      if (destroyed) {
        return;
      }
      destroyed = true;
      for (const canvas of previewCanvases) {
        cancelPreview(canvas);
      }
      previewCanvases.clear();
      cancelFitRetry();
      signal?.removeEventListener('abort', onAbort);
      teardown.abort();
      dragPan.release();
      releaseTextLayerBindings();
      // 先官方清空再 cleanup/destroy（贴官方 setDocument 卸载序）：释放
      // cleanup 覆盖不到的 FINISHED 页 canvas、页视图对象图与 document 级
      // copy 监听，否则随会话内开关书次数无界累积。置于 try 内：清空极端
      // 抛错时 finally 仍保证源关闭/DOM 移除。
      try {
        clearViewerDocument();
        pdfViewer.cleanup();
        await session.dispose();
      } finally {
        viewerDiv.remove();
      }
    },
  };
}

/** PDF 无头文本句柄（ADR-5 / R5）：不依赖渲染宿主，只读不写盘。 */
export interface PdfTextDocument {
  readonly pageCount: number;
  /** 书签大纲（无书签为空）；复用 outlineFromPdf。 */
  outline(): Promise<OutlineItem[]>;
  /** 1-based 页拼接文本（与搜索/文本层同口径，disableNormalization）。 */
  pageText(page: number): Promise<string>;
  /** 幂等释放 pdfjs 文档与字节源。 */
  destroy(): Promise<void>;
}

/**
 * 无头打开 PDF 读取文本：`getDocument` + 逐页 `getTextContent()`，不创建
 * 渲染宿主、不栅格化。打开链（browserLocal 整读 / 有界 range、useWasm 与
 * useWorkerFetch 关闭、页数限额）与 `renderPdfInto` 共用 `openPdfSession`；
 * 加密 PDF 抛 `PdfEncryptedError`，损坏 PDF 抛 `ParseError`。只读，不写盘。
 */
export async function openPdfTextDocument(
  input: Uint8Array | RandomAccessSource,
  signal?: AbortSignal,
): Promise<PdfTextDocument> {
  throwIfReaderLoadCancelled(signal);
  const session = await openPdfSession(input, signal);
  const { doc } = session;
  let destroyed = false;
  const pageTexts = new Map<number, string>();

  const textForPage = async (page: number): Promise<string> => {
    if (!Number.isFinite(page)) {
      throw new ParseError('PDF 页码无效');
    }
    const index = Math.min(doc.numPages, Math.max(1, Math.floor(page)));
    const cached = pageTexts.get(index);
    if (cached !== undefined) {
      return cached;
    }
    const pdfPage = await doc.getPage(index);
    const content = await pdfPage.getTextContent({ disableNormalization: true });
    const text = content.items.map((item) => ('str' in item ? item.str : '')).join('');
    pageTexts.set(index, text);
    return text;
  };

  return {
    pageCount: doc.numPages,
    async outline() {
      if (destroyed || signal?.aborted === true) {
        return [];
      }
      return outlineFromPdf(doc);
    },
    async pageText(page) {
      throwIfReaderLoadCancelled(signal);
      if (destroyed) {
        throw new ParseError('PDF 文本会话已关闭');
      }
      return textForPage(page);
    },
    async destroy() {
      if (destroyed) {
        return;
      }
      destroyed = true;
      pageTexts.clear();
      await session.dispose();
    },
  };
}
