/**
 * 应用入口（T6 正式极简外壳）。
 *
 * 组装顺序：主题服务（默认护眼浅色/深色切换/自定义主题注入槽）→
 * 极简外壳（src/ui/app-shell：命令行 + 标签栏 + 编辑区）→ TabManager
 * （接线保持 T3 语义不变：宿主元素、崩溃快照、恢复流程）→ 快捷键注册。
 */

// 冷启动预置：在其余模块求值前把持久化主题写到 <html>（避免深色主题闪白）。
import './preflight.js';
import { invoke } from '@tauri-apps/api/core';
import { open as openDialog, save } from '@tauri-apps/plugin-dialog';

import { createEditorAssistant, type EditorAssistant } from './editor/assistant-editor.js';
import { classifyLink } from './editor/link-classify.js';
import { imageMarkdownSnippet } from './editor/image-snippet.js';
import { closeFrontMatterDetails } from './editor/front-matter-details.js';
import {
  setEditorLabels,
  setFormatToolbarLinkEditor,
  setSlashImageHandler,
} from './editor/labels.js';
// 纸墨工作室 §3.10：纸卡模式偏好是纯函数（无编辑器引擎依赖，可静态引入）。
import {
  applyPaperCardClass,
  resolvePaperCardEnabled,
  savePaperCardEnabled,
} from './editor/paper-card.js';
import { setAppDisplayName } from './ui/window-title.js';
import type { SourceView } from './editor/source-view.js';
// 查找/替换与源码视图属编辑器引擎，主壳按需加载（见下方 lazy loaders）。
import type {
  FindReplaceLabels,
  FindReplacePanel,
} from './editor/plugins/find-replace.js';
import {
  buildEditorContextMenuItems,
  buildTabContextMenuItems,
  allowEditorContextMenu,
  createContextMenu,
} from './ui/context-menu.js';
import { showLinkDialog, showOpenLinkConfirm } from './ui/link-dialog.js';
import { showArchivePasswordDialog } from './ui/archive-password-dialog.js';
import {
  formatLinkMarkdown,
  getInsertElement,
  insertElementMarkdown,
  type InsertElementId,
} from './editor/insert-commands.js';
import { fileNameStem, importImageAsset } from './asset/asset-service.js';
import { isReaderPath, planDroppedFiles } from './file/file-drop.js';
import { showOpenDialog } from './file/file-dialog.js';
import { defaultRoundtripDeps } from './file/roundtrip.js';
import { installExternalOpenBridge } from './file/android-view-open.js';
import {
  browserFileSize,
  isBrowserFilePath,
  isTauriRuntime,
  pickBrowserFile,
  readBrowserFileBytes,
  readBrowserFileChunk,
  registerBrowserFile,
} from './file/browser-file-store.js';
import { openDocumentPath } from './file/document-router.js';
import { displayNameOfPath, extOfPath } from './file/path-ext.js';
import type {
  ExportServiceDeps,
  ExportTabSnapshot,
} from './export/export-service.js';
import {
  clearSnapshot as clearCrashSnapshot,
  listUntitledDrafts as listCrashDrafts,
  readFile,
  writeFile,
  writeSnapshot as writeCrashSnapshot,
  type UntitledDraft,
} from './file/file-service.js';
import {
  createOutlineView,
  OUTLINE_WIDTH_DEFAULT,
  readStoredOutlineWidth,
  type OutlineView,
} from './outline/outline-view.js';
import { bindOutlinePanel, type OutlinePanel } from './outline/outline-panel.js';
import {
  headingSourceOffset,
  outlineLocationFromReader,
  resolveActiveHeadingAnchorByLine,
  resolveActiveHeadingAnchorByTops,
} from './outline/outline-model.js';
import {
  createEditorEmptyState,
  type EditorEmptyStateHandle,
} from './ui/editor-empty-state.js';
import type { MarkdownAnnotationHost } from './reader/markdown-annotations.js';
import {
  filterAnnotations,
  mergeAnnotations,
  parseAnnotations,
  serializeAnnotations,
  type Locator,
} from './reader/annotations.js';
import {
  encodeBookDeepLink,
  isPortableBookId,
  navigateBookDeepLink,
} from './reader/book-deep-link.js';
import { getTodayReadingMs } from './reader/reading-stats.js';
import {
  createCompanionNotesController,
  isCompanionPaneTarget,
  sanitizeCompanionBookTitle,
  type CompanionNotesController,
} from './reader/companion-notes.js';
import { type RemoteOpenResult } from './reader/sources/remote-source.js';
import type { ReaderTarget, RemoteReaderTarget } from './reader/sources/types.js';
import { readerLoadErrorDetail } from './reader/error-message.js';
import { markdownAnnotationKey } from './reader/document-hash.js';
import {
  pinFixedOverlay,
  unpinFixedOverlay,
} from './reader/reader-chrome-panels.js';
import {
  syncAssistantHostTheme,
  type AssistantSurfaceDeps,
} from './assistant/assistant-panel.js';
import { invokeAiTranslateConfig } from './assistant/assistant-error.js';
import {
  applyReaderTheme,
  COMIC_NATIVE_WINDOW_CHROME,
  hostShowsComicReader,
  syncComicWindowChromeClass,
  loadReaderTheme,
  READER_THEME_IDS,
  readerNativeWindowChrome,
  resetReaderTheme,
  saveReaderTheme,
  type ReaderThemeId,
} from './reader/reader-theme.js';
import { applyReaderPrefs, loadReaderPrefs } from './reader/reader-prefs.js';
import {
  applyMarkdownDocumentLayout,
  applyReaderDocumentLayout,
  loadReaderLayout,
  saveReaderLayout,
  toggleReaderFlowLayout,
} from './reader/reader-layout.js';
import {
  adoptLibraryOverlayTheme,
  applyLibraryTheme,
  LIBRARY_THEME_IDS,
  libraryNativeWindowChrome,
  loadLibraryTheme,
  saveLibraryTheme,
  type LibraryThemeId,
} from './library/library-theme.js';
import { resetWindowTitlebarTheme } from './ui/window-titlebar.js';
import { loadReaderTypography, nextReaderFontScaleStep } from './reader/reader-typography.js';
import { TabManager, isMarkdownTab } from './tabs/tab-manager.js';
import {
  createAutosave,
  loadAutosaveEnabled,
  type AutosaveController,
} from './tabs/autosave.js';
import type { CloseChoice, MarkdownTabState, ReaderTabState, TabState } from './tabs/types.js';
import { BUILTIN_THEMES, createStyleTagSlot, ThemeService } from './theme/theme-service.js';
import type { CheatBinding } from './ui/help-cheatsheet.js';
import { abbreviatePath, createAppShell, pathDirName } from './ui/app-shell.js';
import {
  canOpenPaletteAssistant,
  canTogglePaletteLayout,
  canTogglePaletteSourceMode,
  canTogglePaletteTheme,
  createCommandPalette,
  nextToggledReaderTheme,
  nextToggledShelfTheme,
  resolveSyncPanelThemeHost,
  type CommandPaletteHandle,
  type CommandPaletteItem,
  type CommandPaletteLabels,
  type CommandPaletteMode,
  type PaletteCommandAvailabilityContext,
} from './ui/command-palette.js';
import {
  applyMarkdownOpenSurface,
  applyWorkspaceVisibility,
  createWorkspaceMode,
  sealReadingHostsForSurface,
  workspaceVisibility,
  type WorkspaceMode,
  type WorkspaceSnapshot,
} from './ui/workspace-mode.js';
import {
  createReaderChrome,
  shouldAttachReaderConcealBar,
  type ReaderChrome,
  type ReaderConcealBarLabels,
} from './reader/reader-chrome.js';
import { syncSystemBarsVisible } from './reader/system-bars.js';
import {
  handleExternalOpen,
  planColdStartSurface,
  revealExistingWindow,
  type ExternalOpenOrigin,
  type ExternalOpenTab,
} from './ui/external-open.js';
import { showAlertDialog, showConfirmDialog } from './ui/confirm-dialog.js';
import { beginOpenProgress } from './ui/open-progress.js';
import { showExitConfirmation } from './ui/exit-confirmation.js';
import {
  createStatusBar,
  cursorPositionFromOffset,
  loadStatusBarVisible,
  type StatusBar,
  type StatusBarSnapshot,
} from './ui/status-bar.js';
import { createI18n, loadLocale } from './i18n/i18n.js';
import { installDisplayScale } from './ui/display-scale.js';
import { installFontScale, loadFontScale, type FontScaleHandle } from './ui/font-scale.js';
import { installWheelZoom } from './ui/wheel-zoom.js';
import {
  advancePagedScroller,
  advanceScrolledScroller,
  applyPagedSpreadVars,
  applyReadingLayout,
  clearPagedSpreadVars,
  createPagedWheelGate,
  createResizeSettle,
  isReadingNavKey,
  loadReadingLayout,
  pagedSpreadMetrics,
  readerPageHostOwnsWindowWheel,
  readingNavDirection,
  saveReadingLayout,
  type ReadingLayout,
} from './ui/reading-layout.js';
import { formatShortcutLabel, isMacPlatform } from './ui/platform.js';
import {
  applyMobileDocumentFlags,
  browserPreviewMobileFacts,
  isAndroidApp,
  isTouchPrimary,
} from './ui/mobile-platform.js';
import { bindSafeAreaBridge } from './ui/safe-area.js';
import {
  decideLayeredEscapeLeftover,
  leaveMarkdownReaderToShelf,
  registerAndroidBackNavigation,
  shouldPromptMarkdownSaveFailure,
} from './ui/back-navigation.js';
import { loadChromePinPrefs } from './ui/chrome-prefs.js';
import {
  ShortcutRegistry,
  hasActiveModalOverlay,
  isImeComposing,
  isModalTarget,
  pagingShouldIgnoreTarget,
  wheelHitsPinnedReaderOverlay,
  wheelPagingShouldIgnoreEvent,
} from './ui/shortcuts.js';
import {
  getAppWindow,
  setNativeCaptionColors,
  setNativeTheme,
  setNativeTitleBar,
  shouldStripNativeTitleBarOnFullscreen,
  toggleFullscreen,
} from './ui/window-chrome.js';
import { formatDocumentTitle } from './ui/window-title.js';
import { readerTabToReveal } from './tabs/reader-tab-reveal.js';
import { installWindowCloseProtection, type CloseToTrayDecision } from './ui/window-lifecycle.js';
import { libraryClient, type ManagedItemLocation } from './library/library-client.js';
import {
  bindLibraryProgress,
  loadLibraryProgressAlias,
  migrateLibraryProgressAliases,
  saveLibraryProgressAlias,
} from './library/library-progress.js';
import type {
  SettingsSectionId,
  SettingsUpdateCheckResult,
} from './library/library-manage.js';
import {
  createLibraryView,
  type LibraryOpenProgress,
  type LibraryOpenRequest,
  type LibraryView,
} from './library/library-view.js';
import {
  createShelfAssistant,
  type ShelfAssistant,
} from './library/assistant-shelf.js';
import {
  acquisitionFileName,
  createBrowserOpdsClient,
  fetchProxiedRemoteFile,
} from './library/browser-opds-client.js';
import { opdsClient as nativeOpdsClient } from './library/opds-client.js';
import {
  cacheLibraryRemoteItem,
  openLibraryRemote,
  remoteNeedsRangeWarning,
} from './library/library-remote.js';
import { webDavSourceClient } from './library/webdav-source-client.js';
import { OPEN_ONBOARDING_EVENT } from './library/onboarding-guide.js';
import {
  bindActiveDownloadCancel,
  bookDownloadClient,
  createBookDownloadController,
  formatDownloadProgress,
} from './library/book-download.js';
import { bookSourceClient } from './library/book-source-client.js';
import { createSyncableStorage } from './storage/syncable-storage.js';
import { documentClient } from './sync/document-client.js';
import { syncRecordClient } from './sync/sync-client.js';
import { currentSyncRecords, ApplicationStateSync } from './sync/app-state-sync.js';
import { webDavClient } from './sync/webdav-client.js';
import { showSyncPanel, SYNC_ERROR_TITLES } from './sync/sync-panel.js';
import { friendlyError } from './ui/friendly-error.js';
import { showToast, type ToastAction, type ToastKind } from './ui/toast.js';
import { installTooltips } from './ui/tooltip.js';
import {
  OPEN_HELP_GUIDE_EVENT,
  buildHelpGuideLabels,
  openHelpGuide,
  type HelpGuideHandle,
} from './ui/help-guide.js';
import {
  OPEN_ABOUT_EVENT,
  PROJECT_REPOSITORY_URL,
  buildAboutDialogLabels,
  openAboutDialog,
  resolveAppVersion,
  type AboutDialogHandle,
} from './ui/about-dialog.js';
import {
  loadGeneralPrefs,
  saveGeneralPrefs,
  shouldCloseToTray,
  shouldKeepTray,
  type GeneralPrefs,
} from './ui/general-prefs.js';
import {
  createUpdateService,
  type UpdateAvailableInfo,
} from './ui/update-service.js';
import {
  defaultUpdateDialogLabels,
  mountUpdateBanner,
  openUpdateDialog,
  type UpdateBannerHandle,
  type UpdateDialogHandle,
} from './ui/update-dialog.js';
import {
  createBoundVersionActions,
  showVersionsModal,
  type VersionMeta,
} from './ui/versions.js';
import './theme/tokens.css';
import './theme/prose.css';
import './ui/theme.css';
import './ui/toast.css';
import './ui/tooltip.css';
import './ui/help-guide.css';
import './ui/update-dialog.css';
import './ui/command-palette.css';
import './ui/window-titlebar.css';
import './ui/tabbar.css';
import './reader/companion-notes.css';
import './library/library.css';
import './conceal/conceal.css';
import './sync/sync-panel.css';
import { createConcealClient } from './conceal/conceal-client.js';
import {
  createConcealController,
  type ConcealController,
  type ConcealNoticeKind,
} from './conceal/conceal-controller.js';
import { loadConcealPrefs, saveConcealPrefs, type ConcealPrefs } from './conceal/conceal-prefs.js';
import type { ConcealSwitchRefusalKey } from './library/library-manage.js';
import { createConcealQuitController } from './conceal/conceal-quit.js';

const app = document.querySelector<HTMLDivElement>('#app');
if (app === null) {
  throw new Error('LightInk: #app root container not found in index.html');
}
applyMobileDocumentFlags(undefined, browserPreviewMobileFacts());
bindSafeAreaBridge();

let applicationStateSync: ApplicationStateSync | undefined;
const syncableStorage = createSyncableStorage(window.localStorage, {
  onChange: (key, value) => {
    window.dispatchEvent(
      new CustomEvent('lightink:syncable-storage-change', { detail: { key, value } }),
    );
    applicationStateSync?.notifyStorageChange(key, value);
  },
});

const browserOpdsClient = isTauriRuntime()
  ? null
  : createBrowserOpdsClient({ storage: syncableStorage });
const opdsClient = browserOpdsClient ?? nativeOpdsClient;

// 1080p / 2K / 4K layout tier → html[data-display]; theme.css scales tokens.
const displayScale = installDisplayScale(document.documentElement, window);
void getAppWindow().then((win) => {
  if (win === null || typeof win.onResized !== 'function') {
    return;
  }
  void win.onResized(() => {
    displayScale.refresh();
  });
});

applyReaderPrefs(document.documentElement, loadReaderPrefs(syncableStorage));

// Reading font zoom (body/code) over tier baselines; persists lightink.fontScale.
const fontScale = installFontScale(document.documentElement, syncableStorage);

// R5：Ctrl/Cmd + 滚轮字号缩放（与 Ctrl+=/- 同档位）。阅读工作区走阅读排版键。
const readingZoomHandle: FontScaleHandle = {
  get scale() {
    return fontScale.scale;
  },
  get label() {
    return fontScale.label;
  },
  zoomIn: () => changeReadingScale('in'),
  zoomOut: () => changeReadingScale('out'),
  reset: () => changeReadingScale('reset'),
  setScale: (value) => fontScale.setScale(value),
  dispose: () => fontScale.dispose(),
};
const wheelZoom = installWheelZoom(document, readingZoomHandle);

let readingLayout = loadReadingLayout(syncableStorage);
applyReadingLayout(document.documentElement, readingLayout);

function readingSurfaceWidth(): number {
  const scroller = document.getElementById('lightink-editor-area');
  if (scroller === null) {
    return 0;
  }
  const style = getComputedStyle(scroller);
  const padX =
    (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
  const sidebar = scroller.querySelector<HTMLElement>('.lightink-reader-sidebar');
  const sidebarWidth =
    sidebar !== null && !sidebar.hidden && getComputedStyle(sidebar).display !== 'none'
      ? sidebar.getBoundingClientRect().width
      : 0;
  return Math.max(1, scroller.clientWidth - padX - sidebarWidth);
}

/**
 * Markdown 侧翻页分栏：与流式 iframe 根共用同一宿主布局应用器
 * （applyPagedSpreadVars）与同一度量（pagedSpreadMetrics），CSS 变量同源，
 * 两宿主按整页步进（平行 readingColumnLayout 直写实现已删除）。
 */
function syncReadingColumns(): void {
  const scroller = document.getElementById('lightink-editor-area');
  if (scroller === null) {
    return;
  }
  if (readingLayout !== 'paginated') {
    clearPagedSpreadVars(scroller);
    scroller.style.removeProperty('--lightink-reader-page-step');
    return;
  }
  const fontSize = parseFloat(getComputedStyle(scroller).fontSize) || 16;
  const gapPx = Math.round(Math.min(64, Math.max(32, fontSize * 2.75)));
  const metrics = pagedSpreadMetrics(readingSurfaceWidth(), fontSize, { gapPx });
  applyPagedSpreadVars(scroller, metrics);
  scroller.style.setProperty('--lightink-reader-page-step', `${metrics.step}px`);
}

// R5：窗口尺寸/大纲三态/chrome pin 变化时分栏重算合并去抖（settle 180ms），
// 避免 resize 突发强制回流；字号缩放（lightink:font-scale）保持即时同步。
const settleReadingColumns = createResizeSettle(180);
function scheduleReadingColumnSync(): void {
  settleReadingColumns(syncReadingColumns);
}

function setReadingLayout(next: ReadingLayout): void {
  readingLayout = next;
  saveReadingLayout(syncableStorage, next);
  applyReadingLayout(document.documentElement, next);
  syncReadingColumns();
}

function toggleReadingLayoutMode(): void {
  setReadingLayout(readingLayout === 'paginated' ? 'scroll' : 'paginated');
  shell?.rebuildMenus();
}

// UI language (en / zh-CN) + macOS shortcut labels.
const i18n = createI18n(syncableStorage);
const isMac = isMacPlatform();

function showAppAlert(message: string, title = i18n.t('app.name')): Promise<void> {
  return showAlertDialog(document, {
    title,
    message,
    okLabel: i18n.t('dialog.ok'),
  });
}

/** R4：非阻塞 toast 入口（跟随界面语言；原始错误只进可展开技术详情）。 */
function appToast(kind: ToastKind, title: string, detail?: string, action?: ToastAction): void {
  showToast(kind, title, detail, { locale: i18n.locale, action });
}

type RecentMutationCommand = 'add_recent' | 'remove_recent' | 'clear_recents';
let recentPersistenceNotice: Promise<void> | null = null;

function reportRecentPersistenceError(error: unknown): void {
  // Browser preview has no add_recent / list_recents; do not block the reader.
  if (!isTauriRuntime()) return;
  // eslint-disable-next-line no-console
  console.error('[lightink/recents] persistence failed', error);
  if (recentPersistenceNotice !== null) return;
  const pending = showAppAlert(i18n.t('error.recentsPersistFailed'))
    .then(() => undefined)
    .catch((dialogError: unknown) => {
      // eslint-disable-next-line no-console
      console.error('[lightink/recents] error dialog failed', dialogError);
    })
    .finally(() => {
      recentPersistenceNotice = null;
    });
  recentPersistenceNotice = pending;
}

async function persistRecentMutation(
  command: RecentMutationCommand,
  payload?: Record<string, unknown>,
): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  try {
    await invoke<void>(command, payload);
    return true;
  } catch (error) {
    reportRecentPersistenceError(error);
    return false;
  }
}

/** Apply locale-dependent chrome labels (window title, format bar, code blocks). */
function applyLocaleChrome(): void {
  setAppDisplayName(i18n.t('app.name'));
  setEditorLabels({
    formatToolbarTitles: {
      toolbar: i18n.t('format.toolbar'),
      bold: i18n.t('format.bold'),
      italic: i18n.t('format.italic'),
      strikethrough: i18n.t('format.strikethrough'),
      code: i18n.t('format.code'),
      link: i18n.t('format.link'),
      highlight: i18n.t('format.highlight'),
      note: i18n.t('format.note'),
      copy: i18n.t('format.copy'),
    },
    keyboardFormatBarTitles: {
      bold: i18n.t('format.bold'),
      italic: i18n.t('format.italic'),
      strikethrough: i18n.t('format.strikethrough'),
      code: i18n.t('format.code'),
      link: i18n.t('format.link'),
      heading: i18n.t('insert.heading'),
      list: i18n.t('insert.list'),
      'task-list': i18n.t('insert.task-list'),
      blockquote: i18n.t('insert.blockquote'),
      'code-block': i18n.t('insert.code'),
      image: i18n.t('insert.image'),
      undo: i18n.t('edit.undo'),
      redo: i18n.t('edit.redo'),
    },
    codeChromeLabels: {
      language: i18n.t('code.language'),
      copy: i18n.t('code.copy'),
      copied: i18n.t('code.copied'),
      plain: i18n.t('code.plain'),
      filterPlaceholder: i18n.t('code.filterPlaceholder'),
      emptyFilter: i18n.t('code.emptyFilter'),
      mermaid: i18n.t('code.mermaid'),
      math: i18n.t('code.math'),
    },
    mathEditTitle: i18n.t('math.editTitle'),
    mermaidEditTitle: i18n.t('mermaid.editTitle'),
    mermaidViewerLabels: {
      diagram: i18n.t('mermaid.diagram'),
      zoomIn: i18n.t('mermaid.zoomIn'),
      zoomOut: i18n.t('mermaid.zoomOut'),
      actualSize: i18n.t('mermaid.actualSize'),
      fit: i18n.t('mermaid.fit'),
      expand: i18n.t('mermaid.expand'),
      close: i18n.t('mermaid.close'),
      edit: i18n.t('mermaid.editTitle'),
      hint: i18n.t('mermaid.hint'),
      modalHint: i18n.t('mermaid.modalHint'),
    },
    taskCheckboxLabels: {
      check: i18n.t('task.markComplete'),
      uncheck: i18n.t('task.markIncomplete'),
    },
    slashTranslate: (key) => i18n.t(key),
    editorPlaceholder: i18n.t('editor.placeholder'),
    tocLabels: {
      title: i18n.t('toc.title'),
      empty: i18n.t('toc.empty'),
    },
    tableToolbarLabels: {
      toolbarLabel: i18n.t('table.toolbar.label'),
      titles: {
        'insert-row-above': `${i18n.t('ctx.table.insertRowAbove')} (${formatShortcutLabel('Ctrl+Shift+Enter', isMac)})`,
        'insert-row-below': `${i18n.t('ctx.table.insertRowBelow')} (${formatShortcutLabel('Ctrl+Enter', isMac)})`,
        'insert-col-left': `${i18n.t('ctx.table.insertColLeft')} (${formatShortcutLabel('Ctrl+Alt+←', isMac)})`,
        'insert-col-right': `${i18n.t('ctx.table.insertColRight')} (${formatShortcutLabel('Ctrl+Alt+→', isMac)})`,
        'align-col-left': i18n.t('ctx.table.alignLeft'),
        'align-col-center': i18n.t('ctx.table.alignCenter'),
        'align-col-right': i18n.t('ctx.table.alignRight'),
        'delete-row': `${i18n.t('ctx.table.deleteRow')} (${formatShortcutLabel('Ctrl+Shift+Backspace', isMac)})`,
        'delete-column': `${i18n.t('ctx.table.deleteColumn')} (${formatShortcutLabel('Ctrl+Shift+Delete', isMac)})`,
        'delete-table': i18n.t('ctx.table.delete'),
      },
    },
  });
}
function syncRustAppLocale(locale: 'en' | 'zh-CN'): void {
  if (!isTauriRuntime()) {
    return;
  }
  void invoke<void>('set_app_locale', { locale }).catch(() => undefined);
}

applyLocaleChrome();
syncRustAppLocale(i18n.locale);

function refreshLocalizedSurfaces(revealMenu = false): void {
  applyLocaleChrome();
  syncRustAppLocale(i18n.locale);
  shell?.rebuildMenus();
  if (revealMenu) shell?.revealMenu();
  outline?.retranslate();
  findPanel?.retranslate(findPanelLabels());
  editorEmptyState?.retranslate();
  libraryView?.retranslate();
  companionNotes?.retranslate();
  // R1/R2：打开中的更新提示条、更新弹窗、指南/关于对话框随语言切换重渲染。
  updateBanner?.retranslate();
  updateDialog?.retranslate();
  helpGuideDialog?.retranslate();
  aboutDialog?.retranslate();
  syncOpenReaderConcealBars();
  statusBar?.refresh(getActiveStatusSnapshot);
  const tab = manager?.activeTab ?? null;
  document.title = formatDocumentTitle(
    tab === null ? null : { title: tab.title, dirty: tab.dirty },
  );
}

// 主题服务：首次启动默认 warm-light，恢复上次选择；自定义主题走 <style> 注入槽。
// R3：主题切换同步原生窗口明暗（Tauri setTheme → 原生标题栏颜色）。
const themeService = new ThemeService({
  root: document.documentElement,
  customStyleSlot: createStyleTagSlot(document),
  storage: syncableStorage,
  readFile,
  syncNativeTheme: (dark) => void setNativeTheme(dark),
  onThemeChange: () => {
    document.dispatchEvent(new CustomEvent('lightink:theme-change'));
  },
});

function reportCustomThemeError(error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error ?? '');
  void showAppAlert(i18n.t('error.customTheme', { detail }));
}

void themeService.restorePersistedCustomTheme().catch(reportCustomThemeError);

async function selectCustomTheme(): Promise<void> {
  try {
    const selected = await openDialog({
      multiple: false,
      filters: [{ name: 'CSS', extensions: ['css'] }],
    });
    if (typeof selected === 'string') {
      await themeService.reloadCustomThemeFile(selected);
    }
  } catch (error) {
    reportCustomThemeError(error);
  }
}

// 外壳按钮/快捷键回调仅在用户交互时触发，此时 manager 必然已赋值。
let manager: TabManager;
// Shell is assigned after createAppShell returns; menu labels/actions use optional access.
let shell: ReturnType<typeof createAppShell>;
let focusWriting = false;
let lastWritingTabId: string | null = null;
// T7：大纲视图在 TabManager 之后创建（见下），回调触发时必然已赋值。
let outline: OutlineView;
let outlinePanel: OutlinePanel | undefined;
// T5/R3：字数状态栏在 TabManager 之后创建（见下），菜单回调用 ?. 短路。
let statusBar: StatusBar;
let editorEmptyState: EditorEmptyStateHandle | null = null;
// Per-tab source surfaces must be available to status callbacks during manager startup.
const sourceViews = new Map<string, SourceView>();
const markdownAnnotations = new Map<string, MarkdownAnnotationHost>();

// ---------------------------------------------------------------------------
// 编辑器引擎按需加载（入口包瘦身）：主壳只在真正需要时引入 Milkdown/ProseMirror。
// 引擎（mountEditor）与查找/替换、源码视图、Markdown 标注宿主同属该引擎；首次
// 挂载编辑器时一并预热，之后下列模块级访问器即可同步取用（调用点保持原样）。
// ---------------------------------------------------------------------------
type FindReplaceModule = typeof import('./editor/plugins/find-replace.js');
type SourceViewModule = typeof import('./editor/source-view.js');
type MarkdownAnnotationsModule = typeof import('./reader/markdown-annotations.js');

let findReplaceModule: FindReplaceModule | null = null;
let sourceViewModule: SourceViewModule | null = null;
let markdownAnnotationsModule: MarkdownAnnotationsModule | null = null;

function requireFindReplace(): FindReplaceModule {
  if (findReplaceModule === null) {
    throw new Error('LightInk: 查找/替换模块尚未加载');
  }
  return findReplaceModule;
}

function requireSourceView(): SourceViewModule {
  if (sourceViewModule === null) {
    throw new Error('LightInk: 源码视图模块尚未加载');
  }
  return sourceViewModule;
}

function requireMarkdownAnnotations(): MarkdownAnnotationsModule {
  if (markdownAnnotationsModule === null) {
    throw new Error('LightInk: Markdown 标注模块尚未加载');
  }
  return markdownAnnotationsModule;
}

// 同名转发：调用点无需改动，仅在已加载后可见（编辑器挂载前必然已预热）。
const findReplaceViewForHost: FindReplaceModule['findReplaceViewForHost'] = (host) =>
  findReplaceModule?.findReplaceViewForHost(host) ?? null;
const collectSourceMatches: FindReplaceModule['collectSourceMatches'] = (
  text,
  query,
  matchCase,
) => requireFindReplace().collectSourceMatches(text, query, matchCase);
const nextMatchIndex: FindReplaceModule['nextMatchIndex'] = (total, active, dir) =>
  requireFindReplace().nextMatchIndex(total, active, dir);
const setFindQuery: FindReplaceModule['setFindQuery'] = (view, query, options) =>
  requireFindReplace().setFindQuery(view, query, options);
const readFindReplaceState: FindReplaceModule['readFindReplaceState'] = (view) =>
  requireFindReplace().readFindReplaceState(view);
const stepFindMatch: FindReplaceModule['stepFindMatch'] = (view, dir) =>
  requireFindReplace().stepFindMatch(view, dir);
const replaceCurrentMatch: FindReplaceModule['replaceCurrentMatch'] = (view, replacement) =>
  requireFindReplace().replaceCurrentMatch(view, replacement);
const replaceAllMatches: FindReplaceModule['replaceAllMatches'] = (view, replacement) =>
  requireFindReplace().replaceAllMatches(view, replacement);
const clearFindReplace: FindReplaceModule['clearFindReplace'] = (view) =>
  requireFindReplace().clearFindReplace(view);
const subscribeFindReplaceStatus: FindReplaceModule['subscribeFindReplaceStatus'] = (listener) =>
  requireFindReplace().subscribeFindReplaceStatus(listener);
const createFindReplacePanel: FindReplaceModule['createFindReplacePanel'] = (
  doc,
  labels,
  handlers,
) => requireFindReplace().createFindReplacePanel(doc, labels, handlers);

/**
 * 预热编辑器引擎的伴生模块（首次挂载编辑器时调用）。完成后接线查找状态订阅——
 * 订阅必须早于用户编辑，晚于面板首次打开（此处满足）。
 */
async function warmEditorCompanionModules(): Promise<void> {
  if (
    findReplaceModule === null ||
    sourceViewModule === null ||
    markdownAnnotationsModule === null
  ) {
    const [findReplace, sourceView, markdownAnnotations] = await Promise.all([
      findReplaceModule ?? import('./editor/plugins/find-replace.js'),
      sourceViewModule ?? import('./editor/source-view.js'),
      markdownAnnotationsModule ?? import('./reader/markdown-annotations.js'),
    ]);
    findReplaceModule = findReplace;
    sourceViewModule = sourceView;
    markdownAnnotationsModule = markdownAnnotations;
  }
  wireEditorContentObservers();
}
// R14：自动保存控制器在 TabManager 之后创建（见下），菜单回调用 ?. 短路。
let autosave: AutosaveController;
// 书架按需创建（见 ensureLibraryView）：关联/CLI 打开 Markdown 的进程可能自始至终
// 没有书架，所有引用点都必须容忍 undefined。
let libraryView: LibraryView | undefined;
// R3：首页 / 编辑器助手 surface（懒创建；会话按书库键 / 文档键持久化）。
let shelfAssistant: ShelfAssistant | undefined;
let editorAssistant: EditorAssistant | undefined;
// 冷启动表面要等 bootstrap 取出首个待打开文件后才落定；此前 shelf 表面不得
// 创建/加载书架，否则双击 .md 会先跑一遍封面墙再切编辑器。
let startupShelfDeferred = true;
// R6：Android 阅读侧裁剪——编辑器不可达，默认书架、enterEditor 空操作（桌面不变）。
const workspace = createWorkspaceMode({ editorEnabled: !isAndroidApp });

/** R5：Android / 触控打开 Markdown 走 reader 表面 + createReaderChrome，桌面仍进编辑器。 */
function isImmersiveMarkdownPlatform(): boolean {
  return isAndroidApp || isTouchPrimary;
}

let markdownReaderChrome: ReaderChrome | null = null;
let markdownReaderChromeHost: HTMLElement | null = null;
/** Immersive Markdown in-place edit (same Milkdown instance; not enterEditor). */
let markdownEditing = false;
let markdownEditSaving = false;
// Cold start is the reader cover wall, not the Markdown editor.
workspace.enterReaderHome();

// ── R2：通用偏好（启动表面 + 独立关闭到托盘，彻底解耦自摸鱼模块） ──────
let generalPrefs: GeneralPrefs = loadGeneralPrefs(window.localStorage, { mobile: isAndroidApp });

// ── R1：应用内更新服务、非阻塞提示条与详情弹窗 ────────────────────────────
let updateDialog: UpdateDialogHandle | null = null;
let updateBanner: UpdateBannerHandle | null = null;

