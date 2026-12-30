// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  defaultReaderChromePanelCopy,
  fillReaderTypographyPanel,
} from '../reader-chrome-panels.js';
import { DEFAULT_READER_TYPOGRAPHY } from '../reader-typography.js';
import { defaultComicPreferences, loadComicPreferences, saveComicPreferences } from '../comic-preferences.js';
import { renderCbzInto } from '../formats/cbz.js';
import type { ArchiveProvider, ArchiveReadProgress } from '../sources/types.js';

describe('R5 text reader typography, publisher normalization & TOC bar', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('renders paragraphSpacing, textAlign, textIndent, and pageMargin in flow typography panel', () => {
    const panel = document.createElement('div');
    const onTypography = vi.fn();
    fillReaderTypographyPanel(
      panel,
      DEFAULT_READER_TYPOGRAPHY,
      'sepia',
      defaultReaderChromePanelCopy(),
      onTypography,
      vi.fn(),
      vi.fn(),
      'paginated',
      vi.fn(),
      'flow',
    );
    expect(panel.querySelector('[data-type-section="paragraph-spacing"]')).not.toBeNull();
    expect(panel.querySelector('[data-type-section="text-align"]')).not.toBeNull();
    expect(panel.querySelector('[data-type-section="text-indent"]')).not.toBeNull();
    expect(panel.querySelector('[data-type-section="page-margin"]')).not.toBeNull();

    panel.querySelector<HTMLButtonElement>('[data-paragraph-spacing="relaxed"]')!.click();
    panel.querySelector<HTMLButtonElement>('[data-text-align="justify"]')!.click();
    const indentSwitch = panel.querySelector<HTMLButtonElement>(
      '[data-type-section="text-indent"] [role="switch"]',
    )!;
    expect(indentSwitch.getAttribute('aria-checked')).toBe('false');
    indentSwitch.click();
    panel.querySelector<HTMLButtonElement>('[data-page-margin="wide"]')!.click();

    expect(onTypography).toHaveBeenCalledWith({ paragraphSpacing: 'relaxed' });
    expect(onTypography).toHaveBeenCalledWith({ textAlign: 'justify' });
    expect(onTypography).toHaveBeenCalledWith({ textIndent: true });
    expect(onTypography).toHaveBeenCalledWith({ pageMargin: 'wide' });
  });

  it('uses ::before straight vertical indicator on TOC active items without inset box-shadow arc distortion', () => {
    const readerCss = readFileSync(resolve(process.cwd(), 'src/reader/reader.css'), 'utf-8');
    const panelsCss = readFileSync(
      resolve(process.cwd(), 'src/reader/reader-chrome-panels.css'),
      'utf-8',
    );
    // Keep the indicator in the panel stylesheet, with no competing reader override.
    expect(readerCss).not.toMatch(/\.lightink-reader-toc-item\.is-current::before/);
    expect(readerCss).not.toMatch(
      /\.lightink-reader-toc-item\.is-current[^{]*\{[^}]*box-shadow:\s*inset\s+\d+px\s+0\s+0/,
    );
    expect(panelsCss).toMatch(/\.lightink-reader-toc-item\.is-current::before/);
    expect(panelsCss).not.toMatch(
      /\.lightink-reader-toc-item\.is-current[^{]*\{[^}]*box-shadow:\s*inset\s+\d+px\s+0\s+0/,
    );
  });

  it('normalizes publisher body p/li/dd/blockquote while protecting headings, code, tables, and figures in FLOW_FRAME_CSS', () => {
    const flow = readFileSync(resolve(process.cwd(), 'src/reader/flow-renderer.ts'), 'utf-8');
    expect(flow).toContain('body p,\nbody li,\nbody dd,\nbody blockquote');
    expect(flow).toContain('var(--lightink-reader-paragraph-spacing');
    expect(flow).toContain('var(--lightink-reader-text-indent');
    expect(flow).toContain('var(--lightink-reader-text-align');
    expect(flow).toContain('pre, code, kbd, samp');
    expect(flow).toContain('table, th, td');
    expect(flow).toContain('h1, h2, h3, h4, h5, h6');
  });

  it('renders full-bleed editorial paper canvas without floating card borders while preserving scroll page-margin variable', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/reader/reader.css'), 'utf-8');
    expect(css).toMatch(
      /\.lightink-reader\[data-reading-layout='scroll'\] \.lightink-reader-chapter\s*\{[^}]*padding:\s*1\.25rem var\(--lightink-reader-sheet-pad-x\) 2rem;[^}]*border:\s*none;[^}]*border-radius:\s*0;[^}]*box-shadow:\s*none;/,
    );
    expect(css).toMatch(
      /\.lightink-reader:not\(\[data-reading-layout='scroll'\]\) \.lightink-reader-chapter\.is-active\s*\{[^}]*background:\s*var\(--lightink-conceal-page-background,\s*var\(--lightink-bg\)\);[^}]*border:\s*none;[^}]*border-radius:\s*0;[^}]*box-shadow:\s*none;/,
    );
  });
});

