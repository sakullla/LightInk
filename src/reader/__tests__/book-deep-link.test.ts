// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  decodeBookDeepLink,
  encodeBookDeepLink,
  formatCompanionQuoteMarkdown,
  isBookDeepLink,
  isPortableBookId,
  navigateBookDeepLink,
} from '../book-deep-link.js';
import {
  buildAnnotationsMarkdown,
  buildExcerptMarkdown,
} from '../annotation-export.js';
import type { Annotation, Locator } from '../annotations.js';
import { createReaderView } from '../reader-view.js';
import { translate } from '../../i18n/messages.js';

const t = (key: Parameters<typeof translate>[1], vars?: Readonly<Record<string, string>>) =>
  translate('zh-CN', key, vars);

describe('book-deep-link (R10)', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('rejects absolute file paths and accepts portable book ids', () => {
    expect(isPortableBookId('managed:abcdef0123456789')).toBe(true);
    expect(isPortableBookId('0123456789abcdef')).toBe(true);
    expect(isPortableBookId('item-42')).toBe(true);

    expect(isPortableBookId('C:\\Users\\alice\\book.epub')).toBe(false);
    expect(isPortableBookId('D:/Books/novel.pdf')).toBe(false);
    expect(isPortableBookId('/Users/alice/book.epub')).toBe(false);
    expect(isPortableBookId('\\\\server\\share\\book.cbz')).toBe(false);
    expect(isPortableBookId('file:///Users/alice/book.epub')).toBe(false);
    expect(isPortableBookId('')).toBe(false);
    expect(isPortableBookId(null)).toBe(false);
  });

  it('round-trips flow, text, pdf, and cbz locators without leaking local paths', () => {
    const cases: readonly Locator[] = [
      {
        format: 'flow',
        chapter: 4,
        start: 12,
        end: 28,
        quote: '春江潮水连海平',
        prefix: '序言',
        suffix: '海上明月共潮生',
      },
      {
        format: 'text',
        chapter: 2,
        start: 5,
        end: 15,
        quote: 'Hello world',
        prefix: 'Start ',
        suffix: ' end.',
      },
      {
        format: 'pdf',
        page: 17,
        quote: 'Key theorem',
        anchor: {
          start: 100,
          end: 111,
          quote: 'Key theorem',
          prefix: 'Section 3 ',
          suffix: ' proof',
        },
      },
      {
        format: 'cbz',
        page: 42,
      },
    ];

    for (const locator of cases) {
      const url = encodeBookDeepLink('managed:sha256-xyz', locator);
      expect(url).not.toBeNull();
      expect(isBookDeepLink(url)).toBe(true);
      expect(url!.startsWith('lightink-book://managed%3Asha256-xyz?loc=')).toBe(true);
      const decoded = decodeBookDeepLink(url);
      expect(decoded).not.toBeNull();
      expect(decoded!.bookId).toBe('managed:sha256-xyz');
      expect(decoded!.locator).toEqual(locator);
    }

    // Non-portable path returns null
    expect(encodeBookDeepLink('C:\\Users\\me\\book.epub', cases[0]!)).toBeNull();
    // Corrupt URL returns null
    expect(decodeBookDeepLink('https://example.com')).toBeNull();
    expect(decodeBookDeepLink('lightink-book://book-1?loc=!!!invalid!!!')).toBeNull();
  });

  it('injects deep links into annotation export and excerpt markdown when portable bookId is given', () => {
    const ann: Annotation = {
      id: 'a1',
      kind: 'highlight',
      locator: {
        format: 'flow',
        chapter: 2,
        start: 0,
        end: 6,
        quote: '海上明月共潮生',
        prefix: '',
        suffix: '',
      },
      quote: '海上明月共潮生',
      note: '名句',
      createdAt: 1_700_000_000_000,
    };

    const exported = buildAnnotationsMarkdown({
      title: '唐诗三百首',
      annotations: [ann],
      exportedAt: new Date(2026, 11, 23, 12, 0),
      t,
      bookId: 'managed:poetry-1',
    });
    expect(exported).toContain('](lightink-book://managed%3Apoetry-1?loc=');

    const excerpt = buildExcerptMarkdown('唐诗三百首', [ann], t, 'managed:poetry-1');
    expect(excerpt).toContain('](lightink-book://managed%3Apoetry-1?loc=');

    // Without bookId or with absolute local path, no deep link is emitted
    const excerptLocal = buildExcerptMarkdown('唐诗三百首', [ann], t, 'C:\\Books\\poetry.epub');
    expect(excerptLocal).not.toContain('lightink-book://');

    const companionMd = formatCompanionQuoteMarkdown({
      quote: '海上明月共潮生',
      locator: ann.locator,
      bookId: 'managed:poetry-1',
      bookTitle: '唐诗三百首',
      locationLabel: '第 3 章',
      locale: 'zh-CN',
    });
    expect(companionMd).toContain('> 海上明月共潮生');
    expect(companionMd).toContain('[《唐诗三百首》 · 第 3 章](lightink-book://managed%3Apoetry-1?loc=');
  });

  it('jumps to a flow locator via ReaderInstance.jumpToLocator and applies a 1.8s pulse highlight', async () => {
    vi.useFakeTimers();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const reader = createReaderView(host, {
      t,
      readBytes: async () => new Uint8Array([1]),
      parseContent: async () => ({
        title: 'Demo Book',
        chapters: [
          { title: 'Ch 1', html: '<p>Opening sentence here.</p>' },
          { title: 'Ch 2', html: '<p>Target paragraph with unique phrase to highlight.</p>' },
        ],
      }),
    });

    await reader.load('/books/demo.epub');
    const frames = host.querySelectorAll<HTMLIFrameElement>('.lightink-reader-chapter-frame');
    for (const frame of frames) {
      const idx = Number(frame.dataset.chapterIndex);
      const doc = frame.contentDocument!;
      doc.body.innerHTML =
        idx === 0
          ? '<p>Opening sentence here.</p>'
          : '<p>Target paragraph with unique phrase to highlight.</p>';
      frame.dispatchEvent(new Event('load'));
    }

    const jumped = await reader.jumpToLocator!(
      {
        format: 'flow',
        chapter: 1,
        start: 22,
        end: 35,
        quote: 'unique phrase',
        prefix: 'with ',
        suffix: ' to',
      },
      { highlight: true },
    );
    expect(jumped).toBe(true);
    const ch2Frame = host.querySelector<HTMLIFrameElement>(
      '.lightink-reader-chapter[data-chapter-index="1"] .lightink-reader-chapter-frame',
    )!;
    expect(ch2Frame.contentDocument!.querySelector('.lightink-reader-jump-pulse')).not.toBeNull();

    // After 1800ms, the temporary pulse highlight cleans itself up.
    await vi.advanceTimersByTimeAsync(1850);
    expect(ch2Frame.contentDocument!.querySelector('.lightink-reader-jump-pulse')).toBeNull();
    expect(ch2Frame.contentDocument!.body.textContent).toContain('unique phrase');

    await reader.destroy();
  });

  it('aborts jumpToLocator when another book loads while waiting for the chapter frame', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    let bookNum = 0;
    const reader = createReaderView(host, {
      t,
      readBytes: async () => new Uint8Array([1]),
      parseContent: async () => {
        bookNum += 1;
        return bookNum === 1
          ? {
              title: 'Book One',
              chapters: [
                { title: 'Ch 1', html: '<p>Book One Ch 1</p>' },
                { title: 'Ch 2', html: '<p>Book One Target</p>' },
              ],
            }
          : {
              title: 'Book Two',
              chapters: [
                { title: 'Ch 1', html: '<p>Book Two Ch 1</p>' },
                { title: 'Ch 2', html: '<p>Book One Target</p>' },
              ],
            };
      },
    });

    await reader.load('/books/one.epub');
    // Start jumping to chapter 1 of Book One before its iframe fires load.
    const jumpPromise = reader.jumpToLocator!(
      {
        format: 'flow',
        chapter: 1,
        start: 0,
        end: 15,
        quote: 'Book One Target',
        prefix: '',
        suffix: '',
      },
      { highlight: true },
    );

    // Switch to Book Two before Book One's frame finishes loading.
    await reader.load('/books/two.epub');
    const frames = host.querySelectorAll<HTMLIFrameElement>('.lightink-reader-chapter-frame');
    for (const frame of frames) {
      const idx = Number(frame.dataset.chapterIndex);
      frame.contentDocument!.body.innerHTML =
        idx === 0 ? '<p>Book Two Ch 1</p>' : '<p>Book One Target</p>';
      frame.dispatchEvent(new Event('load'));
    }

    const jumped = await jumpPromise;
    expect(jumped).toBe(false);
    // Book Two must NOT receive any stale pulse highlight from Book One's jump.
    for (const frame of frames) {
      expect(frame.contentDocument!.querySelector('.lightink-reader-jump-pulse')).toBeNull();
    }

    await reader.destroy();
  });

  it('routes lightink-book:// in-place when companion split matches active book, opens from library otherwise, and handles missing/corrupt links safely', async () => {
    const locator: Locator = {
      format: 'flow',
      chapter: 3,
      start: 0,
      end: 10,
      quote: 'hello',
      prefix: '',
      suffix: '',
    };
    const url = encodeBookDeepLink('managed:book-1', locator)!;

    // 1. Companion open & active reader matches bookId -> jumps in place without touching library
    const companionJump = vi.fn(async () => true);
    const listItems = vi.fn(async () => []);
    const openItem = vi.fn();
    const notify = vi.fn();
    const res1 = await navigateBookDeepLink(url, {
      isCompanionOpen: () => true,
      getActiveCompanionReader: () => ({
        bookIds: ['managed:book-1'],
        reader: { jumpToLocator: companionJump },
      }),
      listLibraryItems: listItems,
      openLibraryItem: openItem,
      notify,
    });
    expect(res1).toBe('jumped-in-place');
    expect(companionJump).toHaveBeenCalledWith(locator, { highlight: true });
    expect(listItems).not.toHaveBeenCalled();
    expect(openItem).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();

    // 2. Companion closed -> matches library item by blobHash or progressAlias, opens and jumps
    const openedJump = vi.fn(async () => true);
    const res2 = await navigateBookDeepLink(url, {
      isCompanionOpen: () => false,
      getActiveCompanionReader: () => null,
      listLibraryItems: async () => [{ id: 'item-a', blobHash: 'book-1', title: 'Dune' }],
      openLibraryItem: async () => ({ jumpToLocator: openedJump }),
      notify,
    });
    expect(res2).toBe('jumped-after-open');
    expect(openedJump).toHaveBeenCalledWith(locator, { highlight: true });

    // 3. Missing book -> notifies book-missing without opening
    const res3 = await navigateBookDeepLink(url, {
      isCompanionOpen: () => false,
      getActiveCompanionReader: () => null,
      listLibraryItems: async () => [],
      openLibraryItem: openItem,
      notify,
    });
    expect(res3).toBe('book-missing');
    expect(notify).toHaveBeenLastCalledWith('book-missing');

    // 4. Unresolvable locator after open -> notifies locator-missing
    const res4 = await navigateBookDeepLink(url, {
      isCompanionOpen: () => false,
      getActiveCompanionReader: () => null,
      listLibraryItems: async () => [{ id: 'managed:book-1', title: 'Dune' }],
      openLibraryItem: async () => ({ jumpToLocator: async () => false }),
      notify,
    });
    expect(res4).toBe('locator-missing');
    expect(notify).toHaveBeenLastCalledWith('locator-missing', 'Dune');

    // 5. Invalid deep link -> notifies invalid
    const res5 = await navigateBookDeepLink('lightink-book://bad?loc=!!!', {
      isCompanionOpen: () => false,
      getActiveCompanionReader: () => null,
      listLibraryItems: listItems,
      openLibraryItem: openItem,
      notify,
    });
    expect(res5).toBe('invalid');
    expect(notify).toHaveBeenLastCalledWith('invalid');
  });
});
