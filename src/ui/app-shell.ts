/**
 * `app-shell` — 沉浸写作外壳：默认隐藏菜单与标签 chrome，边缘/快捷键按需唤出；
 * 大纲槽位 + 编辑区仍由既有接线驱动。
 *
 * 顶部为下拉菜单（文件/编辑/插入/视图/帮助），菜单项标注快捷键。
 * 插入菜单与斜杠命令共用 `insert-commands` 元素目录。
 * 帮助菜单的快捷键速查动态读取快捷键注册表；使用指南/关于经 document
 * 事件交 main.ts 挂载对话框（同上手引导先例）。
 */

import { createIcon } from './icons.js';
import type { InsertElementId } from '../editor/insert-commands.js';
import { ASSISTANT_AI_CONFIGURED_EVENT } from '../assistant/assistant-error.js';
import { OPEN_ONBOARDING_EVENT } from '../library/onboarding-guide.js';
import { INSERT_ELEMENTS } from '../editor/insert-commands.js';
import type { MessageKey } from '../i18n/messages.js';
import {
  applyMarkdownDocumentLayout,
  applyReaderDocumentLayout,
  applyReaderLayout,
  DEFAULT_READER_FLOW_LAYOUT,
  loadReaderLayout,
  saveReaderLayout,
  toggleReaderFlowLayout,
  type ReaderFlowLayout,
} from '../reader/reader-layout.js';
import {
  applyReaderTheme,
  loadReaderTheme,
} from '../reader/reader-theme.js';
import {
  applyReaderTypography,
  defaultReaderTypography,
  loadReaderTypography,
  nextReaderFontScaleStep,
  readerFontSizeLabel,
  normalizeReaderTypography,
  READER_FONT_FAMILY_PRESETS,
  saveReaderTypography,
  type ReaderFontFamilyPreset,
  type ReaderTypography,
} from '../reader/reader-typography.js';
import { BUILTIN_THEMES, type BuiltinThemeId } from '../theme/theme-service.js';
import { OPEN_ABOUT_EVENT } from './about-dialog.js';
import { createChromeController, type ChromeController } from './chrome-controller.js';
import {
  loadChromePinPrefs,
  saveChromePinPrefs,
  type ChromePinPrefs,
  type StorageLike,
} from './chrome-prefs.js';
import { groupShortcuts, renderCheatsheet, type CheatBinding } from './help-cheatsheet.js';
import { OPEN_HELP_GUIDE_EVENT } from './help-guide.js';
import { createMenuBar, type Menu, type MenuItem } from './menus.js';
import {
  adoptDialogSurfaceTheme,
  inferDialogThemeHost,
} from './confirm-dialog.js';
import { labelModal, mountModalFocus } from './modal-focus.js';
import {
  hasActiveModalOverlay,
  isImeComposing,
  isModalTarget,
  matchEvent,
} from './shortcuts.js';
import { createWindowTitlebar, type WindowTitlebar } from './window-titlebar.js';
import { isTouchPrimary } from './mobile-platform.js';
import {
  applyWorkspaceSurface,
  resolveWorkspaceSurface,
  type WorkspaceMode,
  type WorkspaceSnapshot,
} from './workspace-mode.js';

const READER_FONT_PRESETS = Object.keys(
  READER_FONT_FAMILY_PRESETS,
) as ReaderFontFamilyPreset[];

const READER_LINE_HEIGHTS = [1.5, 1.65, 1.8, 2] as const;
const READER_MEASURE_REMS = [16, 18, 22, 26, 32] as const;

function dispatchReaderPrefEvent(name: string, detail: unknown): void {
  if (typeof document === 'undefined' || typeof CustomEvent !== 'function') {
    return;
  }
  if (typeof document.dispatchEvent !== 'function') {
    return;
  }
  document.dispatchEvent(new CustomEvent(name, { detail }));
}

function canSetCssVars(target: { style: { setProperty?: unknown } }): boolean {
  return typeof target.style.setProperty === 'function';
}

function elementParent(node: HTMLElement): HTMLElement | null {
  const parentElement = (node as { parentElement?: HTMLElement | null }).parentElement;
  if (parentElement != null) {
    return parentElement;
  }
  const fakeParent = (node as unknown as { parent?: HTMLElement | null }).parent;
  return fakeParent ?? null;
}

function owningTabHost(host: HTMLElement): HTMLElement | null {
  const closest = (host as { closest?: (selector: string) => HTMLElement | null }).closest;
  if (typeof closest === 'function') {
    try {
      return closest.call(host, '.lightink-tab-host');
    } catch {
      /* FakeEl used by app-shell tests has no closest. */
    }
  }
  let node: HTMLElement | null = host;
  while (node !== null) {
    if (node.classList.contains('lightink-tab-host')) {
      return node;
    }
    if (node.id === 'lightink-editor-area') {
      return null;
    }
    node = elementParent(node);
  }
  return null;
}

function nodeIsDisplayed(node: HTMLElement): boolean {
  if (node.hidden) {
    return false;
  }
  return node.style.display !== 'none';
}

function readerHostIsVisible(host: HTMLElement): boolean {
  if (!nodeIsDisplayed(host)) {
    return false;
  }
  const tabHost = owningTabHost(host);
  return tabHost === null || nodeIsDisplayed(tabHost);
}

function readerHostShowsLivePdf(host: HTMLElement): boolean {
  if (typeof host.querySelector !== 'function') {
    return false;
  }
  const pages = host.querySelector('.lightink-reader-pages');
  if (pages === null) {
    return false;
  }
  const dataset = (pages as HTMLElement).dataset;
  return dataset.readerFormat === 'pdf' && dataset.readerActive === 'true';
}

function anyVisibleLivePdf(): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  return collectReaderHosts(document).some(
    (host) => readerHostIsVisible(host) && readerHostShowsLivePdf(host),
  );
}

function applyReaderShellChrome(
  target: HTMLElement,
  layout: ReaderFlowLayout,
  prefs: ReaderTypography,
  storage?: StorageLike | null,
): void {
  // 直播 PDF 不套 EPUB 翻页值；存储键仍可改，回到 PDF 时忽略 paginated。
  applyReaderLayout(target, readerHostShowsLivePdf(target) ? 'scroll' : layout);
  target.dataset.readerFlowLayout = layout;
  if (canSetCssVars(target)) {
    applyReaderTypography(target, prefs);
    applyReaderTheme(target, loadReaderTheme(storage));
  }
}

function collectReaderHosts(primary: ParentNode): HTMLElement[] {
  const hosts: HTMLElement[] = [];
  const seen = new Set<HTMLElement>();
  const scan = (node: ParentNode): void => {
    if (typeof node.querySelectorAll !== 'function') {
      return;
    }
    for (const el of Array.from(node.querySelectorAll('.lightink-reader'))) {
      if (seen.has(el as HTMLElement)) {
        continue;
      }
      seen.add(el as HTMLElement);
      hosts.push(el as HTMLElement);
    }
  };
  scan(primary);
  if (typeof document !== 'undefined' && document !== primary) {
    scan(document);
  }
  return hosts;
}

export interface ShellTabInfo {
  id: string;
  title: string;
  dirty: boolean;
}

export interface TabBarCallbacks {
  onSwitch(id: string): void;
  onClose(id: string): void;
}

