import { describe, expect, it, vi } from 'vitest';
import { Schema } from '@milkdown/prose/model';
import { mapSourceSelection } from '../source-selection.js';

import {
  indentSourceSelection,
  SourceModeController,
  toggleMode,
  toggleSourceWrap,
  type SourceRangePatch,
} from '../source-view.js';

function applyPatch(text: string, patch: SourceRangePatch): string {
  return (
    text.slice(0, patch.replaceFrom) +
    patch.replacement +
    text.slice(patch.replaceTo)
  );
}

describe('SourceModeController', () => {
  it('publishes the snapshot before synchronous tab refreshes and retries a failed edit', () => {
    const setMarkdown = vi.fn((value: string) => controller.syncSource(value));
    const controller: SourceModeController = new SourceModeController({ getMarkdown: () => '', setMarkdown });
    controller.enterSource();
    controller.syncSource('笔记');
    expect(setMarkdown).toHaveBeenCalledTimes(1);
    setMarkdown.mockImplementationOnce(() => { throw new Error('interrupted'); });
    expect(() => controller.syncSource('待重试')).toThrow('interrupted');
    controller.syncSource('待重试');
    expect(setMarkdown).toHaveBeenCalledTimes(3);
  });

  it('does not replace the document on an unchanged toggle and remains editable after an error', () => {
    const setMarkdown = vi.fn().mockImplementationOnce(() => { throw new Error('parse'); });
    const controller = new SourceModeController({ getMarkdown: () => 'text', setMarkdown });
    controller.exitSource(controller.enterSource());
    expect(setMarkdown).not.toHaveBeenCalled();
    controller.enterSource();
    expect(() => controller.exitSource('new')).toThrow('parse');
    expect(controller.isSourceMode()).toBe(true);
    controller.syncSource('fixed');
    controller.exitSource('fixed');
    expect(setMarkdown).toHaveBeenCalledTimes(2);
  });
  it('acceptExternal keeps source snapshot in sync so exiting source mode never overwrites companion edits', () => {
    let doc = '# Note';
    const setMarkdown = vi.fn((next: string) => {
      doc = next;
    });
    const ctrl = new SourceModeController({
      getMarkdown: () => doc,
      setMarkdown,
    });
    expect(ctrl.enterSource()).toBe('# Note');
    // Companion edits the underlying editor and syncs external text into source controller
    doc = '# Note\n\n> Quoted line';
    ctrl.acceptExternal(doc);
    // Exiting source mode with synced text must not overwrite with stale '# Note'
    ctrl.exitSource(doc);
    expect(setMarkdown).not.toHaveBeenCalled();
    expect(doc).toBe('# Note\n\n> Quoted line');
  });

  it('round-trips snapshot between wysiwyg and source mode', () => {
    let doc = '# Title\n\nBody';
    const ctrl = new SourceModeController({
      getMarkdown: () => doc,
      setMarkdown: (next) => {
        doc = next;
      },
    });
    expect(ctrl.currentMode).toBe('wysiwyg');
    expect(toggleMode(ctrl.currentMode)).toBe('source');
    expect(ctrl.enterSource()).toBe('# Title\n\nBody');
    expect(ctrl.isSourceMode()).toBe(true);
    ctrl.syncSource('# Title\n\nEdited');
    expect(doc).toBe('# Title\n\nEdited');
    ctrl.exitSource('# Title\n\nFinal');
    expect(ctrl.isSourceMode()).toBe(false);
    expect(doc).toBe('# Title\n\nFinal');
  });
});

