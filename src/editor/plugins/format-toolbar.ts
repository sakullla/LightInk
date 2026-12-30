/**
 * `format-toolbar` — 选中文字浮出格式工具条（R7），`$prose` 插件。
 *
 * 设计（02-technical-solution.md R7）：订阅选区更新，工具条是一个 **PM 文本管理之外**
 * 的 div（append 到 document.body，position:fixed），用 `view.coordsAtPos` 定位到选区
 * 起点上方（放不下则下方），提供加粗/斜体/删除线/行内代码/链接；点击用 PM 事务变更
 * 选区 marks；空选区/失焦即隐藏。
 *
 * PM mark 名（经 $markSchema id 核实）：strong / emphasis / strike_through / inlineCode / link。
 *
 * 纯逻辑 `FORMAT_TOOLS`（工具目录）与 `placeToolbar`（放置决策）headless 可测；
 * DOM/PM 装配属编辑器集成面（同既有插件，仅断言工厂形态）。
 */

import { $prose } from '@milkdown/utils';
import { AllSelection, NodeSelection, Plugin, PluginKey, TextSelection } from '@milkdown/prose/state';
import { toggleMark } from '@milkdown/prose/commands';
import type { EditorState } from '@milkdown/prose/state';
import type { EditorView } from '@milkdown/prose/view';
import { createIcon, type IconName } from '../../ui/icons.js';
import { linkTransaction, selectedLink } from '../link-edit.js';
import { mountFloatingToolbar, writingBounds } from './floating-toolbar.js';

const PLUGIN_KEY = new PluginKey('lightink-format-toolbar');

export type FormatToolId =
  | 'bold'
  | 'italic'
  | 'strikethrough'
  | 'code'
  | 'link'
  | 'highlight'
  | 'note'
  | 'copy';

export interface FormatTool {
  readonly id: FormatToolId;
  readonly label: string;
  readonly title: string;
  /** 对应的 PM schema mark 名；link 特殊处理（带 href 属性）。 */
  readonly markName: string;
}

/** Default English titles; host may retranslate via setFormatToolbarTitles. */
export const FORMAT_TOOLS: FormatTool[] = [
  { id: 'bold', label: 'B', title: 'Bold', markName: 'strong' },
  { id: 'italic', label: 'I', title: 'Italic', markName: 'emphasis' },
  { id: 'strikethrough', label: 'S', title: 'Strikethrough', markName: 'strike_through' },
  { id: 'code', label: '</>', title: 'Inline code', markName: 'inlineCode' },
  { id: 'link', label: 'link', title: 'Link', markName: 'link' },
  { id: 'highlight', label: '高亮', title: 'Highlight', markName: '' },
  { id: 'note', label: '笔记', title: 'Note', markName: '' },
  { id: 'copy', label: '复制', title: 'Copy', markName: '' },
];

let toolbarLabel = 'Formatting';

function updateToolbarTitles(toolbar: HTMLElement): void {
  toolbar.setAttribute('aria-label', toolbarLabel);
  for (const tool of FORMAT_TOOLS) {
    const button = toolbar.querySelector<HTMLButtonElement>(`[data-tool="${tool.id}"]`);
    if (button) {
      button.title = tool.title;
      button.setAttribute('aria-label', tool.title);
    }
  }
}

/** Update tooltip titles after language switch (mutates FORMAT_TOOLS in place). */
export function setFormatToolbarTitles(titles: Partial<Record<FormatToolId | 'toolbar', string>>): void {
  if (titles.toolbar) toolbarLabel = titles.toolbar;
  for (const tool of FORMAT_TOOLS) {
    const next = titles[tool.id];
    if (typeof next === 'string' && next !== '') {
      (tool as { title: string }).title = next;
    }
  }
  if (typeof document !== 'undefined') {
    document.querySelectorAll<HTMLElement>('.lightink-format-toolbar').forEach(updateToolbarTitles);
  }
}

