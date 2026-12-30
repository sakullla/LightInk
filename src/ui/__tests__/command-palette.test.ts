// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  canOpenPaletteAssistant,
  canTogglePaletteLayout,
  canTogglePaletteSourceMode,
  canTogglePaletteTheme,
  createCommandPalette,
  filterAndGroupPaletteItems,
  matchPaletteItem,
  mergeMatchRanges,
  nextToggledReaderTheme,
  nextToggledShelfTheme,
  parsePaletteQuery,
  resolveSyncPanelThemeHost,
  scorePaletteText,
  splitHighlightSegments,
  type CommandPaletteItem,
  type CommandPaletteLabels,
} from '../command-palette.js';
import {
  applyLibraryTheme,
  LIBRARY_THEME_STORAGE_KEY,
  type LibraryThemeStorage,
} from '../../library/library-theme.js';
import { applyReaderTheme } from '../../reader/reader-theme.js';
import { showSyncPanel, type SyncPanelDeps } from '../../sync/sync-panel.js';
import type { SyncStatus } from '../../sync/sync-client.js';
import type { SyncProfileInput } from '../../sync/webdav-client.js';

const LABELS: CommandPaletteLabels = {
  title: '命令面板',
  quickTitle: '快速切换',
  placeholderQuick: '搜索书籍、标签或输入 > 执行命令…',
  placeholderCommands: '输入命令名称…',
  empty: '未找到匹配项',
  loading: '正在加载…',
  hint: '↑↓ 选择 · Enter 确认 · > 仅命令 · Esc 关闭',
  closeLabel: '关闭',
  categories: {
    tabs: '已打开标签',
    books: '书架藏书',
    recents: '最近文档',
    commands: '命令',
  },
};

function sampleItems(spies: Record<string, () => void> = {}): CommandPaletteItem[] {
  return [
    {
      id: 'tab:1',
      category: 'tabs',
      title: 'design-notes.md',
      subtitle: 'C:/Notes',
      badge: '当前',
      priority: 100,
      run: spies['tab:1'] ?? vi.fn(),
    },
    {
      id: 'book:dune',
      category: 'books',
      title: '沙丘',
      subtitle: '弗兰克·赫伯特 · 科幻',
      keywords: ['Dune', 'Frank Herbert', 'txt'],
      badge: 'TXT',
      priority: 50,
      run: spies['book:dune'] ?? vi.fn(),
    },
    {
      id: 'book:prince',
      category: 'books',
      title: 'The Little Prince',
      subtitle: 'Antoine de Saint-Exupéry',
      badge: 'EPUB',
      priority: 40,
      run: spies['book:prince'] ?? vi.fn(),
    },
    {
      id: 'recent:readme',
      category: 'recents',
      title: 'README.md',
      subtitle: '/srv/docs',
      run: spies['recent:readme'] ?? vi.fn(),
    },
    {
      id: 'cmd:theme',
      category: 'commands',
      title: '切换主题（浅/深）',
      keywords: ['toggle theme', 'dark', 'light'],
      shortcut: 'Ctrl+J',
      priority: 80,
      run: spies['cmd:theme'] ?? vi.fn(),
    },
    {
      id: 'cmd:cheatsheet',
      category: 'commands',
      title: '快捷键速查',
      keywords: ['shortcuts', 'cheatsheet'],
      priority: 60,
      run: spies['cmd:cheatsheet'] ?? vi.fn(),
    },
    {
      id: 'cmd:desktop-only',
      category: 'commands',
      title: '仅桌面命令',
      available: () => false,
      run: spies['cmd:desktop-only'] ?? vi.fn(),
    },
    {
      id: 'cmd:disabled-flag',
      category: 'commands',
      title: '禁用命令',
      available: false,
      run: vi.fn(),
    },
  ];
}

afterEach(() => {
  document.body.replaceChildren();
  document.body.removeAttribute('style');
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('style');
});

