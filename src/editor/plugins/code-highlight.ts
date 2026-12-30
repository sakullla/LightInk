/**
 * Code block syntax highlighting plugin (T5 / R4 + language switcher).
 *
 * Design:
 *   - `highlight.js/lib/core` stays in the startup bundle; common grammars are
 *     registered on demand when their code fences first appear.
 *   - Pure logic remains headless-testable:
 *       resolveLanguage / tokenizeCode / highlightCode / listSupportedLanguages
 *   - ProseMirror decorations attach `hljs-*` classes; nodeView overlays a
 *     language <select> + copy button without fighting contentDOM text.
 *   - Unlabeled fences / plain-text markers stay unhighlighted.
 */

import { $prose } from '@milkdown/utils';
import { Plugin, PluginKey } from '@milkdown/prose/state';
import type { Node as PMNode } from '@milkdown/prose/model';
import type { EditorView } from '@milkdown/prose/view';
import { Decoration, DecorationSet, type NodeView } from '@milkdown/prose/view';
import {
  ensureHighlightLanguage,
  highlightEngine as hljs,
  isHighlightLanguageLoaded,
  languageMatchesQuery,
  resolveHighlightLanguage,
  SUPPORTED_HIGHLIGHT_LANGUAGES,
  type HighlightLanguage,
} from './code-languages.js';
import { writeClipboardText } from '../../ui/clipboard.js';
import { isImeComposing } from '../../ui/shortcuts.js';
import { createIcon } from '../../ui/icons.js';

export { ensureHighlightLanguage, isHighlightLanguageLoaded } from './code-languages.js';

/** Explicit plain-text fence markers (no highlight). */
const PLAIN_TEXT_MARKERS: ReadonlySet<string> = new Set([
  'text',
  'plain',
  'plaintext',
  'txt',
  'none',
]);

/**
 * Non-hljs languages that still need a picker label / stable fence tag
 * (e.g. mermaid diagrams rendered by a dedicated plugin).
 */
/** Non-hljs fences rendered by dedicated plugins (mermaid / math). */
export const SPECIAL_LANGUAGES = ['mermaid', 'math', 'latex', 'katex'] as const;
type SpecialLanguage = (typeof SPECIAL_LANGUAGES)[number];

function isSpecialLanguage(language: string): language is SpecialLanguage {
  return SPECIAL_LANGUAGES.some((candidate) => candidate === language);
}

/**
// ---------------------------------------------------------------------------
// Pure helpers (headless-testable)
// ---------------------------------------------------------------------------

/**
 * Fence info-string → supported language name; empty / plain / unknown → null.
 * Grammar registration happens asynchronously after resolution.
 */
export function resolveLanguage(
  infoString: string | null | undefined,
): HighlightLanguage | SpecialLanguage | null {
  if (infoString === null || infoString === undefined) return null;
  const tag = infoString.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  if (tag === '' || PLAIN_TEXT_MARKERS.has(tag)) return null;
  if (isSpecialLanguage(tag)) return tag;
  return resolveHighlightLanguage(tag);
}

/**
 * Stable picker options: explicitly supported on-demand grammars plus special
 * fences handled by dedicated plugins. Sorted, plain-text excluded.
 */
