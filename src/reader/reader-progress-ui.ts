/**
 * Reader chrome progress helpers: chapter label, page-turn motion.
 * Slide (not curl) is the Apple Books / Kindle default for long-form prose.
 */

import type { MessageKey } from '../i18n/messages.js';
import type { OutlineItem } from '../outline/outline-model.js';
import type { Annotation } from './annotations.js';
import { isTouchPrimaryDocument } from './comic-preferences.js';
import { collapseRepeatedChapterTitle, isUsableEpubChapterTitle } from './chapter-title.js';
import {
  effectiveReaderPageTurnEffect,
  resolveReaderPageTurnEffect,
  type ReaderPageTurnEffect,
  type ReaderPageTurnStyle,
} from './reader-prefs.js';
import {
  sanitizeReadingProgressTitle,
  type ReadingProgress,
} from './reading-progress.js';
import type { ReaderState } from './types.js';

/** Slide 动画时长（桌面 data-page-anim keyframes 同源）。 */
export const READER_PAGE_ANIM_MS = 280;

/** 各生效样式的 token 保留窗口（keyframes 时长 + 清理余量在调用侧叠加）。 */
const READER_PAGE_ANIM_MS_BY_EFFECT: Readonly<Record<ReaderPageTurnEffect, number>> = {
  slide: 280,
  fade: 240,
  curl: 420,
  none: 0,
};

/** Chapter-edge bounce duration (T2): ~200ms spring, touch only. */
export const READER_PAGE_BOUNDARY_BOUNCE_MS = 200;

function usableCollapsedTitle(text: string): string | undefined {
  const title = collapseRepeatedChapterTitle(text);
  return isUsableEpubChapterTitle(title) ? title : undefined;
}

export function resolveReaderChapterTitle(
  state: Pick<ReaderState, 'current' | 'locationKind'>,
  outline: readonly OutlineItem[],
  fallback: (kind: 'chapter' | 'page', n: number) => string,
): string {
  if (state.current <= 0) {
    return '';
  }
  if (state.locationKind === 'chapter') {
    const index = state.current - 1;
    const exact = outline.find((item) => item.chapter === index);
    const exactTitle = exact === undefined ? undefined : usableCollapsedTitle(exact.text);
    if (exactTitle !== undefined) {
      return exactTitle;
    }
    const previous = outline.filter(
      (item) => item.chapter !== undefined && item.chapter <= index,
    );
    for (let offset = previous.length - 1; offset >= 0; offset -= 1) {
      const title = usableCollapsedTitle(previous[offset]!.text);
      if (title !== undefined) {
        return title;
      }
    }
    return fallback('chapter', state.current);
  }
  if (state.locationKind === 'page') {
    const exact = outline.find((item) => item.page === state.current);
    if (exact?.text) {
      return collapseRepeatedChapterTitle(exact.text);
    }
    const previous = outline.filter(
      (item) => item.page !== undefined && item.page <= state.current && item.text !== '',
    );
    const previousTitle = previous[previous.length - 1]?.text;
    return previousTitle === undefined
      ? fallback('page', state.current)
      : collapseRepeatedChapterTitle(previousTitle);
  }
  return '';
}

/** Stamp a usable outline heading onto a persist snapshot; drop junk or empty titles. */
export function stampReadingProgressTitle(
  progress: ReadingProgress,
  outline: readonly OutlineItem[],
): ReadingProgress {
  const title = sanitizeReadingProgressTitle(
    resolveReaderChapterTitle(
      progress.kind === 'flow'
        ? { current: progress.index + 1, locationKind: 'chapter' }
        : { current: Math.max(1, progress.index), locationKind: 'page' },
      outline,
      () => '',
    ),
  );
  if (title === undefined) {
    if (progress.title === undefined) {
      return progress;
    }
    const { title: _dropped, ...rest } = progress;
    return rest;
  }
  if (progress.title === title) {
    return progress;
  }
  return { ...progress, title };
}

export function formatReaderLocation(current: number, total: number): string {
  if (total <= 0 || current <= 0) {
    return '';
  }
  return `${current} / ${total}`;
}