describe('command-palette pure helpers', () => {
  it('parsePaletteQuery switches to commands mode on leading >', () => {
    expect(parsePaletteQuery('dune', 'quick')).toEqual({ effectiveMode: 'quick', query: 'dune' });
    expect(parsePaletteQuery('> 主题', 'quick')).toEqual({
      effectiveMode: 'commands',
      query: '主题',
    });
    expect(parsePaletteQuery('  >theme ', 'quick')).toEqual({
      effectiveMode: 'commands',
      query: 'theme',
    });
    expect(parsePaletteQuery('theme', 'commands')).toEqual({
      effectiveMode: 'commands',
      query: 'theme',
    });
    expect(parsePaletteQuery('> theme', 'commands')).toEqual({
      effectiveMode: 'commands',
      query: 'theme',
    });
  });

  it('scores zh/en exact, prefix, word-boundary, substring, and fuzzy subsequence matches', () => {
    const exact = scorePaletteText('沙丘', '沙丘');
    const prefix = scorePaletteText('沙丘救世主', '沙丘');
    const boundary = scorePaletteText('The Little Prince', 'Prince');
    const substring = scorePaletteText('The Little Prince', 'itt');
    const fuzzy = scorePaletteText('The Little Prince', 'tlp');
    const zhFuzzy = scorePaletteText('切换滚动/翻页布局', '切翻布');

    expect(exact).not.toBeNull();
    expect(prefix).not.toBeNull();
    expect(boundary).not.toBeNull();
    expect(substring).not.toBeNull();
    expect(fuzzy).not.toBeNull();
    expect(zhFuzzy).not.toBeNull();

    expect(exact!.score).toBeGreaterThan(prefix!.score);
    expect(boundary!.score).toBeGreaterThan(substring!.score);
    expect(substring!.score).toBeGreaterThan(fuzzy!.score);
    expect(scorePaletteText('沙丘', 'xyz')).toBeNull();
  });

  it('supports cross-field multi-token matching and filters unavailable items', () => {
    const items = sampleItems();
    const dune = items.find((i) => i.id === 'book:dune')!;
    const hit = matchPaletteItem(dune, '沙丘 赫伯特');
    expect(hit).not.toBeNull();
    expect(hit!.titleRanges).toEqual([{ start: 0, end: 2 }]);
    expect(hit!.subtitleRanges.length).toBeGreaterThan(0);

    const unavailable = items.find((i) => i.id === 'cmd:desktop-only')!;
    expect(matchPaletteItem(unavailable, '')).toBeNull();
    expect(matchPaletteItem(unavailable, '桌面')).toBeNull();
  });

  it('merges ranges and splits highlight segments without dropping characters', () => {
    expect(
      mergeMatchRanges([
        { start: 2, end: 4 },
        { start: 0, end: 2 },
        { start: 3, end: 5 },
      ]),
    ).toEqual([{ start: 0, end: 5 }]);

    expect(
      splitHighlightSegments('The Little Prince', [
        { start: 0, end: 1 },
        { start: 4, end: 10 },
      ]),
    ).toEqual([
      { text: 'T', matched: true },
      { text: 'he ', matched: false },
      { text: 'Little', matched: true },
      { text: ' Prince', matched: false },
    ]);
  });

  it('groups available items by category and respects mode & > prefix', () => {
    const items = sampleItems();
    const quick = filterAndGroupPaletteItems(items, { mode: 'quick', rawInput: '' });
    expect(quick.effectiveMode).toBe('quick');
    expect(quick.groups.map((g) => g.category)).toEqual(['tabs', 'books', 'recents', 'commands']);
    expect(quick.flatItems.some((r) => r.item.id === 'cmd:desktop-only')).toBe(false);
    expect(quick.flatItems.some((r) => r.item.id === 'cmd:disabled-flag')).toBe(false);

    const viaPrefix = filterAndGroupPaletteItems(items, { mode: 'quick', rawInput: '> 主题' });
    expect(viaPrefix.effectiveMode).toBe('commands');
    expect(viaPrefix.groups.map((g) => g.category)).toEqual(['commands']);
    expect(viaPrefix.flatItems.map((r) => r.item.id)).toEqual(['cmd:theme']);

    const cmdOnly = filterAndGroupPaletteItems(items, { mode: 'commands', rawInput: '' });
    expect(cmdOnly.groups.map((g) => g.category)).toEqual(['commands']);
    expect(cmdOnly.flatItems.map((r) => r.item.id)).toEqual(['cmd:theme', 'cmd:cheatsheet']);
  });
});

