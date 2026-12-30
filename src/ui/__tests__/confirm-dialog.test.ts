// @vitest-environment jsdom

/**
 * confirm-dialog 测试：纯逻辑（默认/取消按钮解析）+ 工厂形态断言
 * （挂载态 DOM 行为与 menus.ts 等同一测试惯例）。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { translate } from '../../i18n/messages.js';
import { showArchivePasswordDialog } from '../archive-password-dialog.js';
import { beginOpenProgress, OPEN_PROGRESS_APPEAR_MS } from '../open-progress.js';
import {
  SURFACE_THEME_VARS,
  adoptDialogSurfaceTheme,
  clearDialogSurfaceTheme,
  inferDialogThemeHost,
  resolveCancelId,
  resolveDefaultId,
  showAlertDialog,
  showConfirmDialog,
  type ConfirmDialogSpec,
} from '../confirm-dialog.js';
import { labelModal, mountModalFocus } from '../modal-focus.js';

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

const SPEC: ConfirmDialogSpec = {
  title: '关闭标签',
  message: '「未命名-1」有未保存的更改。',
  buttons: [
    { id: 'save', label: '保存', kind: 'primary' },
    { id: 'discard', label: '不保存', kind: 'danger' },
    { id: 'cancel', label: '取消', kind: 'plain' },
  ],
  cancelId: 'cancel',
};

describe('resolveDefaultId（Enter / 默认聚焦）', () => {
  it('取第一个 primary 按钮', () => {
    expect(resolveDefaultId(SPEC)).toBe('save');
  });

  it('无 primary 取首个非危险按钮', () => {
    expect(
      resolveDefaultId({
        buttons: [
          { id: 'a', label: 'A', kind: 'plain' },
          { id: 'b', label: 'B', kind: 'danger' },
        ],
      }),
    ).toBe('a');
  });

  it('never defaults to deletion, even if it is the only available action', () => {
    const remove = { id: 'remove', label: '删除', kind: 'danger' } as const;
    expect(resolveDefaultId({ buttons: [remove, SPEC.buttons[2]!] })).toBe('cancel');
    expect(resolveDefaultId({ buttons: [remove] })).toBeNull();
  });

  it('无按钮返回 null', () => {
    expect(resolveDefaultId({ buttons: [] })).toBeNull();
  });
});

describe('resolveCancelId（Esc / 遮罩）', () => {
  it('显式 cancelId 优先', () => {
    expect(resolveCancelId(SPEC)).toBe('cancel');
  });

  it('缺省取最后一个按钮', () => {
    expect(
      resolveCancelId({
        title: 't',
        message: 'm',
        buttons: [
          { id: 'restore', label: '恢复', kind: 'primary' },
          { id: 'skip', label: '不恢复', kind: 'plain' },
        ],
      }),
    ).toBe('skip');
  });

  it('无按钮返回 null', () => {
    expect(resolveCancelId({ title: 't', message: 'm', buttons: [] })).toBeNull();
  });
});

describe('showConfirmDialog 工厂形态', () => {
  it('focuses cancel on removal and ignores repeated, composing or unrelated Enter presses', async () => {
    const result = showConfirmDialog(document, { ...SPEC, buttons: SPEC.buttons.slice(1) });
    const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]')!;
    expect(document.activeElement?.textContent).toBe('取消');
    const enter = { key: 'Enter', bubbles: true, cancelable: true };
    document.dispatchEvent(new KeyboardEvent('keydown', enter));
    dialog.dispatchEvent(new KeyboardEvent('keydown', { ...enter, repeat: true }));
    dialog.dispatchEvent(new KeyboardEvent('keydown', { ...enter, isComposing: true }));
    expect(dialog.isConnected).toBe(true);
    dialog.querySelector<HTMLButtonElement>('.lightink-modal-btn--danger')!.click();
    await expect(result).resolves.toBe('discard');
  });

  it('导出为函数', () => {
    expect(typeof showConfirmDialog).toBe('function');
  });
});

describe('dialog surface theme', () => {
  it('prefers a visible library host over a hidden one', () => {
    const hidden = document.createElement('section');
    hidden.className = 'lightink-library';
    hidden.dataset.libraryTheme = 'gallery';
    hidden.hidden = true;
    expect(inferDialogThemeHost(document)).toBeNull();
    const visible = document.createElement('section');
    visible.className = 'lightink-library';
    document.body.append(hidden, visible);
    expect(inferDialogThemeHost(document)).toBe(visible);
    hidden.remove();
    visible.remove();
  });

  it('ignores leftover toast regions and editor workspace when inferring dialog theme host', () => {
    const toastRegion = document.createElement('div');
    toastRegion.className = 'lightink-toast-region';
    toastRegion.dataset.libraryTheme = 'gallery';
    document.body.appendChild(toastRegion);
    expect(inferDialogThemeHost(document)).toBeNull();
    toastRegion.remove();
  });

  it('copies shelf tokens onto the alert overlay instead of editor paper', async () => {
    const host = document.createElement('section');
    host.className = 'lightink-library';
    host.dataset.libraryTheme = 'gallery';
    host.style.setProperty('--lightink-bg-elevated', '#f7f9fb');
    host.style.setProperty('--lightink-accent', '#3d6f8f');
    document.body.appendChild(host);
    const pending = showAlertDialog(document, {
      title: 'LightInk',
      message: 'Could not reach this source.',
      okLabel: 'OK',
    });
    const overlay = document.querySelector<HTMLElement>('.lightink-modal-overlay');
    expect(overlay?.dataset.libraryTheme).toBe('gallery');
    expect(overlay?.style.getPropertyValue('--lightink-bg-elevated')).toBe('#f7f9fb');
    expect(overlay?.style.getPropertyValue('--lightink-accent')).toBe('#3d6f8f');
    overlay?.querySelector<HTMLButtonElement>('.lightink-modal-btn--primary')?.click();
    await pending;
    host.remove();
  });

  it('adopts an explicit theme host', () => {
    const host = document.createElement('div');
    host.dataset.libraryTheme = 'ink';
    host.style.setProperty('--lightink-accent', '#7ba3c9');
    const overlay = document.createElement('div');
    adoptDialogSurfaceTheme(overlay, host);
    expect(overlay.dataset.libraryTheme).toBe('ink');
    expect(overlay.style.getPropertyValue('--lightink-accent')).toBe('#7ba3c9');
  });

  it('bridges extended semantic, contrast, border, and shadow surface tokens and clears stale state', () => {
    const required = [
      '--lightink-bg-sunken',
      '--lightink-fg-strong',
      '--lightink-accent-contrast',
      '--lightink-border-strong',
      '--lightink-shadow-strong',
      '--lightink-shadow-pop',
      '--lightink-success',
      '--lightink-warning',
      '--lightink-info',
    ] as const;
    for (const token of required) {
      expect(SURFACE_THEME_VARS).toContain(token);
    }

    const readerHost = document.createElement('section');
    readerHost.className = 'lightink-reader';
    readerHost.dataset.readerTheme = 'dark';
    readerHost.style.setProperty('--lightink-bg-sunken', '#101215');
    readerHost.style.setProperty('--lightink-fg-strong', '#f7f8fa');
    readerHost.style.setProperty('--lightink-accent-contrast', '#0f141a');
    readerHost.style.setProperty('--lightink-border-strong', '#3b4252');
    readerHost.style.setProperty('--lightink-shadow-strong', '0 12px 32px rgba(0, 0, 0, 0.45)');
    readerHost.style.setProperty('--lightink-shadow-pop', '0 8px 24px rgba(0, 0, 0, 0.35)');
    readerHost.style.setProperty('--lightink-success', '#4ade80');
    readerHost.style.setProperty('--lightink-warning', '#fbbf24');
    readerHost.style.setProperty('--lightink-info', '#60a5fa');
    document.body.appendChild(readerHost);

    const overlay = document.createElement('div');
    overlay.dataset.libraryTheme = 'gallery';
    adoptDialogSurfaceTheme(overlay, readerHost);
    expect(overlay.dataset.libraryTheme).toBeUndefined();
    expect(overlay.dataset.readerTheme).toBe('dark');
    expect(overlay.style.getPropertyValue('--lightink-bg-sunken')).toBe('#101215');
    expect(overlay.style.getPropertyValue('--lightink-fg-strong')).toBe('#f7f8fa');
    expect(overlay.style.getPropertyValue('--lightink-accent-contrast')).toBe('#0f141a');
    expect(overlay.style.getPropertyValue('--lightink-border-strong')).toBe('#3b4252');
    expect(overlay.style.getPropertyValue('--lightink-shadow-strong')).toBe(
      '0 12px 32px rgba(0, 0, 0, 0.45)',
    );
    expect(overlay.style.getPropertyValue('--lightink-shadow-pop')).toBe(
      '0 8px 24px rgba(0, 0, 0, 0.35)',
    );
    expect(overlay.style.getPropertyValue('--lightink-success')).toBe('#4ade80');
    expect(overlay.style.getPropertyValue('--lightink-warning')).toBe('#fbbf24');
    expect(overlay.style.getPropertyValue('--lightink-info')).toBe('#60a5fa');

    clearDialogSurfaceTheme(overlay);
    expect(overlay.dataset.readerTheme).toBeUndefined();
    expect(overlay.style.getPropertyValue('--lightink-accent-contrast')).toBe('');
    expect(overlay.style.getPropertyValue('--lightink-info')).toBe('');
    readerHost.remove();
  });

  it('uses editor theme when #app.is-workspace-editor is active despite hidden reader tab hosts', async () => {
    const app = document.createElement('div');
    app.id = 'app';
    app.classList.add('is-workspace-editor');

    const hiddenAttrTab = document.createElement('div');
    hiddenAttrTab.className = 'lightink-tab-host';
    hiddenAttrTab.hidden = true;
    const readerA = document.createElement('section');
    readerA.className = 'lightink-reader';
    readerA.dataset.readerTheme = 'sepia';
    readerA.style.setProperty('--lightink-bg-elevated', '#f7f1e3');
    hiddenAttrTab.appendChild(readerA);

    const displayNoneTab = document.createElement('div');
    displayNoneTab.className = 'lightink-tab-host';
    displayNoneTab.style.display = 'none';
    const readerB = document.createElement('section');
    readerB.className = 'lightink-reader';
    readerB.dataset.readerTheme = 'sepia';
    readerB.style.setProperty('--lightink-bg-elevated', '#f7f1e3');
    displayNoneTab.appendChild(readerB);

    app.append(hiddenAttrTab, displayNoneTab);
    document.body.appendChild(app);

    expect(inferDialogThemeHost(document)).toBeNull();

    const pending = showAlertDialog(document, {
      title: 'Editor',
      message: 'Editor surface alert',
      okLabel: 'OK',
    });
    const overlay = document.querySelector<HTMLElement>('.lightink-modal-overlay');
    expect(overlay?.dataset.readerTheme).toBeUndefined();
    expect(overlay?.dataset.libraryTheme).toBeUndefined();
    expect(overlay?.style.getPropertyValue('--lightink-bg-elevated')).toBe('');
    overlay?.querySelector<HTMLButtonElement>('.lightink-modal-btn--primary')?.click();
    await pending;
  });

  it('adopts the visible active reader tab host over hidden background reader tabs', async () => {
    const app = document.createElement('div');
    app.id = 'app';
    app.classList.add('is-workspace-reader');

    const hiddenSepiaTab = document.createElement('div');
    hiddenSepiaTab.className = 'lightink-tab-host';
    hiddenSepiaTab.hidden = true;
    const sepiaReader = document.createElement('section');
    sepiaReader.className = 'lightink-reader';
    sepiaReader.dataset.readerTheme = 'sepia';
    sepiaReader.style.setProperty('--lightink-bg-elevated', '#f7f1e3');
    hiddenSepiaTab.appendChild(sepiaReader);

    const displayNoneSepiaTab = document.createElement('div');
    displayNoneSepiaTab.className = 'lightink-tab-host';
    displayNoneSepiaTab.style.display = 'none';
    const displayNoneReader = document.createElement('section');
    displayNoneReader.className = 'lightink-reader';
    displayNoneReader.dataset.readerTheme = 'sepia';
    displayNoneReader.style.setProperty('--lightink-bg-elevated', '#f7f1e3');
    displayNoneSepiaTab.appendChild(displayNoneReader);

    const visibleNightTab = document.createElement('div');
    visibleNightTab.className = 'lightink-tab-host';
    const nightReader = document.createElement('section');
    nightReader.className = 'lightink-reader';
    nightReader.dataset.readerTheme = 'night';
    nightReader.style.setProperty('--lightink-bg-elevated', '#161b22');
    visibleNightTab.appendChild(nightReader);

    app.append(hiddenSepiaTab, displayNoneSepiaTab, visibleNightTab);
    document.body.appendChild(app);

    expect(inferDialogThemeHost(document)).toBe(nightReader);

    const pending = showAlertDialog(document, {
      title: 'Reader',
      message: 'Active reader tab alert',
      okLabel: 'OK',
    });
    const overlay = document.querySelector<HTMLElement>('.lightink-modal-overlay');
    expect(overlay?.dataset.readerTheme).toBe('night');
    expect(overlay?.style.getPropertyValue('--lightink-bg-elevated')).toBe('#161b22');
    overlay?.querySelector<HTMLButtonElement>('.lightink-modal-btn--primary')?.click();
    await pending;
  });

  it('still adopts the visible library theme when on the shelf surface with hidden reader tabs', async () => {
    const app = document.createElement('div');
    app.id = 'app';
    app.classList.add('is-workspace-shelf');

    const hiddenReaderTab = document.createElement('div');
    hiddenReaderTab.className = 'lightink-tab-host';
    hiddenReaderTab.style.display = 'none';
    const reader = document.createElement('section');
    reader.className = 'lightink-reader';
    reader.dataset.readerTheme = 'sepia';
    hiddenReaderTab.appendChild(reader);

    const shelf = document.createElement('section');
    shelf.className = 'lightink-library';
    shelf.dataset.libraryTheme = 'ink';
    shelf.style.setProperty('--lightink-bg-elevated', '#1d2127');

    app.append(hiddenReaderTab, shelf);
    document.body.appendChild(app);

    expect(inferDialogThemeHost(document)).toBe(shelf);

    const pending = showAlertDialog(document, {
      title: 'Shelf',
      message: 'Shelf surface alert',
      okLabel: 'OK',
    });
    const overlay = document.querySelector<HTMLElement>('.lightink-modal-overlay');
    expect(overlay?.dataset.libraryTheme).toBe('ink');
    expect(overlay?.dataset.readerTheme).toBeUndefined();
    expect(overlay?.style.getPropertyValue('--lightink-bg-elevated')).toBe('#1d2127');
    overlay?.querySelector<HTMLButtonElement>('.lightink-modal-btn--primary')?.click();
    await pending;
  });
});

describe('modal focus management', () => {
  it('traps focus, restores the background, and returns focus on Escape', () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();

    const overlay = document.createElement('div');
    const dialog = document.createElement('div');
    const title = document.createElement('h2');
    const first = document.createElement('button');
    const last = document.createElement('button');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.append(title, first, last);
    overlay.appendChild(dialog);
    labelModal(dialog, title);

    let release = (): void => undefined;
    const onEscape = vi.fn(() => release());
    release = mountModalFocus(document, overlay, dialog, { initialFocus: first, onEscape });

    expect(opener.inert).toBe(true);
    expect(document.activeElement).toBe(first);
    expect(dialog.getAttribute('aria-labelledby')).toBe(title.id);

    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
    expect(document.activeElement).toBe(last);
    last.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(first);

    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(opener.inert).not.toBe(true);
    expect(document.activeElement).toBe(opener);
    expect(overlay.isConnected).toBe(false);
  });
});

/** Node 实验性 localStorage 在未设 --localstorage-file 时是 undefined，jsdom 盖不掉。 */
function ensureTestStorage(): Storage {
  const current = globalThis.localStorage;
  if (typeof current === 'object' && current !== null) {
    return current;
  }
  const store = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: storage,
  });
  return storage;
}