export interface AppShellActions {
  // 文件
  onNew(): void;
  onOpen(): void;
  /**
   * File → Library fallback. Must not toggle the shelf back to the editor;
   * prefer `onEnterReaderHome` (always lands on the cover wall).
   */
  onToggleLibrary?(): void;
  /** Session workspace; defaults to editor. Owned by workspace-mode. */
  getWorkspaceMode?(): WorkspaceMode;
  /** Current mode + surface snapshot for chrome dataset. */
  getWorkspaceSnapshot?(): Pick<WorkspaceSnapshot, 'mode' | 'surface'>;
  /** View menu fallback when the dedicated travel actions are omitted. */
  onSetWorkspaceMode?(mode: WorkspaceMode): void;
  /** Shelf labeled「编辑」: enter the editor workspace. */
  onEnterEditor?(): void;
  /**
   * Android 阅读侧裁剪（R6）：true 时抑制全部编辑器入口——View 菜单
   * 「编辑」项不渲染、书架「编辑」travel 按钮不挂载。由 main 以
   * `mobile-platform.isAndroidApp` 接线；缺省 false，桌面逐字节不变。
   */
  isEditorEntrySuppressed?(): boolean;
  /** Editor labeled「阅读/书架」: always land on the shelf cover wall. */
  onEnterReaderHome?(): void;
  /** R3：编辑器 chrome 助手入口。缺省（Android/未接线）不渲染按钮；提供时
   * 点击唤起编辑器助手（无活动文档由宿主空操作，按钮同时随活动文档显隐）。
   */
  onOpenAssistant?(): void;
  /** R6：打开全局命令面板（缺省时不渲染菜单/顶栏入口，保持既有测试契约）。 */
  onOpenCommandPalette?(): void;
  /** R2：从编辑器顶栏一步进入统一设置中心（缺省时不渲染，由主入口接线）。 */
  onOpenSettings?(): void;
  /** Saved provider readiness; unconfigured state stays gently visible and guides setup (R3). */
  fetchAssistantConfigured?(): Promise<boolean>;
  /** True when reader workspace is showing an open book, not the shelf. */
  isReaderBookOpen?(): boolean;
  /** R12：列出最近打开文件路径（MRU 序）。 */
  listRecents(): Promise<string[]>;
  /** R12：打开某个最近文件；返回是否成功打开（false=文件缺失等）。 */
  openRecent(path: string): Promise<boolean>;
  /** R12：清空最近打开列表。 */
  clearRecents(): Promise<void>;
  /** R13：打开活动文件版本历史弹层。 */
  onShowVersions(): void;
  /** R13：是否存在已保存的活动文件（决定「版本历史」是否可用）。 */
  hasActiveFile(): boolean;
  onSave(): void;
  onSaveAs(): void;
  /** 将当前已保存 Markdown 加入同步空间并切换到受管副本。 */
  onJoinSyncSpace?(): void;
  canJoinSyncSpace?(): boolean;
  /** 打开 WebDAV 同步状态、配置和冲突面板。 */
  onOpenSyncPanel?(): void;
  /**
   * R14：切换自动保存开关。可选——测试 stub 可省略（菜单动作空操作）。
   * 实现方负责持久化偏好（lightink.autosave.enabled，默认关）。
   */
  onToggleAutosave?(): void;
  /** R14：自动保存当前是否开启（文件菜单勾选标记）。 */
  isAutosaveEnabled?(): boolean;
  onExportHtml(): void;
  onExportPdf(): void;
  /**
   * R14 降级退出：File→退出（仅桌面接线；Android R12 不注入即不渲染）。
   * 修复「托盘不可用 + 老板键注册失败时无任何退出路径」的死角；action 走
   * conceal-quit.requestQuit（与老板键 2/托盘菜单退出同一编排）。
   */
  onQuit?(): void;
  /** 退出项的快捷键提示（跟随老板键 2 当前组合；缺省不显示）。 */
  getQuitAccelerator?(): string;
  // 编辑
  onUndo(): void;
  onRedo(): void;
  onCut(): void;
  onCopy(): void;
  onPaste(): void;
  /**
   * T6/R10：全选当前文档内容（双模式：WYSIWYG 渐进式 / 源码 textarea）。
   * 可选——测试 stub 可省略（菜单动作空操作）。
   */
  onSelectAll?(): void;
  /** T6/R10：是否有活动文档（编辑菜单「全选」启用判定，含未保存新标签）。 */
  hasActiveDocument?(): boolean;
  /**
   * T4/R2：打开查找替换面板。可选——测试 stub 可省略（菜单动作空操作）。
   * 无活动标签时实现方自行空操作。
   */
  onFind?(): void;
  /** 打开查找替换面板并展开替换行（Ctrl+H / 编辑 → 替换…）。 */
  onReplace?(): void;
  /** 当前活动 Markdown 标签是否处于源码模式（视图菜单勾选标记）。 */
  isSourceModeActive?(): boolean;
  // 插入（元素 id）
  onInsertElement(id: InsertElementId): void;
  // ---- 只读阅读标签（reader）专用：阅读态菜单据此装配「标注」菜单 ----
  /** 活动标签类型；reader 时菜单隐藏「插入」；markdown/reader 都挂「标注」。 */
  activeTabKind?(): 'markdown' | 'reader' | null;
  /** reader：当前文档是否启用标注（决定书签/笔记是否可用）。 */
  isReaderAnnotationEnabled?(): boolean;
  /** reader：当前阅读位置是否已有书签（书签菜单项勾选态）。 */
  isReaderBookmarked?(): boolean;
  /** reader：标注侧栏当前是否可见（菜单勾选标记）。 */
  isReaderSidebarVisible?(): boolean;
  /** reader：在当前阅读位置添加/取消书签（开关语义，与 chrome 书签按钮同源）。 */
  onReaderAddBookmark?(): void;
  /** reader：在当前阅读位置添加笔记（弹 prompt）。 */
  onReaderAddNote?(): void;
  /** reader：切换标注侧栏显隐（默认隐藏）。 */
  onReaderToggleSidebar?(): void;
  // 视图
  onToggleTheme(): void;
  /** 应用某个内置预设主题（视图菜单逐项列出全部预设）。 */
  onApplyTheme(themeId: BuiltinThemeId): void;
  /** 当前主题 id（内置 id 或 'custom'），用于菜单标记当前项。 */
  getCurrentThemeId(): string;
  /** 热重载自定义主题文件（R15：接通既有 reloadCustomThemeFile）。 */
  onReloadCustomTheme(): void;
  /** Select and activate a custom CSS theme file. */
  onSelectCustomTheme(): void;
  /** Remove the custom theme and return to the default. */
  onResetCustomTheme(): void;
  /** 是否存在可重载的自定义主题文件。 */
  canReloadCustomTheme(): boolean;
  canResetCustomTheme(): boolean;
  onToggleOutline(): void;
  onToggleOutlinePanel?(): void;
  onToggleSourceMode(): void;
  onToggleFocusWriting?(): void;
  isFocusWriting?(): boolean;
  /** 切换编辑器 Markdown 滚动 / 翻页（`lightink.reading.layout`，默认滚动）。 */
  onToggleReadingLayout?(): void;
  getReadingLayout?(): 'scroll' | 'paginated';
  /**
   * 阅读流式布局（`lightink.reader.flow.layout`，默认翻页）。
   * 与编辑器键分存，菜单不得回写 `getReadingLayout`。
   */
  getReaderFlowLayout?(): ReaderFlowLayout;
  onSetReaderFlowLayout?(layout: ReaderFlowLayout): void;
  /** 阅读流式字体/字号/行高/行长（`lightink.reader.typography`）。 */
  getReaderTypography?(): ReaderTypography;
  onSetReaderTypography?(patch: Partial<ReaderTypography>): void;
  /**
   * T5/R3：切换字数状态栏显隐。可选——测试 stub 可省略（菜单动作空操作）。
   * 实现方负责持久化偏好；关闭即不渲染状态栏。
   */
  onToggleStatusBar?(): void;
  /** T5/R3：字数状态栏当前是否可见（视图菜单勾选标记）。 */
  isStatusBarVisible?(): boolean;
  /**
   * 纸墨工作室 §3.10：编辑版心「纸卡模式」开关（`lightink.editorPaperCard`，
   * 默认关）。可选——测试 stub 可省略（菜单动作空操作）。实现方负责持久化
   * 并把已挂载的编辑器宿主即时切换（纯函数在 src/editor/paper-card.ts）。
   */
  onTogglePaperCard?(): void;
  /** 纸卡模式当前是否启用（视图菜单勾选标记）。 */
  isPaperCardEnabled?(): boolean;
  /** Toggle native window fullscreen (wired in main). */
  onToggleFullscreen(): void;
  /** Whether chrome navigation (menu + tabs) is currently pinned open. */
  isChromePinned(): boolean;
  /** Toggle pin for both menu and tabs chrome (fixed navigation). */
  onToggleChromePinned(): void;
  /** Reading font: larger / smaller / reset to display-tier default. */
  onZoomIn(): void;
  onZoomOut(): void;
  onZoomReset(): void;
  /** Current font scale label (e.g. `100%`) for the menu. */
  getFontScaleLabel(): string;
  /** Translate UI string (en / zh-CN). */
  t(key: MessageKey, vars?: Readonly<Record<string, string>>): string;
  /** Format shortcut for current OS (⌘ on macOS). */
  formatShortcut(combo: string): string;
  /** Current UI locale. */
  getLocale(): 'en' | 'zh-CN';
  /** Switch UI language (rebuilds menus). */
  setLocale(locale: 'en' | 'zh-CN'): void;
}

export interface AppShellOptions {
  /** 快捷键速查表数据源（由快捷键注册表派生）。 */
  shortcutBindings(): readonly CheatBinding[];
  /**
   * Optional storage for chrome pin prefs (default: localStorage when available).
   * Pass null to disable persistence.
   */
  storage?: StorageLike | null;
  /** Initial pin prefs override (tests); otherwise loaded from storage. */
  initialPinPrefs?: ChromePinPrefs;
  /**
   * 触屏优先（pointer: coarse）：hover reveal 不绑定，chrome 触发条改为点按
   * 切换。默认取 mobile-platform 的 isTouchPrimary（前端唯一平台事实点），
   * 测试可显式注入。
   */
  touchPrimary?: boolean;
}

export interface AppShell {
  readonly toolbar: HTMLDivElement;
  setFocusWriting(active: boolean): void;
  readonly tabBar: HTMLDivElement;
  readonly mainRow: HTMLDivElement;
  readonly editorArea: HTMLDivElement;
  /** R9：桌面分屏伴读拖拽分隔条（默认 hidden）。 */
  readonly companionResizer: HTMLDivElement;
  /** R9：桌面分屏伴读右侧独立编辑器容器（默认 hidden）。 */
  readonly companionPane: HTMLElement;
  /** 大纲侧栏槽位（主区左侧），由 outline 视图挂载内容。 */
  readonly outlineSidebar: HTMLDivElement;
  readonly outlineButton: HTMLButtonElement;
  /** T5/R3：状态栏挂载槽位（shell 根部最后一行），由 status-bar 挂载内容。 */
  readonly statusBarHost: HTMLDivElement;
  /** Immersive chrome visibility owner (menu + tabs surfaces). */
  readonly chrome: ChromeController;
  /** Reveal menu chrome and open the File menu (hotkey / first-run path). */
  revealMenu(): void;
  /** Toggle menu chrome reveal without forcing a specific panel open. */
  toggleMenuChrome(): void;
  /** Toggle tabs chrome reveal (hotkey path). */
  toggleTabsChrome(): void;
  /** Hold tabs chrome open while a nested UI (e.g. context menu) is active. */
  setTabsHold(hold: boolean): void;
  /** Whether both menu and tabs chrome are pinned open. */
  isChromePinned(): boolean;
  /** Pin/unpin menu + tabs together (fixed navigation bar). */
  setChromePinned(pinned: boolean): void;
  /** Toggle pin; returns the new pinned value. */
  toggleChromePinned(): boolean;
  /** Rebuild menu bar labels/items after language switch. */
  rebuildMenus(): void;
  /** Open the keyboard shortcuts cheatsheet modal (used by Help menu and command palette). */
  openCheatsheet(): void;
  /** Re-read synchronized reader layout/typography/theme fields and apply them. */
  refreshReaderPreferences(): void;
  /**
   * Persist reader typography (`lightink.reader.typography`) and restamp
   * reader hosts. Used by the view menu and by host zoom shortcuts/wheel
   * so those paths never write `lightink.fontScale`.
   */
  setReaderTypography(patch: Partial<ReaderTypography>): void;
  /** Stamp workspace mode/surface on the shell root (dataset + class). */
  applyWorkspace(snapshot: Pick<WorkspaceSnapshot, 'mode' | 'surface'>): void;
  /** Client title bar (drag region + caption buttons). */
  readonly titlebar: HTMLElement;
  /** Shelf header travel control; library view relocates this into its toolbar. */
  readonly enterEditorButton: HTMLButtonElement;
  /** 按当前标签状态重绘标签栏。 */
  renderTabBar(
    tabs: readonly ShellTabInfo[],
    activeId: string | null,
    callbacks: TabBarCallbacks,
  ): void;
  /** Remove document listeners installed by the shell. */
  destroy(): void;
}

function menuItem(
  id: string,
  label: string | (() => string),
  action: () => void,
  shortcut = '',
  enabled?: () => boolean,
): MenuItem {
  return shortcut === '' ? { id, label, action, enabled } : { id, label, shortcut, action, enabled };
}

/** 菜单分隔符：渲染为 <hr>，不可点击（修复 P2[blocking]：此前分隔项漏设 separator:true）。 */
function separator(id: string): MenuItem {
  return { id, label: '', separator: true, action: () => undefined };
}

// ---------------------------------------------------------------------------
// R12「最近打开」子菜单（VS Code 式：悬停展开列表，替代模态弹窗）
// ---------------------------------------------------------------------------

/** 取路径的文件名（兼容 / 与 \；末尾分隔符已剥除）。 */
export function pathBaseName(path: string): string {
  const parts = path.split(/[\\/]/).filter((p) => p.length > 0);
  return parts[parts.length - 1] ?? path;
}

/** 取路径的目录部分（无目录段返回空串，description 不渲染）。 */
export function pathDirName(path: string): string {
  const idx = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return idx > 0 ? path.slice(0, idx) : '';
}

/**
 * Abbreviate a directory path for the recents submenu secondary line.
 * Keeps the drive/root and the last 1–2 segments so siblings stay distinguishable
 * without the old RTL ellipsis hack that mangled mixed CJK/ASCII paths.
 *
 * Examples (maxLen=42):
 *   C:\Users\a\project\docs\req  →  C:\…\project\docs\req  (if short enough)
 *   very/long/unix/path/here     →  …/path/here
 */
export function abbreviatePath(path: string, maxLen = 42): string {
  const trimmed = path.trim();
  if (trimmed.length === 0 || trimmed.length <= maxLen) return trimmed;
  const sep = trimmed.includes('\\') ? '\\' : '/';
  const parts = trimmed.split(/[\\/]/).filter((p) => p.length > 0);
  if (parts.length <= 1) {
    return `…${trimmed.slice(-(maxLen - 1))}`;
  }
  const tailCount = parts.length >= 3 ? 2 : 1;
  const tail = parts.slice(-tailCount).join(sep);
  const head = parts[0]!;
  // Prefer "C:\…\parent\name" when the drive/root is short.
  if (head.length <= 12) {
    const withHead = `${head}${sep}…${sep}${tail}`;
    if (withHead.length <= maxLen) return withHead;
  }
  const tailOnly = `…${sep}${tail}`;
  if (tailOnly.length <= maxLen) return tailOnly;
  return `…${sep}${tail.slice(-(maxLen - 2))}`;
}