export function formatReaderPercent(progress: number): string {
  const normalized = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
  return `${Math.round(normalized * 100)}%`;
}

export interface ReaderScrubberPreview {
  readonly title: string;
  readonly percent: string;
}

/**
 * Resolve real-time scrubber hover/drag preview copy (ADR-4):
 * maps a 0..1 fraction onto the target flow chapter title (fallback "Chapter N")
 * or PDF page number + enclosing outline heading, paired with formatted percent.
 */
export function resolveScrubberPreview(
  fraction: number,
  state: Pick<ReaderState, 'total' | 'locationKind'>,
  outline: readonly OutlineItem[],
  t: (key: MessageKey, vars?: Readonly<Record<string, string>>) => string,
): ReaderScrubberPreview | null {
  if (!Number.isFinite(state.total) || state.total <= 0 || state.locationKind === null) {
    return null;
  }
  const clamped = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
  const percent = formatReaderPercent(clamped);
  if (state.locationKind === 'chapter') {
    const targetChapter = Math.min(state.total, Math.max(1, Math.floor(clamped * state.total) + 1));
    const title = resolveReaderChapterTitle(
      { current: targetChapter, locationKind: 'chapter' },
      outline,
      (_kind, n) => t('reader.chapter', { n: String(n) }),
    );
    return { title, percent };
  }
  if (state.locationKind === 'page') {
    const targetPage = Math.max(1, Math.min(state.total, Math.round(clamped * state.total) || 1));
    const pageLabel = t('annotation.location.page', { page: String(targetPage) });
    const heading = resolveReaderChapterTitle(
      { current: targetPage, locationKind: 'page' },
      outline,
      () => '',
    );
    const title = heading !== '' && heading !== pageLabel ? `${pageLabel} · ${heading}` : pageLabel;
    return { title, percent };
  }
  return null;
}

/**
 * 底栏"还剩 N 章 / 还剩 N 页"提示（T7 / R24）：EPUB/流式按章节取整，
 * PDF 按页取整，CBZ 与无效输入返回 null。N 取整到 5 的倍数（向上取整）；
 * N<=0 / 不可靠输入同样返回 null。suffix 沿用 status.reader.chapter /
 * status.reader.page 的本地化文案（"章"/"页"/"Chapter"/"Page"），
 * 模板由 caller 的 t 提供 reader.footer.remaining 键。
 */
export interface RemainingText {
  text: string;
  suffix: 'chapter' | 'page';
}

export function remainingText(
  state: Pick<ReaderState, 'current' | 'locationKind'>,
  totalChapters: number,
  totalPages: number,
  t: (key: MessageKey, vars?: Readonly<Record<string, string>>) => string,
): RemainingText | null {
  if (state.locationKind === 'chapter') {
    if (!Number.isFinite(totalChapters) || totalChapters <= 0) return null;
    if (!Number.isFinite(state.current) || state.current <= 0) return null;
    const remaining = totalChapters - state.current;
    if (remaining <= 0) return null;
    const rounded = Math.max(1, Math.ceil(remaining / 5) * 5);
    const suffix = t('status.reader.chapter');
    return {
      text: t('reader.footer.remaining', { n: String(rounded), suffix }),
      suffix: 'chapter',
    };
  }
  if (state.locationKind === 'page') {
    if (!Number.isFinite(totalPages) || totalPages <= 0) return null;
    if (!Number.isFinite(state.current) || state.current <= 0) return null;
    const remaining = totalPages - state.current;
    if (remaining <= 0) return null;
    const rounded = Math.max(1, Math.ceil(remaining / 5) * 5);
    const suffix = t('status.reader.page');
    return {
      text: t('reader.footer.remaining', { n: String(rounded), suffix }),
      suffix: 'page',
    };
  }
  return null;
}

/** Spine index for restore/seek. Never clamp to the mounted iframe window. */
export function clampFlowRestoreIndex(savedIndex: number, spineLength: number): number {
  if (!Number.isSafeInteger(spineLength) || spineLength <= 0) {
    return 0;
  }
  if (!Number.isSafeInteger(savedIndex) || savedIndex < 0) {
    return 0;
  }
  return Math.min(savedIndex, spineLength - 1);
}

