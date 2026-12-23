/**
 * `pdf-prefs` — PDF 阅读器专属偏好（R6）：适配模式、视图模式、旋转与护眼滤镜。
 *
 * 独立存储键 `lightink.reader.pdf.prefs`，不与流式阅读排版或编辑器主题混用。
 * 护眼滤镜通过 `data-pdf-filter` 仅作用于 `.canvasWrapper`，不触碰 `.textLayer`，
 * 保障文本选区、高亮与搜索完全对齐。
 */

export const PDF_PREFS_STORAGE_KEY = 'lightink.reader.pdf.prefs';

/** 窄窗阈值（px）：低于此宽度时双页对开自动回落单页保证可读性。 */
export const PDF_DOUBLE_PAGE_MIN_WIDTH = 760;

export const PDF_FIT_MODES = ['width', 'page', 'custom'] as const;
export type PdfFitMode = (typeof PDF_FIT_MODES)[number];

export const PDF_VIEW_MODES = ['scroll', 'single', 'double'] as const;
export type PdfViewMode = (typeof PDF_VIEW_MODES)[number];

export const PDF_ROTATIONS = [0, 90, 180, 270] as const;
export type PdfRotation = (typeof PDF_ROTATIONS)[number];

export const PDF_EYE_FILTERS = ['original', 'sepia', 'night'] as const;
export type PdfEyeFilter = (typeof PDF_EYE_FILTERS)[number];

export interface PdfPrefs {
  readonly fitMode: PdfFitMode;
  readonly viewMode: PdfViewMode;
  readonly rotation: PdfRotation;
  readonly filter: PdfEyeFilter;
}

export interface PdfPrefsInput {
  readonly fitMode?: PdfFitMode;
  readonly viewMode?: PdfViewMode;
  readonly rotation?: number;
  readonly filter?: PdfEyeFilter;
}

export interface PdfPrefsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const DEFAULT_PDF_PREFS: PdfPrefs = {
  fitMode: 'width',
  viewMode: 'scroll',
  rotation: 0,
  filter: 'original',
};

export function defaultPdfPrefs(): PdfPrefs {
  return { ...DEFAULT_PDF_PREFS };
}

export function normalizePdfRotation(value: unknown): PdfRotation {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }
  const snapped = ((Math.round(value / 90) * 90) % 360 + 360) % 360;
  if (snapped === 90 || snapped === 180 || snapped === 270) {
    return snapped;
  }
  return 0;
}

export function nextPdfRotation(current: PdfRotation): PdfRotation {
  return normalizePdfRotation(current + 90);
}

export function normalizePdfPrefs(input: PdfPrefsInput | null | undefined): PdfPrefs {
  if (input == null) {
    return defaultPdfPrefs();
  }
  const fitMode: PdfFitMode =
    input.fitMode === 'page' || input.fitMode === 'custom' ? input.fitMode : 'width';
  const viewMode: PdfViewMode =
    input.viewMode === 'single' || input.viewMode === 'double' ? input.viewMode : 'scroll';
  const filter: PdfEyeFilter =
    input.filter === 'sepia' || input.filter === 'night' ? input.filter : 'original';
  return {
    fitMode,
    viewMode,
    rotation: normalizePdfRotation(input.rotation),
    filter,
  };
}

export function parsePdfPrefs(raw: string | null | undefined): PdfPrefs {
  if (raw === null || raw === undefined || raw === '') {
    return defaultPdfPrefs();
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return defaultPdfPrefs();
    }
    const record = parsed as Record<string, unknown>;
    return normalizePdfPrefs({
      fitMode: record.fitMode as PdfFitMode | undefined,
      viewMode: record.viewMode as PdfViewMode | undefined,
      rotation: typeof record.rotation === 'number' ? record.rotation : undefined,
      filter: record.filter as PdfEyeFilter | undefined,
    });
  } catch {
    return defaultPdfPrefs();
  }
}

export function loadPdfPrefs(storage: PdfPrefsStorage | null | undefined): PdfPrefs {
  if (storage == null) {
    return defaultPdfPrefs();
  }
  try {
    return parsePdfPrefs(storage.getItem(PDF_PREFS_STORAGE_KEY));
  } catch {
    return defaultPdfPrefs();
  }
}

export function savePdfPrefs(
  storage: PdfPrefsStorage | null | undefined,
  patch: PdfPrefsInput,
): PdfPrefs {
  const next = normalizePdfPrefs({
    ...loadPdfPrefs(storage),
    ...patch,
  });
  if (storage == null) {
    return next;
  }
  try {
    storage.setItem(PDF_PREFS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Privacy mode / quota — keep in-memory value.
  }
  return next;
}

/** 窄窗自动回落单页：仅当视口宽度已知且 < PDF_DOUBLE_PAGE_MIN_WIDTH 时降级。 */
export function resolvePdfEffectiveViewMode(
  viewMode: PdfViewMode,
  viewportWidth: number | undefined,
): PdfViewMode {
  if (
    viewMode === 'double' &&
    typeof viewportWidth === 'number' &&
    Number.isFinite(viewportWidth) &&
    viewportWidth > 0 &&
    viewportWidth < PDF_DOUBLE_PAGE_MIN_WIDTH
  ) {
    return 'single';
  }
  return viewMode;
}

/** 将护眼滤镜属性写入 PDF 宿主（仅影响 .canvasWrapper，原色时摘除属性）。 */
export function applyPdfFilter(
  target: { dataset: DOMStringMap } | null | undefined,
  filter: PdfEyeFilter,
): void {
  if (target == null) {
    return;
  }
  if (filter === 'sepia' || filter === 'night') {
    target.dataset.pdfFilter = filter;
  } else {
    delete target.dataset.pdfFilter;
  }
}
