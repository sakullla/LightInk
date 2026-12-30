/**
 * Reader-flow layout (R3).
 *
 * Owns `lightink.reader.flow.layout` (default paginated). Consumes
 * `reading-layout.ts` column/spread math and never reads or writes the
 * editor key `lightink.reading.layout`. PDF/comic hosts must not call
 * these helpers for text-column spreads.
 */

import {
  applyReadingLayout,
  DEFAULT_READING_LAYOUT,
  parseReadingLayout,
  pagedColumnStep,
  pagedSpreadMetrics,
  readingColumnLayout,
  toggleReadingLayout,
  type LayoutStorage,
  type ReadingColumnLayoutOptions,
  type ReadingLayout,
} from '../ui/reading-layout.js';
import {
  DEFAULT_READER_MEASURE_REM,
  DEFAULT_READER_PAGE_MARGIN,
  READER_PAGE_MARGIN_MULTIPLIER,
  type ReaderPageMargin,
  type ReaderTypography,
} from './reader-typography.js';

export const READER_FLOW_LAYOUT_STORAGE_KEY = 'lightink.reader.flow.layout';

export const DEFAULT_READER_FLOW_LAYOUT: ReadingLayout = 'paginated';

/** Thin window inset; line-length gutters live on the page itself. */
export const READER_FLOW_PAGED_PADDING_X_REM = 0.75;

export type ReaderFlowLayout = ReadingLayout;

export type ReaderFlowLayoutStorage = LayoutStorage;

export function parseReaderLayout(raw: string | null | undefined): ReaderFlowLayout {
  return raw === 'scroll' ? 'scroll' : DEFAULT_READER_FLOW_LAYOUT;
}

export const parseReaderFlowLayout = parseReaderLayout;

export function loadReaderLayout(
  storage: ReaderFlowLayoutStorage | null | undefined,
): ReaderFlowLayout {
  if (storage == null) {
    return DEFAULT_READER_FLOW_LAYOUT;
  }
  try {
    return parseReaderLayout(storage.getItem(READER_FLOW_LAYOUT_STORAGE_KEY));
  } catch {
    return DEFAULT_READER_FLOW_LAYOUT;
  }
}

export const loadReaderFlowLayout = loadReaderLayout;

export function saveReaderLayout(
  storage: ReaderFlowLayoutStorage | null | undefined,
  layout: ReaderFlowLayout,
): void {
  if (storage == null) {
    return;
  }
  try {
    storage.setItem(READER_FLOW_LAYOUT_STORAGE_KEY, parseReaderLayout(layout));
  } catch {
    // Privacy mode / quota — ignore.
  }
}

export const saveReaderFlowLayout = saveReaderLayout;

export function applyReaderLayout(
  root: { dataset: DOMStringMap; classList: DOMTokenList },
  layout: ReaderFlowLayout,
): void {
  applyReadingLayout(root, parseReaderLayout(layout));
}

export const applyReaderFlowLayout = applyReaderLayout;

/**
 * Host consumers in reader-view / PDF still read html[data-reading-layout].
 * While the reader workspace is showing, that attribute must follow the
 * reader flow key (default paginated) instead of the editor key (default
 * scroll). Leaving reader mode restores the editor layout and never writes
 * either storage key.
 */
export function applyReaderDocumentLayout(
  documentRoot: { dataset: DOMStringMap; classList: DOMTokenList },
  workspaceMode: string | null | undefined,
  readerLayout: ReaderFlowLayout,
  editorLayout: ReadingLayout = DEFAULT_READING_LAYOUT,
): ReadingLayout {
  documentRoot.dataset.workspaceMode = workspaceMode === 'reader' ? 'reader' : 'editor';
  const next =
    workspaceMode === 'reader'
      ? parseReaderLayout(readerLayout)
      : parseReadingLayout(editorLayout);
  applyReadingLayout(documentRoot, next, { force: true });
  return next;
}