/** Book progress: chapter index + in-chapter page ratio, never "this chapter is 100%". */
export function flowBookProgress(
  current: number,
  total: number,
  inChapterRatio: number,
): number {
  if (!Number.isFinite(total) || total <= 0) {
    return 0;
  }
  const index = Math.max(0, Number.isFinite(current) ? current - 1 : 0);
  const ratio = Number.isFinite(inChapterRatio) ? Math.min(1, Math.max(0, inChapterRatio)) : 0;
  return Math.min(1, (index + ratio) / total);
}

const MAX_PROGRESS_TICKS = 8;
const MAX_TICK_SOURCE = 16;

/** 进度轨两类刻度：章节刻度（TOC）与书签刻度（活书签位置，点击可跳）。 */
export interface ReaderProgressTicks {
  readonly chapters: number[];
  readonly bookmarks: number[];
}

function normalizeTickFractions(raw: readonly number[]): number[] {
  return [...new Set(raw.map((value) => Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000))]
    .filter((value) => value > 0.015 && value < 0.985)
    .sort((left, right) => left - right);
}

export interface ReaderBookmarkTickItem {
  readonly fraction: number;
  readonly label: string;
}

function compactBookmarkSnippet(annotation: Annotation): string {
  const raw = (annotation.note ?? annotation.quote ?? '').replace(/\s+/g, ' ').trim();
  if (raw === '') {
    return '';
  }
  return raw.length > 36 ? `${raw.slice(0, 35)}…` : raw;
}

/** 活书签刻度与富提示文案（与 readerBookmarkTickFractions 同序去重）。 */
export function readerBookmarkTickItems(
  annotations: readonly Annotation[],
  total: number,
  outline: readonly OutlineItem[],
  t: (key: MessageKey, vars?: Readonly<Record<string, string>>) => string,
): ReaderBookmarkTickItem[] {
  if (!Number.isSafeInteger(total) || total <= 1) {
    return [];
  }
  const byFraction = new Map<number, string>();
  const prefix = t('reader.chrome.bookmarkTick');
  for (const annotation of annotations) {
    if (annotation.kind !== 'bookmark' || annotation.deletedAt !== undefined) {
      continue;
    }
    const locator = annotation.locator;
    let raw = -1;
    let locationTitle = '';
    if (
      (locator.format === 'flow' || locator.format === 'text') &&
      locator.chapter !== undefined &&
      locator.chapter >= 0
    ) {
      raw = locator.chapter / total;
      locationTitle = resolveReaderChapterTitle(
        { current: locator.chapter + 1, locationKind: 'chapter' },
        outline,
        (_kind, n) => t('reader.chapter', { n: String(n) }),
      );
    } else if (
      (locator.format === 'pdf' || locator.format === 'cbz') &&
      Number.isSafeInteger(locator.page) &&
      locator.page >= 1
    ) {
      raw = (locator.page - 1) / total;
      const pageLabel = t('annotation.location.page', { page: String(locator.page) });
      const heading = resolveReaderChapterTitle(
        { current: locator.page, locationKind: 'page' },
        outline,
        () => '',
      );
      locationTitle =
        heading !== '' && heading !== pageLabel ? `${pageLabel} · ${heading}` : pageLabel;
    }
    if (raw < 0) {
      continue;
    }
    const fraction = Math.round(Math.min(1, Math.max(0, raw)) * 1000) / 1000;
    if (!(fraction > 0.015 && fraction < 0.985) || byFraction.has(fraction)) {
      continue;
    }
    const snippet = compactBookmarkSnippet(annotation);
    const detail = [locationTitle, snippet].filter((part) => part !== '').join(' · ');
    byFraction.set(fraction, detail === '' ? prefix : `${prefix} · ${detail}`);
  }
  return [...byFraction.entries()]
    .sort(([left], [right]) => left - right)
    .map(([fraction, label]) => ({ fraction, label }));
}

