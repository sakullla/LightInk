// @vitest-environment jsdom
/**
 * Reader flow layout is keyed separately from the editor Markdown layout.
 *
 * Contract for `src/reader/reader-layout.ts`:
 * - `READER_FLOW_LAYOUT_STORAGE_KEY` is `lightink.reader.flow.layout`
 * - default / missing / corrupt storage is `paginated`
 * - load/save never read or write `lightink.reading.layout`
 * - column math reuses `readingColumnLayout` with the stored measure
 * - paginated flow keeps book-like side gutters and caps column measure
 * - PDF and comics do not use text dual-column
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import type { InsertElementId } from '../../editor/insert-commands.js';
import { createAppShell, type AppShellActions } from '../../ui/app-shell.js';
import { ShortcutRegistry } from '../../ui/shortcuts.js';
import type { BuiltinThemeId } from '../../theme/theme-service.js';
import {
  createFlowRenderer,
  eventTargetsFlowScroller,
  swallowWheelOverPinnedOverlay,
  type FlowRendererHooks,
} from '../flow-renderer.js';
import { sessionRemoteImagePolicy } from '../../media/remote-image-policy.js';

import {
  applyReadingLayout,
  READING_LAYOUT_STORAGE_KEY,
  readerPageHostOwnsWindowWheel,
  saveReadingLayout,
} from '../../ui/reading-layout.js';
import {
  READER_FLOW_LAYOUT_STORAGE_KEY,
  READER_FLOW_PAGED_PADDING_X_REM,
  applyMarkdownDocumentLayout,
  applyReaderDocumentLayout,
  applyReaderLayout,
  restoreEditorDocumentLayout,
  clampReaderPageExtent,
  readerPageInnerPadPx,
  readerSurfaceIsCompact,
  loadReaderLayout,
  parseReaderLayout,
  readerFlowColumnLayout,
  readerFlowSpreadFromTypography,
  readerFlowUsesTextColumns,
  readerPageSpread,
  saveReaderLayout,
} from '../reader-layout.js';
import { DEFAULT_READER_TYPOGRAPHY } from '../reader-typography.js';

function memoryStorage(initial: Record<string, string> = {}): {
  store: Record<string, string>;
  storage: { getItem(key: string): string | null; setItem(key: string, value: string): void };
} {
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

describe('parseReaderLayout', () => {
  it('defaults a long flowing book to paginated, not continuous scroll', () => {
    expect(parseReaderLayout(null)).toBe('paginated');
    expect(parseReaderLayout(undefined)).toBe('paginated');
    expect(parseReaderLayout('')).toBe('paginated');
    expect(parseReaderLayout('paginated')).toBe('paginated');
    expect(parseReaderLayout('scroll')).toBe('scroll');
    expect(parseReaderLayout('other')).toBe('paginated');
  });
});

describe('load/saveReaderLayout', () => {
  it('persists the reader flow key and does not rewrite the editor layout key', () => {
    const { store, storage } = memoryStorage();
    saveReadingLayout(storage, 'scroll');
    expect(loadReaderLayout(storage)).toBe('paginated');
    expect(store[READING_LAYOUT_STORAGE_KEY]).toBe('scroll');

    saveReaderLayout(storage, 'paginated');
    expect(store[READER_FLOW_LAYOUT_STORAGE_KEY]).toBe('paginated');
    expect(store[READING_LAYOUT_STORAGE_KEY]).toBe('scroll');
    expect(loadReaderLayout(storage)).toBe('paginated');

    saveReaderLayout(storage, 'scroll');
    expect(loadReaderLayout(storage)).toBe('scroll');
    expect(store[READING_LAYOUT_STORAGE_KEY]).toBe('scroll');
  });

  it('returns paginated when storage is missing, throws, or holds corrupt JSON', () => {
    expect(loadReaderLayout(null)).toBe('paginated');
    expect(loadReaderLayout(undefined)).toBe('paginated');
    expect(
      loadReaderLayout({
        getItem: () => {
          throw new Error('blocked');
        },
        setItem: () => undefined,
      }),
    ).toBe('paginated');
    expect(
      loadReaderLayout({
        getItem: () => '{',
        setItem: () => undefined,
      }),
    ).toBe('paginated');
  });

  it('ignores save failures and never writes the editor key', () => {
    const written: string[] = [];
    saveReaderLayout(
      {
        getItem: () => null,
        setItem: (key: string) => {
          written.push(key);
          throw new Error('quota');
        },
      },
      'scroll',
    );
    expect(written).toEqual([READER_FLOW_LAYOUT_STORAGE_KEY]);
  });
});

describe('applyReaderDocumentLayout', () => {
  afterEach(() => {
    delete document.documentElement.dataset.readingLayout;
    delete document.documentElement.dataset.workspaceMode;
    document.documentElement.classList.remove('is-paginated');
  });

  function fakeRoot(): {
    dataset: DOMStringMap;
    classList: DOMTokenList;
    classNames: Set<string>;
  } {
    const classNames = new Set<string>();
    return {
      dataset: {} as DOMStringMap,
      classNames,
      classList: {
        toggle(name: string, force?: boolean) {
          if (force === true) classNames.add(name);
          else classNames.delete(name);
          return force === true;
        },
      } as unknown as DOMTokenList,
    };
  }

  it('mirrors the reader flow key onto the document host in reader workspace', () => {
    const root = fakeRoot();
    expect(applyReaderDocumentLayout(root, 'reader', 'paginated', 'scroll')).toBe('paginated');
    expect(root.dataset.readingLayout).toBe('paginated');
    expect(root.dataset.workspaceMode).toBe('reader');
    expect(root.classNames.has('is-paginated')).toBe(true);

    applyReaderDocumentLayout(root, 'reader', 'scroll', 'paginated');
    expect(root.dataset.readingLayout).toBe('scroll');
    expect(root.classNames.has('is-paginated')).toBe(false);
  });

  it('restores the editor layout when leaving reader workspace and does not write keys', () => {
    const root = fakeRoot();
    const { store, storage } = memoryStorage({
      [READING_LAYOUT_STORAGE_KEY]: 'paginated',
      [READER_FLOW_LAYOUT_STORAGE_KEY]: 'paginated',
    });
    applyReaderDocumentLayout(root, 'editor', 'paginated', 'scroll');
    expect(root.dataset.readingLayout).toBe('scroll');
    expect(root.dataset.workspaceMode).toBe('editor');
    expect(root.classNames.has('is-paginated')).toBe(false);
    applyReaderDocumentLayout(root, 'editor', 'scroll', 'paginated');
    expect(root.dataset.readingLayout).toBe('paginated');
    expect(store[READING_LAYOUT_STORAGE_KEY]).toBe('paginated');
    expect(store[READER_FLOW_LAYOUT_STORAGE_KEY]).toBe('paginated');
    expect(loadReaderLayout(storage)).toBe('paginated');
  });

  it('keeps the reader key on the document host when the editor applier runs', () => {
    applyReaderDocumentLayout(document.documentElement, 'reader', 'paginated', 'scroll');
    expect(document.documentElement.dataset.readingLayout).toBe('paginated');
    applyReadingLayout(document.documentElement, 'scroll');
    expect(document.documentElement.dataset.readingLayout).toBe('paginated');
    expect(document.documentElement.classList.contains('is-paginated')).toBe(true);
  });
});

describe('restoreEditorDocumentLayout', () => {
  afterEach(() => {
    delete document.documentElement.dataset.readingLayout;
    delete document.documentElement.dataset.workspaceMode;
    document.documentElement.classList.remove('is-paginated');
  });

  it('clears a leftover reader paginated stamp so Markdown scroll mode can use overflow-y', () => {
    applyReaderDocumentLayout(document.documentElement, 'reader', 'paginated', 'scroll');
    expect(document.documentElement.dataset.readingLayout).toBe('paginated');
    expect(document.documentElement.dataset.workspaceMode).toBe('reader');
    expect(document.documentElement.classList.contains('is-paginated')).toBe(true);

    expect(restoreEditorDocumentLayout(document.documentElement, 'scroll')).toBe('scroll');
    expect(document.documentElement.dataset.readingLayout).toBe('scroll');
    expect(document.documentElement.dataset.workspaceMode).toBe('editor');
    expect(document.documentElement.classList.contains('is-paginated')).toBe(false);
  });

  it('keeps the editor paginated key when Markdown itself is in page mode', () => {
    applyReaderDocumentLayout(document.documentElement, 'reader', 'paginated', 'scroll');
    expect(restoreEditorDocumentLayout(document.documentElement, 'paginated')).toBe('paginated');
    expect(document.documentElement.dataset.readingLayout).toBe('paginated');
    expect(document.documentElement.dataset.workspaceMode).toBe('editor');
  });
});

describe('applyMarkdownDocumentLayout', () => {
  afterEach(() => {
    delete document.documentElement.dataset.readingLayout;
    delete document.documentElement.dataset.workspaceMode;
    document.documentElement.classList.remove('is-paginated');
  });

  it('clears leftover reader pagination without flipping workspaceMode to editor', () => {
    applyReaderDocumentLayout(document.documentElement, 'reader', 'paginated', 'scroll');
    expect(document.documentElement.dataset.readingLayout).toBe('paginated');
    expect(document.documentElement.dataset.workspaceMode).toBe('reader');
    expect(document.documentElement.classList.contains('is-paginated')).toBe(true);

    expect(applyMarkdownDocumentLayout(document.documentElement, 'scroll')).toBe('scroll');
    expect(document.documentElement.dataset.readingLayout).toBe('scroll');
    expect(document.documentElement.dataset.workspaceMode).toBe('reader');
    expect(document.documentElement.classList.contains('is-paginated')).toBe(false);
  });

  it('keeps the editor paginated key when Markdown itself is in page mode', () => {
    applyReaderDocumentLayout(document.documentElement, 'reader', 'paginated', 'scroll');
    expect(applyMarkdownDocumentLayout(document.documentElement, 'paginated')).toBe('paginated');
    expect(document.documentElement.dataset.readingLayout).toBe('paginated');
    expect(document.documentElement.dataset.workspaceMode).toBe('reader');
  });
});

describe('applyReaderLayout', () => {
  it('stamps the flow root so the first screen can paginate independently of the editor', () => {
    const classNames = new Set<string>();
    const root = {
      dataset: {} as DOMStringMap,
      classList: {
        toggle(name: string, force?: boolean) {
          if (force === true) classNames.add(name);
          else classNames.delete(name);
          return force === true;
        },
      } as unknown as DOMTokenList,
    };
    applyReaderLayout(root, 'paginated');
    expect(root.dataset.readingLayout).toBe('paginated');
    expect(classNames.has('is-paginated')).toBe(true);
    applyReaderLayout(root, 'scroll');
    expect(root.dataset.readingLayout).toBe('scroll');
    expect(classNames.has('is-paginated')).toBe(false);
  });
});

describe('readerFlowColumnLayout', () => {
  it('opens two columns in a 1200–1400 CSS-pixel pane at the default 22rem measure', () => {
    expect(readerFlowColumnLayout(1200, 16, 22).columns).toBe(2);
    expect(readerFlowColumnLayout(1300, 16, 22).columns).toBe(2);
    expect(readerFlowColumnLayout(1400, 16, 22).columns).toBe(2);
  });

  it('falls back to one column when the pane cannot hold a comfortable measure', () => {
    expect(readerFlowColumnLayout(700, 16, 22).columns).toBe(1);
    expect(readerFlowColumnLayout(1300, 16, 40).columns).toBe(1);
  });
});

describe('readerFlowUsesTextColumns', () => {
  it('keeps text dual-column on flow only; PDF and comics stay on their own engines', () => {
    expect(readerFlowUsesTextColumns('flow')).toBe(true);
    expect(readerFlowUsesTextColumns('pdf')).toBe(false);
    expect(readerFlowUsesTextColumns('comic')).toBe(false);
  });

  it('gives the PDF page host overflow:auto without depending on paginated html', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/reader/reader.css'), 'utf-8');
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-reader-format='pdf'\]\[data-reader-active='true'\][\s\S]*?\{[^}]*overflow:\s*auto/,
    );
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-reader-format='pdf'\]\[data-reader-active='true'\][\s\S]*?\{[^}]*flex-direction:\s*column/,
    );
    expect(css).not.toMatch(
      /html\[data-display='(?:qhd|uhd|xuhd)'\][^{]*\.lightink-reader-pages\[data-reader-format='pdf'\][^{]*\{[^}]*flex-wrap:\s*wrap/,
    );
    expect(css).toMatch(
      /\.lightink-reader:has\(>\s*\.lightink-reader-pages\[data-reader-active='true'\]\)\s*\{[^}]*position:\s*absolute/,
    );
    expect(css).toMatch(
      /\.lightink-reader:has\(>\s*\.lightink-reader-pages\[data-reader-active='true'\]\)\s*\{[^}]*overflow:\s*hidden/,
    );
    expect(css).toMatch(
      /\.lightink-reader:not\(\[data-reading-layout='scroll'\]\):not\(:has\(\.lightink-reader-pages\[data-reader-active='true'\]\)\)\s*\{[^}]*overflow:\s*hidden/,
    );
  });
});

describe('READER_FLOW_PAGED_PADDING_X_REM', () => {
  it('keeps a thin window inset so page gutters can own the line length', () => {
    expect(READER_FLOW_PAGED_PADDING_X_REM).toBeGreaterThanOrEqual(0.5);
    expect(READER_FLOW_PAGED_PADDING_X_REM).toBeLessThanOrEqual(1.25);
  });

  it('keeps reader.css free of bookshelf and editor measure tokens', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/reader/reader.css'), 'utf-8');
    expect(css).not.toMatch(/lightink-library/);
    expect(css).not.toMatch(/--lightink-measure/);
    expect(css).not.toMatch(/--lightink-page-pad/);
    // display:grid 会压过 UA [hidden]，加载条必须显式藏掉。
    expect(css).toMatch(/\.lightink-reader-status\[hidden\][\s\S]*?display:\s*none/);
  });

  it('lets the host selection toolbar receive clicks over chapter iframes', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/reader/reader.css'), 'utf-8');
    expect(css).toMatch(
      /\.lightink-reader-selection-dismiss\s*\{[^}]*position:\s*fixed[^}]*inset:\s*0/,
    );
  });

  it('keeps scroll-mode chrome sticky at the start of the reader column', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/reader/reader.css'), 'utf-8');
    expect(css).toMatch(
      /\.lightink-reader\[data-reading-layout='scroll'\]\s*\{[^}]*flex-direction:\s*column/,
    );
    expect(css).toMatch(/\.lightink-reader-chrome\s*\{[^}]*position:\s*sticky/);
  });

  it('hides leftover scroll spacers in paginated flow so they cannot cover the page', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/reader/reader.css'), 'utf-8');
    expect(css).toMatch(
      /\.lightink-reader:not\(\[data-reading-layout='scroll'\]\) \.lightink-reader-chapter-spacer\s*\{[^}]*display:\s*none/,
    );
  });

  it('keeps paginated chrome a full-width row so CJK labels do not stack', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/reader/reader.css'), 'utf-8');
    expect(css).toMatch(
      /\.lightink-reader:not\(\[data-reading-layout='scroll'\]\)\s*\{[^}]*flex-direction:\s*column/,
    );
    expect(css).toMatch(/\.lightink-reader-chrome\s*\{[^}]*width:\s*100%/);
    expect(css).toMatch(/\.lightink-reader-chrome-action\s*\{[^}]*white-space:\s*nowrap/);
    expect(css).toMatch(
      /\.lightink-reader-chrome-bar\s*\{[^}]*padding:[^;]*--lightink-titlebar-caption/,
    );
    expect(css).toMatch(/\.lightink-reader-chrome-drag\s*\{[^}]*-webkit-app-region:\s*drag/);
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-reader-chrome-bar\s*\{[^}]*--lightink-safe-top/,
    );
    expect(css).toMatch(/\.lightink-reader-chrome-action\s*\{[^}]*-webkit-app-region:\s*no-drag/);
    expect(css).toMatch(
      /\.lightink-reader-chrome-bar\[hidden\][\s\S]*?-webkit-app-region:\s*no-drag/,
    );
    expect(css).toMatch(/\.lightink-reader-chrome-track--whisper\s*\{[^}]*height:\s*1px/);
    expect(css).toMatch(
      /\.lightink-reader-chrome-footer\s*\{[^}]*flex-direction:\s*row/,
    );
    expect(css).toMatch(
      /\.lightink-reader-chrome-whisper\s*\{[^}]*flex-direction:\s*row/,
    );
    expect(css).toMatch(
      /html\[data-reader-progress-bar='off'\][\s\S]*?\.lightink-reader-chrome-whisper \.lightink-reader-chrome-scrubber,\s*html\[data-reader-progress-bar='off'\][\s\S]*?\.lightink-reader-chrome-scrubber[\s\S]*?\{[^}]*display:\s*none/,
    );
    expect(css).not.toMatch(
      /\.lightink-reader:has\(\.lightink-reader-pages\[data-reader-format='pdf'\]\)[\s\S]*?\.lightink-reader-chrome-footer[\s\S]*?\.lightink-reader-chrome-scrubber[\s\S]*?\{[^}]*display:\s*none/,
    );
    expect(css).toMatch(
      /\.lightink-reader\[data-comic-reader='true'\] > \.lightink-reader-chrome-whisper,[\s\S]*?\.lightink-reader-chrome-whisper\s*\{[^}]*display:\s*none/,
    );
    expect(css).toMatch(
      /\.lightink-reader\[data-reading-layout='scroll'\] > \.lightink-reader-chrome-whisper\s*\{[^}]*height:\s*2px[^}]*pointer-events:\s*none/,
    );
    expect(css).toMatch(
      /\.lightink-reader\[data-reading-layout='scroll'\] > \.lightink-reader-chrome-whisper[\s\S]*?\.lightink-reader-chrome-whisper-chapter,[\s\S]*?\.lightink-reader-chrome-whisper-progress\s*\{[^}]*display:\s*none/,
    );
    expect(css).toMatch(
      /\.lightink-reader\[data-comic-reader='true'\] > \.lightink-reader-chrome-footer,[\s\S]*?\.lightink-reader-chrome-footer\s*\{[^}]*display:\s*none/,
    );
    expect(css).toMatch(
      /\.lightink-reader\[data-comic-reader='true'\] > \.lightink-reader-chrome,[\s\S]*?\.lightink-reader-chrome\s*\{[^}]*display:\s*none/,
    );
    expect(css).not.toMatch(/lightink-reader-comic-hud/);
    expect(css).not.toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\)\s*\.lightink-reader:has\(\.lightink-reader-pages\[data-comic-reader='true'\]\)\s*\.lightink-reader-chrome-footer\s*\{[^}]*display:\s*flex/,
    );
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-reader='true'\],[\s\S]*?\.lightink-reader-cbz-slot > \.lightink-reader-page\s*\{[^}]*user-select:\s*none/,
    );
    expect(css).toMatch(
      /\.lightink-reader-cbz-slot > \.lightink-reader-page\s*\{[^}]*pointer-events:\s*none/,
    );
    expect(css).toMatch(
      /\.lightink-reader-comic-chrome\s*\{[^}]*position:\s*absolute[^}]*inset:\s*0/,
    );
    expect(css).toMatch(/\.lightink-reader-cbz-slot\[hidden\]\s*\{[^}]*display:\s*none\s*!important/);
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-mode='paged'\] \.lightink-reader-cbz-slot\s*\{[^}]*aspect-ratio:\s*2 \/ 3/,
    );
    expect(css).toMatch(
      /\.lightink-reader-comic-topbar\s*\{[^}]*-webkit-app-region:\s*drag/,
    );
    expect(css).toMatch(
      /\.lightink-reader-comic-topbar\s*\{[^}]*padding:[^;]*--lightink-titlebar-caption/,
    );
    expect(css).toMatch(
      /\.lightink-reader-comic-back,\s*\.lightink-reader-comic-page,\s*\.lightink-reader-comic-tool\s*\{[^}]*-webkit-app-region:\s*no-drag/,
    );
    expect(css).not.toMatch(
      /html\[data-reader-progress-bar='off'\]\s*\.lightink-reader-chrome-whisper\s*\{[^}]*display:\s*none/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-reader\s*\{[^}]*--lightink-reader-pad-x:\s*0\.9rem/,
    );
    expect(css).toMatch(/\.lightink-reader-chrome-tools\s*\{[^}]*display:\s*flex/);
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-reader-chrome-action\s*\{[^}]*min-width:\s*48px/,
    );
  });

describe('readerPageInnerPadPx', () => {
  it('uses a Kindle-narrow gutter on compact surfaces and a modest desktop pad', () => {
    expect(readerPageInnerPadPx(16, false)).toBe(36);
    expect(readerPageInnerPadPx(16, true)).toBe(17);
    document.documentElement.setAttribute('data-android', '');
    expect(readerSurfaceIsCompact()).toBe(true);
    document.documentElement.removeAttribute('data-android');
  });
});

  it('keeps the annotation notebook below the titlebar so caption chips do not cover it', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/reader/annotation-panel.css'), 'utf-8');
    expect(css).toMatch(
      /\.lightink-reader-sidebar\s*\{[^}]*inset:\s*var\(--lightink-titlebar-height/,
    );
  });

  it('lets long search hit lists scroll without hover-lift jitter', () => {
    const sidebar = readFileSync(
      resolve(process.cwd(), 'src/reader/annotation-panel.css'),
      'utf-8',
    );
    expect(sidebar).toMatch(
      /\.lightink-reader-sidebar-list\s*\{[^}]*overflow-y:\s*auto[^}]*flex:\s*1 1 0/,
    );
    const hover =
      sidebar.match(/\.lightink-reader-sidebar-item:hover\s*\{[^}]+\}/)?.[0] ?? '';
    expect(hover).not.toMatch(/transform:/);
    const sheet = readFileSync(
      resolve(process.cwd(), 'src/reader/reader-chrome-panels.css'),
      'utf-8',
    );
    expect(sheet).toMatch(
      /\.lightink-reader-toc-list\s*\{[^}]*scrollbar-width:\s*thin[^}]*scrollbar-color:\s*var\(--lightink-border\)/,
    );
    expect(sheet).toMatch(
      /\.lightink-reader-type-sheet\s*\{[^}]*scrollbar-width:\s*thin[^}]*scrollbar-color:\s*var\(--lightink-border\)/,
    );
    expect(sheet).toMatch(
      /\.lightink-reader-toc-list::-webkit-scrollbar-button[\s\S]*?display:\s*none/,
    );
  });

  it('rings the current search mark inside the glyph box instead of outlining it', () => {
    const host = readFileSync(resolve(process.cwd(), 'src/reader/reader.css'), 'utf-8');
    const flow = readFileSync(resolve(process.cwd(), 'src/reader/flow-renderer.ts'), 'utf-8');
    expect(host).toMatch(
      /\.lightink-reader-search-mark--current\s*\{[^}]*box-shadow:\s*inset 0 0 0 1px/,
    );
    expect(host).not.toMatch(
      /\.lightink-reader-search-mark--current\s*\{[^}]*outline:\s*1px/,
    );
    expect(flow).toMatch(
      /\.lightink-reader-search-mark--current\s*\{[^}]*box-shadow:\s*inset 0 0 0 1px/,
    );
    expect(flow).toMatch(/box-decoration-break:\s*clone/);
    expect(flow).not.toMatch(
      /\.lightink-reader-search-mark--current\s*\{[^}]*outline:\s*1px/,
    );
  });

  it('uses a short slide page-turn instead of a 3D curl', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/reader/reader.css'), 'utf-8');
    expect(css).toMatch(/@keyframes lightink-reader-page-next/);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce/);
  });

  it('clips curl page-turn so the next CSS column cannot paint beside the spread', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/reader/reader.css'), 'utf-8');
    expect(css).toMatch(
      /\[data-page-anim\^='curl-'\]\s+\.lightink-reader-chapter\.is-active,[\s\S]*?clip-path:\s*inset\(0\)/,
    );
    expect(css).toMatch(
      /:not\(\[data-reading-layout='scroll'\]\)\s+\.lightink-reader-chapter\.is-active\s*\{[^}]*overflow:\s*hidden/,
    );
  });

  it('overrides the editor measure after .lightink-tab-host so an open book can fill the pane', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/ui/theme.css'), 'utf-8');
    const measure = css.indexOf('max-width: var(--lightink-measure, 48rem);');
    const readerHost = css.indexOf('.lightink-tab-host.lightink-tab-host--reader');
    expect(measure).toBeGreaterThan(-1);
    expect(readerHost).toBeGreaterThan(measure);
  });

  it('scrolls the reader pane like Markdown instead of clipping the book', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/ui/theme.css'), 'utf-8');
    expect(css).toMatch(
      /html\[data-reading-layout='scroll'\] #lightink-editor-area\[data-surface='reader'\],[\s\S]*?:has\(\s*\.lightink-tab-host:not\(\[style\*='display: none'\]\)\s*\.lightink-reader\[data-reading-layout='scroll'\]\s*\)[\s\S]*?:has\(\s*>\s*\.lightink-reader\[data-reading-layout='scroll'\]\s*\)\s*\{[^}]*overflow-y:\s*auto/,
    );
    expect(css).toMatch(
      /html\[data-reading-layout='scroll'\] #lightink-editor-area\[data-surface='reader'\],[\s\S]*?:has\(\s*\.lightink-tab-host:not\(\[style\*='display: none'\]\)\s*\.lightink-reader\[data-reading-layout='scroll'\]\s*\)[\s\S]*?:has\(\s*>\s*\.lightink-reader\[data-reading-layout='scroll'\]\s*\)\s*\{[^}]*overflow-anchor:\s*none/,
    );
    expect(css).toMatch(
      /#lightink-editor-area\[data-surface='reader'\]:has\(\s*\.lightink-tab-host:not\(\[style\*='display: none'\]\)\s*\.lightink-reader\[data-reading-layout='scroll'\]\s*\)[\s\S]*?\.lightink-tab-host[\s\S]*?\{[^}]*height:\s*auto/,
    );
    expect(css).toMatch(
      /#app\.is-workspace-shelf #lightink-editor-area[\s\S]*overflow:\s*hidden/,
    );
    expect(css).toMatch(
      /html\[data-workspace-mode='editor'\]\[data-reading-layout='paginated'\][\s\S]*?#lightink-editor-area\[data-surface='markdown'\]\s*\{[^}]*overflow-y:\s*hidden/,
    );
    expect(css).not.toMatch(
      /html\[data-reading-layout='paginated'\] #lightink-editor-area\[data-surface='markdown'\]\s*\{/,
    );
    expect(css).toMatch(
      /html\[data-workspace-mode='reader'\] #lightink-editor-area\[data-surface='markdown'\]\s*\{[^}]*overflow-y:\s*auto/,
    );
    expect(css).toMatch(
      /html\[data-reading-layout='scroll'\][\s\S]*?#lightink-editor-area\[data-surface='reader'\]:has\(\s*\.lightink-tab-host:not\(\[style\*='display: none'\]\)\s*\[data-comic-reader='true'\]\s*\)[\s\S]*?\{[^}]*overflow:\s*hidden/,
    );
    expect(css).not.toMatch(
      /html\[data-reading-layout='scroll'\] #lightink-editor-area\[data-surface='reader'\]:has\(\[data-comic-reader='true'\]\)\s*\{/,
    );
    expect(css).not.toMatch(
      /html\[data-reading-layout='scroll'\]:has\(\[data-comic-reader='true'\]\) \.lightink-tab-host\.lightink-tab-host--reader/,
    );
    expect(css).toMatch(
      /html\[data-reading-layout='scroll'\][\s\S]*?#lightink-editor-area\[data-surface='reader'\]:has\(\s*\.lightink-tab-host:not\(\[style\*='display: none'\]\)\s*\.lightink-reader-pages\[data-reader-active='true'\]\s*\)[\s\S]*?\{[^}]*overflow:\s*hidden/,
    );
    expect(css).toMatch(
      /html\[data-reading-layout='scroll'\][\s\S]*?:has\(\s*\.lightink-tab-host:not\(\[style\*='display: none'\]\)\s*\.lightink-reader-pages\[data-reader-active='true'\]\s*\)[\s\S]*?\.lightink-tab-host[\s\S]*?\{[^}]*height:\s*100%/,
    );
    expect(css).not.toMatch(
      /#lightink-editor-area\[data-surface='reader'\]:has\(\.lightink-reader-pages\[data-reader-active='true'\]\)/,
    );
    expect(css).not.toMatch(
      /#lightink-editor-area\[data-surface='reader'\]:has\(\.lightink-reader\[data-reading-layout='scroll'\]\)/,
    );
    expect(css).toMatch(
      /#app\.is-workspace-shelf #lightink-main > \.lightink-reader-sidebar,[\s\S]*?\.lightink-reader-sidebar-backdrop\s*\{[^}]*display:\s*none/,
    );
  });

  it('pins a backward chapter turn to the last page instead of rounding it away', () => {
    const flow = readFileSync(resolve(process.cwd(), 'src/reader/flow-renderer.ts'), 'utf-8');
    const view = readFileSync(resolve(process.cwd(), 'src/reader/reader-view.ts'), 'utf-8');
    expect(flow).toMatch(/dataset\.pagedRestore = direction < 0 \? 'end' : 'start'/);
    expect(flow).toMatch(/delete nextFrame\.dataset\.pagedRestore/);
    expect(flow).not.toMatch(/scrollLeft = Math\.round\(scroller\.scrollLeft/);
    expect(view).not.toMatch(/scrollLeft = Math\.round\(scroller\.scrollLeft/);
    expect(view).toMatch(/flowRenderer\.advancePage\(direction\)/);
  });
});

describe('comic surface layout (R1/R3/R4)', () => {
  const readerCss = (): string =>
    readFileSync(resolve(process.cwd(), 'src/reader/reader.css'), 'utf-8');

  it('clips cropped comic pages inside the slot instead of resampling the bitmap', () => {
    const css = readerCss();
    expect(css).toMatch(
      /\.lightink-reader-cbz-slot\[data-comic-cropped='true'\]\s*\{[^}]*overflow:\s*hidden/,
    );
    expect(css).toMatch(
      /\.lightink-reader-cbz-slot\[data-comic-cropped='true'\]\s*\{[^}]*width:\s*auto/,
    );
  });

  it('does not apply editor font-scale zoom to comic bitmaps', () => {
    const css = readerCss();
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-reader='true'\] \.lightink-reader-comic-pages\s*\{[^}]*zoom:\s*1/,
    );
    expect(css).not.toMatch(
      /\.lightink-reader-pages\[data-comic-reader='true'\] \.lightink-reader-comic-pages\s*\{[^}]*zoom:\s*var\(--lightink-font-scale/,
    );
  });

  it('clips drag-to-turn on the viewport host so the translating track can show the neighbor', () => {
    const css = readerCss();
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-reader='true'\]\[data-comic-drag-turn='true'\]\s*\{[^}]*overflow:\s*hidden/,
    );
    expect(css).toMatch(
      /\[data-comic-drag-turn='true'\]\s+\.lightink-reader-comic-pages\s*\{[^}]*overflow:\s*visible/,
    );
    expect(css).toMatch(/::view-transition\s*\{[^}]*background-color:\s*transparent/);
  });

  it('paints only the comic host with a dedicated near-black canvas token', () => {
    const css = readerCss();
    expect(css).toMatch(/--lightink-comic-canvas:\s*#111\b/);
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-reader='true'\][^{]*\{[^}]*background:\s*var\(--lightink-comic-canvas/,
    );
    expect(css).not.toMatch(
      /\.lightink-reader-pages\[data-comic-reader='true'\][^{]*\{[^}]*background:\s*var\(--lightink-bg-elevated/,
    );
    expect(css).not.toMatch(
      /\.lightink-reader-cbz-slot\s*\{[^}]*background:\s*var\(--lightink-bg-elevated/,
    );
    expect(css).not.toMatch(
      /:not\(\[data-comic-reader[^\]]*\]\)[^{]*\{[^}]*--lightink-comic-canvas/,
    );
  });

  it('keeps chrome a hideable overlay instead of a persistent chip wall', () => {
    const css = readerCss();
    expect(css).toMatch(
      /\.lightink-reader-comic-chrome\s*\{[^}]*position:\s*absolute[^}]*inset:\s*0/,
    );
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-chrome='hidden'\] \.lightink-reader-comic-topbar\s*\{[^}]*opacity:\s*0/,
    );
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-chrome='hidden'\] \.lightink-reader-comic-topbar\s*\{[^}]*-webkit-app-region:\s*no-drag/,
    );
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-chrome='hidden'\] \.lightink-reader-comic-bottombar\s*\{[^}]*opacity:\s*0/,
    );
    expect(css).not.toMatch(/lightink-reader-comic-hud/);
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-reader-comic-modes\s*\{[^}]*display:\s*flex[^}]*overflow-x:\s*auto/,
    );
  });

  it('lets a paged cover occupy the face alone, then pairs later pages', () => {
    const css = readerCss();
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-mode='paged'\]\[data-comic-spread='double'\]\[data-comic-visible='2'\][\s\S]*?\.lightink-reader-cbz-slot\s*\{[^}]*max-width:\s*50%/,
    );
    expect(css).not.toMatch(/\[data-comic-visible='1'\][\s\S]{0,160}?max-width:\s*50%/);
    expect(css).toMatch(
      /\[data-comic-visible='1'\][\s\S]*?\.lightink-reader-cbz-slot\s*\{[^}]*aspect-ratio:\s*auto/,
    );
  });

  it('contains a single paged screen-fit page in the viewport instead of clipping the foot', () => {
    const css = readerCss();
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-mode='paged'\] \.lightink-reader-comic-pages\s*\{[^}]*flex:\s*1/,
    );
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-mode='paged'\] \.lightink-reader-comic-pages\s*\{[^}]*height:\s*100%/,
    );
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-mode='paged'\] \.lightink-reader-cbz-slot\s*\{[^}]*min-height:\s*0/,
    );
    expect(css).toMatch(
      /\[data-comic-visible='1'\]\s*\.lightink-reader-cbz-slot\s*\{[^}]*width:\s*100%/,
    );
    expect(css).toMatch(
      /\[data-comic-fit='screen'\]\[data-comic-visible='1'\]\s*\.lightink-reader-cbz-slot,\s*\.lightink-reader-pages\[data-comic-mode='paged'\]:not\(\[data-comic-fit\]\)\[data-comic-visible='1'\]\s*\.lightink-reader-cbz-slot\s*\{[^}]*width:\s*100%[^}]*height:\s*100%/,
    );
    expect(css).toMatch(
      /\[data-comic-fit='screen'\][\s\S]*?\.lightink-reader-cbz-slot\s*>\s*\.lightink-reader-page\s*\{[^}]*object-fit:\s*contain/,
    );
    expect(css).toMatch(
      /\[data-comic-mode='paged'\][\s\S]*?\.lightink-reader-cbz-slot\s*>\s*\.lightink-reader-page\s*\{[^}]*object-position:\s*center/,
    );
    expect(css).toMatch(
      /\[data-comic-spread='double'\]\[data-comic-visible='2'\][\s\S]*?\.lightink-reader-cbz-slot\s*\{[^}]*max-height:\s*100%/,
    );
    expect(css).toMatch(
      /\[data-comic-fit='screen'\]\[data-comic-visible='2'\][\s\S]*?\.lightink-reader-cbz-slot\s*\{[^}]*aspect-ratio:\s*auto/,
    );
    expect(css).toMatch(
      /\[data-comic-fit='original'\] \.lightink-reader-cbz-slot,[\s\S]*?\.lightink-reader-cbz-slot\s*\{[^}]*aspect-ratio:\s*auto/,
    );
    expect(css).toMatch(
      /\[data-comic-fit='original'\][\s\S]*?\.lightink-reader-cbz-slot\s*>\s*\.lightink-reader-page[\s\S]*?object-fit:\s*none/,
    );
  });

  it('lets a single paged width-fit page grow past the viewport instead of clipping the foot', () => {
    const css = readerCss();
    expect(css).toMatch(
      /\[data-comic-fit='width'\]\[data-comic-visible='1'\]\s*\.lightink-reader-cbz-slot\s*\{[^}]*height:\s*auto[^}]*max-height:\s*none/,
    );
    expect(css).toMatch(
      /\[data-comic-fit='width'\]\[data-comic-visible='1'\]\s*\.lightink-reader-comic-pages\s*\{[^}]*flex-direction:\s*column/,
    );
    expect(css).toMatch(
      /\[data-comic-fit='width'\]\s*\.lightink-reader-cbz-slot\s*>\s*\.lightink-reader-page\s*\{[^}]*height:\s*auto[^}]*max-height:\s*none/,
    );
    expect(css).toMatch(
      /\[data-comic-zoomed='true'\][\s\S]*?\.lightink-reader-comic-pages\s*\{[^}]*transform:\s*translate3d/,
    );
    expect(css).not.toMatch(
      /\.lightink-reader-pages\[data-comic-reader='true'\] \.lightink-reader-comic-pages\s*\{[^}]*transform:\s*translate3d/,
    );
  });

  it('lays strip pages out as a fit-width continuous run, not one screen per page', () => {
    const css = readerCss();
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-reader='true'\]\[data-comic-mode='strip'\]\s*\{[^}]*overflow:\s*hidden/,
    );
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-mode='strip'\] \.lightink-reader-comic-pages\s*\{[^}]*flex-direction:\s*column/,
    );
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-mode='strip'\] \.lightink-reader-comic-pages\s*\{[^}]*overflow:\s*auto/,
    );
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-mode='strip'\] \.lightink-reader-cbz-slot\s*\{[^}]*width:\s*100%/,
    );
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-mode='strip'\] \.lightink-reader-cbz-slot\s*\{[^}]*content-visibility:\s*auto/,
    );
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-mode='strip'\] \.lightink-reader-cbz-slot(?:\s*>\s*\.lightink-reader-page)?\s*\{[^}]*height:\s*auto/,
    );
    expect(css).not.toMatch(/data-comic-mode='vertical'/);
    expect(css).not.toMatch(
      /\.lightink-reader-pages\[data-comic-mode='strip'\] \.lightink-reader-cbz-slot\s*\{[^}]*flex:\s*0 0 100%/,
    );
    expect(css).not.toMatch(
      /\.lightink-reader-pages\[data-comic-mode='strip'\] \.lightink-reader-cbz-slot\s*\{[^}]*height:\s*100%/,
    );
    expect(css).not.toMatch(
      /\[data-comic-spread='double'\]\[data-comic-mode='strip'\][\s\S]*?grid-template-columns:\s*repeat\(2/,
    );
    expect(css).not.toMatch(
      /\[data-comic-mode='strip'\]\[data-comic-spread='double'\][\s\S]*?grid-template-columns:\s*repeat\(2/,
    );
  });

  it('keeps the EPUB footer hidden on touch comics so only comic chrome remains (R4)', () => {
    const css = readerCss();
    expect(css).toMatch(
      /\.lightink-reader\[data-comic-reader='true'\] > \.lightink-reader-chrome-footer,[\s\S]*?\.lightink-reader-chrome-footer\s*\{[^}]*display:\s*none/,
    );
    expect(css).toMatch(
      /\.lightink-reader\[data-comic-reader='true'\] > \.lightink-reader-chrome,[\s\S]*?\.lightink-reader-chrome\s*\{[^}]*display:\s*none/,
    );
    expect(css).toMatch(
      /\.lightink-reader:has\(\.lightink-reader-pages\[data-comic-reader='true'\]\) \.lightink-reader-chrome-footer\s*\{[^}]*display:\s*none/,
    );
    expect(css).not.toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\)\s*\.lightink-reader:has\(\.lightink-reader-pages\[data-comic-reader='true'\]\)\s*\.lightink-reader-chrome-footer\s*\{[^}]*display:\s*flex/,
    );
    expect(coarsePointerCss(css)).not.toMatch(
      /\.lightink-reader:has\(\.lightink-reader-pages\[data-comic-reader='true'\]\)\s*\.lightink-reader-chrome-footer\s*\{[^}]*display:\s*flex/,
    );
    expect(css).not.toMatch(
      /\.lightink-reader:has\(\.lightink-reader-pages\[data-comic-reader='true'\]\)[\s\S]{0,220}?\.lightink-reader-chrome-footer-stats/,
    );
    expect(css).not.toMatch(
      /\.lightink-reader:has\(\.lightink-reader-pages\[data-comic-reader='true'\]\)[\s\S]{0,280}?\.lightink-reader-chrome-action--(?:toc|typography|search)/,
    );
  });

  it('lets a chrome-hidden comic page sit edge-to-edge without a second EPUB dock', () => {
    const css = readerCss();
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-reader='true'\]\[data-reader-active='true'\]\s*\{[^}]*padding:\s*0/,
    );
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-reader-active='true'\]:not\(\[data-comic-reader='true'\]\)/,
    );
    expect(css).toMatch(
      /\.lightink-reader-comic-chrome\s*\{[^}]*position:\s*absolute[^}]*inset:\s*0/,
    );
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-chrome='hidden'\] \.lightink-reader-comic-topbar\s*\{[^}]*opacity:\s*0/,
    );
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-chrome='hidden'\] \.lightink-reader-comic-bottombar\s*\{[^}]*opacity:\s*0/,
    );
    expect(css).toMatch(
      /\.lightink-reader:has\(\.lightink-reader-pages\[data-comic-reader='true'\]\) \.lightink-reader-chrome-footer\s*\{[^}]*display:\s*none/,
    );
    expect(css).toMatch(
      /\.lightink-reader:has\(\.lightink-reader-pages\[data-comic-reader='true'\]\) \.lightink-reader-chrome-whisper\s*\{[^}]*display:\s*none/,
    );
    expect(css).toMatch(
      /\.lightink-reader\[data-comic-reader='true'\],[\s\S]*?\.lightink-reader:has\(> \.lightink-reader-pages\[data-comic-reader='true'\]\)\s*\{[^}]*overflow:\s*hidden/,
    );
    expect(css).toMatch(/--lightink-comic-canvas:\s*#111\b/);
  });
});

/** Bodies of `@media ${query}` blocks, brace-balanced so rules after the block do not match. */
function cssAtMediaBodies(css: string, query: string): string[] {
  const marker = `@media ${query}`;
  const bodies: string[] = [];
  let searchFrom = 0;
  while (searchFrom < css.length) {
    const at = css.indexOf(marker, searchFrom);
    if (at < 0) {
      break;
    }
    const open = css.indexOf('{', at + marker.length);
    if (open < 0) {
      break;
    }
    let depth = 0;
    let closed = -1;
    for (let i = open; i < css.length; i += 1) {
      const ch = css[i];
      if (ch === '{') {
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          closed = i;
          break;
        }
      }
    }
    if (closed < 0) {
      break;
    }
    bodies.push(css.slice(open + 1, closed));
    searchFrom = closed + 1;
  }
  return bodies;
}