const toolIcons: Record<FormatToolId, IconName | readonly string[]> = {
  bold: ['M6 4h8a4 4 0 1 1 0 8H6zM6 12h9a4 4 0 1 1 0 8H6z'],
  italic: ['M11 4h9M4 20h9M15.5 4l-7 16'],
  strikethrough: ['M18 7c0-4-11-5-12 0 0 2 1 3 3 4M3 12h18M6 17c1 4 12 4 12-1'],
  code: 'code',
  link: 'link',
  highlight: ['m4 13 11-11 6 6-11 11H7l-3-3zM4 16l-2 4h4l1-1m4 3h10'],
  note: 'document',
  copy: 'copy',
};

export interface ToolbarPlacement {
  readonly top: number;
  readonly left: number;
}

/**
 * 纯逻辑：给定选区屏幕范围（首行 top、末行 bottom、起点 left）、工具条尺寸、视口尺寸，
 * 计算「不遮挡选区」的放置点。上方优先（top - height - gap）；上方放不下则放到选区
 * **末行底部以下**（bottom + gap，避免压住所选首行）；水平居中于起点并夹在视口内。
 */
export function placeToolbar(
  anchor: { top: number; bottom: number; left: number },
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  gap = 6,
): ToolbarPlacement {
  const above = anchor.top - size.height - gap;
  const maxTop = Math.max(gap, viewport.height - size.height - gap);
  const top = Math.max(gap, Math.min(maxTop, above >= gap ? above : anchor.bottom + gap));
  let left = anchor.left - size.width / 2;
  const maxLeft = viewport.width - gap - size.width;
  if (left < gap) left = gap;
  if (left > maxLeft) left = Math.max(gap, maxLeft);
  return { top, left };
}

/** 创建工具条 DOM（按钮按 FORMAT_TOOLS 渲染，data-tool 标记动作）。仅挂载态调用。 */
function createToolbarElement(): HTMLElement {
  const el = document.createElement('div');
  el.className = 'lightink-format-toolbar';
  el.setAttribute('role', 'toolbar');
  el.setAttribute('aria-label', toolbarLabel);
  el.style.display = 'none';
  el.style.position = 'fixed';
  el.style.zIndex = '1000';
  for (const tool of FORMAT_TOOLS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `lightink-format-tool lightink-format-tool--${tool.id}`;
    btn.appendChild(createIcon(document, toolIcons[tool.id]));
    btn.title = tool.title;
    btn.setAttribute('aria-label', tool.title);
    btn.dataset['tool'] = tool.id;
    // toggle 语义：marks 工具在选区已带该 mark 时呈 pressed 态（syncToolbar 联动）。
    if (tool.markName !== '') {
      btn.setAttribute('aria-pressed', 'false');
    }
    el.appendChild(btn);
  }
  return el;
}

/**
 * 纸墨工作室 §3.10 行为联动：判断选区是否整体处于某 mark（ProseMirror
 * `markActive` 惯例——空选区看 storedMarks/$from，非空选区要求 from..to
 * 每个位置都带该 mark，部分命中不算 active）。标注组（highlight/note/copy）
 * 无对应 mark，恒为 false。
 */
export function selectionHasMark(state: EditorState, markName: string): boolean {
  if (markName === '') return false;
  const markType = state.schema.marks[markName];
  if (markType === undefined) return false;
  const { from, to, empty } = state.selection;
  if (empty) {
    const stored = state.storedMarks ?? [];
    if (stored.some((m) => m.type === markType)) return true;
    return state.doc.resolve(from).marks().some((m) => m.type === markType);
  }
  let active = true;
  state.doc.nodesBetween(from, to, (node, _) => {
    if (!active) return false;
    if (node.isText && node.marks.every((m) => m.type !== markType)) {
      active = false;
    }
    return true;
  });
  return active;
}

/** 选区各 marks 工具的 active 状态（syncToolbar 消费；headless 可测）。 */
export function formatToolActiveStates(
  state: EditorState,
  tools: readonly FormatTool[] = FORMAT_TOOLS,
): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const tool of tools) {
    out[tool.id] = selectionHasMark(state, tool.markName);
  }
  return out;
}