/** 活书签（非 tombstone 的 kind='bookmark'）在全书进度轨上的 fraction。 */
export function readerBookmarkTickFractions(
  annotations: readonly Annotation[],
  total: number,
): number[] {
  if (!Number.isSafeInteger(total) || total <= 1) {
    return [];
  }
  const raw: number[] = [];
  for (const annotation of annotations) {
    if (annotation.kind !== 'bookmark' || annotation.deletedAt !== undefined) {
      continue;
    }
    const locator = annotation.locator;
    if (
      (locator.format === 'flow' || locator.format === 'text') &&
      locator.chapter !== undefined &&
      locator.chapter >= 0
    ) {
      raw.push(locator.chapter / total);
    } else if (
      (locator.format === 'pdf' || locator.format === 'cbz') &&
      Number.isSafeInteger(locator.page) &&
      locator.page >= 1
    ) {
      raw.push((locator.page - 1) / total);
    }
  }
  return normalizeTickFractions(raw);
}

/**
 * TOC marks on the book-progress track (Readest / KOReader).
 * Level-1 headings first; fall back to level ≤2. Ends are omitted so ticks
 * never sit on the rounded caps. Large spines stay empty — a tick per
 * chapter on a 100+ book freezes the footer.
 */
export function readerProgressTickFractions(
  outline: readonly OutlineItem[],
  total: number,
  locationKind: 'chapter' | 'page' | null,
  bookmarks: readonly Annotation[] = [],
): ReaderProgressTicks {
  const ticks: { chapters: number[]; bookmarks: number[] } = {
    chapters: [],
    bookmarks: readerBookmarkTickFractions(bookmarks, total),
  };
  if (total <= 1 || total > 48 || outline.length === 0) {
    return ticks;
  }
  const top = outline.filter((item) => item.level === 1);
  const source = top.length >= 2 ? top : outline.filter((item) => item.level <= 2);
  if (source.length > MAX_TICK_SOURCE) {
    return ticks;
  }
  const raw: number[] = [];
  for (const item of source) {
    if (locationKind === 'page' && item.page !== undefined && item.page > 0) {
      raw.push((item.page - 1) / total);
    } else if (item.chapter !== undefined && item.chapter >= 0) {
      raw.push(item.chapter / total);
    }
  }
  const unique = normalizeTickFractions(raw);
  if (unique.length > MAX_PROGRESS_TICKS) {
    return ticks;
  }
  return { chapters: unique, bookmarks: ticks.bookmarks };
}

/**
 * 统一样式翻页动画唯一播放收口（R1/ADR-1）：按生效样式在阅读器根上设
 * `data-page-anim="<style>-<next|prev>"` token，reader.css 按 token 分派
 * slide/fade/curl keyframes（文字章容器与 PDF 页宿主共用）。
 *
 * - 生效样式由 `resolveReaderPageTurnEffect`（偏好 + prefers-reduced-motion）
 *   唯一决定：`auto` 未显式选择时 reduce → none（不播）；显式选择后按
 *   用户选择执行（含 reduce 下的显式动画）。触屏与滚动布局不再整体跳过
 *   ——触屏分栏的 slide 由 scroller 缓动承担（CSS 仅抑制该组合防双动画），
 *   fade/curl 与滚动布局整屏跳转都由本 token 播。
 * - 翻页本身保持同步瞬跳，动画纯装饰（不阻塞、不丢页）。刚换章的帧还在
 *   重分栏（data-paged-restore）时跳过：播在未完成的 layout 上会错位。
 */
