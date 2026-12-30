import { createIcon } from '../../ui/icons.js';
import type { ReaderViewContext } from './reader-context.js';
import { alignText, capturePosition, type ReaderPosition } from './reader-position.js';

interface Destination {
  chapter?: number;
  page?: number;
  fragment?: string;
}

interface BookAnchor {
  frame: HTMLIFrameElement;
  element: HTMLElement;
}

export function setupReaderHistory(ctx: ReaderViewContext) {
  const back: ReaderPosition[] = [];
  const forward: ReaderPosition[] = [];
  let generation = 0;
  let searchGroup: number | null = null;
  let pendingSearch: ReaderPosition | null = null;
  let controls: HTMLElement | null = null;
  const zh = (): boolean => ctx.t('annotation.highlight') === '高亮';
  const location = ({ progress }: ReaderPosition): string => {
    if (progress.kind === 'page') return zh() ? `第 ${progress.index} 页` : `Page ${progress.index}`;
    return progress.title || ctx.t('reader.chapter', { n: String(progress.index + 1) });
  };

  const render = (): void => {
    const footer = ctx.cbzHandle
      ? ctx.pageHost.querySelector('.lightink-reader-comic-bottombar')
      : ctx.readerChrome?.footer;
    if (!footer) return;
    const focus = controls?.contains(document.activeElement);
    const direction = (document.activeElement as HTMLElement | null)?.dataset?.history;
    controls?.remove();
    controls = document.createElement('div');
    controls.className = 'lightink-reader-history';
    const append = (key: 'back' | 'forward', stack: ReaderPosition[], label: string): void => {
      const item = stack[stack.length - 1];
      if (!item) return;
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.history = key;
      button.title = `${label} · ${location(item)}`;
      button.setAttribute('aria-label', button.title);
      const text = document.createElement('span');
      text.textContent = button.title;
      button.append(createIcon(document, 'arrowLeft'), text);
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        travel(stack, key === 'back' ? forward : back);
      });
      controls?.append(button);
    };
    append('back', back, zh() ? '回到原处' : 'Go back');
    append('forward', forward, zh() ? '前进' : 'Forward');
    footer.prepend(controls);
    if (focus) {
      (controls.querySelector<HTMLButtonElement>(`[data-history="${direction}"]`)
        ?? controls.querySelector('button'))?.focus({ preventScroll: true });
    }
  };

  const notifyFailure = (): void => ctx.deps.notify?.(
    zh() ? '无法打开目标位置，已保留原阅读位置。' : 'Could not open this location. Your place was kept.',
  );

  const cancel = (): void => {
    generation += 1;
    ctx.sessionSearch.cancelReveal();
    pendingSearch = null;
  };

  /** Resolve lazy content before changing the active chapter or either stack. */
  const ready = (target: Destination, run: () => void): void => {
    cancel();
    const token = generation;
    const { page, chapter } = target;
    if (page !== undefined) {
      const total = ctx.pdfHandle?.controller.totalPages ?? ctx.cbzHandle?.totalPages ?? 0;
      if (!Number.isInteger(page) || page < 1 || page > total) return notifyFailure();
    } else if (chapter !== undefined) {
      const source = ctx.exportChapters[chapter];
      if (!Number.isInteger(chapter) || chapter < 0 || chapter >= ctx.flowChapterCount) return notifyFailure();
      if (source?.load && !source.html) {
        void source.load().then(() => {
          if (!ctx.destroyed && token === generation) run();
        }, () => {
          if (!ctx.destroyed && token === generation) notifyFailure();
        });
        return;
      }
    }
    run();
  };

  const remember = (from: ReaderPosition | null, search: number | null = null): void => {
    if (!from || (search !== null && searchGroup === search)) return;
    const to = ctx.sessionProgress.snapshot();
    const old = from.progress;
    if (!to || (to.index === old.index && to.kind === old.kind && to.ratio === old.ratio)) return;
    back.push(from);
    forward.length = 0;
    searchGroup = search;
    render();
  };

  const restore = (position: ReaderPosition): void => {
    ctx.sessionProgress.stage(position.progress);
    ctx.sessionProgress.applyPendingWithRetry();
    if (position.progress.kind === 'flow') {
      ctx.flow.syncFlowState();
      alignText(ctx, position);
    } else {
      ctx.paged.syncPageState();
    }
    ctx.sessionProgress.schedulePersist();
  };

  const travel = (from: ReaderPosition[], to: ReaderPosition[]): void => {
    const target = from[from.length - 1];
    if (!target) return;
    const { kind, index } = target.progress;
    ready(kind === 'page' ? { page: index } : { chapter: index }, () => {
      const current = capturePosition(ctx);
      if (!current) return;
      restore(target);
      from.pop();
      to.push(current);
      searchGroup = null;
      render();
    });
  };

  return {
    cancel,
    reportFallback(kind: 'flow' | 'page', index: number): void {
      // A hidden reader has no measurable pages while a new draft is mounting.
      if (!ctx.sessionAnnotation.tabActive() || ctx.root.closest('[hidden]')) return;
      const at = kind === 'flow'
        ? ctx.t('reader.chapter', { n: String(index + 1) })
        : (zh() ? `第 ${index} 页` : `page ${index}`);
      (ctx.deps.notifyPosition ?? ctx.deps.notify)?.(zh()
        ? `原阅读位置不可用，已打开${at}。`
        : `Previous location unavailable. Opened ${at}.`);
    },
    whenReady(chapter: number, action: (frame: HTMLIFrameElement, doc: Document) => void): void {
      const frame = ctx.dom.chapterFrame(chapter);
      if (!frame) return;
      const token = generation;
      const apply = (): void => {
        const current = !ctx.destroyed && generation === token;
        // about:blank can fire before the renderer binds the chapter srcdoc.
        if (current && frame.dataset.frameReady !== 'true') return;
        frame.removeEventListener('load', apply);
        if (current && frame.contentDocument) action(frame, frame.contentDocument);
      };
      if (frame.dataset.frameReady === 'true') apply();
      else frame.addEventListener('load', apply);
    },
    reset(): void {
      cancel();
      back.length = forward.length = 0;
      searchGroup = null;
      controls?.remove();
      controls = null;
    },
    jump(target: Destination, apply: (anchor?: BookAnchor) => void): void {
      ready(target, () => {
        const { chapter, page, fragment } = target;
        const commit = (anchor?: BookAnchor): void => {
          const from = capturePosition(ctx);
          if (page !== undefined || chapter !== undefined) ctx.sessionProgress.discardPending();
          apply(anchor);
          if (chapter !== undefined) ctx.flow.syncFlowState();
          remember(from);
        };
        if (chapter === undefined || !fragment) return commit();
        // Resolving a link must not reset the current chapter or branch history.
        ctx.flowRenderer.ensureChapter(chapter);
        ctx.history.whenReady(chapter, (frame, doc) => {
          const element = doc.getElementById(fragment);
          if (!element) return notifyFailure();
          commit({ frame, element });
        });
      });
    },
    startSearch(): void {
      generation += 1;
      pendingSearch ??= capturePosition(ctx);
      ctx.sessionProgress.discardPending();
    },
    finishSearch(success: boolean): void {
      const origin = pendingSearch;
      pendingSearch = null;
      if (!origin || ctx.destroyed) return;
      if (!success) {
        restore(origin);
        return;
      }
      if (origin.progress.kind === 'flow') ctx.flow.syncFlowState();
      remember(origin, ctx.sessionSearch.generation());
    },
  };
}

export type ReaderHistory = ReturnType<typeof setupReaderHistory>;