async function guardBeforeUpdateRestart(): Promise<'proceed' | 'cancel'> {
  // 1. 先检查未保存的 Markdown 文稿（含伴读右栏已同步到 TabManager 的草稿）。
  commitAllSourceModes();
  const dirtyTabs = (manager?.tabList ?? []).filter(
    (tab): tab is MarkdownTabState => tab.kind === 'markdown' && tab.dirty,
  );
  if (dirtyTabs.length > 0) {
    const action = await showExitConfirmation(
      document,
      dirtyTabs.map((tab) => tab.title),
      {
        title: i18n.t('dialog.exit.title'),
        message: (documents) => i18n.t('dialog.exit.message', { documents }),
        saveAll: i18n.t('dialog.exit.saveAll'),
        discardAll: i18n.t('dialog.exit.discardAll'),
        cancel: i18n.t('dialog.cancel'),
      },
    );
    if (action === 'cancel') {
      return 'cancel';
    }
    if (action === 'save') {
      for (const tab of dirtyTabs) {
        const saved = await manager.saveTab(tab.id);
        if (!saved || tab.dirty) {
          return 'cancel';
        }
      }
    }
  }
  // 2. 再检查进行中的 WebDAV 同步或整本翻译，避免静默中断写入。
  const syncRunning = applicationStateSync?.isRunning() === true;
  const translationRunning = bookTranslationController?.hasRunning() === true;
  if (syncRunning || translationRunning) {
    const messageKey =
      syncRunning && translationRunning
        ? 'update.restartGuard.syncAndTranslation'
        : syncRunning
          ? 'update.restartGuard.sync'
          : 'update.restartGuard.translation';
    const choice = await showConfirmDialog(document, {
      title: i18n.t('update.restartGuard.title'),
      message: i18n.t(messageKey),
      buttons: [
        { id: 'wait', label: i18n.t('update.restartGuard.wait'), kind: 'primary' },
        { id: 'continue', label: i18n.t('update.restartGuard.continue'), kind: 'danger' },
      ],
      cancelId: 'wait',
    });
    if (choice !== 'continue') {
      return 'cancel';
    }
  }
  return 'proceed';
}

const updateService = createUpdateService({
  storage: window.localStorage,
  beforeRestart: guardBeforeUpdateRestart,
});

function openUpdateDetailsDialog(update?: UpdateAvailableInfo): void {
  updateDialog?.destroy();
  updateDialog = openUpdateDialog(document, {
    service: updateService,
    update,
    labels: () => defaultUpdateDialogLabels(i18n.locale),
    onClose: () => {
      updateDialog = null;
    },
  });
}

updateBanner = mountUpdateBanner(document, {
  service: updateService,
  labels: () => defaultUpdateDialogLabels(i18n.locale),
  onOpenDetails: (update) => openUpdateDetailsDialog(update),
});

// ── R2：统一设置中心来源表面记忆与原路返回 ────────────────────────────────
let settingsReturnState: { readonly surface: 'shelf' | 'reader' | 'editor' } | null = null;
let openingUnifiedSettings = false;

async function openUnifiedSettings(sectionId?: SettingsSectionId): Promise<void> {
  const currentSurface = workspace.snapshot().surface;
  if (!libraryView?.isSettingsOpen()) {
    settingsReturnState = { surface: currentSurface };
  }
  if (currentSurface === 'reader') {
    activeReaderTab()?.reader.flushReadingStats?.();
    const mdTab = activeMarkdownTab();
    if (mdTab !== null && shell?.editorArea !== undefined) {
      manager.recordScrollPosition(mdTab.id, shell.editorArea.scrollTop);
    }
  }
  if (companionNotes?.isOpen()) {
    await companionNotes.close();
  }
  openingUnifiedSettings = true;
  try {
    workspace.enterReaderHome();
  } finally {
    openingUnifiedSettings = false;
  }
  const view = ensureLibraryView();
  await view.openSettings(sectionId);
}

function returnFromUnifiedSettings(): void {
  const origin = settingsReturnState;
  settingsReturnState = null;
  if (origin?.surface === 'editor' && !isAndroidApp) {
    void libraryView?.closeSettings({ reloadShelf: false });
    workspace.enterEditor();
    return;
  }
  const hasActiveReaderSession =
    activeReaderTab() !== null ||
    (isImmersiveMarkdownPlatform() && activeMarkdownTab() !== null);
  if (origin?.surface === 'reader' && hasActiveReaderSession) {
    void libraryView?.closeSettings({ reloadShelf: false });
    workspace.openBook();
    workspace.enterReader();
    const mdTab = activeReaderTab() === null ? activeMarkdownTab() : null;
    if (mdTab !== null && shell?.editorArea !== undefined) {
      shell.editorArea.scrollTop = manager.getScrollPosition(mdTab.id);
    }
    return;
  }
  void libraryView?.closeSettings();
}

// ── R9：桌面分屏伴读控制器（在 shell 创建后挂载） ─────────────────────────
let companionNotes: CompanionNotesController | null = null;
// 跟踪各 reader 标签当前打开书籍的可移植 ID 与标题（供 R9 伴读与 R10 深链使用）。
const readerBookMetaByTabId = new Map<
  string,
  { readonly bookId: string | null; readonly bookTitle: string; readonly progressId?: string | null }
>();
// 缓存按 contentHash 统计的标注/书签数（供 R4/R8 作品详情抽屉展示）。
const bookAnnotationCounts = new Map<string, { readonly annotations: number; readonly bookmarks: number }>();
const bookAnnotationHydrating = new Set<string>();
const bookAnnotationHydrateFailed = new Set<string>();
const ANNOTATION_CONTENT_HASH_RE = /^[0-9a-f]{16}$/;

function recordAnnotationCounts(contentHash: string, json: string): void {
  if (contentHash === '') return;
  const live = filterAnnotations(parseAnnotations(json));
  let annotations = 0;
  let bookmarks = 0;
  for (const entry of live) {
    if (entry.kind === 'bookmark') {
      bookmarks += 1;
    } else {
      annotations += 1;
    }
  }
  bookAnnotationCounts.set(contentHash, { annotations, bookmarks });
}

// ── 摸鱼（书架与阅读器隐蔽阅读，R1–R10/R13/R14）前端接线 ────────────────
// 位置说明：conceal 控制器在 workspace 创建后、任何表面应用/书架创建之前
// 初始化——applyWorkspaceState 与 ensureLibraryView 经下面的可空句柄安全引用。
// R12：Android（isTauriRuntime 为真但 conceal_* 命令只 cfg(desktop) 注册）
// 整体不启用：client 惰性 no-op，控制器不初始化，设置段不注入。
const concealMac = isMac;
const concealPrefsInitial: ConcealPrefs = loadConcealPrefs(window.localStorage, concealMac);
const concealClient = createConcealClient({ isAndroid: () => isAndroidApp });
let concealController: ConcealController | null = null;
let concealTrayAvailable = false;

/** R2：统一托盘生命周期同步（通用关闭到托盘与摸鱼总开关完全解耦）。 */
async function syncTrayLifecycle(): Promise<void> {
  if (!concealClient.isEnabled()) {
    return;
  }
  const keepTray = shouldKeepTray(generalPrefs, concealPrefsCurrent().enabled);
  if (keepTray) {
    try {
      await concealClient.ensureTray();
      concealTrayAvailable = true;
    } catch (error) {
      // eslint-disable-next-line no-console
      console.warn('[lightink/tray] ensure tray failed', error);
    }
    return;
  }
  try {
    await concealClient.removeTray();
    concealTrayAvailable = false;
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn('[lightink/tray] remove tray failed', error);
  }
}

/** 活动 reader 标签的 chrome（R7 接管通道 + zones 测量；多标签取当前活动者）。 */
function getActiveReaderChrome() {
  return activeReaderTab()?.reader.getChrome?.() ?? null;
}

function concealElementZone(el: Element | null): { y: number; height: number } | null {
  if (el === null) {
    return null;
  }
  try {
    const rect = el.getBoundingClientRect();
    if (!(rect.height > 0)) {
      return null;
    }
    return { y: Math.max(0, rect.top), height: rect.height };
  } catch {
    return null;
  }
}

/** 顶带 = 窗口标题栏 ∪ 表面顶栏（书架 header / 阅读器 chrome bar）。 */
function measureConcealTopZone(): { y: number; height: number } | null {
  const surface = workspace.snapshot().surface;
  let top = Number.POSITIVE_INFINITY;
  let bottom = 0;
  let found = false;
  const take = (el: Element | null): void => {
    const zone = concealElementZone(el);
    if (zone === null) {
      return;
    }
    found = true;
    top = Math.min(top, zone.y);
    bottom = Math.max(bottom, zone.y + zone.height);
  };
  take(document.getElementById('lightink-window-titlebar'));
  if (surface === 'shelf') {
    take(document.querySelector<HTMLElement>('.lightink-library:not([hidden]) > .lightink-library-header'));
  } else if (surface === 'reader') {
    const chrome = getActiveReaderChrome();
    take(chrome === null ? null : chrome.bar);
  }
  if (!found) {
    return null;
  }
  return { y: Math.max(0, top), height: Math.max(0, bottom - top) };
}

/** 底带：阅读器 footer（书架无底栏 → null，R7 底栏开关在书架 no-op）。 */
function measureConcealBottomZone(): { y: number; height: number } | null {
  if (workspace.snapshot().surface !== 'reader') {
    return null;
  }
  const chrome = getActiveReaderChrome();
  return concealElementZone(chrome === null ? null : chrome.footer);
}

/**
 * R13 交互控件带：书架设置入口按钮与打开中的摸鱼设置页（含穿透/透明开关
 * 自身）、阅读器打开中的 chrome 面板。它们是顶/底带之外的「可见按钮」，
 * 不测量则穿透态点击落到后面的窗口，用户没有鼠标路径关掉双开关（陷阱态）。
 * 元素不可见（display:none / visibility:hidden / [hidden]）时不计入——
 * 隐藏后的控件不再是可见控件，点击按穿透处理（R13）。
 */
function measureConcealUiZone(): { x: number; y: number; width: number; height: number } | null {
  const surface = workspace.snapshot().surface;
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = 0;
  let bottom = 0;
  let found = false;
  const take = (el: Element | null): void => {
    if (el === null) {
      return;
    }
    try {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') {
        return;
      }
      const rect = el.getBoundingClientRect();
      if (!(rect.width > 0) || !(rect.height > 0)) {
        return;
      }
      found = true;
      left = Math.min(left, rect.left);
      top = Math.min(top, rect.top);
      right = Math.max(right, rect.right);
      bottom = Math.max(bottom, rect.bottom);
    } catch {
      // 非 Element / 假 DOM：跳过该项。
    }
  };
  if (surface === 'shelf') {
    // R13 枚举穿透的是「封面、标题、正文和透明页面背景」；左侧分组导航
    // 是一列按钮（控件列），按「可见按钮仍由 LightInk 接收」保持可点可滚。
    // 隐藏态（R7 主体隐藏）由 take 的可见性过滤跳过。
    take(document.querySelector('.lightink-library:not([hidden]) .lightink-library-nav'));
    take(
      document.querySelector(
        '.lightink-library:not([hidden]) .lightink-library-manage-entry',
      ),
    );
    take(
      document.querySelector(
        '.lightink-library:not([hidden]) .lightink-library-manage-panel',
      ),
    );
  } else if (surface === 'reader') {
    for (const panel of document.querySelectorAll('.lightink-reader-chrome-panel:not([hidden])')) {
      take(panel);
    }
  }
  // body 级 portal overlay（不限表面，随时开合）：AI 助手面板、模态对话框
  // （确认/告警/链接编辑共用 overlay）、右键菜单。它们不在顶/底带内、也不
  // 属于任何 surface 容器，漏测则穿透态点击落到后面的窗口——「可见按钮仍
  // 由 LightInk 接收」（R13）对它们同样成立。
  take(document.querySelector('.lightink-reader-assistant-panel'));
  take(document.querySelector('.lightink-modal-overlay'));
  take(document.querySelector('.lightink-context-menu'));
  if (!found) {
    return null;
  }
  return { x: left, y: Math.max(0, top), width: right - left, height: bottom - top };
}

const CONCEAL_NOTICE_KEYS: Record<ConcealNoticeKind, Parameters<typeof i18n.t>[0]> = {
  alwaysOnTopFailed: 'conceal.alwaysOnTopFailed',
  miniWindowFailed: 'conceal.miniWindowFailed',
  transparentFailed: 'conceal.transparentFailed',
  clickThroughFailed: 'conceal.clickThroughFailed',
  baselineFailed: 'conceal.baselineFailed',
};

const CONCEAL_NOTICE_SWITCH: Partial<Record<ConcealNoticeKind, ConcealSwitchRefusalKey>> = {
  alwaysOnTopFailed: 'alwaysOnTop',
  miniWindowFailed: 'miniWindow',
  transparentFailed: 'transparentMode',
  clickThroughFailed: 'clickThrough',
};

/** 会话内的开关拒绝（不入库）。设置页或调节条晚创建时，订阅会重放尚未清除的原因。 */
const concealSwitchRefusals = new Map<ConcealSwitchRefusalKey, string>();
const concealRefusalListeners = new Set<(key: ConcealSwitchRefusalKey, reason: string) => void>();

/** 空原因表示该键的会话拒绝已清除，书架和调节条都收起旧文案。 */
function publishConcealRefusal(key: ConcealSwitchRefusalKey, reason: string): void {
  if (reason === '') {
    concealSwitchRefusals.delete(key);
  } else {
    concealSwitchRefusals.set(key, reason);
  }
  for (const listener of [...concealRefusalListeners]) {
    listener(key, reason);
  }
}

/**
 * 书架摸鱼段只在拒绝回调里重绘。重放当前原因（没有则为空）让它读到
 * 阅读器刚写入的同一份偏好，同时不抹掉另一项仍在的拒绝。
 */
function notifyConcealPrefsRefresh(): void {
  const key: ConcealSwitchRefusalKey = 'alwaysOnTop';
  publishConcealRefusal(key, concealSwitchRefusals.get(key) ?? '');
}

/** R4 终退出口（老板键 2 / 托盘菜单 / File→退出 共用；依赖注入可测）。 */
const concealQuit = createConcealQuitController({
  commitSourceModes: () => commitAllSourceModes(),
  hasDirtyTabs: () => manager?.tabList.some((tab) => tab.kind === 'markdown' && tab.dirty) === true,
  flushStrict: () => manager.flushDirtySnapshotsStrict(),
  shutdown,
  exitApp: () => concealClient.exitApp().then(() => undefined),
  alert: (message) => showAppAlert(message),
  exitAbortedMessage: (reason?: string) =>
    i18n.t('conceal.exitAborted', { reason: reason ?? i18n.t('conceal.flushFailed') }),
  exitFailedMessage: (reason?: string) => i18n.t('conceal.exitFailed', { reason: reason ?? '' }),
});

/** 书架和阅读顶栏共用的场景结果句与自定义效果碎片。 */
function concealStatusLabels() {
  return {
    sceneNormalResult: i18n.t('conceal.sceneNormalResult'),
    sceneHideOnLeaveResult: i18n.t('conceal.sceneHideOnLeaveResult'),
    sceneFloatingResult: i18n.t('conceal.sceneFloatingResult'),
    effectWindowTransparent: i18n.t('conceal.effectWindowTransparent'),
    effectWindowOpaque: i18n.t('conceal.effectWindowOpaque'),
    effectOpacity: i18n.t('conceal.effectOpacity'),
    effectHideNone: i18n.t('conceal.effectHideNone'),
    effectHidePrefix: i18n.t('conceal.effectHidePrefix'),
    regionSeparator: i18n.t('conceal.regionSeparator'),
    regionTop: i18n.t('conceal.regionTop'),
    regionBody: i18n.t('conceal.regionBody'),
    regionBottom: i18n.t('conceal.regionBottom'),
    effectPinned: i18n.t('conceal.effectPinned'),
    effectNotPinned: i18n.t('conceal.effectNotPinned'),
    effectMini: i18n.t('conceal.effectMini'),
    effectNotMini: i18n.t('conceal.effectNotMini'),
    effectClickThrough: i18n.t('conceal.effectClickThrough'),
    effectNoClickThrough: i18n.t('conceal.effectNoClickThrough'),
    effectSeparator: i18n.t('conceal.effectSeparator'),
  };
}

/**
 * 摸鱼设置段注入（library-manage 消费；Android 不注入即整段不渲染）。
 * 浏览器预览下 initConceal 提前 return，concealController 恒为 null——落到
 * 本地可写副本：与控制器同一条「合并→校验→持久化」链路（saveConcealPrefs），
 * 偏好照常编辑落地，窗口效果在真实桌面会话生效；否则会话内所有开关都是
 * 点了没反应的死控件。
 */
let concealPreviewPrefs: ConcealPrefs | null = null;

function concealPrefsCurrent(): ConcealPrefs {
  return concealController?.getEffectivePrefs() ?? concealPreviewPrefs ?? concealPrefsInitial;
}

function concealApplyPrefsLocal(update: Partial<ConcealPrefs>): void {
  const previous = concealPrefsCurrent();
  concealPreviewPrefs = saveConcealPrefs(
    window.localStorage,
    { ...previous, ...update },
    previous,
  );
}

const concealManageDeps = {
  labels: () => ({
    ...concealStatusLabels(),
    group: i18n.t('conceal.group'),
    groupHint: i18n.t('conceal.groupHint'),
    enabled: i18n.t('conceal.enabled'),
    enabledHint: i18n.t('conceal.enabledHint'),
    bossKeyHint: i18n.t('conceal.bossKeyHint'),
    macBossKeyHint: i18n.t('conceal.macBossKeyHint'),
    bossKey1: i18n.t('conceal.bossKey1'),
    bossKey2: i18n.t('conceal.bossKey2'),
    bossKeyActive: i18n.t('conceal.bossKeyActive', { combo: '{combo}' }),
    bossKeyEmpty: i18n.t('conceal.bossKeyEmpty'),
    bossKeyInvalid: i18n.t('conceal.bossKeyInvalid'),
    bossKeySame: i18n.t('conceal.bossKeySame'),
    bossKeyUnregistered: i18n.t('conceal.bossKeyUnregistered'),
    recordCombo: i18n.t('conceal.recordCombo'),
    sceneNormal: i18n.t('conceal.sceneNormal'),
    sceneHideOnLeave: i18n.t('conceal.sceneHideOnLeave'),
    sceneFloating: i18n.t('conceal.sceneFloating'),
    sceneCustom: i18n.t('conceal.sceneCustom'),
    groupDodge: i18n.t('conceal.groupDodge'),
    groupDisguise: i18n.t('conceal.groupDisguise'),
    groupFloat: i18n.t('conceal.groupFloat'),
    groupExit: i18n.t('conceal.groupExit'),
    exitHint: i18n.t('conceal.exitHint'),
    needsTransparent: i18n.t('conceal.needsTransparent'),
    gradientHidden: i18n.t('conceal.gradientHidden'),
    opacityScale: i18n.t('conceal.opacityScale'),
    background: i18n.t('conceal.background'),
    backgroundTheme: i18n.t('conceal.backgroundTheme'),
    backgroundPresets: {
      lavender: i18n.t('conceal.backgroundLavender'),
      mint: i18n.t('conceal.backgroundMint'),
      peach: i18n.t('conceal.backgroundPeach'),
      sky: i18n.t('conceal.backgroundSky'),
      butter: i18n.t('conceal.backgroundButter'),
    },
    backgroundCustom: i18n.t('conceal.backgroundCustom'),
    customFrom: i18n.t('conceal.customFrom'),
    customTo: i18n.t('conceal.customTo'),
    transparentMode: i18n.t('conceal.transparentMode'),
    contentOpacity: i18n.t('conceal.contentOpacity'),
    hideTop: i18n.t('conceal.hideTop'),
    hideBody: i18n.t('conceal.hideBody'),
    hideBottom: i18n.t('conceal.hideBottom'),
    alwaysOnTop: i18n.t('conceal.alwaysOnTop'),
    miniWindow: i18n.t('conceal.miniWindow'),
    clickThrough: i18n.t('conceal.clickThrough'),
    clickThroughHint: i18n.t('conceal.clickThroughHint'),
    runInBackground: i18n.t('conceal.runInBackground'),
    runInBackgroundHint: i18n.t('conceal.runInBackgroundHint'),
  }),
  isMac: concealMac,
  getPrefs: concealPrefsCurrent,
  update: (update: Partial<ConcealPrefs>) => {
    if (concealController !== null) {
      concealController.applyPrefs(update);
    } else {
      concealApplyPrefsLocal(update);
    }
    if (Object.prototype.hasOwnProperty.call(update, 'enabled')) {
      void applyConcealEnabled(concealPrefsCurrent().enabled);
    }
    notifyConcealPrefsRefresh();
  },
  updateBossKeys: (primary: string, secondary: string) =>
    concealController?.updateBossKeys(primary, secondary) ??
    Promise.resolve({
      primary: null,
      secondary: null,
      primaryError: null,
      secondaryError: null,
    }),
  subscribeSwitchRefusal: (
    listener: (key: ConcealSwitchRefusalKey, reason: string) => void,
  ) => {
    concealRefusalListeners.add(listener);
    for (const [key, reason] of concealSwitchRefusals) {
      listener(key, reason);
    }
    return () => {
      concealRefusalListeners.delete(listener);
    };
  },
  clearSwitchRefusal: (key: ConcealSwitchRefusalKey) => {
    publishConcealRefusal(key, '');
  },
};

function readerConcealBarLabels(): ReaderConcealBarLabels {
  return {
    ...concealStatusLabels(),
    toggle: i18n.t('conceal.readerBar'),
    toggleLabel: i18n.t('conceal.readerBarLabel'),
    sceneNormal: i18n.t('conceal.sceneNormal'),
    sceneHideOnLeave: i18n.t('conceal.sceneHideOnLeave'),
    sceneFloating: i18n.t('conceal.sceneFloating'),
    sceneCustom: i18n.t('conceal.sceneCustom'),
    contentOpacity: i18n.t('conceal.contentOpacity'),
    opacityScale: i18n.t('conceal.opacityScale'),
    transparentMode: i18n.t('conceal.transparentMode'),
    hideTop: i18n.t('conceal.hideTop'),
    hideBody: i18n.t('conceal.hideBody'),
    hideBottom: i18n.t('conceal.hideBottom'),
    alwaysOnTop: i18n.t('conceal.alwaysOnTop'),
    miniWindow: i18n.t('conceal.miniWindow'),
    clickThrough: i18n.t('conceal.clickThrough'),
    needsTransparent: i18n.t('conceal.readerNeedsTransparent'),
    clickThroughHint: i18n.t('conceal.clickThroughHint'),
    bossKeyActive: i18n.t('conceal.bossKeyActive'),
  };
}

function syncOpenReaderConcealBars(): void {
  for (const tab of manager?.tabList ?? []) {
    if (tab.kind === 'reader') {
      tab.reader.getChrome?.()?.syncConcealBar();
    }
  }
}

/**
 * R15 摸鱼总开关（设置段唯一写入口）：关闭时撤销全部窗口效果、注销老板键、
 * 摘除托盘，并卸掉阅读器顶栏调节条；开启时按仍保存的偏好重放（效果由
 * 控制器负责，老板键用已存组合重注册，托盘由后端 conceal_remove_tray 的
 * 幂等摘除保持不在场——重新建托盘需要重启或保留命令，本轮采用「关闭即
 * 永久摘除至下次启动」口径）。
 */
async function applyConcealEnabled(enabled: boolean): Promise<void> {
  concealClient.setConcealActive(enabled);
  concealController?.setEnabled(enabled);
  for (const tab of manager?.tabList ?? []) {
    if (tab.kind !== 'reader') {
      continue;
    }
    const chrome = tab.reader.getChrome?.() ?? null;
    if (chrome === null) {
      continue;
    }
    if (enabled) {
      attachReaderConcealBar(chrome);
    } else {
      chrome.detachConcealBar();
    }
  }
  if (concealController === null) {
    return; // 浏览器预览：无后端可摘。
  }
  if (enabled) {
    const prefs = concealPrefsCurrent();
    const registered = await concealClient.registerBossKeys({
      primary: prefs.bossPrimary,
      secondary: prefs.bossSecondary,
    });
    if (registered.primaryError !== null || registered.secondaryError !== null) {
      // eslint-disable-next-line no-console
      console.warn('[lightink/conceal] boss keys not re-registered', registered);
    }
    await syncTrayLifecycle();
    return;
  }
  // 关闭路径：注销老板键；托盘生命周期走统一 syncTrayLifecycle（若通用
  // 「关闭到托盘」开启，关闭摸鱼总开关绝不摘除托盘）。
  try {
    await concealClient.unregisterBossKeys();
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn('[lightink/conceal] unregister boss keys failed', error);
  }
  await syncTrayLifecycle();
}

/** 只补阅读器顶栏。书架摸鱼设置仍走 concealManageDeps，文案不在这里改写。 */
function attachReaderConcealBar(chrome: ReaderChrome): void {
  chrome.attachConcealBar({
    labels: readerConcealBarLabels,
    getPrefs: concealPrefsCurrent,
    applyPrefs: (next) => {
      if (concealController !== null) {
        concealController.applyPrefs(next);
      } else {
        concealApplyPrefsLocal(next);
      }
      notifyConcealPrefsRefresh();
    },
    previewOpacity: (value) => {
      concealController?.previewContentOpacity(value);
    },
    commitOpacity: (value) => {
      if (concealController !== null) {
        concealController.commitContentOpacity(value);
      } else if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100) {
        concealApplyPrefsLocal({ contentOpacity: value });
      }
      notifyConcealPrefsRefresh();
    },
    subscribeRefusals: (listener) => concealManageDeps.subscribeSwitchRefusal(listener),
    clearRefusal: (key) => {
      concealManageDeps.clearSwitchRefusal(key);
    },
    onLayout: () => {
      concealController?.notifyZonesStale();
    },
  });
}

/**
 * 启动顺序契约：先注册全部 conceal 事件 listener，再 conceal_get_status 取
 * 初始态（后端 setup 期首发的 conceal-tray-status 必早于 listener，以查询为
 * 准），随后读 prefs 注册老板键，最后按当前表面应用效果。
 */
async function initConceal(): Promise<void> {
  if (!concealClient.isEnabled()) {
    return; // R12：Android / 浏览器预览整体不启用（无命令、无提示）。
  }
  concealController = createConcealController({
    client: concealClient,
    prefs: concealPrefsInitial,
    persist: (next, previous) =>
      // 普通 localStorage（非 syncableStorage）：老板键平台相关，防跨设备串扰。
      saveConcealPrefs(window.localStorage, next, previous),
    doc: document,
    getActiveReaderChrome,
    measureTopZone: measureConcealTopZone,
    measureBottomZone: measureConcealBottomZone,
    measureUiZone: measureConcealUiZone,
    getViewportHeight: () => window.innerHeight,
    fallbackTopHeight: 48,
    fallbackBottomHeight: 40,
    t: (key) => i18n.t(key),
    onNotice: (kind: ConcealNoticeKind, reason?: string) => {
      const text = i18n.t(CONCEAL_NOTICE_KEYS[kind], { reason: reason ?? '' });
      void showAppAlert(text);
      const key = CONCEAL_NOTICE_SWITCH[kind];
      if (key !== undefined) {
        publishConcealRefusal(key, text);
      }
    },
  });
  try {
    await concealClient.onQuitRequested(({ source }) => {
      void concealQuit.requestQuit(source);
    });
    await concealClient.onTrayStatusChanged(({ available }) => {
      concealTrayAvailable = available;
    });
    await concealClient.onPointerZone(({ zone }) => {
      concealController?.handlePointerZone(zone);
    });
    await concealClient.onZonesStale(() => {
      concealController?.notifyZonesStale();
    });
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('[lightink/conceal] event listener setup failed', error);
  }
  const status = await concealClient.getStatus();
  concealTrayAvailable = status.trayAvailable;
  // R2/R15：托盘由 shouldKeepTray(generalPrefs, conceal.enabled) 统一管控；
  // 摸鱼总开关关闭时仅注销老板键，不强行摘除通用托盘。
  concealClient.setConcealActive(concealPrefsInitial.enabled);
  if (!concealPrefsInitial.enabled) {
    try {
      await concealClient.unregisterBossKeys();
    } catch (error) {
      // eslint-disable-next-line no-console
      console.warn('[lightink/conceal] startup disable cleanup failed', error);
    }
    await syncTrayLifecycle();
    concealController.init();
    return;
  }
  await syncTrayLifecycle();
  const registered = await concealClient.registerBossKeys({
    primary: concealPrefsInitial.bossPrimary,
    secondary: concealPrefsInitial.bossSecondary,
  });
  if (registered.primaryError !== null || registered.secondaryError !== null) {
    // 启动注册失败不上弹窗（R2 失败原因在设置段展示），仅记录。
    // eslint-disable-next-line no-console
    console.warn('[lightink/conceal] boss keys not registered', registered);
  }
  concealController.setSurface(workspace.snapshot().surface);
  // R7 DOM 指针输入（穿透开启时正文收不到 pointermove，由后端事件驱动）。
  document.addEventListener('pointermove', (event) => {
    concealController?.handlePointerMove(event.clientY);
  });
  document.documentElement.addEventListener('pointerleave', () => {
    concealController?.handlePointerMove(null);
  });
  // zones 过期四重保险之二/三：窗口 resize（先例 window-titlebar.ts）与 DPI。
  void getAppWindow().then((win) => {
    if (win === null) {
      return;
    }
    if (typeof win.onResized === 'function') {
      void win.onResized(() => concealController?.notifyZonesStale());
    }
    if (typeof win.onScaleChanged === 'function') {
      void win.onScaleChanged(() => concealController?.notifyZonesStale());
    }
  });
}
void initConceal();

let applyingWorkspaceSurfaces = false;
// R6：外部变更秒级轮询句柄（退出时清理）。
let externalChangeTimer: number | null = null;
/** 跟踪上次记录的活动标签 kind；markdown↔reader 切换时重建菜单结构。 */
let lastActiveMenuKind: 'markdown' | 'reader' | null = null;
let findPanel: FindReplacePanel | null = null;
let findOwner: MarkdownTabState | null = null;
let sourceFindActive = -1;

/**
 * 活动 markdown 标签：reader 标签活动时返回 null，编辑器动作据此系统性空转。
 * 构造期 manager 尚未赋值时经 ?. 短路返回 null（菜单 enabled 回调安全）。
 */
function activeMarkdownTab(): MarkdownTabState | null {
  const tab = manager?.activeTab ?? null;
  return tab !== null && isMarkdownTab(tab) ? tab : null;
}

/**
 * 活动 reader 标签：阅读态菜单动作据此取 reader 实例；markdown 标签活动或构造期
 * 返回 null（菜单 enabled 回调安全空转）。
 */
function activeReaderTab(): ReaderTabState | null {
  const tab = manager?.activeTab ?? null;
  if (tab === null) {
    return null;
  }
  return tab.kind === 'reader' ? tab : null;
}

function throwIfReaderReadCancelled(signal?: AbortSignal): void {
  if (signal?.aborted === true) {
    throw new Error('Reader load cancelled');
  }
}

/** read_file_bytes 错误映射：原生/前端超限统一本地化为 reader.fileTooLarge。 */
function throwReaderReadError(
  error: unknown,
  tooLargeError: typeof import('./reader/file-bytes.js').ReaderFileTooLargeError,
): never {
  const detail = String(error);
  const nativeLimit = detail.match(/FILE_TOO_LARGE:(\d+):(\d+)/);
  if (nativeLimit !== null) {
    throw new Error(
      i18n.t('reader.fileTooLarge', { actual: nativeLimit[1]!, limit: nativeLimit[2]! }),
    );
  }
  if (error instanceof tooLargeError) {
    throw new Error(
      i18n.t('reader.fileTooLarge', {
        actual: String(error.actualBytes),
        limit: String(error.limitBytes),
      }),
    );
  }
  throw error;
}

/** 读取阅读文件原始字节（read_file_bytes raw IPC → Uint8Array），供 reader-view.load。 */
async function readReaderBytes(
  filePath: string,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  throwIfReaderReadCancelled(signal);
  const { readerBytesFromIpc, ReaderFileTooLargeError } = await import(
    './reader/file-bytes.js'
  );
  try {
    throwIfReaderReadCancelled(signal);
    const raw = isBrowserFilePath(filePath)
      ? await readBrowserFileBytes(filePath)
      : await invoke<ArrayBuffer>('read_file_bytes', { path: filePath });
    throwIfReaderReadCancelled(signal);
    const bytes = readerBytesFromIpc(filePath, raw);
    throwIfReaderReadCancelled(signal);
    return bytes;
  } catch (error) {
    throwReaderReadError(error, ReaderFileTooLargeError);
  }
}

/**
 * 分块读取阅读文件字节（T8 txt 分块解析）：read_file_bytes 带 offset/length，
 * raw IPC 返回 [offset, offset+length) 窗口字节，EOF 处返回短块；上限与错误
 * 语义与整读一致。
 */
async function readReaderChunk(
  filePath: string,
  offset: number,
  length: number,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  throwIfReaderReadCancelled(signal);
  const { readerChunkFromIpc, ReaderFileTooLargeError } = await import(
    './reader/file-bytes.js'
  );
  try {
    throwIfReaderReadCancelled(signal);
    const raw = isBrowserFilePath(filePath)
      ? await readBrowserFileChunk(filePath, offset, length)
      : await invoke<ArrayBuffer>('read_file_bytes', {
          path: filePath,
          offset,
          length,
        });
    throwIfReaderReadCancelled(signal);
    return readerChunkFromIpc(raw, length);
  } catch (error) {
    throwReaderReadError(error, ReaderFileTooLargeError);
  }
}

/** Read bounded file metadata without hashing or transferring the EPUB body. */
async function readReaderFileSize(filePath: string, signal?: AbortSignal): Promise<number> {
  throwIfReaderReadCancelled(signal);
  const size = isBrowserFilePath(filePath)
    ? browserFileSize(filePath)
    : await invoke<number>('reader_file_size', { path: filePath });
  throwIfReaderReadCancelled(signal);
  return size;
}

const localizedReaderError = (error: unknown): string =>
  readerLoadErrorDetail(error, (key, vars) => i18n.t(key, vars));

function reportReaderLoadError(error: unknown): void {
  void showAppAlert(i18n.t('reader.loadFailed', { detail: localizedReaderError(error) }));
}

/**
 * 按扩展名把路径路由到 markdown 编辑标签或只读 reader 标签，并加载/解析内容。
 * reader 标签：openReader 后调用 reader.load；解析失败（DRM/损坏）弹 i18n 错误提示，
 * 失败标签会立即清理。菜单打开 / 最近打开 / 拖入 / CLI 与文件关联入口共用此分发。
 */
