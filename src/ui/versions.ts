/**
 * `versions` — 本地版本快照 UI（R13）：版本历史弹层（列表/预览/恢复/手动存档）。
 *
 * 后端 `snapshot::list_versions/read_version/restore_version/create_version`
 * 负责存储（每文件版本集、上限淘汰、恢复前自动存档）；本模块仅渲染弹层并
 * 经注入的 [`VersionActions`] 与后端 + 编辑器交互。纯逻辑 [`newestFirst`] 可单测。
 */

import { createIcon } from './icons.js';
import { labelModal, mountModalFocus } from './modal-focus.js';

export interface VersionMeta {
  id: string;
  created_at_ms: number;
}

export interface VersionActions {
  /** 列出全部版本（后端已最新在前；此处不再排序以保证与后端一致）。 */
  list(): Promise<VersionMeta[]>;
  /** 读取某版本完整内容（预览）。 */
  read(id: string): Promise<string>;
  /** 恢复某版本：后端先存当前内容再返回目标，前端写回编辑器并置脏。 */
  restore(id: string): Promise<void>;
  /** 手动把当前内容存为一个新版本。 */
  saveCurrent(): Promise<void>;
  /** 可选：读取当前编辑器文本，以支持在版本历史中查看「对比当前」行级差异。 */
  getCurrentContent?(): string;
}

export interface BoundVersionActionsDeps<
  T extends { readonly id: string; readonly filePath: string | null },
> {
  readonly targetId: string;
  readonly filePath: string;
  getTarget(id: string): T | null;
  getContent(target: T): string;
  setContent(target: T, content: string): void;
  listVersions(filePath: string): Promise<VersionMeta[]>;
  readVersion(filePath: string, id: string): Promise<string>;
  restoreVersion(filePath: string, id: string, currentContent: string): Promise<string>;
  createVersion(filePath: string, content: string): Promise<void>;
}

/** Bind async version operations to the document that opened the modal. */
export function createBoundVersionActions<
  T extends { readonly id: string; readonly filePath: string | null },
>(deps: BoundVersionActionsDeps<T>): VersionActions {
  const resolveTarget = (): T | null => {
    const target = deps.getTarget(deps.targetId);
    return target?.filePath === deps.filePath ? target : null;
  };

  return {
    list: () => deps.listVersions(deps.filePath),
    read: (id) => deps.readVersion(deps.filePath, id),
    restore: async (id) => {
      const target = resolveTarget();
      if (target === null) return;
      const content = await deps.restoreVersion(
        deps.filePath,
        id,
        deps.getContent(target),
      );
      const liveTarget = resolveTarget();
      if (liveTarget !== null) {
        deps.setContent(liveTarget, content);
      }
    },
    saveCurrent: async () => {
      const target = resolveTarget();
      if (target === null) return;
      await deps.createVersion(deps.filePath, deps.getContent(target));
    },
    getCurrentContent: () => {
      const target = resolveTarget();
      return target === null ? '' : deps.getContent(target);
    },
  };
}

export interface VersionModalLabels {
  readonly fileName?: string;
  readonly retry?: string;
  readonly cancel?: string;
  readonly saveFailed?: string;
  readonly saved?: string;
  readonly restoreFailed?: string;
  readonly confirm?: string;
  readonly apply?: string;
  readonly listFailed?: string;
  readonly unchanged?: string;
  readonly diffHint?: string;
  readonly title?: string;
  readonly loading?: string;
  readonly pick?: string;
  readonly empty?: string;
  readonly restore?: string;
  readonly saveNew?: string;
  readonly close?: string;
  readonly loadFailed?: string;
  readonly viewFull?: string;
  readonly viewDiff?: string;
  readonly identical?: string;
  readonly diffSummary?: (added: number, removed: number) => string;
  readonly justNow?: string;
  readonly minutesAgo?: (n: number) => string;
  readonly hoursAgo?: (n: number) => string;
  readonly daysAgo?: (n: number) => string;
}

export interface DiffLine {
  readonly kind: 'same' | 'add' | 'del';
  readonly text: string;
}

export interface LineDiffResult {
  readonly lines: readonly DiffLine[];
  readonly added: number;
  readonly removed: number;
  readonly identical: boolean;
}

