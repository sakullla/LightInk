// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { invoke } from '@tauri-apps/api/core';
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderCbzInto } from '../formats/cbz.js';
import {
  SET_SYSTEM_BARS_VISIBLE_COMMAND,
  syncSystemBarsVisible,
  type SystemBarsHost,
} from '../system-bars.js';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn().mockResolvedValue(undefined),
}));

/**
 * P2 回归：jsdom 无 2d canvas，detectComicCropInsets 永远返回空。按需注入
 * 裁边结果驱动 pumpCropScans→applySlotFit→applySlotWidth 的钉住期重写；
 * null 时与真实实现一致返回 COMIC_CROP_NONE（无 canvas 源的宽度门结果）。
 */
const cropScanResult = vi.hoisted(() => ({
  insets: null as null | { top: number; right: number; bottom: number; left: number },
}));
vi.mock('../comic-model.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../comic-model.js')>();
  return {
    ...actual,
    detectComicCropInsets: () => cropScanResult.insets ?? actual.COMIC_CROP_NONE,
  };
});

const invokeMock = vi.mocked(invoke);

let observerCallback: IntersectionObserverCallback | null = null;

class ControlledIntersectionObserver {
  constructor(callback: IntersectionObserverCallback) {
    observerCallback = callback;
  }
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
  readonly root = null;
  readonly rootMargin = '0px';
  readonly thresholds = [0];
}

const originalIntersectionObserver = globalThis.IntersectionObserver;
const originalDecode = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'decode');
const originalNaturalWidth = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'naturalWidth');
const originalNaturalHeight = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'naturalHeight');
const createObjectUrl = vi.fn<(blob: Blob) => string>();
const revokeObjectUrl = vi.fn<(url: string) => void>();

beforeEach(() => {
  let nextUrl = 0;
  createObjectUrl.mockImplementation(() => `blob:cbz-${++nextUrl}`);
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: createObjectUrl,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: revokeObjectUrl,
  });
  globalThis.IntersectionObserver =
    ControlledIntersectionObserver as unknown as typeof IntersectionObserver;
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: vi.fn(),
  });
});

afterEach(() => {
  createObjectUrl.mockReset();
  revokeObjectUrl.mockReset();
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(undefined);
  observerCallback = null;
  globalThis.IntersectionObserver = originalIntersectionObserver;
  document.documentElement.removeAttribute('lang');
  document.documentElement.removeAttribute('data-android');
  document.documentElement.removeAttribute('data-touch-primary');
  document.body.replaceChildren();
  if (originalDecode !== undefined) {
    Object.defineProperty(HTMLImageElement.prototype, 'decode', originalDecode);
  } else {
    Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
  }
  if (originalNaturalWidth !== undefined) {
    Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', originalNaturalWidth);
  }
  if (originalNaturalHeight !== undefined) {
    Object.defineProperty(HTMLImageElement.prototype, 'naturalHeight', originalNaturalHeight);
  }
});

const legacyVerticalStorage = {
  getItem: () =>
    JSON.stringify({ mode: 'vertical', direction: 'ltr', spread: 'single', fitWidth: true }),
  setItem: () => undefined,
};

function visiblePageIndices(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll<HTMLElement>('.lightink-reader-cbz-slot'))
    .filter((slot) => !slot.hidden)
    .map((slot) => slot.dataset.pageIndex ?? '');
}

function pagedStorage(
  overrides: Record<string, unknown> = {},
): { getItem: () => string; setItem: () => undefined } {
  return {
    getItem: () =>
      JSON.stringify({
        mode: 'paged',
        direction: 'ltr',
        spread: 'single',
        fit: 'screen',
        ...overrides,
      }),
    setItem: () => undefined,
  };
}

function sizeCanvas(container: HTMLElement, width = 1000, height = 800): void {
  Object.defineProperty(container, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ left: 0, top: 0, width, height, right: width, bottom: height }),
  });
}

function comicSurface(container: HTMLElement): HTMLElement {
  return container.querySelector<HTMLElement>('.lightink-reader-comic-pages') ?? container;
}

function clickCanvas(container: HTMLElement, clientX: number, clientY = 400): void {
  container.dispatchEvent(new MouseEvent('click', { clientX, clientY, bubbles: true }));
}

function pointerOn(
  target: EventTarget,
  type: string,
  init: PointerEventInit,
): void {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      ...init,
    }),
  );
}