export interface RecentsMenuActions {
  open(path: string): void;
  clear(): void;
}

/**
 * 构建「最近打开」子菜单项：
 *   两行布局 = 文件名（主行）+ 缩略目录（次行，muted）
 *   title = 完整路径（悬停可读）
 * 末尾分隔线 + 清空入口；空列表给占位禁用项。
 */
export function buildRecentsMenuItems(
  paths: readonly string[],
  actions: RecentsMenuActions,
  t: (key: MessageKey) => string = (k) => k,
): MenuItem[] {
  if (paths.length === 0) {
    return [
      {
        id: 'recents-empty',
        label: () => t('file.recentsEmpty'),
        action: () => undefined,
        enabled: () => false,
      },
    ];
  }
  return [
    ...paths.map((path, index) => {
      const dir = pathDirName(path);
      return {
        id: `recent-${index}`,
        label: pathBaseName(path),
        description: dir === '' ? undefined : abbreviatePath(dir),
        title: path,
        action: () => actions.open(path),
      };
    }),
    separator('recents-sep'),
    { id: 'recents-clear', label: () => t('file.clearRecents'), action: actions.clear },
  ];
}

function sc(actions: AppShellActions, combo: string): string {
  return actions.formatShortcut(combo);
}

function isReaderTypographyContext(actions: AppShellActions): boolean {
  return actions.getWorkspaceMode?.() === 'reader' || actions.activeTabKind?.() === 'reader';
}

function workspaceTravelLabel(
  kind: 'editor' | 'readerHome',
  locale: 'en' | 'zh-CN',
): string {
  if (kind === 'editor') {
    return locale === 'en' ? 'Edit' : '编辑';
  }
  return locale === 'en' ? 'Reading / Shelf' : '阅读/书架';
}

/** Shelf「编辑」— never a close/return-to-shelf control. */
function enterEditorWorkspace(actions: AppShellActions): void {
  actions.onEnterEditor?.() ?? actions.onSetWorkspaceMode?.('editor');
}

/**
 * Editor「阅读/书架」and File→书库: always the cover wall.
 * Does not call a toggle that would leave the shelf for the editor.
 */
function enterReaderHomeWorkspace(actions: AppShellActions): void {
  if (actions.onEnterReaderHome !== undefined) {
    actions.onEnterReaderHome();
    return;
  }
  if (actions.getWorkspaceMode?.() === 'reader' && actions.isReaderBookOpen?.() !== true) {
    return;
  }
  actions.onToggleLibrary?.();
}

function resolveShellSnapshot(
  actions: AppShellActions,
): Pick<WorkspaceSnapshot, 'mode' | 'surface'> {
  const provided = actions.getWorkspaceSnapshot?.();
  if (provided !== undefined) {
    return { mode: provided.mode, surface: provided.surface };
  }
  const mode = actions.getWorkspaceMode?.() ?? 'editor';
  return {
    mode,
    surface: resolveWorkspaceSurface(mode, actions.isReaderBookOpen?.() ?? false),
  };
}

function setChromeSetVisible(host: HTMLElement, visible: boolean): void {
  host.hidden = !visible;
  host.inert = !visible;
  host.setAttribute('aria-hidden', visible ? 'false' : 'true');
}

function readerTypographyOrDefault(actions: AppShellActions): ReaderTypography {
  return actions.getReaderTypography?.() ?? defaultReaderTypography();
}

function readerFontFamilyLabel(family: ReaderFontFamilyPreset, en: boolean): string {
  switch (family) {
    case 'serif':
      return en ? 'Serif' : '宋体';
    case 'sans':
      return en ? 'Sans' : '黑体';
    case 'mono':
      return en ? 'Mono' : '等宽';
    default:
      return en ? 'Original' : '原文';
  }
}

function isReaderFontSelected(current: string, preset: ReaderFontFamilyPreset): boolean {
  return current === preset || current === READER_FONT_FAMILY_PRESETS[preset];
}

function readerMeasureLabel(measureRem: number, en: boolean): string {
  if (measureRem <= 16) return en ? `Narrow (${measureRem})` : `窄（${measureRem}）`;
  if (measureRem <= 18) return en ? `Compact (${measureRem})` : `较窄（${measureRem}）`;
  if (measureRem <= 22) return en ? `Standard (${measureRem})` : `标准（${measureRem}）`;
  if (measureRem <= 26) return en ? `Relaxed (${measureRem})` : `宽松（${measureRem}）`;
  return en ? `Wide (${measureRem})` : `宽（${measureRem}）`;
}

