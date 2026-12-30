/**
 * `command-palette` — Cross-workspace Quick Switcher (`Ctrl+P`) & Command Palette
 * (`Ctrl+Shift+P` or leading `>` prefix).
 *
 * Pure matching, ranking, grouping, and highlight-splitting helpers are exported
 * for headless unit testing. The modal host uses `mountModalFocus` for focus
 * trapping and `adoptDialogSurfaceTheme` so shelf / reader / editor surfaces
 * share coherent contrast and tokens.
 */

import {
  libraryThemeTokens,
  type LibraryThemeId,
} from '../library/library-theme.js';
import {
  readerThemeTokens,
  type ReaderThemeId,
} from '../reader/reader-theme.js';
import {
  adoptDialogSurfaceTheme,
  clearDialogSurfaceTheme,
  inferDialogThemeHost,
} from './confirm-dialog.js';
import { createIcon, type IconName } from './icons.js';
import { labelModal, mountModalFocus } from './modal-focus.js';
import { hasActiveModalOverlay, isImeComposing } from './shortcuts.js';
import type { WorkspaceSurface } from './workspace-mode.js';

export type CommandPaletteMode = 'quick' | 'commands';

export type CommandPaletteCategory = 'tabs' | 'books' | 'recents' | 'commands';

export const DEFAULT_CATEGORY_ORDER: readonly CommandPaletteCategory[] = [
  'tabs',
  'books',
  'recents',
  'commands',
];

const DEFAULT_EMPTY_LIMITS: Readonly<Partial<Record<CommandPaletteCategory, number>>> = {
  books: 8,
  recents: 6,
};

const DEFAULT_SEARCH_LIMITS: Readonly<Partial<Record<CommandPaletteCategory, number>>> = {
  books: 24,
  recents: 12,
};

export interface CommandPaletteItem {
  readonly id: string;
  readonly category: CommandPaletteCategory;
  readonly title: string;
  readonly subtitle?: string;
  readonly keywords?: readonly string[];
  readonly shortcut?: string;
  readonly badge?: string;
  /** Unavailable items are filtered out before ranking. */
  readonly available?: boolean | (() => boolean);
  /** Tie-breaker / empty-query ordering weight (higher first). */
  readonly priority?: number;
  readonly run: () => void | Promise<void>;
}

export interface MatchRange {
  readonly start: number;
  readonly end: number;
}

export interface TextMatchResult {
  readonly score: number;
  readonly ranges: readonly MatchRange[];
}

export interface HighlightSegment {
  readonly text: string;
  readonly matched: boolean;
}

export interface RankedPaletteItem {
  readonly item: CommandPaletteItem;
  readonly score: number;
  readonly titleRanges: readonly MatchRange[];
  readonly subtitleRanges: readonly MatchRange[];
}

export interface PaletteCategoryGroup {
  readonly category: CommandPaletteCategory;
  readonly items: readonly RankedPaletteItem[];
}

export interface PaletteFilterOptions {
  readonly mode: CommandPaletteMode;
  readonly rawInput: string;
  readonly categoryOrder?: readonly CommandPaletteCategory[];
  readonly emptyLimits?: Readonly<Partial<Record<CommandPaletteCategory, number>>>;
  readonly searchLimits?: Readonly<Partial<Record<CommandPaletteCategory, number>>>;
}

export interface PaletteFilterOutput {
  readonly effectiveMode: CommandPaletteMode;
  readonly query: string;
  readonly groups: readonly PaletteCategoryGroup[];
  readonly flatItems: readonly RankedPaletteItem[];
}

export interface CommandPaletteLabels {
  readonly title: string;
  readonly quickTitle: string;
  readonly placeholderQuick: string;
  readonly placeholderCommands: string;
  readonly empty: string;
  readonly loading: string;
  readonly hint: string;
  readonly commandFilter?: string;
  readonly closeLabel: string;
  readonly categories: Readonly<Record<CommandPaletteCategory, string>>;
}

export interface CommandPaletteOptions {
  readonly doc?: Document;
  readonly getLabels: () => CommandPaletteLabels;
  readonly getItems: (
    mode: CommandPaletteMode,
  ) => readonly CommandPaletteItem[] | Promise<readonly CommandPaletteItem[]>;
  readonly onError?: (error: unknown) => void;
}

export interface CommandPaletteHandle {
  open(mode?: CommandPaletteMode): void;
  close(): void;
  isOpen(): boolean;
  destroy(): void;
}

// ---------------------------------------------------------------------------
// Pure matching, ranking, highlighting & grouping helpers
// ---------------------------------------------------------------------------

