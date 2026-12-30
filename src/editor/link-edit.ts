import type { Node as ProseNode } from '@milkdown/prose/model';
import { TextSelection, type EditorState, type Transaction } from '@milkdown/prose/state';
import type { CursorLink } from './types.js';

/** Resolve full runs across bold/italic spans without stepping through every character.
 * A pointer on the right half of the last letter can resolve to the next boundary.
 * A text caret after that same link must still be able to insert ordinary text. */
export function linkAtPosition(doc: ProseNode, pos: number, pointer = false): CursorLink | null {
  const $pos = doc.resolve(pos);
  const parent = $pos.parent;
  if (!parent.inlineContent) return null;
  let child = parent.childAfter($pos.parentOffset);
  const linkMark = (node: ProseNode | null) =>
    node?.isText ? node.marks.find((mark) => mark.type.name === 'link') : undefined;
  let link = linkMark(child.node);
  if (!link && pointer && child.offset === $pos.parentOffset) {
    child = parent.childBefore($pos.parentOffset);
    link = linkMark(child.node);
  }
  if (!child.node || !link || typeof link.attrs['href'] !== 'string') return null;
  let from = $pos.start() + child.offset;
  let to = from + child.node.nodeSize;
  for (let i = child.index - 1; i >= 0; i -= 1) {
    const previous = parent.child(i);
    if (!previous.isText || !link.isInSet(previous.marks)) break;
    from -= previous.nodeSize;
  }
  for (let i = child.index + 1; i < parent.childCount; i += 1) {
    const next = parent.child(i);
    if (!next.isText || !link.isInSet(next.marks)) break;
    to += next.nodeSize;
  }
  return { from, to, href: link.attrs['href'], text: doc.textBetween(from, to) };
}

export function selectedLink({ doc, selection }: EditorState): CursorLink | null {
  const { from, to, empty } = selection;
  const link = linkAtPosition(doc, from);
  if (!link || to > link.to) return null;
  return empty ? link : { from, to, href: link.href, text: doc.textBetween(from, to) };
}

/** One undoable edit, preserving nested marks when only the destination changes.
 * A null destination explicitly removes a link and leaves the text in place. */
export function linkTransaction(
  state: EditorState,
  href: string | null,
  text?: string,
  target?: CursorLink | null,
): Transaction | null {
  const linkType = state.schema.marks['link'];
  if (!linkType) return null;
  const { from, to } = target ?? state.selection;
  if (target) {
    // A reload while the dialog was open must not overwrite a different run.
    if (to > state.doc.content.size || state.doc.textBetween(from, to) !== target.text) return null;
    const current = linkAtPosition(state.doc, from);
    if (!current || current.href !== target.href || current.to < to) return null;
  }
  const tr = state.tr;
  let end = to;
  if (href === null) {
    if (!target) return null;
    tr.removeMark(from, to, linkType);
  } else {
    const destination = href.trim();
    if (!destination) return null;
    const original = state.doc.textBetween(from, to, ' ', ' ').trim();
    const label = text?.trim() || original || destination;
    const title = target
      ? state.doc.resolve(from).nodeAfter?.marks.find((mark) => mark.type === linkType)?.attrs['title']
      : null;
    if (from === to || (text !== undefined && label !== original)) {
      tr.insertText(label, from, to);
      end = from + label.length;
    }
    tr.addMark(from, end, linkType.create({ href: destination, title: title ?? null }));
  }
  const at = tr.doc.resolve(end);
  tr.setSelection(TextSelection.near(at, -1));
  tr.setStoredMarks(tr.selection.$from.marks().filter((mark) => mark.type !== linkType));
  return tr.scrollIntoView();
}