async function openPathByKind(
  path: string,
  options: { readonly title?: string; readonly signal?: AbortSignal } = {},
): Promise<TabState | null> {
  const controller = new AbortController();
  const abortFromParent = (): void => controller.abort();
  if (options.signal?.aborted === true) {
    controller.abort();
  } else {
    options.signal?.addEventListener('abort', abortFromParent, { once: true });
  }
  const progress = isReaderPath(path)
    ? beginOpenProgress({
        title:
          options.title !== undefined && options.title.trim() !== ''
            ? options.title
            : displayNameOfPath(path),
        label: i18n.t('reader.opening'),
        cancelLabel: i18n.t('dialog.cancel'),
        onCancel: () => controller.abort(),
      })
    : null;
  try {
    const tab = await openDocumentPath(path, {
      manager,
      signal: controller.signal,
      bookTitle: options.title,
      onReaderOpenError: (failedPath, error) => {
        // eslint-disable-next-line no-console
        console.error(`[lightink] 打开阅读文件失败: ${failedPath}`, error);
        reportReaderLoadError(error);
      },
      onReaderLoadError: (error) => {
        reportReaderLoadError(error);
      },
    });
    if (controller.signal.aborted) {
      return null;
    }
    // File→Open / recents / drop share this helper. A reader tab opened while
    // the shelf is showing must flip hasOpenBook so the book is not left under
    // the library. Markdown on Android/touch lands on the reader surface
    // (R5); desktop still enters the editor.
    if (tab?.kind === 'reader') {
      workspace.openBook();
      tab.reader.restoreReadingProgress?.();
    } else if (tab !== null && isMarkdownTab(tab)) {
      applyMarkdownOpenSurface(workspace, isImmersiveMarkdownPlatform());
    } else if (tab === null && !isReaderPath(path)) {
      void showAppAlert(i18n.t('error.openFileMissing', { path: displayNameOfPath(path) }));
    }
    return tab;
  } catch (error) {
    if (!isReaderPath(path)) {
      // eslint-disable-next-line no-console
      console.error(`[lightink] 打开 Markdown 失败: ${path}`, error);
      void showAppAlert(i18n.t('error.openFileMissing', { path: displayNameOfPath(path) }));
      return null;
    }
    throw error;
  } finally {
    options.signal?.removeEventListener('abort', abortFromParent);
    progress?.close();
  }
}

/**
 * File-association / second-instance open: restore the window, land on the
 * matching surface, and show a short success notify (runtime) or the existing
 * missing/load dialog (failure). Cold-start skips the success toast.
 */
async function openExternalAssociationPath(
  path: string,
  origin: ExternalOpenOrigin,
): Promise<void> {
  await handleExternalOpen(path, origin, {
    openPath: async (filePath): Promise<ExternalOpenTab | null> => {
      const tab = await openPathByKind(filePath);
      if (tab === null) {
        return null;
      }
      if (tab.kind === 'reader') {
        return { kind: 'reader', title: tab.title, filePath: tab.filePath };
      }
      if (isMarkdownTab(tab)) {
        return { kind: 'markdown', title: tab.title, filePath: tab.filePath };
      }
      return null;
    },
    workspace,
    notify: (message, kind) => {
      // R4：外部关联打开的结果是瞬时通知，走 toast 而非打断式模态。
      appToast(kind ?? 'info', message);
    },
    reportOpenFailure: (filePath) => {
      // Reader load/open already used reportReaderLoadError inside openPathByKind.
      if (isReaderPath(filePath)) {
        return;
      }
      void showAppAlert(i18n.t('error.openFileMissing', { path: filePath }));
    },
    restoreWindow: () => revealExistingWindow(),
    locale: i18n.locale,
  });
  // handleExternalOpen maps markdown → enterEditor; immersive phones stay on reader.
  if (isImmersiveMarkdownPlatform() && activeMarkdownTab() !== null) {
    applyMarkdownOpenSurface(workspace, true);
  }
}

let outlineVisibilityBeforeLibrary: import('./outline/outline-view.js').OutlineVisibility | null = null;

function setLibraryVisibility(visible: boolean): void {
  if (outline === undefined) return;
  if (visible) {
    outlinePanel?.close();
    if (outline.visibility !== 'hidden') {
      outlineVisibilityBeforeLibrary = outline.visibility;
      outline.setVisibility('hidden');
    }
    return;
  }
  if (outlineVisibilityBeforeLibrary !== null) {
    outline.setVisibility(outlineVisibilityBeforeLibrary);
    outlineVisibilityBeforeLibrary = null;
  }
}

function revealEditorMarkdownTab(): void {
  if (manager === undefined) return;
  const active = manager.activeTab;
  if (active !== null && isMarkdownTab(active)) return;
  const markdown = manager.tabList.find((tab) => tab.kind === 'markdown' && tab.id === lastWritingTabId)
    ?? manager.tabList.find((tab) => tab.kind === 'markdown');
  if (markdown !== undefined) {
    manager.switchTab(markdown.id);
  }
}

function revealReaderBookTab(): void {
  if (manager === undefined) return;
  const reader = readerTabToReveal(manager.tabList, manager.activeTabId);
  if (reader !== undefined && manager.activeTabId !== reader.id) {
    manager.switchTab(reader.id);
  }
}

let appliedWorkspaceSurface: WorkspaceSnapshot['surface'] = workspace.surface;

function markdownOpenAsReader(): boolean {
  return (
    isImmersiveMarkdownPlatform() &&
    workspace.surface === 'reader' &&
    workspace.hasOpenBook &&
    activeMarkdownTab() !== null
  );
}

function applyMarkdownEditable(editable: boolean): void {
  activeMarkdownTab()?.editor.setEditable(editable);
}

function enterMarkdownEdit(): void {
  if (!markdownOpenAsReader()) {
    return;
  }
  markdownEditing = true;
  applyMarkdownEditable(true);
  activeMarkdownTab()?.editor.focus();
  markdownReaderChrome?.syncMarkdownEdit();
}

function activeMarkdownSaveStatus(): string | null {
  const tab = manager.activeTab;
  if (tab === null || tab.kind !== 'markdown') {
    return null;
  }
  return manager.getSaveStatus(tab.id);
}

async function finishMarkdownEdit(): Promise<boolean> {
  if (!markdownEditing) {
    return true;
  }
  if (markdownEditSaving) {
    return false;
  }
  markdownEditSaving = true;
  try {
    commitActiveSourceMode();
    let ok = false;
    try {
      ok = await manager.saveActiveTab();
    } catch {
      ok = false;
    }
    if (ok) {
      markdownEditing = false;
      applyMarkdownEditable(false);
      markdownReaderChrome?.syncMarkdownEdit();
      return true;
    }
    if (shouldPromptMarkdownSaveFailure(ok, activeMarkdownSaveStatus())) {
      await showAppAlert(i18n.t('status.save.error'));
    }
    return false;
  } finally {
    markdownEditSaving = false;
  }
}

function disposeMarkdownReaderChrome(): void {
  if (markdownEditing) {
    markdownEditing = false;
    applyMarkdownEditable(false);
  }
  markdownReaderChromeHost = null;
  markdownReaderChrome?.destroy();
  markdownReaderChrome = null;
  // 沉浸阅读 chrome 拆除后系统栏恢复显示（Android；非 Android 为 no-op）。
  syncSystemBarsVisible(true);
}

function syncMarkdownReaderChrome(): void {
  const tab = activeMarkdownTab();
  if (!markdownOpenAsReader() || tab === null) {
    disposeMarkdownReaderChrome();
    // Touch laptops can enter the full editor from the shelf. Their Markdown
    // tabs mount read-only for immersive reading, including recovered drafts.
    if (tab && isImmersiveMarkdownPlatform()) {
      const editable = workspace.surface === 'editor';
      if (tab.editor.isEditable() !== editable) tab.editor.setEditable(editable);
    }
    return;
  }
  const host = tab.hostElement;
  if (markdownReaderChrome !== null && markdownReaderChromeHost === host) {
    applyMarkdownEditable(markdownEditing);
    markdownReaderChrome.syncMarkdownEdit();
    return;
  }
  disposeMarkdownReaderChrome();
  try {
    markdownReaderChrome = createReaderChrome(host, {
      touchMode: true,
      locale: i18n.locale,
      returnToShelf: () => {
        void leaveMarkdownReaderToShelf({
          markdownEditing,
          finishMarkdownEdit,
          returnToShelf: () => {
            workspace.returnToShelf();
          },
        });
      },
      toggleSidebar: () => {
        annotationHostFor(tab).toggleSidebar();
      },
      isSidebarVisible: () => annotationHostFor(tab).isSidebarVisible(),
      isOverlayOpen: () => annotationHostFor(tab).isSidebarVisible(),
      dismissOverlay: () => {
        const notes = annotationHostFor(tab);
        if (notes.isSidebarVisible()) {
          notes.toggleSidebar();
          return true;
        }
        return false;
      },
      onMarkdownEdit: () => enterMarkdownEdit(),
      onMarkdownFinish: () => {
        void finishMarkdownEdit();
      },
      markdownEditing: () => markdownEditing,
      // 与书库阅读器同一契约：chrome 藏起时藏系统栏进入沉浸，唤出时恢复。
      onRevealChange: (shown) => {
        syncSystemBarsVisible(shown);
      },
    });
    // Markdown 没有章节进度条。suppressProgressDock 现在表示漫画会话并会藏起顶栏，
    // 这里只收起底栏，顶栏的返回/编辑保持常显。
    markdownReaderChrome.setConcealZones('auto', 'hidden');
    markdownReaderChromeHost = host;
    applyMarkdownEditable(false);
  } catch {
    // Failure: no persistent overlay; system back / returnToShelf still works.
    markdownReaderChrome = null;
    markdownReaderChromeHost = null;
  }
}

/**
 * `#lightink-editor-area` is the one scroll pane shared by Markdown and reader
 * tabs. Reader setup paints its paper theme inline on that pane; inline
 * custom properties beat every `data-theme` token, so the pane would keep the
 * last book's paper (sepia by default) after returning to Markdown and ignore
 * View → 主题. Re-apply for the active reader tab, otherwise reset the pane so
 * it follows the editor theme again.
 */
function syncEditorPanePaperTheme(): void {
  const pane = shell?.editorArea;
  if (pane === undefined) {
    return;
  }
  if (activeReaderTab() !== null) {
    applyReaderTheme(pane, loadReaderTheme(syncableStorage));
    return;
  }
  resetReaderTheme(pane);
}

function applyWorkspaceState(state: WorkspaceSnapshot = workspace.snapshot()): void {
  applyingWorkspaceSurfaces = true;
  try {
    const markdownOpen = activeMarkdownTab() !== null;
    // Slot before applyWorkspace so leftover EPUB layout listeners see
    // markdown and do not restamp html[data-reading-layout=paginated].
    if (shell?.editorArea !== undefined) {
      if (state.surface === 'shelf') {
        shell.editorArea.dataset.surface = 'shelf';
      } else if (markdownOpen) {
        shell.editorArea.dataset.surface = 'markdown';
      } else if (state.surface === 'reader' || activeReaderTab() !== null) {
        shell.editorArea.dataset.surface = 'reader';
      } else {
        shell.editorArea.dataset.surface = 'markdown';
      }
    }
    syncEditorPanePaperTheme();
    shell?.applyWorkspace(state);
    statusBar?.setFocusWriting(focusWriting && state.surface === 'editor');
    const vis = workspaceVisibility(state.surface, { markdownOpen });
    setLibraryVisibility(vis.outlineHidden);
    if (state.surface === 'shelf' && !startupShelfDeferred) {
      ensureLibraryView();
    }
    if (libraryView !== undefined) {
      applyWorkspaceVisibility({ shelf: libraryView.element }, state.surface, {
        markdownOpen,
      });
    }
    if (state.surface === 'shelf') {
      if (!openingUnifiedSettings) {
        void libraryView?.show();
      }
      if (shell?.editorArea !== undefined) {
        shell.editorArea.scrollTop = 0;
      }
    } else {
      libraryView?.hide({ notifyVisibility: false });
      if (markdownOpen) {
        applyMarkdownDocumentLayout(document.documentElement, readingLayout);
        syncReadingColumns();
      }
    }
    // R3：离开 surface 即收起对应助手面板（面板 portal 到 body，不随宿主隐藏）。
    if (state.surface !== 'shelf') {
      shelfAssistant?.close();
    }
    if (state.surface !== 'editor') {
      editorAssistant?.close();
    }
    // Unseal before restore: hidden hosts have no layout, so scroll/column
    // restore would measure display:none and land on the wrong page.
    const readingHosts: HTMLElement[] = [];
    if (manager !== undefined) {
      for (const tab of manager.tabList) {
        readingHosts.push(tab.hostElement);
      }
    }
    sealReadingHostsForSurface(readingHosts, state.surface, {
      activeElement: document.activeElement,
      blur: () => {
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
      },
    });
    if (state.surface === 'editor') {
      // Only steal focus when entering the editor surface. openBook() from
      // File→Open of a PDF in the editor must not bounce back to Markdown.
      if (appliedWorkspaceSurface !== 'editor') {
        revealEditorMarkdownTab();
        const tab = activeMarkdownTab();
        if (tab) {
          if (isImmersiveMarkdownPlatform()) syncMarkdownReaderChrome();
          shell.editorArea.scrollTop = manager.getScrollPosition(tab.id);
          focusActiveEditor();
        }
      }
    } else if (state.surface === 'reader' && activeMarkdownTab() === null) {
      // Leftover EPUB must not steal an immersive markdown session.
      revealReaderBookTab();
      const reader = activeReaderTab()?.reader;
      // display:none on the shelf drops PDF/WebView canvases. Redraw before
      // restoring scroll so the same book is not a black screen on reopen.
      reader?.refreshViewport?.();
      reader?.restoreReadingProgress?.();
    }
    appliedWorkspaceSurface = state.surface;
    syncReaderStatusBarVisibility();
    statusBar?.refresh(getActiveStatusSnapshot);
    syncNativeWindowChrome(state);
    syncMarkdownReaderChrome();
  } catch {
    // Stay on the current workspace; do not dispose tab-manager state.
  } finally {
    applyingWorkspaceSurfaces = false;
  }
}

function onLibraryMenu(): void {
  workspace.enterReaderHome();
}

function onSetWorkspaceMode(mode: WorkspaceMode): void {
  if (mode === 'reader') {
    workspace.enterReaderHome();
    return;
  }
  workspace.enterEditor();
}

function onLibraryVisibilityChange(visible: boolean): void {
  if (applyingWorkspaceSurfaces) {
    setLibraryVisibility(visible);
    return;
  }
  // Shelf hide is not an editor entry. Keep the cover wall if we are on it.
  if (!visible && workspace.surface === 'shelf') {
    if (libraryView !== undefined) {
      applyWorkspaceVisibility({ shelf: libraryView.element }, 'shelf');
    }
    setLibraryVisibility(true);
    return;
  }
  setLibraryVisibility(visible);
}

workspace.subscribe((state) => {
  if (state.surface === 'shelf') findPanel?.close();
  if (state.surface !== 'reader' && companionNotes?.isOpen()) {
    void companionNotes.close();
  }
  applyWorkspaceState(state);
  shell?.rebuildMenus();
  // R1：效果只在 shelf/reader 生效；表面应用完成后再同步（DOM 就绪可测 zones）。
  concealController?.setSurface(state.surface);
  if (state.surface === 'reader') {
    syncOpenReaderConcealBars();
  }
  // R11：非编辑态暂停外部文件变更轮询；切回编辑器时立即补检一次。
  syncExternalChangePolling(state.surface === 'editor');
});

function syncNativeWindowChrome(state: WorkspaceSnapshot = workspace.snapshot()): void {
  const titlebar = shell?.titlebar;
  if (state.surface === 'reader') {
    const comicOpen = hostShowsComicReader(activeReaderTab()?.hostElement);
    syncComicWindowChromeClass(app, comicOpen);
    const theme = loadReaderTheme(syncableStorage);
    const chrome = comicOpen ? COMIC_NATIVE_WINDOW_CHROME : readerNativeWindowChrome(theme);
    if (titlebar !== undefined) {
      applyReaderTheme(titlebar, comicOpen ? 'night' : theme);
      titlebar.style.backgroundColor = 'transparent';
    }
    void setNativeTheme(chrome.dark);
    void setNativeCaptionColors({ caption: chrome.caption, text: chrome.text });
    return;
  }
  syncComicWindowChromeClass(app, false);
  if (state.surface === 'shelf') {
    const theme = loadLibraryTheme(syncableStorage);
    const chrome = libraryNativeWindowChrome(theme);
    if (titlebar !== undefined) {
      applyLibraryTheme(titlebar, theme);
    }
    void setNativeTheme(chrome.dark);
    void setNativeCaptionColors({ caption: chrome.caption, text: chrome.text });
    return;
  }
  if (titlebar !== undefined) {
    resetWindowTitlebarTheme(titlebar);
  }
  void setNativeCaptionColors(null);
  void setNativeTheme(themeService.isDark());
}

document.addEventListener('lightink:reader-theme', () => {
  syncNativeWindowChrome();
  syncCompanionThemeTone();
});

document.addEventListener('lightink:library-theme', () => {
  syncNativeWindowChrome();
});

/** 阅读态用阅读页底栏，不用编辑器状态栏。 */
function syncReaderStatusBarVisibility(): void {
  if (shell === undefined) return;
  const surface = workspace.snapshot().surface;
  if (surface === 'reader') {
    shell.statusBarHost.hidden = true;
    shell.statusBarHost.toggleAttribute('inert', true);
    return;
  }
  if (surface !== 'editor') return;
  shell.statusBarHost.hidden = false;
  shell.statusBarHost.toggleAttribute('inert', false);
}

document.addEventListener('lightink:reader-typography', () => {
  syncReaderStatusBarVisibility();
});

function libraryItemIdForTarget(target: ReaderTarget): string {
  return target.kind === 'remote'
    ? target.itemId
    : (managedItemIdsByPath.get(target.path) ?? target.identity.id);
}

const managedItemIdsByPath = new Map<string, string>();

function bindOpenedBookProgress(progressId: string, target: ReaderTarget): void {
  const itemId = libraryItemIdForTarget(target);
  saveLibraryProgressAlias(syncableStorage, itemId, progressId);
  const tab = manager?.tabList.find(
    (candidate): candidate is ReaderTabState =>
      candidate.kind === 'reader' &&
      ((target.kind === 'remote' &&
        candidate.target.kind === 'remote' &&
        candidate.target.itemId === target.itemId) ||
        (target.kind === 'local' &&
          candidate.target.kind === 'local' &&
          candidate.target.path === target.path)),
  );
  if (tab !== undefined) {
    const existing = readerBookMetaByTabId.get(tab.id);
    const portableId =
      (isPortableBookId(existing?.bookId) ? existing?.bookId : null) ??
      (isPortableBookId(itemId) ? itemId : null) ??
      (isPortableBookId(progressId) ? progressId : null);
    readerBookMetaByTabId.set(tab.id, {
      bookId: portableId,
      bookTitle: existing?.bookTitle ?? tab.title,
      progressId,
    });
  }
}

function rememberManagedRecent(documentId: string): void {
  if (documentId.trim() === '') return;
  let ids: string[] = [];
  try {
    const parsed: unknown = JSON.parse(syncableStorage.getItem('lightink.recent.managed') ?? '[]');
    if (Array.isArray(parsed)) ids = parsed.filter((value): value is string => typeof value === 'string');
  } catch {
    ids = [];
  }
  ids = [documentId, ...ids.filter((id) => id !== documentId)].slice(0, 20);
  syncableStorage.setItem('lightink.recent.managed', JSON.stringify(ids));
}

async function applyManagedRecents(records: readonly import('./sync/sync-client.js').SyncRecord[]): Promise<void> {
  const record = currentSyncRecords(records, 'app-state').find(
    (candidate) => candidate.field === 'lightink.recent.managed',
  );
  if (record === undefined || record.tombstone || typeof record.value !== 'string') return;
  let ids: string[];
  try {
    const parsed: unknown = JSON.parse(record.value);
    if (!Array.isArray(parsed)) return;
    ids = parsed.filter((value): value is string => typeof value === 'string').slice(0, 20);
  } catch {
    return;
  }
  const documents = await documentClient.list().catch(() => []);
  for (const id of ids) {
    const document = documents.find((candidate) => candidate.id === id && candidate.localPath);
    if (document?.localPath != null && document.localPath !== '') {
      await persistRecentMutation('add_recent', { path: document.localPath });
    }
  }
}

const synchronizedDraftIdsByKey = new Map<string, string>();
const offeredDraftKeys = new Set<string>();
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUntitledSnapshotKey(key: string): boolean {
  return /^untitled-[A-Za-z0-9-]{1,96}$/.test(key);
}

function embeddedDraftId(key: string): string | undefined {
  const candidate = key.slice('untitled-'.length);
  return UUID_PATTERN.test(candidate) ? candidate : undefined;
}

async function writeSynchronizedSnapshot(key: string, content: string): Promise<void> {
  await writeCrashSnapshot(key, content);
  if (!isUntitledSnapshotKey(key)) return;
  const deviceId = await syncRecordClient.deviceId();
  const draft = await documentClient.saveDraft(
    undefined,
    key,
    deviceId,
    content,
    synchronizedDraftIdsByKey.get(key) ?? embeddedDraftId(key),
  );
  synchronizedDraftIdsByKey.set(key, draft.id);
  applicationStateSync?.schedule();
}

async function clearSynchronizedSnapshot(key: string): Promise<void> {
  await clearCrashSnapshot(key);
  if (!isUntitledSnapshotKey(key)) return;
  const draftId = synchronizedDraftIdsByKey.get(key) ?? embeddedDraftId(key);
  synchronizedDraftIdsByKey.delete(key);
  if (draftId !== undefined) {
    await documentClient.deleteDraft(draftId);
    applicationStateSync?.schedule();
  }
}

async function listRecoverableDrafts(): Promise<UntitledDraft[]> {
  const localDrafts = await listCrashDrafts().catch(() => []);
  const available = new Map(localDrafts.map((draft) => [draft.key, draft]));
  const synchronized = await documentClient.listDrafts().catch(() => []);
  for (const draft of synchronized) {
    if (draft.documentId !== undefined) continue;
    const storedKey = draft.title;
    const key =
      storedKey !== undefined && isUntitledSnapshotKey(storedKey)
        ? storedKey
        : `untitled-sync-${draft.id}`;
    synchronizedDraftIdsByKey.set(key, draft.id);
    if (available.has(key) || offeredDraftKeys.has(key)) continue;
    const content = await documentClient
      .readDraft(draft.id)
      .catch(() => syncRecordClient.downloadDraft(draft.id))
      .catch(() => null);
    if (content !== null) available.set(key, { key, content });
  }
  const drafts = [...available.values()].filter((draft) => !offeredDraftKeys.has(draft.key));
  for (const draft of drafts) offeredDraftKeys.add(draft.key);
  return drafts;
}

let draftRecoveryQueue: Promise<void> = Promise.resolve();

function recoverAvailableDrafts(): Promise<void> {
  const recover = async (): Promise<void> => {
    await manager.recoverUntitledDrafts();
  };
  const task = draftRecoveryQueue.then(recover, recover);
  draftRecoveryQueue = task.catch(() => undefined);
  return task;
}

function remoteExtension(item: LibraryOpenRequest['item'], acquisition: NonNullable<LibraryOpenRequest['acquisition']>): string {
  if (acquisition.extension !== undefined && acquisition.extension !== '') return acquisition.extension;
  if (item.extension !== undefined && item.extension !== '') return item.extension;
  try {
    const path = new URL(acquisition.href).pathname;
    return extOfPath(path);
  } catch {
    return extOfPath(acquisition.href);
  }
}

function throwIfOperationAborted(signal?: AbortSignal): void {
  if (signal?.aborted === true) {
    throw new DOMException('The operation was aborted', 'AbortError');
  }
}

async function openLibraryItem(
  request: LibraryOpenRequest,
  signal?: AbortSignal,
): Promise<void> {
  const { item } = request;
  const cleanBookTitle = item.title
    .trimEnd()
    .replace(/\.(?:pdf|epub|txt|cbz|cbr|cb7|azw3|mobi|fb2)$/i, '');
  const reportProgress = (progress: LibraryOpenProgress): void => {
    request.onProgress?.(progress);
  };
  if (item.sourceKind === 'local' || item.sourceKind === 'managed') {
    reportProgress({ phase: 'open' });
    let location: ManagedItemLocation;
    try {
      location = await libraryClient.materializeItem(item.id);
    } catch (error) {
      // A synced managed row may have metadata but no local body yet. Opening
      // it is the same user action as pressing the explicit download button.
      if (item.sourceKind !== 'managed' || item.blobHash == null || item.blobHash === '') throw error;
      throwIfOperationAborted(signal);
      const path = await syncRecordClient.downloadBook(item.id);
      throwIfOperationAborted(signal);
      location = { itemId: item.id, path, availability: 'local' as const };
    }
    if (item.sourceKind === 'managed') {
      managedItemIdsByPath.set(location.path, location.itemId);
    }
    const tab = await openPathByKind(location.path, { title: cleanBookTitle || item.title, signal });
    if (signal?.aborted === true) {
      return;
    }
    if (tab === null) {
      throw new Error(i18n.t('reader.loadFailed', { detail: item.title }));
    }
    if (tab.kind === 'reader') {
      const existing = readerBookMetaByTabId.get(tab.id);
      const alias = loadLibraryProgressAlias(syncableStorage, item.id);
      const portableId =
        (isPortableBookId(item.id) ? item.id : null) ??
        (isPortableBookId(item.blobHash) ? item.blobHash : null) ??
        (isPortableBookId(alias) ? alias : null) ??
        (isPortableBookId(existing?.bookId) ? existing.bookId : null) ??
        (isPortableBookId(existing?.progressId) ? existing.progressId : null);
      readerBookMetaByTabId.set(tab.id, {
        bookId: portableId,
        bookTitle: cleanBookTitle || item.title,
        progressId: alias ?? existing?.progressId ?? null,
      });
      workspace.openBook();
    } else if (isMarkdownTab(tab)) {
      applyMarkdownOpenSurface(workspace, isImmersiveMarkdownPlatform());
    }
    return;
  }
  const acquisition = request.acquisition;
  if (acquisition === undefined) throw new Error(i18n.t('library.error.noAcquisition'));
  if (!isTauriRuntime()) {
    const filename = acquisitionFileName(item, acquisition);
    const onDownloadProgress = (loaded: number, total?: number): void => {
      reportProgress({ phase: 'download', loaded, total });
    };
    const file =
      browserOpdsClient !== null && item.sourceId !== undefined && item.sourceId !== ''
        ? await browserOpdsClient.fetchAcquisition(item.sourceId, acquisition.href, {
            signal,
            filename,
            mimeType: acquisition.mediaType,
            expectedSize: acquisition.size,
            onProgress: onDownloadProgress,
          })
        : await fetchProxiedRemoteFile(acquisition.href, {
            allowHttp: request.source?.allowHttp === true,
            filename,
            mimeType: acquisition.mediaType,
            signal,
            expectedSize: acquisition.size,
            onProgress: onDownloadProgress,
          });
    reportProgress({ phase: 'open' });
    const path = registerBrowserFile(file);
    const tab = await openPathByKind(path, { signal });
    if (signal?.aborted === true) {
      return;
    }
    if (tab === null) {
      throw new Error(i18n.t('reader.loadFailed', { detail: item.title }));
    }
    workspace.openBook();
    return;
  }
  let opened: RemoteOpenResult;
  try {
    opened = await openLibraryRemote(request, { signal });
  } catch (error) {
    throw new Error(localizedReaderError(error));
  }
  const cancel = (): void => {
    void invoke<void>('remote_cancel', { resourceId: opened.resourceId }).catch(() => undefined);
    void invoke<void>('remote_close', { resourceId: opened.resourceId }).catch(() => undefined);
  };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    throwIfOperationAborted(signal);
    if (remoteNeedsRangeWarning(opened)) {
      await showAppAlert(i18n.t('reader.remote.noRange'));
    }
    throwIfOperationAborted(signal);
    const extension = remoteExtension(item, acquisition);
    const target: RemoteReaderTarget = {
      kind: 'remote',
      itemId: item.id,
      resourceId: opened.resourceId,
      identity: { id: opened.identity },
      displayName: item.title,
      extension,
      mimeType: opened.mimeType ?? acquisition.mediaType ?? 'application/octet-stream',
    };
    const tab = await manager.openReader(target);
    readerBookMetaByTabId.set(tab.id, {
      bookId: isPortableBookId(item.id) ? item.id : null,
      bookTitle: cleanBookTitle || item.title,
      progressId: loadLibraryProgressAlias(syncableStorage, item.id),
    });
    // openReader switches to an existing identity. The newly opened backend
    // handle is redundant in that case and must be released immediately.
    if (tab.target.kind !== 'remote' || tab.target.resourceId !== opened.resourceId) {
      await invoke<void>('remote_close', { resourceId: opened.resourceId }).catch(() => undefined);
      workspace.openBook();
      tab.reader.restoreReadingProgress?.();
      return;
    }
    reportProgress({ phase: 'open' });
    await tab.reader.load(target, { signal });
    if (signal?.aborted === true || tab.reader.state.phase === 'cancelled') {
      await manager.closeTab(tab.id).catch(() => false);
      return;
    }
    workspace.openBook();
    tab.reader.restoreReadingProgress?.();
  } catch (error) {
    await invoke<void>('remote_close', { resourceId: opened.resourceId }).catch(() => undefined);
    throw new Error(localizedReaderError(error));
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

async function cacheLibraryItem(
  request: LibraryOpenRequest,
  signal?: AbortSignal,
): Promise<void> {
  if (!isTauriRuntime()) {
    await openLibraryItem(request, signal);
    return;
  }
  try {
    await cacheLibraryRemoteItem(request, {
      signal,
      upsertItem: (item) => libraryClient.upsertItem(item),
    });
  } catch (error) {
    throw new Error(localizedReaderError(error));
  }
}

async function enrichLocalLibraryItem(
  item: import('./library/library-client.js').LibraryItem,
): Promise<import('./library/library-client.js').LibraryItem> {
  const localPath = item.localPath;
  if (
    (item.sourceKind !== 'local' && item.sourceKind !== 'managed') ||
    localPath == null || localPath === ''
  ) {
    return item;
  }
  const extension = (item.extension ?? '').toLowerCase();
  if (extension !== 'epub' && extension !== 'cbz') {
    return item;
  }
  const { extractLocalBookMeta, isShelfCoverUrl } = await import('./library/local-book-meta.js');
  if (isShelfCoverUrl(item.coverUrl)) {
    return item;
  }
  try {
    const { createLocalFileSource } = await import('./reader/sources/file-source.js');
    const source = createLocalFileSource({
      size: await readReaderFileSize(localPath),
      identity: { id: localPath },
      readRange: (offset, length, signal) =>
        readReaderChunk(localPath, offset, length, signal),
    });
    const meta = await extractLocalBookMeta(localPath, source);
    let title = meta.title !== undefined && meta.title !== '' ? meta.title : item.title;
    if (extension === 'epub') {
      const { resolveImportedEpubTitle } = await import('./library/filename-series.js');
      const resolved = resolveImportedEpubTitle(item.title, localPath, meta.title);
      if (resolved !== '') {
        title = resolved;
      }
    }
    const next = {
      ...item,
      title,
      authors: meta.authors.length > 0 ? meta.authors : item.authors,
      coverUrl: meta.coverUrl ?? item.coverUrl,
      updatedAt: Date.now(),
    };
    if (next.title !== item.title || next.coverUrl !== item.coverUrl || next.authors !== item.authors) {
      await libraryClient.upsertItem(next);
    }
    return next;
  } catch {
    return item;
  }
}

/**
 * 本地导入失败的明确提示（R3：书架导入入口失败绝不静默）。
 * i18n/messages 不在本任务 scope，沿用 joinActiveMarkdownToSyncSpace 的
 * 内联 locale 判定惯例。
 */
function notifyLocalImportError(error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error ?? '');
  void showAppAlert(
    i18n.locale === 'en'
      ? `Failed to import local book: ${detail}`
      : `导入本地书籍失败：${detail}`,
  );
}

async function pickLocalOpenPath(): Promise<string | null> {
  if (!isTauriRuntime()) {
    return pickBrowserFile();
  }
  return showOpenDialog();
}

async function importLocalLibraryItem(): Promise<import('./library/library-client.js').LibraryItem | null> {
  let selected: string | null = null;
  try {
    // 浏览器预览无 Tauri：用 input[type=file] 选书并直接进阅读器。
    // 原生：统一选择接口（file-dialog.ts）桌面 plugin-dialog / Android SAF。
    selected = await pickLocalOpenPath();
  } catch (error) {
    // 选择通道失败（Android SAF 桥缺失/复制失败等）：明确报错，不静默。
    notifyLocalImportError(error);
    return null;
  }
  if (selected === null) return null;
  if (!isTauriRuntime()) {
    await openPathByKind(selected);
    return null;
  }
  try {
    const item = await libraryClient.importManagedBook(selected);
    const enriched = await enrichLocalLibraryItem(item);
    await libraryClient.upsertItem(enriched);
    return enriched;
  } catch (error) {
    notifyLocalImportError(error);
    return null;
  }
}

/**
 * 菜单「打开」/ Ctrl+O：弹出对话框（Markdown + 电子书），按所选扩展名路由到
 * markdown 或 reader 标签。
 */
async function openViaDialog(): Promise<void> {
  let picked: string | null;
  try {
    picked = await pickLocalOpenPath();
  } catch {
    return;
  }
  if (picked === null) {
    return;
  }
  await openPathByKind(picked);
}

function resolveSaveTargetTabId(): string | null {
  if (companionNotes?.isOpen() === true) {
    const companionTabId = companionNotes.getActiveTabId();
    if (
      companionTabId !== null &&
      (isCompanionPaneTarget(document.activeElement) ||
        (workspace.surface === 'reader' && manager.activeTab?.kind === 'reader'))
    ) {
      return companionTabId;
    }
  }
  return manager.activeTabId;
}

async function saveActiveOrCompanion(): Promise<boolean> {
  const id = resolveSaveTargetTabId();
  if (id === null) return false;
  commitSourceMode(id);
  const ok = await manager.saveTab(id);
  if (!ok && companionNotes?.isOpen() === true && companionNotes.getActiveTabId() === id) {
    const updatedTab = manager.tabList.find(
      (candidate): candidate is MarkdownTabState =>
        candidate.kind === 'markdown' && candidate.id === id,
    );
    if (updatedTab !== undefined) {
      const md = updatedTab.editor.getMarkdown();
      sourceViews.get(id)?.syncFromExternal(md);
      companionNotes.reloadActiveTabContent(md);
    }
  }
  companionNotes?.refreshTabs();
  return ok;
}

function saveActiveAs(): void {
  const id = resolveSaveTargetTabId();
  if (id !== null) {
    commitSourceMode(id);
    void manager.saveTabAs(id).then(() => {
      editorAssistant?.syncDocument();
      companionNotes?.refreshTabs();
    });
  }
}