function readComicScale(container: HTMLElement): number {
  for (const node of [container, comicSurface(container)]) {
    const data = Number.parseFloat(node.dataset.comicScale ?? '');
    if (Number.isFinite(data)) return data;
    const css = Number.parseFloat(node.style.getPropertyValue('--lightink-comic-scale'));
    if (Number.isFinite(css)) return css;
    const styleScale = Number.parseFloat(node.style.scale);
    if (Number.isFinite(styleScale)) return styleScale;
    const matched = node.style.transform.match(/scale\(\s*([-\d.]+)/);
    if (matched) {
      const value = Number.parseFloat(matched[1]!);
      if (Number.isFinite(value)) return value;
    }
  }
  return 1;
}

function readComicPan(container: HTMLElement): { x: number; y: number } {
  const node = comicSurface(container);
  const transform = node.style.transform || container.style.transform;
  const matched = transform.match(/translate(?:3d)?\(\s*([-\d.]+)(?:px)?\s*,\s*([-\d.]+)(?:px)?/);
  if (matched) {
    return { x: Number(matched[1]), y: Number(matched[2]) };
  }
  const x = Number.parseFloat(node.style.getPropertyValue('--lightink-comic-translate-x'));
  const y = Number.parseFloat(node.style.getPropertyValue('--lightink-comic-translate-y'));
  if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
  return { x: node.scrollLeft, y: node.scrollTop };
}

function zoomByDoubleClick(container: HTMLElement): void {
  const surface = comicSurface(container);
  surface.dispatchEvent(new MouseEvent('dblclick', { clientX: 500, clientY: 400, bubbles: true }));
}

function pinchByPointers(container: HTMLElement, expand: boolean): void {
  const surface = comicSurface(container);
  const left = 400;
  const start = expand ? 560 : 700;
  const end = expand ? 720 : 500;
  pointerOn(surface, 'pointerdown', {
    pointerId: 1,
    pointerType: 'touch',
    clientX: left,
    clientY: 400,
  });
  pointerOn(surface, 'pointerdown', {
    pointerId: 2,
    pointerType: 'touch',
    clientX: start,
    clientY: 400,
  });
  pointerOn(surface, 'pointermove', {
    pointerId: 2,
    pointerType: 'touch',
    clientX: end,
    clientY: 400,
  });
  pointerOn(surface, 'pointerup', {
    pointerId: 2,
    pointerType: 'touch',
    clientX: end,
    clientY: 400,
  });
  pointerOn(surface, 'pointerup', {
    pointerId: 1,
    pointerType: 'touch',
    clientX: left,
    clientY: 400,
  });
}

function swipeCanvas(
  container: HTMLElement,
  fromX: number,
  toX: number,
  pointerType: 'mouse' | 'touch' = 'touch',
): void {
  pointerOn(container, 'pointerdown', {
    pointerId: 1,
    pointerType,
    buttons: 1,
    clientX: fromX,
    clientY: 400,
  });
  pointerOn(container, 'pointermove', {
    pointerId: 1,
    pointerType,
    buttons: 1,
    clientX: toX,
    clientY: 400,
  });
  pointerOn(container, 'pointerup', {
    pointerId: 1,
    pointerType,
    clientX: toX,
    clientY: 400,
  });
}

function dragCanvas(container: HTMLElement, pointerType: 'mouse' | 'touch'): void {
  const surface = comicSurface(container);
  pointerOn(surface, 'pointerdown', {
    pointerId: 1,
    pointerType,
    buttons: 1,
    clientX: 500,
    clientY: 400,
  });
  pointerOn(surface, 'pointermove', {
    pointerId: 1,
    pointerType,
    buttons: 1,
    clientX: 380,
    clientY: 330,
  });
  pointerOn(surface, 'pointerup', {
    pointerId: 1,
    pointerType,
    clientX: 380,
    clientY: 330,
  });
}

/** 手动帧队列（pdf-drag-pan.test.ts fakeFrames 模式）：flush() 前不产生任何写。 */
function fakeFrames(): { flush(): void; restore(): void } {
  const queue: FrameRequestCallback[] = [];
  const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(
    (callback: FrameRequestCallback): number => {
      queue.push(callback);
      return queue.length;
    },
  );
  const cancel = vi
    .spyOn(window, 'cancelAnimationFrame')
    .mockImplementation(() => undefined);
  return {
    flush(): void {
      queue.splice(0).forEach((callback) => {
        callback(0);
      });
    },
    restore(): void {
      request.mockRestore();
      cancel.mockRestore();
    },
  };
}

/** 可拨动的 performance.now：速度采样与缓动时长在测试里确定性推进。 */
function controllableClock(): { set(ms: number): void; restore(): void } {
  let current = 0;
  const spy = vi.spyOn(performance, 'now').mockImplementation(() => current);
  return {
    set(ms: number): void {
      current = ms;
    },
    restore(): void {
      spy.mockRestore();
    },
  };
}

/** 拖动跟手写入的 pagesRoot 水平位移；无写入时为 null。 */
function readComicDragTranslateX(container: HTMLElement): number | null {
  const transform = comicSurface(container).style.transform;
  const matched = transform.match(/translate3d\(\s*([-\d.]+)px/);
  return matched === null ? null : Number.parseFloat(matched[1]!);
}

/** 单指触屏拖动到 toX（不抬指），便于断言拖动态中间过程。 */
function touchDragTo(
  container: HTMLElement,
  fromX: number,
  toX: number,
  pointerId = 1,
): void {
  pointerOn(container, 'pointerdown', {
    pointerId,
    pointerType: 'touch',
    buttons: 1,
    clientX: fromX,
    clientY: 400,
  });
  pointerOn(container, 'pointermove', {
    pointerId,
    pointerType: 'touch',
    buttons: 1,
    clientX: toX,
    clientY: 400,
  });
}

async function buildCbz(pageCount: number): Promise<Uint8Array> {
  const writer = new ZipWriter(new Uint8ArrayWriter());
  for (let index = 1; index <= pageCount; index += 1) {
    await writer.add(
      `page${index}.png`,
      new Uint8ArrayReader(new Uint8Array([index, index + 1, index + 2])),
      { level: 0 },
    );
  }
  return writer.close();
}

async function buildNestedCbz(): Promise<Uint8Array> {
  const inner = new ZipWriter(new Uint8ArrayWriter());
  await inner.add(
    'nested-page.png',
    new Uint8ArrayReader(new Uint8Array([7, 8, 9])),
    { level: 0 },
  );
  await inner.add(
    'nested-page-2.png',
    new Uint8ArrayReader(new Uint8Array([10, 11, 12])),
    { level: 0 },
  );
  const innerBytes = await inner.close();
  const outer = new ZipWriter(new Uint8ArrayWriter());
  await outer.add(
    'cover.png',
    new Uint8ArrayReader(new Uint8Array([1, 2, 3])),
    { level: 0 },
  );
  await outer.add('z-chapter.cbz', new Uint8ArrayReader(innerBytes), { level: 0 });
  return outer.close();
}

async function buildMetadataCbz(): Promise<Uint8Array> {
  const writer = new ZipWriter(new Uint8ArrayWriter());
  await writer.add(
    'chapter/page10.png',
    new Uint8ArrayReader(new Uint8Array([10, 11, 12])),
    { level: 0 },
  );
  await writer.add(
    'chapter/page2.png',
    new Uint8ArrayReader(new Uint8Array([2, 3, 4])),
    { level: 0 },
  );
  await writer.add(
    'ComicInfo.xml',
    new Uint8ArrayReader(
      new TextEncoder().encode(`
        <ComicInfo>
          <Series>墨色档案</Series><Number>2</Number><Volume>1</Volume>
          <Manga>YesAndRightToLeft</Manga>
          <Pages><Page Image="1" Type="FrontCover"/><Page Image="0"/></Pages>
        </ComicInfo>`),
    ),
    { level: 0 },
  );
  return writer.close();
}

describe('CBZ page materialization', () => {
  it('loads the strip page that entered the viewport without pairing a double spread', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const handle = await renderCbzInto(await buildCbz(8), container, undefined, {
      cacheBudgetBytes: 3,
      preferenceStorage: {
        getItem: () =>
          JSON.stringify({
            mode: 'vertical',
            direction: 'ltr',
            spread: 'double',
            fitWidth: true,
          }),
        setItem: () => undefined,
      },
    });
    expect(handle.preferences).toMatchObject({ mode: 'strip', spread: 'double', fit: 'width' });
    expect(container.dataset.comicMode).toBe('strip');
    expect(container.dataset.comicReader).toBe('true');
    expect(visiblePageIndices(container)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7']);
    expect(createObjectUrl).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-page-index="2"] img')).toBeNull();
    expect(container.querySelector('[data-page-index="3"] img')).toBeNull();

    observerCallback?.(
      [
        {
          target: container.querySelector('[data-page-index="2"]')!,
          isIntersecting: true,
        } as unknown as IntersectionObserverEntry,
      ],
      {} as IntersectionObserver,
    );

    await vi.waitFor(() => {
      expect(container.querySelector('[data-page-index="2"] img')).not.toBeNull();
    });
    expect(container.querySelector('[data-page-index="3"] img')).toBeNull();
    expect(handle.currentPage).toBe(3);
    await handle.destroy();
  });

  it('does not measure every strip slot to decide the current page', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const handle = await renderCbzInto(await buildCbz(8), container, undefined, {
      cacheBudgetBytes: 3,
      preferenceStorage: legacyVerticalStorage,
    });
    const slots = Array.from(container.querySelectorAll<HTMLElement>('.lightink-reader-cbz-slot'));
    let measures = 0;
    for (const slot of slots) {
      Object.defineProperty(slot, 'getBoundingClientRect', {
        configurable: true,
        value: () => {
          measures += 1;
          const index = Number(slot.dataset.pageIndex);
          return {
            top: index * 100,
            bottom: index * 100 + 90,
            left: 0,
            right: 400,
            width: 400,
            height: 90,
          };
        },
      });
    }
    observerCallback?.(
      [
        {
          target: slots[1]!,
          isIntersecting: true,
        } as unknown as IntersectionObserverEntry,
        {
          target: slots[2]!,
          isIntersecting: true,
        } as unknown as IntersectionObserverEntry,
      ],
      {} as IntersectionObserver,
    );
    expect(measures).toBeGreaterThan(0);
    expect(measures).toBeLessThan(slots.length);
    await handle.destroy();
  });

  it('turns a paged comic without rematerializing a prefetched neighbor', async () => {
    const container = document.createElement('div');
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ spread: 'single' }),
      cacheBudgetBytes: 96,
    });
    expect(createObjectUrl).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(createObjectUrl.mock.calls.length).toBeGreaterThanOrEqual(2));
    const afterPrefetch = createObjectUrl.mock.calls.length;
    expect(handle.nextPage()).toBe(true);
    expect(handle.currentPage).toBe(2);
    expect(visiblePageIndices(container)).toEqual(['1']);
    expect(createObjectUrl.mock.calls.length).toBe(afterPrefetch);
    expect(container.querySelectorAll('.lightink-reader-cbz-slot')).toHaveLength(4);
    await handle.destroy();
  });

  it('paints the current strip page before filling the neighbor cache', async () => {
    const container = document.createElement('div');
    const handle = await renderCbzInto(await buildCbz(6), container, undefined, {
      cacheBudgetBytes: 96,
      preferenceStorage: legacyVerticalStorage,
    });
    expect(createObjectUrl).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(createObjectUrl).toHaveBeenCalledTimes(6));
    await handle.destroy();
  });

  it('keeps only the viewport cache window and revokes every object URL', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const handle = await renderCbzInto(await buildCbz(6), container, undefined, {
      cacheBudgetBytes: 9,
      preferenceStorage: legacyVerticalStorage,
    });

    await vi.waitFor(() => expect(createObjectUrl).toHaveBeenCalledTimes(3));
    expect(container.querySelectorAll('.lightink-reader-page-slot')).toHaveLength(6);
    expect(container.querySelectorAll('img')).toHaveLength(3);

    const lastSlot = container.querySelector<HTMLElement>('[data-page-index="5"]')!;
    observerCallback?.(
      [{ target: lastSlot, isIntersecting: true } as unknown as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );

    await vi.waitFor(() => expect(createObjectUrl).toHaveBeenCalledTimes(6));
    expect(revokeObjectUrl).toHaveBeenCalledTimes(3);
    expect(container.querySelectorAll('img')).toHaveLength(3);
    expect(handle.currentPage).toBe(6);

    await handle.destroy();
    expect(revokeObjectUrl).toHaveBeenCalledTimes(6);
    await handle.destroy();
    expect(revokeObjectUrl).toHaveBeenCalledTimes(6);
  });

  it('loads around explicit navigation without materializing the whole book', async () => {
    const container = document.createElement('div');
    const handle = await renderCbzInto(await buildCbz(10), container, undefined, {
      cacheBudgetBytes: 9,
      preferenceStorage: legacyVerticalStorage,
    });
    await vi.waitFor(() => expect(createObjectUrl).toHaveBeenCalledTimes(3));

    handle.scrollToPage(10);
    await vi.waitFor(() => expect(createObjectUrl).toHaveBeenCalledTimes(6));
    expect(handle.currentPage).toBe(10);
    expect(container.querySelectorAll('img')).toHaveLength(3);

    handle.setPreferences({ mode: 'strip' });
    expect(container.dataset.comicMode).toBe('strip');
    expect(handle.preferences.mode).toBe('strip');
    expect(visiblePageIndices(container)).toHaveLength(10);

    await handle.destroy();
  });

  it('opens a nested ZIP only when its virtual page is reached', async () => {
    const container = document.createElement('div');
    const handle = await renderCbzInto(await buildNestedCbz(), container, undefined, {
      preferenceStorage: legacyVerticalStorage,
    });

    await vi.waitFor(() => expect(createObjectUrl).toHaveBeenCalledTimes(1));
    expect(container.querySelectorAll('.lightink-reader-page-slot')).toHaveLength(2);
    expect(handle.totalPages).toBe(2);

    handle.scrollToPage(2);
    await vi.waitFor(() => expect(createObjectUrl.mock.calls.length).toBeGreaterThanOrEqual(3));
    expect(container.querySelectorAll('.lightink-reader-page-slot')).toHaveLength(3);
    expect(handle.totalPages).toBe(3);
    expect(handle.metadata.pageCount).toBe(3);

    await handle.destroy();
    expect(revokeObjectUrl.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it('applies ComicInfo order and exposes normalized comic metadata', async () => {
    const container = document.createElement('div');
    const handle = await renderCbzInto(await buildMetadataCbz(), container, undefined, {
      preferenceStorage: null,
    });

    expect(
      Array.from(container.querySelectorAll<HTMLElement>('.lightink-reader-cbz-slot')).map(
        (slot) => slot.dataset.pagePath,
      ),
    ).toEqual(['chapter/page2.png', 'chapter/page10.png']);
    expect(handle.metadata).toMatchObject({
      series: '墨色档案',
      number: '2',
      volume: '1',
      pageCount: 2,
      coverPage: 0,
      readingDirection: 'rtl',
    });
    expect(handle.preferences.direction).toBe('rtl');
    await handle.destroy();
  });

  it('keeps the paged cover alone, then pairs the remaining pages', async () => {
    document.documentElement.lang = 'en';
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    };
    const container = document.createElement('div');
    const handle = await renderCbzInto(await buildCbz(5), container, undefined, {
      preferenceStorage: storage,
      cacheBudgetBytes: 9,
    });

    container.querySelector<HTMLButtonElement>('[aria-label="Horizontal pages"]')!.click();
    container.querySelector<HTMLButtonElement>('[aria-label="Double page"]')!.click();
    expect(handle.currentPage).toBe(1);
    expect(visiblePageIndices(container)).toEqual(['0']);
    expect(handle.nextPage()).toBe(true);
    expect(handle.currentPage).toBe(2);
    // decode-gated swap：新页未就绪时旧页保持在屏，换屏等 loadPage 完成。
    await vi.waitFor(() => expect(visiblePageIndices(container)).toEqual(['1', '2']));
    const slider = container.querySelector<HTMLInputElement>('.lightink-reader-comic-slider')!;
    expect(slider.max).toBe('3');
    expect(slider.value).toBe('2');
    slider.value = '3';
    slider.dispatchEvent(new Event('input'));
    expect(handle.currentPage).toBe(4);
    handle.scrollToProgress(0);
    expect(handle.currentPage).toBe(1);
    handle.scrollToProgress(1);
    expect(handle.currentPage).toBe(4);
    handle.scrollToPage(2);
    container.querySelector<HTMLButtonElement>('[aria-label="Right to left"]')!.click();
    handle.scrollToPage(3);
    expect(handle.currentPage).toBe(2);
    expect(visiblePageIndices(container)).toEqual(['1', '2']);
    expect(handle.nextPage()).toBe(true);
    expect(handle.currentPage).toBe(4);
    await vi.waitFor(() => expect(visiblePageIndices(container)).toEqual(['3', '4']));
    expect(handle.nextPage()).toBe(false);
    expect(container.dataset.comicDirection).toBe('rtl');
    expect(JSON.parse([...values.values()][0] ?? '{}')).toMatchObject({
      mode: 'paged',
      direction: 'rtl',
      spread: 'double',
      fit: 'screen',
    });
    await handle.destroy();
  });

  it('reloads auto double-spread pages after a slider jump aborts in-flight loads', async () => {
    const queued: Array<() => void> = [];
    let hangDecode = false;
    Object.defineProperty(HTMLImageElement.prototype, 'decode', {
      configurable: true,
      value() {
        if (!hangDecode) return Promise.resolve();
        return new Promise<void>((resolve) => queued.push(resolve));
      },
    });
    document.documentElement.lang = 'en';
    const container = document.createElement('div');
    sizeCanvas(container, 1200, 700);
    const handle = await renderCbzInto(await buildCbz(8), container, undefined, {
      preferenceStorage: pagedStorage({ spread: 'auto', fit: 'screen' }),
    });
    expect(container.dataset.comicSpread).toBe('double');
    await new Promise((resolve) => setTimeout(resolve, 0));

    hangDecode = true;
    const slider = container.querySelector<HTMLInputElement>('.lightink-reader-comic-slider')!;
    slider.value = slider.max;
    slider.dispatchEvent(new Event('input'));
    handle.scrollToPage(1);
    slider.value = slider.max;
    slider.dispatchEvent(new Event('input'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    hangDecode = false;
    queued.splice(0).forEach((resolve) => resolve());

    const filledVisibleSlots = (): HTMLElement[] =>
      Array.from(container.querySelectorAll<HTMLElement>('.lightink-reader-cbz-slot')).filter(
        (slot) => !slot.hidden,
      );
    await vi.waitFor(() => {
      const shown = filledVisibleSlots();
      expect(shown.length).toBeGreaterThan(0);
      for (const slot of shown) {
        expect(slot.querySelector('img')).not.toBeNull();
      }
    });

    expect(handle.previousPage()).toBe(true);
    await vi.waitFor(() => {
      const shown = filledVisibleSlots();
      expect(shown.length).toBeGreaterThan(0);
      for (const slot of shown) {
        expect(slot.querySelector('img')).not.toBeNull();
      }
    });
    await handle.destroy();
  });

  it('holds the previous page on screen until the next page decodes (anti-flash swap)', async () => {
    // 首页 decode 直通让 renderCbzInto 完成；后续页悬挂，模拟慢解码。
    let decodeCalls = 0;
    const queued: Array<() => void> = [];
    Object.defineProperty(HTMLImageElement.prototype, 'decode', {
      configurable: true,
      value() {
        decodeCalls += 1;
        if (decodeCalls === 1) return Promise.resolve();
        return new Promise<void>((resolve) => queued.push(resolve));
      },
    });
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(3), container, undefined, {
      preferenceStorage: pagedStorage({ spread: 'single' }),
    });
    expect(visiblePageIndices(container)).toEqual(['0']);

    expect(handle.nextPage()).toBe(true);
    // 页码/进度立即前进，但换屏被 decode 门控：旧页保持在屏，不闪底色。
    expect(handle.currentPage).toBe(2);
    expect(visiblePageIndices(container)).toEqual(['0']);
    const oldSlot = container.querySelector<HTMLElement>('[data-page-index="0"]')!;
    expect(oldSlot.querySelector('img')).not.toBeNull();

    // 解码完成后一次性交换到新页。
    await vi.waitFor(() => expect(queued.length).toBeGreaterThan(0));
    expect(visiblePageIndices(container)).toEqual(['0']);
    queued.splice(0).forEach((resolve) => resolve());
    await vi.waitFor(() => expect(visiblePageIndices(container)).toEqual(['1']));
    await handle.destroy();
  });

  it('drives page turns through a View Transition push when supported', async () => {
    const updates: Array<() => void> = [];
    const finishedResolvers: Array<() => void> = [];
    const doc = document as Document & { startViewTransition?: unknown };
    doc.startViewTransition = ((update: () => void) => {
      updates.push(update);
      update();
      return {
        finished: new Promise<void>((resolve) => finishedResolvers.push(resolve)),
        skipTransition: () => undefined,
      };
    }) as unknown as Document['startViewTransition'];
    try {
      const container = document.createElement('div');
      sizeCanvas(container);
      const handle = await renderCbzInto(await buildCbz(3), container, undefined, {
        preferenceStorage: pagedStorage({ spread: 'single' }),
      });
      // 等页 1 预取解码就绪：换屏走同步 commit，直接进 VT。
      await vi.waitFor(() =>
        expect(container.querySelector('[data-page-index="1"] img')).not.toBeNull(),
      );
      expect(handle.nextPage()).toBe(true);
      expect(updates).toHaveLength(1);
      expect(document.documentElement.dataset.comicTurn).toBe('next');
      expect(visiblePageIndices(container)).toEqual(['1']); // 换屏在 update 回调内提交
      finishedResolvers.splice(0).forEach((resolve) => resolve());
      await vi.waitFor(() => expect(document.documentElement.dataset.comicTurn).toBeUndefined());

      expect(handle.previousPage()).toBe(true);
      expect(updates).toHaveLength(2);
      expect(document.documentElement.dataset.comicTurn).toBe('prev');
      expect(visiblePageIndices(container)).toEqual(['0']);
      await handle.destroy();
    } finally {
      Reflect.deleteProperty(document, 'startViewTransition');
      delete document.documentElement.dataset.comicTurn;
    }
  });

  it('slides the entering Android slot instead of a decode-gated hard cut', async () => {
    document.documentElement.setAttribute('data-android', '');
    const updates: Array<() => void> = [];
    const doc = document as Document & { startViewTransition?: unknown };
    doc.startViewTransition = ((update: () => void) => {
      updates.push(update);
      update();
      return {
        finished: Promise.resolve(),
        skipTransition: () => undefined,
      };
    }) as unknown as Document['startViewTransition'];
    try {
      const container = document.createElement('div');
      sizeCanvas(container);
      const handle = await renderCbzInto(await buildCbz(3), container, undefined, {
        preferenceStorage: pagedStorage({ spread: 'single' }),
      });
      await vi.waitFor(() =>
        expect(container.querySelector('[data-page-index="1"] img')).not.toBeNull(),
      );
      expect(handle.nextPage()).toBe(true);
      expect(updates).toHaveLength(0);
      expect(document.documentElement.dataset.comicTurn).toBeUndefined();
      expect(visiblePageIndices(container)).toEqual(['1']);
      expect(container.querySelectorAll('.lightink-comic-slot-slide-next').length).toBeGreaterThan(0);
      await handle.destroy();
    } finally {
      Reflect.deleteProperty(document, 'startViewTransition');
      delete document.documentElement.dataset.comicTurn;
      document.documentElement.removeAttribute('data-android');
    }
  });

  it('skips View Transition on Android so a swipe does not snapshot a black canvas', async () => {
    document.documentElement.setAttribute('data-android', '');
    const updates: Array<() => void> = [];
    const doc = document as Document & { startViewTransition?: unknown };
    doc.startViewTransition = ((update: () => void) => {
      updates.push(update);
      update();
      return {
        finished: Promise.resolve(),
        skipTransition: () => undefined,
      };
    }) as unknown as Document['startViewTransition'];
    try {
      const container = document.createElement('div');
      sizeCanvas(container);
      const handle = await renderCbzInto(await buildCbz(3), container, undefined, {
        preferenceStorage: pagedStorage({ spread: 'single' }),
      });
      await vi.waitFor(() =>
        expect(container.querySelector('[data-page-index="1"] img')).not.toBeNull(),
      );
      expect(handle.nextPage()).toBe(true);
      expect(updates).toHaveLength(0);
      expect(document.documentElement.dataset.comicTurn).toBeUndefined();
      expect(visiblePageIndices(container)).toEqual(['1']);
      await handle.destroy();
      expect(document.documentElement.dataset.comicTurn).toBeUndefined();
    } finally {
      Reflect.deleteProperty(document, 'startViewTransition');
      delete document.documentElement.dataset.comicTurn;
      document.documentElement.removeAttribute('data-android');
    }
  });

  it('keeps the previous Android page on screen until the next page decodes', async () => {
    document.documentElement.setAttribute('data-android', '');
    let decodeCalls = 0;
    const queued: Array<() => void> = [];
    Object.defineProperty(HTMLImageElement.prototype, 'decode', {
      configurable: true,
      value() {
        decodeCalls += 1;
        if (decodeCalls === 1) return Promise.resolve();
        return new Promise<void>((resolve) => queued.push(resolve));
      },
    });
    const updates: Array<() => void> = [];
    const doc = document as Document & { startViewTransition?: unknown };
    doc.startViewTransition = ((update: () => void) => {
      updates.push(update);
      update();
      return {
        finished: Promise.resolve(),
        skipTransition: () => undefined,
      };
    }) as unknown as Document['startViewTransition'];
    try {
      const container = document.createElement('div');
      sizeCanvas(container);
      const handle = await renderCbzInto(await buildCbz(3), container, undefined, {
        preferenceStorage: pagedStorage({ spread: 'single' }),
      });
      expect(visiblePageIndices(container)).toEqual(['0']);

      expect(handle.nextPage()).toBe(true);
      expect(handle.currentPage).toBe(2);
      expect(visiblePageIndices(container)).toEqual(['0']);
      expect(updates).toHaveLength(0);
      expect(document.documentElement.dataset.comicTurn).toBeUndefined();
      expect(container.querySelectorAll('.lightink-comic-slot-slide-next')).toHaveLength(0);
      expect(container.querySelector('[data-page-index="0"] img')).not.toBeNull();

      // hold 超时仍未物化：不 applySwap，旧槽保持可见，不对近黑占位滑入。
      await new Promise((resolve) => setTimeout(resolve, 350));
      expect(visiblePageIndices(container)).toEqual(['0']);
      expect(container.querySelectorAll('.lightink-comic-slot-slide-next')).toHaveLength(0);

      await vi.waitFor(() => expect(queued.length).toBeGreaterThan(0));
      queued.splice(0).forEach((resolve) => resolve());
      await vi.waitFor(() => expect(visiblePageIndices(container)).toEqual(['1']));
      expect(updates).toHaveLength(0);
      expect(container.querySelectorAll('.lightink-comic-slot-slide-next').length).toBeGreaterThan(0);
      await handle.destroy();
    } finally {
      Reflect.deleteProperty(document, 'startViewTransition');
      delete document.documentElement.dataset.comicTurn;
      document.documentElement.removeAttribute('data-android');
    }
  });

  it('skips View Transition on data-touch-primary so a tap does not snapshot a black canvas', async () => {
    document.documentElement.setAttribute('data-touch-primary', '');
    const updates: Array<() => void> = [];
    const doc = document as Document & { startViewTransition?: unknown };
    doc.startViewTransition = ((update: () => void) => {
      updates.push(update);
      update();
      return {
        finished: Promise.resolve(),
        skipTransition: () => undefined,
      };
    }) as unknown as Document['startViewTransition'];
    try {
      const container = document.createElement('div');
      sizeCanvas(container);
      const handle = await renderCbzInto(await buildCbz(3), container, undefined, {
        preferenceStorage: pagedStorage({ spread: 'single' }),
      });
      await vi.waitFor(() =>
        expect(container.querySelector('[data-page-index="1"] img')).not.toBeNull(),
      );
      expect(handle.nextPage()).toBe(true);
      expect(updates).toHaveLength(0);
      expect(document.documentElement.dataset.comicTurn).toBeUndefined();
      expect(visiblePageIndices(container)).toEqual(['1']);
      await handle.destroy();
    } finally {
      Reflect.deleteProperty(document, 'startViewTransition');
      delete document.documentElement.dataset.comicTurn;
      document.documentElement.removeAttribute('data-touch-primary');
    }
  });

  it('shows a retryable structured state when the browser rejects an image', async () => {
    document.documentElement.lang = 'en';
    const container = document.createElement('div');
    const handle = await renderCbzInto(await buildCbz(1), container, undefined, {
      preferenceStorage: null,
    });
    const image = container.querySelector<HTMLImageElement>('img')!;
    image.dispatchEvent(new Event('error'));

    expect(
      container.querySelector<HTMLElement>('[data-error-code="COMIC_IMAGE_DECODE_FAILED"]'),
    ).not.toBeNull();
    container.querySelector<HTMLButtonElement>('.lightink-reader-comic-error button')!.click();
    await vi.waitFor(() => expect(createObjectUrl).toHaveBeenCalledTimes(2));
    expect(container.querySelector('img')).not.toBeNull();
    await handle.destroy();
  });

  it('uses a hideable overlay on the comic canvas instead of a persistent chip wall', async () => {
    document.documentElement.lang = 'en';
    const container = document.createElement('div');
    Object.defineProperty(container, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ left: 0, top: 0, width: 1000, height: 800, right: 1000, bottom: 800 }),
    });
    const onReturnToShelf = vi.fn();
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ fit: 'width' }),
      onReturnToShelf,
    });

    expect(container.dataset.comicReader).toBe('true');
    const chrome = container.querySelector('.lightink-reader-comic-chrome');
    expect(chrome).not.toBeNull();
    expect(container.querySelector('.lightink-reader-comic-hud')).toBeNull();
    expect(container.querySelector('.lightink-reader-comic-modes')?.closest('.lightink-reader-comic-chrome')).not.toBeNull();
    expect(container.querySelector('.lightink-reader-comic-title')).not.toBeNull();
    const topbar = container.querySelector('.lightink-reader-comic-topbar');
    expect(topbar?.getAttribute('data-tauri-drag-region')).toBe('');
    const back = container.querySelector<HTMLButtonElement>('.lightink-reader-comic-back')!;
    expect(back.hasAttribute('data-tauri-drag-region')).toBe(false);
    expect(back.textContent).toBe('Back to Shelf');
    back.click();
    expect(onReturnToShelf).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.lightink-reader-comic-page')?.textContent).toBe('1 / 4');
    const slider = container.querySelector<HTMLInputElement>('.lightink-reader-comic-slider')!;
    slider.value = '3';
    slider.dispatchEvent(new Event('input'));
    expect(handle.currentPage).toBe(3);

    container.dispatchEvent(new MouseEvent('click', { clientX: 50, clientY: 400, bubbles: true }));
    expect(handle.currentPage).toBe(2);
    container.dispatchEvent(new MouseEvent('click', { clientX: 500, clientY: 400, bubbles: true }));
    expect(container.dataset.comicChrome).toBe('hidden');
    expect(chrome?.getAttribute('aria-hidden')).toBe('true');
    expect(topbar?.hasAttribute('data-tauri-drag-region')).toBe(false);
    expect(handle.hideChrome()).toBe(false);
    container.dispatchEvent(new MouseEvent('click', { clientX: 500, clientY: 400, bubbles: true }));
    expect(container.dataset.comicChrome).toBe('visible');
    expect(handle.hideChrome()).toBe(true);
    expect(container.dataset.comicChrome).toBe('hidden');
    const selectStart = new Event('selectstart', { cancelable: true });
    expect(container.dispatchEvent(selectStart)).toBe(false);
    const wheel = new WheelEvent('wheel', {
      deltaY: 80,
      bubbles: true,
      cancelable: true,
    });
    expect(container.dispatchEvent(wheel)).toBe(false);
    expect(handle.currentPage).toBe(3);
    await handle.destroy();
  });

  it('scrolls a tall paged width-fit page before turning', async () => {
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(3), container, undefined, {
      preferenceStorage: pagedStorage({ fit: 'width' }),
    });
    const slot = container.querySelector<HTMLElement>('.lightink-reader-cbz-slot:not([hidden])');
    expect(slot?.style.height).toBe('auto');
    expect(slot?.style.maxHeight).toBe('none');
    expect(slot?.style.minHeight).toBe('auto');
    const image = slot?.querySelector<HTMLElement>('.lightink-reader-page');
    expect(image?.style.height).toBe('auto');
    expect(image?.style.maxHeight).toBe('none');

    const surface = comicSurface(container);
    Object.defineProperty(surface, 'clientHeight', { configurable: true, value: 800 });
    Object.defineProperty(surface, 'scrollHeight', { configurable: true, value: 2400 });
    Object.defineProperty(surface, 'scrollTop', { configurable: true, writable: true, value: 0 });
    const before = handle.currentPage;
    const wheel = new WheelEvent('wheel', {
      deltaY: 80,
      bubbles: true,
      cancelable: true,
    });
    expect(container.dispatchEvent(wheel)).toBe(true);
    expect(handle.currentPage).toBe(before);

    Object.defineProperty(surface, 'scrollTop', { configurable: true, writable: true, value: 1600 });
    const edge = new WheelEvent('wheel', {
      deltaY: 80,
      bubbles: true,
      cancelable: true,
    });
    expect(container.dispatchEvent(edge)).toBe(false);
    expect(handle.currentPage).toBe(before + 1);
    // decode-gated swap：滚动复位在换屏提交时执行，等新页就绪后断言。
    await vi.waitFor(() => expect(surface.scrollTop).toBe(0));
    await handle.destroy();
  });

  it('turns paged edges with the reading direction and only toggles chrome in the center', async () => {
    document.documentElement.lang = 'en';
    const container = document.createElement('div');
    Object.defineProperty(container, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ left: 0, top: 0, width: 1000, height: 800, right: 1000, bottom: 800 }),
    });
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ direction: 'rtl', spread: 'single' }),
    });

    expect(handle.currentPage).toBe(1);
    container.dispatchEvent(new MouseEvent('click', { clientX: 50, clientY: 400, bubbles: true }));
    expect(handle.currentPage).toBe(2);
    container.dispatchEvent(new MouseEvent('click', { clientX: 950, clientY: 400, bubbles: true }));
    expect(handle.currentPage).toBe(1);
    container.dispatchEvent(new MouseEvent('click', { clientX: 500, clientY: 400, bubbles: true }));
    expect(container.dataset.comicChrome).toBe('hidden');
    expect(handle.currentPage).toBe(1);
    await handle.destroy();
  });

  it('gives the outer 24px on touch to chrome instead of a page turn', async () => {
    document.documentElement.lang = 'en';
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ direction: 'ltr', spread: 'single' }),
    });

    pointerOn(container, 'pointerdown', {
      pointerId: 1,
      pointerType: 'touch',
      buttons: 1,
      clientX: 10,
      clientY: 400,
    });
    pointerOn(container, 'pointerup', {
      pointerId: 1,
      pointerType: 'touch',
      clientX: 10,
      clientY: 400,
    });
    clickCanvas(container, 10);
    expect(handle.currentPage).toBe(1);
    expect(container.dataset.comicChrome).toBe('hidden');

    pointerOn(container, 'pointerdown', {
      pointerId: 2,
      pointerType: 'mouse',
      buttons: 1,
      clientX: 10,
      clientY: 400,
    });
    pointerOn(container, 'pointerup', {
      pointerId: 2,
      pointerType: 'mouse',
      clientX: 10,
      clientY: 400,
    });
    clickCanvas(container, 10);
    expect(handle.currentPage).toBe(1);
    clickCanvas(container, 950);
    expect(handle.currentPage).toBe(2);
    await handle.destroy();
  });

  it('turns paged scale-1 swipes with the reading direction and ignores the release click', async () => {
    document.documentElement.lang = 'en';
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ direction: 'ltr', spread: 'single' }),
    });

    // T1 drag-to-turn：翻页在松手缓动（rAF ~200ms）后提交，用 waitFor 等落位。
    swipeCanvas(container, 800, 200, 'touch');
    await vi.waitFor(() => expect(handle.currentPage).toBe(2));
    clickCanvas(container, 200);
    expect(handle.currentPage).toBe(2);
    swipeCanvas(container, 200, 800, 'mouse');
    expect(handle.currentPage).toBe(2);
    swipeCanvas(container, 200, 800, 'touch');
    await vi.waitFor(() => expect(handle.currentPage).toBe(1));
    clickCanvas(container, 950);
    expect(handle.currentPage).toBe(2);
    pinchByPointers(container, true);
    expect(readComicScale(container)).toBeGreaterThan(1);
    expect(handle.currentPage).toBe(2);
    pinchByPointers(container, false);
    expect(readComicScale(container)).toBeCloseTo(1, 3);
    clickCanvas(container, 50);
    expect(handle.currentPage).toBe(1);
    await handle.destroy();

    const rtl = document.createElement('div');
    sizeCanvas(rtl);
    const rtlHandle = await renderCbzInto(await buildCbz(4), rtl, undefined, {
      preferenceStorage: pagedStorage({ direction: 'rtl', spread: 'single' }),
    });
    swipeCanvas(rtl, 200, 800, 'touch');
    await vi.waitFor(() => expect(rtlHandle.currentPage).toBe(2));
    clickCanvas(rtl, 800);
    expect(rtlHandle.currentPage).toBe(2);
    swipeCanvas(rtl, 800, 200, 'touch');
    await vi.waitFor(() => expect(rtlHandle.currentPage).toBe(1));
    await rtlHandle.destroy();
  });

  it('turns the page from a hidden-chrome edge tap and exposes RTL / auto spread chips', async () => {
    document.documentElement.lang = 'en';
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ direction: 'ltr', spread: 'auto' }),
    });

    expect(container.dataset.comicSpreadPref).toBe('auto');
    expect(container.querySelector('[aria-label="Auto"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('[aria-label="Right to left"]')).not.toBeNull();
    // RTL 方向徽标（ui-redesign §3.9）：LTR 默认不占位；切 RTL 后常显方向箭头。
    const directionBadge = container.querySelector<HTMLElement>('.lightink-reader-comic-direction');
    expect(directionBadge, 'comic direction badge node').not.toBeNull();
    expect(directionBadge!.hidden).toBe(true);
    handle.hideChrome();
    expect(container.dataset.comicChrome).toBe('hidden');
    clickCanvas(container, 950);
    expect(handle.currentPage).toBe(2);
    container.querySelector<HTMLButtonElement>('[aria-label="Right to left"]')!.click();
    expect(handle.preferences.direction).toBe('rtl');
    expect(directionBadge!.hidden).toBe(false);
    expect(directionBadge!.textContent).toContain('RTL');
    container.querySelector<HTMLButtonElement>('[aria-label="Single page"]')!.click();
    expect(handle.preferences.spread).toBe('single');
    await handle.destroy();
  });

  it('toggles the double-page spread offset from chrome and persists it per book', async () => {
    document.documentElement.lang = 'en';
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    };
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: storage,
      progressId: 'book-offset',
    });

    const offsetButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="Offset double-page spreads"]',
    )!;
    expect(offsetButton).not.toBeNull();
    expect(offsetButton.disabled).toBe(false);
    expect(offsetButton.getAttribute('aria-pressed')).toBe('false');
    // 默认封面独占：首页单独成跨页。
    expect(handle.preferences.spreadOffset).toBe(false);
    expect(visiblePageIndices(container)).toEqual(['0']);

    offsetButton.click();
    expect(handle.preferences.spreadOffset).toBe(true);
    expect(offsetButton.getAttribute('aria-pressed')).toBe('true');
    // 偏移后配对平移一页：封面与第二页同屏。
    expect(visiblePageIndices(container)).toEqual(['0', '1']);
    const bookKey = 'lightink.reader.comic.book.book-offset';
    expect(JSON.parse(values.get(bookKey) ?? '{}').spreadOffset).toBe(true);

    offsetButton.click();
    expect(handle.preferences.spreadOffset).toBe(false);
    expect(offsetButton.getAttribute('aria-pressed')).toBe('false');
    expect(visiblePageIndices(container)).toEqual(['0']);
    expect(JSON.parse(values.get(bookKey) ?? '{}').spreadOffset).toBe(false);

    // 仅解析后双页可用：切单页后禁用并视为未按下，切回双页恢复。
    container.querySelector<HTMLButtonElement>('[aria-label="Single page"]')!.click();
    expect(offsetButton.disabled).toBe(true);
    expect(offsetButton.getAttribute('aria-pressed')).toBe('false');
    container.querySelector<HTMLButtonElement>('[aria-label="Double page"]')!.click();
    expect(offsetButton.disabled).toBe(false);
    await handle.destroy();
  });

  it('restores the persisted spread offset when reopening the book', async () => {
    document.documentElement.lang = 'en';
    const values = new Map<string, string>([
      [
        'lightink.reader.comic.book.book-offset',
        JSON.stringify({
          mode: 'paged',
          direction: 'ltr',
          spread: 'double',
          fit: 'screen',
          cropMargins: false,
          spreadOffset: true,
        }),
      ],
    ]);
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    };
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: storage,
      progressId: 'book-offset',
    });

    expect(handle.preferences.spreadOffset).toBe(true);
    expect(
      container
        .querySelector<HTMLButtonElement>('[aria-label="Offset double-page spreads"]')
        ?.getAttribute('aria-pressed'),
    ).toBe('true');
    expect(visiblePageIndices(container)).toEqual(['0', '1']);
    await handle.destroy();
  });

  it('lands progress jumps on offset spread starts when spreadOffset is on', async () => {
    document.documentElement.lang = 'en';
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(5), container, undefined, {
      preferenceStorage: pagedStorage({ spread: 'double', spreadOffset: true }),
    });

    expect(handle.preferences.spreadOffset).toBe(true);
    expect(visiblePageIndices(container)).toEqual(['0', '1']);
    // 进度落点走偏移配对 [0,1][2,3][4]（reader-chrome-wiring goToProgress →
    // scrollToProgress 与其余路径同口径）：终点落第 5 页；若按裸 preferences
    // （coverAlone 未定义 = 封面独占）则是 [0][1,2][3,4]，终点落在第 4 页。
    handle.scrollToProgress(0);
    expect(handle.currentPage).toBe(1);
    handle.scrollToProgress(0.5);
    expect(handle.currentPage).toBe(3);
    handle.scrollToProgress(1);
    expect(handle.currentPage).toBe(5);
    await vi.waitFor(() => expect(visiblePageIndices(container)).toEqual(['4']));
    await handle.destroy();
  });

  it('resolves auto spread against the viewport before mapping progress to a page', async () => {
    document.documentElement.lang = 'en';
    const container = document.createElement('div');
    sizeCanvas(container, 1200, 700); // 横屏视口 → 'auto' 解析为双页
    const handle = await renderCbzInto(await buildCbz(5), container, undefined, {
      preferenceStorage: pagedStorage({ spread: 'auto', spreadOffset: true }),
    });

    expect(container.dataset.comicSpread).toBe('double');
    // 'auto' 先按视口解析再偏移配对 [0,1][2,3][4]：0.75 落第 3 页；0.85 落
    // 第 5 页（未解析口径退化成全单页，0.85 会先算到第 4 页——即使随后被
    // scrollToIndex 的 spreadStart 收敛也只到第 3 页，仍偏移整个跨页）。
    handle.scrollToProgress(0.75);
    expect(handle.currentPage).toBe(3);
    handle.scrollToProgress(0.85);
    expect(handle.currentPage).toBe(5);
    await vi.waitFor(() => expect(visiblePageIndices(container)).toEqual(['4']));
    await handle.destroy();
  });

  it('does not treat a scale-1 strip swipe as a page turn', async () => {
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ mode: 'strip' }),
    });
    expect(handle.preferences.mode).toBe('strip');
    swipeCanvas(container, 800, 200, 'touch');
    expect(handle.currentPage).toBe(1);
    swipeCanvas(container, 200, 800, 'touch');
    expect(handle.currentPage).toBe(1);
    pinchByPointers(container, true);
    expect(readComicScale(container)).toBeGreaterThan(1);
    expect(handle.currentPage).toBe(1);
    zoomByDoubleClick(container);
    expect(readComicScale(container)).toBeCloseTo(1, 3);
    expect(handle.currentPage).toBe(1);
    await handle.destroy();
  });

  it('stacks strip pages at content height and lets the wheel scroll', async () => {
    Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', {
      configurable: true,
      get: () => 200,
    });
    Object.defineProperty(HTMLImageElement.prototype, 'naturalHeight', {
      configurable: true,
      get: () => 500,
    });
    const container = document.createElement('div');
    Object.defineProperty(container, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ left: 0, top: 0, width: 1000, height: 800, right: 1000, bottom: 800 }),
    });
    const handle = await renderCbzInto(await buildCbz(3), container, undefined, {
      cacheBudgetBytes: 96,
      preferenceStorage: legacyVerticalStorage,
    });

    expect(container.dataset.comicMode).toBe('strip');
    expect(handle.preferences.fit).toBe('width');
    const slots = Array.from(container.querySelectorAll<HTMLElement>('.lightink-reader-cbz-slot'));
    expect(slots).toHaveLength(3);
    expect(slots.every((slot) => !slot.hidden)).toBe(true);
    expect(slots.every((slot) => slot.style.height !== '100%' && !slot.style.flex.includes('100%'))).toBe(
      true,
    );
    await vi.waitFor(() => {
      expect(slots[0]?.style.aspectRatio).toBe('200 / 500');
    });
    const before = handle.currentPage;
    const wheel = new WheelEvent('wheel', {
      deltaY: 80,
      bubbles: true,
      cancelable: true,
    });
    expect(container.dispatchEvent(wheel)).toBe(true);
    expect(handle.currentPage).toBe(before);
    await handle.destroy();
  });

  it('sizes original pages to natural pixels inside a fixed canvas', async () => {
    Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', {
      configurable: true,
      get: () => 2400,
    });
    Object.defineProperty(HTMLImageElement.prototype, 'naturalHeight', {
      configurable: true,
      get: () => 3600,
    });
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(2), container, undefined, {
      preferenceStorage: pagedStorage({ fit: 'original' }),
    });

    expect(container.style.height).toBe('100%');
    expect(container.style.overflow).toBe('hidden');
    expect(container.style.padding).toBe('');
    const pages = comicSurface(container);
    expect(pages.style.overflow).toBe('auto');
    const slot = container.querySelector<HTMLElement>('.lightink-reader-cbz-slot');
    expect(slot).not.toBeNull();
    expect(slot!.style.getPropertyValue('--lightink-comic-natural-width')).toBe('2400px');
    expect(slot!.style.getPropertyValue('--lightink-comic-natural-height')).toBe('3600px');
    const image = slot!.querySelector<HTMLElement>('.lightink-reader-page');
    expect(image?.style.objectFit).toBe('none');
    expect(image?.style.width).toBe('var(--lightink-comic-natural-width, auto)');
    expect(image?.style.height).toBe('var(--lightink-comic-natural-height, auto)');
    await handle.destroy();
  });

  it('cycles paged screen, width, height, and original, and keeps strip on width', async () => {
    document.documentElement.lang = 'en';
    const container = document.createElement('div');
    const handle = await renderCbzInto(await buildCbz(3), container, undefined, {
      preferenceStorage: pagedStorage({ fit: 'screen' }),
    });

    expect(handle.preferences.fit).toBe('screen');
    expect(container.dataset.comicFit).toBe('screen');
    const fit = container.querySelector<HTMLButtonElement>('[aria-label="Fit screen"]')!;
    expect(fit.hasAttribute('aria-pressed')).toBe(false);
    const cycle = [
      ['width', 'Fit width'],
      ['height', 'Fit height'],
      ['original', 'Original size'],
      ['screen', 'Fit screen'],
    ] as const;
    for (const [value, label] of cycle) {
      fit.click();
      expect(handle.preferences.fit).toBe(value);
      expect(container.dataset.comicFit).toBe(value);
      expect(fit.getAttribute('aria-label')).toBe(label);
    }

    expect(handle.preferences.cropMargins).toBe(false);
    expect(container.dataset.comicCropMargins).toBe('false');
    expect(container.querySelector('[data-comic-cropped="true"]')).toBeNull();
    const crop = container.querySelector<HTMLButtonElement>('[aria-label="Crop margins"]')!;
    crop.click();
    expect(handle.preferences.cropMargins).toBe(true);
    expect(container.dataset.comicCropMargins).toBe('true');
    expect(crop.getAttribute('aria-pressed')).toBe('true');
    crop.click();
    expect(handle.preferences.cropMargins).toBe(false);
    expect(container.dataset.comicCropMargins).toBe('false');

    handle.setPreferences({ fit: 'original' });
    container.querySelector<HTMLButtonElement>('button[aria-label="Continuous strip"]')!.click();
    expect(handle.preferences.mode).toBe('strip');
    expect(handle.preferences.fit).toBe('width');
    expect(container.dataset.comicFit).toBe('width');
    await handle.destroy();
  });

  it('double-click zooms so edge taps do not turn the page until fit is restored', async () => {
    document.documentElement.lang = 'en';
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage(),
    });

    expect(handle.currentPage).toBe(1);
    expect(readComicScale(container)).toBeCloseTo(1, 3);
    zoomByDoubleClick(container);
    expect(readComicScale(container)).toBeGreaterThan(1);
    clickCanvas(container, 950);
    expect(handle.currentPage).toBe(1);
    dragCanvas(container, 'mouse');
    expect(handle.currentPage).toBe(1);
    const pan = readComicPan(container);
    expect(pan.x).toBeLessThan(0);
    expect(pan.y).toBeLessThan(0);
    const surface = comicSurface(container);
    pointerOn(surface, 'pointerdown', {
      pointerId: 1,
      pointerType: 'mouse',
      buttons: 1,
      clientX: 500,
      clientY: 400,
    });
    pointerOn(surface, 'pointermove', {
      pointerId: 1,
      pointerType: 'mouse',
      buttons: 1,
      clientX: 4000,
      clientY: 3000,
    });
    pointerOn(surface, 'pointerup', {
      pointerId: 1,
      pointerType: 'mouse',
      clientX: 4000,
      clientY: 3000,
    });
    const over = readComicPan(container);
    expect(over.x).toBe(0);
    expect(over.y).toBe(0);
    handle.adjustZoom('in');
    expect(readComicScale(container)).toBeGreaterThan(1);
    handle.adjustZoom('reset');
    expect(readComicScale(container)).toBeCloseTo(1, 3);
    clickCanvas(container, 950);
    expect(handle.currentPage).toBe(2);
    await handle.destroy();
  });

  it('pinch-zooms on touch pointers and pans without turning the page', async () => {
    document.documentElement.lang = 'en';
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage(),
    });

    pinchByPointers(container, true);
    expect(readComicScale(container)).toBeGreaterThan(1);
    const page = handle.currentPage;
    dragCanvas(container, 'touch');
    expect(handle.currentPage).toBe(page);
    const pan = readComicPan(container);
    expect(Math.abs(pan.x) + Math.abs(pan.y)).toBeGreaterThan(0);
    clickCanvas(container, 50);
    expect(handle.currentPage).toBe(page);

    pinchByPointers(container, false);
    expect(readComicScale(container)).toBeCloseTo(1, 3);
    clickCanvas(container, 950);
    expect(handle.currentPage).toBe(page + 1);
    await handle.destroy();
  });

  it('zooms with a modifier wheel in paged mode without advancing', async () => {
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(3), container, undefined, {
      preferenceStorage: pagedStorage(),
    });

    const wheel = new WheelEvent('wheel', {
      deltaY: -120,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    container.dispatchEvent(wheel);
    expect(handle.currentPage).toBe(1);
    expect(readComicScale(container)).toBeGreaterThan(1);
    await handle.destroy();
  });

  it('resets zoom when the reading mode changes', async () => {
    document.documentElement.lang = 'en';
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(3), container, undefined, {
      preferenceStorage: pagedStorage(),
    });

    zoomByDoubleClick(container);
    expect(readComicScale(container)).toBeGreaterThan(1);
    container.querySelector<HTMLButtonElement>('button[aria-label="Continuous strip"]')!.click();
    expect(readComicScale(container)).toBeCloseTo(1, 3);
    container.querySelector<HTMLButtonElement>('button[aria-label="Horizontal pages"]')!.click();
    expect(readComicScale(container)).toBeCloseTo(1, 3);
    clickCanvas(container, 950);
    expect(handle.currentPage).toBe(2);
    await handle.destroy();
  });

  it('leaves paged double-spread slot width to CSS pairing for screen and width fit', async () => {
    document.documentElement.lang = 'en';
    const container = document.createElement('div');
    const handle = await renderCbzInto(await buildCbz(5), container, undefined, {
      preferenceStorage: pagedStorage({ spread: 'double', fit: 'screen' }),
    });

    expect(handle.nextPage()).toBe(true);
    await vi.waitFor(() => {
      expect(container.dataset.comicVisible).toBe('2');
      expect(visiblePageIndices(container)).toEqual(['1', '2']);
    });
    const paired = (): HTMLElement[] =>
      Array.from(container.querySelectorAll<HTMLElement>('.lightink-reader-cbz-slot')).filter(
        (slot) => !slot.hidden,
      );
    for (const slot of paired()) {
      expect(slot.style.width).toBe('');
      expect(slot.style.maxWidth).toBe('');
    }

    container.querySelector<HTMLButtonElement>('[aria-label="Fit screen"]')!.click();
    expect(handle.preferences.fit).toBe('width');
    expect(container.dataset.comicFit).toBe('width');
    expect(container.dataset.comicVisible).toBe('2');
    for (const slot of paired()) {
      expect(slot.style.width).toBe('');
      expect(slot.style.maxWidth).toBe('');
    }
    await handle.destroy();
  });

  it('completes paging, fit, jump, and zoom with only mouse input', async () => {
    document.documentElement.lang = 'en';
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ fit: 'screen' }),
    });

    clickCanvas(container, 950);
    expect(handle.currentPage).toBe(2);
    container.querySelector<HTMLButtonElement>('button[aria-label="Fit screen"]')!.click();
    expect(handle.preferences.fit).toBe('width');
    container.querySelector<HTMLButtonElement>('button[aria-label="Double page"]')!.click();
    expect(handle.preferences.spread).toBe('double');
    const slider = container.querySelector<HTMLInputElement>('.lightink-reader-comic-slider')!;
    expect(slider.max).toBe('3');
    slider.value = '3';
    slider.dispatchEvent(new Event('input'));
    expect(handle.currentPage).toBe(4);
    zoomByDoubleClick(container);
    expect(readComicScale(container)).toBeGreaterThan(1);
    dragCanvas(container, 'mouse');
    expect(handle.currentPage).toBe(4);
    await handle.destroy();
  });

  it('completes paging, mode, jump, and zoom with only touch and no hover', async () => {
    document.documentElement.lang = 'en';
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage(),
    });

    clickCanvas(container, 500);
    expect(container.dataset.comicChrome).toBe('hidden');
    pointerOn(container, 'pointermove', {
      pointerId: 1,
      pointerType: 'touch',
      clientX: 500,
      clientY: 20,
    });
    expect(container.dataset.comicChrome).toBe('hidden');
    clickCanvas(container, 500);
    expect(container.dataset.comicChrome).toBe('visible');

    clickCanvas(container, 950);
    expect(handle.currentPage).toBe(2);
    container.querySelector<HTMLButtonElement>('button[aria-label="Continuous strip"]')!.click();
    expect(handle.preferences.mode).toBe('strip');
    container.querySelector<HTMLButtonElement>('button[aria-label="Horizontal pages"]')!.click();
    expect(handle.preferences.mode).toBe('paged');
    const slider = container.querySelector<HTMLInputElement>('.lightink-reader-comic-slider')!;
    slider.value = '3';
    slider.dispatchEvent(new Event('input'));
    expect(handle.currentPage).toBe(3);

    pinchByPointers(container, true);
    expect(readComicScale(container)).toBeGreaterThan(1);
    const page = handle.currentPage;
    dragCanvas(container, 'touch');
    expect(handle.currentPage).toBe(page);
    await handle.destroy();
  });
});

