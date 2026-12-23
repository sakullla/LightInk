// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  applyPdfFilter,
  DEFAULT_PDF_PREFS,
  loadPdfPrefs,
  nextPdfRotation,
  parsePdfPrefs,
  PDF_DOUBLE_PAGE_MIN_WIDTH,
  PDF_PREFS_STORAGE_KEY,
  resolvePdfEffectiveViewMode,
  savePdfPrefs,
} from '../pdf-prefs.js';
import {
  pdfEffectiveFitWidthScale,
  pdfFitPageScale,
} from '../formats/pdf.js';
import {
  defaultReaderChromePanelCopy,
  fillReaderTypographyPanel,
  type ReaderTypographyPdfControls,
} from '../reader-chrome-panels.js';
import { DEFAULT_READER_TYPOGRAPHY } from '../reader-typography.js';
import { createReaderChrome } from '../reader-chrome.js';

function memoryStorage(initial: Record<string, string> = {}) {
  const store = { ...initial };
  return {
    store,
    storage: {
      getItem: (key: string) => store[key] ?? null,
      setItem: (key: string, value: string) => {
        store[key] = value;
      },
    },
  };
}

describe('pdf-prefs (R6)', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('persists fitMode, viewMode, rotation, and filter with safe defaults', () => {
    const { store, storage } = memoryStorage();
    expect(loadPdfPrefs(storage)).toEqual(DEFAULT_PDF_PREFS);
    expect(parsePdfPrefs('{broken')).toEqual(DEFAULT_PDF_PREFS);

    const saved = savePdfPrefs(storage, {
      fitMode: 'page',
      viewMode: 'double',
      rotation: 90,
      filter: 'night',
    });
    expect(saved).toEqual({
      fitMode: 'page',
      viewMode: 'double',
      rotation: 90,
      filter: 'night',
    });
    expect(JSON.parse(store[PDF_PREFS_STORAGE_KEY]!)).toEqual(saved);
    expect(loadPdfPrefs(storage)).toEqual(saved);
  });

  it('cycles 90-degree clockwise rotation cleanly', () => {
    expect(nextPdfRotation(0)).toBe(90);
    expect(nextPdfRotation(90)).toBe(180);
    expect(nextPdfRotation(180)).toBe(270);
    expect(nextPdfRotation(270)).toBe(0);
  });

  it('degrades double-page view to single-page on narrow viewports (< 760px)', () => {
    expect(resolvePdfEffectiveViewMode('double', PDF_DOUBLE_PAGE_MIN_WIDTH - 1)).toBe('single');
    expect(resolvePdfEffectiveViewMode('double', 640)).toBe('single');
    expect(resolvePdfEffectiveViewMode('double', PDF_DOUBLE_PAGE_MIN_WIDTH)).toBe('double');
    expect(resolvePdfEffectiveViewMode('double', 1280)).toBe('double');
    expect(resolvePdfEffectiveViewMode('scroll', 480)).toBe('scroll');
    expect(resolvePdfEffectiveViewMode('single', 1280)).toBe('single');
  });

  it('applies and clears data-pdf-filter attribute', () => {
    const el = document.createElement('div');
    applyPdfFilter(el, 'sepia');
    expect(el.dataset.pdfFilter).toBe('sepia');
    applyPdfFilter(el, 'night');
    expect(el.dataset.pdfFilter).toBe('night');
    applyPdfFilter(el, 'original');
    expect(el.dataset.pdfFilter).toBeUndefined();
  });

  it('computes fit-width and fit-page scales accounting for 90° rotation and double-page spread', () => {
    // 600x800 page in 1200x900 host
    expect(pdfEffectiveFitWidthScale(1200, 600, 800, 0, 'scroll')).toBeCloseTo(2, 4);
    // Rotated 90°: effective width is 800
    expect(pdfEffectiveFitWidthScale(1200, 600, 800, 90, 'scroll')).toBeCloseTo(1.5, 4);
    // Double page: (1200 - 16) / 2 = 592 per page
    expect(pdfEffectiveFitWidthScale(1200, 600, 800, 0, 'double')).toBeCloseTo(592 / 600, 4);
    // Fit page: min(1200/600=2, 800/800=1) = 1
    expect(pdfFitPageScale(1200, 800, 600, 800, 0, 'single')).toBeCloseTo(1, 4);
    // Fit page rotated 90°: effective 800w x 600h in 1200w x 800h => min(1.5, 1.333) = 1.333
    expect(pdfFitPageScale(1200, 800, 600, 800, 90, 'single')).toBeCloseTo(800 / 600, 4);
  });

  it('restores spread/singlePageView CSS, keeps --page-border:0px, and scopes filters only to .canvasWrapper', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/reader/pdf-viewer.css'), 'utf-8');
    expect(css).toContain('--page-border:0px solid transparent');
    expect(css).toContain('.pdfViewer.singlePageView');
    expect(css).toContain('.pdfViewer .spread');
    expect(css).toMatch(/\[data-pdf-filter='sepia'\][^{]*\.canvasWrapper/);
    expect(css).toMatch(/\[data-pdf-filter='night'\][^{]*\.canvasWrapper/);
    expect(css).not.toMatch(/\[data-pdf-filter=[^\]]*\][^{]*\.textLayer/);
  });

  it('renders extended PDF controls in typography panel and invokes every action', () => {
    const panel = document.createElement('div');
    const pdfControls: ReaderTypographyPdfControls = {
      scalePercent: 125,
      fitMode: 'custom',
      viewMode: 'scroll',
      rotation: 90,
      filter: 'sepia',
      onZoomIn: vi.fn(),
      onZoomOut: vi.fn(),
      onResetScale: vi.fn(),
      onFitMode: vi.fn(),
      onViewMode: vi.fn(),
      onRotateCw: vi.fn(),
      onFilter: vi.fn(),
    };
    fillReaderTypographyPanel(
      panel,
      DEFAULT_READER_TYPOGRAPHY,
      'sepia',
      defaultReaderChromePanelCopy(),
      vi.fn(),
      vi.fn(),
      vi.fn(),
      'scroll',
      vi.fn(),
      'pdf',
      null,
      pdfControls,
    );
    expect(panel.querySelector('[data-type-section="pdf-zoom"]')).not.toBeNull();
    expect(panel.querySelector('[data-type-section="pdf-view"]')).not.toBeNull();
    expect(panel.querySelector('[data-type-section="pdf-filter"]')).not.toBeNull();
    expect(panel.querySelector('[data-type-section="theme"]')).not.toBeNull();
    expect(panel.querySelector('[data-pdf-action="zoom-reset"]')?.textContent).toBe('125%');

    panel.querySelector<HTMLButtonElement>('[data-pdf-action="zoom-in"]')!.click();
    panel.querySelector<HTMLButtonElement>('[data-pdf-action="zoom-out"]')!.click();
    panel.querySelector<HTMLButtonElement>('[data-pdf-action="zoom-reset"]')!.click();
    panel.querySelector<HTMLButtonElement>('[data-pdf-fit="page"]')!.click();
    panel.querySelector<HTMLButtonElement>('[data-pdf-view="double"]')!.click();
    panel.querySelector<HTMLButtonElement>('[data-pdf-action="rotate-cw"]')!.click();
    panel.querySelector<HTMLButtonElement>('[data-pdf-filter="night"]')!.click();

    expect(pdfControls.onZoomIn).toHaveBeenCalledTimes(1);
    expect(pdfControls.onZoomOut).toHaveBeenCalledTimes(1);
    expect(pdfControls.onResetScale).toHaveBeenCalledTimes(1);
    expect(pdfControls.onFitMode).toHaveBeenCalledWith('page');
    expect(pdfControls.onViewMode).toHaveBeenCalledWith('double');
    expect(pdfControls.onRotateCw).toHaveBeenCalledTimes(1);
    expect(pdfControls.onFilter).toHaveBeenCalledWith('night');
  });

  it('supports clicking the footer page indicator for direct PDF page jump and rejects invalid input', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const onJumpToPage = vi.fn();
    const chrome = createReaderChrome(host, {
      returnToShelf: vi.fn(),
      pageJumpRange: () => ({ current: 3, total: 12 }),
      onJumpToPage,
    });
    chrome.setProgress({
      chapterTitle: 'Section 1',
      location: '3 / 12',
      progress: 0.25,
    });
    const loc = chrome.footer.querySelector<HTMLElement>('.lightink-reader-chrome-location')!;
    expect(loc.classList.contains('is-clickable')).toBe(true);
    loc.click();

    const form = chrome.footer.querySelector<HTMLFormElement>('.lightink-reader-chrome-page-jump')!;
    const input = form.querySelector<HTMLInputElement>('.lightink-reader-chrome-page-jump-input')!;
    const err = form.querySelector<HTMLElement>('.lightink-reader-chrome-page-jump-error')!;
    expect(form.hidden).toBe(false);
    expect(input.value).toBe('3');

    // Out-of-range page shows inline error and does not jump
    input.value = '99';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(onJumpToPage).not.toHaveBeenCalled();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(err.hidden).toBe(false);

    // Non-numeric input rejected
    input.value = 'abc';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(onJumpToPage).not.toHaveBeenCalled();
    expect(input.getAttribute('aria-invalid')).toBe('true');

    // Valid page jumps and closes input
    input.value = '8';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(onJumpToPage).toHaveBeenCalledWith(8);
    expect(form.hidden).toBe(true);
    expect(loc.hidden).toBe(false);
    chrome.destroy();
  });
});