/** 将当前已保存的 Markdown 复制到应用数据目录并把标签切换到受管副本。 */
async function joinActiveMarkdownToSyncSpace(): Promise<void> {
  commitActiveSourceMode();
  const tab = activeMarkdownTab();
  if (tab === null || tab.filePath === null || tab.managedDocumentId !== undefined) {
    return;
  }
  if (tab.dirty) {
    const choice = await showConfirmDialog(document, {
      title: i18n.locale === 'en' ? 'Save before joining' : '加入同步空间前保存',
      message:
        i18n.locale === 'en'
          ? 'The source Markdown must be saved before it can be copied into the sync space.'
          : '加入同步空间前需要先保存当前 Markdown，原文件不会被移动或删除。',
      buttons: [
        {
          id: 'save',
          label: i18n.locale === 'en' ? 'Save and continue' : '保存并继续',
          kind: 'primary',
        },
        { id: 'cancel', label: i18n.t('dialog.cancel'), kind: 'plain' },
      ],
      cancelId: 'cancel',
    });
    if (choice !== 'save') return;
    if (!(await manager.saveTab(tab.id))) return;
  }
  try {
    const result = await documentClient.join(tab.filePath);
    const adopted = await manager.adoptManagedDocument(
      tab.id,
      result.document.id,
      result.managedPath,
      result.content,
    );
    if (!adopted) return;
    rememberManagedRecent(result.document.id);
    if (result.warnings.length > 0) {
      void showAppAlert(
        result.warnings.join('\n'),
        i18n.locale === 'en' ? 'Sync space warnings' : '同步空间提示',
      );
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error ?? '');
    void showAppAlert(
      `${i18n.locale === 'en' ? 'Could not join the sync space' : '加入同步空间失败'}\n${detail}`,
    );
  }
}

/**
 * 向活动标签插入元素（R2 插入菜单 / R5 快捷键）：
 *   - 图片：走本地文件选择 → 落盘 assets → 光标处插入（见 insertImageFromFile）；
 *   - 链接：弹出文本+URL 对话框，确认后插入（不直接塞占位 snippet）；
 *   - 源码模式：片段插入到源码 textarea 光标处（否则写编辑器会被源码态退出时
 *     的 textarea 写回覆盖，用户感知为「插入无法使用」）；
 *   - WYSIWYG：结构化解析后在光标处插入。
 */
function insertElement(id: InsertElementId): void {
  const tab = activeMarkdownTab();
  if (tab === null) {
    return;
  }
  if (id === 'image') {
    void insertImageFromFile();
    return;
  }
  if (id === 'link') {
    void insertLinkViaDialog();
    return;
  }
  const element = getInsertElement(id);
  if (element === undefined) {
    return;
  }
  const sourceView = sourceViews.get(tab.id);
  if (sourceView !== undefined && sourceView.isSourceMode) {
    sourceView.insertSnippetAtCursor(element.snippet());
    return;
  }
  // Structured insert at caret (table/list/code as real nodes, not plain text).
  if (tab.editor.insertMarkdown(element.snippet())) {
    return;
  }
  // Fallback: append as markdown blocks at end of document.
  tab.editor.setMarkdown(insertElementMarkdown(tab.editor.getMarkdown(), id));
}

function editLink(initial: { text: string; href: string }) {
  return showLinkDialog(document, {
    title: i18n.t(initial.href ? 'dialog.link.edit' : 'dialog.link.add'),
    initialText: initial.text.replace(/[\r\n]+/g, ' '),
    initialHref: initial.href,
    confirmLabel: i18n.t('dialog.link.apply'),
    labels: {
      text: i18n.t('dialog.link.textLabel'),
      textPlaceholder: i18n.t('dialog.link.textPlaceholder'),
      href: i18n.t('dialog.link.hrefLabel'),
      hrefPlaceholder: i18n.t('dialog.link.hrefPlaceholder'),
      hrefRequired: i18n.t('dialog.link.hrefRequired'),
      remove: i18n.t('dialog.link.remove'),
      cancel: i18n.t('dialog.cancel'),
    },
  });
}

/** Insert → Link / shortcut: themed dialog for display text + URL. */
async function insertLinkViaDialog(): Promise<void> {
  const tab = activeMarkdownTab();
  if (tab === null) return;

  const sourceView = sourceViews.get(tab.id);
  const inSource = sourceView !== undefined && sourceView.isSourceMode;
  const existing = !inSource ? tab.editor.getLinkAtCursor() : null;

  const source = inSource ? activeSourceTextarea() : null;
  const result = await editLink(existing ?? {
    text: source
      ? source.value.slice(source.selectionStart, source.selectionEnd)
      : tab.editor.getSelectedText?.() ?? '',
    href: '',
  });
  if (!result) return;

  if (inSource && sourceView !== undefined) {
    const md = formatLinkMarkdown(result.text, result.href);
    if (md) sourceView.insertSnippetAtCursor(md);
  } else {
    tab.editor.setLink(result.remove ? null : result.href, result.text, existing);
  }
}

/**
 * 插入图片（共享主流程）：Rust 侧落盘（文档旁 assets/ 或未保存文档的
 * 会话暂存目录）→ 在光标处插入引用。WYSIWYG 插入 image 节点；源码模式插入
 * Markdown 图片片段到 textarea 光标处。落盘失败提示且不插入引用（同粘贴路径）。
 * 调用方：插入菜单的文件选择器、OS 文件拖入。
 */
async function importAndInsertImage(sourcePath: string): Promise<void> {
  const tab = activeMarkdownTab();
  if (tab === null) {
    return;
  }
  let relPath: string;
  try {
    relPath = await importImageAsset(tab.filePath, tab.syntheticId, sourcePath);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error ?? '');
    void showAppAlert(i18n.t('error.imageImport', { detail }), i18n.t('error.imageImportTitle'));
    return;
  }
  const alt = fileNameStem(sourcePath);
  const sourceView = sourceViews.get(tab.id);
  if (sourceView !== undefined && sourceView.isSourceMode) {
    sourceView.insertSnippetAtCursor(imageMarkdownSnippet({ id: '', url: relPath, alt }));
  } else {
    tab.editor.insertImage(relPath, alt);
  }
}

/** 插入菜单「图片」：打开本地文件选择器，选中后走共享落盘/插入流程。 */
async function insertImageFromFile(): Promise<void> {
  const tab = manager.activeTab;
  if (tab === null) {
    return;
  }
  let selected: string | null;
  try {
    const result = await openDialog({
      multiple: false,
      directory: false,
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'] }],
    });
    selected = typeof result === 'string' ? result : null;
  } catch {
    // 非 Tauri 环境（纯前端 dev）：无原生对话框，静默取消。
    return;
  }
  if (selected === null) {
    return;
  }
  await importAndInsertImage(selected);
}

/**
 * OS 文件拖入窗口（tauri://drag-drop）：.md/.markdown 逐个开标签；图片走共享
 * 落盘/插入流程（顺带覆盖 OS 拖图——dragDropEnabled 下 HTML5 handleDrop 收不到
 * OS 文件）；其余类型汇总一条提示。
 */
async function handleOsFileDrop(paths: readonly string[]): Promise<void> {
  const plan = planDroppedFiles(paths);
  let openedMarkdown = false;
  for (const path of plan.markdown) {
    const opened = await manager.openFile(path);
    if (opened === null) {
      void showAppAlert(i18n.t('error.openFileMissing', { path }));
    } else {
      openedMarkdown = true;
    }
  }
  if (openedMarkdown) {
    applyMarkdownOpenSurface(workspace, isImmersiveMarkdownPlatform());
  }
  for (const path of plan.reader) {
    await openPathByKind(path);
  }
  for (const path of plan.images) {
    await importAndInsertImage(path);
  }
  if (plan.unsupported.length > 0) {
    const sep = i18n.locale === 'en' ? ', ' : '、';
    const names = plan.unsupported.map((p) => p.split(/[\\/]/).pop() ?? p).join(sep);
    void showAppAlert(i18n.t('error.unsupportedType', { names }));
  }
}

/** Focus the active writing surface (source textarea or ProseMirror view). */
function focusActiveEditor(): void {
  const tab = activeMarkdownTab();
  if (tab === null) {
    return;
  }
  const sourceView = sourceViews.get(tab.id);
  if (sourceView !== undefined && sourceView.isSourceMode) {
    sourceView.focusEditor();
    return;
  }
  tab.editor.focus();
}

function toggleFocusWriting(): void {
  if (isAndroidApp || workspace.surface !== 'editor' || (!focusWriting && !activeMarkdownTab())) return;
  focusWriting = !focusWriting;
  if (focusWriting) editorAssistant?.close();
  shell.setFocusWriting(focusWriting);
  statusBar.setFocusWriting(focusWriting);
  scheduleReadingColumnSync();
  focusActiveEditor();
}

function toggleEditorOutline(): void {
  if (focusWriting && workspace.surface === 'editor') toggleFocusWriting();
  else if (workspace.surface === 'editor' && outlinePanel) outlinePanel.toggle(true);
  else outline.toggleCollapse();
}

/**
 * Run after the menu click stack unwinds so the editor can take focus away from
 * the just-clicked menu button (menus steal focus on open/click).
 */
function afterMenuFocus(run: () => void): void {
  // Double rAF: first frame closes/hides the menu panel; second frame focuses editor.
  requestAnimationFrame(() => {
    requestAnimationFrame(run);
  });
}

/** Menu undo: ProseMirror history in WYSIWYG; native undo in source mode. */
function undoActiveEditor(): void {
  afterMenuFocus(() => {
    const tab = activeMarkdownTab();
    if (tab === null) {
      return;
    }
    const sourceView = sourceViews.get(tab.id);
    if (sourceView !== undefined && sourceView.isSourceMode) {
      sourceView.focusEditor();
      document.execCommand('undo');
      sourceView.syncToEditor();
      return;
    }
    tab.editor.undo();
    tab.editor.focus();
  });
}

/** Menu redo: ProseMirror history in WYSIWYG; native redo in source mode. */
function redoActiveEditor(): void {
  afterMenuFocus(() => {
    const tab = activeMarkdownTab();
    if (tab === null) {
      return;
    }
    const sourceView = sourceViews.get(tab.id);
    if (sourceView !== undefined && sourceView.isSourceMode) {
      sourceView.focusEditor();
      document.execCommand('redo');
      sourceView.syncToEditor();
      return;
    }
    tab.editor.redo();
    tab.editor.focus();
  });
}

/**
 * Clipboard menu actions must run against a focused editable target.
 * Menu clicks steal focus, so re-focus before cut/copy/paste.
 */
function runClipboardCommand(command: 'cut' | 'copy' | 'paste'): void {
  afterMenuFocus(() => {
    focusActiveEditor();
    if (command === 'paste') {
      void navigator.clipboard
        ?.readText()
        .then((text) => {
          if (typeof text !== 'string' || text === '') {
            return;
          }
          focusActiveEditor();
          const ok = document.execCommand('insertText', false, text);
          if (!ok) {
            // Fallback for environments that still allow the paste command.
            document.execCommand('paste');
          }
        })
        .catch(() => {
          focusActiveEditor();
          document.execCommand('paste');
        });
      return;
    }
    document.execCommand(command);
  });
}

interface ExportPipeline {
  readonly buildExportCss: (extraCss?: string) => string;
  /** 成功返回写盘路径（供成功 toast）；取消/回退打印对话框/失败返回 null。 */
  readonly exportHtml: (deps: ExportServiceDeps) => Promise<string | null>;
  readonly exportPdf: (deps: ExportServiceDeps) => Promise<string | null>;
  readonly printHtml: (doc: Document, html: string) => void;
  readonly printPdfNative: (
    doc: Document,
    html: string,
    invokeNative: (size: { readonly width: number; readonly height: number }) => Promise<void>,
    options?: { readonly capture?: boolean; readonly win?: Window },
  ) => Promise<void>;
}

let exportPipelinePromise: Promise<ExportPipeline> | null = null;

/** Load the export implementation and its self-contained CSS only after an export command. */
function loadExportPipeline(): Promise<ExportPipeline> {
  if (exportPipelinePromise !== null) {
    return exportPipelinePromise;
  }
  const pending = Promise.all([
    import('./export/export-css.js'),
    import('./export/export-service.js'),
    import('./export/pdf-export.js'),
  ]).then(([css, service, pdf]) => ({
    buildExportCss: css.buildExportCss,
    exportHtml: service.exportActiveTabHtml,
    exportPdf: service.exportActiveTabPdf,
    printHtml: pdf.printViaMainWindow,
    printPdfNative: pdf.printToPdfFile,
  }));
  exportPipelinePromise = pending;
  void pending.catch(() => {
    if (exportPipelinePromise === pending) {
      exportPipelinePromise = null;
    }
  });
  return pending;
}

// T10（R5）：导出依赖装配。DOM/IPC 薄接线集中在此，编排与纯逻辑在
// src/export/ 下（可 headless 测试）。
async function activeExportSnapshot(
  kind: 'html' | 'pdf' = 'html',
): Promise<ExportTabSnapshot | null> {
  const tab = manager.activeTab;
  if (tab === null) {
    return null;
  }
  if (tab.kind === 'reader') {
    const contentHtml = (await tab.reader.getExportHtml?.(kind === 'pdf' ? 'blob' : 'inline')) ?? null;
    if (contentHtml === null) {
      return null;
    }
    return {
      title: tab.title,
      filePath: tab.filePath,
      sessionId: tab.syntheticId,
      contentHtml,
    };
  }
  if (!isMarkdownTab(tab)) {
    return null;
  }
  return {
    title: tab.title,
    filePath: tab.filePath,
    sessionId: tab.syntheticId,
    // T4/R2：导出含完整内容——剥离 heading-fold 的折叠装饰（display:none 区间与
    // 三角 widget），它们挂在 .ProseMirror DOM 上，会被 serializeEditorContent 读到。
    contentHtml: exportContentHtmlWithoutFold(tab.hostElement),
  };
}

/**
 * T4/R2：导出用正文 HTML——克隆活动标签的 .ProseMirror 并剥离折叠装饰，确保
 * 折叠态下导出的 HTML/PDF 仍含全部内容且无三角 widget 污染（R2 outcome「导出
 * HTML/PDF 含完整内容」）。导出管线读取渲染后 DOM innerHTML（非 getMarkdown），
 * 故必须在此清理折叠留下的内联 display:none / 折叠 class / widget 节点。
 * T2/R5：同一克隆上去掉 .lightink-frontmatter 的 open，交付默认闭合且可展开。
 */
function exportContentHtmlWithoutFold(host: HTMLElement): string {
  const pm = host.querySelector('.ProseMirror');
  if (pm === null) {
    // 与 serializeEditorContent 相同的回退（不静态 import，保住导出管线懒加载）。
    return host.innerHTML;
  }
  const clone = pm.cloneNode(true) as HTMLElement;
  // 移除每个标题前的折叠三角 widget。
  clone.querySelectorAll('.lightink-fold-marker').forEach((el) => el.remove());
  // 解除折叠区间隐藏：移除内联 display:none 与折叠 class，使被折叠块在导出中可见。
  clone.querySelectorAll('.lightink-folded-region').forEach((el) => {
    el.classList.remove('lightink-folded-region');
    el.removeAttribute('style');
  });
  // 移除折叠标题的状态 class（不影响内容显示，仅清理）。
  clone.querySelectorAll('.lightink-heading-folded').forEach((el) => {
    el.classList.remove('lightink-heading-folded');
  });
  closeFrontMatterDetails(clone);
  return clone.innerHTML;
}

/** 自定义主题激活时读取注入槽的 CSS，一并内嵌进导出文档。 */
function currentCustomThemeCss(): string {
  return document.getElementById('lightink-custom-theme')?.textContent ?? '';
}

function reportExportError(message: string, error: unknown): void {
  // eslint-disable-next-line no-console
  console.error(`[lightink/export] ${message}`, error);
  const detail = error instanceof Error ? error.message : String(error ?? '');
  void showAppAlert(`${message}\n${detail}`, i18n.t('error.exportFailed'));
}