function splitNormalizedLines(text: string): string[] {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (normalized === '') return [];
  return normalized.split('\n');
}

/**
 * Pure line-level diff (`snapshot` → `current`, or vice-versa).
 * Uses common-prefix/suffix trimming + exact LCS DP for normal document sizes,
 * with a bounded linear fallback so huge snapshots never stall the UI.
 */
export function computeLineDiff(baseText: string, targetText: string): LineDiffResult {
  const a = splitNormalizedLines(baseText);
  const b = splitNormalizedLines(targetText);
  if (a.length === b.length && a.every((line, i) => line === b[i])) {
    return {
      lines: a.map((text) => ({ kind: 'same' as const, text })),
      added: 0,
      removed: 0,
      identical: true,
    };
  }

  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix += 1;
  }
  let suffixA = a.length;
  let suffixB = b.length;
  while (
    suffixA > prefix &&
    suffixB > prefix &&
    a[suffixA - 1] === b[suffixB - 1]
  ) {
    suffixA -= 1;
    suffixB -= 1;
  }

  const head: DiffLine[] = a.slice(0, prefix).map((text) => ({ kind: 'same', text }));
  const tail: DiffLine[] = a.slice(suffixA).map((text) => ({ kind: 'same', text }));
  const midA = a.slice(prefix, suffixA);
  const midB = b.slice(prefix, suffixB);
  const m = midA.length;
  const n = midB.length;

  let middle: DiffLine[] = [];
  if (m === 0) {
    middle = midB.map((text) => ({ kind: 'add', text }));
  } else if (n === 0) {
    middle = midA.map((text) => ({ kind: 'del', text }));
  } else if (m * n <= 250_000) {
    const dp = new Uint32Array((m + 1) * (n + 1));
    const stride = n + 1;
    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        dp[i * stride + j] =
          midA[i] === midB[j]
            ? dp[(i + 1) * stride + (j + 1)]! + 1
            : Math.max(dp[(i + 1) * stride + j]!, dp[i * stride + (j + 1)]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        middle.push({ kind: 'same', text: midA[i]! });
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * stride + j]! >= dp[i * stride + (j + 1)]!) {
        middle.push({ kind: 'del', text: midA[i]! });
        i += 1;
      } else {
        middle.push({ kind: 'add', text: midB[j]! });
        j += 1;
      }
    }
    while (i < m) {
      middle.push({ kind: 'del', text: midA[i]! });
      i += 1;
    }
    while (j < n) {
      middle.push({ kind: 'add', text: midB[j]! });
      j += 1;
    }
  } else {
    middle = [
      ...midA.map((text) => ({ kind: 'del' as const, text })),
      ...midB.map((text) => ({ kind: 'add' as const, text })),
    ];
  }

  const lines = [...head, ...middle, ...tail];
  let added = 0;
  let removed = 0;
  for (const entry of middle) {
    if (entry.kind === 'add') added += 1;
    else if (entry.kind === 'del') removed += 1;
  }
  return { lines, added, removed, identical: added === 0 && removed === 0 };
}

/** 纯逻辑：按 created_at_ms 降序（最新在前）。后端已降序返回，本函数作契约保证。 */
export function newestFirst(metas: readonly VersionMeta[]): VersionMeta[] {
  return [...metas].sort((a, b) => b.created_at_ms - a.created_at_ms);
}

/**
 * 纯逻辑：相对时间（VS Code 时间线风格）——
 * <1 分钟「刚刚」；<1 小时「N 分钟前」；<24 小时「N 小时前」；<7 天「N 天前」；
 * 更早返回空串（调用方回落到绝对时间）。
 */
export interface RelativeTimeLabels {
  readonly justNow?: string;
  readonly minutesAgo?: (n: number) => string;
  readonly hoursAgo?: (n: number) => string;
  readonly daysAgo?: (n: number) => string;
}

/** Default Chinese-style relative labels (tests + zh-CN). */
const DEFAULT_RELATIVE: Required<RelativeTimeLabels> = {
  justNow: '刚刚',
  minutesAgo: (n) => `${n} 分钟前`,
  hoursAgo: (n) => `${n} 小时前`,
  daysAgo: (n) => `${n} 天前`,
};

