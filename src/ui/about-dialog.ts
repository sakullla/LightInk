/**
 * `about-dialog` — 关于对话框（R1 / R2 / ADR-1 / ADR-2）。
 *
 * - 版本号走 Tauri app API（`plugin:app|version`，`core:default` 已授权），
 *   非 Tauri 环境一律回退 `(dev)` 字面量，不弹错；
 * - 项目主页同时提供「在浏览器打开」（经 Rust `open_in_browser` 白名单
 *   校验后唤起系统浏览器）与「复制链接」（`ui/clipboard`，按钮旁内联
 *   `role=status` 反馈，不弹 toast 以免被本模态遮罩压暗）；
 * - 内联「软件更新」区：展示「自动检测更新」开关与「立即检查更新」按钮，
 *   检查中 / 已是最新 / 发现新版本（直达更新详情）/ 失败与重试均内联呈现；
 * - 打开通道：document CustomEvent `'lightink:open-about'`，语言切换经
 *   `retranslate()` 覆盖且保留已解析版本号与更新状态。
 */

import { adoptDialogSurfaceTheme, inferDialogThemeHost } from './confirm-dialog.js';
import { createIcon } from './icons.js';
import { labelModal, mountModalFocus } from './modal-focus.js';
import { writeClipboardText } from './clipboard.js';
import type { TranslateFn } from './help-guide.js';
import {
  defaultUpdateDialogLabels,
  openUpdateDialog,
  type UpdateUiLocale,
} from './update-dialog.js';
import {
  createUpdateService,
  type UpdateAvailableInfo,
  type UpdateService,
  type UpdateServiceState,
} from './update-service.js';

/** 帮助菜单「关于」打开对话框的 document CustomEvent 名（单一来源）。 */
export const OPEN_ABOUT_EVENT = 'lightink:open-about';

/** 非 Tauri 环境的版本回退字面量（不进 i18n：它是版本值而非文案）。 */
export const ABOUT_VERSION_FALLBACK = '(dev)';

/** 内联「已复制」反馈的驻留时长（对齐 assistant/code-highlight 惯例）。 */
export const ABOUT_COPY_FEEDBACK_MS = 1500;

/** 开源许可（单一权威；About 展示与未来它处复用）。 */
export const APP_LICENSE = 'GPL-3.0';

/** 项目主页（README/落地页同一仓库地址）。 */
export const PROJECT_REPOSITORY_URL = 'https://github.com/sakullla/LightInk';

/**
 * 解析应用版本：Tauri `getVersion()` 失败 / 空值 / 非 Tauri 环境回退
 * `(dev)`（capture fixture 的 IPC 对未知命令返回 null，同样命中回退）。
 */
export async function resolveAppVersion(): Promise<string> {
  try {
    const { getVersion } = await import('@tauri-apps/api/app');
    const version = await getVersion();
    return typeof version === 'string' && version.trim() !== ''
      ? version
      : ABOUT_VERSION_FALLBACK;
  } catch {
    return ABOUT_VERSION_FALLBACK;
  }
}

async function defaultOpenExternalUrl(url: string): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('open_in_browser', { url });
}

export interface AboutDialogLabels {
  readonly title: string;
  readonly close: string;
  readonly versionLabel: string;
  readonly licenseLabel: string;
  readonly repositoryLabel: string;
  readonly copyHint: string;
  /** 复制成功内联反馈的文案（复用 `code.copied`）。 */
  readonly copied: string;
  readonly copyFailed?: string;
  readonly openInBrowser?: string;
  readonly copyLink?: string;
  readonly updatesLabel?: string;
  readonly autoCheckLabel?: string;
  readonly checkForUpdates?: string;
  readonly checkingUpdates?: string;
  readonly upToDate?: string;
  readonly updateAvailable?: (version: string) => string;
  readonly viewUpdate?: string;
  readonly retry?: string;
}

function inferLocaleFromTitle(title: string): UpdateUiLocale {
  return /[\u4e00-\u9fff]/.test(title) ? 'zh-CN' : 'en';
}