function coarsePointerCss(css: string): string {
  return cssAtMediaBodies(css, '(pointer: coarse)').join('\n');
}

describe('touch reader chrome safe areas and 48px hit targets (R2/R7/R9)', () => {
  const readerCss = (): string =>
    readFileSync(resolve(process.cwd(), 'src/reader/reader.css'), 'utf-8');
  const panelsCss = (): string =>
    readFileSync(resolve(process.cwd(), 'src/reader/reader-chrome-panels.css'), 'utf-8');

  it('keeps the touch top chrome below the status bar with --lightink-safe-top', () => {
    const css = readerCss();
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-reader-chrome-bar\s*\{[^}]*padding:[^;]*--lightink-safe-top/,
    );
    expect(coarsePointerCss(css)).toMatch(
      /\.lightink-reader-chrome-bar\s*\{[^}]*padding:[^;]*--lightink-safe-top/,
    );
  });

  it('pads the touch bottom chrome rows with --lightink-safe-bottom', () => {
    const css = readerCss();
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-reader-chrome-footer\s*\{[^}]*padding:[^;]*--lightink-safe-bottom/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-reader-chrome-whisper\s*\{[^}]*padding:[^;]*--lightink-safe-bottom/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\)\s*\.lightink-reader-pages\[data-comic-reader='true'\]\[data-reader-active='true'\][\s\S]*?\{[^}]*padding:\s*var\(--lightink-safe-top/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-reader-comic-bottombar\s*\{[^}]*padding:[^;]*--lightink-safe-bottom/,
    );
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-reader='true'\]\[data-reader-active='true'\]\s*\{[^}]*overflow:\s*hidden/,
    );
    expect(css).toMatch(
      /\.lightink-reader-pages\[data-comic-reader='true'\] \.lightink-reader-comic-pages::-webkit-scrollbar\s*\{[^}]*display:\s*none/,
    );
    const coarse = coarsePointerCss(css);
    expect(coarse).toMatch(
      /\.lightink-reader-chrome-footer\s*\{[^}]*padding:[^;]*--lightink-safe-bottom/,
    );
    expect(coarse).toMatch(
      /\.lightink-reader-chrome-whisper\s*\{[^}]*padding:[^;]*--lightink-safe-bottom/,
    );
  });

  it('lifts the add-note sheet above the IME and keeps the textarea visible', () => {
    const css = readerCss();
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-modal-overlay:has\(\.lightink-note-dialog\)\s*\{[^}]*padding-bottom:\s*max\([^;]*--lightink-keyboard-inset/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-note-dialog\s*\{[^}]*max-height:\s*calc\(\s*100dvh/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-note-field:has\(\.lightink-note-textarea\)\s*\{[^}]*flex:\s*1 1 auto/,
    );
    expect(css).toMatch(/html\[data-keyboard\] \.lightink-note-textarea\s*\{[^}]*min-height:\s*6\.5rem/);
  });

  it('uses the same reader baseline across display tiers, phones and pointer types', () => {
    const css = readerCss();
    expect(css.match(/--lightink-reader-body-size\s*:/g)).toHaveLength(1);
    expect(css).toMatch(/\.lightink-reader\s*\{[^}]*--lightink-reader-body-size:\s*16px/);
    expect(css).toMatch(/font-size:\s*var\(--lightink-reader-body-size\)/);
  });

  it('pads immersive page text below the status bar and display cutout', () => {
    const css = readerCss();
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-reader:not\(\[data-reading-layout='scroll'\]\) \.lightink-reader-scroll\s*\{[^}]*padding:[^;]*--lightink-safe-top/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-reader\[data-reading-layout='scroll'\] \.lightink-reader-scroll\s*\{[^}]*padding:[^;]*--lightink-safe-top/,
    );
    const coarse = coarsePointerCss(css);
    expect(coarse).toMatch(
      /\.lightink-reader:not\(\[data-reading-layout='scroll'\]\) \.lightink-reader-scroll\s*\{[^}]*padding:[^;]*--lightink-safe-top/,
    );
    expect(coarse).toMatch(
      /\.lightink-reader\[data-reading-layout='scroll'\] \.lightink-reader-scroll\s*\{[^}]*padding:[^;]*--lightink-safe-top/,
    );
  });

  it('reserves page bottom space so the whisper hairline does not strike the last line', () => {
    const css = readerCss();
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-reader\s*\{[^}]*--lightink-reader-whisper-reserve:\s*calc\(2\.35rem \+ var\(--lightink-safe-bottom/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-reader:not\(\[data-reading-layout='scroll'\]\) \.lightink-reader-scroll\s*\{[^}]*--lightink-reader-whisper-reserve/,
    );
    expect(coarsePointerCss(css)).toMatch(
      /\.lightink-reader:not\(\[data-reading-layout='scroll'\]\) \.lightink-reader-scroll\s*\{[^}]*--lightink-reader-whisper-reserve/,
    );
  });

  it('keeps top chrome entries and the progress slider at 48px hit targets on touch', () => {
    const css = readerCss();
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-reader-chrome-action\s*\{[^}]*min-height:\s*48px/,
    );
    expect(coarsePointerCss(css)).toMatch(
      /\.lightink-reader-chrome-action\s*\{[^}]*min-width:\s*48px[^}]*min-height:\s*48px/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-reader-chrome-footer \.lightink-reader-chrome-scrubber,\s*:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-reader-chrome-footer \.lightink-reader-chrome-progress\s*\{[^}]*min-height:\s*48px/,
    );
  });

  it('keeps touch bottom sheets above the thumb footer and out of overflow clip', () => {
    const css = panelsCss();
    expect(css).toMatch(
      /\.lightink-reader-chrome-panel\.is-touch-sheet\s*\{[^}]*z-index:\s*40/,
    );
    expect(css).toMatch(
      /\.lightink-reader-chrome-panel\.is-touch-sheet\s*\{[^}]*bottom:\s*var\(--lightink-keyboard-inset,\s*0px\)/,
    );
    const annotationCss = readFileSync(
      resolve(process.cwd(), 'src/reader/annotation-panel.css'),
      'utf-8',
    );
    expect(annotationCss).toMatch(
      /\.lightink-reader-sidebar\.is-touch-sheet\s*\{[^}]*z-index:\s*50/,
    );
    expect(annotationCss).toMatch(
      /\.lightink-reader-sidebar\.is-touch-sheet\s*\{[^}]*padding-bottom:\s*calc\(12px \+ var\(--lightink-safe-bottom/,
    );
    // Real handle node is the grabber; decorative ::after is not the only hit target.
    const handleBlocks =
      css.match(/\.lightink-reader[\w-]*sheet-handle[^{]*\{[^}]+\}/g) ?? [];
    expect(handleBlocks.length, 'touch sheet CSS must style a real handle node').toBeGreaterThan(0);
    for (const block of handleBlocks) {
      expect(block).not.toMatch(/pointer-events:\s*none/);
    }
    expect(css).not.toMatch(
      /\.lightink-reader-chrome-panel\.is-touch-sheet::after,\s*\.lightink-reader-sidebar\.is-touch-sheet::after\s*\{[^}]*pointer-events:\s*none/,
    );
  });

  it('keeps the unified panel query box, hit rows, and close button at 44px on coarse pointers', () => {
    const panelCss = readFileSync(
      resolve(process.cwd(), 'src/reader/annotation-panel.css'),
      'utf-8',
    );
    const coarse = coarsePointerCss(panelCss);
    expect(coarse).toMatch(
      /\.lightink-reader-sidebar-item,[\s\S]*?\.lightink-reader-sidebar-note-search-input,[\s\S]*?\{[^}]*min-height:\s*44px/,
    );
    expect(coarse).toMatch(
      /\.lightink-reader-sidebar-close\s*\{[^}]*min-width:\s*44px/,
    );
    expect(panelCss).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-reader-sidebar-note-search-input\s*\{[^}]*font-size:\s*16px/,
    );
  });

  it('docks the annotation notebook as a touch bottom sheet instead of a side drawer', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/reader/annotation-panel.css'), 'utf-8');
    expect(css).toMatch(
      /\.lightink-reader-sidebar\.is-touch-sheet\s*\{[^}]*border-radius:\s*0/,
    );
    expect(css).toMatch(
      /:is\(html\[data-android\], html\[data-touch-primary\]\) \.lightink-reader-sidebar-note-search-input\s*\{[^}]*font-size:\s*16px/,
    );
    // display:flex 会压过 UA [hidden]；挂到 body 后必须显式藏起来。
    expect(css).toMatch(/\.lightink-reader-sidebar\[hidden\]\s*\{[^}]*display:\s*none/);
  });
});