export function formatRelativeTime(
  ms: number,
  nowMs: number,
  labels: RelativeTimeLabels = {},
): string {
  const L = { ...DEFAULT_RELATIVE, ...labels };
  const diff = nowMs - ms;
  if (diff < 0) return '';
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return L.justNow;
  if (minutes < 60) return L.minutesAgo(minutes);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return L.hoursAgo(hours);
  const days = Math.floor(hours / 24);
  if (days < 7) return L.daysAgo(days);
  return '';
}

function appendVersionDiff(
  preview: HTMLElement,
  lines: readonly DiffLine[],
  unchanged: string,
): void {
  const doc = preview.ownerDocument;
  // Group adjacent lines so a long document with only one edit needs a handful of nodes.
  const add = (kind: DiffLine['kind'], text: string[]): void => {
    const row = doc.createElement('div');
    row.className = `lightink-diff-line lightink-diff-line--${kind}`;
    const sign = kind === 'add' ? '+ ' : kind === 'del' ? '− ' : '  ';
    row.textContent = text.map((line) => sign + line).join('\n');
    preview.appendChild(row);
  };
  for (let start = 0; start < lines.length;) {
    const kind = lines[start]!.kind;
    let end = start + 1;
    while (end < lines.length && lines[end]!.kind === kind) end++;
    const text = lines.slice(start, end).map((line) => line.text);
    if (kind === 'same' && text.length > 10) {
      const before = start === 0 ? 0 : 3;
      const after = end === lines.length ? 0 : 3;
      if (before) add(kind, text.slice(0, before));
      const details = doc.createElement('details');
      const summary = doc.createElement('summary');
      summary.textContent = unchanged.replace('{n}', String(text.length - before - after));
      const block = doc.createElement('div');
      block.className = 'lightink-diff-line lightink-diff-line--same';
      block.textContent = text.slice(before, text.length - after).map((line) => '  ' + line).join('\n');
      details.append(summary, block);
      preview.append(details);
      if (after) add(kind, text.slice(-after));
    } else {
      add(kind, text);
    }
    start = end;
  }
}