function defaultExtraLabels(locale: UpdateUiLocale): Required<
  Pick<
    AboutDialogLabels,
    | 'openInBrowser'
    | 'copyLink'
    | 'updatesLabel'
    | 'autoCheckLabel'
    | 'checkForUpdates'
    | 'checkingUpdates'
    | 'upToDate'
    | 'updateAvailable'
    | 'viewUpdate'
    | 'retry'
  >
> {
  if (locale === 'en') {
    return {
      openInBrowser: 'Open in Browser',
      copyLink: 'Copy Link',
      updatesLabel: 'Software Updates',
      autoCheckLabel: 'Check for updates automatically',
      checkForUpdates: 'Check for Updates',
      checkingUpdates: 'Checking for updates…',
      upToDate: 'You’re up to date.',
      updateAvailable: (version) => `Update available: v${version}`,
      viewUpdate: 'View Update',
      retry: 'Retry',
    };
  }
  return {
    openInBrowser: '在浏览器打开',
    copyLink: '复制链接',
    updatesLabel: '软件更新',
    autoCheckLabel: '自动检测更新',
    checkForUpdates: '立即检查更新',
    checkingUpdates: '正在检查更新…',
    upToDate: '当前已是最新版本。',
    updateAvailable: (version) => `发现新版本 v${version}`,
    viewUpdate: '查看更新',
    retry: '重试',
  };
}

/** 由 messages.ts 目录构造关于文案（对新增更新/浏览器直达字段提供双语回退）。 */
export function buildAboutDialogLabels(t: TranslateFn): AboutDialogLabels {
  const title = t('about.title');
  const extras = defaultExtraLabels(inferLocaleFromTitle(title));
  return {
    title,
    close: t('dialog.close'),
    versionLabel: t('about.version'),
    licenseLabel: t('about.license'),
    repositoryLabel: t('about.repository'),
    copyHint: t('about.copyHint'),
    copied: t('code.copied'),
    copyFailed: t('toast.copyFailed'),
    ...extras,
  };
}

export interface AboutDialogOptions {
  readonly labels: () => AboutDialogLabels;
  /** 复制主题令牌的宿主；缺省按当前 library/reader 表面推断。 */
  readonly themeHost?: HTMLElement | null;
  /** 版本来源（测试注入；缺省 Tauri API + `(dev)` 回退）。 */
  readonly fetchVersion?: () => Promise<string>;
  /** 复制动作（测试注入；缺省 `ui/clipboard` 封装）。 */
  readonly copyText?: (text: string) => Promise<boolean>;
  /** 外部浏览器打开动作（测试注入；缺省 Rust `open_in_browser`）。 */
  readonly openExternalUrl?: (url: string) => Promise<void>;
  /** 共享更新服务（宿主注入；缺省按需创建局部实例）。 */
  readonly updateService?: UpdateService;
  /** 点击「查看更新」时的宿主回调（缺省打开内建 `openUpdateDialog`）。 */
  readonly onOpenUpdateDialog?: (update: UpdateAvailableInfo) => void;
}

export interface AboutDialogHandle {
  /** 挂到 body 的 overlay 根节点（测试断言用）。 */
  readonly element: HTMLElement;
  /** 关闭并拆除（Esc / 遮罩 / × / 底部按钮同路径）。 */
  close(): void;
  /** 宿主卸载用：只拆除。 */
  destroy(): void;
  /** 语言切换后按当前 labels 重渲染（已解析版本与更新状态保留）。 */
  retranslate(): void;
}

