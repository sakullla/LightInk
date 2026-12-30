import type { IconName } from './icons.js';

export const menuIcons: Readonly<Record<string, IconName>> = {
  'overflow-file': 'document', 'overflow-edit': 'edit', 'overflow-insert': 'plus',
  'overflow-annotation': 'bookmark', 'overflow-view': 'sidebar', 'overflow-help': 'info',
  'file-new': 'plus', 'file-open': 'folder', 'file-library': 'library',
  'file-recents': 'clock', 'file-save': 'save', 'file-save-as': 'edit',
  'file-join-sync-space': 'cloud', 'file-sync-settings': 'rotate', 'file-autosave': 'clock',
  'file-versions': 'clock', 'file-export-html': 'code', 'file-export-pdf': 'download', 'file-quit': 'exit',
  'edit-undo': 'undo', 'edit-redo': 'redo', 'edit-cut': 'cut', 'edit-copy': 'copy',
  'edit-paste': 'clipboard', 'edit-select-all': 'select', 'edit-find': 'search', 'edit-replace': 'replace',
  'insert-heading': 'heading', 'insert-list': 'list', 'insert-task-list': 'checkSquare',
  'insert-table': 'table', 'insert-code': 'code', 'insert-formula': 'formula',
  'insert-flowchart': 'flowchart', 'insert-image': 'image', 'insert-link': 'link',
  'ann-bookmark': 'bookmark', 'ann-note': 'edit', 'ann-sidebar': 'sidebar',
  'view-command-palette': 'command', 'view-workspace-editor': 'edit', 'view-workspace-reader': 'library',
  'view-outline': 'sidebar', 'view-source-mode': 'code', 'view-fullscreen': 'select',
  'view-focus-writing': 'focus', 'view-font-layout': 'settings', 'view-paper-card': 'document',
  'view-word-count': 'list', 'view-theme-toggle': 'moon', 'view-pin-chrome': 'menu',
  'view-select-custom-theme': 'folder', 'view-reload-custom-theme': 'rotate', 'view-reset-custom-theme': 'undo',
  'help-onboarding': 'sparkles', 'help-guide': 'book', 'help-cheatsheet': 'command', 'help-about': 'info',
};

const EDGE = 8;

/** Constrain the menu itself. The window and the document keep their scroll position. */
export function fitMenuPanel(panel: HTMLElement, viewport: Window): void {
  panel.style.left = '';
  const rect = panel.getBoundingClientRect();
  const x = Math.max(EDGE, Math.min(rect.left, viewport.innerWidth - EDGE - rect.width));
  panel.style.left = `${x - rect.left}px`;
  panel.style.maxHeight = `${Math.max(0, viewport.innerHeight - rect.top - EDGE)}px`;
}

export function menuFlyoutSide(
  panel: Pick<DOMRect, 'left' | 'right'>,
  viewportWidth: number,
): 'left' | 'right' | 'inline' {
  const minWidth = 236;
  if (viewportWidth - panel.right - EDGE >= minWidth) return 'right';
  if (panel.left - EDGE >= minWidth) return 'left';
  return 'inline';
}

export function fitMenuFlyout(
  flyout: HTMLElement,
  parent: HTMLElement,
  trigger: HTMLElement,
  viewport: Window,
  side: 'left' | 'right',
): void {
  const panel = parent.getBoundingClientRect();
  const available = side === 'right' ? viewport.innerWidth - panel.right : panel.left;
  flyout.style.maxWidth = `${Math.max(0, available - EDGE)}px`;
  flyout.style.left = '0px';
  flyout.style.top = '0px';
  // Collapsible toolbars can have a transform, so fixed coordinates do not
  // necessarily start at the viewport origin.
  const rect = flyout.getBoundingClientRect();
  const x = side === 'right' ? panel.right - 2 : panel.left - rect.width + 2;
  const y = Math.min(trigger.getBoundingClientRect().top - 6, viewport.innerHeight - rect.height - EDGE);
  flyout.style.left = `${x - rect.left}px`;
  flyout.style.top = `${Math.max(EDGE, y) - rect.top}px`;
}