/**
 * Markdown shares `#lightink-editor-area` with reader/comic tabs.
 * A leftover reader `paginated` stamp turns scroll-mode prose into CSS
 * columns (`overflow-y: hidden`). Restore the editor key whenever the
 * visible tab is Markdown — do not wait for a workspace-mode change.
 *
 * Immersive Android/touch Markdown stays in the reader workspace. Call
 * `applyMarkdownDocumentLayout` instead of this helper there: this one
 * stamps `workspaceMode=editor` and would open desktop-shell CSS.
 */
export function restoreEditorDocumentLayout(
  documentRoot: { dataset: DOMStringMap; classList: DOMTokenList },
  editorLayout: ReadingLayout = DEFAULT_READING_LAYOUT,
): ReadingLayout {
  return applyReaderDocumentLayout(
    documentRoot,
    'editor',
    DEFAULT_READER_FLOW_LAYOUT,
    editorLayout,
  );
}

/**
 * Visible Markdown: stamp the editor reading key (default scroll) so a
 * leftover reader `paginated` attribute cannot clip the pane. Keeps the
 * current `html[data-workspace-mode]` — immersive reading stays `reader`.
 * Does not write storage keys.
 */
export function applyMarkdownDocumentLayout(
  documentRoot: { dataset: DOMStringMap; classList: DOMTokenList },
  editorLayout: ReadingLayout = DEFAULT_READING_LAYOUT,
): ReadingLayout {
  const next = parseReadingLayout(editorLayout);
  applyReadingLayout(documentRoot, next, { force: true });
  return next;
}

export function toggleReaderFlowLayout(layout: ReaderFlowLayout): ReaderFlowLayout {
  return toggleReadingLayout(parseReaderLayout(layout));
}

export function readerFlowUsesTextColumns(kind: string): boolean {
  return kind === 'flow';
}

export function readerFlowColumnOptions(
  minRem: number = DEFAULT_READER_MEASURE_REM,
): ReadingColumnLayoutOptions {
  return { minRem, optRem: minRem, maxColumns: 2 };
}

export function readerFlowColumnLayout(
  containerWidth: number,
  fontSizePx: number,
  minRem: number = DEFAULT_READER_MEASURE_REM,
): { columnWidth: number; columns: number; gap: number } {
  return readingColumnLayout(containerWidth, fontSizePx, readerFlowColumnOptions(minRem));
}

export function readerFlowSpreadMetrics(
  containerWidth: number,
  fontSizePx: number,
  minRem: number = DEFAULT_READER_MEASURE_REM,
): { width: number; columnWidth: number; columns: number; gap: number; step: number } {
  return pagedSpreadMetrics(containerWidth, fontSizePx, readerFlowColumnOptions(minRem));
}

export interface ReaderPageSpread {
  width: number;
  columnWidth: number;
  columns: number;
  gap: number;
  step: number;
  pad: number;
  measurePx: number;
}

/**
 * Readium/Thorium page metrics.
 * A second column opens once each side can hold a readable line (~22rem).
 * Compact surfaces always use a single column. Page turns advance by the
 * rendered spread width (plus the gutter for paired pages).
 */
export const READER_SPREAD_MIN_COLUMN_REM = 22;
/** Preserve the previous default line width; stored values are relative presets. */
export const READER_SPREAD_MAX_COLUMN_REM = 42;

export function readerTextMeasurePx(measureRem: number, fontPx: number): number {
  return Math.round((READER_SPREAD_MAX_COLUMN_REM + 2 * (measureRem - DEFAULT_READER_MEASURE_REM)) * fontPx);
}

function readerFacingGapPx(fontPx: number): number {
  return Math.max(42, Math.round(fontPx * 1.5) * 2);
}

