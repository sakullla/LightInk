import { adoptDialogSurfaceTheme, inferDialogThemeHost } from '../ui/confirm-dialog.js';
import { labelModal, mountModalFocus } from '../ui/modal-focus.js';
import { writeClipboardText } from '../ui/clipboard.js';
import {
  buildExcerptMarkdown,
  exportAnnotationsMarkdown,
  type AnnotationExportDeps,
  type AnnotationExportTranslator,
} from './annotation-export.js';
import type { Annotation } from './annotations.js';

export interface OutputScope {
  readonly all: readonly Annotation[];
  readonly matches: readonly Annotation[];
  readonly filtered: boolean;
}

export interface AnnotationOutputRequest {
  readonly title: string;
  /** R10：可移植书籍 ID（用于注入 lightink-book:// 回跳深链，绝非本机绝对路径）。 */
  readonly bookId?: string | null;
  /** Default range for hosts that only need the selected annotations. */
  readonly annotations: readonly Annotation[];
  readonly scope: OutputScope;
  readonly current: () => OutputScope | null;
  readonly options: boolean;
  readonly clearFilters: () => void;
}

type Destination = 'file' | 'copy' | 'draft';
interface Choice {
  readonly destination: Destination;
  readonly all: boolean;
}

interface OutputDeps extends Omit<AnnotationExportDeps, 'getAnnotations' | 'getTitle'> {
  readonly createDraft?: (text: string) => Promise<void>;
}

function outputDialog(caption: string) {
  const overlay = document.createElement('div');
  overlay.className = 'lightink-modal-overlay';
  const host = inferDialogThemeHost(document);
  if (host) adoptDialogSurfaceTheme(overlay, host);
  const dialog = document.createElement('div');
  dialog.className = 'lightink-modal-dialog lightink-annotation-output';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  const title = document.createElement('div');
  title.className = 'lightink-modal-title';
  title.textContent = caption;
  overlay.append(dialog);
  return { overlay, dialog, title };
}

function chooseOutput(
  request: AnnotationOutputRequest,
  scope: OutputScope,
  deps: OutputDeps,
  changed: boolean,
): Promise<Choice | null> {
  const { t } = deps;
  return new Promise((resolve) => {
    const { overlay, dialog, title } = outputDialog(t('annotation.export.button'));
    const message = document.createElement('div');
    message.className = 'lightink-modal-message';
    message.textContent = changed ? t('annotation.export.changed') : request.title;
    labelModal(dialog, title, message);
    dialog.append(title, message);
    const range = document.createElement('select');
    range.setAttribute('aria-label', t('annotation.export.scope'));
    const empty = scope.filtered && scope.matches.length === 0;
    if (scope.filtered) {
      const filtered = new Option(t('annotation.export.matches', { n: String(scope.matches.length) }), 'matches');
      filtered.disabled = empty;
      range.add(filtered);
    }
    range.add(new Option(t('annotation.export.all', { n: String(scope.all.length) }), 'all'));
    // Never switch to all automatically when the filtered option is disabled.
    range.selectedIndex = 0;
    dialog.append(range);
    const actions = document.createElement('div');
    actions.className = 'lightink-annotation-destinations';
    let release: () => void;
    const finish = (choice: Choice | null): void => {
      release();
      resolve(choice);
    };
    const button = (text: string, click: () => void): HTMLButtonElement => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'lightink-modal-btn';
      el.textContent = text;
      el.addEventListener('click', click);
      return el;
    };
    if (empty) {
      dialog.append(button(t('annotation.filter.clear'), () => {
        finish(null);
        request.clearFilters();
      }));
    }
    const add = (destination: Destination, text: string): void => {
      const el = button(text, () => finish({ destination, all: range.value === 'all' }));
      if (destination === 'file') el.classList.add('lightink-modal-btn--primary');
      actions.append(el);
    };
    add('file', t('annotation.export.file'));
    add('copy', t('annotation.export.copy'));
    if (deps.createDraft) add('draft', t('annotation.export.draft'));
    const sync = (): void => {
      const count = range.value === 'all' ? scope.all.length : scope.matches.length;
      for (const el of actions.querySelectorAll('button')) el.disabled = count === 0;
    };
    range.addEventListener('change', sync);
    sync();
    const cancel = (): void => finish(null);
    dialog.append(actions, button(t('annotation.noteDialog.cancel'), cancel));
    overlay.addEventListener('pointerdown', (event) => {
      if (event.target === overlay) cancel();
    });
    release = mountModalFocus(document, overlay, dialog, { initialFocus: range, onEscape: cancel });
  });
}

function manualCopy(text: string, t: AnnotationExportTranslator): void {
  const { overlay, dialog, title } = outputDialog(t('annotation.export.manual'));
  labelModal(dialog, title);
  const field = document.createElement('textarea');
  field.readOnly = true;
  field.value = text;
  field.setAttribute('aria-label', t('annotation.export.copy'));
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'lightink-modal-btn';
  close.textContent = t('dialog.close');
  dialog.append(title, field, close);
  const release = mountModalFocus(document, overlay, dialog, { initialFocus: field, onEscape: () => release() });
  close.addEventListener('click', release);
  field.select();
}

/** The panel and store replace immutable annotations on edit. Compare both
 * lists so a changed query or deletion cannot silently broaden the export. */
function sameScope(a: OutputScope, b: OutputScope): boolean {
  const same = (x: readonly Annotation[], y: readonly Annotation[]): boolean =>
    x.length === y.length && x.every((item, i) => item === y[i]);
  return a.filtered === b.filtered && same(a.all, b.all) && same(a.matches, b.matches);
}

export async function outputAnnotations(request: AnnotationOutputRequest, deps: OutputDeps): Promise<void> {
  let scope = request.scope;
  let changed = false;
  while (scope.all.length > 0) {
    const choice = changed || request.options || scope.filtered
      ? await chooseOutput(request, scope, deps, changed)
      : { destination: 'file', all: true } as const;
    if (!choice) return;
    const annotations = choice.all ? scope.all : scope.matches;
    if (!annotations.length) return;
    const current = request.current();
    if (!current) return;
    if (!sameScope(scope, current)) {
      scope = current;
      changed = true;
      continue;
    }
    if (choice.destination === 'file') {
      let stale = false;
      await exportAnnotationsMarkdown({
        ...deps,
        getTitle: () => request.title,
        getAnnotations: () => annotations,
        getBookId: () => request.bookId ?? null,
        showSaveDialog: async (name) => {
          const path = await deps.showSaveDialog(name);
          if (!path) return null;
          const fresh = request.current();
          if (!fresh) return null;
          if (sameScope(scope, fresh)) return path;
          scope = fresh;
          stale = true;
          return null;
        },
      });
      if (!stale) return;
      changed = true;
      continue;
    }
    const text = buildExcerptMarkdown(request.title, annotations, deps.t, request.bookId);
    if (choice.destination === 'copy') {
      if (await writeClipboardText(text)) deps.notify(deps.t('code.copied'));
      else manualCopy(text, deps.t);
    } else {
      await deps.createDraft?.(text);
    }
    return;
  }
  deps.notify(deps.t('annotation.export.empty'));
}