describe('CBZ zoom render quality (R3)', () => {
  /**
   * R3（ADR-4 修订版）：放大提交点把可见页的布局尺寸钉到放大后的视觉尺寸
   * （fit 盒 × viewScale），pagesRoot transform 退化为纯平移——布局尺寸即
   * 位图栅格分辨率。stub 返回恒定 rect（= 提交倍数下的视觉盒）使提交 Δ=0，
   * 断言确定。scrollWidth/scrollHeight 按真实居中 flex 语义建模：内容溢出
   * 只计入尾侧（(视口+内容)/2，非对称），未钉住内容 = width/2，钉住后 =
   * 钉住内联盒——对称溢出的旧 stub 会掩盖钉住态内容范围的低估。
   */
  function stubZoomGeometry(
    container: HTMLElement,
    width: number,
    height: number,
  ): void {
    const slots = Array.from(container.querySelectorAll<HTMLElement>('.lightink-reader-cbz-slot'));
    for (const slot of slots) {
      Object.defineProperty(slot, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({ left: 0, top: 0, width, height, right: width, bottom: height }),
      });
    }
    const surface = comicSurface(container);
    const contentExtent = (): { width: number; height: number } => {
      const pinned = slots.find((slot) => !slot.hidden && slot.style.width !== '');
      const pinnedWidth = Number.parseFloat(pinned?.style.width ?? '');
      const pinnedHeight = Number.parseFloat(pinned?.style.height ?? '');
      return {
        width: Number.isFinite(pinnedWidth) ? pinnedWidth : width / 2,
        height: Number.isFinite(pinnedHeight) ? pinnedHeight : height / 2,
      };
    };
    const viewportWidth = 1000;
    const viewportHeight = 800;
    Object.defineProperty(surface, 'scrollWidth', {
      configurable: true,
      get: () => Math.max(viewportWidth, (viewportWidth + contentExtent().width) / 2),
    });
    Object.defineProperty(surface, 'scrollHeight', {
      configurable: true,
      get: () => Math.max(viewportHeight, (viewportHeight + contentExtent().height) / 2),
    });
  }

  function firstVisibleSlot(container: HTMLElement): HTMLElement {
    return container.querySelector<HTMLElement>('.lightink-reader-cbz-slot:not([hidden])')!;
  }

  afterEach(() => {
    cropScanResult.insets = null;
  });

  it('pins the visible page render box to the zoomed size and pans without rescaling', async () => {
    document.documentElement.lang = 'en';
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage(),
    });
    const slot = firstVisibleSlot(container);
    // scale=1 默认路径：槽宽/高/flex/max 全部交给既有 fit CSS，逐字节保持现状。
    expect(slot.style.width).toBe('');
    expect(slot.style.height).toBe('');
    expect(slot.style.flex).toBe('');
    expect(slot.style.maxWidth).toBe('');
    expect(slot.style.maxHeight).toBe('');

    stubZoomGeometry(container, 1600, 1200);
    zoomByDoubleClick(container);
    expect(readComicScale(container)).toBeGreaterThan(1);
    // 提交点：放大倍数直接进入可见页布局尺寸（fit 800×600 × 2 → 1600×1200）。
    expect(slot.style.width).toBe('1600px');
    expect(slot.style.height).toBe('1200px');
    expect(slot.style.flex).toBe('0 0 auto'); // flex:none 的 CSSOM 序列化
    expect(slot.style.maxWidth).toBe('none');
    expect(slot.style.maxHeight).toBe('none');
    // 布局承担放大：inline transform 只剩平移；缩放语义变量/dataset 不变。
    const surface = comicSurface(container);
    expect(surface.style.transform).not.toContain('scale');
    expect(surface.dataset.comicScale).toBe('2');
    expect(container.dataset.comicZoomed).toBe('true');

    // 钉住态下平移：仍走既有 pan 数学，clamp 用钉住前记录的内容范围
    // （fit=screen 内容铺满视口 → 1000×800），完整范围 [-1000,0]/[-800,0]
    // 内的 -120/-70 原样保留，不被钉住态的低估 scroll 夹回。
    dragCanvas(container, 'mouse');
    const pan = readComicPan(container);
    expect(pan.x).toBeCloseTo(-620, 3);
    expect(pan.y).toBeCloseTo(-470, 3);
    expect(surface.style.transform).not.toContain('scale');

    // 退出放大：恢复原尺寸与 transform 形态（逐字节回到现状）。
    zoomByDoubleClick(container);
    expect(readComicScale(container)).toBeCloseTo(1, 3);
    expect(slot.style.width).toBe('');
    expect(slot.style.height).toBe('');
    expect(slot.style.flex).toBe('');
    expect(slot.style.maxWidth).toBe('');
    expect(slot.style.maxHeight).toBe('');
    expect(surface.style.transform).toBe('');
    expect(surface.dataset.comicScale).toBe('1');
    await handle.destroy();
  });

  it('raises the render box only at pinch settle, not per pinch move', async () => {
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage(),
    });
    const slot = firstVisibleSlot(container);
    stubZoomGeometry(container, 1600, 1200);
    const surface = comicSurface(container);
    pointerOn(surface, 'pointerdown', {
      pointerId: 1,
      pointerType: 'touch',
      clientX: 400,
      clientY: 400,
    });
    pointerOn(surface, 'pointerdown', {
      pointerId: 2,
      pointerType: 'touch',
      clientX: 560,
      clientY: 400,
    });
    pointerOn(surface, 'pointermove', {
      pointerId: 2,
      pointerType: 'touch',
      clientX: 720,
      clientY: 400,
    });
    expect(readComicScale(container)).toBeGreaterThan(1);
    // 捏合进行中：不逐帧重栅格——布局尺寸未动，transform 仍承担缩放。
    expect(slot.style.width).toBe('');
    expect(surface.style.transform).toContain('scale');
    // 松指（捏合结束）：settle 提交，布局尺寸承接放大。
    pointerOn(surface, 'pointerup', {
      pointerId: 2,
      pointerType: 'touch',
      clientX: 720,
      clientY: 400,
    });
    expect(slot.style.width).toBe('1600px');
    expect(surface.style.transform).not.toContain('scale');
    pointerOn(surface, 'pointerup', {
      pointerId: 1,
      pointerType: 'touch',
      clientX: 400,
      clientY: 400,
    });
    expect(slot.style.width).toBe('1600px');
    await handle.destroy();
  });

  it('keeps the 8192 device-pixel paint budget at the higher zoom sizes', async () => {
    const originalDpr = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
    try {
      Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 1 });
      const wide = document.createElement('div');
      sizeCanvas(wide);
      const wideHandle = await renderCbzInto(await buildCbz(4), wide, undefined, {
        preferenceStorage: pagedStorage(),
      });
      stubZoomGeometry(wide, 9000, 7200);
      zoomByDoubleClick(wide);
      expect(readComicScale(wide)).toBeGreaterThan(1);
      // 视觉 9000px > 8192 设备像素预算（dpr 1）：拒绝钉住，维持 transform 缩放。
      expect(firstVisibleSlot(wide).style.width).toBe('');
      expect(comicSurface(wide).style.transform).toContain('scale');
      await wideHandle.destroy();

      Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 2 });
      const retina = document.createElement('div');
      sizeCanvas(retina);
      const retinaHandle = await renderCbzInto(await buildCbz(4), retina, undefined, {
        preferenceStorage: pagedStorage(),
      });
      stubZoomGeometry(retina, 5000, 4000);
      zoomByDoubleClick(retina);
      expect(readComicScale(retina)).toBeGreaterThan(1);
      // dpr 2：预算折半为 4096 css px，5000px 同样拒绝钉住。
      expect(firstVisibleSlot(retina).style.width).toBe('');
      expect(comicSurface(retina).style.transform).toContain('scale');
      await retinaHandle.destroy();
    } finally {
      if (originalDpr === undefined) {
        Reflect.deleteProperty(window, 'devicePixelRatio');
      } else {
        Object.defineProperty(window, 'devicePixelRatio', originalDpr);
      }
    }
  });

  it('scales the natural-size custom properties of original-fit pages while pinned', async () => {
    Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', {
      configurable: true,
      get: () => 2400,
    });
    Object.defineProperty(HTMLImageElement.prototype, 'naturalHeight', {
      configurable: true,
      get: () => 3600,
    });
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(2), container, undefined, {
      preferenceStorage: pagedStorage({ fit: 'original' }),
    });
    const slot = firstVisibleSlot(container);
    await vi.waitFor(() => {
      expect(slot.style.getPropertyValue('--lightink-comic-natural-width')).toBe('2400px');
      expect(slot.style.getPropertyValue('--lightink-comic-natural-height')).toBe('3600px');
    });
    stubZoomGeometry(container, 1600, 1200);
    zoomByDoubleClick(container);
    expect(readComicScale(container)).toBeGreaterThan(1);
    // 原图档的 img 宽高来自 natural 变量：钉住时按放大倍数同步放大。
    expect(slot.style.getPropertyValue('--lightink-comic-natural-width')).toBe('4800px');
    expect(slot.style.getPropertyValue('--lightink-comic-natural-height')).toBe('7200px');
    expect(slot.style.width).toBe('1600px');
    zoomByDoubleClick(container);
    expect(readComicScale(container)).toBeCloseTo(1, 3);
    expect(slot.style.getPropertyValue('--lightink-comic-natural-width')).toBe('2400px');
    expect(slot.style.getPropertyValue('--lightink-comic-natural-height')).toBe('3600px');
    expect(slot.style.width).toBe('');
    await handle.destroy();
  });

  it('keeps the pinned pan range equal to the unpinned range under centered overflow', async () => {
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage(),
    });
    stubZoomGeometry(container, 1600, 1200);
    const surface = comicSurface(container);
    // 聚焦起始半屏（x=350 → viewX=-350）：提交点不得因钉住态低估的内容
    // 范围发生跳动（fit=screen 内容铺满视口 1000×800，范围 [-1000,0]/
    // [-800,0] 与未钉住态一致）。
    surface.dispatchEvent(
      new MouseEvent('dblclick', { clientX: 350, clientY: 400, bubbles: true }),
    );
    expect(readComicScale(container)).toBeGreaterThan(1);
    const atCommit = readComicPan(container);
    expect(atCommit.x).toBeCloseTo(-350, 3);
    expect(atCommit.y).toBeCloseTo(-400, 3);
    // 布局级栅格化仍在（钉住未因范围修正被放弃）。
    expect(firstVisibleSlot(container).style.width).toBe('1600px');
    // 大幅左拖：起始侧可达完整范围下沿 -1000，而不是被低估范围夹回。
    pointerOn(surface, 'pointerdown', {
      pointerId: 1,
      pointerType: 'mouse',
      buttons: 1,
      clientX: 500,
      clientY: 400,
    });
    pointerOn(surface, 'pointermove', {
      pointerId: 1,
      pointerType: 'mouse',
      buttons: 1,
      clientX: -2000,
      clientY: 400,
    });
    expect(readComicPan(container).x).toBeCloseTo(-1000, 3);
    pointerOn(surface, 'pointerup', {
      pointerId: 1,
      pointerType: 'mouse',
      buttons: 1,
      clientX: -2000,
      clientY: 400,
    });
    await handle.destroy();
  });

  it('refuses the pin entirely when a visible double-spread half is unmeasurable', async () => {
    document.documentElement.lang = 'en';
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ spread: 'double' }),
    });
    expect(handle.nextPage()).toBe(true);
    await vi.waitFor(() => expect(visiblePageIndices(container)).toEqual(['1', '2']));
    const slots = Array.from(container.querySelectorAll<HTMLElement>('.lightink-reader-cbz-slot'));
    const materialized = slots.find((slot) => slot.dataset.pageIndex === '1')!;
    const collapsed = slots.find((slot) => slot.dataset.pageIndex === '2')!;
    await vi.waitFor(() => expect(materialized.querySelector('img')).not.toBeNull());
    // 只有已物化半页可测（1600×1200）；另一半保持 jsdom 零盒，模拟
    // fit-width/fit-original 双页 spread 未物化槽 height:auto 塌缩为零盒。
    Object.defineProperty(materialized, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ left: 0, top: 0, width: 1600, height: 1200, right: 1600, bottom: 1200 }),
    });
    zoomByDoubleClick(container);
    expect(readComicScale(container)).toBeGreaterThan(1);
    // 全有或全无（与 8192 预算守卫同语义）：任一可见槽不可测即整体拒绝
    // 钉住，保留 transform 缩放路径——晚物化的半页不会以 1× 渲染在
    // 放大槽旁形成混合倍率。
    expect(materialized.style.width).toBe('');
    expect(collapsed.style.width).toBe('');
    expect(comicSurface(container).style.transform).toContain('scale');
    await handle.destroy();
  });

  it('keeps crop-rewritten natural vars when unpinning after a mid-pin crop scan', async () => {
    document.documentElement.lang = 'en';
    Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', {
      configurable: true,
      get: () => 2400,
    });
    Object.defineProperty(HTMLImageElement.prototype, 'naturalHeight', {
      configurable: true,
      get: () => 3600,
    });
    // 裁掉上/下 10%、左/右 5%：cropped 基线 = 2160×2880（2400×3600 × 0.9/0.8）。
    cropScanResult.insets = { top: 0.1, right: 0.05, bottom: 0.1, left: 0.05 };
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(2), container, undefined, {
      preferenceStorage: pagedStorage({ fit: 'original' }),
    });
    const slot = firstVisibleSlot(container);
    await vi.waitFor(() => {
      expect(slot.style.getPropertyValue('--lightink-comic-natural-width')).toBe('2400px');
      expect(slot.style.getPropertyValue('--lightink-comic-natural-height')).toBe('3600px');
    });
    stubZoomGeometry(container, 1600, 1200);
    zoomByDoubleClick(container);
    expect(readComicScale(container)).toBeGreaterThan(1);
    expect(slot.style.getPropertyValue('--lightink-comic-natural-width')).toBe('4800px');
    // 钉住期间开启裁边（crop-only 补丁不退出放大）：扫描完成后
    // applySlotWidth 重写基线为裁边值，repin 再放大到 4320/5760。
    container.querySelector<HTMLButtonElement>('[aria-label="Crop margins"]')!.click();
    await vi.waitFor(() => {
      expect(slot.style.getPropertyValue('--lightink-comic-natural-width')).toBe('4320px');
      expect(slot.style.getPropertyValue('--lightink-comic-natural-height')).toBe('5760px');
    });
    // 退出放大：解钉恢复裁边后的未缩放基线，而不是钉住前记录的旧值
    //（旧值会丢掉裁边显示）。
    zoomByDoubleClick(container);
    expect(readComicScale(container)).toBeCloseTo(1, 3);
    expect(slot.style.getPropertyValue('--lightink-comic-natural-width')).toBe('2160px');
    expect(slot.style.getPropertyValue('--lightink-comic-natural-height')).toBe('2880px');
    expect(slot.style.width).toBe('');
    await handle.destroy();
  });

  it('leaves strip-mode zoom on the transform path', async () => {
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ mode: 'strip' }),
    });
    const slots = Array.from(container.querySelectorAll<HTMLElement>('.lightink-reader-cbz-slot'));
    // strip 的 fit 内联样式是现状基线：放大前后必须逐字节不变。快照取
    // cssText 全量内联（钉住路径可能写 width/height/flex/max-* 与 natural
    // 变量），任何一条泄漏都会被捕捉，而不只 width/flex。
    const before = slots.map((slot) => slot.style.cssText);
    stubZoomGeometry(container, 1600, 1200);
    pinchByPointers(container, true);
    expect(readComicScale(container)).toBeGreaterThan(1);
    expect(slots.map((slot) => slot.style.cssText)).toEqual(before);
    expect(comicSurface(container).style.transform).toContain('scale');
    await handle.destroy();
  });
});

