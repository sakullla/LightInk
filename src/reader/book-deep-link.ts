/**
 * `book-deep-link` — 摘录与笔记双向回跳原书的本地深链编码/解码（R10）。
 *
 * 协议：`lightink-book://<encodeURIComponent(bookId)>?loc=<base64url(compactLocatorJson)>`
 *
 * 安全与可移植约束：
 * - `bookId` 仅允许可移植书库 ID（`managed:<sha256>` / `contentHash` / `item.id`），
 *   严禁写入任何本机绝对路径（Windows 盘符、UNC、POSIX 根路径、`file://`）。
 * - `loc` 使用紧凑 JSON + base64url 编码，quote 长度受控，适合嵌入标准 Markdown 链接。
 */

import type { Locator } from './annotations.js';

export const BOOK_DEEP_LINK_SCHEME = 'lightink-book:';
export const BOOK_DEEP_LINK_PREFIX = 'lightink-book://';

const MAX_QUOTE_LEN = 120;
const MAX_CONTEXT_LEN = 32;

export interface DecodedBookDeepLink {
  readonly bookId: string;
  readonly locator: Locator;
}

interface CompactBookLocator {
  readonly k: 'flow' | 'text' | 'pdf' | 'cbz';
  readonly c?: number;
  readonly p?: number;
  readonly q?: string;
  readonly pre?: string;
  readonly suf?: string;
  readonly s?: number;
  readonly e?: number;
}

/**
 * 判定是否为可移植书籍标识：拒绝 `local:` 前缀、本机绝对路径与 file:// URI，防止摘录泄露隐私路径。
 */
export function isPortableBookId(bookId: string | null | undefined): bookId is string {
  if (typeof bookId !== 'string') {
    return false;
  }
  const trimmed = bookId.trim();
  if (trimmed === '') {
    return false;
  }
  // Reject local: library IDs (e.g. local:/Users/..., local:C:/...) and file:// URIs
  if (/^local:/i.test(trimmed) || /^file:/i.test(trimmed)) {
    return false;
  }
  // Reject Windows drive paths (C:\..., C:/...), UNC (\\server\...), POSIX root (/Users/...),
  // and any scheme-prefixed embedded absolute path (e.g. foo:/abs/path, foo:C:/path)
  if (/(?:^|:)(?:\/|\\\\|[a-zA-Z]:[\\/])/.test(trimmed)) {
    return false;
  }
  if (trimmed.includes('\\')) {
    return false;
  }
  return true;
}

export function isBookDeepLink(url: string | null | undefined): boolean {
  return typeof url === 'string' && url.trim().toLowerCase().startsWith(BOOK_DEEP_LINK_PREFIX);
}

function encodeBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  const base64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeBase64Url(encoded: string): string | null {
  if (encoded === '' || !/^[A-Za-z0-9_-]+$/.test(encoded)) {
    return null;
  }
  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (encoded.length % 4)) % 4);
  try {
    if (typeof atob === 'function') {
      const binary = atob(padded);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new TextDecoder().decode(bytes);
    }
    return Buffer.from(padded, 'base64').toString('utf-8');
  } catch {
    return null;
  }
}

function trimToMax(value: string | undefined, max: number): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const cleaned = value.trim();
  if (cleaned === '') {
    return undefined;
  }
  return cleaned.length <= max ? cleaned : cleaned.slice(0, max);
}

function sliceContext(value: string | undefined, max: number, fromEnd = false): string | undefined {
  if (typeof value !== 'string' || value === '') {
    return undefined;
  }
  if (value.length <= max) {
    return value;
  }
  return fromEnd ? value.slice(value.length - max) : value.slice(0, max);
}