describe('readerFlowSpreadFromTypography', () => {
  it('keeps two facing columns on a wide page even when the stored measure is long', () => {
    const comfortable = { ...DEFAULT_READER_TYPOGRAPHY, measureRem: 22 };
    const longer = { ...DEFAULT_READER_TYPOGRAPHY, measureRem: 32 };
    expect(readerFlowSpreadFromTypography(1000, 16, comfortable).columns).toBe(2);
    expect(readerFlowSpreadFromTypography(1000, 16, longer).columns).toBe(2);
  });

  it('keeps a single column that fills the page', () => {
    const page = readerPageSpread(520, 16, 22);
    expect(page.columns).toBe(1);
    expect(page.width).toBe(520);
    expect(page.columnWidth).toBe(520);
    expect(page.gap).toBe(0);
  });

  it('fills a desktop page instead of parking a short measure in a wide gutter', () => {
    const page = readerPageSpread(1000, 16, 22);
    expect(page.columns).toBe(2);
    // 行长 22rem 只是下限。1000px 页宽时两栏吃满纸面，不再居中留出大边。
    expect(page.width).toBe(1000);
    expect(page.columnWidth).toBeGreaterThan(22 * 16);
    expect(page.columnWidth).toBeLessThanOrEqual(42 * 16);
    expect(page.columnWidth * 2 + page.gap).toBe(page.width);
    expect(page.step).toBe(page.width + page.gap);
  });

  it('never narrows a facing column below the readable minimum for a short measure', () => {
    const page = readerPageSpread(1200, 16, 16);
    expect(page.columns).toBe(2);
    expect(page.columnWidth).toBeGreaterThanOrEqual(22 * 16);
    expect(page.columnWidth * 2 + page.gap).toBe(page.width);
    expect(page.width).toBeLessThan(readerPageSpread(1200, 16, 32).width);
  });

  it('opens two columns only after the text and the three-em gutter both fit', () => {
    const gap = 54;
    const threshold = 2 * 22 * 18 + gap;
    expect(readerPageSpread(threshold - 1, 18, 22, false).columns).toBe(1);
    const spread = readerPageSpread(threshold, 18, 22, false);
    expect(spread).toMatchObject({ columns: 2, columnWidth: 396, gap, step: threshold + gap });
  });

  it('lets a wide measure widen the facing columns up to the filling split', () => {
    const page = readerPageSpread(1000, 16, 32);
    expect(page.columns).toBe(2);
    expect(page.columnWidth * 2 + page.gap).toBe(page.width);
    expect(page.width).toBe(1000);
    expect(page.columnWidth).toBeGreaterThanOrEqual(Math.min(32 * 16, Math.floor((1000 - page.gap) / 2)));
  });

  it('stops growing columns at the comfort ceiling on an ultrawide page', () => {
    const page = readerPageSpread(2200, 16, 22);
    expect(page.columns).toBe(2);
    expect(page.columnWidth).toBe(42 * 16);
    expect(page.width).toBeLessThan(2200);
  });
});