function createExportDeps(
  pipeline: ExportPipeline,
  snapshot: ExportTabSnapshot | null,
): ExportServiceDeps {
  return {
    getActiveSnapshot: () => snapshot,
    getTheme: () => document.documentElement.getAttribute('data-theme') ?? 'warm-light',
    getCssText: () => pipeline.buildExportCss(currentCustomThemeCss()),
    readImageBase64: (docPath, sessionId, relPath) =>
      invoke<string>('read_image_base64', { docPath, sessionId, relPath }),
    showHtmlSaveDialog: async (defaultPath) => {
      const selected = await save({
        defaultPath,
        filters: [
          { name: 'HTML', extensions: ['html', 'htm'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      });
      return typeof selected === 'string' ? selected : null;
    },
    writeFile,
    // macOS/Linux WebKit requires printing from the main window.
    printHtml: (html) => pipeline.printHtml(document, html),
    showPdfSaveDialog: async (defaultPath) => {
      const selected = await save({
        defaultPath,
        filters: [
          { name: 'PDF', extensions: ['pdf'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      });
      return typeof selected === 'string' ? selected : null;
    },
    printPdfNative: (html, path) =>
      pipeline.printPdfNative(
        document,
        html,
        (size) =>
          invoke<void>('print_webview_to_pdf', {
            path,
            contentWidth: size.width,
            contentHeight: size.height,
          }),
        // macOS createPDF 拍屏幕，必须挂捕获面。Windows CDP 走 @media print，
        // 屏幕捕获会把编辑区换成导出 HTML（含自动目录）直到原生调用返回。
        { capture: isMac },
      ),
    // R1/T6：macOS 平台判断——原生 createPDF 失败时不回退 window.print。
    isMacOS: () => isMac,
    getUnsafeCssErrorMessage: () => i18n.t('error.exportUnsafeCss'),
    t: (key, vars) => i18n.t(key, vars),
    reportError: reportExportError,
  };
}

async function runActiveExport(kind: 'html' | 'pdf'): Promise<void> {
  try {
    const snapshot = await activeExportSnapshot(kind);
    const pipeline = await loadExportPipeline();
    const deps = createExportDeps(pipeline, snapshot);
    const exported =
      kind === 'html' ? await pipeline.exportHtml(deps) : await pipeline.exportPdf(deps);
    // null = 用户取消 / 回退系统打印对话框 / 失败（失败已由 reportError 呈现）。
    if (exported !== null) {
      appToast('success', i18n.t('file.export.success', { path: exported }));
    }
  } catch (error) {
    reportExportError(i18n.t('error.exportFailed'), error);
  }
}

/** R4：后台同步 toast 只在面板关闭时呈现（面板内维持既有状态行）。 */
let syncPanelOpen = false;

function openWebDavSyncPanel(): void {
  syncPanelOpen = true;
  showSyncPanel({
    doc: document,
    webdav: webDavClient,
    sync: syncRecordClient,
    onClose: () => {
      syncPanelOpen = false;
    },
    themeHost: resolveSyncPanelThemeHost(document, workspace.snapshot().surface),
    themeStorage: syncableStorage,
    syncNow: () => applicationStateSync?.syncNow() ?? syncRecordClient.run(),
    migration: {
      preview: () => libraryClient.previewManagedMigration(),
      apply: async (itemIds) => {
        const selected = new Set(itemIds);
        const legacyPaths = new Map<string, string>();
        const currentItems = await libraryClient.listItems().catch(() => []);
        for (const item of currentItems) {
          if (selected.has(item.id) && item.localPath != null && item.localPath !== '') {
            legacyPaths.set(item.id, item.localPath);
          }
        }
        const result = await libraryClient.applyManagedMigration(itemIds);
        migrateLibraryProgressAliases(syncableStorage, result.aliases, legacyPaths);
        for (const alias of result.aliases) {
          const path = legacyPaths.get(alias.aliasId);
          if (path !== undefined) managedItemIdsByPath.set(path, alias.itemId);
        }
        return result;
      },
    },
    locale: i18n.locale,
  });
}

shell = createAppShell(
  app,
  {
    onNew: () => void manager.newTab(),
    onOpen: () => void openViaDialog(),
    onToggleLibrary: onLibraryMenu,
    getWorkspaceMode: () => workspace.mode,
    getWorkspaceSnapshot: () => workspace.snapshot(),
    onSetWorkspaceMode,
    onEnterEditor: () => workspace.enterEditor(),
    isEditorEntrySuppressed: () => isAndroidApp,
    // R3：编辑器 chrome 助手入口（Android 编辑器被裁剪，不接线）。
    ...(isAndroidApp ? {} : {
      onOpenAssistant: () => openEditorAssistant(),
      fetchAssistantConfigured: async () => (await invokeAiTranslateConfig()).configured,
    }),
    onOpenCommandPalette: () => openCommandPalette('commands'),
    onOpenSettings: () => {
      void openUnifiedSettings();
    },
    onEnterReaderHome: () => {
      workspace.enterReaderHome();
      if (isAndroidApp || isTouchPrimary) {
        void ensureLibraryView().show();
      }
    },
    isReaderBookOpen: () => workspace.mode === 'reader' && workspace.hasOpenBook,
    listRecents: () =>
      isTauriRuntime() ? invoke<string[]>('list_recents') : Promise.resolve([]),
    openRecent: async (path) => {
      const tab = await openPathByKind(path);
      if (tab === null) {
        // 文件缺失/不可读：移除该最近条目并提示。
        const removed = await persistRecentMutation('remove_recent', { path });
        void showAppAlert(
          `${i18n.t('error.openFile', { path })}${
            removed ? ` ${i18n.t('error.recentRemoved')}` : ''
          }`,
        );
        return false;
      }
      return true;
    },
    clearRecents: async () => {
      await persistRecentMutation('clear_recents');
    },
    onShowVersions: () => showVersionsForActive(),
    // R14 降级退出：File→退出（desktop）走 conceal-quit 编排（与老板键 2/
    // 托盘菜单退出共用）；快捷键提示跟随老板键 2 当前组合。
    ...(isAndroidApp
      ? {}
      : {
          onQuit: () => {
            void concealQuit.requestQuit('menu');
          },
          getQuitAccelerator: () => concealController?.getEffectivePrefs().bossSecondary ?? '',
        }),
    // 注意：菜单 enabled 回调在 createAppShell 构造期就被同步调用（见 menus.ts 的
    // refreshItemEnabled），此时 manager 尚未赋值（于下方 new TabManager 处赋值）。
    // 用 ?. 短路避免构造期抛错；构造期返回 false（无活动文件）也正确，菜单打开时
    // 会经 refreshMenu 重算。
    hasActiveFile: () => activeMarkdownTab()?.filePath != null,
    onSave: () => {
      commitActiveSourceMode();
      void manager.saveActiveTab();
    },
    onSaveAs: () => {
      commitActiveSourceMode();
      void saveActiveAs();
    },
    onJoinSyncSpace: () => {
      void joinActiveMarkdownToSyncSpace();
    },
    canJoinSyncSpace: () => {
      const tab = activeMarkdownTab();
      return tab?.filePath !== null && tab?.filePath !== undefined && tab.managedDocumentId === undefined;
    },
    onOpenSyncPanel: openWebDavSyncPanel,
    // R14：自动保存开关（文件菜单勾选项；autosave 在 TabManager 后创建，
    // 菜单动作经 ?. 短路，菜单打开时 isAutosaveEnabled 重算勾选态）。
    isAutosaveEnabled: () => autosave?.isEnabled() === true,
    onToggleAutosave: () => {
      autosave?.toggle();
    },
    onExportHtml: () => {
      commitActiveSourceMode();
      void runActiveExport('html');
    },
    onExportPdf: () => {
      commitActiveSourceMode();
      void runActiveExport('pdf');
    },
    onUndo: () => undoActiveEditor(),
    onRedo: () => redoActiveEditor(),
    onCut: () => runClipboardCommand('cut'),
    onCopy: () => runClipboardCommand('copy'),
    onPaste: () => runClipboardCommand('paste'),
    onFind: () => {
      // reader 标签活动时分流到阅读器搜索面板（与 Ctrl+F 一致）。
      const readerTab = activeReaderTab();
      if (readerTab !== null) {
        readerTab.reader.openSearch?.(window.getSelection()?.toString());
        return;
      }
      openFindPanel();
    },
    onReplace: () => {
      openReplacePanel();
    },
    isSourceModeActive: () => {
      const tab = activeMarkdownTab();
      return tab !== null && sourceViews.get(tab.id)?.isSourceMode === true;
    },
    // T6/R10：全选（双模式）；含未保存新标签在内的任意活动文档均可用。
    onSelectAll: () => selectAllActive(),
    hasActiveDocument: () => activeMarkdownTab() != null,
    onInsertElement: insertElement,
    onToggleTheme: () => {
      themeService.toggle();
    },
    onApplyTheme: (themeId) => {
      themeService.apply(themeId);
    },
    getCurrentThemeId: () => themeService.currentThemeId,
    onReloadCustomTheme: () => {
      void themeService.reloadCustomThemeFile().catch(reportCustomThemeError);
    },
    onSelectCustomTheme: () => void selectCustomTheme(),
    onResetCustomTheme: () => themeService.resetCustomTheme(),
    canReloadCustomTheme: () => themeService.customThemePath !== null,
    canResetCustomTheme: () =>
      themeService.isCustomThemeActive || themeService.customThemePath !== null,
    onToggleOutline: toggleEditorOutline,
    onToggleOutlinePanel: () => outlinePanel?.toggle(),
    onToggleFocusWriting: toggleFocusWriting,
    isFocusWriting: () => focusWriting,
    // T7/R10：整窗 WYSIWYG ↔ 源码模式切换。
    onToggleSourceMode: () => toggleActiveSourceMode(),
    getReadingLayout: () => readingLayout,
    onToggleReadingLayout: () => toggleReadingLayoutMode(),
    // T5/R3：字数状态栏开关（视图菜单勾选项；statusBar 在 TabManager 后创建，
    // 菜单动作经 ?. 短路，菜单打开时 isStatusBarVisible 重算勾选态）。
    isStatusBarVisible: () => statusBar?.isVisible() === true,
    onToggleStatusBar: () => {
      statusBar?.toggle();
    },
    // 纸墨工作室 §3.10 + R11：纸卡模式偏好迁移至 syncableStorage（纳入跨设备白名单同步）。
    isPaperCardEnabled: () => resolvePaperCardEnabled(syncableStorage),
    onTogglePaperCard: () => {
      setPaperCardEnabled(!resolvePaperCardEnabled(syncableStorage));
    },
    onToggleFullscreen: () => {
      void enterOrExitFullscreen();
    },
    // Shell is assigned after createAppShell returns; menu opens re-evaluate.
    isChromePinned: () => shell?.isChromePinned() === true,
    onToggleChromePinned: () => {
      toggleChromePinnedWithOutline();
    },
    onZoomIn: () => {
      changeReadingScale('in');
    },
    onZoomOut: () => {
      changeReadingScale('out');
    },
    onZoomReset: () => {
      changeReadingScale('reset');
    },
    getFontScaleLabel: () => fontScale.label,
    // ---- 标注：阅读器与 Markdown 共用菜单 ----
    activeTabKind: () => manager?.activeTab?.kind ?? null,
    isReaderAnnotationEnabled: () => activeAnnotationController()?.isAnnotationEnabled() ?? false,
    // 书签勾选态只认 reader 标签（markdown 宿主无当前位置书签概念）。
    isReaderBookmarked: () => activeReaderTab()?.reader.isBookmarked?.() ?? false,
    isReaderSidebarVisible: () => activeAnnotationController()?.isSidebarVisible() ?? false,
    onReaderAddBookmark: () => {
      activeAnnotationController()?.addBookmark();
    },
    onReaderAddNote: () => {
      activeAnnotationController()?.addNote();
    },
    onReaderToggleSidebar: () => {
      activeAnnotationController()?.toggleSidebar();
      shell?.rebuildMenus();
    },
    t: (key, vars) => i18n.t(key, vars),
    formatShortcut: (combo) => formatShortcutLabel(combo, isMac),
    getLocale: () => i18n.locale,
    setLocale: (locale) => {
      i18n.setLocale(locale);
      // Keep menu chrome visible so the user sees the new language immediately.
      refreshLocalizedSurfaces(true);
    },
  },
  { shortcutBindings: getShortcutBindings, storage: syncableStorage },
);
syncNativeWindowChrome();

function applyPaperCardToOpenHosts(enabled: boolean): void {
  const hosts = document.querySelectorAll<HTMLElement>(
    '.lightink-tab-host:not(.lightink-tab-host--reader)',
  );
  for (const host of Array.from(hosts)) {
    applyPaperCardClass(host, enabled);
  }
}

function setPaperCardEnabled(enabled: boolean): void {
  savePaperCardEnabled(syncableStorage, enabled);
  applyPaperCardToOpenHosts(enabled);
}

function resolvePortableBookIdForTab(tab: ReaderTabState | null): string | null {
  if (tab === null) return null;
  const meta = readerBookMetaByTabId.get(tab.id);
  if (isPortableBookId(meta?.bookId)) {
    return meta.bookId;
  }
  const targetId = libraryItemIdForTarget(tab.target);
  if (isPortableBookId(targetId)) {
    return targetId;
  }
  const alias = loadLibraryProgressAlias(syncableStorage, targetId);
  if (isPortableBookId(alias)) {
    return alias;
  }
  if (isPortableBookId(meta?.progressId)) {
    return meta.progressId;
  }
  return null;
}

function syncCompanionThemeTone(): void {
  if (companionNotes === null) return;
  const comicOpen = hostShowsComicReader(activeReaderTab()?.hostElement);
  const tone = comicOpen ? 'night' : loadReaderTheme(syncableStorage);
  companionNotes.setReaderThemeTone(tone);
}

function buildCurrentReaderLocationLinkMarkdown(): string | null {
  const tab = activeReaderTab();
  if (tab === null) return null;
  const state = tab.reader.state;
  if (state.phase !== 'ready') return null;

  const ext = tab.target.extension.toLowerCase();
  const pct = Math.round(Math.min(1, Math.max(0, state.progress)) * 100);
  const isEnglish = i18n.locale === 'en';
  let locator: Locator;
  let locationLabel: string;

  if (ext === '.pdf') {
    const page = Math.max(1, state.current || 1);
    locator = { format: 'pdf', page, quote: '' };
    locationLabel = isEnglish ? `Page ${page}` : `第 ${page} 页`;
  } else if (
    ext === '.cbz' ||
    ext === '.cbr' ||
    ext === '.cb7' ||
    ext === '.rar' ||
    ext === '.7z' ||
    state.comicMetadata !== undefined
  ) {
    const page = Math.max(1, state.current || 1);
    locator = { format: 'cbz', page };
    locationLabel = isEnglish ? `Page ${page}` : `第 ${page} 页`;
  } else {
    const chapterIndex = Math.max(0, (state.current || 1) - 1);
    const outline = tab.reader.getOutline();
    const matched =
      outline.find((item) => item.chapter === chapterIndex) ?? outline[chapterIndex];
    const chapterTitle =
      matched?.text?.trim() ||
      (isEnglish ? `Chapter ${chapterIndex + 1}` : `第 ${chapterIndex + 1} 章`);
    locator =
      ext === '.txt'
        ? {
            format: 'text',
            chapter: chapterIndex,
            start: 0,
            end: 0,
            quote: '',
            prefix: '',
            suffix: '',
          }
        : {
            format: 'flow',
            chapter: chapterIndex,
            start: 0,
            end: 0,
            quote: '',
            prefix: '',
            suffix: '',
          };
    locationLabel = chapterTitle;
  }

  const safeLabel = `${locationLabel} · ${pct}%`
    .replace(/[\r\n]+/g, ' ')
    .replace(/([\[\]])/g, '\\$1')
    .trim();
  const bookId = resolvePortableBookIdForTab(tab);
  const deepLink = encodeBookDeepLink(bookId, locator);
  return deepLink !== null ? `> [📖 ${safeLabel}](${deepLink})\n` : `> 📖 ${safeLabel}\n`;
}

function resolveCompanionBookContext(): { bookId: string; bookTitle: string } | null {
  const tab = activeReaderTab();
  if (tab === null) return null;
  const meta = readerBookMetaByTabId.get(tab.id);
  const bookTitle = sanitizeCompanionBookTitle(tab.reader.loadedTitle || meta?.bookTitle || tab.title);
  const bookId =
    resolvePortableBookIdForTab(tab) ??
    `reader-session:${tab.target.kind === 'remote' ? tab.target.itemId : tab.title}`;
  return { bookId, bookTitle };
}

companionNotes = createCompanionNotesController({
  mainRow: shell.mainRow,
  resizer: shell.companionResizer,
  pane: shell.companionPane,
  storage: window.localStorage,
  isAndroid: () => isAndroidApp,
  labels: () => ({
    title: i18n.t('companion.title'),
    narrowWindow: i18n.t('companion.narrowWindow'),
    autoCollapsed: i18n.t('companion.autoCollapsed'),
    noteTitle: (title) => i18n.t('companion.noteTitle', { title }),
    newNote: i18n.t('companion.newNote'),
    openExistingNote: i18n.t('companion.openExistingNote'),
    selectNote: i18n.t('companion.selectNote'),
    openFullEditor: i18n.t('companion.openFullEditor'),
    close: i18n.t('companion.close'),
    unsaved: i18n.t('companion.unsaved'),
    resize: i18n.t('companion.resize'),
    save: i18n.t('companion.save'),
    saved: i18n.t('companion.saved'),
    toolbar: i18n.t('companion.toolbar'),
    toolHeading: i18n.t('companion.tool.heading'),
    toolBold: i18n.t('companion.tool.bold'),
    boldPlaceholder: i18n.t('companion.tool.boldPlaceholder'),
    toolQuote: i18n.t('companion.tool.quote'),
    toolList: i18n.t('companion.tool.list'),
    toolTask: i18n.t('companion.tool.task'),
    taskPlaceholder: i18n.t('companion.tool.taskPlaceholder'),
    insertLocation: i18n.t('companion.tool.insertLocation'),
    insertLocationTitle: i18n.t('companion.tool.insertLocationTitle'),
    emptyPlaceholder: i18n.t('companion.placeholder'),
    wordCount: (count) =>
      count === 1
        ? i18n.t('companion.wordCountOne')
        : i18n.t('companion.wordCount', { n: String(count) }),
  }),
  listMarkdownTabs: () =>
    (manager?.tabList ?? [])
      .filter((t): t is MarkdownTabState => t.kind === 'markdown')
      .map((t) => {
        // Tab rendering is read-only, including while a source edit is syncing.
        return {
          id: t.id,
          title: t.title,
          filePath: t.filePath,
          dirty: t.dirty,
          markdown: (() => {
            try {
              return sourceViews.get(t.id)?.sourceText ?? t.editor.getMarkdown();
            } catch {
              return '';
            }
          })(),
        };
      }),
  createNoteTab: async (title) => {
    const tab = await manager.newTab('', { title, activate: false });
    return {
      id: tab.id,
      title: tab.title,
      filePath: tab.filePath,
      dirty: tab.dirty,
      markdown: tab.editor.getMarkdown(),
    };
  },
  openNotePath: async (path) => {
    const tab = await manager.openFile(path, { activate: false });
    if (tab === null) return null;
    commitSourceMode(tab.id);
    return {
      id: tab.id,
      title: tab.title,
      filePath: tab.filePath,
      dirty: tab.dirty,
      markdown: tab.editor.getMarkdown(),
    };
  },
  pickExistingNote: async () => {
    const tab = await manager.openFile(undefined, { activate: false });
    if (tab === null) return null;
    commitSourceMode(tab.id);
    return {
      id: tab.id,
      title: tab.title,
      filePath: tab.filePath,
      dirty: tab.dirty,
      markdown: tab.editor.getMarkdown(),
    };
  },
  syncTabMarkdown: (tabId, markdown) => {
    const tab = manager?.tabList.find(
      (candidate): candidate is MarkdownTabState =>
        candidate.kind === 'markdown' && candidate.id === tabId,
    );
    if (tab === undefined) return;
    if (tab.editor.getMarkdown() !== markdown) {
      tab.editor.setMarkdown(markdown);
    }
    sourceViews.get(tabId)?.syncFromExternal(markdown);
    manager.handleContentChanged(tabId);
  },
  mountEditor: async (container, options) => {
    const [engine] = await Promise.all([
      import('./editor/index.js'),
      warmEditorCompanionModules(),
    ]);
    return engine.mountEditor(container, {
      initialMarkdown: options.initialMarkdown,
      onContentChanged: options.onContentChanged,
      onLinkNavigate: options.onLinkNavigate,
      confirmLinkOpen: (href) =>
        showOpenLinkConfirm(document, href, {
          title: i18n.t('dialog.link.openTitle'),
          message: i18n.t('dialog.link.openMessage'),
          openLabel: i18n.t('dialog.open'),
          cancelLabel: i18n.t('dialog.cancel'),
        }),
    });
  },
  onLinkNavigate: (href) => handleLinkNavigation(href),
  onOpenInFullEditor: (tabId) => {
    const target = manager?.tabList.find((t) => t.id === tabId);
    if (target !== undefined) {
      manager.switchTab(tabId);
    }
    workspace.enterEditor();
  },
  onSaveTab: async (tabId) => {
    commitSourceMode(tabId);
    const ok = await manager.saveTab(tabId);
    if (!ok && companionNotes?.isOpen() === true && companionNotes.getActiveTabId() === tabId) {
      const updatedTab = manager.tabList.find(
        (candidate): candidate is MarkdownTabState =>
          candidate.kind === 'markdown' && candidate.id === tabId,
      );
      if (updatedTab !== undefined) {
        const md = updatedTab.editor.getMarkdown();
        sourceViews.get(tabId)?.syncFromExternal(md);
        companionNotes.reloadActiveTabContent(md);
      }
    }
    companionNotes?.refreshTabs();
    return ok;
  },
  onInsertCurrentLocation: () => buildCurrentReaderLocationLinkMarkdown(),
  onStateChange: (isOpen) => {
    if (isOpen) {
      syncCompanionThemeTone();
    }
    const active = activeReaderTab();
    for (const tab of manager?.tabList ?? []) {
      if (tab.kind === 'reader') {
        tab.reader.setCompanionActive?.(isOpen && tab === active);
      }
    }
    syncExternalChangePolling(isOpen);
  },
  onViewportRefresh: () => {
    activeReaderTab()?.reader.refreshViewport?.();
  },
  notify: (message, kind) => appToast(kind ?? 'info', message),
});
syncCompanionThemeTone();

function toggleCompanionForActiveBook(): void {
  if (companionNotes === null || !companionNotes.isSupported()) {
    return;
  }
  const ctx = resolveCompanionBookContext();
  if (ctx === null) return;
  syncCompanionThemeTone();
  void companionNotes.toggleForBook(ctx);
}

/**
 * Immersive chrome: unpinning hides menu + tabs; also fully hides the outline
 * so the writing surface is unobstructed. Pinning restores outline if we hid it.
 */
let outlineVisibilityBeforeImmersive: import('./outline/outline-view.js').OutlineVisibility | null =
  null;

function toggleChromePinnedWithOutline(): void {
  if (shell === undefined) {
    return;
  }
  const wasPinned = shell.isChromePinned();
  const nowPinned = shell.toggleChromePinned();
  if (!nowPinned && wasPinned) {
    // Enter immersive (unpinned): fully hide outline (not just rail).
    if (outline !== undefined && outline.visibility !== 'hidden') {
      outlineVisibilityBeforeImmersive = outline.visibility;
      outline.setVisibility('hidden');
    }
    scheduleReadingColumnSync();
    return;
  }
  if (nowPinned && outlineVisibilityBeforeImmersive !== null && outline !== undefined) {
    outline.setVisibility(outlineVisibilityBeforeImmersive);
    outlineVisibilityBeforeImmersive = null;
  }
  scheduleReadingColumnSync();
}

/** A background pull can arrive during a menu click or while reading. Rebuilding
 * unrelated controls discards focus, open menus and the current page position. */
function applySynchronizedPreferences(changed: ReadonlySet<string>): void {
  if (changed.has('lightink.theme') || changed.has('lightink.theme.customCss')) {
    themeService.refreshFromStorage();
  }
  if (changed.has('lightink.locale')) {
    const next = loadLocale(syncableStorage);
    if (i18n.locale !== next) {
      i18n.setLocale(next);
      refreshLocalizedSurfaces();
    }
  }
  if (changed.has('lightink.library.theme')) {
    const theme = loadLibraryTheme(syncableStorage);
    if (libraryView) applyLibraryTheme(libraryView.element, theme);
    document.dispatchEvent(new CustomEvent('lightink:library-theme', { detail: theme }));
  }
  if (changed.has('lightink.library.navCollapsed')) libraryView?.refreshNavigationPreference();
  if (changed.has('lightink.library.savedFilters.v1')) libraryView?.refreshSavedFilters();
  if (changed.has('lightink.fontScale')) fontScale.setScale(loadFontScale(syncableStorage));
  if (changed.has('lightink.reading.layout')) setReadingLayout(loadReadingLayout(syncableStorage));
  if (changed.has('lightink.reader.prefs')) {
    applyReaderPrefs(document.documentElement, loadReaderPrefs(syncableStorage));
  }
  if ([...changed].some((key) => key.startsWith('lightink.reader.') && !key.startsWith('lightink.reader.progress.'))) {
    shell.refreshReaderPreferences();
    for (const tab of manager.tabList) {
      if (tab.kind === 'reader') tab.reader.refreshPreferences?.();
    }
  }
  if (changed.has('lightink.autosave.enabled')) autosave?.setEnabled(loadAutosaveEnabled(syncableStorage));
  if (changed.has('lightink.statusBar.visible')) statusBar?.setVisible(loadStatusBarVisible(syncableStorage));
  if (changed.has('lightink.outlineWidth')) {
    outline?.setWidth(readStoredOutlineWidth(syncableStorage) ?? OUTLINE_WIDTH_DEFAULT);
  }
  if (changed.has('lightink.editorPaperCard')) {
    applyPaperCardToOpenHosts(resolvePaperCardEnabled(syncableStorage));
  }
  if (changed.has('lightink.chrome.pinned')) {
    const chrome = loadChromePinPrefs(syncableStorage);
    const pinned = chrome.menu && chrome.tabs;
    if (shell.isChromePinned() !== pinned) {
      shell.setChromePinned(pinned);
      if (!pinned && outline.visibility !== 'hidden') {
        outlineVisibilityBeforeImmersive = outline.visibility;
        outline.setVisibility('hidden');
      } else if (pinned && outlineVisibilityBeforeImmersive !== null) {
        outline.setVisibility(outlineVisibilityBeforeImmersive);
        outlineVisibilityBeforeImmersive = null;
      }
    }
  }
  syncNativeWindowChrome();
  scheduleReadingColumnSync();
}

/** Fullscreen also forces unpinned chrome + fully hidden outline for a clean canvas. */
async function enterOrExitFullscreen(): Promise<void> {
  const next = await toggleFullscreen();
  // Client title bar stays decorations:false. macOS keeps .titled traffic lights.
  if (shouldStripNativeTitleBarOnFullscreen(isMac)) {
    await setNativeTitleBar(false);
  }
  if (shell !== undefined) {
    shell.titlebar.hidden = next;
  }
  if (next) {
    if (shell !== undefined && shell.isChromePinned()) {
      shell.setChromePinned(false);
    }
    if (outline !== undefined && outline.visibility !== 'hidden') {
      outlineVisibilityBeforeImmersive = outline.visibility;
      outline.setVisibility('hidden');
    }
  } else if (outlineVisibilityBeforeImmersive !== null && outline !== undefined) {
    // Leaving fullscreen: restore prior outline mode if we hid it.
    // Keep chrome unpinned so user stays in writing mode unless they re-pin.
    outline.setVisibility(outlineVisibilityBeforeImmersive);
    outlineVisibilityBeforeImmersive = null;
  }
}

/** 关闭未保存标签的三选一确认（应用内主题化弹层，一次给出全部选择）。 */
async function confirmClose(tab: { title: string }): Promise<CloseChoice> {
  const choice = await showConfirmDialog(document, {
    title: i18n.t('dialog.closeTab.title'),
    message: i18n.t('dialog.closeTab.message', { title: tab.title }),
    buttons: [
      { id: 'save', label: i18n.t('dialog.save'), kind: 'primary' },
      { id: 'discard', label: i18n.t('dialog.discard'), kind: 'danger' },
      { id: 'cancel', label: i18n.t('dialog.cancel'), kind: 'plain' },
    ],
    cancelId: 'cancel',
  });
  if (choice === 'save') return 'save';
  if (choice === 'discard') return 'discard';
  return 'cancel';
}

function renderTabBar(): void {
  pruneSourceViews();
  pruneMarkdownAnnotations();
  if (companionNotes?.isOpen()) companionNotes.refreshTabs();
  for (const tab of manager.tabList) {
    if (tab.kind === 'markdown') {
      annotationHostFor(tab);
    }
  }
  shell.renderTabBar(manager.tabList, manager.activeTabId, {
    onSwitch: (id) => {
      const tab = manager.tabList.find((item) => item.id === id);
      manager.switchTab(id);
      if (tab?.kind === 'markdown') {
        applyMarkdownOpenSurface(workspace, isImmersiveMarkdownPlatform());
      } else if (tab?.kind === 'reader') {
        workspace.openBook();
        workspace.enterReader();
      }
    },
    onClose: (id) => {
      // 关闭前提交该标签的源码态编辑，避免 closeTab 保存分支写旧值/丢 textarea 编辑。
      commitSourceMode(id);
      void manager.closeTab(id).then(() => {
        if (
          workspace.mode === 'reader' &&
          workspace.hasOpenBook &&
          activeReaderTab() === null
        ) {
          workspace.returnToShelf();
        }
      });
    },
  });
  editorEmptyState?.sync(manager.tabList.length > 0);
  syncDocumentTitle();
  // markdown ↔ reader 切换时重建菜单（隐藏/显示「插入」与「标注」）。
  const kind = manager.activeTab?.kind ?? null;
  if (kind !== lastActiveMenuKind) {
    lastActiveMenuKind = kind;
    shell?.rebuildMenus();
  }
}

/** Window identity for immersive shell: active title + dirty without a permanent tab strip. */
function syncDocumentTitle(): void {
  const tab = manager.activeTab;
  document.title = formatDocumentTitle(
    tab === null ? null : { title: tab.title, dirty: tab.dirty },
  );
}

/** Cycle active tab without requiring the tab bar to be revealed. */
function cycleActiveTab(delta: 1 | -1): void {
  const tabs = manager.tabList;
  if (tabs.length === 0) {
    return;
  }
  const current = manager.activeTabId;
  const index = current === null ? 0 : Math.max(0, tabs.findIndex((t) => t.id === current));
  const next = tabs[(index + delta + tabs.length) % tabs.length];
  if (next !== undefined) {
    manager.switchTab(next.id);
    if (next.kind === 'markdown') {
      applyMarkdownOpenSurface(workspace, isImmersiveMarkdownPlatform());
    } else if (next.kind === 'reader') {
      workspace.openBook();
      workspace.enterReader();
    }
  }
}

/** 清理已关闭标签的 SourceView（宿主已由 detachHost 移除；dispose 释放残留监听器与 DOM）。 */
function pruneSourceViews(): void {
  const live = new Set(manager.tabList.map((t) => t.id));
  for (const [id, view] of [...sourceViews.entries()]) {
    if (!live.has(id)) {
      view.dispose();
      sourceViews.delete(id);
    }
  }
}

async function writeSyncedAnnotations(contentHash: string, json: string): Promise<void> {
  recordAnnotationCounts(contentHash, json);
  await invoke<void>('write_annotations', { contentHash, json });
  // Annotation records are independent fields. A failed sync-record write must
  // never make the local annotation save appear to fail.
  await syncRecordClient
    .writeRecord(`annotation:${contentHash}`, 'json', json)
    .catch(() => undefined);
  applicationStateSync?.schedule();
}

async function applySyncedAnnotations(records: readonly import('./sync/sync-client.js').SyncRecord[]): Promise<void> {
  for (const objectId of new Set(records.map((record) => record.objectId).filter((id) => id.startsWith('annotation:')))) {
    const hash = objectId.slice('annotation:'.length);
    if (!/^[0-9a-f]{16,64}$/i.test(hash)) continue;
    const record = currentSyncRecords(records, objectId).find((candidate) => candidate.field === 'json');
    if (record?.tombstone || typeof record?.value !== 'string') continue;
    // Record-level LWW merge instead of whole-file overwrite so local edits and
    // tombstones made after the last sync are not clobbered by a stale remote.
    const localJson = await invoke<string>('read_annotations', { contentHash: hash }).catch(() => '');
    const localAnnotations = parseAnnotations(localJson);
    const merged = mergeAnnotations(localAnnotations, parseAnnotations(record.value));
    const mergedJson = serializeAnnotations(merged);
    // 与规范化后的本地内容一致（含本地缺失且远端为空）则不落盘。
    if (mergedJson !== serializeAnnotations(localAnnotations)) {
      await invoke<void>('write_annotations', { contentHash: hash, json: mergedJson }).catch(() => undefined);
    }
  }
}

async function applyPortableOpdsSources(
  records: readonly import('./sync/sync-client.js').SyncRecord[],
): Promise<void> {
  const record = currentSyncRecords(records, 'app-state').find(
    (candidate) => candidate.field === 'lightink.opds.sources',
  );
  if (record === undefined || record.tombstone || typeof record.value !== 'string') return;
  let remote: PortableOpdsSource[];
  try {
    const parsed: unknown = JSON.parse(record.value);
    if (!Array.isArray(parsed)) return;
    remote = parsed.filter(
      (source): source is PortableOpdsSource =>
        typeof source === 'object' &&
        source !== null &&
        typeof (source as Record<string, unknown>).id === 'string' &&
        typeof (source as Record<string, unknown>).title === 'string' &&
        typeof (source as Record<string, unknown>).url === 'string' &&
        typeof (source as Record<string, unknown>).allowHttp === 'boolean',
    );
  } catch {
    return;
  }
  const local = await opdsClient.listSources().catch(() => []);
  const remoteIds = new Set(remote.map((source) => source.id));
  for (const source of local) {
    if (!remoteIds.has(source.id)) await opdsClient.removeSource(source.id).catch(() => undefined);
  }
  for (const source of remote) {
    const existing = local.find((candidate) => candidate.id === source.id);
    await opdsClient
      .addSource({
        id: source.id,
        title: source.title,
        url: source.url,
        allowHttp: source.allowHttp,
        // Keep a credential reference already present on this device, but
        // never serialize it into the portable record sent to another device.
        credentialRef: existing?.credentialRef,
      })
      .catch(() => undefined);
  }
}

function annotationHostFor(tab: MarkdownTabState): MarkdownAnnotationHost {
  let host = markdownAnnotations.get(tab.id);
  if (host === undefined) {
    host = requireMarkdownAnnotations().createMarkdownAnnotationHost(tab.hostElement, {
      t: (key, vars) => i18n.t(key, vars),
      getContentHash: (path) => invoke<string>('content_hash', { path }),
      readAnnotations: (contentHash) =>
        invoke<string>('read_annotations', { contentHash }).catch(() => ''),
      writeAnnotations: writeSyncedAnnotations,
      notify: (message) => {
        void showAppAlert(message);
      },
    });
    markdownAnnotations.set(tab.id, host);
  }
  host.syncIdentity(tab.filePath, tab.syntheticId);
  return host;
}

function pruneMarkdownAnnotations(): void {
  const live = new Set(manager.tabList.map((tab) => tab.id));
  for (const [id, host] of markdownAnnotations) {
    if (!live.has(id)) {
      host.destroy();
      markdownAnnotations.delete(id);
    }
  }
}

function activeAnnotationController(): {
  addBookmark(): void;
  addNote(): void;
  toggleSidebar(): void;
  isSidebarVisible(): boolean;
  isAnnotationEnabled(): boolean;
} | null {
  const reader = activeReaderTab();
  if (reader !== null) {
    return reader.reader;
  }
  const markdown = activeMarkdownTab();
  return markdown === null ? null : annotationHostFor(markdown);
}

// T3/R3：共享滚动容器 #lightink-editor-area——markdown 正文/源码的唯一样式滚动
// 元素（reader 视图 absolute inset:0 填充本槽位，自有分页，不滚动此容器）。
const editorScroller = shell.editorArea;
editorScroller.dataset.surface = 'markdown';

manager = new TabManager({
  formatUntitledTitle: (n) => i18n.t('app.untitled', { n: String(n) }),
  formatUntitledRestoredTitle: (n) => i18n.t('app.untitledRestored', { n: String(n) }),
  remoteImageLoadLabel: i18n.t('reader.remoteImageLoad'),
  imagePreviewLabel: i18n.t('editor.imagePreview'),
  imagePreviewCloseLabel: i18n.t('editor.imagePreviewClose'),
  imageAlignLabels: {
    left: i18n.t('editor.imageAlignLeft'),
    center: i18n.t('editor.imageAlignCenter'),
    right: i18n.t('editor.imageAlignRight'),
  },
  replaceExistingReader:
    isAndroidApp ||
    isTouchPrimary ||
    document.documentElement.hasAttribute('data-android') ||
    document.documentElement.hasAttribute('data-touch-primary'),
  // R4：打开/保存/另存失败的用户可见反馈。roundtrip 主文案由注入的 i18n 格式器
  // 生成（含路径），原始错误仅进 toast 的「技术详情」折叠区。TabManager 自身的
  // reportError（崩溃快照检测等内部噪音）不经此通道，仍走 console，避免刷屏。
  roundtrip: {
    ...defaultRoundtripDeps,
    formatOpenErrorMessage: (path) => i18n.t('error.fileOpenFailed', { path }),
    formatSaveErrorMessage: (path) => i18n.t('error.fileSaveFailed', { path }),
    formatSaveAsErrorMessage: (path) => i18n.t('error.fileSaveAsFailed', { path }),
    reportError: (message, error) => {
      // 只取 detail：主文案已由上方格式器本地化，title 不使用。
      const { detail } = friendlyError(error, {
        fallbackTitle: 'error.exportFailed',
        t: (key, vars) => i18n.t(key, vars),
      });
      appToast('error', message, detail);
    },
  },
  writeSnapshot: writeSynchronizedSnapshot,
  clearSnapshot: clearSynchronizedSnapshot,
  // R4 严格退出快照：本地崩溃快照必须确认落盘；untitled 的 documentClient
  // 草稿上传 best-effort（失败不阻断退出——本地快照即满足「现有崩溃恢复
  // 可找回的副本」，重启经 list_untitled_drafts/read_stale_snapshot 恢复）。
  writeSnapshotForExit: async (key, content) => {
    await writeCrashSnapshot(key, content);
    if (!isUntitledSnapshotKey(key)) {
      return;
    }
    try {
      const deviceId = await syncRecordClient.deviceId();
      const draft = await documentClient.saveDraft(
        undefined,
        key,
        deviceId,
        content,
        synchronizedDraftIdsByKey.get(key) ?? embeddedDraftId(key),
      );
      synchronizedDraftIdsByKey.set(key, draft.id);
      applicationStateSync?.schedule();
    } catch {
      // best-effort：同步草稿上传失败不影响退出判定。
    }
  },
  listUntitledDrafts: listRecoverableDrafts,
  // 按需加载编辑器引擎与伴生模块（入口包不静态引入 Milkdown/ProseMirror）。
  mountEditor: async (host, options) => {
    const [engine] = await Promise.all([
      import('./editor/index.js'),
      warmEditorCompanionModules(),
    ]);
    // Phone Markdown opens as a reader. Stay non-editable until 编辑, so the
    // touch format bar does not sit on comic, novel, or Markdown reading.
    return engine.mountEditor(host, {
      ...options,
      editable: isImmersiveMarkdownPlatform() ? false : options.editable,
    });
  },
  mountReader: async (host) => {
    host.classList.add('lightink-tab-host--reader');
    editorScroller.dataset.surface = 'reader';
    const { createReaderView } = await import('./reader/reader-view.js');
    const reader = createReaderView(host, {
      readBytes: readReaderBytes,
      readChunk: readReaderChunk,
      readSize: readReaderFileSize,
      t: (key, vars) => i18n.t(key, vars),
      getContentHash: (path) => invoke<string>('content_hash', { path }),
      readAnnotations: async (contentHash) => {
        const raw = await invoke<string>('read_annotations', { contentHash }).catch(() => '');
        if (raw !== '') recordAnnotationCounts(contentHash, raw);
        return raw;
      },
      writeAnnotations: (contentHash, json) =>
        writeSyncedAnnotations(contentHash, json),
      // R5：AI 助手按书对话历史（app_data_dir/assistant/<hash>.json，不同步）。
      readAssistantHistory: (contentHash) =>
        invoke<string>('assistant_read_history', { contentHash }).catch(() => ''),
      writeAssistantHistory: (contentHash, json) =>
        invoke<void>('assistant_write_history', { contentHash, json }).catch(() => undefined),
      clearAssistantHistory: (contentHash) =>
        invoke<void>('assistant_clear_history', { contentHash }).catch(() => undefined),
      notifyPosition: (message) => appToast('warning', message),
      notify: (message) => {
        void showAppAlert(message);
      },
      requestArchivePassword: ({ displayName, retry }) =>
        showArchivePasswordDialog(document, {
          displayName,
          retry,
          t: (key, vars) => i18n.t(key, vars),
        }),
      onComicMetadata: async (target, metadata) => {
        await libraryClient.updateComicMetadata(libraryItemIdForTarget(target), {
          series: metadata.series,
          number: metadata.number,
          volume: metadata.volume,
          pageCount: metadata.pageCount,
          readingDirection: metadata.readingDirection,
          coverPage: metadata.coverPage,
        });
        applicationStateSync?.schedule();
      },
      onProgressBound: bindOpenedBookProgress,
      progressStorage: syncableStorage,
      preferenceStorage: syncableStorage,
      onReturnToShelf: () => workspace.returnToShelf(),
      bookId: () => {
        const owner = manager?.tabList.find(
          (candidate): candidate is ReaderTabState =>
            candidate.kind === 'reader' && candidate.reader === reader,
        ) ?? activeReaderTab();
        return resolvePortableBookIdForTab(owner);
      },
      isCompanionActive: () => companionNotes?.isOpen() === true,
      ...(isAndroidApp
        ? {}
        : {
            onToggleCompanion: () => toggleCompanionForActiveBook(),
          }),
      onOpenSettings: () => {
        void openUnifiedSettings();
      },
      onInsertCompanionQuote: (payload) => {
        companionNotes?.insertQuote(payload.markdown);
      },
      // R5：标注导出——annotation-export 编排，save 对话框 + writeFile 原子写
      // （与 createExportDeps 同通道）；空态/成功走非阻断提示，失败走统一上报。
      exportAnnotations: async (request) => {
        try {
          const { outputAnnotations } = await import('./reader/annotation-output.js');
          await outputAnnotations(request, {
            createDraft: isAndroidApp ? undefined : async (text) => {
              const draft = await manager.newTab(text, { unsaved: true });
              workspace.enterEditor();
              draft.editor.focus();
            },
            t: (key, vars) => i18n.t(key, vars),
            showSaveDialog: async (defaultPath) => {
              const selected = await save({
                defaultPath,
                filters: [
                  { name: 'Markdown', extensions: ['md'] },
                  { name: 'All Files', extensions: ['*'] },
                ],
              });
              return typeof selected === 'string' ? selected : null;
            },
            writeFile,
            notify: (message) => appToast('success', message),
            reportError: reportExportError,
          });
        } catch (error) {
          reportExportError(i18n.t('annotation.export.failed'), error);
        }
      },
    });
    reader.subscribeState(() => {
      const active = manager?.activeTab;
      if (active?.kind === 'reader' && active.reader === reader) {
        statusBar?.refresh(getActiveStatusSnapshot);
        outline?.refreshNow();
      }
    });
    const chrome = reader.getChrome?.() ?? null;
    if (
      chrome !== null &&
      shouldAttachReaderConcealBar({
        concealEnabled: concealClient.isConcealActive(),
        android: isAndroidApp,
        surface: 'reader',
      })
    ) {
      attachReaderConcealBar(chrome);
    }
    return reader;
  },
  createHostElement: (tabId) => {
    const el = document.createElement('div');
    el.className = 'lightink-tab-host';
    el.id = `lightink-panel-${tabId}`;
    el.dataset.tabId = tabId;
    el.setAttribute('role', 'tabpanel');
    el.setAttribute('aria-labelledby', `lightink-tab-${tabId}`);
    return el;
  },
  attachHost: (el) => {
    shell.editorArea.appendChild(el);
  },
  detachHost: (el) => {
    el.remove();
  },
  confirmClose,
  promptRestore: async (path) =>
    (await showConfirmDialog(document, {
      title: i18n.t('dialog.crash.title'),
      // 未命名草稿的快照键是内部标识（untitled-…），不应展示给用户；改用友好文案。
      message: isUntitledSnapshotKey(path)
        ? i18n.t('dialog.crash.messageUntitled')
        : i18n.t('dialog.crash.message', { path }),
      buttons: [
        { id: 'restore', label: i18n.t('dialog.crash.restore'), kind: 'primary' },
        { id: 'skip', label: i18n.t('dialog.crash.skip'), kind: 'plain' },
      ],
      cancelId: 'skip',
    })) === 'restore',
  // R13：未脏文件检测到磁盘更新（提示「可重新加载」）。
  confirmExternalReload: async (tab) =>
    (await showConfirmDialog(document, {
      title: i18n.t('dialog.externalReload.title'),
      message: i18n.t('dialog.externalReload.message', { title: tab.title }),
      buttons: [
        { id: 'reload', label: i18n.t('dialog.externalReload.reload'), kind: 'primary' },
        { id: 'ignore', label: i18n.t('dialog.externalReload.ignore'), kind: 'plain' },
      ],
      cancelId: 'ignore',
    })) === 'reload'
      ? 'reload'
      : 'ignore',
  // R13：已脏文件 / 保存前检测到外部冲突（保留内存 / 重新加载 / 覆盖磁盘）。
  confirmExternalConflict: async (tab) => {
    const choice = await showConfirmDialog(document, {
      title: i18n.t('dialog.externalConflict.title'),
      message: i18n.t('dialog.externalConflict.message', { title: tab.title }),
      buttons: [
        { id: 'keep', label: i18n.t('dialog.externalConflict.keep'), kind: 'primary' },
        { id: 'reload', label: i18n.t('dialog.externalConflict.reload'), kind: 'plain' },
        { id: 'overwrite', label: i18n.t('dialog.externalConflict.overwrite'), kind: 'danger' },
      ],
      cancelId: 'keep',
    });
    if (choice === 'reload') return 'reload';
    if (choice === 'overwrite') return 'overwrite';
    return 'keep';
  },
  onTabsChanged: renderTabBar,
  // T3/R3：切换完成后恢复目标 markdown 标签的滚动位置（reader 自有分页跳过）。
  onTabSwitched: () => {
    const tab = manager?.activeTab ?? null;
    if (findOwner && findOwner.id !== tab?.id) findPanel?.close();
    if (tab?.kind === 'markdown') lastWritingTabId = tab.id;
    if (focusWriting && !manager.tabList.some((item) => item.kind === 'markdown')) {
      focusWriting = false;
      shell.setFocusWriting(false);
      statusBar?.setFocusWriting(false);
    }
    // R3：文档身份变化即销毁编辑器助手会话（含流式中止，不跨文档写历史）。
    editorAssistant?.syncDocument();
    editorScroller.dataset.surface = tab?.kind === 'reader' ? 'reader' : 'markdown';
    syncEditorPanePaperTheme();
    // R7×多 reader 标签：活动 chrome 可能换了实例，重驱接管态与 zones。
    concealController?.notifyZonesStale();
    syncOpenReaderConcealBars();
    // reader 覆盖层（侧栏/搜索面板）portal 到共享 chrome，不随标签宿主隐藏——
    // 逐个 reader 标签同步可见性，防止残留在别的标签上。
    const companionOpen = companionNotes?.isOpen() === true;
    for (const item of manager.tabList) {
      if (item.kind === 'reader') {
        item.reader.setTabActive(item === tab);
        item.reader.setCompanionActive?.(companionOpen && item === tab);
      }
    }
    if (tab === null) {
      statusBar?.refresh(getActiveStatusSnapshot);
      outline?.refreshNow();
      syncNativeWindowChrome();
      return;
    }
    if (tab.kind === 'reader') {
      applyReaderDocumentLayout(
        document.documentElement,
        workspace.mode,
        loadReaderLayout(syncableStorage),
        readingLayout,
      );
      if (companionOpen) {
        syncCompanionThemeTone();
        tab.reader.setCompanionActive?.(true);
        tab.reader.refreshViewport?.();
      }
      tab.reader.restoreReadingProgress?.();
      syncNativeWindowChrome();
      return;
    }
    if (tab.kind === 'markdown') {
      // Comic/PDF leave html[data-reading-layout=paginated]. Stamp the
      // editor scroll key without flipping workspaceMode to editor.
      applyMarkdownDocumentLayout(document.documentElement, readingLayout);
      syncReadingColumns();
      editorScroller.scrollTop = manager.getScrollPosition(tab.id);
      scheduleOutlineLocationSync();
      // Switching or closing a tab replaces the focused tab button. Resume typing
      // unless the tab strip, a dialog or another control took focus intentionally.
      queueMicrotask(() => {
        if (workspace.surface !== 'editor' || manager?.activeTab !== tab ||
            document.activeElement !== document.body || hasActiveModalOverlay()) return;
        const source = activeSourceTextarea();
        if (source) source.focus({ preventScroll: true });
        else activeFindView()?.focus();
      });
    }
    syncMarkdownReaderChrome();
    if (tab.kind === 'markdown') findPanel?.setEditable(tab.editor.isEditable());
    syncNativeWindowChrome();
  },
  // T4/R2：编辑器内点折叠三角切换后，立即刷新大纲的折叠标记态。
  onFoldChanged: () => {
    outline.refreshNow();
  },
  onActiveContentChanged: () => {
    outline.scheduleRefresh();
    // T5/R3：状态栏防抖刷新（内部在隐藏时短路不渲染）。
    statusBar.scheduleUpdate(getActiveStatusSnapshot);
    // 查找面板打开时：内容编辑后同步命中计数（WYSIWYG 插件已重算 decoration，
    // 源码模式需重收 matches；都不强制跳回首命中）。
    refreshFindOnContentChange();
  },
  onSaveStatusChanged: (tabId) => {
    if (manager?.activeTabId === tabId) {
      statusBar?.refresh(getActiveStatusSnapshot);
    }
  },
  onFileOpened: (filePath) => {
    void persistRecentMutation('add_recent', { path: filePath });
    const opened = manager?.tabList.find(
      (candidate) => candidate.kind === 'markdown' && candidate.filePath === filePath,
    );
    if (opened?.kind === 'markdown' && opened.managedDocumentId !== undefined) {
      rememberManagedRecent(opened.managedDocumentId);
    }
  },
  onFileSaved: (filePath, content) => {
    // R13：每次成功保存自动生成一份版本快照。
    void invoke('create_version', { filePath, content }).catch(() => undefined);
    const tab = manager.tabList.find((item) => item.kind === 'markdown' && item.filePath === filePath);
    if (tab !== undefined && tab.kind === 'markdown') {
      markdownAnnotations.get(tab.id)?.syncIdentity(tab.filePath, tab.syntheticId);
    }
  },
  onManagedDocumentSaved: (documentId, content) => {
    void syncRecordClient
      .deviceId()
      .then((deviceId) => documentClient.createVersion(documentId, content, deviceId))
      .catch(() => undefined);
    applicationStateSync?.schedule();
  },
  onLinkNavigate: (href) => handleLinkNavigation(href),
  // R13：轮询发现活动文件被删/不可读时的一次性可见提示（TabManager 按不可读期去重）。
  notifyExternalUnreadable: (tab) => {
    void showAppAlert(
      i18n.t('file.externalUnreadable', { path: tab.filePath ?? tab.title }),
    );
  },
  confirmLinkOpen: (href) =>
    showOpenLinkConfirm(document, href, {
      title: i18n.t('dialog.link.openTitle'),
      message: i18n.t('dialog.link.openMessage'),
      openLabel: i18n.t('dialog.open'),
      cancelLabel: i18n.t('dialog.cancel'),
    }),
});

let outlineScrollSyncRaf = 0;
function scheduleOutlineLocationSync(): void {
  if (outline === undefined || outlineScrollSyncRaf !== 0) return;
  outlineScrollSyncRaf = window.requestAnimationFrame(() => {
    outlineScrollSyncRaf = 0;
    outline?.syncLocation();
  });
}

// T3/R3：实时记录活动标签的滚动位置到其 TabState.scrollTop。共享容器只有一个，
// 故 markdown 标签的滚动需逐事件回写当前活动标签；切换时由 onTabSwitched 恢复
// 目标标签的存储值（reader 不滚动此容器，活动 reader 时此处 scrollTop 恒 0）。
editorScroller.addEventListener(
  'scroll',
  () => {
    const m = manager;
    if (m === undefined) {
      return;
    }
    const id = m.activeTabId;
    if (id !== null && workspace.surface !== 'shelf') {
      m.recordScrollPosition(id, editorScroller.scrollTop);
    }
    scheduleOutlineLocationSync();
  },
  { passive: true },
);

// Format toolbar / context menu: themed link editor (text + href).
setFormatToolbarLinkEditor(editLink);

// Slash `/image` uses the same file-picker path as Insert → Image.
setSlashImageHandler(() => insertImageFromFile());


// T7：大纲侧栏。闭包读取活动标签的宿主/markdown；刷新由 TabManager 的
// onActiveContentChanged 回调防抖驱动（切换标签/活动标签内容变化）。
outline = createOutlineView({
  storage: syncableStorage,
  inSourceMode: () => activeSourceTextarea() !== null,
  onRequestClose: () => outlinePanel?.close(true) ?? false,
  onJump: () => outlinePanel?.close(true),
  jumpToSourceHeading: (anchor) => {
    const ta = activeSourceTextarea();
    if (!ta) return;
    const offset = headingSourceOffset(ta.value, anchor);
    if (offset === undefined) return;
    ta.focus({ preventScroll: true });
    requireFindReplace().showSourceMatch(ta, { start: offset, end: offset }, true);
    if (offset === 0) editorScroller.scrollTop = 0;
    scheduleOutlineLocationSync();
  },
  getActiveHost: () => manager.activeTab?.hostElement ?? null,
  getActiveMarkdown: () => {
    const tab = activeMarkdownTab();
    if (tab === null) {
      return null;
    }
    try {
      return activeSourceTextarea()?.value ?? tab.editor.getMarkdown();
    } catch {
      return null;
    }
  },
  getActiveReaderOutline: () => {
    const tab = activeReaderTab();
    return tab === null ? null : tab.reader.getOutline();
  },
  jumpToReaderOutlineItem: (item) => {
    activeReaderTab()?.reader.jumpToOutlineItem(item);
  },
  getActiveLocation: () => {
    const readerTab = activeReaderTab();
    if (readerTab !== null) {
      return outlineLocationFromReader(readerTab.reader.state);
    }
    const mdTab = activeMarkdownTab();
    if (mdTab === null) {
      return {};
    }
    const source = sourceViews.get(mdTab.id);
    if (source?.isSourceMode === true) {
      const ta = mdTab.hostElement.querySelector<HTMLTextAreaElement>(
        'textarea.lightink-source-editor',
      );
      if (ta !== null) {
        const cursor = cursorPositionFromOffset(ta.value,
          ta.selectionDirection === 'backward' ? ta.selectionStart : ta.selectionEnd);
        const anchor = resolveActiveHeadingAnchorByLine(ta.value, cursor.line);
        return anchor === undefined ? {} : { anchor };
      }
    }
    const headings = Array.from(
      mdTab.hostElement.querySelectorAll<HTMLElement>('.ProseMirror :is(h1,h2,h3,h4,h5,h6)'),
    );
    if (headings.length === 0) {
      return {};
    }
    const scrollerRect = editorScroller.getBoundingClientRect();
    const threshold = scrollerRect.top + Math.min(104, Math.max(64, scrollerRect.height * 0.18));
    const tops = headings.map((el) =>
      el.offsetParent === null ? null : el.getBoundingClientRect().top,
    );
    const atEnd = editorScroller.scrollTop > 1 &&
      editorScroller.scrollHeight - editorScroller.scrollTop - editorScroller.clientHeight < 2;
    const anchor = resolveActiveHeadingAnchorByTops(tops, atEnd ? scrollerRect.bottom : threshold);
    return anchor === undefined ? {} : { anchor };
  },
  // T4/R2：大纲↔编辑器折叠双向联动（序号口径与 buildOutline anchor 一致）。
  getFoldedOrdinals: () => activeMarkdownTab()?.editor.getFoldedOrdinals() ?? [],
  toggleFoldAtOrdinal: (ordinal) => {
    activeMarkdownTab()?.editor.toggleFoldAtOrdinal(ordinal);
  },
  t: (key) => i18n.t(key),
  onVisibilityChange: () => {
    outlinePanel?.sync();
    scheduleOutlineLocationSync();
    scheduleReadingColumnSync();
  },
});
shell.outlineSidebar.appendChild(outline.root);
outlinePanel = bindOutlinePanel(outline, shell.outlineSidebar, shell.outlineButton);

editorEmptyState = createEditorEmptyState(shell.editorArea, {
  labels: () => ({
    title: i18n.t('editor.empty.title'),
    hint: i18n.t('editor.empty.hint'),
    newDoc: i18n.t('file.new'),
    newShortcut: formatShortcutLabel('Ctrl+N', isMac),
    openDoc: i18n.t('file.open'),
    openShortcut: formatShortcutLabel('Ctrl+O', isMac),
    recentHeading: i18n.t('editor.empty.recent'),
  }),
  onNew: () => void manager.newTab(),
  onOpen: () => void openViaDialog(),
  listRecents: () =>
    isTauriRuntime() ? invoke<string[]>('list_recents').catch(() => []) : Promise.resolve([]),
  onOpenRecent: (path) => {
    void openPathByKind(path).then(async (tab) => {
      if (tab === null) {
        const removed = await persistRecentMutation('remove_recent', { path });
        void showAppAlert(
          `${i18n.t('error.openFile', { path })}${
            removed ? ` ${i18n.t('error.recentRemoved')}` : ''
          }`,
        );
        editorEmptyState?.sync(manager.tabList.length > 0);
      }
    });
  },
});

// Document status bar: hidden by default. Content and cursor updates are
// debounced; save/conflict transitions refresh immediately.
// 标签闭包现读 locale，语言切换后下次刷新即用新文案。
statusBar = createStatusBar(document, shell.statusBarHost, {
  storage: syncableStorage,
  onToggleMode: () => toggleActiveSourceMode(),
  onSaveClick: () => {
    commitActiveSourceMode();
    void manager.saveActiveTab();
  },
  labels: () => ({
    words: i18n.t('status.words'),
    characters: i18n.t('status.characters'),
    selected: i18n.t('status.selected'),
    readingTime: (min) => i18n.t('status.readingTime', { min: String(min) }),
    mode: {
      wysiwyg: i18n.t('status.mode.wysiwyg'),
      source: i18n.t('status.mode.source'),
      toggleTitle: i18n.t('status.mode.toggleTitle', {
        shortcut: formatShortcutLabel('Ctrl+/', isMac),
      }),
    },
    saveClickHint: i18n.t('status.save.clickHint', {
      shortcut: formatShortcutLabel('Ctrl+S', isMac),
    }),
    line: i18n.t('status.line'),
    column: i18n.t('status.column'),
    encoding: i18n.t('status.encoding'),
    save: {
      saved: i18n.t('status.save.saved'),
      dirty: i18n.t('status.save.dirty'),
      saving: i18n.t('status.save.saving'),
      error: i18n.t('status.save.error'),
      conflict: i18n.t('status.save.conflict'),
    },
    reader: {
      phase: {
        empty: i18n.t('status.reader.empty'),
        loading: i18n.t('status.reader.loading'),
        ready: i18n.t('status.reader.ready'),
        cancelled: i18n.t('status.reader.cancelled'),
        error: i18n.t('status.reader.error'),
        destroyed: i18n.t('status.reader.destroyed'),
      },
      page: i18n.t('status.reader.page'),
      chapter: i18n.t('status.reader.chapter'),
      progress: i18n.t('status.reader.progress'),
      zoom: i18n.t('status.reader.zoom'),
    },
  }),
});

type PortableOpdsSource = {
  id: string;
  title: string;
  url: string;
  allowHttp: boolean;
  createdAt: number;
  updatedAt: number;
};

async function persistPortableOpdsSources(): Promise<void> {
  const sources = await opdsClient.listSources();
  const portable: PortableOpdsSource[] = sources.map((source) => ({
    id: source.id,
    title: source.title,
    url: source.url,
    allowHttp: source.allowHttp,
    createdAt: source.createdAt,
    updatedAt: source.updatedAt,
  }));
  syncableStorage.setItem('lightink.opds.sources', JSON.stringify(portable));
}

const syncedOpdsClient = {
  addSource: async (input: Parameters<typeof opdsClient.addSource>[0]) => {
    const source = await opdsClient.addSource(input);
    await persistPortableOpdsSources().catch(() => undefined);
    return source;
  },
  listSources: () => opdsClient.listSources(),
  removeSource: async (sourceId: string) => {
    await opdsClient.removeSource(sourceId);
    await persistPortableOpdsSources().catch(() => undefined);
  },
  browse: (sourceId: string, url?: string) => opdsClient.browse(sourceId, url),
  search: (sourceId: string, query: string) => opdsClient.search(sourceId, query),
};

/**
 * 整本翻译编排器（R4，ADR-5）：书架详情与阅读器 chrome 入口共享的 app 级
 * 单例。懒创建（动态 import，首屏 bundle 不含 zip.js 重组器）；对话框与
 * 提示经应用壳注入，断点/网络全走 Rust book_translation_* 命令。
 */
type BookTranslationControllerInstance =
  import('./library/book-translation/controller.js').BookTranslationController;

let bookTranslationController: BookTranslationControllerInstance | undefined;
let bookTranslationControllerPromise: Promise<BookTranslationControllerInstance> | undefined;

function ensureBookTranslationController(): Promise<BookTranslationControllerInstance> {
  if (bookTranslationControllerPromise === undefined) {
    bookTranslationControllerPromise = (async () => {
      const { createTauriBookTranslationDeps, createBookTranslationController } = await import(
        './library/book-translation/index.js'
      );
      const controller = createBookTranslationController(
        createTauriBookTranslationDeps({
          getLocale: () => i18n.locale,
          t: (key, vars) => i18n.t(key, vars),
          confirmStart: async (estimate) => {
            const choice = await showConfirmDialog(document, {
              title: i18n.t('library.translate.confirmTitle'),
              message: i18n.t('library.translate.confirmMessage', {
                title: estimate.title,
                lang: estimate.targetLang,
                chars: estimate.sourceChars.toLocaleString(),
                chunks: String(estimate.totalChunks),
                pending: String(estimate.pendingChunks),
                inputChars: estimate.estInputChars.toLocaleString(),
                outputChars: estimate.estOutputChars.toLocaleString(),
                requests: String(estimate.pendingChunks),
              }),
              buttons: [
                {
                  id: 'start',
                  label: i18n.t('library.translate.start'),
                  kind: 'primary',
                },
                { id: 'cancel', label: i18n.t('dialog.cancel'), kind: 'plain' },
              ],
              cancelId: 'cancel',
            });
            return choice === 'start';
          },
          notify: (message) => {
            void showAppAlert(message);
          },
          openManageAi: () => {
            document.dispatchEvent(new CustomEvent('lightink:open-manage'));
          },
          onImported: () => {
            // 译本入库（受管新条目）：刷新书架列表让其出现。
            void libraryView?.refresh();
          },
        }),
      );
      bookTranslationController = controller;
      return controller;
    })();
    bookTranslationControllerPromise.catch(() => {
      // 创建失败不缓存失败态：下次入口重试。
      bookTranslationControllerPromise = undefined;
    });
  }
  return bookTranslationControllerPromise;
}

/**
 * 书架（封面墙）按需创建：首次进入 shelf 表面时才构建并挂到编辑区。
 * 以 Markdown 关联/CLI 启动、从未点「阅读/书架」的进程不会创建它；
 * 一旦创建即常驻，切编辑器只隐藏不销毁。
 */
function ensureLibraryView(): LibraryView {
  if (libraryView !== undefined) {
    return libraryView;
  }
  libraryView = createLibraryView(shell.editorArea, {
    opds: syncedOpdsClient,
    library: libraryClient,
    getLocale: () => i18n.locale,
    getProgress: bindLibraryProgress(syncableStorage),
    // R6：Android 不接线编辑器入口——书架 manage 面板「编辑」按钮与
    // travel 按钮迁移同时缺席（library-view 以 deps 缺省抑制渲染）。
    ...(isAndroidApp
      ? {}
      : {
          workspaceTravel: shell.enterEditorButton,
          onEnterEditor: () => workspace.enterEditor(),
          // 摸鱼设置段（R12：Android 不注入 → manage 面板整段不渲染）。
          concealManage: concealManageDeps,
        }),
    // R3：桌面、Android 与触屏手机共用 LibraryView 的书库助手打开任务流。
    onOpenAssistant: () => ensureShelfAssistant().open(),
    onToggleShelfTheme: () => applyShelfTheme(nextToggledShelfTheme(loadLibraryTheme(syncableStorage))),
    // R6：书架顶栏命令面板入口（与 Ctrl+Shift+P 共用）。
    onOpenCommandPalette: () => openCommandPalette('commands'),
    formatShortcut: (combo) => formatShortcutLabel(combo, isMac),
    webdavSource: webDavSourceClient,
    // R7：通用书源管理（添加/编辑/导入/导出/启停/自检/搜索），入口在 sources 分区。
    bookSources: bookSourceClient,
    onOpenSyncPanel: openWebDavSyncPanel,
    themeStorage: syncableStorage,
    readerPrefsStorage: syncableStorage,
    // R4：手动改阅读状态必须经 SyncableStorage 边界写入，才能触发 onChange、
    // 进入 dirtyKeys 并调度同步；缺省会回退裸 window.localStorage 断开同步。
    progressStorage: syncableStorage,
    enrichLocalItem: enrichLocalLibraryItem,
    onOpen: openLibraryItem,
    onCache: cacheLibraryItem,
    onDownload: async (item, signal) => {
      throwIfOperationAborted(signal);
      const path = await syncRecordClient.downloadBook(item.id);
      throwIfOperationAborted(signal);
      return path;
    },
    onImportLocal: importLocalLibraryItem,
    onLocalChange: () => applicationStateSync?.schedule(),
    notify: (message, kind, detail) => {
      // R4：书库提示为非阻塞 toast（错误/警告带可展开技术详情）。
      appToast(kind ?? 'info', message, detail);
    },
    confirmGroupDelete: async (_group, message) =>
      (await showConfirmDialog(document, {
        title: i18n.t('app.name'),
        message,
        buttons: [
          { id: 'delete', label: i18n.t('dialog.delete'), kind: 'danger' },
          { id: 'cancel', label: i18n.t('dialog.cancel'), kind: 'plain' },
        ],
        cancelId: 'cancel',
      })) === 'delete',
    onVisibilityChange: onLibraryVisibilityChange,
    // R4：整本翻译编排器（详情入口 + 进度区）。getter 保证懒装载完成后
    // 下次渲染即可见；装载在书架创建时一并触发。
    get bookTranslation() {
      return bookTranslationController ?? undefined;
    },
    // R2：统一设置中心全部回调（通用/外观/编辑/更新与关于/原路返回/Android 裁剪）。
    isAndroid: () => isAndroidApp,
    onSettingsBack: () => returnFromUnifiedSettings(),
    settingsGeneral: {
      getLocale: () => i18n.locale,
      setLocale: (locale) => {
        i18n.setLocale(locale);
        refreshLocalizedSurfaces(false);
      },
      getStartupSurface: () => generalPrefs.startupSurface,
      setStartupSurface: (surface) => {
        generalPrefs = saveGeneralPrefs(
          window.localStorage,
          { ...generalPrefs, startupSurface: surface },
          { mobile: isAndroidApp },
        );
      },
      getCloseToTray: () => generalPrefs.closeToTray,
      setCloseToTray: (enabled) => {
        generalPrefs = saveGeneralPrefs(
          window.localStorage,
          { ...generalPrefs, closeToTray: enabled },
          { mobile: isAndroidApp },
        );
        void syncTrayLifecycle();
      },
    },
    settingsAppearance: {
      getEditorTheme: () => themeService.currentThemeId,
      setEditorTheme: (themeId) => themeService.apply(themeId),
      getReaderTheme: () => loadReaderTheme(syncableStorage),
      setReaderTheme: (themeId) => applyReaderPaperTheme(themeId),
    },
    settingsEditor: {
      getPaperCard: () => resolvePaperCardEnabled(syncableStorage),
      setPaperCard: (enabled) => setPaperCardEnabled(enabled),
      getAutosave: () => autosave?.isEnabled() === true,
      setAutosave: (enabled) => autosave?.setEnabled(enabled),
      getDefaultOutline: () => outline?.visibility === 'expanded',
      setDefaultOutline: (enabled) => outline?.setVisibility(enabled ? 'expanded' : 'hidden'),
    },
    settingsUpdates: {
      getVersion: () => resolveAppVersion(),
      getAutoCheck: () => updateService.getState().autoCheck,
      setAutoCheck: (enabled) => updateService.setAutoCheck(enabled),
      onCheckUpdates: async (): Promise<SettingsUpdateCheckResult> => {
        const res = await updateService.checkForUpdates({ source: 'manual' });
        if (res.kind === 'available') {
          return {
            status: 'available',
            latestVersion: res.update.version,
            onOpenUpdate: () => openUpdateDetailsDialog(res.update),
          };
        }
        if (res.kind === 'error') {
          return { status: 'error', message: res.message };
        }
        return {
          status: 'up-to-date',
          latestVersion: res.kind === 'up-to-date' ? res.latestVersion : undefined,
        };
      },
      onOpenHomepage: () => {
        void invoke('open_in_browser', { url: PROJECT_REPOSITORY_URL }).catch(() => undefined);
      },
      onOpenAbout: () => {
        document.dispatchEvent(new CustomEvent(OPEN_ABOUT_EVENT));
      },
      onOpenCheatsheet: () => shell.openCheatsheet(),
      onOpenHelpGuide: () => {
        document.dispatchEvent(new CustomEvent(OPEN_HELP_GUIDE_EVENT));
      },
      onOpenOnboarding: () => {
        document.dispatchEvent(new CustomEvent(OPEN_ONBOARDING_EVENT));
      },
    },
    // R4/R8：今日阅读时长、标注/书签汇总与作品详情直达标注面板。
    getBookTodayReadingMs: (item) => {
      const alias = loadLibraryProgressAlias(syncableStorage, item.id);
      const ids = [item.id, alias ?? '', item.blobHash ?? '', item.localPath ?? ''].filter(
        (id) => id !== '',
      );
      return getTodayReadingMs(syncableStorage, ids);
    },
    getBookAnnotationSummary: (item) => {
      const alias = loadLibraryProgressAlias(syncableStorage, item.id);
      for (const candidate of [alias, item.blobHash, item.id]) {
        if (candidate != null && candidate !== '') {
          const hit = bookAnnotationCounts.get(candidate);
          if (hit !== undefined) {
            return hit;
          }
        }
      }
      // Lazy non-blocking hydration from persisted annotation store when a valid 16-hex contentHash is known.
      const hashCandidate =
        (alias != null && ANNOTATION_CONTENT_HASH_RE.test(alias) ? alias : null) ??
        (item.blobHash != null && ANNOTATION_CONTENT_HASH_RE.test(item.blobHash) ? item.blobHash : null);
      if (
        hashCandidate !== null &&
        !bookAnnotationHydrating.has(hashCandidate) &&
        !bookAnnotationHydrateFailed.has(hashCandidate) &&
        isTauriRuntime()
      ) {
        bookAnnotationHydrating.add(hashCandidate);
        const itemId = item.id;
        void invoke<string>('read_annotations', { contentHash: hashCandidate })
          .then((raw) => {
            if (bookAnnotationCounts.has(hashCandidate)) {
              return;
            }
            if (raw !== '') {
              recordAnnotationCounts(hashCandidate, raw);
              const counts = bookAnnotationCounts.get(hashCandidate);
              if (counts !== undefined && (counts.annotations > 0 || counts.bookmarks > 0)) {
                libraryView?.refreshDetail?.(itemId);
              }
            } else {
              bookAnnotationCounts.set(hashCandidate, { annotations: 0, bookmarks: 0 });
            }
          })
          .catch(() => {
            bookAnnotationHydrateFailed.add(hashCandidate);
          })
          .finally(() => {
            bookAnnotationHydrating.delete(hashCandidate);
          });
      }
      return null;
    },
    onOpenBookAnnotations: (item) => {
      void openLibraryItem({ item })
        .then(() => {
          const tab = activeReaderTab();
          if (tab !== null && !tab.reader.isSidebarVisible()) {
            tab.reader.toggleSidebar();
          }
        })
        .catch((error: unknown) => {
          appToast('error', localizedReaderError(error));
        });
    },
  });
  // 入口可用性依赖编排器；创建完成后刷新一次详情让入口出现。
  void ensureBookTranslationController().then(() => {
    libraryView?.retranslate();
  });
  return libraryView;
}

// ── R3：首页 / 编辑器助手 surface（ADR-3）────────────────────────────
// 两处入口与阅读器助手共用同一面板 core；会话按上下文键持久化（书库固定键 /
// 文档标注身份键），互不串话。surface 几何复用阅读器浮层范式（portal 到 body +
// 钉编辑区右缘）。
function mountAssistantOverlay(
  panel: HTMLElement,
  host: HTMLElement,
  adopt: (panel: HTMLElement, host: HTMLElement) => void,
): void {
  adopt(panel, host);
  const layer = host.ownerDocument?.body ?? document.body;
  if (panel.parentNode !== layer) {
    layer.appendChild(panel);
  }
}

function assistantOverlaySurface(
  adopt: (panel: HTMLElement, host: HTMLElement) => void,
): AssistantSurfaceDeps {
  return {
    mount: (panel, host) => mountAssistantOverlay(panel, host, adopt),
    pin: (panel, host) => {
      const pane =
        typeof host.closest === 'function'
          ? (host.closest<HTMLElement>('#lightink-editor-area') ?? host)
          : host;
      pinFixedOverlay(panel, pane);
    },
    unpin: (panel) => unpinFixedOverlay(panel),
  };
}

const assistantHistoryIo = {
  readHistory: (key: string) =>
    invoke<string>('assistant_read_history', { contentHash: key }).catch(() => ''),
  writeHistory: (key: string, json: string) =>
    invoke<void>('assistant_write_history', { contentHash: key, json }).catch(
      () => undefined,
    ),
  clearHistory: (key: string) =>
    invoke<void>('assistant_clear_history', { contentHash: key }).catch(() => undefined),
};

function openAssistantSettings(): void {
  document.dispatchEvent(new CustomEvent('lightink:open-manage'));
}

function openExternalAssistantLink(href: string): void {
  void invoke('open_in_browser', { url: href }).catch(() => undefined);
}

function ensureShelfAssistant(): ShelfAssistant {
  if (shelfAssistant !== undefined) {
    return shelfAssistant;
  }
  shelfAssistant = createShelfAssistant({
    t: (key, vars) => i18n.t(key, vars),
    host: () => ensureLibraryView().element,
    openSettings: openAssistantSettings,
    ...assistantHistoryIo,
    readingStatusOf: (itemId) =>
      bindLibraryProgress(syncableStorage)({ id: itemId })?.status ?? null,
    bookSources: {
      listSources: async () => {
        const sources = await bookSourceClient.listSources();
        return sources.map((source) => ({
          id: source.id,
          title: source.title,
          enabled: source.enabled,
          baseUrl: source.rule.baseUrl,
          allowHttp: source.allowHttp,
          rule: source.rule,
        }));
      },
      search: (sourceId, query) => bookSourceClient.search(sourceId, query),
      fetchPage: (sourceId, input) => bookSourceClient.fetchPage(sourceId, input),
      listBuiltins: () => bookSourceClient.builtins(),
      saveSource: async (input) => {
        const saved = await bookSourceClient.upsertSource(input);
        return { id: saved.id, title: saved.title };
      },
      importSources: async (json) => {
        const saved = await bookSourceClient.importSources(json);
        return saved.map((source) => ({ id: source.id, title: source.title }));
      },
      setSourceEnabled: async (sourceId, enabled) => {
        await bookSourceClient.setSourceEnabled(sourceId, enabled);
      },
      removeSource: (sourceId) => bookSourceClient.removeSource(sourceId),
      download: async (input, report, bindCancel) => {
        let stopped = false;
        let controller: ReturnType<typeof createBookDownloadController> | undefined;
        const cancel = (): void => {
          stopped = true;
          controller?.cancel();
        };
        const releaseCancel = bindActiveDownloadCancel(cancel);
        bindCancel?.(cancel);
        try {
        const chapters = await bookSourceClient.chapters(input.sourceId, input.bookUrl);
        if (stopped) {
          return { phase: 'paused', message: '已停止下载。不要再次调用 book_source_download，除非用户要求继续。' };
        }
        if (chapters.length === 0) {
          throw new Error(
            '目录选择器没有匹配到章节。请修改 toc.item，只匹配章节链接，不要匹配整页所有链接。',
          );
        }
        if (chapters.length > 2000) {
          throw new Error(
            `目录匹配到 ${chapters.length} 条，超过 2000。toc.item 选得太宽，请收窄到章节链接。`,
          );
        }
        report?.(`0/${chapters.length}`);
        controller = createBookDownloadController({
          client: bookDownloadClient,
          onState: (state) => {
            const label = formatDownloadProgress(state);
            if (label !== '') report?.(label);
          },
        });
        if (stopped) {
          return { phase: 'paused', message: '已停止下载。不要再次调用 book_source_download，除非用户要求继续。' };
        }
        await controller.start({ ...input, chapters });
        const state = controller.state;
        if (state.phase === 'paused') {
          const label = formatDownloadProgress(state);
          return {
            phase: 'paused',
            message: label === ''
              ? '已停止下载。不要再次调用 book_source_download，除非用户要求继续。'
              : `已停止下载（${label}）。不要再次调用 book_source_download，除非用户要求继续。`,
          };
        }
        return {
          ...(state.importedItemId !== undefined ? { itemId: state.importedItemId } : {}),
          phase: state.phase,
          ...(state.message !== undefined ? { message: state.message } : {}),
          // R4：原始错误只作 messageDetail 字段随工具结果交给模型诊断书源规则，
          // 不再拼进 message——助手芯片主文案（result.message）保持友好标题。
          ...(state.messageDetail !== undefined && state.messageDetail !== ''
            ? { messageDetail: state.messageDetail }
            : {}),
        };
        } finally {
          releaseCancel();
        }
      },
    },
    onLibraryChanged: () => {
      // 工具写入绕过 LibraryView 的 onLocalChange：刷新封面墙并调度同步。
      void libraryView?.refresh();
      applicationStateSync?.schedule();
    },
    surface: assistantOverlaySurface(adoptLibraryOverlayTheme),
    openExternalLink: openExternalAssistantLink,
  });
  return shelfAssistant;
}

function ensureEditorAssistant(): EditorAssistant {
  if (editorAssistant !== undefined) {
    return editorAssistant;
  }
  editorAssistant = createEditorAssistant({
    t: (key, vars) => i18n.t(key, vars),
    host: () => shell.editorArea,
    openSettings: openAssistantSettings,
    getLocale: () => i18n.locale,
    notify: (message) => {
      void showAppAlert(message);
    },
    getDocument: () => {
      const tab = activeMarkdownTab();
      if (tab === null) {
        return null;
      }
      let text = '';
      try {
        // 源码模式优先读 textarea（与状态栏同源），只读、不提交回编辑器。
        const source = sourceViews.get(tab.id);
        const textarea =
          source?.isSourceMode === true
            ? tab.hostElement.querySelector<HTMLTextAreaElement>(
                'textarea.lightink-source-editor',
              )
            : null;
        text = textarea?.value ?? tab.editor.getMarkdown();
      } catch {
        return null;
      }
      return {
        key: markdownAnnotationKey(tab.filePath, tab.syntheticId),
        title: tab.title,
        text,
      };
    },
    ...assistantHistoryIo,
    surface: assistantOverlaySurface(syncAssistantHostTheme),
    openExternalLink: openExternalAssistantLink,
  });
  return editorAssistant;
}

function openEditorAssistant(): void {
  ensureEditorAssistant().open();
}

// R2/R5：AI 助手「前往配置」→ 进入统一设置中心 AI 分类并记住来源表面以便原路返回。
document.addEventListener('lightink:open-manage', () => {
  void openUnifiedSettings('ai');
});

// R1：帮助菜单「上手引导」——回书架重开首次运行引导（不检查 done 标记；
// 事件由 app-shell 的 help-onboarding 菜单项派发）。
document.addEventListener(OPEN_ONBOARDING_EVENT, () => {
  workspace.returnToShelf();
  ensureLibraryView().openOnboarding();
});

// R2：帮助菜单「使用指南」/「关于」——由 app-shell 派发事件，main 统一以
// i18n labels 挂载（离线内容，messages.ts 单一来源）；重复打开替换旧实例，
// 语言切换经 refreshLocalizedSurfaces 的 retranslate 覆盖。
let helpGuideDialog: HelpGuideHandle | null = null;
document.addEventListener(OPEN_HELP_GUIDE_EVENT, () => {
  helpGuideDialog?.destroy();
  helpGuideDialog = openHelpGuide(document, {
    labels: () => buildHelpGuideLabels((key, vars) => i18n.t(key, vars)),
    translate: (key, vars) => i18n.t(key, vars),
    actions: {
      import: [{
        label: 'palette.cmd.importBooks',
        run: async () => {
          if (await importLocalLibraryItem() === null) return;
          workspace.enterReaderHome();
          await ensureLibraryView().show();
        },
      }],
      sources: [{
        label: 'help.guide.addSource',
        run: () => {
          workspace.enterReaderHome();
          void ensureLibraryView().openSourceSetup();
        },
      }],
      ai: [{ label: 'help.guide.aiSettings', run: () => void openUnifiedSettings('ai') }],
      sync: [{ label: 'palette.cmd.openSync', run: openWebDavSyncPanel }],
      stealth: isAndroidApp ? [] : [
        { label: 'help.guide.stealthSettings', run: () => void openUnifiedSettings('conceal') },
      ],
      export: workspace.surface === 'editor' && activeMarkdownTab() !== null ? [
        { label: 'file.exportHtml', run: () => void runActiveExport('html') },
        { label: 'file.exportPdf', run: () => void runActiveExport('pdf') },
      ] : [],
    },
  });
});

let aboutDialog: AboutDialogHandle | null = null;
document.addEventListener(OPEN_ABOUT_EVENT, () => {
  aboutDialog?.destroy();
  aboutDialog = openAboutDialog(document, {
    labels: () => buildAboutDialogLabels((key, vars) => i18n.t(key, vars)),
    updateService,
    onOpenUpdateDialog: (update) => openUpdateDetailsDialog(update),
  });
});

// ── R6：全局快速切换（Ctrl+P）与命令面板（Ctrl+Shift+P / >）────────────────
function buildCommandPaletteLabels(): CommandPaletteLabels {
  return {
    title: i18n.t('palette.title'),
    quickTitle: i18n.t('palette.quickTitle'),
    placeholderQuick: i18n.t('palette.placeholder.quick'),
    placeholderCommands: i18n.t('palette.placeholder.commands'),
    empty: i18n.t('palette.empty'),
    loading: i18n.t('palette.loading'),
    hint: i18n.t('palette.hint'),
    commandFilter: i18n.t('palette.commandFilter'),
    closeLabel: i18n.t('dialog.close'),
    categories: {
      tabs: i18n.t('palette.category.tabs'),
      books: i18n.t('palette.category.books'),
      recents: i18n.t('palette.category.recents'),
      commands: i18n.t('palette.category.commands'),
    },
  };
}

function applyShelfTheme(next: LibraryThemeId): void {
  const applied = saveLibraryTheme(syncableStorage, next);
  if (libraryView !== undefined) {
    applyLibraryTheme(libraryView.element, applied);
  }
  document.dispatchEvent(new CustomEvent('lightink:library-theme', { detail: applied }));
}

function applyReaderPaperTheme(next: ReaderThemeId): void {
  const applied = saveReaderTheme(syncableStorage, next);
  shell.refreshReaderPreferences();
  for (const tab of manager?.tabList ?? []) {
    if (tab.kind === 'reader') tab.reader.refreshPreferences?.();
  }
  document.dispatchEvent(new CustomEvent('lightink:reader-theme', { detail: applied }));
}

function toggleActiveSurfaceTheme(): void {
  const surface = workspace.snapshot().surface;
  if (surface === 'shelf' || (isAndroidApp && surface !== 'reader')) {
    applyShelfTheme(nextToggledShelfTheme(loadLibraryTheme(syncableStorage)));
    return;
  }
  if (surface === 'reader') {
    if (hostShowsComicReader(activeReaderTab()?.hostElement)) {
      return;
    }
    applyReaderPaperTheme(nextToggledReaderTheme(loadReaderTheme(syncableStorage)));
    return;
  }
  themeService.toggle();
}

function buildCommandPaletteCommands(): CommandPaletteItem[] {
  const surface = workspace.snapshot().surface;
  const activeReader = activeReaderTab();
  const isComicReader = hostShowsComicReader(activeReader?.hostElement);
  const readerAssistantBtn =
    activeReader?.hostElement.querySelector<HTMLButtonElement>(
      '.lightink-reader-chrome-action--assistant',
    ) ?? null;
  const availabilityCtx: PaletteCommandAvailabilityContext = {
    surface,
    isAndroid: isAndroidApp,
    hasActiveMarkdownTab: activeMarkdownTab() !== null,
    hasActiveReaderTab: activeReader !== null,
    hasReaderAssistantAction: readerAssistantBtn !== null,
    isComicReader,
  };
  const sc = (combo: string): string => formatShortcutLabel(combo, isMac);
  const commands: CommandPaletteItem[] = [
    {
      id: 'cmd:go-shelf',
      category: 'commands',
      title: i18n.t('palette.cmd.goShelf'),
      keywords: ['shelf', 'library', 'home', '书架', '书库'],
      available: () => surface !== 'shelf',
      priority: 95,
      run: () => {
        workspace.enterReaderHome();
        if (isAndroidApp || isTouchPrimary) {
          void ensureLibraryView().show();
        }
      },
    },
    {
      id: 'cmd:go-editor',
      category: 'commands',
      title: i18n.t('palette.cmd.goEditor'),
      keywords: ['editor', 'markdown', 'write', '编辑', '写作'],
      available: () => !isAndroidApp && surface !== 'editor',
      priority: 92,
      run: () => {
        workspace.enterEditor();
      },
    },
    {
      id: 'cmd:open-manage',
      category: 'commands',
      title: i18n.t('palette.cmd.openSettings'),
      keywords: ['manage', 'settings', 'preferences', '管理', '设置', '设置中心'],
      priority: 86,
      run: () => {
        void openUnifiedSettings();
      },
    },
    {
      id: 'cmd:check-updates',
      category: 'commands',
      title: i18n.t('palette.cmd.checkUpdates'),
      keywords: ['update', 'version', 'upgrade', '更新', '检查更新', '版本'],
      priority: 85,
      run: () => {
        void openUnifiedSettings('updates');
      },
    },
    {
      id: 'cmd:toggle-companion',
      category: 'commands',
      title: i18n.t('companion.toggle'),
      keywords: ['companion', 'split', 'notes', '伴读', '分屏', '笔记'],
      available: () => !isAndroidApp && surface === 'reader' && activeReaderTab() !== null,
      priority: 83,
      run: () => {
        toggleCompanionForActiveBook();
      },
    },
    {
      id: 'cmd:import-books',
      category: 'commands',
      title: i18n.t('palette.cmd.importBooks'),
      keywords: ['import', 'book', 'epub', 'pdf', 'cbz', '导入', '书籍'],
      priority: 84,
      run: async () => {
        const imported = await importLocalLibraryItem();
        if (imported !== null) {
          await libraryView?.refresh();
        }
      },
    },
    {
      id: 'cmd:new-doc',
      category: 'commands',
      title: i18n.t('palette.cmd.newDoc'),
      keywords: ['new', 'markdown', 'document', 'note', '新建', '文档'],
      shortcut: sc('Ctrl+N'),
      available: () => !isAndroidApp,
      priority: 82,
      run: () => {
        workspace.enterEditor();
        void manager.newTab();
      },
    },
    {
      id: 'cmd:open-file',
      category: 'commands',
      title: i18n.t('palette.cmd.openFile'),
      keywords: ['open', 'file', '打开', '文件'],
      shortcut: sc('Ctrl+O'),
      available: () => !isAndroidApp,
      priority: 80,
      run: () => void openViaDialog(),
    },
    {
      id: 'cmd:open-sync',
      category: 'commands',
      title: i18n.t('palette.cmd.openSync'),
      keywords: ['webdav', 'sync', '同步'],
      priority: 76,
      run: () => openWebDavSyncPanel(),
    },
    {
      id: 'cmd:open-assistant',
      category: 'commands',
      title: i18n.t('palette.cmd.openAssistant'),
      keywords: ['ai', 'assistant', 'chat', '助手'],
      available: () => canOpenPaletteAssistant(availabilityCtx),
      priority: 74,
      run: () => {
        const currentSurface = workspace.snapshot().surface;
        if (currentSurface === 'editor') {
          if (!isAndroidApp && activeMarkdownTab() !== null) {
            openEditorAssistant();
          }
          return;
        }
        if (currentSurface === 'reader') {
          const readerBtn = activeReaderTab()?.hostElement.querySelector<HTMLButtonElement>(
            '.lightink-reader-chrome-action--assistant',
          );
          readerBtn?.click();
          return;
        }
        ensureShelfAssistant().open();
      },
    },
    {
      id: 'cmd:toggle-theme',
      category: 'commands',
      title: i18n.t('palette.cmd.toggleTheme'),
      keywords: ['theme', 'dark', 'light', 'shelf theme', '主题', '书架主题', '浅色', '深色'],
      shortcut: sc('Ctrl+J'),
      available: () => canTogglePaletteTheme(availabilityCtx),
      priority: 70,
      run: () => {
        toggleActiveSurfaceTheme();
      },
    },
    ...LIBRARY_THEME_IDS.map((themeId) => ({
      id: `cmd:shelf-theme-${themeId}`,
      category: 'commands' as const,
      title: i18n.t('palette.cmd.shelfThemePreset', { theme: i18n.t(`library.theme.${themeId}`) }),
      keywords: [
        'shelf theme',
        'library theme',
        'theme',
        themeId,
        i18n.t(`library.theme.${themeId}`),
        '书架主题',
        '主题',
      ],
      available: () =>
        (surface === 'shelf' || isAndroidApp) && loadLibraryTheme(syncableStorage) !== themeId,
      priority: 64,
      run: () => {
        applyShelfTheme(themeId);
      },
    })),
    ...READER_THEME_IDS.map((themeId) => ({
      id: `cmd:reader-theme-${themeId}`,
      category: 'commands' as const,
      title: i18n.t('palette.cmd.readerThemePreset', { theme: i18n.t(`reader.theme.${themeId}`) }),
      keywords: [
        'reader theme',
        'paper theme',
        'theme',
        themeId,
        i18n.t(`reader.theme.${themeId}`),
        '阅读主题',
        '纸张主题',
        '主题',
      ],
      available: () =>
        surface === 'reader' && !isComicReader && loadReaderTheme(syncableStorage) !== themeId,
      priority: 63,
      run: () => {
        applyReaderPaperTheme(themeId);
      },
    })),
    ...BUILTIN_THEMES.map((theme) => ({
      id: `cmd:theme-${theme.id}`,
      category: 'commands' as const,
      title: i18n.t('palette.cmd.themePreset', { theme: i18n.t(`theme.${theme.id}`) }),
      keywords: ['editor theme', 'theme', theme.id, i18n.t(`theme.${theme.id}`), '主题'],
      available: () =>
        !isAndroidApp && surface === 'editor' && themeService.currentThemeId !== theme.id,
      priority: 62,
      run: () => {
        themeService.apply(theme.id);
      },
    })),
    {
      id: 'cmd:toggle-layout',
      category: 'commands',
      title: i18n.t('palette.cmd.toggleLayout'),
      keywords: ['layout', 'scroll', 'paginated', '翻页', '滚动', '布局'],
      shortcut: sc('Ctrl+M'),
      available: () => canTogglePaletteLayout(availabilityCtx),
      priority: 60,
      run: () => {
        if (workspace.mode === 'reader') {
          const next = toggleReaderFlowLayout(loadReaderLayout(syncableStorage));
          saveReaderLayout(syncableStorage, next);
          shell.refreshReaderPreferences();
          return;
        }
        toggleReadingLayoutMode();
      },
    },
    {
      id: 'cmd:toggle-outline',
      category: 'commands',
      title: i18n.t('palette.cmd.toggleOutline'),
      keywords: ['outline', 'toc', '大纲', '目录'],
      shortcut: sc('Ctrl+Shift+L'),
      available: () => !isAndroidApp && surface === 'editor',
      priority: 58,
      run: toggleEditorOutline,
    },
    {
      id: 'cmd:focus-writing',
      category: 'commands',
      title: i18n.t(focusWriting ? 'view.exitFocusWriting' : 'view.focusWriting'),
      keywords: ['focus', 'writing', '专注', '写作'],
      available: () => !isAndroidApp && surface === 'editor' && activeMarkdownTab() !== null,
      priority: 57,
      run: toggleFocusWriting,
    },
    {
      id: 'cmd:toggle-source-mode',
      category: 'commands',
      title: i18n.t('palette.cmd.toggleSourceMode'),
      keywords: ['source', 'markdown', '源码'],
      shortcut: sc('Ctrl+/'),
      available: () => canTogglePaletteSourceMode(availabilityCtx),
      priority: 56,
      run: () => toggleActiveSourceMode(),
    },
    {
      id: 'cmd:toggle-status-bar',
      category: 'commands',
      title: i18n.t('palette.cmd.toggleStatusBar'),
      keywords: ['status', 'word count', '状态栏', '字数'],
      available: () => !isAndroidApp && surface === 'editor',
      priority: 54,
      run: () => {
        statusBar?.toggle();
      },
    },
    {
      id: 'cmd:toggle-fullscreen',
      category: 'commands',
      title: i18n.t('palette.cmd.toggleFullscreen'),
      keywords: ['fullscreen', '全屏'],
      shortcut: sc('F11'),
      available: () => !isAndroidApp,
      priority: 52,
      run: () => void enterOrExitFullscreen(),
    },
    {
      id: 'cmd:open-cheatsheet',
      category: 'commands',
      title: i18n.t('palette.cmd.openCheatsheet'),
      keywords: ['shortcuts', 'keys', 'cheatsheet', '快捷键', '速查'],
      available: () => !isAndroidApp,
      priority: 48,
      run: () => shell.openCheatsheet(),
    },
    {
      id: 'cmd:open-help-guide',
      category: 'commands',
      title: i18n.t('palette.cmd.openHelpGuide'),
      keywords: ['help', 'guide', '使用指南', '帮助'],
      priority: 46,
      run: () => {
        document.dispatchEvent(new CustomEvent(OPEN_HELP_GUIDE_EVENT));
      },
    },
    {
      id: 'cmd:open-onboarding',
      category: 'commands',
      title: i18n.t('palette.cmd.openOnboarding'),
      keywords: ['onboarding', 'welcome', '上手引导', '引导'],
      priority: 44,
      run: () => {
        document.dispatchEvent(new CustomEvent(OPEN_ONBOARDING_EVENT));
      },
    },
    {
      id: 'cmd:open-about',
      category: 'commands',
      title: i18n.t('palette.cmd.openAbout'),
      keywords: ['about', 'version', '关于', '版本'],
      priority: 42,
      run: () => {
        document.dispatchEvent(new CustomEvent(OPEN_ABOUT_EVENT));
      },
    },
    {
      id: 'cmd:switch-locale',
      category: 'commands',
      title: i18n.t('palette.cmd.switchLocale'),
      keywords: ['language', 'locale', 'english', '中文', '语言'],
      priority: 40,
      run: () => {
        i18n.setLocale(i18n.locale === 'en' ? 'zh-CN' : 'en');
        refreshLocalizedSurfaces(true);
      },
    },
  ];
  return commands;
}

async function collectCommandPaletteItems(
  mode: CommandPaletteMode,
): Promise<CommandPaletteItem[]> {
  const commands = buildCommandPaletteCommands();
  if (mode === 'commands') {
    return commands;
  }

  const items: CommandPaletteItem[] = [];
  const openPaths = new Set<string>();

  // 1. Open tabs (skip desktop Markdown tabs on Android).
  for (const tab of manager?.tabList ?? []) {
    if (isAndroidApp && tab.kind === 'markdown') continue;
    if (tab.filePath !== null && tab.filePath !== '') {
      openPaths.add(tab.filePath);
    }
    const isActive = tab.id === manager?.activeTabId;
    const subtitleDir = tab.filePath ? pathDirName(tab.filePath) : '';
    const badge = isActive
      ? i18n.t('palette.badge.active')
      : tab.kind === 'markdown' && tab.dirty
        ? i18n.t('palette.badge.dirty')
        : tab.kind === 'reader'
          ? i18n.t('palette.badge.reader')
          : i18n.t('palette.badge.editor');
    items.push({
      id: `tab:${tab.id}`,
      category: 'tabs',
      title: tab.title,
      subtitle: subtitleDir === '' ? undefined : abbreviatePath(subtitleDir),
      keywords: tab.filePath ? [tab.filePath] : undefined,
      badge,
      priority: isActive ? 100 : 50,
      run: () => {
        manager.switchTab(tab.id);
        if (tab.kind === 'markdown') {
          applyMarkdownOpenSurface(workspace, isImmersiveMarkdownPlatform());
        } else {
          workspace.openBook();
          workspace.enterReader();
        }
      },
    });
  }

  // 2. Library books + 3. Recent documents (loaded in parallel).
  const [books, recents] = await Promise.all([
    libraryClient.listItems().catch(() => []),
    !isAndroidApp && isTauriRuntime()
      ? invoke<string[]>('list_recents').catch(() => [] as string[])
      : Promise.resolve([] as string[]),
  ]);

  const sortedBooks = [...books].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  for (const book of sortedBooks) {
    const authors = Array.isArray(book.authors) ? book.authors.filter(Boolean).join(', ') : '';
    const subtitleParts: string[] = [];
    if (authors !== '') subtitleParts.push(authors);
    if (book.series !== undefined && book.series.trim() !== '') {
      subtitleParts.push(book.series.trim());
    }
    const ext = book.extension?.trim().toUpperCase();
    items.push({
      id: `book:${book.id}`,
      category: 'books',
      title: book.title,
      subtitle: subtitleParts.join(' · ') || undefined,
      keywords: [
        ...(Array.isArray(book.authors) ? book.authors : []),
        ...(book.series ? [book.series] : []),
        ...(Array.isArray(book.subjects) ? book.subjects : []),
        ...(book.extension ? [book.extension] : []),
      ],
      badge: ext || undefined,
      priority: book.updatedAt ?? 0,
      run: () => void openLibraryItem({ item: book }),
    });
  }

  for (const path of recents) {
    if (openPaths.has(path)) continue;
    const dir = pathDirName(path);
    items.push({
      id: `recent:${path}`,
      category: 'recents',
      title: displayNameOfPath(path),
      subtitle: dir === '' ? undefined : abbreviatePath(dir),
      keywords: [path],
      run: () => void openPathByKind(path),
    });
  }

  items.push(...commands);
  return items;
}

let commandPalette: CommandPaletteHandle | null = null;

function ensureCommandPalette(): CommandPaletteHandle {
  if (commandPalette === null) {
    commandPalette = createCommandPalette({
      doc: document,
      getLabels: buildCommandPaletteLabels,
      getItems: collectCommandPaletteItems,
      onError: (error) => {
        appToast(
          'error',
          i18n.t('palette.title'),
          error instanceof Error ? error.message : String(error),
        );
      },
    });
  }
  return commandPalette;
}

function openCommandPalette(mode: CommandPaletteMode = 'quick'): void {
  ensureCommandPalette().open(mode);
}

// 外壳/菜单/标题栏按默认 shelf 表面就位；书架本体由 bootstrap 落定启动表面后再建。
applyWorkspaceState();

/** 启动表面落定：解除书架延迟；此刻仍在 shelf 表面则立即创建并显示封面墙。 */
function settleStartupShelf(): void {
  if (!startupShelfDeferred) {
    return;
  }
  startupShelfDeferred = false;
  if (workspace.surface === 'shelf') {
    applyWorkspaceState();
  }
}

applicationStateSync = new ApplicationStateSync({
  storage: syncableStorage,
  records: syncRecordClient,
  getProfile: () => webDavClient.getProfile(),
  // 首个后台同步延后，避免网络往返与冷启动关键路径争用；本地改动仍即时进入脏集。
  initialDelayMs: 2000,
  eventTarget: window,
  onStorageApplied: (_records, changed) => {
    applySynchronizedPreferences(changed);
  },
  onRecordsApplied: async (records) => {
    await applySyncedAnnotations(records);
    await applyPortableOpdsSources(records);
    await applyManagedRecents(records);
    void recoverAvailableDrafts().catch((error: unknown) => {
      console.warn('[lightink/sync] synchronized draft recovery failed', error);
    });
  },
  onError: (error) => {
    // Automatic sync is intentionally quiet; the sync status surface can
    // present the backend error without interrupting editing.
    console.warn('[lightink/sync] automatic state sync failed', error);
  },
  onSettled: ({ ok, status, error }) => {
    if (syncPanelOpen) return; // 面板打开时由面板状态行呈现结果。
    if (ok) {
      if (status?.state === 'success' && (status.uploaded > 0 || status.downloaded > 0 || status.conflicts > 0)) {
        appToast('success', i18n.t('sync.backgroundCompleted'));
      }
      return;
    }
    const friendly = friendlyError(error, {
      codeTitles: SYNC_ERROR_TITLES,
      fallbackTitle: 'sync.error.fallback',
      t: (key, vars) => i18n.t(key, vars),
    });
    appToast('error', friendly.title, friendly.detail, {
      label: i18n.t('sync.openSettings'),
      onClick: () => openWebDavSyncPanel(),
    });
  },
});
applicationStateSync.start();

/** R8：状态栏 Markdown 序列化缓存——按内容版本去重，避免光标移动时重复全量序列化。 */
let statusMarkdownCache: { tabId: string; revision: number; markdown: string } | null = null;

/** Build the active editor or Reader status from its owning instance. */
function getActiveStatusSnapshot(): StatusBarSnapshot {
  if (workspace.surface === 'shelf') return null;
  const tab = manager.activeTab;
  if (tab === null) return null;
  if (tab.kind === 'reader') {
    return {
      kind: 'reader',
      state: tab.reader.state,
      displayScale:
        tab.reader.state.scale * loadReaderTypography(syncableStorage).fontScaleStep,
    };
  }
  try {
    const revision = manager.getContentRevision(tab.id);
    let markdown: string;
    if (
      statusMarkdownCache !== null &&
      statusMarkdownCache.tabId === tab.id &&
      statusMarkdownCache.revision === revision
    ) {
      markdown = statusMarkdownCache.markdown;
    } else {
      markdown = tab.editor.getMarkdown();
      statusMarkdownCache = { tabId: tab.id, revision, markdown };
    }
    const source = sourceViews.get(tab.id);
    const textarea =
      source?.isSourceMode === true
        ? tab.hostElement.querySelector<HTMLTextAreaElement>('textarea.lightink-source-editor')
        : null;
    const cursor =
      textarea === null
        ? (tab.editor.getCursorPosition() ?? { line: 1, column: 1 })
        : cursorPositionFromOffset(textarea.value,
            textarea.selectionDirection === 'backward' ? textarea.selectionStart : textarea.selectionEnd);
    const selectionMarkdown =
      textarea === null
        ? (tab.editor.getSelectedText?.() ?? '')
        : textarea.selectionEnd > textarea.selectionStart
          ? textarea.value.slice(textarea.selectionStart, textarea.selectionEnd)
          : '';
    return {
      kind: 'markdown',
      markdown,
      saveStatus: manager.getSaveStatus(tab.id) ?? (tab.dirty ? 'dirty' : 'saved'),
      cursor,
      selectionMarkdown,
      editorMode: textarea === null ? 'wysiwyg' : 'source',
    };
  } catch {
    return null;
  }
}

function isReaderZoomContext(): boolean {
  return workspace.mode === 'reader' || manager?.activeTab?.kind === 'reader';
}

function changeReadingScale(action: 'in' | 'out' | 'reset'): number {
  if (isReaderZoomContext() && activeReaderTab()?.reader.adjustDisplayScale?.(action) === true) {
    statusBar?.refresh(getActiveStatusSnapshot);
    return 1;
  }
  if (isReaderZoomContext()) {
    const fontScaleStep = nextReaderFontScaleStep(
      loadReaderTypography(syncableStorage).fontScaleStep,
      action,
    );
    shell?.setReaderTypography({ fontScaleStep });
    if (typeof document !== 'undefined' && typeof CustomEvent === 'function') {
      document.dispatchEvent(new CustomEvent('lightink:font-scale', { detail: fontScaleStep }));
    }
    syncReadingColumns();
    statusBar?.refresh(getActiveStatusSnapshot);
    return fontScaleStep;
  }
  const next =
    action === 'in' ? fontScale.zoomIn() : action === 'out' ? fontScale.zoomOut() : fontScale.reset();
  syncReadingColumns();
  statusBar?.refresh(getActiveStatusSnapshot);
  return next;
}

// 启动即渲染一次（可见偏好恢复时显示当前文档口径，不等首次编辑）。
statusBar.refresh(getActiveStatusSnapshot);
syncReadingColumns();
window.addEventListener('resize', scheduleReadingColumnSync);
document.addEventListener('lightink:font-scale', syncReadingColumns);
document.addEventListener('selectionchange', () => {
  statusBar.scheduleUpdate(getActiveStatusSnapshot);
  if (activeSourceTextarea() !== null) {
    scheduleOutlineLocationSync();
  }
});

// R14：可选自动保存（默认关；偏好 localStorage 跨会话保持）。tick 前先提交
// 活动标签的源码态编辑（与手动保存同口径），再扫全部有路径脏 tab 走同一保存流
// （含 R13 保存前 mtime 闸门；冲突由既有对话框分派，不静默覆盖）。
autosave = createAutosave({
  storage: syncableStorage,
  tick: () => {
    commitActiveSourceMode();
    return manager.autosaveDirtyTabs();
  },
  onError: (error) => {
    // eslint-disable-next-line no-console
    console.error('[lightink/autosave] tick failed', error);
  },
});

/** R13：为活动文件弹出版本历史（列表/预览/恢复/手动存档）。 */
function showVersionsForActive(): void {
  const tab = activeMarkdownTab();
  if (tab === null || tab.filePath === null) {
    return;
  }
  const filePath = tab.filePath;
  showVersionsModal(
    document,
    createBoundVersionActions({
      targetId: tab.id,
      filePath,
      getTarget: (id) => {
        const target = manager.tabList.find((candidate) => candidate.id === id) ?? null;
        return target !== null && isMarkdownTab(target) ? target : null;
      },
      getContent: (target) => sourceViews.get(target.id)?.sourceText ?? target.editor.getMarkdown(),
      setContent: (target, content) => {
        target.editor.setMarkdown(content);
        sourceViews.get(target.id)?.syncFromExternal(content);
      },
      listVersions: (path) => invoke<VersionMeta[]>('list_versions', { filePath: path }),
      readVersion: (path, id) =>
        invoke<string>('read_version', { filePath: path, versionId: id }),
      restoreVersion: (path, id, currentContent) =>
        invoke<string>('restore_version', {
          filePath: path,
          versionId: id,
          currentContent,
        }),
      createVersion: (path, content) =>
        invoke('create_version', { filePath: path, content }),
    }),
    {
      title: i18n.t('dialog.versions.title'),
      fileName: tab.title,
      cancel: i18n.t('dialog.cancel'),
      retry: i18n.t('dialog.retry'),
      saveFailed: i18n.t('dialog.versions.saveFailed'),
      saved: i18n.t('dialog.versions.saved'),
      restoreFailed: i18n.t('dialog.versions.restoreFailed'),
      confirm: i18n.t('dialog.versions.confirm'),
      apply: i18n.t('dialog.versions.apply'),
      listFailed: i18n.t('dialog.versions.listFailed'),
      unchanged: i18n.t('dialog.versions.unchanged'),
      diffHint: i18n.t('dialog.versions.diffHint'),
      loading: i18n.t('dialog.loading'),
      pick: i18n.t('dialog.versions.pick'),
      empty: i18n.t('dialog.versions.empty'),
      restore: i18n.t('dialog.versions.restore'),
      saveNew: i18n.t('dialog.versions.saveNew'),
      close: i18n.t('dialog.close'),
      loadFailed: i18n.t('dialog.versions.loadFailed'),
      viewFull: i18n.t('dialog.versions.viewFull'),
      viewDiff: i18n.t('dialog.versions.viewDiff'),
      identical: i18n.t('dialog.versions.identical'),
      diffSummary: (added, removed) =>
        i18n.t('dialog.versions.diffSummary', {
          added: String(added),
          removed: String(removed),
        }),
      justNow: i18n.t('dialog.justNow'),
      minutesAgo: (n) => n === 1 ? i18n.t('dialog.minuteAgo') : i18n.t('dialog.minutesAgo', { n: String(n) }),
      hoursAgo: (n) => n === 1 ? i18n.t('dialog.hourAgo') : i18n.t('dialog.hoursAgo', { n: String(n) }),
      daysAgo: (n) => n === 1 ? i18n.t('dialog.dayAgo') : i18n.t('dialog.daysAgo', { n: String(n) }),
    },
  );
}

/** 取路径所在目录（兼容 / 与 \）。 */
function dirOf(path: string): string {
  const parts = path.split(/[\\/]/);
  parts.pop();
  return parts.join('/');
}

/** R10：点击 `lightink-book://` 深链 → 伴读原地回跳或打开目标书定位高亮。 */
async function handleBookDeepLink(url: string): Promise<void> {
  await navigateBookDeepLink(url, {
    isCompanionOpen: () => companionNotes?.isOpen() === true,
    getActiveCompanionReader: () => {
      const tab = activeReaderTab();
      if (tab === null) return null;
      const meta = readerBookMetaByTabId.get(tab.id);
      const targetId = libraryItemIdForTarget(tab.target);
      const alias = loadLibraryProgressAlias(syncableStorage, targetId);
      const bookIds = [
        meta?.bookId ?? '',
        meta?.progressId ?? '',
        targetId,
        alias ?? '',
      ].filter((id) => id !== '');
      return { bookIds, reader: tab.reader };
    },
    listLibraryItems: () => libraryClient.listItems(),
    getProgressAlias: (itemId) => loadLibraryProgressAlias(syncableStorage, itemId),
    openLibraryItem: async (item) => {
      await openLibraryItem({ item });
      const tab = activeReaderTab();
      if (tab === null) {
        return null;
      }
      workspace.openBook();
      workspace.enterReader();
      return tab.reader;
    },
    notify: (kind) => {
      if (kind === 'invalid') {
        appToast('warning', i18n.t('reader.deepLink.invalid'));
      } else if (kind === 'book-missing') {
        appToast('warning', i18n.t('reader.deepLink.bookMissing'));
      } else if (kind === 'open-failed') {
        appToast('error', i18n.t('reader.deepLink.openFailed'));
      } else {
        appToast('warning', i18n.t('reader.deepLink.locatorMissing'));
      }
    },
  });
}

/** R10/R14：点击文档链接 → 分类跳转（书内深链 / 外链浏览器 / 本地 .md 新标签 / 其他本地文件）。 */
function handleLinkNavigation(href: string): void {
  const docPath = manager.activeTab?.filePath ?? '';
  const currentDocDir = docPath !== '' ? dirOf(docPath) : '';
  const link = classifyLink(href, currentDocDir);
  switch (link.kind) {
    case 'book-link':
      void handleBookDeepLink(link.target);
      return;
    case 'external':
      void invoke('open_in_browser', { url: link.target }).catch(() => undefined);
      return;
    case 'localMd':
      void openLocalMdLink(link.target);
      return;
    case 'localFile':
      void invoke('open_path_default', { path: link.target }).catch(() => undefined);
      return;
    default:
      return;
  }
}

/** 相对/绝对 .md 链接：应用内新标签打开；目标不存在给出提示。 */
async function openLocalMdLink(path: string): Promise<void> {
  const opened = await manager.openFile(path);
  if (opened === null) {
    void showAppAlert(i18n.t('error.openFileMissing', { path }));
  }
}

// T7/R10：每标签的源码视图（惰性创建）。整窗 WYSIWYG ↔ 源码模式，单窗格无并排。
function toggleActiveSourceMode(): void {
  const tab = activeMarkdownTab();
  if (tab === null) return;
  let view = sourceViews.get(tab.id);
  if (view === undefined) {
    view = requireSourceView().createSourceView(tab.hostElement, tab.editor);
    sourceViews.set(tab.id, view);
  }
  try {
    view.toggle();
  } catch (error) {
    appToast('error', i18n.t('view.sourceError'), String(error));
    focusActiveEditor();
    return;
  }
  if (findPanel?.isOpen()) {
    clearFindHighlights();
    runFindQuery(findPanel.getQuery());
  }
  statusBar.refresh(getActiveStatusSnapshot);
  outline.refreshNow();
  scheduleOutlineLocationSync();
}
/** 源码态下把活动标签的 textarea 源码同步回编辑器（供保存/大纲读取一致）。 */
function commitActiveSourceMode(): void {
  const tab = manager.activeTab;
  if (tab === null) return;
  commitSourceMode(tab.id);
}
/** 按标签 id 提交其源码态编辑（同步到编辑器，不退出源码模式）。 */
function commitSourceMode(tabId: string): void {
  const view = sourceViews.get(tabId);
  if (view !== undefined && view.isSourceMode) {
    view.syncToEditor();
  }
}

/** Commit every source textarea before application-exit dirty-state inspection. */
function commitAllSourceModes(): void {
  for (const tab of manager.tabList) {
    commitSourceMode(tab.id);
  }
}

/**
 * T6/R10：全选活动文档（双模式）。WYSIWYG 走编辑器渐进式 selectAll（与 Mod-a 一致），
 * 源码模式选源码 textarea 全文。无活动文档时空操作。
 */
function selectAllActive(): void {
  const tab = activeMarkdownTab();
  if (tab === null) return;
  const sourceView = sourceViews.get(tab.id);
  if (sourceView !== undefined && sourceView.isSourceMode) {
    sourceView.selectAll();
    return;
  }
  tab.editor.selectAll();
}

// ---------------------------------------------------------------------------
// T4/R2：查找与替换壳层。面板本身不感知模式；这里按活动标签的当前模式分派：
//   WYSIWYG → find-replace 插件（decoration 高亮全部/当前命中；替换为单个
//     ProseMirror 事务，可经既有 undo 一次回到替换前）；
//   源码模式 → 直接操作源码 textarea（原生 selection + execCommand('insertText')
//     替换以保留原生 undo，不用 setRangeText；input 事件经 source-view 既有
//     refreshFromTextarea 同步回文档）。
// ---------------------------------------------------------------------------

function findPanelLabels(): FindReplaceLabels {
  return {
    findPlaceholder: i18n.t('find.placeholder'),
    replacePlaceholder: i18n.t('find.replacePlaceholder'),
    prev: i18n.t('find.prev'),
    next: i18n.t('find.next'),
    replace: i18n.t('find.replace'),
    replaceAll: i18n.t('find.replaceAll'),
    close: i18n.t('dialog.close'),
    matchCase: i18n.t('find.matchCase'),
    empty: i18n.t('find.empty'),
    count: (active, total) => `${String(active + 1)}/${String(total)}`,
  };
}

/** 活动标签处于源码模式时返回其源码 textarea；否则 null（走 WYSIWYG 路径）。 */
function activeSourceTextarea(): HTMLTextAreaElement | null {
  const tab = manager?.activeTab ?? null;
  if (tab === null) return null;
  const view = sourceViews.get(tab.id);
  if (view === undefined || !view.isSourceMode) return null;
  return tab.hostElement.querySelector<HTMLTextAreaElement>('textarea.lightink-source-editor');
}

/** 活动标签的 WYSIWYG EditorView（源码模式/无活动标签/未就绪时 null）。 */
function activeFindView(): ReturnType<typeof findReplaceViewForHost> {
  const tab = manager?.activeTab ?? null;
  if (tab === null || activeSourceTextarea() !== null) return null;
  return findReplaceViewForHost(tab.hostElement);
}

/** 只接线一次：查找状态 → 壳层刷新。 */
let contentObserversWired = false;

/**
 * 查找状态的全局观察者。文档变更由编辑器实例级回调直接绑定到所属标签。
 * 必须在应用启动时调用（不要等用户打开查找面板），否则字数栏与 1/N 不会动。
 * 注意：声明必须在调用点之前（避免 TDZ：contentObserversWired 未初始化就访问）。
 */
function wireEditorContentObservers(): void {
  if (contentObserversWired) return;
  contentObserversWired = true;

  // 查找插件状态变化（含 docChanged 后重收命中）：直接写面板计数。
  subscribeFindReplaceStatus((view, status) => {
    if (findPanel === null || !findPanel.isOpen()) return;
    const tab = manager?.activeTab ?? null;
    if (tab === null) return;
    if (activeSourceTextarea() !== null) return;
    const activeView = findReplaceViewForHost(tab.hostElement);
    if (activeView !== null && activeView !== view) return;
    if (activeView === null && !tab.hostElement.contains(view.dom)) return;
    if (findPanel.getQuery() === '' && status.query === '') {
      syncFindPanelStatus(0, -1);
      return;
    }
    if (status.query !== findPanel.getQuery() && findPanel.getQuery() !== '') {
      return;
    }
    syncFindPanelStatus(status.total, status.active);
  });
}

// WYSIWYG 文档/查找状态订阅在编辑器引擎加载时接线（warmEditorCompanionModules →
// wireEditorContentObservers）：订阅早于用户编辑、晚于面板首次打开，语义与「启动即挂」
// 一致，同时避免入口包静态引入查找/替换模块。

function ensureFindPanel(): FindReplacePanel {
  if (findPanel !== null) return findPanel;
  findPanel = createFindReplacePanel(document, findPanelLabels(), {
    onQueryChange: (query, matchCase) => runFindQuery(query, matchCase),
    onNext: () => stepFind(1),
    onPrev: () => stepFind(-1),
    onReplace: (replacement) => runReplaceCurrent(replacement),
    onReplaceAll: (replacement) => runReplaceAll(replacement),
    onResize: revealCurrentMatch,
    onClose: () => {
      const restore = findOwner?.id === manager.activeTabId && workspace.surface !== 'shelf';
      clearFindHighlights();
      findOwner = null;
      if (restore) focusActiveEditor();
    },
  });
  // 挂到 #lightink-main（非滚动容器）而非 editor-area：上一处/下一处滚动
  // 命中时面板保持在视口右上，不会被卷出屏幕。
  const main = document.getElementById('lightink-main');
  (main ?? shell.editorArea).appendChild(findPanel.element);
  return findPanel;
}

function syncFindPanelStatus(total: number, active: number): void {
  findPanel?.setStatus(total, active);
}

function revealCurrentMatch(): void {
  const ta = activeSourceTextarea();
  if (ta !== null) {
    const matches = collectSourceMatches(ta.value, findPanel?.getQuery() ?? '', currentFindMatchCase());
    requireFindReplace().showSourceMatch(ta, matches[sourceFindActive], true);
    return;
  }
  const view = activeFindView();
  if (view) requireFindReplace().scrollActiveMatchIntoView(view);
}

function currentFindMatchCase(): boolean {
  return findPanel?.isMatchCase() ?? false;
}

function runFindQuery(query: string, matchCase = currentFindMatchCase()): void {
  const ta = activeSourceTextarea();
  if (ta !== null) {
    const matches = collectSourceMatches(ta.value, query, matchCase);
    sourceFindActive = matches.length > 0 ? 0 : -1;
    requireFindReplace().showSourceMatch(ta, matches[0], true);
    syncFindPanelStatus(matches.length, sourceFindActive);
    return;
  }
  const view = activeFindView();
  if (view === null) {
    syncFindPanelStatus(0, -1);
    return;
  }
  setFindQuery(view, query, { matchCase });
  const state = readFindReplaceState(view);
  syncFindPanelStatus(state?.total ?? 0, state?.active ?? -1);
}

/**
 * 文档内容变化后刷新查找面板状态（不重置当前命中、不强制滚动）。
 * 由 TabManager.onActiveContentChanged 驱动：用户编辑时 1/N 计数与高亮保持同步。
 */
function refreshFindOnContentChange(): void {
  if (findPanel === null || !findPanel.isOpen()) return;
  const query = findPanel.getQuery();
  if (query === '') {
    syncFindPanelStatus(0, -1);
    return;
  }
  const matchCase = currentFindMatchCase();
  const ta = activeSourceTextarea();
  if (ta !== null) {
    const matches = collectSourceMatches(ta.value, query, matchCase);
    if (matches.length === 0) {
      sourceFindActive = -1;
      requireFindReplace().clearSourceMatch();
      syncFindPanelStatus(0, -1);
      return;
    }
    // 保持当前下标；越界则夹到末项（内容删减后常见）。
    if (sourceFindActive < 0) {
      sourceFindActive = 0;
    } else if (sourceFindActive >= matches.length) {
      sourceFindActive = matches.length - 1;
    }
    requireFindReplace().showSourceMatch(ta, matches[sourceFindActive], false);
    syncFindPanelStatus(matches.length, sourceFindActive);
    return;
  }
  const view = activeFindView();
  if (view === null) {
    syncFindPanelStatus(0, -1);
    return;
  }
  // WYSIWYG：find-replace 插件在 docChanged 时已重收 matches/decorations，
  // 这里只把最新 total/active 写回面板。
  const state = readFindReplaceState(view);
  syncFindPanelStatus(state?.total ?? 0, state?.active ?? -1);
}

function stepFind(dir: 1 | -1): void {
  const query = findPanel?.getQuery() ?? '';
  const matchCase = currentFindMatchCase();
  const ta = activeSourceTextarea();
  if (ta !== null) {
    const matches = collectSourceMatches(ta.value, query, matchCase);
    if (matches.length === 0) {
      sourceFindActive = -1;
      requireFindReplace().clearSourceMatch();
      syncFindPanelStatus(0, -1);
      return;
    }
    // 与 WYSIWYG nextMatchIndex 同口径：active=-1 时 prev→末、next→首。
    sourceFindActive = nextMatchIndex(matches.length, sourceFindActive, dir);
    const match = matches[sourceFindActive];
    requireFindReplace().showSourceMatch(ta, match, true);
    syncFindPanelStatus(matches.length, sourceFindActive);
    return;
  }
  const view = activeFindView();
  if (view === null) return;
  stepFindMatch(view, dir);
  const state = readFindReplaceState(view);
  syncFindPanelStatus(state?.total ?? 0, state?.active ?? -1);
}

/**
 * 源码模式替换一处：选中命中后 execCommand('insertText')（保留原生 undo）；
 * insertText 触发 input 事件 → source-view 既有同步回文档。execCommand 不可用
 * 的环境回退 setRangeText + 手工 input 事件（功能正确，undo 粒度退化）。
 */
function replaceSourceRange(
  ta: HTMLTextAreaElement,
  start: number,
  end: number,
  text: string,
): void {
  const control = document.activeElement;
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(start, end);
  try {
    if (!document.execCommand('insertText', false, text)) {
      ta.setRangeText(text, start, end, 'end');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
  } finally {
    if (control instanceof HTMLElement && findPanel?.element.contains(control)) {
      control.focus({ preventScroll: true });
    }
  }
}

function runReplaceCurrent(replacement: string): void {
  const query = findPanel?.getQuery() ?? '';
  const matchCase = currentFindMatchCase();
  const ta = activeSourceTextarea();
  if (ta !== null) {
    const matches = collectSourceMatches(ta.value, query, matchCase);
    const match = matches[Math.min(Math.max(sourceFindActive, 0), matches.length - 1)];
    if (match === undefined) {
      syncFindPanelStatus(0, -1);
      return;
    }
    replaceSourceRange(ta, match.start, match.end, replacement);
    // 替换后命中重收：原下标处即下一未替换命中（收敛到范围内）。
    const next = collectSourceMatches(ta.value, query, matchCase);
    sourceFindActive =
      next.length === 0
        ? -1
        : Math.min(Math.max(sourceFindActive, 0), next.length - 1);
    const current = next[sourceFindActive];
    requireFindReplace().showSourceMatch(ta, current, true);
    syncFindPanelStatus(next.length, sourceFindActive);
    return;
  }
  const view = activeFindView();
  if (view === null) return;
  replaceCurrentMatch(view, replacement);
  const state = readFindReplaceState(view);
  syncFindPanelStatus(state?.total ?? 0, state?.active ?? -1);
}

function runReplaceAll(replacement: string): void {
  const query = findPanel?.getQuery() ?? '';
  const matchCase = currentFindMatchCase();
  const ta = activeSourceTextarea();
  if (ta !== null) {
    const matches = collectSourceMatches(ta.value, query, matchCase);
    // One native edit gives Replace All a single undo step, even in Markdown source.
    const patch = requireFindReplace().sourceReplacement(ta.value, matches, replacement);
    if (patch) replaceSourceRange(ta, patch.start, patch.end, patch.text);
    runFindQuery(query, matchCase);
    return;
  }
  const view = activeFindView();
  if (view === null) return;
  replaceAllMatches(view, replacement);
  const state = readFindReplaceState(view);
  syncFindPanelStatus(state?.total ?? 0, state?.active ?? -1);
}

function clearFindHighlights(): void {
  sourceFindActive = -1;
  requireFindReplace().clearSourceMatch();
  const view = findOwner ? findReplaceViewForHost(findOwner.hostElement) : null;
  if (view && !view.isDestroyed) clearFindReplace(view);
}

/**
 * 打开查找时若编辑器有非空选区，预填到查找框（常见编辑器惯例）。
 * 多行选区只取首行；过长截断，避免把整段粘进输入框。
 */
function selectionForFindSeed(): string {
  const ta = activeSourceTextarea();
  if (ta !== null) {
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    if (end > start) {
      return sanitizeFindSeed(ta.value.slice(start, end));
    }
    return '';
  }
  const view = activeFindView();
  if (view === null) return '';
  const { from, to } = view.state.selection;
  if (to <= from) return '';
  try {
    return sanitizeFindSeed(view.state.doc.textBetween(from, to, '\n', '\n'));
  } catch {
    return '';
  }
}

function sanitizeFindSeed(raw: string): string {
  // 只取首行：跨段选区通常不是用户想搜的「词」。
  const firstLine = raw.split(/\r?\n/, 1)[0] ?? '';
  const trimmed = firstLine.trim();
  if (trimmed === '') return '';
  // 输入框宽度有限，超长选区截断。
  return trimmed.length > 200 ? trimmed.slice(0, 200) : trimmed;
}

/** 编辑菜单「查找…」/ Ctrl+F：打开面板；有选区则预填，再应用到活动标签。 */
function openFindPanel(withReplace = false): void {
  const tab = activeMarkdownTab();
  if (tab === null) return;
  const panel = ensureFindPanel();
  const navigating = panel.isOpen() && panel.element.contains(document.activeElement);
  findOwner = tab;
  panel.setEditable(tab.editor.isEditable());
  const seed = navigating ? '' : selectionForFindSeed();
  if (seed !== '') {
    panel.setQuery(seed);
  }
  if (withReplace) {
    panel.openReplace();
  } else {
    panel.open();
  }
  if (navigating) revealCurrentMatch();
  else runFindQuery(panel.getQuery(), panel.isMatchCase());
}

/** 编辑菜单「替换…」/ Ctrl+H：展开替换行打开面板。 */
function openReplacePanel(): void {
  openFindPanel(true);
}

// Ctrl+F/Cmd+F 查找，Ctrl+H / Cmd+Alt+F 替换：捕获阶段接线，优先于 WebView 默认行为。
document.addEventListener(
  'keydown',
  (event) => {
    if (isImeComposing(event)) return;
    if (isModalTarget(event.target) || hasActiveModalOverlay()) return;
    const mod = event.ctrlKey || event.metaKey;
    if (!mod || event.shiftKey) return;
    const key = event.key.toLowerCase();
    if (!event.altKey && key === 'f') {
      if (workspace.snapshot().surface === 'shelf') {
        if (libraryView?.focusSearch() === true) {
          event.preventDefault();
        }
        return;
      }
      event.preventDefault();
      // reader 标签活动时打开阅读器搜索面板，编辑标签走原查找面板。
      const readerTab = activeReaderTab();
      if (readerTab !== null) {
        readerTab.reader.openSearch?.(window.getSelection()?.toString());
        return;
      }
      openFindPanel(false);
      return;
    }
    const isReplaceChord =
      (!event.altKey && key === 'h') || (isMac && event.altKey && key === 'f');
    if (isReplaceChord && workspace.surface !== 'shelf' && activeMarkdownTab() !== null) {
      event.preventDefault();
      openReplacePanel();
    }
  },
  true,
);


// 快捷键：捕获阶段注册，保存等操作在编辑器内同样生效。
// R6：Android 阅读侧裁剪——编辑器专属快捷键（新建/打开/保存/插入/大纲/
// 源码模式/标签切换/编辑器阅读布局）不注册；桌面注册表逐项保持现状。
const shortcuts = new ShortcutRegistry({
  'quick-switcher': () => openCommandPalette('quick'),
  'command-palette': () => openCommandPalette('commands'),
  // T6/R9：编辑器关闭活动标签，复用 closeTab 的未保存确认（与点标签关闭按钮
  // 同路径：先提交源码态编辑，再 closeTab）。阅读器态：无打开书时空操作；
  // 有打开书时与合书一样只回书架。注：WebView2 可能由外壳吞掉 Ctrl+W。
  'close-tab': () => {
    if (workspace.mode === 'reader') {
      if (workspace.hasOpenBook) {
        workspace.returnToShelf();
      }
      return;
    }
    const id = manager.activeTabId;
    if (id !== null) {
      commitSourceMode(id);
      void manager.closeTab(id);
    }
  },
  'toggle-theme': () => {
    toggleActiveSurfaceTheme();
  },
  'toggle-menu-chrome': () => shell.toggleMenuChrome(),
  'toggle-tabs-chrome': () => shell.toggleTabsChrome(),
  'toggle-chrome-pin': () => {
    toggleChromePinnedWithOutline();
  },
  'toggle-fullscreen': () => {
    void enterOrExitFullscreen();
  },
  'zoom-in': () => {
    changeReadingScale('in');
  },
  'zoom-out': () => {
    changeReadingScale('out');
  },
  'zoom-reset': () => {
    changeReadingScale('reset');
  },
  ...(isAndroidApp
    ? {}
    : {
        new: () => void manager.newTab(),
        open: () => void manager.openFile(),
        save: () => {
          void saveActiveOrCompanion();
        },
        'save-as': () => {
          saveActiveAs();
        },
        // R5：插入链接/图片、大纲显隐（源码模式 Ctrl+/ 由 T7 注册）。
        'insert-link': () => insertElement('link'),
        'insert-image': () => insertElement('image'),
        'toggle-outline': toggleEditorOutline,
        'toggle-source-mode': () => toggleActiveSourceMode(),
        'next-tab': () => cycleActiveTab(1),
        'prev-tab': () => cycleActiveTab(-1),
        'toggle-reading-layout': () => toggleReadingLayoutMode(),
      }),
});
shortcuts.attach(document);

// Reader-owned Escape: overlay handlers preventDefault first; leftover Escape
// on an open book returns to the shelf. Shelf Escape is a no-op.
/**
 * Escape 与 Android 系统返回共用的文档级分层判定（02 D4）：overlay 层已在
 * 各自 keydown 监听中消费（preventDefault），剩余事件到达此处——chrome 层
 * → Markdown 编辑态 saveActiveTab（失败仍可编辑）→ 只读打开书 returnToShelf；
 * 书架 → 不消费（桌面 Escape no-op，Android 由 Kotlin 回落系统默认）。
 * Android 返回经 ui/back-navigation.ts 的合成 Escape 走同一监听链。
 */
function consumeLayeredEscapeLeftover(): boolean {
  // R2：统一设置中心打开时按 Esc 原路返回来源表面（书架/阅读器/编辑器）。
  if (workspace.surface === 'shelf' && libraryView?.isSettingsOpen() === true) {
    returnFromUnifiedSettings();
    return true;
  }
  const action = decideLayeredEscapeLeftover({
    chromeConsumed: markdownReaderChrome?.handleEscape() === true,
    markdownEditing,
    workspaceMode: workspace.mode,
    hasOpenBook: workspace.hasOpenBook,
    hiddenShelfOnReader: isAndroidApp && libraryView?.element.hidden === true,
  });
  if (action === 'chrome') {
    return true;
  }
  if (action === 'finish-markdown-edit') {
    void finishMarkdownEdit();
    return true;
  }
  if (action === 'restore-hidden-shelf') {
    void libraryView?.show();
    return true;
  }
  if (action === 'return-to-shelf') {
    workspace.returnToShelf();
    return true;
  }
  return false;
}

document.addEventListener('keydown', (event) => {
  if (isImeComposing(event) || event.key !== 'Escape' || event.defaultPrevented) {
    return;
  }
  if (consumeLayeredEscapeLeftover()) {
    event.preventDefault();
  }
});

function handleFocusWritingEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.defaultPrevented || isImeComposing(event)
      || workspace.surface !== 'editor' || hasActiveModalOverlay()) return;
  if (findPanel?.isOpen()) findPanel.close();
  else if (focusWriting) toggleFocusWriting();
  else return;
  event.preventDefault();
}

// ProseMirror's base keymap selects the parent node on Escape. Keep that
// shortcut from swallowing the writing-mode exit when no popup owns the key.
editorScroller.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || (!focusWriting && !findPanel?.isOpen()) ||
      !(event.target instanceof Element) || !event.target.closest('.ProseMirror, .lightink-source-editor')) return;
  if (activeAnnotationController()?.isSidebarVisible() ||
      document.querySelector('.lightink-slash-menu, .lightink-menu-trigger[aria-expanded="true"], .lightink-context-menu')) return;
  handleFocusWritingEscape(event);
  if (event.defaultPrevented) event.stopPropagation();
}, true);
window.addEventListener('keydown', handleFocusWritingEscape);

// R5：Android 系统返回键桥——注册 window.__lightinkAndroidBackPress，
// Kotlin MainActivity 经 evaluateJavascript 同步查询消费标记；非 Android no-op。
registerAndroidBackNavigation();

const gateMarkdownPagedWheel = createPagedWheelGate();

function advanceMarkdownReading(direction: 1 | -1): boolean {
  return readingLayout === 'paginated'
    ? advancePagedScroller(editorScroller, direction)
    : advanceScrolledScroller(editorScroller, direction);
}

// 触屏优先设备（pointer: coarse）不注册阅读翻页键全局劫持——无实体键盘时
// 方向键/空格劫持只会拦截无障碍与遥控输入；桌面键鼠路径逐字节保持现状。
if (!isTouchPrimary) {
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
          event.ctrlKey || event.metaKey || event.altKey || !isReadingNavKey(event.key)) {
        return;
      }
      // 打开应用模态，或焦点在输入框/可编辑内容（正文 contenteditable、源码 textarea、
      // 输入框）或伴读右栏内时不劫持翻页键。
      if (pagingShouldIgnoreTarget(event.target) || isCompanionPaneTarget(event.target)) {
        return;
      }
      const direction = readingNavDirection(event.key, event.shiftKey);
      if (direction === null) {
        return;
      }
      const readerTab = activeReaderTab();
      if (readerTab !== null) {
        if (readerTab.reader.advanceReading(direction, event.key)) {
          event.preventDefault();
        }
        return;
      }
      const tab = activeMarkdownTab();
      if (tab === null) {
        return;
      }
      if (advanceMarkdownReading(direction)) {
        event.preventDefault();
      }
    },
    true,
  );
}