function androidTauriHost(
  extras: SystemBarsHost = {},
): Window & SystemBarsHost {
  return { __TAURI_INTERNALS__: {}, ...extras } as unknown as Window & SystemBarsHost;
}

describe('CBZ drag-to-turn gesture (T1)', () => {
  it('tracks the drag with a rAF-coalesced transform and reveals the adjacent spread', async () => {
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ direction: 'ltr', spread: 'single' }),
    });
    const frames = fakeFrames();
    try {
      const neighbor = container.querySelector<HTMLElement>('[data-page-index="1"]')!;
      expect(neighbor.hidden).toBe(true);

      touchDragTo(container, 800, 700);
      // rAF 合并：帧提交前不产生任何 transform 写。
      expect(readComicDragTranslateX(container)).toBeNull();
      // 进入拖动态即取消相邻 spread 的 [hidden] 并布局为右侧横向邻居。
      expect(neighbor.hidden).toBe(false);
      expect(neighbor.classList.contains('lightink-comic-drag-neighbor')).toBe(true);
      expect(neighbor.style.left).toBe('100%');
      expect(neighbor.style.width).toBe('100%');

      frames.flush();
      expect(readComicDragTranslateX(container)).toBe(-100);
      // 裁切在视口宿主：被平移的轨道必须 overflow:visible，否则邻居被裁成半屏黑。
      expect(container.dataset.comicDragTurn).toBe('true');
      expect(comicSurface(container).style.overflow).toBe('visible');
      expect(container.style.overflow).toBe('hidden');

      pointerOn(container, 'pointermove', {
        pointerId: 1,
        pointerType: 'touch',
        buttons: 1,
        clientX: 500,
        clientY: 400,
      });
      expect(readComicDragTranslateX(container)).toBe(-100); // 帧内旧值
      frames.flush();
      expect(readComicDragTranslateX(container)).toBe(-300);
      expect(handle.currentPage).toBe(1); // 未松手不翻页

      pointerOn(container, 'pointerup', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 500,
        clientY: 400,
      });
      await handle.destroy();
    } finally {
      frames.restore();
    }
  });

  it('never enters the drag state for mouse pointers', async () => {
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ direction: 'ltr', spread: 'single' }),
    });
    const frames = fakeFrames();
    try {
      swipeCanvas(container, 800, 200, 'mouse');
      frames.flush();
      expect(readComicDragTranslateX(container)).toBeNull();
      expect(comicSurface(container).style.position).toBe('');
      const neighbor = container.querySelector<HTMLElement>('[data-page-index="1"]')!;
      expect(neighbor.hidden).toBe(true);
      expect(neighbor.classList.contains('lightink-comic-drag-neighbor')).toBe(false);
      expect(handle.currentPage).toBe(1);
      await handle.destroy();
    } finally {
      frames.restore();
    }
  });

  it('never enters the drag state in strip mode', async () => {
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ mode: 'strip' }),
    });
    const frames = fakeFrames();
    try {
      touchDragTo(container, 800, 200);
      frames.flush();
      expect(readComicDragTranslateX(container)).toBeNull();
      const slots = container.querySelectorAll<HTMLElement>('.lightink-reader-cbz-slot');
      for (const slot of slots) {
        expect(slot.classList.contains('lightink-comic-drag-neighbor')).toBe(false);
      }
      expect(handle.currentPage).toBe(1);
      pointerOn(container, 'pointerup', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 200,
        clientY: 400,
      });
      expect(handle.currentPage).toBe(1);
      await handle.destroy();
    } finally {
      frames.restore();
    }
  });

  it('commits a past-threshold release with an eased continuation from the drag offset', async () => {
    const updates: Array<() => void> = [];
    const finishedResolvers: Array<() => void> = [];
    const doc = document as Document & { startViewTransition?: unknown };
    doc.startViewTransition = ((update: () => void) => {
      updates.push(update);
      update();
      return {
        finished: new Promise<void>((resolve) => finishedResolvers.push(resolve)),
        skipTransition: () => undefined,
      };
    }) as unknown as Document['startViewTransition'];
    try {
      const container = document.createElement('div');
      sizeCanvas(container);
      const onPageChange = vi.fn();
      const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
        preferenceStorage: pagedStorage({ direction: 'ltr', spread: 'single' }),
        onPageChange,
      });
      // 预取就绪后提交路径无 decode hold，落位断言确定。
      await vi.waitFor(() =>
        expect(container.querySelector('[data-page-index="1"] img')).not.toBeNull(),
      );
      const frames = fakeFrames();
      const clock = controllableClock();
      try {
        touchDragTo(container, 800, 500); // dx=-300，远过提交阈 48
        frames.flush();
        expect(readComicDragTranslateX(container)).toBe(-300);

        pointerOn(container, 'pointerup', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 500,
          clientY: 400,
        });
        expect(handle.currentPage).toBe(1); // 提交发生在缓动完成后

        clock.set(10); // 首帧即须越过拖动偏移：从 0 重启的回退实现此处仅 ~-186
        frames.flush();
        const early = readComicDragTranslateX(container);
        expect(early).not.toBeNull();
        expect(early!).toBeLessThan(-300);
        expect(handle.currentPage).toBe(1); // 缓动中尚未提交

        clock.set(100); // 半程：从当前拖动偏移继续向 -1000（视口宽）
        frames.flush();
        const mid = readComicDragTranslateX(container);
        expect(mid).not.toBeNull();
        expect(mid!).toBeLessThan(-300);
        expect(mid!).toBeGreaterThan(-1000);
        expect(handle.currentPage).toBe(1); // 缓动中尚未提交

        clock.set(250);
        frames.flush();
        expect(handle.currentPage).toBe(2);
        // A3（P1）：拖动提交与 scrollToIndex 同契约触发换页回调，
        // 否则进度持久化与外层阅读器状态停留在旧页。
        expect(onPageChange).toHaveBeenCalledTimes(1);
        // 拖动提交不走 View Transition：跟手已有实时帧。
        expect(updates).toHaveLength(0);
        // 落位后无残留：transform 清零、旧 spread 隐藏、邻居槽回常规流。
        expect(readComicDragTranslateX(container)).toBeNull();
        const landed = container.querySelector<HTMLElement>('[data-page-index="1"]')!;
        expect(landed.hidden).toBe(false);
        expect(landed.classList.contains('lightink-comic-drag-neighbor')).toBe(false);
        expect(landed.style.left).toBe('');
        expect(container.querySelector<HTMLElement>('[data-page-index="0"]')!.hidden).toBe(
          true,
        );
        await handle.destroy();
      } finally {
        frames.restore();
        clock.restore();
      }
    } finally {
      Reflect.deleteProperty(document, 'startViewTransition');
    }
  });

  it('bounces back below the release threshold and restores the neighbor hidden state', async () => {
    const container = document.createElement('div');
    sizeCanvas(container);
    const onPageChange = vi.fn();
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ direction: 'ltr', spread: 'single' }),
      onPageChange,
    });
    const frames = fakeFrames();
    const clock = controllableClock();
    try {
      touchDragTo(container, 800, 755); // dx=-45：过 slop(40)，未过提交阈(48)
      frames.flush();
      expect(readComicDragTranslateX(container)).toBe(-45);

      pointerOn(container, 'pointerup', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 755,
        clientY: 400,
      });
      clock.set(250);
      frames.flush();
      expect(handle.currentPage).toBe(1);
      expect(onPageChange).not.toHaveBeenCalled(); // 回弹不换页：无回调
      expect(readComicDragTranslateX(container)).toBeNull(); // transform 归零
      const neighbor = container.querySelector<HTMLElement>('[data-page-index="1"]')!;
      expect(neighbor.hidden).toBe(true);
      expect(neighbor.classList.contains('lightink-comic-drag-neighbor')).toBe(false);
      expect(container.querySelector<HTMLElement>('[data-page-index="0"]')!.hidden).toBe(
        false,
      );
      await handle.destroy();
    } finally {
      frames.restore();
      clock.restore();
    }
  });

  it('turns on a fast small-displacement flick via the velocity threshold', async () => {
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ direction: 'ltr', spread: 'single' }),
    });
    await vi.waitFor(() =>
      expect(container.querySelector('[data-page-index="1"] img')).not.toBeNull(),
    );
    const frames = fakeFrames();
    const clock = controllableClock();
    try {
      clock.set(0);
      pointerOn(container, 'pointerdown', {
        pointerId: 1,
        pointerType: 'touch',
        buttons: 1,
        clientX: 800,
        clientY: 400,
      });
      clock.set(4);
      pointerOn(container, 'pointermove', {
        pointerId: 1,
        pointerType: 'touch',
        buttons: 1,
        clientX: 760, // dx=-40：刚过 slop 进入拖动态
        clientY: 400,
      });
      clock.set(8);
      pointerOn(container, 'pointermove', {
        pointerId: 1,
        pointerType: 'touch',
        buttons: 1,
        clientX: 757, // dx=-43 < 48，速度 (-43+40)/4ms = -0.75px/ms
        clientY: 400,
      });
      frames.flush();
      expect(readComicDragTranslateX(container)).toBe(-43);
      pointerOn(container, 'pointerup', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 757,
        clientY: 400,
      });
      clock.set(250);
      frames.flush();
      expect(handle.currentPage).toBe(2); // 位移未过阈但速度过阈
      expect(readComicDragTranslateX(container)).toBeNull();
      await handle.destroy();
    } finally {
      frames.restore();
      clock.restore();
    }
  });

  it('abandons the drag when a second pointer lands, handing over to pinch', async () => {
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ direction: 'ltr', spread: 'single' }),
    });
    const frames = fakeFrames();
    try {
      touchDragTo(container, 800, 700);
      frames.flush();
      expect(readComicDragTranslateX(container)).toBe(-100);

      pointerOn(container, 'pointerdown', {
        pointerId: 2,
        pointerType: 'touch',
        buttons: 1,
        clientX: 400,
        clientY: 400,
      });
      // 第二指落下瞬间：拖动残留全部清理，无可见偏移。
      expect(readComicDragTranslateX(container)).toBeNull();
      expect(comicSurface(container).style.position).toBe('');
      const neighbor = container.querySelector<HTMLElement>('[data-page-index="1"]')!;
      expect(neighbor.hidden).toBe(true);
      expect(neighbor.classList.contains('lightink-comic-drag-neighbor')).toBe(false);

      // 双指张开进入 pinch：只缩放，不翻页。
      pointerOn(container, 'pointermove', {
        pointerId: 2,
        pointerType: 'touch',
        buttons: 1,
        clientX: 300,
        clientY: 400,
      });
      expect(readComicScale(container)).toBeGreaterThan(1);
      expect(handle.currentPage).toBe(1);
      pointerOn(container, 'pointerup', {
        pointerId: 2,
        pointerType: 'touch',
        clientX: 300,
        clientY: 400,
      });
      pointerOn(container, 'pointerup', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 700,
        clientY: 400,
      });
      expect(handle.currentPage).toBe(1);
      await handle.destroy();
    } finally {
      frames.restore();
    }
  });

  it('cleans the drag state on destroy and on relayout', async () => {
    const first = document.createElement('div');
    sizeCanvas(first);
    const firstHandle = await renderCbzInto(await buildCbz(4), first, undefined, {
      preferenceStorage: pagedStorage({ direction: 'ltr', spread: 'single' }),
    });
    const frames = fakeFrames();
    try {
      touchDragTo(first, 800, 700);
      frames.flush();
      expect(readComicDragTranslateX(first)).toBe(-100);
      await firstHandle.destroy();
      expect(readComicDragTranslateX(first)).toBeNull();
      expect(first.querySelector<HTMLElement>('[data-page-index="1"]')!.hidden).toBe(true);
      expect(comicSurface(first).style.position).toBe('');

      const second = document.createElement('div');
      sizeCanvas(second);
      const secondHandle = await renderCbzInto(await buildCbz(4), second, undefined, {
        preferenceStorage: pagedStorage({ direction: 'ltr', spread: 'single' }),
      });
      touchDragTo(second, 800, 650);
      frames.flush();
      expect(readComicDragTranslateX(second)).toBe(-150);
      secondHandle.setPreferences({ fit: 'width' }); // 重排版：spreadSwapGeneration 作废
      expect(readComicDragTranslateX(second)).toBeNull();
      const neighbor = second.querySelector<HTMLElement>('[data-page-index="1"]')!;
      expect(neighbor.hidden).toBe(true);
      expect(neighbor.classList.contains('lightink-comic-drag-neighbor')).toBe(false);
      pointerOn(second, 'pointerup', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 650,
        clientY: 400,
      });
      expect(secondHandle.currentPage).toBe(1); // 作废手势的残余松手不翻页
      await secondHandle.destroy();
    } finally {
      frames.restore();
    }
  });

  it('cancels the in-flight release easing when a new drag starts', async () => {
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ direction: 'ltr', spread: 'single' }),
    });
    await vi.waitFor(() =>
      expect(container.querySelector('[data-page-index="1"] img')).not.toBeNull(),
    );
    const frames = fakeFrames();
    const clock = controllableClock();
    try {
      touchDragTo(container, 800, 500); // dx=-300，松手将提交
      frames.flush();
      pointerOn(container, 'pointerup', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 500,
        clientY: 400,
      });
      clock.set(100);
      frames.flush(); // 提交缓动在飞（中途）
      expect(handle.currentPage).toBe(1);

      // 缓动未完成时立即开始新拖动：在飞缓动作废，最新手势接管 transform。
      clock.set(120);
      touchDragTo(container, 900, 850);
      frames.flush();
      expect(readComicDragTranslateX(container)).toBe(-50);
      expect(handle.currentPage).toBe(1); // 旧提交未发生

      pointerOn(container, 'pointerup', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 850,
        clientY: 400,
      });
      clock.set(400);
      frames.flush();
      expect(handle.currentPage).toBe(2); // 最新手势的松手提交生效
      expect(readComicDragTranslateX(container)).toBeNull();
      await handle.destroy();
    } finally {
      frames.restore();
      clock.restore();
    }
  });

  it('collapses the view to the current spread when a new drag supersedes a decode-hold', async () => {
    // 首页 decode 直通；后续页悬挂，使拖动提交落进 decode-hold（目标页未物化）。
    let decodeCalls = 0;
    const queued: Array<() => void> = [];
    Object.defineProperty(HTMLImageElement.prototype, 'decode', {
      configurable: true,
      value() {
        decodeCalls += 1;
        if (decodeCalls === 1) return Promise.resolve();
        return new Promise<void>((resolve) => queued.push(resolve));
      },
    });
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ direction: 'ltr', spread: 'single' }),
    });
    // 预取把页 1 的解码挂在悬挂态：提交时页 1 未物化 → 换屏被 decode-hold 挂起。
    await vi.waitFor(() => expect(queued.length).toBeGreaterThan(0));
    const frames = fakeFrames();
    const clock = controllableClock();
    try {
      touchDragTo(container, 800, 500); // dx=-300，远过提交阈
      frames.flush();
      pointerOn(container, 'pointerup', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 500,
        clientY: 400,
      });
      clock.set(250);
      frames.flush(); // 缓动到位：showPagedSpread 进入 hold，页码已前进
      expect(handle.currentPage).toBe(2);

      // hold 未决（decode 悬挂）时立即重拖：挂起提交被世代号作废，
      // 视图必须收敛到当前 spread（页 1），旧页 0 不得残留未隐藏。
      clock.set(260);
      touchDragTo(container, 800, 755); // dx=-45：过 slop，未过提交阈
      expect(visiblePageIndices(container)).toEqual(['1', '2']); // 当前 spread + 新邻居
      const current = container.querySelector<HTMLElement>('[data-page-index="1"]')!;
      expect(current.classList.contains('lightink-comic-drag-neighbor')).toBe(false);
      expect(current.style.position).toBe(''); // 当前 spread 回常规流
      expect(container.querySelector<HTMLElement>('[data-page-index="0"]')!.hidden).toBe(true);
      const neighbor = container.querySelector<HTMLElement>('[data-page-index="2"]')!;
      expect(neighbor.classList.contains('lightink-comic-drag-neighbor')).toBe(true);
      frames.flush();
      expect(readComicDragTranslateX(container)).toBe(-45);

      // 新拖动不过阈回弹：视图恰为当前 spread，无残留偏移。
      pointerOn(container, 'pointerup', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 755,
        clientY: 400,
      });
      clock.set(500);
      frames.flush();
      expect(handle.currentPage).toBe(2);
      expect(readComicDragTranslateX(container)).toBeNull();
      expect(visiblePageIndices(container)).toEqual(['1']);
      expect(neighbor.classList.contains('lightink-comic-drag-neighbor')).toBe(false);

      // 被作废的 hold 提交不得随后落位：解码完成后无额外换屏。
      queued.splice(0).forEach((resolve) => resolve());
      await new Promise((resolve) => setTimeout(resolve, 0));
      await vi.waitFor(() =>
        expect(container.querySelector('[data-page-index="1"] img')).not.toBeNull(),
      );
      expect(handle.currentPage).toBe(2);
      expect(visiblePageIndices(container)).toEqual(['1']);
      await handle.destroy();
    } finally {
      frames.restore();
      clock.restore();
    }
  });

  it('lets a committed drag turn finish easing despite an unrelated pointercancel', async () => {
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ direction: 'ltr', spread: 'single' }),
    });
    await vi.waitFor(() =>
      expect(container.querySelector('[data-page-index="1"] img')).not.toBeNull(),
    );
    const frames = fakeFrames();
    const clock = controllableClock();
    try {
      touchDragTo(container, 800, 500); // dx=-300，松手即提交
      frames.flush();
      pointerOn(container, 'pointerup', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 500,
        clientY: 400,
      });
      clock.set(100);
      frames.flush(); // 提交缓动在飞
      expect(handle.currentPage).toBe(1);

      // 无关新指（如手掌误触）落下即被系统取消：未过 slop、非拖动指。
      pointerOn(container, 'pointerdown', {
        pointerId: 2,
        pointerType: 'touch',
        buttons: 1,
        clientX: 600,
        clientY: 400,
      });
      pointerOn(container, 'pointercancel', {
        pointerId: 2,
        pointerType: 'touch',
        clientX: 600,
        clientY: 400,
      });

      // 已提交的翻页必须完成：缓动走完、页码前进、落位无残留。
      clock.set(250);
      frames.flush();
      expect(handle.currentPage).toBe(2);
      expect(readComicDragTranslateX(container)).toBeNull();
      expect(visiblePageIndices(container)).toEqual(['1']);
      await handle.destroy();
    } finally {
      frames.restore();
      clock.restore();
    }
  });

  it('keeps View Transition for edge taps but never for drag turns', async () => {
    const updates: Array<() => void> = [];
    const finishedResolvers: Array<() => void> = [];
    const doc = document as Document & { startViewTransition?: unknown };
    doc.startViewTransition = ((update: () => void) => {
      updates.push(update);
      update();
      return {
        finished: new Promise<void>((resolve) => finishedResolvers.push(resolve)),
        skipTransition: () => undefined,
      };
    }) as unknown as Document['startViewTransition'];
    try {
      const container = document.createElement('div');
      sizeCanvas(container);
      const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
        preferenceStorage: pagedStorage({ direction: 'ltr', spread: 'single' }),
      });
      await vi.waitFor(() =>
        expect(container.querySelector('[data-page-index="1"] img')).not.toBeNull(),
      );
      const frames = fakeFrames();
      const clock = controllableClock();
      try {
        touchDragTo(container, 800, 500);
        frames.flush();
        pointerOn(container, 'pointerup', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 500,
          clientY: 400,
        });
        clock.set(250);
        frames.flush();
        expect(handle.currentPage).toBe(2);
        expect(updates).toHaveLength(0); // 拖动路径不触发 VT

        clickCanvas(container, 50); // 边区点按（返回上一页）仍走 VT
        expect(updates).toHaveLength(1);
        expect(document.documentElement.dataset.comicTurn).toBe('prev');
        expect(handle.currentPage).toBe(1);
        finishedResolvers.splice(0).forEach((resolve) => resolve());
        await vi.waitFor(() =>
          expect(document.documentElement.dataset.comicTurn).toBeUndefined(),
        );
        await handle.destroy();
      } finally {
        frames.restore();
        clock.restore();
      }
    } finally {
      Reflect.deleteProperty(document, 'startViewTransition');
      delete document.documentElement.dataset.comicTurn;
    }
  });

  it('skips an in-flight turn View Transition when a drag starts inside its window', async () => {
    const updates: Array<() => void> = [];
    const finishedResolvers: Array<() => void> = [];
    let skipCalls = 0;
    const doc = document as Document & { startViewTransition?: unknown };
    doc.startViewTransition = ((update: () => void) => {
      updates.push(update);
      update();
      return {
        finished: new Promise<void>((resolve) => finishedResolvers.push(resolve)),
        skipTransition: () => {
          skipCalls += 1;
        },
      };
    }) as unknown as Document['startViewTransition'];
    try {
      const container = document.createElement('div');
      sizeCanvas(container);
      const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
        preferenceStorage: pagedStorage({ direction: 'ltr', spread: 'single' }),
      });
      await vi.waitFor(() =>
        expect(container.querySelector('[data-page-index="1"] img')).not.toBeNull(),
      );
      const frames = fakeFrames();
      try {
        // 边区点按翻页进入 View Transition（finished 未决：仍处转场窗口）。
        clickCanvas(container, 950);
        expect(updates).toHaveLength(1);
        expect(skipCalls).toBe(0); // 首个转场提交时无在飞转场可跳
        expect(handle.currentPage).toBe(2);

        // 转场窗口内开始拖动：新手势接管必须跳过在飞 VT，跟手 transform
        // 不再被旧快照遮挡；首个跟手帧即写入位移。
        touchDragTo(container, 800, 700);
        expect(skipCalls).toBe(1);
        frames.flush();
        expect(readComicDragTranslateX(container)).toBe(-100);

        pointerOn(container, 'pointerup', {
          pointerId: 1,
          pointerType: 'touch',
          clientX: 700,
          clientY: 400,
        });
        finishedResolvers.splice(0).forEach((resolve) => resolve());
        await vi.waitFor(() =>
          expect(document.documentElement.dataset.comicTurn).toBeUndefined(),
        );
        await handle.destroy();
      } finally {
        frames.restore();
      }
    } finally {
      Reflect.deleteProperty(document, 'startViewTransition');
      delete document.documentElement.dataset.comicTurn;
    }
  });
});

