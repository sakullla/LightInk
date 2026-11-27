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
    expect(root.style.getPropertyValue('--lightink-bg')).toBe('#141822');
    expect(root.style.getPropertyValue('--lightink-fg')).toBe('#d3dae6');
    expect(root.style.colorScheme).toBe('dark');
    expect(root.style.color).toMatch(/#d3dae6|rgb\(211,\s*218,\s*230\)/);
    expect(root.style.backgroundColor).toMatch(/#141822|rgb\(20,\s*24,\s*34\)/);
  });

  it('inlines the paper-tier highlight family onto the reading host', () => {
    const root = document.createElement('div');
    applyReaderTheme(root, 'sepia');
    expect(root.style.getPropertyValue('--lightink-bg-sunken')).toBe('#ead9b8');
    expect(root.style.getPropertyValue('--lightink-fg-strong')).toBe('#3e2f1c');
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

  it('maps paper themes onto native caption colors', () => {
    expect(readerNativeWindowChrome('sepia')).toEqual({
      dark: false,
      caption: '#f5e9d2',
      text: '#4e3d28',
    });
    expect(readerNativeWindowChrome('night')).toEqual({
      dark: true,
      caption: '#141822',
      text: '#d3dae6',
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
      caption: '#f6f7f9',
      text: '#1c2128',
    });
    expect(libraryNativeWindowChrome('paper')).toEqual({
      dark: false,
      caption: '#faf8f4',
      text: '#25231f',
    });
    expect(libraryNativeWindowChrome('moss')).toEqual({
      dark: false,
      caption: '#f2f6f4',
      text: '#1c2823',
    });
    expect(libraryNativeWindowChrome('walnut')).toEqual({
      dark: true,
      caption: '#1a1715',
      text: '#ece6de',
    });
    expect(libraryNativeWindowChrome('ink')).toEqual({
      dark: true,
      caption: '#12151a',
      text: '#e3e8f0',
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
    expect(overlay.style.getPropertyValue('--lightink-border-strong')).toBe('#c5cedb');
    expect(overlay.style.getPropertyValue('--lightink-shadow-strong')).toContain('rgba(17, 21, 28');
    expect(overlay.dataset.libraryTheme).toBe('gallery');
    expect(overlay.parentElement).toBe(document.body);
    overlay.remove();
    host.remove();
    document.body.style.removeProperty('--lightink-bg-elevated');
  });
});
