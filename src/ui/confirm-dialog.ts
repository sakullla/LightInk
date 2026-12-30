/**
 * `confirm-dialog` — 应用内主题化确认弹层（未保存关闭三选一 / 崩溃恢复）。
 *
 * 取代 tauri-plugin-dialog 的原生 ask/confirm：原生弹窗无主题、且三选一需要
 * 两段串联询问（先「是否保存」再「确认不保存」），体验割裂。本组件一次给出
 * 全部选择，样式走主题令牌（与右键菜单/格式工具条同一浮层语言）。
 *
 * 交互约定（对齐 VS Code）：
 *   - Enter / 默认聚焦 = 第一个 primary 按钮，缺省取首个非危险操作；
 *   - Esc / 点击遮罩 = cancelId（未指定时取最后一个按钮）；
 *   - 点击任一按钮解析为其 id，Promise 只解析一次。
 *
 * 纯逻辑 `resolveDefaultId` / `resolveCancelId` headless 可测；
 * `showConfirmDialog` 属挂载态 DOM（同 menus.ts，仅断言工厂形态）。
 */

import { adoptLibraryOverlayTheme } from '../library/library-theme.js';
import { labelModal, mountModalFocus } from './modal-focus.js';

export const SURFACE_THEME_VARS = [
  '--lightink-bg',
  '--lightink-bg-elevated',
  '--lightink-bg-sunken',
  '--lightink-fg',
  '--lightink-fg-strong',
  '--lightink-accent-ink',
  '--lightink-muted',
  '--lightink-border',
  '--lightink-border-strong',
  '--lightink-accent',
  '--lightink-accent-soft',
  '--lightink-accent-contrast',
  '--lightink-overlay',
  '--lightink-shadow',
  '--lightink-shadow-strong',
  '--lightink-shadow-pop',
  '--lightink-danger',
  '--lightink-success',
  '--lightink-warning',
  '--lightink-info',
  // 纸墨工作室 §2.3 名单纪律：阅读纸主题将内联覆盖荧光笔一族
  // （READER_THEME_INLINE_VARS，阅读体验包），借面浮层按「谁覆盖谁进名单」
  // 同步拷贝，保证 toast/确认层在纸面上高亮色不漂回默认主题。
  '--lightink-highlight',
  '--lightink-highlight-ink',
] as const;

/** Clear previously adopted shelf/reader tokens so an overlay falls back to current root theme. */
export function clearDialogSurfaceTheme(overlay: HTMLElement): void {
  for (const name of SURFACE_THEME_VARS) {
    overlay.style.removeProperty(name);
  }
  delete overlay.dataset.libraryTheme;
  delete overlay.dataset.readerTheme;
  overlay.style.color = '';
  overlay.style.colorScheme = '';
}

function elementIsDisplayed(node: HTMLElement): boolean {
  let current: HTMLElement | null = node;
  while (current !== null) {
    if (current.hidden || current.style?.display === 'none') {
      return false;
    }
    current =
      current.parentElement ??
      ((current as unknown as { parent?: HTMLElement | null }).parent ?? null);
  }
  return true;
}

function queryFirstDisplayed(doc: Document, selector: string): HTMLElement | null {
  if (typeof doc.querySelectorAll === 'function') {
    for (const candidate of doc.querySelectorAll<HTMLElement>(selector)) {
      if (elementIsDisplayed(candidate)) {
        return candidate;
      }
    }
    return null;
  }
  const single = doc.querySelector<HTMLElement>(selector);
  return single !== null && elementIsDisplayed(single) ? single : null;
}

export function inferDialogThemeHost(doc: Document): HTMLElement | null {
  const app = typeof doc.getElementById === 'function' ? doc.getElementById('app') : null;
  if (app !== null && app.classList.contains('is-workspace-editor')) {
    return null;
  }
  const activeSurface =
    queryFirstDisplayed(doc, '.lightink-library:not([hidden])') ??
    queryFirstDisplayed(doc, '.lightink-reader:not([hidden])');
  if (activeSurface !== null) return activeSurface;
  return queryFirstDisplayed(
    doc,
    '[data-library-theme]:not([hidden]):not(.lightink-toast-region):not(.lightink-modal-overlay), [data-reader-theme]:not([hidden]):not(.lightink-toast-region):not(.lightink-modal-overlay)',
  );
}

/** Stamp shelf/reader tokens onto a body-mounted overlay (not editor cream/brown). */
export function adoptDialogSurfaceTheme(overlay: HTMLElement, host: HTMLElement): void {
  clearDialogSurfaceTheme(overlay);
  if (host.dataset.libraryTheme !== undefined && host.dataset.libraryTheme !== '') {
    adoptLibraryOverlayTheme(overlay, host);
    return;
  }
  if (typeof getComputedStyle !== 'function') return;
  const style = getComputedStyle(host);
  for (const name of SURFACE_THEME_VARS) {
    const value = style.getPropertyValue(name).trim();
    if (value !== '') overlay.style.setProperty(name, value);
  }
  const libraryTheme = host.dataset.libraryTheme;
  if (libraryTheme !== undefined && libraryTheme !== '') {
    overlay.dataset.libraryTheme = libraryTheme;
  }
  const readerTheme = host.dataset.readerTheme;
  if (readerTheme !== undefined && readerTheme !== '') {
    overlay.dataset.readerTheme = readerTheme;
  }
  if (style.color !== '') overlay.style.color = style.color;
  const colorScheme = style.colorScheme?.trim() ?? '';
  if (colorScheme !== '') overlay.style.colorScheme = colorScheme;
}