describe('CBZ drag-turn urgent prefetch and loading feedback (T2)', () => {
  it('urgent-prefetches the drag target during the drag, before release', async () => {
    // decode 桩顺带捕获 fetchPriority：urgent=high（绕过并发 1 的预取解码
    // 限流），非 urgent 预取为 low——这是拖动 urgent 语义的直接判别器。
    const priorities: string[] = [];
    Object.defineProperty(HTMLImageElement.prototype, 'decode', {
      configurable: true,
      value(this: HTMLImageElement) {
        priorities.push(String(this.fetchPriority));
        return Promise.resolve();
      },
    });
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ direction: 'ltr', spread: 'single' }),
    });
    const frames = fakeFrames();
    try {
      // 同步进入拖动（预取定时器尚未触发）：目标页 1 的加载只能来自拖动。
      touchDragTo(container, 800, 700); // 不抬指
      frames.flush();
      expect(readComicDragTranslateX(container)).toBe(-100);
      expect(handle.currentPage).toBe(1); // 未松手不翻页
      // 拖动期目标页的读取+解码已开始（不等松手），且走 urgent 优先级。
      await vi.waitFor(() => expect(priorities.length).toBeGreaterThanOrEqual(2));
      expect(priorities[1]).toBe('high');
      await vi.waitFor(() =>
        expect(container.querySelector('[data-page-index="1"] img')).not.toBeNull(),
      );
      expect(handle.currentPage).toBe(1); // 全程未松手，页已就绪
      pointerOn(container, 'pointerup', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 700,
        clientY: 400,
      });
      await handle.destroy();
    } finally {
      frames.restore();
    }
  });

  it('marks the unmaterialized drag neighbor with the loading class until it materializes', async () => {
    // 首页 decode 直通让 renderCbzInto 完成；后续页悬挂，锁定未物化中间态。
    let decodeCalls = 0;
    const queued: Array<() => void> = [];
    Object.defineProperty(HTMLImageElement.prototype, 'decode', {
      configurable: true,
      value() {
        decodeCalls += 1;
        if (decodeCalls === 1) return Promise.resolve();
        return new Promise<void>((resolve) => queued.push(resolve));
      },
    });
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ direction: 'ltr', spread: 'single' }),
    });
    const frames = fakeFrames();
    try {
      const neighbor = container.querySelector<HTMLElement>('[data-page-index="1"]')!;
      expect(neighbor.hidden).toBe(true);
      expect(neighbor.classList.contains('lightink-comic-page-loading')).toBe(false); // 隐藏槽无指示

      touchDragTo(container, 800, 700);
      expect(neighbor.hidden).toBe(false);
      // 纯 CSS 指示：未物化邻居只加类，不引入任何叠加元素/图标/文案。
      expect(neighbor.classList.contains('lightink-comic-page-loading')).toBe(true);
      expect(neighbor.children).toHaveLength(0);
      frames.flush();
      expect(readComicDragTranslateX(container)).toBe(-100);
      // 拖动 urgent 加载已推进到目标页解码（页 0 初始 + 页 1 拖动触发）。
      await vi.waitFor(() => expect(decodeCalls).toBeGreaterThanOrEqual(2));

      // 物化完成：类随 img 挂载摘除，槽内只有页面元素。
      queued.splice(0).forEach((resolve) => resolve());
      await vi.waitFor(() => expect(neighbor.querySelector('img')).not.toBeNull());
      expect(neighbor.classList.contains('lightink-comic-page-loading')).toBe(false);
      expect(neighbor.children).toHaveLength(1);
      pointerOn(container, 'pointerup', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 700,
        clientY: 400,
      });
      await handle.destroy();
    } finally {
      frames.restore();
    }
  });

  it('keeps the drag-triggered urgent load alive through mid-drag cache refreshes', async () => {
    let decodeCalls = 0;
    const queued: Array<() => void> = [];
    Object.defineProperty(HTMLImageElement.prototype, 'decode', {
      configurable: true,
      value() {
        decodeCalls += 1;
        if (decodeCalls === 1) return Promise.resolve();
        return new Promise<void>((resolve) => queued.push(resolve));
      },
    });
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ direction: 'ltr', spread: 'single' }),
    });
    const frames = fakeFrames();
    try {
      // 同步进入拖动：目标页 1 的在飞 urgent 加载由拖动发起，解码悬挂。
      touchDragTo(container, 800, 700);
      frames.flush();
      expect(readComicDragTranslateX(container)).toBe(-100);
      // 预取定时器在拖动期内触发 refreshCacheWindow：不得 abort 拖动目标
      // 的在飞加载（abort 会在解码拒绝时 revoke 其 blob URL 并丢弃挂载）。
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(readComicDragTranslateX(container)).toBe(-100); // 手势仍在
      await vi.waitFor(() => expect(decodeCalls).toBeGreaterThanOrEqual(2));
      expect(revokeObjectUrl).not.toHaveBeenCalled();

      // 重排版（setPreferences → applyLayout）按 T1 语义作废手势本身，
      // 但其缓存刷新同样不得丢弃在飞加载：解码完成后页面照常物化。
      handle.setPreferences({ fit: 'width' });
      expect(readComicDragTranslateX(container)).toBeNull();
      queued.splice(0).forEach((resolve) => resolve());
      await vi.waitFor(() =>
        expect(container.querySelector('[data-page-index="1"] img')).not.toBeNull(),
      );
      expect(revokeObjectUrl).not.toHaveBeenCalled();
      await handle.destroy();
    } finally {
      frames.restore();
    }
  });

  it('keeps the committed spread visible through a re-drag inside the decode-hold window', async () => {
    // 首页 decode 直通；后续页悬挂，使拖动提交落进 decode-hold（目标页未物化）。
    let decodeCalls = 0;
    const queued: Array<() => void> = [];
    Object.defineProperty(HTMLImageElement.prototype, 'decode', {
      configurable: true,
      value() {
        decodeCalls += 1;
        if (decodeCalls === 1) return Promise.resolve();
        return new Promise<void>((resolve) => queued.push(resolve));
      },
    });
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ direction: 'ltr', spread: 'single' }),
    });
    // 预取把页 1 的解码挂在悬挂态：提交时页 1 未物化 → 换屏被 decode-hold 挂起。
    await vi.waitFor(() => expect(queued.length).toBeGreaterThan(0));
    const frames = fakeFrames();
    const clock = controllableClock();
    try {
      touchDragTo(container, 800, 500); // dx=-300，远过提交阈
      frames.flush();
      pointerOn(container, 'pointerup', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 500,
        clientY: 400,
      });
      clock.set(250);
      frames.flush(); // 缓动到位：showPagedSpread 进入 hold，页码已前进
      expect(handle.currentPage).toBe(2);

      // hold 未决（decode 悬挂）时快速重拖：提交后的当前 spread（页 1）必须
      // 留在 visible——重拖被拒（回弹）后没有任何路径再把它并入，而后续换屏
      // 的 applySwap 只遍历 visible 收敛，掉出即成永久未隐藏残留。
      clock.set(260);
      touchDragTo(container, 800, 755); // dx=-45：过 slop，未过提交阈
      expect(visiblePageIndices(container)).toEqual(['1', '2']); // 当前 spread + 新邻居
      pointerOn(container, 'pointerup', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 755,
        clientY: 400,
      });
      clock.set(500);
      frames.flush(); // 回弹到位：视图恰为当前 spread
      expect(handle.currentPage).toBe(2);
      expect(visiblePageIndices(container)).toEqual(['1']);

      // 解码完成后页 1 物化（其预取优先级解码让出并发 1 的解码门），页 2 的
      // 在飞加载随后进入解码并物化。再边区点按前翻：applySwap 必须能隐藏仍在
      // visible 的旧当前页——若当前 spread 曾在 hold 窗口内掉出 visible，
      // 此处就会残留 ['1','2'] 双 spread 垃圾视图。
      queued.splice(0).forEach((resolve) => resolve());
      await vi.waitFor(() =>
        expect(container.querySelector('[data-page-index="1"] img')).not.toBeNull(),
      );
      await vi.waitFor(() => expect(decodeCalls).toBeGreaterThanOrEqual(3));
      queued.splice(0).forEach((resolve) => resolve());
      await vi.waitFor(() =>
        expect(container.querySelector('[data-page-index="2"] img')).not.toBeNull(),
      );
      clickCanvas(container, 950);
      expect(handle.currentPage).toBe(3);
      expect(visiblePageIndices(container)).toEqual(['2']);
      await handle.destroy();
    } finally {
      frames.restore();
      clock.restore();
    }
  });

  it('keeps the committed current spread visible when a pinch lands inside the decode-hold window', async () => {
    // 同一 hold 窗口的 pinch 变体：第二指落下让位缩放时，reset 不得把已提交
    // 的当前 spread 回隐藏（中途闪回旧页）。
    let decodeCalls = 0;
    const queued: Array<() => void> = [];
    Object.defineProperty(HTMLImageElement.prototype, 'decode', {
      configurable: true,
      value() {
        decodeCalls += 1;
        if (decodeCalls === 1) return Promise.resolve();
        return new Promise<void>((resolve) => queued.push(resolve));
      },
    });
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ direction: 'ltr', spread: 'single' }),
    });
    await vi.waitFor(() => expect(queued.length).toBeGreaterThan(0));
    const frames = fakeFrames();
    const clock = controllableClock();
    try {
      touchDragTo(container, 800, 500); // dx=-300，松手即提交
      frames.flush();
      pointerOn(container, 'pointerup', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 500,
        clientY: 400,
      });
      clock.set(250);
      frames.flush(); // 提交进入 decode-hold：页码已到页 1，旧页 0 仍在屏
      expect(handle.currentPage).toBe(2);

      // hold 未决时第二指落下：拖动让位 pinch 的 reset 清理拖动 DOM，但已
      // 提交的当前 spread（页 1）保持可见——旧页 0 由 decode-hold 语义继续
      // 在屏，等待挂起的 commit 权威收敛。
      const surface = comicSurface(container);
      pointerOn(surface, 'pointerdown', {
        pointerId: 3,
        pointerType: 'touch',
        buttons: 1,
        clientX: 600,
        clientY: 400,
      });
      pointerOn(surface, 'pointerdown', {
        pointerId: 4,
        pointerType: 'touch',
        buttons: 1,
        clientX: 700,
        clientY: 400,
      });
      expect(visiblePageIndices(container)).toEqual(['0', '1']);
      const committed = container.querySelector<HTMLElement>('[data-page-index="1"]')!;
      expect(committed.hidden).toBe(false); // 当前 spread 未被回隐藏（不闪回旧页）
      expect(committed.classList.contains('lightink-comic-drag-neighbor')).toBe(false);
      expect(committed.style.position).toBe(''); // 拖动邻居几何已摘除
      pointerOn(surface, 'pointerup', {
        pointerId: 4,
        pointerType: 'touch',
        clientX: 700,
        clientY: 400,
      });
      pointerOn(surface, 'pointerup', {
        pointerId: 3,
        pointerType: 'touch',
        clientX: 600,
        clientY: 400,
      });

      // pinch 不作废挂起的提交：解码完成后 hold commit 收敛为恰当前 spread。
      queued.splice(0).forEach((resolve) => resolve());
      await vi.waitFor(() =>
        expect(container.querySelector('[data-page-index="1"] img')).not.toBeNull(),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(handle.currentPage).toBe(2);
      expect(visiblePageIndices(container)).toEqual(['1']);
      await handle.destroy();
    } finally {
      frames.restore();
      clock.restore();
    }
  });

  it('runs the tightest cache window inside the decode-hold without aborting the urgent load', async () => {
    // 覆盖判别：提交进入 hold 时 showPagedSpread 内部的 refreshCacheWindow 以
    // 「仅目标 spread」的最窄窗口在 dragTurn 存活期执行（预取定时器尚未把
    // 窗口放宽到 ±1），随后 0ms 定时器又在 hold 窗口内再次刷新——两次都不得
    // abort/revoke 拖动已触发的在飞 urgent 加载。
    let decodeCalls = 0;
    const queued: Array<() => void> = [];
    Object.defineProperty(HTMLImageElement.prototype, 'decode', {
      configurable: true,
      value() {
        decodeCalls += 1;
        if (decodeCalls === 1) return Promise.resolve();
        return new Promise<void>((resolve) => queued.push(resolve));
      },
    });
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ direction: 'ltr', spread: 'single' }),
    });
    const frames = fakeFrames();
    const clock = controllableClock();
    try {
      // 全程同步推进（无真实定时器让渡）：拖动提交时 prefetchNeighbors 仍为
      // false，commit 内的缓存刷新窗口只含目标 spread。
      touchDragTo(container, 800, 500); // dx=-300，松手即提交
      frames.flush();
      pointerOn(container, 'pointerup', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 500,
        clientY: 400,
      });
      clock.set(250);
      frames.flush(); // showPagedSpread('drag')：最窄窗口刷新 + decode-hold
      expect(handle.currentPage).toBe(2);
      expect(visiblePageIndices(container)).toEqual(['0', '1']); // 旧页保持在屏

      // 0ms 预取定时器此刻才在 hold 窗口内触发：窗口放宽为 ±1 再刷新。
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(handle.currentPage).toBe(2);
      expect(visiblePageIndices(container)).toEqual(['0', '1']); // hold 仍未换屏
      await vi.waitFor(() => expect(decodeCalls).toBeGreaterThanOrEqual(2));

      // hold 窗口内重拖被拒（回弹）：当前 spread 收敛，与 T1 语义一致。
      clock.set(260);
      touchDragTo(container, 800, 755); // dx=-45：过 slop，未过提交阈
      pointerOn(container, 'pointerup', {
        pointerId: 1,
        pointerType: 'touch',
        clientX: 755,
        clientY: 400,
      });
      clock.set(500);
      frames.flush();
      expect(handle.currentPage).toBe(2);
      expect(visiblePageIndices(container)).toEqual(['1']);

      // 解码完成：在飞 urgent 加载照常物化，无 abort 造成的 revoke/丢弃。
      await vi.waitFor(() => expect(decodeCalls).toBeGreaterThanOrEqual(3)); // 页 2 解码已悬挂
      queued.splice(0).forEach((resolve) => resolve());
      await vi.waitFor(() =>
        expect(container.querySelector('[data-page-index="1"] img')).not.toBeNull(),
      );
      await vi.waitFor(() =>
        expect(container.querySelector('[data-page-index="2"] img')).not.toBeNull(),
      );
      expect(revokeObjectUrl).not.toHaveBeenCalled();
      expect(handle.currentPage).toBe(2);
      expect(visiblePageIndices(container)).toEqual(['1']);
      await handle.destroy();
    } finally {
      frames.restore();
      clock.restore();
    }
  });
});

