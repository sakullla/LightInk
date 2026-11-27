import { describe, expect, it } from 'vitest';

import type { LibraryItem } from '../library-client.js';
import type { LibraryProgress } from '../library-progress.js';
import {
  compareShelfDisplayItems,
  DEFAULT_SHELF_VIEW_STATE,
  defaultSortDirectionFor,
  loadShelfSortDirection,
  loadShelfSortKey,
  loadShelfViewMode,
  loadShelfViewState,
  normalizeBookMetadataEdit,
  parseAuthorsInput,
  progressSortValue,
  saveShelfSortDirection,
  saveShelfSortKey,
  saveShelfViewMode,
  SHELF_SORT_DIR_STORAGE,
  SHELF_SORT_KEY_STORAGE,
  SHELF_VIEW_MODE_STORAGE,
  type ShelfSortableEntry,
  type ShelfStateStorage,
} from '../library-shelf-state.js';

function memoryStorage(initial: Record<string, string> = {}): ShelfStateStorage & {
  readonly data: Map<string, string>;
} {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem(key: string): string | null {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      data.set(key, value);
    },
  };
}

function makeItem(overrides: Partial<LibraryItem> = {}): LibraryItem {
  return {
    id: 'local:/books/book.epub',
    sourceKind: 'local',
    title: 'Sample',
    authors: [],
    updatedAt: 1000,
    ...overrides,
  };
}

function entry(
  item: Partial<LibraryItem>,
  options: { recency?: number; progress?: LibraryProgress | null } = {},
): ShelfSortableEntry {
  const full = makeItem(item);
  return {
    item: full,
    recency: options.recency ?? full.updatedAt,
    progress: options.progress ?? { status: 'not-started' },
  };
}

describe('library-shelf-state persistence', () => {
  it('falls back to defaults when storage is empty, corrupt, or throws', () => {
    expect(loadShelfViewState(null)).toEqual(DEFAULT_SHELF_VIEW_STATE);

    const corrupt = memoryStorage({
      [SHELF_SORT_KEY_STORAGE]: 'bogus',
      [SHELF_SORT_DIR_STORAGE]: 'sideways',
      [SHELF_VIEW_MODE_STORAGE]: 'carousel',
    });
    expect(loadShelfViewState(corrupt)).toEqual(DEFAULT_SHELF_VIEW_STATE);

    const throwing: ShelfStateStorage = {
      getItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('quota');
      },
    };
    expect(loadShelfViewState(throwing)).toEqual(DEFAULT_SHELF_VIEW_STATE);
    expect(() => saveShelfSortKey(throwing, 'title')).not.toThrow();
    expect(() => saveShelfSortDirection(throwing, 'asc')).not.toThrow();
    expect(() => saveShelfViewMode(throwing, 'list')).not.toThrow();
  });

  it('persists sort key, sort direction, and view mode round-trip', () => {
    const storage = memoryStorage();
    saveShelfSortKey(storage, 'author');
    saveShelfSortDirection(storage, 'asc');
    saveShelfViewMode(storage, 'list');

    expect(loadShelfSortKey(storage)).toBe('author');
    expect(loadShelfSortDirection(storage)).toBe('asc');
    expect(loadShelfViewMode(storage)).toBe('list');
    expect(loadShelfViewState(storage)).toEqual({
      sortKey: 'author',
      sortDir: 'asc',
      viewMode: 'list',
    });
  });

  it('picks natural default sort directions per key', () => {
    expect(defaultSortDirectionFor('recent')).toBe('desc');
    expect(defaultSortDirectionFor('updated')).toBe('desc');
    expect(defaultSortDirectionFor('progress')).toBe('desc');
    expect(defaultSortDirectionFor('title')).toBe('asc');
    expect(defaultSortDirectionFor('author')).toBe('asc');
  });
});

