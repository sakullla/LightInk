/**
 * 非阻塞 toast 通知（R4 / ADR-5）。
 *
 * 首次调用懒挂载单例容器：`role=status` + `aria-live=polite`，屏幕角落
 * 堆叠，不 inert、不抢焦点、z-index 低于模态。自动消失（纸墨工作室 §3.20：
 * error 12s / 其它 5s）+ 手动关闭；悬停、键盘聚焦或展开「技术详情」时暂停
 * 计时，离开按剩余时长恢复；消失先播出场淡出动画再移除节点。同屏最多
 * {@link TOAST_MAX_VISIBLE} 条，超出丢弃最旧。可选 detail 渲染为 `<details>`
 * 「技术详情」+ 一键复制按钮，原始错误信息永不作主文案。
 */

import {
  adoptDialogSurfaceTheme,
  clearDialogSurfaceTheme,
  inferDialogThemeHost,
} from './confirm-dialog.js';
import { writeClipboardText } from './clipboard.js';
import { translate, type LocaleId } from '../i18n/messages.js';

export type ToastKind = 'info' | 'success' | 'warning' | 'error';

/** 同屏最多可见条数；超出时丢弃最旧的一条。 */
export const TOAST_MAX_VISIBLE = 3;
/** error 类自动消失时长（§3.20：8s → 12s，长堆栈读得完）。 */
export const TOAST_ERROR_DISMISS_MS = 12000;
/** 其它 kind 自动消失时长。 */
export const TOAST_DISMISS_MS = 5000;
/** 出场淡出动画时长（与入场一致；animationend 后才真正移除节点）。 */
export const TOAST_EXIT_MS = 180;

export interface ToastAction {
  readonly label: string;
  readonly onClick: () => void;
}

export interface ToastOptions {
  /** 缺省使用全局 document（应用与 jsdom 测试共用）。 */
  readonly doc?: Document;
  readonly locale?: LocaleId;
  /** 覆盖自动消失时长（测试传 0 立即）。 */
  readonly durationMs?: number;
  /** 可选单次动作按钮（如「撤销」），点击执行回调并立即关闭当前 toast。 */
  readonly action?: ToastAction;
}

/** toast 元素 → 定时清理句柄；丢弃最旧条目时同步清掉它的计时器。 */
const dismissers = new WeakMap<HTMLElement, () => void>();

function connectedRegion(doc: Document): HTMLElement | null {
  return doc.querySelector<HTMLElement>('.lightink-toast-region');
}

function syncRegionSurfaceTheme(node: HTMLElement, doc: Document): void {
  // 与 open-progress / sync-panel 同一表面主题惯例：每次展示动态跟随当前表面
  // （书架/阅读器/编辑器），避免切工作区或切主题后沿用过期色值。
  const themeHost = inferDialogThemeHost(doc);
  if (themeHost !== null) {
    adoptDialogSurfaceTheme(node, themeHost);
  } else {
    clearDialogSurfaceTheme(node);
  }
}

function ensureRegion(doc: Document): HTMLElement {
  const existing = connectedRegion(doc);
  if (existing !== null) {
    syncRegionSurfaceTheme(existing, doc);
    return existing;
  }
  const node = doc.createElement('div');
  node.className = 'lightink-toast-region';
  node.setAttribute('role', 'status');
  node.setAttribute('aria-live', 'polite');
  syncRegionSurfaceTheme(node, doc);
  doc.body.appendChild(node);
  if (typeof ResizeObserver !== 'undefined') {
    const resize = new ResizeObserver(() => {
      if (!node.isConnected) {
        resize.disconnect();
        return;
      }
      if (node.scrollHeight <= node.clientHeight) return;
      const active = node.contains(doc.activeElement) ? doc.activeElement : null;
      const current = (active ?? node.querySelector('details[open]'))?.closest('.lightink-toast');
      (current ?? node.lastElementChild)?.scrollIntoView({ block: 'nearest' });
    });
    resize.observe(node);
  }
  return node;
}

