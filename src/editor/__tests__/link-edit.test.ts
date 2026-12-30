import { describe, expect, it } from 'vitest';
import { Schema } from '@milkdown/prose/model';
import { EditorState, TextSelection } from '@milkdown/prose/state';
import { history, undo } from '@milkdown/prose/history';
import { linkAtPosition, linkTransaction, selectedLink } from '../link-edit.js';

const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: { content: 'text*' },
    text: {},
  },
  marks: {
    strong: {},
    link: { inclusive: false, attrs: { href: {}, title: { default: null } } },
  },
});
const link = schema.mark('link', { href: 'guide.md', title: 'Guide' });
const strong = schema.mark('strong');
const doc = schema.node('doc', null, [
  schema.node('paragraph', null, [
    schema.text('Go '), schema.text('Light', [link]), schema.text('Ink', [link, strong]), schema.text(' now.'),
  ]),
]);
const stateAt = (from: number, to = from) => EditorState.create({
  doc, selection: TextSelection.create(doc, from, to), plugins: [history()],
});
const target = { from: 4, to: 12, href: 'guide.md', text: 'LightInk' };

describe('editing links', () => {
  it('resolves the same run at its start and across inline formatting, excluding neighboring text', () => {
    for (const pos of [4, 5, 9, 11]) {
      expect(selectedLink(stateAt(pos))).toEqual(target);
    }
    expect(selectedLink(stateAt(12))).toBeNull();
    expect(linkAtPosition(doc, 12, true)).toEqual(target);
    expect(linkAtPosition(doc, 13, true)).toBeNull();
    expect(selectedLink(stateAt(5, 15))).toBeNull();
    expect(selectedLink(stateAt(9, 12))).toEqual({ ...target, from: 9, text: 'Ink' });
  });

  it('edits the link at the pointer even with a different caret and reverses in one undo', () => {
    let state = stateAt(1);
    state = state.apply(linkTransaction(state, 'new.md', 'Read', target)!);
    expect(state.doc.textContent).toBe('Go Read now.');
    expect(linkAtPosition(state.doc, 4)).toEqual({ from: 4, to: 8, href: 'new.md', text: 'Read' });
    expect(state.selection.from).toBe(8);
    expect(state.storedMarks?.some((m) => m.type.name === 'link')).toBe(false);
    expect(undo(state, (tr) => { state = state.apply(tr); })).toBe(true);
    expect(state.doc.eq(doc)).toBe(true);
  });

  it('keeps the title and nested marks when editing the address, and the marked text on unlink', () => {
    const state = stateAt(8);
    const updated = state.apply(linkTransaction(state, 'new.md', 'LightInk', target)!);
    const marks = updated.doc.resolve(10).marks();
    expect(marks.find((m) => m.type.name === 'link')?.attrs['title']).toBe('Guide');
    expect(strong.isInSet(marks)).toBe(true);
    const unlinked = state.apply(linkTransaction(state, null, undefined, target)!);
    expect(unlinked.doc.textContent).toBe(doc.textContent);
    expect(unlinked.doc.rangeHasMark(4, 12, link.type)).toBe(false);
    expect(strong.isInSet(unlinked.doc.resolve(10).marks())).toBe(true);
  });

  it('ignores stale targets and only removes a link on an explicit request', () => {
    const state = stateAt(9);
    expect(linkTransaction(state, '', 'Ink', target)).toBeNull();
    expect(linkTransaction(state, null)).toBeNull();
    expect(linkTransaction(state, 'new.md', 'Ink', { ...target, href: 'changed.md' })).toBeNull();
    expect(linkTransaction(state, null, '', { ...target, to: 200 })).toBeNull();
  });

  it('attaches an address to the selected words without replacing them with the URL', () => {
    const state = stateAt(13, 16);
    const updated = state.apply(linkTransaction(state, 'read.md', 'now')!);
    expect(updated.doc.textContent).toBe(doc.textContent);
    expect(linkAtPosition(updated.doc, 14)?.href).toBe('read.md');
  });
});