describe('readerPageSpread compact / narrow (R5)', () => {
  const previousInnerWidth = window.innerWidth;

  afterEach(() => {
    document.documentElement.removeAttribute('data-android');
    document.documentElement.removeAttribute('data-touch-primary');
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: previousInnerWidth,
    });
  });

  function expectSingleFullWidthColumn(
    page: ReturnType<typeof readerPageSpread>,
    visibleWidth: number,
  ): void {
    expect(page.columns).toBe(1);
    expect(page.gap).toBe(0);
    expect(page.width).toBe(visibleWidth);
    expect(page.columnWidth).toBe(visibleWidth);
    // 单栏步进等于可视宽度，避免叠字与跳页。
    expect(page.step).toBe(visibleWidth);
  }

  it('forces columns=1, gap=0 and 100% width when the pane cannot hold two stable columns', () => {
    for (const width of [360, 390, 520]) {
      expectSingleFullWidthColumn(readerPageSpread(width, 16, 22), width);
      expectSingleFullWidthColumn(
        readerFlowSpreadFromTypography(width, 16, DEFAULT_READER_TYPOGRAPHY),
        width,
      );
    }
  });

  it('uses the selected measure for a single page on a wide touch surface', () => {
    document.documentElement.setAttribute('data-touch-primary', '');
    expect(readerSurfaceIsCompact()).toBe(true);
    expectSingleFullWidthColumn(readerPageSpread(1000, 16, 22), 672);
    expectSingleFullWidthColumn(readerPageSpread(1000, 16, 16), 480);
    expectSingleFullWidthColumn(readerPageSpread(1000, 16, 32), 992);
    expectSingleFullWidthColumn(
      readerFlowSpreadFromTypography(1000, 16, DEFAULT_READER_TYPOGRAPHY),
      672,
    );

    document.documentElement.removeAttribute('data-touch-primary');
    document.documentElement.setAttribute('data-android', '');
    expect(readerSurfaceIsCompact()).toBe(true);
    expectSingleFullWidthColumn(readerPageSpread(1000, 16, 22), 672);
  });

  it('treats a sub-600px window as compact and still fills one column', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    expect(readerSurfaceIsCompact()).toBe(true);
    expectSingleFullWidthColumn(readerPageSpread(390, 16, 22), 390);
  });

  it('keeps one full-width column when a second column would be a short line', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 640 });
    expect(readerSurfaceIsCompact()).toBe(false);
    expectSingleFullWidthColumn(readerPageSpread(536, 15, 22), 536);
    expectSingleFullWidthColumn(readerPageSpread(640, 16, 22), 640);
  });

  it('keeps two measure-bounded columns on a desktop-wide pane without compact flags', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    expect(readerSurfaceIsCompact()).toBe(false);
    const page = readerPageSpread(1000, 16, 22);
    expect(page.columns).toBe(2);
    expect(page.width).toBe(1000);
    expect(page.columnWidth).toBeGreaterThan(22 * 16);
    expect(page.columnWidth * 2 + page.gap).toBe(page.width);
    expect(page.step).toBe(page.width + page.gap);
    expect(readerFlowSpreadFromTypography(1000, 16, { ...DEFAULT_READER_TYPOGRAPHY, measureRem: 32 }).columns).toBe(2);
  });

  it('centers the paginated spread on the paper, clears paginated padding on scroll, and caps scroll chapters to the measure', () => {
    const flow = readFileSync(resolve(process.cwd(), 'src/reader/flow-renderer.ts'), 'utf-8');
    expect(flow).toMatch(/pageBox\.style\.marginInline = 'auto'/);
    expect(flow).toMatch(/flowSpreadColumnsForContent\(columns, measured\)/);
    expect(flow).toMatch(/'margin-inline',\s*\n\s*'margin-left',\s*\n\s*'margin-right',/);
    expect(flow).toMatch(/'padding-left',\s*\n\s*'padding-right',/);
    const css = readFileSync(resolve(process.cwd(), 'src/reader/reader.css'), 'utf-8');
    expect(css).toMatch(
      /\.lightink-reader\[data-reading-layout='scroll'\] \.lightink-reader-chapter\s*\{[^}]*max-width:\s*min\(100%,[^}]*--lightink-reader-measure[^}]*margin-inline:\s*auto/,
    );
    expect(css).toMatch(
      /html:not\(\[data-android\]\):not\(\[data-touch-primary\]\)\s+\.lightink-reader:not\(\[data-reading-layout='scroll'\]\)\s+\.lightink-reader-scroll\s*\{[^}]*box-sizing:\s*border-box;[^}]*padding:\s*clamp\(70px,\s*9vh,\s*100px\)/,
    );
    expect(css).toMatch(
      /html:not\(\[data-android\]\):not\(\[data-touch-primary\]\)\s+\.lightink-reader\[data-reading-layout='scroll'\]\s+\.lightink-reader-scroll\s*\{[^}]*box-sizing:\s*border-box;[^}]*padding:\s*clamp\(60px,\s*8vh,\s*84px\)/,
    );
    expect(css).toMatch(
      /\.lightink-reader-chapter\.is-active\[data-reader-columns='2'\]::after/,
    );
    expect(css).not.toMatch(
      /\.lightink-reader-chapter\.is-active::after\s*\{[^}]*content:\s*''/,
    );
  });

  it('keeps the flow CSS column-width fallback at 100% for a single column', () => {
    const flow = readFileSync(resolve(process.cwd(), 'src/reader/flow-renderer.ts'), 'utf-8');
    expect(flow).toMatch(/column-width:\s*var\(--lightink-reader-column-width,\s*100%\)/);
  });
});

