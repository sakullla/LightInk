import type { EditorView } from '@milkdown/prose/view';
import type { PluginView } from '@milkdown/prose/state';
import { writingBounds } from './floating-toolbar.js';

/** 纯逻辑：菜单环形选择（上下），length<=0 时恒为 0。 */
export function nextIndex(current: number, delta: number, length: number): number {
  if (length <= 0) return 0;
  const next = current + delta;
  return ((next % length) + length) % length;
}

export interface SlashMenuPlacement {
  readonly left: number;
  readonly top: number;
  /** Max height for the scrollable list (px). */
  readonly maxHeight: number;
  /** Whether the menu opens upward from the caret. */
  readonly flipUp: boolean;
}

/** Visible rows before the slash menu scrolls (small-screen default). */
export const SLASH_MENU_VISIBLE_ITEMS = 5;

/** Item row height used for max-height (matches theme.css --lightink-slash-item-h). */
export const SLASH_MENU_ITEM_HEIGHT = 36;

const SLASH_MENU_GAP = 2;
const SLASH_MENU_PAD_Y = 16; // two borders and 7px padding on each edge

/** Height of a scroll window showing up to `count` items (default 5). */
export function slashMenuHeightForItems(count = SLASH_MENU_VISIBLE_ITEMS): number {
  const n = Math.max(1, count);
  return n * SLASH_MENU_ITEM_HEIGHT + (n - 1) * SLASH_MENU_GAP + SLASH_MENU_PAD_Y;
}

/**
 * Place the slash menu in viewport coordinates.
 * Prefers below the caret; flips above when needed. Caps height to ~5 items
 * so small screens get a scrollbar instead of an oversized popup.
 */
export function placeSlashMenu(
  caret: { left: number; top: number; bottom: number },
  menu: { width: number; height: number },
  viewport: { width: number; height: number },
  margin = 8,
): SlashMenuPlacement {
  // Prefer a compact 5-row window even when the full list is taller.
  const preferredH = Math.min(menu.height, slashMenuHeightForItems(SLASH_MENU_VISIBLE_ITEMS));
  const spaceBelow = viewport.height - caret.bottom - margin - 4;
  const spaceAbove = caret.top - margin - 4;
  const flipUp = spaceBelow < preferredH && spaceAbove > spaceBelow;
  let left = caret.left;
  if (left + menu.width > viewport.width - margin) {
    left = Math.max(margin, viewport.width - menu.width - margin);
  }
  if (left < margin) left = margin;

  const available = Math.max(0, Math.floor(flipUp ? spaceAbove : spaceBelow));
  const maxHeight = Math.min(preferredH, available);
  const top = flipUp ? caret.top - maxHeight - 4 : caret.bottom + 4;
  return { left, top, maxHeight, flipUp };
}

/**
 * Keep the active row visible inside the menu only.
 * Avoid Element.scrollIntoView — it can scroll the editor/page and flash.
 */
export function scrollSlashItemIntoView(menu: HTMLElement, item: HTMLElement): void {
  const menuTop = menu.scrollTop;
  const menuBottom = menuTop + menu.clientHeight;
  const itemTop = item.offsetTop;
  const itemBottom = itemTop + item.offsetHeight;
  if (itemTop < menuTop) {
    menu.scrollTop = itemTop;
  } else if (itemBottom > menuBottom) {
    menu.scrollTop = itemBottom - menu.clientHeight;
  }
}

interface CompletionState {
  readonly open: boolean;
  readonly query: string;
  readonly selectedIndex: number;
}

let nextMenu = 0;

/** Keep the list out of the document. Only scrolling, resizing and query
 * changes require measuring geometry. Hover and keys update one plugin index. */
export function mountCompletionMenu<T extends CompletionState>(
  view: EditorView,
  options: {
    state(): T | undefined;
    anchor(state: T): number;
    render(state: T): HTMLElement;
    move(delta: number): void;
  },
): PluginView {
  const id = `lightink-completions-${nextMenu++}`;
  const doc = view.dom.ownerDocument;
  let menu: HTMLElement | null = null;
  let listKey = '';
  let selected = -1;
  let frame = 0;
  const close = (): void => {
    if (!menu) return;
    menu.remove();
    menu = null;
    if (view.dom.getAttribute('aria-controls') === id) {
      view.dom.removeAttribute('aria-controls');
      view.dom.removeAttribute('aria-activedescendant');
    }
    listKey = '';
    selected = -1;
  };

  const place = (anchor: number): void => {
    if (!menu) return;
    const coords = view.coordsAtPos(anchor);
    const bounds = writingBounds(view);
    if (coords.bottom <= bounds.top || coords.top >= bounds.bottom) {
      menu.hidden = true;
      return;
    }
    menu.hidden = false;
    menu.style.maxWidth = `${Math.max(0, bounds.width - 16)}px`;
    const count = menu.querySelectorAll('[role="option"]').length;
    const placement = placeSlashMenu(
      { left: coords.left - bounds.left, top: coords.top - bounds.top, bottom: coords.bottom - bounds.top },
      { width: menu.offsetWidth, height: slashMenuHeightForItems(count) },
      bounds,
    );
    menu.style.left = `${Math.round(bounds.left + placement.left)}px`;
    menu.style.top = `${Math.round(bounds.top + placement.top)}px`;
    menu.style.maxHeight = `${placement.maxHeight}px`;
    menu.dataset.flip = placement.flipUp ? 'up' : 'down';
  };

  const sync = (reposition = false): void => {
    const state = options.state();
    if (!state?.open || !view.editable || !view.hasFocus() || view.composing) {
      close();
      return;
    }
    const anchor = options.anchor(state);
    const key = `${anchor}|${state.query}`;
    if (!menu || listKey !== key) {
      close();
      listKey = key;
      menu = options.render(state);
      menu.id = id;
      doc.body.appendChild(menu);
      view.dom.setAttribute('aria-controls', id);
      menu.querySelectorAll<HTMLButtonElement>('[role="option"]').forEach((item, index) => {
        item.id = `${id}-item-${index}`;
        item.tabIndex = -1;
        item.addEventListener('pointermove', (event) => {
          if (event.pointerType === 'touch' || (!event.movementX && !event.movementY)) return;
          if (selected !== index) options.move(index - selected);
        });
        item.addEventListener('mousedown', (event) => event.preventDefault());
      });
      reposition = true;
    }
    if (reposition) place(anchor);
    if (selected === state.selectedIndex && !reposition) return;
    selected = state.selectedIndex;
    const list = menu;
    list.querySelectorAll<HTMLElement>('[role="option"]').forEach((item, i) => {
      const active = i === selected;
      item.classList.toggle('lightink-slash-menu__item--active', active);
      item.setAttribute('aria-selected', String(active));
      if (active) {
        view.dom.setAttribute('aria-activedescendant', item.id);
        scrollSlashItemIntoView(list, item);
      }
    });
  };

  const position = (event?: Event): void => {
    if (frame || !options.state()?.open) return;
    if (event?.target instanceof Node && menu?.contains(event.target)) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      sync(true);
    });
  };
  const controller = new AbortController();
  const { signal } = controller;
  view.dom.addEventListener('blur', close, { signal });
  view.dom.addEventListener('focus', position, { signal });
  view.dom.addEventListener('compositionend', position, { signal });
  window.addEventListener('scroll', position, { capture: true, signal });
  window.addEventListener('resize', position, { signal });
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => position()) : null;
  observer?.observe(view.dom);
  position();
  return {
    update: () => sync(),
    destroy() {
      controller.abort();
      observer?.disconnect();
      if (frame) cancelAnimationFrame(frame);
      close();
    },
  };
}