/**
 * Optional host-provided link editor. Production wires a themed modal
 * (text + href). Falls back to window.prompt for href only when unset.
 */
interface LinkEdit {
  text: string;
  href: string;
  remove?: true;
}
export type LinkEditorFn = (initial: { text: string; href: string }) =>
  Promise<LinkEdit | null> | LinkEdit | null;

let linkEditor: LinkEditorFn | null = null;

export type FormatToolbarAnnotationAction = (id: 'highlight' | 'note' | 'copy') => void;

/**
 * 标注动作按编辑器 scope（标注宿主元素）注册：多个 Markdown 标签各自持有宿主，
 * 工具条点击时从触发它的 view.dom 向上解析最近的注册项，而不是被最后创建的
 * 标签全局覆盖。
 */
const annotationActions = new Map<Element, FormatToolbarAnnotationAction>();

export function setFormatToolbarAnnotationAction(
  scope: Element | null,
  handler: FormatToolbarAnnotationAction | null,
): void {
  if (scope === null) {
    return;
  }
  if (handler === null) {
    annotationActions.delete(scope);
    return;
  }
  annotationActions.set(scope, handler);
}

/** 解析 `from` 所属编辑器的标注动作（沿祖先找最近注册的 scope）。 */
export function resolveFormatToolbarAnnotationAction(
  from: Element | null,
): FormatToolbarAnnotationAction | null {
  let el = from;
  while (el !== null) {
    const handler = annotationActions.get(el);
    if (handler !== undefined) {
      return handler;
    }
    el = el.parentElement;
  }
  return null;
}

/** Inject the app-level link dialog (called once from main). */
export function setFormatToolbarLinkEditor(editor: LinkEditorFn | null): void {
  linkEditor = editor;
}

/**
 * Shared link dialog for format toolbar, slash menu, and Insert → Link.
 * Returns null when not wired (headless / tests).
 */
export function getFormatToolbarLinkEditor(): LinkEditorFn | null {
  return linkEditor;
}

const ANNOTATION_FORMAT_TOOLS: ReadonlySet<FormatToolId> = new Set([
  'highlight',
  'note',
  'copy',
]);

export function isAnnotationFormatTool(
  id: FormatToolId,
): id is Extract<FormatToolId, 'highlight' | 'note' | 'copy'> {
  return ANNOTATION_FORMAT_TOOLS.has(id);
}

/** 应用某个格式工具到当前选区（mark 切换 / link 包裹）。 */
export function applyFormatTool(view: EditorView, id: FormatToolId): void {
  if (isAnnotationFormatTool(id)) {
    resolveFormatToolbarAnnotationAction(view.dom)?.(id);
    return;
  }
  if (view.editable === false) {
    return;
  }
  const tool = FORMAT_TOOLS.find((t) => t.id === id);
  if (tool === undefined) return;
  const markType = view.state.schema.marks[tool.markName];
  if (markType === undefined) return;
  if (tool.markName === 'link') {
    const { doc, selection } = view.state;
    const target = selectedLink(view.state);
    const selectedText = target?.text ?? doc.textBetween(selection.from, selection.to, ' ', ' ');
    const existingHref = target?.href ?? '';
    const applyResult = (result: LinkEdit | null): void => {
      if (!result || view.isDestroyed || !view.editable || view.state.doc !== doc) return;
      const tr = linkTransaction(view.state, result.remove ? null : result.href, result.text, target);
      if (tr) view.dispatch(tr);
      view.focus();
    };

    if (linkEditor !== null) {
      void Promise.resolve(
        linkEditor({ text: selectedText, href: existingHref }),
      ).then(applyResult);
      return;
    }
    // Headless / fallback: prompt for href only.
    const href =
      typeof prompt === 'function' ? (prompt('链接地址（https://…）') ?? '') : '';
    if (href === '') return;
    applyResult({ text: selectedText || href, href });
    return;
  }
  toggleMark(markType)(view.state, (tr) => view.dispatch(tr));
}

