/**
 * `slash-menu` — 行首斜杠快速插入菜单（R11），`$prose` 插件。
 *
 * 设计（02-technical-solution.md R11）：行首输入 `/` 后弹出可搜索浮动菜单，元素集合与
 * R2「插入」菜单同源（复用 `insert-commands.ts` 的 `INSERT_ELEMENTS`）；键入关键词过滤，
 * 回车在光标处插入标题/列表/表格/代码块/公式/流程图/图片/链接；Esc 退出且删除 `/query`
 * 不留残字符。
 *
 * 实现要点：
 *   - 菜单开闭与 query **派生自文档+选区**（apply 从 tr 重算）：当前行光标前文本形如
 *     `/query`（行首 `/` + 无空格 query）即开；否则关。
 *   - 菜单 portaled 到 `document.body`（position:fixed），避免被 #lightink-editor-area
 *     的 overflow-y:auto 裁切；靠近视口底部时向上展开。
 *   - 回车/点击把 `/query` 替换为解析后的元素；Esc 删除 `/query`（不留残字符）。
 *
 * 纯逻辑 `parseSlashQuery` / `nextIndex` / `placeSlashMenu` headless 可测。
 */

import { $prose } from '@milkdown/utils';
import type { Ctx } from '@milkdown/ctx';
import { parserCtx } from '@milkdown/core';
import { Plugin, PluginKey, TextSelection, type Transaction } from '@milkdown/prose/state';
import type { EditorView } from '@milkdown/prose/view';
import type { MessageKey } from '../../i18n/messages.js';

import {
  filterInsertElements,
  formatLinkMarkdown,
  getInsertElement,
  type InsertElementId,
} from '../insert-commands.js';
import { replaceRangeWithMarkdown } from '../insert-markdown.js';
import { getFormatToolbarLinkEditor } from './format-toolbar.js';
import { createIcon } from '../../ui/icons.js';
import { menuIcons } from '../../ui/menu-layout.js';
import { isImeComposing } from '../../ui/shortcuts.js';
import { mountCompletionMenu, nextIndex } from './completion-menu.js';

export {
  nextIndex, placeSlashMenu, scrollSlashItemIntoView, slashMenuHeightForItems,
  SLASH_MENU_VISIBLE_ITEMS, SLASH_MENU_ITEM_HEIGHT, type SlashMenuPlacement,
} from './completion-menu.js';

const PLUGIN_KEY = new PluginKey<SlashState>('lightink-slash-menu');

/**
 * App-level handlers for interactive slash inserts (image file picker, etc.).
 * Wired from main.ts so slash menu shares the same UX as Insert menu.
 */
export type SlashInteractiveHandler = () => void | Promise<void>;

let slashImageHandler: SlashInteractiveHandler | null = null;

/** Insert → Image / slash `/image`: open the same local file picker flow. */
export function setSlashImageHandler(handler: SlashInteractiveHandler | null): void {
  slashImageHandler = handler;
}

export function getSlashImageHandler(): SlashInteractiveHandler | null {
  return slashImageHandler;
}

/** Optional host translator for slash chrome (empty state, etc.). */
let slashTranslate: ((key: MessageKey) => string) | null = null;

export function setSlashTranslate(t: ((key: MessageKey) => string) | null): void {
  slashTranslate = t;
}

function i18nSlashLabel(key: MessageKey, fallback: string): string {
  if (slashTranslate === null) return fallback;
  const value = slashTranslate(key);
  return value === key ? fallback : value;
}

export interface SlashQuery {
  readonly query: string;
}

/**
 * 纯逻辑：给定光标所在行「行首→光标」的文本，判定是否为斜杠触发。
 * 形如 `/query`（行首一个 `/` + 不含空格的 query）返回 {query}；否则 null。
 */
export function parseSlashQuery(linePrefix: string): SlashQuery | null {
  const match = /^\/(\S*)$/.exec(linePrefix);
  if (match === null) return null;
  return { query: match[1] };
}

interface SlashState {
  readonly open: boolean;
  readonly slashPos: number;
  readonly query: string;
  readonly selectedIndex: number;
}

const CLOSED: SlashState = { open: false, slashPos: -1, query: '', selectedIndex: 0 };

interface SelectMeta {
  readonly delta?: number;
}

/** apply 上下文：从 transaction（doc + selection + meta）派生斜杠菜单状态。 */
function computeState(tr: Transaction, prev: SlashState): SlashState {
  const { $from } = tr.selection;
  if (!tr.selection.empty || !$from.parent.isTextblock || $from.parent.type.spec.code) return CLOSED;
  const lineStart = $from.start();
  const linePrefix = tr.doc.textBetween(lineStart, $from.pos, '\n');
  const parsed = parseSlashQuery(linePrefix);
  if (parsed === null) return CLOSED;
  let selectedIndex = parsed.query === prev.query ? prev.selectedIndex : 0;
  const meta = tr.getMeta(PLUGIN_KEY) as SelectMeta | undefined;
  if (meta !== undefined && typeof meta.delta === 'number') {
    selectedIndex = nextIndex(selectedIndex, meta.delta, filterInsertElements(parsed.query).length);
  }
  return { open: true, slashPos: lineStart, query: parsed.query, selectedIndex };
}