describe('R7 comic strip width/gap, panel controls & in-canvas solid decode progress', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('persists stripWidth and stripGap per book and exposes them in comic typography sheet', () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
    };
    const base = defaultComicPreferences('ltr');
    expect(base.stripWidth).toBe('wide');
    expect(base.stripGap).toBe('none');

    saveComicPreferences(
      storage,
      { ...base, mode: 'strip', stripWidth: 'narrow', stripGap: 'normal' },
      'book-strip-1',
    );
    const loaded = loadComicPreferences(storage, 'ltr', 'book-strip-1');
    expect(loaded.stripWidth).toBe('narrow');
    expect(loaded.stripGap).toBe('normal');

    const panel = document.createElement('div');
    const onPreferences = vi.fn();
    fillReaderTypographyPanel(
      panel,
      DEFAULT_READER_TYPOGRAPHY,
      'sepia',
      defaultReaderChromePanelCopy(),
      vi.fn(),
      vi.fn(),
      vi.fn(),
      'paginated',
      vi.fn(),
      'comic',
      { preferences: loaded, onPreferences },
    );
    expect(panel.querySelector('[data-type-section="comic-strip-width"]')).not.toBeNull();
    expect(panel.querySelector('[data-type-section="comic-strip-gap"]')).not.toBeNull();
    expect(panel.querySelectorAll('[data-type-section="comic-spread"] button')).toHaveLength(3);

    panel.querySelector<HTMLButtonElement>('[data-comic-strip-width="medium"]')!.click();
    panel.querySelector<HTMLButtonElement>('[data-comic-strip-gap="compact"]')!.click();
    expect(onPreferences).toHaveBeenCalledWith({ stripWidth: 'medium' });
    expect(onPreferences).toHaveBeenCalledWith({ stripGap: 'compact' });

    // Paged double mode shows spreadOffset toggle
    fillReaderTypographyPanel(
      panel,
      DEFAULT_READER_TYPOGRAPHY,
      'sepia',
      defaultReaderChromePanelCopy(),
      vi.fn(),
      vi.fn(),
      vi.fn(),
      'paginated',
      vi.fn(),
      'comic',
      { preferences: { ...base, mode: 'paged', spread: 'double' }, onPreferences },
    );
    expect(panel.querySelector('[data-type-section="comic-spread-offset"]')).not.toBeNull();
  });

  it('shows in-canvas progress banner during solid archive sequential decode and applies strip width/gap', async () => {
    const progressListeners = new Set<(p: ArchiveReadProgress) => void>();
    const emitProgress = (p: ArchiveReadProgress): void => {
      for (const listener of progressListeners) listener(p);
    };
    const provider: ArchiveProvider = {
      accessMode: 'sequential',
      entries: [
        { id: '1', filename: '01.jpg', uncompressedSize: 100, compressedSize: 100, directory: false },
        { id: '2', filename: '02.jpg', uncompressedSize: 100, compressedSize: 100, directory: false },
      ],
      readEntry: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      subscribeProgress: (listener) => {
        progressListeners.add(listener);
        return () => {
          progressListeners.delete(listener);
        };
      },
      close: async () => undefined,
    };

    const container = document.createElement('div');
    document.body.appendChild(container);
    const handle = await renderCbzInto(provider, container, undefined, {
      preferenceStorage: null,
    });

    const banner = container.querySelector<HTMLElement>('.lightink-reader-comic-progress')!;
    expect(banner).not.toBeNull();
    emitProgress({ phase: 'sequential', currentEntry: 0, targetEntry: 1, decodedBytes: 100 });
    expect(banner.hidden).toBe(false);
    expect(banner.querySelector('.lightink-reader-comic-progress-fill')?.getAttribute('style')).toContain(
      '50%',
    );
    emitProgress({ phase: 'sequential', currentEntry: 1, targetEntry: 1, decodedBytes: 200 });
    expect(banner.hidden).toBe(true);

    // Switching to strip applies strip width & gap variables and datasets
    handle.setPreferences({ mode: 'strip', stripWidth: 'medium', stripGap: 'normal' });
    expect(container.dataset.comicStripWidth).toBe('medium');
    expect(container.dataset.comicStripGap).toBe('normal');
    expect(container.style.getPropertyValue('--lightink-comic-strip-max-width')).toBe('780px');
    expect(container.style.getPropertyValue('--lightink-comic-strip-gap')).toBe('18px');

    await handle.destroy();
  });

  it('clears the in-canvas loading progress banner when a slow comic page fails into showPageError', async () => {
    let rejectPage2: ((err: Error) => void) | undefined;
    const provider: ArchiveProvider = {
      accessMode: 'random',
      entries: [
        { id: '1', filename: '01.jpg', uncompressedSize: 100, compressedSize: 100, directory: false },
        { id: '2', filename: '02.jpg', uncompressedSize: 100, compressedSize: 100, directory: false },
      ],
      readEntry: (id) => {
        if (id === '1') {
          return Promise.resolve(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
        }
        return new Promise<Uint8Array>((_resolve, reject) => {
          rejectPage2 = reject;
        });
      },
      close: async () => undefined,
    };

    const container = document.createElement('div');
    document.body.appendChild(container);
    const handle = await renderCbzInto(provider, container, undefined, {
      preferenceStorage: null,
    });

    vi.useFakeTimers();
    try {
      handle.scrollToPage(2);
      const banner = container.querySelector<HTMLElement>('.lightink-reader-comic-progress')!;
      // Advance past COMIC_LOADING_BANNER_DELAY_MS (120ms) so the loading banner becomes visible.
      await vi.advanceTimersByTimeAsync(150);
      expect(banner.hidden).toBe(false);

      // Fail page 2: error card renders and loading banner must be hidden immediately.
      expect(rejectPage2).toBeTypeOf('function');
      rejectPage2!(new Error('corrupt page'));
      await vi.advanceTimersByTimeAsync(0);
      expect(container.querySelector('.lightink-reader-comic-error')).not.toBeNull();
      expect(banner.hidden).toBe(true);
    } finally {
      vi.useRealTimers();
      await handle.destroy();
    }
  });
});