/** Resolve effective mode and cleaned query string (`>` prefix forces command mode). */
export function parsePaletteQuery(
  rawInput: string,
  baseMode: CommandPaletteMode,
): { readonly effectiveMode: CommandPaletteMode; readonly query: string } {
  const trimmedStart = rawInput.trimStart();
  if (trimmedStart.startsWith('>')) {
    return {
      effectiveMode: 'commands',
      query: trimmedStart.slice(1).trim(),
    };
  }
  return {
    effectiveMode: baseMode,
    query: rawInput.trim(),
  };
}

/** Whether a palette item is currently available. */
export function isPaletteItemAvailable(item: CommandPaletteItem): boolean {
  if (item.available === undefined) return true;
  if (typeof item.available === 'function') {
    try {
      return item.available() === true;
    } catch {
      return false;
    }
  }
  return item.available === true;
}

function isWordBoundaryChar(ch: string): boolean {
  return /[\s\-_/:：·.,，。()（）[\]【】]/.test(ch);
}

/** Merge overlapping or adjacent half-open ranges `[start, end)`. */
export function mergeMatchRanges(ranges: readonly MatchRange[]): MatchRange[] {
  if (ranges.length === 0) return [];
  const sorted = [...ranges]
    .filter((r) => r.end > r.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  if (sorted.length === 0) return [];
  const merged: MatchRange[] = [sorted[0]!];
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = merged[merged.length - 1]!;
    const curr = sorted[i]!;
    if (curr.start <= prev.end) {
      merged[merged.length - 1] = { start: prev.start, end: Math.max(prev.end, curr.end) };
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

/**
 * Split `text` into plain / matched segments for safe DOM `<mark>` rendering.
 */
export function splitHighlightSegments(
  text: string,
  ranges: readonly MatchRange[],
): HighlightSegment[] {
  if (text.length === 0) return [];
  const merged = mergeMatchRanges(
    ranges.map((r) => ({
      start: Math.max(0, Math.min(text.length, r.start)),
      end: Math.max(0, Math.min(text.length, r.end)),
    })),
  );
  if (merged.length === 0) {
    return [{ text, matched: false }];
  }
  const segments: HighlightSegment[] = [];
  let cursor = 0;
  for (const range of merged) {
    if (range.start > cursor) {
      segments.push({ text: text.slice(cursor, range.start), matched: false });
    }
    if (range.end > range.start) {
      segments.push({ text: text.slice(range.start, range.end), matched: true });
    }
    cursor = range.end;
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), matched: false });
  }
  return segments;
}

function matchSingleToken(text: string, token: string): TextMatchResult | null {
  if (token === '') return { score: 0, ranges: [] };
  const lowerText = text.toLocaleLowerCase();
  const lowerToken = token.toLocaleLowerCase();
  if (lowerText.length === 0) return null;

  if (lowerText === lowerToken) {
    return { score: 1000, ranges: [{ start: 0, end: text.length }] };
  }
  if (lowerText.startsWith(lowerToken)) {
    return {
      score: 820 - Math.min(80, text.length - lowerToken.length),
      ranges: [{ start: 0, end: lowerToken.length }],
    };
  }

  // Prefer word-boundary substring match over arbitrary mid-word substring.
  let searchFrom = 0;
  let firstSubstring = -1;
  while (searchFrom <= lowerText.length - lowerToken.length) {
    const idx = lowerText.indexOf(lowerToken, searchFrom);
    if (idx < 0) break;
    if (firstSubstring < 0) firstSubstring = idx;
    if (idx === 0 || isWordBoundaryChar(lowerText[idx - 1]!)) {
      return {
        score: 680 - Math.min(120, idx * 2),
        ranges: [{ start: idx, end: idx + lowerToken.length }],
      };
    }
    searchFrom = idx + 1;
  }
  if (firstSubstring >= 0) {
    return {
      score: 540 - Math.min(140, firstSubstring * 2),
      ranges: [{ start: firstSubstring, end: firstSubstring + lowerToken.length }],
    };
  }

  // Simplified fuzzy subsequence match (works for both zh and en).
  if (lowerToken.length < 2) {
    return null;
  }
  const matchedIndices: number[] = [];
  let textPos = 0;
  let consecutive = 0;
  let bonus = 0;
  for (let qi = 0; qi < lowerToken.length; qi += 1) {
    const ch = lowerToken[qi]!;
    // Prefer a word-boundary hit when available before taking an interior char.
    let found = -1;
    let boundaryFound = -1;
    for (let ti = textPos; ti < lowerText.length; ti += 1) {
      if (lowerText[ti] !== ch) continue;
      if (found < 0) found = ti;
      if (ti === 0 || isWordBoundaryChar(lowerText[ti - 1]!)) {
        boundaryFound = ti;
        break;
      }
      // If immediately consecutive with the previous match, prefer continuity.
      if (matchedIndices.length > 0 && ti === matchedIndices[matchedIndices.length - 1]! + 1) {
        boundaryFound = ti;
        break;
      }
    }
    const chosen = boundaryFound >= 0 ? boundaryFound : found;
    if (chosen < 0) {
      return null;
    }
    if (matchedIndices.length > 0 && chosen === matchedIndices[matchedIndices.length - 1]! + 1) {
      consecutive += 1;
      bonus += 18 * Math.min(consecutive, 4);
    } else {
      consecutive = 0;
    }
    if (chosen === 0 || isWordBoundaryChar(lowerText[chosen - 1]!)) {
      bonus += 24;
    }
    matchedIndices.push(chosen);
    textPos = chosen + 1;
  }
  const span = matchedIndices[matchedIndices.length - 1]! - matchedIndices[0]! + 1;
  const gapPenalty = Math.min(140, (span - lowerToken.length) * 4);
  const startPenalty = Math.min(60, matchedIndices[0]!);
  const score = Math.max(60, 260 + bonus - gapPenalty - startPenalty);
  const ranges = mergeMatchRanges(matchedIndices.map((index) => ({ start: index, end: index + 1 })));
  return { score, ranges };
}