function toCompactLocator(locator: Locator): CompactBookLocator {
  if (locator.format === 'cbz') {
    return {
      k: 'cbz',
      p: Math.max(1, Math.floor(locator.page)),
    };
  }
  if (locator.format === 'pdf') {
    const quote = trimToMax(locator.anchor?.quote ?? locator.quote, MAX_QUOTE_LEN);
    const pre = sliceContext(locator.anchor?.prefix, MAX_CONTEXT_LEN, true);
    const suf = sliceContext(locator.anchor?.suffix, MAX_CONTEXT_LEN, false);
    return {
      k: 'pdf',
      p: Math.max(1, Math.floor(locator.page)),
      ...(quote !== undefined ? { q: quote } : {}),
      ...(pre !== undefined ? { pre } : {}),
      ...(suf !== undefined ? { suf } : {}),
      ...(typeof locator.anchor?.start === 'number' && locator.anchor.start >= 0
        ? { s: Math.floor(locator.anchor.start) }
        : {}),
      ...(typeof locator.anchor?.end === 'number' && locator.anchor.end >= 0
        ? { e: Math.floor(locator.anchor.end) }
        : {}),
    };
  }
  const quote = trimToMax(locator.quote, MAX_QUOTE_LEN);
  const pre = sliceContext(locator.prefix, MAX_CONTEXT_LEN, true);
  const suf = sliceContext(locator.suffix, MAX_CONTEXT_LEN, false);
  return {
    k: locator.format,
    ...(typeof locator.chapter === 'number' && Number.isSafeInteger(locator.chapter) && locator.chapter >= 0
      ? { c: locator.chapter }
      : {}),
    ...(quote !== undefined ? { q: quote } : {}),
    ...(pre !== undefined ? { pre } : {}),
    ...(suf !== undefined ? { suf } : {}),
    ...(typeof locator.start === 'number' && locator.start >= 0 ? { s: Math.floor(locator.start) } : {}),
    ...(typeof locator.end === 'number' && locator.end >= 0 ? { e: Math.floor(locator.end) } : {}),
  };
}

function fromCompactLocator(raw: unknown): Locator | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const k = obj.k;
  if (k === 'cbz') {
    const page = typeof obj.p === 'number' && Number.isSafeInteger(obj.p) && obj.p >= 1 ? obj.p : null;
    if (page === null) return null;
    return { format: 'cbz', page };
  }
  if (k === 'pdf') {
    const page = typeof obj.p === 'number' && Number.isSafeInteger(obj.p) && obj.p >= 1 ? obj.p : null;
    if (page === null) return null;
    const quote = typeof obj.q === 'string' ? obj.q : '';
    const pre = typeof obj.pre === 'string' ? obj.pre : '';
    const suf = typeof obj.suf === 'string' ? obj.suf : '';
    const start =
      typeof obj.s === 'number' && Number.isSafeInteger(obj.s) && obj.s >= 0 ? obj.s : 0;
    const end =
      typeof obj.e === 'number' && Number.isSafeInteger(obj.e) && obj.e >= 0
        ? obj.e
        : start + quote.length;
    const hasAnchor =
      quote !== '' ||
      pre !== '' ||
      suf !== '' ||
      typeof obj.s === 'number' ||
      typeof obj.e === 'number';
    return {
      format: 'pdf',
      page,
      quote,
      ...(hasAnchor
        ? {
            anchor: {
              start,
              end,
              quote,
              prefix: pre,
              suffix: suf,
            },
          }
        : {}),
    };
  }
  if (k === 'flow' || k === 'text') {
    const chapter =
      typeof obj.c === 'number' && Number.isSafeInteger(obj.c) && obj.c >= 0
        ? obj.c
        : undefined;
    const quote = typeof obj.q === 'string' ? obj.q : '';
    const pre = typeof obj.pre === 'string' ? obj.pre : '';
    const suf = typeof obj.suf === 'string' ? obj.suf : '';
    const start =
      typeof obj.s === 'number' && Number.isSafeInteger(obj.s) && obj.s >= 0 ? obj.s : 0;
    const end =
      typeof obj.e === 'number' && Number.isSafeInteger(obj.e) && obj.e >= 0
        ? obj.e
        : start + quote.length;
    if (k === 'text') {
      return {
        format: 'text',
        ...(chapter !== undefined ? { chapter } : {}),
        start,
        end,
        quote,
        prefix: pre,
        suffix: suf,
      };
    }
    return {
      format: 'flow',
      chapter: chapter ?? 0,
      start,
      end,
      quote,
      prefix: pre,
      suffix: suf,
    };
  }
  return null;
}

