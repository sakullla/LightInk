/**
 * Manage page (管理): a grouped settings page — appearance / reading
 * preferences / storage & cache / sync / other — with a cache-limit
 * dialog instead of a second page.
 *
 * Owns the manage DOM and the dialog state machine (`home | cache-limit`).
 * The dialog follows overlay Escape semantics: while it is open, a
 * (synthetic) Escape — including the Android back key dispatched through
 * ui/back-navigation.ts — is consumed to close it; on the manage home
 * nothing is consumed and the press falls through.
 */

import { invoke } from '@tauri-apps/api/core';
import { createIcon } from '../ui/icons.js';
import { showConfirmDialog } from '../ui/confirm-dialog.js';
import type { LibraryClient } from './library-client.js';
import type { ConcealBossKeysStatus } from '../conceal/conceal-client.js';
import {
  applyConcealScene,
  CONCEAL_GRADIENT_PRESETS,
  CONCEAL_SCENE_CHOICES,
  concealSceneOf,
  isSameHotkeyCombo,
  isValidConcealColor,
  isValidHotkeyCombo,
  type ConcealGradientPreset,
  type ConcealPrefs,
  type ConcealScene,
  type ConcealSceneChoice,
} from '../conceal/conceal-prefs.js';
import {
  concealCustomEffect,
  concealSceneResult,
  type ConcealEffectLabels,
  type ConcealSceneResultLabels,
} from '../conceal/conceal-status.js';
import {
  AI_TARGET_LANG_VALUES,
  type AiTargetLangValue,
} from '../reader/ai-target-lang.js';
import {
  applyLibraryTheme,
  LIBRARY_THEMES,
  LIBRARY_THEME_STORAGE_KEY,
  loadLibraryTheme,
  mountLibraryOverlay,
  parseLibraryTheme,
  saveLibraryTheme,
  type LibraryThemeId,
  type LibraryThemeStorage,
} from './library-theme.js';
import {
  aiErrorMessage,
  aiMissingSummary,
  canonicalAiGap,
  dispatchAiConfigured,
  fallbackAiConfigStatus,
  invokeAiForgetKey,
  invokeAiGetConfig,
  invokeAiSaveConfig,
  invokeAiStoreKey,
  invokeAiTestConnection,
  isAiEndpointKind,
  AI_ENDPOINT_KINDS,
  type AiConfigLabels,
  type AiConfigStatusView,
  type AiEndpointKindId,
} from './ai-config-shared.js';
import {
  READER_PAGE_TURN_STYLES,
  READER_PREFS_STORAGE_KEY,
  applyReaderPrefs,
  loadReaderPrefs,
  saveReaderPrefs,
  type ReaderPrefsStorage,
  type ReaderPageTurnStyle,
} from '../reader/reader-prefs.js';

export { AI_TARGET_LANG_VALUES };
export type { AiTargetLangValue };
export type { ConcealBossKeysStatus } from '../conceal/conceal-client.js';

// AI 配置单一权威已抽至 `./ai-config-shared.js`（R3）：此处按原签名再导出，
// 既有消费方（library-view 等）不感知搬迁；新代码应直接 import shared。
export {
  AI_ENDPOINT_DEFAULT_BASE_URLS,
  AI_ENDPOINT_KINDS,
  AI_ERROR_LABEL_KEYS,
  READER_AI_CONFIGURED_EVENT,
  aiErrorMessage,
  aiMissingSummary,
  canonicalAiGap,
  dispatchAiConfigured,
  fallbackAiConfigStatus,
  invokeAiForgetKey,
  invokeAiGetConfig,
  invokeAiSaveConfig,
  invokeAiStoreKey,
  invokeAiTestConnection,
  isAiEndpointKind,
  parseAiConfigStatus,
} from './ai-config-shared.js';
export type {
  AiConfigLabels,
  AiConfigInputView,
  AiConfigStatusView,
  AiConfiguredDetail,
  AiEndpointDefaultView,
  AiEndpointKindId,
  AiTestResultView,
} from './ai-config-shared.js';

export type ManageSubpage = 'home' | 'cache-limit';

/** 摸鱼段（R2/R5–R10/R13）的显示文案（main.ts 以 i18n 装配）。 */
export interface ConcealManageLabels extends ConcealSceneResultLabels, ConcealEffectLabels {
  readonly group: string;
  readonly groupHint: string;
  /** R15 摸鱼总开关与提示（关闭后整段其余控件隐藏、全部效果撤销）。 */
  readonly enabled: string;
  readonly enabledHint: string;
  readonly bossKeyHint: string;
  readonly macBossKeyHint: string;
  readonly bossKey1: string;
  readonly bossKey2: string;
  readonly bossKeyActive: string;
  readonly bossKeyEmpty: string;
  readonly bossKeyInvalid: string;
  readonly bossKeySame: string;
  readonly bossKeyUnregistered: string;
  readonly background: string;
  readonly backgroundTheme: string;
  readonly backgroundPresets: Readonly<Record<ConcealGradientPreset, string>>;
  readonly backgroundCustom: string;
  readonly customFrom: string;
  readonly customTo: string;
  readonly transparentMode: string;
  readonly contentOpacity: string;
  readonly hideTop: string;
  readonly hideBody: string;
  readonly hideBottom: string;
  readonly alwaysOnTop: string;
  readonly miniWindow: string;
  readonly clickThrough: string;
  readonly clickThroughHint: string;
  /** 后台运行开关与开启后的行为提示。 */
  readonly runInBackground: string;
  readonly runInBackgroundHint: string;
  readonly sceneNormal: string;
  readonly sceneHideOnLeave: string;
  readonly sceneFloating: string;
  readonly sceneCustom: string;
  readonly groupDodge: string;
  readonly groupDisguise: string;
  readonly groupFloat: string;
  readonly groupExit: string;
  readonly exitHint: string;
  readonly needsTransparent: string;
  readonly gradientHidden: string;
  readonly opacityScale: string;
  readonly recordCombo: string;
}

/** 置顶、迷你窗口、透明、穿透被拒绝时，原因留在会话里并贴在该开关旁。 */
export type ConcealSwitchRefusalKey =
  | 'transparentMode'
  | 'alwaysOnTop'
  | 'miniWindow'
  | 'clickThrough';

/** 摸鱼段与 conceal-controller 的接线（注入式，Vitest 可 fake）。 */
export interface ConcealManageDeps {
  readonly labels: () => ConcealManageLabels;
  /** macOS 平台（决定是否展示 Ctrl 默认值说明）。 */
  readonly isMac: boolean;
  /** 当前生效偏好（命令失败的开关已内存回退，回显以它为准）。 */
  readonly getPrefs: () => ConcealPrefs;
  /** 非键位改动：合并→校验→持久化→即时生效（R10）。 */
  readonly update: (update: Partial<ConcealPrefs>) => void;
  /** R2 改键注册（返回注册结果与失败原因）。 */
  readonly updateBossKeys: (primary: string, secondary: string) => Promise<ConcealBossKeysStatus>;
  /**
   * 订阅当前会话的窗口开关拒绝。返回解除订阅。
   * 订阅时可以立刻重放尚未清除的原因（设置页晚于失败创建）。
   */
  readonly subscribeSwitchRefusal?: (
    listener: (key: ConcealSwitchRefusalKey, reason: string) => void,
  ) => () => void;
  /** 用户再次拨动该开关或改场景时清掉会话原因，避免成功后仍贴着旧拒绝。 */
  readonly clearSwitchRefusal?: (key: ConcealSwitchRefusalKey) => void;
}

/**
 * AI 分组的字段/错误标签现由 `AiConfigLabels`（ai-config-shared）持有：
 * 配置向导复用同一份 `AI_ERROR_LABEL_KEYS` 映射，两个 surface 的标签形状
 * 由编译期对齐。此处仅保留管理页专属的分组与操作文案。
 */
export interface LibraryManageLabels extends AiConfigLabels {
  readonly appearance: string;
  readonly libraryTheme: string;
  readonly libraryThemeHint: string;
  readonly readingGroup: string;
  readonly readerPrefsHint: string;
  readonly showProgressBar: string;
  readonly pageTurnStyle: string;
  readonly pageTurnStyleAuto: string;
  readonly pageTurnStyleSlide: string;
  readonly pageTurnStyleFade: string;
  readonly pageTurnStyleCurl: string;
  readonly pageTurnStyleNone: string;
  readonly aiGroup: string;
  readonly aiHint: string;
  readonly aiEndpointOpenaiResponses: string;
  readonly aiEndpointOpenaiChat: string;
  readonly aiEndpointClaudeMessages: string;
  readonly aiKeyClear: string;
  readonly aiKeyShow: string;
  readonly aiKeyHide: string;
  readonly aiKeySavedPlaceholder: string;
  readonly aiAllowHttp: string;
  readonly aiTargetLang: string;
  readonly aiTargetLangAuto: string;
  readonly aiLangZhCN: string;
  readonly aiLangEn: string;
  readonly aiLangJa: string;
  readonly aiLangKo: string;
  readonly aiLangFr: string;
  readonly aiLangDe: string;
  readonly aiLangEs: string;
  readonly aiLangRu: string;
  readonly aiSave: string;
  readonly aiTest: string;
  readonly aiTesting: string;
  readonly aiTestOk: string;
  readonly aiConfigured: string;
  readonly aiSaved: string;
  readonly aiKeyCleared: string;
  readonly storageGroup: string;
  readonly clearCache: string;
  readonly cacheUsage: string;
  readonly cacheLimit: string;
  readonly changeCacheLimit: string;
  readonly apply: string;
  readonly cancel: string;
  readonly syncGroup: string;
  readonly webdavSync: string;
  readonly otherGroup: string;
  readonly importLocal: string;
  readonly markdownEditor: string;
}

export const SETTINGS_LAST_SECTION_KEY = 'lightink.settings.lastSection';

export const SETTINGS_SECTION_IDS = [
  'general',
  'appearance',
  'reading',
  'editor',
  'ai',
  'storage',
  'sync',
  'conceal',
  'updates',
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTION_IDS)[number];

export interface SettingsGeneralDeps {
  readonly getLocale?: () => 'en' | 'zh-CN';
  readonly setLocale?: (locale: 'en' | 'zh-CN') => void;
  readonly getStartupSurface?: () => 'shelf' | 'editor';
  readonly setStartupSurface?: (surface: 'shelf' | 'editor') => void;
  readonly getCloseToTray?: () => boolean;
  readonly setCloseToTray?: (enabled: boolean) => void;
}

export interface SettingsAppearanceDeps {
  readonly getEditorTheme?: () => string;
  readonly setEditorTheme?: (themeId: 'warm-light' | 'cool-light' | 'dark' | 'midnight') => void;
  readonly getReaderTheme?: () => string;
  readonly setReaderTheme?: (themeId: 'white' | 'sepia' | 'gray' | 'night') => void;
}

export interface SettingsEditorDeps {
  readonly getPaperCard?: () => boolean;
  readonly setPaperCard?: (enabled: boolean) => void;
  readonly getAutosave?: () => boolean;
  readonly setAutosave?: (enabled: boolean) => void;
  readonly getDefaultOutline?: () => boolean;
  readonly setDefaultOutline?: (enabled: boolean) => void;
}

export interface SettingsUpdateCheckResult {
  readonly status: 'up-to-date' | 'available' | 'error';
  readonly latestVersion?: string;
  readonly message?: string;
  readonly onOpenUpdate?: () => void;
}

export interface SettingsUpdatesDeps {
  readonly getVersion?: () => string | Promise<string>;
  readonly getAutoCheck?: () => boolean;
  readonly setAutoCheck?: (enabled: boolean) => void;
  readonly onCheckUpdates?: () => Promise<SettingsUpdateCheckResult>;
  readonly onOpenHomepage?: () => void;
  readonly onOpenAbout?: () => void;
  readonly onOpenCheatsheet?: () => void;
  readonly onOpenHelpGuide?: () => void;
  readonly onOpenOnboarding?: () => void;
}

export interface LibraryManageOptions {
  readonly labels: () => LibraryManageLabels;
  readonly themeLabel: (id: LibraryThemeId) => string;
  /** Library root element: shelf theme tokens are applied here. */
  readonly themeRoot: HTMLElement;
  readonly themeStorage?: LibraryThemeStorage | null;
  readonly readerPrefsStorage?: ReaderPrefsStorage | null;
  readonly library: Pick<LibraryClient, 'clearCache' | 'setCacheLimit' | 'cacheStats'>;
  readonly notify: (message: string, kind?: 'error' | 'warning') => void;
  readonly formatError: (error: unknown) => string;
  /** Import a local book; the host view owns post-import navigation. */
  readonly onImport: () => Promise<void>;
  readonly onOpenSyncPanel?: () => void;
  /** Desktop-only entry; the row is suppressed when absent. */
  readonly onEnterEditor?: () => void;
  /** 摸鱼段（R12：仅桌面注入；缺省整段不渲染）。 */
  readonly conceal?: ConcealManageDeps;
  /** Android 平台判定（隐藏仅桌面可用的设置分类与控件）。 */
  readonly isAndroid?: () => boolean;
  /** 顶部返回按钮回调（由宿主返回来源表面或书架）。 */
  readonly onBack?: () => void;
  /** 通用分类接线（语言 / 启动默认表面 / 关闭到托盘）。 */
  readonly general?: SettingsGeneralDeps;
  /** 外观分类扩展（编辑器主题 / 阅读器主题）。 */
  readonly appearance?: SettingsAppearanceDeps;
  /** 编辑器分类接线（纸卡模式 / 自动保存 / 默认大纲）。 */
  readonly editor?: SettingsEditorDeps;
  /** 软件更新与关于分类接线。 */
  readonly updates?: SettingsUpdatesDeps;
}

export interface LibraryManageView {
  readonly element: HTMLElement;
  /** Close the cache-limit dialog and stay on the manage home. */
  showHome(): void;
  /** Switch to a settings category and persist it. */
  selectSection(id: SettingsSectionId): void;
  /** Focus and select the settings search box unless its dialog is open. */
  focusSearch(): boolean;
  /** Current active settings category. */
  getActiveSection(): SettingsSectionId;
  /** Overlay Escape semantics: closes the open dialog; true when consumed. */
  handleEscape(): boolean;
  refreshCache(): Promise<void>;
  retranslate(): void;
  destroy(): void;
}