describe('archive password dialog', () => {
  it('submits from the visible Open button, including a retry after an empty attempt', async () => {
    const result = showArchivePasswordDialog(document, {
      displayName: 'secret.cbz',
      retry: false,
      t: (key, vars) => translate('zh-CN', key, vars),
    });
    const input = document.querySelector<HTMLInputElement>('#lightink-archive-password')!;
    const submit = document.querySelector<HTMLButtonElement>('button[type=submit]')!;
    expect(submit.form).toBe(input.form);
    submit.click();
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    input.value = '  key  ';
    input.dispatchEvent(new Event('input'));
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    submit.click();
    await expect(result).resolves.toBe('  key  ');
  });

  it('returns the password without writing browser storage', async () => {
    const storage = ensureTestStorage();
    storage.clear();
    const result = showArchivePasswordDialog(document, {
      displayName: 'secret.cb7',
      retry: false,
      t: (key, vars) => translate('zh-CN', key, vars),
    });
    const input = document.querySelector<HTMLInputElement>('#lightink-archive-password')!;
    input.value = 'session-only';
    document.querySelector<HTMLFormElement>('form')!.requestSubmit();

    await expect(result).resolves.toBe('session-only');
    expect(storage).toHaveLength(0);
    expect(document.querySelector('.lightink-modal-overlay')).toBeNull();
  });

  it('shows retry copy and cancels with Escape', async () => {
    const result = showArchivePasswordDialog(document, {
      displayName: 'secret.cbr',
      retry: true,
      t: (key, vars) => translate('en', key, vars),
    });
    expect(document.querySelector('.lightink-modal-message')?.textContent).toContain('incorrect');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await expect(result).resolves.toBeNull();
  });
});

