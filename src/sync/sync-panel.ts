import { createIcon } from '../ui/icons.js';
import { labelModal, mountModalFocus } from '../ui/modal-focus.js';
import { adoptDialogSurfaceTheme, inferDialogThemeHost } from '../ui/confirm-dialog.js';
import { friendlyError, type FriendlyErrorLabels } from '../ui/friendly-error.js';
import { translate, type MessageKey } from '../i18n/messages.js';
import {
  applyLibraryTheme,
  loadLibraryTheme,
  type LibraryThemeStorage,
} from '../library/library-theme.js';
import type {
  SyncAuthType,
  SyncCredential,
  SyncProfile,
  SyncProfileInput,
  WebDavCapability,
  WebDavClient,
} from './webdav-client.js';
import type { SyncConflict, SyncStatus } from './sync-client.js';
import type { ManagedMigrationEntry, ManagedMigrationPreview, ManagedMigrationResult } from '../library/library-client.js';

export interface SyncPanelDeps {
  readonly doc: Document;
  readonly webdav: Pick<WebDavClient, 'getProfile' | 'saveProfile' | 'testProfile' | 'forgetProfile'>;
  readonly sync: {
    status(): Promise<SyncStatus>;
    run(): Promise<SyncStatus>;
    cancel(): Promise<void>;
    listConflicts(includeResolved?: boolean): Promise<SyncConflict[]>;
    resolveConflict(id: string): Promise<void>;
  };
  readonly syncNow?: () => Promise<SyncStatus | null>;
  readonly migration?: {
    preview(): Promise<ManagedMigrationPreview>;
    apply(itemIds: readonly string[]): Promise<ManagedMigrationResult>;
  };
  readonly locale?: 'en' | 'zh-CN';
  readonly onClose?: () => void;
  /** Visible shelf/reader host; inferred when omitted. */
  readonly themeHost?: HTMLElement;
  /** `lightink.library.theme` store; falls back to the document's localStorage. */
  readonly themeStorage?: LibraryThemeStorage | null;
}

type Labels = {
  title: string;
  name: string;
  namePlaceholder: string;
  url: string;
  urlPlaceholder: string;
  auth: string;
  basic: string;
  bearer: string;
  username: string;
  usernamePlaceholder: string;
  password: string;
  passwordPlaceholder: string;
  token: string;
  tokenPlaceholder: string;
  allowHttp: string;
  missingFields: string;
  save: string;
  test: string;
  sync: string;
  cancelSync: string;
  close: string;
  forget: string;
  conflicts: string;
  noConflicts: string;
  resolve: string;
  conflictKept: string;
  conflictDropped: string;
  migration: string;
  preview: string;
  apply: string;
  status: string;
  ready: string;
  running: string;
  cancelled: string;
  success: string;
  needsCredential: string;
  saved: string;
  failed: string;
  missingCapabilities: string;
  connection: string;
  dangerZone: string;
  authHintBasic: string;
  authHintBearer: string;
  progressTitle: string;
  technicalDetails: string;
  edit: string;
  collapse: string;
  keep: string;
  testing: string;
  connected: string;
  saveHint: string;
  changeHost: string;
  forgot: string;
  askForget: string;
  confirmForget: string;
  cancel: string;
  upload: string;
  download: string;
  noMigration: string;
  waiting: string;
};

const LABELS: Record<'en' | 'zh-CN', Labels> = {
  en: {
    title: 'WebDAV sync',
    edit: 'Edit connection',
    collapse: 'Collapse',
    keep: 'Leave credentials blank to keep the saved sign-in.',
    testing: 'Connecting…',
    connected: 'Connected and saved',
    saveHint: 'Testing saves these settings before connecting.',
    changeHost: 'Enter the credentials for this new server.',
    forgot: 'Connection removed',
    askForget: 'Remove this connection and its saved credentials from this device?',
    confirmForget: 'Remove connection',
    cancel: 'Cancel',
    upload: 'Uploads',
    download: 'Downloads',
    noMigration: 'No books to migrate',
    waiting: 'Save your changes before syncing.',
    name: 'Name',
    namePlaceholder: 'e.g. Home cloud',
    url: 'WebDAV URL',
    urlPlaceholder: 'https://cloud.example/remote.php/dav/files/you',
    auth: 'Authentication',
    basic: 'Basic',
    bearer: 'Bearer',
    username: 'Username',
    usernamePlaceholder: 'Account on that server',
    password: 'App password',
    passwordPlaceholder: 'App-specific password',
    token: 'Access token',
    tokenPlaceholder: 'Token only, without a Bearer prefix',
    allowHttp: 'Allow HTTP/LAN',
    missingFields: 'Still empty: {missing}',
    save: 'Save',
    test: 'Test connection',
    sync: 'Sync now',
    cancelSync: 'Cancel sync',
    close: 'Close',
    forget: 'Forget target',
    conflicts: 'Conflicts',
    noConflicts: 'No unresolved conflicts',
    resolve: 'Mark resolved',
    conflictKept: 'Kept',
    conflictDropped: 'Dropped',
    migration: 'Manage old books',
    preview: 'Preview migration',
    apply: 'Import selected',
    status: 'Status',
    ready: 'Ready',
    running: 'Syncing…',
    cancelled: 'Cancelled',
    success: 'Synced',
    needsCredential: 'Credentials required on this device',
    saved: 'Saved',
    failed: 'Operation failed',
    missingCapabilities: 'Server is missing required WebDAV capabilities',
    connection: 'Connection',
    dangerZone: 'Danger zone',
    authHintBasic: 'Use your account name and an app password from your provider.',
    authHintBearer: 'Paste the access token without the Bearer prefix.',
    progressTitle: 'Syncing',
    technicalDetails: 'Technical details',
  },
  'zh-CN': {
    title: 'WebDAV 同步',
    edit: '修改连接',
    collapse: '收起',
    keep: '留空可沿用本机已保存的登录信息。',
    testing: '正在连接…',
    connected: '连接成功，配置已保存',
    saveHint: '测试前会先保存本页配置。',
    changeHost: '服务器已更改，请填写新服务器的登录信息。',
    forgot: '已移除连接',
    askForget: '从本机移除此连接和已保存的凭据吗？',
    confirmForget: '确认移除',
    cancel: '取消',
    upload: '上传',
    download: '下载',
    noMigration: '没有需要迁移的旧书',
    waiting: '配置有改动，保存后即可同步。',
    name: '名称',
    namePlaceholder: '好认的名字，例如家里的网盘',
    url: 'WebDAV 地址',
    urlPlaceholder: 'https://cloud.example/remote.php/dav/files/you',
    auth: '登录方式',
    basic: 'Basic',
    bearer: 'Bearer',
    username: '用户名',
    usernamePlaceholder: '这台服务器上的账号',
    password: '应用密码',
    passwordPlaceholder: '输入应用专用密码',
    token: '访问令牌',
    tokenPlaceholder: '只粘贴令牌，不要带 Bearer 前缀',
    allowHttp: '允许 HTTP/LAN',
    missingFields: '还没填写：{missing}',
    save: '保存配置',
    test: '测试连接',
    sync: '立即同步',
    cancelSync: '取消同步',
    close: '关闭',
    forget: '忘记目标',
    conflicts: '冲突',
    noConflicts: '没有未处理冲突',
    resolve: '标记已处理',
    conflictKept: '保留',
    conflictDropped: '舍弃',
    migration: '管理旧书',
    preview: '预览迁移',
    apply: '导入选中',
    status: '状态',
    ready: '就绪',
    running: '同步中…',
    cancelled: '已取消',
    success: '已同步',
    needsCredential: '此设备需要重新输入凭据',
    saved: '已保存',
    failed: '操作失败',
    missingCapabilities: '服务器缺少同步所需的 WebDAV 能力',
    connection: '连接',
    dangerZone: '危险操作',
    authHintBasic: '请使用网盘账号和单独生成的应用密码。',
    authHintBearer: '请粘贴访问令牌，省略开头的 Bearer。',
    progressTitle: '正在同步',
    technicalDetails: '技术详情',
  },
};