describe('compareShelfDisplayItems', () => {
  it('sorts by recent activity and breaks ties deterministically by title and id', () => {
    const a = entry({ id: 'b', title: 'Beta', updatedAt: 100 }, { recency: 300 });
    const b = entry({ id: 'a', title: 'Alpha', updatedAt: 500 }, { recency: 300 });
    const c = entry({ id: 'c', title: 'Gamma', updatedAt: 50 }, { recency: 50 });
    const missing = entry({ id: 'd', title: 'Zero', updatedAt: 0 }, { recency: 0 });

    const desc = [c, missing, a, b].sort((l, r) =>
      compareShelfDisplayItems(l, r, 'recent', 'desc', 'en'),
    );
    expect(desc.map((item) => item.item.id)).toEqual(['a', 'b', 'c', 'd']);

    // Missing recency (0) still sinks to bottom in ascending order.
    const asc = [c, missing, a, b].sort((l, r) =>
      compareShelfDisplayItems(l, r, 'recent', 'asc', 'en'),
    );
    expect(asc.map((item) => item.item.id)).toEqual(['c', 'a', 'b', 'd']);
  });

  it('sorts by title with locale numeric collation in both directions', () => {
    const t2 = entry({ id: '2', title: 'Book 2' });
    const t10 = entry({ id: '10', title: 'Book 10' });
    const t1 = entry({ id: '1', title: 'Book 1' });

    const asc = [t10, t2, t1].sort((l, r) =>
      compareShelfDisplayItems(l, r, 'title', 'asc', 'en'),
    );
    expect(asc.map((e) => e.item.id)).toEqual(['1', '2', '10']);

    const desc = [t10, t2, t1].sort((l, r) =>
      compareShelfDisplayItems(l, r, 'title', 'desc', 'en'),
    );
    expect(desc.map((e) => e.item.id)).toEqual(['10', '2', '1']);
  });

  it('sorts by author and always sinks books without authors to the bottom', () => {
    const zhang = entry({ id: '1', title: 'A', authors: ['Zhang'] });
    const chen = entry({ id: '2', title: 'B', authors: ['Chen'] });
    const anonymous = entry({ id: '3', title: '000', authors: [] });

    const asc = [anonymous, zhang, chen].sort((l, r) =>
      compareShelfDisplayItems(l, r, 'author', 'asc', 'en'),
    );
    expect(asc.map((e) => e.item.id)).toEqual(['2', '1', '3']);

    const desc = [anonymous, zhang, chen].sort((l, r) =>
      compareShelfDisplayItems(l, r, 'author', 'desc', 'en'),
    );
    expect(desc.map((e) => e.item.id)).toEqual(['1', '2', '3']);
  });

  it('sorts by updatedAt and sinks invalid/zero timestamps', () => {
    const oldBook = entry({ id: 'old', title: 'Old', updatedAt: 100 });
    const newBook = entry({ id: 'new', title: 'New', updatedAt: 500 });
    const missing = entry({ id: 'nan', title: 'NaN', updatedAt: Number.NaN });

    const desc = [oldBook, missing, newBook].sort((l, r) =>
      compareShelfDisplayItems(l, r, 'updated', 'desc', 'en'),
    );
    expect(desc.map((e) => e.item.id)).toEqual(['new', 'old', 'nan']);

    const asc = [oldBook, missing, newBook].sort((l, r) =>
      compareShelfDisplayItems(l, r, 'updated', 'asc', 'en'),
    );
    expect(asc.map((e) => e.item.id)).toEqual(['old', 'new', 'nan']);
  });

  it('sorts by reading progress and sinks unread books in both directions', () => {
    const unread = entry({ id: 'unread', title: 'A' }, { progress: { status: 'not-started' } });
    const low = entry(
      { id: 'low', title: 'B' },
      { progress: { status: 'in-progress', unit: 'chapter', index: 1, ratio: 0.2, percent: 15 } },
    );
    const high = entry(
      { id: 'high', title: 'C' },
      { progress: { status: 'in-progress', unit: 'chapter', index: 5, ratio: 0.5, percent: 60 } },
    );
    const done = entry(
      { id: 'done', title: 'D' },
      { progress: { status: 'finished', unit: 'chapter', index: 9, ratio: 1, percent: 100 } },
    );

    expect(progressSortValue(unread.progress)).toBeNull();
    expect(progressSortValue(done.progress)).toBe(100);

    const desc = [unread, low, done, high].sort((l, r) =>
      compareShelfDisplayItems(l, r, 'progress', 'desc', 'en'),
    );
    expect(desc.map((e) => e.item.id)).toEqual(['done', 'high', 'low', 'unread']);

    const asc = [unread, low, done, high].sort((l, r) =>
      compareShelfDisplayItems(l, r, 'progress', 'asc', 'en'),
    );
    expect(asc.map((e) => e.item.id)).toEqual(['low', 'high', 'done', 'unread']);
  });
});

describe('metadata editing helpers', () => {
  it('splits multi-author strings with ASCII and CJK delimiters, trimming and deduplicating', () => {
    expect(parseAuthorsInput('刘慈欣，大刘、刘慈欣; Cixin Liu,  ')).toEqual([
      '刘慈欣',
      '大刘',
      'Cixin Liu',
    ]);
    expect(parseAuthorsInput('   ')).toEqual([]);
  });

  it('validates required title and preserves empty series string for Rust COALESCE overwrite', () => {
    expect(normalizeBookMetadataEdit({ title: '   ', authors: 'A', series: 'S' })).toEqual({
      ok: false,
      reason: 'title-required',
    });

    expect(
      normalizeBookMetadataEdit({
        title: '  三体  ',
        authors: '刘慈欣， 姚海军',
        series: '   ',
      }),
    ).toEqual({
      ok: true,
      title: '三体',
      authors: ['刘慈欣', '姚海军'],
      series: '',
    });
  });
});
