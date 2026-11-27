/**
 * Local shelf view state (sorting, direction, grid/list mode), pure item
 * comparison, and local metadata input normalization (R1, R3).
 *
 * All preferences persist to device-local storage only and are intentionally
 * excluded from the WebDAV sync allowlist.
 */

import type { LibraryItem } from './library-client.js';
import type { LibraryProgress } from './library-progress.js';

export type ShelfSortKey = 'recent' | 'title' | 'author' | 'updated' | 'progress';
export type ShelfSortDirection = 'asc' | 'desc';
export type ShelfViewMode = 'grid' | 'list';

export const SHELF_SORT_KEYS: readonly ShelfSortKey[] = [
  'recent',
  'title',
  'author',
  'updated',
  'progress',
];

export const SHELF_SORT_KEY_STORAGE = 'lightink.library.sortKey';
export const SHELF_SORT_DIR_STORAGE = 'lightink.library.sortDir';
export const SHELF_VIEW_MODE_STORAGE = 'lightink.library.viewMode';

export interface ShelfViewState {
  readonly sortKey: ShelfSortKey;
  readonly sortDir: ShelfSortDirection;
  readonly viewMode: ShelfViewMode;
}

export const DEFAULT_SHELF_VIEW_STATE: ShelfViewState = {
  sortKey: 'recent',
  sortDir: 'desc',
  viewMode: 'grid',
};

export interface ShelfStateStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function isShelfSortKey(value: unknown): value is ShelfSortKey {
  return typeof value === 'string' && (SHELF_SORT_KEYS as readonly string[]).includes(value);
}

export function isShelfSortDirection(value: unknown): value is ShelfSortDirection {
  return value === 'asc' || value === 'desc';
}

export function isShelfViewMode(value: unknown): value is ShelfViewMode {
  return value === 'grid' || value === 'list';
}

export function defaultSortDirectionFor(key: ShelfSortKey): ShelfSortDirection {
  return key === 'title' || key === 'author' ? 'asc' : 'desc';
}

function defaultLocalStorage(): ShelfStateStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function resolveStorage(storage?: ShelfStateStorage | null): ShelfStateStorage | null {
  if (storage !== undefined) return storage;
  return defaultLocalStorage();
}

export function loadShelfSortKey(storage?: ShelfStateStorage | null): ShelfSortKey {
  try {
    const raw = resolveStorage(storage)?.getItem(SHELF_SORT_KEY_STORAGE);
    return isShelfSortKey(raw) ? raw : DEFAULT_SHELF_VIEW_STATE.sortKey;
  } catch {
    return DEFAULT_SHELF_VIEW_STATE.sortKey;
  }
}

export function saveShelfSortKey(
  storage: ShelfStateStorage | null | undefined,
  key: ShelfSortKey,
): ShelfSortKey {
  try {
    resolveStorage(storage)?.setItem(SHELF_SORT_KEY_STORAGE, key);
  } catch {
    // Ignore quota / private mode failures.
  }
  return key;
}

export function loadShelfSortDirection(storage?: ShelfStateStorage | null): ShelfSortDirection {
  try {
    const raw = resolveStorage(storage)?.getItem(SHELF_SORT_DIR_STORAGE);
    return isShelfSortDirection(raw) ? raw : DEFAULT_SHELF_VIEW_STATE.sortDir;
  } catch {
    return DEFAULT_SHELF_VIEW_STATE.sortDir;
  }
}

export function saveShelfSortDirection(
  storage: ShelfStateStorage | null | undefined,
  dir: ShelfSortDirection,
): ShelfSortDirection {
  try {
    resolveStorage(storage)?.setItem(SHELF_SORT_DIR_STORAGE, dir);
  } catch {
    // Ignore quota / private mode failures.
  }
  return dir;
}

export function loadShelfViewMode(storage?: ShelfStateStorage | null): ShelfViewMode {
  try {
    const raw = resolveStorage(storage)?.getItem(SHELF_VIEW_MODE_STORAGE);
    return isShelfViewMode(raw) ? raw : DEFAULT_SHELF_VIEW_STATE.viewMode;
  } catch {
    return DEFAULT_SHELF_VIEW_STATE.viewMode;
  }
}

export function saveShelfViewMode(
  storage: ShelfStateStorage | null | undefined,
  mode: ShelfViewMode,
): ShelfViewMode {
  try {
    resolveStorage(storage)?.setItem(SHELF_VIEW_MODE_STORAGE, mode);
  } catch {
    // Ignore quota / private mode failures.
  }
  return mode;
}

export function loadShelfViewState(storage?: ShelfStateStorage | null): ShelfViewState {
  return {
    sortKey: loadShelfSortKey(storage),
    sortDir: loadShelfSortDirection(storage),
    viewMode: loadShelfViewMode(storage),
  };
}

export interface ShelfSortableEntry {
  readonly item: LibraryItem;
  readonly recency: number;
  readonly progress: LibraryProgress | null;
}

