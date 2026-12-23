/**
 * `update-service` — 应用内更新检测、原地安装与关闭控制编排（R1 / ADR-1）。
 *
 * 核心契约：
 * - 本地设备级偏好键：`lightink.update.autoCheck`（默认 `true`）、
 *   `lightink.update.dismissedVersion`（默认 `''`），不纳入跨设备同步白名单；
 * - 当 `autoCheck === false` 时，启动延迟自动检测与 `checkForUpdates({ source: 'auto' })`
 *   直接短路返回 `{ kind: 'disabled' }`，**零 IPC 与零外网请求**；运行期关闭开关
 *   立即清除任何自动更新提示状态；
 * - 手动检查不受 `autoCheck` 限制，失败时返回可读错误原因供设置中心/关于弹窗内联重试；
 * - 支持原地安装的桌面平台（Windows / Linux AppImage）优先走 `@tauri-apps/plugin-updater`
 *   校验签名与下载，若清单不可用自动兜底到 Rust `check_github_release_update` 并降级为
 *   「前往下载页」；非原地平台（macOS ad-hoc / Linux `.deb` / Android）直接走兜底检查；
 * - 两段式下载与安装：`download()` 完成后、调用 `install()` / `relaunch()` 前执行
 *   `beforeRestart` 保护回调（未保存 Markdown 文稿、进行中的同步或整本翻译），防止
 *   Windows 安装器静默关闭进程导致丢稿或中断写入。
 */

import { ABOUT_VERSION_FALLBACK, resolveAppVersion } from './about-dialog.js';

export const UPDATE_AUTO_CHECK_STORAGE_KEY = 'lightink.update.autoCheck';
export const UPDATE_DISMISSED_VERSION_STORAGE_KEY = 'lightink.update.dismissedVersion';
export const AUTO_UPDATE_CHECK_DELAY_MS = 4000;
export const GITHUB_RELEASES_LATEST_URL = 'https://github.com/sakullla/LightInk/releases/latest';

export interface UpdateStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface UpdaterPlatformInfo {
  readonly platform: string;
  readonly inAppInstallSupported: boolean;
  readonly releasePageUrl: string;
}

export interface ReleaseCheckInfo {
  readonly currentVersion: string;
  readonly latestVersion: string;
  readonly hasUpdate: boolean;
  readonly notes: string;
  readonly releaseUrl: string;
  readonly publishedAt: string | null;
}

export interface UpdateDownloadProgress {
  readonly downloadedBytes: number;
  readonly totalBytes: number | null;
  readonly percent: number | null;
}

export interface UpdateAvailableInfo {
  readonly currentVersion: string;
  readonly version: string;
  readonly notes: string;
  readonly releaseUrl: string;
  readonly publishedAt: string | null;
  readonly inAppInstallSupported: boolean;
  readonly platform: string;
  readonly source: 'tauri-updater' | 'github-release';
}

export type UpdateCheckSource = 'auto' | 'manual';

export type UpdateCheckResult =
  | { readonly kind: 'disabled' }
  | {
      readonly kind: 'up-to-date';
      readonly currentVersion: string;
      readonly latestVersion: string;
    }
  | {
      readonly kind: 'available';
      readonly update: UpdateAvailableInfo;
      readonly dismissed: boolean;
    }
  | {
      readonly kind: 'error';
      readonly message: string;
    };

export type UpdateInstallStage =
  | 'idle'
  | 'downloading'
  | 'installing'
  | 'restarting'
  | 'cancelled'
  | 'blocked'
  | 'error';

export type BeforeInstallGuardResult = 'proceed' | 'cancel';

export type PluginDownloadEvent =
  | { readonly event: 'Started'; readonly data: { readonly contentLength?: number } }
  | { readonly event: 'Progress'; readonly data: { readonly chunkLength: number } }
  | { readonly event: 'Finished' };

/** 抽象 `@tauri-apps/plugin-updater` 的 `Update` 实例，便于单元测试注入。 */
export interface PluginUpdateHandle {
  readonly currentVersion: string;
  readonly version: string;
  readonly date?: string;
  readonly body?: string;
  download(onEvent?: (event: PluginDownloadEvent) => void): Promise<void>;
  install(): Promise<void>;
  close?(): Promise<void>;
}

export interface UpdateServiceState {
  readonly autoCheck: boolean;
  readonly dismissedVersion: string;
  readonly checking: boolean;
  readonly checkSource: UpdateCheckSource | null;
  readonly lastCheck: UpdateCheckResult | null;
  readonly availableUpdate: UpdateAvailableInfo | null;
  readonly autoPromptVisible: boolean;
  readonly installStage: UpdateInstallStage;
  readonly progress: UpdateDownloadProgress | null;
  readonly installError: string | null;
}