// R1：滚轮翻页提升到 window 级——窗口内任意位置（含正文、大纲侧栏、顶部菜单/标签
// chrome 与空白区）滚动滚轮均按分页模式翻页正文；仅目标为表单控件（输入框/源码
// textarea/select）或打开模态时早退、不劫持其自身滚动与文本输入。正文 contenteditable
// 是翻页面而非被排除对象（R1 验收：悬停大纲侧栏滚轮 → 正文翻页）。
window.addEventListener(
  'wheel',
  (event) => {
    if (event.ctrlKey || event.metaKey || readingLayout !== 'paginated') {
      return;
    }
    if (wheelPagingShouldIgnoreEvent(event) || isCompanionPaneTarget(event.target)) {
      return;
    }
    if (wheelHitsPinnedReaderOverlay(event.clientX, event.clientY)) {
      return;
    }
    const delta =
      Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (delta === 0) {
      return;
    }
    const readerTab = activeReaderTab();
    if (readerTab !== null) {
      if (readerPageHostOwnsWindowWheel(event.target)) {
        return;
      }
      event.preventDefault();
      gateMarkdownPagedWheel(delta > 0 ? 1 : -1, (dir) =>
        readerTab.reader.advanceReading(dir),
      );
      return;
    }
    if (activeMarkdownTab() === null) {
      return;
    }
    event.preventDefault();
    gateMarkdownPagedWheel(delta > 0 ? 1 : -1, advanceMarkdownReading);
  },
  { passive: false },
);

