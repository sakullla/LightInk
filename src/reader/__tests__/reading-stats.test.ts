// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  formatReadingDuration,
  getBookReadingSummary,
  getTodayReadingMs,
  loadReadingDailyStats,
  localReadingDateKey,
  parseReadingDailyStats,
  READING_DAILY_STATS_STORAGE_KEY,
  recordDailyReadingMs,
} from '../reading-stats.js';
import { createReaderSessionProgress } from '../session/session-progress.js';
import { normalizeReaderTarget } from '../sources/types.js';
import { createReaderChrome } from '../reader-chrome.js';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    storage: {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        map.set(key, value);
      },
    },
  };
}

describe('reading-stats (R8)', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('records daily reading durations per book using byBook contract and aggregates total/today summary', () => {
    const { map, storage } = memoryStorage();
    const day = new Date(2026, 11, 23, 10, 0, 0).getTime();
    const dayKey = localReadingDateKey(day);
    recordDailyReadingMs(storage, 'book-a', 120_000, day);
    recordDailyReadingMs(storage, 'book-a', 60_000, day);
    recordDailyReadingMs(storage, 'book-b', 300_000, day);

    expect(getTodayReadingMs(storage, 'book-a', day)).toBe(180_000);
    expect(getTodayReadingMs(storage, 'book-b', day)).toBe(300_000);
    expect(getTodayReadingMs(storage, null, day)).toBe(480_000);

    // Must persist `byBook` to match src/library/library-view.ts consumer contract.
    const raw = JSON.parse(map.get(READING_DAILY_STATS_STORAGE_KEY)!) as Record<
      string,
      { totalMs: number; byBook?: Record<string, number>; books?: Record<string, number> }
    >;
    expect(raw[dayKey]?.byBook).toEqual({ 'book-a': 180_000, 'book-b': 300_000 });
    expect(raw[dayKey]?.books).toBeUndefined();

    // Backward-compatible parsing of legacy `books` field.
    const legacy = parseReadingDailyStats(
      JSON.stringify({ [dayKey]: { totalMs: 60_000, books: { 'legacy-book': 60_000 } } }),
    );
    expect(legacy[dayKey]?.byBook['legacy-book']).toBe(60_000);

    const summary = getBookReadingSummary(storage, ['book-a'], day);
    expect(summary).toEqual({ totalMs: 180_000, todayMs: 180_000 });
    expect(loadReadingDailyStats(storage)[dayKey]?.totalMs).toBe(480_000);
    expect(parseReadingDailyStats('{corrupt')).toEqual({});
  });

  it('formats durations cleanly in zh-CN and en', () => {
    expect(formatReadingDuration(0, 'zh-CN')).toBe('0 分钟');
    expect(formatReadingDuration(25_000, 'zh-CN')).toBe('<1 分钟');
    expect(formatReadingDuration(12 * 60_000, 'zh-CN')).toBe('12 分钟');
    expect(formatReadingDuration(60 * 60_000, 'zh-CN')).toBe('1 小时');
    expect(formatReadingDuration(85 * 60_000, 'zh-CN')).toBe('1 小时 25 分');
    expect(formatReadingDuration(0, 'en')).toBe('0m');
    expect(formatReadingDuration(25_000, 'en')).toBe('<1m');
    expect(formatReadingDuration(12 * 60_000, 'en')).toBe('12m');
    expect(formatReadingDuration(60 * 60_000, 'en')).toBe('1h');
    expect(formatReadingDuration(85 * 60_000, 'en')).toBe('1h 25m');
  });

  it('pauses timing when hidden/blurred/inactive and flushes daily stats without counting background time', () => {
    vi.useFakeTimers();
    const start = new Date(2026, 11, 23, 14, 0, 0).getTime();
    vi.setSystemTime(start);

    const { map, storage } = memoryStorage();
    const session = createReaderSessionProgress({
      storage,
      flow: {
        snapshot: () => ({
          version: 2,
          kind: 'flow',
          index: 1,
          ratio: 0.5,
          total: 5,
          updatedAt: Date.now(),
        }),
        apply: () => ({ applied: true }),
      },
      paged: {
        snapshot: () => null,
        apply: () => ({ applied: true }),
      },
      activeKind: () => 'flow',
      canPersistNow: () => true,
      canRestoreNow: () => true,
      isDestroyed: () => false,
    });

    session.bindDocumentIdentity(normalizeReaderTarget('/books/novel.epub'), 'hash-novel-1');
    // Read actively for 90s
    vi.advanceTimersByTime(90_000);
    session.pauseTiming();
    expect(getTodayReadingMs(storage, 'hash-novel-1', Date.now())).toBe(90_000);
    expect(map.has(READING_DAILY_STATS_STORAGE_KEY)).toBe(true);

    // Stay hidden/minimized for 10 minutes — must NOT accumulate!
    vi.advanceTimersByTime(600_000);
    session.noteActivity(); // ignored while paused
    expect(session.getReadingDurations().todayMs).toBe(90_000);

    // Resume and read 30 more seconds, then flush
    session.resumeTiming();
    vi.advanceTimersByTime(30_000);
    session.flush();
    expect(getTodayReadingMs(storage, 'hash-novel-1', Date.now())).toBe(120_000);
    expect(session.getReadingDurations().totalMs).toBe(120_000);
    session.dispose();
  });

  it('still persists updated reading position via persistNow when already paused (e.g. wheel scroll while blurred then returnToShelf)', () => {
    vi.useFakeTimers();
    const start = new Date(2026, 11, 23, 15, 0, 0).getTime();
    vi.setSystemTime(start);

    let currentChapter = 1;
    const { map, storage } = memoryStorage();
    const session = createReaderSessionProgress({
      storage,
      flow: {
        snapshot: () => ({
          version: 2,
          kind: 'flow',
          index: currentChapter,
          ratio: 0.5,
          total: 5,
          updatedAt: Date.now(),
        }),
        apply: () => ({ applied: true }),
      },
      paged: {
        snapshot: () => null,
        apply: () => ({ applied: true }),
      },
      activeKind: () => 'flow',
      canPersistNow: () => true,
      canRestoreNow: () => true,
      isDestroyed: () => false,
    });

    session.bindDocumentIdentity(normalizeReaderTarget('/books/blurred.epub'), 'hash-blurred-1');
    vi.advanceTimersByTime(60_000);
    session.pauseTiming();
    expect(getTodayReadingMs(storage, 'hash-blurred-1', Date.now())).toBe(60_000);

    // User scrolls to chapter 3 while window is blurred (timingPaused === true), then returns to shelf.
    vi.advanceTimersByTime(120_000);
    currentChapter = 3;
    session.pauseTiming();
    session.persistNow();

    const savedKey = [...map.keys()].find((k) => k.includes('hash-blurred-1'))!;
    expect(JSON.parse(map.get(savedKey)!).index).toBe(3);
    // Background blurred duration must still NOT be added.
    expect(getTodayReadingMs(storage, 'hash-blurred-1', Date.now())).toBe(60_000);
    session.dispose();
  });

  it('displays reading duration in the reader footer when provided', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const chrome = createReaderChrome(host, {
      returnToShelf: vi.fn(),
    });
    const el = chrome.footer.querySelector<HTMLElement>('.lightink-reader-chrome-duration')!;
    expect(el.hidden).toBe(true);

    chrome.setProgress({
      chapterTitle: 'Chapter 1',
      location: '1 / 10',
      progress: 0.1,
      readingDuration: '今日 15 分钟',
      readingDurationTitle: '今日阅读 15 分钟 · 累计 2 小时',
    });
    expect(el.hidden).toBe(false);
    expect(el.textContent).toBe('今日 15 分钟');
    expect(el.title).toBe('今日阅读 15 分钟 · 累计 2 小时');
    chrome.destroy();
  });
});