const PHASE_LABELS: Record<'en' | 'zh-CN', Record<string, string>> = {
  en: {
    connect: 'Connecting',
    compare: 'Comparing remote files',
    layout: 'Preparing remote folders',
    'upload-books': 'Uploading books',
    'upload-docs': 'Uploading documents',
    merge: 'Merging records',
    download: 'Downloading offline books',
    snapshot: 'Saving snapshot',
    cleanup: 'Cleaning remote files',
    done: 'Done',
  },
  'zh-CN': {
    connect: '连接服务器',
    compare: '对比远程文件',
    layout: '准备远程目录',
    'upload-books': '上传书籍',
    'upload-docs': '上传文档',
    merge: '合并记录',
    download: '下载离线书',
    snapshot: '保存快照',
    cleanup: '清理远程文件',
    done: '完成',
  },
};

/**
 * R4：WebDAV 同步域码表。覆盖 `src-tauri/src/webdav.rs` 与
 * `src-tauri/src/sync.rs` 抛出的全部 `SYNC_*` 错误码（含 `response_error`
 * 的 401/403/HTTP 家族与 put/get/snapshot 系守卫）；完备性由
 * `sync-panel.test.ts` 的后端源码扫描测试守护。不扩 reader 域码表。
 */
export const SYNC_ERROR_TITLES: Readonly<Record<string, MessageKey>> = {
  SYNC_PROFILE_INVALID: 'sync.error.profileInvalid',
  SYNC_CREDENTIAL_INVALID: 'sync.error.credentialInvalid',
  SYNC_URL_INVALID: 'sync.error.urlInvalid',
  SYNC_PROFILE_MISSING: 'sync.error.profileMissing',
  SYNC_CONFIG_INVALID: 'sync.error.configInvalid',
  SYNC_STORAGE_ERROR: 'sync.error.storage',
  SYNC_STATE_UNAVAILABLE: 'sync.error.stateUnavailable',
  SYNC_NETWORK_ERROR: 'sync.error.network',
  SYNC_CANCELLED: 'sync.error.cancelled',
  SYNC_MERGE_ERROR: 'sync.error.merge',
  SYNC_PATH_INVALID: 'sync.error.pathInvalid',
  SYNC_DEPTH_INVALID: 'sync.error.depthInvalid',
  SYNC_HASH_INVALID: 'sync.error.hashInvalid',
  SYNC_REMOTE_SNAPSHOT_INVALID: 'sync.error.remoteSnapshotInvalid',
  SYNC_BLOB_TOO_LARGE: 'sync.error.blobTooLarge',
  SYNC_AUTH_REQUIRED: 'sync.error.authRequired',
  SYNC_FORBIDDEN: 'sync.error.forbidden',
  SYNC_HTTP_ERROR: 'sync.error.httpError',
  SYNC_HTTP_NOT_ALLOWED: 'sync.error.httpNotAllowed',
  SYNC_SCHEME_UNSUPPORTED: 'sync.error.schemeUnsupported',
  SYNC_RESPONSE_INVALID: 'sync.error.responseInvalid',
  SYNC_RESPONSE_TOO_LARGE: 'sync.error.responseTooLarge',
  SYNC_HASH_MISMATCH: 'sync.error.hashMismatch',
  SYNC_CAPABILITY_UNSUPPORTED: 'sync.error.capabilityUnsupported',
  SYNC_CLIENT_ERROR: 'sync.error.clientError',
  SYNC_DEVICE_ID_INVALID: 'sync.error.deviceIdInvalid',
  SYNC_SNAPSHOT_INVALID: 'sync.error.snapshotInvalid',
  SYNC_SNAPSHOT_TOO_LARGE: 'sync.error.snapshotTooLarge',
};

/** 把后端失败映射为友好标题；原始 message 只进可展开的技术详情。 */
function syncFriendlyError(locale: 'en' | 'zh-CN', error: unknown): FriendlyErrorLabels {
  return friendlyError(error, {
    codeTitles: SYNC_ERROR_TITLES,
    fallbackTitle: 'sync.error.fallback',
    t: (key, vars) => translate(locale, key, vars),
  });
}

function phaseCaption(locale: 'en' | 'zh-CN', value: SyncStatus, fallback: string): string {
  const phase = value.phase ?? '';
  const name = PHASE_LABELS[locale][phase] ?? fallback;
  const current = value.current ?? 0;
  const total = value.total ?? 0;
  if (total > 0) return `${name} ${current} / ${total}`;
  return name;
}