/**
 * Match `text` against `query` (zh/en exact, prefix, word-boundary, substring,
 * multi-token AND, and simplified fuzzy subsequence).
 */
export function scorePaletteText(text: string, query: string): TextMatchResult | null {
  const cleaned = query.trim();
  if (cleaned === '') return { score: 0, ranges: [] };

  const direct = matchSingleToken(text, cleaned);
  if (direct !== null) {
    return direct;
  }

  const tokens = cleaned.split(/\s+/).filter(Boolean);
  if (tokens.length <= 1) {
    return null;
  }
  let totalScore = 0;
  const allRanges: MatchRange[] = [];
  for (const token of tokens) {
    const hit = matchSingleToken(text, token);
    if (hit === null) return null;
    totalScore += hit.score;
    allRanges.push(...hit.ranges);
  }
  return {
    score: Math.round(totalScore / tokens.length) - 20,
    ranges: mergeMatchRanges(allRanges),
  };
}

/** Match a single item across title, subtitle, keywords, and shortcut. */
export function matchPaletteItem(
  item: CommandPaletteItem,
  query: string,
): RankedPaletteItem | null {
  if (!isPaletteItemAvailable(item)) {
    return null;
  }
  const cleaned = query.trim();
  if (cleaned === '') {
    return {
      item,
      score: item.priority ?? 0,
      titleRanges: [],
      subtitleRanges: [],
    };
  }

  const titleHit = scorePaletteText(item.title, cleaned);
  const subtitle = item.subtitle ?? '';
  const subtitleHit = subtitle !== '' ? scorePaletteText(subtitle, cleaned) : null;
  let keywordScore = 0;
  for (const kw of item.keywords ?? []) {
    const hit = scorePaletteText(kw, cleaned);
    if (hit !== null && hit.score > keywordScore) {
      keywordScore = hit.score;
    }
  }
  const shortcutHit =
    item.shortcut !== undefined && item.shortcut !== ''
      ? scorePaletteText(item.shortcut, cleaned)
      : null;

  const bestSingle = Math.max(
    titleHit !== null ? titleHit.score : 0,
    subtitleHit !== null ? Math.round(subtitleHit.score * 0.72) : 0,
    keywordScore > 0 ? Math.round(keywordScore * 0.76) : 0,
    shortcutHit !== null ? Math.round(shortcutHit.score * 0.5) : 0,
  );
  if (bestSingle > 0) {
    return {
      item,
      score: bestSingle,
      titleRanges: titleHit?.ranges ?? [],
      subtitleRanges: subtitleHit?.ranges ?? [],
    };
  }

  // Multi-token cross-field AND match (e.g. "沙丘 赫伯特" -> title + author).
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  if (tokens.length <= 1) {
    return null;
  }
  const titleRanges: MatchRange[] = [];
  const subtitleRanges: MatchRange[] = [];
  let tokenTotal = 0;
  for (const token of tokens) {
    const tHit = matchSingleToken(item.title, token);
    const sHit = subtitle !== '' ? matchSingleToken(subtitle, token) : null;
    let kwBest = 0;
    for (const kw of item.keywords ?? []) {
      const kHit = matchSingleToken(kw, token);
      if (kHit !== null && kHit.score > kwBest) kwBest = kHit.score;
    }
    const tokenBest = Math.max(
      tHit !== null ? tHit.score : 0,
      sHit !== null ? Math.round(sHit.score * 0.72) : 0,
      kwBest > 0 ? Math.round(kwBest * 0.76) : 0,
    );
    if (tokenBest === 0) {
      return null;
    }
    if (tHit !== null) titleRanges.push(...tHit.ranges);
    if (sHit !== null) subtitleRanges.push(...sHit.ranges);
    tokenTotal += tokenBest;
  }
  return {
    item,
    score: Math.round(tokenTotal / tokens.length),
    titleRanges: mergeMatchRanges(titleRanges),
    subtitleRanges: mergeMatchRanges(subtitleRanges),
  };
}

