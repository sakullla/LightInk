import type { MessageKey } from '../i18n/messages.js';
import { adoptDialogSurfaceTheme, inferDialogThemeHost } from './confirm-dialog.js';
import { labelModal, mountModalFocus } from './modal-focus.js';

export interface ArchivePasswordDialogSpec {
  readonly displayName: string;
  readonly retry: boolean;
  readonly t: (key: MessageKey, vars?: Readonly<Record<string, string>>) => string;
}

/** Request an archive password without writing it to persistent browser state. */
export function showArchivePasswordDialog(
  doc: Document,
  spec: ArchivePasswordDialogSpec,
): Promise<string | null> {
  return new Promise<string | null>((resolve) => {
    let settled = false;
    let releaseModal = (): void => overlay.remove();
    const settle = (value: string | null): void => {
      if (settled) return;
      settled = true;
      releaseModal();
      resolve(value);
    };

    const overlay = doc.createElement('div');
    overlay.className = 'lightink-modal-overlay';
    const host = inferDialogThemeHost(doc);
    if (host) adoptDialogSurfaceTheme(overlay, host);

    const dialog = doc.createElement('div');
    dialog.className = 'lightink-modal-dialog lightink-link-dialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');

    const head = doc.createElement('div');
    head.className = 'lightink-modal-head';
    const title = doc.createElement('div');
    title.className = 'lightink-modal-title';
    title.textContent = spec.t('reader.archivePassword.title');
    const dismiss = doc.createElement('button');
    dismiss.type = 'button';
    dismiss.className = 'lightink-modal-dismiss';
    dismiss.setAttribute('aria-label', spec.t('dialog.cancel'));
    dismiss.title = spec.t('dialog.cancel');
    dismiss.textContent = '×';
    dismiss.addEventListener('click', () => settle(null));
    head.append(title, dismiss);

    const message = doc.createElement('div');
    message.className = 'lightink-modal-message';
    message.textContent = spec.t(
      spec.retry
        ? 'reader.archivePassword.incorrect'
        : 'reader.archivePassword.message',
      { name: spec.displayName },
    );
    labelModal(dialog, title, message);

    const form = doc.createElement('form');
    form.id = 'lightink-archive-password-form';
    form.className = 'lightink-link-dialog-form';
    const label = doc.createElement('label');
    label.className = 'lightink-link-dialog-label';
    label.htmlFor = 'lightink-archive-password';
    label.textContent = spec.t('reader.archivePassword.label');
    const input = doc.createElement('input');
    input.id = 'lightink-archive-password';
    input.className = 'lightink-link-dialog-input';
    input.type = 'password';
    input.autocomplete = 'off';
    input.enterKeyHint = 'done';
    input.setAttribute('aria-required', 'true');
    if (spec.retry) {
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', message.id);
    }
    input.addEventListener('input', () => input.removeAttribute('aria-invalid'));
    input.spellcheck = false;
    label.appendChild(input);
    form.appendChild(label);

    const actions = doc.createElement('div');
    actions.className = 'lightink-modal-actions';
    const cancel = doc.createElement('button');
    cancel.type = 'button';
    cancel.className = 'lightink-modal-btn lightink-modal-btn--plain';
    cancel.textContent = spec.t('dialog.cancel');
    cancel.addEventListener('click', () => settle(null));
    const confirm = doc.createElement('button');
    confirm.type = 'submit';
    confirm.setAttribute('form', form.id);
    confirm.className = 'lightink-modal-btn lightink-modal-btn--primary';
    confirm.textContent = spec.t('dialog.open');
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (input.value === '') {
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        return;
      }
      settle(input.value);
    });
    actions.append(cancel, confirm);
    dialog.append(head, message, form, actions);
    overlay.appendChild(dialog);
    overlay.addEventListener('pointerdown', (event) => {
      if (event.target === overlay) settle(null);
    });

    releaseModal = mountModalFocus(doc, overlay, dialog, {
      initialFocus: input,
      onEscape: () => settle(null),
    });
  });
}