describe('clampReaderPageExtent', () => {
  it('caps a chapter-tall pane to the window so pagination still has pages', () => {
    expect(
      clampReaderPageExtent({ width: 1100, height: 5000 }, { innerWidth: 1280, innerHeight: 720 }),
    ).toEqual({ width: 1100, height: 720 });
    expect(
      clampReaderPageExtent({ width: 1100, height: 800 }, { innerWidth: 1280, innerHeight: 768 }),
    ).toEqual({ width: 1100, height: 800 });
  });
});

const flowRendererHooks = (
  overrides: Partial<FlowRendererHooks> = {},
): FlowRendererHooks => ({
  t: (key) => key,
  remoteImagePolicy: sessionRemoteImagePolicy,
  syncState: () => undefined,
  applyPendingRestore: () => undefined,
  renderHighlights: () => undefined,
  handleNoteMarkClick: () => false,
  onSelectionMouseUp: () => undefined,
  openSearch: () => undefined,
  advanceReading: () => false,
  advancePagedWheel: () => false,
  dismissSelectionToolbar: () => false,
  isLayoutSwitching: () => false,
  scrollContainer: () => document.body,
  ...overrides,
});

describe('flow host wheel', () => {
  afterEach(() => {
    document.body.replaceChildren();
    delete document.documentElement.dataset.readingLayout;
    delete document.documentElement.dataset.workspaceMode;
  });

  function mountFlowRoot(): { root: HTMLElement; scrollHost: HTMLElement } {
    const shell = document.createElement('div');
    shell.dataset.workspaceMode = 'reader';
    shell.dataset.workspaceSurface = 'reader';
    const root = document.createElement('div');
    root.className = 'lightink-reader';
    root.dataset.readingLayout = 'paginated';
    const scrollHost = document.createElement('div');
    root.appendChild(scrollHost);
    shell.appendChild(root);
    document.body.appendChild(shell);
    return { root, scrollHost };
  }

  it('delegates to advancePagedWheel and preventDefault only when a page moved', () => {
    const { root, scrollHost } = mountFlowRoot();
    const dirs: Array<1 | -1> = [];
    const renderer = createFlowRenderer(
      scrollHost,
      root,
      flowRendererHooks({
        advancePagedWheel: (direction) => {
          dirs.push(direction);
          return true;
        },
      }),
    );
    const event = new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true });
    document.dispatchEvent(event);
    expect(dirs).toEqual([1]);
    expect(event.defaultPrevented).toBe(true);
    renderer.clear();
  });

  it('consumes a paginated wheel even when the chapter cannot turn', () => {
    const { root, scrollHost } = mountFlowRoot();
    const renderer = createFlowRenderer(
      scrollHost,
      root,
      flowRendererHooks({ advancePagedWheel: () => false }),
    );
    const event = new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true });
    document.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    renderer.clear();
  });

  it('swallows a gated paginated burst so a second listener cannot turn again', () => {
    const { root, scrollHost } = mountFlowRoot();
    let turns = 0;
    const renderer = createFlowRenderer(
      scrollHost,
      root,
      flowRendererHooks({
        advancePagedWheel: () => {
          turns += 1;
          return true;
        },
      }),
    );
    const first = new WheelEvent('wheel', { deltaY: -40, bubbles: true, cancelable: true });
    const second = new WheelEvent('wheel', { deltaY: -40, bubbles: true, cancelable: true });
    document.dispatchEvent(first);
    document.dispatchEvent(second);
    expect(turns).toBe(1);
    expect(second.defaultPrevented).toBe(true);
    renderer.clear();
  });

  it('ignores a hidden inactive-tab flow host', () => {
    const { root, scrollHost } = mountFlowRoot();
    root.parentElement!.style.display = 'none';
    let called = 0;
    const renderer = createFlowRenderer(
      scrollHost,
      root,
      flowRendererHooks({
        advancePagedWheel: () => {
          called += 1;
          return true;
        },
      }),
    );
    document.dispatchEvent(new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true }));
    expect(called).toBe(0);
    renderer.clear();
  });

  it('does not page a PDF or comic host', () => {
    const { root, scrollHost } = mountFlowRoot();
    const pages = document.createElement('div');
    pages.className = 'lightink-reader-pages';
    pages.dataset.readerActive = 'true';
    root.appendChild(pages);
    let called = 0;
    const renderer = createFlowRenderer(
      scrollHost,
      root,
      flowRendererHooks({
        advancePagedWheel: () => {
          called += 1;
          return true;
        },
      }),
    );
    document.dispatchEvent(new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true }));
    expect(called).toBe(0);
    renderer.clear();
  });

  it('does not page a scroll-layout flow host', () => {
    const { root, scrollHost } = mountFlowRoot();
    root.dataset.readingLayout = 'scroll';
    document.documentElement.dataset.readingLayout = 'scroll';
    let called = 0;
    const renderer = createFlowRenderer(
      scrollHost,
      root,
      flowRendererHooks({
        advancePagedWheel: () => {
          called += 1;
          return true;
        },
      }),
    );
    const event = new WheelEvent('wheel', { deltaY: -40, bubbles: true, cancelable: true });
    document.dispatchEvent(event);
    expect(called).toBe(0);
    expect(event.defaultPrevented).toBe(false);
    renderer.clear();
  });

  it('scrolls the host pane from a chapter title between frames', () => {
    const scroller = { scrollTop: 40, scrollLeft: 0, clientHeight: 600 };
    const { root, scrollHost } = mountFlowRoot();
    root.dataset.readingLayout = 'scroll';
    document.documentElement.dataset.readingLayout = 'scroll';
    const renderer = createFlowRenderer(
      scrollHost,
      root,
      flowRendererHooks({
        scrollContainer: () => scroller as unknown as HTMLElement,
      }),
    );
    const title = document.createElement('h1');
    title.className = 'lightink-reader-chapter-title';
    title.textContent = '第0137章 豪在鼓里的公主';
    scrollHost.appendChild(title);
    const event = new WheelEvent('wheel', { deltaY: 80, bubbles: true, cancelable: true });
    title.dispatchEvent(event);
    expect(scroller.scrollTop).toBe(120);
    expect(event.defaultPrevented).toBe(true);
    renderer.clear();
  });

  it('keeps flow-scroll chapter chrome on the pane scroller', () => {
    const { root, scrollHost } = mountFlowRoot();
    root.dataset.readingLayout = 'scroll';
    const title = document.createElement('h1');
    title.className = 'lightink-reader-chapter-title';
    scrollHost.appendChild(title);
    expect(eventTargetsFlowScroller(title, root)).toBe(true);
    expect(readerPageHostOwnsWindowWheel(title)).toBe(true);
    expect(readerPageHostOwnsWindowWheel(document.createElement('div'))).toBe(false);
  });

  function mockOverlayRect(
    el: HTMLElement,
    box: { left: number; top: number; width: number; height: number },
  ): void {
    el.getBoundingClientRect = () =>
      ({
        x: box.left,
        y: box.top,
        width: box.width,
        height: box.height,
        top: box.top,
        right: box.left + box.width,
        bottom: box.top + box.height,
        left: box.left,
        toJSON: () => ({}),
      }) as DOMRect;
  }

  it('does not page when the wheel target is inside the assistant panel', () => {
    const { root, scrollHost } = mountFlowRoot();
    let called = 0;
    const renderer = createFlowRenderer(
      scrollHost,
      root,
      flowRendererHooks({
        advancePagedWheel: () => {
          called += 1;
          return true;
        },
      }),
    );
    const panel = document.createElement('div');
    panel.className = 'lightink-reader-assistant-panel';
    const messages = document.createElement('div');
    panel.appendChild(messages);
    document.body.appendChild(panel);
    const event = new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true });
    messages.dispatchEvent(event);
    expect(called).toBe(0);
    expect(event.defaultPrevented).toBe(false);
    renderer.clear();
  });

  it('does not page a host wheel whose pointer sits over the assistant overlay', () => {
    const { root, scrollHost } = mountFlowRoot();
    let called = 0;
    const renderer = createFlowRenderer(
      scrollHost,
      root,
      flowRendererHooks({
        advancePagedWheel: () => {
          called += 1;
          return true;
        },
      }),
    );
    const panel = document.createElement('div');
    panel.className = 'lightink-reader-assistant-panel';
    document.body.appendChild(panel);
    mockOverlayRect(panel, { left: 800, top: 0, width: 400, height: 800 });
    const event = new WheelEvent('wheel', {
      deltaY: 40,
      bubbles: true,
      cancelable: true,
      clientX: 900,
      clientY: 120,
    });
    document.dispatchEvent(event);
    expect(called).toBe(0);
    expect(event.defaultPrevented).toBe(true);
    renderer.clear();
  });

  it('still pages when the assistant overlay is hidden', () => {
    const { root, scrollHost } = mountFlowRoot();
    let called = 0;
    const renderer = createFlowRenderer(
      scrollHost,
      root,
      flowRendererHooks({
        advancePagedWheel: () => {
          called += 1;
          return true;
        },
      }),
    );
    const panel = document.createElement('div');
    panel.className = 'lightink-reader-assistant-panel';
    panel.hidden = true;
    document.body.appendChild(panel);
    mockOverlayRect(panel, { left: 800, top: 0, width: 400, height: 800 });
    const event = new WheelEvent('wheel', {
      deltaY: 40,
      bubbles: true,
      cancelable: true,
      clientX: 900,
      clientY: 120,
    });
    document.dispatchEvent(event);
    expect(called).toBe(1);
    renderer.clear();
  });

  it('does not scroll the pane when the pointer is over the assistant overlay', () => {
    const scroller = { scrollTop: 40, scrollLeft: 0, clientHeight: 600 };
    const { root, scrollHost } = mountFlowRoot();
    root.dataset.readingLayout = 'scroll';
    document.documentElement.dataset.readingLayout = 'scroll';
    const renderer = createFlowRenderer(
      scrollHost,
      root,
      flowRendererHooks({
        scrollContainer: () => scroller as unknown as HTMLElement,
      }),
    );
    const title = document.createElement('h1');
    title.className = 'lightink-reader-chapter-title';
    title.textContent = '第0137章';
    scrollHost.appendChild(title);
    const panel = document.createElement('div');
    panel.className = 'lightink-reader-assistant-panel';
    document.body.appendChild(panel);
    mockOverlayRect(panel, { left: 800, top: 0, width: 400, height: 800 });
    const event = new WheelEvent('wheel', {
      deltaY: 80,
      bubbles: true,
      cancelable: true,
      clientX: 900,
      clientY: 120,
    });
    title.dispatchEvent(event);
    expect(scroller.scrollTop).toBe(40);
    expect(event.defaultPrevented).toBe(true);
    renderer.clear();
  });

  it('maps an iframe-local wheel onto a host assistant overlay', () => {
    const frame = document.createElement('iframe');
    mockOverlayRect(frame, { left: 100, top: 40, width: 600, height: 400 });
    const panel = document.createElement('div');
    panel.className = 'lightink-reader-assistant-panel';
    document.body.appendChild(panel);
    mockOverlayRect(panel, { left: 500, top: 0, width: 400, height: 800 });
    const event = new WheelEvent('wheel', {
      deltaY: 40,
      bubbles: true,
      cancelable: true,
      clientX: 420,
      clientY: 80,
    });
    Object.defineProperty(event, 'currentTarget', { value: {} });
    expect(swallowWheelOverPinnedOverlay(event, frame)).toBe(true);
    expect(event.defaultPrevented).toBe(true);
  });

  it('does not treat the assistant overlay as the flow scroller', () => {
    const { root } = mountFlowRoot();
    root.dataset.readingLayout = 'scroll';
    const panel = document.createElement('div');
    panel.className = 'lightink-reader-assistant-panel';
    const messages = document.createElement('div');
    panel.appendChild(messages);
    document.body.appendChild(panel);
    expect(eventTargetsFlowScroller(messages, root)).toBe(false);
  });

  it('removes the document wheel listener on clear', () => {
    const { root, scrollHost } = mountFlowRoot();
    let called = 0;
    const renderer = createFlowRenderer(
      scrollHost,
      root,
      flowRendererHooks({
        advancePagedWheel: () => {
          called += 1;
          return true;
        },
      }),
    );
    renderer.clear();
    document.dispatchEvent(new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true }));
    expect(called).toBe(0);
  });
});