/**
 * 编码书内深链；bookId 不合法（例如本机绝对路径）时返回 null。
 */
export function encodeBookDeepLink(
  bookId: string | null | undefined,
  locator: Locator,
): string | null {
  if (!isPortableBookId(bookId)) {
    return null;
  }
  const compact = toCompactLocator(locator);
  const encodedLoc = encodeBase64Url(JSON.stringify(compact));
  return `${BOOK_DEEP_LINK_PREFIX}${encodeURIComponent(bookId.trim())}?loc=${encodedLoc}`;
}

/**
 * 解析 `lightink-book://...` 深链；非本协议、无有效 bookId 或 locator 损坏时返回 null。
 */
export function decodeBookDeepLink(url: string | null | undefined): DecodedBookDeepLink | null {
  if (!isBookDeepLink(url)) {
    return null;
  }
  const trimmed = url!.trim();
  const rest = trimmed.slice(BOOK_DEEP_LINK_PREFIX.length);
  const queryIdx = rest.indexOf('?');
  const rawBookId = (queryIdx >= 0 ? rest.slice(0, queryIdx) : rest).replace(/\/+$/, '');
  const query = queryIdx >= 0 ? rest.slice(queryIdx + 1) : '';
  if (rawBookId === '' || query === '') {
    return null;
  }
  let bookId: string;
  try {
    bookId = decodeURIComponent(rawBookId);
  } catch {
    return null;
  }
  if (!isPortableBookId(bookId)) {
    return null;
  }
  const params = new URLSearchParams(query);
  const locParam = params.get('loc');
  if (locParam === null || locParam === '') {
    return null;
  }
  const decodedJson = decodeBase64Url(locParam);
  if (decodedJson === null) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(decodedJson);
    const locator = fromCompactLocator(parsed);
    if (locator === null) {
      return null;
    }
    return { bookId, locator };
  } catch {
    return null;
  }
}

function escapeLinkLabel(label: string): string {
  return label.replace(/[\r\n]+/g, ' ').replace(/([\[\]])/g, '\\$1').trim();
}

/**
 * 生成伴读「插入引用」的格式化 Markdown 片段（引用块 + 标准 Markdown 回跳深链）。
 */
export function formatCompanionQuoteMarkdown(input: {
  readonly quote: string;
  readonly locator: Locator;
  readonly bookId?: string | null;
  readonly bookTitle?: string;
  readonly locationLabel?: string | null;
  readonly locale?: 'zh-CN' | 'en';
}): string {
  const quoteLines = input.quote
    .trim()
    .split(/\r\n?|\n/)
    .map((line) => `> ${line}`);
  const title = (input.bookTitle ?? '').trim();
  const loc = (input.locationLabel ?? '').trim();
  const fallbackLabel = input.locale === 'en' ? 'Source location' : '原文位置';
  const labelParts = [title !== '' ? (input.locale === 'en' ? title : `《${title}》`) : '', loc].filter(
    (part) => part !== '',
  );
  const label = escapeLinkLabel(labelParts.join(' · ') || fallbackLabel);
  const deepLink = encodeBookDeepLink(input.bookId, input.locator);
  const citation = deepLink !== null ? `— [${label}](${deepLink})` : `— ${label}`;
  return `${quoteLines.join('\n')}\n\n${citation}\n`;
}