/** 打开关于对话框（全局模态，挂 body）。 */
export function openAboutDialog(doc: Document, options: AboutDialogOptions): AboutDialogHandle {
  let closed = false;
  let releaseModal: (() => void) | null = null;
  let resolvedVersion: string | null = null;
  let ownsUpdateService = false;
  const updateService =
    options.updateService ??
    (() => {
      ownsUpdateService = true;
      return createUpdateService();
    })();

  // ── DOM ────────────────────────────────────────────────────────────
  const overlay = doc.createElement('div');
  overlay.className = 'lightink-modal-overlay lightink-about-overlay';
  const dialog = doc.createElement('div');
  dialog.className = 'lightink-modal-dialog lightink-about';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');

  const head = doc.createElement('div');
  head.className = 'lightink-modal-head';
  const title = doc.createElement('div');
  title.className = 'lightink-modal-title';
  const dismiss = doc.createElement('button');
  dismiss.type = 'button';
  dismiss.className = 'lightink-modal-dismiss';
  dismiss.append(createIcon(doc, 'close'));
  dismiss.dataset.aboutAction = 'dismiss';
  head.append(title, dismiss);

  const body = doc.createElement('div');
  body.className = 'lightink-about-body';

  /** 标签 + 值 行工厂（版本 / 许可两行）。 */
  const row = (kind: 'version' | 'license'): { label: HTMLElement; value: HTMLElement } => {
    const item = doc.createElement('div');
    item.className = 'lightink-about-row';
    item.dataset.aboutRow = kind;
    const label = doc.createElement('span');
    label.className = 'lightink-about-row-label';
    const value = doc.createElement('span');
    value.className = 'lightink-about-row-value';
    item.append(label, value);
    body.appendChild(item);
    return { label, value };
  };
  const versionRow = row('version');
  const licenseRow = row('license');

  // 项目主页：提供在浏览器打开 + 复制链接，并保留按钮旁内联 status 反馈。
  const repository = doc.createElement('div');
  repository.className = 'lightink-about-row lightink-about-row--repository';
  repository.dataset.aboutRow = 'repository';
  const repositoryLabel = doc.createElement('span');
  repositoryLabel.className = 'lightink-about-row-label';
  const repositoryValue = doc.createElement('span');
  repositoryValue.className = 'lightink-about-row-value';
  const repositoryOpenButton = doc.createElement('button');
  repositoryOpenButton.type = 'button';
  repositoryOpenButton.className = 'lightink-about-repository';
  repositoryOpenButton.dataset.aboutAction = 'open-repository';
  repositoryOpenButton.textContent = PROJECT_REPOSITORY_URL;
  const repoActions = doc.createElement('span');
  repoActions.className = 'lightink-about-repo-actions';
  const copyButton = doc.createElement('button');
  copyButton.type = 'button';
  copyButton.className = 'lightink-about-inline-btn';
  copyButton.dataset.aboutAction = 'copy-repository';
  const copyHint = doc.createElement('span');
  copyHint.className = 'lightink-about-copy-hint';
  copyHint.setAttribute('role', 'status');
  copyHint.setAttribute('aria-live', 'polite');
  repoActions.append(copyButton, copyHint);
  repositoryValue.append(repositoryOpenButton, repoActions);
  repository.append(repositoryLabel, repositoryValue);
  body.appendChild(repository);

  // 软件更新区：自动检测开关 + 立即检查按钮 + 内联状态与重试（不被遮罩遮挡）。
  const updatesRow = doc.createElement('div');
  updatesRow.className = 'lightink-about-row lightink-about-row--updates';
  updatesRow.dataset.aboutRow = 'updates';

  const updatesHeader = doc.createElement('div');
  updatesHeader.className = 'lightink-about-updates-header';
  const updatesLabel = doc.createElement('span');
  updatesLabel.className = 'lightink-about-row-label';
  const checkUpdateBtn = doc.createElement('button');
  checkUpdateBtn.type = 'button';
  checkUpdateBtn.className = 'lightink-about-inline-btn';
  checkUpdateBtn.dataset.aboutAction = 'check-update';
  updatesHeader.append(updatesLabel, checkUpdateBtn);

  const autoCheckLabel = doc.createElement('label');
  autoCheckLabel.className = 'lightink-about-updates-toggle';
  const autoCheckInput = doc.createElement('input');
  autoCheckInput.type = 'checkbox';
  autoCheckInput.dataset.aboutAction = 'toggle-auto-check';
  const autoCheckText = doc.createElement('span');
  autoCheckLabel.append(autoCheckInput, autoCheckText);

  const updateStatusRow = doc.createElement('div');
  updateStatusRow.className = 'lightink-about-updates-status';
  updateStatusRow.setAttribute('role', 'status');
  updateStatusRow.setAttribute('aria-live', 'polite');
  const updateStatusText = doc.createElement('span');
  const viewUpdateBtn = doc.createElement('button');
  viewUpdateBtn.type = 'button';
  viewUpdateBtn.className = 'lightink-about-inline-btn';
  viewUpdateBtn.dataset.aboutAction = 'view-update';
  viewUpdateBtn.hidden = true;
  const retryUpdateBtn = doc.createElement('button');
  retryUpdateBtn.type = 'button';
  retryUpdateBtn.className = 'lightink-about-inline-btn';
  retryUpdateBtn.dataset.aboutAction = 'retry-update';
  retryUpdateBtn.hidden = true;
  updateStatusRow.append(updateStatusText, viewUpdateBtn, retryUpdateBtn);

  updatesRow.append(updatesHeader, autoCheckLabel, updateStatusRow);
  body.appendChild(updatesRow);

  const footer = doc.createElement('div');
  footer.className = 'lightink-modal-actions lightink-about-footer';
  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'lightink-modal-btn lightink-about-close';
  closeBtn.dataset.aboutAction = 'close';
  footer.appendChild(closeBtn);

  dialog.append(head, body, footer);
  overlay.appendChild(dialog);
  labelModal(dialog, title);

  const resolvedLabels = () => {
    const l = options.labels();
    const extras = defaultExtraLabels(inferLocaleFromTitle(l.title));
    return {
      ...extras,
      ...l,
    };
  };

  // ── 复制与浏览器打开 ──────────────────────────────────────────────
  let copyFeedbackActive = false;
  let copyFailed = false;
  let copyFeedbackTimer: number | null = null;
  const renderCopyHint = (): void => {
    const l = resolvedLabels();
    copyButton.toggleAttribute('data-copied', copyFeedbackActive);
    copyButton.textContent = copyFeedbackActive ? l.copied : copyFailed ? l.copyFailed ?? l.retry : l.copyLink;
    copyHint.textContent = copyFeedbackActive ? l.copied : l.copyHint;
    if (copyFeedbackActive) {
      copyHint.dataset.aboutCopyState = 'copied';
    } else {
      delete copyHint.dataset.aboutCopyState;
    }
  };
  const copyRepository = (): void => {
    const copyText = options.copyText ?? writeClipboardText;
    void copyText(PROJECT_REPOSITORY_URL).catch(() => false).then((ok) => {
      if (closed) return;
      copyFeedbackActive = ok;
      copyFailed = !ok;
      renderCopyHint();
      if (copyFeedbackTimer !== null) window.clearTimeout(copyFeedbackTimer);
      copyFeedbackTimer = window.setTimeout(() => {
        copyFeedbackTimer = null;
        if (closed) return;
        copyFeedbackActive = false;
        copyFailed = false;
        renderCopyHint();
      }, ABOUT_COPY_FEEDBACK_MS);
    });
  };
  const openRepository = (): void => {
    const openUrl = options.openExternalUrl ?? defaultOpenExternalUrl;
    void openUrl(PROJECT_REPOSITORY_URL).catch(() => undefined);
  };
  repositoryOpenButton.addEventListener('click', openRepository);
  copyButton.addEventListener('click', copyRepository);

  // ── 软件更新交互 ──────────────────────────────────────────────────
  const renderUpdateState = (state: UpdateServiceState = updateService.getState()): void => {
    const l = resolvedLabels();
    updatesLabel.textContent = l.updatesLabel;
    autoCheckText.textContent = l.autoCheckLabel;
    autoCheckInput.checked = state.autoCheck;
    checkUpdateBtn.textContent = state.checking ? l.checkingUpdates : l.checkForUpdates;
    checkUpdateBtn.disabled = state.checking;
    viewUpdateBtn.textContent = l.viewUpdate;
    retryUpdateBtn.textContent = l.retry;

    viewUpdateBtn.hidden = true;
    retryUpdateBtn.hidden = true;

    if (state.checking) {
      updateStatusRow.dataset.updateStatus = 'checking';
      updateStatusText.textContent = l.checkingUpdates;
      return;
    }
    if (state.lastCheck?.kind === 'error') {
      updateStatusRow.dataset.updateStatus = 'error';
      updateStatusText.textContent = state.lastCheck.message;
      retryUpdateBtn.hidden = false;
      viewUpdateBtn.hidden = state.availableUpdate === null;
      return;
    }
    if (state.availableUpdate !== null) {
      updateStatusRow.dataset.updateStatus = 'available';
      updateStatusText.textContent = l.updateAvailable(state.availableUpdate.version);
      viewUpdateBtn.hidden = false;
      return;
    }
    if (state.lastCheck?.kind === 'up-to-date') {
      updateStatusRow.dataset.updateStatus = 'up-to-date';
      updateStatusText.textContent = l.upToDate;
      return;
    }
    delete updateStatusRow.dataset.updateStatus;
    updateStatusText.textContent = '';
  };

  autoCheckInput.addEventListener('change', () => {
    updateService.setAutoCheck(autoCheckInput.checked);
  });
  checkUpdateBtn.addEventListener('click', () => {
    void updateService.checkForUpdates({ source: 'manual' });
  });
  retryUpdateBtn.addEventListener('click', () => {
    void updateService.checkForUpdates({ source: 'manual' });
  });
  viewUpdateBtn.addEventListener('click', () => {
    const update = updateService.getState().availableUpdate;
    if (update === null) return;
    if (options.onOpenUpdateDialog) {
      close();
      options.onOpenUpdateDialog(update);
      return;
    }
    const locale = inferLocaleFromTitle(options.labels().title);
    const transferOwnership = ownsUpdateService;
    if (transferOwnership) {
      ownsUpdateService = false;
    }
    close();
    openUpdateDialog(doc, {
      service: updateService,
      update,
      labels: () => defaultUpdateDialogLabels(locale),
      themeHost: options.themeHost,
      ...(transferOwnership ? { onClose: () => updateService.destroy() } : {}),
    });
  });

  const unsubscribeUpdates = updateService.subscribe((next) => {
    if (!closed) renderUpdateState(next);
  });

  // ── 关闭路径 ──────────────────────────────────────────────────────
  const close = (): void => {
    if (closed) return;
    closed = true;
    unsubscribeUpdates();
    if (ownsUpdateService) {
      updateService.destroy();
    }
    if (copyFeedbackTimer !== null) {
      window.clearTimeout(copyFeedbackTimer);
      copyFeedbackTimer = null;
    }
    releaseModal?.();
    overlay.remove();
  };

  dismiss.addEventListener('click', close);
  closeBtn.addEventListener('click', close);
  overlay.addEventListener('pointerdown', (event) => {
    if (event.target === overlay) {
      close();
    }
  });

  // ── 渲染（labels getter → retranslate 覆盖；版本随解析结果更新）───
  function render(): void {
    const l = resolvedLabels();
    title.textContent = l.title;
    dismiss.setAttribute('aria-label', l.close);
    dismiss.title = l.close;
    versionRow.label.textContent = l.versionLabel;
    versionRow.value.textContent = resolvedVersion ?? ABOUT_VERSION_FALLBACK;
    licenseRow.label.textContent = l.licenseLabel;
    licenseRow.value.textContent = APP_LICENSE;
    repositoryLabel.textContent = l.repositoryLabel;
    repositoryOpenButton.setAttribute(
      'aria-label',
      `${l.openInBrowser}: ${PROJECT_REPOSITORY_URL}`,
    );
    repositoryOpenButton.title = l.openInBrowser;
    copyButton.setAttribute('aria-label', `${l.copyLink}: ${PROJECT_REPOSITORY_URL}`);
    copyButton.title = l.copyHint;
    renderCopyHint();
    renderUpdateState();
    closeBtn.textContent = l.close;
  }

  render();
  const themeHost = options.themeHost === undefined ? inferDialogThemeHost(doc) : options.themeHost;
  if (themeHost !== null) {
    adoptDialogSurfaceTheme(overlay, themeHost);
  }
  releaseModal = mountModalFocus(doc, overlay, dialog, {
    initialFocus: closeBtn,
    onEscape: close,
  });

  // 版本异步落定：先显示回退值，解析成功后替换（对话框已关或来源抛错
  // 均保持回退值，不弹错——ADR-3 失败边界）。
  void (options.fetchVersion ?? resolveAppVersion)()
    .then((version) => {
      if (closed) return;
      resolvedVersion = version;
      versionRow.value.textContent = version;
    })
    .catch(() => undefined);

  return {
    element: overlay,
    close,
    destroy: close,
    retranslate: () => {
      if (closed) return;
      render();
    },
  };
}