describe('flow host touch paging', () => {
  afterEach(() => {
    document.body.replaceChildren();
    delete document.documentElement.dataset.readingLayout;
    delete document.documentElement.dataset.workspaceMode;
  });

  function mountFlowRoot(layout: 'paginated' | 'scroll' = 'paginated'): {
    root: HTMLElement;
    scrollHost: HTMLElement;
  } {
    const shell = document.createElement('div');
    shell.dataset.workspaceMode = 'reader';
    shell.dataset.workspaceSurface = 'reader';
    const root = document.createElement('div');
    root.className = 'lightink-reader';
    root.dataset.readingLayout = layout;
    const scrollHost = document.createElement('div');
    // jsdom 无布局：点按热区判定需要视口宽度。
    Object.defineProperty(scrollHost, 'clientWidth', { configurable: true, value: 400 });
    root.appendChild(scrollHost);
    shell.appendChild(root);
    document.body.appendChild(shell);
    return { root, scrollHost };
  }

  function touchEvent(type: string, point: { clientX: number; clientY: number } | null): Event {
    const event = new Event(type, { bubbles: true, cancelable: true });
    const points = point === null ? [] : [point];
    Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : points });
    Object.defineProperty(event, 'changedTouches', { value: points });
    return event;
  }

  it('settles host swipes on the visible column scroller instead of adding a second step', () => {
    const flow = readFileSync(resolve(process.cwd(), 'src/reader/flow-renderer.ts'), 'utf-8');
    const view = readFileSync(resolve(process.cwd(), 'src/reader/reader-view.ts'), 'utf-8');
    const zoom = readFileSync(resolve(process.cwd(), 'src/reader/view/reader-zoom.ts'), 'utf-8');
    expect(flow).toMatch(/createPagedGestureLock/);
    expect(flow).toMatch(/pagedGesture\.take\(\)/);
    expect(flow).toMatch(/bindTouchPaging\(scrollHost, \{/);
    expect(flow).toMatch(/settleVisiblePagedRelease\(startLeft, dx\)/);
    expect(flow).toMatch(/touch-action:\s*pan-y/);
    expect(flow).toMatch(/overscroll-behavior-x:\s*none/);
    expect(flow).toMatch(/matchMedia\.bind\(globalThis\)/);
    expect(flow).toMatch(/touchPrimary:\s*true/);
    expect(flow).not.toMatch(/pagedTouchSlideMotion = \(\): PagedScrollMotion \| undefined => undefined/);
    expect(view).toMatch(/visualViewport\?\.addEventListener\('resize'/);
    expect(zoom).toMatch(/visualViewport\?\.removeEventListener\('resize'/);
  });

  it('pages a host swipe once when settle cannot see a column scroller', () => {
    const { root, scrollHost } = mountFlowRoot();
    const dirs: Array<1 | -1> = [];
    const renderer = createFlowRenderer(
      scrollHost,
      root,
      flowRendererHooks({
        advancePagedWheel: (direction) => {
          dirs.push(direction);
          return true;
        },
      }),
    );
    scrollHost.dispatchEvent(touchEvent('touchstart', { clientX: 300, clientY: 100 }));
    const end = touchEvent('touchend', { clientX: 80, clientY: 104 });
    scrollHost.dispatchEvent(end);
    expect(dirs).toEqual([1]);
    expect(end.defaultPrevented).toBe(true);
    renderer.clear();
  });

  it('delegates a right-zone tap to advancePagedWheel (same entry as wheel)', () => {
    const { root, scrollHost } = mountFlowRoot();
    const dirs: Array<1 | -1> = [];
    const renderer = createFlowRenderer(
      scrollHost,
      root,
      flowRendererHooks({
        advancePagedWheel: (direction) => {
          dirs.push(direction);
          return true;
        },
      }),
    );
    scrollHost.dispatchEvent(touchEvent('touchstart', { clientX: 350, clientY: 100 }));
    const end = touchEvent('touchend', { clientX: 350, clientY: 100 });
    scrollHost.dispatchEvent(end);
    expect(dirs).toEqual([1]);
    expect(end.defaultPrevented).toBe(true);
    renderer.clear();
  });

  it('ignores touch gestures starting inside the 24px system edge band', () => {
    const { root, scrollHost } = mountFlowRoot();
    const dirs: Array<1 | -1> = [];
    const renderer = createFlowRenderer(
      scrollHost,
      root,
      flowRendererHooks({
        advancePagedWheel: (direction) => {
          dirs.push(direction);
          return true;
        },
      }),
    );
    // 左外缘带内点按：即使落在上一页热区也不翻。
    scrollHost.dispatchEvent(touchEvent('touchstart', { clientX: 10, clientY: 100 }));
    const leftEnd = touchEvent('touchend', { clientX: 10, clientY: 100 });
    scrollHost.dispatchEvent(leftEnd);
    // 右外缘带内点按（400 - 390 = 10 < 24）。
    scrollHost.dispatchEvent(touchEvent('touchstart', { clientX: 390, clientY: 100 }));
    const rightEnd = touchEvent('touchend', { clientX: 390, clientY: 100 });
    scrollHost.dispatchEvent(rightEnd);
    // 从左外缘带内起始的横向滑动（系统返回手势）不翻页。
    scrollHost.dispatchEvent(touchEvent('touchstart', { clientX: 12, clientY: 100 }));
    scrollHost.dispatchEvent(touchEvent('touchend', { clientX: 220, clientY: 104 }));
    expect(dirs).toEqual([]);
    expect(leftEnd.defaultPrevented).toBe(false);
    expect(rightEnd.defaultPrevented).toBe(false);
    renderer.clear();
  });

  it('swallows the synthetic click following a band-start tap so it cannot page', () => {
    const { root, scrollHost } = mountFlowRoot();
    const dirs: Array<1 | -1> = [];
    const renderer = createFlowRenderer(
      scrollHost,
      root,
      flowRendererHooks({
        advancePagedWheel: (direction) => {
          dirs.push(direction);
          return true;
        },
      }),
    );
    // 带内点按不翻页且不 preventDefault；随后的合成 click 落在 click 热区，
    // 必须被一次性吞掉，否则 bindClickPaging 兜底会翻页。
    scrollHost.dispatchEvent(touchEvent('touchstart', { clientX: 390, clientY: 100 }));
    scrollHost.dispatchEvent(touchEvent('touchend', { clientX: 390, clientY: 100 }));
    const synthetic = new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 390, clientY: 100 });
    scrollHost.dispatchEvent(synthetic);
    expect(dirs).toEqual([]);
    expect(synthetic.defaultPrevented).toBe(true);
    // 一次性：后续独立鼠标 click 照常翻页。
    scrollHost.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 390, clientY: 100 }));
    expect(dirs).toEqual([1]);
    renderer.clear();
  });

  it('does not page on a center tap (chrome toggle click path preserved)', () => {
    const { root, scrollHost } = mountFlowRoot();
    const dirs: Array<1 | -1> = [];
    const renderer = createFlowRenderer(
      scrollHost,
      root,
      flowRendererHooks({
        advancePagedWheel: (direction) => {
          dirs.push(direction);
          return true;
        },
      }),
    );
    scrollHost.dispatchEvent(touchEvent('touchstart', { clientX: 200, clientY: 100 }));
    const end = touchEvent('touchend', { clientX: 200, clientY: 100 });
    scrollHost.dispatchEvent(end);
    expect(dirs).toEqual([]);
    expect(end.defaultPrevented).toBe(false);
    renderer.clear();
  });

  it('does not page in scroll layout or on a hidden host', () => {
    const scrolled = mountFlowRoot('scroll');
    const dirs: Array<1 | -1> = [];
    const renderer = createFlowRenderer(
      scrolled.scrollHost,
      scrolled.root,
      flowRendererHooks({
        advancePagedWheel: (direction) => {
          dirs.push(direction);
          return true;
        },
      }),
    );
    scrolled.scrollHost.dispatchEvent(touchEvent('touchstart', { clientX: 350, clientY: 100 }));
    scrolled.scrollHost.dispatchEvent(touchEvent('touchend', { clientX: 350, clientY: 100 }));
    expect(dirs).toEqual([]);
    renderer.clear();

    const hidden = mountFlowRoot();
    hidden.root.parentElement!.style.display = 'none';
    const hiddenRenderer = createFlowRenderer(
      hidden.scrollHost,
      hidden.root,
      flowRendererHooks({
        advancePagedWheel: (direction) => {
          dirs.push(direction);
          return true;
        },
      }),
    );
    hidden.scrollHost.dispatchEvent(touchEvent('touchstart', { clientX: 350, clientY: 100 }));
    hidden.scrollHost.dispatchEvent(touchEvent('touchend', { clientX: 350, clientY: 100 }));
    expect(dirs).toEqual([]);
    hiddenRenderer.clear();
  });

  it('stops paging after clear', () => {
    const { root, scrollHost } = mountFlowRoot();
    const dirs: Array<1 | -1> = [];
    const renderer = createFlowRenderer(
      scrollHost,
      root,
      flowRendererHooks({
        advancePagedWheel: (direction) => {
          dirs.push(direction);
          return true;
        },
      }),
    );
    renderer.clear();
    scrollHost.dispatchEvent(touchEvent('touchstart', { clientX: 350, clientY: 100 }));
    scrollHost.dispatchEvent(touchEvent('touchend', { clientX: 350, clientY: 100 }));
    expect(dirs).toEqual([]);
  });
});

