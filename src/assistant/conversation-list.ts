import type { MessageKey } from '../i18n/messages.js';
import { createIcon } from '../ui/icons.js';
import { isImeComposing } from '../ui/shortcuts.js';
import {
  formatAssistantConversationTime,
  type AssistantConversation,
} from './assistant-history.js';

interface ConversationListDeps {
  t(key: MessageKey): string;
  title(conversation: AssistantConversation): string;
  open(id: string): void;
  remove(id: string): void;
  start(): void;
}

/** Keep filtering and deletion local to history, independent of incoming chat messages. */
export function createConversationList(doc: Document, deps: ConversationListDeps) {
  const { t } = deps;
  const pane = doc.createElement('div');
  pane.className = 'lightink-reader-assistant-history';
  pane.hidden = true;

  const field = doc.createElement('label');
  field.className = 'lightink-reader-assistant-history-search';
  const search = doc.createElement('input');
  search.type = 'search';
  search.autocomplete = 'off';
  search.placeholder = t('reader.assistant.historySearch');
  search.setAttribute('aria-label', search.placeholder);
  field.append(createIcon(doc, 'search'), search);

  const list = doc.createElement('ul');
  list.className = 'lightink-reader-assistant-history-list';
  const empty = doc.createElement('p');
  empty.className = 'lightink-reader-assistant-history-empty';
  empty.setAttribute('role', 'status');

  const start = doc.createElement('button');
  start.type = 'button';
  start.className = 'lightink-reader-assistant-history-new';
  start.dataset.assistantHistoryNew = 'true';
  start.append(createIcon(doc, 'plus'), t('reader.assistant.historyNew'));
  start.addEventListener('click', () => deps.start());
  pane.append(field, list, empty, start);

  let entries: readonly AssistantConversation[] = [];
  let active: string | null = null;
  let deleting: string | null = null;

  const action = (name: string, label: string): HTMLButtonElement => {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'lightink-reader-assistant-history-' + name;
    button.setAttribute('aria-label', label);
    button.title = label;
    return button;
  };

  function focusRow(id: string, button = 'open'): void {
    const row = Array.from(list.children).find((li) => (li as HTMLElement).dataset.assistantHistoryId === id);
    const control = row?.querySelector<HTMLButtonElement>('.lightink-reader-assistant-history-' + button);
    (control ?? search).focus({ preventScroll: true });
    control?.scrollIntoView?.({ block: 'nearest' });
  }

  function cancelDelete(): void {
    if (!deleting) return;
    const id = deleting;
    deleting = null;
    render();
    focusRow(id, 'delete');
  }

  function render(): void {
    const query = search.value.trim().toLocaleLowerCase();
    const matches = query === '' ? entries : entries.filter((entry) =>
      deps.title(entry).toLocaleLowerCase().includes(query) ||
      entry.messages.some((message) => message.content.toLocaleLowerCase().includes(query)),
    );
    empty.hidden = matches.length > 0;
    empty.textContent = t(query ? 'reader.assistant.historyNoResults' : 'reader.assistant.historyEmpty');
    field.hidden = entries.length === 0 && query === '';
    start.hidden = matches.length > 0;
    list.hidden = matches.length === 0;
    list.replaceChildren();
    for (const entry of matches) {
      const { id, updatedAt } = entry;
      const title = deps.title(entry);
      const item = doc.createElement('li');
      item.className = 'lightink-reader-assistant-history-item';
      item.dataset.assistantHistoryId = id;
      item.classList.toggle('is-active', id === active);
      const name = doc.createElement('span');
      name.className = 'lightink-reader-assistant-history-title';
      name.textContent = title;
      if (deleting === id) {
        item.classList.add('is-deleting');
        const prompt = doc.createElement('strong');
        prompt.textContent = t('reader.assistant.historyDeletePrompt');
        const cancel = action('cancel', t('dialog.cancel'));
        cancel.textContent = t('dialog.cancel');
        cancel.addEventListener('click', cancelDelete);
        const confirm = action('confirm', t('dialog.delete'));
        confirm.textContent = t('dialog.delete');
        confirm.addEventListener('click', () => {
          const index = matches.indexOf(entry);
          const next = matches[index + 1] ?? matches[index - 1];
          deleting = null;
          deps.remove(id);
          if (next) focusRow(next.id);
          else (field.hidden ? start : search).focus();
        });
        item.append(name, prompt, cancel, confirm);
      } else {
        const open = action('open', title);
        if (id === active) open.setAttribute('aria-current', 'true');
        const meta = doc.createElement('time');
        meta.className = 'lightink-reader-assistant-history-time';
        meta.dateTime = new Date(updatedAt).toISOString();
        meta.textContent = formatAssistantConversationTime(updatedAt, Date.now(), doc.documentElement.lang || 'zh-CN');
        open.append(createIcon(doc, 'chat'), name, meta);
        open.addEventListener('click', () => deps.open(id));
        const remove = action('delete', t('reader.assistant.historyDelete') + ' · ' + title);
        remove.dataset.assistantHistoryDelete = id;
        remove.append(createIcon(doc, 'trash'));
        remove.addEventListener('click', () => {
          deleting = id;
          render();
          focusRow(id, 'cancel');
        });
        item.append(open, remove);
      }
      list.append(item);
    }
  }

  search.addEventListener('input', () => {
    deleting = null;
    render();
    list.scrollTop = 0;
  });
  pane.addEventListener('keydown', (event) => {
    if (isImeComposing(event) || event.ctrlKey || event.metaKey || event.altKey || deleting) return;
    const buttons = Array.from(list.querySelectorAll<HTMLButtonElement>('.lightink-reader-assistant-history-open'));
    if (!buttons.length) return;
    const index = buttons.findIndex((button) => button === doc.activeElement);
    if (index === -1 && doc.activeElement !== search) return;
    let next: number;
    switch (event.key) {
      case 'ArrowDown': next = (index + 1) % buttons.length; break;
      case 'ArrowUp': next = (index <= 0 ? buttons.length : index) - 1; break;
      case 'Home': if (index === -1) return; next = 0; break;
      case 'End': if (index === -1) return; next = buttons.length - 1; break;
      case 'Enter':
        if (doc.activeElement !== search) return;
        event.preventDefault();
        buttons[0]?.click();
        return;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    buttons[next]?.focus();
  });

  return {
    element: pane,
    update(conversations: readonly AssistantConversation[], activeId: string | null): void {
      entries = conversations;
      active = activeId;
      render();
    },
    focus(): void {
      (field.hidden ? start : search).focus({ preventScroll: true });
    },
    reset(): void {
      deleting = null;
      search.value = '';
      list.scrollTop = 0;
    },
    dismissStep(): boolean {
      if (deleting) cancelDelete();
      else if (search.value !== '') {
        search.value = '';
        render();
        search.focus();
      } else return false;
      return true;
    },
  };
}
