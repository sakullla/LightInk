/**
 * `shortcuts` — 极简 UI 的键盘快捷键注册表（T6, R11）。
 *
 * 核心操作单快捷键直达：
 *   Ctrl+N 新建 / Ctrl+O 打开 / Ctrl+W 关闭标签 / Ctrl+S 保存 /
 *   Ctrl+Shift+S 另存为 / Ctrl+J 切换主题。
 *
 * 键位说明：
 *   - Ctrl+T 在多数浏览器/WebView 中是保留键（新建标签页），避开；
 *   - Alt+T 切换标签栏 chrome（与 Alt+M 菜单对称）；
 *   - Alt+P 固定/取消固定导航栏（菜单+标签常驻）；
 *   - F11 切换原生全屏；
 *   - Ctrl+Tab / Ctrl+Shift+Tab 在标签栏折叠时仍可切换活动文档；
 *   - Ctrl+J 在无浏览器外壳的 Tauri WebView2 中无默认行为，用作主题切换；
 *   - 监听挂在 document 的捕获阶段，优先于编辑器/页面默认行为（如 WebView
 *     的 Ctrl+S 保存网页弹窗），命中后 preventDefault。
 *   - Milkdown 默认 keymap 不含上述组合（Mod-B/Mod-I 等不冲突），因此
 *     全部快捷键在编辑器内同样生效（保存尤其必须在任意焦点下可用）。
 *   - 无修饰键的组合（未来扩展）在可编辑目标（input/textarea/
 *     contentEditable）中被忽略，避免抢占文本输入。
 *
 * 可测试性：`handleKeyDown` 接受结构化事件对象，node 环境下直接以
 * fake 事件驱动，无需真实 DOM。
 */

export type ShortcutAction =
  | 'new'
  | 'open'
  | 'close-tab'
  | 'save'
  | 'save-as'
  | 'toggle-theme'
  | 'insert-link'
  | 'insert-image'
  | 'toggle-outline'
  | 'toggle-source-mode'
  | 'toggle-menu-chrome'
  | 'toggle-tabs-chrome'
  | 'toggle-chrome-pin'
  | 'toggle-fullscreen'
  | 'next-tab'
  | 'prev-tab'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-reset'
  | 'toggle-reading-layout'
  | 'quick-switcher'
  | 'command-palette';

export const DEFAULT_SHORTCUTS: Readonly<Record<ShortcutAction, string>> = {
  new: 'Ctrl+N',
  open: 'Ctrl+O',
  // T6/R9：关闭活动标签（复用 closeTab 未保存确认；WebView2 可能吞键，见 main 接线注释）。
  'close-tab': 'Ctrl+W',
  save: 'Ctrl+S',
  'save-as': 'Ctrl+Shift+S',
  'toggle-theme': 'Ctrl+J',
  // R5：补齐插入链接/图片、大纲显隐、源码模式切换（源码模式由 T7/R10 接通）。
  'insert-link': 'Ctrl+K',
  'insert-image': 'Ctrl+Alt+I',
  'toggle-outline': 'Ctrl+Shift+L',
  'toggle-source-mode': 'Ctrl+/',
  // Immersive shell: Alt alone is awkward; Alt+M toggles menu chrome.
  'toggle-menu-chrome': 'Alt+M',
  // Immersive tabs chrome + cycling without a permanently visible tab bar (R3).
  'toggle-tabs-chrome': 'Alt+T',
  'toggle-chrome-pin': 'Alt+P',
  'toggle-fullscreen': 'F11',
  'next-tab': 'Ctrl+Tab',
  'prev-tab': 'Ctrl+Shift+Tab',
  // Reading font size (multiplies tier baseline; persists across sessions).
  'zoom-in': 'Ctrl+=',
  'zoom-out': 'Ctrl+-',
  'zoom-reset': 'Ctrl+0',
  'toggle-reading-layout': 'Ctrl+M',
  'quick-switcher': 'Ctrl+P',
  'command-palette': 'Ctrl+Shift+P',
};