function stubShellActions(overrides: Partial<AppShellActions> = {}): AppShellActions {
  const noop = (): void => undefined;
  return {
    onNew: noop,
    onOpen: noop,
    listRecents: () => Promise.resolve([]),
    openRecent: () => Promise.resolve(false),
    clearRecents: () => Promise.resolve(),
    onShowVersions: noop,
    hasActiveFile: () => false,
    onSave: noop,
    onSaveAs: noop,
    onExportHtml: noop,
    onExportPdf: noop,
    onUndo: noop,
    onRedo: noop,
    onCut: noop,
    onCopy: noop,
    onPaste: noop,
    onInsertElement: (_id: InsertElementId) => undefined,
    onToggleTheme: noop,
    onApplyTheme: (_id: BuiltinThemeId) => undefined,
    getCurrentThemeId: () => 'warm-light',
    onReloadCustomTheme: noop,
    onSelectCustomTheme: noop,
    onResetCustomTheme: noop,
    canReloadCustomTheme: () => false,
    canResetCustomTheme: () => false,
    onToggleOutline: noop,
    onToggleSourceMode: noop,
    getReadingLayout: () => 'scroll',
    onToggleReadingLayout: noop,
    onToggleFullscreen: noop,
    isChromePinned: () => false,
    onToggleChromePinned: noop,
    onZoomIn: noop,
    onZoomOut: noop,
    onZoomReset: noop,
    getFontScaleLabel: () => '100%',
    t: (key) => key,
    formatShortcut: (combo: string) => combo,
    getLocale: () => 'zh-CN',
    setLocale: () => undefined,
    ...overrides,
  };
}

