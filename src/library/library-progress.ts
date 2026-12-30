/**
 * Shelf progress projection (R2).
 *
 * Reads existing `ReadingProgress` plus an item.id → progressId alias.
 * Does not change LibraryItem / OpdsEntry schema. Catalog browse rows
 * without a saved position return null so cards never render a forged 0%.
 * Alias writes belong to the open-book path (`main.ts` / `reader-view`).
 */

import type { LibraryItem, LibraryItemAlias } from './library-client.js';
import {
  loadReadingProgress,
  sanitizeReadingProgressTitle,
  saveReadingProgress,
  type ProgressStorage,
  type ReadingProgress,
} from '../reader/reading-progress.js';

export const LIBRARY_PROGRESS_ALIAS_PREFIX = 'lightink.library.progressAlias.';

export type LibraryProgressStatus = 'not-started' | 'in-progress' | 'finished';
export type LibraryProgressUnit = 'chapter' | 'page';

export interface LibraryProgressNotStarted {
  readonly status: 'not-started';
}

export interface LibraryProgressInProgress {
  readonly status: 'in-progress';
  /** Chapter is 0-based (flow); page is 1-based (pdf/cbz). */
  readonly unit: LibraryProgressUnit;
  readonly index: number;
  readonly ratio: number;
  /** Present only when a real positive percent can be derived. Never 0. */
  readonly percent?: number;
  /**
   * Reading-progress clock from `ReadingProgress.updatedAt`.
   * Missing or non-finite source values are stored as 0.
   */
  readonly updatedAt?: number;
  /** Current heading when the reader saved a usable title. */
  readonly title?: string;
  /** Accumulated reading time in ms; omitted when 0 or unknown. */
  readonly readingMs?: number;
}

/**
 * `ReadingProgress.status === 'finished'` projection. Percent is pinned to
 * 100 so cards and the cover bar never show a stranded 97% on a done book.
 */
export interface LibraryProgressFinished {
  readonly status: 'finished';
  readonly unit: LibraryProgressUnit;
  readonly index: number;
  readonly ratio: number;
  readonly percent?: number;
  readonly updatedAt?: number;
  readonly title?: string;
  readonly readingMs?: number;
}

export type LibraryProgress =
  | LibraryProgressNotStarted
  | LibraryProgressInProgress
  | LibraryProgressFinished;

export type LibraryProgressQuery = Pick<LibraryItem, 'id' | 'localPath' | 'pageCount'>;

export interface ProjectLibraryProgressOptions {
  /**
   * OPDS catalog browse row (not an imported shelf item). Unopened remote
   * entries must not receive a not-started/0% badge.
   */
  readonly catalogEntry?: boolean;
}

export function libraryProgressAliasKey(itemId: string): string {
  return `${LIBRARY_PROGRESS_ALIAS_PREFIX}${itemId}`;
}

export function loadLibraryProgressAlias(
  storage: ProgressStorage | null | undefined,
  itemId: string,
): string | null {
  if (storage == null || itemId === '') {
    return null;
  }
  try {
    const raw = storage.getItem(libraryProgressAliasKey(itemId));
    if (raw === null || raw === undefined || raw === '') {
      return null;
    }
    return raw;
  } catch {
    return null;
  }
}

export function saveLibraryProgressAlias(
  storage: ProgressStorage | null | undefined,
  itemId: string,
  progressId: string,
): void {
  if (storage == null || itemId === '' || progressId === '') {
    return;
  }
  try {
    storage.setItem(libraryProgressAliasKey(itemId), progressId);
  } catch {
    // Quota / privacy mode must not interrupt opening a book.
  }
}

/** Preserve a book's reader identity when a legacy shelf row becomes managed. */
export function migrateLibraryProgressAliases(
  storage: ProgressStorage | null | undefined,
  aliases: readonly LibraryItemAlias[],
  fallbackProgressIds: ReadonlyMap<string, string> = new Map(),
): void {
  for (const alias of aliases) {
    const progressId =
      loadLibraryProgressAlias(storage, alias.aliasId) ?? fallbackProgressIds.get(alias.aliasId);
    if (progressId !== undefined && progressId !== null && progressId !== '') {
      saveLibraryProgressAlias(storage, alias.itemId, progressId);
    }
  }
}

function resolveProgressId(
  storage: ProgressStorage | null | undefined,
  query: LibraryProgressQuery,
): string | null {
  const alias = loadLibraryProgressAlias(storage, query.id);
  if (alias !== null) {
    return alias;
  }
  // Path fallback is only for the local: identity itself. Managed / OPDS
  // rows must wait for an open-book alias, or two books that share a path
  // (common on Android imports) will show the same chapter and percent.
  if (query.localPath != null && query.localPath !== '' && canUseLocalPathFallback(query)) {
    return query.localPath;
  }
  return null;
}

function canUseLocalPathFallback(query: LibraryProgressQuery): boolean {
  const path = query.localPath;
  if (path == null || path === '') {
    return false;
  }
  return query.id === path || query.id === `local:${path}` || query.id.startsWith('local:');
}

