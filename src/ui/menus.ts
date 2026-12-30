/**
 * `menus` — 下拉菜单栏（R2）。纯 DOM 渲染 + 结构化事件，可 headless 测试。
 *
 * 顶部菜单栏由若干下拉菜单组成（文件/编辑/插入/视图/帮助）。点击触发器展开面板，
 * 再次点击或外部 pointerdown / Esc 关闭。菜单项标注快捷键（右侧弱化对齐）；
 * `enabled` 返回 false 时禁用。不挤占编辑区纵向空间（菜单栏与原工具栏同高，
 * 样式见 theme.css）。
 *
 * 子菜单（VS Code 式「最近打开」）：项携带 `submenu` 加载器（同步或异步，打开时
 * 现取数据）时渲染为 ▸ 触发器，悬停/点击在其右侧展开浮层；悬停其他项、外部
 * pointerdown、Esc 或 closeAll 时关闭。异步加载期间显示「加载中…」占位，
 * 加载完成前浮层被关闭则丢弃结果。
 */

import { isImeComposing } from './shortcuts.js';
import { createIcon } from './icons.js';
import { fitMenuFlyout, fitMenuPanel, menuFlyoutSide, menuIcons } from './menu-layout.js';

export interface MenuItem {
  id: string;
  /** Static label, or factory refreshed when the parent menu opens. */
  label: string | (() => string);
  /** 显示在标签右侧的快捷键提示（弱化右对齐）。 */
  shortcut?: string;
  /**
   * Secondary line under the label (e.g. recent-file directory).
   * Prefer this over `hint` for long paths so the filename stays readable.
   */
  description?: string;
  /** Tooltip for the whole item (e.g. full path). */
  title?: string;
  /** 右侧弱化提示（快捷键旁的短文案）。与 shortcut 二选一。 */
  hint?: string;
  /** 触发该菜单项的动作。 */
  action(): void;
  /** 返回 false 时该项禁用（不可点击）。 */
  enabled?: () => boolean;
  /** 为 true 时渲染为分隔线，忽略其余字段。 */
  separator?: boolean;
  /** 子菜单加载器：存在时该项为 ▸ 触发器（action 不触发），打开时现取子项。 */
  submenu?: () => MenuItem[] | Promise<MenuItem[]>;
}

function resolveMenuLabel(label: string | (() => string)): string {
  return typeof label === 'function' ? label() : label;
}

export interface Menu {
  id: string;
  /** Static label, or factory refreshed when menus rebuild / open. */
  label: string | (() => string);
  items: MenuItem[];
}

export interface MenuBarSpec {
  menus: Menu[];
  /** Fires when open menu id changes (null = all closed). Used by immersive chrome hold. */
  onOpenChange?: (openMenuId: string | null) => void;
  /** Localized “Loading…” placeholder for async submenus (defaults to Chinese). */
  loadingLabel?: string | (() => string);
  /** Accessible label for the narrow-window overflow trigger. */
  overflowLabel?: string | (() => string);
}

export interface MenuBar {
  /** 挂入工具栏的根元素。 */
  readonly element: HTMLDivElement;
  /** 打开指定菜单（测试与键盘导航用）。 */
  openMenu(menuId: string): void;
  /** 关闭所有下拉面板。 */
  closeAll(): void;
  /** Keep the menu row inside its share of the title bar. */
  watchSpace(drag: HTMLElement): () => void;
  /**
   * Replace menu definitions (e.g. after language switch) and re-render triggers
   * + panels in place. Keeps the same root element.
   */
  /**
   * Replace menu definitions (e.g. after language switch) and re-render triggers
   * + panels in place. Keeps the same root element.
   * Optional loadingLabel updates the async-submenu placeholder.
   */
  rebuild(
    menus: Menu[],
    options?: {
      loadingLabel?: string | (() => string);
      overflowLabel?: string | (() => string);
    },
  ): void;
}

let nextMenuBarId = 0;
const toggleItems = new Set([
  'file-autosave', 'view-paper-card', 'view-word-count', 'view-source-mode', 'ann-bookmark', 'ann-sidebar',
]);

