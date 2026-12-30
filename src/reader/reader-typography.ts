/**
 * Reader-flow typography (R4).
 *
 * Owns `lightink.reader.typography`: font, size step, line height, and
 * measure. Size steps reuse `font-scale.ts` values but never write
 * `lightink.fontScale`. Column `minRem` is this stored measure so a
 * row-length change reopens or closes the second column.
 */

import { FONT_SCALE_STEPS, snapFontScale } from '../ui/font-scale.js';
import {
  DEFAULT_READING_MEASURE_REM,
  type ReadingColumnLayoutOptions,
} from '../ui/reading-layout.js';

export const READER_TYPOGRAPHY_STORAGE_KEY = 'lightink.reader.typography';
/** Matches --lightink-reader-body-size on both desktop and touch screens. */
export const READER_BASE_SIZE_PX = 16;
export const DEFAULT_READER_FONT_SCALE = 1.125;

/** Existing flow body stack (`reader.css` / theme tokens). */
export const READER_FONT_FAMILY_PRESETS = {
  body: 'var(--lightink-font-body)',
  sans: 'var(--lightink-font-ui)',
  serif:
    '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, "Source Han Serif SC", "Noto Serif CJK SC", "Noto Serif SC", "Songti SC", STSong, SimSun, serif',
  mono: 'var(--lightink-font-mono)',
} as const;

export type ReaderFontFamilyPreset = keyof typeof READER_FONT_FAMILY_PRESETS;

export const DEFAULT_READER_FONT_FAMILY = READER_FONT_FAMILY_PRESETS.body;

/**
 * 排版面板字号快捷档（ui-redesign-2026-10 §3.5）：以 16px 基准的
 * 15 / 16 / 17px 精确档。共享 FONT_SCALE_STEPS 没有这两个分数档，阅读排版
 * 的归一化在共享档之外放行它们（仅阅读键；编辑器 fontScale 不受影响）。
 */
export const READER_QUICK_SIZE_STEPS = [0.9375, 1, 1.0625] as const;

const READER_EXTRA_SIZE_STEPS = [0.9375, 1.0625, 1.1875] as const;
// Older settings used 0.925 for 15px. Keep accepting the value when loading
// and give it the same stop as 0.9375 in both the slider and the stepper.
const READER_SIZE_STEPS = [...FONT_SCALE_STEPS.filter((step) => step !== 0.925), ...READER_EXTRA_SIZE_STEPS]
  .sort((a, b) => a - b);

export function readerFontSizeLabel(step: number): string {
  return `${Math.round(step * READER_BASE_SIZE_PX)}px`;
}

/** Quick-tier px label at the 16px reader baseline (15 / 16 / 17px). */
export function readerQuickSizeLabelPx(step: number): string | null {
  const index = (READER_QUICK_SIZE_STEPS as readonly number[]).indexOf(step);
  return index >= 0 ? readerFontSizeLabel(READER_QUICK_SIZE_STEPS[index]!) : null;
}

/**
 * 阅读字号归一化：先吸附共享 FONT_SCALE_STEPS，再与 15/17px 快捷档比距——
 * 距离更近的快捷档原样保留，其余值仍落共享档（1.1 → 1.125 既有口径不变）。
 */
export function snapReaderFontScale(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_READER_FONT_SCALE;
  }
  let best: number = snapFontScale(value);
  let bestDist = Math.abs(best - value);
  for (const step of READER_EXTRA_SIZE_STEPS) {
    const dist = Math.abs(step - value);
    if (dist < bestDist) {
      bestDist = dist;
      best = step;
    }
  }
  return best;
}

export const MIN_READER_LINE_HEIGHT = 1.5;
export const MAX_READER_LINE_HEIGHT = 2.2;
export const DEFAULT_READER_LINE_HEIGHT = 1.8;

export const MIN_READER_MEASURE_REM = 16;
export const MAX_READER_MEASURE_REM = 32;
export const DEFAULT_READER_MEASURE_REM = DEFAULT_READING_MEASURE_REM;

export const READER_PARAGRAPH_SPACINGS = ['compact', 'normal', 'relaxed', 'loose'] as const;
export type ReaderParagraphSpacing = (typeof READER_PARAGRAPH_SPACINGS)[number];
export const DEFAULT_READER_PARAGRAPH_SPACING: ReaderParagraphSpacing = 'normal';

