import { labelModal, mountModalFocus } from '../ui/modal-focus.js';
import { adoptLibraryOverlayTheme, type LibraryThemeStorage } from './library-theme.js';

export type ShelfGroup = 'all' | 'in-progress' | 'finished' | 'unread' | 'text' | 'comic';

export interface ShelfFilter {
  readonly group: ShelfGroup;
  readonly customId: string | null;
  readonly smartId: string | null;
  readonly tagId: string | null;
  readonly query: string;
}

export interface SavedFilter extends ShelfFilter {
  readonly name: string;
}

const STORAGE_KEY = 'lightink.library.savedFilters.v1';
const groups: readonly ShelfGroup[] = ['all', 'in-progress', 'finished', 'unread', 'text', 'comic'];

function isSavedFilter(value: unknown): value is SavedFilter {
  if (value === null || typeof value !== 'object') return false;
  const entry = value as Partial<SavedFilter>;
  return typeof entry.name === 'string' && entry.name.trim() !== '' &&
    typeof entry.query === 'string' && entry.group !== undefined && groups.includes(entry.group) &&
    [entry.customId, entry.smartId, entry.tagId].every((id) =>
      id === null || (typeof id === 'string' && id !== '')) &&
    !(entry.customId && entry.smartId) &&
    Boolean(entry.group !== 'all' || entry.customId || entry.smartId || entry.tagId || entry.query.trim());
}

export function loadSavedFilters(storage?: LibraryThemeStorage | null): SavedFilter[] {
  try {
    const raw = (storage === undefined ? localStorage : storage)?.getItem(STORAGE_KEY);
    if (!raw) return [];
    const records: unknown = JSON.parse(raw);
    return Array.isArray(records) ? records.filter(isSavedFilter) : [];
  } catch {
    return [];
  }
}

export const filterLabels = {
  'zh-CN': {
    section: '常用筛选', save: '保存此筛选', edit: '编辑筛选', name: '筛选名称',
    replace: '使用当前筛选条件更新', remove: '删除筛选', confirm: '确定删除', cancel: '取消',
    submit: '保存', empty: '请输入筛选名称', duplicate: '名称已使用，请换一个名称',
    failed: '本机保存失败，请检查存储权限后重试',
    missing: '分组或标签已失效，请重新筛选后编辑此项，勾选更新条件。',
  },
  en: {
    section: 'Saved filters', save: 'Save this filter', edit: 'Edit filter', name: 'Filter name',
    replace: 'Update with current filters', remove: 'Delete filter', confirm: 'Confirm deletion',
    cancel: 'Cancel', submit: 'Save', empty: 'Enter a filter name', duplicate: 'Name already in use',
    failed: 'Unable to save on this device. Check storage permissions and retry.',
    missing: 'Group or tag unavailable. Choose new filters, then edit this entry to update it.',
  },
};

interface FilterEditorOptions {
  host: HTMLElement;
  storage: LibraryThemeStorage | null | undefined;
  labels: typeof filterLabels.en;
  records: readonly SavedFilter[];
  editing: SavedFilter | null;
  current: ShelfFilter | null;
  describe: (filter: ShelfFilter) => string;
  onChange: (records: SavedFilter[]) => void;
}

/** Show the conditions before persisting. A rename never implicitly changes the query. */
export function editSavedFilter(options: FilterEditorOptions): () => void {
  const { host, labels, records, editing, current, describe, storage } = options;
  const doc = host.ownerDocument;
  const overlay = doc.createElement('div');
  overlay.className = 'lightink-modal-overlay lightink-library-filter-editor';
  adoptLibraryOverlayTheme(overlay, host);
  const dialog = doc.createElement('form');
  dialog.className = 'lightink-modal-dialog';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  const heading = doc.createElement('h2');
  heading.textContent = editing === null ? labels.save : labels.edit;
  const summary = doc.createElement('p');
  summary.textContent = editing ? describe(editing) : current ? describe(current) : '';
  labelModal(dialog, heading, summary);
  const name = doc.createElement('input');
  name.name = 'filterName';
  name.autocomplete = 'off';
  name.setAttribute('aria-label', labels.name);
  name.placeholder = labels.name;
  name.value = editing?.name ?? '';
  const error = doc.createElement('p');
  error.setAttribute('role', 'alert');
  const update = doc.createElement('input');
  update.type = 'checkbox';
  const actions = doc.createElement('div');
  actions.className = 'lightink-library-group-form-actions';
  const cancel = doc.createElement('button');
  cancel.type = 'button';
  cancel.textContent = labels.cancel;
  const submit = doc.createElement('button');
  submit.type = 'submit';
  submit.className = 'lightink-modal-btn--primary';
  submit.textContent = labels.submit;
  dialog.append(heading, summary, name);
  if (editing && current) {
    const updateLabel = doc.createElement('label');
    updateLabel.append(update, labels.replace, ' · ', describe(current));
    dialog.append(updateLabel);
  }
  const commit = (next: SavedFilter[]): void => {
    try {
      const target = storage === undefined ? localStorage : storage;
      if (!target) throw new Error('Storage unavailable');
      target.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      error.textContent = labels.failed;
      return;
    }
    close();
    options.onChange(next);
  };
  if (editing) {
    const remove = doc.createElement('button');
    remove.type = 'button';
    remove.className = 'is-danger';
    remove.textContent = labels.remove;
    let confirming = false;
    remove.addEventListener('click', () => {
      if (!confirming) {
        confirming = true;
        remove.textContent = labels.confirm;
        return;
      }
      commit(records.filter((record) => record !== editing));
    });
    remove.addEventListener('blur', () => {
      confirming = false;
      remove.textContent = labels.remove;
    });
    actions.append(remove);
  }
  actions.append(cancel, submit);
  dialog.append(error, actions);
  overlay.append(dialog);

  let composing = false;
  const protectComposition = (event: KeyboardEvent): void => {
    if ((composing || event.isComposing) && event.key === 'Escape') event.stopImmediatePropagation();
  };
  name.addEventListener('compositionstart', () => { composing = true; });
  name.addEventListener('compositionend', () => { composing = false; });
  doc.addEventListener('keydown', protectComposition, true);
  const close = (): void => {
    doc.removeEventListener('keydown', protectComposition, true);
    release();
  };
  const release = mountModalFocus(doc, overlay, dialog, { initialFocus: name, onEscape: close });
  name.select();
  cancel.addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });
  dialog.addEventListener('submit', (event) => {
    event.preventDefault();
    if (composing) return;
    const value = name.value.trim();
    if (!value || records.some((entry) => entry !== editing &&
      entry.name.toLowerCase() === value.toLowerCase())) {
      error.textContent = value ? labels.duplicate : labels.empty;
      name.focus();
      return;
    }
    const filter = editing && !update.checked ? editing : current;
    if (!filter) return;
    const { group, customId, smartId, tagId, query } = filter;
    const record: SavedFilter = { group, customId, smartId, tagId, query, name: value };
    commit(editing ? records.map((r) => r === editing ? record : r) : [...records, record]);
  });
  return close;
}
