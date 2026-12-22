// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAnnotationPanel } from '../annotation-panel.js';
import { outputAnnotations, type OutputScope } from '../annotation-output.js';
import { buildExcerptMarkdown } from '../annotation-export.js';
import type { Annotation } from '../annotations.js';
import { writeClipboardText } from '../../ui/clipboard.js';
import { parseMarkdownToMdast } from '../../editor/parser.js';

vi.mock('../../ui/clipboard.js', () => ({ writeClipboardText: vi.fn() }));

const t = (key: string, vars?: Readonly<Record<string, string>>): string =>
  key + (vars?.n ?? vars?.page ?? '');

function sample(index: number): Annotation {
  return {
    id: String(index), kind: index < 3 ? 'note' : 'bookmark',
    locator: { format: 'flow', chapter: index, start: 0, end: 0, quote: '', prefix: '', suffix: '' },
    createdAt: index, note: 'note-' + index,
  };
}

function fixture(filtered = true) {
  const all = [1, 2, 3, 4, 5].map(sample);
  const scope = { all, matches: filtered ? all.slice(0, 2) : all, filtered };
  const deps = {
    t,
    showSaveDialog: vi.fn(async (): Promise<string | null> => 'notes.md'),
    writeFile: vi.fn(async (_path: string, _content: string) => {}),
    createDraft: vi.fn(async (_content: string) => {}),
    notify: vi.fn(),
    reportError: vi.fn(),
  };
  const request = {
    title: 'Book',
    annotations: scope.matches,
    scope,
    current: vi.fn((): OutputScope | null => scope),
    clearFilters: vi.fn(),
    options: false,
  };
  return { deps, request };
}

const buttons = (): HTMLButtonElement[] =>
  [...document.querySelectorAll<HTMLButtonElement>('.lightink-annotation-destinations button')];
const range = (): HTMLSelectElement => document.querySelector('.lightink-annotation-output select')!;

afterEach(() => {
  vi.clearAllMocks();
  document.body.replaceChildren();
});

describe('annotation output', () => {
  it('groups TXT bookmarks and notes by their stored chapter without inventing a legacy location', () => {
    const txt = (n: number, chapter?: number): Annotation => ({
      ...sample(n),
      locator: { format: 'text', chapter, start: n, end: n, quote: '', prefix: '', suffix: '' },
    });
    const text = buildExcerptMarkdown('Book', [txt(4, 1), txt(1, 0), txt(3, 0), txt(2, 1)], t);
    const chapters = text.split(/^## reader\.chapter/m);
    expect(chapters).toHaveLength(3);
    for (const index of [1, 2]) {
      expect(chapters[index].startsWith(String(index))).toBe(true);
      expect(chapters[index]).toContain('annotation.kind.bookmark');
      expect(chapters[index]).toContain('annotation.note');
    }
    expect(buildExcerptMarkdown('Book', [txt(3)], t)).not.toContain('reader.chapter');
  });

  it('shares the live filtered list, excludes tombstones and never exports document hits', async () => {
    const items = [...[1, 2, 3, 4, 5].map(sample), { ...sample(0), deletedAt: 12 }];
    const ranges: OutputScope[] = [];
    const panel = createAnnotationPanel({
      t, onJump: vi.fn(),
      onExport: (select) => { ranges.push(select(items)); },
      search: { onJump: vi.fn(), onNext: vi.fn(), onPrev: vi.fn(), onClear: vi.fn(), onQuery: vi.fn() },
    });
    panel.render(items);
    const trigger = panel.element.querySelector<HTMLButtonElement>('.lightink-reader-sidebar-export')!;
    panel.setKindFilter('note');
    trigger.click();
    trigger.click();
    expect(ranges).toHaveLength(1);
    expect(ranges[0].matches).toHaveLength(2);
    expect(ranges[0].all).toHaveLength(5);
    await Promise.resolve();
    panel.setKindFilter('document');
    trigger.click();
    expect(ranges[1].matches).toEqual([]);
    panel.destroy();
  });

  it.each([false, true])('writes only the chosen range, explicit all = %s', async (all) => {
    const { request, deps } = fixture();
    const pending = outputAnnotations(request, deps);
    expect(range().value).toBe('matches');
    if (all) range().value = 'all';
    buttons()[0].click();
    await pending;
    const text = deps.writeFile.mock.calls[0][1];
    expect(text.match(/note-\d/g)).toHaveLength(all ? 5 : 2);
    expect(text.includes('note-5')).toBe(all);
  });

  it('never falls back to all when there are no matches', async () => {
    const { request, deps } = fixture();
    request.scope.matches = [];
    const pending = outputAnnotations(request, deps);
    expect(range().value).toBe('matches');
    expect(buttons().every((button) => button.disabled)).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await pending;
    expect(deps.showSaveDialog).not.toHaveBeenCalled();
  });

  it('requires renewed confirmation if data changes during native save', async () => {
    const { request, deps } = fixture(false);
    const items = request.scope.all.slice(1);
    deps.showSaveDialog.mockImplementationOnce(async () => {
      request.current.mockReturnValue({ all: items, matches: items, filtered: false });
      return 'stale.md';
    });
    const pending = outputAnnotations(request, deps);
    await vi.waitFor(() => expect(range().textContent).toContain('4'));
    expect(deps.writeFile).not.toHaveBeenCalled();
    buttons()[0].click();
    await pending;
    expect(deps.writeFile).toHaveBeenCalledExactlyOnceWith('notes.md', expect.not.stringContaining('note-1'));
  });

  it('never writes after switching books', async () => {
    const { request, deps } = fixture(false);
    request.current.mockReturnValueOnce(request.scope).mockReturnValue(null);
    await outputAnnotations(request, deps);
    expect(deps.writeFile).not.toHaveBeenCalled();
  });

  it('creates the same safe excerpt as copy, without writing a file', async () => {
    const { request, deps } = fixture();
    const pending = outputAnnotations(request, deps);
    buttons()[2].click();
    await pending;
    const text = deps.createDraft.mock.calls[0][0];
    expect(text).toContain('# Book');
    expect(text).not.toContain('annotation.kind.note');
    expect(text).not.toContain('note-5');
    vi.mocked(writeClipboardText).mockResolvedValueOnce(false);
    const copying = outputAnnotations(request, deps);
    buttons()[1].click();
    await copying;
    expect(writeClipboardText).toHaveBeenCalledWith(text);
    expect(document.querySelector('textarea')?.value).toBe(text);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(deps.writeFile).not.toHaveBeenCalled();
  });

  it('escapes pasted images, HTML, headings and line breaks in untrusted content', () => {
    const text = buildExcerptMarkdown('Book\n# name', [{
      ...sample(1), quote: '![a](https://example.com/x)\n<img src=x>', note: '# heading',
    }], t);
    const tree = parseMarkdownToMdast(text);
    expect(JSON.stringify(tree)).not.toMatch(/"type":"(image|html|link|imageReference)"/);
    expect(tree.children.filter((node) => node.type === 'heading')).toHaveLength(2);
    expect(text.match(/^> /gm)).toHaveLength(2);
  });
});