/**
 * Filter unavailable items, enforce mode (`quick` vs `commands`), score/rank
 * matches, group by category in order, and return both grouped & flat lists.
 */
export function filterAndGroupPaletteItems(
  items: readonly CommandPaletteItem[],
  options: PaletteFilterOptions,
): PaletteFilterOutput {
  const { effectiveMode, query } = parsePaletteQuery(options.rawInput, options.mode);
  const categoryOrder =
    effectiveMode === 'commands'
      ? (['commands'] as const)
      : (options.categoryOrder ?? DEFAULT_CATEGORY_ORDER);
  const limits =
    query === ''
      ? { ...DEFAULT_EMPTY_LIMITS, ...options.emptyLimits }
      : { ...DEFAULT_SEARCH_LIMITS, ...options.searchLimits };

  const buckets = new Map<CommandPaletteCategory, Array<{ ranked: RankedPaletteItem; index: number }>>();
  for (const cat of categoryOrder) {
    buckets.set(cat, []);
  }

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]!;
    const bucket = buckets.get(item.category);
    if (bucket === undefined) continue;
    const ranked = matchPaletteItem(item, query);
    if (ranked === null) continue;
    bucket.push({ ranked, index });
  }

  const groups: PaletteCategoryGroup[] = [];
  const flatItems: RankedPaletteItem[] = [];
  for (const category of categoryOrder) {
    const entries = buckets.get(category);
    if (entries === undefined || entries.length === 0) continue;
    entries.sort((a, b) => {
      if (b.ranked.score !== a.ranked.score) {
        return b.ranked.score - a.ranked.score;
      }
      const pa = a.ranked.item.priority ?? 0;
      const pb = b.ranked.item.priority ?? 0;
      if (pb !== pa) return pb - pa;
      return a.index - b.index;
    });
    const limit = limits[category];
    const sliced =
      limit !== undefined && limit >= 0
        ? entries.slice(0, limit).map((e) => e.ranked)
        : entries.map((e) => e.ranked);
    if (sliced.length === 0) continue;
    groups.push({ category, items: sliced });
    flatItems.push(...sliced);
  }

  return {
    effectiveMode,
    query,
    groups,
    flatItems,
  };
}

/** Toggle shelf light/dark theme cleanly (`gallery` <-> `ink`). */
export function nextToggledShelfTheme(current: LibraryThemeId): LibraryThemeId {
  return libraryThemeTokens(current).colorScheme === 'dark' ? 'gallery' : 'ink';
}

/** Toggle reader paper light/dark theme cleanly (`sepia` <-> `night`). */
export function nextToggledReaderTheme(current: ReaderThemeId): ReaderThemeId {
  return readerThemeTokens(current).colorScheme === 'dark' ? 'sepia' : 'night';
}

export interface PaletteCommandAvailabilityContext {
  readonly surface: WorkspaceSurface;
  readonly isAndroid: boolean;
  readonly hasActiveMarkdownTab: boolean;
  readonly hasActiveReaderTab: boolean;
  readonly hasReaderAssistantAction: boolean;
  readonly isComicReader: boolean;
}

/** Whether the AI Assistant command can meaningfully execute on the current surface. */
export function canOpenPaletteAssistant(ctx: PaletteCommandAvailabilityContext): boolean {
  if (ctx.surface === 'shelf') return true;
  if (ctx.surface === 'editor') return !ctx.isAndroid && ctx.hasActiveMarkdownTab;
  return ctx.hasActiveReaderTab && ctx.hasReaderAssistantAction;
}