export function progressSortValue(progress: LibraryProgress | null): number | null {
  if (progress === null || progress.status === 'not-started') {
    return null;
  }
  if (progress.status === 'finished') {
    return 100;
  }
  if (
    typeof progress.percent === 'number' &&
    Number.isFinite(progress.percent) &&
    progress.percent > 0
  ) {
    return Math.min(100, Math.max(0, progress.percent));
  }
  if (typeof progress.ratio === 'number' && Number.isFinite(progress.ratio) && progress.ratio > 0) {
    return Math.min(99, Math.max(0.01, progress.ratio * 100));
  }
  return 0.01;
}

function cleanTitle(item: LibraryItem): string {
  return typeof item.title === 'string' ? item.title.trim() : '';
}

function cleanPrimaryAuthor(item: LibraryItem): string {
  if (!Array.isArray(item.authors)) return '';
  const names = item.authors
    .map((author) => (typeof author === 'string' ? author.trim() : ''))
    .filter((author) => author !== '');
  return names.join(', ');
}

function compareText(left: string, right: string, locale?: string): number {
  return left.localeCompare(right, locale, { sensitivity: 'base', numeric: true });
}

function compareTieBreak(left: LibraryItem, right: LibraryItem, locale?: string): number {
  const titleDelta = compareText(cleanTitle(left), cleanTitle(right), locale);
  if (titleDelta !== 0) return titleDelta;
  return left.id.localeCompare(right.id);
}

function compareNullableNumbers(
  left: number | null,
  right: number | null,
  dir: ShelfSortDirection,
): number {
  const leftPresent = left !== null && Number.isFinite(left);
  const rightPresent = right !== null && Number.isFinite(right);
  if (!leftPresent && !rightPresent) return 0;
  if (!leftPresent) return 1;
  if (!rightPresent) return -1;
  if (left === right) return 0;
  return dir === 'asc' ? left - right : right - left;
}

function compareNullableStrings(
  left: string,
  right: string,
  dir: ShelfSortDirection,
  locale?: string,
): number {
  const leftPresent = left !== '';
  const rightPresent = right !== '';
  if (!leftPresent && !rightPresent) return 0;
  if (!leftPresent) return 1;
  if (!rightPresent) return -1;
  const delta = compareText(left, right, locale);
  return dir === 'asc' ? delta : -delta;
}

function finitePositiveNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Pure comparator for local shelf items.
 * Missing sort keys (author, progress, timestamp, title) always sink to the
 * bottom regardless of direction, and ties break deterministically by title + id.
 */
export function compareShelfDisplayItems(
  left: ShelfSortableEntry,
  right: ShelfSortableEntry,
  key: ShelfSortKey,
  dir: ShelfSortDirection,
  locale?: string,
): number {
  let primary = 0;
  switch (key) {
    case 'recent':
      primary = compareNullableNumbers(
        finitePositiveNumber(left.recency),
        finitePositiveNumber(right.recency),
        dir,
      );
      break;
    case 'updated':
      primary = compareNullableNumbers(
        finitePositiveNumber(left.item.updatedAt),
        finitePositiveNumber(right.item.updatedAt),
        dir,
      );
      break;
    case 'progress':
      primary = compareNullableNumbers(
        progressSortValue(left.progress),
        progressSortValue(right.progress),
        dir,
      );
      break;
    case 'title':
      primary = compareNullableStrings(
        cleanTitle(left.item),
        cleanTitle(right.item),
        dir,
        locale,
      );
      break;
    case 'author':
      primary = compareNullableStrings(
        cleanPrimaryAuthor(left.item),
        cleanPrimaryAuthor(right.item),
        dir,
        locale,
      );
      break;
  }
  if (primary !== 0) {
    return primary;
  }
  return compareTieBreak(left.item, right.item, locale);
}

/**
 * Splits a multi-author input string using ASCII/CJK delimiters, trims each
 * entry, drops blanks, and deduplicates while preserving order.
 */
export function parseAuthorsInput(raw: string): string[] {
  const seen = new Set<string>();
  const authors: string[] = [];
  for (const part of raw.split(/[,，、;；]/)) {
    const cleaned = part.trim();
    if (cleaned === '' || seen.has(cleaned)) continue;
    seen.add(cleaned);
    authors.push(cleaned);
  }
  return authors;
}

export type BookMetadataEditResult =
  | {
      readonly ok: true;
      readonly title: string;
      readonly authors: readonly string[];
      readonly series: string;
    }
  | {
      readonly ok: false;
      readonly reason: 'title-required';
    };

/**
 * Validates and normalizes local book metadata edit fields.
 * Clearing `series` explicitly yields `''` so Rust `COALESCE(?14, series)`
 * overwrites the previous value instead of preserving it.
 */
export function normalizeBookMetadataEdit(input: {
  readonly title: string;
  readonly authors: string;
  readonly series: string;
}): BookMetadataEditResult {
  const title = input.title.trim();
  if (title === '') {
    return { ok: false, reason: 'title-required' };
  }
  return {
    ok: true,
    title,
    authors: parseAuthorsInput(input.authors),
    series: input.series.trim(),
  };
}