export interface UpdateServiceDeps {
  readonly storage?: UpdateStorageLike | null;
  readonly getPlatformInfo?: () => Promise<UpdaterPlatformInfo>;
  readonly getCurrentVersion?: () => Promise<string>;
  readonly checkPluginUpdate?: () => Promise<PluginUpdateHandle | null>;
  readonly checkGithubRelease?: () => Promise<ReleaseCheckInfo>;
  readonly openReleasePage?: (url: string) => Promise<void>;
  readonly relaunchApp?: () => Promise<void>;
  /**
   * 在安装/重启前执行的保护回调：由宿主检查未保存文稿、运行中同步与整本翻译。
   * 返回 `'cancel'` 时中止安装与重启。
   */
  readonly beforeRestart?: () => Promise<BeforeInstallGuardResult>;
  readonly setTimeoutFn?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimeoutFn?: (id: ReturnType<typeof setTimeout>) => void;
}

export interface UpdateService {
  getState(): UpdateServiceState;
  subscribe(listener: (state: UpdateServiceState) => void): () => void;
  setAutoCheck(enabled: boolean): void;
  dismissAutoPrompt(): void;
  ignoreVersion(version?: string): void;
  clearIgnoredVersion(): void;
  scheduleAutoCheck(delayMs?: number): void;
  cancelScheduledAutoCheck(): void;
  checkForUpdates(options?: { readonly source?: UpdateCheckSource }): Promise<UpdateCheckResult>;
  downloadAndInstall(): Promise<'installed' | 'cancelled' | 'error' | 'unsupported'>;
  cancelDownload(): void;
  openDownloadPage(url?: string): Promise<void>;
  destroy(): void;
}

export function loadUpdateAutoCheck(storage: UpdateStorageLike | null | undefined): boolean {
  if (storage == null) return true;
  try {
    const raw = storage.getItem(UPDATE_AUTO_CHECK_STORAGE_KEY);
    if (raw === null) return true;
    const normalized = raw.trim().toLowerCase();
    return normalized !== 'false' && normalized !== '0';
  } catch {
    return true;
  }
}

export function saveUpdateAutoCheck(
  storage: UpdateStorageLike | null | undefined,
  enabled: boolean,
): void {
  if (storage == null) return;
  try {
    storage.setItem(UPDATE_AUTO_CHECK_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // 忽略配额/隐私模式写异常
  }
}

export function loadDismissedUpdateVersion(storage: UpdateStorageLike | null | undefined): string {
  if (storage == null) return '';
  try {
    return normalizeVersion(storage.getItem(UPDATE_DISMISSED_VERSION_STORAGE_KEY) ?? '');
  } catch {
    return '';
  }
}

export function saveDismissedUpdateVersion(
  storage: UpdateStorageLike | null | undefined,
  version: string,
): void {
  if (storage == null) return;
  const normalized = normalizeVersion(version);
  try {
    storage.setItem(UPDATE_DISMISSED_VERSION_STORAGE_KEY, normalized);
  } catch {
    // 忽略配额/隐私模式写异常
  }
}

export function normalizeVersion(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('v') || trimmed.startsWith('V')) {
    return trimmed.slice(1);
  }
  return trimmed;
}

function errorMessageOf(error: unknown): string {
  if (typeof error === 'string' && error.trim() !== '') return error.trim();
  if (error instanceof Error && error.message.trim() !== '') return error.message.trim();
  if (
    error !== null &&
    typeof error === 'object' &&
    'message' in error &&
    typeof (error as { message?: unknown }).message === 'string' &&
    (error as { message: string }).message.trim() !== ''
  ) {
    return (error as { message: string }).message.trim();
  }
  return 'Update check failed';
}

function releaseUrlForVersion(version: string, fallback: string): string {
  const normalized = normalizeVersion(version);
  if (/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(normalized)) {
    return `https://github.com/sakullla/LightInk/releases/tag/v${normalized}`;
  }
  return fallback;
}

async function defaultGetPlatformInfo(): Promise<UpdaterPlatformInfo> {
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const info = await invoke<UpdaterPlatformInfo>('updater_platform_info');
    if (info && typeof info.platform === 'string') {
      return info;
    }
  } catch {
    // 非 Tauri 环境回退降级平台信息
  }
  return {
    platform: 'unknown',
    inAppInstallSupported: false,
    releasePageUrl: GITHUB_RELEASES_LATEST_URL,
  };
}

async function defaultCheckPluginUpdate(): Promise<PluginUpdateHandle | null> {
  const { check } = await import('@tauri-apps/plugin-updater');
  return check();
}