describe('createCommandPalette modal lifecycle and keyboard interactions', () => {
  it('opens in quick/commands mode, switches on > input, navigates via keyboard, and closes before executing', () => {
    const ran: string[] = [];
    let openDuringRun = true;
    const items = sampleItems({
      'cmd:theme': () => {
        openDuringRun = palette.isOpen();
        ran.push('cmd:theme');
      },
      'book:dune': () => {
        ran.push('book:dune');
      },
    });
    const palette = createCommandPalette({
      doc: document,
      getLabels: () => LABELS,
      getItems: () => items,
    });

    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();

    palette.open('quick');
    expect(palette.isOpen()).toBe(true);
    const input = document.querySelector<HTMLInputElement>('.lightink-palette-input')!;
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute('role')).toBe('combobox');

    const dialog = document.querySelector<HTMLElement>('.lightink-palette-dialog')!;
    expect(dialog.dataset.paletteMode).toBe('quick');

    // ArrowDown -> End -> Home navigation updates aria-selected & aria-activedescendant.
    const options = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]'));
    expect(options()[0]!.getAttribute('aria-selected')).toBe('true');

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(options()[1]!.getAttribute('aria-selected')).toBe('true');
    expect(input.getAttribute('aria-activedescendant')).toBe(options()[1]!.id);

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(options()[options().length - 1]!.getAttribute('aria-selected')).toBe('true');

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(options()[0]!.getAttribute('aria-selected')).toBe('true');

    // ArrowUp wraps to last item.
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(options()[options().length - 1]!.getAttribute('aria-selected')).toBe('true');

    // Typing leading > switches to commands mode and highlights matches with <mark>.
    input.value = '> 主题';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(dialog.dataset.paletteMode).toBe('commands');
    expect(options().map((o) => o.dataset.paletteItemId)).toEqual(['cmd:theme']);
    expect(options()[0]!.querySelector('mark.lightink-palette-mark')?.textContent).toBe('主题');

    // Enter closes palette BEFORE invoking item.run() so chained modals never stack.
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(palette.isOpen()).toBe(false);
    expect(openDuringRun).toBe(false);
    expect(ran).toEqual(['cmd:theme']);
    expect(document.activeElement).toBe(opener);

    palette.destroy();
  });

  it('keeps the filtered selection stable under a stationary pointer and shares the mode toggle with >', () => {
    const palette = createCommandPalette({
      doc: document,
      getLabels: () => LABELS,
      getItems: (mode) => sampleItems().filter((item) => mode === 'quick' || item.category === 'commands'),
    });
    palette.open('quick');
    const input = document.querySelector<HTMLInputElement>('.lightink-palette-input')!;
    const toggle = document.querySelector<HTMLButtonElement>('.lightink-palette-commands')!;
    const list = document.querySelector<HTMLElement>('.lightink-palette-list')!;
    const active = (): string | undefined => list.querySelector<HTMLElement>('.is-active')?.dataset.paletteItemId;
    list.querySelector('[data-palette-item-id="book:dune"]')!.dispatchEvent(new MouseEvent('mouseenter'));
    expect(active()).toBe('tab:1');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }));
    expect(active()).toBe('book:dune');
    list.scrollTop = 420;
    input.value = '> 主题';
    input.dispatchEvent(new Event('input'));
    expect(list.scrollTop).toBe(0);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    toggle.click();
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('主题');
    toggle.click();
    expect(active()).toBe('cmd:theme');
    palette.destroy();
  });

  it('guards Arrow/Home/End/Enter/Escape during IME composition (isComposing or keyCode 229)', () => {
    const runFirst = vi.fn();
    const palette = createCommandPalette({
      doc: document,
      getLabels: () => LABELS,
      getItems: () => sampleItems({ 'tab:1': runFirst }),
    });
    palette.open('quick');
    const input = document.querySelector<HTMLInputElement>('.lightink-palette-input')!;

    // isComposing: true on Enter & Escape must not trigger or dismiss.
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }),
    );
    expect(runFirst).not.toHaveBeenCalled();
    expect(palette.isOpen()).toBe(true);

    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true }),
    );
    expect(palette.isOpen()).toBe(true);

    // keyCode: 229 on ArrowDown & Escape must also be ignored.
    const down229 = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true });
    Object.defineProperty(down229, 'keyCode', { value: 229 });
    input.dispatchEvent(down229);
    const firstOpt = document.querySelector<HTMLButtonElement>('[role="option"]')!;
    expect(firstOpt.getAttribute('aria-selected')).toBe('true');

    const esc229 = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    Object.defineProperty(esc229, 'keyCode', { value: 229 });
    document.dispatchEvent(esc229);
    expect(palette.isOpen()).toBe(true);

    // Normal Escape closes cleanly.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(palette.isOpen()).toBe(false);
    palette.destroy();
  });

  it('refuses to stack over an existing active .lightink-modal-overlay', () => {
    const existing = document.createElement('div');
    existing.className = 'lightink-modal-overlay';
    document.body.appendChild(existing);

    const palette = createCommandPalette({
      doc: document,
      getLabels: () => LABELS,
      getItems: () => sampleItems(),
    });

    palette.open('quick');
    expect(palette.isOpen()).toBe(false);
    expect(document.querySelectorAll('.lightink-modal-overlay')).toHaveLength(1);

    existing.remove();
    palette.open('commands');
    expect(palette.isOpen()).toBe(true);
    expect(document.querySelectorAll('.lightink-palette-overlay')).toHaveLength(1);
    palette.destroy();
  });

  it('dynamically syncs surface theme on open (shelf -> editor)', () => {
    const shelf = document.createElement('section');
    shelf.className = 'lightink-library';
    shelf.dataset.libraryTheme = 'ink';
    document.body.appendChild(shelf);

    const palette = createCommandPalette({
      doc: document,
      getLabels: () => LABELS,
      getItems: () => sampleItems(),
    });

    palette.open('quick');
    const overlay = document.querySelector<HTMLElement>('.lightink-palette-overlay')!;
    expect(overlay.dataset.libraryTheme).toBe('ink');
    palette.close();

    // Hide shelf and switch to editor surface: adopted shelf tokens must clear.
    shelf.hidden = true;
    const app = document.createElement('div');
    app.id = 'app';
    app.className = 'is-workspace-editor';
    document.body.appendChild(app);

    palette.open('commands');
    const overlayAfter = document.querySelector<HTMLElement>('.lightink-palette-overlay')!;
    expect(overlayAfter.dataset.libraryTheme).toBeUndefined();
    palette.destroy();
  });

  it('handles async getItems and discards stale results if closed before resolution', async () => {
    let resolveItems: ((items: CommandPaletteItem[]) => void) | null = null;
    const palette = createCommandPalette({
      doc: document,
      getLabels: () => LABELS,
      getItems: () =>
        new Promise<CommandPaletteItem[]>((resolve) => {
          resolveItems = resolve;
        }),
    });

    palette.open('quick');
    expect(document.querySelector('.lightink-palette-empty')?.textContent).toBe(LABELS.loading);

    palette.close();
    resolveItems!(sampleItems());
    await Promise.resolve();
    expect(palette.isOpen()).toBe(false);
    expect(document.querySelector('.lightink-palette-overlay')).toBeNull();
    palette.destroy();
  });

  it('ships responsive 640px width, 44px touch targets, input specificity override, and keyboard-inset rules in command-palette.css', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/ui/command-palette.css'), 'utf-8');
    expect(css).toContain('width: min(640px, calc(100vw - 24px))');
    expect(css).toContain('--lightink-keyboard-inset');
    expect(css).toMatch(/:is\(html\[data-android\], html\[data-touch-primary\]\)[\s\S]*min-height:\s*44px/);
    expect(css).toMatch(/@media \(pointer: coarse\)[\s\S]*min-height:\s*44px/);
    expect(css).toContain('@media (forced-colors: active)');
    // Specificity (0,3,1) and (0,4,1) beat theme.css modal input (0,2,1).
    expect(css).toMatch(
      /\.lightink-modal-dialog\.lightink-palette-dialog\s+input\.lightink-palette-input\s*\{[^}]*border:\s*none[^}]*background:\s*transparent[^}]*box-shadow:\s*none/,
    );
    expect(css).toMatch(
      /\.lightink-modal-dialog\.lightink-palette-dialog\s+input\.lightink-palette-input:focus\s*\{[^}]*border:\s*none[^}]*background:\s*transparent[^}]*box-shadow:\s*none/,
    );
  });

  it('computes surface-aware theme toggles and command availability accurately', () => {
    // Shelf light/dark toggles
    expect(nextToggledShelfTheme('gallery')).toBe('ink');
    expect(nextToggledShelfTheme('paper')).toBe('ink');
    expect(nextToggledShelfTheme('moss')).toBe('ink');
    expect(nextToggledShelfTheme('walnut')).toBe('gallery');
    expect(nextToggledShelfTheme('ink')).toBe('gallery');

    // Reader light/dark toggles
    expect(nextToggledReaderTheme('white')).toBe('night');
    expect(nextToggledReaderTheme('sepia')).toBe('night');
    expect(nextToggledReaderTheme('gray')).toBe('sepia');
    expect(nextToggledReaderTheme('night')).toBe('sepia');

    // Assistant availability: shelf always openable; editor requires open markdown tab; reader requires reader assistant action.
    expect(
      canOpenPaletteAssistant({
        surface: 'shelf',
        isAndroid: true,
        hasActiveMarkdownTab: false,
        hasActiveReaderTab: false,
        hasReaderAssistantAction: false,
        isComicReader: false,
      }),
    ).toBe(true);
    expect(
      canOpenPaletteAssistant({
        surface: 'editor',
        isAndroid: false,
        hasActiveMarkdownTab: false,
        hasActiveReaderTab: false,
        hasReaderAssistantAction: false,
        isComicReader: false,
      }),
    ).toBe(false);
    expect(
      canOpenPaletteAssistant({
        surface: 'editor',
        isAndroid: false,
        hasActiveMarkdownTab: true,
        hasActiveReaderTab: false,
        hasReaderAssistantAction: false,
        isComicReader: false,
      }),
    ).toBe(true);
    expect(
      canOpenPaletteAssistant({
        surface: 'reader',
        isAndroid: false,
        hasActiveMarkdownTab: false,
        hasActiveReaderTab: true,
        hasReaderAssistantAction: false,
        isComicReader: true,
      }),
    ).toBe(false);
    expect(
      canOpenPaletteAssistant({
        surface: 'reader',
        isAndroid: true,
        hasActiveMarkdownTab: false,
        hasActiveReaderTab: true,
        hasReaderAssistantAction: true,
        isComicReader: false,
      }),
    ).toBe(true);

    // Source mode toggle requires editor surface (never toggles hidden background markdown tab on shelf/reader).
    expect(
      canTogglePaletteSourceMode({
        surface: 'shelf',
        isAndroid: false,
        hasActiveMarkdownTab: true,
        hasActiveReaderTab: false,
        hasReaderAssistantAction: false,
        isComicReader: false,
      }),
    ).toBe(false);
    expect(
      canTogglePaletteSourceMode({
        surface: 'reader',
        isAndroid: false,
        hasActiveMarkdownTab: true,
        hasActiveReaderTab: true,
        hasReaderAssistantAction: false,
        isComicReader: false,
      }),
    ).toBe(false);
    expect(
      canTogglePaletteSourceMode({
        surface: 'editor',
        isAndroid: false,
        hasActiveMarkdownTab: true,
        hasActiveReaderTab: false,
        hasReaderAssistantAction: false,
        isComicReader: false,
      }),
    ).toBe(true);

    // Layout & theme toggle gating on shelf vs comic reader
    expect(
      canTogglePaletteLayout({
        surface: 'shelf',
        isAndroid: false,
        hasActiveMarkdownTab: true,
        hasActiveReaderTab: false,
        hasReaderAssistantAction: false,
        isComicReader: false,
      }),
    ).toBe(false);
    expect(
      canTogglePaletteLayout({
        surface: 'reader',
        isAndroid: true,
        hasActiveMarkdownTab: false,
        hasActiveReaderTab: true,
        hasReaderAssistantAction: false,
        isComicReader: false,
      }),
    ).toBe(true);
    expect(
      canTogglePaletteTheme({
        surface: 'reader',
        isAndroid: false,
        hasActiveMarkdownTab: false,
        hasActiveReaderTab: true,
        hasReaderAssistantAction: false,
        isComicReader: true,
      }),
    ).toBe(false);
    expect(
      canTogglePaletteTheme({
        surface: 'shelf',
        isAndroid: true,
        hasActiveMarkdownTab: false,
        hasActiveReaderTab: false,
        hasReaderAssistantAction: false,
        isComicReader: false,
      }),
    ).toBe(true);
  });
});

