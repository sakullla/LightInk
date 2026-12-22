import { pagedFrameStep, pagedScrollLeftForClientX, snapPagedScroller } from '../../ui/reading-layout.js';
import { readerPagedScroller } from '../flow-renderer.js';
import type { ReadingProgress } from '../reading-progress.js';
import type { ReaderViewContext } from './reader-context.js';

/** Text offset is transient: search and highlighter marks can split text nodes. */
export interface ReaderPosition {
  progress: ReadingProgress;
  offset?: number;
}

function visibleOffset(ctx: ReaderViewContext, chapter: number): number | undefined {
  const frame = ctx.dom.chapterFrame(chapter);
  const doc = frame?.contentDocument;
  if (!frame || !doc?.body || frame.clientWidth <= 1) return;
  const paged = ctx.flowIsPaginated();
  const viewport = paged ? readerPagedScroller(doc).getBoundingClientRect() : ctx.root.getBoundingClientRect();
  const top = paged ? viewport.top : Math.max(0, -frame.getBoundingClientRect().top + 64);
  const left = paged ? viewport.left : 0;
  const right = paged ? viewport.right : frame.clientWidth;
  const bottom = paged ? viewport.bottom : top + window.innerHeight;
  const range = doc.createRange();
  if (typeof range.getClientRects !== 'function') return;
  const nodes = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  let offset = 0;
  for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
    const text = node.nodeValue ?? '';
    if (text.trim()) {
      range.selectNodeContents(node);
      const visible = (r: DOMRect): boolean => r.bottom > top && r.top < bottom &&
        r.right > left && r.left < right && r.width > 0;
      if (Array.from(range.getClientRects()).some(visible)) {
        // First visible glyph, including paragraphs that span multiple pages.
        let start = 0;
        let end = text.length;
        while (end - start > 1) {
          const mid = (start + end) >>> 1;
          range.setEnd(node, mid);
          if (Array.from(range.getClientRects()).some(visible)) end = mid;
          else start = mid;
        }
        return offset + start;
      }
    }
    offset += text.length;
  }
  return;
}

export function capturePosition(ctx: ReaderViewContext): ReaderPosition | null {
  const progress = ctx.sessionProgress.snapshot();
  if (!progress) return null;
  return { progress, offset: progress.kind === 'flow' ? visibleOffset(ctx, progress.index) : undefined };
}

/** Re-anchor after the existing approximate (ratio-based) restoration has settled. */
export function alignText(ctx: ReaderViewContext, position: ReaderPosition | null): void {
  if (!position || position.offset === undefined || ctx.destroyed) return;
  if (ctx.sessionProgress.hasPendingRestore()) {
    ctx.sessionProgress.onPendingApplied(() => alignText(ctx, position));
    return;
  }
  const frame = ctx.dom.chapterFrame(position.progress.index);
  const doc = frame?.contentDocument;
  if (!frame || !doc?.body) return;
  const nodes = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  let remaining = position.offset;
  for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
    const size = node.nodeValue?.length ?? 0;
    if (remaining >= size) {
      remaining -= size;
      continue;
    }
    const range = doc.createRange();
    range.setStart(node, remaining);
    range.setEnd(node, remaining + 1);
    const box = range.getBoundingClientRect();
    if (box.width <= 0) return;
    if (ctx.flowIsPaginated()) {
      const scroller = readerPagedScroller(doc);
      const step = pagedFrameStep(scroller);
      if (step <= 1) return;
      scroller.scrollLeft = pagedScrollLeftForClientX(
        box.left, scroller.getBoundingClientRect().left, scroller.scrollLeft, step,
      );
      snapPagedScroller(scroller, step);
    } else {
      const scroller = ctx.dom.flowScrollContainer();
      scroller.scrollTop += frame.getBoundingClientRect().top + box.top - 64;
    }
    ctx.flow.syncFlowState();
    ctx.sessionProgress.rememberSnapshot();
    return;
  }
}