async function defaultCheckGithubRelease(): Promise<ReleaseCheckInfo> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<ReleaseCheckInfo>('check_github_release_update');
}

async function defaultOpenReleasePage(url: string): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('open_in_browser', { url });
}

async function defaultRelaunchApp(): Promise<void> {
  const { relaunch } = await import('@tauri-apps/plugin-process');
  await relaunch();
}

function defaultStorage(): UpdateStorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function createUpdateService(deps: UpdateServiceDeps = {}): UpdateService {
  const storage = deps.storage === undefined ? defaultStorage() : deps.storage;
  const getPlatformInfo = deps.getPlatformInfo ?? defaultGetPlatformInfo;
  const getCurrentVersion = deps.getCurrentVersion ?? resolveAppVersion;
  const checkPluginUpdate = deps.checkPluginUpdate ?? defaultCheckPluginUpdate;
  const checkGithubRelease = deps.checkGithubRelease ?? defaultCheckGithubRelease;
  const openReleasePage = deps.openReleasePage ?? defaultOpenReleasePage;
  const relaunchApp = deps.relaunchApp ?? defaultRelaunchApp;
  const setTimeoutFn = deps.setTimeoutFn ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimeoutFn = deps.clearTimeoutFn ?? ((id) => clearTimeout(id));

  let state: UpdateServiceState = {
    autoCheck: loadUpdateAutoCheck(storage),
    dismissedVersion: loadDismissedUpdateVersion(storage),
    checking: false,
    checkSource: null,
    lastCheck: null,
    availableUpdate: null,
    autoPromptVisible: false,
    installStage: 'idle',
    progress: null,
    installError: null,
  };

  const listeners = new Set<(next: UpdateServiceState) => void>();
  let scheduledTimer: ReturnType<typeof setTimeout> | null = null;
  let activePluginHandle: PluginUpdateHandle | null = null;
  let inFlightCheck: Promise<UpdateCheckResult> | null = null;
  let inFlightSource: UpdateCheckSource | null = null;
  let installGeneration = 0;
  let destroyed = false;

  const notify = (): void => {
    for (const listener of listeners) {
      listener(state);
    }
  };

  const setState = (patch: Partial<UpdateServiceState>): void => {
    state = { ...state, ...patch };
    notify();
  };

  const releasePluginHandle = (): void => {
    const prev = activePluginHandle;
    activePluginHandle = null;
    if (prev?.close) {
      void prev.close().catch(() => undefined);
    }
  };

  const cancelScheduledAutoCheck = (): void => {
    if (scheduledTimer !== null) {
      clearTimeoutFn(scheduledTimer);
      scheduledTimer = null;
    }
  };

  const setAutoCheck = (enabled: boolean): void => {
    const next = enabled === true;
    saveUpdateAutoCheck(storage, next);
    if (!next) {
      cancelScheduledAutoCheck();
      setState({
        autoCheck: false,
        autoPromptVisible: false,
      });
    } else {
      setState({ autoCheck: true });
    }
  };

  const dismissAutoPrompt = (): void => {
    if (!state.autoPromptVisible) return;
    setState({ autoPromptVisible: false });
  };

  const ignoreVersion = (version?: string): void => {
    const target = normalizeVersion(version ?? state.availableUpdate?.version ?? '');
    if (target === '') return;
    saveDismissedUpdateVersion(storage, target);
    setState({
      dismissedVersion: target,
      autoPromptVisible: false,
      lastCheck:
        state.lastCheck?.kind === 'available' &&
        normalizeVersion(state.lastCheck.update.version) === target
          ? { ...state.lastCheck, dismissed: true }
          : state.lastCheck,
    });
  };

  const clearIgnoredVersion = (): void => {
    saveDismissedUpdateVersion(storage, '');
    setState({ dismissedVersion: '' });
  };

  const runGithubFallbackCheck = async (
    platform: UpdaterPlatformInfo,
  ): Promise<UpdateCheckResult> => {
    const release = await checkGithubRelease();
    const latest = normalizeVersion(release.latestVersion);
    const current = normalizeVersion(release.currentVersion);
    if (!release.hasUpdate) {
      return {
        kind: 'up-to-date',
        currentVersion: current,
        latestVersion: latest,
      };
    }
    const update: UpdateAvailableInfo = {
      currentVersion: current,
      version: latest,
      notes: release.notes,
      releaseUrl: release.releaseUrl || releaseUrlForVersion(latest, platform.releasePageUrl),
      publishedAt: release.publishedAt,
      inAppInstallSupported: false,
      platform: platform.platform,
      source: 'github-release',
    };
    const dismissed = state.dismissedVersion !== '' && state.dismissedVersion === latest;
    return {
      kind: 'available',
      update,
      dismissed,
    };
  };

  const executeCheck = async (source: UpdateCheckSource): Promise<UpdateCheckResult> => {
    if (source === 'auto' && !state.autoCheck) {
      return { kind: 'disabled' };
    }

    setState({
      checking: true,
      checkSource: source,
      installError: null,
    });

    try {
      const platform = await getPlatformInfo();
      if (destroyed) {
        return { kind: 'disabled' };
      }
      if (source === 'auto' && !state.autoCheck) {
        setState({ checking: false, checkSource: null, autoPromptVisible: false });
        return { kind: 'disabled' };
      }

      let result: UpdateCheckResult;
      if (platform.inAppInstallSupported) {
        try {
          const handle = await checkPluginUpdate();
          if (handle !== null) {
            releasePluginHandle();
            activePluginHandle = handle;
            const version = normalizeVersion(handle.version);
            const currentVersion = normalizeVersion(handle.currentVersion);
            const update: UpdateAvailableInfo = {
              currentVersion,
              version,
              notes: (handle.body ?? '').trim(),
              releaseUrl: releaseUrlForVersion(version, platform.releasePageUrl),
              publishedAt: handle.date ?? null,
              inAppInstallSupported: true,
              platform: platform.platform,
              source: 'tauri-updater',
            };
            const dismissed = state.dismissedVersion !== '' && state.dismissedVersion === version;
            result = { kind: 'available', update, dismissed };
          } else {
            releasePluginHandle();
            const current = normalizeVersion(await getCurrentVersion());
            result = {
              kind: 'up-to-date',
              currentVersion: current || ABOUT_VERSION_FALLBACK,
              latestVersion: current || ABOUT_VERSION_FALLBACK,
            };
          }
        } catch (pluginError) {
          releasePluginHandle();
          // 更新清单不可用时平滑兜底到 GitHub Release API 并降级为跳转下载页；
          // 若兜底也失败（离线/限流），再上报错误。
          try {
            result = await runGithubFallbackCheck(platform);
          } catch (fallbackError) {
            result = {
              kind: 'error',
              message: errorMessageOf(fallbackError ?? pluginError),
            };
          }
        }
      } else {
        releasePluginHandle();
        result = await runGithubFallbackCheck(platform);
      }

      if (destroyed) {
        return { kind: 'disabled' };
      }
      if (source === 'auto' && !state.autoCheck) {
        setState({
          checking: false,
          checkSource: null,
          autoPromptVisible: false,
        });
        return { kind: 'disabled' };
      }

      if (result.kind === 'available') {
        const shouldShowAutoPrompt = source === 'auto' && state.autoCheck && !result.dismissed;
        setState({
          checking: false,
          checkSource: null,
          lastCheck: result,
          availableUpdate: result.update,
          autoPromptVisible: shouldShowAutoPrompt ? true : state.autoPromptVisible && state.autoCheck,
          installStage: state.installStage === 'error' ? 'idle' : state.installStage,
          installError: null,
        });
      } else if (result.kind === 'up-to-date') {
        setState({
          checking: false,
          checkSource: null,
          lastCheck: result,
          availableUpdate: null,
          autoPromptVisible: false,
          installStage: 'idle',
          progress: null,
          installError: null,
        });
      } else {
        // 自动检查失败静默忽略：不弹提示，也不覆盖已有可用更新态；
        // 手动检查将失败原因写入 lastCheck 供界面内联展示与重试。
        setState({
          checking: false,
          checkSource: null,
          lastCheck: source === 'manual' ? result : state.lastCheck,
          autoPromptVisible: source === 'auto' ? false : state.autoPromptVisible,
        });
      }
      return result;
    } catch (error) {
      const result: UpdateCheckResult = {
        kind: 'error',
        message: errorMessageOf(error),
      };
      if (!destroyed) {
        setState({
          checking: false,
          checkSource: null,
          lastCheck: source === 'manual' ? result : state.lastCheck,
          autoPromptVisible: source === 'auto' ? false : state.autoPromptVisible,
        });
      }
      return result;
    }
  };

  const checkForUpdates = (options?: {
    readonly source?: UpdateCheckSource;
  }): Promise<UpdateCheckResult> => {
    const source: UpdateCheckSource = options?.source ?? 'manual';
    if (source === 'auto' && !state.autoCheck) {
      return Promise.resolve({ kind: 'disabled' });
    }
    if (inFlightCheck !== null) {
      // 若自动检查正在进行且用户触发了手动检查，等同一承诺并在必要时补写状态。
      if (source === 'manual' && inFlightSource === 'auto') {
        return inFlightCheck.then((res) => {
          if (res.kind === 'error' && !destroyed) {
            setState({ lastCheck: res });
          }
          return res;
        });
      }
      return inFlightCheck;
    }
    inFlightSource = source;
    const promise = executeCheck(source).finally(() => {
      if (inFlightCheck === promise) {
        inFlightCheck = null;
        inFlightSource = null;
      }
    });
    inFlightCheck = promise;
    return promise;
  };

  const scheduleAutoCheck = (delayMs: number = AUTO_UPDATE_CHECK_DELAY_MS): void => {
    cancelScheduledAutoCheck();
    if (destroyed || !state.autoCheck) {
      return;
    }
    scheduledTimer = setTimeoutFn(() => {
      scheduledTimer = null;
      if (destroyed || !state.autoCheck) {
        return;
      }
      void checkForUpdates({ source: 'auto' });
    }, Math.max(0, delayMs));
  };

  const cancelDownload = (): void => {
    if (state.installStage !== 'downloading') {
      return;
    }
    installGeneration += 1;
    setState({
      installStage: 'cancelled',
      progress: null,
      installError: null,
    });
  };

  const downloadAndInstall = async (): Promise<
    'installed' | 'cancelled' | 'error' | 'unsupported'
  > => {
    const handle = activePluginHandle;
    if (!state.availableUpdate?.inAppInstallSupported || handle === null) {
      return 'unsupported';
    }
    if (state.installStage === 'downloading' || state.installStage === 'installing') {
      return 'cancelled';
    }

    const token = ++installGeneration;
    let downloadedBytes = 0;
    let totalBytes: number | null = null;

    setState({
      installStage: 'downloading',
      progress: { downloadedBytes: 0, totalBytes: null, percent: null },
      installError: null,
    });

    try {
      await handle.download((event) => {
        if (destroyed || token !== installGeneration) return;
        if (event.event === 'Started') {
          totalBytes =
            typeof event.data.contentLength === 'number' && event.data.contentLength > 0
              ? event.data.contentLength
              : null;
          setState({
            progress: {
              downloadedBytes,
              totalBytes,
              percent: totalBytes !== null ? 0 : null,
            },
          });
        } else if (event.event === 'Progress') {
          downloadedBytes += Math.max(0, event.data.chunkLength);
          const percent =
            totalBytes !== null && totalBytes > 0
              ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))
              : null;
          setState({
            progress: { downloadedBytes, totalBytes, percent },
          });
        } else if (event.event === 'Finished') {
          setState({
            progress: {
              downloadedBytes: totalBytes ?? downloadedBytes,
              totalBytes,
              percent: 100,
            },
          });
        }
      });

      if (destroyed || token !== installGeneration) {
        return 'cancelled';
      }

      // 在触发 install() 之前执行未保存文稿与后台任务保护：
      // Windows 上 install() 启动 NSIS 后会自动关闭进程，必须在 install() 前拦截。
      if (deps.beforeRestart) {
        const decision = await deps.beforeRestart();
        if (destroyed || token !== installGeneration || decision !== 'proceed') {
          if (!destroyed && token === installGeneration) {
            setState({
              installStage: 'blocked',
              installError: null,
            });
          }
          return 'cancelled';
        }
      }

      if (destroyed || token !== installGeneration) {
        return 'cancelled';
      }

      setState({ installStage: 'installing', installError: null });
      await handle.install();
      if (destroyed || token !== installGeneration) {
        return 'cancelled';
      }

      setState({ installStage: 'restarting', installError: null });
      await relaunchApp();
      return 'installed';
    } catch (error) {
      if (destroyed || token !== installGeneration) {
        return 'cancelled';
      }
      setState({
        installStage: 'error',
        installError: errorMessageOf(error),
      });
      return 'error';
    }
  };

  const openDownloadPage = async (url?: string): Promise<void> => {
    const target = url ?? state.availableUpdate?.releaseUrl ?? GITHUB_RELEASES_LATEST_URL;
    await openReleasePage(target);
  };

  const destroy = (): void => {
    destroyed = true;
    installGeneration += 1;
    cancelScheduledAutoCheck();
    releasePluginHandle();
    listeners.clear();
  };

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setAutoCheck,
    dismissAutoPrompt,
    ignoreVersion,
    clearIgnoredVersion,
    scheduleAutoCheck,
    cancelScheduledAutoCheck,
    checkForUpdates,
    downloadAndInstall,
    cancelDownload,
    openDownloadPage,
    destroy,
  };
}