function progressPercent(
  progress: ReadingProgress,
  pageCount: number | undefined,
): number | undefined {
  if (progress.kind === 'flow') {
    const total = progress.total;
    if (total === undefined || !Number.isFinite(total) || total <= 0) {
      return undefined;
    }
    const position = Math.max(0, progress.index) + Math.min(1, Math.max(0, progress.ratio));
    const raw = Math.round((position / total) * 100);
    if (raw <= 0) {
      return undefined;
    }
    return Math.min(100, raw);
  }
  const pages =
    pageCount !== undefined && Number.isFinite(pageCount) && pageCount > 0
      ? pageCount
      : progress.total;
  if (pages === undefined || !Number.isFinite(pages) || pages <= 0) {
    return undefined;
  }
  const raw = Math.round((progress.index / pages) * 100);
  if (raw <= 0) {
    return undefined;
  }
  return Math.min(100, raw);
}

/** Cover-bar width 1..100 when a real overall percent is known; 100 when finished. */
export function coverProgressFillPercent(progress: LibraryProgress): number | null {
  if (progress.status === 'finished') {
    return 100;
  }
  if (progress.status !== 'in-progress' || !isFinitePercent(progress.percent)) {
    return null;
  }
  return Math.min(100, Math.max(1, Math.round(progress.percent)));
}

function isFinitePercent(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value > 0;
}

/** Banner clock: missing or non-finite `updatedAt` is 0 and never throws. */
export function libraryProgressUpdatedAt(progress: LibraryProgress): number {
  if (progress.status === 'not-started') {
    return 0;
  }
  return readingProgressUpdatedAt(progress.updatedAt);
}

/** Accumulated reading time in ms; 0 for not-started, missing, or non-finite. */
export function libraryProgressReadingMs(progress: LibraryProgress): number {
  if (progress.status === 'not-started') {
    return 0;
  }
  const raw = progress.readingMs;
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 0;
}

/**
 * Compact accumulated-reading-time label such as "3h12m" / "45m" / "3h".
 * Returns '' when there is nothing worth showing (< 1 minute or invalid).
 */
export function formatLibraryReadingDuration(readingMs: number, locale?: string): string {
  if (!Number.isFinite(readingMs) || readingMs < 60_000) {
    return '';
  }
  const totalMinutes = Math.floor(readingMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (locale?.startsWith('zh')) {
    return [hours && `${hours} 小时`, minutes && `${minutes} 分钟`].filter(Boolean).join(' ');
  }
  if (hours === 0) {
    return `${minutes}m`;
  }
  return minutes === 0 ? `${hours}h` : `${hours}h${locale ? ' ' : ''}${minutes}m`;
}

function readingProgressUpdatedAt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function sanitizeReadingMs(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : undefined;
}

function projectRecord(
  progress: ReadingProgress,
  pageCount: number | undefined,
): LibraryProgressInProgress | LibraryProgressFinished {
  const finished = progress.status === 'finished';
  const percent = finished ? 100 : progressPercent(progress, pageCount);
  const title = sanitizeReadingProgressTitle(progress.title);
  const readingMs = sanitizeReadingMs(progress.readingMs);
  return {
    status: finished ? 'finished' : 'in-progress',
    unit: progress.kind === 'page' ? 'page' : 'chapter',
    index: progress.index,
    ratio: progress.ratio,
    updatedAt: readingProgressUpdatedAt(progress.updatedAt),
    ...(percent === undefined ? {} : { percent }),
    ...(title === undefined ? {} : { title }),
    ...(readingMs === undefined ? {} : { readingMs }),
  };
}

/**
 * Manual shelf-side status change (R4): write `ReadingProgress.status` back
 * through the same alias/path identity the projection reads. Keeps the v2
 * record shape (kind/index/ratio/readingMs preserved), refreshes `updatedAt`,
 * and never forges a record for a book that has none. Returns false when
 * there is no readable record to update.
 */
export function setLibraryProgressStatus(
  storage: ProgressStorage | null | undefined,
  query: LibraryProgressQuery,
  status: 'finished' | 'in-progress',
  now: number = Date.now(),
): boolean {
  const progressId = resolveProgressId(storage, query);
  if (progressId === null) {
    return false;
  }
  const existing = loadReadingProgress(storage, progressId);
  if (existing === null) {
    return false;
  }
  const { status: _previousStatus, ...rest } = existing;
  const updatedAt = Number.isFinite(now) ? now : Date.now();
  const next: ReadingProgress =
    status === 'finished' ? { ...rest, status: 'finished', updatedAt } : { ...rest, updatedAt };
  saveReadingProgress(storage, progressId, next);
  return true;
}

/**
 * Join a shelf item to saved reading progress.
 *
 * Imported items with no hit → `{ status: 'not-started' }` (no percent).
 * Catalog rows with no hit → `null` (do not render progress).
 * Item.id is never used as a progress key, so unopened OPDS ids cannot
 * pick up another book's record.
 */
export function projectLibraryProgress(
  storage: ProgressStorage | null | undefined,
  query: LibraryProgressQuery,
  options?: ProjectLibraryProgressOptions,
): LibraryProgress | null {
  const progressId = resolveProgressId(storage, query);
  const progress =
    progressId === null ? null : loadReadingProgress(storage, progressId);
  if (progress === null) {
    return options?.catalogEntry === true ? null : { status: 'not-started' };
  }
  return projectRecord(progress, query.pageCount);
}

export function bindLibraryProgress(
  storage?: ProgressStorage | null,
): (query: LibraryProgressQuery, options?: ProjectLibraryProgressOptions) => LibraryProgress | null {
  return (query, options) => projectLibraryProgress(storage, query, options);
}