describe('source selection mapping', () => {
  const schema = new Schema({ nodes: {
    doc: { content: 'paragraph+' },
    paragraph: { content: 'text*' },
    text: {},
  } });
  const prose = (...blocks: string[]) => schema.node('doc', null,
    blocks.map((text) => schema.node('paragraph', null, schema.text(text))));
  it.each([
    ['a \\*b\\* end', 'a *b* end'],
    ['a &amp; &lt;b&gt; end', 'a & <b> end'],
    ['a &#x1F31F; &#42;', 'a 🌟 *'],
  ])('maps escaped or decoded text at the end of its own block: %s', (raw, rendered) => {
    const md = raw + '\n\nnext';
    const doc = prose(rendered, 'next');
    const rich = { anchor: rendered.length + 1, head: rendered.length + 1 };
    const source = { anchor: raw.length, head: raw.length };
    expect(mapSourceSelection(doc, md, rich, 'rich')).toEqual(source);
    expect(mapSourceSelection(doc, md, source, 'source')).toEqual(rich);
    const backwards = { anchor: rich.anchor, head: 3 };
    const selected = mapSourceSelection(doc, md, backwards, 'rich');
    expect(md.slice(selected.head, selected.anchor)).toBe(raw.slice(2));
    expect(mapSourceSelection(doc, md, selected, 'source')).toEqual(backwards);
  });
  it('falls back inside an unmappable block in both directions', () => {
    const doc = prose('unmatched text', 'next');
    const md = 'different text\n\nnext';
    expect(mapSourceSelection(doc, md, { anchor: 15, head: 15 }, 'rich')).toEqual({ anchor: 0, head: 0 });
    expect(mapSourceSelection(doc, md, { anchor: 14, head: 14 }, 'source')).toEqual({ anchor: 1, head: 1 });
  });
  it('keeps the caret after the intended heading, including repeated headings and front matter', () => {
    const md = '---\ntitle: sample\n---\n\n## 本周计划\n\n## 本周计划\n\n结尾';
    const doc = prose('本周计划', '本周计划', '结尾');
    for (const [pos, offset] of [[5, md.indexOf('本周计划') + 4], [11, md.lastIndexOf('本周计划') + 4]]) {
      const source = mapSourceSelection(doc, md, { anchor: pos, head: pos }, 'rich');
      expect(source).toEqual({ anchor: offset, head: offset });
      expect(mapSourceSelection(doc, md, source, 'source')).toEqual({ anchor: pos, head: pos });
    }
  });
  it('keeps a backward selection inside strong delimiters in a list with emoji', () => {
    const md = '- 前**工作🌟**后';
    const doc = prose('前工作🌟后');
    const rich = { anchor: 6, head: 2 };
    const source = mapSourceSelection(doc, md, rich, 'rich');
    expect(md.slice(source.head, source.anchor)).toBe('工作🌟');
    expect(mapSourceSelection(doc, md, source, 'source')).toEqual(rich);
  });
  it('pairs table cells and fenced code without including the fence', () => {
    const md = '| Name |\n| --- |\n| John |\n\n```js\nalert(1)\n```';
    const doc = prose('Name', 'John', 'alert(1)');
    const source = mapSourceSelection(doc, md, { anchor: 13, head: 21 }, 'rich');
    expect(md.slice(source.anchor, source.head)).toBe('alert(1)');
    expect(mapSourceSelection(doc, md, source, 'source')).toEqual({ anchor: 13, head: 21 });
  });
});

describe('indentSourceSelection (Tab / Shift+Tab in source mode)', () => {
  it('inserts 2 spaces at a collapsed caret on Tab', () => {
    const patch = indentSourceSelection('- item', 2, 2, false);
    expect(patch).not.toBeNull();
    expect(applyPatch('- item', patch!)).toBe('-   item');
    expect(patch!.selectionStart).toBe(4);
    expect(patch!.selectionEnd).toBe(4);
  });

  it('indents all selected lines and ignores a trailing newline boundary', () => {
    const src = '- one\n- two\n- three';
    // Select `- one\n- two\n` (ending at index 12, start of `- three`)
    const patch = indentSourceSelection(src, 0, 12, false);
    expect(patch).not.toBeNull();
    expect(applyPatch(src, patch!)).toBe('  - one\n  - two\n- three');
  });

  it('outdents up to 2 leading spaces per line on Shift+Tab', () => {
    const src = '  - one\n - two\n\t- three';
    const patch = indentSourceSelection(src, 0, src.length, true);
    expect(patch).not.toBeNull();
    expect(applyPatch(src, patch!)).toBe('- one\n- two\n- three');
  });

  it('returns null when outdenting unindented lines', () => {
    expect(indentSourceSelection('plain line', 3, 3, true)).toBeNull();
  });
});

describe('toggleSourceWrap (Ctrl+B / Ctrl+I / Ctrl+` in source mode)', () => {
  it('wraps selected text and keeps inner text selected', () => {
    const src = 'hello world';
    const patch = toggleSourceWrap(src, 6, 11, '**');
    const next = applyPatch(src, patch);
    expect(next).toBe('hello **world**');
    expect(next.slice(patch.selectionStart, patch.selectionEnd)).toBe('world');
  });

  it('unwraps when markers immediately surround the selection', () => {
    const src = 'hello **world**';
    const patch = toggleSourceWrap(src, 8, 13, '**');
    const next = applyPatch(src, patch);
    expect(next).toBe('hello world');
    expect(next.slice(patch.selectionStart, patch.selectionEnd)).toBe('world');
  });

  it('unwraps when the selection includes surrounding markers', () => {
    const src = 'hello `code`';
    const patch = toggleSourceWrap(src, 6, 12, '`');
    const next = applyPatch(src, patch);
    expect(next).toBe('hello code');
    expect(next.slice(patch.selectionStart, patch.selectionEnd)).toBe('code');
  });

  it('adds italic inside bold without stripping outer bold markers', () => {
    const src = '**bold**';
    const patch = toggleSourceWrap(src, 2, 6, '*');
    const next = applyPatch(src, patch);
    expect(next).toBe('***bold***');
  });

  it('inserts paired markers with centered caret when selection is empty', () => {
    const patch = toggleSourceWrap('abc', 3, 3, '**');
    expect(applyPatch('abc', patch)).toBe('abc****');
    expect(patch.selectionStart).toBe(5);
    expect(patch.selectionEnd).toBe(5);
  });
});