/** 把 `/query` 替换为结构化元素（回车 / 点击菜单项共用）。 */
function insertElement(view: EditorView, ctx: Ctx, id: InsertElementId): void {
  const state = PLUGIN_KEY.getState(view.state);
  if (state === undefined || !state.open) return;
  const element =
    filterInsertElements(state.query).find((e) => e.id === id) ?? getInsertElement(id);
  if (element === undefined) return;

  const from = state.slashPos;
  const to = view.state.selection.head;

  // Image: same local file picker as Insert → Image (main wires the handler).
  if (id === 'image') {
    try {
      const tr = view.state.tr.deleteRange(from, to);
      tr.setSelection(TextSelection.create(tr.doc, from));
      view.dispatch(tr);
    } catch {
      /* keep going */
    }
    const handler = getSlashImageHandler();
    if (handler !== null) {
      void Promise.resolve(handler()).finally(() => {
        view.focus();
      });
      return;
    }
    // Headless fallback: insert placeholder markdown snippet.
    try {
      const parse = ctx.get(parserCtx);
      replaceRangeWithMarkdown(view, from, from, element.snippet(), parse);
      view.focus();
    } catch {
      /* ignore */
    }
    return;
  }

  // Link: clear `/query` first, then open the shared text+URL dialog.
  if (id === 'link') {
    const editor = getFormatToolbarLinkEditor();
    try {
      const tr = view.state.tr.deleteRange(from, to);
      tr.setSelection(TextSelection.create(tr.doc, from));
      view.dispatch(tr);
    } catch {
      /* keep going */
    }
    if (editor === null) {
      try {
        const parse = ctx.get(parserCtx);
        replaceRangeWithMarkdown(view, from, from, element.snippet(), parse);
        view.focus();
      } catch {
        /* ignore */
      }
      return;
    }
    void Promise.resolve(editor({ text: '', href: '' })).then((result) => {
      if (result === null) {
        view.focus();
        return;
      }
      const md = formatLinkMarkdown(result.text, result.href);
      if (md === '') {
        view.focus();
        return;
      }
      try {
        const parse = ctx.get(parserCtx);
        const pos = view.state.selection.from;
        replaceRangeWithMarkdown(view, pos, pos, md, parse);
      } catch {
        /* ignore */
      }
      view.focus();
    });
    return;
  }

  try {
    const parse = ctx.get(parserCtx);
    const ok = replaceRangeWithMarkdown(
      view,
      state.slashPos,
      view.state.selection.head,
      element.snippet(),
      parse,
    );
    if (ok) {
      view.focus();
    }
  } catch {
    // 解析失败：静默（保留 /query）。
  }
}

/** Build the portal menu DOM (not inserted into the ProseMirror document). */
function buildMenuElement(
  state: SlashState,
  view: EditorView,
  ctx: Ctx,
): HTMLElement {
  const list = filterInsertElements(state.query);
  const el = document.createElement('div');
  el.className = 'lightink-slash-menu';
  el.setAttribute('role', 'listbox');
  el.setAttribute('aria-label', i18nSlashLabel('menu.insert', '插入'));
  el.setAttribute('data-lightink-slash-menu', '');
  if (list.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'lightink-slash-menu__empty';
    empty.textContent = i18nSlashLabel('slash.noMatch', '无匹配项');
    el.appendChild(empty);
    return el;
  }
  list.forEach((element) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'lightink-slash-menu__item';
    item.dataset.slashId = element.id;
    item.setAttribute('role', 'option');
    const label = document.createElement('span');
    label.className = 'lightink-slash-menu__label';
    // Prefer host i18n (`insert.*`); fall back to catalog Chinese label.
    label.textContent = i18nSlashLabel(`insert.${element.id}`, element.label);
    const hint = document.createElement('span');
    hint.className = 'lightink-slash-menu__hint';
    hint.textContent = `/${element.id}`;
    hint.setAttribute('aria-hidden', 'true');
    item.append(createIcon(document, menuIcons[`insert-${element.id}`] ?? 'plus'), label, hint);
    item.addEventListener('click', () => insertElement(view, ctx, element.id));
    el.appendChild(item);
  });
  return el;
}

export const slashMenuPlugin = $prose((ctx: Ctx) => {
  return new Plugin<SlashState>({
    key: PLUGIN_KEY,
    state: {
      init: () => CLOSED,
      apply: (tr, prev) => computeState(tr, prev),
    },
    props: {
      handleKeyDown(view: EditorView, event: KeyboardEvent): boolean {
        const slash = PLUGIN_KEY.getState(view.state);
        if (!slash?.open || view.editable === false || view.composing || isImeComposing(event)) return false;
        if (event.key === 'Escape') {
          view.dispatch(view.state.tr.deleteRange(slash.slashPos, view.state.selection.head));
          event.preventDefault();
          return true;
        }
        if (event.key === 'Enter') {
          const element = filterInsertElements(slash.query)[slash.selectedIndex];
          if (!element) return false;
          insertElement(view, ctx, element.id);
          event.preventDefault();
          return true;
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          view.dispatch(
            view.state.tr.setMeta(PLUGIN_KEY, {
              delta: event.key === 'ArrowDown' ? 1 : -1,
            }),
          );
          event.preventDefault();
          return true;
        }
        return false;
      },
    },
    view(view) {
      return mountCompletionMenu(view, {
        state: () => PLUGIN_KEY.getState(view.state),
        anchor: (slash) => slash.slashPos,
        render: (slash) => buildMenuElement(slash, view, ctx),
        move: (delta) => view.dispatch(view.state.tr.setMeta(PLUGIN_KEY, { delta })),
      });
    },
  });
});