export function readerPageSpread(
  containerWidth: number,
  fontSizePx: number,
  measureRem: number,
  compact?: boolean,
  pageMargin: ReaderPageMargin = DEFAULT_READER_PAGE_MARGIN,
): ReaderPageSpread {
  const size = Number.isFinite(fontSizePx) && fontSizePx > 0 ? fontSizePx : 16;
  const measurePx = Math.max(1, Math.round(measureRem * size));
  const minColumnPx = Math.round(READER_SPREAD_MIN_COLUMN_REM * size);
  const maxColumnPx = Math.max(1, readerTextMeasurePx(measureRem, size));
  const pairGap = readerFacingGapPx(size);
  const pageWidth =
    Number.isFinite(containerWidth) && containerWidth > 0 ? Math.max(1, Math.round(containerWidth)) : 1;
  const forceSingle =
    compact === true || (compact !== false && readerSurfaceIsCompact());
  const pad = readerPageInnerPadPx(size, forceSingle, pageMargin);
  if (!forceSingle && pageWidth >= 2 * minColumnPx + pairGap) {
    // 双栏等宽，步进公式依赖该不变量。
    const fillColumn = Math.max(1, Math.floor((pageWidth - pairGap) / 2));
    const columnWidth = Math.min(maxColumnPx, fillColumn);
    const width = columnWidth * 2 + pairGap;
    return {
      width,
      columnWidth,
      columns: 2,
      gap: pairGap,
      pad,
      measurePx,
      // Skip the gap after the right-hand column; stepping by `width` alone
      // leaves a sliver of that column on the next page (a fake third column).
      step: pagedColumnStep(width, pairGap),
    };
  }
  const width = Math.min(pageWidth, maxColumnPx);
  return {
    width,
    columnWidth: width,
    columns: 1,
    gap: 0,
    pad,
    measurePx,
    step: pagedColumnStep(width, 0),
  };
}

export function readerFlowSpreadFromTypography(
  containerWidth: number,
  fontSizePx: number,
  typography: ReaderTypography,
  compact?: boolean,
): ReaderPageSpread {
  return readerPageSpread(
    containerWidth,
    fontSizePx,
    typography.measureRem,
    compact,
    typography.pageMargin ?? DEFAULT_READER_PAGE_MARGIN,
  );
}

/**
 * Outer page inset. Compact stays near one em (Kindle Narrow).
 * Desktop is about 2em with a 36–64px band: enough to keep the text off the
 * window edge, not the old 2.5em/40px floor that stacked on top of a centered
 * short measure. Page margin tiers scale this base while staying bounded.
 */
export function readerPageInnerPadPx(
  fontPx: number,
  compact = false,
  pageMargin: ReaderPageMargin = DEFAULT_READER_PAGE_MARGIN,
): number {
  const size = Number.isFinite(fontPx) && fontPx > 0 ? fontPx : 16;
  const factor = READER_PAGE_MARGIN_MULTIPLIER[pageMargin] ?? 1;
  if (compact) {
    const base = Math.max(14, Math.round(size * 1.05));
    return Math.min(36, Math.max(10, Math.round(base * factor)));
  }
  const base = Math.min(64, Math.max(36, Math.round(size * 2.25)));
  return Math.min(96, Math.max(20, Math.round(base * factor)));
}

export function readerSurfaceIsCompact(root?: ParentNode | null): boolean {
  const fromRoot =
    root instanceof Element
      ? root.closest('html') ?? root.ownerDocument?.documentElement
      : null;
  const documentRoot =
    fromRoot ?? (typeof document !== 'undefined' ? document.documentElement : null);
  if (
    documentRoot instanceof Element &&
    (documentRoot.hasAttribute('data-android') || documentRoot.hasAttribute('data-touch-primary'))
  ) {
    return true;
  }
  return typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth < 600;
}

/**
 * A pane that grew with chapter HTML must not become the page. That makes
 * one mega-page (no columns, bar at 100%, next turn skips the chapter).
 */
export function clampReaderPageExtent(
  measured: { width: number; height: number },
  view: { innerWidth: number; innerHeight: number },
): { width: number; height: number } {
  const viewW = Number.isFinite(view.innerWidth) ? view.innerWidth : 0;
  const viewH = Number.isFinite(view.innerHeight) ? view.innerHeight : 0;
  const width = Math.max(1, Math.round(measured.width));
  const height = Math.max(1, Math.round(measured.height));
  return {
    width: viewW > 80 && width > viewW + 80 ? Math.round(viewW) : width,
    height: viewH > 80 && height > viewH + 80 ? Math.round(viewH) : height,
  };
}
