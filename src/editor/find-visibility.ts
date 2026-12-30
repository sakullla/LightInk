/** Both writing surfaces scroll in the editor pane. Leave the active hit below
 * the actual panel, including its second row, even in a short split window. */
export function revealFindMatch(
  scroller: HTMLElement,
  match: Pick<DOMRect, 'top' | 'bottom'>,
): void {
  const viewport = scroller.getBoundingClientRect();
  const panel = scroller.ownerDocument.querySelector('.lightink-find-panel.is-open');
  const inset = Math.max(0, (panel?.getBoundingClientRect().bottom ?? 0) - viewport.top);
  const free = viewport.height - inset - (match.bottom - match.top);
  const gap = Math.max(0, Math.min(52, free / 4));
  const top = viewport.top + inset + gap;
  const bottom = viewport.bottom - gap;
  if (match.top < top || free < 0) {
    scroller.scrollTop += match.top - top;
  } else if (match.bottom > bottom) {
    scroller.scrollTop += match.bottom - bottom;
  }
}

const SOURCE_MATCH = 'lightink-source-match';

/** The Markdown syntax layer shares UTF-16 offsets with the textarea, but a
 * single result can span several syntax tokens. Never focus the textarea
 * just to show the selection. Doing so redirects the rest of the query. */
export function sourceMatchRange(code: Element, start: number, end: number): Range | null {
  if (start < 0 || end <= start) return null;
  const doc = code.ownerDocument;
  const walker = doc.createTreeWalker(code, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  let offset = 0;
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const next = offset + (node.nodeValue?.length ?? 0);
    if (start >= offset && start < next) range.setStart(node, start - offset);
    if (end <= next) {
      range.setEnd(node, end - offset);
      return range;
    }
    offset = next;
  }
  return null;
}

export function clearSourceMatch(): void {
  if (typeof CSS !== 'undefined') CSS.highlights?.delete(SOURCE_MATCH);
}

export function showSourceMatch(
  ta: HTMLTextAreaElement,
  match: { readonly start: number; readonly end: number } | undefined,
  reveal: boolean,
): void {
  clearSourceMatch();
  if (!match) return;
  if (reveal) ta.setSelectionRange(match.start, match.end);
  const code = ta.parentElement?.querySelector('.lightink-source-highlight code');
  if (!code) return;
  // Outline navigation requests an insertion point at the heading marker.
  const caret = match.start === match.end;
  const range = sourceMatchRange(code, match.start, caret ? match.start + 1 : match.end);
  if (!range) return;
  if (!caret && typeof Highlight !== 'undefined' && typeof CSS !== 'undefined') {
    CSS.highlights?.set(SOURCE_MATCH, new Highlight(range));
  }
  const scroller = ta.closest<HTMLElement>('#lightink-editor-area');
  if (reveal && scroller && typeof range.getBoundingClientRect === 'function') {
    revealFindMatch(scroller, range.getBoundingClientRect());
  }
}
