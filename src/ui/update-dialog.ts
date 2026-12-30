/**
 * `update-dialog` — 更新详情弹窗与非阻塞自动更新提示条（R1 / ADR-1）。
 *
 * - 支持原地安装的平台（Windows / Linux AppImage）：展示版本对比、更新日志、
 *   「立即下载并安装」、实时下载进度条、取消下载以及安装/重启状态；
 * - 不支持原地安装的平台（macOS ad-hoc / Linux `.deb` / Android）或清单回退态：
 *   平滑降级为「前往下载页」并经 `open_in_browser` 打开对应 Release 页；
 * - 任何状态下均支持「稍后提醒」与「忽略此版本」，状态实时同步自 `UpdateService`。
 */

import { adoptDialogSurfaceTheme, inferDialogThemeHost } from './confirm-dialog.js';
import { createIcon } from './icons.js';
import { labelModal, mountModalFocus } from './modal-focus.js';
import type {
  UpdateAvailableInfo,
  UpdateDownloadProgress,
  UpdateService,
  UpdateServiceState,
} from './update-service.js';

export type UpdateUiLocale = 'zh-CN' | 'en';

export interface UpdateDialogLabels {
  readonly title: string;
  readonly close: string;
  readonly releaseNotesTitle: string;
  readonly emptyNotes: string;
  readonly downloadAndInstall: string;
  readonly goToDownloadPage: string;
  readonly remindLater: string;
  readonly skipVersion: string;
  readonly cancelDownload: string;
  readonly retry: string;
  readonly fallbackHint: string;
  readonly downloading: string;
  readonly downloadingProgress: (percent: number, downloaded: string, total: string) => string;
  readonly downloadingBytes: (downloaded: string) => string;
  readonly installing: string;
  readonly restarting: string;
  readonly downloadCancelled: string;
  readonly installBlocked: string;
  readonly bannerTitle: (version: string) => string;
  readonly bannerView: string;
  readonly bannerDismiss: string;
}