const TOAST_ICON_PATHS: Record<ToastKind, readonly string[]> = {
  info: ['M12 16v-4', 'M12 8h.01', 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z'],
  success: ['M20 6 9 17l-5-5'],
  warning: [
    'M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z',
    'M12 9v4',
    'M12 17h.01',
  ],
  error: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 8v4', 'M12 16h.01'],
};

function createToastIcon(doc: Document, kind: ToastKind): HTMLSpanElement {
  const wrap = doc.createElement('span');
  wrap.className = 'lightink-toast-icon';
  wrap.setAttribute('aria-hidden', 'true');
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  for (const d of TOAST_ICON_PATHS[kind]) {
    const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  wrap.appendChild(svg);
  return wrap;
}

/** Show a non-blocking toast. Raw detail text only appears inside an expandable section. */
export function showToast(
  kind: ToastKind,
  title: string,
  detail?: string,
  options: ToastOptions = {},
): void {
  const doc = options.doc ?? (typeof document === 'undefined' ? null : document);
  if (doc === null || doc.body === null) return;
  const locale = options.locale ?? 'zh-CN';
  const container = ensureRegion(doc);

  const toast = doc.createElement('div');
  toast.className = `lightink-toast lightink-toast--${kind}`;
  toast.dataset.kind = kind;
  const iconNode = createToastIcon(doc, kind);
  const titleNode = doc.createElement('p');
  titleNode.className = 'lightink-toast-title';
  titleNode.textContent = title;
  toast.append(iconNode, titleNode);
  if (detail !== undefined && detail !== '') {
    const details = doc.createElement('details');
    details.className = 'lightink-toast-detail';
    const summary = doc.createElement('summary');
    summary.textContent = translate(locale, 'toast.details');
    const body = doc.createElement('pre');
    body.textContent = detail;
    body.tabIndex = 0;
    details.append(summary, body);
    details.addEventListener('toggle', () => {
      hold('details', details.open);
      if (details.open) toast.scrollIntoView?.({ block: 'nearest' });
    });
    toast.append(details);
    // §3.20：一键复制技术详情（8s 内读不完长堆栈，拷出来看）。
    const copy = doc.createElement('button');
    copy.type = 'button';
    copy.className = 'lightink-toast-copy';
    copy.dataset.copyState = 'idle';
    copy.setAttribute('aria-label', translate(locale, 'toast.copyDetails'));
    copy.textContent = translate(locale, 'toast.copyDetails');
    copy.addEventListener('click', () => {
      void writeClipboardText(detail).then((ok) => {
        const label = translate(locale, ok ? 'toast.copied' : 'toast.copyFailed');
        copy.dataset.copyState = ok ? 'done' : 'failed';
        copy.textContent = label;
        copy.setAttribute('aria-label', label);
      });
    });
    toast.append(copy);
  }
  const actionSpec =
    options.action !== undefined && options.action.label.trim() !== '' ? options.action : null;
  let actionBtn: HTMLButtonElement | null = null;
  if (actionSpec !== null) {
    toast.classList.add('has-action');
    actionBtn = doc.createElement('button');
    actionBtn.type = 'button';
    actionBtn.className = 'lightink-toast-action';
    actionBtn.textContent = actionSpec.label;
    toast.append(actionBtn);
  }
  const close = doc.createElement('button');
  close.type = 'button';
  close.className = 'lightink-toast-close';
  close.setAttribute('aria-label', translate(locale, 'toast.close'));
  close.textContent = '×';
  toast.append(close);
  container.appendChild(toast);

  // 阅读暂停：悬停（pointerenter/leave）或键盘聚焦（focusin/out，含展开
  // 「技术详情」）时暂停自动消失，离开后按剩余时长恢复。
  let remaining = options.durationMs ?? (kind === 'error' ? TOAST_ERROR_DISMISS_MS : TOAST_DISMISS_MS);
  let startedAt = Date.now();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let exiting = false;
  let returnFocus: HTMLElement | null = null;
  const held = new Set<'hover' | 'focus' | 'details'>();
  let exitTimer: ReturnType<typeof setTimeout> | null = null;

  const finishRemoval = (): void => {
    if (timer !== null) clearTimeout(timer);
    if (exitTimer !== null) {
      clearTimeout(exitTimer);
      exitTimer = null;
    }
    const focused = toast.contains(doc.activeElement);
    toast.remove();
    dismissers.delete(toast);
    if (focused && returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
  };

  const dismiss = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (exiting) return;
    exiting = true;
    // 对称出场：先播淡出动画，animationend 后再移除节点。
    toast.classList.add('lightink-toast-out');
    toast.addEventListener('animationend', finishRemoval, { once: true });
    // jsdom / 动画被禁环境不派发 animationend：按动画时长兜底移除
    // （prefers-reduced-motion 下动画被压到 0.01ms，事件仍会触发）。
    exitTimer = setTimeout(finishRemoval, TOAST_EXIT_MS);
  };

  // Hover, focus and an expanded disclosure can overlap. Resume only when
  // the last reason ends, preserving the time that was left on entry.
  function hold(reason: 'hover' | 'focus' | 'details', active: boolean): void {
    if (exiting) return;
    if (active) held.add(reason);
    else held.delete(reason);
    if (held.size && timer !== null) {
      clearTimeout(timer);
      timer = null;
      remaining = Math.max(0, remaining - (Date.now() - startedAt));
    } else if (!held.size && timer === null) {
      startedAt = Date.now();
      timer = setTimeout(dismiss, remaining);
    }
  }

  timer = setTimeout(dismiss, remaining);
  dismissers.set(toast, finishRemoval);
  if (actionBtn !== null && actionSpec !== null) {
    let actionTriggered = false;
    actionBtn.addEventListener('click', () => {
      if (actionTriggered || exiting) return;
      actionTriggered = true;
      actionBtn.disabled = true;
      try {
        actionSpec.onClick();
      } finally {
        dismiss();
      }
    });
  }
  close.addEventListener('click', dismiss);
  toast.addEventListener('pointerenter', (event) => {
    if (event.pointerType !== 'touch') hold('hover', true);
  });
  toast.addEventListener('pointerleave', () => hold('hover', false));
  toast.addEventListener('pointercancel', () => hold('hover', false));
  toast.addEventListener('focusin', (event) => {
    const previous = event.relatedTarget;
    if (previous instanceof HTMLElement && !toast.contains(previous)) returnFocus = previous;
    hold('focus', true);
  });
  toast.addEventListener('focusout', (event) => {
    if (event.relatedTarget instanceof Node && toast.contains(event.relatedTarget)) return;
    hold('focus', false);
  });
  toast.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    event.stopPropagation();
    const expanded = toast.querySelector<HTMLDetailsElement>('details[open]');
    if (expanded) {
      expanded.open = false;
      expanded.querySelector('summary')?.focus();
    } else {
      dismiss();
    }
  });

  while (container.childElementCount > TOAST_MAX_VISIBLE) {
    const oldest = Array.from(container.children).find((child) =>
      child !== toast && !child.contains(doc.activeElement) && !child.querySelector('details[open]'),
    ) ?? container.firstElementChild;
    if (oldest === null) break;
    const dismissOldest = dismissers.get(oldest as HTMLElement);
    if (dismissOldest !== undefined) dismissOldest();
    else oldest.remove();
  }
  if (!container.contains(doc.activeElement)) container.scrollTop = container.scrollHeight;
}