export function createMenuBar(spec: MenuBarSpec, doc: Document = document): MenuBar {
  const element = doc.createElement('div');
  element.className = 'lightink-menu-bar';
  element.setAttribute('role', 'menubar');
  const viewport = doc.defaultView;
  let menus = [...spec.menus];
  let loadingLabel: string | (() => string) = spec.loadingLabel ?? 'Loading…';
  let overflowLabel: string | (() => string) = spec.overflowLabel ?? 'More';
  let openMenuId: string | null = null;
  let returnFocusTriggerId: string | null = null;
  const panels = new Map<string, HTMLDivElement>();
  const itemButtons = new Map<string, HTMLButtonElement>();
  const triggers = new Map<string, HTMLButtonElement>();
  let observer: ResizeObserver | undefined;
  function fitMenus(drag: HTMLElement): void {
    if (element.clientWidth === 0 && drag.clientWidth === 0) return;
    const gap = parseFloat(getComputedStyle(element).columnGap) || 0;
    const needed = menus.reduce((width, menu) =>
      width + (triggers.get(menu.id)?.getBoundingClientRect().width ?? 0), 0)
      + Math.max(0, menus.length - 1) * gap;
    // The drag spacer grows by exactly the width released by collapsed menus.
    // Measuring both together avoids oscillation at the collapse threshold.
    const room = element.getBoundingClientRect().width + drag.getBoundingClientRect().width
      - (parseFloat(getComputedStyle(drag).minWidth) || 0);
    const next = needed > room ? 'compact' : 'full';
    if (element.dataset.fit === next) return;
    const restore = element.contains(doc.activeElement);
    closeAll();
    element.dataset.fit = next;
    const target = triggers.get(next === 'compact' ? 'overflow' : menus[0]?.id ?? '');
    if (restore && target) {
      focusButton(target);
    } else {
      for (const trigger of triggers.values()) trigger.tabIndex = trigger === target ? 0 : -1;
    }
  }
  /** 当前打开的子菜单浮层（同时最多一个）。 */
  let openFlyout: {
    itemId: string;
    el: HTMLDivElement;
    trigger: HTMLButtonElement;
    panel: HTMLDivElement;
    side: 'left' | 'right' | 'inline';
    scrollTop: number;
  } | null = null;
  const idPrefix = `lightink-menu-${nextMenuBarId++}`;

  const focusButton = (button: HTMLButtonElement): void => {
    if (button.classList.contains('lightink-menu-trigger')) {
      for (const trigger of triggers.values()) {
        trigger.tabIndex = trigger === button ? 0 : -1;
      }
      button.focus();
      return;
    }
    const owner = button.parentElement;
    if (owner !== null) {
      for (const sibling of directMenuButtons(owner)) {
        sibling.tabIndex = sibling === button ? 0 : -1;
      }
    }
    button.focus();
  };

  const directMenuButtons = (container: HTMLElement): HTMLButtonElement[] =>
    Array.from(container.children).filter(
      (child): child is HTMLButtonElement =>
        child.classList.contains('lightink-menu-item') &&
        !(child as HTMLButtonElement).disabled,
    );

  const focusMenuEdge = (container: HTMLElement, edge: 'first' | 'last'): void => {
    const buttons = directMenuButtons(container);
    const button = edge === 'first' ? buttons[0] : buttons[buttons.length - 1];
    if (button !== undefined) focusButton(button);
  };

  const moveMenuFocus = (
    container: HTMLElement,
    current: HTMLButtonElement,
    delta: number,
  ): void => {
    const buttons = directMenuButtons(container);
    if (buttons.length === 0) return;
    const currentIndex = Math.max(0, buttons.indexOf(current));
    const nextIndex = (currentIndex + delta + buttons.length) % buttons.length;
    focusButton(buttons[nextIndex]!);
  };

  function closeFlyout(): void {
    if (!openFlyout) return;
    const { trigger, el, panel, side, scrollTop } = openFlyout;
    openFlyout = null;
    trigger.setAttribute('aria-expanded', 'false');
    trigger.removeAttribute?.('aria-controls');
    el.remove();
    if (side === 'inline') {
      delete panel.dataset.nested;
      panel.style.width = '';
      panel.scrollTop = scrollTop;
    }
  }

  function placeFlyout(): void {
    if (!openFlyout || !viewport) return;
    const { panel, trigger, el, side } = openFlyout;
    if (side === 'inline') return;
    const bounds = panel.getBoundingClientRect();
    const rect = trigger.getBoundingClientRect();
    if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) {
      closeFlyout();
      return;
    }
    fitMenuFlyout(el, panel, trigger, viewport, side);
  }

  function showCategories(id: string): void {
    openMenu('overflow');
    const button = itemButtons.get(`overflow-${id}`);
    if (button) focusButton(button);
  }

  function backButton(label: string, goBack: () => void): HTMLButtonElement {
    const button = doc.createElement('button');
    button.className = 'lightink-menu-back';
    button.type = 'button';
    button.setAttribute('role', 'menuitem');
    button.tabIndex = -1;
    button.textContent = label;
    button.addEventListener('click', goBack);
    button.addEventListener('keydown', (event) => {
      if (isImeComposing(event)) return;
      if (event.key === 'ArrowLeft' || event.key === 'Escape') {
        event.preventDefault();
        goBack();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (button.parentElement) focusMenuEdge(button.parentElement, event.key === 'ArrowDown' ? 'first' : 'last');
      }
    });
    return button;
  }

  function notifyOpenChange(next: string | null): void {
    if (openMenuId === next) {
      return;
    }
    openMenuId = next;
    spec.onOpenChange?.(next);
  }

  function closeAll(): void {
    closeFlyout();
    for (const [menuId, panel] of panels) {
      panel.hidden = true;
      triggers.get(menuId)?.setAttribute('aria-expanded', 'false');
    }
    returnFocusTriggerId = null;
    notifyOpenChange(null);
  }

  function openMenu(menuId: string, focus?: 'first' | 'last'): void {
    closeFlyout();
    for (const [id, panel] of panels) {
      panel.hidden = true;
      triggers.get(id)?.setAttribute('aria-expanded', 'false');
    }
    const panel = panels.get(menuId);
    if (panel !== undefined) {
      refreshMenu(menuId);
      panel.hidden = false;
      panel.scrollTop = 0;
      const viaOverflow = menuId !== 'overflow' && element.dataset.fit === 'compact';
      const back = panel.querySelector?.<HTMLButtonElement>('.lightink-menu-back');
      if (back) back.hidden = !viaOverflow;
      if (viaOverflow) {
        returnFocusTriggerId = 'overflow';
        triggers.get('overflow')?.setAttribute('aria-expanded', 'true');
      } else if (menuId === 'overflow') {
        returnFocusTriggerId = null;
      }
      if (viewport) fitMenuPanel(panel, viewport);
      triggers.get(menuId)?.setAttribute('aria-expanded', 'true');
      notifyOpenChange(menuId);
      if (focus !== undefined) focusMenuEdge(panel, focus);
    } else {
      notifyOpenChange(null);
    }
  }

  function writeLabel(btn: HTMLButtonElement, label: HTMLElement, item: MenuItem): void {
    const text = resolveMenuLabel(item.label);
    const choice = (item.id.startsWith('view-theme-') && item.id !== 'view-theme-toggle') ||
      item.id.startsWith('view-layout-') || item.id === 'view-select-custom-theme' ||
      /^view-reader-(?:font|measure|line-height)-/.test(item.id);
    const toggle = toggleItems.has(item.id);
    const checked = (choice || toggle) && text.startsWith('✓ ');
    label.textContent = checked ? text.slice(2) : text;
    btn.dataset.checked = String(checked);
    if (choice || toggle) {
      btn.setAttribute('role', choice ? 'menuitemradio' : 'menuitemcheckbox');
      btn.setAttribute('aria-checked', String(checked));
    }
  }

  function refreshItemEnabled(item: MenuItem): void {
    const btn = itemButtons.get(item.id);
    if (btn === undefined) {
      return;
    }
    if (item.enabled !== undefined) {
      btn.disabled = !item.enabled();
    }
    btn.setAttribute('aria-disabled', btn.disabled ? 'true' : 'false');
    // Prefer class walk over querySelector so node fakes without full CSSOM still work.
    const children = Array.from(btn.children) as HTMLElement[];
    const labelEl =
      children.find((child) => child.classList?.contains('lightink-menu-item-label')) ?? null;
    if (labelEl !== null) {
      writeLabel(btn, labelEl, item);
    }
  }

  /** 打开菜单前刷新触发器文案、启用态与快捷键（i18n / 上下文）。 */
  function refreshMenu(menuId: string): void {
    const menu = menus.find((m) => m.id === menuId);
    if (menu === undefined) {
      return;
    }
    const trigger = triggers.get(menuId);
    if (trigger !== undefined) {
      trigger.textContent = resolveMenuLabel(menu.label);
    }
    for (const item of menu.items) {
      if (item.separator !== true) {
        refreshItemEnabled(item);
      }
    }
  }

  /** 渲染一个菜单项按钮（主面板与子菜单浮层共用）。 */
  function createItemButton(item: MenuItem, onAction: () => void): HTMLButtonElement {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'lightink-menu-item';
    btn.dataset.itemId = item.id;
    btn.setAttribute('role', 'menuitem');
    btn.tabIndex = -1;
    if (item.title !== undefined && item.title !== '') {
      btn.setAttribute('title', item.title);
    }

    const icon = menuIcons[item.id];
    if (icon && typeof doc.createElementNS === 'function') {
      btn.appendChild(createIcon(doc, icon, 'lightink-menu-icon'));
    }
    const hasDescription =
      item.description !== undefined && item.description !== '';
    if (hasDescription) {
      btn.classList.add('lightink-menu-item--stacked');
      const textCol = doc.createElement('span');
      textCol.className = 'lightink-menu-item-text';
      const label = doc.createElement('span');
      label.className = 'lightink-menu-item-label';
      writeLabel(btn, label, item);
      const desc = doc.createElement('span');
      desc.className = 'lightink-menu-item-description';
      desc.textContent = item.description ?? '';
      textCol.append(label, desc);
      btn.appendChild(textCol);
    } else {
      const label = doc.createElement('span');
      label.className = 'lightink-menu-item-label';
      writeLabel(btn, label, item);
      btn.appendChild(label);
    }

    // Explanations belong in the tooltip. Keep the right column for shortcuts.
    if (item.hint && !item.title) btn.title = item.hint;
    const hintText = item.shortcut;
    if (hintText !== undefined && hintText !== '') {
      const hint = doc.createElement('span');
      hint.className = 'lightink-menu-item-hint';
      hint.textContent = hintText;
      btn.appendChild(hint);
    }
    if (item.submenu !== undefined || item.id.startsWith('overflow-')) {
      btn.classList.add('lightink-menu-item--sub');
      btn.setAttribute('aria-haspopup', 'menu');
      btn.setAttribute('aria-expanded', 'false');
      const arrow = doc.createElement('span');
      arrow.className = 'lightink-menu-item-sub-arrow';
      arrow.setAttribute('aria-hidden', 'true');
      btn.appendChild(arrow);
    }
    if (item.enabled !== undefined) {
      btn.disabled = !item.enabled();
    }
    btn.setAttribute('aria-disabled', btn.disabled ? 'true' : 'false');
    // 子菜单触发器的点击行为由调用方挂载（展开浮层而非触发 action）。
    if (item.submenu === undefined) {
      btn.addEventListener('click', (event) => {
        event.stopPropagation();
        if (btn.disabled) {
          return;
        }
        const opener = triggers.get(returnFocusTriggerId ?? openMenuId ?? '');
        onAction();
        // Let modal focus restoration target a visible trigger, including the compact menu.
        if (opener && !item.id.startsWith('overflow-')) focusButton(opener);
        item.action();
      });
    }
    return btn;
  }

  /** 打开（或切换）某触发器项的子菜单浮层；异步加载期间显示占位。 */
  function openSubmenu(
    item: MenuItem,
    btn: HTMLButtonElement,
    panel: HTMLDivElement,
    focusFirst = false,
    hover = false,
  ): void {
    if (item.submenu === undefined) return;
    const side = viewport ? menuFlyoutSide(panel.getBoundingClientRect(), viewport.innerWidth) : 'right';
    if (hover && (side === 'inline' || viewport?.matchMedia?.('(hover: none)').matches)) return;
    if (openFlyout?.trigger === btn && hover) return;
    closeFlyout();
    const flyout = doc.createElement('div');
    flyout.className = 'lightink-menu-flyout';
    flyout.id = `${idPrefix}-flyout-${item.id}`;
    flyout.setAttribute('role', 'menu');
    btn.setAttribute('aria-controls', flyout.id);
    btn.setAttribute('aria-expanded', 'true');
    const scrollTop = panel.scrollTop;
    const title = resolveMenuLabel(item.label);
    flyout.setAttribute('aria-label', title);
    flyout.dataset.side = side;
    const back = side === 'inline' ? backButton(title, () => {
      closeFlyout();
      focusButton(btn);
    }) : null;
    if (back) {
      panel.style.width = `${panel.getBoundingClientRect().width}px`;
      panel.dataset.nested = 'true';
      flyout.appendChild(back);
    }
    const loading = createItemButton(
      {
        id: `${item.id}-loading`,
        label: resolveMenuLabel(loadingLabel),
        enabled: () => false,
        action: () => undefined,
      },
      () => undefined,
    );
    flyout.appendChild(loading);
    openFlyout = { itemId: item.id, el: flyout, trigger: btn, panel, side, scrollTop };
    panel.appendChild(flyout);
    if (back) panel.scrollTop = 0;
    placeFlyout();

    void Promise.resolve(item.submenu()).then((items) => {
      // 加载期间浮层已被关闭/切换 → 丢弃。
      if (openFlyout === null || openFlyout.el !== flyout) return;
      flyout.replaceChildren(
        ...(back ? [back] : []),
        ...items.map((sub) => {
          if (sub.separator === true) {
            const sep = doc.createElement('hr');
            sep.className = 'lightink-menu-separator';
            sep.setAttribute('role', 'separator');
            return sep;
          }
          const subButton = createItemButton(sub, () => closeAll());
          subButton.addEventListener('keydown', (event) => {
            handleFlyoutKeyDown(event, subButton, flyout, btn);
          });
          return subButton;
        }),
      );
      placeFlyout();
      if (focusFirst || back) {
        if (directMenuButtons(flyout).length) focusMenuEdge(flyout, 'first');
        else back?.focus();
      }
    });
  }

  function adjacentMenu(menuId: string, delta: number): Menu | undefined {
    const current = menus.findIndex((menu) => menu.id === menuId);
    if (current < 0 || menus.length === 0) return undefined;
    return menus[(current + delta + menus.length) % menus.length];
  }

  function handleTriggerKeyDown(
    event: KeyboardEvent,
    menu: Menu,
    trigger: HTMLButtonElement,
  ): void {
    if (isImeComposing(event)) return;
    if (menu.id === 'overflow' && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      return;
    }
    const move = (delta: number): void => {
      const next = adjacentMenu(menu.id, delta);
      if (next === undefined) return;
      if (openMenuId !== null) openMenu(next.id);
      const nextTrigger = triggers.get(next.id);
      if (nextTrigger !== undefined) focusButton(nextTrigger);
    };
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      move(1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      move(-1);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const targetMenu = event.key === 'Home' ? menus[0] : menus[menus.length - 1];
      const target = targetMenu === undefined ? undefined : triggers.get(targetMenu.id);
      if (targetMenu !== undefined && openMenuId !== null) openMenu(targetMenu.id);
      if (target !== undefined) focusButton(target);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      openMenu(menu.id, event.key === 'ArrowDown' ? 'first' : 'last');
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (openMenuId === menu.id) {
        closeAll();
      } else {
        openMenu(menu.id, 'first');
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeAll();
      focusButton(trigger);
    }
  }

  function handlePanelKeyDown(
    event: KeyboardEvent,
    menu: Menu,
    item: MenuItem,
    button: HTMLButtonElement,
    panel: HTMLDivElement,
  ): void {
    if (isImeComposing(event)) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      closeFlyout();
      moveMenuFocus(panel, button, event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      closeFlyout();
      focusMenuEdge(panel, event.key === 'Home' ? 'first' : 'last');
    } else if (event.key === 'ArrowRight' && menu.id === 'overflow') {
      event.preventDefault();
      button.click();
    } else if (event.key === 'ArrowLeft' && returnFocusTriggerId === 'overflow') {
      event.preventDefault();
      showCategories(menu.id);
    } else if (event.key === 'ArrowRight' && item.submenu !== undefined) {
      event.preventDefault();
      openSubmenu(item, button, panel, true);
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      const next = adjacentMenu(menu.id, event.key === 'ArrowRight' ? 1 : -1);
      if (next !== undefined) openMenu(next.id, 'first');
    } else if (event.key === 'Escape') {
      event.preventDefault();
      const trigger = triggers.get(returnFocusTriggerId ?? menu.id);
      closeAll();
      if (trigger !== undefined) focusButton(trigger);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (item.submenu !== undefined) {
        openSubmenu(item, button, panel, true);
      } else {
        button.click();
      }
    } else if (event.key === 'Tab') {
      closeAll();
    }
  }

  function handleFlyoutKeyDown(
    event: KeyboardEvent,
    button: HTMLButtonElement,
    flyout: HTMLDivElement,
    parentButton: HTMLButtonElement,
  ): void {
    if (isImeComposing(event)) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      moveMenuFocus(flyout, button, event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      focusMenuEdge(flyout, event.key === 'Home' ? 'first' : 'last');
    } else if (event.key === 'Escape' || event.key === 'ArrowLeft') {
      event.preventDefault();
      closeFlyout();
      focusButton(parentButton);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      button.click();
    } else if (event.key === 'Tab') {
      closeAll();
    }
  }

  function renderMenus(nextMenus: Menu[]): void {
    for (const button of triggers.values()) observer?.unobserve(button);
    closeAll();
    panels.clear();
    itemButtons.clear();
    triggers.clear();
    element.replaceChildren();
    menus = [...nextMenus];

    const overflowMenu: Menu = {
      id: 'overflow',
      label: '⋯',
      items: menus.map((menu) => ({
        id: `overflow-${menu.id}`,
        label: menu.label,
        action: () => {
          returnFocusTriggerId = 'overflow';
          openMenu(menu.id, 'first');
        },
      })),
    };

    for (const menu of [...menus, overflowMenu]) {
      const isOverflow = menu.id === overflowMenu.id;
      const trigger = doc.createElement('button');
      trigger.type = 'button';
      trigger.className = 'lightink-menu-trigger';
      trigger.dataset.menuId = menu.id;
      trigger.id = `${idPrefix}-trigger-${menu.id}`;
      trigger.setAttribute('role', 'menuitem');
      trigger.setAttribute('aria-haspopup', 'menu');
      trigger.setAttribute('aria-expanded', 'false');
      const fit = element.dataset.fit;
      trigger.tabIndex = (isOverflow ? fit !== 'full' : fit !== 'compact' && !element.children.length)
        ? 0 : -1;
      trigger.textContent = resolveMenuLabel(menu.label);
      if (isOverflow) {
        const label = resolveMenuLabel(overflowLabel);
        trigger.setAttribute('aria-label', label);
        trigger.setAttribute('title', label);
        if (typeof doc.createElementNS === 'function') trigger.replaceChildren(createIcon(doc, 'menu'));
      }
      trigger.addEventListener('click', (event) => {
        event.stopPropagation();
        if (openMenuId === menu.id) {
          closeAll();
        } else {
          refreshMenu(menu.id);
          openMenu(menu.id);
        }
      });
      // VS Code 式菜单栏跟踪：已有菜单展开时，悬停其他触发器直接切换过去
      //（无菜单展开时不响应悬停，避免指针滑过误开）。
      trigger.addEventListener('mouseenter', () => {
        if (openMenuId !== null && openMenuId !== menu.id) {
          refreshMenu(menu.id);
          openMenu(menu.id);
        }
      });
      trigger.addEventListener('keydown', (event) => {
        handleTriggerKeyDown(event, menu, trigger);
      });

      const panel = doc.createElement('div');
      panel.className = 'lightink-menu-panel';
      panel.dataset.menuId = menu.id;
      panel.id = `${idPrefix}-panel-${menu.id}`;
      panel.setAttribute('role', 'menu');
      panel.setAttribute('aria-labelledby', trigger.id);
      trigger.setAttribute('aria-controls', panel.id);
      panel.hidden = true;
      panel.addEventListener('scroll', () => {
        if (openFlyout?.panel === panel) placeFlyout();
      });
      for (const item of menu.items) {
        if (item.separator === true) {
          const sep = doc.createElement('hr');
          sep.className = 'lightink-menu-separator';
          sep.setAttribute('role', 'separator');
          panel.appendChild(sep);
          continue;
        }
        const btn = createItemButton(item, isOverflow ? () => undefined : () => closeAll());
        btn.addEventListener('keydown', (event) => {
          handlePanelKeyDown(event, menu, item, btn, panel);
        });
        if (item.submenu !== undefined) {
          btn.addEventListener('mouseenter', () => {
            refreshItemEnabled(item);
            if (!btn.disabled) openSubmenu(item, btn, panel, false, true);
          });
          btn.addEventListener('click', (event) => {
            event.stopPropagation();
            refreshItemEnabled(item);
            if (!btn.disabled) openSubmenu(item, btn, panel);
          });
        } else {
          btn.addEventListener('mouseenter', () => closeFlyout());
        }
        panel.appendChild(btn);
        itemButtons.set(item.id, btn);
        refreshItemEnabled(item);
      }
      if (!isOverflow && typeof panel.prepend === 'function') {
        const back = backButton(resolveMenuLabel(menu.label), () => showCategories(menu.id));
        back.hidden = true;
        panel.prepend(back);
      }
      panels.set(menu.id, panel);
      triggers.set(menu.id, trigger);
      if (!isOverflow) observer?.observe(trigger);

      const wrap = doc.createElement('div');
      wrap.className = 'lightink-menu';
      if (isOverflow) wrap.classList.add('lightink-menu--overflow');
      wrap.setAttribute('role', 'none');
      wrap.append(trigger, panel);
      element.appendChild(wrap);
    }
  }

  renderMenus(menus);

  // 外部 pointerdown 与 Esc 关闭菜单。
  const onPointerDown = (event: Event): void => {
    const target = event.target as Node | null;
    if (target !== null && element.contains(target)) {
      return;
    }
    closeAll();
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && !isImeComposing(event) && !event.defaultPrevented && openMenuId !== null) {
      event.preventDefault();
      const trigger = triggers.get(returnFocusTriggerId ?? openMenuId);
      closeAll();
      if (trigger !== undefined) focusButton(trigger);
    }
  };
  const onResize = (): void => {
    if (!openMenuId || !viewport) return;
    const panel = panels.get(openMenuId);
    if (!panel) return;
    const button = openFlyout?.trigger;
    if (button) {
      closeFlyout();
      focusButton(button);
    }
    fitMenuPanel(panel, viewport);
  };
  viewport?.addEventListener('resize', onResize);
  doc.addEventListener('pointerdown', onPointerDown);
  doc.addEventListener('keydown', onKeyDown);

  return {
    element,
    openMenu,
    closeAll,
    watchSpace(drag) {
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(() => fitMenus(drag));
        observer.observe(element);
        observer.observe(drag);
        for (const button of triggers.values()) observer.observe(button);
      }
      return () => {
        observer?.disconnect();
        viewport?.removeEventListener('resize', onResize);
        doc.removeEventListener?.('pointerdown', onPointerDown);
        doc.removeEventListener?.('keydown', onKeyDown);
      };
    },
    rebuild(
      nextMenus: Menu[],
      options?: {
        loadingLabel?: string | (() => string);
        overflowLabel?: string | (() => string);
      },
    ): void {
      if (options?.loadingLabel !== undefined) {
        loadingLabel = options.loadingLabel;
      }
      if (options?.overflowLabel !== undefined) {
        overflowLabel = options.overflowLabel;
      }
      renderMenus(nextMenus);
    },
  };
}
