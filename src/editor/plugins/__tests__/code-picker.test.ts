// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createLanguagePicker } from '../code-highlight.js';

afterEach(() => document.body.replaceChildren());

function openPicker() {
  const onChange = vi.fn();
  const picker = createLanguagePicker({
    current: 'typescript', languages: ['python', 'typescript', 'xml'], onChange,
  });
  document.body.append(picker.element);
  const trigger = picker.element.querySelector('button')!;
  trigger.click();
  const filter = document.querySelector<HTMLInputElement>('[role="combobox"]')!;
  const key = (value: string, isComposing = false) =>
    filter.dispatchEvent(new KeyboardEvent('keydown', {
      key: value, bubbles: true, cancelable: true, isComposing,
    }));
  const active = () => document.getElementById(filter.getAttribute('aria-activedescendant') ?? '');
  return { picker, trigger, filter, key, active, onChange };
}

describe('language picker', () => {
  it('opens on the fence language, keeps rows stable while navigating and restores focus', () => {
    const { picker, trigger, filter, key, active, onChange } = openPicker();
    expect(document.activeElement).toBe(filter);
    const original = active();
    expect(original?.dataset.value).toBe('typescript');
    expect(original?.getAttribute('aria-selected')).toBe('true');
    key('ArrowUp');
    expect(active()?.dataset.value).toBe('python');
    expect(original?.isConnected).toBe(true);
    expect(picker.getValue()).toBe('typescript');
    key('Enter', true);
    expect(onChange).not.toHaveBeenCalled();
    key('Enter');
    expect(onChange).toHaveBeenCalledWith('python');
    expect(filter.isConnected).toBe(false);
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    picker.destroy();
  });

  it('leaves an empty search unselected and dismisses without changing the fence', () => {
    const { picker, trigger, filter, key, active, onChange } = openPicker();
    filter.value = 'nonexistent';
    filter.dispatchEvent(new Event('input'));
    expect(active()).toBeNull();
    key('Enter');
    key('Escape', true);
    expect(document.activeElement).toBe(filter);
    key('Escape');
    expect(document.activeElement).toBe(trigger);
    expect(onChange).not.toHaveBeenCalled();
    trigger.click();
    expect(filter.value).toBe('');
    expect(active()?.dataset.value).toBe('typescript');
    picker.destroy();
    expect(filter.isConnected).toBe(false);
  });
});
