// @vitest-environment jsdom

/**
 * toast（R4/ADR-5）测试：懒挂载 aria 表面、自动/手动消失、最多 3 条堆叠、
 * detail 只进 <details> 折叠区、挂载失败静默。
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  showToast,
  TOAST_DISMISS_MS,
  TOAST_ERROR_DISMISS_MS,
  TOAST_EXIT_MS,
  TOAST_MAX_VISIBLE,
} from '../toast.js';

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

function region(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.lightink-toast-region');
}

function toasts(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('.lightink-toast')];
}

describe('toast surface', () => {
  it('lazily mounts one role=status aria-live=polite region on first show', () => {
    expect(region()).toBeNull();
    showToast('info', 'Hello');
    const node = region();
    expect(node).not.toBeNull();
    expect(node!.getAttribute('role')).toBe('status');
    expect(node!.getAttribute('aria-live')).toBe('polite');
    showToast('success', 'Again');
    expect(document.querySelectorAll('.lightink-toast-region').length).toBe(1);
  });

  it('remounts after the region is removed from the document', () => {
    showToast('info', 'First');
    region()!.remove();
    showToast('info', 'Second');
    const node = region();
    expect(node).not.toBeNull();
    expect(node!.textContent).toContain('Second');
  });

  it('renders the title as primary text and raw detail only inside <details>', () => {
    showToast('error', '同步失败', 'error sending request for url (https://dav.example)');
    const toast = toasts()[0]!;
    expect(toast.dataset.kind).toBe('error');
    expect(toast.querySelector('.lightink-toast-title')?.textContent).toBe('同步失败');
    const details = toast.querySelector<HTMLDetailsElement>('details.lightink-toast-detail');
    expect(details).not.toBeNull();
    expect(details!.querySelector('summary')?.textContent).toBe('技术详情');
    expect(details!.querySelector('pre')?.textContent).toContain('error sending request');
  });

  it('omits the details block when no detail is provided', () => {
    showToast('success', '已同步');
    const toast = toasts()[0]!;
    expect(toast.querySelector('details')).toBeNull();
    // §3.20：复制详情按钮只随 detail 出现。
    expect(toast.querySelector('.lightink-toast-copy')).toBeNull();
  });

  it('offers one-click copy for the technical detail and reports the outcome (§3.20)', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    try {
      showToast('error', '导出失败', 'boom at module x');
      const toast = toasts()[0]!;
      const copy = toast.querySelector<HTMLButtonElement>('.lightink-toast-copy')!;
      expect(copy).not.toBeNull();
      expect(copy.getAttribute('aria-label')).toBe('复制详情');
      expect(copy.textContent).toBe('复制详情');
      copy.click();
      await Promise.resolve();
      await Promise.resolve();
      expect(writeText).toHaveBeenCalledWith('boom at module x');
      expect(copy.dataset.copyState).toBe('done');
      expect(copy.textContent).toBe('已复制');

      writeText.mockRejectedValue(new Error('denied'));
      showToast('error', '再次失败', 'boom at module y');
      const copy2 = toasts()[1]!.querySelector<HTMLButtonElement>('.lightink-toast-copy')!;
      copy2.click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      expect(copy2.dataset.copyState).toBe('failed');
      expect(copy2.textContent).toBe('复制失败');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('toast dismissal', () => {
  it('auto-dismisses errors after 12s and other kinds after 5s (§3.20: 8s→12s)', () => {
    vi.useFakeTimers();
    showToast('error', 'A');
    showToast('info', 'B');
    expect(toasts().length).toBe(2);
    vi.advanceTimersByTime(TOAST_DISMISS_MS);
    // 到期后先进入出场淡出（对称于入场动画），动画结束才算消失。
    expect(
      toasts().map((node) => node.querySelector('.lightink-toast-title')?.textContent),
    ).toEqual(['A', 'B']);
    vi.advanceTimersByTime(TOAST_EXIT_MS);
    expect(
      toasts().map((node) => node.querySelector('.lightink-toast-title')?.textContent),
    ).toEqual(['A']);
    vi.advanceTimersByTime(TOAST_ERROR_DISMISS_MS - TOAST_DISMISS_MS - 1);
    expect(toasts().length).toBe(1); // 'A' 到期后淡出中
    vi.advanceTimersByTime(1 + TOAST_EXIT_MS);
    expect(toasts().length).toBe(0);
  });

  it('fades out on dismissal and removes the node on animationend', () => {
    vi.useFakeTimers();
    showToast('success', 'Done');
    const toast = toasts()[0]!;
    vi.advanceTimersByTime(TOAST_DISMISS_MS);
    expect(toast.classList.contains('lightink-toast-out')).toBe(true);
    expect(toasts().length).toBe(1); // 淡出中仍在文档内
    toast.dispatchEvent(new Event('animationend'));
    expect(toasts().length).toBe(0);
  });

  it('falls back to a timer when animationend never fires (jsdom / disabled animations)', () => {
    vi.useFakeTimers();
    showToast('success', 'Done');
    vi.advanceTimersByTime(TOAST_DISMISS_MS);
    expect(toasts().length).toBe(1);
    vi.advanceTimersByTime(TOAST_EXIT_MS);
    expect(toasts().length).toBe(0);
  });

  it('pauses auto-dismiss while hovered and resumes with the remaining time', () => {
    vi.useFakeTimers();
    showToast('error', 'A');
    const toast = toasts()[0]!;
    vi.advanceTimersByTime(5000);
    toast.dispatchEvent(new Event('pointerenter'));
    vi.advanceTimersByTime(TOAST_ERROR_DISMISS_MS); // 悬停期间不消失
    expect(toasts().length).toBe(1);
    toast.dispatchEvent(new Event('pointerleave'));
    vi.advanceTimersByTime(TOAST_ERROR_DISMISS_MS - 5000 - 1); // 剩余 7000ms 的前 6999ms
    expect(toasts().length).toBe(1);
    vi.advanceTimersByTime(1); // 剩余时间耗尽 → 淡出
    expect(toasts()[0]?.classList.contains('lightink-toast-out')).toBe(true);
    vi.advanceTimersByTime(TOAST_EXIT_MS);
    expect(toasts().length).toBe(0);
  });

  it('pauses auto-dismiss while keyboard focus is inside the toast', () => {
    vi.useFakeTimers();
    showToast('info', 'B');
    const toast = toasts()[0]!;
    toast.dispatchEvent(new Event('focusin'));
    vi.advanceTimersByTime(TOAST_DISMISS_MS * 3);
    expect(toasts().length).toBe(1);
    toast.dispatchEvent(new Event('focusout'));
    vi.advanceTimersByTime(TOAST_DISMISS_MS + TOAST_EXIT_MS);
    expect(toasts().length).toBe(0);
  });

  it('supports manual close and stops the auto-dismiss timer', () => {
    vi.useFakeTimers();
    showToast('warning', 'Careful');
    const toast = toasts()[0]!;
    const close = toast.querySelector<HTMLButtonElement>('.lightink-toast-close')!;
    expect(close.getAttribute('aria-label')).toBe('关闭通知');
    close.click();
    expect(toasts().length).toBe(1); // 关闭同样走淡出
    toast.dispatchEvent(new Event('animationend'));
    expect(toasts().length).toBe(0);
    vi.advanceTimersByTime(TOAST_DISMISS_MS * 2);
    expect(toasts().length).toBe(0);
  });

  it('continues to pause until hover, focus and open details have all ended', () => {
    vi.useFakeTimers();
    showToast('error', 'Could not open', 'Detail', { durationMs: 1000 });
    const toast = toasts()[0]!;
    const details = toast.querySelector('details')!;
    vi.advanceTimersByTime(600);
    toast.dispatchEvent(new Event('pointerenter'));
    toast.dispatchEvent(new Event('focusin'));
    toast.dispatchEvent(new Event('pointerleave'));
    vi.advanceTimersByTime(1500);
    expect(toasts()).toHaveLength(1);
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    toast.dispatchEvent(new Event('focusout'));
    vi.advanceTimersByTime(5000);
    expect(toasts()).toHaveLength(1);
    details.open = false;
    details.dispatchEvent(new Event('toggle'));
    vi.advanceTimersByTime(399);
    expect(toast.classList.contains('lightink-toast-out')).toBe(false);
    vi.advanceTimersByTime(1 + TOAST_EXIT_MS);
    expect(toasts()).toHaveLength(0);
  });

  it('preserves an open disclosure during overflow and restores focus after two Escapes', () => {
    vi.useFakeTimers();
    const origin = document.createElement('button');
    document.body.append(origin);
    origin.focus();
    showToast('info', 'Reading', 'Detail');
    const details = toasts()[0]!.querySelector('details')!;
    details.open = true;
    details.querySelector('summary')!.focus();
    for (const title of ['one', 'two', 'three']) showToast('info', title);
    expect(toasts()).toHaveLength(3);
    expect(details.isConnected).toBe(true);
    const escape = () => document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
    escape();
    expect(details.open).toBe(false);
    escape();
    vi.advanceTimersByTime(TOAST_EXIT_MS);
    expect(details.isConnected).toBe(false);
    expect(document.activeElement).toBe(origin);
  });

  it('keeps at most three stacked toasts by dropping the oldest', () => {
    for (let index = 0; index < TOAST_MAX_VISIBLE + 2; index += 1) {
      showToast('info', `Toast ${index}`);
    }
    const texts = toasts().map((node) => node.textContent ?? '');
    expect(texts.length).toBe(TOAST_MAX_VISIBLE);
    expect(texts[0]).toContain(`Toast ${TOAST_MAX_VISIBLE - 1}`);
    expect(texts[texts.length - 1]).toContain(`Toast ${TOAST_MAX_VISIBLE + 1}`);
  });

  it('drops the oldest entry together with its pending timer', () => {
    vi.useFakeTimers();
    showToast('info', 'Old');
    vi.advanceTimersByTime(TOAST_DISMISS_MS - 1000);
    showToast('info', 'New 1');
    showToast('info', 'New 2');
    showToast('info', 'New 3');
    expect(toasts().length).toBe(3);
    // 「Old」被丢弃后，它的到期计时器不得移除后来可见的条目。
    vi.advanceTimersByTime(1500);
    expect(toasts().length).toBe(3);
    // New 1–3 于 t=9000 同时到期（t=4000 起 5s）：随后 180ms 内为淡出窗口。
    vi.advanceTimersByTime(3500);
    expect(toasts().length).toBe(3); // 淡出中
    vi.advanceTimersByTime(TOAST_EXIT_MS);
    expect(toasts().length).toBe(0);
  });
});

describe('toast action button, dynamic surface theme & layout contract', () => {
  it('renders an optional action button that triggers once and dismisses the toast', () => {
    vi.useFakeTimers();
    const onUndo = vi.fn();
    showToast('info', '已删除标注', undefined, {
      action: { label: '撤销', onClick: onUndo },
    });
    const toast = toasts()[0]!;
    expect(toast.classList.contains('has-action')).toBe(true);
    const btn = toast.querySelector<HTMLButtonElement>('.lightink-toast-action');
    expect(btn).not.toBeNull();
    expect(btn!.textContent).toBe('撤销');

    btn!.click();
    btn!.click();
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(btn!.disabled).toBe(true);
    expect(toast.classList.contains('lightink-toast-out')).toBe(true);

    toast.dispatchEvent(new Event('animationend'));
    expect(toasts().length).toBe(0);
  });

  it('omits the action button when action is omitted or has a blank label', () => {
    showToast('info', 'Plain toast');
    showToast('info', 'Blank action', undefined, { action: { label: '   ', onClick: vi.fn() } });
    for (const toast of toasts()) {
      expect(toast.querySelector('.lightink-toast-action')).toBeNull();
      expect(toast.classList.contains('has-action')).toBe(false);
    }
  });

  it('refreshes the toast region surface theme dynamically across shelf, reader, and editor', () => {
    const app = document.createElement('div');
    app.id = 'app';
    const shelf = document.createElement('section');
    shelf.className = 'lightink-library';
    shelf.dataset.libraryTheme = 'ink';
    shelf.style.setProperty('--lightink-bg-elevated', '#1d2127');
    shelf.style.setProperty('--lightink-accent', '#7ba3c9');
    const reader = document.createElement('section');
    reader.className = 'lightink-reader';
    reader.dataset.readerTheme = 'sepia';
    reader.style.setProperty('--lightink-bg-elevated', '#f7f1e3');
    reader.style.setProperty('--lightink-accent', '#8b5e3c');
    reader.style.setProperty('--lightink-success', '#2f7a4f');
    reader.hidden = true;
    app.append(shelf, reader);
    document.body.appendChild(app);

    showToast('info', 'Shelf toast');
    const node = region()!;
    expect(node.dataset.libraryTheme).toBe('ink');
    expect(node.dataset.readerTheme).toBeUndefined();
    expect(node.style.getPropertyValue('--lightink-bg-elevated')).toBe('#1d2127');

    // Switch to reader surface.
    shelf.hidden = true;
    reader.hidden = false;
    showToast('success', 'Reader toast');
    expect(node.dataset.libraryTheme).toBeUndefined();
    expect(node.dataset.readerTheme).toBe('sepia');
    expect(node.style.getPropertyValue('--lightink-bg-elevated')).toBe('#f7f1e3');
    expect(node.style.getPropertyValue('--lightink-success')).toBe('#2f7a4f');

    // Switch to editor workspace (no library/reader host) -> stale surface tokens cleared.
    reader.hidden = true;
    app.classList.add('is-workspace-editor');
    showToast('info', 'Editor toast');
    expect(node.dataset.libraryTheme).toBeUndefined();
    expect(node.dataset.readerTheme).toBeUndefined();
    expect(node.style.getPropertyValue('--lightink-bg-elevated')).toBe('');
    expect(node.style.getPropertyValue('--lightink-success')).toBe('');
  });

  it('clears bottom bars, restores 44px mobile close target, and removes duplicate theme.css rules', () => {
    const toastCss = readFileSync(resolve(process.cwd(), 'src/ui/toast.css'), 'utf-8');
    const themeCss = readFileSync(resolve(process.cwd(), 'src/ui/theme.css'), 'utf-8');

    // Default bottom clears 26px status bar; reader clears ~40-50px reader bottom bar.
    expect(toastCss).toMatch(/\.lightink-toast-region\s*\{[^}]*bottom:\s*max\(40px/);
    expect(toastCss).toMatch(
      /body:has\(#app\.is-workspace-reader\)\s*\.lightink-toast-region[\s\S]*?bottom:\s*max\(64px/,
    );
    // Mobile 44px close target appears after desktop 26px close rule (not clobbered).
    const desktopCloseIdx = toastCss.indexOf('min-height: 26px;');
    const mobileBlockIdx = toastCss.indexOf('@media (max-width: 760px)');
    const mobileCloseIdx = toastCss.indexOf('min-height: 44px;', mobileBlockIdx);
    expect(desktopCloseIdx).toBeGreaterThan(-1);
    expect(mobileBlockIdx).toBeGreaterThan(desktopCloseIdx);
    expect(mobileCloseIdx).toBeGreaterThan(mobileBlockIdx);
    expect(toastCss.slice(mobileBlockIdx)).toMatch(
      /\.lightink-toast-close\s*\{[^}]*min-width:\s*44px[^}]*min-height:\s*44px/,
    );
    expect(toastCss).toMatch(/\.lightink-toast-action\s*\{/);
    // Duplicate toast override block removed from theme.css.
    expect(themeCss).not.toMatch(/\.lightink-toast\s*\{/);
    expect(themeCss).not.toMatch(/\.lightink-toast-region\s*\{/);
    // Solid elevated background and compact shared detail/copy footer row.
    expect(toastCss).toMatch(/\.lightink-toast\s*\{[^}]*background-color:\s*var\(--lightink-bg-elevated/);
    expect(toastCss).toMatch(/\.lightink-toast-icon\s*\{/);
  });

  it('renders a decorative semantic status icon for each toast kind', () => {
    for (const kind of ['info', 'success', 'warning', 'error'] as const) {
      document.body.replaceChildren();
      showToast(kind, `Message ${kind}`);
      const toast = toasts()[0]!;
      const icon = toast.querySelector('.lightink-toast-icon');
      expect(icon).not.toBeNull();
      expect(icon!.getAttribute('aria-hidden')).toBe('true');
      expect(icon!.querySelector('svg')).not.toBeNull();
    }
  });
});