describe('reader Ctrl+M vs editor layout key', () => {
  afterEach(() => {
    document.body.replaceChildren();
    delete document.documentElement.dataset.readingLayout;
    delete document.documentElement.dataset.workspaceMode;
  });

  it('keeps the editor layout key unchanged when Ctrl+M fires in reader workspace', () => {
    const { store, storage } = memoryStorage({
      [READING_LAYOUT_STORAGE_KEY]: 'scroll',
      [READER_FLOW_LAYOUT_STORAGE_KEY]: 'paginated',
    });
    let editorLayout: 'scroll' | 'paginated' = 'scroll';
    const onToggleReadingLayout = (): void => {
      editorLayout = editorLayout === 'paginated' ? 'scroll' : 'paginated';
      saveReadingLayout(storage, editorLayout);
    };
    const root = document.createElement('div');
    document.body.appendChild(root);
    const shell = createAppShell(
      root,
      stubShellActions({
        getWorkspaceMode: () => 'reader',
        getReadingLayout: () => editorLayout,
        onToggleReadingLayout,
      }),
      { shortcutBindings: () => [], storage },
    );
    const registry = new ShortcutRegistry({
      'toggle-reading-layout': onToggleReadingLayout,
    });
    registry.attach(document);

    document.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'm',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );

    expect(store[READING_LAYOUT_STORAGE_KEY]).toBe('scroll');
    expect(editorLayout).toBe('scroll');
    expect(store[READER_FLOW_LAYOUT_STORAGE_KEY]).toBe('scroll');
    registry.detach(document);
    shell.destroy();
  });

  it('reopening a book uses the stored flow layout after 排版 changed it', () => {
    const { store, storage } = memoryStorage({
      [READER_FLOW_LAYOUT_STORAGE_KEY]: 'scroll',
    });
    const root = document.createElement('div');
    document.body.appendChild(root);
    const shell = createAppShell(
      root,
      stubShellActions({
        getWorkspaceMode: () => 'reader',
        getWorkspaceSnapshot: () => ({ mode: 'reader', surface: 'reader' }),
      }),
      { shortcutBindings: () => [], storage },
    );
    const editor = root.querySelector('#lightink-editor-area');
    const reader = document.createElement('div');
    reader.className = 'lightink-reader';
    editor?.appendChild(reader);
    shell.applyWorkspace({ mode: 'reader', surface: 'reader' });
    expect(reader.dataset.readingLayout).toBe('scroll');

    store[READER_FLOW_LAYOUT_STORAGE_KEY] = 'paginated';
    shell.applyWorkspace({ mode: 'reader', surface: 'shelf' });
    shell.applyWorkspace({ mode: 'reader', surface: 'reader' });

    expect(reader.dataset.readingLayout).toBe('paginated');
    expect(document.documentElement.dataset.readingLayout).toBe('paginated');
    shell.destroy();
  });

  it('Ctrl+M updates EPUB storage but does not paginate a live PDF host', () => {
    const { store, storage } = memoryStorage({
      [READING_LAYOUT_STORAGE_KEY]: 'scroll',
      [READER_FLOW_LAYOUT_STORAGE_KEY]: 'scroll',
    });
    const root = document.createElement('div');
    document.body.appendChild(root);
    const shell = createAppShell(
      root,
      stubShellActions({
        getWorkspaceMode: () => 'reader',
        getWorkspaceSnapshot: () => ({ mode: 'reader', surface: 'reader' }),
      }),
      { shortcutBindings: () => [], storage },
    );
    const editor = root.querySelector('#lightink-editor-area');
    const reader = document.createElement('div');
    reader.className = 'lightink-reader';
    const pages = document.createElement('div');
    pages.className = 'lightink-reader-pages';
    pages.dataset.readerFormat = 'pdf';
    pages.dataset.readerActive = 'true';
    reader.appendChild(pages);
    editor?.appendChild(reader);
    shell.applyWorkspace({ mode: 'reader', surface: 'reader' });
    expect(reader.dataset.readingLayout).toBe('scroll');
    expect(document.documentElement.dataset.readingLayout).toBe('scroll');

    const flowEvents: string[] = [];
    const restamp = (event: Event): void => {
      const detail = (event as CustomEvent<string>).detail;
      flowEvents.push(detail);
      if (detail === 'scroll' || detail === 'paginated') {
        applyReaderLayout(reader, detail);
      }
    };
    document.addEventListener('lightink:reader-flow-layout', restamp);

    document.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'm',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );

    expect(store[READER_FLOW_LAYOUT_STORAGE_KEY]).toBe('paginated');
    expect(store[READING_LAYOUT_STORAGE_KEY]).toBe('scroll');
    expect(reader.dataset.readingLayout).toBe('scroll');
    expect(document.documentElement.dataset.readingLayout).toBe('scroll');
    expect(flowEvents).toEqual([]);
    document.removeEventListener('lightink:reader-flow-layout', restamp);
    shell.destroy();
  });

  it('does not pin editor-area or skip EPUB chrome when a hidden PDF tab sits behind a flow host', () => {
    const { store, storage } = memoryStorage({
      [READING_LAYOUT_STORAGE_KEY]: 'scroll',
      [READER_FLOW_LAYOUT_STORAGE_KEY]: 'scroll',
    });
    const root = document.createElement('div');
    document.body.appendChild(root);
    const shell = createAppShell(
      root,
      stubShellActions({
        getWorkspaceMode: () => 'reader',
        getWorkspaceSnapshot: () => ({ mode: 'reader', surface: 'reader' }),
      }),
      { shortcutBindings: () => [], storage },
    );
    const editor = root.querySelector('#lightink-editor-area') as HTMLElement;
    editor.dataset.surface = 'reader';

    const pdfHost = document.createElement('div');
    pdfHost.className = 'lightink-tab-host lightink-tab-host--reader';
    pdfHost.style.display = 'none';
    const pdfReader = document.createElement('div');
    pdfReader.className = 'lightink-reader';
    const pages = document.createElement('div');
    pages.className = 'lightink-reader-pages';
    pages.dataset.readerFormat = 'pdf';
    pages.dataset.readerActive = 'true';
    pdfReader.appendChild(pages);
    pdfHost.appendChild(pdfReader);

    const epubHost = document.createElement('div');
    epubHost.className = 'lightink-tab-host lightink-tab-host--reader';
    const epubReader = document.createElement('div');
    epubReader.className = 'lightink-reader';
    epubHost.appendChild(epubReader);

    editor.append(pdfHost, epubHost);
    document.documentElement.dataset.readingLayout = 'scroll';
    shell.applyWorkspace({ mode: 'reader', surface: 'reader' });

    const ungatedPin =
      '#lightink-editor-area[data-surface="reader"]:has(.lightink-reader-pages[data-reader-active="true"])';
    const visiblePdfPin =
      "#lightink-editor-area[data-surface='reader']:has(.lightink-tab-host:not([style*='display: none']) .lightink-reader-pages[data-reader-active='true'])";
    expect(editor.matches(ungatedPin)).toBe(true);
    expect(editor.matches(visiblePdfPin)).toBe(false);
    expect(epubReader.dataset.readingLayout).toBe('scroll');
    expect(document.documentElement.dataset.readingLayout).toBe('scroll');

    const flowEvents: string[] = [];
    const restamp = (event: Event): void => {
      const detail = (event as CustomEvent<string>).detail;
      flowEvents.push(detail);
      if (detail === 'scroll' || detail === 'paginated') {
        applyReaderLayout(epubReader, detail);
      }
    };
    document.addEventListener('lightink:reader-flow-layout', restamp);

    document.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'm',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );

    expect(store[READER_FLOW_LAYOUT_STORAGE_KEY]).toBe('paginated');
    expect(epubReader.dataset.readingLayout).toBe('paginated');
    expect(document.documentElement.dataset.readingLayout).toBe('paginated');
    expect(flowEvents).toEqual(['paginated']);

    const ungatedScrollHas =
      "#lightink-editor-area[data-surface='reader']:has(.lightink-reader[data-reading-layout='scroll'])";
    const visibleScrollHas =
      "#lightink-editor-area[data-surface='reader']:has(.lightink-tab-host:not([style*='display: none']) .lightink-reader[data-reading-layout='scroll'])";
    const unwrappedScrollHas =
      "#lightink-editor-area[data-surface='reader']:has(> .lightink-reader[data-reading-layout='scroll'])";
    expect(editor.matches(ungatedScrollHas)).toBe(true);
    expect(editor.matches(visibleScrollHas)).toBe(false);
    expect(editor.matches(unwrappedScrollHas)).toBe(false);

    pdfHost.style.display = '';
    epubHost.style.display = 'none';
    expect(editor.matches(visiblePdfPin)).toBe(true);

    flowEvents.length = 0;
    store[READER_FLOW_LAYOUT_STORAGE_KEY] = 'paginated';
    shell.refreshReaderPreferences();
    expect(pdfReader.dataset.readingLayout).toBe('scroll');
    expect(document.documentElement.dataset.readingLayout).toBe('paginated');
    expect(flowEvents).toEqual([]);

    document.removeEventListener('lightink:reader-flow-layout', restamp);
    shell.destroy();
  });

  it('does not restyle a paginated EPUB as a pane scroller from a hidden PDF tab', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/ui/theme.css'), 'utf-8');
    expect(css).not.toMatch(
      /#lightink-editor-area\[data-surface='reader'\]:has\(\.lightink-reader\[data-reading-layout='scroll'\]\)/,
    );
    expect(css).toMatch(
      /#lightink-editor-area\[data-surface='reader'\]:has\(\s*\.lightink-tab-host:not\(\[style\*='display: none'\]\)\s*\.lightink-reader\[data-reading-layout='scroll'\]\s*\)[\s\S]*?\{[^}]*overflow-y:\s*auto/,
    );
    expect(css).toMatch(
      /#lightink-editor-area\[data-surface='reader'\]:has\(\s*>\s*\.lightink-reader\[data-reading-layout='scroll'\]\s*\)[\s\S]*?\{[^}]*overflow-y:\s*auto/,
    );

    const { storage } = memoryStorage({
      [READER_FLOW_LAYOUT_STORAGE_KEY]: 'paginated',
    });
    const root = document.createElement('div');
    document.body.appendChild(root);
    const shell = createAppShell(
      root,
      stubShellActions({
        getWorkspaceMode: () => 'reader',
        getWorkspaceSnapshot: () => ({ mode: 'reader', surface: 'reader' }),
      }),
      { shortcutBindings: () => [], storage },
    );
    const editor = root.querySelector('#lightink-editor-area') as HTMLElement;
    editor.dataset.surface = 'reader';

    const pdfHost = document.createElement('div');
    pdfHost.className = 'lightink-tab-host lightink-tab-host--reader';
    pdfHost.style.display = 'none';
    const pdfReader = document.createElement('div');
    pdfReader.className = 'lightink-reader';
    const pages = document.createElement('div');
    pages.className = 'lightink-reader-pages';
    pages.dataset.readerFormat = 'pdf';
    pages.dataset.readerActive = 'true';
    pdfReader.appendChild(pages);
    pdfHost.appendChild(pdfReader);

    const epubHost = document.createElement('div');
    epubHost.className = 'lightink-tab-host lightink-tab-host--reader';
    const epubReader = document.createElement('div');
    epubReader.className = 'lightink-reader';
    epubHost.appendChild(epubReader);

    editor.append(pdfHost, epubHost);
    document.documentElement.dataset.readingLayout = 'paginated';
    shell.applyWorkspace({ mode: 'reader', surface: 'reader' });

    const ungatedScrollHas =
      "#lightink-editor-area[data-surface='reader']:has(.lightink-reader[data-reading-layout='scroll'])";
    const visibleScrollHas =
      "#lightink-editor-area[data-surface='reader']:has(.lightink-tab-host:not([style*='display: none']) .lightink-reader[data-reading-layout='scroll'])";
    const unwrappedScrollHas =
      "#lightink-editor-area[data-surface='reader']:has(> .lightink-reader[data-reading-layout='scroll'])";

    expect(pdfReader.dataset.readingLayout).toBe('scroll');
    expect(epubReader.dataset.readingLayout).toBe('paginated');
    expect(document.documentElement.dataset.readingLayout).toBe('paginated');
    expect(editor.matches(ungatedScrollHas)).toBe(true);
    expect(editor.matches(visibleScrollHas)).toBe(false);
    expect(editor.matches(unwrappedScrollHas)).toBe(false);

    shell.destroy();
  });

  it('keeps EPUB paginated / scroll on a flow host after Ctrl+M', () => {
    const { store, storage } = memoryStorage({
      [READER_FLOW_LAYOUT_STORAGE_KEY]: 'paginated',
    });
    const root = document.createElement('div');
    document.body.appendChild(root);
    const shell = createAppShell(
      root,
      stubShellActions({
        getWorkspaceMode: () => 'reader',
        getWorkspaceSnapshot: () => ({ mode: 'reader', surface: 'reader' }),
      }),
      { shortcutBindings: () => [], storage },
    );
    const editor = root.querySelector('#lightink-editor-area');
    const reader = document.createElement('div');
    reader.className = 'lightink-reader';
    editor?.appendChild(reader);
    shell.applyWorkspace({ mode: 'reader', surface: 'reader' });
    expect(reader.dataset.readingLayout).toBe('paginated');

    document.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'm',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );

    expect(store[READER_FLOW_LAYOUT_STORAGE_KEY]).toBe('scroll');
    expect(reader.dataset.readingLayout).toBe('scroll');
    shell.destroy();
  });

  it('bounds paginated document width to the rendered chapter frame at high resolutions (2K / 4K)', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/reader/reader.css'), 'utf-8');
    expect(css).toMatch(
      /\.lightink-reader:not\(\[data-reading-layout='scroll'\]\)\s+\.lightink-reader-chapter\.is-active\s*\{[^}]*width:\s*100%[^}]*max-width:\s*none/,
    );
    expect(css).toMatch(
      /html:not\(\[data-android\]\):not\(\[data-touch-primary\]\)\s+\.lightink-reader:not\(\[data-reading-layout='scroll'\]\)\s+\.lightink-reader-scroll\s*\{[^}]*padding:\s*clamp\(70px,\s*9vh,\s*100px\)/,
    );

    const root = document.createElement('div');
    root.className = 'lightink-reader';
    root.dataset.readingLayout = 'paginated';
    const scrollHost = document.createElement('div');
    scrollHost.className = 'lightink-reader-scroll';
    const chapter = document.createElement('article');
    chapter.className = 'lightink-reader-chapter is-active';
    chapter.dataset.chapterIndex = '0';
    const frame = document.createElement('iframe');
    frame.className = 'lightink-reader-chapter-frame';
    chapter.appendChild(frame);
    scrollHost.appendChild(chapter);
    root.appendChild(scrollHost);
    document.body.appendChild(root);

    // Simulate a 2560×1440 monitor where scrollHost has 2448px inner width,
    // and also test a constrained 1216px chapter container to guarantee
    // html/body width NEVER overflows the rendered iframe box.
    Object.defineProperty(root, 'clientWidth', { value: 2560, configurable: true });
    Object.defineProperty(root, 'clientHeight', { value: 1440, configurable: true });
    Object.defineProperty(scrollHost, 'clientWidth', { value: 2560, configurable: true });
    Object.defineProperty(scrollHost, 'clientHeight', { value: 1440, configurable: true });
    Object.defineProperty(chapter, 'clientWidth', { value: 1216, configurable: true });
    Object.defineProperty(frame, 'clientWidth', { value: 1216, configurable: true });
    const prevInnerWidth = window.innerWidth;
    const prevInnerHeight = window.innerHeight;
    Object.defineProperty(window, 'innerWidth', { value: 2560, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 1440, configurable: true });

    try {
      const frameDoc = frame.contentDocument!;
      frameDoc.body.innerHTML = `<p>${'夫子登山观海，夜色如墨。'.repeat(120)}</p>`;
      const renderer = createFlowRenderer(scrollHost, root, {
        t: (key) => key,
        remoteImagePolicy: sessionRemoteImagePolicy,
        syncState: () => undefined,
        applyPendingRestore: () => undefined,
        onUserScrollIntent: () => undefined,
        renderHighlights: () => undefined,
        handleNoteMarkClick: () => false,
        onSelectionMouseUp: () => undefined,
        openSearch: () => undefined,
        advanceReading: () => false,
        goToPrevChapter: () => false,
        goToNextChapter: () => false,
        advancePagedWheel: () => false,
        playPageTurn: () => undefined,
        dismissSelectionToolbar: () => false,
        isLayoutSwitching: () => false,
        scrollContainer: () => scrollHost,
      });

      renderer.applyPaginatedDocument(frame, frameDoc);
      expect(Number.parseFloat(frameDoc.documentElement.style.width)).toBeLessThanOrEqual(1216);
      expect(Number.parseFloat(frameDoc.body.style.width)).toBeLessThanOrEqual(1216);

      // Now let the active chapter fill the full 2448px 2K reading canvas
      Object.defineProperty(chapter, 'clientWidth', { value: 2448, configurable: true });
      Object.defineProperty(frame, 'clientWidth', { value: 2448, configurable: true });
      renderer.applyPaginatedDocument(frame, frameDoc);
      expect(Number.parseFloat(frameDoc.documentElement.style.width)).toBe(2448);
      const spread = frameDoc.querySelector<HTMLElement>('.lightink-reader-spread');
      expect(spread).not.toBeNull();
      expect(Number.parseFloat(spread!.style.width)).toBeLessThanOrEqual(2448);
      expect(spread!.style.marginInline).toBe('auto');
      renderer.clear();
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: prevInnerWidth, configurable: true });
      Object.defineProperty(window, 'innerHeight', { value: prevInnerHeight, configurable: true });
      root.remove();
    }
  });
});