export function listSupportedLanguages(): readonly string[] {
  const set = new Set<string>(SUPPORTED_HIGHLIGHT_LANGUAGES);
  for (const name of SPECIAL_LANGUAGES) {
    set.add(name);
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

/** True when fence is a mermaid diagram block (rendered by mermaid plugin). */
export function isDiagramLanguage(infoString: string | null | undefined): boolean {
  return resolveLanguage(infoString) === 'mermaid';
}

/** True when fence is a LaTeX math block (rendered by math plugin). */
export function isMathLanguage(infoString: string | null | undefined): boolean {
  const tag = resolveLanguage(infoString);
  return tag === 'math' || tag === 'latex' || tag === 'katex';
}

/** Flattened highlight token: hljs scope + source text. */
export interface HighlightToken {
  readonly scope: string | null;
  readonly text: string;
}

interface HljsTokenNode {
  children?: Array<string | HljsTokenNode>;
  scope?: string;
}

interface HljsHighlightResultWithEmitter {
  value: string;
  _emitter?: { root?: HljsTokenNode; rootNode?: HljsTokenNode };
}

/**
 * Tokenize `code` with hljs. `language` null/unknown → null (plain path).
 * Uses hljs token-tree (`_emitter.root`) for lossless PM offsets.
 */
export function tokenizeCode(
  language: string | null,
  code: string,
): readonly HighlightToken[] | null {
  if (language === null || hljs.getLanguage(language) === undefined) {
    return null;
  }
  let result: HljsHighlightResultWithEmitter;
  try {
    result = hljs.highlight(code, { language }) as HljsHighlightResultWithEmitter;
  } catch {
    return null;
  }
  const root = result._emitter?.root ?? result._emitter?.rootNode;
  if (root === undefined) {
    return [{ scope: null, text: code }];
  }
  const tokens: HighlightToken[] = [];
  const walk = (node: string | HljsTokenNode, scopeChain: readonly string[]): void => {
    if (typeof node === 'string') {
      if (node.length > 0) {
        tokens.push({ scope: scopeChain.length > 0 ? scopeChain.join('.') : null, text: node });
      }
      return;
    }
    const nextChain = typeof node.scope === 'string' ? [...scopeChain, node.scope] : scopeChain;
    for (const child of node.children ?? []) {
      walk(child, nextChain);
    }
  };
  walk(root, []);
  return tokens;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function scopeToClasses(scope: string): string {
  return scope
    .split('.')
    .filter((part) => part.length > 0)
    .map((part) => `hljs-${part}`)
    .join(' ');
}

export function highlightCode(language: string | null, code: string): string {
  const tokens = tokenizeCode(language, code);
  if (tokens === null) {
    return escapeHtml(code);
  }
  return tokens
    .map((token) =>
      token.scope === null
        ? escapeHtml(token.text)
        : `<span class="${escapeHtml(scopeToClasses(token.scope))}">${escapeHtml(token.text)}</span>`,
    )
    .join('');
}

// ---------------------------------------------------------------------------
// ProseMirror decorations
// ---------------------------------------------------------------------------

export const codeHighlightPluginKey = new PluginKey<DecorationSet>(
  'lightink-code-highlight',
);

export function buildCodeDecorations(doc: PMNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== 'code_block') return true;
    const info = typeof node.attrs['language'] === 'string' ? (node.attrs['language'] as string) : '';
    const language = resolveLanguage(info);
    if (language === null) return false;
    const code = node.textContent;
    const tokens = tokenizeCode(language, code);
    if (tokens === null) return false;
    decorations.push(
      Decoration.node(pos, pos + node.nodeSize, {
        class: `hljs language-${language}`,
        'data-language': language,
      }),
    );
    let offset = pos + 1;
    for (const token of tokens) {
      const end = offset + token.text.length;
      if (token.scope !== null) {
        decorations.push(
          Decoration.inline(offset, end, { class: scopeToClasses(token.scope) }),
        );
      }
      offset = end;
    }
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

function documentHighlightLanguages(doc: PMNode): readonly HighlightLanguage[] {
  const languages = new Set<HighlightLanguage>();
  doc.descendants((node) => {
    if (node.type.name !== 'code_block') return true;
    const info =
      typeof node.attrs['language'] === 'string' ? (node.attrs['language'] as string) : '';
    const language = resolveLanguage(info);
    if (
      language !== null &&
      !isSpecialLanguage(language) &&
      !isHighlightLanguageLoaded(language)
    ) {
      languages.add(language);
    }
    return false;
  });
  return [...languages];
}

// ---------------------------------------------------------------------------
// R8 copy button + filterable language picker chrome
// ---------------------------------------------------------------------------

export const CODE_HEADER_CLASS = 'lightink-code-header';
export const COPY_BUTTON_CLASS = 'lightink-code-copy-btn';
export const COPIED_FLAG_CLASS = 'lightink-code-copy-btn--copied';
export const LANG_PICKER_CLASS = 'lightink-code-lang';
export const LANG_PICKER_OPEN_CLASS = 'lightink-code-lang--open';
export const LANG_TRIGGER_CLASS = 'lightink-code-lang-trigger';
export const LANG_PANEL_CLASS = 'lightink-code-lang-panel';
export const LANG_FILTER_CLASS = 'lightink-code-lang-filter';
export const LANG_LIST_CLASS = 'lightink-code-lang-list';
export const LANG_OPTION_CLASS = 'lightink-code-lang-option';
export const LANG_OPTION_ACTIVE_CLASS = 'lightink-code-lang-option--active';
export const LANG_OPTION_EMPTY_CLASS = 'lightink-code-lang-option--empty';
/** Mutable UI labels (host retranslates after language switch). */
export let COPY_LABEL = 'Copy';
export let COPIED_LABEL = 'Copied';
export let PLAIN_LANGUAGE_LABEL = 'Plain text';
export let LANG_FILTER_PLACEHOLDER = 'Filter languages…';
export let LANG_EMPTY_FILTER_LABEL = 'No matching language';
export let MERMAID_LANGUAGE_LABEL = 'Flowchart';
export let MATH_LANGUAGE_LABEL = 'Formula';
let languageLabel = 'Code language';
let nextPickerId = 0;
const COPY_FEEDBACK_MS = 1500;

export interface CodeChromeLabels {
  language?: string;
  copy?: string;
  copied?: string;
  plain?: string;
  filterPlaceholder?: string;
  emptyFilter?: string;
  mermaid?: string;
  math?: string;
}

/** Apply localized chrome labels for code blocks (copy / language picker). */
export function setCodeChromeLabels(labels: CodeChromeLabels): void {
  if (labels.language !== undefined) languageLabel = labels.language;
  if (labels.copy !== undefined) COPY_LABEL = labels.copy;
  if (labels.copied !== undefined) COPIED_LABEL = labels.copied;
  if (labels.plain !== undefined) PLAIN_LANGUAGE_LABEL = labels.plain;
  if (labels.filterPlaceholder !== undefined) LANG_FILTER_PLACEHOLDER = labels.filterPlaceholder;
  if (labels.emptyFilter !== undefined) LANG_EMPTY_FILTER_LABEL = labels.emptyFilter;
  if (labels.mermaid !== undefined) MERMAID_LANGUAGE_LABEL = labels.mermaid;
  if (labels.math !== undefined) MATH_LANGUAGE_LABEL = labels.math;
}

export function copyButtonLabel(copied: boolean): string {
  return copied ? COPIED_LABEL : COPY_LABEL;
}

export function copyButtonClassName(copied: boolean): string {
  return copied ? `${COPY_BUTTON_CLASS} ${COPIED_FLAG_CLASS}` : COPY_BUTTON_CLASS;
}

export function readCodeSource(contentDOM: { textContent: string | null }): string {
  return contentDOM.textContent ?? '';
}

export function createCopyButton(): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = COPY_BUTTON_CLASS;
  setCopiedState(btn, false);
  btn.setAttribute('aria-live', 'polite');
  return btn;
}

export function setCopiedState(btn: HTMLButtonElement, copied: boolean): void {
  btn.replaceChildren(createIcon(btn.ownerDocument, copied ? 'check' : 'copy'), copyButtonLabel(copied));
  btn.className = copyButtonClassName(copied);
  btn.setAttribute('aria-label', copyButtonLabel(copied));
}

/**
 * Normalize a fence language attr for the picker value:
 * known → resolved name (hljs or special); empty/plain/unknown → '' (纯文本).
 */
export function languageSelectValue(infoString: string | null | undefined): string {
  return resolveLanguage(infoString) ?? '';
}

/** Display label for a picker value (empty → plain text). */
export function languageDisplayLabel(value: string): string {
  if (value === '') return PLAIN_LANGUAGE_LABEL;
  if (value === 'mermaid') return MERMAID_LANGUAGE_LABEL;
  if (value === 'math' || value === 'latex' || value === 'katex') return MATH_LANGUAGE_LABEL;
  return value;
}

/**
 * Filter registered languages by query (case-insensitive substring).
 * Matches canonical names and aliases (e.g. `toml` → ini, `vue` → xml).
 * Empty query returns the full list. 纯文本 is always prepended by callers.
 */
export function filterLanguages(
  query: string,
  languages: readonly string[] = listSupportedLanguages(),
): readonly string[] {
  const q = query.trim().toLowerCase();
  if (q === '') {
    return languages;
  }
  return languages.filter((name) => languageMatchesQuery(name, q));
}

/** Whether the plain-text option matches the current filter query. */
export function plainLanguageMatches(query: string): boolean {
  const q = query.trim().toLowerCase();
  if (q === '') {
    return true;
  }
  return (
    PLAIN_LANGUAGE_LABEL.toLowerCase().includes(q) ||
    'text'.includes(q) ||
    'plain'.includes(q) ||
    'plaintext'.includes(q)
  );
}

export interface LanguagePicker {
  readonly element: HTMLElement;
  /** Current selected language value ('' = plain text). */
  getValue(): string;
  /** Sync display when the code_block language attr changes externally. */
  setValue(value: string): void;
  destroy(): void;
}

export interface LanguagePickerOptions {
  current?: string;
  languages?: readonly string[];
  doc?: Document;
  onChange?: (language: string) => void;
}

/**
 * Filterable language combobox for code blocks.
 *
 * Panel is portaled to document.body with position:fixed so ProseMirror /
 * ancestor overflow cannot clip or intercept it. Trigger stays in the header.
 */
export function createLanguagePicker(options: LanguagePickerOptions = {}): LanguagePicker {
  const doc = options.doc ?? document;
  const languages = options.languages ?? listSupportedLanguages();
  let value = languageSelectValue(options.current);
  let open = false;
  let activeIndex = 0;
  let filtered: Array<{ value: string; label: string }> = [];

  const root = doc.createElement('div');
  root.className = LANG_PICKER_CLASS;

  const trigger = doc.createElement('button');
  trigger.type = 'button';
  trigger.className = LANG_TRIGGER_CLASS;
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('title', languageLabel);

  // Portaled panel: lives on document.body so nothing inside the editor clips it.
  const panel = doc.createElement('div');
  panel.className = LANG_PANEL_CLASS;
  panel.hidden = true;
  // Portaled panel: fixed positioning so editor overflow cannot clip it.
  // Guard style access for headless fakes used in unit tests.
  const panelStyle = (panel as HTMLElement).style;
  if (panelStyle !== undefined) {
    panelStyle.position = 'fixed';
    panelStyle.zIndex = '5000';
  }

  const filter = doc.createElement('input');
  filter.type = 'search';
  filter.className = LANG_FILTER_CLASS;
  filter.placeholder = LANG_FILTER_PLACEHOLDER;
  filter.setAttribute('aria-label', LANG_FILTER_PLACEHOLDER);
  filter.autocomplete = 'off';
  filter.spellcheck = false;

  const list = doc.createElement('div');
  list.className = LANG_LIST_CLASS;
  list.setAttribute('role', 'listbox');
  list.id = `lightink-languages-${nextPickerId++}`;
  list.setAttribute('aria-label', languageLabel);
  filter.setAttribute('role', 'combobox');
  filter.setAttribute('aria-controls', list.id);
  filter.setAttribute('aria-autocomplete', 'list');
  trigger.setAttribute('aria-controls', list.id);

  panel.appendChild(filter);
  panel.appendChild(list);
  root.appendChild(trigger);

  const syncTrigger = (): void => {
    trigger.textContent = languageDisplayLabel(value);
    trigger.setAttribute('aria-label', `${languageLabel} · ${trigger.textContent}`);
  };

  const buildItems = (query: string): Array<{ value: string; label: string }> => {
    const items: Array<{ value: string; label: string }> = [];
    if (plainLanguageMatches(query)) {
      items.push({ value: '', label: PLAIN_LANGUAGE_LABEL });
    }
    for (const name of filterLanguages(query, languages)) {
      items.push({ value: name, label: name });
    }
    return items;
  };

  const positionPanel = (): void => {
    if (!open || !doc.defaultView) return;
    const rect = trigger.getBoundingClientRect();
    const { innerWidth: w, innerHeight: h } = doc.defaultView;
    const width = Math.min(262, w - 16);
    const below = h - rect.bottom - 14;
    const above = rect.top - 14;
    const flip = below < 270 && above > below;
    const height = Math.min(340, Math.max(130, flip ? above : below), h - 16);
    panel.style.width = `${width}px`;
    // Fit whole rows even when the font size or available space changes.
    const row = (list.firstElementChild as HTMLElement | null)?.offsetHeight ?? 0;
    const rest = panel.offsetHeight - list.offsetHeight;
    const rows = row > 0 ? Math.floor((height - rest) / row) : 0;
    panel.style.maxHeight = `${rows > 0 ? rest + row * rows : height}px`;
    panel.style.left = `${Math.round(Math.max(8, Math.min(rect.left, w - width - 8)))}px`;
    const top = flip ? rect.top - panel.offsetHeight - 6 : rect.bottom + 6;
    panel.style.top = `${Math.round(Math.max(8, Math.min(top, h - panel.offsetHeight - 8)))}px`;
  };

  const setActive = (index: number): void => {
    list.children[activeIndex]?.classList.remove(LANG_OPTION_ACTIVE_CLASS);
    activeIndex = index;
    const active = list.children[index] as HTMLElement | undefined;
    if (!active) {
      filter.removeAttribute('aria-activedescendant');
      return;
    }
    active.classList.add(LANG_OPTION_ACTIVE_CLASS);
    filter.setAttribute('aria-activedescendant', active.id);
    const bottom = active.offsetTop + active.offsetHeight;
    if (active.offsetTop < list.scrollTop) list.scrollTop = active.offsetTop;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  };

  const renderList = (preferCurrent = false): void => {
    filtered = buildItems(filter.value);
    list.replaceChildren();
    if (filtered.length === 0) {
      const empty = doc.createElement('div');
      empty.className = `${LANG_OPTION_CLASS} ${LANG_OPTION_EMPTY_CLASS}`;
      empty.setAttribute('role', 'status');
      empty.textContent = LANG_EMPTY_FILTER_LABEL;
      list.appendChild(empty);
    }
    filtered.forEach((item, index) => {
      const button = doc.createElement('button');
      button.type = 'button';
      button.tabIndex = -1;
      button.className = LANG_OPTION_CLASS;
      button.id = `${list.id}-${index}`;
      button.setAttribute('role', 'option');
      button.setAttribute('data-value', item.value);
      button.textContent = item.label;
      button.setAttribute('aria-selected', String(item.value === value));
      button.addEventListener('mousedown', (event) => event.preventDefault());
      button.addEventListener('click', () => choose(item.value));
      list.appendChild(button);
    });
    positionPanel();
    list.scrollTop = 0;
    const selected = preferCurrent ? filtered.findIndex((item) => item.value === value) : 0;
    const current = list.children[selected] as HTMLElement | undefined;
    if (selected > 0 && current?.offsetHeight) {
      const half = Math.floor(list.clientHeight / current.offsetHeight / 2);
      list.scrollTop = current.offsetTop - half * current.offsetHeight;
    }
    setActive(filtered.length > 0 ? Math.max(0, selected) : -1);
  };

  function closeOutside(event: Event): void {
    const target = event.target as Node | null;
    if (!root.contains(target) && !panel.contains(target)) setOpen(false);
  }

  function reposition(event: Event): void {
    if (event.target instanceof Node && panel.contains(event.target)) return;
    if (!trigger.getClientRects().length) setOpen(false);
    else positionPanel();
  }

  function setOpen(next: boolean): void {
    if (open === next) return;
    open = next;
    root.classList.toggle(LANG_PICKER_OPEN_CLASS, open);
    trigger.setAttribute('aria-expanded', String(open));
    filter.setAttribute('aria-expanded', String(open));
    panel.hidden = !open;
    if (open) {
      filter.value = '';
      doc.body.appendChild(panel);
      renderList(true);
      filter.focus({ preventScroll: true });
      doc.addEventListener('pointerdown', closeOutside, true);
      doc.addEventListener('focusin', closeOutside, true);
      doc.defaultView?.addEventListener('resize', reposition);
      doc.defaultView?.addEventListener('scroll', reposition, true);
    } else {
      doc.removeEventListener('pointerdown', closeOutside, true);
      doc.removeEventListener('focusin', closeOutside, true);
      doc.defaultView?.removeEventListener('resize', reposition);
      doc.defaultView?.removeEventListener('scroll', reposition, true);
      panel.remove();
    }
  }

  function choose(next: string): void {
    const normalized = languageSelectValue(next) || next;
    const accepted = normalized === '' || languages.includes(normalized) ? normalized : value;
    const changed = accepted !== value;
    value = accepted;
    syncTrigger();
    setOpen(false);
    if (changed) options.onChange?.(value);
    trigger.focus({ preventScroll: true });
  }

  trigger.addEventListener('mousedown', (event) => event.preventDefault());
  trigger.addEventListener('click', (event) => {
    event.stopPropagation();
    setOpen(!open);
  });
  trigger.addEventListener('keydown', (event) => {
    if (!isImeComposing(event) && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      setOpen(true);
    }
  });
  filter.addEventListener('input', () => renderList());
  filter.addEventListener('keydown', (event) => {
    if (isImeComposing(event)) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (filtered.length > 0) {
        setActive((activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + filtered.length) % filtered.length);
      }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const item = filtered[activeIndex];
      if (item) choose(item.value);
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      trigger.focus({ preventScroll: true });
    }
  });
  syncTrigger();
  return {
    element: root,
    getValue: () => value,
    setValue(next: string): void {
      const normalized = languageSelectValue(next);
      if (normalized === value) return;
      value = normalized;
      syncTrigger();
      if (open) renderList(true);
    },
    destroy: () => setOpen(false),
  };
}

/**
 * Apply language attr on a code_block at `pos` (menu / select path).
 * Returns false when the node is missing or already has the same language.
 */
export function setCodeBlockLanguage(
  view: EditorView,
  pos: number,
  language: string,
): boolean {
  if (!view.editable) return false;
  const node = view.state.doc.nodeAt(pos);
  if (node === null || node.type.name !== 'code_block') {
    return false;
  }
  const next = language.trim();
  const prev = typeof node.attrs['language'] === 'string' ? node.attrs['language'] : '';
  if (prev === next) {
    return false;
  }
  const tr = view.state.tr.setNodeMarkup(pos, undefined, {
    ...node.attrs,
    language: next,
  });
  view.dispatch(tr);
  return true;
}

/**
 * code_block nodeView — dedicated header toolbar above the code surface
 * (industry pattern: language left, actions right; never overlay first lines).
 *
 * Interactive chrome MUST use contenteditable=false + stopEvent, otherwise
 * ProseMirror swallows mousedown/click inside the nodeView and the language
 * picker / copy button appear dead.
 */
export function createCodeBlockNodeView(
  initialNode: PMNode,
  view: EditorView,
  getPos: () => number | undefined,
): NodeView {
  let node = initialNode;

  const dom = document.createElement('div');
  dom.className = 'lightink-code-block';
  dom.setAttribute('data-lightink-code', '');

  // Header toolbar: reserved row above <pre>, so chrome never covers code.
  const header = document.createElement('div');
  header.className = CODE_HEADER_CLASS;
  // Keep PM out of the chrome row (selection / editing / event capture).
  header.contentEditable = 'false';
  header.setAttribute('contenteditable', 'false');

  const currentLang =
    typeof node.attrs['language'] === 'string' ? (node.attrs['language'] as string) : '';
  const langPicker = createLanguagePicker({
    current: currentLang,
    onChange: (language) => {
      const pos = getPos();
      if (typeof pos !== 'number') {
        return;
      }
      setCodeBlockLanguage(view, pos, language);
    },
  });
  header.appendChild(langPicker.element);

  const btn = createCopyButton();
  header.appendChild(btn);

  const pre = document.createElement('pre');
  pre.className = 'lightink-code-pre';
  // 代码不跑拼写检查：标识符不是自然语言，红色波浪线纯属噪音。
  pre.spellcheck = false;
  const contentDOM = document.createElement('code');
  contentDOM.spellcheck = false;
  pre.appendChild(contentDOM);

  dom.appendChild(header);
  dom.appendChild(pre);

  const syncDiagramClass = (): void => {
    const info =
      typeof node.attrs['language'] === 'string' ? (node.attrs['language'] as string) : '';
    // Mermaid blocks: diagram-only chrome; source hidden once rendered (CSS).
    dom.classList.toggle('is-diagram', isDiagramLanguage(info));
    dom.dataset.language = languageSelectValue(info) || 'plain';
  };
  syncDiagramClass();

  const syncLanguagePicker = (): void => {
    const info =
      typeof node.attrs['language'] === 'string' ? (node.attrs['language'] as string) : '';
    langPicker.setValue(info);
    syncDiagramClass();
  };

  const onCopy = async (): Promise<void> => {
    const ok = await writeClipboardText(readCodeSource(contentDOM));
    if (ok) {
      setCopiedState(btn, true);
      window.setTimeout(() => setCopiedState(btn, false), COPY_FEEDBACK_MS);
    }
  };
  const onBtnMouseDown = (event: MouseEvent): void => {
    event.preventDefault();
    event.stopPropagation();
  };
  btn.addEventListener('mousedown', onBtnMouseDown);
  btn.addEventListener('click', onCopy);

  return {
    dom,
    contentDOM,
    /**
     * Tell ProseMirror to ignore events targeting the header chrome so our
     * language picker / copy handlers actually run.
     */
    stopEvent(event: Event): boolean {
      const target = event.target;
      if (!(target instanceof Node)) {
        return false;
      }
      if (header.contains(target) || langPicker.element.contains(target)) {
        return true;
      }
      // Portaled panel is on document.body; also stop if somehow retargeted here.
      return false;
    },
    ignoreMutation(mutation: MutationRecord | { type: string; target: Node }): boolean {
      // Ignore attribute/childList noise from the non-editable chrome row.
      const target = 'target' in mutation ? mutation.target : null;
      if (target instanceof Node && header.contains(target)) {
        return true;
      }
      return false;
    },
    update: (incoming: PMNode) => {
      if (incoming.type !== node.type) {
        return false;
      }
      node = incoming;
      syncLanguagePicker();
      return true;
    },
    destroy(): void {
      langPicker.destroy();
      btn.removeEventListener('mousedown', onBtnMouseDown);
      btn.removeEventListener('click', onCopy);
    },
  };
}

// ---------------------------------------------------------------------------
// Milkdown plugin
// ---------------------------------------------------------------------------

/**
 * Milkdown `$prose` plugin: code_block highlight decorations + language select
 * + copy button. Register after commonmark/gfm/history in mountEditor.
 */
export const codeHighlightPlugin = $prose(
  () =>
    new Plugin<DecorationSet>({
      key: codeHighlightPluginKey,
      state: {
        init: (_config, state) => buildCodeDecorations(state.doc),
        apply: (tr, old, _oldState, newState) => {
          return tr.docChanged || tr.getMeta(codeHighlightPluginKey) === 'grammar-loaded'
            ? buildCodeDecorations(newState.doc)
            : old;
        },
      },
      view: (initialView) => {
        let alive = true;
        const requested = new Set<HighlightLanguage>();
        const requestLanguages = (view: EditorView): void => {
          for (const language of documentHighlightLanguages(view.state.doc)) {
            if (requested.has(language)) continue;
            requested.add(language);
            void ensureHighlightLanguage(language).then((loaded) => {
              requested.delete(language);
              if (!loaded || !alive) return;
              view.dispatch(view.state.tr.setMeta(codeHighlightPluginKey, 'grammar-loaded'));
            });
          }
        };
        requestLanguages(initialView);
        return {
          update: (view, previousState) => {
            if (view.state.doc !== previousState.doc) {
              requestLanguages(view);
            }
          },
          destroy: () => {
            alive = false;
            requested.clear();
          },
        };
      },
      props: {
        decorations(state) {
          return codeHighlightPluginKey.getState(state);
        },
        nodeViews: {
          code_block: (node: PMNode, view: EditorView, getPos: () => number | undefined) =>
            createCodeBlockNodeView(node, view, getPos),
        },
      },
    }),
);