describe('CBZ chrome overlay and system bars (R4)', () => {
  it('keeps a single comic overlay and no EPUB footer actions', async () => {
    document.documentElement.lang = 'en';
    document.documentElement.setAttribute('data-touch-primary', '');
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(3), container, undefined, {
      preferenceStorage: pagedStorage(),
    });

    expect(container.querySelectorAll('.lightink-reader-comic-chrome')).toHaveLength(1);
    expect(container.querySelector('.lightink-reader-comic-hud')).toBeNull();
    expect(container.querySelector('.lightink-reader-chrome-footer')).toBeNull();
    expect(container.querySelector('[data-reader-chrome-action="toc"]')).toBeNull();
    expect(container.querySelector('[data-reader-chrome-action="typography"]')).toBeNull();
    expect(container.querySelector('[data-reader-chrome-action="search"]')).toBeNull();
    expect(container.querySelector('[data-reader-chrome-action="annotations"]')).toBeNull();
    expect(container.querySelector('.lightink-reader-comic-back')).not.toBeNull();
    await handle.destroy();
  });

  it('keeps canvas padding stable when chrome toggles so the page does not rescale', async () => {
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(3), container, undefined, {
      preferenceStorage: pagedStorage(),
    });

    expect(container.dataset.comicChrome).toBe('visible');
    const shownPadding = container.style.padding;
    expect(container.style.height).toBe('100%');
    expect(handle.hideChrome()).toBe(true);
    expect(container.dataset.comicChrome).toBe('hidden');
    expect(container.style.padding).toBe(shownPadding);
    expect(container.style.height).toBe('100%');
    clickCanvas(container, 500);
    expect(container.dataset.comicChrome).toBe('visible');
    expect(container.style.padding).toBe(shownPadding);
    expect(container.style.height).toBe('100%');
    await handle.destroy();
  });

  it('pairs chrome hide/show with system bars and does not invoke twice for a no-op hide', async () => {
    const setSystemBarsVisible = vi.fn();
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage(),
      setSystemBarsVisible,
    });

    expect(setSystemBarsVisible).not.toHaveBeenCalled();
    expect(handle.hideChrome()).toBe(true);
    expect(setSystemBarsVisible).toHaveBeenCalledTimes(1);
    expect(setSystemBarsVisible).toHaveBeenCalledWith(false);
    expect(handle.hideChrome()).toBe(false);
    expect(setSystemBarsVisible).toHaveBeenCalledTimes(1);
    clickCanvas(container, 500);
    expect(container.dataset.comicChrome).toBe('visible');
    expect(setSystemBarsVisible).toHaveBeenCalledTimes(2);
    expect(setSystemBarsVisible).toHaveBeenLastCalledWith(true);
    await handle.destroy();
  });

  it('hides app chrome and still turns pages when the system-bar hook rejects', async () => {
    const setSystemBarsVisible = vi.fn(() => {
      throw new Error('bridge down');
    });
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage(),
      setSystemBarsVisible,
    });

    expect(handle.hideChrome()).toBe(true);
    expect(container.dataset.comicChrome).toBe('hidden');
    expect(handle.currentPage).toBe(1);
    clickCanvas(container, 950);
    expect(handle.currentPage).toBe(2);
    await handle.destroy();
  });

  it('does not call the Android bridge on desktop', async () => {
    const setVisible = vi.fn();
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(3), container, undefined, {
      preferenceStorage: pagedStorage(),
    });

    expect(handle.hideChrome()).toBe(true);
    expect(invokeMock).not.toHaveBeenCalled();
    syncSystemBarsVisible(
      false,
      { LightInkSystemBars: { setVisible } } as unknown as Window & SystemBarsHost,
      document.documentElement,
    );
    expect(setVisible).not.toHaveBeenCalled();
    await handle.destroy();
  });

  it('keeps comic chrome visible across idle time and toggles explicitly via immersive button or center click (R8)', async () => {
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage(),
    });
    const topbar = container.querySelector<HTMLElement>('.lightink-reader-comic-topbar')!;
    const bottombar = container.querySelector<HTMLElement>('.lightink-reader-comic-bottombar')!;
    const immersiveBtn = container.querySelector<HTMLButtonElement>(
      '.lightink-reader-comic-immersive',
    )!;
    expect(immersiveBtn).not.toBeNull();
    vi.useFakeTimers();
    try {
      // R8: desktop comic chrome does not auto-hide after 2800ms idle or pointer leave.
      topbar.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
      topbar.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
      bottombar.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
      vi.advanceTimersByTime(6000);
      expect(container.dataset.comicChrome).toBe('visible');

      // Explicit immersive button hides chrome; center click restores it.
      immersiveBtn.click();
      expect(container.dataset.comicChrome).toBe('hidden');
      clickCanvas(container, 500);
      expect(container.dataset.comicChrome).toBe('visible');
    } finally {
      vi.useRealTimers();
    }
    await handle.destroy();
  });

  it('moves page navigation to the scrubber and restores focus after closing additional tools', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    sizeCanvas(container, 480, 640);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage(),
      onOpenSettings: vi.fn(),
    });
    const get = (part: string) => container.querySelector<HTMLElement>('.lightink-reader-comic-' + part)!;
    try {
      expect(get('bottombar').contains(get('page'))).toBe(true);
      expect(get('slider').getAttribute('aria-valuetext')).toBe(get('page').textContent);
      get('more').focus();
      const key = (value: string) => document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: value, cancelable: true, bubbles: true }),
      );
      key('ArrowDown');
      expect(get('more').getAttribute('aria-expanded')).toBe('true');
      expect(document.activeElement).toBe(get('settings'));
      key('ArrowDown');
      expect(document.activeElement).toBe(get('immersive'));
      key('Escape');
      expect(document.activeElement).toBe(get('more'));
      expect(get('more').getAttribute('aria-expanded')).toBe('false');
      get('more').click();
      handle.hideChrome();
      expect(get('chrome').inert).toBe(true);
      expect(get('more').getAttribute('aria-expanded')).toBe('false');
    } finally {
      await handle.destroy();
      container.remove();
    }
  });

  it('keeps comic chrome visible while an external overlay (bookmarks/typography) opens and closes (R8)', async () => {
    let overlayOpen = false;
    const container = document.createElement('div');
    sizeCanvas(container);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage(),
      isExternalOverlayOpen: () => overlayOpen,
      onOpenBookmarks: () => {
        overlayOpen = true;
      },
      onOpenTypography: () => {
        overlayOpen = true;
      },
    });
    vi.useFakeTimers();
    try {
      container.querySelector<HTMLButtonElement>('.lightink-reader-comic-typography')!.click();
      vi.advanceTimersByTime(6000);
      expect(container.dataset.comicChrome).toBe('visible');

      overlayOpen = false;
      handle.scheduleChromeHide?.();
      vi.advanceTimersByTime(6000);
      expect(container.dataset.comicChrome).toBe('visible');

      // toggleChrome() switches immersive visibility explicitly.
      expect(handle.toggleChrome?.()).toBe(false);
      expect(container.dataset.comicChrome).toBe('hidden');
      expect(handle.toggleChrome?.()).toBe(true);
      expect(container.dataset.comicChrome).toBe('visible');
    } finally {
      vi.useRealTimers();
    }
    await handle.destroy();
  });

  it('keeps the artwork between the bars and hides duplicate shortcuts in narrow panes', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/reader/reader.css'), 'utf-8');
    expect(css).toMatch(/\.lightink-reader-pages\[data-comic-reader='true'\]\s*\{[^}]*--lightink-comic-canvas:\s*#111/);
    expect(css).toMatch(
      /\.lightink-reader-comic-topbar,\s*\.lightink-reader-comic-bottombar\s*\{[^}]*border-radius:\s*var\(--lightink-radius-panel\)[^}]*backdrop-filter:\s*blur\(24px\)/,
    );
    expect(css).toMatch(/\.lightink-reader-comic-typography::before\s*\{[^}]*mask-image:/);
    expect(css).toMatch(
      /@container comic-tools \(max-width: 579px\)[\s\S]*?\.lightink-reader-comic-modes\s*\{[^}]*display:\s*none/,
    );
    expect(css).toMatch(/\[data-comic-chrome='visible'\] > \.lightink-reader-comic-pages\s*\{[^}]*margin-block:/);
  });

  it('wraps touch/Android comic topbar, collapses back button to 48px icon, and offsets floating bars outside safe areas', async () => {
    const css = readFileSync(resolve(process.cwd(), 'src/reader/reader.css'), 'utf-8');
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-reader-comic-topbar\s*\{[^}]*top:\s*calc\(6px \+ var\(--lightink-safe-top, 0px\)\)[^}]*flex-wrap:\s*wrap/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-reader-comic-back\s*\{[^}]*width:\s*48px[^}]*height:\s*48px[^}]*font-size:\s*0/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-reader-comic-bottombar\s*\{[^}]*bottom:\s*calc\(8px \+ var\(--lightink-safe-bottom, 0px\)\)/,
    );
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-chrome='hidden'\] \.lightink-reader-comic-topbar\s*\{[^}]*--lightink-safe-top/,
    );
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-chrome='hidden'\] \.lightink-reader-comic-bottombar\s*\{[^}]*--lightink-safe-bottom/,
    );

    // Back button keeps accessible aria-label when text visually collapses on touch screens.
    document.documentElement.setAttribute('data-android', '');
    const container = document.createElement('div');
    sizeCanvas(container, 360, 740);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage(),
    });
    const backBtn = container.querySelector<HTMLButtonElement>('.lightink-reader-comic-back')!;
    const typographyBtn = container.querySelector<HTMLButtonElement>(
      '.lightink-reader-comic-typography',
    )!;
    expect(backBtn.getAttribute('aria-label')).toBe('Back to Shelf');
    expect(typographyBtn.getAttribute('aria-label')).toBe('Typography');
    await handle.destroy();
  });

  it('places the comic @media (pointer: coarse) block after the base .lightink-reader-comic-back rule', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/reader/reader.css'), 'utf-8');
    const baseBackMatch = /\n\.lightink-reader-comic-back\s*\{/.exec(css);
    expect(baseBackMatch).not.toBeNull();
    const baseBackIndex = baseBackMatch!.index;

    const coarseBlockPattern = /@media\s*\(pointer:\s*coarse\)\s*\{([\s\S]*?)\n\}/g;
    const coarseBlocks: Array<{ index: number; body: string }> = [];
    let match: RegExpExecArray | null;
    while ((match = coarseBlockPattern.exec(css)) !== null) {
      coarseBlocks.push({ index: match.index, body: match[1] ?? '' });
    }

    const earlyComicCoarse = coarseBlocks.filter(
      (block) => block.index < baseBackIndex && /\.lightink-reader-comic-/.test(block.body),
    );
    expect(earlyComicCoarse).toHaveLength(0);

    const lateComicCoarse = coarseBlocks.filter(
      (block) => block.index > baseBackIndex && /\.lightink-reader-comic-/.test(block.body),
    );
    expect(lateComicCoarse.length).toBeGreaterThanOrEqual(1);
    const body = lateComicCoarse.map((block) => block.body).join('\n');
    expect(body).toMatch(/\.lightink-reader-comic-topbar\s*\{[^}]*flex-wrap:\s*wrap/);
    expect(body).toMatch(
      /\.lightink-reader-comic-back\s*\{[^}]*width:\s*48px[^}]*height:\s*48px[^}]*font-size:\s*0/,
    );
    expect(body).toMatch(/\.lightink-reader-comic-page\s*\{[^}]*padding:\s*0 10px/);
    expect(body).toMatch(
      /\.lightink-reader-comic-modes\s*\{[^}]*flex-wrap:\s*nowrap[^}]*overflow-x:\s*auto/,
    );
  });
});