export function playReaderPageTurn(
  root: HTMLElement,
  direction: 1 | -1,
  options?: {
    matchMedia?: (query: string) => { matches: boolean };
    schedule?: (fn: () => void, ms: number) => number;
    /** 测试/注入覆盖；缺省读偏好内存缓存（applyReaderPrefs 刷新）。 */
    pageTurnStyle?: ReaderPageTurnStyle;
  },
): void {
  const media =
    options?.matchMedia ??
    (typeof matchMedia === 'function' ? matchMedia.bind(globalThis) : undefined);
  const effect = options?.pageTurnStyle
    ? resolveReaderPageTurnEffect(
        options.pageTurnStyle,
        media?.('(prefers-reduced-motion: reduce)').matches === true,
      )
    : effectiveReaderPageTurnEffect(media);
  if (effect === 'none') {
    return;
  }
  // 刚换章的帧还在重分栏（data-paged-restore），动画会叠在未完成的
  // layout 上；章界本身也没有可插值的 scrollLeft。
  if (
    root.querySelector(
      '.lightink-reader-chapter.is-active .lightink-reader-chapter-frame[data-paged-restore]',
    ) !== null
  ) {
    return;
  }
  const token = `${effect}-${direction > 0 ? 'next' : 'prev'}`;
  root.removeAttribute('data-page-anim');
  void root.offsetWidth;
  root.setAttribute('data-page-anim', token);
  const schedule =
    options?.schedule ??
    ((fn, ms) => (typeof setTimeout === 'function' ? (setTimeout(fn, ms) as unknown as number) : 0));
  const seq = (readerPageTurnSeq.get(root) ?? 0) + 1;
  readerPageTurnSeq.set(root, seq);
  schedule(() => {
    // 连击同方向：旧 timer 提前触发时新动画尚在播，不得摘除 token。
    // 按 root 计数：另一个阅读器实例翻页不得让本实例的 timer 提前返回，
    // 否则它的 token 会永久滞留，宿主再显示时会重播一次没人触发的动画。
    if (readerPageTurnSeq.get(root) !== seq) {
      return;
    }
    if (root.getAttribute('data-page-anim') === token) {
      root.removeAttribute('data-page-anim');
    }
  }, READER_PAGE_ANIM_MS_BY_EFFECT[effect] + 40);
}

/**
 * 连击同方向时旧 timer 的清理回调序号：只有最新一次调用才允许移除属性。
 * 按 root 记，让多标签下同时存活的阅读器实例互不干扰。
 */
const readerPageTurnSeq = new WeakMap<HTMLElement, number>();

/** 连击同方向时旧 timer 的清理回调序号（回弹）：模块级，触屏路径只有单实例。 */
let readerBoundaryBounceSeq = 0;

/**
 * Chapter-edge bounce for touch paging (T2): `advanceFlowPage` hit the
 * first/last chapter boundary and returned false, so the active chapter
 * springs ±10px and settles back instead of giving no feedback. Desktop
 * keeps today's silent no-op; reduced motion skips the spring (same
 * matchMedia short-circuit as playReaderPageTurn). Comics never reach this
 * path (their session advance is clamped inside the page host and always
 * returns true).
 */
export function playReaderPageBoundaryBounce(
  root: HTMLElement,
  direction: 1 | -1,
  options?: {
    touchPrimary?: boolean;
    matchMedia?: (query: string) => { matches: boolean };
    schedule?: (fn: () => void, ms: number) => number;
  },
): void {
  const touchPrimary = options?.touchPrimary ?? isTouchPrimaryDocument(root.ownerDocument);
  if (!touchPrimary) {
    return;
  }
  const media =
    options?.matchMedia ??
    (typeof matchMedia === 'function' ? matchMedia.bind(globalThis) : undefined);
  if (media?.('(prefers-reduced-motion: reduce)').matches === true) {
    return;
  }
  const token = direction > 0 ? 'next' : 'prev';
  root.removeAttribute('data-page-boundary');
  void root.offsetWidth;
  root.setAttribute('data-page-boundary', token);
  const schedule =
    options?.schedule ??
    ((fn, ms) => (typeof setTimeout === 'function' ? (setTimeout(fn, ms) as unknown as number) : 0));
  const seq = (readerBoundaryBounceSeq += 1);
  schedule(() => {
    // 连击同方向：旧 timer 提前触发时新回弹尚在播，不得移除属性。
    if (seq !== readerBoundaryBounceSeq) {
      return;
    }
    if (root.getAttribute('data-page-boundary') === token) {
      root.removeAttribute('data-page-boundary');
    }
  }, READER_PAGE_BOUNDARY_BOUNCE_MS + 40);
}