/** `decodeBookDeepLink` 的语义别名（R10 宿主路由使用）。 */
export const parseBookDeepLink = decodeBookDeepLink;

export interface DeepLinkLibraryCandidate {
  readonly id: string;
  readonly blobHash?: string | null;
  readonly title?: string;
}

export interface DeepLinkReaderHandle {
  jumpToLocator?(
    locator: Locator,
    options?: { readonly highlight?: boolean },
  ): Promise<boolean>;
}

export type BookDeepLinkNavigationResult =
  | 'jumped-in-place'
  | 'jumped-after-open'
  | 'invalid'
  | 'book-missing'
  | 'open-failed'
  | 'locator-missing';

export interface BookDeepLinkHostDeps<TItem extends DeepLinkLibraryCandidate> {
  readonly isCompanionOpen: () => boolean;
  readonly getActiveCompanionReader: () => {
    readonly bookIds: readonly string[];
    readonly reader: DeepLinkReaderHandle;
  } | null;
  readonly listLibraryItems: () => Promise<readonly TItem[]>;
  readonly getProgressAlias?: (itemId: string) => string | null;
  readonly openLibraryItem: (item: TItem) => Promise<DeepLinkReaderHandle | null>;
  readonly notify: (
    kind: 'invalid' | 'book-missing' | 'open-failed' | 'locator-missing',
    detail?: string,
  ) => void;
}

/**
 * R10 宿主深链回跳编排：
 * 1. 解析 `lightink-book://`；非法链接提示并原地不动；
 * 2. 若伴读分屏已开启且左侧当前打开书籍即目标书，原地 `jumpToLocator(..., { highlight: true })`；
 * 3. 否则在书库按 `id` / `blobHash` / `progressAlias` 匹配目标书并打开再跳转；
 * 4. 书籍缺失、打开失败或定位未命中时给出明确提示，不破坏当前编辑器文档与光标。
 */
export async function navigateBookDeepLink<TItem extends DeepLinkLibraryCandidate>(
  url: string,
  deps: BookDeepLinkHostDeps<TItem>,
): Promise<BookDeepLinkNavigationResult> {
  const decoded = decodeBookDeepLink(url);
  if (decoded === null) {
    deps.notify('invalid');
    return 'invalid';
  }

  if (deps.isCompanionOpen()) {
    const active = deps.getActiveCompanionReader();
    if (active !== null && active.bookIds.includes(decoded.bookId)) {
      const ok = (await active.reader.jumpToLocator?.(decoded.locator, { highlight: true })) === true;
      if (!ok) {
        deps.notify('locator-missing');
        return 'locator-missing';
      }
      return 'jumped-in-place';
    }
  }

  let items: readonly TItem[];
  try {
    items = await deps.listLibraryItems();
  } catch {
    deps.notify('open-failed');
    return 'open-failed';
  }

  const target = items.find((item) => {
    if (item.id === decoded.bookId) return true;
    if (item.blobHash != null && item.blobHash !== '' && item.blobHash === decoded.bookId) {
      return true;
    }
    if (decoded.bookId.startsWith('managed:') && item.blobHash === decoded.bookId.slice('managed:'.length)) {
      return true;
    }
    const alias = deps.getProgressAlias?.(item.id) ?? null;
    return alias !== null && alias === decoded.bookId;
  });

  if (target === undefined) {
    deps.notify('book-missing');
    return 'book-missing';
  }

  let reader: DeepLinkReaderHandle | null;
  try {
    reader = await deps.openLibraryItem(target);
  } catch {
    deps.notify('open-failed', target.title);
    return 'open-failed';
  }

  if (reader === null) {
    deps.notify('open-failed', target.title);
    return 'open-failed';
  }

  const ok = (await reader.jumpToLocator?.(decoded.locator, { highlight: true })) === true;
  if (!ok) {
    deps.notify('locator-missing', target.title);
    return 'locator-missing';
  }
  return 'jumped-after-open';
}
