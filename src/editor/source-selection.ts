import type { Node as ProseNode } from '@milkdown/prose/model';
import type { Nodes } from 'mdast';
import { parseMarkdownToMdast } from './parser.js';

export interface DirectedSelection {
  anchor: number;
  head: number;
}

type Point = { source: number; rich: number };
interface TextRun {
  text: string;
  start: number;
  width: number;
}
interface Block {
  start: number;
  end: number;
  runs: TextRun[];
}
interface Pair {
  start: Point;
  end: Point;
  spans: { start: Point; end: Point }[];
}

/** Split only runs whose rendered width differs. Keep a Markdown escape or
 * character reference atomic, including supplementary-plane characters. */
function decodedRuns(raw: string, offset: number, entities: Map<string, string>): TextRun[] {
  const runs: TextRun[] = [];
  let cursor = 0;
  const literal = (end: number): void => {
    if (end > cursor) runs.push({ text: raw.slice(cursor, end), start: offset + cursor, width: end - cursor });
  };
  for (const match of raw.matchAll(/\\[!-/:-@[-\x60{-~]|&(?:#[0-9]{1,7}|#[xX][a-fA-F0-9]{1,6}|[a-zA-Z][a-zA-Z0-9]{1,31});/g)) {
    const token = match[0];
    const index = match.index!;
    let text = token.slice(1);
    if (token.startsWith('&')) {
      // Reuse the same CommonMark decoder as the document, once per entity.
      if (!entities.has(token)) {
        const paragraph = parseMarkdownToMdast(token).children[0];
        const child = paragraph?.type === 'paragraph' && paragraph.children[0];
        entities.set(token, child && child.type === 'text' ? child.value : token);
      }
      text = entities.get(token)!;
    }
    literal(index);
    runs.push({ text, start: offset + index, width: token.length });
    cursor = index + token.length;
  }
  literal(raw.length);
  return runs;
}

/** Both textarea and ProseMirror count UTF-16 units. Pair text runs in document
 * order so repeated headings never compete for a global text match. */
function sourceBlocks(markdown: string): Block[] {
  const entities = new Map<string, string>();
  const blocks: Block[] = [];
  function visit(node: Nodes, parent?: Block): void {
    const start = node.position?.start.offset ?? 0;
    const end = node.position?.end.offset ?? start;
    let block = parent;
    // YAML front matter is a ProseMirror atom, not a text block.
    if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'tableCell' ||
        node.type === 'code') {
      block = { start, end, runs: [] };
      blocks.push(block);
    }
    if ('children' in node) {
      for (const child of node.children) visit(child, block);
    } else if (block && 'value' in node && typeof node.value === 'string' && node.value) {
      // Literal positions include backticks and code fences. Match only the
      // payload; escaped/entity text that cannot be matched falls back locally.
      const raw = markdown.slice(start, end);
      if (node.type === 'text' && node.value !== raw) {
        block.runs.push(...decodedRuns(raw, start, entities));
        return;
      }
      const contentStart = node.type === 'code' && /^\s*(?:```|~~~)/.test(raw) ? raw.indexOf('\n') + 1 : 0;
      const index = raw.indexOf(node.value, contentStart);
      if (index >= 0) block.runs.push({ start: start + index, text: node.value, width: node.value.length });
    }
  }
  visit(parseMarkdownToMdast(markdown));
  return blocks;
}

function pairedRuns(doc: ProseNode, markdown: string): Pair[] {
  const blocks = sourceBlocks(markdown);
  const pairs: Pair[] = [];
  let ordinal = 0;
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return;
    // Inline atoms and hard breaks each occupy one position in ProseMirror.
    const text = node.textBetween(0, node.content.size, '', '\uFFFC');
    const block = blocks[ordinal];
    if (!block) return false;
    if (!text && block.runs.length) return false;
    ordinal += 1;
    const pair: Pair = {
      start: { rich: pos + 1, source: block.start },
      end: { rich: pos + 1 + node.content.size, source: block.end },
      spans: [],
    };
    pairs.push(pair);
    let cursor = 0;
    for (const run of block.runs) {
      const at = text.indexOf(run.text, cursor);
      if (at < 0) continue;
      cursor = at + run.text.length;
      pair.spans.push({
        start: { rich: pos + 1 + at, source: run.start },
        end: { rich: pos + 1 + cursor, source: run.start + run.width },
      });
    }
    return false;
  });
  return pairs;
}

/** Keep the outer Markdown delimiters out of selected text. A caret at a
 * shared boundary follows the preceding text, just like typing in rich mode. */
export function mapSourceSelection(
  doc: ProseNode,
  markdown: string,
  selection: DirectedSelection,
  from: 'rich' | 'source',
): DirectedSelection {
  const pairs = pairedRuns(doc, markdown);
  const to = from === 'rich' ? 'source' : 'rich';
  const map = (offset: number, start: boolean): number => {
    // A gap or unsupported node must never borrow a nearer span from another block.
    const pair = pairs.find((block) => offset <= block.end[from]) ?? pairs[pairs.length - 1];
    if (!pair) return from === 'rich' ? 0 : 1;
    let previous: Point | undefined;
    for (const span of pair.spans) {
      if (offset < span.start[from]) {
        if (previous && offset - previous[from] < span.start[from] - offset) {
          return previous[to];
        }
        return span.start[to];
      }
      if (offset < span.end[from] || (offset === span.end[from] && !start)) {
        const within = offset - span.start[from];
        const width = span.end[from] - span.start[from];
        if (width !== span.end[to] - span.start[to]) {
          return within * 2 < width ? span.start[to] : span.end[to];
        }
        return span.start[to] + within;
      }
      previous = span.end;
    }
    return previous?.[to] ?? pair.start[to];
  };
  const { anchor, head } = selection;
  return { anchor: map(anchor, anchor < head), head: map(head, head < anchor) };
}