export function buildMenus(actions: AppShellActions): Menu[] {
  const t = (key: MessageKey) => actions.t(key);
  const insertItems: MenuItem[] = INSERT_ELEMENTS.map((element) =>
    menuItem(
      `insert-${element.id}`,
      () => t(`insert.${element.id}`),
      () => actions.onInsertElement(element.id),
      element.id === 'link'
        ? sc(actions, 'Ctrl+K')
        : element.id === 'image'
          ? sc(actions, 'Ctrl+Alt+I')
          : '',
    ),
  );

  /** 视图 → 主题：拍平的单项选择组（纸墨工作室 §3.1，原三层子菜单删除）。 */
  const themeItems = (): MenuItem[] => [
    menuItem(
      'view-theme-toggle',
      () => t('view.toggleTheme'),
      actions.onToggleTheme,
      sc(actions, 'Ctrl+J'),
    ),
    separator('view-theme-sep1'),
    // R15：逐项列出全部预设主题，当前主题禁用（不可重复选择）。
    ...BUILTIN_THEMES.map((theme) =>
      menuItem(
        `view-theme-${theme.id}`,
        () =>
          actions.getCurrentThemeId() === theme.id
            ? `✓ ${t(`theme.${theme.id}`)}`
            : t(`theme.${theme.id}`),
        () => actions.onApplyTheme(theme.id),
        '',
        () => actions.getCurrentThemeId() !== theme.id,
      ),
    ),
    separator('view-theme-sep2'),
    menuItem(
      'view-select-custom-theme',
      () =>
        actions.getCurrentThemeId() === 'custom'
          ? `✓ ${t('theme.custom')}`
          : t('theme.custom'),
      actions.onSelectCustomTheme,
    ),
    menuItem(
      'view-reload-custom-theme',
      () => t('view.reloadCustomTheme'),
      actions.onReloadCustomTheme,
      '',
      () => actions.canReloadCustomTheme(),
    ),
    menuItem(
      'view-reset-custom-theme',
      () => t('view.resetCustomTheme'),
      actions.onResetCustomTheme,
      '',
      () => actions.canResetCustomTheme(),
    ),
  ];

  const isReader = actions.activeTabKind?.() === 'reader';

  /**
   * T1：视图 →「字体布局」子菜单——收纳放大/缩小/重置缩放与滚动/翻页模式
   * （当前模式打勾并禁用，选择另一模式即切换；Ctrl+M 快捷键行为不变）。
   * 阅读模式另用流式键（默认翻页）并挂字体/行高/行长分档，不回写编辑器布局。
   * 工厂在每次展开时现取，勾选态随布局切换刷新。
   */
  const fontLayoutSubmenu = (): MenuItem[] => {
    const reader = isReaderTypographyContext(actions);
    const current = reader
      ? (actions.getReaderFlowLayout?.() ?? DEFAULT_READER_FLOW_LAYOUT)
      : (actions.getReadingLayout?.() ?? 'scroll');
    const typography = readerTypographyOrDefault(actions);
    const scaleLabel = (): string =>
      reader && actions.getReaderTypography !== undefined
        ? readerFontSizeLabel(typography.fontScaleStep)
        : actions.getFontScaleLabel();
    const zoomBy = (direction: 1 | -1 | 0): void => {
      // 直播 PDF：视图放大/缩小/还原改 userZoom，不写阅读字号。
      if (anyVisibleLivePdf()) {
        if (direction > 0) actions.onZoomIn();
        else if (direction < 0) actions.onZoomOut();
        else actions.onZoomReset();
        return;
      }
      if (reader && actions.onSetReaderTypography !== undefined) {
        const fontScaleStep = nextReaderFontScaleStep(
          typography.fontScaleStep,
          direction === 0 ? 'reset' : direction > 0 ? 'in' : 'out',
        );
        actions.onSetReaderTypography({ fontScaleStep });
        return;
      }
      if (direction > 0) actions.onZoomIn();
      else if (direction < 0) actions.onZoomOut();
      else actions.onZoomReset();
    };
    const layoutItem = (mode: 'scroll' | 'paginated'): MenuItem =>
      menuItem(
        `view-layout-${mode}`,
        () => {
          const label =
            mode === 'paginated' ? t('view.layout.paginated') : t('view.layout.scroll');
          return current === mode ? `✓ ${label}` : label;
        },
        () => {
          if (current === mode) return;
          // 阅读流式只写阅读键；编辑器仍走既有 toggle（不跨键回写）。
          if (reader) {
            actions.onSetReaderFlowLayout?.(mode);
            return;
          }
          actions.onToggleReadingLayout?.();
        },
        sc(actions, 'Ctrl+M'),
        () => current !== mode,
      );
    const choiceItem = (
      id: string,
      selected: boolean,
      label: string,
      action: () => void,
    ): MenuItem =>
      menuItem(id, () => (selected ? `✓ ${label}` : label), action, '', () => !selected);
    const items: MenuItem[] = [
      menuItem('view-zoom-in', () => t('view.zoomIn'), () => zoomBy(1), sc(actions, 'Ctrl+=')),
      menuItem('view-zoom-out', () => t('view.zoomOut'), () => zoomBy(-1), sc(actions, 'Ctrl+-')),
      menuItem(
        'view-zoom-reset',
        () => `${t('view.zoomReset')} (${scaleLabel()})`,
        () => zoomBy(0),
        sc(actions, 'Ctrl+0'),
      ),
      separator('view-font-layout-sep'),
      layoutItem('scroll'),
      layoutItem('paginated'),
    ];
    if (!reader) {
      return items;
    }
    const en = actions.getLocale() === 'en';
    items.push(
      separator('view-reader-type-sep'),
      {
        id: 'view-reader-font',
        label: () => t('view.readerFont'),
        action: () => undefined,
        submenu: () =>
          READER_FONT_PRESETS.map((family) =>
            choiceItem(
              `view-reader-font-${family}`,
              isReaderFontSelected(typography.fontFamily, family),
              readerFontFamilyLabel(family, en),
              () => actions.onSetReaderTypography?.({ fontFamily: family }),
            ),
          ),
      },
      {
        id: 'view-reader-line-height',
        label: () => t('view.readerLineHeight'),
        action: () => undefined,
        submenu: () =>
          READER_LINE_HEIGHTS.map((lineHeight) =>
            choiceItem(
              `view-reader-line-height-${String(lineHeight).replace('.', '-')}`,
              typography.lineHeight === lineHeight,
              lineHeight.toFixed(2).replace(/0$/, ''),
              () => actions.onSetReaderTypography?.({ lineHeight }),
            ),
          ),
      },
      {
        id: 'view-reader-measure',
        label: () => t('view.readerMeasure'),
        action: () => undefined,
        submenu: () =>
          READER_MEASURE_REMS.map((measureRem) =>
            choiceItem(
              `view-reader-measure-${measureRem}`,
              typography.measureRem === measureRem,
              readerMeasureLabel(measureRem, en),
              () => actions.onSetReaderTypography?.({ measureRem }),
            ),
          ),
      },
    );
    return items;
  };

  /** reader 态「标注」菜单：书签开关 / 笔记 / 侧栏开关（侧栏与书签勾选标记当前态）。 */
  const annotationMenu: Menu = {
    id: 'annotation',
    label: () => t('view.annotate'),
    items: [
      menuItem(
        'ann-bookmark',
        () => {
          // 与 chrome 书签按钮同一开关语义：当前位置已书签时勾选。
          const base = t('view.annotateBookmark');
          return actions.isReaderBookmarked?.() === true ? `✓ ${base}` : base;
        },
        () => actions.onReaderAddBookmark?.(),
        '',
        () => actions.isReaderAnnotationEnabled?.() !== false,
      ),
      menuItem(
        'ann-note',
        () => t('view.annotateNote'),
        () => actions.onReaderAddNote?.(),
        '',
        () => actions.isReaderAnnotationEnabled?.() !== false,
      ),
      separator('ann-sep'),
      menuItem(
        'ann-sidebar',
        () => {
          const base = t('view.annotatePanel');
          return actions.isReaderSidebarVisible?.() ? `✓ ${base}` : base;
        },
        () => actions.onReaderToggleSidebar?.(),
      ),
    ],
  };

  const menus: Menu[] = [
    {
      id: 'file',
      label: () => t('menu.file'),
      items: [
        menuItem('file-new', () => t('file.new'), actions.onNew, sc(actions, 'Ctrl+N')),
        menuItem('file-open', () => t('file.open'), actions.onOpen, sc(actions, 'Ctrl+O')),
        menuItem(
          'file-library',
          () => {
            const en = actions.getLocale() === 'en';
            if (actions.getWorkspaceMode?.() === 'reader' && actions.isReaderBookOpen?.()) {
              return en ? 'Back to Shelf' : '返回书架';
            }
            return en ? 'Library' : '书库';
          },
          () => enterReaderHomeWorkspace(actions),
        ),
        // R12：VS Code 式「最近打开」子菜单——悬停展开列表（打开时现取，
        // 读取失败按空列表处理），不再弹模态层。
        {
          id: 'file-recents',
          label: () => t('file.recents'),
          action: () => undefined,
          submenu: () =>
            actions
              .listRecents()
              .catch(() => [] as string[])
              .then((paths) =>
                buildRecentsMenuItems(
                  paths,
                  {
                    open: (path) => void actions.openRecent(path),
                    clear: () => void actions.clearRecents(),
                  },
                  t,
                ),
              ),
        },
        separator('file-sep1'),
        menuItem('file-save', () => t('file.save'), actions.onSave, sc(actions, 'Ctrl+S')),
        menuItem('file-save-as', () => t('file.saveAs'), actions.onSaveAs, sc(actions, 'Ctrl+Shift+S')),
        menuItem(
          'file-join-sync-space',
          () => (actions.getLocale() === 'en' ? 'Add to sync space' : '加入同步空间'),
          () => actions.onJoinSyncSpace?.(),
          '',
          () => actions.canJoinSyncSpace?.() === true,
        ),
        menuItem(
          'file-sync-settings',
          () => (actions.getLocale() === 'en' ? 'WebDAV sync…' : 'WebDAV 同步…'),
          () => actions.onOpenSyncPanel?.(),
        ),
        // R14：自动保存开关（勾选标记式）。i18n 目录不在本任务 scope，
        // 标签按当前 locale 内联双语（同 T5「字数统计」先例）。
        menuItem(
          'file-autosave',
          () => {
            const base = actions.getLocale() === 'en' ? 'Auto Save' : '自动保存';
            return actions.isAutosaveEnabled?.() === true ? `✓ ${base}` : base;
          },
          () => actions.onToggleAutosave?.(),
        ),
        separator('file-sep2'),
        menuItem(
          'file-versions',
          () => t('file.versions'),
          actions.onShowVersions,
          '',
          () => actions.hasActiveFile(),
        ),
        // 纸墨工作室 §3.18：导出入口带「使用当前主题外观」说明（hint 随语言重建）。
        {
          id: 'file-export-html',
          label: () => t('file.exportHtml'),
          action: actions.onExportHtml,
          hint: t('file.exportThemeHint'),
        },
        {
          id: 'file-export-pdf',
          label: () => t('file.exportPdf'),
          action: actions.onExportPdf,
          hint: t('file.exportThemeHint'),
        },
        // R14 降级退出（desktop）：仅接线时渲染（Android R12 不注入 onQuit）。
        ...(actions.onQuit === undefined
          ? []
          : [
              separator('file-sep-exit'),
              menuItem(
                'file-quit',
                () => t('file.quit'),
                () => actions.onQuit?.(),
                // 快捷键提示跟随老板键 2 当前组合（不注册为本地快捷键——
                // 全局键由后端 conceal_register_boss_keys 注册）。
                actions.getQuitAccelerator?.() ?? '',
              ),
            ]),
      ],
    },
    {
      id: 'edit',
      label: () => t('menu.edit'),
      items: [
        menuItem('edit-undo', () => t('edit.undo'), actions.onUndo, sc(actions, 'Ctrl+Z')),
        menuItem('edit-redo', () => t('edit.redo'), actions.onRedo, sc(actions, 'Ctrl+Shift+Z')),
        separator('edit-sep1'),
        menuItem('edit-cut', () => t('edit.cut'), actions.onCut, sc(actions, 'Ctrl+X')),
        menuItem('edit-copy', () => t('edit.copy'), actions.onCopy, sc(actions, 'Ctrl+C')),
        menuItem('edit-paste', () => t('edit.paste'), actions.onPaste, sc(actions, 'Ctrl+V')),
        // T6/R10：全选（双模式）。无活动文档时禁用；Ctrl+A 由 progressive-select 插件
        //（WYSIWYG）与原生 textarea（源码模式）处理，此处仅为菜单显式入口与快捷键提示。
        menuItem(
          'edit-select-all',
          () => t('edit.selectAll'),
          () => actions.onSelectAll?.(),
          sc(actions, 'Ctrl+A'),
          () => actions.hasActiveDocument?.() !== false,
        ),
        separator('edit-sep2'),
        // T4/R2：查找与替换面板。i18n 目录（src/i18n/messages.ts）不在本任务
        // scope 内，标签按当前 locale 内联双语；快捷键 Ctrl+F/Cmd+F 在 main.ts
        // 捕获阶段接线（shortcuts.ts 属后续任务 scope）。
        menuItem(
          'edit-find',
          () => (actions.getLocale() === 'en' ? 'Find…' : '查找…'),
          () => actions.onFind?.(),
          sc(actions, 'Ctrl+F'),
        ),
        ...(isReader
          ? []
          : [
              menuItem(
                'edit-replace',
                () => (actions.getLocale() === 'en' ? 'Replace…' : '替换…'),
                () => (actions.onReplace ?? actions.onFind)?.(),
                sc(actions, 'Ctrl+H'),
                () => actions.hasActiveDocument?.() !== false,
              ),
            ]),
      ],
    },
    // reader 标签：以「标注」菜单取代「插入」（只读，无插入元素）。
    // markdown 标签：插入与标注并存。
    ...(isReader ? [] : [{ id: 'insert', label: () => t('menu.insert'), items: insertItems }]),
    annotationMenu,
    {
      id: 'view',
      label: () => t('menu.view'),
      items: [
        ...(actions.onOpenCommandPalette === undefined
          ? []
          : [
              menuItem(
                'view-command-palette',
                () => t('palette.title'),
                () => actions.onOpenCommandPalette?.(),
                sc(actions, 'Ctrl+Shift+P'),
              ),
              separator('view-palette-sep'),
            ]),
        menuItem(
          'view-outline',
          () => t('view.outline'),
          actions.onToggleOutline,
          sc(actions, 'Ctrl+Shift+L'),
        ),
        // T1：reader 态隐藏「源码模式」（只读文档无源码视图；markdown 标签恢复）。
        ...(isReader
          ? []
          : [
              menuItem(
                'view-source-mode',
                () => {
                  const base = t('view.sourceMode');
                  return actions.isSourceModeActive?.() === true ? `✓ ${base}` : base;
                },
                actions.onToggleSourceMode,
                sc(actions, 'Ctrl+/'),
                () => true,
              ),
              ...(actions.onToggleFocusWriting && !actions.isEditorEntrySuppressed?.()
                ? [menuItem(
                    'view-focus-writing',
                    () => t(actions.isFocusWriting?.() ? 'view.exitFocusWriting' : 'view.focusWriting'),
                    actions.onToggleFocusWriting,
                    undefined,
                    () => actions.hasActiveDocument?.() !== false,
                  )]
                : []),
              // 纸墨工作室 §3.10：纸卡模式开关（勾选标记式，默认关；纯编辑器
              // 视觉，reader 态随源码模式一起隐藏）。
              menuItem(
                'view-paper-card',
                () => {
                  const base = t('view.paperCard');
                  return actions.isPaperCardEnabled?.() === true ? `✓ ${base}` : base;
                },
                () => actions.onTogglePaperCard?.(),
              ),
            ]),
        // T5/R3：字数统计状态栏开关（勾选标记式）。i18n 目录不在本任务 scope，
        // 标签按当前 locale 内联双语（同 T4「查找…」先例）。
        menuItem(
          'view-word-count',
          () => {
            const base = actions.getLocale() === 'en' ? 'Word Count' : '字数统计';
            return actions.isStatusBarVisible?.() === true ? `✓ ${base}` : base;
          },
          () => actions.onToggleStatusBar?.(),
        ),
        // T1：放大/缩小/重置与滚动/翻页收纳为「字体布局」子菜单，主菜单原位置移除。
        {
          id: 'view-font-layout',
          label: () => t('view.fontLayout'),
          action: () => undefined,
          submenu: fontLayoutSubmenu,
        },
        separator('view-doc-sep'),
        menuItem(
          'view-pin-chrome',
          () => (actions.isChromePinned() ? t('view.unpinChrome') : t('view.pinChrome')),
          actions.onToggleChromePinned,
          sc(actions, 'Alt+P'),
        ),
        menuItem(
          'view-fullscreen',
          () => t('view.fullscreen'),
          actions.onToggleFullscreen,
          sc(actions, 'F11'),
        ),
        separator('view-chrome-sep'),
        // R6：Android 阅读侧裁剪——编辑器入口项不渲染（桌面保留原顺序）。
        ...(actions.isEditorEntrySuppressed?.() === true
          ? []
          : [
              menuItem(
                'view-workspace-editor',
                () => workspaceTravelLabel('editor', actions.getLocale()),
                () => enterEditorWorkspace(actions),
                '',
                () => actions.getWorkspaceMode?.() === 'reader',
              ),
            ]),
        menuItem(
          'view-workspace-reader',
          () => workspaceTravelLabel('readerHome', actions.getLocale()),
          () => enterReaderHomeWorkspace(actions),
          '',
          () => actions.getWorkspaceMode?.() !== 'reader',
        ),
        separator('view-workspace-sep'),
        // 纸墨工作室 §3.1：主题平铺为单项选择组（toggle + 预设 + 自定义），
        // 从「顶栏→视图→主题」三层降到一层。
        ...themeItems(),
      ],
    },
    {
      id: 'help',
      label: () => t('menu.help'),
      items: [
        // R1：重开首次运行引导（标签走 messages.ts；事件由 main.ts 监听回书架）。
        menuItem('help-onboarding', () => t('help.onboarding'), () => {
          if (typeof document === 'undefined') return;
          document.dispatchEvent(new CustomEvent(OPEN_ONBOARDING_EVENT));
        }),
        // R2：使用指南 / 关于（标签走 messages.ts；事件由 main.ts 监听挂载对话框）。
        menuItem('help-guide', () => t('help.guide'), () => {
          if (typeof document === 'undefined') return;
          document.dispatchEvent(new CustomEvent(OPEN_HELP_GUIDE_EVENT));
        }),
        menuItem('help-cheatsheet', () => t('help.cheatsheet'), () => undefined),
        menuItem('help-about', () => t('help.about'), () => {
          if (typeof document === 'undefined') return;
          document.dispatchEvent(new CustomEvent(OPEN_ABOUT_EVENT));
        }),
        separator('help-lang-sep'),
        menuItem(
          'help-lang-en',
          () => t('view.language.en'),
          () => actions.setLocale('en'),
          '',
          () => actions.getLocale() !== 'en',
        ),
        menuItem(
          'help-lang-zh',
          () => t('view.language.zh'),
          () => actions.setLocale('zh-CN'),
          '',
          () => actions.getLocale() !== 'zh-CN',
        ),
      ],
    },
  ];
  return menus;
}

