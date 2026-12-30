import { containTabKey } from '../ui/modal-focus.js';
import type { OutlineView, OutlineVisibility } from './outline-view.js';

/** Keep the user's desktop layout separate from the temporary narrow-window drawer. */
export interface OutlinePanel {
  toggle(cycle?: boolean): void;
  close(restoreFocus?: boolean): boolean;
  sync(): void;
  destroy(): void;
}

export function bindOutlinePanel(
  view: OutlineView,
  sidebar: HTMLElement,
  trigger: HTMLButtonElement,
): OutlinePanel {
  const doc = sidebar.ownerDocument;
  const narrow = doc.defaultView!.matchMedia('(max-width: 780px)');
  // The assistant can share the workspace without changing the outer window.
  const workspace = sidebar.parentElement;
  const usesDrawer = (): boolean => {
    const width = workspace?.clientWidth ?? 0;
    return narrow.matches || (width > 0 && width <= 780);
  };
  const panel = view.root;
  const resizeHandle = panel.querySelector<HTMLElement>('.lightink-outline-resize');
  let beforeDrawer: OutlineVisibility | null = null;

  function sync(): void {
    if (beforeDrawer !== null && view.visibility !== 'expanded') {
      close();
      return;
    }
    const open = beforeDrawer !== null;
    const compact = usesDrawer();
    sidebar.classList.toggle('is-outline-drawer', compact);
    sidebar.classList.toggle('is-drawer-open', open);
    if (resizeHandle) resizeHandle.inert = compact;
    trigger.setAttribute('aria-expanded', String(compact ? open : view.visibility === 'expanded'));
    if (open) {
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-label', trigger.getAttribute('aria-label') ?? '');
    } else {
      panel.removeAttribute('role');
      panel.removeAttribute('aria-label');
    }
  }

  function close(restoreFocus = false): boolean {
    if (beforeDrawer === null) return false;
    const previous = beforeDrawer;
    beforeDrawer = null;
    doc.removeEventListener('pointerdown', outside, true);
    doc.removeEventListener('focusin', outside, true);
    panel.removeEventListener('keydown', keydown);
    if (view.visibility === 'expanded') view.setVisibility(previous);
    sync();
    if (restoreFocus) trigger.focus({ preventScroll: true });
    return true;
  }

  function outside(event: Event): void {
    const target = event.target as Node | null;
    if (panel.contains(target) || trigger.contains(target)) return;
    if (event.type === 'pointerdown' && target === sidebar) event.preventDefault();
    close(target === sidebar);
  }

  function keydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      event.preventDefault();
      close(true);
    } else if (event.key === 'Tab') {
      containTabKey(event, panel);
    }
  }

  function toggle(cycle = false): void {
    if (!usesDrawer()) {
      if (cycle) view.toggleCollapse();
      else view.setVisibility(view.visibility === 'expanded' ? 'hidden' : 'expanded');
      sync();
      return;
    }
    if (close(true)) return;
    beforeDrawer = view.visibility;
    view.setVisibility('expanded');
    sync();
    view.refreshNow();
    panel.querySelector<HTMLInputElement>('.lightink-outline-search')?.focus({ preventScroll: true });
    doc.addEventListener('pointerdown', outside, true);
    doc.addEventListener('focusin', outside, true);
    panel.addEventListener('keydown', keydown);
  }

  function resized(): void {
    const inside = panel.contains(doc.activeElement);
    close();
    sync();
    if (inside && (usesDrawer() || view.visibility !== 'expanded')) trigger.focus({ preventScroll: true });
  }

  const observer = workspace && typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver(() => {
        if (sidebar.classList.contains('is-outline-drawer') !== usesDrawer()) resized();
      })
    : null;
  if (workspace) observer?.observe(workspace);
  narrow.addEventListener('change', resized);
  sync();
  return {
    sync,
    close,
    toggle,
    destroy() {
      observer?.disconnect();
      narrow.removeEventListener('change', resized);
      close();
    },
  };
}