/** 结构化键盘事件（兼容 DOM KeyboardEvent 的结构子集）。 */
export interface KeyboardEventLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
  keyCode?: number;
  target?: unknown;
  preventDefault(): void;
}

/** Whether a keyboard event is part of an active IME composition session. */
export function isImeComposing(event: { isComposing?: boolean; keyCode?: number }): boolean {
  return event.isComposing === true || event.keyCode === 229;
}

type ModalQueryRoot = {
  querySelectorAll?: (selector: string) => ArrayLike<unknown>;
  querySelector?: (selector: string) => unknown;
};

/**
 * Whether any application modal overlay (`.lightink-modal-overlay`) is currently
 * mounted and visible in the document.
 */
export function hasActiveModalOverlay(
  root: ModalQueryRoot | null = typeof document !== 'undefined' ? document : null,
): boolean {
  if (root === null) return false;
  if (typeof root.querySelectorAll === 'function') {
    const overlays = root.querySelectorAll('.lightink-modal-overlay');
    for (let i = 0; i < overlays.length; i += 1) {
      const overlay = overlays[i] as { hidden?: boolean } | null;
      if (overlay !== null && overlay !== undefined && overlay.hidden !== true) {
        return true;
      }
    }
    return false;
  }
  if (typeof root.querySelector === 'function') {
    const overlay = root.querySelector('.lightink-modal-overlay') as { hidden?: boolean } | null;
    return overlay !== null && overlay !== undefined && overlay.hidden !== true;
  }
  return false;
}

interface ParsedCombo {
  key: string;
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
}

/** 解析 "Ctrl+Shift+S" 风格的组合键描述。 */
export function parseCombo(combo: string): ParsedCombo {
  const parts = combo.split('+').map((p) => p.trim().toLowerCase());
  const parsed: ParsedCombo = { key: '', ctrl: false, shift: false, alt: false };
  for (const part of parts) {
    if (part === 'ctrl' || part === 'cmd' || part === 'meta') {
      parsed.ctrl = true;
    } else if (part === 'shift') {
      parsed.shift = true;
    } else if (part === 'alt') {
      parsed.alt = true;
    } else {
      parsed.key = part;
    }
  }
  return parsed;
}

/**
 * Key equality with zoom-friendly aliases:
 *   Ctrl+= also matches Ctrl++ (Shift+=)
 *   Ctrl+- also matches Ctrl+_ (Shift+-)
 */
function keysMatch(eventKey: string, comboKey: string): boolean {
  const ek = eventKey.toLowerCase();
  const ck = comboKey.toLowerCase();
  if (ek === ck) return true;
  if (ck === '=' && (ek === '=' || ek === '+')) return true;
  if (ck === '-' && (ek === '-' || ek === '_')) return true;
  return false;
}

/** 事件是否命中组合键（Ctrl 与 macOS Cmd/meta 等价对待）。 */
export function matchEvent(event: KeyboardEventLike, combo: string): boolean {
  const c = parseCombo(combo);
  const ctrl = event.ctrlKey || event.metaKey;
  if (ctrl !== c.ctrl || event.altKey !== c.alt) {
    return false;
  }
  if (!keysMatch(event.key, c.key)) {
    return false;
  }
  // Shift must match, except zoom aliases where Shift is only used to type + / _.
  const zoomAlias =
    (c.key === '=' && (event.key === '+' || event.key === '=')) ||
    (c.key === '-' && (event.key === '_' || event.key === '-'));
  if (zoomAlias) {
    return true;
  }
  return event.shiftKey === c.shift;
}

