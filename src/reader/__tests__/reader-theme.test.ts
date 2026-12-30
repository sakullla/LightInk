// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';

import {
  adoptLibraryOverlayTheme,
  applyLibraryTheme,
  DEFAULT_LIBRARY_THEME,
  libraryNativeWindowChrome,
  LIBRARY_THEME_STORAGE_KEY,
  loadLibraryTheme,
  mountLibraryOverlay,
  parseLibraryTheme,
  saveLibraryTheme,
} from '../../library/library-theme.js';
import { THEME_STORAGE_KEY } from '../../theme/theme-service.js';
import {
  applyReaderTheme,
  COMIC_NATIVE_WINDOW_CHROME,
  COMIC_WINDOW_CHROME_CLASS,
  DEFAULT_READER_THEME,
  hostShowsComicReader,
  loadReaderTheme,
  parseReaderTheme,
  READER_THEME_STORAGE_KEY,
  READER_THEME_INLINE_VARS,
  READER_THEMES,
  readerNativeWindowChrome,
  resetReaderTheme,
  saveReaderTheme,
  syncComicWindowChromeClass,
} from '../reader-theme.js';

describe('reader paper themes', () => {
  it('defaults to sepia and never writes the editor theme key', () => {
    const store: Record<string, string> = {};
    const storage = {
      getItem: (key: string) => store[key] ?? null,
      setItem: (key: string, value: string) => {
        store[key] = value;
      },
    };
    expect(parseReaderTheme(null)).toBe(DEFAULT_READER_THEME);
    expect(parseReaderTheme('midnight')).toBe('sepia');
    expect(loadReaderTheme(storage)).toBe('sepia');
    expect(saveReaderTheme(storage, 'night')).toBe('night');
    expect(store[READER_THEME_STORAGE_KEY]).toBe('night');
    expect(store[THEME_STORAGE_KEY]).toBeUndefined();
  });

  it('stamps paper tokens on the reading host only', () => {
    const root = document.createElement('div');
    applyReaderTheme(root, 'night');
    expect(root.dataset.readerTheme).toBe('night');
    expect(root.style.getPropertyValue('--lightink-bg')).toBe('#12141A');
    expect(root.style.getPropertyValue('--lightink-fg')).toBe('#D5DBE6');
    expect(root.style.getPropertyValue('--lightink-selection')).toContain('var(--lightink-accent)');
    expect(root.style.colorScheme).toBe('dark');
    expect(root.style.color).toMatch(/#d5dbe6|rgb\(213,\s*219,\s*230\)/i);
    expect(root.style.backgroundColor).toMatch(/#12141a|rgb\(18,\s*20,\s*26\)/i);
  });

  it('inlines the paper-tier highlight family onto the reading host', () => {
    const root = document.createElement('div');
    applyReaderTheme(root, 'sepia');
    expect(root.style.getPropertyValue('--lightink-bg-sunken')).toBe('#F1EBDC');
    expect(root.style.getPropertyValue('--lightink-fg-strong')).toBe('#241B11');
    expect(root.style.getPropertyValue('--lightink-highlight')).toBe('#e3c96e');
    expect(root.style.getPropertyValue('--lightink-highlight-ink')).toBe('#574f1f');
    const dark = document.createElement('div');
    applyReaderTheme(dark, 'gray');
    expect(dark.style.getPropertyValue('--lightink-highlight')).toBe('#8a7430');
    expect(dark.style.getPropertyValue('--lightink-highlight-ink')).toBe('#f0e2ac');
  });

  it('resets a shared pane so reader paper does not outrank editor themes', () => {
    const pane = document.createElement('div');
    applyReaderTheme(pane, 'sepia');
    resetReaderTheme(pane);
    expect(pane.dataset.readerTheme).toBeUndefined();
    for (const name of READER_THEME_INLINE_VARS) {
      expect(pane.style.getPropertyValue(name), name).toBe('');
    }
    expect(pane.style.getPropertyValue('--lightink-bg')).toBe('');
    expect(pane.style.getPropertyValue('--lightink-bg-elevated')).toBe('');
    expect(pane.style.getPropertyValue('--lightink-bg-sunken')).toBe('');
    expect(pane.style.getPropertyValue('--lightink-fg')).toBe('');
    expect(pane.style.getPropertyValue('--lightink-fg-strong')).toBe('');
    expect(pane.style.getPropertyValue('--lightink-muted')).toBe('');
    expect(pane.style.getPropertyValue('--lightink-border')).toBe('');
    expect(pane.style.getPropertyValue('--lightink-highlight')).toBe('');
    expect(pane.style.getPropertyValue('--lightink-highlight-ink')).toBe('');
    expect(pane.style.colorScheme).toBe('');
    expect(pane.style.color).toBe('');
    expect(pane.style.backgroundColor).toBe('');
  });

  it('keeps secondary copy and actions readable on every paper preset', () => {
    const luma = (hex: string): number => {
      const rgb = [1, 3, 5].map((offset) => {
        const c = parseInt(hex.slice(offset, offset + 2), 16) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return rgb[0]! * 0.2126 + rgb[1]! * 0.7152 + rgb[2]! * 0.0722;
    };
    const contrast = (a: string, b: string): number =>
      (Math.max(luma(a), luma(b)) + 0.05) / (Math.min(luma(a), luma(b)) + 0.05);
    for (const paper of READER_THEMES) {
      for (const bg of [paper.page, paper.elevated, paper.sunken]) {
        expect(contrast(paper.muted, bg), paper.id).toBeGreaterThanOrEqual(4.5);
        expect(contrast(paper.accentInk, bg), paper.id).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(paper.accent, paper.accentContrast), paper.id).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('maps paper themes onto native caption colors', () => {
    expect(readerNativeWindowChrome('sepia')).toEqual({
      dark: false,
      caption: '#F8F4EA',
      text: '#39332A',
    });
    expect(readerNativeWindowChrome('night')).toEqual({
      dark: true,
      caption: '#12141A',
      text: '#D5DBE6',
    });
    expect(COMIC_NATIVE_WINDOW_CHROME).toEqual({
      dark: true,
      caption: '#111111',
      text: '#e6e6e6',
    });
  });

  it('only treats the active host as a comic window', () => {
    const comic = document.createElement('div');
    const pages = document.createElement('div');
    pages.dataset.comicReader = 'true';
    comic.appendChild(pages);
    comic.style.display = 'none';
    const epub = document.createElement('div');
    epub.appendChild(document.createElement('div'));
    document.body.append(comic, epub);

    expect(hostShowsComicReader(comic)).toBe(true);
    expect(hostShowsComicReader(epub)).toBe(false);
    expect(hostShowsComicReader(null)).toBe(false);
    expect(document.querySelector('[data-comic-reader="true"]')).not.toBeNull();

    const app = document.createElement('div');
    syncComicWindowChromeClass(app, hostShowsComicReader(epub));
    expect(app.classList.contains(COMIC_WINDOW_CHROME_CLASS)).toBe(false);
    syncComicWindowChromeClass(app, hostShowsComicReader(comic));
    expect(app.classList.contains(COMIC_WINDOW_CHROME_CLASS)).toBe(true);
    comic.remove();
    epub.remove();
  });
});

describe('library shelf themes', () => {
  it('defaults to gallery and never writes editor or reader theme keys', () => {
    const store: Record<string, string> = {};
    const storage = {
      getItem: (key: string) => store[key] ?? null,
      setItem: (key: string, value: string) => {
        store[key] = value;
      },
    };
    expect(parseLibraryTheme(null)).toBe(DEFAULT_LIBRARY_THEME);
    expect(parseLibraryTheme('warm-light')).toBe('gallery');
    expect(loadLibraryTheme(storage)).toBe('gallery');
    expect(saveLibraryTheme(storage, 'ink')).toBe('ink');
    expect(store[LIBRARY_THEME_STORAGE_KEY]).toBe('ink');
    expect(store[THEME_STORAGE_KEY]).toBeUndefined();
    expect(store[READER_THEME_STORAGE_KEY]).toBeUndefined();
  });

  it('selects a shelf preset without stamping inline tokens', () => {
    const root = document.createElement('div');
    applyLibraryTheme(root, 'walnut');
    expect(root.dataset.libraryTheme).toBe('walnut');
    expect(root.style.getPropertyValue('--lightink-bg')).toBe('');
    expect(root.style.getPropertyValue('--lightink-accent')).toBe('');
    expect(root.style.colorScheme).toBe('');
  });

  it('maps shelf themes onto native caption colors', () => {
    expect(libraryNativeWindowChrome('gallery')).toEqual({
      dark: false,
      caption: '#fbfbf9',
      text: '#24312e',
    });
    expect(libraryNativeWindowChrome('paper')).toEqual({
      dark: false,
      caption: '#faf7f0',
      text: '#24201a',
    });
    expect(libraryNativeWindowChrome('moss')).toEqual({
      dark: false,
      caption: '#f3f6f3',
      text: '#1c2620',
    });
    expect(libraryNativeWindowChrome('walnut')).toEqual({
      dark: true,
      caption: '#161619',
      text: '#eae8e3',
    });
    expect(libraryNativeWindowChrome('ink')).toEqual({
      dark: true,
      caption: '#161d1d',
      text: '#e1e9e5',
    });
  });

  it('copies shelf tokens onto a body-mounted overlay so it does not use editor paper', () => {
    const host = document.createElement('div');
    applyLibraryTheme(host, 'gallery');
    document.body.style.setProperty('--lightink-bg-elevated', '#fffaf2');
    document.body.append(host);
    const overlay = document.createElement('div');
    adoptLibraryOverlayTheme(overlay, host);
    mountLibraryOverlay(overlay, host);
    expect(overlay.style.getPropertyValue('--lightink-bg-elevated')).toBe('#ffffff');
    expect(overlay.style.getPropertyValue('--lightink-border-strong')).toBe('#bfcac3');
    expect(overlay.style.getPropertyValue('--lightink-shadow-strong')).toContain('rgba(17, 39, 31');
    expect(overlay.dataset.libraryTheme).toBe('gallery');
    expect(overlay.parentElement).toBe(document.body);
    overlay.remove();
    host.remove();
    document.body.style.removeProperty('--lightink-bg-elevated');
  });
});