function formatFinishedAt(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return ` · ${date.toLocaleString()}`;
}

function uploadCount(value: SyncStatus): number {
  return value.uploaded + (value.skipped ?? 0);
}

function button(doc: Document, label: string, kind = 'plain'): HTMLButtonElement {
  const value = doc.createElement('button');
  value.type = 'button';
  value.className = `lightink-modal-btn lightink-modal-btn--${kind}`;
  value.textContent = label;
  return value;
}

function section(doc: Document, titleText: string, extraClass = ''): HTMLElement {
  const root = doc.createElement('section');
  root.className = extraClass === '' ? 'lightink-sync-section' : `lightink-sync-section ${extraClass}`;
  const heading = doc.createElement('h3');
  heading.className = 'lightink-sync-section-title';
  heading.textContent = titleText;
  root.append(heading);
  return root;
}

function field(
  doc: Document,
  label: string,
  type: string,
  value = '',
  placeholder = '',
): HTMLInputElement {
  const wrapper = doc.createElement('label');
  wrapper.className = 'lightink-sync-field';
  const caption = doc.createElement('span');
  caption.textContent = label;
  const input = doc.createElement('input');
  input.type = type;
  input.value = value;
  if (placeholder !== '') input.placeholder = placeholder;
  input.autocomplete = type === 'password' ? 'new-password' : 'off';
  wrapper.append(caption, input);
  (input as HTMLInputElement & { fieldWrapper?: HTMLElement }).fieldWrapper = wrapper;
  return input;
}

function migrationLabel(entry: ManagedMigrationEntry): string {
  const suffix = entry.size === undefined ? '' : ` (${Math.round(entry.size / 1024)} KiB)`;
  return `${entry.title}${suffix}`;
}

