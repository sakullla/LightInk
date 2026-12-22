import type { Node as ProseNode } from '@milkdown/prose/model';
import type { Nodes } from 'mdast';
import { parseMarkdownToMdast } from './parser.js';

export interface DirectedSelection {
  anchor: number;
  head: number;
}

interface Span {
  source: number;
  rich: number;
  length: number;
}

/** Both textarea and ProseMirror count UTF-16 units. Pair text runs in document
 * order so repeated headings never compete for a global text match. */
function sourceBlocks(markdown: string): { start: number; runs: { text: string; start: number }[] }[] {
  type Block = { start: number; runs: { text: string; start: number }[] };
  const blocks: Block[] = [];
  function visit(node: Nodes, parent?: Block): void {
    const start = node.position?.start.offset ?? 0;
    const end = node.position?.end.offset ?? start;
    let block = parent;
    // YAML front matter is a ProseMirror atom, not a text block.
    if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'tableCell' ||
        node.type === 'code') {
      block = { start, runs: [] };
      blocks.push(block);
    }
    if ('children' in node) {
      for (const child of node.children) visit(child, block);
    } else if (block && 'value' in node && typeof node.value === 'string' && node.value) {
      // Literal positions include backticks and code fences. Match only the
      // payload; escaped/entity text that cannot be matched falls back locally.
      const raw = markdown.slice(start, end);
      const contentStart = node.type === 'code' && /^\s*(?:```|~~~)/.test(raw) ? raw.indexOf('\n') + 1 : 0;
      const index = raw.indexOf(node.value, contentStart);
      if (index >= 0) block.runs.push({ start: start + index, text: node.value });
    }
  }
  visit(parseMarkdownToMdast(markdown));
  return blocks;
}

function pairedRuns(doc: ProseNode, markdown: string): Span[] {
  const blocks = sourceBlocks(markdown);
  const spans: Span[] = [];
  let ordinal = 0;
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return;
    // Inline atoms and hard breaks each occupy one position in ProseMirror.
    const text = node.textBetween(0, node.content.size, '', '\uFFFC');
    const block = blocks[ordinal];
    if (!block) return false;
    if (!text && block.runs.length) return false;
    ordinal += 1;
    let cursor = 0;
    for (const run of block.runs) {
      const at = text.indexOf(run.text, cursor);
      if (at < 0) continue;
      spans.push({ rich: pos + 1 + at, source: run.start, length: run.text.length });
      cursor = at + run.text.length;
    }
    if (cursor === 0) spans.push({ rich: pos + 1, source: block.start, length: 0 });
    return false;
  });
  return spans;
}

/** Keep the outer Markdown delimiters out of selected text. A caret at a
 * shared boundary follows the preceding text, just like typing in rich mode. */
export function mapSourceSelection(
  doc: ProseNode,
  markdown: string,
  selection: DirectedSelection,
  from: 'rich' | 'source',
): DirectedSelection {
  const spans = pairedRuns(doc, markdown);
  const to = from === 'rich' ? 'source' : 'rich';
  const map = (offset: number, start: boolean): number => {
    let previous: Span | undefined;
    for (const span of spans) {
      if (offset < span[from]) {
        if (previous && offset - previous[from] - previous.length < span[from] - offset) {
          return previous[to] + previous.length;
        }
        return span[to];
      }
      const within = offset - span[from];
      if (within < span.length || (within === span.length && !start)) return span[to] + within;
      previous = span;
    }
    return previous ? previous[to] + previous.length : from === 'rich' ? 0 : 1;
  };
  const { anchor, head } = selection;
  return { anchor: map(anchor, anchor < head), head: map(head, head < anchor) };
}