describe('syncSystemBarsVisible', () => {
  it('forwards visible=false/true to the JS bridge on Android', () => {
    document.documentElement.setAttribute('data-android', '');
    const setVisible = vi.fn();
    const host = androidTauriHost({ LightInkSystemBars: { setVisible } });
    syncSystemBarsVisible(false, host, document.documentElement);
    syncSystemBarsVisible(true, host, document.documentElement);
    expect(setVisible.mock.calls).toEqual([[false], [true]]);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('invokes set_system_bars_visible when Android has Tauri but no JS bridge', () => {
    document.documentElement.setAttribute('data-android', '');
    const host = androidTauriHost();
    syncSystemBarsVisible(false, host, document.documentElement);
    syncSystemBarsVisible(true, host, document.documentElement);
    expect(invokeMock).toHaveBeenNthCalledWith(1, SET_SYSTEM_BARS_VISIBLE_COMMAND, {
      visible: false,
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, SET_SYSTEM_BARS_VISIBLE_COMMAND, {
      visible: true,
    });
  });

  it('swallows a missing or rejecting bridge so reading chrome can still hide', () => {
    document.documentElement.setAttribute('data-android', '');
    const host = androidTauriHost({
      LightInkSystemBars: {
        setVisible: () => {
          throw new Error('no plugin');
        },
      },
    });
    expect(() => syncSystemBarsVisible(false, host, document.documentElement)).not.toThrow();
    invokeMock.mockRejectedValue(new Error('invoke failed'));
    expect(() =>
      syncSystemBarsVisible(true, androidTauriHost(), document.documentElement),
    ).not.toThrow();
  });
});

describe('Comic layout and wheel regressions (2026-11)', () => {
  it('restores fit=screen when leaving strip mode back to paged mode and resets stale scroll offsets', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    sizeCanvas(container, 1400, 900);
    const handle = await renderCbzInto(await buildCbz(4), container, undefined, {
      preferenceStorage: pagedStorage({ spread: 'double', fit: 'screen' }),
    });
    expect(handle.preferences.fit).toBe('screen');

    handle.setPreferences({ mode: 'strip' });
    expect(handle.preferences.mode).toBe('strip');
    expect(handle.preferences.fit).toBe('width');

    const surface = comicSurface(container);
    surface.scrollTop = 48;
    handle.setPreferences({ mode: 'paged' });
    expect(handle.preferences.mode).toBe('paged');
    expect(handle.preferences.fit).toBe('screen');
    expect(surface.style.overflow).toBe('hidden');
    expect(surface.scrollTop).toBe(0);
    await handle.destroy();
  });

  it('keeps double-page cropped slots within 50% width and flips immediately on vertical wheel in fit=height', async () => {
    cropScanResult.insets = { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 };
    try {
      const container = document.createElement('div');
      document.body.appendChild(container);
      sizeCanvas(container, 1400, 900);
      const handle = await renderCbzInto(await buildCbz(5), container, undefined, {
        preferenceStorage: pagedStorage({ spread: 'double', fit: 'height', cropMargins: true }),
      });
      handle.scrollToPage(2);
      const visibleSlots = Array.from(
        container.querySelectorAll<HTMLElement>('.lightink-reader-cbz-slot'),
      ).filter((slot) => !slot.hidden);
      expect(visibleSlots).toHaveLength(2);
      for (const slot of visibleSlots) {
        if (slot.dataset.comicCropped === 'true') {
          expect(slot.style.maxWidth).toBe('50%');
        }
      }

      // Even if a browser reports a few pixels of vertical rounding overflow in fit=height,
      // vertical wheel turns the page immediately instead of scrolling a few pixels first.
      const surface = comicSurface(container);
      Object.defineProperty(surface, 'clientHeight', { configurable: true, value: 900 });
      Object.defineProperty(surface, 'scrollHeight', { configurable: true, value: 912 });
      Object.defineProperty(surface, 'clientWidth', { configurable: true, value: 1400 });
      Object.defineProperty(surface, 'scrollWidth', { configurable: true, value: 1400 });
      const beforePage = handle.currentPage;
      surface.dispatchEvent(
        new WheelEvent('wheel', { deltaY: 120, deltaX: 0, bubbles: true, cancelable: true }),
      );
      expect(handle.currentPage).toBeGreaterThan(beforePage);
      await handle.destroy();
    } finally {
      cropScanResult.insets = null;
    }
  });

  it('syncs comic companion button aria-pressed and .is-active when companion toggles externally', async () => {
    let companionOpen = false;
    const container = document.createElement('div');
    document.body.appendChild(container);
    sizeCanvas(container, 1200, 800);
    const handle = await renderCbzInto(await buildCbz(3), container, undefined, {
      preferenceStorage: pagedStorage(),
      onToggleCompanion: () => {
        companionOpen = !companionOpen;
      },
      isCompanionOpen: () => companionOpen,
    });

    const companionBtn = container.querySelector<HTMLButtonElement>(
      '.lightink-reader-comic-companion',
    )!;
    expect(companionBtn).not.toBeNull();
    expect(companionBtn.getAttribute('aria-pressed')).toBe('false');
    expect(companionBtn.classList.contains('is-active')).toBe(false);

    companionOpen = true;
    handle.setCompanionActive?.(true);
    expect(companionBtn.getAttribute('aria-pressed')).toBe('true');
    expect(companionBtn.classList.contains('is-active')).toBe(true);

    // External close (×, narrow window collapse, command palette) immediately clears button state
    companionOpen = false;
    handle.setCompanionActive?.(false);
    expect(companionBtn.getAttribute('aria-pressed')).toBe('false');
    expect(companionBtn.classList.contains('is-active')).toBe(false);

    await handle.destroy();
  });
});