/** Whether Source Mode toggle is valid on the current surface (never toggles hidden background tabs). */
export function canTogglePaletteSourceMode(ctx: PaletteCommandAvailabilityContext): boolean {
  return !ctx.isAndroid && ctx.surface === 'editor' && ctx.hasActiveMarkdownTab;
}

/** Whether Scroll/Paginated layout toggle is valid on the current surface. */
export function canTogglePaletteLayout(ctx: PaletteCommandAvailabilityContext): boolean {
  if (ctx.surface === 'editor') return !ctx.isAndroid && ctx.hasActiveMarkdownTab;
  if (ctx.surface === 'reader') return ctx.hasActiveReaderTab && !ctx.isComicReader;
  return false;
}

/** Whether the surface-aware light/dark theme toggle is applicable. */
export function canTogglePaletteTheme(ctx: PaletteCommandAvailabilityContext): boolean {
  return ctx.surface !== 'reader' || !ctx.isComicReader;
}

/**
 * Resolve `themeHost` for `showSyncPanel` so the modal matches the active workspace surface:
 * - Editor surface (or `#app.is-workspace-editor`): pass `doc.body` (falling back to
 *   `doc.documentElement`) so `applySyncPanelSurfaceTheme` inherits all root editor tokens,
 *   `color-scheme`, AND `body`'s resolved `color: var(--lightink-fg)` instead of UA `CanvasText`
 *   on `<html>`, shelf library fallback, or hidden background reader tabs.
 * - Shelf / Reader surfaces: delegate to `inferDialogThemeHost(doc)` which skips hidden
 *   tab hosts (`[hidden]` / `display: none`) and resolves the visible shelf or reader surface.
 */
export function resolveSyncPanelThemeHost(
  doc: Document,
  surface?: WorkspaceSurface,
): HTMLElement | undefined {
  const app = typeof doc.getElementById === 'function' ? doc.getElementById('app') : null;
  if (surface === 'editor' || (app !== null && app.classList.contains('is-workspace-editor'))) {
    return doc.body ?? doc.documentElement ?? undefined;
  }
  return inferDialogThemeHost(doc) ?? undefined;
}

// ---------------------------------------------------------------------------
// DOM Rendering & Modal Controller
// ---------------------------------------------------------------------------

let nextPaletteInstanceId = 0;

function appendHighlightedText(
  doc: Document,
  target: HTMLElement,
  text: string,
  ranges: readonly MatchRange[],
): void {
  const segments = splitHighlightSegments(text, ranges);
  for (const seg of segments) {
    if (seg.matched) {
      const mark = doc.createElement('mark');
      mark.className = 'lightink-palette-mark';
      mark.textContent = seg.text;
      target.appendChild(mark);
    } else {
      target.appendChild(doc.createTextNode(seg.text));
    }
  }
}

function syncPaletteTheme(doc: Document, overlay: HTMLElement): void {
  if (typeof doc.getElementById !== 'function') return;
  const host = inferDialogThemeHost(doc);
  if (host !== null) {
    adoptDialogSurfaceTheme(overlay, host);
  } else {
    clearDialogSurfaceTheme(overlay);
  }
}

const COMMAND_ICONS: Readonly<Record<string, IconName>> = {
  'go-shelf': 'library',
  'go-editor': 'edit',
  'open-manage': 'settings',
  'check-updates': 'refresh',
  'toggle-companion': 'sidebar',
  'import-books': 'download',
  'new-doc': 'plus',
  'open-file': 'folder',
  'open-sync': 'cloud',
  'open-assistant': 'sparkles',
  'toggle-theme': 'sun',
  'toggle-layout': 'book',
  'toggle-outline': 'list',
  'focus-writing': 'focus',
  'toggle-source-mode': 'code',
  'toggle-status-bar': 'menu',
  'toggle-fullscreen': 'unfocus',
  'open-cheatsheet': 'command',
  'open-help-guide': 'book',
  'open-onboarding': 'library',
  'open-about': 'info',
  'switch-locale': 'rotate',
};

function paletteIcon(item: CommandPaletteItem): IconName {
  if (item.category === 'tabs') return 'document';
  if (item.category === 'books') return 'book';
  if (item.category === 'recents') return 'history';
  if (item.id.includes('theme-')) return 'sun';
  return COMMAND_ICONS[item.id.replace(/^cmd:/, '')] ?? 'command';
}