/**
 * Floating format bar is for a focused text range the user drew.
 * Opening a file often leaves a full-document / node selection at (0,0);
 * that must not pop the bar at the top-left of the page.
 */
function hideSelectionToolbarForKeyboardBar(view: EditorView): boolean {
  if (view.editable === false) {
    return false;
  }
  if (typeof document === 'undefined' || document.documentElement === null) {
    return false;
  }
  const root = document.documentElement;
  return (
    root.getAttribute('data-workspace-mode') === 'reader' &&
    (root.hasAttribute('data-android') || root.hasAttribute('data-touch-primary'))
  );
}

export function shouldShowFormatToolbar(view: EditorView, toolbar?: HTMLElement): boolean {
  // Immersive edit uses the keyboard format bar; keep this selection chrome off.
  if (hideSelectionToolbarForKeyboardBar(view)) {
    return false;
  }
  if (typeof view.hasFocus === 'function' && !view.hasFocus() &&
      !toolbar?.contains(toolbar.ownerDocument.activeElement)) {
    return false;
  }
  const { selection } = view.state;
  if (selection.empty) {
    return false;
  }
  if (selection instanceof NodeSelection) {
    return false;
  }
  return selection instanceof TextSelection || selection instanceof AllSelection;
}

/** 依据当前选区同步工具条显隐与位置。 */
function syncToolbar(view: EditorView, toolbar: HTMLElement): void {
  if (!shouldShowFormatToolbar(view, toolbar)) {
    toolbar.style.display = 'none';
    return;
  }
  const allowDocumentTools = view.editable !== false;
  const activeStates = formatToolActiveStates(view.state);
  const toolById = new Map(FORMAT_TOOLS.map((tool) => [tool.id, tool]));
  for (const btn of toolbar.querySelectorAll<HTMLButtonElement>('button[data-tool]')) {
    const id = btn.dataset['tool'] as FormatToolId | undefined;
    btn.hidden = id !== undefined && !isAnnotationFormatTool(id) && !allowDocumentTools;
    const tool = id !== undefined ? toolById.get(id) : undefined;
    if (tool !== undefined && tool.markName !== '') {
      const active = activeStates[tool.id] === true;
      btn.toggleAttribute('data-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }
  const { selection } = view.state;
  const start = view.coordsAtPos(selection.from);
  const end = view.coordsAtPos(selection.to);
  const bounds = writingBounds(view);
  if (end.bottom <= bounds.top || start.top >= bounds.bottom || !view.dom.getClientRects().length) {
    toolbar.style.display = 'none';
    return;
  }
  toolbar.style.display = '';
  toolbar.style.maxWidth = `${Math.max(0, bounds.width - 12)}px`;
  const rect = toolbar.getBoundingClientRect();
  const placement = placeToolbar(
    { top: start.top - bounds.top, bottom: end.bottom - bounds.top, left: start.left - bounds.left },
    rect,
    bounds,
  );
  toolbar.style.top = `${bounds.top + placement.top}px`;
  toolbar.style.left = `${bounds.left + placement.left}px`;
}

export const formatToolbarPlugin = $prose(() => {
  return new Plugin({
    key: PLUGIN_KEY,
    view(view: EditorView) {
      const toolbar = createToolbarElement();
      const onClick = (event: Event): void => {
        // Link icon is an <svg>; SVGElement is not HTMLElement, so use Element.
        const target = event.target;
        if (!(target instanceof Element)) return;
        const btn = target.closest('button[data-tool]');
        if (!(btn instanceof HTMLButtonElement)) return;
        const id = btn.dataset['tool'] as FormatToolId | undefined;
        if (id === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        applyFormatTool(view, id);
        // Keep toolbar visible for non-link tools; re-sync after mark toggle.
        // Link uses window.prompt which may clear selection — hide if empty.
        syncToolbar(view, toolbar);
      };
      const unmount = mountFloatingToolbar(view, toolbar, onClick, syncToolbar);
      return {
        update(nextView) {
          syncToolbar(nextView, toolbar);
        },
        destroy: unmount,
      };
    },
  });
});