function createSyncPanelTestDeps(overrides: Partial<SyncPanelDeps> = {}): SyncPanelDeps {
  const idle: SyncStatus = {
    state: 'idle',
    uploaded: 0,
    downloaded: 0,
    conflicts: 0,
  };
  return {
    doc: document,
    webdav: {
      getProfile: vi.fn(async () => null),
      saveProfile: vi.fn(async (input: SyncProfileInput) => ({
        id: input.id ?? 'profile-1',
        name: input.name,
        url: input.url,
        authType: input.authType,
        allowHttp: input.allowHttp === true,
        needsCredential: false,
        updatedAt: 1,
      })),
      testProfile: vi.fn(async () => ({
        reachable: true,
        supportsPropfind: true,
        supportsMkcol: true,
        supportsMove: true,
        supportsConditionalPut: true,
        finalUrl: 'https://dav.example',
      })),
      forgetProfile: vi.fn(async () => undefined),
    },
    sync: {
      status: vi.fn(async () => idle),
      run: vi.fn(async () => idle),
      cancel: vi.fn(async () => undefined),
      listConflicts: vi.fn(async () => []),
      resolveConflict: vi.fn(async () => undefined),
    },
    locale: 'zh-CN',
    ...overrides,
  };
}

function createShelfThemeStorage(themeId: string): LibraryThemeStorage {
  const map = new Map<string, string>([[LIBRARY_THEME_STORAGE_KEY, themeId]]);
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe('resolveSyncPanelThemeHost & WebDAV Sync Panel surface theming', () => {
  it('adopts Dark Markdown Editor body tokens and foreground color even when a hidden Sepia reader tab host exists', () => {
    document.documentElement.dataset.theme = 'dark';
    document.documentElement.style.setProperty('--lightink-bg', '#171614');
    document.documentElement.style.setProperty('--lightink-bg-elevated', '#211f1c');
    document.documentElement.style.setProperty('--lightink-fg', '#e6e1d8');
    document.documentElement.style.colorScheme = 'dark';
    document.documentElement.style.color = 'rgb(255, 255, 255)';
    document.body.style.color = 'rgb(230, 225, 216)';

    const app = document.createElement('div');
    app.id = 'app';
    app.className = 'is-workspace-editor';

    const hiddenTabHost = document.createElement('div');
    hiddenTabHost.className = 'lightink-tab-host';
    hiddenTabHost.style.display = 'none';
    const sepiaReader = document.createElement('section');
    sepiaReader.className = 'lightink-reader';
    applyReaderTheme(sepiaReader, 'sepia');
    hiddenTabHost.appendChild(sepiaReader);
    app.appendChild(hiddenTabHost);
    document.body.appendChild(app);

    const themeHost = resolveSyncPanelThemeHost(document, 'editor');
    expect(themeHost).toBe(document.body);

    showSyncPanel(
      createSyncPanelTestDeps({
        themeHost,
        themeStorage: createShelfThemeStorage('gallery'),
      }),
    );

    const overlay = document.querySelector<HTMLElement>('.lightink-modal-overlay');
    expect(overlay).not.toBeNull();
    expect(overlay!.dataset.readerTheme).toBeUndefined();
    expect(overlay!.dataset.libraryTheme).toBeUndefined();
    expect(overlay!.style.getPropertyValue('--lightink-bg')).toBe('#171614');
    expect(overlay!.style.getPropertyValue('--lightink-bg-elevated')).toBe('#211f1c');
    expect(overlay!.style.getPropertyValue('--lightink-fg')).toBe('#e6e1d8');
    expect(overlay!.style.color).toBe('rgb(230, 225, 216)');
    expect(overlay!.style.colorScheme).toBe('dark');
  });

  it('adopts Dark Markdown Editor body foreground color with no book open and on custom dark themes without color-scheme: dark', () => {
    // Custom dark theme on <html> without `color-scheme: dark`: <html> still has default black CanvasText,
    // while <body> resolves `color: var(--lightink-fg)` from theme.css.
    document.documentElement.style.setProperty('--lightink-bg', '#121417');
    document.documentElement.style.setProperty('--lightink-bg-elevated', '#1c2026');
    document.documentElement.style.setProperty('--lightink-fg', '#dde3ea');
    document.documentElement.style.color = 'rgb(0, 0, 0)';
    document.body.style.color = 'rgb(221, 227, 234)';

    const app = document.createElement('div');
    app.id = 'app';
    app.className = 'is-workspace-editor';
    document.body.appendChild(app);

    const themeHost = resolveSyncPanelThemeHost(document, 'editor');
    expect(themeHost).toBe(document.body);
    expect(resolveSyncPanelThemeHost(document)).toBe(document.body);

    showSyncPanel(
      createSyncPanelTestDeps({
        themeHost,
        themeStorage: createShelfThemeStorage('gallery'),
      }),
    );

    const overlay = document.querySelector<HTMLElement>('.lightink-modal-overlay');
    expect(overlay).not.toBeNull();
    expect(overlay!.dataset.libraryTheme).toBeUndefined();
    expect(overlay!.dataset.readerTheme).toBeUndefined();
    expect(overlay!.style.getPropertyValue('--lightink-bg-elevated')).toBe('#1c2026');
    expect(overlay!.style.getPropertyValue('--lightink-fg')).toBe('#dde3ea');
    expect(overlay!.style.color).toBe('rgb(221, 227, 234)');
  });

  it('resolves visible shelf or visible reader surface while ignoring hidden background reader tabs', () => {
    const app = document.createElement('div');
    app.id = 'app';
    app.className = 'is-workspace-shelf';

    const shelf = document.createElement('section');
    shelf.className = 'lightink-library';
    applyLibraryTheme(shelf, 'ink');

    const hiddenNightTab = document.createElement('div');
    hiddenNightTab.className = 'lightink-tab-host';
    hiddenNightTab.style.display = 'none';
    const hiddenNightReader = document.createElement('section');
    hiddenNightReader.className = 'lightink-reader';
    applyReaderTheme(hiddenNightReader, 'night');
    hiddenNightTab.appendChild(hiddenNightReader);

    const activeReaderTab = document.createElement('div');
    activeReaderTab.className = 'lightink-tab-host';
    activeReaderTab.style.display = 'none';
    const sepiaReader = document.createElement('section');
    sepiaReader.className = 'lightink-reader';
    applyReaderTheme(sepiaReader, 'sepia');
    activeReaderTab.appendChild(sepiaReader);

    app.append(shelf, hiddenNightTab, activeReaderTab);
    document.body.appendChild(app);

    // Shelf surface: picks visible shelf ('ink'), ignoring hidden reader tabs.
    const shelfHost = resolveSyncPanelThemeHost(document, 'shelf');
    expect(shelfHost).toBe(shelf);
    showSyncPanel(createSyncPanelTestDeps({ themeHost: shelfHost }));
    const shelfOverlay = document.querySelector<HTMLElement>('.lightink-modal-overlay');
    expect(shelfOverlay?.dataset.libraryTheme).toBe('ink');
    expect(shelfOverlay?.dataset.readerTheme).toBeUndefined();
    shelfOverlay?.remove();

    // Active Reader surface: hide shelf and display Sepia tab while Night tab stays display:none.
    app.className = 'is-workspace-reader';
    shelf.hidden = true;
    activeReaderTab.style.display = '';

    const readerHost = resolveSyncPanelThemeHost(document, 'reader');
    expect(readerHost).toBe(sepiaReader);
    showSyncPanel(createSyncPanelTestDeps({ themeHost: readerHost }));
    const readerOverlay = document.querySelector<HTMLElement>('.lightink-modal-overlay');
    expect(readerOverlay?.dataset.readerTheme).toBe('sepia');
    expect(readerOverlay?.dataset.libraryTheme).toBeUndefined();
  });
});