/** 创建版本历史弹层并挂载到 document.body。 */
export function showVersionsModal(
  doc: Document,
  actions: VersionActions,
  labels: VersionModalLabels = {},
): void {
  const L = {
    title: labels.title ?? 'Version History',
    retry: labels.retry ?? 'Retry',
    cancel: labels.cancel ?? 'Cancel',
    saveFailed: labels.saveFailed ?? 'Could not save a snapshot. Try again.',
    saved: labels.saved ?? 'Snapshot saved',
    restoreFailed: labels.restoreFailed ?? 'Could not restore this version. Try again.',
    confirm: labels.confirm ?? 'Replace the editor text? The file changes only when you save.',
    apply: labels.apply ?? 'Restore',
    listFailed: labels.listFailed ?? 'Could not load version history.',
    unchanged: labels.unchanged ?? 'Show {n} unchanged lines',
    diffHint: labels.diffHint ?? '+ restored lines, − removed lines',
    loading: labels.loading ?? 'Loading…',
    pick: labels.pick ?? 'Select a version to preview',
    empty: labels.empty ?? 'No versions yet. Saving your document creates a snapshot.',
    restore: labels.restore ?? 'Restore this version',
    saveNew: labels.saveNew ?? 'Save snapshot',
    close: labels.close ?? 'Close',
    loadFailed: labels.loadFailed ?? '(Could not read this version)',
    viewFull: labels.viewFull ?? 'Full text',
    viewDiff: labels.viewDiff ?? 'Changes',
    identical: labels.identical ?? 'Identical to current document',
    diffSummary:
      labels.diffSummary ?? ((added, removed) => `+${added} / -${removed} lines`),
    justNow: labels.justNow ?? 'Just now',
    minutesAgo: labels.minutesAgo,
    hoursAgo: labels.hoursAgo,
    daysAgo: labels.daysAgo,
  };
  const overlay = doc.createElement('div');
  overlay.className = 'lightink-modal-overlay lightink-versions-overlay';
  const dialog = doc.createElement('div');
  dialog.className = 'lightink-modal-dialog lightink-versions-dialog';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  const head = doc.createElement('div');
  head.className = 'lightink-modal-head';
  const title = doc.createElement('div');
  title.className = 'lightink-modal-title';
  title.textContent = L.title;
  const cornerClose = doc.createElement('button');
  cornerClose.type = 'button';
  cornerClose.className = 'lightink-modal-dismiss';
  cornerClose.setAttribute('aria-label', L.close);
  cornerClose.title = L.close;
  cornerClose.append(createIcon(doc, 'close'));
  head.append(title);
  if (labels.fileName) {
    const name = doc.createElement('span');
    name.className = 'lightink-versions-file';
    name.textContent = labels.fileName;
    name.title = labels.fileName;
    head.append(name);
  }
  head.append(cornerClose);
  labelModal(dialog, title);

  // 双栏主体：左版本列表 / 右内容预览（含完整内容 ↔ 对比当前切换）。
  const body = doc.createElement('div');
  body.className = 'lightink-versions-body';
  const listEl = doc.createElement('div');
  listEl.className = 'lightink-versions-list';
  listEl.setAttribute('role', 'listbox');
  listEl.setAttribute('aria-label', L.pick);

  const previewPane = doc.createElement('div');
  previewPane.className = 'lightink-versions-preview-pane';
  const previewToolbar = doc.createElement('div');
  previewToolbar.className = 'lightink-versions-toolbar';
  previewToolbar.hidden = true;
  const diffMeta = doc.createElement('span');
  diffMeta.className = 'lightink-versions-diff-meta';
  const modeSwitch = doc.createElement('div');
  modeSwitch.className = 'lightink-versions-mode-switch';
  const fullModeBtn = doc.createElement('button');
  fullModeBtn.type = 'button';
  fullModeBtn.className = 'lightink-versions-mode-btn is-active';
  fullModeBtn.textContent = L.viewFull;
  fullModeBtn.setAttribute('aria-pressed', 'true');
  const diffModeBtn = doc.createElement('button');
  diffModeBtn.type = 'button';
  diffModeBtn.className = 'lightink-versions-mode-btn';
  diffModeBtn.textContent = L.viewDiff;
  diffModeBtn.setAttribute('aria-pressed', 'false');
  modeSwitch.append(fullModeBtn, diffModeBtn);
  previewToolbar.append(diffMeta, modeSwitch);

  const preview = doc.createElement('pre');
  preview.className = 'lightink-versions-preview';
  preview.tabIndex = 0;
  preview.setAttribute('role', 'region');
  preview.setAttribute('aria-label', L.viewFull);
  previewPane.append(previewToolbar, preview);
  body.append(listEl, previewPane);

  const restoreBtn = doc.createElement('button');
  restoreBtn.type = 'button';
  restoreBtn.className = 'lightink-modal-btn lightink-modal-btn--primary';
  restoreBtn.textContent = L.restore;
  restoreBtn.disabled = true;
  const saveBtn = doc.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'lightink-modal-btn lightink-modal-btn--plain';
  saveBtn.textContent = L.saveNew;
  const feedback = doc.createElement('div');
  feedback.className = 'lightink-versions-feedback';
  feedback.setAttribute('role', 'status');
  feedback.hidden = true;
  const cancelBtn = doc.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'lightink-modal-btn lightink-versions-cancel';
  cancelBtn.textContent = L.cancel;
  cancelBtn.hidden = true;
  const footer = doc.createElement('div');
  footer.className = 'lightink-modal-actions';
  footer.append(saveBtn, cancelBtn, restoreBtn);
  dialog.append(head, body, feedback, footer);
  overlay.appendChild(dialog);

  let selectedId: string | null = null;
  let loadedVersionContent: string | null = null;
  let loadedDiff: LineDiffResult | null = null;
  let previewMode: 'full' | 'diff' = 'full';
  let releaseModal = (): void => overlay.remove();
  let closed = false;
  let request = 0;
  let busy = false;
  let confirming = false;
  let buttons: HTMLButtonElement[] = [];

  function notify(message: string, error = false): void {
    feedback.textContent = message;
    feedback.hidden = !message;
    feedback.classList.toggle('is-error', error);
  }

  function updateActions(): void {
    restoreBtn.disabled = busy || loadedVersionContent === null || loadedDiff?.identical === true;
    saveBtn.disabled = busy;
    saveBtn.hidden = confirming;
    cancelBtn.hidden = !confirming;
    cancelBtn.disabled = busy;
    restoreBtn.textContent = confirming ? L.apply : L.restore;
    cornerClose.disabled = busy;
    listEl.inert = busy;
  }

  function stopConfirming(): void {
    confirming = false;
    notify('');
    updateActions();
  }

  function renderPreview(): void {
    preview.scrollTop = 0;
    preview.scrollLeft = 0;
    previewToolbar.hidden = loadedDiff === null;
    preview.classList.remove('is-diff');
    preview.replaceChildren();
    if (loadedVersionContent === null) return;
    if (loadedDiff) {
      diffMeta.textContent = loadedDiff.identical
        ? L.identical
        : L.diffSummary(loadedDiff.added, loadedDiff.removed);
      diffMeta.dataset.identical = String(loadedDiff.identical);
      diffMeta.title = loadedDiff.identical ? L.identical : L.diffHint;
    }
    if (previewMode === 'full' || !loadedDiff) {
      preview.textContent = loadedVersionContent;
      return;
    }
    preview.classList.add('is-diff');
    if (loadedDiff.identical) {
      const sameNotice = doc.createElement('div');
      sameNotice.className = 'lightink-versions-diff-identical';
      sameNotice.textContent = L.identical;
      preview.appendChild(sameNotice);
      return;
    }
    appendVersionDiff(preview, loadedDiff.lines, L.unchanged);
    const hint = doc.createElement('div');
    hint.className = 'lightink-versions-diff-hint';
    hint.textContent = L.diffHint;
    preview.prepend(hint);
  }

  function setPreviewMode(next: 'full' | 'diff'): void {
    if (previewMode === next) return;
    previewMode = next;
    const isFull = next === 'full';
    fullModeBtn.classList.toggle('is-active', isFull);
    fullModeBtn.setAttribute('aria-pressed', String(isFull));
    diffModeBtn.classList.toggle('is-active', !isFull);
    diffModeBtn.setAttribute('aria-pressed', String(!isFull));
    renderPreview();
  }

  fullModeBtn.addEventListener('click', () => setPreviewMode('full'));
  diffModeBtn.addEventListener('click', () => setPreviewMode('diff'));

  function dismiss(): void {
    if (busy || closed) return;
    closed = true;
    request++;
    releaseModal();
  }
  function escape(): void {
    if (busy) return;
    if (!confirming) return dismiss();
    stopConfirming();
    restoreBtn.focus();
  }

  overlay.addEventListener('pointerdown', (event) => {
    if (event.target === overlay) escape();
  });
  cancelBtn.addEventListener('click', escape);
  cornerClose.addEventListener('click', dismiss);
  restoreBtn.addEventListener('click', async () => {
    if (busy || selectedId === null || restoreBtn.disabled) return;
    if (!confirming) {
      confirming = true;
      notify(L.confirm);
      updateActions();
      cancelBtn.focus();
      return;
    }
    busy = true;
    notify(L.loading);
    updateActions();
    try {
      await actions.restore(selectedId);
      busy = false;
      dismiss();
    } catch {
      busy = false;
      stopConfirming();
      notify(L.restoreFailed, true);
      restoreBtn.focus();
    }
  });
  saveBtn.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    updateActions();
    try {
      await actions.saveCurrent();
      notify(L.saved);
      await refresh();
    } catch {
      notify(L.saveFailed, true);
    } finally {
      busy = false;
      updateActions();
      saveBtn.focus();
    }
  });

  function failed(message: string, retry: () => void): void {
    const action = doc.createElement('button');
    action.type = 'button';
    action.className = 'lightink-modal-btn';
    action.textContent = L.retry;
    action.addEventListener('click', retry);
    const notice = doc.createElement('div');
    notice.className = 'lightink-versions-empty';
    notice.setAttribute('role', 'alert');
    notice.append(message, action);
    preview.replaceChildren(notice);
  }

  async function selectRow(id: string, row: HTMLButtonElement, clearStatus = true): Promise<void> {
    const current = ++request;
    if (clearStatus) stopConfirming();
    selectedId = id;
    loadedVersionContent = null;
    loadedDiff = null;
    for (const item of buttons) {
      const selected = row === item;
      item.classList.toggle('selected', selected);
      item.tabIndex = selected ? 0 : -1;
      item.setAttribute('aria-selected', String(selected));
    }
    row.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    updateActions();
    renderPreview();
    preview.textContent = L.loading;
    preview.setAttribute('aria-busy', 'true');
    try {
      const content = await actions.read(id);
      if (current !== request) return;
      // Positive lines return on restore. Negative lines leave the current document.
      loadedDiff = actions.getCurrentContent ? computeLineDiff(actions.getCurrentContent(), content) : null;
      loadedVersionContent = content;
      renderPreview();
    } catch {
      if (current !== request) return;
      loadedVersionContent = null;
      loadedDiff = null;
      failed(L.loadFailed, () => {
        row.focus();
        void selectRow(id, row);
      });
    } finally {
      if (current === request) {
        preview.removeAttribute('aria-busy');
        updateActions();
      }
    }
  }

  function renderRows(metas: readonly VersionMeta[]): void {
    listEl.replaceChildren();
    buttons = [];
    listEl.hidden = !metas.length;
    if (!metas.length) {
      const empty = doc.createElement('div');
      empty.className = 'lightink-versions-empty';
      empty.textContent = L.empty;
      preview.replaceChildren(empty);
      return;
    }
    const now = Date.now();
    const sorted = newestFirst(metas);
    for (const meta of sorted) {
      const row = doc.createElement('button');
      row.type = 'button';
      row.className = 'lightink-versions-item';
      row.setAttribute('role', 'option');
      const relative = formatRelativeTime(meta.created_at_ms, now, {
        justNow: L.justNow,
        minutesAgo: L.minutesAgo,
        hoursAgo: L.hoursAgo,
        daysAgo: L.daysAgo,
      });
      const stamp = formatVersionTime(meta.created_at_ms);
      const rel = doc.createElement('span');
      rel.className = 'lightink-versions-item-rel';
      rel.textContent = relative || stamp;
      row.appendChild(rel);
      row.title = stamp;
      if (relative) {
        const abs = doc.createElement('span');
        abs.className = 'lightink-versions-item-abs';
        abs.textContent = stamp;
        row.appendChild(abs);
      }
      row.addEventListener('click', () => {
        if (!busy && (meta.id !== selectedId || loadedVersionContent === null)) void selectRow(meta.id, row);
      });
      listEl.appendChild(row);
      buttons.push(row);
    }
    void selectRow(sorted[0]!.id, buttons[0]!, false);
    if (doc.activeElement === cornerClose) buttons[0]!.focus();
  }

  listEl.addEventListener('keydown', (event) => {
    if (!buttons.length || event.isComposing || busy) return;
    const current = buttons.findIndex((row) => row.tabIndex === 0);
    let next = current;
    switch (event.key) {
      case 'Home': next = 0; break;
      case 'End': next = buttons.length - 1; break;
      case 'ArrowDown':
      case 'ArrowRight': next++; break;
      case 'ArrowUp':
      case 'ArrowLeft': next--; break;
      default: return;
    }
    event.preventDefault();
    const target = buttons[(next + buttons.length) % buttons.length]!;
    target.focus();
    target.click();
  });

  async function refresh(): Promise<void> {
    const current = ++request;
    selectedId = null;
    loadedVersionContent = null;
    loadedDiff = null;
    updateActions();
    renderPreview();
    preview.textContent = L.loading;
    try {
      const versions = await actions.list();
      if (current === request) renderRows(versions);
    } catch {
      if (current !== request) return;
      listEl.hidden = true;
      failed(L.listFailed, () => void refresh());
    }
  }

  releaseModal = mountModalFocus(doc, overlay, dialog, {
    initialFocus: cornerClose,
    onEscape: escape,
  });
  void refresh();
}

function formatVersionTime(ms: number): string {
  try {
    return new Date(ms).toLocaleString();
  } catch {
    return `版本 ${ms}`;
  }
}