function resolveStorage(options: AppShellOptions): StorageLike | null {
  if (options.storage !== undefined) {
    return options.storage;
  }
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage;
    }
  } catch {
    /* privacy mode */
  }
  return null;
}

export function createAppShell(
  root: HTMLElement,
  actions: AppShellActions,
  options: AppShellOptions,
): AppShell {
  const chrome = createChromeController();
  const touchPrimary = options.touchPrimary ?? isTouchPrimary;
  const storage = resolveStorage(options);
  let fallbackReaderTypography = loadReaderTypography(storage);
  let rebuildMenusRef = (): void => undefined;

  // Always read the flow key. A shell-created cache would reopen the last
  // book with the startup layout after 排版 toggled paginated/scroll.
  const currentReaderLayout = (): ReaderFlowLayout => loadReaderLayout(storage);
  const currentReaderTypography = (): ReaderTypography =>
    actions.getReaderTypography?.() ?? fallbackReaderTypography;

  const applyReaderChrome = (): void => {
    const layout = currentReaderLayout();
    const prefs = currentReaderTypography();
    const hosts = collectReaderHosts(editorArea);
    const livePdf = hosts.some(
      (host) => readerHostIsVisible(host) && readerHostShowsLivePdf(host),
    );
    for (const reader of hosts) {
      applyReaderShellChrome(reader, layout, prefs, storage);
    }
    const workspace =
      actions.getWorkspaceMode?.() ?? actions.getWorkspaceSnapshot?.()?.mode ?? 'editor';
    const documentRoot =
      typeof document !== 'undefined' && document.documentElement != null
        ? document.documentElement
        : null;
    const editorLayout = actions.getReadingLayout?.() ?? 'scroll';
    const markdownVisible = actions.activeTabKind?.() === 'markdown';
    // Live PDF: persist the EPUB flow key only. Do not restamp html or
    // broadcast a presentation change that would paginate .lightink-reader.
    // Editor workspace still restores the Markdown key: a visible comic/PDF
    // tab during enterEditor must not leave html paginated for the next MD tab.
    if (livePdf) {
      if (workspace !== 'reader' && documentRoot !== null) {
        applyReaderDocumentLayout(documentRoot, 'editor', layout, editorLayout);
      }
      dispatchReaderPrefEvent('lightink:reader-typography', prefs);
      return;
    }
    if (documentRoot !== null) {
      // Immersive Markdown keeps workspaceMode=reader. Do not apply the
      // reader paginated default or restoreEditorDocumentLayout-as-editor.
      if (workspace === 'reader' && markdownVisible) {
        applyMarkdownDocumentLayout(documentRoot, editorLayout);
      } else {
        applyReaderDocumentLayout(documentRoot, workspace, layout, editorLayout);
      }
    }
    dispatchReaderPrefEvent('lightink:reader-flow-layout', layout);
    dispatchReaderPrefEvent('lightink:reader-typography', prefs);
  };

  const menuActions: AppShellActions = {
    ...actions,
    getReaderFlowLayout: currentReaderLayout,
    onSetReaderFlowLayout: (layout) => {
      if (actions.getReaderFlowLayout === undefined) {
        saveReaderLayout(storage, layout);
      }
      actions.onSetReaderFlowLayout?.(layout);
      applyReaderChrome();
      rebuildMenusRef();
    },
    getReaderTypography: currentReaderTypography,
    onSetReaderTypography: (patch) => {
      const next = normalizeReaderTypography({ ...currentReaderTypography(), ...patch });
      if (actions.getReaderTypography === undefined) {
        fallbackReaderTypography = saveReaderTypography(storage, next);
      }
      actions.onSetReaderTypography?.(patch);
      applyReaderChrome();
      rebuildMenusRef();
    },
    getFontScaleLabel: () =>
      isReaderTypographyContext(actions)
        ? readerFontSizeLabel(currentReaderTypography().fontScaleStep)
        : actions.getFontScaleLabel(),
  };

  const onReaderLayoutShortcut = (event: Event): void => {
    const keyEvent = event as KeyboardEvent;
    if (isImeComposing(keyEvent)) {
      return;
    }
    if (isModalTarget(keyEvent.target) || hasActiveModalOverlay()) {
      return;
    }
    if (!matchEvent(keyEvent, 'Ctrl+M')) {
      return;
    }
    const workspace =
      actions.getWorkspaceMode?.() ?? actions.getWorkspaceSnapshot?.()?.mode ?? 'editor';
    if (workspace !== 'reader') {
      return;
    }
    keyEvent.preventDefault();
    // Same-document capture listeners (ShortcutRegistry) still run after
    // stopPropagation; only stopImmediatePropagation keeps Ctrl+M from also
    // writing the editor layout key.
    keyEvent.stopImmediatePropagation();
    menuActions.onSetReaderFlowLayout?.(toggleReaderFlowLayout(currentReaderLayout()));
  };
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('keydown', onReaderLayoutShortcut, true);
  }

  const pinPrefs = options.initialPinPrefs ?? loadChromePinPrefs(storage);
  if (pinPrefs.menu) {
    chrome.setPinned('menu', true);
  }
  if (pinPrefs.tabs) {
    chrome.setPinned('tabs', true);
  }

  const chromeHost = document.createElement('div');
  chromeHost.id = 'lightink-chrome-host';
  chromeHost.className = 'lightink-chrome-host';

  const menuTrigger = document.createElement('div');
  menuTrigger.id = 'lightink-menu-trigger';
  menuTrigger.className = 'lightink-chrome-trigger lightink-chrome-trigger--menu';
  menuTrigger.setAttribute('role', 'button');
  menuTrigger.setAttribute('aria-controls', 'lightink-toolbar');
  menuTrigger.tabIndex = 0;

  const toolbar = document.createElement('div');
  toolbar.id = 'lightink-toolbar';

  const tabsHost = document.createElement('div');
  tabsHost.id = 'lightink-tabs-host';
  tabsHost.className = 'lightink-tabs-host';

  const tabsTrigger = document.createElement('div');
  tabsTrigger.id = 'lightink-tabs-trigger';
  tabsTrigger.className = 'lightink-chrome-trigger lightink-chrome-trigger--tabs';
  tabsTrigger.setAttribute('role', 'button');
  tabsTrigger.setAttribute('aria-controls', 'lightink-tabbar');
  tabsTrigger.tabIndex = 0;

  const tabBar = document.createElement('div');
  tabBar.id = 'lightink-tabbar';
  tabBar.setAttribute('role', 'tablist');
  tabBar.setAttribute('aria-label', actions.t('chrome.showTabs'));
  // 纵向滚轮转横向滚动：标签溢出时无需 Shift+滚轮（VS Code/浏览器惯例）。
  tabBar.addEventListener(
    'wheel',
    (event) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) {
        return;
      }
      if (tabBar.scrollWidth <= tabBar.clientWidth) {
        return;
      }
      event.preventDefault();
      tabBar.scrollLeft += event.deltaY;
    },
    { passive: false },
  );
  // 双击标签栏空白处快速新建文档（不干扰拖拽区单击拖动）。
  tabBar.addEventListener('dblclick', (event) => {
    const target = event.target as HTMLElement | null;
    if (
      target === tabBar ||
      target?.classList?.contains('lightink-chrome-drag--tabs') === true
    ) {
      actions.onNew();
    }
  });

  const newTabBtn = document.createElement('button');
  newTabBtn.type = 'button';
  newTabBtn.id = 'lightink-tab-new';
  newTabBtn.className = 'lightink-tab-new';
  newTabBtn.appendChild(createIcon(document, 'plus'));
  newTabBtn.addEventListener('click', () => actions.onNew());

  const outlineButton = document.createElement('button');
  outlineButton.type = 'button';
  outlineButton.id = 'lightink-outline-toggle';
  outlineButton.className = 'lightink-tab-action';
  outlineButton.setAttribute('aria-controls', 'lightink-outline-sidebar');
  outlineButton.appendChild(createIcon(document, 'sidebar'));
  outlineButton.addEventListener('click', () => {
    if (actions.onToggleOutlinePanel) actions.onToggleOutlinePanel();
    else actions.onToggleOutline();
  });

  const focusButton = document.createElement('button');
  focusButton.type = 'button';
  focusButton.id = 'lightink-focus-writing';
  focusButton.className = 'lightink-tab-action';
  focusButton.appendChild(createIcon(document, 'focus'));
  focusButton.addEventListener('click', () => actions.onToggleFocusWriting?.());

  const commandPaletteEnabled = actions.onOpenCommandPalette !== undefined;
  const commandPaletteBtn = document.createElement('button');
  commandPaletteBtn.type = 'button';
  commandPaletteBtn.id = 'lightink-command-palette-trigger';
  commandPaletteBtn.className = 'lightink-command-palette-trigger';
  commandPaletteBtn.appendChild(createIcon(document, 'command'));
  commandPaletteBtn.hidden = true;
  if (commandPaletteEnabled) {
    commandPaletteBtn.addEventListener('click', () => actions.onOpenCommandPalette?.());
  }

  const enterReaderHomeBtn = document.createElement('button');
  enterReaderHomeBtn.type = 'button';
  enterReaderHomeBtn.id = 'lightink-enter-reader-home';
  enterReaderHomeBtn.className = 'lightink-workspace-travel';
  const shelfLabel = document.createElement('span');
  enterReaderHomeBtn.append(createIcon(document, 'library'), shelfLabel);
  // 编辑器菜单栏可见；书架/阅读由 applyWorkspace 藏起。不绝对贴窗口右缘
  //（工具栏右侧 caption 留白已经让开最小化、最大化、关闭）。
  enterReaderHomeBtn.hidden = true;
  enterReaderHomeBtn.addEventListener('click', () => enterReaderHomeWorkspace(actions));
  const exitFocus = document.createElement('button');
  exitFocus.type = 'button';
  exitFocus.className = 'lightink-workspace-travel lightink-exit-focus';
  const exitFocusLabel = document.createElement('span');
  exitFocus.append(createIcon(document, 'unfocus'), exitFocusLabel);
  exitFocus.hidden = true;
  exitFocus.addEventListener('click', () => actions.onToggleFocusWriting?.());

  // R2：编辑器顶栏统一设置中心入口（缺省未接线时不挂载）。
  const editorSettingsEnabled = actions.onOpenSettings !== undefined;
  const editorSettingsBtn = document.createElement('button');
  editorSettingsBtn.type = 'button';
  editorSettingsBtn.id = 'lightink-editor-settings';
  editorSettingsBtn.className = 'lightink-workspace-travel lightink-editor-settings';
  editorSettingsBtn.hidden = true;
  editorSettingsBtn.appendChild(createIcon(document, 'settings'));
  if (editorSettingsEnabled) {
    editorSettingsBtn.addEventListener('click', () => actions.onOpenSettings?.());
  }

  // R3：编辑器 chrome 助手入口。宿主未接线（Android/测试）时不渲染；有活动
  // Markdown 文档时温和可见（未配置态保持柔和提示并引导配置向导，不再强制隐藏）。
  const editorAssistantEnabled = actions.onOpenAssistant !== undefined;
  const editorAssistantBtn = document.createElement('button');
  editorAssistantBtn.type = 'button';
  editorAssistantBtn.id = 'lightink-editor-assistant';
  editorAssistantBtn.className = 'lightink-workspace-travel lightink-editor-assistant';
  editorAssistantBtn.hidden = true;
  const assistantText = document.createElement('span');
  editorAssistantBtn.append(createIcon(document, 'sparkles'), assistantText);
  let assistantConfigured = false;
  let assistantConfigEpoch = 0;
  const syncEditorAssistant = (): void => {
    editorAssistantBtn.hidden = actions.hasActiveDocument?.() === false;
    editorAssistantBtn.classList.toggle('is-unconfigured', !assistantConfigured);
    editorAssistantBtn.dataset.aiConfigured = assistantConfigured ? 'true' : 'false';
  };
  const onAssistantConfigured = (event: Event): void => {
    const detail = (event as CustomEvent<{ configured?: boolean }>).detail;
    if (typeof detail?.configured !== 'boolean') return;
    assistantConfigEpoch += 1;
    assistantConfigured = detail.configured;
    syncEditorAssistant();
  };
  if (editorAssistantEnabled) {
    editorAssistantBtn.addEventListener('click', () => actions.onOpenAssistant?.());
    document.addEventListener?.(ASSISTANT_AI_CONFIGURED_EVENT, onAssistantConfigured);
    syncEditorAssistant();
    const epoch = assistantConfigEpoch;
    void actions.fetchAssistantConfigured?.().then((configured) => {
      // A newer settings event (including key removal) wins over startup IO.
      if (epoch !== assistantConfigEpoch) return;
      assistantConfigured = configured;
      syncEditorAssistant();
    }).catch(() => {
      // Missing/unavailable backend keeps gentle unconfigured entry visible.
      if (epoch !== assistantConfigEpoch) return;
      assistantConfigured = false;
      syncEditorAssistant();
    });
  }

  const readerShell = document.createElement('div');
  readerShell.id = 'lightink-reader-shell';
  readerShell.className = 'lightink-reader-shell';

  const enterEditorBtn = document.createElement('button');
  enterEditorBtn.type = 'button';
  enterEditorBtn.id = 'lightink-enter-editor';
  const enterEditorLabel = document.createElement('span');
  enterEditorLabel.className = 'lightink-library-header-action-label';
  enterEditorBtn.append(createIcon(document, 'edit'), enterEditorLabel);
  enterEditorBtn.className = 'lightink-workspace-travel';
  enterEditorBtn.hidden = true;
  enterEditorBtn.addEventListener('click', () => enterEditorWorkspace(actions));
  // R6：Android 阅读侧裁剪——「编辑」travel 按钮不挂载（不渲染）。
  // enterEditorButton 仍由 shell 暴露（桌面 main 将其接线给书架 manage 面板）。
  if (actions.isEditorEntrySuppressed?.() !== true) {
    readerShell.appendChild(enterEditorBtn);
  }

  const mobileBackToShelf = document.createElement('button');
  mobileBackToShelf.type = 'button';
  mobileBackToShelf.id = 'lightink-mobile-back-to-shelf';
  mobileBackToShelf.className = 'lightink-mobile-back-to-shelf';
  const mobileShelfLabel = document.createElement('span');
  mobileBackToShelf.append(createIcon(document, 'arrowLeft'), mobileShelfLabel);
  mobileBackToShelf.addEventListener('click', () => enterReaderHomeWorkspace(actions));

  function syncTriggerLabels(): void {
    menuTrigger.setAttribute('aria-label', actions.t(
      touchPrimary && chrome.isRevealed('menu') ? 'chrome.hideMenu' : 'chrome.showMenu',
    ));
    tabsTrigger.setAttribute('aria-label', actions.t(
      touchPrimary && chrome.isRevealed('tabs') ? 'chrome.hideTabs' : 'chrome.showTabs',
    ));
  }

  function syncTravelLabels(): void {
    syncTriggerLabels();
    exitFocusLabel.textContent = actions.t('view.exitFocusWriting');
    exitFocus.title = exitFocusLabel.textContent;
    exitFocus.setAttribute('aria-label', exitFocus.title);
    focusButton.title = actions.t('view.focusWriting');
    focusButton.setAttribute('aria-label', focusButton.title);
    outlineButton.title = `${actions.t('outline.title')} (${sc(actions, 'Ctrl+Shift+L')})`;
    outlineButton.setAttribute('aria-label', actions.t('outline.title'));
    const locale = actions.getLocale();
    const editorLabel = workspaceTravelLabel('editor', locale);
    const readerHomeLabel = workspaceTravelLabel('readerHome', locale);
    const backToShelfLabel = locale === 'en' ? 'Back to Shelf' : '返回书架';
    enterEditorLabel.textContent = editorLabel;
    enterEditorBtn.title = editorLabel;
    enterEditorBtn.setAttribute('aria-label', editorLabel);
    shelfLabel.textContent = locale === 'en' ? 'Shelf' : '书架';
    enterReaderHomeBtn.title = readerHomeLabel;
    enterReaderHomeBtn.setAttribute('aria-label', backToShelfLabel);
    mobileShelfLabel.textContent = backToShelfLabel;
    mobileBackToShelf.title = backToShelfLabel;
    mobileBackToShelf.setAttribute('aria-label', backToShelfLabel);
    const newTabRaw = actions.t('chrome.newTab', { shortcut: sc(actions, 'Ctrl+N') });
    const newTabLabel =
      newTabRaw === 'chrome.newTab'
        ? `${locale === 'en' ? 'New document' : '新建文档'} (${sc(actions, 'Ctrl+N')})`
        : newTabRaw;
    newTabBtn.title = newTabLabel;
    newTabBtn.setAttribute('aria-label', newTabLabel);
    if (commandPaletteEnabled) {
      const shortcut = sc(actions, 'Ctrl+Shift+P');
      const raw = actions.t('palette.triggerWithShortcut', { shortcut });
      const paletteLabel =
        raw === 'palette.triggerWithShortcut'
          ? `${locale === 'en' ? 'Command Palette' : '命令面板'} (${shortcut})`
          : raw;
      commandPaletteBtn.title = paletteLabel;
      commandPaletteBtn.setAttribute('aria-label', paletteLabel);
    }
    if (editorAssistantEnabled) {
      const assistantLabel = locale === 'en' ? 'Assistant' : '助手';
      assistantText.textContent = assistantLabel;
      editorAssistantBtn.title = assistantLabel;
      editorAssistantBtn.setAttribute('aria-label', assistantLabel);
    }
    if (editorSettingsEnabled) {
      const settingsLabel = locale === 'en' ? 'Settings' : '设置';
      editorSettingsBtn.title = settingsLabel;
      editorSettingsBtn.setAttribute('aria-label', settingsLabel);
    }
  }
  syncTravelLabels();

  const editorArea = document.createElement('div');
  editorArea.id = 'lightink-editor-area';
  const companionResizer = document.createElement('div');
  companionResizer.id = 'lightink-companion-resizer';
  companionResizer.className = 'lightink-companion-resizer';
  companionResizer.setAttribute('role', 'separator');
  companionResizer.setAttribute('aria-orientation', 'vertical');
  companionResizer.hidden = true;
  const companionPane = document.createElement('aside');
  companionPane.id = 'lightink-companion-pane';
  companionPane.className = 'lightink-companion-pane';
  companionPane.hidden = true;
  const outlineSidebar = document.createElement('div');
  outlineSidebar.id = 'lightink-outline-sidebar';
  const mainRow = document.createElement('div');
  mainRow.id = 'lightink-main';
  mainRow.replaceChildren(outlineSidebar, editorArea, companionResizer, companionPane);

  // T5/R3：状态栏槽位（根部最后一行，默认空——状态栏关闭时不渲染任何内容）。
  const statusBarHost = document.createElement('div');
  statusBarHost.id = 'lightink-status-bar-host';

  // 下拉菜单栏（语言切换时 rebuildMenus 整栏重建）。
  function wireHelpCheatsheet(menus: Menu[]): void {
    const helpMenu = menus.find((m) => m.id === 'help');
    if (helpMenu === undefined) return;
    const cheatsheetItem = helpMenu.items.find((i) => i.id === 'help-cheatsheet');
    if (cheatsheetItem !== undefined) {
      cheatsheetItem.action = () => showCheatsheet(options.shortcutBindings());
    }
  }

  const initialMenus = buildMenus(menuActions);
  wireHelpCheatsheet(initialMenus);
  const menuBar = createMenuBar({
    menus: initialMenus,
    loadingLabel: () => actions.t('menu.loading'),
    overflowLabel: () => actions.t('menu.more'),
    onOpenChange: (openMenuId) => {
      const hold = openMenuId !== null;
      chrome.setHold('menu', hold);
      syncMenuChrome();
      // setHold(false) schedules leave hysteresis when pointer already left;
      // resync class after the controller timer so is-menu-revealed can clear.
      if (!hold) {
        afterLeaveSync(syncMenuChrome);
      }
    },
  });
  const chromeDrag = document.createElement('div');
  chromeDrag.className = 'lightink-chrome-drag';
  chromeDrag.setAttribute('data-tauri-drag-region', '');
  chromeDrag.setAttribute('aria-hidden', 'true');
  const tabsDrag = document.createElement('div');
  tabsDrag.className = 'lightink-chrome-drag lightink-chrome-drag--tabs';
  tabsDrag.setAttribute('data-tauri-drag-region', '');
  tabsDrag.setAttribute('aria-hidden', 'true');
  const focusTitle = document.createElement('span');
  focusTitle.className = 'lightink-focus-title';
  focusTitle.setAttribute('data-tauri-drag-region', '');
  toolbar.append(menuBar.element, focusTitle, chromeDrag);
  if (commandPaletteEnabled) {
    toolbar.append(commandPaletteBtn);
  }
  toolbar.append(enterReaderHomeBtn);
  if (actions.onToggleFocusWriting && !actions.isEditorEntrySuppressed?.()) toolbar.append(exitFocus);
  if (editorAssistantEnabled) {
    toolbar.append(editorAssistantBtn);
  }
  if (editorSettingsEnabled) {
    toolbar.append(editorSettingsBtn);
  }
  const releaseMenuSpace = menuBar.watchSpace(chromeDrag);

  function rebuildMenus(): void {
    const next = buildMenus(menuActions);
    wireHelpCheatsheet(next);
    menuBar.rebuild(next, {
      loadingLabel: () => actions.t('menu.loading'),
      overflowLabel: () => actions.t('menu.more'),
    });
    syncTravelLabels();
    syncAnchorLabels();
    titlebar.retranslate();
  }
  rebuildMenusRef = rebuildMenus;

  function refreshReaderPreferences(): void {
    fallbackReaderTypography = loadReaderTypography(storage);
    applyReaderChrome();
    rebuildMenus();
  }

  const titlebar: WindowTitlebar = createWindowTitlebar(document, {
    getLocale: () => actions.getLocale(),
  });

  // The brand stays draggable even when navigation is unpinned.
  const anchor = document.createElement('div');
  anchor.id = 'lightink-titlebar-anchor';
  anchor.className = 'lightink-titlebar-anchor';
  const anchorBrand = document.createElement('span');
  anchorBrand.className = 'lightink-titlebar-brand';
  anchorBrand.setAttribute('data-tauri-drag-region', '');
  anchorBrand.setAttribute('aria-hidden', 'true');
  const anchorMenuBtn = document.createElement('button');
  anchorMenuBtn.type = 'button';
  anchorMenuBtn.id = 'lightink-titlebar-anchor-menu';
  anchorMenuBtn.className = 'lightink-titlebar-anchor-btn';
  anchorMenuBtn.appendChild(createIcon(document, 'menu'));
  const anchorThemeBtn = document.createElement('button');
  anchorThemeBtn.type = 'button';
  anchorThemeBtn.id = 'lightink-titlebar-anchor-theme';
  anchorThemeBtn.className = 'lightink-titlebar-anchor-btn';
  anchorThemeBtn.setAttribute('aria-expanded', 'false');
  anchorThemeBtn.append(
    createIcon(document, 'moon', 'lightink-icon lightink-theme-to-dark'),
    createIcon(document, 'sun', 'lightink-icon lightink-theme-to-light'),
  );
  anchor.append(anchorBrand, anchorMenuBtn, anchorThemeBtn);

  function syncAnchorLabels(): void {
    anchorBrand.textContent = actions.t('app.nameShort');
    anchorMenuBtn.setAttribute('aria-label', actions.t('chrome.appMenu'));
    anchorMenuBtn.title = actions.t('chrome.appMenu');
    anchorThemeBtn.setAttribute('aria-label', actions.t('chrome.themeQuickSwitch'));
    anchorThemeBtn.title = actions.t('chrome.themeQuickSwitch');
  }

  // 主题快切四主题浮层（右键）：普通按钮列表，不携带 role=menu——
  // §5.6「同一时刻至多一个 role=menu 可见」，与菜单栏下拉互斥。
  let themeFlyout: HTMLElement | null = null;
  function closeThemeFlyout(): void {
    themeFlyout?.remove();
    themeFlyout = null;
    anchorThemeBtn.setAttribute('aria-expanded', 'false');
    if (typeof document.removeEventListener === 'function') {
      document.removeEventListener('pointerdown', onThemeFlyoutPointerDown, true);
      document.removeEventListener('keydown', onThemeFlyoutKeyDown, true);
    }
  }
  function onThemeFlyoutPointerDown(event: Event): void {
    const target = event.target as HTMLElement | null;
    if (target !== null && themeFlyout !== null && themeFlyout.contains(target)) {
      return;
    }
    if (target && anchorThemeBtn.contains(target)) {
      return;
    }
    closeThemeFlyout();
  }
  function onThemeFlyoutKeyDown(event: KeyboardEvent): void {
    if (!themeFlyout || isImeComposing(event)) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeThemeFlyout();
      anchorThemeBtn.focus();
    } else if (event.key === 'Tab') {
      closeThemeFlyout();
      anchorThemeBtn.focus();
    } else if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      const buttons = Array.from(themeFlyout.querySelectorAll('button'));
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
        : (index + step + buttons.length) % buttons.length;
      buttons[next]?.focus();
    }
  }
  function openThemeFlyout(): void {
    menuBar.closeAll();
    closeThemeFlyout();
    let selected: HTMLButtonElement | null = null;
    const flyout = document.createElement('div');
    flyout.className = 'lightink-titlebar-theme-flyout';
    flyout.setAttribute('aria-label', actions.t('chrome.themeMenu'));
    for (const theme of BUILTIN_THEMES) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'lightink-titlebar-theme-item';
      item.dataset.themeId = theme.id;
      item.textContent = actions.t(`theme.${theme.id}`);
      if (actions.getCurrentThemeId() === theme.id) {
        selected = item;
        item.classList.add('is-current');
        item.setAttribute('aria-current', 'true');
      }
      item.addEventListener('click', () => {
        actions.onApplyTheme(theme.id);
        closeThemeFlyout();
        anchorThemeBtn.focus?.();
      });
      flyout.appendChild(item);
    }
    anchor.appendChild(flyout);
    themeFlyout = flyout;
    anchorThemeBtn.setAttribute('aria-expanded', 'true');
    (selected ?? flyout.querySelector('button'))?.focus?.();
    if (typeof document.addEventListener === 'function') {
      document.addEventListener('pointerdown', onThemeFlyoutPointerDown, true);
      document.addEventListener('keydown', onThemeFlyoutKeyDown, true);
    }
  }
  syncAnchorLabels();

  chromeHost.replaceChildren(mobileBackToShelf, toolbar, menuTrigger);
  tabsHost.replaceChildren(tabsTrigger, outlineButton, tabBar);
  if (actions.onToggleFocusWriting && !actions.isEditorEntrySuppressed?.()) {
    tabsHost.appendChild(focusButton);
  }
  root.replaceChildren(
    titlebar.element,
    anchor,
    chromeHost,
    tabsHost,
    readerShell,
    mainRow,
    statusBarHost,
  );
  root.classList.add('lightink-immersive');

  let lastWorkspaceSurface: WorkspaceSnapshot['surface'] | null = null;

  function applyWorkspace(snapshot: Pick<WorkspaceSnapshot, 'mode' | 'surface'>): void {
    // 首屏工作区落定后清理 preflight.ts 写入的内联底色，交回 CSS 主题令牌接管。
    const docRoot = typeof document !== 'undefined' ? document.documentElement : null;
    if (docRoot != null && docRoot.dataset?.preflight === '1') {
      docRoot.style.backgroundColor = '';
      docRoot.style.colorScheme = '';
      delete docRoot.dataset.preflight;
    }
    applyWorkspaceSurface(root, snapshot);
    applyWorkspaceSurface(mainRow, snapshot);
    applyWorkspaceSurface(editorArea, snapshot);
    const editorChrome = snapshot.surface === 'editor';
    const shelfChrome = snapshot.surface === 'shelf';
    const enteringEditor =
      editorChrome && lastWorkspaceSurface !== null && lastWorkspaceSurface !== 'editor';
    setChromeSetVisible(chromeHost, editorChrome);
    setChromeSetVisible(tabsHost, editorChrome);
    enterReaderHomeBtn.hidden = !editorChrome;
    if (commandPaletteEnabled) {
      commandPaletteBtn.hidden = !editorChrome;
    }
    if (editorSettingsEnabled) {
      editorSettingsBtn.hidden = !editorChrome;
    }
    // 恢复锚点只在编辑器表面常显（书架/阅读器无菜单 chrome 可恢复）。
    setChromeSetVisible(anchor, editorChrome);
    setChromeSetVisible(readerShell, shelfChrome);
    setChromeSetVisible(statusBarHost, !shelfChrome);
    // R5：阅读表面走 createReaderChrome backToShelf，不常驻浮层返回。
    setChromeSetVisible(mobileBackToShelf, editorChrome);
    if (!editorChrome) {
      menuBar.closeAll();
      closeThemeFlyout();
    } else if (enteringEditor) {
      // Manage → 编辑 must land on a usable File/Edit bar, not a 6px strip
      // buried under the caption overlay.
      chrome.reveal('menu');
      chrome.reveal('tabs');
      syncMenuChrome();
      syncTabsChrome();
    }
    lastWorkspaceSurface = snapshot.surface;
    applyReaderChrome();
  }

  applyWorkspace(resolveShellSnapshot(actions));

  function syncMenuChrome(): void {
    const revealed = chrome.isRevealed('menu');
    const pinned = chrome.isPinned('menu');
    chromeHost.classList.toggle('is-menu-revealed', revealed);
    chromeHost.classList.toggle('is-chrome-pinned', pinned);
    menuTrigger.setAttribute('aria-expanded', revealed ? 'true' : 'false');
    syncTriggerLabels();
    menuTrigger.hidden = pinned;
    anchorMenuBtn.hidden = pinned;
    anchor.dataset.pinned = String(pinned);
  }

  function syncTabsChrome(): void {
    const revealed = chrome.isRevealed('tabs');
    const pinned = chrome.isPinned('tabs');
    tabsHost.classList.toggle('is-tabs-revealed', revealed);
    tabsHost.classList.toggle('is-chrome-pinned', pinned);
    tabsTrigger.setAttribute('aria-expanded', revealed ? 'true' : 'false');
    syncTriggerLabels();
    tabsTrigger.hidden = pinned;
  }

  function persistPinPrefs(): void {
    saveChromePinPrefs(storage, {
      menu: chrome.isPinned('menu'),
      tabs: chrome.isPinned('tabs'),
    });
  }

  function isChromePinned(): boolean {
    return chrome.isPinned('menu') && chrome.isPinned('tabs');
  }

  function setChromePinned(pinned: boolean): void {
    chrome.setPinned('menu', pinned);
    chrome.setPinned('tabs', pinned);
    syncMenuChrome();
    syncTabsChrome();
    persistPinPrefs();
    if (!pinned) {
      afterLeaveSync(syncMenuChrome);
      afterLeaveSync(syncTabsChrome);
    }
  }

  function toggleChromePinned(): boolean {
    const next = !isChromePinned();
    setChromePinned(next);
    return next;
  }

  function revealMenu(): void {
    chrome.reveal('menu');
    syncMenuChrome();
    menuBar.openMenu('file');
  }

  function toggleMenuChrome(): void {
    chrome.toggle('menu');
    syncMenuChrome();
    if (!chrome.isRevealed('menu')) {
      menuBar.closeAll();
    }
  }

  function toggleTabsChrome(): void {
    chrome.toggle('tabs');
    syncTabsChrome();
  }

  function setTabsHold(hold: boolean): void {
    chrome.setHold('tabs', hold);
    syncTabsChrome();
    // Match pointerleave: hold release may schedule leave while revealed is still
    // true; delayed sync clears is-tabs-revealed after hysteresis.
    if (!hold) {
      afterLeaveSync(syncTabsChrome);
    }
  }

  function afterLeaveSync(sync: () => void): void {
    // Match chrome-controller leave hysteresis (180ms) with a small buffer.
    const schedule =
      typeof setTimeout === 'undefined'
        ? (fn: () => void) => {
            fn();
            return 0;
          }
        : (fn: () => void) => setTimeout(fn, 200);
    schedule(sync);
  }

  function bindSurfacePointer(
    surface: 'menu' | 'tabs',
    elements: readonly HTMLElement[],
    sync: () => void,
  ): void {
    for (const el of elements) {
      el.addEventListener('pointerenter', () => {
        chrome.pointerEnter(surface);
        sync();
      });
      el.addEventListener('pointerleave', () => {
        chrome.pointerLeave(surface);
        afterLeaveSync(sync);
      });
    }
  }

  // 触屏下无稳定 hover：不绑定 pointerenter/pointerleave reveal，触发条改为
  // 点按切换（见下方 click 处理）；桌面 hover 路径逐字节保持现状。
  if (!touchPrimary) {
    bindSurfacePointer('menu', [menuTrigger, toolbar], syncMenuChrome);
    bindSurfacePointer('tabs', [tabsTrigger, tabBar], syncTabsChrome);
  }

  menuTrigger.addEventListener('click', () => {
    if (touchPrimary) {
      toggleMenuChrome();
      return;
    }
    chrome.reveal('menu');
    syncMenuChrome();
  });
  menuTrigger.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (touchPrimary) return toggleMenuChrome();
      chrome.reveal('menu');
      syncMenuChrome();
    }
  });

  tabsTrigger.addEventListener('click', () => {
    if (touchPrimary) {
      toggleTabsChrome();
      return;
    }
    chrome.reveal('tabs');
    syncTabsChrome();
  });
  tabsTrigger.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (touchPrimary) return toggleTabsChrome();
      chrome.reveal('tabs');
      syncTabsChrome();
    }
  });

  // 纸墨工作室 §4.1：收起 chrome 后一键找回——☰ 单击恢复钉住态并直达菜单。
  anchorMenuBtn.addEventListener('click', () => {
    if (!isChromePinned()) {
      setChromePinned(true);
    }
    chrome.reveal('menu');
    syncMenuChrome();
    menuBar.openMenu('file');
  });
  // 主题快切：单击浅↔深（同 Ctrl+J）；右键出四主题浮层（§3.1）。
  anchorThemeBtn.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' || isImeComposing(event)) return;
    event.preventDefault();
    openThemeFlyout();
  });
  anchorThemeBtn.addEventListener('click', () => {
    closeThemeFlyout();
    actions.onToggleTheme();
  });
  anchorThemeBtn.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    openThemeFlyout();
  });

  // Tab context-menu hold is owned by main via setTabsHold + createContextMenu onClose.

  syncMenuChrome();
  syncTabsChrome();

  function showCheatsheet(bindings: readonly CheatBinding[]): void {
    if (hasActiveModalOverlay(document)) return;
    const overlay = document.createElement('div');
    overlay.className = 'lightink-modal-overlay lightink-keys-overlay';
    if (typeof document.getElementById === 'function') {
      const host = inferDialogThemeHost(document);
      if (host !== null) adoptDialogSurfaceTheme(overlay, host);
    }

    const dialog = document.createElement('div');
    dialog.className = 'lightink-modal-dialog lightink-keys-dialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    const head = document.createElement('div');
    head.className = 'lightink-modal-head';
    const title = document.createElement('div');
    title.className = 'lightink-modal-title';
    title.textContent = actions.t('help.cheatsheet');
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'lightink-modal-dismiss';
    close.setAttribute('aria-label', actions.t('dialog.close'));
    close.title = actions.t('dialog.close');
    close.append(createIcon(document, 'close'));
    head.append(title, close);
    labelModal(dialog, title);

    const search = document.createElement('label');
    search.className = 'lightink-dialog-search';
    const input = document.createElement('input');
    input.type = 'search';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.placeholder = actions.t('help.keys.search');
    input.setAttribute('aria-label', input.placeholder);
    search.append(createIcon(document, 'search'), input);
    const results = document.createElement('div');
    results.className = 'lightink-keys-results';
    results.tabIndex = 0;
    results.setAttribute('aria-label', title.textContent);
    results.setAttribute('role', 'region');

    const filter = (): void => {
      const sections = [];
      for (const [name, group] of groupShortcuts(bindings, input.value || '')) {
        const section = document.createElement('section');
        if (name) {
          const label = document.createElement('h3');
          label.textContent = name;
          section.append(label);
        }
        section.append(renderCheatsheet(group));
        sections.push(section);
      }
      if (sections.length === 0) {
        const empty = document.createElement('p');
        empty.setAttribute('role', 'status');
        empty.textContent = actions.t('palette.empty');
        sections.push(empty);
      }
      results.replaceChildren(...sections);
      results.scrollTop = 0;
    };
    filter();
    input.addEventListener('input', filter);
    input.addEventListener('keydown', (event) => {
      if (event.isComposing || !['PageDown', 'PageUp'].includes(event.key)) return;
      event.preventDefault();
      results.scrollTop += (event.key === 'PageDown' ? 1 : -1) * results.clientHeight * 0.9;
    });
    dialog.append(head, search, results);
    overlay.appendChild(dialog);
    const dismiss = mountModalFocus(document, overlay, dialog, {
      initialFocus: input,
      onEscape: () => {
        if (input.value) {
          input.value = '';
          filter();
          input.focus();
        } else {
          dismiss();
        }
      },
    });
    overlay.addEventListener('pointerdown', (event) => {
      if (event.target === overlay) dismiss();
    });
    close.addEventListener('click', dismiss);
  }

  function renderTabBar(
    tabs: readonly ShellTabInfo[],
    activeId: string | null,
    callbacks: TabBarCallbacks,
  ): void {
    if (editorAssistantEnabled) {
      // 无活动 Markdown 文档时入口不出现（宿主 hasActiveDocument 缺省视为可用）。
      syncEditorAssistant();
    }
    focusButton.hidden = actions.hasActiveDocument?.() === false;
    focusTitle.textContent = tabs.find((tab) => tab.id === activeId)?.title ?? '';
    // Always render the full open-tab list; visibility is chrome pin/reveal CSS only.
    tabBar.replaceChildren(
      ...tabs.map((tab) => {
        const item = document.createElement('div');
        item.className = 'lightink-tab';
        item.dataset.tabId = tab.id;
        if (tab.id === activeId) {
          item.classList.add('active');
        }
        if (tab.dirty) {
          item.classList.add('dirty');
        }
        // 中键关闭（浏览器/编辑器惯例）：mousedown 先吞掉中键的
        // autoscroll 起始，auxclick 才执行关闭。
        item.addEventListener('mousedown', (event) => {
          if (event.button === 1) {
            event.preventDefault();
          }
        });
        item.addEventListener('auxclick', (event) => {
          if (event.button !== 1) {
            return;
          }
          event.preventDefault();
          callbacks.onClose(tab.id);
        });
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'lightink-tab-button';
        btn.id = `lightink-tab-${tab.id}`;
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-selected', tab.id === activeId ? 'true' : 'false');
        btn.setAttribute('aria-controls', `lightink-panel-${tab.id}`);
        btn.tabIndex = tab.id === activeId ? 0 : -1;
        const label = document.createElement('span');
        label.className = 'lightink-tab-label';
        label.textContent = tab.title;
        // 纸墨工作室 §3.11：脏标双态圆点（未保存=warning 实心点；已存=无点），
        // 取代旧的「● 」文字前缀，标签文本保持纯净（省略号计算不再被前缀干扰）。
        if (tab.dirty) {
          const dirtyDot = document.createElement('span');
          dirtyDot.className = 'lightink-tab-dirty';
          dirtyDot.dataset.dirty = 'true';
          dirtyDot.setAttribute('aria-hidden', 'true');
          btn.appendChild(dirtyDot);
        } else {
          btn.appendChild(createIcon(document, 'document'));
        }
        btn.title = tab.title;
        btn.appendChild(label);
        btn.addEventListener('click', () => callbacks.onSwitch(tab.id));
        btn.addEventListener('keydown', (event) => {
          const current = tabs.findIndex((candidate) => candidate.id === tab.id);
          let next = current;
          if (event.key === 'ArrowRight') next = (current + 1) % tabs.length;
          else if (event.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length;
          else if (event.key === 'Home') next = 0;
          else if (event.key === 'End') next = tabs.length - 1;
          else if (event.key === 'Delete') {
            event.preventDefault();
            callbacks.onClose(tab.id);
            return;
          } else {
            return;
          }
          event.preventDefault();
          const target = tabs[next];
          if (target === undefined) return;
          callbacks.onSwitch(target.id);
          const targetItem = Array.from(tabBar.children).find(
            (candidate) => (candidate as HTMLElement).dataset.tabId === target.id,
          );
          const targetButton = Array.from(targetItem?.children ?? []).find((child) =>
            child.classList.contains('lightink-tab-button'),
          );
          (targetButton as HTMLButtonElement | undefined)?.focus();
        });
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'lightink-tab-close';
        close.appendChild(createIcon(document, 'close'));
        const closeLabel = actions.t('chrome.closeTab', { title: tab.title });
        close.setAttribute('aria-label', closeLabel);
        close.setAttribute('title', closeLabel);
        close.addEventListener('click', (e) => {
          e.stopPropagation();
          callbacks.onClose(tab.id);
        });
        item.append(btn, close);
        return item;
      }),
      newTabBtn,
      tabsDrag,
    );
    // 激活标签可能因横向溢出在视野外（切换/新建时滚到它，inline:'nearest'
    // 已在视野内则不产生位移）。
    const activeEl = Array.from(tabBar.children).find((child) =>
      (child as HTMLElement).classList?.contains('active'),
    ) as HTMLElement | undefined;
    if (activeEl !== undefined && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  return {
    toolbar,
    setFocusWriting(active) {
      root.classList.toggle('is-focus-writing', active);
      exitFocus.hidden = !active;
      if (active) menuBar.closeAll();
    },
    tabBar,
    mainRow,
    editorArea,
    companionResizer,
    companionPane,
    outlineSidebar,
    outlineButton,
    statusBarHost,
    chrome,
    revealMenu,
    toggleMenuChrome,
    toggleTabsChrome,
    setTabsHold,
    isChromePinned,
    setChromePinned,
    toggleChromePinned,
    rebuildMenus,
    openCheatsheet: () => showCheatsheet(options.shortcutBindings()),
    refreshReaderPreferences,
    setReaderTypography: (patch) => {
      menuActions.onSetReaderTypography?.(patch);
    },
    applyWorkspace,
    titlebar: titlebar.element,
    enterEditorButton: enterEditorBtn,
    renderTabBar,
    destroy: () => {
      releaseMenuSpace();
      assistantConfigEpoch += 1;
      closeThemeFlyout();
      titlebar.dispose();
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('keydown', onReaderLayoutShortcut, true);
        document.removeEventListener(ASSISTANT_AI_CONFIGURED_EVENT, onAssistantConfigured);
      }
    },
  };
}