// T8/R3：右键上下文菜单（编辑区 + 标签页）。
function showEditorContextMenu(x: number, y: number): void {
  const tab = activeMarkdownTab();
  if (tab === null) return; // reader 标签不弹编辑器右键菜单（T3 阅读视图自理）
  const sourceView = sourceViews.get(tab.id);
  const inSource = sourceView !== undefined && sourceView.isSourceMode;
  // 源码态下选区/链接以源码 textarea 为准（WYSIWYG 编辑器被覆盖层遮住）。
  const sel = tab.editor.getSelection();
  const hasSelection = inSource
    ? sourceView?.hasTextSelection() === true
    : sel !== null && !sel.empty;
  const link = inSource ? null : tab.editor.getLinkAtPoint(x, y);
  const hasLink = link !== null;
  const inTable = !inSource && tab.editor.isInTable();
  const items = buildEditorContextMenuItems(
    {
      hasSelection,
      hasLink,
      inSourceMode: inSource,
      inTable,
      t: (key) => i18n.t(key),
      formatShortcut: (combo) => formatShortcutLabel(combo, isMac),
    },
    {
      cut: () => runClipboardCommand('cut'),
      copy: () => runClipboardCommand('copy'),
      paste: () => runClipboardCommand('paste'),
      pastePlain: () => runClipboardCommand('paste'),
      selectAll: () => selectAllActive(),
      bold: () => tab.editor.toggleMark('strong'),
      italic: () => tab.editor.toggleMark('emphasis'),
      link: () => {
        void (async () => {
          const target = link ?? tab.editor.getLinkAtCursor();
          const result = await editLink(target ?? { text: tab.editor.getSelectedText?.() ?? '', href: '' });
          if (result) {
            tab.editor.setLink(result.remove ? null : result.href, result.text, target);
          }
        })();
      },
      openLink: () => {
        if (link === null) return;
        const docPath = manager.activeTab?.filePath ?? '';
        if (classifyLink(link.href, docPath !== '' ? dirOf(docPath) : '').kind === 'book-link') {
          handleLinkNavigation(link.href);
          return;
        }
        // Right-click open external/local link: confirm, then same classify path as Ctrl+click.
        void showOpenLinkConfirm(document, link.href, {
          title: i18n.t('dialog.link.openTitle'),
          message: i18n.t('dialog.link.openMessage'),
          openLabel: i18n.t('dialog.open'),
          cancelLabel: i18n.t('dialog.cancel'),
        }).then((ok) => {
          if (ok) handleLinkNavigation(link.href);
        });
      },
      copyLinkAddress: () => {
        if (link !== null) void navigator.clipboard?.writeText(link.href);
      },
      insertColLeft: () => {
        tab.editor.runTableOp('insert-col-left');
      },
      insertColRight: () => {
        tab.editor.runTableOp('insert-col-right');
      },
      insertRowAbove: () => {
        tab.editor.runTableOp('insert-row-above');
      },
      insertRowBelow: () => {
        tab.editor.runTableOp('insert-row-below');
      },
      deleteRow: () => {
        tab.editor.runTableOp('delete-row');
      },
      deleteColumn: () => {
        tab.editor.runTableOp('delete-column');
      },
      selectRow: () => {
        tab.editor.runTableOp('select-row');
      },
      selectColumn: () => {
        tab.editor.runTableOp('select-column');
      },
      alignColLeft: () => {
        tab.editor.runTableOp('align-col-left');
      },
      alignColCenter: () => {
        tab.editor.runTableOp('align-col-center');
      },
      alignColRight: () => {
        tab.editor.runTableOp('align-col-right');
      },
      deleteTable: () => {
        tab.editor.runTableOp('delete-table');
      },
    },
  );
  createContextMenu(items, { x, y });
}