/** 目标是否为可编辑元素（结构化判定，兼容 fake）。 */
export function isEditableTarget(target: unknown): boolean {
  if (target === null || typeof target !== 'object') {
    return false;
  }
  const el = target as { tagName?: unknown; isContentEditable?: unknown };
  if (el.isContentEditable === true) {
    return true;
  }
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/** 目标是否为表单控件（input/textarea/select），不含 contenteditable 正文。 */
export function isFormControlTarget(target: unknown): boolean {
  if (target === null || typeof target !== 'object') {
    return false;
  }
  const tag = typeof (target as { tagName?: unknown }).tagName === 'string'
    ? (target as { tagName: string }).tagName.toUpperCase()
    : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/** Global commands yield while focus is inside an application modal. */
export function isModalTarget(target: unknown): boolean {
  let current = target as {
    getAttribute?: (name: string) => string | null;
    classList?: { contains?: (name: string) => boolean };
    parentElement?: unknown;
    parentNode?: unknown;
  } | null;
  const visited = new Set<unknown>();
  while (current !== null && typeof current === 'object' && !visited.has(current)) {
    visited.add(current);
    if (current.getAttribute?.('aria-modal') === 'true') return true;
    if (
      current.classList?.contains?.('lightink-modal-overlay') === true ||
      current.classList?.contains?.('lightink-reader-chrome-panel') === true ||
      current.classList?.contains?.('lightink-reader-chrome-popover') === true ||
      current.classList?.contains?.('lightink-reader-sidebar') === true ||
      current.classList?.contains?.('lightink-reader-lookup-panel') === true ||
      current.classList?.contains?.('lightink-reader-assistant-panel') === true
    ) {
      return true;
    }
    current = (current.parentElement ?? current.parentNode ?? null) as typeof current;
  }
  return false;
}

/** Arrow keys and Space belong to the focused control before document paging. */
export function pagingShouldIgnoreTarget(target: unknown): boolean {
  if (isModalTarget(target) || isEditableTarget(target)) return true;
  const el = target as {
    tagName?: string;
    closest?: (selector: string) => unknown;
  } | null;
  return el?.tagName?.toUpperCase() === 'BUTTON' || Boolean(el?.closest?.(
    'button, a[href], summary, [role="button"], [role="menu"], [role="menubar"], ' +
    '[role="listbox"], [role="tablist"], [role="separator"], [role="radiogroup"], [role="slider"]',
  ));
}

/**
 * 滚轮翻页应忽略的事件目标：打开模态或表单控件（input/textarea/select）时不劫持。
 * 注意：不排除 contenteditable 正文——分页模式下悬停正文滚轮仍需翻页（R1 窗口级翻页，
 * 悬停大纲侧栏/顶部 chrome/空白区/正文均按当前模式翻页）。
 */
export function wheelPagingShouldIgnoreTarget(target: unknown): boolean {
  return isModalTarget(target) || isFormControlTarget(target);
}

/** Pinned reader overlays that own their own scroll, including body-portaled panels. */
export const READER_WHEEL_IGNORE_SELECTOR = [
  '.lightink-reader-assistant-panel',
  '.lightink-reader-chrome-panel',
  '.lightink-reader-chrome-popover',
  '.lightink-reader-sidebar',
  '.lightink-reader-lookup-panel',
  '#lightink-companion-pane',
  '.lightink-companion-pane',
  '#lightink-companion-resizer',
  '.lightink-companion-resizer',
].join(', ');

/**
 * Target/path based ignore: overlay descendants, form controls, composedPath
 * (shadow / retargeting). Does not hit-test coordinates.
 */
export function wheelPagingShouldIgnoreEvent(event: {
  target?: unknown;
  composedPath?: () => EventTarget[];
}): boolean {
  if (wheelPagingShouldIgnoreTarget(event.target)) {
    return true;
  }
  if (typeof event.composedPath !== 'function') {
    return false;
  }
  try {
    for (const node of event.composedPath()) {
      if (wheelPagingShouldIgnoreTarget(node)) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

type OverlayQueryRoot = {
  querySelectorAll: (selector: string) => ArrayLike<Element>;
};

/**
 * WebView2 can deliver a wheel to the iframe under a `position:fixed` overlay.
 * Hit-test host coordinates against visible pinned overlays so the book does
 * not page/scroll while the conversation (or another overlay) is scrolling.
 */
export function wheelHitsPinnedReaderOverlay(
  clientX: number,
  clientY: number,
  root: OverlayQueryRoot | null = typeof document !== 'undefined' ? document : null,
): boolean {
  if (root === null || !Number.isFinite(clientX) || !Number.isFinite(clientY)) {
    return false;
  }
  const overlays = root.querySelectorAll(READER_WHEEL_IGNORE_SELECTOR);
  for (let i = 0; i < overlays.length; i += 1) {
    const overlay = overlays[i];
    if (!(overlay instanceof HTMLElement) || overlay.hidden) {
      continue;
    }
    if (typeof overlay.getBoundingClientRect !== 'function') {
      continue;
    }
    const box = overlay.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) {
      continue;
    }
    if (
      clientX >= box.left &&
      clientX <= box.right &&
      clientY >= box.top &&
      clientY <= box.bottom
    ) {
      return true;
    }
  }
  return false;
}

/** Function keys and other non-text global chords that must work inside the editor. */
export function isGlobalFunctionKey(key: string): boolean {
  return /^f([1-9]|1[0-2])$/.test(key.toLowerCase());
}

export type ShortcutHandlers = Partial<Record<ShortcutAction, () => void>>;

interface ListenerTarget {
  addEventListener(type: string, listener: (e: unknown) => void, capture?: boolean): void;
  removeEventListener(type: string, listener: (e: unknown) => void, capture?: boolean): void;
}

export class ShortcutRegistry {
  private readonly handlers: ShortcutHandlers;
  private readonly combos: Readonly<Record<ShortcutAction, string>>;
  private readonly listener: (e: unknown) => void;

  constructor(
    handlers: ShortcutHandlers,
    combos: Readonly<Record<ShortcutAction, string>> = DEFAULT_SHORTCUTS,
  ) {
    this.handlers = handlers;
    this.combos = combos;
    this.listener = (e) => {
      this.handleKeyDown(e as KeyboardEventLike);
    };
  }

  /** 返回动作当前绑定的组合键描述（用于按钮 tooltip 等）。 */
  comboOf(action: ShortcutAction): string {
    return this.combos[action];
  }

  /**
   * 列出已注册处理器对应的动作与组合键（供快捷键速查表 R5 使用）。
   * 顺序取 `combos` 的声明序（DEFAULT_SHORTCUTS 与桌面基线一致），与
   * handlers 对象的键序解耦——注册端用条件展开增删条目时速查表顺序不变。
   */
  entries(): ReadonlyArray<{ action: ShortcutAction; combo: string }> {
    return (Object.keys(this.combos) as ShortcutAction[])
      .filter((action) => this.handlers[action] !== undefined)
      .map((action) => ({ action, combo: this.combos[action] }));
  }

  /**
   * 处理一次 keydown：命中已注册组合则 preventDefault 并派发处理器。
   * 返回 true 表示已处理。无修饰键的“可打印键”在可编辑目标内被忽略；
   * 功能键（F1–F12 等）即使焦点在编辑器内仍生效（如 F11 全屏）。
   */
  handleKeyDown(event: KeyboardEventLike): boolean {
    if (isImeComposing(event)) return false;
    if (isModalTarget(event.target) || hasActiveModalOverlay()) return false;
    for (const action of Object.keys(this.handlers) as ShortcutAction[]) {
      const handler = this.handlers[action];
      if (handler === undefined) {
        continue;
      }
      const combo = this.combos[action];
      if (!matchEvent(event, combo)) {
        continue;
      }
      const parsed = parseCombo(combo);
      if (
        !parsed.ctrl &&
        !parsed.alt &&
        isEditableTarget(event.target) &&
        !isGlobalFunctionKey(parsed.key)
      ) {
        continue;
      }
      event.preventDefault();
      handler();
      return true;
    }
    return false;
  }

  /** 捕获阶段监听，优先于 WebView/编辑器默认行为。 */
  attach(target: ListenerTarget): void {
    target.addEventListener('keydown', this.listener, true);
  }

  detach(target: ListenerTarget): void {
    target.removeEventListener('keydown', this.listener, true);
  }
}