export function bytesLabel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 && unit > 0 ? value.toFixed(1) : value.toFixed(0)} ${units[unit]}`;
}

/**
 * Cache-limit dialog height budget. The overlay bottom offset (keyboard /
 * safe-area inset) is owned by the touch rules in library.css — no inline
 * paddingBottom here: inline style specificity would override the sheet rule
 * `padding-bottom: max(safe-bottom, keyboard-inset)` and zero out the
 * safe-bottom channel when the keyboard is closed (inconsistent with the
 * group/source sheets). Single deduction (reader-chrome-panels.ts
 * pinFixedOverlay paradigm): on touch the height budget — keyboard-open anchor
 * included — is owned by library.css; desktop keeps the legacy cap.
 */
function applyCacheLimitDialogHeightCap(overlay: HTMLElement, dialog: HTMLElement): void {
  const root = overlay.ownerDocument.documentElement;
  const touch = root.hasAttribute('data-android') || root.hasAttribute('data-touch-primary');
  // 桌面保留既有高度上限（键盘不占位，与改版前等价）。
  if (!touch) {
    dialog.style.maxHeight = 'calc(100dvh - 24px)';
  }
}

function button(doc: Document, text: string, className = ''): HTMLButtonElement {
  const el = doc.createElement('button');
  el.type = 'button';
  if (className !== '') el.className = className;
  el.textContent = text;
  return el;
}

/**
 * radiogroup 内 Arrow/Home/End 移动并激活目标项（WAI-ARIA radio group
 * 惯例）。激活可能触发整组重建（主题色板 renderThemeSwatches 即如此）：
 * click 后旧节点若已脱离文档，按下标重取新节点再聚焦。
 */
function bindRadioGroupKeys(container: HTMLElement, itemSelector: string): void {
  container.addEventListener('keydown', (event) => {
    if (!(event.target instanceof HTMLElement)) {
      return;
    }
    const items = Array.from(container.querySelectorAll<HTMLElement>(itemSelector));
    const index = items.indexOf(event.target);
    if (index < 0 || items.length === 0) {
      return;
    }
    let next: number;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        next = (index + 1) % items.length;
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        next = (index - 1 + items.length) % items.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = items.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const target = items[next]!;
    target.click();
    const fresh = target.isConnected
      ? target
      : container.querySelectorAll<HTMLElement>(itemSelector)[next];
    fresh?.focus();
  });
}

/** 导航行右端的 › 指示（feather chevron，与书库分区标题同 stroke 语言）。 */
function manageRowChevron(doc: Document): SVGElement {
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'lightink-library-manage-row-chevron');
  const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M9 18l6-6-6-6');
  svg.appendChild(path);
  return svg;
}

/** 设置行：左标签 + 可选右端 ›（仅导航/打开面板类行，动作行不加）。 */
function manageRow(
  doc: Document,
  className: string,
  navigates: boolean,
): { readonly button: HTMLButtonElement; readonly label: HTMLSpanElement } {
  const row = button(doc, '', `lightink-library-manage-row ${className}`.trim());
  const label = doc.createElement('span');
  label.className = 'lightink-library-manage-row-label';
  row.append(label);
  if (navigates) {
    row.append(manageRowChevron(doc));
  }
  return { button: row, label };
}

/**
 * 分组折叠时标题下的一行当前值摘要（同摸鱼标题「场景 · 键」的思路，
 * 独立元素以保住 h2 纯文本与折叠隐藏规则的边界）。无内容时保持 hidden。
 */
function groupSummary(doc: Document): HTMLParagraphElement {
  const el = doc.createElement('p');
  el.className = 'lightink-library-manage-group-summary';
  el.hidden = true;
  return el;
}

function setGroupSummary(el: HTMLElement, text: string): void {
  el.textContent = text;
  el.hidden = text === '';
}

/** 翻页动画 select 各档的本地化标签（retranslate 与折叠摘要共用）。 */
function pageTurnStyleLabels(l: LibraryManageLabels): Record<ReaderPageTurnStyle, string> {
  return {
    auto: l.pageTurnStyleAuto,
    slide: l.pageTurnStyleSlide,
    fade: l.pageTurnStyleFade,
    curl: l.pageTurnStyleCurl,
    none: l.pageTurnStyleNone,
  };
}

// ── AI 提供商分组(R2)：命令封装、defaults 解析、错误映射与事件常量已抽至
// ai-config-shared.ts（R3 单一权威），上方按原签名再导出；下方只保留表单 UI。 ──

/** 目标语言覆盖项的下拉标签（retranslate 与分组摘要共用）。 */
function aiTargetLangLabel(value: AiTargetLangValue, l: LibraryManageLabels): string {
  switch (value) {
    case 'auto': return l.aiTargetLangAuto;
    case 'zh-CN': return l.aiLangZhCN;
    case 'en': return l.aiLangEn;
    case 'ja': return l.aiLangJa;
    case 'ko': return l.aiLangKo;
    case 'fr': return l.aiLangFr;
    case 'de': return l.aiLangDe;
    case 'es': return l.aiLangEs;
    case 'ru': return l.aiLangRu;
  }
}

function manageLabelsAreEnglish(l: LibraryManageLabels): boolean {
  return l.cancel === 'Cancel';
}

/** 清理缓存确认：点名已下载缓存，并说明书库条目还在。 */
function cacheClearPrompt(l: LibraryManageLabels): { title: string; message: string } {
  if (manageLabelsAreEnglish(l)) {
    return {
      title: 'Clear downloaded cache',
      message: 'This clears downloaded cache only. Library entries stay.',
    };
  }
  return {
    title: '清理已下载缓存',
    message: '清掉的是已下载缓存，书库条目还会留着。',
  };
}

/** 占位说明要解释怎么填，不能只把字段名再写一遍。 */
function aiFieldHints(l: LibraryManageLabels): { baseUrl: string; model: string; key: string } {
  if (manageLabelsAreEnglish(l)) {
    return {
      baseUrl: 'https://api.openai.com/v1',
      model: 'e.g. gpt-4o-mini',
      key: 'Paste your API key',
    };
  }
  return {
    baseUrl: 'https://api.openai.com/v1',
    model: '例如 gpt-4o-mini',
    key: '粘贴服务商提供的密钥',
  };
}

interface ManageNavTexts {
  readonly searchPlaceholder: string;
  readonly clearSearch: string;
  readonly anchorsLabel: string;
  readonly emptyTitle: string;
  readonly clearFilter: string;
}

function manageNavTexts(l: LibraryManageLabels): ManageNavTexts {
  if (manageLabelsAreEnglish(l)) {
    return {
      searchPlaceholder: 'Search settings',
      clearSearch: 'Clear',
      anchorsLabel: 'Settings sections',
      emptyTitle: 'No matching settings',
      clearFilter: 'Clear filter',
    };
  }
  return {
    searchPlaceholder: '搜索设置',
    clearSearch: '清除',
    anchorsLabel: '设置分类',
    emptyTitle: '没有匹配的设置项',
    clearFilter: '清空筛选',
  };
}

interface SettingHit {
  readonly name: string;
  readonly target: HTMLElement;
}

interface SettingsExtraTexts {
  readonly title: string;
  readonly back: string;
  readonly generalGroup: string;
  readonly generalHint: string;
  readonly language: string;
  readonly startupSurface: string;
  readonly startupShelf: string;
  readonly startupEditor: string;
  readonly closeToTray: string;
  readonly closeToTrayHint: string;
  readonly editorTheme: string;
  readonly readerTheme: string;
  readonly editorThemeWarm: string;
  readonly editorThemeCool: string;
  readonly editorThemeDark: string;
  readonly editorThemeMidnight: string;
  readonly readerThemeWhite: string;
  readonly readerThemeSepia: string;
  readonly readerThemeGray: string;
  readonly readerThemeNight: string;
  readonly editorGroup: string;
  readonly editorHint: string;
  readonly paperCard: string;
  readonly autosave: string;
  readonly defaultOutline: string;
  readonly updatesGroup: string;
  readonly updatesHint: string;
  readonly currentVersion: string;
  readonly autoCheckUpdates: string;
  readonly autoCheckUpdatesHint: string;
  readonly checkUpdatesNow: string;
  readonly checkingUpdates: string;
  readonly upToDate: string;
  readonly updateAvailable: string;
  readonly viewUpdate: string;
  readonly updateCheckFailed: string;
  readonly retry: string;
  readonly aboutSection: string;
  readonly homepage: string;
  readonly copyLink: string;
  readonly copied: string;
  readonly license: string;
  readonly cheatsheet: string;
  readonly helpGuide: string;
  readonly onboarding: string;
  readonly aboutDialog: string;
}

function settingsExtraTexts(l: LibraryManageLabels): SettingsExtraTexts {
  if (manageLabelsAreEnglish(l)) {
    return {
      title: 'Settings',
      back: 'Back',
      generalGroup: 'General',
      generalHint: 'Interface language, startup view, and desktop window behavior.',
      language: 'Interface language',
      startupSurface: 'Startup view',
      startupShelf: 'Bookshelf',
      startupEditor: 'Markdown editor',
      closeToTray: 'Minimize to system tray on close',
      closeToTrayHint: 'LightInk will keep running in the background.',
      editorTheme: 'Editor theme',
      readerTheme: 'Reader theme',
      editorThemeWarm: 'Warm Light',
      editorThemeCool: 'Cool Light',
      editorThemeDark: 'Ink Dark',
      editorThemeMidnight: 'Midnight',
      readerThemeWhite: 'White Paper',
      readerThemeSepia: 'Sepia',
      readerThemeGray: 'Graphite',
      readerThemeNight: 'Night',
      editorGroup: 'Editor',
      editorHint: 'Adjust your writing layout and how documents are saved.',
      paperCard: 'Show documents on a sheet of paper',
      autosave: 'Auto-save documents',
      defaultOutline: 'Show outline sidebar by default',
      updatesGroup: 'Updates & About',
      updatesHint: 'Application updates, project homepage, license, and quick help.',
      currentVersion: 'Current version',
      autoCheckUpdates: 'Automatically check for updates',
      autoCheckUpdatesHint: 'Turn this off to check for updates only when you choose to.',
      checkUpdatesNow: 'Check for updates now',
      checkingUpdates: 'Checking for updates…',
      upToDate: 'You are using the latest version.',
      updateAvailable: 'Update available: {version}',
      viewUpdate: 'View update',
      updateCheckFailed: 'Update check failed.',
      retry: 'Retry',
      aboutSection: 'About & Help',
      homepage: 'Project homepage',
      copyLink: 'Copy link',
      copied: 'Copied',
      license: 'Open-source license: GPL-3.0',
      cheatsheet: 'Keyboard shortcuts',
      helpGuide: 'User guide',
      onboarding: 'Getting started tour',
      aboutDialog: 'About LightInk',
    };
  }
  return {
    title: '设置',
    back: '返回',
    generalGroup: '通用',
    generalHint: '选择界面语言和打开轻墨时显示的页面。',
    language: '界面语言',
    startupSurface: '启动时打开',
    startupShelf: '书架',
    startupEditor: 'Markdown 编辑器',
    closeToTray: '关闭窗口时最小化到托盘',
    closeToTrayHint: '关闭窗口后，轻墨会继续在后台运行。',
    editorTheme: '编辑器主题',
    readerTheme: '阅读器主题',
    editorThemeWarm: '浅白纸墨',
    editorThemeCool: '云白浅色',
    editorThemeDark: '墨夜深色',
    editorThemeMidnight: '深空深色',
    readerThemeWhite: '白纸',
    readerThemeSepia: '羊皮纸',
    readerThemeGray: '石墨',
    readerThemeNight: '夜间',
    editorGroup: '编辑',
    editorHint: '调整写作界面和文稿保存方式。',
    paperCard: '以纸张样式显示文稿',
    autosave: '自动保存文稿',
    defaultOutline: '默认展开大纲侧栏',
    updatesGroup: '更新与关于',
    updatesHint: '查看版本信息，获取更新和使用帮助。',
    currentVersion: '当前版本',
    autoCheckUpdates: '自动检测更新',
    autoCheckUpdatesHint: '关闭后，只有你手动检查更新时才会连接服务器。',
    checkUpdatesNow: '立即检查更新',
    checkingUpdates: '正在检查更新…',
    upToDate: '当前已是最新版本。',
    updateAvailable: '发现新版本：{version}',
    viewUpdate: '查看更新',
    updateCheckFailed: '检查更新失败。',
    retry: '重试',
    aboutSection: '关于与帮助',
    homepage: '项目主页',
    copyLink: '复制链接',
    copied: '已复制',
    license: '开源许可：GPL-3.0',
    cheatsheet: '快捷键速查',
    helpGuide: '使用指南',
    onboarding: '上手引导',
    aboutDialog: '关于 LightInk',
  };
}

const GENERAL_PREFS_KEY = 'lightink.general.prefs';
const UPDATE_AUTO_CHECK_KEY = 'lightink.update.autoCheck';
const PROJECT_HOMEPAGE_URL = 'https://github.com/sakullla/LightInk';

function readStorageJson<T>(storage: LibraryThemeStorage | null | undefined, key: string): T | null {
  try {
    const raw = storage?.getItem(key);
    if (raw == null || raw === '') return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeStorageItem(
  storage: LibraryThemeStorage | null | undefined,
  key: string,
  value: string,
): void {
  try {
    storage?.setItem(key, value);
  } catch {
    // ignore storage errors in privacy mode
  }
}

function isSettingsSectionId(value: string | null | undefined): value is SettingsSectionId {
  return (SETTINGS_SECTION_IDS as readonly string[]).includes(value ?? '');
}

function matchingSettings(section: HTMLElement, query: string): SettingHit[] {
  const hits: SettingHit[] = [];
  const heading = section.querySelector<HTMLElement>(':scope > h2')!;
  const includes = (text: string): boolean => text.toLocaleLowerCase().includes(query);
  const groupMatch = includes(heading.dataset.searchLabel ?? heading.textContent ?? '');
  const enabled = (element: HTMLElement): boolean => {
    for (let node: HTMLElement | null = element; node && node !== section; node = node.parentElement) {
      if (node.hidden) return false;
    }
    return true;
  };
  for (const field of section.querySelectorAll<HTMLElement>(
    'label, .lightink-library-manage-row, .lightink-library-theme-swatch, ' +
    'button.lightink-library-conceal-swatch, button.lightink-library-conceal-scene, ' +
    '.lightink-settings-action-btn',
  )) {
    if (!enabled(field)) continue;
    const control = field.querySelector<HTMLElement>('input,select') ?? field;
    const name = (
      field.querySelector(':scope > span:not([aria-hidden="true"])')?.textContent?.trim() ||
      field.getAttribute('aria-label') ||
      control.getAttribute('aria-label') ||
      (field.matches('button') ? field.textContent?.trim() : '')
    )?.trim();
    if (!name || !(groupMatch || includes(name))) continue;
    // A search Enter must never activate a destructive button or arm shortcut recording.
    const target = field.classList.contains('is-danger') || control.matches(':disabled,[readonly]')
      ? heading : control;
    hits.push({ name, target });
  }
  if (hits.length === 0 && (groupMatch ||
      Array.from(section.querySelectorAll<HTMLElement>('.lightink-library-appearance-hint, .lightink-settings-hint'))
        .some((hint) => enabled(hint) && includes(hint.textContent ?? '')))) {
    hits.push({ name: heading.textContent ?? '', target: heading });
  }
  return hits;
}


const CONCEAL_REFUSAL_KEYS = [
  'transparentMode',
  'alwaysOnTop',
  'miniWindow',
  'clickThrough',
] as const satisfies readonly ConcealSwitchRefusalKey[];

const CONCEAL_TOGGLE_KEYS = [
  'transparentMode',
  'hideTop',
  'hideBody',
  'hideBottom',
  'alwaysOnTop',
  'miniWindow',
  'clickThrough',
  'runInBackground',
] as const;

type ConcealToggleKey = (typeof CONCEAL_TOGGLE_KEYS)[number];

const CONCEAL_BACKGROUND_VALUES = [
  'theme',
  'lavender',
  'mint',
  'peach',
  'sky',
  'butter',
  'custom',
] as const;

type ConcealBackgroundValue = (typeof CONCEAL_BACKGROUND_VALUES)[number];

function isConcealRefusalKey(key: string): key is ConcealSwitchRefusalKey {
  return (CONCEAL_REFUSAL_KEYS as readonly string[]).includes(key);
}

/** 空组合、纯修饰键、或与另一键相同：不注册。返回字段旁的原因；可提交则 null。 */
function concealHotkeyRejectReason(
  combo: string,
  other: string,
  texts: { readonly empty: string; readonly invalid: string; readonly same: string },
): string | null {
  if (combo.trim() === '') {
    return texts.empty;
  }
  if (!isValidHotkeyCombo(combo)) {
    return texts.invalid;
  }
  if (isSameHotkeyCombo(combo, other)) {
    return texts.same;
  }
  return null;
}

interface ConcealKeyField {
  readonly prefKey: 'bossPrimary' | 'bossSecondary';
  readonly input: HTMLInputElement;
  readonly status: HTMLParagraphElement;
  attemptReason: string | null;
  statusBeforeRecord: string;
}

interface ConcealSectionController {
  readonly section: HTMLElement;
  retranslate(): void;
  destroy(): void;
}

/**
 * 书架摸鱼设置。外层仍是一个可折叠分组（折叠只留 h2），所以场景名和老板键
 * 写在标题上。三个分组只重新收纳现有控件；退出快捷键单独成组。
 */
function mountConcealSection(doc: Document, deps: ConcealManageDeps): ConcealSectionController {
  const section = doc.createElement('section');
  section.className = 'lightink-library-manage-group lightink-library-conceal';
  section.dataset.manageGroup = 'conceal';

  const texts = {
    group: '',
    groupHint: '',
    enabled: '',
    enabledHint: '',
    bossKeyHint: '',
    macBossKeyHint: '',
    bossKey1: '',
    bossKey2: '',
    bossKeyActive: '',
    bossKeyEmpty: '',
    bossKeyInvalid: '',
    bossKeySame: '',
    bossKeyUnregistered: '',
    recordCombo: '',
    background: '',
    backgroundLabels: {
      theme: '',
      lavender: '',
      mint: '',
      peach: '',
      sky: '',
      butter: '',
      custom: '',
    } as Record<ConcealBackgroundValue, string>,
    customFrom: '',
    customTo: '',
    contentOpacity: '',
    opacityScale: '',
    needsTransparent: '',
    gradientHidden: '',
    clickThroughHint: '',
    runInBackgroundHint: '',
    exitHint: '',
    scenes: {
      normal: '',
      hideOnLeave: '',
      floating: '',
      custom: '',
    } as Record<ConcealScene, string>,
    sceneResults: {
      sceneNormalResult: '',
      sceneHideOnLeaveResult: '',
      sceneFloatingResult: '',
    },
    effects: {
      effectWindowTransparent: '',
      effectWindowOpaque: '',
      effectOpacity: '',
      effectHideNone: '',
      effectHidePrefix: '',
      regionSeparator: '',
      regionTop: '',
      regionBody: '',
      regionBottom: '',
      effectPinned: '',
      effectNotPinned: '',
      effectMini: '',
      effectNotMini: '',
      effectClickThrough: '',
      effectNoClickThrough: '',
      effectSeparator: '',
    },
    groups: {
      dodge: '',
      disguise: '',
      float: '',
      exit: '',
    },
    toggles: {
      transparentMode: '',
      hideTop: '',
      hideBody: '',
      hideBottom: '',
      alwaysOnTop: '',
      miniWindow: '',
      clickThrough: '',
      runInBackground: '',
    } as Record<ConcealToggleKey, string>,
  };

  const title = doc.createElement('h2');
  title.className = 'lightink-library-manage-group-title';
  const hint = doc.createElement('p');
  hint.className = 'lightink-library-appearance-hint';

  // R15 总开关：折叠为组内第一行；关闭时其余控件整体隐藏。
  const enabledWrap = doc.createElement('div');
  enabledWrap.className = 'lightink-library-conceal-switch';
  enabledWrap.dataset.concealSwitch = 'enabled';
  const enabledLabel = doc.createElement('label');
  enabledLabel.className = 'lightink-library-reader-pref';
  const enabledInput = doc.createElement('input');
  enabledInput.type = 'checkbox';
  enabledInput.dataset.concealEnabled = 'true';
  const enabledText = doc.createElement('span');
  enabledLabel.append(enabledInput, enabledText);
  const enabledHint = doc.createElement('p');
  enabledHint.className = 'lightink-library-appearance-hint';
  enabledHint.dataset.concealEnabledHint = 'true';
  enabledWrap.append(enabledLabel, enabledHint);
  enabledInput.addEventListener('change', () => {
    deps.update({ enabled: enabledInput.checked });
    render();
  });

  const body = doc.createElement('div');
  body.className = 'lightink-library-conceal-body';

  const scenes = doc.createElement('div');
  scenes.className = 'lightink-library-conceal-scenes';
  scenes.setAttribute('role', 'radiogroup');
  const sceneButtons = new Map<ConcealSceneChoice, HTMLButtonElement>();
  const sceneResults = new Map<ConcealSceneChoice, HTMLElement>();
  for (const choice of CONCEAL_SCENE_CHOICES) {
    const sceneItem = doc.createElement('div');
    sceneItem.className = 'lightink-library-conceal-scene-item';
    const sceneButton = button(doc, '', 'lightink-library-conceal-scene');
    sceneButton.dataset.concealScene = choice;
    sceneButton.setAttribute('role', 'radio');
    const sceneResult = doc.createElement('p');
    sceneResult.id = 'lightink-conceal-result-' + choice;
    sceneButton.setAttribute('aria-describedby', sceneResult.id);
    sceneResult.className = 'lightink-library-conceal-scene-result';
    sceneResult.dataset.concealSceneResult = choice;
    sceneButton.addEventListener('click', () => {
      for (const key of CONCEAL_REFUSAL_KEYS) {
        refusals.delete(key);
        deps.clearSwitchRefusal?.(key);
      }
      deps.update(applyConcealScene(deps.getPrefs(), choice));
      render();
    });
    sceneButtons.set(choice, sceneButton);
    sceneResults.set(choice, sceneResult);
    sceneItem.append(sceneButton, sceneResult);
    scenes.append(sceneItem);
  }
  const customItem = doc.createElement('div');
  customItem.className = 'lightink-library-conceal-scene-item';
  const customScene = doc.createElement('span');
  customScene.className = 'lightink-library-conceal-scene is-readonly';
  customScene.dataset.concealScene = 'custom';
  const customEffect = doc.createElement('p');
  customEffect.className = 'lightink-library-conceal-custom-effect';
  customEffect.dataset.concealCustomEffect = 'true';
  customEffect.hidden = true;
  customItem.append(customScene, customEffect);
  scenes.append(customItem);

  const subgroup = (id: 'dodge' | 'disguise' | 'float' | 'exit'): HTMLElement => {
    const group = doc.createElement('section');
    group.className = 'lightink-library-conceal-subgroup';
    group.dataset.concealGroup = id;
    const heading = doc.createElement('h3');
    heading.className = 'lightink-library-conceal-subgroup-title';
    group.append(heading);
    return group;
  };
  const dodge = subgroup('dodge');
  const disguise = subgroup('disguise');
  const floatGroup = subgroup('float');
  const exit = subgroup('exit');

  const bossHint = doc.createElement('p');
  bossHint.className = 'lightink-library-appearance-hint';
  const macHint = deps.isMac ? doc.createElement('p') : null;
  if (macHint !== null) {
    macHint.className = 'lightink-library-appearance-hint';
  }
  const exitHint = doc.createElement('p');
  exitHint.className = 'lightink-library-appearance-hint';
  exitHint.dataset.concealExitHint = 'true';

  /** keydown → accelerator 串（修饰键在前，顺序 Control/Shift/Alt/Meta）。 */
  const comboFromEvent = (event: KeyboardEvent): { combo: string; complete: boolean } => {
    const modifiers: string[] = [];
    if (event.ctrlKey) modifiers.push('Control');
    if (event.shiftKey) modifiers.push('Shift');
    if (event.altKey) modifiers.push('Alt');
    if (event.metaKey) modifiers.push('Meta');
    const key = event.key;
    const isMain =
      /^F([1-9]|1[0-9]|2[0-4])$/.test(key) ||
      /^[a-zA-Z0-9]$/.test(key) ||
      ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Insert', 'Delete', 'Backspace', 'Tab', 'Enter', 'Space', 'Plus', 'Minus'].includes(
        key,
      );
    if (!isMain) {
      return { combo: modifiers.join('+'), complete: false };
    }
    const main = key === 'Space' ? 'Space' : key.length === 1 ? key.toUpperCase() : key;
    return { combo: [...modifiers, main].join('+'), complete: true };
  };

  const showKeyReason = (field: ConcealKeyField, reason: string): void => {
    field.attemptReason = reason;
    field.status.textContent = reason;
    field.status.classList.add('is-error');
    field.input.dataset.recording = 'false';
    field.input.value = deps.getPrefs()[field.prefKey];
  };

  const makeBossKeyField = (prefKey: 'bossPrimary' | 'bossSecondary'): ConcealKeyField => {
    const field = doc.createElement('label');
    field.className = 'lightink-library-conceal-key-field';
    const name = doc.createElement('span');
    name.className = 'lightink-library-conceal-key-name';
    name.dataset.concealKeyName = prefKey;
    const input = doc.createElement('input');
    input.type = 'text';
    input.readOnly = true;
    input.dataset.concealKeyField = prefKey;
    input.dataset.recording = 'false';
    const status = doc.createElement('p');
    status.className = 'lightink-library-conceal-key-status';
    status.dataset.concealKeyStatus = prefKey;
    status.setAttribute('role', 'status');
    const state: ConcealKeyField = {
      prefKey,
      input,
      status,
      attemptReason: null,
      statusBeforeRecord: '',
    };
    input.addEventListener('focus', () => {
      if (input.dataset.recording !== 'true') {
        state.statusBeforeRecord = status.textContent ?? '';
      }
      input.dataset.recording = 'true';
      if (state.attemptReason === null) {
        status.textContent = texts.recordCombo;
        status.classList.remove('is-error');
      }
    });
    input.addEventListener('keydown', (event) => {
      event.preventDefault();
      if (event.key === 'Escape') {
        input.dataset.recording = 'false';
        input.value = deps.getPrefs()[prefKey];
        if (state.attemptReason !== null) {
          status.textContent = state.attemptReason;
          status.classList.add('is-error');
        } else {
          status.textContent = state.statusBeforeRecord;
          status.classList.remove('is-error');
        }
        return;
      }
      const { combo, complete } = comboFromEvent(event);
      const other = deps.getPrefs()[prefKey === 'bossPrimary' ? 'bossSecondary' : 'bossPrimary'];
      if (!complete) {
        if (combo === '') {
          showKeyReason(state, texts.bossKeyEmpty);
          return;
        }
        // 只按修饰键：预览组合，并在字段旁说明原因，不注册。
        input.dataset.recording = 'true';
        input.value = combo;
        state.attemptReason = texts.bossKeyInvalid;
        status.textContent = state.attemptReason;
        status.classList.add('is-error');
        return;
      }
      const reason = concealHotkeyRejectReason(combo, other, {
        empty: texts.bossKeyEmpty,
        invalid: texts.bossKeyInvalid,
        same: texts.bossKeySame,
      });
      if (reason !== null) {
        showKeyReason(state, reason);
        return;
      }
      state.attemptReason = null;
      input.dataset.recording = 'false';
      void deps
        .updateBossKeys(
          prefKey === 'bossPrimary' ? combo : deps.getPrefs().bossPrimary,
          prefKey === 'bossSecondary' ? combo : deps.getPrefs().bossSecondary,
        )
        .then((result) => {
          state.attemptReason = null;
          render(result);
          state.statusBeforeRecord = status.textContent ?? '';
        });
    });
    input.addEventListener('blur', () => {
      const preview = input.value;
      const recording = input.dataset.recording === 'true';
      input.dataset.recording = 'false';
      const saved = deps.getPrefs()[prefKey];
      input.value = saved;
      if (recording && preview !== saved && !isValidHotkeyCombo(preview)) {
        state.attemptReason = preview.trim() === '' ? texts.bossKeyEmpty : texts.bossKeyInvalid;
      }
      if (state.attemptReason !== null) {
        status.textContent = state.attemptReason;
        status.classList.add('is-error');
        return;
      }
      status.textContent = state.statusBeforeRecord;
      status.classList.remove('is-error');
    });
    field.append(name, input, status);
    return state;
  };

  const primaryField = makeBossKeyField('bossPrimary');
  const secondaryField = makeBossKeyField('bossSecondary');

  const swatchRow = doc.createElement('div');
  swatchRow.className = 'lightink-library-conceal-swatches';
  swatchRow.setAttribute('role', 'group');
  const backgroundText = doc.createElement('span');
  backgroundText.className = 'lightink-library-conceal-field-label';
  const swatches = new Map<
    ConcealBackgroundValue,
    { readonly button: HTMLButtonElement; readonly chip: HTMLElement; readonly name: HTMLElement }
  >();
  for (const value of CONCEAL_BACKGROUND_VALUES) {
    const swatch = button(doc, '', 'lightink-library-conceal-swatch');
    swatch.dataset.concealBackground = value;
    const chip = doc.createElement('span');
    chip.className = 'lightink-library-conceal-swatch-chip';
    chip.setAttribute('aria-hidden', 'true');
    if (value === 'theme') {
      chip.classList.add('is-theme');
    }
    const name = doc.createElement('span');
    name.className = 'lightink-library-conceal-swatch-name';
    swatch.append(chip, name);
    swatch.addEventListener('click', () => {
      const prefs = deps.getPrefs();
      if (value === 'theme') {
        deps.update({ background: { kind: 'theme' } });
      } else if (value === 'custom') {
        deps.update({
          background: {
            kind: 'custom',
            from: prefs.background.kind === 'custom' ? prefs.background.from : '#c9b6e4',
            to: prefs.background.kind === 'custom' ? prefs.background.to : '#f1e9fb',
          },
        });
      } else {
        deps.update({ background: { kind: 'preset', preset: value } });
      }
      render();
    });
    swatches.set(value, { button: swatch, chip, name });
    swatchRow.append(swatch);
  }
  const gradientNote = doc.createElement('p');
  gradientNote.className = 'lightink-library-appearance-hint';
  gradientNote.dataset.concealGradientNote = 'true';

  const customRow = doc.createElement('div');
  customRow.className = 'lightink-library-conceal-custom-row';
  const customFromText = doc.createElement('span');
  const customFrom = doc.createElement('input');
  customFrom.type = 'color';
  customFrom.dataset.concealCustom = 'from';
  const customToText = doc.createElement('span');
  const customTo = doc.createElement('input');
  customTo.type = 'color';
  customTo.dataset.concealCustom = 'to';
  const customFromField = doc.createElement('label');
  customFromField.className = 'lightink-library-field';
  const customToField = doc.createElement('label');
  customToField.className = 'lightink-library-field';
  customFromField.append(customFromText, customFrom);
  customToField.append(customToText, customTo);
  customRow.append(customFromField, customToField);
  const commitCustomColors = (): void => {
    const from = customFrom.value;
    const to = customTo.value;
    if (!isValidConcealColor(from) || !isValidConcealColor(to)) {
      render();
      return;
    }
    deps.update({ background: { kind: 'custom', from, to } });
    render();
  };
  customFrom.addEventListener('change', commitCustomColors);
  customTo.addEventListener('change', commitCustomColors);

  const opacityControl = doc.createElement('div');
  opacityControl.className = 'lightink-library-conceal-opacity';
  const opacityField = doc.createElement('label');
  opacityField.className = 'lightink-library-conceal-opacity-field';
  const opacityText = doc.createElement('span');
  const opacityInput = doc.createElement('input');
  opacityInput.type = 'number';
  opacityInput.name = 'contentOpacity';
  opacityInput.min = '0';
  opacityInput.max = '100';
  opacityInput.step = '1';
  opacityInput.dataset.concealOpacity = 'true';
  const opacityScale = doc.createElement('span');
  opacityScale.className = 'lightink-library-conceal-opacity-scale';
  opacityScale.dataset.concealOpacityScale = 'true';
  const opacityRange = doc.createElement('input');
  opacityRange.type = 'range';
  opacityRange.min = opacityInput.min;
  opacityRange.max = opacityInput.max;
  opacityRange.step = opacityInput.step;
  opacityScale.id = 'lightink-conceal-opacity-scale';
  opacityRange.setAttribute('aria-describedby', opacityScale.id);
  opacityInput.setAttribute('aria-describedby', opacityScale.id);
  opacityField.append(opacityText, opacityInput);
  opacityControl.append(opacityField, opacityRange, opacityScale);
  // Keep the number in sync during a drag. Apply the window preference once on release.
  opacityRange.addEventListener('input', () => {
    opacityInput.value = opacityRange.value;
  });
  opacityRange.addEventListener('change', () => {
    deps.update({ contentOpacity: opacityRange.valueAsNumber });
    render();
  });
  opacityInput.addEventListener('change', () => {
    const raw = opacityInput.value.trim();
    const saved = String(deps.getPrefs().contentOpacity);
    // 101、负数、空白、非整数都不保存，回到当前生效值。
    if (!/^\d+$/.test(raw)) {
      opacityInput.value = saved;
      return;
    }
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 0 || value > 100) {
      opacityInput.value = saved;
      return;
    }
    deps.update({ contentOpacity: value });
    render();
  });

  const refusals = new Map<ConcealSwitchRefusalKey, string>();
  const toggles = new Map<
    ConcealToggleKey,
    { readonly input: HTMLInputElement; readonly text: HTMLSpanElement; readonly reason: HTMLParagraphElement }
  >();
  for (const prefKey of CONCEAL_TOGGLE_KEYS) {
    const wrap = doc.createElement('div');
    wrap.className = 'lightink-library-conceal-switch';
    wrap.dataset.concealSwitch = prefKey;
    const label = doc.createElement('label');
    label.className = 'lightink-library-reader-pref';
    const input = doc.createElement('input');
    input.type = 'checkbox';
    input.dataset.concealToggle = prefKey;
    const text = doc.createElement('span');
    const reason = doc.createElement('p');
    reason.className = 'lightink-library-conceal-switch-reason';
    reason.dataset.concealSwitchReason = prefKey;
    reason.hidden = true;
    label.append(input, text);
    wrap.append(label, reason);
    input.addEventListener('change', () => {
      if (input.disabled) {
        render();
        return;
      }
      const requested = input.checked;
      if (isConcealRefusalKey(prefKey)) {
        refusals.delete(prefKey);
        deps.clearSwitchRefusal?.(prefKey);
      }
      deps.update({ [prefKey]: requested } as Partial<ConcealPrefs>);
      if (
        requested &&
        isConcealRefusalKey(prefKey) &&
        deps.getPrefs()[prefKey] !== true &&
        !refusals.has(prefKey)
      ) {
        refusals.set(
          prefKey,
          texts.needsTransparent.includes('透明')
            ? '没有生效，开关保持关闭。'
            : 'This did not take effect. The switch stays off.',
        );
      }
      render();
    });
    toggles.set(prefKey, { input, text, reason });
  }
  const toggleWrap = (key: ConcealToggleKey): HTMLElement =>
    toggles.get(key)?.input.closest('.lightink-library-conceal-switch') ?? doc.createElement('div');

  dodge.append(
    bossHint,
    ...(macHint === null ? [] : [macHint]),
    primaryField.input.closest('.lightink-library-conceal-key-field') ?? primaryField.input,
  );
  disguise.append(
    backgroundText,
    swatchRow,
    gradientNote,
    customRow,
    toggleWrap('transparentMode'),
    opacityControl,
    toggleWrap('hideTop'),
    toggleWrap('hideBody'),
    toggleWrap('hideBottom'),
  );
  floatGroup.append(
    toggleWrap('alwaysOnTop'),
    toggleWrap('miniWindow'),
    toggleWrap('clickThrough'),
  );
  exit.append(
    toggleWrap('runInBackground'),
    exitHint,
    secondaryField.input.closest('.lightink-library-conceal-key-field') ?? secondaryField.input,
  );
  body.append(scenes, dodge, disguise, floatGroup, exit);
  section.append(title, hint, enabledWrap, body);
  bindRadioGroupKeys(scenes, '[role="radio"]');

  const paintSwatch = (value: ConcealBackgroundValue, chip: HTMLElement, prefs: ConcealPrefs): void => {
    if (value === 'theme') {
      chip.style.background = '';
      return;
    }
    const colors =
      value === 'custom'
        ? prefs.background.kind === 'custom'
          ? { from: prefs.background.from, to: prefs.background.to }
          : { from: '#b9b9b9', to: '#f7f7f7' }
        : CONCEAL_GRADIENT_PRESETS[value];
    chip.style.background = `linear-gradient(180deg, ${colors.from} 0%, ${colors.to} 100%)`;
  };

  const keyFields = [primaryField, secondaryField];

  function render(registerResult?: ConcealBossKeysStatus): void {
    const prefs = deps.getPrefs();
    enabledInput.checked = prefs.enabled;
    body.hidden = !prefs.enabled;
    const scene = concealSceneOf(prefs);
    title.dataset.searchLabel = texts.group;
    const currentScene = doc.createElement('span');
    currentScene.textContent = texts.scenes[scene];
    const hotkey = doc.createElement('kbd');
    hotkey.textContent = prefs.bossPrimary;
    title.replaceChildren(texts.group, currentScene, hotkey);
    for (const [choice, sceneButton] of sceneButtons) {
      const selected = scene === choice;
      sceneButton.setAttribute('aria-checked', String(selected));
      sceneButton.classList.toggle('is-active', selected);
      // radiogroup 惯例：仅选中项进 Tab 序，其余走方向键。
      sceneButton.tabIndex = selected || (scene === 'custom' && choice === 'normal') ? 0 : -1;
    }
    customScene.classList.toggle('is-active', scene === 'custom');
    customScene.setAttribute('aria-current', scene === 'custom' ? 'true' : 'false');
    for (const [choice, result] of sceneResults) {
      result.textContent = concealSceneResult(choice, texts.sceneResults);
    }
    const showCustomEffect = scene === 'custom';
    customItem.hidden = !showCustomEffect;
    customEffect.hidden = !showCustomEffect;
    customEffect.textContent = showCustomEffect ? concealCustomEffect(prefs, texts.effects) : '';

    for (const field of keyFields) {
      if (registerResult !== undefined) {
        const error = field.prefKey === 'bossPrimary' ? registerResult.primaryError : registerResult.secondaryError;
        const combo = field.prefKey === 'bossPrimary' ? registerResult.primary : registerResult.secondary;
        field.attemptReason = null;
        field.status.classList.toggle('is-error', error !== null);
        field.status.textContent =
          error !== null
            ? error
            : combo !== null
              ? texts.bossKeyActive.replace('{combo}', combo)
              : texts.bossKeyUnregistered;
        field.statusBeforeRecord = field.status.textContent ?? '';
      }
      if (field.input.dataset.recording !== 'true') {
        field.input.value = prefs[field.prefKey];
      }
    }

    const selectedBackground: ConcealBackgroundValue =
      prefs.background.kind === 'theme'
        ? 'theme'
        : prefs.background.kind === 'preset'
          ? prefs.background.preset
          : 'custom';
    for (const [value, swatch] of swatches) {
      const selected = value === selectedBackground;
      swatch.button.classList.toggle('is-active', selected);
      swatch.button.setAttribute('aria-pressed', String(selected));
      paintSwatch(value, swatch.chip, prefs);
    }
    customRow.hidden = prefs.background.kind !== 'custom';
    if (prefs.background.kind === 'custom') {
      customFrom.value = prefs.background.from;
      customTo.value = prefs.background.to;
    }
    gradientNote.hidden = !prefs.transparentMode;

    for (const [prefKey, toggle] of toggles) {
      const locked =
        !prefs.transparentMode &&
        (prefKey === 'hideTop' || prefKey === 'hideBody' || prefKey === 'clickThrough');
      toggle.input.disabled = locked;
      toggle.input.checked = prefs[prefKey] === true;
      const refused = isConcealRefusalKey(prefKey) ? refusals.get(prefKey) : undefined;
      let reason = '';
      let error = false;
      if (locked) {
        reason = texts.needsTransparent;
        error = true;
      } else if (refused !== undefined && prefs[prefKey] !== true) {
        reason = refused;
        error = true;
      } else if (prefKey === 'clickThrough' && prefs.transparentMode) {
        reason = texts.clickThroughHint;
      } else if (prefKey === 'runInBackground' && prefs.runInBackground) {
        reason = texts.runInBackgroundHint;
      }
      toggle.reason.hidden = reason === '';
      toggle.reason.textContent = reason;
      toggle.reason.classList.toggle('is-error', error);
    }
    if (opacityInput.dataset.recording !== 'true') {
      opacityInput.value = String(prefs.contentOpacity);
      opacityRange.value = opacityInput.value;
    }
  }

  const unsubscribe =
    deps.subscribeSwitchRefusal?.((key, reason) => {
      refusals.set(key, reason);
      render();
    }) ?? null;

  return {
    section,
    retranslate(): void {
      const labels = deps.labels();
      texts.group = labels.group;
      texts.groupHint = labels.groupHint;
      texts.enabled = labels.enabled;
      texts.enabledHint = labels.enabledHint;
      enabledText.textContent = labels.enabled;
      enabledHint.textContent = labels.enabledHint;
      enabledInput.setAttribute('aria-label', labels.enabled);
      texts.bossKeyHint = labels.bossKeyHint;
      texts.macBossKeyHint = labels.macBossKeyHint;
      texts.bossKey1 = labels.bossKey1;
      texts.bossKey2 = labels.bossKey2;
      texts.bossKeyActive = labels.bossKeyActive;
      texts.bossKeyEmpty = labels.bossKeyEmpty;
      texts.bossKeyInvalid = labels.bossKeyInvalid;
      texts.bossKeySame = labels.bossKeySame;
      texts.bossKeyUnregistered = labels.bossKeyUnregistered;
      texts.recordCombo = labels.recordCombo;
      texts.background = labels.background;
      texts.backgroundLabels = {
        theme: labels.backgroundTheme,
        lavender: labels.backgroundPresets.lavender,
        mint: labels.backgroundPresets.mint,
        peach: labels.backgroundPresets.peach,
        sky: labels.backgroundPresets.sky,
        butter: labels.backgroundPresets.butter,
        custom: labels.backgroundCustom,
      };
      texts.customFrom = labels.customFrom;
      texts.customTo = labels.customTo;
      texts.contentOpacity = labels.contentOpacity;
      texts.opacityScale = labels.opacityScale;
      texts.needsTransparent = labels.needsTransparent;
      texts.gradientHidden = labels.gradientHidden;
      texts.clickThroughHint = labels.clickThroughHint;
      texts.runInBackgroundHint = labels.runInBackgroundHint;
      texts.exitHint = labels.exitHint;
      texts.scenes = {
        normal: labels.sceneNormal,
        hideOnLeave: labels.sceneHideOnLeave,
        floating: labels.sceneFloating,
        custom: labels.sceneCustom,
      };
      texts.sceneResults = {
        sceneNormalResult: labels.sceneNormalResult,
        sceneHideOnLeaveResult: labels.sceneHideOnLeaveResult,
        sceneFloatingResult: labels.sceneFloatingResult,
      };
      texts.effects = {
        effectWindowTransparent: labels.effectWindowTransparent,
        effectWindowOpaque: labels.effectWindowOpaque,
        effectOpacity: labels.effectOpacity,
        effectHideNone: labels.effectHideNone,
        effectHidePrefix: labels.effectHidePrefix,
        regionSeparator: labels.regionSeparator,
        regionTop: labels.regionTop,
        regionBody: labels.regionBody,
        regionBottom: labels.regionBottom,
        effectPinned: labels.effectPinned,
        effectNotPinned: labels.effectNotPinned,
        effectMini: labels.effectMini,
        effectNotMini: labels.effectNotMini,
        effectClickThrough: labels.effectClickThrough,
        effectNoClickThrough: labels.effectNoClickThrough,
        effectSeparator: labels.effectSeparator,
      };
      texts.groups = {
        dodge: labels.groupDodge,
        disguise: labels.groupDisguise,
        float: labels.groupFloat,
        exit: labels.groupExit,
      };
      texts.toggles = {
        transparentMode: labels.transparentMode,
        hideTop: labels.hideTop,
        hideBody: labels.hideBody,
        hideBottom: labels.hideBottom,
        alwaysOnTop: labels.alwaysOnTop,
        miniWindow: labels.miniWindow,
        clickThrough: labels.clickThrough,
        runInBackground: labels.runInBackground,
      };
      hint.textContent = labels.groupHint;
      scenes.setAttribute('aria-label', labels.group);
      for (const [choice, sceneButton] of sceneButtons) {
        sceneButton.textContent = texts.scenes[choice];
      }
      customScene.textContent = texts.scenes.custom;
      const headings: Record<'dodge' | 'disguise' | 'float' | 'exit', HTMLElement> = {
        dodge,
        disguise,
        float: floatGroup,
        exit,
      };
      for (const id of ['dodge', 'disguise', 'float', 'exit'] as const) {
        const heading = headings[id].querySelector('h3');
        if (heading !== null) {
          heading.textContent = texts.groups[id];
        }
      }
      bossHint.textContent = labels.bossKeyHint;
      if (macHint !== null) {
        macHint.textContent = labels.macBossKeyHint;
      }
      exitHint.textContent = labels.exitHint;
      primaryField.input.setAttribute('aria-label', labels.bossKey1);
      primaryField.input.title = labels.bossKey1;
      secondaryField.input.setAttribute('aria-label', labels.bossKey2);
      secondaryField.input.title = labels.bossKey2;
      const primaryName = section.querySelector<HTMLElement>('[data-conceal-key-name="bossPrimary"]');
      const secondaryName = section.querySelector<HTMLElement>('[data-conceal-key-name="bossSecondary"]');
      if (primaryName !== null) {
        primaryName.textContent = labels.bossKey1;
      }
      if (secondaryName !== null) {
        secondaryName.textContent = labels.bossKey2;
      }
      backgroundText.textContent = labels.background;
      swatchRow.setAttribute('aria-label', labels.background);
      for (const [value, swatch] of swatches) {
        swatch.name.textContent = texts.backgroundLabels[value];
        swatch.button.setAttribute('aria-label', texts.backgroundLabels[value]);
        swatch.button.title = texts.backgroundLabels[value];
      }
      gradientNote.textContent = labels.gradientHidden;
      customFromText.textContent = labels.customFrom;
      customToText.textContent = labels.customTo;
      opacityText.textContent = labels.contentOpacity;
      opacityScale.textContent = labels.opacityScale;
      opacityInput.setAttribute('aria-label', labels.contentOpacity);
      opacityRange.setAttribute('aria-label', labels.contentOpacity);
      for (const [prefKey, toggle] of toggles) {
        toggle.text.textContent = texts.toggles[prefKey];
      }
      render();
    },
    destroy(): void {
      unsubscribe?.();
    },
  };
}

export function createLibraryManage(
  doc: Document,
  options: LibraryManageOptions,
): LibraryManageView {
  const labels = options.labels;
  const prefsStorage: LibraryThemeStorage | null =
    options.themeStorage !== undefined
      ? options.themeStorage
      : typeof localStorage !== 'undefined'
        ? localStorage
        : null;
  const isAndroid = (): boolean =>
    options.isAndroid?.() ?? doc.documentElement.hasAttribute('data-android');
  let currentLibraryTheme = loadLibraryTheme(options.themeStorage);
  let currentReaderPrefs = loadReaderPrefs(options.readerPrefsStorage);
  applyReaderPrefs(doc.documentElement, currentReaderPrefs);
  let subpage: ManageSubpage = 'home';

  const element = doc.createElement('div');
  element.className = 'lightink-library-manage-panel';
  element.dataset.managePage = subpage;

  // 顶部返回头（嵌入统一设置中心顶部，支持从任意表面进入后原路返回）。
  const settingsTopbar = doc.createElement('div');
  settingsTopbar.className = 'lightink-settings-topbar';
  const settingsBackBtn = button(doc, '', 'lightink-settings-back-btn');
  settingsBackBtn.dataset.settingsBack = 'true';
  settingsBackBtn.append(createIcon(doc, 'arrowLeft'));
  settingsBackBtn.hidden = options.onBack === undefined;
  settingsBackBtn.addEventListener('click', () => options.onBack?.());
  const settingsHeading = doc.createElement('h1');
  settingsHeading.className = 'lightink-settings-heading';
  settingsTopbar.append(settingsBackBtn, settingsHeading);

  const home = doc.createElement('div');
  home.className = 'lightink-library-manage-home lightink-settings-shell';

  // 1. 通用分类：界面语言即时切换、启动默认表面（桌面）、关闭到托盘（桌面，独立于摸鱼）、本地导入。
  const general = doc.createElement('section');
  general.className = 'lightink-library-manage-group lightink-settings-general';
  general.dataset.manageGroup = 'general';
  const generalTitle = doc.createElement('h2');
  generalTitle.className = 'lightink-library-manage-group-title';
  const generalHint = doc.createElement('p');
  generalHint.className = 'lightink-settings-hint';

  const localeField = doc.createElement('label');
  localeField.className = 'lightink-library-page-turn-field';
  const localeText = doc.createElement('span');
  localeText.className = 'lightink-library-page-turn-label';
  const localeSelect = doc.createElement('select');
  localeSelect.name = 'uiLocale';
  localeSelect.dataset.settingsControl = 'locale';
  const localeOptZh = doc.createElement('option');
  localeOptZh.value = 'zh-CN';
  localeOptZh.textContent = '简体中文';
  const localeOptEn = doc.createElement('option');
  localeOptEn.value = 'en';
  localeOptEn.textContent = 'English';
  localeSelect.append(localeOptZh, localeOptEn);
  localeField.append(localeText, localeSelect);
  localeSelect.addEventListener('change', () => {
    const next = localeSelect.value === 'en' ? 'en' : 'zh-CN';
    if (options.general?.setLocale !== undefined) {
      options.general.setLocale(next);
    } else {
      writeStorageItem(prefsStorage, 'lightink.locale', next);
      doc.dispatchEvent(new CustomEvent('lightink:set-locale', { detail: next }));
    }
  });

  const startupField = doc.createElement('label');
  startupField.className = 'lightink-library-page-turn-field';
  startupField.dataset.desktopOnly = 'true';
  const startupText = doc.createElement('span');
  startupText.className = 'lightink-library-page-turn-label';
  const startupSelect = doc.createElement('select');
  startupSelect.name = 'startupSurface';
  startupSelect.dataset.settingsControl = 'startupSurface';
  const startupOptShelf = doc.createElement('option');
  startupOptShelf.value = 'shelf';
  const startupOptEditor = doc.createElement('option');
  startupOptEditor.value = 'editor';
  startupSelect.append(startupOptShelf, startupOptEditor);
  startupField.append(startupText, startupSelect);
  startupSelect.addEventListener('change', () => {
    const next = startupSelect.value === 'editor' ? 'editor' : 'shelf';
    if (options.general?.setStartupSurface !== undefined) {
      options.general.setStartupSurface(next);
    } else {
      const current = readStorageJson<{ startupSurface?: string; closeToTray?: boolean }>(
        prefsStorage,
        GENERAL_PREFS_KEY,
      ) ?? {};
      writeStorageItem(
        prefsStorage,
        GENERAL_PREFS_KEY,
        JSON.stringify({ ...current, startupSurface: next }),
      );
      doc.dispatchEvent(new CustomEvent('lightink:general-prefs-change', { detail: { startupSurface: next } }));
    }
  });

  const closeToTrayWrap = doc.createElement('div');
  closeToTrayWrap.className = 'lightink-settings-toggle-block';
  closeToTrayWrap.dataset.desktopOnly = 'true';
  const closeToTrayLabel = doc.createElement('label');
  closeToTrayLabel.className = 'lightink-library-reader-pref';
  const closeToTrayInput = doc.createElement('input');
  closeToTrayInput.type = 'checkbox';
  closeToTrayInput.name = 'closeToTray';
  closeToTrayInput.dataset.settingsControl = 'closeToTray';
  const closeToTrayText = doc.createElement('span');
  closeToTrayLabel.append(closeToTrayInput, closeToTrayText);
  const closeToTrayHint = doc.createElement('p');
  closeToTrayHint.className = 'lightink-settings-hint';
  closeToTrayWrap.append(closeToTrayLabel, closeToTrayHint);
  closeToTrayInput.addEventListener('change', () => {
    const enabled = closeToTrayInput.checked;
    if (options.general?.setCloseToTray !== undefined) {
      options.general.setCloseToTray(enabled);
    } else {
      const current = readStorageJson<{ startupSurface?: string; closeToTray?: boolean }>(
        prefsStorage,
        GENERAL_PREFS_KEY,
      ) ?? {};
      writeStorageItem(
        prefsStorage,
        GENERAL_PREFS_KEY,
        JSON.stringify({ ...current, closeToTray: enabled }),
      );
      doc.dispatchEvent(new CustomEvent('lightink:general-prefs-change', { detail: { closeToTray: enabled } }));
    }
  });

  const importRow = manageRow(doc, 'lightink-library-import-entry', true);
  const importButton = importRow.button;

  general.append(
    generalTitle,
    generalHint,
    localeField,
    startupField,
    closeToTrayWrap,
    importButton,
  );

  // 2. 外观：书架主题色板 + 编辑器主题（桌面）+ 阅读器纸张主题。
  const appearance = doc.createElement('section');
  appearance.className = 'lightink-library-manage-group lightink-library-appearance';
  appearance.dataset.manageGroup = 'appearance';
  const appearanceTitle = doc.createElement('h2');
  appearanceTitle.className = 'lightink-library-manage-group-title lightink-library-appearance-title';
  const appearanceSummary = groupSummary(doc);
  const appearanceHint = doc.createElement('p');
  appearanceHint.className = 'lightink-library-appearance-hint';
  const themeLabel = doc.createElement('h3');
  themeLabel.className = 'lightink-settings-theme-label';
  const themeSwatches = doc.createElement('div');
  themeSwatches.className = 'lightink-library-theme-swatches';
  themeSwatches.setAttribute('role', 'radiogroup');

  const editorThemeField = doc.createElement('label');
  editorThemeField.className = 'lightink-library-page-turn-field';
  editorThemeField.dataset.desktopOnly = 'true';
  const editorThemeText = doc.createElement('span');
  editorThemeText.className = 'lightink-library-page-turn-label';
  const editorThemeSelect = doc.createElement('select');
  editorThemeSelect.name = 'editorTheme';
  editorThemeSelect.dataset.settingsControl = 'editorTheme';
  const editorThemeOpts = new Map<'warm-light' | 'cool-light' | 'dark' | 'midnight', HTMLOptionElement>();
  for (const id of ['warm-light', 'cool-light', 'dark', 'midnight'] as const) {
    const opt = doc.createElement('option');
    opt.value = id;
    editorThemeOpts.set(id, opt);
    editorThemeSelect.append(opt);
  }
  editorThemeField.append(editorThemeText, editorThemeSelect);
  editorThemeSelect.addEventListener('change', () => {
    const next = editorThemeSelect.value as 'warm-light' | 'cool-light' | 'dark' | 'midnight';
    if (options.appearance?.setEditorTheme !== undefined) {
      options.appearance.setEditorTheme(next);
    } else {
      writeStorageItem(prefsStorage, 'lightink.theme', next);
      doc.documentElement.setAttribute('data-theme', next);
      doc.dispatchEvent(new CustomEvent('lightink:editor-theme-change', { detail: next }));
    }
  });

  const readerThemeField = doc.createElement('label');
  readerThemeField.className = 'lightink-library-page-turn-field';
  const readerThemeText = doc.createElement('span');
  readerThemeText.className = 'lightink-library-page-turn-label';
  const readerThemeSelect = doc.createElement('select');
  readerThemeSelect.name = 'readerTheme';
  readerThemeSelect.dataset.settingsControl = 'readerTheme';
  const readerThemeOpts = new Map<'white' | 'sepia' | 'gray' | 'night', HTMLOptionElement>();
  for (const id of ['white', 'sepia', 'gray', 'night'] as const) {
    const opt = doc.createElement('option');
    opt.value = id;
    readerThemeOpts.set(id, opt);
    readerThemeSelect.append(opt);
  }
  readerThemeField.append(readerThemeText, readerThemeSelect);
  readerThemeSelect.addEventListener('change', () => {
    const next = readerThemeSelect.value as 'white' | 'sepia' | 'gray' | 'night';
    if (options.appearance?.setReaderTheme !== undefined) {
      options.appearance.setReaderTheme(next);
    } else {
      writeStorageItem(prefsStorage, 'lightink.reader.theme', next);
      doc.dispatchEvent(new CustomEvent('lightink:reader-theme-change', { detail: next }));
    }
  });

  appearance.append(
    appearanceTitle,
    appearanceHint,
    appearanceSummary,
    themeLabel,
    themeSwatches,
    editorThemeField,
    readerThemeField,
  );
  bindRadioGroupKeys(themeSwatches, '.lightink-library-theme-swatch');

  // 阅读偏好：阅读器进度条开关，内联。
  const readerPrefs = doc.createElement('section');
  readerPrefs.className = 'lightink-library-manage-group lightink-library-reader-prefs';
  readerPrefs.dataset.manageGroup = 'reading';
  const readerPrefsTitle = doc.createElement('h2');
  readerPrefsTitle.className = 'lightink-library-manage-group-title lightink-library-appearance-title';
  const readerPrefsSummary = groupSummary(doc);
  const readerPrefsHint = doc.createElement('p');
  readerPrefsHint.className = 'lightink-library-appearance-hint';
  const progressBarLabel = doc.createElement('label');
  progressBarLabel.className = 'lightink-library-reader-pref';
  const progressBarInput = doc.createElement('input');
  progressBarInput.type = 'checkbox';
  progressBarInput.name = 'showProgressBar';
  const progressBarText = doc.createElement('span');
  progressBarLabel.append(progressBarInput, progressBarText);
  // 阅读偏好：翻页动画样式（R1）——auto/slide/fade/curl/none；标签居左、
  // select 居右的设置行（同 iOS/系统设置惯例，避免 select 满宽把标签挤折行）。
  const pageTurnField = doc.createElement('label');
  pageTurnField.className = 'lightink-library-page-turn-field';
  const pageTurnSelect = doc.createElement('select');
  pageTurnSelect.name = 'pageTurnStyle';
  const pageTurnOptions = new Map<ReaderPageTurnStyle, HTMLOptionElement>();
  for (const style of READER_PAGE_TURN_STYLES) {
    const option = doc.createElement('option');
    option.value = style;
    pageTurnOptions.set(style, option);
    pageTurnSelect.append(option);
  }
  pageTurnSelect.value = currentReaderPrefs.pageTurnStyle;
  const pageTurnText = doc.createElement('span');
  pageTurnText.className = 'lightink-library-page-turn-label';
  pageTurnField.append(pageTurnText, pageTurnSelect);
  readerPrefs.append(
    readerPrefsTitle,
    readerPrefsHint,
    readerPrefsSummary,
    progressBarLabel,
    pageTurnField,
  );

  // AI 分组(R2):唯一活动提供商——端点格式三选一(联动预填官方 base URL,
  // 可改)、base URL/模型/Key、allowHttp、测试连接(role=status 结果)、目标
  // 语言覆盖;保存/清除密钥后广播 lightink:reader-ai-configured。
  const aiGroup = doc.createElement('section');
  aiGroup.className = 'lightink-library-manage-group lightink-library-ai';
  aiGroup.dataset.manageGroup = 'ai';
  const aiTitle = doc.createElement('h2');
  aiTitle.className = 'lightink-library-manage-group-title lightink-library-appearance-title';
  const aiSummary = groupSummary(doc);
  const aiHint = doc.createElement('p');
  aiHint.className = 'lightink-library-appearance-hint lightink-library-ai-hint';

  const aiEndpointField = doc.createElement('label');
  aiEndpointField.className = 'lightink-library-field lightink-library-ai-endpoint-field';
  const aiEndpointSelect = doc.createElement('select');
  aiEndpointSelect.name = 'aiEndpointKind';
  const aiEndpointOptions = new Map<AiEndpointKindId, HTMLOptionElement>();
  for (const kind of AI_ENDPOINT_KINDS) {
    const option = doc.createElement('option');
    option.value = kind;
    aiEndpointOptions.set(kind, option);
    aiEndpointSelect.append(option);
  }
  const aiEndpointText = doc.createElement('span');
  aiEndpointField.append(aiEndpointText, aiEndpointSelect);

  const aiBaseField = doc.createElement('label');
  aiBaseField.className = 'lightink-library-field lightink-library-ai-base-field';
  const aiBaseLabelText = doc.createElement('span');
  const aiBaseUrlInput = doc.createElement('input');
  aiBaseUrlInput.type = 'url';
  aiBaseUrlInput.name = 'aiBaseUrl';
  aiBaseUrlInput.autocomplete = 'off';
  aiBaseUrlInput.spellcheck = false;
  aiBaseField.append(aiBaseLabelText, aiBaseUrlInput);

  const aiModelField = doc.createElement('label');
  aiModelField.className = 'lightink-library-field lightink-library-ai-model-field';
  const aiModelLabelText = doc.createElement('span');
  const aiModelInput = doc.createElement('input');
  aiModelInput.type = 'text';
  aiModelInput.name = 'aiModel';
  aiModelInput.autocomplete = 'off';
  aiModelInput.spellcheck = false;
  aiModelField.append(aiModelLabelText, aiModelInput);

  const aiKeyField = doc.createElement('label');
  aiKeyField.className = 'lightink-library-field lightink-library-ai-key-field';
  const aiKeyLabelText = doc.createElement('span');
  const aiKeyInput = doc.createElement('input');
  aiKeyInput.type = 'password';
  aiKeyInput.name = 'aiApiKey';
  aiKeyInput.autocomplete = 'off';
  aiKeyInput.spellcheck = false;
  aiKeyField.append(aiKeyLabelText, aiKeyInput);
  const aiKeyClear = button(doc, '', 'lightink-library-ai-key-clear');
  // 明文/掩码切换：粘贴密钥后方便核对（aria-pressed 记录展开态）。
  const aiKeyReveal = button(doc, '', 'lightink-library-ai-key-reveal');
  aiKeyReveal.setAttribute('aria-pressed', 'false');
  const aiKeyRow = doc.createElement('div');
  aiKeyRow.className = 'lightink-library-ai-key-row';
  aiKeyRow.append(aiKeyField, aiKeyReveal, aiKeyClear);

  const aiAllowHttpLabel = doc.createElement('label');
  aiAllowHttpLabel.className = 'lightink-library-reader-pref lightink-library-ai-allow-http';
  const aiAllowHttpInput = doc.createElement('input');
  aiAllowHttpInput.type = 'checkbox';
  aiAllowHttpInput.name = 'aiAllowHttp';
  const aiAllowHttpText = doc.createElement('span');
  aiAllowHttpLabel.append(aiAllowHttpInput, aiAllowHttpText);

  const aiTargetLangField = doc.createElement('label');
  aiTargetLangField.className = 'lightink-library-field lightink-library-ai-target-lang-field';
  const aiTargetLangSelect = doc.createElement('select');
  aiTargetLangSelect.name = 'aiTargetLang';
  const aiTargetLangOptions = new Map<AiTargetLangValue, HTMLOptionElement>();
  for (const value of AI_TARGET_LANG_VALUES) {
    const option = doc.createElement('option');
    option.value = value;
    aiTargetLangOptions.set(value, option);
    aiTargetLangSelect.append(option);
  }
  const aiTargetLangText = doc.createElement('span');
  aiTargetLangField.append(aiTargetLangText, aiTargetLangSelect);

  const aiActions = doc.createElement('div');
  aiActions.className = 'lightink-library-ai-actions';
  // 单一「保存配置」:密钥框有内容时一并写入钥匙串(清除密钥在密钥框旁)。
  const aiSave = button(doc, '', 'lightink-library-primary lightink-library-ai-save');
  const aiTest = button(doc, '', 'lightink-library-ai-test');
  aiActions.append(aiSave, aiTest);

  const aiFeedback = doc.createElement('p');
  aiFeedback.className = 'lightink-library-ai-feedback';
  aiFeedback.setAttribute('role', 'status');
  aiFeedback.hidden = true;
  const aiStatus = doc.createElement('p');
  aiStatus.className = 'lightink-library-ai-status';
  aiStatus.setAttribute('aria-live', 'polite');
  aiGroup.append(
    aiTitle,
    aiHint,
    aiSummary,
    aiEndpointField,
    aiModelField,
    aiBaseField,
    aiKeyRow,
    aiAllowHttpLabel,
    aiTargetLangField,
    aiActions,
    aiFeedback,
    aiStatus,
  );

  let aiStatusState = fallbackAiConfigStatus();
  let aiEndpointKind: AiEndpointKindId = aiStatusState.endpointKind;
  const aiDefaultsByKind = new Map<AiEndpointKindId, string>();
  let aiConfigEpoch = 0;
  let aiTestBusy = false;
  // 未保存的手工编辑标记:语言切换触发 retranslate → refreshAiConfig 回填时,
  // 不得用已保存值静默覆写用户正在编辑(且未聚焦)的 base URL/模型输入。
  let aiBaseDirty = false;
  let aiModelDirty = false;
  aiBaseUrlInput.addEventListener('input', () => {
    aiBaseDirty = true;
    syncAiState();
  });
  aiModelInput.addEventListener('input', () => {
    aiModelDirty = true;
    syncAiState();
  });
  aiKeyInput.addEventListener('input', () => {
    syncAiState();
  });

  const readAiEndpointKind = (): AiEndpointKindId =>
    isAiEndpointKind(aiEndpointSelect.value) ? aiEndpointSelect.value : 'openai-chat';

  // 表单里已经填上的项不再算缺口；空着的地址、模型和密钥用字段名点出来。
  const displayedAiGaps = (): string[] => {
    const filled = new Set<string>(['endpoint_kind']);
    if (aiBaseUrlInput.value.trim() !== '') filled.add('base_url');
    if (aiModelInput.value.trim() !== '') filled.add('model');
    if (aiKeyInput.value.trim() !== '' || aiStatusState.hasKey) filled.add('api_key');
    const merged: string[] = [];
    if (!filled.has('base_url')) merged.push('base_url');
    if (!filled.has('model')) merged.push('model');
    if (!filled.has('api_key')) merged.push('api_key');
    for (const gap of aiStatusState.missing) {
      const name = canonicalAiGap(gap);
      if (!filled.has(name) && !merged.includes(name)) merged.push(name);
    }
    return merged;
  };

  const syncAiState = (): void => {
    const l = labels();
    const gaps = displayedAiGaps();
    const summary = aiMissingSummary(l, gaps);
    const configured = aiStatusState.configured && gaps.length === 0;
    aiStatus.textContent = configured
      ? l.aiConfigured
      : summary === ''
        ? l.aiUnconfigured
        : l.aiUnconfiguredGaps.replace('{missing}', summary);
    aiStatus.dataset.aiConfigured = configured ? 'true' : 'false';
    setGroupSummary(aiSummary, aiStatus.textContent ?? '');
    const hints = aiFieldHints(l);
    aiBaseUrlInput.placeholder = hints.baseUrl;
    aiModelInput.placeholder = hints.model;
    aiKeyInput.placeholder = aiStatusState.hasKey ? l.aiKeySavedPlaceholder : hints.key;
    aiBaseUrlInput.setAttribute('aria-invalid', String(gaps.includes('base_url')));
    aiModelInput.setAttribute('aria-invalid', String(gaps.includes('model')));
    aiKeyInput.setAttribute('aria-invalid', String(gaps.includes('api_key')));
    aiKeyClear.hidden = !aiStatusState.hasKey;
    aiKeyClear.disabled = !aiStatusState.hasKey;
    // 密钥框为空时无可核对内容：收起明文并禁用切换。
    if (aiKeyInput.value === '') {
      aiKeyInput.type = 'password';
      aiKeyReveal.setAttribute('aria-pressed', 'false');
      aiKeyReveal.textContent = l.aiKeyShow;
    }
    aiKeyReveal.disabled = aiKeyInput.value === '';
  };

  aiKeyReveal.addEventListener('click', () => {
    const reveal = aiKeyInput.type === 'password';
    aiKeyInput.type = reveal ? 'text' : 'password';
    aiKeyReveal.setAttribute('aria-pressed', String(reveal));
    aiKeyReveal.textContent = reveal ? labels().aiKeyHide : labels().aiKeyShow;
    aiKeyInput.focus();
  });

  const setAiFeedback = (text: string, kind: 'info' | 'success' | 'error'): void => {
    aiFeedback.textContent = text;
    aiFeedback.hidden = text === '';
    aiFeedback.dataset.kind = kind;
  };

  const applyAiStatus = (status: AiConfigStatusView, fromSave = false): void => {
    aiStatusState = status;
    aiEndpointKind = isAiEndpointKind(status.endpointKind) ? status.endpointKind : 'openai-chat';
    for (const entry of status.defaults) {
      aiDefaultsByKind.set(entry.endpointKind, entry.baseUrl);
    }
    aiEndpointSelect.value = aiEndpointKind;
    if (fromSave) {
      aiBaseDirty = false;
      aiModelDirty = false;
    }
    if (fromSave || (!aiBaseDirty && doc.activeElement !== aiBaseUrlInput)) {
      aiBaseUrlInput.value = status.baseUrl;
    }
    if (fromSave || (!aiModelDirty && doc.activeElement !== aiModelInput)) {
      aiModelInput.value = status.model;
    }
    aiAllowHttpInput.checked = status.allowHttp;
    aiTargetLangSelect.value = AI_TARGET_LANG_VALUES.includes(
      status.targetLang as AiTargetLangValue,
    )
      ? (status.targetLang as AiTargetLangValue)
      : 'auto';
    syncAiState();
  };

  const refreshAiConfig = async (): Promise<void> => {
    const epoch = ++aiConfigEpoch;
    try {
      const status = await invokeAiGetConfig();
      if (epoch !== aiConfigEpoch) return;
      applyAiStatus(status);
    } catch {
      // 浏览器预览等无后端环境:保持本地默认形态。
      if (epoch !== aiConfigEpoch) return;
      applyAiStatus(fallbackAiConfigStatus());
    }
  };

  // 首帧即按默认形态预填(openai-chat + 官方 base URL),避免异步读取期间空表单。
  applyAiStatus(fallbackAiConfigStatus());

  // 端点格式切换:base URL 仍为旧格式官方默认(或空)时联动预填新格式默认;
  // 用户改过自定义地址则不动。
  aiEndpointSelect.addEventListener('change', () => {
    const next = readAiEndpointKind();
    const previousDefault = aiDefaultsByKind.get(aiEndpointKind);
    const current = aiBaseUrlInput.value.trim();
    if (current === '' || (previousDefault !== undefined && current === previousDefault)) {
      const nextDefault = aiDefaultsByKind.get(next);
      if (nextDefault !== undefined) {
        aiBaseUrlInput.value = nextDefault;
      }
    }
    aiEndpointKind = next;
    syncAiState();
  });

  const saveAiConfig = async (): Promise<void> => {
    aiSave.disabled = true;
    try {
      // 密钥框有内容时先写入钥匙串(失败即止);留空不动既有密钥。
      // 整次保存成功后才清空密钥框,失败时地址、模型和密钥都留在表单里。
      const key = aiKeyInput.value.trim();
      if (key !== '') {
        await invokeAiStoreKey(key);
      }
      const status = await invokeAiSaveConfig({
        endpointKind: readAiEndpointKind(),
        baseUrl: aiBaseUrlInput.value.trim(),
        model: aiModelInput.value.trim(),
        allowHttp: aiAllowHttpInput.checked,
        targetLang: aiTargetLangSelect.value === 'auto' ? undefined : aiTargetLangSelect.value,
      });
      if (key !== '') aiKeyInput.value = '';
      applyAiStatus(status, true);
      setAiFeedback(labels().aiSaved, 'success');
      dispatchAiConfigured({ configured: status.configured, missing: status.missing }, doc);
    } catch (error) {
      setAiFeedback(aiErrorMessage(labels(), error, displayedAiGaps()), 'error');
    } finally {
      aiSave.disabled = false;
    }
  };
  aiSave.addEventListener('click', () => {
    void saveAiConfig();
  });
  aiKeyClear.addEventListener('click', () => {
    void (async () => {
      aiKeyClear.disabled = true;
      try {
        const status = await invokeAiForgetKey();
        aiKeyInput.value = '';
        applyAiStatus(status, true);
        setAiFeedback(labels().aiKeyCleared, 'info');
        dispatchAiConfigured({ configured: status.configured, missing: status.missing }, doc);
      } catch (error) {
        setAiFeedback(aiErrorMessage(labels(), error, aiStatusState.missing), 'error');
      } finally {
        aiKeyClear.disabled = false;
        syncAiState();
      }
    })();
  });

  aiTest.addEventListener('click', () => {
    void (async () => {
      aiTestBusy = true;
      aiTest.disabled = true;
      aiTest.textContent = labels().aiTesting;
      setAiFeedback(labels().aiTesting, 'info');
      try {
        const result = await invokeAiTestConnection();
        setAiFeedback(labels().aiTestOk.replace('{ms}', String(result.latencyMs)), 'success');
      } catch (error) {
        setAiFeedback(aiErrorMessage(labels(), error, aiStatusState.missing), 'error');
      } finally {
        aiTestBusy = false;
        aiTest.disabled = false;
        aiTest.textContent = labels().aiTest;
      }
    })();
  });

  // 存储与缓存：用量摘要 + 清理缓存 + 缓存上限（弹层入口）。
  const storage = doc.createElement('section');
  storage.className = 'lightink-library-manage-group';
  storage.dataset.manageGroup = 'storage';
  const storageTitle = doc.createElement('h2');
  storageTitle.className = 'lightink-library-manage-group-title';
  const storageSummary = groupSummary(doc);
  const cacheSummary = doc.createElement('div');
  cacheSummary.className = 'lightink-library-cache-summary';
  cacheSummary.hidden = true;
  const cacheUsage = doc.createElement('span');
  const cachePercent = doc.createElement('strong');
  const cacheTrack = doc.createElement('i');
  cacheTrack.className = 'lightink-library-cache-track';
  cacheTrack.setAttribute('aria-hidden', 'true');
  cacheTrack.append(doc.createElement('b'));
  cacheSummary.append(cacheUsage, cachePercent, cacheTrack);
  // 清理缓存是动作（弹确认后直接执行）：红色文字、无 ›；
  // 调整缓存上限打开弹层：给 › 指示去向。
  const clearCacheRow = manageRow(doc, 'is-danger', false);
  const clearCacheButton = clearCacheRow.button;
  const cacheLimitRow = manageRow(doc, 'lightink-library-cache-limit-entry', true);
  const cacheLimitButton = cacheLimitRow.button;
  storage.append(
    storageTitle,
    storageSummary,
    cacheSummary,
    cacheLimitButton,
    clearCacheButton,
  );

  // 同步：WebDAV 同步入口（deps 缺省时整组抑制）。
  let sync: HTMLElement | null = null;
  let syncButton: HTMLButtonElement | null = null;
  let syncLabel: HTMLSpanElement | null = null;
  let syncTitle: HTMLHeadingElement | null = null;
  let syncSummary: HTMLParagraphElement | null = null;
  const syncHint = doc.createElement('p');
  syncHint.className = 'lightink-settings-hint';
  if (options.onOpenSyncPanel !== undefined) {
    sync = doc.createElement('section');
    sync.className = 'lightink-library-manage-group';
    sync.dataset.manageGroup = 'sync';
    syncTitle = doc.createElement('h2');
    syncTitle.className = 'lightink-library-manage-group-title';
    syncSummary = groupSummary(doc);
    const syncRow = manageRow(doc, 'lightink-library-sync-entry', true);
    syncButton = syncRow.button;
    syncLabel = syncRow.label;
    sync.append(syncTitle, syncSummary, syncHint, syncButton);
  }

  // 4. 编辑器偏好（仅桌面端显示，Android 隐藏）。
  const editorSection = doc.createElement('section');
  editorSection.className = 'lightink-library-manage-group lightink-settings-editor';
  editorSection.dataset.manageGroup = 'editor';
  editorSection.dataset.desktopOnly = 'true';
  const editorTitle = doc.createElement('h2');
  editorTitle.className = 'lightink-library-manage-group-title';
  const editorHint = doc.createElement('p');
  editorHint.className = 'lightink-settings-hint';

  const paperCardLabel = doc.createElement('label');
  paperCardLabel.className = 'lightink-library-reader-pref';
  const paperCardInput = doc.createElement('input');
  paperCardInput.type = 'checkbox';
  paperCardInput.name = 'editorPaperCard';
  paperCardInput.dataset.settingsControl = 'paperCard';
  const paperCardText = doc.createElement('span');
  paperCardLabel.append(paperCardInput, paperCardText);
  paperCardInput.addEventListener('change', () => {
    const enabled = paperCardInput.checked;
    if (options.editor?.setPaperCard !== undefined) {
      options.editor.setPaperCard(enabled);
    } else {
      writeStorageItem(prefsStorage, 'lightink.editorPaperCard', enabled ? '1' : '0');
      doc.dispatchEvent(new CustomEvent('lightink:editor-paper-card', { detail: enabled }));
    }
  });

  const autosaveLabel = doc.createElement('label');
  autosaveLabel.className = 'lightink-library-reader-pref';
  const autosaveInput = doc.createElement('input');
  autosaveInput.type = 'checkbox';
  autosaveInput.name = 'editorAutosave';
  autosaveInput.dataset.settingsControl = 'autosave';
  const autosaveText = doc.createElement('span');
  autosaveLabel.append(autosaveInput, autosaveText);
  autosaveInput.addEventListener('change', () => {
    const enabled = autosaveInput.checked;
    if (options.editor?.setAutosave !== undefined) {
      options.editor.setAutosave(enabled);
    } else {
      writeStorageItem(prefsStorage, 'lightink.autosave.enabled', enabled ? '1' : '0');
      doc.dispatchEvent(new CustomEvent('lightink:editor-autosave', { detail: enabled }));
    }
  });

  const defaultOutlineLabel = doc.createElement('label');
  defaultOutlineLabel.className = 'lightink-library-reader-pref';
  const defaultOutlineInput = doc.createElement('input');
  defaultOutlineInput.type = 'checkbox';
  defaultOutlineInput.name = 'editorDefaultOutline';
  defaultOutlineInput.dataset.settingsControl = 'defaultOutline';
  const defaultOutlineText = doc.createElement('span');
  defaultOutlineLabel.append(defaultOutlineInput, defaultOutlineText);
  defaultOutlineInput.addEventListener('change', () => {
    const enabled = defaultOutlineInput.checked;
    if (options.editor?.setDefaultOutline !== undefined) {
      options.editor.setDefaultOutline(enabled);
    } else {
      writeStorageItem(prefsStorage, 'lightink.outline.visible', enabled ? '1' : '0');
      doc.dispatchEvent(new CustomEvent('lightink:editor-default-outline', { detail: enabled }));
    }
  });

  editorSection.append(editorTitle, editorHint, paperCardLabel, autosaveLabel, defaultOutlineLabel);
  let editorButton: HTMLButtonElement | null = null;
  let editorLabel: HTMLSpanElement | null = null;
  if (options.onEnterEditor !== undefined) {
    const editorRow = manageRow(doc, 'lightink-library-editor-entry', true);
    editorButton = editorRow.button;
    editorLabel = editorRow.label;
    editorSection.append(editorButton);
  }

  const concealUi =
    options.conceal === undefined ? null : mountConcealSection(doc, options.conceal);
  if (concealUi !== null) {
    concealUi.section.dataset.desktopOnly = 'true';
  }

  // 9. 更新与关于：版本号、自动检测更新开关、手动检查更新（内联反馈与重试）、项目主页直达、开源许可与帮助入口。
  const updates = doc.createElement('section');
  updates.className = 'lightink-library-manage-group lightink-settings-updates';
  updates.dataset.manageGroup = 'updates';
  const updatesTitle = doc.createElement('h2');
  updatesTitle.className = 'lightink-library-manage-group-title';
  const updatesHint = doc.createElement('p');
  updatesHint.className = 'lightink-settings-hint';

  const versionRow = doc.createElement('div');
  versionRow.className = 'lightink-settings-version-row';
  const versionLabel = doc.createElement('span');
  versionLabel.className = 'lightink-settings-version-label';
  const versionValue = doc.createElement('code');
  versionValue.className = 'lightink-settings-version-value';
  versionValue.dataset.settingsVersion = '';
  versionValue.textContent = '—';
  const versionName = doc.createElement('strong');
  versionName.textContent = 'LightInk';
  versionRow.append(versionName, versionLabel, versionValue);

  const autoCheckWrap = doc.createElement('div');
  autoCheckWrap.className = 'lightink-settings-toggle-block';
  const autoCheckLabel = doc.createElement('label');
  autoCheckLabel.className = 'lightink-library-reader-pref';
  const autoCheckInput = doc.createElement('input');
  autoCheckInput.type = 'checkbox';
  autoCheckInput.name = 'autoCheckUpdates';
  autoCheckInput.dataset.settingsControl = 'autoCheckUpdates';
  const autoCheckText = doc.createElement('span');
  autoCheckLabel.append(autoCheckInput, autoCheckText);
  const autoCheckHint = doc.createElement('p');
  autoCheckHint.className = 'lightink-settings-hint';
  autoCheckWrap.append(autoCheckLabel, autoCheckHint);
  autoCheckInput.addEventListener('change', () => {
    const enabled = autoCheckInput.checked;
    if (options.updates?.setAutoCheck !== undefined) {
      options.updates.setAutoCheck(enabled);
    } else {
      writeStorageItem(prefsStorage, UPDATE_AUTO_CHECK_KEY, enabled ? 'true' : 'false');
      doc.dispatchEvent(new CustomEvent('lightink:update-auto-check', { detail: enabled }));
    }
  });

  const updateActionRow = doc.createElement('div');
  updateActionRow.className = 'lightink-settings-update-actions';
  const checkUpdatesBtn = button(
    doc,
    '',
    'lightink-library-primary lightink-settings-action-btn',
  );
  checkUpdatesBtn.dataset.settingsAction = 'checkUpdates';
  const updateStatus = doc.createElement('div');
  updateStatus.className = 'lightink-settings-update-status';
  updateStatus.setAttribute('role', 'status');
  updateStatus.setAttribute('aria-live', 'polite');
  updateStatus.hidden = true;
  updateActionRow.append(checkUpdatesBtn, updateStatus);

  let updateCheckBusy = false;
  const runUpdateCheck = async (): Promise<void> => {
    if (updateCheckBusy) return;
    updateCheckBusy = true;
    const extra = settingsExtraTexts(labels());
    checkUpdatesBtn.disabled = true;
    checkUpdatesBtn.textContent = extra.checkingUpdates;
    updateStatus.hidden = false;
    updateStatus.dataset.tone = 'info';
    updateStatus.replaceChildren(doc.createTextNode(extra.checkingUpdates));
    try {
      const result: SettingsUpdateCheckResult =
        options.updates?.onCheckUpdates !== undefined
          ? await options.updates.onCheckUpdates()
          : { status: 'up-to-date' };
      const curExtra = settingsExtraTexts(labels());
      updateStatus.replaceChildren();
      if (result.status === 'available') {
        updateStatus.dataset.tone = 'success';
        const msg = doc.createElement('span');
        msg.textContent =
          result.message ??
          curExtra.updateAvailable.replace('{version}', result.latestVersion ?? '');
        updateStatus.append(msg);
        if (result.onOpenUpdate !== undefined) {
          const openBtn = button(doc, curExtra.viewUpdate, 'lightink-settings-inline-btn');
          openBtn.addEventListener('click', () => result.onOpenUpdate?.());
          updateStatus.append(openBtn);
        }
      } else if (result.status === 'error') {
        updateStatus.dataset.tone = 'error';
        const msg = doc.createElement('span');
        msg.textContent = result.message ?? curExtra.updateCheckFailed;
        const retryBtn = button(doc, curExtra.retry, 'lightink-settings-inline-btn');
        retryBtn.addEventListener('click', () => void runUpdateCheck());
        updateStatus.append(msg, retryBtn);
      } else {
        updateStatus.dataset.tone = 'info';
        updateStatus.textContent = result.message ?? curExtra.upToDate;
      }
    } catch (error) {
      const curExtra = settingsExtraTexts(labels());
      updateStatus.dataset.tone = 'error';
      updateStatus.replaceChildren();
      const msg = doc.createElement('span');
      msg.textContent =
        error instanceof Error && error.message.trim() !== ''
          ? error.message
          : curExtra.updateCheckFailed;
      const retryBtn = button(doc, curExtra.retry, 'lightink-settings-inline-btn');
      retryBtn.addEventListener('click', () => void runUpdateCheck());
      updateStatus.append(msg, retryBtn);
    } finally {
      updateCheckBusy = false;
      checkUpdatesBtn.disabled = false;
      checkUpdatesBtn.textContent = settingsExtraTexts(labels()).checkUpdatesNow;
    }
  };
  checkUpdatesBtn.addEventListener('click', () => {
    void runUpdateCheck();
  });

  const aboutSubheading = doc.createElement('h3');
  aboutSubheading.className = 'lightink-settings-subheading';
  const homepageWrap = doc.createElement('div');
  homepageWrap.className = 'lightink-settings-homepage-row';
  const homepageRow = manageRow(doc, 'lightink-settings-homepage-entry', true);
  const homepageBtn = homepageRow.button;
  homepageBtn.dataset.settingsAction = 'openHomepage';
  homepageBtn.addEventListener('click', () => {
    if (options.updates?.onOpenHomepage !== undefined) {
      options.updates.onOpenHomepage();
    } else {
      void invoke('open_in_browser', { url: PROJECT_HOMEPAGE_URL }).catch(() => undefined);
    }
  });
  const copyHomepageBtn = button(doc, '', 'lightink-settings-inline-btn');
  copyHomepageBtn.dataset.settingsAction = 'copyHomepage';
  copyHomepageBtn.addEventListener('click', () => {
    void navigator.clipboard?.writeText?.(PROJECT_HOMEPAGE_URL).then(() => {
      const extra = settingsExtraTexts(labels());
      copyHomepageBtn.textContent = extra.copied;
      setTimeout(() => {
        if (copyHomepageBtn.isConnected) {
          copyHomepageBtn.textContent = settingsExtraTexts(labels()).copyLink;
        }
      }, 1600);
    }).catch(() => undefined);
  });
  homepageWrap.append(homepageBtn, copyHomepageBtn);

  const licenseNote = doc.createElement('p');
  licenseNote.className = 'lightink-settings-hint lightink-settings-license';

  const cheatsheetRow = manageRow(doc, 'lightink-settings-cheatsheet-entry', true);
  const cheatsheetBtn = cheatsheetRow.button;
  cheatsheetBtn.dataset.desktopOnly = 'true';
  cheatsheetBtn.addEventListener('click', () => {
    if (options.updates?.onOpenCheatsheet !== undefined) {
      options.updates.onOpenCheatsheet();
    } else {
      doc.dispatchEvent(new CustomEvent('lightink:open-cheatsheet'));
    }
  });

  const helpGuideRow = manageRow(doc, 'lightink-settings-guide-entry', true);
  const helpGuideBtn = helpGuideRow.button;
  helpGuideBtn.addEventListener('click', () => {
    if (options.updates?.onOpenHelpGuide !== undefined) {
      options.updates.onOpenHelpGuide();
    } else {
      doc.dispatchEvent(new CustomEvent('lightink:open-help-guide'));
    }
  });

  const onboardingRow = manageRow(doc, 'lightink-settings-onboarding-entry', true);
  const onboardingBtn = onboardingRow.button;
  onboardingBtn.addEventListener('click', () => {
    if (options.updates?.onOpenOnboarding !== undefined) {
      options.updates.onOpenOnboarding();
    } else {
      doc.dispatchEvent(new CustomEvent('lightink:open-onboarding'));
    }
  });

  const aboutRow = manageRow(doc, 'lightink-settings-about-entry', true);
  const aboutBtn = aboutRow.button;
  aboutBtn.addEventListener('click', () => {
    if (options.updates?.onOpenAbout !== undefined) {
      options.updates.onOpenAbout();
    } else {
      doc.dispatchEvent(new CustomEvent('lightink:open-about'));
    }
  });

  updates.append(
    updatesTitle,
    updatesHint,
    versionRow,
    autoCheckWrap,
    updateActionRow,
    aboutSubheading,
    homepageWrap,
    licenseNote,
    cheatsheetBtn,
    helpGuideBtn,
    onboardingBtn,
    aboutBtn,
  );

  // 左侧设置分类导航 + 搜索栏；右侧展开式设置内容区。
  const navBar = doc.createElement('aside');
  navBar.className = 'lightink-library-manage-nav-bar lightink-settings-sidebar';
  const searchWrap = doc.createElement('div');
  searchWrap.className = 'lightink-library-manage-search-wrap';
  const searchInput = doc.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'lightink-library-manage-search';
  searchInput.dataset.manageSearch = '';
  searchInput.autocomplete = 'off';
  searchInput.spellcheck = false;
  const searchClear = button(
    doc,
    '',
    'lightink-library-icon-button lightink-library-manage-search-clear',
  );
  searchClear.dataset.manageSearchClear = '';
  searchClear.hidden = true;
  searchClear.append(createIcon(doc, 'close'));
  searchWrap.append(createIcon(doc, 'search'), searchInput, searchClear);
  const anchorsNav = doc.createElement('nav');
  anchorsNav.className = 'lightink-library-manage-anchors';
  anchorsNav.dataset.manageAnchors = '';
  anchorsNav.id = 'lightink-settings-sections';
  const sectionToggle = button(doc, '', 'lightink-settings-section-toggle');
  sectionToggle.setAttribute('aria-controls', anchorsNav.id);
  sectionToggle.setAttribute('aria-expanded', 'false');
  const sectionName = doc.createElement('span');
  sectionToggle.append(sectionName, createIcon(doc, 'chevronRight'));
  settingsTopbar.append(sectionToggle);
  const results = doc.createElement('div');
  results.className = 'lightink-library-setting-results';
  results.id = 'lightink-library-setting-results';
  results.setAttribute('role', 'listbox');
  results.hidden = true;
  searchInput.setAttribute('role', 'combobox');
  searchInput.setAttribute('aria-autocomplete', 'list');
  searchInput.setAttribute('aria-expanded', 'false');
  searchInput.setAttribute('aria-controls', results.id);
  navBar.append(settingsTopbar, searchWrap, results, anchorsNav);

  const stage = doc.createElement('div');
  stage.className = 'lightink-settings-stage';
  // An edge-to-edge Android keyboard can appear after the field already has focus.
  const keyboardResize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
    const field = doc.activeElement;
    if (doc.documentElement.hasAttribute('data-keyboard') && field instanceof HTMLElement &&
        stage.contains(field) && field.matches('input, textarea, select')) {
      field.scrollIntoView?.({ block: 'nearest' });
    }
  });
  keyboardResize?.observe(stage);

  const manageEmpty = doc.createElement('div');
  manageEmpty.className = 'lightink-library-manage-empty';
  manageEmpty.hidden = true;
  const manageEmptyText = doc.createElement('p');
  manageEmptyText.className = 'lightink-library-manage-empty-text';
  const manageEmptyClear = button(doc, '', 'lightink-library-manage-empty-clear');
  manageEmpty.append(manageEmptyText, manageEmptyClear);

  interface SettingsGroupEntry {
    readonly id: SettingsSectionId;
    readonly section: HTMLElement;
    readonly getLabel: () => string;
    readonly desktopOnly?: boolean;
  }

  const mountedGroups: SettingsGroupEntry[] = [
    { id: 'general', section: general, getLabel: () => settingsExtraTexts(labels()).generalGroup },
    { id: 'appearance', section: appearance, getLabel: () => labels().appearance },
    { id: 'reading', section: readerPrefs, getLabel: () => labels().readingGroup },
    {
      id: 'editor',
      section: editorSection,
      getLabel: () => settingsExtraTexts(labels()).editorGroup,
      desktopOnly: true,
    },
    { id: 'ai', section: aiGroup, getLabel: () => labels().aiGroup },
    { id: 'storage', section: storage, getLabel: () => labels().storageGroup },
    ...(sync === null
      ? []
      : [{ id: 'sync' as const, section: sync, getLabel: () => labels().syncGroup }]),
    ...(concealUi === null
      ? []
      : [
          {
            id: 'conceal' as const,
            section: concealUi.section,
            getLabel: () => options.conceal!.labels().group,
            desktopOnly: true,
          },
        ]),
    { id: 'updates', section: updates, getLabel: () => settingsExtraTexts(labels()).updatesGroup },
  ];

  // 所有分组标题支持程序化聚焦（搜索定位危险项时仅聚焦标题不触发执行）。
  for (const entry of mountedGroups) {
    const h2 = entry.section.querySelector<HTMLElement>(':scope > h2');
    if (h2 !== null) h2.tabIndex = -1;
  }

  stage.append(
    ...mountedGroups.map((entry) => entry.section),
    manageEmpty,
  );
  home.append(navBar, stage);

  const isGroupAvailable = (entry: SettingsGroupEntry): boolean =>
    !(entry.desktopOnly === true && isAndroid());

  const anchorButtons = new Map<SettingsSectionId, HTMLButtonElement>();
  let activeSectionId: SettingsSectionId = 'general';
  let searchComposing = false;

  const resolveInitialSection = (): SettingsSectionId => {
    try {
      const saved = prefsStorage?.getItem(SETTINGS_LAST_SECTION_KEY);
      if (isSettingsSectionId(saved)) {
        const match = mountedGroups.find((entry) => entry.id === saved && isGroupAvailable(entry));
        if (match !== undefined) return match.id;
      }
    } catch {
      // ignore storage failure
    }
    return mountedGroups.find((entry) => isGroupAvailable(entry))?.id ?? 'general';
  };

  const syncSectionVisibility = (): void => {
    const android = isAndroid();
    for (const el of home.querySelectorAll<HTMLElement>('[data-desktop-only="true"]')) {
      if (el.matches('section[data-manage-group]')) continue;
      el.hidden = android;
    }
    const filtering = searchInput.value.trim() !== '';
    if (filtering) return;
    if (!mountedGroups.some((entry) => entry.id === activeSectionId && isGroupAvailable(entry))) {
      activeSectionId = mountedGroups.find((entry) => isGroupAvailable(entry))?.id ?? 'general';
    }
    for (const entry of mountedGroups) {
      const available = isGroupAvailable(entry);
      const isCurrent = available && entry.id === activeSectionId;
      entry.section.hidden = !isCurrent;
      if (isCurrent) {
        entry.section.dataset.active = 'true';
        sectionName.textContent = entry.getLabel();
        sectionToggle.setAttribute('aria-label', manageNavTexts(labels()).anchorsLabel + ' · ' + entry.getLabel());
      } else {
        delete entry.section.dataset.active;
      }
      const pill = anchorButtons.get(entry.id);
      if (pill !== undefined) {
        pill.hidden = !available;
        pill.classList.toggle('is-active', isCurrent);
        if (isCurrent) pill.setAttribute('aria-current', 'page');
        else pill.removeAttribute('aria-current');
      }
    }
  };

  const closeSections = (restoreFocus = false): boolean => {
    if (!navBar.classList.contains('is-choosing-section')) return false;
    navBar.classList.remove('is-choosing-section');
    sectionToggle.setAttribute('aria-expanded', 'false');
    doc.removeEventListener('pointerdown', dismissSections, true);
    if (restoreFocus) sectionToggle.focus({ preventScroll: true });
    return true;
  };

  function dismissSections(event: Event): void {
    if (event.target instanceof Node &&
        !anchorsNav.contains(event.target) && !sectionToggle.contains(event.target)) {
      closeSections();
    }
  }

  const openSections = (): void => {
    if (searchInput.value) clearManageFilter();
    navBar.classList.add('is-choosing-section');
    sectionToggle.setAttribute('aria-expanded', 'true');
    doc.addEventListener('pointerdown', dismissSections, true);
    anchorButtons.get(activeSectionId)?.focus();
  };
  sectionToggle.addEventListener('click', () => {
    if (!closeSections()) openSections();
  });
  sectionToggle.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      openSections();
    }
  });
  anchorsNav.addEventListener('focusout', (event) => {
    if (event.relatedTarget instanceof Node && event.relatedTarget !== sectionToggle &&
        !anchorsNav.contains(event.relatedTarget)) closeSections();
  });
  navBar.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && closeSections(true)) {
      event.preventDefault();
      event.stopPropagation();
    }
  });

  const selectSection = (id: SettingsSectionId, persist = true): void => {
    const target = mountedGroups.find((entry) => entry.id === id && isGroupAvailable(entry));
    if (target === undefined) return;
    closeSections(true);
    stage.scrollTop = 0;
    activeSectionId = target.id;
    if (persist) {
      writeStorageItem(prefsStorage, SETTINGS_LAST_SECTION_KEY, activeSectionId);
    }
    if (searchInput.value.trim() !== '') {
      searchInput.value = '';
      navBar.classList.remove('is-searching');
      searchInput.removeAttribute('aria-activedescendant');
      results.replaceChildren();
      results.hidden = true;
      searchInput.setAttribute('aria-expanded', 'false');
      syncManageSearchClear();
      manageEmpty.hidden = true;
    }
    syncSectionVisibility();
  };

  for (const entry of mountedGroups) {
    const pill = button(doc, '', 'lightink-library-manage-anchor');
    pill.dataset.manageAnchor = entry.id;
    pill.addEventListener('click', () => selectSection(entry.id));
    pill.addEventListener('keydown', (event) => {
      if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
        return;
      }
      const visiblePills = mountedGroups
        .filter((candidate) => isGroupAvailable(candidate))
        .map((candidate) => anchorButtons.get(candidate.id))
        .filter((candidate): candidate is HTMLButtonElement => candidate !== undefined && !candidate.hidden);
      if (visiblePills.length === 0) return;
      event.preventDefault();
      const idx = visiblePills.indexOf(pill);
      const nextIdx =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? visiblePills.length - 1
            : event.key === 'ArrowDown' || event.key === 'ArrowRight'
              ? (idx + 1) % visiblePills.length
              : (idx - 1 + visiblePills.length) % visiblePills.length;
      const nextPill = visiblePills[nextIdx];
      if (nextPill !== undefined) {
        const nextId = nextPill.dataset.manageAnchor;
        if (!navBar.classList.contains('is-choosing-section') && isSettingsSectionId(nextId)) {
          selectSection(nextId);
        }
        nextPill.focus();
      }
    });
    anchorButtons.set(entry.id, pill);
    anchorsNav.append(pill);
  }

  const syncManageSearchClear = (): void => {
    searchClear.hidden = searchInput.value.trim() === '';
  };

  let activeResult = -1;
  const selectResult = (index: number): void => {
    activeResult = index;
    Array.from(results.children).forEach((row, i) => {
      row.setAttribute('aria-selected', String(index === i));
    });
    const row = results.children[index];
    if (row) {
      searchInput.setAttribute('aria-activedescendant', row.id);
      row.scrollIntoView?.({ block: 'nearest' });
    } else {
      searchInput.removeAttribute('aria-activedescendant');
    }
  };

  const applyManageFilter = (): void => {
    results.replaceChildren();
    results.hidden = true;
    searchInput.setAttribute('aria-expanded', 'false');
    selectResult(-1);
    const query = searchInput.value.trim().toLocaleLowerCase();
    navBar.classList.toggle('is-searching', query !== '');
    stage.scrollTop = 0;
    syncManageSearchClear();
    if (query === '') {
      manageEmpty.hidden = true;
      syncSectionVisibility();
      return;
    }
    let matchedCount = 0;
    for (const entry of mountedGroups) {
      const available = isGroupAvailable(entry);
      const hits = available ? matchingSettings(entry.section, query) : [];
      const matched = hits.length > 0;
      for (const hit of hits) {
        const option = doc.createElement('div');
        option.id = results.id + '-' + results.childElementCount;
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', 'false');
        const group = doc.createElement('small');
        group.textContent = entry.getLabel();
        option.append(hit.name, group);
        option.addEventListener('click', () => {
          selectSection(entry.id, true);
          selectResult(-1);
          hit.target.focus({ preventScroll: true });
          hit.target.scrollIntoView?.({ block: 'center' });
        });
        results.append(option);
      }
      entry.section.hidden = !matched;
      if (matched) {
        matchedCount += 1;
      }
      const pill = anchorButtons.get(entry.id);
      if (pill !== undefined) pill.hidden = !matched;
    }
    manageEmpty.hidden = matchedCount > 0;
    results.hidden = matchedCount === 0;
    searchInput.setAttribute('aria-expanded', String(!results.hidden));
  };

  const clearManageFilter = (focusInput = false): void => {
    searchInput.value = '';
    applyManageFilter();
    if (focusInput) searchInput.focus();
  };

  searchInput.addEventListener('compositionstart', () => {
    searchComposing = true;
  });
  searchInput.addEventListener('compositionend', () => {
    searchComposing = false;
    applyManageFilter();
  });
  searchInput.addEventListener('input', (event) => {
    syncManageSearchClear();
    if (searchComposing || (event instanceof InputEvent && event.isComposing)) return;
    applyManageFilter();
  });
  searchInput.addEventListener('keydown', (event) => {
    if (searchComposing || event.isComposing || event.keyCode === 229) return;
    const count = results.childElementCount;
    if (count && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      event.stopPropagation();
      const next = event.key === 'ArrowDown' ? activeResult + 1
        : activeResult === -1 ? count - 1 : activeResult - 1;
      selectResult((next + count) % count);
      return;
    }
    if (count && event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      (results.children[Math.max(activeResult, 0)] as HTMLElement).click();
      return;
    }
    if (event.key !== 'Escape') return;
    if (searchInput.value !== '') {
      event.preventDefault();
      event.stopPropagation();
      clearManageFilter(false);
      return;
    }
    searchInput.blur();
  });
  searchClear.addEventListener('click', () => {
    clearManageFilter(true);
  });
  manageEmptyClear.addEventListener('click', () => {
    clearManageFilter(true);
  });
  if (concealUi !== null) {
    concealUi.section.addEventListener('change', () => {
      if (searchInput.value.trim() !== '') {
        applyManageFilter();
      }
    });
  }

  activeSectionId = resolveInitialSection();
  element.append(home);

  const cacheLimitOverlay = doc.createElement('div');
  cacheLimitOverlay.className = 'lightink-modal-overlay lightink-library-cache-limit-modal';
  cacheLimitOverlay.hidden = true;
  const cacheLimitDialog = doc.createElement('div');
  cacheLimitDialog.className = 'lightink-modal-dialog';
  cacheLimitDialog.setAttribute('role', 'dialog');
  cacheLimitDialog.setAttribute('aria-modal', 'true');
  cacheLimitDialog.setAttribute('aria-labelledby', 'lightink-library-cache-limit-title');
  const cacheLimitTitle = doc.createElement('h2');
  cacheLimitTitle.id = 'lightink-library-cache-limit-title';
  cacheLimitTitle.className = 'lightink-library-cache-limit-title';
  const cacheLimitForm = doc.createElement('form');
  cacheLimitForm.className = 'lightink-library-cache-limit-form';
  const cacheLimitLabel = doc.createElement('label');
  cacheLimitLabel.className = 'lightink-library-field';
  const cacheLimitLabelText = doc.createElement('span');
  const cacheLimitInput = doc.createElement('input');
  cacheLimitInput.type = 'number';
  cacheLimitInput.name = 'cacheLimitGiB';
  cacheLimitInput.min = '0.25';
  cacheLimitInput.max = '1024';
  cacheLimitInput.step = '0.25';
  cacheLimitInput.required = true;
  cacheLimitLabel.append(cacheLimitLabelText, cacheLimitInput);
  const cacheLimitActions = doc.createElement('div');
  cacheLimitActions.className = 'lightink-library-cache-limit-actions';
  const cacheLimitSave = button(doc, '', 'lightink-library-primary');
  cacheLimitSave.type = 'submit';
  const cacheLimitCancel = button(doc, '', 'lightink-library-cache-limit-cancel');
  cacheLimitActions.append(cacheLimitSave, cacheLimitCancel);
  cacheLimitForm.append(cacheLimitLabel, cacheLimitActions);
  cacheLimitDialog.append(cacheLimitTitle, cacheLimitForm);
  cacheLimitOverlay.append(cacheLimitDialog);
  applyCacheLimitDialogHeightCap(cacheLimitOverlay, cacheLimitDialog);

  let ignoreCacheBackdrop = true;

  function setSubpage(next: ManageSubpage): void {
    subpage = next;
    element.dataset.managePage = next;
    cacheLimitOverlay.hidden = next === 'home';
    if (next === 'cache-limit') {
      ignoreCacheBackdrop = true;
      mountLibraryOverlay(cacheLimitOverlay, options.themeRoot);
      cacheLimitInput.focus();
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          ignoreCacheBackdrop = false;
        });
      });
    }
  }

  function renderThemeSwatches(): void {
    const restoreFocus = themeSwatches.contains(doc.activeElement);
    themeLabel.textContent = labels().libraryTheme;
    themeSwatches.replaceChildren();
    themeSwatches.setAttribute('aria-label', labels().libraryTheme);
    setGroupSummary(appearanceSummary, options.themeLabel(currentLibraryTheme));
    for (const theme of LIBRARY_THEMES) {
      const swatch = button(doc, '', 'lightink-library-theme-swatch');
      // Not data-library-theme: that attribute republishes a preset, and the
      // name is drawn on the shelf page rather than a filled swatch.
      swatch.dataset.libraryThemeId = theme.id;
      const preview = doc.createElement('span');
      preview.className = 'lightink-library-theme-preview';
      preview.style.backgroundColor = theme.page;
      preview.style.borderColor = theme.border;
      preview.setAttribute('aria-hidden', 'true');
      preview.style.setProperty('--preview-nav', theme.sunken);
      preview.style.setProperty('--preview-ink', theme.ink);
      preview.style.setProperty('--preview-soft', theme.accentSoft);
      preview.style.setProperty('--preview-accent', theme.accent);
      const covers = doc.createElement('i');
      covers.append(doc.createElement('b'), doc.createElement('b'), doc.createElement('b'));
      preview.append(covers, createIcon(doc, 'check'));
      const name = doc.createElement('span');
      name.className = 'lightink-library-theme-swatch-name';
      name.textContent = options.themeLabel(theme.id);
      swatch.append(preview, name);
      swatch.title = name.textContent ?? '';
      swatch.setAttribute('aria-label', name.textContent ?? '');
      swatch.setAttribute('role', 'radio');
      swatch.setAttribute('aria-checked', String(theme.id === currentLibraryTheme));
      swatch.classList.toggle('is-active', theme.id === currentLibraryTheme);
      // radiogroup 惯例：仅选中项进 Tab 序，其余走方向键（bindRadioGroupKeys）。
      swatch.tabIndex = theme.id === currentLibraryTheme ? 0 : -1;
      swatch.addEventListener('click', () => {
        currentLibraryTheme = saveLibraryTheme(options.themeStorage, theme.id);
        applyLibraryTheme(options.themeRoot, currentLibraryTheme);
        renderThemeSwatches();
        doc.dispatchEvent(
          new CustomEvent('lightink:library-theme', { detail: currentLibraryTheme }),
        );
      });
      themeSwatches.append(swatch);
    }
    if (restoreFocus) {
      themeSwatches.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
    }
  }

  const syncReaderPrefsSummary = (): void => {
    const l = labels();
    const style = pageTurnStyleLabels(l)[currentReaderPrefs.pageTurnStyle];
    setGroupSummary(readerPrefsSummary, `${l.pageTurnStyle} · ${style}`);
  };

  const syncReaderPrefsFromStorage = (): void => {
    currentReaderPrefs = loadReaderPrefs(options.readerPrefsStorage);
    applyReaderPrefs(doc.documentElement, currentReaderPrefs);
    progressBarInput.checked = currentReaderPrefs.showProgressBar;
    pageTurnSelect.value = currentReaderPrefs.pageTurnStyle;
    syncReaderPrefsSummary();
  };

  // 保存任一偏好都携带完整 ReaderPrefs（缺省字段会被规范化回默认值）。
  const commitReaderPrefs = (): void => {
    currentReaderPrefs = saveReaderPrefs(options.readerPrefsStorage, {
      showProgressBar: progressBarInput.checked,
      pageTurnStyle: (pageTurnSelect.value as ReaderPageTurnStyle) ?? 'auto',
    });
    applyReaderPrefs(doc.documentElement, currentReaderPrefs);
    pageTurnSelect.value = currentReaderPrefs.pageTurnStyle;
    syncReaderPrefsSummary();
    doc.dispatchEvent(new CustomEvent('lightink:reader-prefs', { detail: currentReaderPrefs }));
  };

  const syncLibraryTheme = (next: LibraryThemeId): void => {
    if (next === currentLibraryTheme) {
      return;
    }
    currentLibraryTheme = next;
    applyLibraryTheme(options.themeRoot, currentLibraryTheme);
    renderThemeSwatches();
  };

  const onLibraryThemeChange = (event: Event): void => {
    if (options.themeStorage != null) {
      syncLibraryTheme(loadLibraryTheme(options.themeStorage));
      return;
    }
    const detail = (event as CustomEvent<unknown>).detail;
    if (typeof detail === 'string') {
      syncLibraryTheme(parseLibraryTheme(detail));
    }
  };
  doc.addEventListener('lightink:library-theme', onLibraryThemeChange);

  const onSyncableStorageChange = (event: Event): void => {
    const detail = (event as CustomEvent<{ key?: string; value?: string | null }>).detail;
    if (detail?.key === READER_PREFS_STORAGE_KEY) {
      syncReaderPrefsFromStorage();
    } else if (detail?.key === LIBRARY_THEME_STORAGE_KEY) {
      if (options.themeStorage != null) {
        syncLibraryTheme(loadLibraryTheme(options.themeStorage));
      } else if (typeof detail.value === 'string' || detail.value === null) {
        syncLibraryTheme(parseLibraryTheme(detail.value));
      }
    }
  };
  const prefsTarget: Document | Window = doc.defaultView ?? doc;
  prefsTarget.addEventListener('lightink:syncable-storage-change', onSyncableStorageChange);

  progressBarInput.addEventListener('change', () => {
    commitReaderPrefs();
  });

  // 即时生效：播放函数每次翻页读偏好内存缓存（applyReaderPrefs 刷新），
  // 切换样式后下一次翻页即按新样式播放，无需重开书。
  pageTurnSelect.addEventListener('change', () => {
    commitReaderPrefs();
  });

  importButton.addEventListener('click', () => {
    void options.onImport();
  });
  editorButton?.addEventListener('click', () => options.onEnterEditor?.());
  syncButton?.addEventListener('click', () => options.onOpenSyncPanel?.());

  let clearCachePending = false;
  clearCacheButton.addEventListener('click', () => {
    if (clearCachePending) return;
    clearCachePending = true;
    void (async () => {
      try {
        const l = labels();
        const prompt = cacheClearPrompt(l);
        const choice = await showConfirmDialog(doc, {
          title: prompt.title,
          message: prompt.message,
          buttons: [
            { id: 'cancel', label: l.cancel },
            { id: 'clear', label: l.clearCache, kind: 'danger' },
          ],
          cancelId: 'cancel',
          themeHost: options.themeRoot,
        });
        if (choice !== 'clear') return;
        await options.library.clearCache();
        await view.refreshCache();
      } catch (error) {
        options.notify(options.formatError(error), 'error');
      } finally {
        clearCachePending = false;
      }
    })();
  });

  cacheLimitButton.addEventListener('click', () => {
    setSubpage('cache-limit');
  });
  cacheLimitCancel.addEventListener('click', () => {
    setSubpage('home');
    cacheLimitButton.focus();
  });
  cacheLimitOverlay.addEventListener('click', (event) => {
    if (ignoreCacheBackdrop || event.target !== cacheLimitOverlay) return;
    setSubpage('home');
    cacheLimitButton.focus();
  });
  cacheLimitOverlay.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    setSubpage('home');
    cacheLimitButton.focus();
  });
  cacheLimitForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    // 空值/超界先走内建校验气泡（之前是静默 return，用户无从得知为何没反应）。
    if (!cacheLimitInput.checkValidity()) {
      cacheLimitInput.reportValidity();
      cacheLimitInput.focus();
      return;
    }
    const gibibytes = cacheLimitInput.valueAsNumber;
    if (!Number.isFinite(gibibytes) || gibibytes <= 0) return;
    try {
      await options.library.setCacheLimit(Math.round(gibibytes * 1024 ** 3));
      setSubpage('home');
      await view.refreshCache();
      cacheLimitButton.focus();
    } catch (error) {
      options.notify(options.formatError(error), 'error');
    }
  });

  function syncExtraControlValues(): void {
    const currentLocale =
      options.general?.getLocale?.() ??
      (manageLabelsAreEnglish(labels()) ? 'en' : 'zh-CN');
    localeSelect.value = currentLocale;
    const storedGeneral = readStorageJson<{ startupSurface?: string; closeToTray?: boolean }>(
      prefsStorage,
      GENERAL_PREFS_KEY,
    );
    startupSelect.value =
      options.general?.getStartupSurface?.() ??
      (storedGeneral?.startupSurface === 'editor' ? 'editor' : 'shelf');
    closeToTrayInput.checked =
      options.general?.getCloseToTray?.() ?? storedGeneral?.closeToTray === true;
    const curEditorTheme =
      options.appearance?.getEditorTheme?.() ??
      prefsStorage?.getItem('lightink.theme') ??
      'warm-light';
    editorThemeSelect.value = ['warm-light', 'cool-light', 'dark', 'midnight'].includes(curEditorTheme)
      ? curEditorTheme
      : 'warm-light';
    const curReaderTheme =
      options.appearance?.getReaderTheme?.() ??
      prefsStorage?.getItem('lightink.reader.theme') ??
      'white';
    readerThemeSelect.value = ['white', 'sepia', 'gray', 'night'].includes(curReaderTheme)
      ? curReaderTheme
      : 'white';
    paperCardInput.checked =
      options.editor?.getPaperCard?.() ??
      prefsStorage?.getItem('lightink.editorPaperCard') !== '0';
    autosaveInput.checked =
      options.editor?.getAutosave?.() ??
      prefsStorage?.getItem('lightink.autosave.enabled') === '1';
    defaultOutlineInput.checked =
      options.editor?.getDefaultOutline?.() ??
      prefsStorage?.getItem('lightink.outline.visible') === '1';
    const rawAutoCheck = prefsStorage?.getItem(UPDATE_AUTO_CHECK_KEY);
    autoCheckInput.checked =
      options.updates?.getAutoCheck?.() ?? rawAutoCheck !== 'false';
    const versionMaybe = options.updates?.getVersion?.();
    if (typeof versionMaybe === 'string') {
      if (versionMaybe.trim() !== '') versionValue.textContent = versionMaybe;
    } else if (versionMaybe !== undefined) {
      void versionMaybe
        .then((v: string) => {
          if (v) versionValue.textContent = v;
        })
        .catch(() => undefined);
    }
  }

  function retranslate(): void {
    const l = labels();
    const extra = settingsExtraTexts(l);
    settingsHeading.textContent = extra.title;
    settingsBackBtn.title = extra.back;
    settingsBackBtn.setAttribute('aria-label', extra.back);

    generalTitle.textContent = extra.generalGroup;
    generalHint.textContent = isAndroid()
      ? (manageLabelsAreEnglish(l) ? 'Choose the app language or import local books.' : '选择界面语言或从本机导入书籍。')
      : extra.generalHint;
    localeText.textContent = extra.language;
    localeSelect.setAttribute('aria-label', extra.language);
    startupText.textContent = extra.startupSurface;
    startupOptShelf.textContent = extra.startupShelf;
    startupOptEditor.textContent = extra.startupEditor;
    startupSelect.setAttribute('aria-label', extra.startupSurface);
    closeToTrayText.textContent = extra.closeToTray;
    closeToTrayHint.textContent = extra.closeToTrayHint;

    appearanceTitle.textContent = l.appearance;
    appearanceHint.textContent = l.libraryThemeHint;
    editorThemeText.textContent = extra.editorTheme;
    editorThemeSelect.setAttribute('aria-label', extra.editorTheme);
    editorThemeOpts.get('warm-light')!.textContent = extra.editorThemeWarm;
    editorThemeOpts.get('cool-light')!.textContent = extra.editorThemeCool;
    editorThemeOpts.get('dark')!.textContent = extra.editorThemeDark;
    editorThemeOpts.get('midnight')!.textContent = extra.editorThemeMidnight;
    readerThemeText.textContent = extra.readerTheme;
    readerThemeSelect.setAttribute('aria-label', extra.readerTheme);
    readerThemeOpts.get('white')!.textContent = extra.readerThemeWhite;
    readerThemeOpts.get('sepia')!.textContent = extra.readerThemeSepia;
    readerThemeOpts.get('gray')!.textContent = extra.readerThemeGray;
    readerThemeOpts.get('night')!.textContent = extra.readerThemeNight;

    readerPrefsTitle.textContent = l.readingGroup;
    readerPrefsHint.textContent = l.readerPrefsHint;
    progressBarText.textContent = l.showProgressBar;
    progressBarLabel.title = l.showProgressBar;
    pageTurnText.textContent = l.pageTurnStyle;
    pageTurnField.title = l.pageTurnStyle;
    pageTurnSelect.setAttribute('aria-label', l.pageTurnStyle);
    const optionLabels = pageTurnStyleLabels(l);
    for (const [style, option] of pageTurnOptions) {
      option.textContent = optionLabels[style];
    }

    editorTitle.textContent = extra.editorGroup;
    editorHint.textContent = extra.editorHint;
    paperCardText.textContent = extra.paperCard;
    autosaveText.textContent = extra.autosave;
    defaultOutlineText.textContent = extra.defaultOutline;

    aiTitle.textContent = l.aiGroup;
    aiHint.textContent = l.aiHint;
    aiEndpointText.textContent = l.aiEndpointKind;
    aiEndpointField.title = l.aiEndpointKind;
    aiEndpointSelect.setAttribute('aria-label', l.aiEndpointKind);
    const aiEndpointLabels: Record<AiEndpointKindId, string> = {
      'openai-responses': l.aiEndpointOpenaiResponses,
      'openai-chat': l.aiEndpointOpenaiChat,
      'claude-messages': l.aiEndpointClaudeMessages,
    };
    for (const [kind, option] of aiEndpointOptions) {
      option.textContent = aiEndpointLabels[kind];
    }
    aiBaseLabelText.textContent = l.aiBaseUrl;
    aiModelLabelText.textContent = l.aiModel;
    aiKeyLabelText.textContent = l.aiKey;
    aiAllowHttpText.textContent = l.aiAllowHttp;
    aiAllowHttpLabel.title = l.aiAllowHttp;
    aiTargetLangText.textContent = l.aiTargetLang;
    aiTargetLangField.title = l.aiTargetLang;
    aiTargetLangSelect.setAttribute('aria-label', l.aiTargetLang);
    for (const [value, option] of aiTargetLangOptions) {
      option.textContent = aiTargetLangLabel(value, l);
    }
    aiSave.textContent = l.aiSave;
    aiTest.textContent = aiTestBusy ? l.aiTesting : l.aiTest;
    aiKeyClear.textContent = l.aiKeyClear;
    aiKeyReveal.textContent =
      aiKeyReveal.getAttribute('aria-pressed') === 'true' ? l.aiKeyHide : l.aiKeyShow;
    syncAiState();
    void refreshAiConfig();
    storageTitle.textContent = l.storageGroup;
    clearCacheRow.label.textContent = l.clearCache;
    cacheLimitRow.label.textContent = l.changeCacheLimit;
    cacheLimitButton.title = l.changeCacheLimit;
    cacheLimitButton.setAttribute('aria-label', l.changeCacheLimit);
    if (syncTitle !== null) syncTitle.textContent = l.syncGroup;
    syncHint.textContent = manageLabelsAreEnglish(l)
      ? 'Connect your WebDAV server to sync app data and selected documents across devices.'
      : '连接 WebDAV 服务器，在多台设备间同步应用数据和加入同步空间的文稿。';
    if (syncSummary !== null) setGroupSummary(syncSummary, l.webdavSync);
    if (syncButton !== null && syncLabel !== null) {
      syncLabel.textContent = l.webdavSync;
      syncButton.title = l.webdavSync;
      syncButton.setAttribute('aria-label', l.webdavSync);
    }
    importRow.label.textContent = l.importLocal;
    importButton.title = l.importLocal;
    importButton.setAttribute('aria-label', l.importLocal);
    if (editorButton !== null && editorLabel !== null) {
      editorLabel.textContent = l.markdownEditor;
      editorButton.title = l.markdownEditor;
      editorButton.setAttribute('aria-label', l.markdownEditor);
    }
    updatesTitle.textContent = extra.updatesGroup;
    updatesHint.textContent = extra.updatesHint;
    versionLabel.textContent = extra.currentVersion;
    autoCheckText.textContent = extra.autoCheckUpdates;
    autoCheckHint.textContent = extra.autoCheckUpdatesHint;
    checkUpdatesBtn.textContent = updateCheckBusy ? extra.checkingUpdates : extra.checkUpdatesNow;
    aboutSubheading.textContent = extra.aboutSection;
    homepageRow.label.textContent = extra.homepage;
    homepageBtn.title = PROJECT_HOMEPAGE_URL;
    homepageBtn.setAttribute('aria-label', extra.homepage);
    copyHomepageBtn.textContent = extra.copyLink;
    licenseNote.textContent = extra.license;
    cheatsheetRow.label.textContent = extra.cheatsheet;
    cheatsheetBtn.setAttribute('aria-label', extra.cheatsheet);
    helpGuideRow.label.textContent = extra.helpGuide;
    helpGuideBtn.setAttribute('aria-label', extra.helpGuide);
    onboardingRow.label.textContent = extra.onboarding;
    onboardingBtn.setAttribute('aria-label', extra.onboarding);
    aboutRow.label.textContent = extra.aboutDialog;
    aboutBtn.setAttribute('aria-label', extra.aboutDialog);

    concealUi?.retranslate();
    const navTexts = manageNavTexts(l);
    searchInput.placeholder = navTexts.searchPlaceholder;
    searchInput.setAttribute('aria-label', navTexts.searchPlaceholder);
    results.setAttribute('aria-label', navTexts.searchPlaceholder);
    searchClear.title = navTexts.clearSearch;
    searchClear.setAttribute('aria-label', navTexts.clearSearch);
    anchorsNav.setAttribute('aria-label', navTexts.anchorsLabel);
    for (const entry of mountedGroups) {
      const pill = anchorButtons.get(entry.id);
      if (pill !== undefined) {
        const text = entry.getLabel();
        pill.textContent = text;
        pill.title = text;
      }
    }
    manageEmptyText.textContent = navTexts.emptyTitle;
    manageEmptyClear.textContent = navTexts.clearFilter;
    cacheLimitTitle.textContent = l.changeCacheLimit;
    cacheLimitLabelText.textContent = l.cacheLimit;
    cacheLimitSave.textContent = l.apply;
    cacheLimitCancel.textContent = l.cancel;
    renderThemeSwatches();
    syncReaderPrefsFromStorage();
    syncExtraControlValues();
    syncSectionVisibility();
    if (searchInput.value.trim() !== '') {
      applyManageFilter();
    }
  }

  const view: LibraryManageView = {
    element,
    showHome(): void {
      closeSections();
      setSubpage('home');
      if (searchInput.value) clearManageFilter();
      syncExtraControlValues();
      syncSectionVisibility();
    },
    selectSection(id: SettingsSectionId): void {
      selectSection(id, true);
    },
    focusSearch(): boolean {
      if (subpage !== 'home') return false;
      closeSections();
      searchInput.focus();
      searchInput.select();
      return true;
    },
    getActiveSection(): SettingsSectionId {
      return activeSectionId;
    },
    handleEscape(): boolean {
      if (subpage === 'home') {
        if (closeSections(true)) return true;
        if (!searchInput.value) return false;
        clearManageFilter();
        return true;
      }
      setSubpage('home');
      cacheLimitButton.focus();
      return true;
    },
    async refreshCache(): Promise<void> {
      try {
        const cache = await options.library.cacheStats();
        cacheUsage.textContent = labels()
          .cacheUsage.replace('{used}', bytesLabel(cache.bytesCached))
          .replace('{limit}', bytesLabel(cache.limitBytes));
        const ratio =
          cache.limitBytes > 0
            ? Math.min(1, Math.max(0, cache.bytesCached / cache.limitBytes))
            : 0;
        cacheSummary.style.setProperty('--lightink-cache-ratio', ratio.toFixed(4));
        cachePercent.textContent = cache.limitBytes > 0 ? Math.round(ratio * 100) + '%' : '';
        if (doc.activeElement !== cacheLimitInput) {
          cacheLimitInput.value = String(cache.limitBytes / 1024 ** 3);
        }
      } catch {
        // 浏览器预览无 cacheStats：隐藏空用量盒，避免盖住「存储与缓存」。
        cacheUsage.textContent = '';
        cacheSummary.style.removeProperty('--lightink-cache-ratio');
      }
      cacheSummary.hidden = cacheUsage.textContent.trim() === '';
      // 折叠态标题下的同一行摘要（为空时保持 hidden）。
      setGroupSummary(storageSummary, cacheUsage.textContent ?? '');
    },
    retranslate,
    destroy(): void {
      doc.removeEventListener('lightink:library-theme', onLibraryThemeChange);
      prefsTarget.removeEventListener('lightink:syncable-storage-change', onSyncableStorageChange);
      closeSections();
      keyboardResize?.disconnect();
      concealUi?.destroy();
      cacheLimitOverlay.remove();
      element.remove();
    },
  };

  retranslate();
  return view;
}