export function createCommandPalette(options: CommandPaletteOptions): CommandPaletteHandle {
  const doc = options.doc ?? document;
  const instanceId = nextPaletteInstanceId++;
  const listboxId = `lightink-palette-listbox-${instanceId}`;

  let openState = false;
  let baseMode: CommandPaletteMode = 'quick';
  let loadedItems: readonly CommandPaletteItem[] = [];
  let flatItems: readonly RankedPaletteItem[] = [];
  let activeIndex = 0;
  let loading = false;
  let openGeneration = 0;
  let releaseModal: (() => void) | null = null;
  let optionElements: HTMLButtonElement[] = [];

  const overlay = doc.createElement('div');
  overlay.className = 'lightink-modal-overlay lightink-palette-overlay';

  const dialog = doc.createElement('div');
  dialog.className = 'lightink-modal-dialog lightink-palette-dialog';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');

  const srTitle = doc.createElement('h2');
  srTitle.className = 'lightink-palette-sr-title';
  labelModal(dialog, srTitle);

  const header = doc.createElement('div');
  header.className = 'lightink-palette-header';

  const modePrefix = doc.createElement('span');
  modePrefix.className = 'lightink-palette-prefix';
  modePrefix.setAttribute('aria-hidden', 'true');
  modePrefix.append(createIcon(doc, 'search'), createIcon(doc, 'command'));

  const commands = doc.createElement('button');
  commands.type = 'button';
  commands.className = 'lightink-palette-commands';

  const input = doc.createElement('input');
  input.type = 'text';
  input.className = 'lightink-palette-input';
  input.autocomplete = 'off';
  input.autocapitalize = 'off';
  input.enterKeyHint = 'go';
  input.spellcheck = false;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'true');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', listboxId);

  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'lightink-palette-close';
  closeBtn.append(createIcon(doc, 'close'));

  header.append(modePrefix, input, commands, closeBtn);

  const list = doc.createElement('div');
  list.className = 'lightink-palette-list';
  list.id = listboxId;
  list.setAttribute('role', 'listbox');

  const footer = doc.createElement('div');
  footer.className = 'lightink-palette-footer';

  dialog.append(srTitle, header, list, footer);
  overlay.appendChild(dialog);

  const optionIdFor = (index: number): string => `lightink-palette-opt-${instanceId}-${index}`;

  function syncActiveOption(scrollIntoView: boolean): void {
    for (let i = 0; i < optionElements.length; i += 1) {
      const el = optionElements[i]!;
      const selected = i === activeIndex;
      el.classList.toggle('is-active', selected);
      el.setAttribute('aria-selected', selected ? 'true' : 'false');
    }
    const activeEl = optionElements[activeIndex];
    if (activeEl !== undefined) {
      input.setAttribute('aria-activedescendant', activeEl.id);
      if (scrollIntoView && typeof activeEl.scrollIntoView === 'function') {
        activeEl.scrollIntoView({ block: 'nearest' });
      }
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  }

  function executeItem(item: CommandPaletteItem): void {
    // Always close before running so commands that open another modal never stack.
    close();
    try {
      const result = item.run();
      if (result !== undefined && typeof (result as PromiseLike<void>).then === 'function') {
        void Promise.resolve(result).catch((error) => {
          options.onError?.(error);
        });
      }
    } catch (error) {
      options.onError?.(error);
    }
  }

  function syncHeaderMeta(effectiveMode: CommandPaletteMode): void {
    const labels = options.getLabels();
    srTitle.textContent = effectiveMode === 'commands' ? labels.title : labels.quickTitle;
    input.placeholder =
      effectiveMode === 'commands' ? labels.placeholderCommands : labels.placeholderQuick;
    input.setAttribute('aria-label', srTitle.textContent);
    closeBtn.setAttribute('aria-label', labels.closeLabel);
    closeBtn.title = labels.closeLabel;
    commands.textContent = labels.commandFilter ?? labels.categories.commands;
    commands.setAttribute('aria-pressed', String(effectiveMode === 'commands'));
    commands.title = effectiveMode === 'commands' ? labels.quickTitle : labels.title;
    dialog.dataset.paletteMode = effectiveMode;
    if (footer.dataset.hint !== labels.hint) {
      footer.dataset.hint = labels.hint;
      const hints = labels.hint.split('·').map((hint) => {
        const el = doc.createElement('span');
        const [key, ...description] = hint.trim().split(/\s+/);
        const kbd = doc.createElement('kbd');
        kbd.textContent = key ?? '';
        el.append(kbd, description.join(' '));
        return el;
      });
      footer.replaceChildren(...hints);
    }
  }

  function renderResults(): void {
    const labels = options.getLabels();
    const filtered = filterAndGroupPaletteItems(loadedItems, {
      mode: baseMode,
      rawInput: input.value,
    });
    syncHeaderMeta(filtered.effectiveMode);

    flatItems = filtered.flatItems;
    optionElements = [];
    list.replaceChildren();
    list.scrollTop = 0;

    if (loading && flatItems.length === 0) {
      const status = doc.createElement('div');
      status.className = 'lightink-palette-empty';
      status.setAttribute('role', 'status');
      status.textContent = labels.loading;
      list.appendChild(status);
      activeIndex = 0;
      input.removeAttribute('aria-activedescendant');
      return;
    }

    if (flatItems.length === 0) {
      const empty = doc.createElement('div');
      empty.className = 'lightink-palette-empty';
      empty.setAttribute('role', 'status');
      empty.textContent = labels.empty;
      list.appendChild(empty);
      activeIndex = 0;
      input.removeAttribute('aria-activedescendant');
      return;
    }

    if (activeIndex >= flatItems.length) {
      activeIndex = 0;
    }

    let flatCursor = 0;
    for (const group of filtered.groups) {
      const groupEl = doc.createElement('div');
      groupEl.className = 'lightink-palette-group';
      groupEl.setAttribute('role', 'group');
      groupEl.setAttribute('aria-label', labels.categories[group.category]);
      const heading = doc.createElement('div');
      heading.className = 'lightink-palette-group-label';
      heading.textContent = labels.categories[group.category];
      groupEl.appendChild(heading);

      for (const ranked of group.items) {
        const optionIndex = flatCursor++;
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'lightink-palette-item';
        btn.id = optionIdFor(optionIndex);
        btn.setAttribute('role', 'option');
        btn.dataset.paletteItemId = ranked.item.id;
        btn.dataset.paletteCategory = ranked.item.category;
        btn.tabIndex = -1;
        btn.append(createIcon(doc, paletteIcon(ranked.item), 'lightink-palette-item-icon'));

        const main = doc.createElement('span');
        main.className = 'lightink-palette-item-main';
        const titleEl = doc.createElement('span');
        titleEl.className = 'lightink-palette-item-title';
        appendHighlightedText(doc, titleEl, ranked.item.title, ranked.titleRanges);
        main.appendChild(titleEl);

        if (ranked.item.subtitle !== undefined && ranked.item.subtitle !== '') {
          const subEl = doc.createElement('span');
          subEl.className = 'lightink-palette-item-subtitle';
          appendHighlightedText(doc, subEl, ranked.item.subtitle, ranked.subtitleRanges);
          main.appendChild(subEl);
        }
        btn.appendChild(main);

        const meta = doc.createElement('span');
        meta.className = 'lightink-palette-item-meta';
        if (ranked.item.badge !== undefined && ranked.item.badge !== '') {
          const badgeEl = doc.createElement('span');
          badgeEl.className = 'lightink-palette-item-badge';
          badgeEl.textContent = ranked.item.badge;
          meta.appendChild(badgeEl);
        }
        if (ranked.item.shortcut !== undefined && ranked.item.shortcut !== '') {
          const kbd = doc.createElement('kbd');
          kbd.className = 'lightink-palette-item-shortcut';
          kbd.textContent = ranked.item.shortcut;
          meta.appendChild(kbd);
        }
        if (meta.childNodes.length > 0) {
          btn.appendChild(meta);
        }

        // Layout, scrolling and re-rendering can all cause mouseenter under a parked cursor.
        btn.addEventListener('pointermove', (event) => {
          if (event.pointerType !== 'touch' && activeIndex !== optionIndex) {
            activeIndex = optionIndex;
            syncActiveOption(false);
          }
        });
        btn.addEventListener('click', (event) => {
          event.preventDefault();
          executeItem(ranked.item);
        });

        optionElements.push(btn);
        groupEl.appendChild(btn);
      }

      list.appendChild(groupEl);
    }

    syncActiveOption(false);
  }

  // Capture-phase IME guard registered before mountModalFocus so Escape during
  // IME composition cancels the IME candidate window instead of dismissing the modal.
  const onImeEscapeGuard = (event: KeyboardEvent): void => {
    if (!openState) return;
    if (event.key === 'Escape' && isImeComposing(event)) {
      event.stopImmediatePropagation();
    }
  };

  const onDialogKeyDown = (event: KeyboardEvent): void => {
    if (!openState) return;
    if (isImeComposing(event) || event.target === commands || event.target === closeBtn) return;
    if (event.key === 'PageDown' || event.key === 'PageUp') {
      if (!flatItems.length) return;
      const height = optionElements[activeIndex]?.offsetHeight || 44;
      const offset = Math.max(1, Math.floor(list.clientHeight / height) - 1);
      event.preventDefault();
      activeIndex = Math.max(0, Math.min(flatItems.length - 1,
        activeIndex + (event.key === 'PageDown' ? offset : -offset)));
      syncActiveOption(true);
      return;
    }
    if (event.key === 'ArrowDown') {
      if (flatItems.length === 0) return;
      event.preventDefault();
      activeIndex = (activeIndex + 1) % flatItems.length;
      syncActiveOption(true);
      return;
    }
    if (event.key === 'ArrowUp') {
      if (flatItems.length === 0) return;
      event.preventDefault();
      activeIndex = (activeIndex - 1 + flatItems.length) % flatItems.length;
      syncActiveOption(true);
      return;
    }
    if (event.key === 'Home') {
      if (flatItems.length === 0) return;
      event.preventDefault();
      activeIndex = 0;
      syncActiveOption(true);
      return;
    }
    if (event.key === 'End') {
      if (flatItems.length === 0) return;
      event.preventDefault();
      activeIndex = flatItems.length - 1;
      syncActiveOption(true);
      return;
    }
    if (event.key === 'Enter') {
      if (flatItems.length === 0) return;
      const chosen = flatItems[activeIndex];
      if (chosen === undefined) return;
      event.preventDefault();
      executeItem(chosen.item);
    }
  };

  input.addEventListener('input', () => {
    activeIndex = 0;
    renderResults();
  });
  dialog.addEventListener('keydown', onDialogKeyDown);
  commands.addEventListener('click', () => {
    const { effectiveMode, query } = parsePaletteQuery(input.value, baseMode);
    input.value = query;
    activeIndex = 0;
    const nextMode = effectiveMode === 'commands' ? 'quick' : 'commands';
    if (baseMode === nextMode) renderResults();
    open(nextMode);
  });
  closeBtn.addEventListener('click', () => close());
  overlay.addEventListener('pointerdown', (event) => {
    if (event.target === overlay) {
      close();
    }
  });

  function loadItemsForOpen(mode: CommandPaletteMode, generation: number): void {
    loading = true;
    renderResults();
    let result: readonly CommandPaletteItem[] | Promise<readonly CommandPaletteItem[]>;
    try {
      result = options.getItems(mode);
    } catch (error) {
      loading = false;
      loadedItems = [];
      options.onError?.(error);
      renderResults();
      return;
    }
    if (typeof (result as PromiseLike<readonly CommandPaletteItem[]>).then === 'function') {
      void Promise.resolve(result)
        .then((items) => {
          if (!openState || generation !== openGeneration) return;
          loading = false;
          loadedItems = items;
          renderResults();
        })
        .catch((error) => {
          if (!openState || generation !== openGeneration) return;
          loading = false;
          loadedItems = [];
          options.onError?.(error);
          renderResults();
        });
      return;
    }
    loading = false;
    loadedItems = result as readonly CommandPaletteItem[];
    renderResults();
  }

  function open(mode: CommandPaletteMode = 'quick'): void {
    if (openState) {
      if (baseMode !== mode) {
        baseMode = mode;
        activeIndex = 0;
        loadedItems = [];
        openGeneration += 1;
        loadItemsForOpen(mode, openGeneration);
      }
      input.focus();
      return;
    }
    // No-stacking modal guard: never mount over another active modal overlay.
    if (hasActiveModalOverlay(doc)) {
      return;
    }
    openState = true;
    baseMode = mode;
    activeIndex = 0;
    input.value = '';
    loadedItems = [];
    flatItems = [];
    openGeneration += 1;
    const generation = openGeneration;

    syncPaletteTheme(doc, overlay);
    doc.addEventListener('keydown', onImeEscapeGuard, true);
    releaseModal = mountModalFocus(doc, overlay, dialog, {
      initialFocus: input,
      onEscape: close,
    });
    loadItemsForOpen(mode, generation);
  }

  function close(): void {
    if (!openState) return;
    openState = false;
    openGeneration += 1;
    loading = false;
    doc.removeEventListener('keydown', onImeEscapeGuard, true);
    const release = releaseModal;
    releaseModal = null;
    release?.();
  }

  function destroy(): void {
    close();
    loadedItems = [];
    flatItems = [];
    optionElements = [];
  }

  return {
    open,
    close,
    isOpen: () => openState,
    destroy,
  };
}
