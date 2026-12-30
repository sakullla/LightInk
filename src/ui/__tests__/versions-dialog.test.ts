// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { showVersionsModal, type VersionActions } from '../versions.js';

function open(overrides: Partial<VersionActions>): void {
  showVersionsModal(document, {
    list: async () => [{ id: 'a', created_at_ms: 2 }, { id: 'b', created_at_ms: 1 }],
    read: async (id) => id,
    getCurrentContent: () => 'edited text',
    restore: async () => undefined,
    saveCurrent: async () => undefined,
    ...overrides,
  });
}

const restoreButton = (): HTMLButtonElement => document.querySelector('.lightink-modal-btn--primary')!;
const preview = (): HTMLElement => document.querySelector('.lightink-versions-preview')!;
const press = (key: string): void => {
  document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
};
const flush = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 0));
};

afterEach(() => {
  document.querySelector<HTMLButtonElement>('.lightink-modal-dismiss')?.click();
  document.body.replaceChildren();
});

describe('version history dialog', () => {
  it('ignores a slow preview after rapid keyboard selection and waits for a successful preview', async () => {
    let finish!: (text: string) => void;
    const delayed = new Promise<string>((resolve) => { finish = resolve; });
    open({ read: async (id) => id === 'a' ? delayed : 'second version' });
    await flush();
    expect(restoreButton().disabled).toBe(true);
    press('End');
    await flush();
    expect(document.activeElement?.getAttribute('aria-selected')).toBe('true');
    expect(restoreButton().disabled).toBe(false);
    finish('stale result');
    await flush();
    expect(preview().textContent).toBe('second version');
  });

  it('offers a retry on failure and never restores unreadable or identical text', async () => {
    const read = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue('edited text');
    open({ read });
    await flush();
    expect(restoreButton().disabled).toBe(true);
    preview().querySelector('button')!.click();
    await flush();
    expect(read).toHaveBeenCalledTimes(2);
    expect(preview().textContent).toBe('edited text');
    expect(restoreButton().disabled).toBe(true);
  });

  it('requires explicit confirmation, returns focus on Escape and keeps a failed restore open', async () => {
    const restore = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue(undefined);
    open({ restore });
    await flush();
    restoreButton().click();
    expect(restore).not.toHaveBeenCalled();
    press('Escape');
    expect(document.activeElement).toBe(restoreButton());
    restoreButton().click();
    restoreButton().click();
    await flush();
    expect(restore).toHaveBeenCalledWith('a');
    expect(document.querySelector('.lightink-versions-feedback.is-error')).not.toBeNull();
    restoreButton().click();
    restoreButton().click();
    await flush();
    expect(document.querySelector('.lightink-versions-dialog')).toBeNull();
  });

  it('keeps the full content while folding long unchanged sections of a diff', async () => {
    const head = Array.from({ length: 60 }, (_, index) => `hello ${index}`).join('\n');
    open({ read: async () => head + '\nrestored', getCurrentContent: () => head + '\nremoved' });
    await flush();
    document.querySelectorAll<HTMLButtonElement>('.lightink-versions-mode-btn')[1]!.click();
    expect(preview().querySelector('summary')?.textContent).toContain('57');
    expect(preview().querySelector('details div')?.textContent).toContain('hello 56');
    expect(preview().querySelector(':scope > .lightink-diff-line--same')?.textContent).toContain('hello 57');
    expect(preview().querySelector('.lightink-diff-line--del')?.textContent).toBe('− removed');
    expect(preview().querySelector('.lightink-diff-line--add')?.textContent).toBe('+ restored');
    document.querySelectorAll<HTMLButtonElement>('.lightink-versions-mode-btn')[0]!.click();
    expect(preview().textContent).toBe(head + '\nrestored');
  });
});
