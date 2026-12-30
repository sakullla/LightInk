/**
 * app-shell buildMenus 生产结构回归测试（R2）+ immersive chrome DOM（R2/R3）：
 * 基于生产 buildMenus 产出（而非手写 spec）断言分隔项与菜单结构，
 * 防止「分隔符漏设 separator:true 而渲染为空白可点击按钮」的回归；
 * 并覆盖菜单/标签 chrome 默认折叠与 class 同步（node + minimal fake document）。
 */

import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { InsertElementId } from '../../editor/insert-commands.js';
import { OPEN_FILTERS } from '../../file/file-dialog.js';
import { translate, type MessageKey } from '../../i18n/messages.js';
import {
  defaultReaderTypography,
  READER_TYPOGRAPHY_STORAGE_KEY,
  type ReaderTypography,
} from '../../reader/reader-typography.js';
import type { BuiltinThemeId } from '../../theme/theme-service.js';
import { OPEN_ABOUT_EVENT } from '../about-dialog.js';
import { FONT_SCALE_STORAGE_KEY } from '../font-scale.js';
import { OPEN_HELP_GUIDE_EVENT } from '../help-guide.js';
import { resolveStartupPreflight } from '../../preflight.js';
import {
  abbreviatePath,
  buildMenus,
  buildRecentsMenuItems,
  createAppShell,
  pathBaseName,
  pathDirName,
  type AppShellActions,
} from '../app-shell.js';

function stubActions(currentThemeId = 'warm-light'): AppShellActions {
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
    getCurrentThemeId: () => currentThemeId,
    onReloadCustomTheme: noop,
    onSelectCustomTheme: noop,
    onResetCustomTheme: noop,
    canReloadCustomTheme: () => false,
    canResetCustomTheme: () => false,
    onToggleOutline: noop,
    onToggleSourceMode: noop,
    getReadingLayout: () => 'scroll' as const,
    onToggleReadingLayout: noop,
    onToggleFullscreen: noop,
    isChromePinned: () => false,
    onToggleChromePinned: noop,
    onZoomIn: noop,
    onZoomOut: noop,
    onZoomReset: noop,
    getFontScaleLabel: () => '100%',
    t: (key: string) => key,
    formatShortcut: (combo: string) => combo,
    getLocale: () => 'zh-CN' as const,
    setLocale: () => undefined,
  };
}

/** Minimal DOM for createAppShell in node (no happy-dom/jsdom in project). */
class FakeEl {
  id = '';
  className = '';
  tabIndex = 0;
  type = '';
  hidden = false;
  inert = false;
  disabled = false;
  private ownText = '';
  children: FakeEl[] = [];
  parent: FakeEl | null = null;
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  private readonly attrs = new Map<string, string>();
  private readonly listeners = new Map<string, Array<(e: unknown) => void>>();
  readonly classList = {
    contains: (c: string): boolean => this.className.split(/\s+/).filter(Boolean).includes(c),
    add: (c: string): void => {
      if (!this.classList.contains(c)) {
        this.className = this.className === '' ? c : `${this.className} ${c}`;
      }
    },
    toggle: (c: string, force?: boolean): boolean => {
      const has = this.classList.contains(c);
      const next = force === undefined ? !has : force;
      if (next && !has) this.classList.add(c);
      if (!next && has) {
        this.className = this.className
          .split(/\s+/)
          .filter((x) => x && x !== c)
          .join(' ');
      }
      return next;
    },
  };

  constructor(readonly tagName: string) {}

  get textContent(): string {
    return this.ownText + this.children.map((c) => c.textContent).join('');
  }

