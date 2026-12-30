import type { EditorView } from '@milkdown/prose/view';
import { bindToolbarNavigation } from '../../ui/toolbar-navigation.js';

/** The active surface can be a small companion note next to the reader. */
export function writingBounds(view: EditorView): DOMRect {
  const pane = view.dom.closest('.lightink-companion-editor-scroll, #lightink-editor-area');
  return pane?.getBoundingClientRect() ?? new DOMRect(0, 0, window.innerWidth, window.innerHeight);
}

/** Pointer use keeps the ProseMirror selection. Alt+F10 moves keyboard focus
 * into the contextual toolbar and Escape returns to the same selection. */
export function mountFloatingToolbar(
  view: EditorView,
  toolbar: HTMLElement,
  onClick: (event: Event) => void,
  sync: (view: EditorView, toolbar: HTMLElement) => void,
): () => void {
  const doc = view.dom.ownerDocument;
  const controller = new AbortController();
  const { signal } = controller;
  let frame = 0;
  const refresh = (): void => {
    if (frame || (toolbar.style.display === 'none' && !view.hasFocus())) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      sync(view, toolbar);
    });
  };
  const blur = (event: FocusEvent): void => {
    const next = event.relatedTarget as Node | null;
    if (!toolbar.contains(next) && !view.dom.contains(next)) toolbar.style.display = 'none';
  };
  toolbar.setAttribute('aria-keyshortcuts', 'Alt+F10');
  for (const button of toolbar.querySelectorAll('button')) button.tabIndex = -1;
  bindToolbarNavigation(toolbar);
  toolbar.addEventListener('mousedown', (event) => {
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true, signal });
  toolbar.addEventListener('click', onClick, { signal });
  toolbar.addEventListener('focusout', blur, { signal });
  toolbar.addEventListener('keydown', (event) => {
    if (event.isComposing || (event.key !== 'Escape' && event.key !== 'Tab')) return;
    event.preventDefault();
    event.stopPropagation();
    view.focus();
  }, { signal });
  view.dom.addEventListener('keydown', (event) => {
    if (!event.altKey || event.key !== 'F10' || event.isComposing || !toolbar.getClientRects().length) return;
    const button = toolbar.querySelector<HTMLButtonElement>('button:enabled:not([hidden])');
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    button.focus({ preventScroll: true });
  }, { capture: true, signal });
  view.dom.addEventListener('blur', blur, { capture: true, signal });
  view.dom.addEventListener('focus', refresh, { capture: true, signal });
  window.addEventListener('scroll', refresh, { capture: true, passive: true, signal });
  window.addEventListener('resize', refresh, { signal });
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(refresh) : null;
  observer?.observe(view.dom);
  doc.body.appendChild(toolbar);
  sync(view, toolbar);
  return () => {
    controller.abort();
    observer?.disconnect();
    if (frame) cancelAnimationFrame(frame);
    toolbar.remove();
  };
}