function showTabContextMenu(tabId: string, x: number, y: number): void {
  const tab = manager.tabList.find((t) => t.id === tabId) ?? null;
  const hasFile = tab !== null && tab.filePath !== null;
  const items = buildTabContextMenuItems(
    { hasFile, t: (key) => i18n.t(key) },
    {
      close: () => {
        commitSourceMode(tabId);
        void manager.closeTab(tabId);
      },
      closeOthers: () => {
        void (async () => {
          for (const other of [...manager.tabList]) {
            if (other.id === tabId) continue;
            commitSourceMode(other.id);
            if (!(await manager.closeTab(other.id))) break;
          }
        })();
      },
      copyPath: () => {
        if (tab?.filePath !== null && tab?.filePath !== undefined) {
          void navigator.clipboard?.writeText(tab.filePath);
        }
      },
      revealInFiles: () => {
        // 「在文件管理器中显示」走 opener reveal_path_in_files（lib.rs 已注册，与 R14 链接
        // 分类的 opener 能力同源）。能力未注册时忽略，避免阻塞右键菜单。
        const path = tab?.filePath;
        if (path === null || path === undefined) return;
        void invoke('reveal_path_in_files', { path }).catch(() => undefined);
      },
  });
  // Keep tabs chrome open while the menu is up; release on every close path.
  shell.setTabsHold(true);
  createContextMenu(items, { x, y }, document, {
    onClose: () => shell.setTabsHold(false),
  });
}

shell.editorArea.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  if (!allowEditorContextMenu()) {
    return;
  }
  showEditorContextMenu(event.clientX, event.clientY);
});
shell.tabBar.addEventListener('contextmenu', (event) => {
  const target = event.target;
  const btn = target instanceof HTMLElement ? target.closest<HTMLElement>('[data-tab-id]') : null;
  if (btn === null || btn.dataset.tabId === undefined) return;
  event.preventDefault();
  showTabContextMenu(btn.dataset.tabId, event.clientX, event.clientY);
});

/** 快捷键速查表数据源（R5）：从注册表派生标签→组合键（随语言/平台）。 */
function getShortcutBindings(): CheatBinding[] {
  const files = i18n.t('help.keys.files');
  const navigation = i18n.t('help.keys.navigation');
  const editing = i18n.t('help.keys.edit');
  const view = i18n.t('help.keys.view');
  const bindings = shortcuts.entries().map(({ action, combo }): CheatBinding => {
    const group = ['new', 'open', 'close-tab', 'save', 'save-as', 'quick-switcher'].includes(action)
      ? files
      : ['insert-link', 'insert-image', 'toggle-source-mode'].includes(action)
        ? editing
        : ['command-palette', 'next-tab', 'prev-tab', 'toggle-outline',
          'toggle-menu-chrome', 'toggle-tabs-chrome', 'toggle-chrome-pin'].includes(action)
          ? navigation
          : view;
    return {
      group,
      label: i18n.t(`shortcut.${action}`),
      shortcut: formatShortcutLabel(combo, isMac),
    };
  });
  // These are dispatched by the editor and search handlers outside ShortcutRegistry.
  bindings.push(
    { group: editing, label: i18n.t('find.placeholder'), shortcut: formatShortcutLabel('Ctrl+F', isMac) },
    { group: editing, label: i18n.t('find.replace'), shortcut: formatShortcutLabel(isMac ? 'Ctrl+Alt+F' : 'Ctrl+H', isMac) },
    { group: editing, label: i18n.t('help.keys.format'), shortcut: formatShortcutLabel('Alt+F10', isMac) },
  );
  return bindings;
}

/** Protect native title-bar, system-menu, and shortcut initiated application exits. */
function installApplicationCloseProtection(): void {
  installWindowCloseProtection({
    window,
    isNative: '__TAURI_INTERNALS__' in window,
    getNativeWindow: async () => {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      return getCurrentWindow();
    },
    hasUnsavedChanges: () => {
      commitAllSourceModes();
      return manager.tabList.some((tab) => tab.kind === 'markdown' && tab.dirty);
    },
    confirmExit: () => {
      const titles = manager.tabList
        .filter((tab) => tab.kind === 'markdown' && tab.dirty)
        .map((tab) => tab.title);
      return showExitConfirmation(document, titles, {
        title: i18n.t('dialog.exit.title'),
        message: (documents) => i18n.t('dialog.exit.message', { documents }),
        saveAll: i18n.t('dialog.exit.saveAll'),
        discardAll: i18n.t('dialog.exit.discardAll'),
        cancel: i18n.t('dialog.cancel'),
      });
    },
    closeAllTabs: (action) => manager.closeAllTabs(action),
    flushDirtySnapshots: () => manager.flushDirtySnapshots(),
    // R2/R14：关闭到托盘已从摸鱼解耦为通用偏好；通用关闭到托盘开启，或旧摸鱼
    // 后台运行开启时均收起到托盘。托盘不可用时提示不退出；未开启走退出确认。
    ...(isTauriRuntime() && !isAndroidApp
      ? {
          closeToTray: (): CloseToTrayDecision => {
            if (!shouldCloseToTray(generalPrefs, concealPrefsCurrent())) {
              return null;
            }
            return concealTrayAvailable ? 'tray' : 'tray-unavailable';
          },
          hideToTray: () => {
            windowHiddenToTray = true;
            syncExternalChangePolling(false);
            return concealClient.hideToTray().then(() => undefined);
          },
          trayUnavailableNotice: () => {
            void showAppAlert(i18n.t('conceal.trayUnavailable'));
          },
        }
      : {}),
    shutdown,
    reportError: (error) => {
      // eslint-disable-next-line no-console
      console.error('[lightink/window-close] close protection failed', error);
    },
  });
}

/** 关闭窗口前释放 app 生命周期资源（阅读统计落盘、外部变更轮询、更新器、伴读等）。 */
let didShutdown = false;
function shutdown(): void {
  if (didShutdown) return;
  didShutdown = true;
  // R8：退出前显式落盘全部打开书籍的累计与今日阅读时长。
  for (const tab of manager?.tabList ?? []) {
    if (tab.kind === 'reader') {
      tab.reader.flushReadingStats?.();
    }
  }
  if (externalChangeTimer !== null) {
    clearInterval(externalChangeTimer);
    externalChangeTimer = null;
  }
  updateBanner?.destroy();
  updateBanner = null;
  updateDialog?.destroy();
  updateDialog = null;
  updateService.destroy();
  void companionNotes?.destroy();
  autosave?.dispose();
  applicationStateSync?.dispose();
  displayScale.dispose();
  wheelZoom.dispose();
  commandPalette?.destroy();
}

installApplicationCloseProtection();

// R11/R13：状态感知的外部文件变更检测——仅当编辑器或伴读可见且窗口未隐藏/未
// 收起到托盘时启动 3 秒周期轮询；切回编辑器/伴读或窗口恢复可见时立即补检一次。
let windowHiddenToTray = false;

function shouldPollExternalChanges(): boolean {
  if (didShutdown || document.hidden || windowHiddenToTray) {
    return false;
  }
  return workspace.surface === 'editor' || companionNotes?.isOpen() === true;
}

async function pollExternalChange(): Promise<void> {
  if (!shouldPollExternalChanges()) {
    return;
  }
  try {
    if (companionNotes?.isOpen() === true) {
      const companionTabId = companionNotes.getActiveTabId();
      if (companionTabId !== null) {
        const reloaded = await manager.checkTabExternalChange(companionTabId);
        if (reloaded) {
          const updatedTab = manager.tabList.find(
            (candidate): candidate is MarkdownTabState =>
              candidate.kind === 'markdown' && candidate.id === companionTabId,
          );
          if (updatedTab !== undefined) {
            const md = updatedTab.editor.getMarkdown();
            sourceViews.get(companionTabId)?.syncFromExternal(md);
            if (companionNotes?.isOpen() === true && companionNotes.getActiveTabId() === companionTabId) {
              companionNotes.reloadActiveTabContent(md);
            }
          }
        }
        return;
      }
    }
    const activeId = manager.activeTabId;
    if (activeId !== null) {
      const reloaded = await manager.checkTabExternalChange(activeId);
      if (reloaded) {
        const updatedTab = manager.tabList.find(
          (candidate): candidate is MarkdownTabState =>
            candidate.kind === 'markdown' && candidate.id === activeId,
        );
        if (updatedTab !== undefined) {
          sourceViews.get(activeId)?.syncFromExternal(updatedTab.editor.getMarkdown());
        }
      }
    }
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('[lightink/external-change] check failed', error);
  }
}

function syncExternalChangePolling(triggerImmediate = false): void {
  if (!shouldPollExternalChanges()) {
    if (externalChangeTimer !== null) {
      clearInterval(externalChangeTimer);
      externalChangeTimer = null;
    }
    return;
  }
  if (externalChangeTimer === null) {
    externalChangeTimer = window.setInterval(() => {
      void pollExternalChange();
    }, 3000);
  }
  if (triggerImmediate) {
    void pollExternalChange();
  }
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    windowHiddenToTray = false;
    syncExternalChangePolling(true);
  } else {
    syncExternalChangePolling(false);
  }
});

window.addEventListener('focus', () => {
  windowHiddenToTray = false;
  syncExternalChangePolling(true);
});

syncExternalChangePolling(false);

// Tauri 窗口聚焦事件比 DOM focus 更可靠地覆盖「从其它应用切回 / 托盘恢复」场景。
void (async () => {
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().onFocusChanged(({ payload: focused }) => {
      if (focused) {
        windowHiddenToTray = false;
        syncExternalChangePolling(true);
      }
    });
  } catch {
    // 非 Tauri（纯前端 dev）：仅依赖 DOM focus + visibilitychange。
  }
})();

async function bootstrap(): Promise<void> {
  // Tooltip 层只依赖 document，与应用状态无关：先装好，纯图标控件从第一帧
  // 就有名字。重复调用返回同一控制器，不会重复挂监听。
  installTooltips();
  // R1：先注册单实例 open-file 监听，再取首实例 pending——监听就绪前到达的第二实例
  // 文件由随后的初始 take_pending_file 抽干槽兜底，避免启动竞态内事件被孤立。
  // Runtime association/second-instance opens restore the window and notify;
  // the cold-start take below does not add a success toast.
  let externalOpenOrigin: ExternalOpenOrigin = 'cold-start';
  try {
    const { listen } = await import('@tauri-apps/api/event');
    // Both listeners register in parallel; a file arriving mid-registration is
    // still recovered by the cold-start take_pending_file drain below.
    await Promise.all([
      listen('open-file', () => {
        void invoke<string | null>('take_pending_file')
          .then((path) => {
            if (path !== null) {
              void openExternalAssociationPath(path, externalOpenOrigin);
            }
          })
          .catch(() => undefined);
      }),
      // OS 文件拖入窗口：.md 开标签 / 图片插入 / 其他提示（dragDropEnabled 默认开启，
      // Tauri 把 OS 拖拽拦截为本事件，HTML5 drop 收不到 OS 文件）。
      listen<{ paths: string[] }>('tauri://drag-drop', (event) => {
        void handleOsFileDrop(event.payload.paths);
      }),
    ]);
  } catch {
    // 非 Tauri 环境（纯前端 dev）：无单实例/拖拽事件，忽略。
  }
  // Android 文件关联：content:// 由 MainActivity 复制成缓存文件后经外部打开桥
  // 送达（契约见 src/file/android-view-open.ts；桌面/纯前端桥缺失即 no-op）。
  // 先装运行期通知处理器，再取冷启动期间已落槽的路径按冷启动语义打开。
  const androidViewPending = installExternalOpenBridge((path) => {
    void openExternalAssociationPath(path, externalOpenOrigin);
  });
  // R1：取出启动/关联文件（首实例 argv 经后端 take_pending_file；命令未就绪时静默）。
  const pendingFile = await invoke<string | null>('take_pending_file').catch(() => null);
  // 启动表面按首个待打开文件落定：桌面 Markdown 先进编辑器再打开，书架全程不创建
  // （文件缺失也停在编辑器，只弹既有错误框）；触控 Markdown 由打开本身落到阅读器
  // 表面；无文件 / 电子书由文件打开（或末尾 settleStartupShelf）落到书架。
  const startupPlan = planColdStartSurface(androidViewPending ?? pendingFile, {
    isReaderPath,
    immersive: isImmersiveMarkdownPlatform(),
  });
  // R2：无关联文件冷启动时遵守通用偏好 startupSurface（Android 恒为 shelf）。
  if (
    startupPlan === 'editor' ||
    (androidViewPending === null &&
      pendingFile === null &&
      !isAndroidApp &&
      !isImmersiveMarkdownPlatform() &&
      generalPrefs.startupSurface === 'editor')
  ) {
    workspace.enterEditor();
  }
  // 打开用户主动请求的文件，早于崩溃草稿恢复：遗留草稿的恢复询问绝不能挡住
  // 双击关联文件的打开。
  if (androidViewPending !== null) {
    await openExternalAssociationPath(androidViewPending, 'cold-start');
  }
  if (pendingFile !== null) {
    await openExternalAssociationPath(pendingFile, 'cold-start');
  }
  const requestedTabId = manager.activeTabId;
  // 之后再恢复崩溃遗留的未命名草稿（其副作用：为每个恢复草稿开标签）；恢复出的
  // 标签不得抢走请求文件的焦点。
  await recoverAvailableDrafts();
  if (requestedTabId !== null && manager.activeTabId !== requestedTabId) {
    manager.switchTab(requestedTabId);
  }
  settleStartupShelf();
  externalOpenOrigin = 'runtime';
  // 无标签（无恢复草稿、无启动文件）则新建欢迎标签。
  if (manager.tabList.length === 0) {
    await manager.newTab(i18n.t('welcome.body'));
  }
  // R1：冷启动后延迟 4s 异步静默检测更新；autoCheck=false 时零 IPC 与零外网请求。
  updateService.scheduleAutoCheck();
}

bootstrap().catch((err: unknown) => {
  // eslint-disable-next-line no-console
  console.error('[lightink] bootstrap failed:', err);
  // 启动失败也不能把窗口留在空白 shelf 上。
  settleStartupShelf();
});