export const READER_PARAGRAPH_SPACING_EM: Readonly<Record<ReaderParagraphSpacing, string>> = {
  compact: '0.35em',
  normal: '0.65em',
  relaxed: '1em',
  loose: '1.4em',
};

export const READER_TEXT_ALIGNS = ['left', 'justify'] as const;
export type ReaderTextAlign = (typeof READER_TEXT_ALIGNS)[number];
export const DEFAULT_READER_TEXT_ALIGN: ReaderTextAlign = 'left';

export const READER_PAGE_MARGINS = ['narrow', 'normal', 'wide'] as const;
export type ReaderPageMargin = (typeof READER_PAGE_MARGINS)[number];
export const DEFAULT_READER_PAGE_MARGIN: ReaderPageMargin = 'normal';

export const READER_PAGE_MARGIN_MULTIPLIER: Readonly<Record<ReaderPageMargin, number>> = {
  narrow: 0.65,
  normal: 1,
  wide: 1.45,
};

export const READER_TYPOGRAPHY_VARS = {
  fontFamily: '--lightink-reader-font-family',
  fontScale: '--lightink-reader-font-scale',
  lineHeight: '--lightink-reader-line-height',
  measureRem: '--lightink-reader-measure-rem',
  measure: '--lightink-reader-measure',
  paragraphSpacing: '--lightink-reader-paragraph-spacing',
  paragraphSpacingPreset: '--lightink-reader-paragraph-spacing-preset',
  textIndent: '--lightink-reader-text-indent',
  textAlign: '--lightink-reader-text-align',
  pageMargin: '--lightink-reader-page-margin',
} as const;

export interface ReaderTypography {
  readonly fontFamily: string;
  /**
   * 缩放系数：共享 FONT_SCALE_STEPS 档，或 15/17px 快捷档（0.9375 / 1.0625，
   * 见 READER_QUICK_SIZE_STEPS）；`snapReaderFontScale` 是唯一归一化入口。
   */
  readonly fontScaleStep: number;
  readonly lineHeight: number;
  readonly measureRem: number;
  /** 段落间距档位（R5）。 */
  readonly paragraphSpacing: ReaderParagraphSpacing;
  /** 中文首行缩进 2em 开关（R5）。 */
  readonly textIndent: boolean;
  /** 正文对齐方式：左对齐 / 两端对齐（R5）。 */
  readonly textAlign: ReaderTextAlign;
  /** 页边距档位（R5）。 */
  readonly pageMargin: ReaderPageMargin;
  /** 阅读态下完全隐藏底部状态栏（编辑器状态栏不受影响）。 */
  readonly hideStatusBar: boolean;
}

export const DEFAULT_READER_TYPOGRAPHY: ReaderTypography = {
  fontFamily: DEFAULT_READER_FONT_FAMILY,
  fontScaleStep: DEFAULT_READER_FONT_SCALE,
  lineHeight: DEFAULT_READER_LINE_HEIGHT,
  measureRem: DEFAULT_READER_MEASURE_REM,
  paragraphSpacing: DEFAULT_READER_PARAGRAPH_SPACING,
  textIndent: false,
  textAlign: DEFAULT_READER_TEXT_ALIGN,
  pageMargin: DEFAULT_READER_PAGE_MARGIN,
  hideStatusBar: false,
};

export interface ReaderTypographyStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ReaderTypographyRoot {
  style: {
    setProperty(name: string, value: string, priority?: string): void;
    removeProperty(name: string): string | void;
  };
}

export function defaultReaderTypography(): ReaderTypography {
  return { ...DEFAULT_READER_TYPOGRAPHY };
}

export function snapReaderLineHeight(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_READER_LINE_HEIGHT;
  }
  const clamped = Math.min(MAX_READER_LINE_HEIGHT, Math.max(MIN_READER_LINE_HEIGHT, value));
  return Math.round(clamped * 20) / 20;
}

export function snapReaderMeasureRem(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_READER_MEASURE_REM;
  }
  return Math.min(MAX_READER_MEASURE_REM, Math.max(MIN_READER_MEASURE_REM, Math.round(value)));
}

