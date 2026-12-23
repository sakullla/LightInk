/**
 * `reading-stats` — 本地按日阅读时长统计与时长格式化（R8）。
 *
 * 存储键 `lightink.reader.dailyStats.v1`：按本地时区 `YYYY-MM-DD` 记录当日总阅读
 * 时长与按书时长；与既有 `reading-progress`（每本书的累计 `readingMs`）配合，
 * 为阅读器底栏与书架作品详情提供一致的「今日时长 / 累计时长」口径。
 * 默认保留本机，不破坏 WebDAV 同步与 SQLite 数据兼容。
 */

import {
  loadReadingProgressFromIds,
  type ProgressStorage,
} from './reading-progress.js';

export const READING_DAILY_STATS_STORAGE_KEY = 'lightink.reader.dailyStats.v1';

/** 最多保留最近 365 天记录，避免本机 localStorage 无限增长。 */
export const READING_DAILY_STATS_MAX_DAYS = 365;

export interface DailyReadingEntry {
  readonly totalMs: number;
  readonly byBook: Readonly<Record<string, number>>;
}

export type ReadingDailyStats = Readonly<Record<string, DailyReadingEntry>>;

export interface BookReadingSummary {
  readonly totalMs: number;
  readonly todayMs: number;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 本地时区日期键 `YYYY-MM-DD`。 */
export function localReadingDateKey(now: number | Date = Date.now()): string {
  const date = now instanceof Date ? now : new Date(now);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function normalizeMs(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

export function parseReadingDailyStats(raw: string | null | undefined): ReadingDailyStats {
  if (raw === null || raw === undefined || raw === '') {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, DailyReadingEntry> = {};
    for (const [day, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
        continue;
      }
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        continue;
      }
      const entry = value as Record<string, unknown>;
      const byBook: Record<string, number> = {};
      const readBookMap = (rawMap: unknown): void => {
        if (rawMap === null || typeof rawMap !== 'object' || Array.isArray(rawMap)) {
          return;
        }
        for (const [bookId, ms] of Object.entries(rawMap as Record<string, unknown>)) {
          const clean = normalizeMs(ms);
          if (bookId !== '' && clean > 0) {
            byBook[bookId] = clean;
          }
        }
      };
      // 兼容早期 books 字段，同时优先采纳跨模块标准字段 byBook。
      readBookMap(entry.books);
      readBookMap(entry.byBook);
      const bookSum = Object.values(byBook).reduce((sum, ms) => sum + ms, 0);
      const totalMs = Math.max(normalizeMs(entry.totalMs), bookSum);
      if (totalMs > 0) {
        result[day] = { totalMs, byBook };
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function loadReadingDailyStats(
  storage: ProgressStorage | null | undefined,
): ReadingDailyStats {
  if (storage == null) {
    return {};
  }
  try {
    return parseReadingDailyStats(storage.getItem(READING_DAILY_STATS_STORAGE_KEY));
  } catch {
    return {};
  }
}

function pruneDailyStats(stats: Record<string, DailyReadingEntry>): ReadingDailyStats {
  const days = Object.keys(stats).sort();
  if (days.length <= READING_DAILY_STATS_MAX_DAYS) {
    return stats;
  }
  const kept: Record<string, DailyReadingEntry> = {};
  for (const day of days.slice(days.length - READING_DAILY_STATS_MAX_DAYS)) {
    kept[day] = stats[day]!;
  }
  return kept;
}

export function saveReadingDailyStats(
  storage: ProgressStorage | null | undefined,
  stats: ReadingDailyStats,
): void {
  if (storage == null) {
    return;
  }
  try {
    storage.setItem(
      READING_DAILY_STATS_STORAGE_KEY,
      JSON.stringify(pruneDailyStats({ ...stats })),
    );
  } catch {
    // Privacy mode / quota — ignore.
  }
}

/** 记录一段活跃阅读时长（毫秒）到当天总计与对应书籍。 */
export function recordDailyReadingMs(
  storage: ProgressStorage | null | undefined,
  bookId: string,
  deltaMs: number,
  now: number | Date = Date.now(),
): ReadingDailyStats {
  const cleanDelta = normalizeMs(deltaMs);
  if (storage == null || cleanDelta <= 0) {
    return loadReadingDailyStats(storage);
  }
  const day = localReadingDateKey(now);
  const current = loadReadingDailyStats(storage);
  const existing = current[day];
  const nextByBook: Record<string, number> = { ...(existing?.byBook ?? {}) };
  if (bookId !== '') {
    nextByBook[bookId] = (nextByBook[bookId] ?? 0) + cleanDelta;
  }
  const next: Record<string, DailyReadingEntry> = {
    ...current,
    [day]: {
      totalMs: (existing?.totalMs ?? 0) + cleanDelta,
      byBook: nextByBook,
    },
  };
  const pruned = pruneDailyStats(next);
  saveReadingDailyStats(storage, pruned);
  return pruned;
}

/** 读取今日阅读时长（可按单书/多候选进度 ID 汇总，或省略返回全库今日总时长）。 */
export function getTodayReadingMs(
  storage: ProgressStorage | null | undefined,
  bookIds?: string | readonly string[] | null,
  now: number | Date = Date.now(),
): number {
  const stats = loadReadingDailyStats(storage);
  const entry = stats[localReadingDateKey(now)];
  if (entry === undefined) {
    return 0;
  }
  if (bookIds === undefined || bookIds === null) {
    return entry.totalMs;
  }
  const ids = typeof bookIds === 'string' ? [bookIds] : bookIds;
  const seen = new Set<string>();
  let total = 0;
  for (const id of ids) {
    if (id === '' || seen.has(id)) {
      continue;
    }
    seen.add(id);
    total += entry.byBook[id] ?? 0;
  }
  return total;
}

/** 汇总单本书的累计阅读时长与今日阅读时长（供阅读器与书架作品详情共用）。 */
export function getBookReadingSummary(
  storage: ProgressStorage | null | undefined,
  progressIds: readonly string[],
  now: number | Date = Date.now(),
): BookReadingSummary {
  const progress = loadReadingProgressFromIds(storage, progressIds);
  const todayMs = getTodayReadingMs(storage, progressIds, now);
  const totalMs = Math.max(progress?.readingMs ?? 0, todayMs);
  return { totalMs, todayMs };
}

/** 将阅读毫秒数格式化为紧凑本地化文案（如「12 分钟」「1 小时 20 分」 / 「12m」「1h 20m」）。 */
export function formatReadingDuration(
  ms: number,
  locale: 'zh-CN' | 'en' = 'zh-CN',
): string {
  const safeMs = normalizeMs(ms);
  if (safeMs <= 0) {
    return locale === 'en' ? '0m' : '0 分钟';
  }
  const totalMinutes = Math.floor(safeMs / 60_000);
  if (totalMinutes < 1) {
    return locale === 'en' ? '<1m' : '<1 分钟';
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) {
    return locale === 'en' ? `${minutes}m` : `${minutes} 分钟`;
  }
  if (minutes === 0) {
    return locale === 'en' ? `${hours}h` : `${hours} 小时`;
  }
  return locale === 'en' ? `${hours}h ${minutes}m` : `${hours} 小时 ${minutes} 分`;
}