  set textContent(value: string) {
    this.ownText = value;
    this.children = [];
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  appendChild(child: FakeEl): FakeEl {
    child.parent = this;
    this.children.push(child);
    return child;
  }

  append(...kids: FakeEl[]): void {
    for (const kid of kids) {
      this.appendChild(kid);
    }
  }

  replaceChildren(...kids: FakeEl[]): void {
    for (const kid of this.children) {
      kid.parent = null;
    }
    this.children = [];
    for (const kid of kids) {
      this.appendChild(kid);
    }
  }

  /** jsdom/Element.remove 对齐（外壳测试用：主题浮层关闭等路径）。 */
  remove(): void {
    const parent = this.parent;
    if (parent === null) return;
    const index = parent.children.indexOf(this);
    if (index >= 0) parent.children.splice(index, 1);
    this.parent = null;
  }

  contains(node: unknown): boolean {
    if (node === this) return true;
    return this.children.some((child) => child.contains(node));
  }

  getBoundingClientRect(): { right: number; width: number; left: number; top: number } {
    return { right: 0, width: 0, left: 0, top: 0 };
  }

  addEventListener(type: string, fn: (e: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  removeEventListener(): void {
    /* no-op for shell tests */
  }

  focus(): void {
    /* no-op */
  }

  click(): void {
    for (const fn of this.listeners.get('click') ?? []) {
      fn({ type: 'click', preventDefault() {}, stopPropagation() {} });
    }
  }

  /** 派发任意类型事件（click 之外的 auxclick/mousedown/wheel 等）。 */
  fire(type: string, props: Record<string, unknown> = {}): { defaultPrevented: boolean } {
    const event = {
      type,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {},
      ...props,
    };
    for (const fn of this.listeners.get(type) ?? []) {
      fn(event);
    }
    return event;
  }

  querySelector(selector: string): FakeEl | null {
    if (selector.startsWith('#')) {
      const id = selector.slice(1);
      return this.find((el) => el.id === id);
    }
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector: string): FakeEl[] {
    const hits: FakeEl[] = [];
    const className = selector.startsWith('.')
      ? selector.slice(1).replace(/\[.*$/, '')
      : '';
    this.walk((el) => {
      if (className !== '' && el.classList.contains(className)) {
        hits.push(el);
      }
    });
    return hits;
  }

  private walk(visit: (el: FakeEl) => void): void {
    visit(this);
    for (const child of this.children) {
      child.walk(visit);
    }
  }

  private find(pred: (el: FakeEl) => boolean): FakeEl | null {
    if (pred(this)) return this;
    for (const child of this.children) {
      const hit = child.find(pred);
      if (hit) return hit;
    }
    return null;
  }
}

class FakeDoc {
  body = new FakeEl('body');
  documentElement = new FakeEl('html');
  private readonly listeners = new Map<string, Array<(e: unknown) => void>>();

  createElement(tag: string): FakeEl {
    return new FakeEl(tag);
  }

  createElementNS(_namespace: string, tag: string): FakeEl {
    return new FakeEl(tag);
  }

  addEventListener(type: string, fn: (e: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, fn: (e: unknown) => void): void {
    const list = this.listeners.get(type);
    if (list === undefined) return;
    this.listeners.set(
      type,
      list.filter((x) => x !== fn),
    );
  }

  dispatchEvent(event: { type: string; [extra: string]: unknown }): boolean {
    for (const fn of this.listeners.get(event.type) ?? []) {
      fn(event);
    }
    return true;
  }

  querySelector(selector: string): FakeEl | null {
    return this.body.querySelector(selector);
  }

  querySelectorAll(selector: string): FakeEl[] {
    return this.body.querySelectorAll(selector);
  }
}

const originalDocument = (globalThis as { document?: unknown }).document;

function installFakeDocument(): FakeDoc {
  const doc = new FakeDoc();
  (globalThis as { document: unknown }).document = doc;
  return doc;
}

function restoreDocument(): void {
  if (originalDocument === undefined) {
    delete (globalThis as { document?: unknown }).document;
  } else {
    (globalThis as { document: unknown }).document = originalDocument;
  }
}

/** R5：常驻浮层 = 已挂载且未 hidden/inert。阅读表面不得如此；未挂载也算没有。 */
function hasPersistentMobileBack(root: FakeEl): boolean {
  const btn = root.querySelector('#lightink-mobile-back-to-shelf');
  if (btn === null) {
    return false;
  }
  return btn.hidden !== true && btn.inert !== true;
}

describe('createAppShell immersive chrome', () => {
  afterEach(() => {
    restoreDocument();
  });

  it('defaults menu and tabs chrome pinned open (fixed navigation)', () => {
    installFakeDocument();
    const root = document.createElement('div') as unknown as HTMLElement;
    // Disable storage so first-run defaults apply (not a prior unpinned session).
    const shell = createAppShell(root, stubActions(), {
      shortcutBindings: () => [],
      storage: null,
    });
    const fakeRoot = root as unknown as FakeEl;

    expect(shell.isChromePinned()).toBe(true);
    expect(shell.chrome.isRevealed('menu')).toBe(true);
    expect(shell.chrome.isRevealed('tabs')).toBe(true);
    expect(fakeRoot.querySelector('#lightink-chrome-host')?.classList.contains('is-menu-revealed')).toBe(
      true,
    );
    expect(fakeRoot.querySelector('#lightink-tabs-host')?.classList.contains('is-tabs-revealed')).toBe(
      true,
    );
    expect(fakeRoot.querySelector('#lightink-menu-trigger')).not.toBeNull();
    expect(fakeRoot.querySelector('#lightink-tabs-trigger')).not.toBeNull();
    expect(fakeRoot.querySelector('#lightink-window-titlebar')).not.toBeNull();
  });

  it('toggleTabsChrome and setTabsHold sync is-tabs-revealed when unpinned', () => {
    installFakeDocument();
    const root = document.createElement('div') as unknown as HTMLElement;
    const shell = createAppShell(root, stubActions(), {
      shortcutBindings: () => [],
      storage: null,
      initialPinPrefs: { menu: false, tabs: false },
    });
    const tabsHost = (root as unknown as FakeEl).querySelector('#lightink-tabs-host');

    shell.toggleTabsChrome();
    expect(shell.chrome.isRevealed('tabs')).toBe(true);
    expect(tabsHost?.classList.contains('is-tabs-revealed')).toBe(true);

    shell.setTabsHold(true);
    expect(shell.chrome.isRevealed('tabs')).toBe(true);
    shell.toggleTabsChrome();
    // hold blocks dismiss via toggle → dismiss path
    expect(shell.chrome.isRevealed('tabs')).toBe(true);

    shell.setTabsHold(false);
    shell.toggleTabsChrome();
    expect(shell.chrome.isRevealed('tabs')).toBe(false);
    expect(tabsHost?.classList.contains('is-tabs-revealed')).toBe(false);
  });

  it('toggleMenuChrome syncs is-menu-revealed when unpinned', () => {
    installFakeDocument();
    const root = document.createElement('div') as unknown as HTMLElement;
    const shell = createAppShell(root, stubActions(), {
      shortcutBindings: () => [],
      storage: null,
      initialPinPrefs: { menu: false, tabs: false },
    });
    const chromeHost = (root as unknown as FakeEl).querySelector('#lightink-chrome-host');

    shell.toggleMenuChrome();
    expect(shell.chrome.isRevealed('menu')).toBe(true);
    expect(chromeHost?.classList.contains('is-menu-revealed')).toBe(true);
    shell.toggleMenuChrome();
    expect(shell.chrome.isRevealed('menu')).toBe(false);
    expect(chromeHost?.classList.contains('is-menu-revealed')).toBe(false);
  });

  it('☰ 恢复锚点：常驻、无 menu role，单击恢复钉住并直达文件菜单（§3.1/§4.1）', () => {
    installFakeDocument();
    const root = document.createElement('div') as unknown as HTMLElement;
    const shell = createAppShell(root, stubActions(), {
      shortcutBindings: () => [],
      storage: null,
      initialPinPrefs: { menu: false, tabs: false },
    });
    const fakeRoot = root as unknown as FakeEl;
    const anchor = fakeRoot.querySelector('#lightink-titlebar-anchor');
    expect(anchor).not.toBeNull();
    // 常显容器禁用 menu role（§5.6 role 劫持规则）。
    expect(anchor?.getAttribute('role')).toBeNull();
    // 品牌拖拽区在前，☰ 按钮在其后（起点 x≥48 由 window-titlebar.css 锁定）。
    expect(anchor?.children[0]?.className).toContain('lightink-titlebar-brand');
    expect(anchor?.children[0]?.getAttribute('aria-hidden')).toBe('true');
    const menuBtn = fakeRoot.querySelector('#lightink-titlebar-anchor-menu');
    expect(menuBtn?.getAttribute('aria-label')).toBe('chrome.appMenu');

    expect(shell.isChromePinned()).toBe(false);
    menuBtn?.click();
    expect(shell.isChromePinned()).toBe(true);
    expect(shell.chrome.isRevealed('menu')).toBe(true);
    // 直达菜单：File 下拉面板处于打开态（hidden=false）。
    const filePanel = fakeRoot
      .querySelectorAll('.lightink-menu-panel')
      .find((panel) => panel.dataset.menuId === 'file');
    expect(filePanel?.hidden).toBe(false);
  });

  it('主题快切：单击切换浅深；右键弹四主题浮层并应用（无 role=menu）', () => {
    installFakeDocument();
    const root = document.createElement('div') as unknown as HTMLElement;
    const onToggleTheme = vi.fn();
    const onApplyTheme = vi.fn();
    createAppShell(
      root,
      { ...stubActions(), onToggleTheme, onApplyTheme },
      { shortcutBindings: () => [], storage: null },
    );
    const fakeRoot = root as unknown as FakeEl;
    const themeBtn = fakeRoot.querySelector('#lightink-titlebar-anchor-theme');
    expect(themeBtn?.getAttribute('aria-label')).toBe('chrome.themeQuickSwitch');
    themeBtn?.click();
    expect(onToggleTheme).toHaveBeenCalledOnce();

    themeBtn?.fire('contextmenu');
    const flyout = fakeRoot.querySelector('.lightink-titlebar-theme-flyout');
    expect(flyout).not.toBeNull();
    // §5.6：新组件不引入第二个 role=menu。
    expect(flyout?.getAttribute('role')).toBeNull();
    const items = flyout?.children ?? [];
    expect(items).toHaveLength(4);
    items[3]!.click();
    expect(onApplyTheme).toHaveBeenCalledWith('midnight');
    expect(fakeRoot.querySelector('.lightink-titlebar-theme-flyout')).toBeNull();
  });

  it('脏标双态：未保存标签渲染圆点元素，已存标签无点、文字无 ● 前缀（§3.11）', () => {
    installFakeDocument();
    const root = document.createElement('div') as unknown as HTMLElement;
    const shell = createAppShell(root, stubActions(), {
      shortcutBindings: () => [],
      storage: null,
      initialPinPrefs: { menu: true, tabs: true },
    });
    shell.renderTabBar(
      [
        { id: 'tab-1', title: 'a.md', dirty: true },
        { id: 'tab-2', title: 'b.md', dirty: false },
      ],
      'tab-1',
      { onSwitch: () => undefined, onClose: () => undefined },
    );
    const tabBar = (root as unknown as FakeEl).querySelector('#lightink-tabbar');
    const first = tabBar?.children.find((child) => child.dataset.tabId === 'tab-1');
    const second = tabBar?.children.find((child) => child.dataset.tabId === 'tab-2');
    const firstButton = first?.children.find((child) =>
      child.classList.contains('lightink-tab-button'),
    );
    const secondButton = second?.children.find((child) =>
      child.classList.contains('lightink-tab-button'),
    );
    const dirtyDot = firstButton?.children.find((child) =>
      child.classList.contains('lightink-tab-dirty'),
    );
    expect(dirtyDot?.dataset.dirty).toBe('true');
    const firstLabel = firstButton?.children.find((child) =>
      child.classList.contains('lightink-tab-label'),
    );
    expect(firstLabel?.textContent).toBe('a.md');
    expect(
      secondButton?.children.some((child) => child.classList.contains('lightink-tab-dirty')),
    ).toBe(false);
  });

  it('setChromePinned pins menu and tabs and marks hosts', () => {
    installFakeDocument();
    const storage = {
      store: {} as Record<string, string>,
      getItem(key: string) {
        return this.store[key] ?? null;
      },
      setItem(key: string, value: string) {
        this.store[key] = value;
      },
    };
    const root = document.createElement('div') as unknown as HTMLElement;
    const shell = createAppShell(root, stubActions(), {
      shortcutBindings: () => [],
      storage,
      initialPinPrefs: { menu: false, tabs: false },
    });
    const chromeHost = (root as unknown as FakeEl).querySelector('#lightink-chrome-host');
    const tabsHost = (root as unknown as FakeEl).querySelector('#lightink-tabs-host');

    expect(shell.isChromePinned()).toBe(false);
    shell.setChromePinned(true);
    expect(shell.isChromePinned()).toBe(true);
    expect(shell.chrome.isRevealed('menu')).toBe(true);
    expect(shell.chrome.isRevealed('tabs')).toBe(true);
    expect(chromeHost?.classList.contains('is-chrome-pinned')).toBe(true);
    expect(tabsHost?.classList.contains('is-chrome-pinned')).toBe(true);
    expect(storage.store['lightink.chrome.pinned']).toContain('true');

    shell.setChromePinned(false);
    expect(shell.isChromePinned()).toBe(false);
    expect(chromeHost?.classList.contains('is-chrome-pinned')).toBe(false);
  });

  it('renderTabBar renders every open tab (not only the active one)', () => {
    installFakeDocument();
    const root = document.createElement('div') as unknown as HTMLElement;
    const shell = createAppShell(root, stubActions(), {
      shortcutBindings: () => [],
      storage: null,
      initialPinPrefs: { menu: true, tabs: true },
    });
    shell.renderTabBar(
      [
        { id: 'tab-1', title: 'a.md', dirty: false },
        { id: 'tab-2', title: 'b.md', dirty: true },
        { id: 'tab-3', title: 'c.md', dirty: false },
      ],
      'tab-2',
      { onSwitch: () => undefined, onClose: () => undefined },
    );
    const tabBar = (root as unknown as FakeEl).querySelector('#lightink-tabbar');
    const tabItems = tabBar?.children.filter((child) => child.dataset.tabId);
    expect(tabItems).toHaveLength(3);
    expect(tabItems?.map((child) => child.dataset.tabId)).toEqual(['tab-1', 'tab-2', 'tab-3']);
    expect(tabBar?.children.some((child) => child.className.includes('lightink-chrome-drag'))).toBe(
      true,
    );
    expect(tabBar?.getAttribute('role')).toBe('tablist');
    const activeButton = tabBar?.children[1]?.children[0];
    expect(activeButton?.getAttribute('role')).toBe('tab');
    expect(activeButton?.getAttribute('aria-selected')).toBe('true');
    expect((activeButton as { title?: string } | undefined)?.title).toBe('b.md');
    expect(tabBar?.children[1]?.children[1]?.tagName).toBe('button');
  });

  it('middle-click on a tab closes it; other buttons do not', () => {
    installFakeDocument();
    const root = document.createElement('div') as unknown as HTMLElement;
    const shell = createAppShell(root, stubActions(), {
      shortcutBindings: () => [],
      storage: null,
      initialPinPrefs: { menu: true, tabs: true },
    });
    const onClose = vi.fn();
    shell.renderTabBar(
      [
        { id: 'tab-1', title: 'a.md', dirty: false },
        { id: 'tab-2', title: 'b.md', dirty: false },
      ],
      'tab-1',
      { onSwitch: () => undefined, onClose },
    );
    const tabBar = (root as unknown as FakeEl).querySelector('#lightink-tabbar');
    const second = tabBar?.children[1];
    expect(second).not.toBeNull();
    // mousedown 吞掉中键 autoscroll 起始；auxclick 执行关闭。
    const down = second!.fire('mousedown', { button: 1 });
    expect(down.defaultPrevented).toBe(true);
    const aux = second!.fire('auxclick', { button: 1 });
    expect(aux.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledWith('tab-2');
    onClose.mockClear();
    // 左键 auxclick / 非中键不触发关闭。
    second!.fire('auxclick', { button: 0 });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('restores pinned chrome from initialPinPrefs', () => {
    installFakeDocument();
    const root = document.createElement('div') as unknown as HTMLElement;
    const shell = createAppShell(root, stubActions(), {
      shortcutBindings: () => [],
      storage: null,
      initialPinPrefs: { menu: true, tabs: true },
    });
    expect(shell.isChromePinned()).toBe(true);
    expect(shell.chrome.isRevealed('menu')).toBe(true);
    expect(shell.chrome.isRevealed('tabs')).toBe(true);
  });

  it('renders the configured editor assistant entry only when wired, following the active document', async () => {
    installFakeDocument();
    const root = document.createElement('div') as unknown as HTMLElement;
    const onOpenAssistant = vi.fn();
    let hasDocument = false;
    const shell = createAppShell(
      root,
      { ...stubActions(), onOpenAssistant, hasActiveDocument: () => hasDocument, fetchAssistantConfigured: async () => true },
      { shortcutBindings: () => [], storage: null, initialPinPrefs: { menu: true, tabs: true } },
    );
    const button = (root as unknown as FakeEl).querySelector('#lightink-editor-assistant');
    expect(button).not.toBeNull();
    expect(button?.hidden).toBe(true);
    expect(button?.textContent).toBe('助手');
    expect(button?.getAttribute('aria-label')).toBe('助手');
    await Promise.resolve();
    hasDocument = true;
    shell.renderTabBar([{ id: 'tab-1', title: 'a.md', dirty: false }], 'tab-1', {
      onSwitch: () => undefined,
      onClose: () => undefined,
    });
    expect(button?.hidden).toBe(false);
    button?.click();
    expect(onOpenAssistant).toHaveBeenCalledTimes(1);
    hasDocument = false;
    shell.renderTabBar([], null, { onSwitch: () => undefined, onClose: () => undefined });
    expect(button?.hidden).toBe(true);
  });

  it('keeps the editor assistant entry gently visible when AI is unconfigured (R3)', async () => {
    installFakeDocument();
    const root = document.createElement('div') as unknown as HTMLElement;
    const onOpenAssistant = vi.fn();
    const shell = createAppShell(
      root,
      {
        ...stubActions(),
        onOpenAssistant,
        hasActiveDocument: () => true,
        fetchAssistantConfigured: async () => false,
      },
      { shortcutBindings: () => [], storage: null, initialPinPrefs: { menu: true, tabs: true } },
    );
    await Promise.resolve();
    const button = (root as unknown as FakeEl).querySelector('#lightink-editor-assistant');
    expect(button).not.toBeNull();
    expect(button?.hidden).toBe(false);
    expect(button?.classList.contains('is-unconfigured')).toBe(true);
    expect(button?.dataset.aiConfigured).toBe('false');
    button?.click();
    expect(onOpenAssistant).toHaveBeenCalledTimes(1);
    shell.renderTabBar([], null, { onSwitch: () => undefined, onClose: () => undefined });
    expect(button?.hidden).toBe(false);
  });

  it('wires optional editor settings button and reveals it only in editor workspace (R2)', () => {
    installFakeDocument();
    const root = document.createElement('div') as unknown as HTMLElement;
    const onOpenSettings = vi.fn();
    const shell = createAppShell(
      root,
      {
        ...stubActions(),
        onOpenSettings,
        getWorkspaceSnapshot: () => ({ mode: 'reader', surface: 'shelf' }),
      },
      { shortcutBindings: () => [], storage: null },
    );
    const settingsBtn = (root as unknown as FakeEl).querySelector('#lightink-editor-settings');
    expect(settingsBtn).not.toBeNull();
    expect(settingsBtn?.hidden).toBe(true);
    shell.applyWorkspace({ mode: 'editor', surface: 'editor' });
    expect(settingsBtn?.hidden).toBe(false);
    settingsBtn?.click();
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('preflight resolves dark shelf theme on default shelf startup even when editor theme is light (R3)', () => {
    const map = new Map<string, string>([
      ['lightink.theme', 'warm-light'],
      ['lightink.library.theme', 'walnut'],
    ]);
    const storage = { getItem: (k: string) => map.get(k) ?? null };
    const shelfRes = resolveStartupPreflight(storage);
    expect(shelfRes.surface).toBe('shelf');
    expect(shelfRes.colorScheme).toBe('dark');
    expect(shelfRes.dataTheme).toBe('dark');
    expect(shelfRes.backgroundColor).toBe('#161619');

    map.set('lightink.general.prefs', JSON.stringify({ startupSurface: 'editor' }));
    const editorRes = resolveStartupPreflight(storage);
    expect(editorRes.surface).toBe('editor');
    expect(editorRes.colorScheme).toBe('light');
    expect(editorRes.dataTheme).toBe('warm-light');
  });

  it('omits the editor assistant entry when the host does not wire it', () => {
    installFakeDocument();
    const root = document.createElement('div') as unknown as HTMLElement;
    createAppShell(root, stubActions(), { shortcutBindings: () => [], storage: null });
    expect((root as unknown as FakeEl).querySelector('#lightink-editor-assistant')).toBeNull();
  });

  it('hides editor menu and tab chrome on shelf and reader; shows them in the editor', () => {
    installFakeDocument();
    const root = document.createElement('div') as unknown as HTMLElement;
    const shell = createAppShell(
      root,
      {
        ...stubActions(),
        getWorkspaceSnapshot: () => ({ mode: 'reader', surface: 'shelf' }),
        getWorkspaceMode: () => 'reader',
      },
      { shortcutBindings: () => [], storage: null },
    );
    const fakeRoot = root as unknown as FakeEl;
    const chromeHost = fakeRoot.querySelector('#lightink-chrome-host');
    const tabsHost = fakeRoot.querySelector('#lightink-tabs-host');
    const readerShell = fakeRoot.querySelector('#lightink-reader-shell');
    const statusHost = fakeRoot.querySelector('#lightink-status-bar-host');

    expect(chromeHost?.hidden).toBe(true);
    expect(chromeHost?.inert).toBe(true);
    expect(tabsHost?.hidden).toBe(true);
    expect(tabsHost?.inert).toBe(true);
    expect(readerShell?.hidden).toBe(false);
    expect(readerShell?.inert).toBe(false);
    expect(statusHost?.hidden).toBe(true);
    expect(statusHost?.inert).toBe(true);

    shell.applyWorkspace({ mode: 'editor', surface: 'editor' });
    expect(chromeHost?.hidden).toBe(false);
    expect(chromeHost?.inert).toBe(false);
    expect(tabsHost?.hidden).toBe(false);
    expect(readerShell?.hidden).toBe(true);
    expect(statusHost?.hidden).toBe(false);

    shell.applyWorkspace({ mode: 'reader', surface: 'reader' });
    expect(chromeHost?.hidden).toBe(true);
    expect(tabsHost?.hidden).toBe(true);
    expect(readerShell?.hidden).toBe(true);
    expect(statusHost?.hidden).toBe(false);
    expect(hasPersistentMobileBack(fakeRoot)).toBe(false);
  });

  it('reveals the editor menu and tab bar when opening Markdown even if chrome is unpinned', () => {
    installFakeDocument();
    const root = document.createElement('div') as unknown as HTMLElement;
    const shell = createAppShell(
      root,
      {
        ...stubActions(),
        getWorkspaceSnapshot: () => ({ mode: 'reader', surface: 'shelf' }),
        getWorkspaceMode: () => 'reader',
      },
      {
        shortcutBindings: () => [],
        storage: null,
        initialPinPrefs: { menu: false, tabs: false },
      },
    );
    const fakeRoot = root as unknown as FakeEl;
    expect(shell.chrome.isRevealed('menu')).toBe(false);
    expect(shell.chrome.isRevealed('tabs')).toBe(false);

    shell.applyWorkspace({ mode: 'editor', surface: 'editor' });
    expect(fakeRoot.querySelector('#lightink-chrome-host')?.hidden).toBe(false);
    expect(fakeRoot.querySelector('#lightink-chrome-host')?.classList.contains('is-menu-revealed')).toBe(
      true,
    );
    expect(fakeRoot.querySelector('#lightink-tabs-host')?.classList.contains('is-tabs-revealed')).toBe(
      true,
    );
    expect(shell.chrome.isRevealed('menu')).toBe(true);
    expect(shell.chrome.isRevealed('tabs')).toBe(true);
  });

  it('round-trips via labeled 编辑 and 书架 without sharing one chrome set', () => {
    installFakeDocument();
    const calls: string[] = [];
    const root = document.createElement('div') as unknown as HTMLElement;
    const shell = createAppShell(
      root,
      {
        ...stubActions(),
        getWorkspaceSnapshot: () => ({ mode: 'reader', surface: 'shelf' }),
        getWorkspaceMode: () => 'reader',
        onEnterEditor: () => {
          calls.push('editor');
        },
        onEnterReaderHome: () => {
          calls.push('shelf');
        },
        onToggleLibrary: () => {
          calls.push('toggle');
        },
      },
      { shortcutBindings: () => [], storage: null },
    );
    const fakeRoot = root as unknown as FakeEl;
    const editBtn = fakeRoot.querySelector('#lightink-enter-editor');
    const readBtn = fakeRoot.querySelector('#lightink-enter-reader-home');

    expect(editBtn?.textContent).toBe('编辑');
    expect(editBtn?.hidden).toBe(true);
    expect(fakeRoot.querySelector('#lightink-chrome-host')?.hidden).toBe(true);
    editBtn?.click();
    expect(calls).toEqual(['editor']);

    shell.applyWorkspace({ mode: 'editor', surface: 'editor' });
    expect(fakeRoot.querySelector('#lightink-chrome-host')?.hidden).toBe(false);
    expect(fakeRoot.querySelector('#lightink-tabs-host')?.hidden).toBe(false);
    expect(fakeRoot.querySelector('#lightink-reader-shell')?.hidden).toBe(true);
    expect(readBtn?.textContent).toBe('书架');
    expect(readBtn?.getAttribute('aria-label')).toBe('返回书架');
    expect(readBtn?.hidden).toBe(false);
    const toolbarKids = fakeRoot.querySelector('#lightink-toolbar')?.children ?? [];
    const readIndex = toolbarKids.indexOf(readBtn as FakeEl);
    const dragIndex = toolbarKids.findIndex((child) => child.className.includes('lightink-chrome-drag'));
    expect(readIndex).toBeGreaterThan(dragIndex);
    // R5：往返走「阅读/书架」，不再点常驻「返回书架」浮层。
    readBtn?.click();
    expect(calls).toEqual(['editor', 'shelf']);
    expect(readBtn?.className).toContain('lightink-workspace-travel');
    expect(fakeRoot.querySelector('#lightink-toolbar')?.contains(readBtn)).toBe(true);
    expect(
      fakeRoot
        .querySelector('#lightink-toolbar')
        ?.children.some((child) => child.className.includes('lightink-chrome-drag')),
    ).toBe(true);
    expect(shell.enterEditorButton.id).toBe('lightink-enter-editor');
    shell.applyWorkspace({ mode: 'reader', surface: 'reader' });
    expect(hasPersistentMobileBack(fakeRoot)).toBe(false);
    shell.applyWorkspace({ mode: 'editor', surface: 'editor' });
    expect(fakeRoot.querySelector('#lightink-enter-editor')).not.toBeNull();
    readBtn?.click();
    expect(calls).toEqual(['editor', 'shelf', 'shelf']);
    shell.applyWorkspace({ mode: 'reader', surface: 'shelf' });
    expect(readBtn?.hidden).toBe(true);
  });

  it('localizes the shelf button and its accessible label', () => {
    installFakeDocument();
    let locale: 'en' | 'zh-CN' = 'en';
    const root = document.createElement('div') as unknown as HTMLElement;
    const shell = createAppShell(
      root,
      {
        ...stubActions(),
        getLocale: () => locale,
        getWorkspaceSnapshot: () => ({ mode: 'editor', surface: 'editor' }),
        getWorkspaceMode: () => 'editor',
      },
      { shortcutBindings: () => [], storage: null },
    );
    const fakeRoot = root as unknown as FakeEl;
    const readBtn = fakeRoot.querySelector('#lightink-enter-reader-home');
    const editBtn = fakeRoot.querySelector('#lightink-enter-editor');
    expect(readBtn?.hidden).toBe(false);
    expect(readBtn?.textContent).toBe('Shelf');
    expect(readBtn?.getAttribute('aria-label')).toBe('Back to Shelf');
    expect(editBtn?.textContent).toBe('Edit');
    expect(editBtn?.hidden).toBe(true);
    locale = 'zh-CN';
    shell.rebuildMenus();
    expect(readBtn?.textContent).toBe('书架');
    expect(readBtn?.getAttribute('aria-label')).toBe('返回书架');
    expect(editBtn?.textContent).toBe('编辑');
    expect(fakeRoot.querySelector('#lightink-toolbar')?.contains(readBtn)).toBe(true);
  });

  it('R6：Android 阅读侧裁剪——「编辑」travel 按钮不挂载，阅读侧 chrome 正常', () => {
    installFakeDocument();
    const root = document.createElement('div') as unknown as HTMLElement;
    const shell = createAppShell(
      root,
      {
        ...stubActions(),
        getWorkspaceSnapshot: () => ({ mode: 'reader', surface: 'shelf' }),
        getWorkspaceMode: () => 'reader',
        isEditorEntrySuppressed: () => true,
      },
      { shortcutBindings: () => [], storage: null },
    );
    const fakeRoot = root as unknown as FakeEl;
    expect(fakeRoot.querySelector('#lightink-enter-editor')).toBeNull();
    // 按钮引用仍由 shell 暴露（id 稳定；桌面 main 接线给书架 manage 面板）。
    expect(shell.enterEditorButton.id).toBe('lightink-enter-editor');
    // 反向「阅读/书架」travel 按钮与书架 chrome 不受影响。
    expect(fakeRoot.querySelector('#lightink-enter-reader-home')).not.toBeNull();
    expect(hasPersistentMobileBack(fakeRoot)).toBe(false);
    expect(fakeRoot.querySelector('#lightink-reader-shell')?.hidden).toBe(false);
  });

  it('R5：触控 reader 表面不常驻「返回书架」浮层；桌面打开 Markdown 仍进编辑器并保留编辑入口', () => {
    installFakeDocument();
    const androidRoot = document.createElement('div') as unknown as HTMLElement;
    const androidShell = createAppShell(
      androidRoot,
      {
        ...stubActions(),
        getWorkspaceSnapshot: () => ({ mode: 'reader', surface: 'shelf' }),
        getWorkspaceMode: () => 'reader',
        isEditorEntrySuppressed: () => true,
      },
      { shortcutBindings: () => [], storage: null, touchPrimary: true },
    );
    const androidFake = androidRoot as unknown as FakeEl;
    expect(hasPersistentMobileBack(androidFake)).toBe(false);

    androidShell.applyWorkspace({ mode: 'reader', surface: 'reader' });
    expect(androidFake.classList.contains('is-workspace-reader')).toBe(true);
    expect(hasPersistentMobileBack(androidFake)).toBe(false);
    expect(androidFake.querySelector('#lightink-chrome-host')?.hidden).toBe(true);
    expect(androidFake.querySelector('#lightink-enter-editor')).toBeNull();
    expect(androidShell.enterEditorButton.id).toBe('lightink-enter-editor');

    const desktopRoot = document.createElement('div') as unknown as HTMLElement;
    const desktopShell = createAppShell(
      desktopRoot,
      {
        ...stubActions(),
        getWorkspaceSnapshot: () => ({ mode: 'reader', surface: 'shelf' }),
        getWorkspaceMode: () => 'reader',
      },
      { shortcutBindings: () => [], storage: null },
    );
    desktopShell.applyWorkspace({ mode: 'editor', surface: 'editor' });
    const desktopFake = desktopRoot as unknown as FakeEl;
    expect(desktopFake.classList.contains('is-workspace-editor')).toBe(true);
    expect(desktopFake.querySelector('#lightink-chrome-host')?.hidden).toBe(false);
    expect(desktopFake.querySelector('#lightink-tabs-host')?.hidden).toBe(false);
    expect(desktopFake.querySelector('#lightink-enter-editor')).not.toBeNull();
    expect(desktopShell.enterEditorButton.id).toBe('lightink-enter-editor');
  });

  it('setReaderTypography persists reader scale without writing lightink.fontScale', () => {
    installFakeDocument();
    const storage = {
      store: {} as Record<string, string>,
      getItem(key: string) {
        return this.store[key] ?? null;
      },
      setItem(key: string, value: string) {
        this.store[key] = value;
      },
    };
    const root = document.createElement('div') as unknown as HTMLElement;
    const shell = createAppShell(root, stubActions(), {
      shortcutBindings: () => [],
      storage,
    });
    shell.setReaderTypography({ fontScaleStep: 1.25 });
    expect(storage.store[FONT_SCALE_STORAGE_KEY]).toBeUndefined();
    expect(JSON.parse(storage.store[READER_TYPOGRAPHY_STORAGE_KEY]!).fontScaleStep).toBe(1.25);
  });
});

describe('mobile shelf assistant assembly', () => {
  const mainSource = readFileSync(new URL('../../main.ts', import.meta.url), 'utf-8');
  const assemblyStart = mainSource.indexOf('libraryView = createLibraryView');
  const assemblyEnd = mainSource.indexOf('webdavSource:', assemblyStart);
  const shelfAssembly = mainSource.slice(assemblyStart, assemblyEnd);

  it('wires the shelf assistant outside the Android editor-travel exclusion', () => {
    expect(assemblyStart).toBeGreaterThanOrEqual(0);
    expect(assemblyEnd).toBeGreaterThan(assemblyStart);
    expect(shelfAssembly.match(/onOpenAssistant/g)).toHaveLength(1);
    expect(shelfAssembly).toMatch(
      /\.\.\.\(isAndroidApp[\s\S]*?workspaceTravel:[\s\S]*?onEnterEditor:[\s\S]*?\}\),[\s\S]*?onOpenAssistant:\s*\(\)\s*=>\s*ensureShelfAssistant\(\)\.open\(\)/,
    );
  });
});

describe('buildMenus 生产结构', () => {
  const menus = buildMenus(stubActions());
  const file = menus.find((m) => m.id === 'file');
  const edit = menus.find((m) => m.id === 'edit');

  it('五个顶级菜单齐全', () => {
    expect(menus.map((m) => m.id)).toEqual(['file', 'edit', 'insert', 'annotation', 'view', 'help']);
    expect(buildMenus({ ...stubActions(), activeTabKind: () => 'reader' }).map((m) => m.id)).toEqual([
      'file',
      'edit',
      'annotation',
      'view',
      'help',
    ]);
  });

  it('文件/编辑菜单的分隔项带 separator:true（P2[blocking] 回归）', () => {
    expect(file?.items.filter((i) => i.separator === true).length).toBeGreaterThanOrEqual(2);
    expect(edit?.items.some((i) => i.separator === true)).toBe(true);
  });

  it('文件菜单含「最近打开」子菜单入口（R12，VS Code 式）', () => {
    const item = file?.items.find((i) => i.id === 'file-recents');
    // Labels may be factories (i18n); resolve for assertion.
    const label = typeof item?.label === 'function' ? item.label() : item?.label;
    expect(label).toMatch(/最近打开|file\.recents/);
    expect(typeof item?.submenu).toBe('function');
  });

  it('文件菜单含「版本历史…」入口，无活动文件时禁用（R13）', () => {
    const item = file?.items.find((i) => i.id === 'file-versions');
    const label = typeof item?.label === 'function' ? item.label() : item?.label;
    expect(label).toMatch(/版本历史|file\.versions/);
    expect(item?.enabled?.()).toBe(false); // stub hasActiveFile → false
  });

  it('非分隔项不带 separator 且有非空 label（无空白按钮）', () => {
    for (const menu of menus) {
      for (const item of menu.items) {
        if (item.separator === true) {
          continue;
        }
        expect(item.separator ?? false).toBe(false);
        expect(item.label).not.toBe('');
      }
    }
  });

  it('视图菜单把主题平铺为单项选择组，预设当前项禁用（纸墨工作室 §3.1 拍平）', () => {
    const viewMenus = buildMenus(stubActions('midnight'));
    const view = viewMenus.find((m) => m.id === 'view');
    // 拍平：不再有 view-theme 子菜单容器。
    expect(view?.items.some((i) => i.id === 'view-theme')).toBe(false);
    expect(view?.items.find((i) => i.id === 'view-theme')?.submenu).toBeUndefined();

    // 快捷切换与预设直接平铺在 View 顶层。
    const presetIds = ['warm-light', 'cool-light', 'dark', 'midnight'].map(
      (id) => `view-theme-${id}`,
    );
    const presetItems = view!.items.filter(
      (i) => i.separator !== true && presetIds.includes(i.id),
    );
    expect(presetItems.map((i) => i.id)).toEqual(presetIds);
    // 当前主题 midnight 禁用（带 ✓ 前缀）、其余启用。
    const current = presetItems.find((i) => i.id === 'view-theme-midnight');
    expect(current?.enabled?.()).toBe(false);
    const currentLabel = typeof current!.label === 'function' ? current!.label() : current!.label;
    expect(currentLabel).toMatch(/^✓/);
    expect(presetItems.find((i) => i.id === 'view-theme-warm-light')?.enabled?.()).toBe(true);
    // Toggle 仍在顶层（快捷键保留）。
    const toggle = view?.items.find((i) => i.id === 'view-theme-toggle');
    expect(toggle?.submenu).toBeUndefined();
    expect(toggle?.shortcut).toBe('Ctrl+J');
    // 热重载自定义主题入口存在（同样平铺）。
    expect(view?.items.some((i) => i.id === 'view-reload-custom-theme')).toBe(true);
    expect(view?.items.some((i) => i.id === 'view-select-custom-theme')).toBe(true);
    expect(view?.items.some((i) => i.id === 'view-reset-custom-theme')).toBe(true);
  });

  it('平铺主题项点击应用预设；当前项经 enabled 门控不可再点', () => {
    const applied: string[] = [];
    const view = buildMenus({
      ...stubActions('midnight'),
      onApplyTheme: (id) => {
        applied.push(id);
      },
    }).find((m) => m.id === 'view');
    view?.items.find((i) => i.id === 'view-theme-warm-light')!.action();
    expect(applied).toEqual(['warm-light']);
    // 当前主题项 enabled=false（菜单渲染为禁用，防重复应用）。
    expect(view?.items.find((i) => i.id === 'view-theme-midnight')?.enabled?.()).toBe(false);
  });

  it('reader 标签下视图菜单隐藏「源码模式」，切回 Markdown 恢复（T1）', () => {
    const markdownView = menus.find((m) => m.id === 'view');
    expect(markdownView?.items.some((i) => i.id === 'view-source-mode')).toBe(true);
    const readerView = buildMenus({ ...stubActions(), activeTabKind: () => 'reader' }).find(
      (m) => m.id === 'view',
    );
    expect(readerView?.items.some((i) => i.id === 'view-source-mode')).toBe(false);
  });

  it('纸卡模式开关：Markdown 视图菜单勾选两态，reader 态隐藏（§3.10）', () => {
    const paperCardLabel = (enabled: boolean): string => {
      const view = buildMenus({
        ...stubActions(),
        isPaperCardEnabled: () => enabled,
      }).find((m) => m.id === 'view');
      const item = view?.items.find((i) => i.id === 'view-paper-card');
      return typeof item?.label === 'function' ? item.label() : String(item?.label);
    };
    expect(paperCardLabel(true)).toMatch(/^✓ /);
    expect(paperCardLabel(false)).not.toMatch(/^✓ /);
    const defaultStub = menus.find((m) => m.id === 'view');
    const defaultItem = defaultStub?.items.find((i) => i.id === 'view-paper-card');
    const defaultLabel =
      typeof defaultItem?.label === 'function' ? defaultItem.label() : String(defaultItem?.label);
    expect(defaultLabel).not.toMatch(/^✓ /);
    // 开关动作走注入回调（main.ts 负责持久化与宿主类切换）。
    const toggled: boolean[] = [];
    const withToggle = buildMenus({
      ...stubActions(),
      isPaperCardEnabled: () => false,
      onTogglePaperCard: () => {
        toggled.push(true);
      },
    }).find((m) => m.id === 'view');
    withToggle?.items.find((i) => i.id === 'view-paper-card')!.action();
    expect(toggled).toEqual([true]);
    // 纸卡是编辑器视觉：reader 态随「源码模式」一起隐藏。
    const readerView = buildMenus({ ...stubActions(), activeTabKind: () => 'reader' }).find(
      (m) => m.id === 'view',
    );
    expect(readerView?.items.some((i) => i.id === 'view-paper-card')).toBe(false);
  });

  it('标注菜单书签项两态：isReaderBookmarked 真/假决定 ✓ 前缀（T4 回归）', () => {
    const bookmarkLabel = (bookmarked: boolean): string => {
      const annotation = buildMenus({
        ...stubActions(),
        isReaderBookmarked: () => bookmarked,
      }).find((m) => m.id === 'annotation');
      const item = annotation?.items.find((i) => i.id === 'ann-bookmark');
      return typeof item?.label === 'function' ? item.label() : String(item?.label);
    };
    expect(bookmarkLabel(true)).toMatch(/^✓ /);
    expect(bookmarkLabel(false)).not.toMatch(/^✓ /);
  });

  it('视图菜单收纳「字体布局」子菜单：5 项，主菜单原位置移除，快捷键保留（T1）', () => {
    const view = menus.find((m) => m.id === 'view');
    // 主菜单不再平铺缩放与滚动/翻页切换项。
    for (const removed of ['view-zoom-in', 'view-zoom-out', 'view-zoom-reset', 'view-layout-toggle']) {
      expect(view?.items.some((i) => i.id === removed)).toBe(false);
    }
    const entry = view?.items.find((i) => i.id === 'view-font-layout');
    expect(typeof entry?.submenu).toBe('function');
    const label = typeof entry?.label === 'function' ? entry!.label() : entry?.label;
    expect(label).toMatch(/字体布局|view\.fontLayout/);
    const items = entry!.submenu!() as import('../menus.js').MenuItem[];
    const actionable = items.filter((i) => i.separator !== true);
    expect(actionable.map((i) => i.id)).toEqual([
      'view-zoom-in',
      'view-zoom-out',
      'view-zoom-reset',
      'view-layout-scroll',
      'view-layout-paginated',
    ]);
    // 快捷键提示随迁，行为不变。
    expect(actionable[0]?.shortcut).toBe('Ctrl+=');
    expect(actionable[1]?.shortcut).toBe('Ctrl+-');
    expect(actionable[2]?.shortcut).toBe('Ctrl+0');
    expect(actionable[3]?.shortcut).toBe('Ctrl+M');
    // stub getReadingLayout = 'scroll'：滚动为当前模式（打勾禁用），翻页可选。
    const scroll = actionable.find((i) => i.id === 'view-layout-scroll');
    const paginated = actionable.find((i) => i.id === 'view-layout-paginated');
    expect(scroll?.enabled?.()).toBe(false);
    const scrollLabel = typeof scroll!.label === 'function' ? scroll!.label() : scroll!.label;
    expect(scrollLabel).toMatch(/^✓/);
    expect(paginated?.enabled?.()).toBe(true);
  });

  it('子菜单选择非当前布局触发切换；已选模式点击不重复切换（T1）', () => {
    let toggles = 0;
    const view = buildMenus({ ...stubActions(), onToggleReadingLayout: () => { toggles += 1; } }).find(
      (m) => m.id === 'view',
    );
    const entry = view?.items.find((i) => i.id === 'view-font-layout');
    const items = (entry!.submenu!() as import('../menus.js').MenuItem[]).filter(
      (i) => i.separator !== true,
    );
    // 当前模式（scroll）点击不切换；选择翻页触发一次切换。
    items.find((i) => i.id === 'view-layout-scroll')!.action();
    expect(toggles).toBe(0);
    items.find((i) => i.id === 'view-layout-paginated')!.action();
    expect(toggles).toBe(1);
  });

  it('阅读工作区缩放写入阅读排版，不调用编辑器 onZoomIn', () => {
    let zoomIns = 0;
    let patch: Partial<ReaderTypography> | undefined;
    const view = buildMenus({
      ...stubActions(),
      getWorkspaceMode: () => 'reader',
      getReaderTypography: () => defaultReaderTypography(),
      onSetReaderTypography: (next) => {
        patch = next;
      },
      onZoomIn: () => {
        zoomIns += 1;
      },
    }).find((m) => m.id === 'view');
    const items = (
      view!.items.find((i) => i.id === 'view-font-layout')!.submenu!() as import('../menus.js').MenuItem[]
    ).filter((i) => i.separator !== true);
    items.find((i) => i.id === 'view-zoom-in')!.action();
    expect(zoomIns).toBe(0);
    expect(patch?.fontScaleStep).toBe(1.1875);
  });

  it('直播 PDF 时视图缩放改 PDF 比例，不写 font-scale token', () => {
    installFakeDocument();
    const reader = document.createElement('div') as unknown as FakeEl;
    reader.className = 'lightink-reader';
    const pages = document.createElement('div') as unknown as FakeEl;
    pages.className = 'lightink-reader-pages';
    pages.dataset.readerFormat = 'pdf';
    pages.dataset.readerActive = 'true';
    reader.appendChild(pages);
    (document.body as unknown as FakeEl).appendChild(reader);

    let zoomIns = 0;
    let zoomResets = 0;
    let patch: Partial<ReaderTypography> | undefined;
    const store: Record<string, string> = {};
    const view = buildMenus({
      ...stubActions(),
      getWorkspaceMode: () => 'reader',
      getReaderTypography: () => defaultReaderTypography(),
      onSetReaderTypography: (next) => {
        patch = next;
        store[READER_TYPOGRAPHY_STORAGE_KEY] = JSON.stringify(next);
      },
      onZoomIn: () => {
        zoomIns += 1;
      },
      onZoomReset: () => {
        zoomResets += 1;
      },
    }).find((m) => m.id === 'view');
    const items = (
      view!.items.find((i) => i.id === 'view-font-layout')!.submenu!() as import('../menus.js').MenuItem[]
    ).filter((i) => i.separator !== true);
    items.find((i) => i.id === 'view-zoom-in')!.action();
    items.find((i) => i.id === 'view-zoom-reset')!.action();
    expect(zoomIns).toBe(1);
    expect(zoomResets).toBe(1);
    expect(patch).toBeUndefined();
    expect(store[FONT_SCALE_STORAGE_KEY]).toBeUndefined();
    expect(store[READER_TYPOGRAPHY_STORAGE_KEY]).toBeUndefined();
    restoreDocument();
  });

  it('「字体布局」子菜单在 zh/en 双语下标签齐备（语言切换重建，T1）', () => {
    for (const locale of ['en', 'zh-CN'] as const) {
      const localized = buildMenus({
        ...stubActions(),
        getLocale: () => locale,
        t: (key: MessageKey) => translate(locale, key),
      });
      const view = localized.find((m) => m.id === 'view');
      const entry = view?.items.find((i) => i.id === 'view-font-layout');
      const entryLabel = typeof entry?.label === 'function' ? entry!.label() : entry?.label;
      expect(entryLabel).not.toBe('view.fontLayout'); // 已解析为文案，非裸 key
      const items = (entry!.submenu!() as import('../menus.js').MenuItem[]).filter(
        (i) => i.separator !== true,
      );
      for (const item of items) {
        const text = typeof item.label === 'function' ? item.label() : item.label;
        expect(text.trim()).not.toBe('');
      }
      // reader 态隐藏源码模式在两种 locale 下一致。
      const readerView = buildMenus({
        ...stubActions(),
        getLocale: () => locale,
        t: (key: MessageKey) => translate(locale, key),
        activeTabKind: () => 'reader',
      }).find((m) => m.id === 'view');
      expect(readerView?.items.some((i) => i.id === 'view-source-mode')).toBe(false);
    }
  });

  it('视图往返项是带文字的「编辑」与「阅读/书架」，不是编辑/阅读模式勾选', () => {
    const view = buildMenus({
      ...stubActions(),
      getWorkspaceMode: () => 'editor',
    }).find((m) => m.id === 'view');
    const editorItem = view?.items.find((i) => i.id === 'view-workspace-editor');
    const readerItem = view?.items.find((i) => i.id === 'view-workspace-reader');
    const editorLabel = typeof editorItem?.label === 'function' ? editorItem.label() : editorItem?.label;
    const readerLabel = typeof readerItem?.label === 'function' ? readerItem.label() : readerItem?.label;
    expect(editorLabel).toBe('编辑');
    expect(readerLabel).toBe('阅读/书架');
    expect(editorLabel).not.toMatch(/模式/);
    expect(readerLabel).not.toMatch(/模式/);
  });

  it('R6：抑制编辑器入口时 View 菜单不渲染「编辑」项，阅读侧项保留', () => {
    const view = buildMenus({
      ...stubActions(),
      isEditorEntrySuppressed: () => true,
    }).find((m) => m.id === 'view');
    expect(view?.items.some((i) => i.id === 'view-workspace-editor')).toBe(false);
    expect(view?.items.some((i) => i.id === 'view-workspace-reader')).toBe(true);
  });

  it('缺省（桌面）View 菜单保留「编辑」入口项', () => {
    const view = buildMenus(stubActions()).find((m) => m.id === 'view');
    expect(view?.items.some((i) => i.id === 'view-workspace-editor')).toBe(true);
  });

  it('File→书库在书架上不把工作区切去编辑器', () => {
    let enteredEditor = 0;
    let enteredHome = 0;
    let toggled = 0;
    const file = buildMenus({
      ...stubActions(),
      getWorkspaceMode: () => 'reader',
      isReaderBookOpen: () => false,
      onEnterEditor: () => {
        enteredEditor += 1;
      },
      onEnterReaderHome: () => {
        enteredHome += 1;
      },
      onToggleLibrary: () => {
        toggled += 1;
      },
      onSetWorkspaceMode: (mode) => {
        if (mode === 'editor') enteredEditor += 1;
      },
    }).find((m) => m.id === 'file');
    file?.items.find((i) => i.id === 'file-library')?.action();
    expect(enteredHome).toBe(1);
    expect(enteredEditor).toBe(0);
    expect(toggled).toBe(0);
  });

  it('File→书库在缺少 onEnterReaderHome 时也不会从书架 toggle 进编辑器', () => {
    let toggled = 0;
    const file = buildMenus({
      ...stubActions(),
      getWorkspaceMode: () => 'reader',
      isReaderBookOpen: () => false,
      onToggleLibrary: () => {
        toggled += 1;
      },
    }).find((m) => m.id === 'file');
    file?.items.find((i) => i.id === 'file-library')?.action();
    expect(toggled).toBe(0);
  });

  it('打开对话框过滤只剩单一「所有支持格式」条目 + 所有文件（T1）', () => {
    expect(OPEN_FILTERS).toHaveLength(2);
    expect([...OPEN_FILTERS[0]!.extensions].sort()).toEqual([
      '7z',
      'cb7',
      'cbr',
      'cbz',
      'epub',
      'fb2',
      'markdown',
      'md',
      'mobi',
      'pdf',
      'rar',
      'txt',
    ]);
    expect(OPEN_FILTERS[1]!.extensions).toEqual(['*']);
  });

  it('does not stamp paginated onto a live PDF host when EPUB flow storage is paginated', () => {
    installFakeDocument();
    const store: Record<string, string> = { 'lightink.reader.flow.layout': 'paginated' };
    const root = document.createElement('div') as unknown as HTMLElement;
    const shell = createAppShell(
      root,
      {
        ...stubActions(),
        getWorkspaceMode: () => 'reader',
        getWorkspaceSnapshot: () => ({ mode: 'reader', surface: 'reader' }),
      },
      {
        shortcutBindings: () => [],
        storage: {
          getItem: (key) => store[key] ?? null,
          setItem: (key, value) => {
            store[key] = value;
          },
        },
      },
    );
    const fakeRoot = root as unknown as FakeEl;
    const editor = fakeRoot.querySelector('#lightink-editor-area');
    const reader = document.createElement('div') as unknown as FakeEl;
    reader.className = 'lightink-reader';
    const pages = document.createElement('div') as unknown as FakeEl;
    pages.className = 'lightink-reader-pages';
    pages.dataset.readerFormat = 'pdf';
    pages.dataset.readerActive = 'true';
    reader.appendChild(pages);
    editor?.appendChild(reader);
    shell.applyWorkspace({ mode: 'reader', surface: 'reader' });
    expect(reader.dataset.readingLayout).toBe('scroll');
    expect(store['lightink.reader.flow.layout']).toBe('paginated');

    const view = buildMenus({
      ...stubActions(),
      getWorkspaceMode: () => 'reader',
      getReaderFlowLayout: () => 'paginated',
      onSetReaderFlowLayout: (layout) => {
        store['lightink.reader.flow.layout'] = layout;
      },
    }).find((m) => m.id === 'view');
    const items = (
      view!.items.find((i) => i.id === 'view-font-layout')!.submenu!() as import('../menus.js').MenuItem[]
    ).filter((i) => i.separator !== true);
    expect(items.some((i) => i.id === 'view-layout-paginated')).toBe(true);
    expect(items.some((i) => i.id === 'view-layout-scroll')).toBe(true);
    items.find((i) => i.id === 'view-layout-scroll')!.action();
    expect(store['lightink.reader.flow.layout']).toBe('scroll');
  });

  it('persist flow key for a live PDF without restamping host, html, or broadcasting presentation', () => {
    const doc = installFakeDocument();
    const store: Record<string, string> = { 'lightink.reader.flow.layout': 'scroll' };
    const root = document.createElement('div') as unknown as HTMLElement;
    const shell = createAppShell(
      root,
      {
        ...stubActions(),
        getWorkspaceMode: () => 'reader',
        getWorkspaceSnapshot: () => ({ mode: 'reader', surface: 'reader' }),
      },
      {
        shortcutBindings: () => [],
        storage: {
          getItem: (key) => store[key] ?? null,
          setItem: (key, value) => {
            store[key] = value;
          },
        },
      },
    );
    const fakeRoot = root as unknown as FakeEl;
    const editor = fakeRoot.querySelector('#lightink-editor-area');
    const reader = document.createElement('div') as unknown as FakeEl;
    reader.className = 'lightink-reader';
    const pages = document.createElement('div') as unknown as FakeEl;
    pages.className = 'lightink-reader-pages';
    pages.dataset.readerFormat = 'pdf';
    pages.dataset.readerActive = 'true';
    reader.appendChild(pages);
    editor?.appendChild(reader);
    shell.applyWorkspace({ mode: 'reader', surface: 'reader' });
    expect(reader.dataset.readingLayout).toBe('scroll');
    expect(doc.documentElement.dataset.readingLayout).toBe('scroll');

    const flowEvents: unknown[] = [];
    const restamp = (event: unknown): void => {
      const detail = (event as { detail?: unknown }).detail;
      flowEvents.push(detail);
      if (detail === 'scroll' || detail === 'paginated') {
        reader.dataset.readingLayout = String(detail);
      }
    };
    doc.addEventListener('lightink:reader-flow-layout', restamp);

    store['lightink.reader.flow.layout'] = 'paginated';
    shell.refreshReaderPreferences();
    expect(store['lightink.reader.flow.layout']).toBe('paginated');
    expect(reader.dataset.readingLayout).toBe('scroll');
    expect(doc.documentElement.dataset.readingLayout).toBe('scroll');
    expect(flowEvents).toEqual([]);

    doc.dispatchEvent({
      type: 'keydown',
      key: 'm',
      ctrlKey: true,
      altKey: false,
      shiftKey: false,
      metaKey: false,
      preventDefault() {},
      stopImmediatePropagation() {},
    });
    expect(store['lightink.reader.flow.layout']).toBe('scroll');
    expect(reader.dataset.readingLayout).toBe('scroll');
    expect(doc.documentElement.dataset.readingLayout).toBe('scroll');
    expect(flowEvents).toEqual([]);
    shell.destroy();
  });

  it('does not treat a display:none PDF tab as live when an EPUB host is visible', () => {
    const doc = installFakeDocument();
    const store: Record<string, string> = { 'lightink.reader.flow.layout': 'scroll' };
    const root = document.createElement('div') as unknown as HTMLElement;
    const shell = createAppShell(
      root,
      {
        ...stubActions(),
        getWorkspaceMode: () => 'reader',
        getWorkspaceSnapshot: () => ({ mode: 'reader', surface: 'reader' }),
      },
      {
        shortcutBindings: () => [],
        storage: {
          getItem: (key) => store[key] ?? null,
          setItem: (key, value) => {
            store[key] = value;
          },
        },
      },
    );
    const fakeRoot = root as unknown as FakeEl;
    const editor = fakeRoot.querySelector('#lightink-editor-area');

    const pdfHost = document.createElement('div') as unknown as FakeEl;
    pdfHost.className = 'lightink-tab-host lightink-tab-host--reader';
    pdfHost.style.display = 'none';
    const pdfReader = document.createElement('div') as unknown as FakeEl;
    pdfReader.className = 'lightink-reader';
    const pages = document.createElement('div') as unknown as FakeEl;
    pages.className = 'lightink-reader-pages';
    pages.dataset.readerFormat = 'pdf';
    pages.dataset.readerActive = 'true';
    pdfReader.appendChild(pages);
    pdfHost.appendChild(pdfReader);

    const epubHost = document.createElement('div') as unknown as FakeEl;
    epubHost.className = 'lightink-tab-host lightink-tab-host--reader';
    const epubReader = document.createElement('div') as unknown as FakeEl;
    epubReader.className = 'lightink-reader';
    epubHost.appendChild(epubReader);

    editor?.appendChild(pdfHost);
    editor?.appendChild(epubHost);
    shell.applyWorkspace({ mode: 'reader', surface: 'reader' });
    expect(epubReader.dataset.readingLayout).toBe('scroll');
    expect(pdfReader.dataset.readingLayout).toBe('scroll');
    expect(doc.documentElement.dataset.readingLayout).toBe('scroll');

    const flowEvents: unknown[] = [];
    const restamp = (event: unknown): void => {
      const detail = (event as { detail?: unknown }).detail;
      flowEvents.push(detail);
      if (detail === 'scroll' || detail === 'paginated') {
        epubReader.dataset.readingLayout = String(detail);
      }
    };
    doc.addEventListener('lightink:reader-flow-layout', restamp);

    store['lightink.reader.flow.layout'] = 'paginated';
    shell.refreshReaderPreferences();
    expect(epubReader.dataset.readingLayout).toBe('paginated');
    expect(pdfReader.dataset.readingLayout).toBe('scroll');
    expect(doc.documentElement.dataset.readingLayout).toBe('paginated');
    expect(flowEvents).toEqual(['paginated']);

    pdfHost.style.display = '';
    epubHost.style.display = 'none';
    flowEvents.length = 0;
    store['lightink.reader.flow.layout'] = 'scroll';
    shell.refreshReaderPreferences();
    expect(pdfReader.dataset.readingLayout).toBe('scroll');
    expect(doc.documentElement.dataset.readingLayout).toBe('paginated');
    expect(flowEvents).toEqual([]);
    shell.destroy();
  });

  it('restores editor html scroll when entering editor with a live PDF still visible', () => {
    const doc = installFakeDocument();
    const store: Record<string, string> = { 'lightink.reader.flow.layout': 'paginated' };
    const root = document.createElement('div') as unknown as HTMLElement;
    const shell = createAppShell(
      root,
      {
        ...stubActions(),
        getWorkspaceMode: () => 'editor',
        getWorkspaceSnapshot: () => ({ mode: 'editor', surface: 'editor' }),
        getReadingLayout: () => 'scroll',
      },
      {
        shortcutBindings: () => [],
        storage: {
          getItem: (key) => store[key] ?? null,
          setItem: (key, value) => {
            store[key] = value;
          },
        },
      },
    );
    const fakeRoot = root as unknown as FakeEl;
    const editor = fakeRoot.querySelector('#lightink-editor-area');
    const reader = document.createElement('div') as unknown as FakeEl;
    reader.className = 'lightink-reader';
    const pages = document.createElement('div') as unknown as FakeEl;
    pages.className = 'lightink-reader-pages';
    pages.dataset.readerFormat = 'pdf';
    pages.dataset.readerActive = 'true';
    pages.dataset.comicReader = 'true';
    reader.appendChild(pages);
    editor?.appendChild(reader);
    doc.documentElement.dataset.readingLayout = 'paginated';
    doc.documentElement.dataset.workspaceMode = 'reader';
    doc.documentElement.classList.toggle('is-paginated', true);

    shell.applyWorkspace({ mode: 'editor', surface: 'editor' });
    expect(reader.dataset.readingLayout).toBe('scroll');
    expect(doc.documentElement.dataset.readingLayout).toBe('scroll');
    expect(doc.documentElement.dataset.workspaceMode).toBe('editor');
    expect(doc.documentElement.classList.contains('is-paginated')).toBe(false);
    expect(store['lightink.reader.flow.layout']).toBe('paginated');
    shell.destroy();
  });

  it('R2：帮助菜单含 使用指南/快捷键速查/关于 + 语言切换（zh/en 标签齐备）', () => {
    for (const locale of ['en', 'zh-CN'] as const) {
      const help = buildMenus({
        ...stubActions(),
        getLocale: () => locale,
        t: (key: MessageKey) => translate(locale, key),
      }).find((m) => m.id === 'help');
      const ids = help?.items.filter((i) => i.separator !== true).map((i) => i.id);
      expect(ids).toEqual([
        'help-onboarding',
        'help-guide',
        'help-cheatsheet',
        'help-about',
        'help-lang-en',
        'help-lang-zh',
      ]);
      const labelOf = (id: string): string => {
        const item = help?.items.find((i) => i.id === id);
        return typeof item?.label === 'function' ? item.label() : String(item?.label);
      };
      expect(labelOf('help-guide')).toBe(translate(locale, 'help.guide'));
      expect(labelOf('help-guide')).toMatch(locale === 'zh-CN' ? /使用指南/ : /Usage Guide/);
      expect(labelOf('help-about')).toBe(translate(locale, 'help.about'));
      expect(labelOf('help-about')).toMatch(locale === 'zh-CN' ? /^关于$/ : /^About$/);
      // 快捷键速查与语言切换保留（R2 不回退既有入口）。
      expect(labelOf('help-cheatsheet')).toBe(translate(locale, 'help.cheatsheet'));
    }
  });

  it('R2：使用指南/关于菜单项派发 document 事件（对话框由 main.ts 挂载）', () => {
    const doc = installFakeDocument();
    const seen: string[] = [];
    doc.addEventListener(OPEN_HELP_GUIDE_EVENT, () => seen.push(OPEN_HELP_GUIDE_EVENT));
    doc.addEventListener(OPEN_ABOUT_EVENT, () => seen.push(OPEN_ABOUT_EVENT));
    const help = buildMenus(stubActions()).find((m) => m.id === 'help');
    help?.items.find((i) => i.id === 'help-guide')!.action();
    help?.items.find((i) => i.id === 'help-about')!.action();
    expect(seen).toEqual([OPEN_HELP_GUIDE_EVENT, OPEN_ABOUT_EVENT]);
    restoreDocument();
  });
});

describe('buildRecentsMenuItems（R12 最近打开子菜单）', () => {
  it('路径拆分为文件名 + 目录（兼容 / 与 \\）', () => {
    expect(pathBaseName('C:\\docs\\笔记.md')).toBe('笔记.md');
    expect(pathBaseName('/home/u/a.md')).toBe('a.md');
    expect(pathDirName('C:\\docs\\笔记.md')).toBe('C:\\docs');
    expect(pathDirName('/home/u/a.md')).toBe('/home/u');
    // 无目录段 → 空串（description 不渲染）。
    expect(pathDirName('a.md')).toBe('');
  });

  it('abbreviatePath keeps root + last segments without RTL mangling', () => {
    expect(abbreviatePath('C:\\docs')).toBe('C:\\docs');
    expect(
      abbreviatePath(
        'C:\\Users\\12976\\project\\LightInk\\docs\\requirements',
        42,
      ),
    ).toMatch(/^C:\\…\\/);
    expect(abbreviatePath('short/path', 42)).toBe('short/path');
  });

  it('空列表返回占位禁用项', () => {
    const items = buildRecentsMenuItems([], { open: () => undefined, clear: () => undefined });
    expect(items).toHaveLength(1);
    expect(items[0].id).toBe('recents-empty');
    expect(items[0].enabled?.()).toBe(false);
  });

  it('每项 = 文件名 + 次行目录 + 完整路径 title；末尾接清空入口', () => {
    const opened: string[] = [];
    let cleared = 0;
    const items = buildRecentsMenuItems(['C:\\docs\\a.md', '/home/u/b.md'], {
      open: (p) => opened.push(p),
      clear: () => {
        cleared += 1;
      },
    });
    expect(items.map((i) => i.id)).toEqual(['recent-0', 'recent-1', 'recents-sep', 'recents-clear']);
    expect(items[0].label).toBe('a.md');
    expect(items[0].description).toBe('C:\\docs');
    expect(items[0].title).toBe('C:\\docs\\a.md');
    expect(items[0].hint).toBeUndefined();
    expect(items[1].label).toBe('b.md');
    expect(items[1].description).toBe('/home/u');
    expect(items[2].separator).toBe(true);
    items[0].action();
    items[3].action();
    expect(opened).toEqual(['C:\\docs\\a.md']);
    expect(cleared).toBe(1);
  });
});

describe('nested chrome radii in editor shell CSS', () => {
  const themeCss = readFileSync(new URL('../theme.css', import.meta.url), 'utf-8');
  const titlebarCss = readFileSync(new URL('../window-titlebar.css', import.meta.url), 'utf-8');

  function cssBlock(css: string, selector: string): string {
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const re = /([^{}]+)\{([^{}]*)\}/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(stripped))) {
      if (match[1].replace(/\s+/g, ' ').trim() === selector) {
        return match[2];
      }
    }
    throw new Error(`missing CSS block ${selector}`);
  }

  it('keeps toolbar, tabbar track, and status bar outer edges square', () => {
    expect(cssBlock(themeCss, '#lightink-toolbar')).toMatch(/border-radius:\s*0/);
    expect(cssBlock(themeCss, '#lightink-tabbar')).toMatch(/border-radius:\s*0/);
    expect(cssBlock(themeCss, '.lightink-status-bar')).toMatch(/border-radius:\s*0/);
  });

  it('renders tabs as slightly rounded document chips, not pills', () => {
    const tab = cssBlock(themeCss, '.lightink-tab');
    expect(tab).toMatch(/border-radius:\s*var\(--lightink-radius-control\)/);
    expect(tab).not.toMatch(/999px/);
    expect(themeCss).toMatch(/#lightink-chrome-host:not\(\.is-menu-revealed\) \+ \.lightink-tabs-host\.is-tabs-revealed\s*\{[^}]*padding-right:[^;]*--lightink-titlebar-caption/);
    expect(tab).toMatch(/max-width:\s*14rem/);
    const close = cssBlock(themeCss, '.lightink-tab-close');
    expect(close).toMatch(/width:\s*24px/);
    expect(close).toMatch(/height:\s*24px/);
    expect(cssBlock(themeCss, '#lightink-tabbar')).toMatch(/overflow-x:\s*auto/);
    expect(themeCss).toMatch(
      /#app\.is-workspace-editor #lightink-toolbar\s*\{[^}]*padding-right:\s*calc\(var\(--lightink-titlebar-caption/,
    );
  });

  it('consumes nested radius tokens for menus, dialogs, buttons, inputs, and caption chips', () => {
    expect(cssBlock(themeCss, '.lightink-menu-panel')).toMatch(
      /border-radius:\s*var\(--lightink-radius-panel\)/,
    );
    expect(cssBlock(themeCss, '.lightink-context-menu')).toMatch(
      /border-radius:\s*var\(--lightink-radius-panel\)/,
    );
    expect(cssBlock(themeCss, '.lightink-modal-dialog')).toMatch(
      /border-radius:\s*var\(--lightink-radius-dialog\)/,
    );
    expect(cssBlock(themeCss, '.lightink-modal-btn')).toMatch(
      /border-radius:\s*var\(--lightink-radius-control\)/,
    );
    const outlineCss = readFileSync(new URL('../../outline/outline.css', import.meta.url), 'utf-8');
    expect(cssBlock(outlineCss, '#lightink-outline-sidebar .lightink-outline-search')).toMatch(
      /border-radius:\s*var\(--lightink-radius-control\)/,
    );
    expect(titlebarCss).toMatch(
      /\.lightink-window-caption\s*\{[^}]*border-radius:\s*var\(--lightink-radius-control\)/,
    );
  });
});

const CAPTION_PAD_RIGHT = 'calc(var(--lightink-titlebar-caption, 36px) * 3 + 16px)';
const LEADING_PAD_LEFT = 'calc(var(--lightink-titlebar-leading, 0px) + 8px)';

describe('chrome-shell five-bar inset and desktop density', () => {
  const themeCss = readFileSync(new URL('../theme.css', import.meta.url), 'utf-8');
  const libraryCss = readFileSync(new URL('../../library/library.css', import.meta.url), 'utf-8');
  const readerCss = readFileSync(new URL('../../reader/reader.css', import.meta.url), 'utf-8');

  it('reserves the native caption area on every desktop workspace', () => {
    expect(themeCss).toContain(CAPTION_PAD_RIGHT);
    expect(libraryCss).toContain('calc(var(--lightink-titlebar-caption, 36px) * 3 + 28px)');
    expect(readerCss).toContain(CAPTION_PAD_RIGHT);
    expect(themeCss).toMatch(
      /#app\.is-workspace-editor #lightink-toolbar\s*\{[^}]*padding-right:\s*calc\(var\(--lightink-titlebar-caption, 36px\) \* 3 \+ 16px\)/,
    );
    expect(libraryCss).toMatch(
      /\.lightink-library-header\s*\{[^}]*padding-right:\s*calc\(var\(--lightink-titlebar-caption, 36px\) \* 3 \+ var\(--lightink-space-5, 24px\)\)/,
    );
    expect(readerCss).toMatch(
      /\.lightink-reader-chrome-bar\s*\{[^}]*padding:[^;]*calc\(var\(--lightink-titlebar-caption, 36px\) \* 3 \+ 16px\)/,
    );
    expect(readerCss).toMatch(
      /\.lightink-reader-comic-topbar\s*\{[^}]*padding:[^;]*calc\(var\(--lightink-titlebar-caption, 36px\) \* 3 \+ 16px\)/,
    );
    expect(`${themeCss}\n${libraryCss}\n${readerCss}`).not.toMatch(
      /--lightink-titlebar-caption,\s*32px/,
    );
    expect(`${libraryCss}\n${readerCss}`).not.toMatch(/\* 3 \+ (?:20px|1\.25rem|36px)/);
  });

  it('reserves space for Mac traffic lights without doubling the inset when the rail collapses', () => {
    expect(themeCss).toContain(LEADING_PAD_LEFT);
    expect(libraryCss).toMatch(/\[data-library-nav-collapsed='true'\] \.lightink-library-header\s*\{[^}]*padding-left:\s*var\(--lightink-titlebar-leading, 78px\)/);
    expect(readerCss).toContain(LEADING_PAD_LEFT);
    expect(themeCss).toMatch(
      /#app\.is-workspace-editor #lightink-toolbar\s*\{[^}]*padding-left:\s*calc\(var\(--lightink-titlebar-leading, 0px\) \+ 8px\)/,
    );
    expect(libraryCss).toMatch(
      /\.lightink-library-brand\s*\{[^}]*padding-left:\s*calc\(var\(--lightink-titlebar-leading, 78px\) \+ 8px\)/,
    );
    expect(readerCss).toMatch(
      /\.lightink-reader-chrome-bar\s*\{[^}]*padding:[^;]*calc\(var\(--lightink-titlebar-leading, 0px\) \+ 8px\)/,
    );
    expect(readerCss).toMatch(
      /\.lightink-reader-comic-topbar\s*\{[^}]*padding:[^;]*calc\(var\(--lightink-titlebar-leading, 0px\) \+ 8px\)/,
    );
    expect(themeCss).toMatch(
      /html\[data-platform='mac'\] #app\.is-workspace-editor #lightink-toolbar\s*\{[^}]*padding-right:\s*8px/,
    );
    expect(themeCss).toMatch(
      /html\[data-platform='mac'\] #lightink-chrome-host:not\(\.is-menu-revealed\) \+ \.lightink-tabs-host\.is-tabs-revealed\s*\{[^}]*padding-right:\s*8px/,
    );
    expect(themeCss).toMatch(
      /html\[data-platform='mac'\] #app\.is-workspace-editor #lightink-toolbar\s*\{[^}]*min-height:\s*var\(--lightink-titlebar-height\)/,
    );
    expect(libraryCss).toMatch(
      /html\[data-platform='mac'\] \.lightink-library-header\s*\{[^}]*padding-right:\s*var\(--lightink-space-5, 24px\)/,
    );
    expect(readerCss).toMatch(
      /html\[data-platform='mac'\] \.lightink-reader-chrome-bar,\s*html\[data-platform='mac'\] \.lightink-reader-comic-topbar\s*\{[^}]*padding-right:\s*8px/,
    );
  });

  it('keeps desktop commands at ≥32px and shelf nav/heading at 26px', () => {
    expect(themeCss).toMatch(/\.lightink-command\s*\{[^}]*min-height:\s*32px/);
    expect(themeCss).toMatch(/\.lightink-menu-trigger\s*\{[^}]*min-height:\s*32px/);
    expect(themeCss).toMatch(/\.lightink-workspace-travel\s*\{[^}]*min-height:\s*32px/);
    expect(libraryCss).toMatch(
      /\.lightink-library-nav-item,\s*\.lightink-library-source,\s*\.lightink-library-group,\s*\.lightink-library-smart-group\s*\{[^}]*min-height:\s*26px/,
    );
    expect(libraryCss).toMatch(/\.lightink-library-pane-heading\s*\{[^}]*min-height:\s*26px/);
    expect(libraryCss).not.toMatch(/\.lightink-library-pane-heading\s*\{[^}]*min-height:\s*28px/);
    expect(libraryCss).not.toMatch(
      /\.lightink-library-nav-item,\s*\.lightink-library-source,\s*\.lightink-library-group,\s*\.lightink-library-smart-group\s*\{[^}]*min-height:\s*32px/,
    );
    for (const selector of [
      '.lightink-library-group-toggle',
      '.lightink-library-section-filter-clear',
    ]) {
      expect(libraryCss).toMatch(
        new RegExp(`${selector.replace(/\./g, '\\.')}\\s*\\{[^}]*width:\\s*24px`),
      );
      expect(libraryCss).toMatch(
        new RegExp(`${selector.replace(/\./g, '\\.')}\\s*\\{[^}]*min-width:\\s*24px`),
      );
      expect(libraryCss).toMatch(
        new RegExp(`${selector.replace(/\./g, '\\.')}\\s*\\{[^}]*min-height:\\s*24px`),
      );
    }
  });
});

describe('File→退出（R14 无退出死角降级出口）', () => {
  it('renders the exit item with the boss-key-2 accelerator when onQuit is wired (desktop)', () => {
    const menus = buildMenus({
      ...stubActions(),
      onQuit: () => undefined,
      getQuitAccelerator: () => 'Alt+X',
    });
    const file = menus.find((m) => m.id === 'file');
    const item = file?.items.find((i) => i.id === 'file-quit');
    expect(item).toBeDefined();
    const label = typeof item?.label === 'function' ? item!.label!() : item?.label;
    expect(label).toMatch(/退出|file\.quit/);
    expect(item?.shortcut).toBe('Alt+X');
    expect(item?.separator).not.toBe(true);
  });

  it('routes the exit action through the injected onQuit (conceal-quit orchestration)', () => {
    const onQuit = vi.fn();
    const menus = buildMenus({ ...stubActions(), onQuit });
    const item = menus
      .find((m) => m.id === 'file')
      ?.items.find((i) => i.id === 'file-quit');
    expect(item).toBeDefined();
    item!.action!();
    expect(onQuit).toHaveBeenCalledOnce();
  });

  it('omits the exit item entirely when onQuit is absent (Android R12 / browser preview)', () => {
    const menus = buildMenus(stubActions());
    const file = menus.find((m) => m.id === 'file');
    expect(file?.items.some((i) => i.id === 'file-quit')).toBe(false);
    expect(file?.items.some((i) => i.id === 'file-sep-exit')).toBe(false);
  });
});

describe('Markdown editor quick affordances (+ new tab, Ctrl+H replace, source checkmark)', () => {
  afterEach(() => {
    restoreDocument();
  });

  it('renders a + new-tab button in #lightink-tabbar that triggers onNew', () => {
    installFakeDocument();
    const root = document.createElement('div') as unknown as HTMLElement;
    const onNew = vi.fn();
    const shell = createAppShell(
      root,
      { ...stubActions(), onNew },
      { shortcutBindings: () => [], storage: null, initialPinPrefs: { menu: true, tabs: true } },
    );
    shell.renderTabBar([{ id: 'tab-1', title: 'notes.md', dirty: false }], 'tab-1', {
      onSwitch: () => undefined,
      onClose: () => undefined,
    });
    const newBtn = (root as unknown as FakeEl).querySelector('#lightink-tab-new');
    expect(newBtn).not.toBeNull();
    newBtn?.click();
    expect(onNew).toHaveBeenCalledOnce();
  });

  it('exposes Edit → Replace… (Ctrl+H) on Markdown tabs and omits it on read-only Reader tabs', () => {
    const onReplace = vi.fn();
    const mdMenus = buildMenus({
      ...stubActions(),
      activeTabKind: () => 'markdown',
      onReplace,
    });
    const editItem = mdMenus.find((m) => m.id === 'edit')?.items.find((i) => i.id === 'edit-replace');
    expect(editItem).toBeDefined();
    expect(editItem?.shortcut).toBe('Ctrl+H');
    editItem?.action();
    expect(onReplace).toHaveBeenCalledOnce();

    const readerMenus = buildMenus({
      ...stubActions(),
      activeTabKind: () => 'reader',
      onReplace,
    });
    expect(readerMenus.find((m) => m.id === 'edit')?.items.some((i) => i.id === 'edit-replace')).toBe(
      false,
    );
  });

  it('offers reversible focus writing only for desktop writers', () => {
    let active = false;
    const actions = {
      ...stubActions(),
      onToggleFocusWriting: () => { active = !active; },
      isFocusWriting: () => active,
    };
    const entry = (source: AppShellActions) => buildMenus(source)
      .find((m) => m.id === 'view')?.items.find((i) => i.id === 'view-focus-writing');
    const item = entry(actions);
    expect(typeof item?.label === 'function' && item.label()).toBe('view.focusWriting');
    item?.action();
    expect(typeof item?.label === 'function' && item.label()).toBe('view.exitFocusWriting');
    expect(entry({ ...actions, activeTabKind: () => 'reader' })).toBeUndefined();
    expect(entry({ ...actions, isEditorEntrySuppressed: () => true })).toBeUndefined();
  });

  it('marks View → Source Mode with ✓ when isSourceModeActive returns true', () => {
    const menus = buildMenus({
      ...stubActions(),
      isSourceModeActive: () => true,
    });
    const item = menus.find((m) => m.id === 'view')?.items.find((i) => i.id === 'view-source-mode');
    const label = typeof item?.label === 'function' ? item.label() : item?.label;
    expect(label).toBe('✓ view.sourceMode');
  });
});

describe('first-paint shell CSS, display-scale fidelity, and tabbar polish (R8)', () => {
  const themeCss = readFileSync(new URL('../theme.css', import.meta.url), 'utf-8');
  const tabbarCss = readFileSync(new URL('../tabbar.css', import.meta.url), 'utf-8');

  it('ships status bar actions, editor empty state, and versions diff styles in first-paint theme.css', () => {
    expect(themeCss).toMatch(/\.lightink-status-save\[data-clickable='true'\]\s*\{/);
    expect(themeCss).toMatch(/\.lightink-status-mode\s*\{/);
    expect(themeCss).toMatch(/\.lightink-status-counts\[data-has-selection='true'\]\s*\{/);
    expect(themeCss).toMatch(/\.lightink-editor-empty\s*\{/);
    expect(themeCss).toMatch(/\.lightink-editor-empty__card\s*\{/);
    expect(themeCss).toMatch(/\.lightink-versions-preview-pane\s*\{/);
  });

  it('preserves data-display body font scaling and drops undefined tokens and heavy chrome paint', () => {
    expect(themeCss).not.toContain('--lightink-type-ui');
    expect(themeCss).not.toMatch(/background-attachment:\s*fixed/);
    expect(themeCss).not.toContain('feTurbulence');
    // No late hardcoded body { font-size: 13.5px } overriding html[data-display].
    const bodyBlocks = [...themeCss.matchAll(/(?:^|\n)body\s*\{([^}]*)\}/g)].map((m) => m[1] ?? '');
    expect(bodyBlocks.length).toBeGreaterThan(0);
    for (const bodyBlock of bodyBlocks) {
      expect(bodyBlock).not.toMatch(/font-size:\s*13\.5px/);
    }
    // Opaque menus should not carry redundant backdrop-filter.
    const menuBlock =
      /\.lightink-menu-panel,\s*\.lightink-menu-flyout,\s*\.lightink-context-menu\s*\{([^}]*)\}/.exec(
        themeCss,
      )?.[1] ?? '';
    expect(menuBlock).toMatch(/border-radius:\s*var\(--lightink-radius-panel/);
    expect(menuBlock).not.toMatch(/backdrop-filter/);
  });

  it('gives tab-new a 32px hit area, narrows desktop tab-close bleed, and adds tabbar overflow fades', () => {
    expect(tabbarCss).toMatch(/\.lightink-tab-new\s*\{[^}]*width:\s*32px[^}]*height:\s*32px/);
    expect(tabbarCss).toMatch(
      /html:not\(\[data-android\]\):not\(\[data-touch-primary\]\)\s*\.lightink-tab-close::after\s*\{[^}]*inset:\s*-3px\s+-2px/,
    );
    expect(tabbarCss).toMatch(
      /#lightink-tabbar\s*\{[^}]*background-attachment:\s*local,\s*local,\s*scroll,\s*scroll/,
    );
  });
});

describe('command palette trigger & openCheatsheet exposure (R6)', () => {
  afterEach(() => {
    restoreDocument();
  });

  it('exposes View → Command Palette and toolbar trigger when onOpenCommandPalette is wired', () => {
    installFakeDocument();
    const onOpenCommandPalette = vi.fn();
    const menus = buildMenus({
      ...stubActions(),
      onOpenCommandPalette,
    });
    const view = menus.find((m) => m.id === 'view');
    const item = view?.items.find((i) => i.id === 'view-command-palette');
    expect(item).toBeDefined();
    expect(item?.shortcut).toBe('Ctrl+Shift+P');
    item!.action();
    expect(onOpenCommandPalette).toHaveBeenCalledTimes(1);

    // Omitted when callback is absent (preserves existing menu contract).
    const defaultView = buildMenus(stubActions()).find((m) => m.id === 'view');
    expect(defaultView?.items.some((i) => i.id === 'view-command-palette')).toBe(false);

    const root = document.createElement('div') as unknown as HTMLElement;
    const shell = createAppShell(
      root,
      {
        ...stubActions(),
        onOpenCommandPalette,
        getWorkspaceSnapshot: () => ({ mode: 'editor', surface: 'editor' }),
      },
      { shortcutBindings: () => [], storage: null },
    );
    const trigger = (root as unknown as FakeEl).querySelector('#lightink-command-palette-trigger');
    expect(trigger).not.toBeNull();
    expect(trigger?.hidden).toBe(false);
    trigger?.click();
    expect(onOpenCommandPalette).toHaveBeenCalledTimes(2);

    shell.applyWorkspace({ mode: 'reader', surface: 'shelf' });
    expect(trigger?.hidden).toBe(true);
    shell.destroy();
  });

  it('exposes openCheatsheet() on AppShell and refuses to stack over an existing modal', () => {
    const doc = installFakeDocument();
    const root = document.createElement('div') as unknown as HTMLElement;
    const shell = createAppShell(
      root,
      stubActions(),
      {
        shortcutBindings: () => [{ label: 'Quick Switcher', shortcut: 'Ctrl+P' }],
        storage: null,
      },
    );

    shell.openCheatsheet();
    const overlays = doc.querySelectorAll('.lightink-modal-overlay');
    expect(overlays).toHaveLength(1);
    expect(overlays[0]!.textContent).toContain('Quick Switcher');
    expect(overlays[0]!.textContent).toContain('Ctrl+P');

    // Calling again while already open must not stack a second modal overlay.
    shell.openCheatsheet();
    expect(doc.querySelectorAll('.lightink-modal-overlay')).toHaveLength(1);
    shell.destroy();
  });

  it('guards Ctrl+M reader layout shortcut against IME composition and active modal overlays', () => {
    const doc = installFakeDocument();
    const onSetReaderFlowLayout = vi.fn();
    const root = document.createElement('div') as unknown as HTMLElement;
    const shell = createAppShell(
      root,
      {
        ...stubActions(),
        getWorkspaceMode: () => 'reader',
        getWorkspaceSnapshot: () => ({ mode: 'reader', surface: 'reader' }),
        onSetReaderFlowLayout,
      },
      { shortcutBindings: () => [], storage: null },
    );

    const makeCtrlM = (extra: Record<string, unknown> = {}) => {
      let prevented = false;
      let stopped = false;
      const ev = {
        type: 'keydown',
        key: 'm',
        ctrlKey: true,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        target: null,
        preventDefault() {
          prevented = true;
        },
        stopImmediatePropagation() {
          stopped = true;
        },
        ...extra,
      };
      return {
        ev,
        isPrevented: () => prevented,
        isStopped: () => stopped,
      };
    };

    // 1. IME isComposing: true -> ignored
    const ime1 = makeCtrlM({ isComposing: true });
    doc.dispatchEvent(ime1.ev);
    expect(onSetReaderFlowLayout).not.toHaveBeenCalled();
    expect(ime1.isPrevented()).toBe(false);

    // 2. IME keyCode: 229 -> ignored
    const ime2 = makeCtrlM({ keyCode: 229 });
    doc.dispatchEvent(ime2.ev);
    expect(onSetReaderFlowLayout).not.toHaveBeenCalled();
    expect(ime2.isPrevented()).toBe(false);

    // 3. Active modal overlay -> ignored
    const overlay = doc.createElement('div');
    overlay.className = 'lightink-modal-overlay';
    doc.body.appendChild(overlay);
    const underModal = makeCtrlM();
    doc.dispatchEvent(underModal.ev);
    expect(onSetReaderFlowLayout).not.toHaveBeenCalled();
    expect(underModal.isPrevented()).toBe(false);

    // 4. After modal closes -> Ctrl+M toggles reader layout normally
    overlay.remove();
    const normal = makeCtrlM();
    doc.dispatchEvent(normal.ev);
    expect(onSetReaderFlowLayout).toHaveBeenCalledTimes(1);
    expect(normal.isPrevented()).toBe(true);
    expect(normal.isStopped()).toBe(true);

    shell.destroy();
  });
});