export type ConfirmButtonKind = 'primary' | 'danger' | 'plain';

export interface ConfirmButtonSpec {
  /** 解析值（如 'save' / 'discard' / 'cancel'）。 */
  readonly id: string;
  readonly label: string;
  readonly kind?: ConfirmButtonKind;
}

export interface ConfirmDialogSpec {
  readonly title: string;
  /** 支持 \n 换行（white-space: pre-line 渲染）。 */
  readonly message: string;
  readonly buttons: readonly ConfirmButtonSpec[];
  /** Esc / 遮罩点击时解析的按钮 id；缺省取最后一个按钮。 */
  readonly cancelId?: string;
  /** Copy tokens from this host; otherwise infer library/reader surface. */
  readonly themeHost?: HTMLElement | null;
}

/** Never make a destructive action the default for a repeated Enter key. */
export function resolveDefaultId(spec: Pick<ConfirmDialogSpec, 'buttons'>): string | null {
  const primary = spec.buttons.find((b) => b.kind === 'primary');
  return (primary ?? spec.buttons.find((button) => button.kind !== 'danger'))?.id ?? null;
}

/** Esc / 遮罩点击时解析的按钮 id：显式 cancelId 优先，否则最后一个按钮。 */
export function resolveCancelId(spec: ConfirmDialogSpec): string | null {
  if (spec.cancelId !== undefined) return spec.cancelId;
  return spec.buttons[spec.buttons.length - 1]?.id ?? null;
}

export interface AlertDialogSpec {
  readonly title: string;
  readonly message: string;
  readonly okLabel: string;
  readonly themeHost?: HTMLElement | null;
}

/** 单按钮提示层，取代 tauri-plugin-dialog 的原生 message。 */
export function showAlertDialog(doc: Document, spec: AlertDialogSpec): Promise<void> {
  return showConfirmDialog(doc, {
    title: spec.title,
    message: spec.message,
    buttons: [{ id: 'ok', label: spec.okLabel, kind: 'primary' }],
    cancelId: 'ok',
    themeHost: spec.themeHost,
  }).then(() => undefined);
}

/** 弹出确认层，resolve 为用户选择的按钮 id（或取消 id）。 */
export function showConfirmDialog(doc: Document, spec: ConfirmDialogSpec): Promise<string> {
  return new Promise<string>((resolve) => {
    let settled = false;
    let releaseModal = (): void => overlay.remove();
    const settle = (id: string | null): void => {
      if (settled || id === null) return;
      settled = true;
      releaseModal();
      resolve(id);
    };

    const overlay = doc.createElement('div');
    overlay.className = 'lightink-modal-overlay';
    const themeHost = spec.themeHost ?? inferDialogThemeHost(doc);
    if (themeHost !== null) adoptDialogSurfaceTheme(overlay, themeHost);
    const dialog = doc.createElement('div');
    dialog.className = 'lightink-modal-dialog lightink-confirm-dialog';
    dialog.setAttribute('role', 'alertdialog');
    dialog.setAttribute('aria-modal', 'true');

    const head = doc.createElement('div');
    head.className = 'lightink-modal-head';
    const title = doc.createElement('div');
    title.className = 'lightink-modal-title';
    title.textContent = spec.title;
    const cancelId = resolveCancelId(spec);
    const cancelLabel = spec.buttons.find((b) => b.id === cancelId)?.label ?? '';
    const dismiss = doc.createElement('button');
    dismiss.type = 'button';
    dismiss.className = 'lightink-modal-dismiss';
    dismiss.setAttribute('aria-label', cancelLabel === '' ? 'Close' : cancelLabel);
    dismiss.title = cancelLabel === '' ? 'Close' : cancelLabel;
    dismiss.textContent = '×';
    dismiss.addEventListener('click', () => settle(resolveCancelId(spec)));
    head.append(title, dismiss);
    const message = doc.createElement('div');
    message.className = 'lightink-modal-message';
    message.textContent = spec.message;
    labelModal(dialog, title, message);

    const actions = doc.createElement('div');
    actions.className = 'lightink-modal-actions';
    const defaultId = resolveDefaultId(spec);
    let defaultBtn: HTMLButtonElement | null = null;
    for (const btn of spec.buttons) {
      const el = doc.createElement('button');
      el.type = 'button';
      el.className = `lightink-modal-btn lightink-modal-btn--${btn.kind ?? 'plain'}`;
      el.textContent = btn.label;
      el.addEventListener('click', () => settle(btn.id));
      if (btn.id === defaultId) {
        defaultBtn = el;
      }
      actions.appendChild(el);
    }

    dialog.append(head, message, actions);
    overlay.appendChild(dialog);

    dialog.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.defaultPrevented) return;
      if (event.repeat || event.isComposing || event.keyCode === 229) {
        event.preventDefault();
        return;
      }
      if (event.target === dialog) {
        event.preventDefault();
        settle(defaultId);
      }
    });
    overlay.addEventListener('pointerdown', (event) => {
      if (event.target === overlay) {
        settle(resolveCancelId(spec));
      }
    });
    releaseModal = mountModalFocus(doc, overlay, dialog, {
      initialFocus: defaultBtn ?? dialog,
      onEscape: () => settle(resolveCancelId(spec)),
    });
  });
}
