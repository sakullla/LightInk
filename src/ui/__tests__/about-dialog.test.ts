// @vitest-environment jsdom

/**
 * `about-dialog`（R2 / ADR-3）契约：
 *
 * - 版本号走可注入的 `fetchVersion`（生产为 Tauri app API）；非 Tauri 环境的
 *   默认 `resolveAppVersion` 回退 `(dev)`，先渲染回退值、解析成功后替换。
 * - 许可证行固定 GPL-3.0；项目主页显示仓库 URL。
 * - 点击 URL 经 `copyText` 复制（生产为 ui/clipboard 封装）：确认是按钮旁的
 *   内联 `role=status` 反馈（短暂「已复制」后回到复制提示），不弹 toast——
 *   toast 分层低于本模态遮罩（toast.css z 契约），会被自身遮罩压暗且不可点；
 *   复制失败静默（URL 文本仍在，可手动选中复制）。
 * - Esc / 遮罩 / × / 底部按钮关闭；retranslate 换语言不重置已解析版本。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { translate, type LocaleId, type MessageKey } from '../../i18n/messages.js';
import {
  ABOUT_COPY_FEEDBACK_MS,
  ABOUT_VERSION_FALLBACK,
  APP_LICENSE,
  buildAboutDialogLabels,
  OPEN_ABOUT_EVENT,
  openAboutDialog,
  PROJECT_REPOSITORY_URL,
  resolveAppVersion,
  type AboutDialogHandle,
} from '../about-dialog.js';
import {
  createUpdateService,
  type PluginUpdateHandle,
  type UpdateService,
} from '../update-service.js';

let ownedServiceFactoryOverride: (() => UpdateService) | null = null;
vi.mock('../update-service.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../update-service.js')>();
  return {
    ...actual,
    createUpdateService: (...args: Parameters<typeof actual.createUpdateService>) =>
      ownedServiceFactoryOverride
        ? ownedServiceFactoryOverride()
        : actual.createUpdateService(...args),
  };
});

const t =
  (locale: LocaleId) =>
  (key: MessageKey, vars?: Readonly<Record<string, string>>): string =>
    translate(locale, key, vars);

interface OpenOverrides {
  locale?: LocaleId;
  fetchVersion?: () => Promise<string>;
  copyText?: (text: string) => Promise<boolean>;
  openExternalUrl?: (url: string) => Promise<void>;
  updateService?: UpdateService;
  onOpenUpdateDialog?: (update: { version: string }) => void;
}

function openAbout(overrides: OpenOverrides = {}): AboutDialogHandle {
  return openAboutDialog(document, {
    labels: () => buildAboutDialogLabels(t(overrides.locale ?? 'zh-CN')),
    ...(overrides.fetchVersion !== undefined ? { fetchVersion: overrides.fetchVersion } : {}),
    ...(overrides.copyText !== undefined ? { copyText: overrides.copyText } : {}),
    ...(overrides.openExternalUrl !== undefined
      ? { openExternalUrl: overrides.openExternalUrl }
      : {}),
    ...(overrides.updateService !== undefined ? { updateService: overrides.updateService } : {}),
    ...(overrides.onOpenUpdateDialog !== undefined
      ? { onOpenUpdateDialog: overrides.onOpenUpdateDialog }
      : {}),
  });
}

function overlayOf(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.lightink-about-overlay');
}

function actionButton(action: string): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>(
    `[data-about-action="${action}"]`,
  );
  if (button === null) throw new Error(`about action button not found: ${action}`);
  return button;
}

function rowValue(kind: string): string {
  const row = document.querySelector<HTMLElement>(`[data-about-row="${kind}"]`);
  if (row === null) throw new Error(`about row not found: ${kind}`);
  return row.textContent ?? '';
}

/** 等待微任务队列排空（fetchVersion 的 then 落定；走一个宏任务兜底）。 */
async function flushMicrotasks(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

afterEach(() => {
  ownedServiceFactoryOverride = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('resolveAppVersion（版本来源）', () => {
  it('非 Tauri 环境回退 (dev)（jsdom 无 __TAURI_INTERNALS__）', async () => {
    await expect(resolveAppVersion()).resolves.toBe(ABOUT_VERSION_FALLBACK);
  });
});

describe('about 对话框', () => {
  it('挂载 modal 对话框：版本（先回退后解析）/ GPL-3.0 / 项目主页 URL', async () => {
    const handle = openAbout({ fetchVersion: () => Promise.resolve('0.2.31') });
    const overlay = overlayOf();
    expect(overlay).toBe(handle.element);
    const dialog = overlay?.querySelector<HTMLElement>('.lightink-about');
    expect(dialog?.getAttribute('role')).toBe('dialog');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    // 打开瞬间先显示回退值，不闪空。
    expect(rowValue('version')).toContain(ABOUT_VERSION_FALLBACK);
    expect(rowValue('license')).toContain(APP_LICENSE);
    expect(rowValue('repository')).toContain(PROJECT_REPOSITORY_URL);
    expect(rowValue('license')).toContain('GPL-3.0');
    await flushMicrotasks();
    expect(rowValue('version')).toContain('0.2.31');
    expect(rowValue('version')).not.toContain(ABOUT_VERSION_FALLBACK);
  });

  it('版本解析失败保持 (dev) 回退，不弹错', async () => {
    openAbout({ fetchVersion: () => Promise.reject(new Error('ipc down')) });
    await flushMicrotasks();
    expect(rowValue('version')).toContain(ABOUT_VERSION_FALLBACK);
  });

  it('点击项目主页 URL：复制仓库地址并在按钮旁内联「已复制」（不弹 toast）', async () => {
    const copyText = vi.fn().mockResolvedValue(true);
    openAbout({ copyText, fetchVersion: () => Promise.resolve('0.2.31') });
    actionButton('copy-repository').click();
    expect(copyText).toHaveBeenCalledWith(PROJECT_REPOSITORY_URL);
    await flushMicrotasks();
    // 反馈必须是内联的：toast 分层低于模态遮罩，会被自身遮罩压暗且不可点。
    expect(document.querySelector('.lightink-toast')).toBeNull();
    const status = document.querySelector<HTMLElement>(
      '[data-about-row="repository"] [role="status"]',
    );
    expect(status?.getAttribute('aria-live')).toBe('polite');
    expect(status?.dataset.aboutCopyState).toBe('copied');
    expect(status?.textContent).toContain(translate('zh-CN', 'code.copied'));
    // 对话框未被误关：overlay 仍在。
    expect(overlayOf()).not.toBeNull();
  });

  it('内联「已复制」反馈短暂驻留后回到复制提示，期间换语言保持反馈', async () => {
    vi.useFakeTimers();
    try {
      let locale: LocaleId = 'zh-CN';
      const handle = openAboutDialog(document, {
        labels: () => buildAboutDialogLabels(t(locale)),
        copyText: () => Promise.resolve(true),
      });
      actionButton('copy-repository').click();
      await vi.advanceTimersByTimeAsync(0);
      const status = document.querySelector<HTMLElement>(
        '[data-about-row="repository"] [role="status"]',
      );
      expect(status?.dataset.aboutCopyState).toBe('copied');
      locale = 'en';
      handle.retranslate();
      expect(status?.dataset.aboutCopyState).toBe('copied');
      expect(status?.textContent).toContain(translate('en', 'code.copied'));
      vi.advanceTimersByTime(ABOUT_COPY_FEEDBACK_MS + 20);
      expect(status?.dataset.aboutCopyState).toBeUndefined();
      expect(status?.textContent).toContain(translate('en', 'about.copyHint'));
    } finally {
      vi.useRealTimers();
    }
  });

  it('复制失败静默：无反馈状态、无 toast，URL 文本保留可手动复制', async () => {
    const copyText = vi.fn().mockResolvedValue(false);
    openAbout({ copyText });
    actionButton('copy-repository').click();
    await flushMicrotasks();
    const status = document.querySelector<HTMLElement>(
      '[data-about-row="repository"] [role="status"]',
    );
    expect(status?.dataset.aboutCopyState).toBeUndefined();
    expect(status?.textContent).toContain(translate('zh-CN', 'about.copyHint'));
    expect(document.querySelector('.lightink-toast')).toBeNull();
    expect(rowValue('repository')).toContain(PROJECT_REPOSITORY_URL);
  });

  it('Esc / 遮罩 / × / 底部按钮都拆除对话框并恢复背景交互', () => {
    const sibling = document.createElement('div');
    document.body.appendChild(sibling);

    const first = openAbout();
    expect(sibling.inert).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.body.contains(first.element)).toBe(false);
    expect(sibling.inert).toBeFalsy();

    const second = openAbout();
    actionButton('dismiss').click();
    expect(document.body.contains(second.element)).toBe(false);

    const third = openAbout();
    actionButton('close').click();
    expect(document.body.contains(third.element)).toBe(false);

    const fourth = openAbout();
    fourth.element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(document.body.contains(fourth.element)).toBe(false);
  });

  it('retranslate 换语言不重置已解析的版本号', async () => {
    let locale: LocaleId = 'zh-CN';
    const handle = openAboutDialog(document, {
      labels: () => buildAboutDialogLabels(t(locale)),
      fetchVersion: () => Promise.resolve('0.2.31'),
    });
    await flushMicrotasks();
    expect(handle.element.textContent).toContain('关于轻墨');
    locale = 'en';
    handle.retranslate();
    expect(handle.element.textContent).toContain('About LightInk');
    expect(handle.element.textContent).not.toContain('关于轻墨');
    expect(rowValue('version')).toContain('0.2.31');
  });

  it('打开事件名稳定（app-shell 菜单与 main 监听共用）', () => {
    expect(OPEN_ABOUT_EVENT).toBe('lightink:open-about');
  });

  it('点击项目主页链接通过 openExternalUrl 在浏览器打开仓库地址', async () => {
    const openExternalUrl = vi.fn().mockResolvedValue(undefined);
    openAbout({ openExternalUrl });
    actionButton('open-repository').click();
    expect(openExternalUrl).toHaveBeenCalledWith(PROJECT_REPOSITORY_URL);
    await flushMicrotasks();
    expect(overlayOf()).not.toBeNull();
  });

  it('内联更新检查：支持开关自动检测、失败重试与发现新版本打开更新详情', async () => {
    const checkGithubRelease = vi
      .fn()
      .mockRejectedValueOnce(new Error('Network offline'))
      .mockResolvedValueOnce({
        currentVersion: '0.3.11',
        latestVersion: '0.4.0',
        hasUpdate: true,
        notes: 'Release highlights',
        releaseUrl: 'https://github.com/sakullla/LightInk/releases/tag/v0.4.0',
        publishedAt: '2026-12-23T12:00:00Z',
      });
    const service = createUpdateService({
      storage: null,
      getPlatformInfo: async () => ({
        platform: 'macos',
        inAppInstallSupported: false,
        releasePageUrl: 'https://github.com/sakullla/LightInk/releases/latest',
      }),
      checkGithubRelease,
    });
    const onOpenUpdateDialog = vi.fn();

    openAbout({ updateService: service, onOpenUpdateDialog });

    // 切换自动检测开关
    const toggle = document.querySelector<HTMLInputElement>('[data-about-action="toggle-auto-check"]');
    expect(toggle?.checked).toBe(true);
    if (toggle) {
      toggle.checked = false;
      toggle.dispatchEvent(new Event('change'));
    }
    expect(service.getState().autoCheck).toBe(false);

    // 首次手动检查失败 → 内联显示错误与重试按钮
    actionButton('check-update').click();
    await flushMicrotasks();
    const status = document.querySelector<HTMLElement>('[data-about-row="updates"] [role="status"]');
    expect(status?.dataset.updateStatus).toBe('error');
    expect(status?.textContent).toContain('Network offline');
    expect(actionButton('retry-update').hidden).toBe(false);

    // 点击重试 → 发现新版本并展示查看更新按钮
    actionButton('retry-update').click();
    await flushMicrotasks();
    expect(status?.dataset.updateStatus).toBe('available');
    expect(status?.textContent).toContain('0.4.0');
    expect(actionButton('view-update').hidden).toBe(false);

    actionButton('view-update').click();
    expect(overlayOf()).toBeNull();
    expect(onOpenUpdateDialog).toHaveBeenCalledWith(expect.objectContaining({ version: '0.4.0' }));
    service.destroy();
  });

  it('已有缓存更新时再次手动检查失败，仍内联展示错误与重试按钮且保留查看更新入口', async () => {
    const checkGithubRelease = vi
      .fn()
      .mockResolvedValueOnce({
        currentVersion: '0.3.11',
        latestVersion: '0.4.0',
        hasUpdate: true,
        notes: 'Cached update notes',
        releaseUrl: 'https://github.com/sakullla/LightInk/releases/tag/v0.4.0',
        publishedAt: '2026-12-23T12:00:00Z',
      })
      .mockRejectedValueOnce(new Error('Rate limit exceeded'))
      .mockResolvedValueOnce({
        currentVersion: '0.3.11',
        latestVersion: '0.4.0',
        hasUpdate: true,
        notes: 'Cached update notes',
        releaseUrl: 'https://github.com/sakullla/LightInk/releases/tag/v0.4.0',
        publishedAt: '2026-12-23T12:00:00Z',
      });
    const service = createUpdateService({
      storage: null,
      getPlatformInfo: async () => ({
        platform: 'macos',
        inAppInstallSupported: false,
        releasePageUrl: 'https://github.com/sakullla/LightInk/releases/latest',
      }),
      checkGithubRelease,
    });

    // 先由自动检查缓存一个可用更新（或已忽略版本）。
    await service.checkForUpdates({ source: 'auto' });
    expect(service.getState().availableUpdate?.version).toBe('0.4.0');

    openAbout({ updateService: service });
    const status = document.querySelector<HTMLElement>('[data-about-row="updates"] [role="status"]');
    expect(status?.dataset.updateStatus).toBe('available');
    expect(actionButton('view-update').hidden).toBe(false);
    expect(actionButton('retry-update').hidden).toBe(true);

    // 离线/限流时触发手动检查：必须优先展示错误和内联重试入口，不得被 availableUpdate 吞掉。
    actionButton('check-update').click();
    await flushMicrotasks();
    expect(status?.dataset.updateStatus).toBe('error');
    expect(status?.textContent).toContain('Rate limit exceeded');
    expect(actionButton('retry-update').hidden).toBe(false);
    expect(actionButton('view-update').hidden).toBe(false);

    // 点击重试成功后恢复 available 状态并隐藏重试按钮。
    actionButton('retry-update').click();
    await flushMicrotasks();
    expect(status?.dataset.updateStatus).toBe('available');
    expect(actionButton('retry-update').hidden).toBe(true);
    expect(actionButton('view-update').hidden).toBe(false);
    service.destroy();
  });

  it('从关于对话框进入内建更新详情时关闭关于、移交 updateService 所有权且不破坏安装期 Esc/Tab 行为', async () => {
    const sibling = document.createElement('div');
    document.body.appendChild(sibling);

    let finishInstall!: () => void;
    const install = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishInstall = resolve;
        }),
    );
    const relaunchApp = vi.fn().mockResolvedValue(undefined);
    const handle: PluginUpdateHandle = {
      currentVersion: '0.3.11',
      version: '0.4.0',
      body: 'In-app update notes',
      download: vi.fn().mockResolvedValue(undefined),
      install,
    };

    const ownedService = createUpdateService({
      storage: null,
      getPlatformInfo: async () => ({
        platform: 'windows',
        inAppInstallSupported: true,
        releasePageUrl: 'https://github.com/sakullla/LightInk/releases/latest',
      }),
      checkPluginUpdate: async () => handle,
      relaunchApp,
    });
    const destroySpy = vi.spyOn(ownedService, 'destroy');
    ownedServiceFactoryOverride = () => ownedService;

    // 模拟 main.ts 不传 updateService / onOpenUpdateDialog 的调用方式（ownsUpdateService = true）。
    openAbout();
    actionButton('check-update').click();
    await flushMicrotasks();

    // 点击「查看更新」：必须先关闭关于弹窗再打开更新详情，且不得提前销毁 updateService。
    actionButton('view-update').click();
    expect(overlayOf()).toBeNull();
    const updateOverlay = document.querySelector<HTMLElement>('.lightink-update-overlay');
    expect(updateOverlay).not.toBeNull();
    expect(destroySpy).not.toHaveBeenCalled();
    expect(sibling.inert).toBe(true);

    // Tab 焦点陷阱应仅在更新详情对话框内部循环，不落到已关闭的关于弹窗。
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(updateOverlay?.contains(document.activeElement)).toBe(true);

    // 启动原地下载安装并进入 installing 阶段：按 Esc 不得关闭弹窗或销毁 updateService。
    const primaryBtn = updateOverlay?.querySelector<HTMLButtonElement>(
      '[data-update-action="primary"]',
    );
    primaryBtn?.click();
    await flushMicrotasks();
    expect(ownedService.getState().installStage).toBe('installing');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.querySelector('.lightink-update-overlay')).not.toBeNull();
    expect(destroySpy).not.toHaveBeenCalled();

    // 安装完成进入 restarting 阶段：顶部 × 按钮同样被禁用锁定，不会误关弹窗或销毁 updateService。
    finishInstall();
    await flushMicrotasks();
    expect(relaunchApp).toHaveBeenCalledTimes(1);
    expect(ownedService.getState().installStage).toBe('restarting');

    const dismissBtn = updateOverlay?.querySelector<HTMLButtonElement>(
      '[data-update-action="dismiss"]',
    );
    expect(dismissBtn?.disabled).toBe(true);
    dismissBtn?.click();
    expect(document.querySelector('.lightink-update-overlay')).not.toBeNull();
    expect(destroySpy).not.toHaveBeenCalled();

    // 测试收尾：清理锁定中的测试覆盖层与所有权。
    updateOverlay?.remove();
    ownedService.destroy();
    expect(destroySpy).toHaveBeenCalledTimes(1);
  });

  it('从关于对话框进入内建更新详情在空闲态按 Esc 正常关闭并销毁移交的 updateService', async () => {
    const sibling = document.createElement('div');
    document.body.appendChild(sibling);

    const ownedService = createUpdateService({
      storage: null,
      getPlatformInfo: async () => ({
        platform: 'macos',
        inAppInstallSupported: false,
        releasePageUrl: 'https://github.com/sakullla/LightInk/releases/latest',
      }),
      checkGithubRelease: async () => ({
        currentVersion: '0.3.11',
        latestVersion: '0.4.0',
        hasUpdate: true,
        notes: 'Release notes',
        releaseUrl: 'https://github.com/sakullla/LightInk/releases/tag/v0.4.0',
        publishedAt: '2026-12-23T12:00:00Z',
      }),
    });
    const destroySpy = vi.spyOn(ownedService, 'destroy');
    ownedServiceFactoryOverride = () => ownedService;

    openAbout();
    actionButton('check-update').click();
    await flushMicrotasks();

    actionButton('view-update').click();
    expect(overlayOf()).toBeNull();
    expect(document.querySelector('.lightink-update-overlay')).not.toBeNull();
    expect(destroySpy).not.toHaveBeenCalled();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.querySelector('.lightink-update-overlay')).toBeNull();
    expect(sibling.inert).toBeFalsy();
    expect(destroySpy).toHaveBeenCalledTimes(1);
  });
});