/** 冲突值列的 mono 文本：undefined/对象都给可读形态，超长交给 CSS 截断。 */
function formatConflictValue(value: unknown): string {
  if (value === undefined || value === null) return '—';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function themeStorageOf(deps: SyncPanelDeps): LibraryThemeStorage | null {
  if (deps.themeStorage !== undefined) {
    return deps.themeStorage;
  }
  try {
    return deps.doc.defaultView?.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Paint the body-mounted dialog with the current shelf (or reader) tokens,
 * not the editor / markdown cream on document.documentElement.
 */
function applySyncPanelSurfaceTheme(overlay: HTMLElement, deps: SyncPanelDeps): void {
  const host = deps.themeHost ?? inferDialogThemeHost(deps.doc);
  if (host !== null) {
    adoptDialogSurfaceTheme(overlay, host);
    overlay.style.backgroundColor = '';
    return;
  }
  applyLibraryTheme(overlay, loadLibraryTheme(themeStorageOf(deps)));
  overlay.style.backgroundColor = '';
}

/** Render the complete sync configuration/status surface. */
export function showSyncPanel(deps: SyncPanelDeps): void {
  const doc = deps.doc;
  const locale = deps.locale ?? 'zh-CN';
  const L = LABELS[locale];
  const overlay = doc.createElement('div');
  overlay.className = 'lightink-modal-overlay lightink-sync-overlay';
  const dialog = doc.createElement('div');
  dialog.className = 'lightink-modal-dialog lightink-sync-dialog';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  const header = doc.createElement('header');
  header.className = 'lightink-sync-header lightink-modal-head';
  const title = doc.createElement('div');
  title.className = 'lightink-modal-title';
  title.textContent = L.title;
  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'lightink-modal-dismiss';
  closeBtn.setAttribute('aria-label', L.close);
  closeBtn.title = L.close;
  closeBtn.append(createIcon(doc, 'close'));
  header.append(createIcon(doc, 'cloud'), title, closeBtn);
  labelModal(dialog, title);

  const form = doc.createElement('form');
  form.className = 'lightink-sync-form';
  const name = field(doc, L.name, 'text', '', L.namePlaceholder);
  const url = field(doc, L.url, 'url', '', L.urlPlaceholder);
  const authLabel = doc.createElement('label');
  authLabel.className = 'lightink-sync-field lightink-sync-field--auth';
  url.parentElement!.classList.add('lightink-sync-field--span');
  url.spellcheck = false;
  url.autocapitalize = 'off';
  const authCaption = doc.createElement('span');
  authCaption.textContent = L.auth;
  const auth = doc.createElement('select');
  const basic = doc.createElement('option');
  basic.value = 'basic';
  basic.textContent = L.basic;
  const bearer = doc.createElement('option');
  bearer.value = 'bearer';
  bearer.textContent = L.bearer;
  auth.append(basic, bearer);
  authLabel.append(authCaption, auth);
  const authHint = doc.createElement('p');
  authHint.className = 'lightink-sync-auth-hint';
  authHint.id = 'lightink-sync-auth-hint';
  auth.setAttribute('aria-describedby', authHint.id);
  const username = field(doc, L.username, 'text', '', L.usernamePlaceholder);
  const password = field(doc, L.password, 'password', '', L.passwordPlaceholder);
  const token = field(doc, L.token, 'password', '', L.tokenPlaceholder);
  token.parentElement!.classList.add('lightink-sync-field--span');
  const credentialFields = doc.createElement('div');
  credentialFields.className = 'lightink-sync-credentials';
  credentialFields.append(username.parentElement!, password.parentElement!, token.parentElement!);
  const httpLabel = doc.createElement('label');
  httpLabel.className = 'lightink-sync-checkbox';
  const allowHttp = doc.createElement('input');
  allowHttp.type = 'checkbox';
  httpLabel.append(allowHttp, doc.createTextNode(L.allowHttp));
  const formActions = doc.createElement('div');
  formActions.className = 'lightink-sync-form-actions';
  const test = button(doc, L.test);
  const save = button(doc, L.save, 'primary');
  save.type = 'submit';
  for (const input of [name, url, username]) input.enterKeyHint = 'next';
  for (const input of [password, token]) input.enterKeyHint = 'done';
  for (const input of [name, url]) input.setAttribute('aria-required', 'true');
  const saveHint = doc.createElement('span');
  saveHint.className = 'lightink-sync-save-hint';
  saveHint.textContent = L.saveHint;
  saveHint.id = 'lightink-sync-test-hint';
  test.setAttribute('aria-describedby', saveHint.id);
  formActions.append(saveHint, test, save);
  form.noValidate = true;
  form.append(
    name.parentElement!,
    authLabel,
    url.parentElement!,
    credentialFields,
    authHint,
    httpLabel,
    formActions,
  );

  const message = doc.createElement('div');
  message.className = 'lightink-sync-message';
  message.setAttribute('role', 'status');
  message.hidden = true;
  const status = doc.createElement('div');
  status.className = 'lightink-sync-status';
  const statusMain = doc.createElement('div');
  statusMain.className = 'lightink-sync-status-main';
  const statusDot = doc.createElement('span');
  statusDot.className = 'lightink-sync-status-dot';
  statusDot.setAttribute('aria-hidden', 'true');
  const statusState = doc.createElement('span');
  statusState.className = 'lightink-sync-status-state';
  statusMain.append(statusDot, statusState);
  // R4：lastError 原文只进可展开的「技术详情」，状态行主文案为友好标题。
  const statusDetail = doc.createElement('details');
  statusDetail.className = 'lightink-sync-status-detail';
  statusDetail.hidden = true;
  const statusDetailSummary = doc.createElement('summary');
  statusDetailSummary.textContent = L.technicalDetails;
  const statusDetailText = doc.createElement('pre');
  statusDetail.append(statusDetailSummary, statusDetailText);
  const metrics = doc.createElement('div');
  metrics.className = 'lightink-sync-metrics';
  const statusUploaded = doc.createElement('span');
  statusUploaded.className = 'lightink-sync-metric';
  const statusDownloaded = doc.createElement('span');
  statusDownloaded.className = 'lightink-sync-metric';
  const statusConflicts = doc.createElement('span');
  statusConflicts.className = 'lightink-sync-metric';
  const statusSkipped = doc.createElement('span');
  statusSkipped.className = 'lightink-sync-metric';
  metrics.append(statusUploaded, statusDownloaded, statusConflicts, statusSkipped);
  const statusActions = doc.createElement('div');
  statusActions.className = 'lightink-sync-status-actions';
  const sync = button(doc, L.sync, 'primary');
  const cancelSync = button(doc, L.cancelSync, 'danger');
  cancelSync.hidden = true;
  statusActions.append(sync, cancelSync);
  statusUploaded.title = L.upload;
  statusDownloaded.title = L.download;
  statusConflicts.title = L.conflicts;
  status.append(statusMain, metrics, statusActions, statusDetail);

  const conflicts = doc.createElement('div');
  conflicts.className = 'lightink-sync-conflicts';
  const migrationActions = doc.createElement('div');
  migrationActions.className = 'lightink-sync-migration-actions';
  const previewButton = button(doc, L.preview);
  const applyButton = button(doc, L.apply, 'primary');
  applyButton.disabled = true;
  applyButton.hidden = true;
  migrationActions.append(previewButton, applyButton);
  const migrationList = doc.createElement('div');
  migrationList.className = 'lightink-sync-migration-list';
  const forget = button(doc, L.forget, 'danger');
  const close = button(doc, L.close, 'plain');
  const footer = doc.createElement('footer');
  footer.className = 'lightink-sync-footer lightink-modal-actions';
  footer.append(close);

  const connectionSection = section(doc, L.connection);
  const profileCard = doc.createElement('div');
  profileCard.className = 'lightink-sync-profile';
  const profileText = doc.createElement('div');
  const profileName = doc.createElement('strong');
  const profileUrl = doc.createElement('span');
  profileText.append(profileName, profileUrl);
  const edit = button(doc, L.edit);
  form.id = 'lightink-sync-form';
  edit.setAttribute('aria-controls', form.id);
  profileCard.append(profileText, edit);
  profileCard.hidden = true;
  connectionSection.append(profileCard, form);
  const statusSection = section(doc, L.status);
  statusSection.append(status);
  const conflictsSection = section(doc, L.conflicts);
  conflictsSection.append(conflicts);
  const dangerSection = section(doc, L.dangerZone, 'lightink-sync-section--danger');
  const forgetText = doc.createElement('p');
  forgetText.className = 'lightink-sync-forget-text';
  forgetText.textContent = L.askForget;
  const cancelForget = button(doc, L.cancel);
  const confirmForget = button(doc, L.confirmForget, 'danger');
  const forgetActions = doc.createElement('div');
  forgetActions.className = 'lightink-sync-forget-actions';
  forgetActions.append(cancelForget, confirmForget);
  forgetText.hidden = true;
  forgetActions.hidden = true;
  dangerSection.hidden = true;
  statusSection.hidden = true;
  conflictsSection.hidden = true;
  dangerSection.append(forget, forgetText, forgetActions);

  const body = doc.createElement('div');
  body.className = 'lightink-sync-body';
  body.append(connectionSection, statusSection, conflictsSection);
  if (deps.migration !== undefined) {
    const migrationSection = section(doc, L.migration);
    const migrationHead = doc.createElement('div');
    migrationHead.className = 'lightink-sync-section-head';
    const migrationTitle = migrationSection.querySelector('.lightink-sync-section-title');
    if (migrationTitle !== null) migrationHead.append(migrationTitle, migrationActions);
    else migrationHead.append(migrationActions);
    migrationSection.append(migrationHead, migrationList);
    body.append(migrationSection);
  }
  body.append(dangerSection);
  dialog.append(header, message, body, footer);
  const progress = doc.createElement('div');
  progress.className = 'lightink-sync-progress lightink-open-progress';
  progress.hidden = true;
  progress.setAttribute('role', 'dialog');
  progress.setAttribute('aria-modal', 'true');
  progress.setAttribute('aria-busy', 'true');
  progress.setAttribute('aria-label', L.progressTitle);
  const progressDialog = doc.createElement('div');
  progressDialog.className = 'lightink-modal-dialog lightink-sync-progress-dialog lightink-open-progress-dialog';
  const progressTitle = doc.createElement('h2');
  progressTitle.className = 'lightink-modal-title';
  progressTitle.textContent = L.progressTitle;
  const progressLabel = doc.createElement('p');
  progressLabel.className = 'lightink-modal-message lightink-sync-progress-label';
  const progressTrack = doc.createElement('div');
  progressTrack.className = 'lightink-open-progress-track';
  progressTrack.setAttribute('role', 'progressbar');
  progressTrack.setAttribute('aria-label', L.progressTitle);
  progressLabel.setAttribute('aria-live', 'polite');
  progressTrack.setAttribute('aria-valuemin', '0');
  progressTrack.setAttribute('aria-valuemax', '100');
  const progressFill = doc.createElement('div');
  progressFill.className = 'lightink-open-progress-fill';
  progressTrack.appendChild(progressFill);
  const progressPercent = doc.createElement('p');
  progressPercent.className = 'lightink-open-progress-percent';
  const progressCancel = button(doc, L.cancelSync, 'plain');
  progressCancel.classList.add('lightink-open-progress-cancel');
  progressDialog.append(progressTitle, progressLabel, progressTrack, progressPercent, progressCancel);
  progress.appendChild(progressDialog);
  dialog.append(progress);
  overlay.append(dialog);
  applySyncPanelSurfaceTheme(overlay, deps);

  let profile: SyncProfile | null = null;
  let closed = false;
  let loadingProfile = true;
  let profileBusy = false;
  let profileEdited = false;
  let running = false;
  let starting = false;
  let cancelling = false;
  let lastState: SyncStatus['state'] = 'idle';
  let credentialOrigin: string | null = null;
  let statusRequest = 0;
  let conflictsRequest = 0;
  let previousFocus: HTMLElement | null = null;
  let revealFields: ResizeObserver | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let releaseModal = (): void => overlay.remove();
  let migrationEntries: ManagedMigrationEntry[] = [];

  const clearSecrets = (): void => {
    credentialOrigin = null;
    username.value = '';
    password.value = '';
    token.value = '';
  };

  const closePanel = (): void => {
    if (closed) return;
    closed = true;
    clearSecrets();
    revealFields?.disconnect();
    if (timer !== null) clearTimeout(timer);
    timer = null;
    releaseModal();
    deps.onClose?.();
  };
  close.addEventListener('click', closePanel);
  closeBtn.addEventListener('click', closePanel);
  overlay.addEventListener('pointerdown', (event) => {
    if (event.target === overlay && progress.hidden) closePanel();
  });
  const updateCredentialVisibility = (): void => {
    const isBasic = auth.value === 'basic';
    username.parentElement!.hidden = !isBasic;
    password.parentElement!.hidden = !isBasic;
    token.parentElement!.hidden = isBasic;
    authHint.textContent = changedServer() ? L.changeHost
      : !credentialStillNeeded() ? L.keep
      : isBasic ? L.authHintBasic : L.authHintBearer;
    username.placeholder = credentialStillNeeded() ? L.usernamePlaceholder : '••••••';
    password.placeholder = credentialStillNeeded() ? L.passwordPlaceholder : '••••••';
    token.placeholder = credentialStillNeeded() ? L.tokenPlaceholder : '••••••';
  };

  const readInput = (): SyncProfileInput => {
    const authType = auth.value as SyncAuthType;
    let credential: SyncCredential | undefined;
    if (authType === 'basic' && (username.value !== '' || password.value !== '')) {
      credential = { kind: 'basic', username: username.value, password: password.value };
    } else if (authType === 'bearer' && token.value !== '') {
      credential = { kind: 'bearer', token: token.value };
    }
    return {
      id: profile?.id,
      name: name.value.trim(),
      url: url.value.trim(),
      authType,
      allowHttp: allowHttp.checked,
      credential,
    };
  };
  const changedServer = (): boolean => {
    if (!profile || !url.value.trim()) return false;
    try {
      return new URL(url.value.trim()).origin !== new URL(profile.url).origin;
    } catch {
      return true;
    }
  };
  const credentialStillNeeded = (): boolean => {
    if (profile === null) return true;
    if (profile.needsCredential || changedServer()) return true;
    return profile.authType !== (auth.value as SyncAuthType);
  };
  const missingFieldNames = (): string[] => {
    const names: string[] = [];
    if (name.value.trim() === '') names.push(L.name);
    if (url.value.trim() === '') names.push(L.url);
    if ((auth.value as SyncAuthType) === 'basic') {
      const usernameEmpty = username.value.trim() === '';
      const passwordEmpty = password.value === '';
      const partial = !usernameEmpty || !passwordEmpty;
      if (credentialStillNeeded() || partial) {
        if (usernameEmpty) names.push(L.username);
        if (passwordEmpty) names.push(L.password);
      }
    } else if (token.value.trim() === '' && credentialStillNeeded()) {
      names.push(L.token);
    }
    return names;
  };
  for (const input of [name, url, username, password, token]) {
    input.addEventListener('input', () => {
      if (input.getAttribute('aria-invalid') === 'true' && input.value.trim() !== '') {
        input.removeAttribute('aria-invalid');
      }
    });
  }
  const markMissingFields = (names: readonly string[]): void => {
    for (const input of [name, url, username, password, token]) {
      const caption = input.parentElement?.querySelector('span')?.textContent ?? '';
      if (names.includes(caption)) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }
  };
  const setMessage = (
    text: string,
    kind: 'info' | 'success' | 'error' = 'info',
    detail?: string,
  ): void => {
    message.replaceChildren();
    const line = doc.createElement('span');
    line.className = 'lightink-sync-message-text';
    line.textContent = text;
    message.append(line);
    if (detail !== undefined && detail !== '') {
      const details = doc.createElement('details');
      details.className = 'lightink-sync-message-detail';
      const summary = doc.createElement('summary');
      summary.textContent = L.technicalDetails;
      const pre = doc.createElement('pre');
      pre.textContent = detail;
      details.append(summary, pre);
      message.append(details);
    }
    message.hidden = text === '' && (detail === undefined || detail === '');
    message.dataset.kind = kind;
  };
  const updateAvailability = (): void => {
    const locked = loadingProfile || profileBusy || running || starting;
    dangerSection.hidden = !profile || profileEdited;
    statusSection.hidden = !running && (profileEdited || (!profile && lastState === 'idle'));
    save.disabled = test.disabled = edit.disabled = forget.disabled = locked;
    for (const input of [name, url, auth, allowHttp, username, password, token]) input.disabled = profileBusy;
    sync.disabled = locked || profileEdited || profile?.needsCredential === true;
    sync.title = profileEdited ? L.waiting : '';
    test.textContent = profileBusy && test.dataset.testing ? L.testing : L.test;
  };

  const renderProfile = (expanded: boolean): void => {
    profileCard.hidden = profile === null;
    profileName.textContent = profile?.name ?? '';
    profileUrl.textContent = profile?.url ?? '';
    profileUrl.title = profileUrl.textContent;
    form.hidden = !expanded && profile !== null && !profile.needsCredential;
    edit.hidden = profile?.needsCredential === true;
    edit.textContent = form.hidden ? L.edit : profileEdited ? L.cancel : L.collapse;
    edit.setAttribute('aria-expanded', String(!form.hidden));
    updateCredentialVisibility();
    updateAvailability();
  };

  const loadFields = (): void => {
    name.value = profile?.name ?? '';
    url.value = profile?.url ?? '';
    auth.value = profile?.authType ?? 'basic';
    allowHttp.checked = profile?.allowHttp ?? false;
    clearSecrets();
    markMissingFields([]);
    profileEdited = false;
  };

  const showForget = (asking: boolean): void => {
    forget.hidden = asking;
    forgetText.hidden = !asking;
    forgetActions.hidden = !asking;
    if (asking) cancelForget.focus();
    else if (profile && !dangerSection.hidden) forget.focus();
  };

  edit.addEventListener('click', () => {
    if (!forgetActions.hidden) showForget(false);
    const expand = form.hidden;
    if (!expand && profileEdited) loadFields();
    setMessage('');
    renderProfile(expand);
    (expand ? name : edit).focus();
  });
  const formOrigin = (): string | null => {
    try {
      return new URL(url.value.trim()).origin;
    } catch {
      return null;
    }
  };
  form.addEventListener('input', (event) => {
    const origin = formOrigin();
    if (event.target === url && credentialOrigin && origin !== credentialOrigin) clearSecrets();
    if (username.value || password.value || token.value) credentialOrigin = origin;
    profileEdited = true;
    setMessage('');
    if (profile) edit.textContent = L.cancel;
    updateCredentialVisibility();
    updateAvailability();
  });
  form.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229 ||
        !(event.target instanceof HTMLInputElement) || event.target === allowHttp) return;
    event.preventDefault();
    if (event.repeat) return;
    if (event.target === name) url.focus();
    else if (event.target === url) (auth.value === 'basic' ? username : token).focus();
    else if (event.target === username) password.focus();
    else save.click();
  });
  auth.addEventListener('change', () => {
    markMissingFields([]);
    updateCredentialVisibility();
  });

  const validate = (): boolean => {
    const missing = missingFieldNames();
    markMissingFields(missing);
    if (missing.length === 0) return true;
    const joiner = locale === 'zh-CN' ? '、' : ', ';
    setMessage(L.missingFields.replace('{missing}', missing.join(joiner)), 'error');
    form.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus();
    return false;
  };

  const renderProgress = (value: SyncStatus): void => {
    const running = value.state === 'running';
    const wasRunning = !progress.hidden;
    progress.hidden = !running;
    if (running !== wasRunning) {
      if (running) previousFocus ??= doc.activeElement as HTMLElement | null;
      for (const el of [header, body, message, footer]) el.inert = running;
      if (running) progressCancel.focus();
      else {
        const target = previousFocus?.isConnected && previousFocus !== doc.body ? previousFocus : closeBtn;
        target.focus({ preventScroll: true });
        if (doc.activeElement === doc.body) closeBtn.focus();
        previousFocus = null;
      }
    }
    const current = value.current ?? 0;
    const total = value.total ?? 0;
    progress.dataset.progressDeterminate = running && total > 0 ? 'true' : 'false';
    if (!running) {
      progress.style.removeProperty('--lightink-open-progress');
      return;
    }
    progressLabel.textContent = phaseCaption(locale, value, L.running);
    const skipped = value.skipped ?? 0;
    progressPercent.textContent =
      skipped > 0
        ? `↑${uploadCount(value)}  ↓${value.downloaded}  ↷${skipped}`
        : `↑${uploadCount(value)}  ↓${value.downloaded}`;
    progressPercent.hidden = false;
    if (total > 0) {
      const ratio = Math.min(1, Math.max(0, current / total));
      progress.style.setProperty('--lightink-open-progress', String(ratio));
      progressTrack.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
    } else {
      progress.style.removeProperty('--lightink-open-progress');
      progressTrack.removeAttribute('aria-valuenow');
    }
  };
  const armStatusTimer = (active: boolean): void => {
    if (timer !== null) clearTimeout(timer);
    if (closed) return;
    // A slow status request should complete before another one is scheduled.
    timer = setTimeout(() => {
      if (!closed && overlay.isConnected) void refreshStatus();
    }, active ? 250 : 1000);
  };
  const renderStatus = (rawValue: SyncStatus | null | undefined): void => {
    if (closed) return;
    statusRequest++;
    const value: SyncStatus = rawValue ?? {
      state: 'idle',
      uploaded: 0,
      downloaded: 0,
      conflicts: 0,
    };
    const wasRunning = running;
    lastState = value.state;
    running = value.state === 'running';
    if (wasRunning && !running) void renderConflicts();
    status.classList.toggle('is-running', running);
    status.classList.toggle('is-error', value.state === 'error');
    if (running) {
      statusState.textContent = phaseCaption(locale, value, L.running);
    } else if (value.state === 'error') {
      // R4：状态行走 lastErrorCode 域码表命中（后端 finish_task 记录），
      // 旧载荷无 code 时退化为兜底标题，原始 message 仍只进可展开详情。
      const friendly = syncFriendlyError(locale, {
        code: value.lastErrorCode ?? '',
        message: value.lastError ?? '',
      });
      statusState.textContent = friendly.title;
    } else if (value.state === 'cancelled') {
      statusState.textContent = L.cancelled;
    } else if (value.state === 'success') {
      statusState.textContent = `${L.success}${formatFinishedAt(value.finishedAt)}`;
    } else {
      statusState.textContent = L.ready;
    }
    const lastError = value.state === 'error' ? (value.lastError ?? '') : '';
    statusDetailText.textContent = lastError;
    statusDetail.hidden = lastError === '';
    status.title = value.lastError ?? '';
    statusUploaded.textContent = `↑${uploadCount(value)}`;
    statusDownloaded.textContent = `↓${value.downloaded}`;
    statusConflicts.textContent = `⚠${value.conflicts}`;
    statusConflicts.classList.toggle('is-warn', value.conflicts > 0);
    const skipped = value.skipped ?? 0;
    statusSkipped.textContent = `↷${skipped}`;
    statusSkipped.hidden = skipped === 0;
    statusSkipped.title = locale === 'zh-CN' ? '远程已存在，已跳过' : 'Already on remote, skipped';
    updateAvailability();
    cancelSync.disabled = !running || cancelling;
    cancelSync.hidden = !running;
    progressCancel.disabled = !running || cancelling;
    renderProgress(value);
    armStatusTimer(running);
  };
  const refreshStatus = async (): Promise<void> => {
    if (closed) return;
    const request = ++statusRequest;
    try {
      const value = await deps.sync.status();
      if (!closed && request === statusRequest) renderStatus(value);
    } catch {
      if (closed || request !== statusRequest) return;
      statusState.textContent = L.failed;
      status.classList.add('is-error');
      statusDetail.hidden = true;
      lastState = 'error';
      running = false;
      updateAvailability();
      renderProgress({ state: 'idle', uploaded: 0, downloaded: 0, conflicts: 0 });
      armStatusTimer(false);
    }
  };
  const cancelRunning = (): void => {
    if (cancelling || !running) return;
    cancelling = true;
    cancelSync.disabled = progressCancel.disabled = true;
    void deps.sync.cancel()
      .catch((error) => {
        const friendly = syncFriendlyError(locale, error);
        setMessage(friendly.title, 'error', friendly.detail);
      })
      .finally(() => {
        cancelling = false;
        void refreshStatus();
      });
  };
  const renderConflicts = async (): Promise<void> => {
    const request = ++conflictsRequest;
    let values: readonly SyncConflict[];
    try {
      values = await deps.sync.listConflicts();
    } catch (error) {
      if (closed || request !== conflictsRequest) return;
      const friendly = syncFriendlyError(locale, error);
      setMessage(friendly.title, 'error', friendly.detail);
      return;
    }
    if (closed || request !== conflictsRequest) return;
    conflicts.replaceChildren();
    conflictsSection.hidden = values.length === 0;
    if (values.length === 0) {
      const empty = doc.createElement('p');
      empty.className = 'lightink-sync-empty';
      empty.textContent = L.noConflicts;
      conflicts.append(empty);
      return;
    }
    for (const conflict of values) {
      // 纸墨工作室 §3.17：冲突行 40px + 双栏对比（保留/舍弃 mono 并排，
      // 一眼看出两端差异再决定标记已处理）。
      const row = doc.createElement('div');
      row.className = 'lightink-sync-conflict';
      const head = doc.createElement('div');
      head.className = 'lightink-sync-conflict-head';
      const label = doc.createElement('span');
      label.className = 'lightink-sync-conflict-label';
      label.textContent = `${conflict.objectId} · ${conflict.field}`;
      const resolve = button(doc, L.resolve);
      resolve.addEventListener('click', async () => {
        resolve.disabled = true;
        try {
          await deps.sync.resolveConflict(conflict.id);
          await renderConflicts();
          if (!closed) (conflicts.querySelector('button') ?? closeBtn).focus();
        } catch (error) {
          const friendly = syncFriendlyError(locale, error);
          setMessage(friendly.title, 'error', friendly.detail);
          resolve.disabled = false;
          resolve.focus();
        }
      });
      head.append(label, resolve);
      const compare = doc.createElement('div');
      compare.className = 'lightink-sync-conflict-compare';
      const sides: Array<{
        kind: 'kept' | 'dropped';
        title: string;
        device: string;
        value: unknown;
      }> = [
        { kind: 'kept', title: L.conflictKept, device: conflict.winnerDeviceId, value: conflict.winner },
        { kind: 'dropped', title: L.conflictDropped, device: conflict.loserDeviceId, value: conflict.loser },
      ];
      for (const side of sides) {
        const cell = doc.createElement('div');
        cell.className = `lightink-sync-conflict-side is-${side.kind}`;
        const caption = doc.createElement('span');
        caption.className = 'lightink-sync-conflict-side-title';
        caption.textContent = `${side.title} · ${side.device}`;
        const value = doc.createElement('code');
        value.className = 'lightink-sync-conflict-value';
        value.textContent = formatConflictValue(side.value);
        cell.append(caption, value);
        compare.appendChild(cell);
      }
      row.append(head, compare);
      conflicts.appendChild(row);
    }
  };
  const renderMigration = (preview: ManagedMigrationPreview): void => {
    migrationEntries = [...preview.entries];
    migrationList.replaceChildren();
    applyButton.disabled = true;
    applyButton.hidden = migrationEntries.length === 0;
    if (migrationEntries.length === 0) {
      const empty = doc.createElement('p');
      empty.className = 'lightink-sync-empty';
      empty.textContent = L.noMigration;
      migrationList.appendChild(empty);
    }
    for (const entry of migrationEntries) {
      const row = doc.createElement('label');
      row.className = 'lightink-sync-migration-row';
      const checkbox = doc.createElement('input');
      checkbox.type = 'checkbox';
      // A duplicate still needs an alias migration so progress, annotations,
      // and group references continue to resolve to the existing blob.
      checkbox.disabled = entry.status !== 'ready' && entry.status !== 'duplicate';
      checkbox.dataset.itemId = entry.itemId;
      checkbox.addEventListener('change', () => {
        applyButton.disabled = migrationList.querySelectorAll('input:checked').length === 0;
      });
      const text = doc.createElement('span');
      text.textContent = `${migrationLabel(entry)} · ${entry.status}`;
      row.append(checkbox, text);
      migrationList.appendChild(row);
    }
  };

  const persist = async (check: boolean): Promise<void> => {
    if (loadingProfile || profileBusy || running || !validate()) return;
    const input = readInput();
    profileBusy = true;
    if (check) test.dataset.testing = 'true';
    updateAvailability();
    setMessage(check ? L.testing : '');
    let completed = false;
    try {
      if (check) {
        // sync_test_profile persists the supplied values before it tests capabilities.
        const result: WebDavCapability = await deps.webdav.testProfile(input);
        if (closed) return;
        const missing = [
          !result.supportsPropfind && 'PROPFIND',
          !result.supportsMkcol && 'MKCOL',
          !result.supportsMove && 'MOVE',
          !result.supportsConditionalPut && 'If-None-Match',
        ].filter((value): value is string => typeof value === 'string');
        completed = result.reachable && missing.length === 0;
        const reason = missing.length ? `${L.missingCapabilities} (${missing.join(', ')})` : L.failed;
        setMessage(completed ? L.connected : reason, completed ? 'success' : 'error');
      } else {
        profile = await deps.webdav.saveProfile(input);
        if (closed) return;
        completed = !profile.needsCredential;
        setMessage(completed ? L.saved : L.needsCredential, completed ? 'success' : 'info');
      }
    } catch (error) {
      if (closed) return;
      const friendly = syncFriendlyError(locale, error);
      setMessage(friendly.title, 'error', friendly.detail);
    } finally {
      // A connection error can happen after the profile write. Refresh even on failure.
      if (check && !closed) profile = await deps.webdav.getProfile().catch(() => profile);
      if (!closed) {
        profileBusy = false;
        delete test.dataset.testing;
        if (completed && profile) loadFields();
        renderProfile(!completed);
        if (completed && profile) {
          body.scrollTop = 0;
          (form.hidden ? sync : name).focus({ preventScroll: true });
          void refreshStatus();
        } else {
          (check ? test : save).focus({ preventScroll: true });
        }
      }
    }
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void persist(false);
  });
  test.addEventListener('click', () => void persist(true));
  sync.addEventListener('click', async () => {
    if (starting || running) return;
    starting = true;
    previousFocus = sync;
    updateAvailability();
    try {
      const current = await deps.sync.status().catch(() => null);
      starting = false;
      if (closed || running) return;
      if (current?.state === 'running') {
        renderStatus(current);
      } else {
        renderStatus({
          state: 'running',
          uploaded: current?.uploaded ?? 0,
          downloaded: current?.downloaded ?? 0,
          conflicts: current?.conflicts ?? 0,
          skipped: current?.skipped ?? 0,
          phase: 'connect',
        });
        const result = await (deps.syncNow !== undefined ? deps.syncNow() : deps.sync.run());
        if (result != null) renderStatus(result);
        else await refreshStatus();
      }
    } catch (error) {
      starting = false;
      if (closed) return;
      const friendly = syncFriendlyError(locale, error);
      setMessage(friendly.title, 'error', friendly.detail);
      await refreshStatus();
    }
  });
  cancelSync.addEventListener('click', cancelRunning);
  progressCancel.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    cancelRunning();
  });
  forget.addEventListener('click', () => showForget(true));
  cancelForget.addEventListener('click', () => showForget(false));
  confirmForget.addEventListener('click', async () => {
    if (profileBusy || running || !profile) return;
    profileBusy = true;
    updateAvailability();
    confirmForget.disabled = cancelForget.disabled = true;
    try {
      await deps.webdav.forgetProfile();
      if (closed) return;
      profile = null;
      statusRequest++;
      loadFields();
      renderProfile(true);
      setMessage(L.forgot, 'success');
    } catch (error) {
      const friendly = syncFriendlyError(locale, error);
      setMessage(friendly.title, 'error', friendly.detail);
    } finally {
      profileBusy = false;
      confirmForget.disabled = cancelForget.disabled = false;
      updateAvailability();
      if (!closed) {
        showForget(false);
        if (!profile) name.focus();
      }
    }
  });
  previewButton.addEventListener('click', async () => {
    if (deps.migration === undefined) return;
    previewButton.disabled = true;
    try {
      renderMigration(await deps.migration.preview());
    } catch (error) {
      const friendly = syncFriendlyError(locale, error);
      setMessage(friendly.title, 'error', friendly.detail);
    } finally {
      previewButton.disabled = false;
    }
  });
  applyButton.addEventListener('click', async () => {
    if (deps.migration === undefined) return;
    const ids = [...migrationList.querySelectorAll<HTMLInputElement>('input:checked')]
      .map((input) => input.dataset.itemId)
      .filter((id): id is string => id !== undefined);
    applyButton.disabled = true;
    try {
      const result = await deps.migration.apply(ids);
      setMessage(`${L.saved}: ${result.migrated}`, 'success');
      await deps.migration.preview().then(renderMigration).catch(() => undefined);
    } catch (error) {
      const friendly = syncFriendlyError(locale, error);
      setMessage(friendly.title, 'error', friendly.detail);
    } finally {
      applyButton.disabled =
        migrationList.querySelectorAll<HTMLInputElement>('input:checked').length === 0;
    }
  });

  renderProfile(true);
  const touch = doc.documentElement.matches('[data-android], [data-touch-primary]');
  releaseModal = mountModalFocus(doc, overlay, dialog, {
    initialFocus: touch ? dialog : name,
    onEscape: () => {
      if (!progress.hidden) cancelRunning();
      else if (!forgetActions.hidden) showForget(false);
      else closePanel();
    },
  });
  if (typeof ResizeObserver !== 'undefined') {
    revealFields = new ResizeObserver(() => {
      const el = doc.activeElement;
      if (el && form.contains(el)) el.scrollIntoView?.({ block: 'nearest' });
    });
    revealFields.observe(body);
  }
  void deps.webdav.getProfile()
    .then((value) => {
      if (closed) return;
      profile = value;
      if (!profileEdited) {
        loadFields();
        if (value?.needsCredential) setMessage(L.needsCredential);
      }
    })
    .catch((error) => {
      const friendly = syncFriendlyError(locale, error);
      setMessage(friendly.title, 'error', friendly.detail);
    })
    .finally(() => {
      if (closed) return;
      loadingProfile = false;
      const focusedName = doc.activeElement === name;
      renderProfile(profileEdited);
      if (focusedName && form.hidden) sync.focus({ preventScroll: true });
      void refreshStatus();
      void renderConflicts();
    });
}