export function resolveReaderFontFamily(fontFamily: string): string {
  if (fontFamily in READER_FONT_FAMILY_PRESETS) {
    return READER_FONT_FAMILY_PRESETS[fontFamily as ReaderFontFamilyPreset];
  }
  if (isSafeFontFamily(fontFamily)) {
    return fontFamily;
  }
  return READER_FONT_FAMILY_PRESETS.body;
}

/** Unsnapped draft accepted from storage, CSS, or tests before `snapFontScale`. */
export interface ReaderTypographyInput {
  readonly fontFamily?: string;
  readonly fontScaleStep?: number;
  readonly lineHeight?: number;
  readonly measureRem?: number;
  readonly paragraphSpacing?: ReaderParagraphSpacing;
  readonly textIndent?: boolean;
  readonly textAlign?: ReaderTextAlign;
  readonly pageMargin?: ReaderPageMargin;
  readonly hideStatusBar?: boolean;
}

export function normalizeParagraphSpacing(value: unknown): ReaderParagraphSpacing {
  return value === 'compact' || value === 'normal' || value === 'relaxed' || value === 'loose'
    ? value
    : DEFAULT_READER_PARAGRAPH_SPACING;
}

export function normalizeTextAlign(value: unknown): ReaderTextAlign {
  return value === 'justify' ? 'justify' : DEFAULT_READER_TEXT_ALIGN;
}

export function normalizePageMargin(value: unknown): ReaderPageMargin {
  return value === 'narrow' || value === 'normal' || value === 'wide'
    ? value
    : DEFAULT_READER_PAGE_MARGIN;
}

export function normalizeReaderTypography(
  value: ReaderTypographyInput | null | undefined,
): ReaderTypography {
  const fallback = defaultReaderTypography();
  if (value == null) {
    return fallback;
  }
  return {
    fontFamily: normalizeFontFamily(value.fontFamily, fallback.fontFamily),
    fontScaleStep: snapReaderFontScale(
      typeof value.fontScaleStep === 'number' ? value.fontScaleStep : fallback.fontScaleStep,
    ),
    lineHeight: snapReaderLineHeight(
      typeof value.lineHeight === 'number' ? value.lineHeight : fallback.lineHeight,
    ),
    measureRem: snapReaderMeasureRem(
      typeof value.measureRem === 'number' ? value.measureRem : fallback.measureRem,
    ),
    paragraphSpacing: normalizeParagraphSpacing(value.paragraphSpacing),
    textIndent:
      typeof value.textIndent === 'boolean' ? value.textIndent : fallback.textIndent,
    textAlign: normalizeTextAlign(value.textAlign),
    pageMargin: normalizePageMargin(value.pageMargin),
    hideStatusBar:
      typeof value.hideStatusBar === 'boolean' ? value.hideStatusBar : fallback.hideStatusBar,
  };
}

export function parseReaderTypography(raw: string | null | undefined): ReaderTypography {
  if (raw === null || raw === undefined || raw === '') {
    return defaultReaderTypography();
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) {
      return defaultReaderTypography();
    }
    return normalizeReaderTypography({
      fontFamily: typeof parsed.fontFamily === 'string' ? parsed.fontFamily : undefined,
      fontScaleStep: typeof parsed.fontScaleStep === 'number' ? parsed.fontScaleStep : undefined,
      lineHeight: typeof parsed.lineHeight === 'number' ? parsed.lineHeight : undefined,
      measureRem: typeof parsed.measureRem === 'number' ? parsed.measureRem : undefined,
      paragraphSpacing:
        typeof parsed.paragraphSpacing === 'string'
          ? (parsed.paragraphSpacing as ReaderParagraphSpacing)
          : undefined,
      textIndent: typeof parsed.textIndent === 'boolean' ? parsed.textIndent : undefined,
      textAlign:
        typeof parsed.textAlign === 'string' ? (parsed.textAlign as ReaderTextAlign) : undefined,
      pageMargin:
        typeof parsed.pageMargin === 'string' ? (parsed.pageMargin as ReaderPageMargin) : undefined,
      hideStatusBar: typeof parsed.hideStatusBar === 'boolean' ? parsed.hideStatusBar : undefined,
    });
  } catch {
    return defaultReaderTypography();
  }
}

export function loadReaderTypography(
  storage: ReaderTypographyStorage | null | undefined,
): ReaderTypography {
  if (storage == null) {
    return defaultReaderTypography();
  }
  try {
    return parseReaderTypography(storage.getItem(READER_TYPOGRAPHY_STORAGE_KEY));
  } catch {
    return defaultReaderTypography();
  }
}