export function defaultUpdateDialogLabels(locale: UpdateUiLocale): UpdateDialogLabels {
  if (locale === 'en') {
    return {
      title: 'Software Update Available',
      close: 'Close',
      releaseNotesTitle: 'What’s New',
      emptyNotes: 'No release notes provided for this version.',
      downloadAndInstall: 'Download & Install',
      goToDownloadPage: 'Go to Download Page',
      remindLater: 'Remind Me Later',
      skipVersion: 'Skip This Version',
      cancelDownload: 'Cancel Download',
      retry: 'Retry',
      fallbackHint:
        'Download the installer from GitHub Releases to update this build.',
      downloading: 'Downloading update…',
      downloadingProgress: (percent, downloaded, total) =>
        `Downloading… ${percent}% (${downloaded} / ${total})`,
      downloadingBytes: (downloaded) => `Downloading… ${downloaded}`,
      installing: 'Verifying and installing update…',
      restarting: 'Restarting LightInk to finish updating…',
      downloadCancelled: 'Download cancelled.',
      installBlocked: 'Update paused because you have unsaved work or running tasks.',
      bannerTitle: (version) => `LightInk v${version} is available`,
      bannerView: 'View Update',
      bannerDismiss: 'Dismiss',
    };
  }
  return {
    title: '发现新版本',
    close: '关闭',
    releaseNotesTitle: '更新日志',
    emptyNotes: '此版本未提供详细更新说明。',
    downloadAndInstall: '立即下载并安装',
    goToDownloadPage: '前往下载页',
    remindLater: '稍后提醒',
    skipVersion: '忽略此版本',
    cancelDownload: '取消下载',
    retry: '重试',
    fallbackHint: '此版本需要前往 GitHub 发布页下载安装包。',
    downloading: '正在下载更新…',
    downloadingProgress: (percent, downloaded, total) =>
      `正在下载… ${percent}%（${downloaded} / ${total}）`,
    downloadingBytes: (downloaded) => `正在下载… ${downloaded}`,
    installing: '正在校验签名并安装更新…',
    restarting: '正在重启轻墨以完成更新…',
    downloadCancelled: '已取消下载。',
    installBlocked: '存在未保存文稿或进行中的任务，已暂停安装重启。',
    bannerTitle: (version) => `发现新版本 v${version}`,
    bannerView: '查看更新',
    bannerDismiss: '关闭',
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}

export function summarizeReleaseNotes(notes: string): string {
  for (const rawLine of notes.split(/\r?\n/)) {
    const cleaned = rawLine
      .trim()
      .replace(/^#{1,6}\s+/, '')
      .replace(/^[-*•]\s+/, '')
      .trim();
    if (cleaned !== '') {
      return cleaned.length > 96 ? `${cleaned.slice(0, 95)}…` : cleaned;
    }
  }
  return '';
}

/** Format plain release notes without inserting HTML from the update feed. */
function renderNotes(container: HTMLElement, notes: string): void {
  const doc = container.ownerDocument;
  const fragment = doc.createDocumentFragment();
  let list: HTMLUListElement | null = null;
  for (const raw of notes.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      list = null;
      continue;
    }
    const bullet = /^[-*•]\s+(.+)/.exec(line);
    if (bullet) {
      if (!list) {
        list = doc.createElement('ul');
        fragment.append(list);
      }
      const entry = doc.createElement('li');
      entry.textContent = bullet[1]!;
      list.append(entry);
    } else {
      list = null;
      const heading = /^#{1,6}\s+(.+)/.exec(line);
      const paragraph = doc.createElement(heading ? 'h3' : 'p');
      paragraph.textContent = heading?.[1] ?? line;
      fragment.append(paragraph);
    }
  }
  container.replaceChildren(fragment);
}

export interface UpdateDialogOptions {
  readonly service: UpdateService;
  readonly update?: UpdateAvailableInfo;
  readonly labels: () => UpdateDialogLabels;
  readonly themeHost?: HTMLElement | null;
  readonly onClose?: () => void;
}

export interface UpdateDialogHandle {
  readonly element: HTMLElement;
  close(): void;
  destroy(): void;
  retranslate(): void;
}

export function openUpdateDialog(
  doc: Document,
  options: UpdateDialogOptions,
): UpdateDialogHandle {
  let closed = false;
  let releaseModal: (() => void) | null = null;

  const initialUpdate = options.update ?? options.service.getState().availableUpdate;

  const overlay = doc.createElement('div');
  overlay.className = 'lightink-modal-overlay lightink-update-overlay';

  const dialog = doc.createElement('div');
  dialog.className = 'lightink-modal-dialog lightink-update-dialog';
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
  dismiss.dataset.updateAction = 'dismiss';
  head.append(title, dismiss);

  const summary = doc.createElement('div');
  summary.className = 'lightink-update-summary';
  const versions = doc.createElement('div');
  versions.className = 'lightink-update-versions';
  const currentSpan = doc.createElement('span');
  currentSpan.className = 'lightink-update-version-current';
  const arrowSpan = doc.createElement('span');
  arrowSpan.className = 'lightink-update-version-arrow';
  arrowSpan.textContent = '→';
  const targetSpan = doc.createElement('span');
  targetSpan.className = 'lightink-update-version-target';
  versions.append(currentSpan, arrowSpan, targetSpan);
  const dateSpan = doc.createElement('span');
  dateSpan.className = 'lightink-update-date';
  summary.append(versions, dateSpan);

  const notesLabel = doc.createElement('div');
  notesLabel.className = 'lightink-update-notes-label';
  const notesBox = doc.createElement('div');
  notesBox.className = 'lightink-update-notes';

  const fallbackNote = doc.createElement('p');
  fallbackNote.className = 'lightink-update-fallback-note';
  fallbackNote.hidden = true;

  const progressWrap = doc.createElement('div');
  progressWrap.className = 'lightink-update-progress-wrap';
  progressWrap.hidden = true;
  const progressTrack = doc.createElement('div');
  progressTrack.className = 'lightink-update-progress-track';
  progressTrack.setAttribute('role', 'progressbar');
  progressTrack.setAttribute('aria-valuemin', '0');
  progressTrack.setAttribute('aria-valuemax', '100');
  const progressBar = doc.createElement('div');
  progressBar.className = 'lightink-update-progress-bar';
  progressTrack.appendChild(progressBar);
  progressWrap.appendChild(progressTrack);

  const statusLine = doc.createElement('p');
  statusLine.className = 'lightink-update-status';
  statusLine.setAttribute('role', 'status');
  statusLine.setAttribute('aria-live', 'polite');
  statusLine.hidden = true;

  const footer = doc.createElement('div');
  footer.className = 'lightink-update-footer';
  const secondaryActions = doc.createElement('div');
  secondaryActions.className = 'lightink-update-footer-secondary';
  const primaryActions = doc.createElement('div');
  primaryActions.className = 'lightink-update-footer-primary';

  const skipBtn = doc.createElement('button');
  skipBtn.type = 'button';
  skipBtn.className = 'lightink-modal-btn lightink-modal-btn--plain';
  skipBtn.dataset.updateAction = 'skip-version';

  const laterBtn = doc.createElement('button');
  laterBtn.type = 'button';
  laterBtn.className = 'lightink-modal-btn lightink-modal-btn--plain';
  laterBtn.dataset.updateAction = 'remind-later';

  const fallbackOpenBtn = doc.createElement('button');
  fallbackOpenBtn.type = 'button';
  fallbackOpenBtn.className = 'lightink-modal-btn lightink-modal-btn--plain';
  fallbackOpenBtn.dataset.updateAction = 'open-download-fallback';
  fallbackOpenBtn.hidden = true;

  const cancelDownloadBtn = doc.createElement('button');
  cancelDownloadBtn.type = 'button';
  cancelDownloadBtn.className = 'lightink-modal-btn lightink-modal-btn--plain';
  cancelDownloadBtn.dataset.updateAction = 'cancel-download';
  cancelDownloadBtn.hidden = true;

  const primaryBtn = doc.createElement('button');
  primaryBtn.type = 'button';
  primaryBtn.className = 'lightink-modal-btn lightink-modal-btn--primary';
  primaryBtn.dataset.updateAction = 'primary';

  secondaryActions.append(skipBtn, laterBtn);
  primaryActions.append(fallbackOpenBtn, cancelDownloadBtn, primaryBtn);
  footer.append(secondaryActions, primaryActions);

  const details = doc.createElement('div');
  details.className = 'lightink-update-details';
  details.setAttribute('role', 'region');
  details.tabIndex = 0;
  details.append(summary, notesLabel, notesBox, fallbackNote);
  dialog.append(head, details, progressWrap, statusLine, footer);
  let renderedNotes: string | null = null;
  overlay.appendChild(dialog);
  labelModal(dialog, title);

  const activeUpdate = (): UpdateAvailableInfo | null =>
    options.service.getState().availableUpdate ?? initialUpdate ?? null;

  const formatProgressText = (
    labels: UpdateDialogLabels,
    progress: UpdateDownloadProgress | null,
  ): string => {
    if (progress === null) return labels.downloading;
    if (progress.totalBytes !== null && progress.percent !== null) {
      return labels.downloadingProgress(
        progress.percent,
        formatBytes(progress.downloadedBytes),
        formatBytes(progress.totalBytes),
      );
    }
    if (progress.downloadedBytes > 0) {
      return labels.downloadingBytes(formatBytes(progress.downloadedBytes));
    }
    return labels.downloading;
  };

  const render = (state: UpdateServiceState = options.service.getState()): void => {
    const l = options.labels();
    const update = activeUpdate();

    title.textContent = l.title;
    dismiss.setAttribute('aria-label', l.close);
    dismiss.title = l.close;
    notesLabel.textContent = l.releaseNotesTitle;
    details.setAttribute('aria-label', l.releaseNotesTitle);
    skipBtn.textContent = l.skipVersion;
    laterBtn.textContent = l.remindLater;
    cancelDownloadBtn.textContent = l.cancelDownload;
    fallbackOpenBtn.textContent = l.goToDownloadPage;
    fallbackNote.textContent = l.fallbackHint;

    if (update !== null) {
      currentSpan.textContent = `v${update.currentVersion}`;
      targetSpan.textContent = `v${update.version}`;
      dateSpan.textContent = update.publishedAt ? update.publishedAt.slice(0, 10) : '';
      dateSpan.hidden = dateSpan.textContent === '';
      const notes = update.notes.trim() || l.emptyNotes;
      if (renderedNotes !== notes) {
        renderNotes(notesBox, notes);
        renderedNotes = notes;
      }
      fallbackNote.hidden = update.inAppInstallSupported;
    }

    const stage = state.installStage;
    const isDownloading = stage === 'downloading';
    const isInstalling = stage === 'installing' || stage === 'restarting';
    const inApp = update?.inAppInstallSupported === true;

    progressWrap.hidden = !isDownloading && !isInstalling;
    if (isDownloading) {
      const pct = state.progress?.percent ?? null;
      if (pct !== null) {
        progressBar.classList.remove('is-indeterminate');
        progressBar.style.width = `${pct}%`;
        progressTrack.setAttribute('aria-valuenow', String(pct));
      } else {
        progressBar.classList.add('is-indeterminate');
        progressBar.style.width = '';
        progressTrack.removeAttribute('aria-valuenow');
      }
    } else if (isInstalling) {
      progressBar.classList.remove('is-indeterminate');
      progressBar.style.width = '100%';
      progressTrack.setAttribute('aria-valuenow', '100');
    }

    statusLine.classList.toggle('is-error', stage === 'error');
    if (isDownloading) {
      statusLine.hidden = false;
      statusLine.textContent = formatProgressText(l, state.progress);
    } else if (stage === 'installing') {
      statusLine.hidden = false;
      statusLine.textContent = l.installing;
    } else if (stage === 'restarting') {
      statusLine.hidden = false;
      statusLine.textContent = l.restarting;
    } else if (stage === 'cancelled') {
      statusLine.hidden = false;
      statusLine.textContent = l.downloadCancelled;
    } else if (stage === 'blocked') {
      statusLine.hidden = false;
      statusLine.textContent = l.installBlocked;
    } else if (stage === 'error') {
      statusLine.hidden = false;
      statusLine.textContent = state.installError ?? l.fallbackHint;
    } else {
      statusLine.hidden = true;
      statusLine.textContent = '';
    }

    cancelDownloadBtn.hidden = !isDownloading;
    fallbackOpenBtn.hidden = !(inApp && stage === 'error');
    primaryBtn.hidden = isDownloading;
    primaryBtn.disabled = isInstalling || update === null;
    skipBtn.disabled = isDownloading || isInstalling || update === null;
    laterBtn.disabled = isInstalling;
    dismiss.disabled = isInstalling;

    if (inApp) {
      primaryBtn.textContent = stage === 'error' ? l.retry : l.downloadAndInstall;
      primaryBtn.dataset.updateMode = 'install';
    } else {
      primaryBtn.textContent = l.goToDownloadPage;
      primaryBtn.dataset.updateMode = 'download-page';
    }
  };

  const unsubscribe = options.service.subscribe((next) => {
    if (!closed) render(next);
  });

  const close = (): void => {
    if (closed) return;
    closed = true;
    unsubscribe();
    releaseModal?.();
    overlay.remove();
    options.onClose?.();
  };

  const isInstallLocked = (): boolean => {
    const stage = options.service.getState().installStage;
    return stage === 'installing' || stage === 'restarting';
  };

  dismiss.addEventListener('click', () => {
    if (!isInstallLocked()) {
      close();
    }
  });
  laterBtn.addEventListener('click', () => {
    if (isInstallLocked()) return;
    options.service.dismissAutoPrompt();
    close();
  });
  skipBtn.addEventListener('click', () => {
    const update = activeUpdate();
    if (update !== null) {
      options.service.ignoreVersion(update.version);
    }
    close();
  });
  cancelDownloadBtn.addEventListener('click', () => {
    options.service.cancelDownload();
  });
  fallbackOpenBtn.addEventListener('click', () => {
    const update = activeUpdate();
    void options.service.openDownloadPage(update?.releaseUrl);
  });
  primaryBtn.addEventListener('click', () => {
    const update = activeUpdate();
    if (update === null) return;
    if (update.inAppInstallSupported) {
      void options.service.downloadAndInstall();
    } else {
      void options.service.openDownloadPage(update.releaseUrl);
    }
  });

  overlay.addEventListener('pointerdown', (event) => {
    if (event.target === overlay && !isInstallLocked()) {
      close();
    }
  });

  render();
  const themeHost = options.themeHost === undefined ? inferDialogThemeHost(doc) : options.themeHost;
  if (themeHost !== null) {
    adoptDialogSurfaceTheme(overlay, themeHost);
  }
  releaseModal = mountModalFocus(doc, overlay, dialog, {
    initialFocus: primaryBtn,
    onEscape: () => {
      if (!isInstallLocked()) {
        close();
      }
    },
  });

  return {
    element: overlay,
    close,
    destroy: close,
    retranslate: () => {
      if (!closed) render();
    },
  };
}

export interface UpdateBannerOptions {
  readonly service: UpdateService;
  readonly labels: () => UpdateDialogLabels;
  readonly onOpenDetails: (update: UpdateAvailableInfo) => void;
  readonly container?: HTMLElement;
}

export interface UpdateBannerHandle {
  readonly element: HTMLElement;
  retranslate(): void;
  destroy(): void;
}

/**
 * 挂载非阻塞自动更新提示条：仅当 `autoPromptVisible && availableUpdate` 为真时可见；
 * 关闭自动检测、忽略版本或点击关闭均立即隐藏，绝不抢夺焦点或打断读写。
 */
export function mountUpdateBanner(
  doc: Document,
  options: UpdateBannerOptions,
): UpdateBannerHandle {
  const banner = doc.createElement('aside');
  banner.className = 'lightink-update-banner';
  banner.setAttribute('role', 'status');
  banner.setAttribute('aria-live', 'polite');
  banner.hidden = true;

  const copy = doc.createElement('div');
  copy.className = 'lightink-update-banner-copy';
  const titleEl = doc.createElement('div');
  titleEl.className = 'lightink-update-banner-title';
  const summaryEl = doc.createElement('div');
  summaryEl.className = 'lightink-update-banner-summary';
  copy.append(titleEl, summaryEl);

  const actions = doc.createElement('div');
  actions.className = 'lightink-update-banner-actions';
  const viewBtn = doc.createElement('button');
  viewBtn.type = 'button';
  viewBtn.className = 'lightink-modal-btn lightink-modal-btn--primary';
  viewBtn.dataset.updateBannerAction = 'view';

  const dismissBtn = doc.createElement('button');
  dismissBtn.type = 'button';
  dismissBtn.className = 'lightink-modal-btn lightink-modal-btn--plain';
  dismissBtn.dataset.updateBannerAction = 'dismiss';

  actions.append(viewBtn, dismissBtn);
  banner.append(copy, actions);
  (options.container ?? doc.body).appendChild(banner);

  const render = (state: UpdateServiceState = options.service.getState()): void => {
    const l = options.labels();
    const update = state.availableUpdate;
    const visible = state.autoCheck && state.autoPromptVisible && update !== null;
    banner.hidden = !visible;
    if (!visible || update === null) return;
    titleEl.textContent = l.bannerTitle(update.version);
    const snippet = summarizeReleaseNotes(update.notes);
    summaryEl.textContent = snippet;
    summaryEl.hidden = snippet === '';
    viewBtn.textContent = l.bannerView;
    dismissBtn.textContent = l.bannerDismiss;
  };

  viewBtn.addEventListener('click', () => {
    const update = options.service.getState().availableUpdate;
    if (update !== null) {
      options.onOpenDetails(update);
    }
  });
  dismissBtn.addEventListener('click', () => {
    options.service.dismissAutoPrompt();
  });

  const unsubscribe = options.service.subscribe(render);
  render();

  return {
    element: banner,
    retranslate: () => render(),
    destroy: () => {
      unsubscribe();
      banner.remove();
    },
  };
}