describe('beginOpenProgress', () => {
  it('does not mount the overlay until the appear delay elapses', () => {
    vi.useFakeTimers();
    const first = beginOpenProgress({ title: '星空职业者', label: '正在下载…' });
    expect(document.querySelector('.lightink-open-progress')).toBeNull();

    vi.advanceTimersByTime(OPEN_PROGRESS_APPEAR_MS - 1);
    expect(document.querySelector('.lightink-open-progress')).toBeNull();

    vi.advanceTimersByTime(1);
    const overlay = document.querySelector<HTMLElement>('.lightink-open-progress');
    expect(overlay).not.toBeNull();
    expect(overlay?.dataset.progressDeterminate).toBe('false');
    expect(overlay?.textContent).toContain('星空职业者');
    expect(overlay?.textContent).toContain('正在下载…');
    expect(overlay?.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBeNull();

    const nested = beginOpenProgress({ label: '正在打开…' });
    expect(document.querySelectorAll('.lightink-open-progress').length).toBe(1);
    expect(overlay?.textContent).toContain('正在打开…');

    first.close();
    expect(document.querySelector('.lightink-open-progress')).not.toBeNull();
    nested.close();
    expect(document.querySelector('.lightink-open-progress')).toBeNull();
  });

  it('never shows the overlay when the open finishes before the delay', () => {
    vi.useFakeTimers();
    const handle = beginOpenProgress({ title: '星空职业者', label: '正在打开…' });
    handle.close();
    vi.advanceTimersByTime(OPEN_PROGRESS_APPEAR_MS);
    expect(document.querySelector('.lightink-open-progress')).toBeNull();
  });

  it('paints a determinate ratio and cancels from the action', () => {
    const onCancel = vi.fn();
    const handle = beginOpenProgress({
      title: 'Pride and Prejudice',
      label: 'Downloading…',
      cancelLabel: 'Cancel',
      onCancel,
      appearAfterMs: 0,
    });
    handle.update({ ratio: 0.42 });
    const overlay = document.querySelector<HTMLElement>('.lightink-open-progress')!;
    expect(overlay.dataset.progressDeterminate).toBe('true');
    expect(overlay.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('42');
    expect(overlay.textContent).toContain('42%');

    overlay.querySelector<HTMLButtonElement>('.lightink-open-progress-cancel')!.click();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.lightink-open-progress')).toBeNull();
    handle.close();
  });

  it('keeps the first cancel handler when a nested open starts', () => {
    const parentCancel = vi.fn();
    const childCancel = vi.fn();
    const parent = beginOpenProgress({
      title: '星空职业者',
      label: '正在打开…',
      cancelLabel: '取消',
      onCancel: parentCancel,
      appearAfterMs: 0,
    });
    const child = beginOpenProgress({
      label: '正在解析…',
      onCancel: childCancel,
    });

    document.querySelector<HTMLButtonElement>('.lightink-open-progress-cancel')!.click();
    expect(parentCancel).toHaveBeenCalledTimes(1);
    expect(childCancel).toHaveBeenCalledTimes(1);
    parent.close();
    child.close();
  });
});