export function saveReaderTypography(
  storage: ReaderTypographyStorage | null | undefined,
  typography: ReaderTypographyInput,
): ReaderTypography {
  const next = normalizeReaderTypography({
    ...loadReaderTypography(storage),
    ...typography,
  });
  if (storage == null) {
    return next;
  }
  try {
    storage.setItem(READER_TYPOGRAPHY_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Privacy mode / quota — keep the session value.
  }
  return next;
}

export function applyReaderTypography(
  root: ReaderTypographyRoot,
  typography: ReaderTypography,
): ReaderTypography {
  const next = normalizeReaderTypography(typography);
  const fontFamily = resolveReaderFontFamily(next.fontFamily);
  root.style.setProperty(READER_TYPOGRAPHY_VARS.fontFamily, fontFamily);
  root.style.setProperty(READER_TYPOGRAPHY_VARS.fontScale, String(next.fontScaleStep));
  root.style.setProperty(READER_TYPOGRAPHY_VARS.lineHeight, String(next.lineHeight));
  root.style.setProperty(READER_TYPOGRAPHY_VARS.measureRem, String(next.measureRem));
  root.style.setProperty(READER_TYPOGRAPHY_VARS.measure, `${next.measureRem}rem`);
  root.style.setProperty(
    READER_TYPOGRAPHY_VARS.paragraphSpacing,
    READER_PARAGRAPH_SPACING_EM[next.paragraphSpacing],
  );
  root.style.setProperty(READER_TYPOGRAPHY_VARS.paragraphSpacingPreset, next.paragraphSpacing);
  root.style.setProperty(READER_TYPOGRAPHY_VARS.textIndent, next.textIndent ? '2em' : '0');
  root.style.setProperty(READER_TYPOGRAPHY_VARS.textAlign, next.textAlign);
  root.style.setProperty(READER_TYPOGRAPHY_VARS.pageMargin, next.pageMargin);
  if ('dataset' in root && root.dataset != null) {
    (root as { dataset: DOMStringMap }).dataset.readerPageMargin = next.pageMargin;
  }
  return next;
}

export function readerTypographyColumnMinRem(typography: ReaderTypography): number {
  return normalizeReaderTypography(typography).measureRem;
}

export function readerTypographyColumnOptions(
  typography: ReaderTypography,
): ReadingColumnLayoutOptions {
  const minRem = readerTypographyColumnMinRem(typography);
  return { minRem, optRem: minRem, maxColumns: 2 };
}

export function readerTypographyFontSizePx(
  typography: ReaderTypography,
  basePx = READER_BASE_SIZE_PX,
): number {
  const base = Number.isFinite(basePx) && basePx > 0 ? basePx : READER_BASE_SIZE_PX;
  return Math.round(base * normalizeReaderTypography(typography).fontScaleStep);
}

export function readerFontScaleSteps(): readonly number[] {
  return READER_SIZE_STEPS;
}

/** Next discrete reader size step; does not read or write `lightink.fontScale`. */
export function stepReaderFontScale(current: number, direction: 1 | -1): number {
  const snapped = snapReaderFontScale(current);
  const idx = READER_SIZE_STEPS.findIndex((step) => readerFontSizeLabel(step) === readerFontSizeLabel(snapped));
  const next = Math.min(READER_SIZE_STEPS.length - 1, Math.max(0, idx + direction));
  return READER_SIZE_STEPS[next]!;
}

export function nextReaderFontScaleStep(
  current: number,
  action: 'in' | 'out' | 'reset',
): number {
  if (action === 'reset') {
    return DEFAULT_READER_FONT_SCALE;
  }
  return stepReaderFontScale(current, action === 'in' ? 1 : -1);
}

function normalizeFontFamily(raw: string | undefined, fallback: string): string {
  if (raw === undefined || raw === '') {
    return fallback;
  }
  if (raw in READER_FONT_FAMILY_PRESETS || isSafeFontFamily(raw)) {
    return raw;
  }
  return fallback;
}

function isSafeFontFamily(value: string): boolean {
  return value.trim() !== '' && !/[;{}]/.test(value) && !/\n|\r/.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
