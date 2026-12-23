// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  defaultUpdateDialogLabels,
  mountUpdateBanner,
  openUpdateDialog,
} from '../update-dialog.js';
import {
  createUpdateService,
  UPDATE_AUTO_CHECK_STORAGE_KEY,
  UPDATE_DISMISSED_VERSION_STORAGE_KEY,
  type PluginDownloadEvent,
  type PluginUpdateHandle,
  type ReleaseCheckInfo,
  type UpdaterPlatformInfo,
  type UpdateStorageLike,
} from '../update-service.js';

function createMemoryStorage(initial: Record<string, string> = {}): UpdateStorageLike {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

const WINDOWS_PLATFORM: UpdaterPlatformInfo = {
  platform: 'windows',
  inAppInstallSupported: true,
  releasePageUrl: 'https://github.com/sakullla/LightInk/releases/latest',
};

const MACOS_PLATFORM: UpdaterPlatformInfo = {
  platform: 'macos',
  inAppInstallSupported: false,
  releasePageUrl: 'https://github.com/sakullla/LightInk/releases/latest',
};

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('update-service（R1）', () => {
  it('autoCheck 关闭时启动调度与自动检查均为零请求，且允许手动检查', async () => {
    vi.useFakeTimers();
    const storage = createMemoryStorage({ [UPDATE_AUTO_CHECK_STORAGE_KEY]: 'false' });
    const getPlatformInfo = vi.fn().mockResolvedValue(WINDOWS_PLATFORM);
    const checkPluginUpdate = vi.fn().mockResolvedValue(null);
    const checkGithubRelease = vi.fn();

    const service = createUpdateService({
      storage,
      getPlatformInfo,
      getCurrentVersion: async () => '0.3.11',
      checkPluginUpdate,
      checkGithubRelease,
    });

    service.scheduleAutoCheck(4000);
    await vi.advanceTimersByTimeAsync(10_000);
    const autoResult = await service.checkForUpdates({ source: 'auto' });

    expect(autoResult).toEqual({ kind: 'disabled' });
    expect(getPlatformInfo).not.toHaveBeenCalled();
    expect(checkPluginUpdate).not.toHaveBeenCalled();
    expect(checkGithubRelease).not.toHaveBeenCalled();

    const manualResult = await service.checkForUpdates({ source: 'manual' });
    expect(manualResult).toEqual({
      kind: 'up-to-date',
      currentVersion: '0.3.11',
      latestVersion: '0.3.11',
    });
    expect(getPlatformInfo).toHaveBeenCalledTimes(1);
    expect(checkPluginUpdate).toHaveBeenCalledTimes(1);
    service.destroy();
  });

  it('运行期关闭 autoCheck 立即清除自动更新提示与已挂载提示条', async () => {
    const storage = createMemoryStorage();
    const handle: PluginUpdateHandle = {
      currentVersion: '0.3.11',
      version: '0.4.0',
      body: '### 新特性\n- 应用内更新',
      download: vi.fn().mockResolvedValue(undefined),
      install: vi.fn().mockResolvedValue(undefined),
    };
    const service = createUpdateService({
      storage,
      getPlatformInfo: async () => WINDOWS_PLATFORM,
      checkPluginUpdate: async () => handle,
    });

    const banner = mountUpdateBanner(document, {
      service,
      labels: () => defaultUpdateDialogLabels('zh-CN'),
      onOpenDetails: vi.fn(),
    });
    expect(banner.element.hidden).toBe(true);

    const res = await service.checkForUpdates({ source: 'auto' });
    expect(res.kind).toBe('available');
    expect(service.getState().autoPromptVisible).toBe(true);
    expect(banner.element.hidden).toBe(false);
    expect(banner.element.textContent).toContain('0.4.0');

    service.setAutoCheck(false);
    expect(service.getState().autoCheck).toBe(false);
    expect(service.getState().autoPromptVisible).toBe(false);
    expect(banner.element.hidden).toBe(true);
    expect(storage.getItem(UPDATE_AUTO_CHECK_STORAGE_KEY)).toBe('false');

    banner.destroy();
    service.destroy();
  });

  it('忽略某版本后重启不再自动提示，直到出现更高版本或手动检查', async () => {
    const storage = createMemoryStorage();
    let remoteVersion = '0.4.0';
    const makeHandle = (): PluginUpdateHandle => ({
      currentVersion: '0.3.11',
      version: remoteVersion,
      body: 'Release notes',
      download: vi.fn().mockResolvedValue(undefined),
      install: vi.fn().mockResolvedValue(undefined),
    });

    const first = createUpdateService({
      storage,
      getPlatformInfo: async () => WINDOWS_PLATFORM,
      checkPluginUpdate: async () => makeHandle(),
    });
    await first.checkForUpdates({ source: 'auto' });
    first.ignoreVersion('0.4.0');
    expect(storage.getItem(UPDATE_DISMISSED_VERSION_STORAGE_KEY)).toBe('0.4.0');
    first.destroy();

    // 模拟重启后再次自动检测同一版本：不再自动提示。
    const second = createUpdateService({
      storage,
      getPlatformInfo: async () => WINDOWS_PLATFORM,
      checkPluginUpdate: async () => makeHandle(),
    });
    const autoSame = await second.checkForUpdates({ source: 'auto' });
    expect(autoSame.kind).toBe('available');
    if (autoSame.kind === 'available') {
      expect(autoSame.dismissed).toBe(true);
    }
    expect(second.getState().autoPromptVisible).toBe(false);

    // 出现更高版本：恢复自动提示。
    remoteVersion = '0.4.1';
    const autoNewer = await second.checkForUpdates({ source: 'auto' });
    expect(autoNewer.kind).toBe('available');
    if (autoNewer.kind === 'available') {
      expect(autoNewer.dismissed).toBe(false);
    }
    expect(second.getState().autoPromptVisible).toBe(true);
    second.destroy();
  });

  it('支持原地安装的平台：下载进度、取消与重启前保护回调生效', async () => {
    let releaseDownload!: () => void;
    let emitEvent!: (event: PluginDownloadEvent) => void;
    const install = vi.fn().mockResolvedValue(undefined);
    const relaunchApp = vi.fn().mockResolvedValue(undefined);
    const beforeRestart = vi.fn<() => Promise<'proceed' | 'cancel'>>().mockResolvedValue('cancel');

    const handle: PluginUpdateHandle = {
      currentVersion: '0.3.11',
      version: '0.4.0',
      body: '- Improved reader',
      download: vi.fn((onEvent) => {
        emitEvent = onEvent ?? (() => undefined);
        return new Promise<void>((resolve) => {
          releaseDownload = resolve;
        });
      }),
      install,
    };

    const service = createUpdateService({
      storage: createMemoryStorage(),
      getPlatformInfo: async () => WINDOWS_PLATFORM,
      checkPluginUpdate: async () => handle,
      beforeRestart,
      relaunchApp,
    });
    await service.checkForUpdates({ source: 'manual' });

    // 1. 测试下载中取消：不会触发 beforeRestart/install/relaunch。
    const cancelledRun = service.downloadAndInstall();
    emitEvent({ event: 'Started', data: { contentLength: 1000 } });
    emitEvent({ event: 'Progress', data: { chunkLength: 400 } });
    expect(service.getState().progress).toEqual({
      downloadedBytes: 400,
      totalBytes: 1000,
      percent: 40,
    });
    service.cancelDownload();
    releaseDownload();
    expect(await cancelledRun).toBe('cancelled');
    expect(service.getState().installStage).toBe('cancelled');
    expect(beforeRestart).not.toHaveBeenCalled();
    expect(install).not.toHaveBeenCalled();

    // 2. 测试下载完成后被未保存文稿/运行中任务回调拦截：不执行 install/relaunch。
    const blockedRun = service.downloadAndInstall();
    emitEvent({ event: 'Started', data: { contentLength: 1000 } });
    emitEvent({ event: 'Finished' });
    releaseDownload();
    expect(await blockedRun).toBe('cancelled');
    expect(beforeRestart).toHaveBeenCalledTimes(1);
    expect(service.getState().installStage).toBe('blocked');
    expect(install).not.toHaveBeenCalled();
    expect(relaunchApp).not.toHaveBeenCalled();

    // 3. 确认放行后执行 install 与 relaunch。
    beforeRestart.mockResolvedValueOnce('proceed');
    const proceedRun = service.downloadAndInstall();
    emitEvent({ event: 'Finished' });
    releaseDownload();
    expect(await proceedRun).toBe('installed');
    expect(install).toHaveBeenCalledTimes(1);
    expect(relaunchApp).toHaveBeenCalledTimes(1);
    service.destroy();
  });

  it('非原地平台或更新清单不可用时平滑降级为前往下载页并唤起外部浏览器', async () => {
    const release: ReleaseCheckInfo = {
      currentVersion: '0.3.11',
      latestVersion: '0.4.0',
      hasUpdate: true,
      notes: 'macOS DMG release',
      releaseUrl: 'https://github.com/sakullla/LightInk/releases/tag/v0.4.0',
      publishedAt: '2026-12-23T10:00:00Z',
    };
    const openReleasePage = vi.fn().mockResolvedValue(undefined);
    const checkPluginUpdate = vi.fn().mockRejectedValue(new Error('latest.json missing'));

    // 1. macOS 降级（不调 plugin-updater）
    const macService = createUpdateService({
      storage: createMemoryStorage(),
      getPlatformInfo: async () => MACOS_PLATFORM,
      checkPluginUpdate,
      checkGithubRelease: async () => release,
      openReleasePage,
    });
    const macRes = await macService.checkForUpdates({ source: 'manual' });
    expect(checkPluginUpdate).not.toHaveBeenCalled();
    expect(macRes.kind).toBe('available');
    expect(macService.getState().availableUpdate?.inAppInstallSupported).toBe(false);

    const dialog = openUpdateDialog(document, {
      service: macService,
      labels: () => defaultUpdateDialogLabels('zh-CN'),
    });
    const primary = dialog.element.querySelector<HTMLButtonElement>('[data-update-action="primary"]');
    expect(primary?.dataset.updateMode).toBe('download-page');
    expect(primary?.textContent).toBe('前往下载页');
    primary?.click();
    expect(openReleasePage).toHaveBeenCalledWith(
      'https://github.com/sakullla/LightInk/releases/tag/v0.4.0',
    );
    dialog.close();
    macService.destroy();

    // 2. Windows 更新清单不可用时兜底 GitHub Release 并降级为下载页
    const winFallback = createUpdateService({
      storage: createMemoryStorage(),
      getPlatformInfo: async () => WINDOWS_PLATFORM,
      checkPluginUpdate,
      checkGithubRelease: async () => release,
      openReleasePage,
    });
    const winRes = await winFallback.checkForUpdates({ source: 'manual' });
    expect(checkPluginUpdate).toHaveBeenCalledTimes(1);
    expect(winRes.kind).toBe('available');
    expect(winFallback.getState().availableUpdate?.inAppInstallSupported).toBe(false);
    expect(winFallback.getState().availableUpdate?.source).toBe('github-release');
    winFallback.destroy();
  });

  it('断网或限流时自动检查静默忽略、手动检查返回错误并可重试', async () => {
    const checkGithubRelease = vi
      .fn<() => Promise<ReleaseCheckInfo>>()
      .mockRejectedValueOnce(new Error('Network offline'))
      .mockRejectedValueOnce(new Error('Network offline'))
      .mockResolvedValueOnce({
        currentVersion: '0.3.11',
        latestVersion: '0.3.11',
        hasUpdate: false,
        notes: '',
        releaseUrl: 'https://github.com/sakullla/LightInk/releases/latest',
        publishedAt: null,
      });

    const service = createUpdateService({
      storage: createMemoryStorage(),
      getPlatformInfo: async () => MACOS_PLATFORM,
      checkGithubRelease,
    });

    const autoErr = await service.checkForUpdates({ source: 'auto' });
    expect(autoErr).toEqual({ kind: 'error', message: 'Network offline' });
    expect(service.getState().autoPromptVisible).toBe(false);
    expect(service.getState().lastCheck).toBeNull();

    const manualErr = await service.checkForUpdates({ source: 'manual' });
    expect(manualErr).toEqual({ kind: 'error', message: 'Network offline' });
    expect(service.getState().lastCheck).toEqual({ kind: 'error', message: 'Network offline' });

    const retryRes = await service.checkForUpdates({ source: 'manual' });
    expect(retryRes).toEqual({
      kind: 'up-to-date',
      currentVersion: '0.3.11',
      latestVersion: '0.3.11',
    });
    service.destroy();
  });
});
