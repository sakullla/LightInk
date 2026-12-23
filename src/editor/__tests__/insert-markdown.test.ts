/**
 * expandToTextblockRange & insertMarkdownAtSelection — pure range math and
 * non-destructive block insertion tests.
 */
import { describe, expect, it } from 'vitest';
import { Schema } from '@milkdown/prose/model';
import { EditorState, TextSelection } from '@milkdown/prose/state';
import type { EditorView } from '@milkdown/prose/view';

import {
  expandToTextblockRange,
  insertMarkdownAtSelection,
} from '../insert-markdown.js';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    heading: {
      group: 'block',
      content: 'text*',
      toDOM: () => ['h1', 0],
    },
    paragraph: {
      group: 'block',
      content: 'text*',
      toDOM: () => ['p', 0],
    },
    text: { group: 'inline' },
  },
});

function docWithParagraph(text: string) {
  const p = schema.nodes.paragraph!.create(
    null,
    text === '' ? undefined : schema.text(text),
  );
  return schema.nodes.doc!.create(null, p);
}

function makeFakeView(initialDoc: ReturnType<typeof schema.nodes.doc.create>, caretPos: number) {
  let state = EditorState.create({
    doc: initialDoc,
    selection: TextSelection.create(initialDoc, caretPos),
  });
  const view = {
    get state() {
      return state;
    },
    dispatch(tr: import('@milkdown/prose/state').Transaction) {
      state = state.apply(tr);
    },
  } as unknown as EditorView;
  return {
    view,
    getState: () => state,
  };
}

const parseParagraph = (md: string) =>
  schema.nodes.doc!.create(null, schema.nodes.paragraph!.create(null, schema.text(md.trim())));

describe('expandToTextblockRange', () => {
  it('expands line-start range to whole paragraph', () => {
    const doc = docWithParagraph('/表格');
    // pos 1 is start of paragraph content
    const range = expandToTextblockRange(doc, 1, 4);
    expect(range.from).toBe(0);
    expect(range.to).toBe(doc.content.size);
  });

  it('keeps mid-line range unexpanded', () => {
    const doc = docWithParagraph('hello');
    // content starts at 1; mid at 3
    const range = expandToTextblockRange(doc, 3, 5);
    expect(range.from).toBe(3);
    expect(range.to).toBe(5);
  });
});

describe('insertMarkdownAtSelection', () => {
  it('does NOT delete a non-empty block when caret is at line-start (parentOffset === 0)', () => {
    const heading = schema.nodes.heading!.create(null, schema.text('Reading Notes'));
    const doc = schema.nodes.doc!.create(null, heading);
    // Caret at pos 1 = start of `# Reading Notes` (parentOffset === 0, non-empty)
    const { view, getState } = makeFakeView(doc, 1);

    const ok = insertMarkdownAtSelection(view, '> Quote from book', parseParagraph);
    expect(ok).toBe(true);
    const texts: string[] = [];
    getState().doc.forEach((node) => {
      texts.push(`${node.type.name}:${node.textContent}`);
    });
    expect(texts).toEqual(['paragraph:> Quote from book', 'heading:Reading Notes']);
  });

  it('replaces a truly empty block cleanly when content.size === 0', () => {
    const doc = docWithParagraph('');
    const { view, getState } = makeFakeView(doc, 1);

    const ok = insertMarkdownAtSelection(view, '> Quote from book', parseParagraph);
    expect(ok).toBe(true);
    const texts: string[] = [];
    getState().doc.forEach((node) => {
      texts.push(`${node.type.name}:${node.textContent}`);
    });
    expect(texts).toEqual(['paragraph:> Quote from book']);
  });

  it('inserts after the current block when caret is mid-line', () => {
    const doc = docWithParagraph('Existing paragraph');
    const { view, getState } = makeFakeView(doc, 5);

    const ok = insertMarkdownAtSelection(view, '> Quote from book', parseParagraph);
    expect(ok).toBe(true);
    const texts: string[] = [];
    getState().doc.forEach((node) => {
      texts.push(`${node.type.name}:${node.textContent}`);
    });
    expect(texts).toEqual(['paragraph:Existing paragraph', 'paragraph:> Quote from book']);
  });
});
