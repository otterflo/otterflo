import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { TextHunk } from "../../diff";
import type { PageSource, SourceSpan } from "./markdown-model";

/*
 * What changed last, in the page: the blocks, list items and table rows that lie on the changed
 * lines of the file carry `data-hunk-index`. The bars beside them stand where these are
 * (changed-bars.tsx), and following an agent brings its last one into view (../editor-panel.tsx).
 * They go along with whatever is written, by the reader or by someone else in the page, until the
 * page is told of a newer change.
 */

export interface ChangedBlock {
  from: number;
  to: number;
  hunk: number;
}

export const changedKey = new PluginKey<DecorationSet>("pageChanged");

type Lines = Pick<SourceSpan, "startLine" | "endLine">;

/** The first hunk that touches these lines, or -1. */
function hunkFor(hunks: readonly TextHunk[], span: Lines): number {
  return hunks.findIndex((hunk) => {
    const last = hunk.start + Math.max(hunk.lines, 1) - 1;
    return hunk.start <= span.endLine && last >= span.startLine;
  });
}

const NESTED_ITEM = /^([ \t]+)(?:[-+*]|\d{1,9}[.)])(?=[ \t]|$)/;

/** The lines of the items in a list item's own list. Null when they can't be told apart. */
function nestedItems({ raw, startLine, endLine }: SourceSpan, count: number): SourceSpan[] | null {
  const lines = raw.split("\n");
  const indentOf = (line: string) => NESTED_ITEM.exec(line)?.[1];
  const indent = lines.slice(1).map(indentOf).find(Boolean);
  const starts = lines.flatMap((line, index) => (index > 0 && indent && indentOf(line) === indent ? [index] : []));
  if (starts.length !== count) return null;
  return starts.map((start, index) => {
    const end = starts[index + 1] ?? lines.length;
    return { raw: lines.slice(start, end).join("\n"), startLine: startLine + start, endLine: index + 1 < count ? startLine + end - 1 : endLine };
  });
}

const markRow: typeof markItem = (row, from, span, mark) => mark(from, row, span);

/** Marks a list item, or only its own line and the items under it that changed. */
function markItem(item: PMNode, from: number, span: SourceSpan, mark: (from: number, node: PMNode, lines: Lines) => void): void {
  const list = item.childCount === 2 && item.child(1).type.name.endsWith("List") ? item.child(1) : null;
  const inner = list && nestedItems(span, list.childCount);
  if (!list || !inner) return mark(from, item, span);
  const line = item.child(0);
  mark(from + 1, line, { startLine: span.startLine, endLine: inner[0]!.startLine - 1 });
  const listFrom = from + 1 + line.nodeSize;
  list.forEach((child, offset, index) => markItem(child, listFrom + 1 + offset, inner[index]!, mark));
}

/** The nodes on the changed lines, in the page made of `source`. */
export function changedBlocks(doc: PMNode, source: PageSource, hunks: readonly TextHunk[]): ChangedBlock[] {
  const blockOfNode: number[] = [];
  source.blocks.forEach((block, index) => block.nodes.forEach(() => blockOfNode.push(index)));
  if (!hunks.length || doc.childCount !== blockOfNode.length) return [];
  const changed: ChangedBlock[] = [];
  const mark = (from: number, node: PMNode, lines: Lines) => {
    const hunk = hunkFor(hunks, lines);
    if (hunk >= 0) changed.push({ from, to: from + node.nodeSize, hunk });
  };
  doc.forEach((node, offset, index) => {
    const block = source.blocks[blockOfNode[index]!]!;
    const parts = block.nodes.length === 1 ? (block.items?.spans ?? block.rows) : undefined;
    if (!parts || parts.length !== node.childCount) return mark(offset, node, block);
    node.forEach((child, childOffset, childIndex) => (block.items ? markItem : markRow)(child, offset + 1 + childOffset, parts[childIndex]!, mark));
  });
  return changed;
}

const isSame = (was: PMNode, is: PMNode) => was === is || (was.type.name === is.type.name && was.textContent === is.textContent);

/** How many of a node's children stayed where they were, from its start and from its end. */
function stayed(was: PMNode, is: PMNode): { start: number; end: number } {
  const most = Math.min(was.childCount, is.childCount);
  let start = 0;
  while (start < most && isSame(was.child(start), is.child(start))) start++;
  let end = 0;
  while (end < most - start && isSame(was.child(was.childCount - 1 - end), is.child(is.childCount - 1 - end))) end++;
  return { start, end };
}

/**
 * The same nodes in the page as it is now. Somebody may have written in it since: what is above and
 * below their words is counted from the top and from the bottom, and what they write in stays marked.
 */
export function carryBlocks(blocks: readonly ChangedBlock[], was: PMNode, is: PMNode): ChangedBlock[] {
  if (was === is) return [...blocks];
  const known = new Map<PMNode, { start: number; end: number }>();
  return blocks.flatMap(({ from, hunk }) => {
    const place = was.resolve(from);
    let [parent, at] = [is, 0];
    for (let depth = 0; depth <= place.depth; depth++) {
      const [before, index] = [place.node(depth), place.index(depth)];
      if (!known.has(before)) known.set(before, stayed(before, parent));
      const { start, end } = known.get(before)!;
      const isBelow = index >= before.childCount - end;
      const now = isBelow ? parent.childCount - (before.childCount - index) : index;
      if (!isBelow && index >= start && now >= parent.childCount - end) return [];
      for (let child = 0; child < now; child++) at += parent.child(child).nodeSize;
      parent = parent.child(now);
      if (depth < place.depth) at += 1;
    }
    return [{ from: at, to: at + parent.nodeSize, hunk }];
  });
}

export function changedDecorations(doc: PMNode, blocks: readonly ChangedBlock[]): DecorationSet {
  return DecorationSet.create(
    doc,
    blocks.map(({ from, to, hunk }) => Decoration.node(from, to, { "data-hunk-index": String(hunk) })),
  );
}

/** What is marked in the page now. */
export const markedBlocks = (set: DecorationSet | undefined): ChangedBlock[] =>
  (set?.find() ?? []).map(({ from, to, type }: Decoration & { type?: { attrs?: Record<string, string> } }) => ({ from, to, hunk: Number(type?.attrs?.["data-hunk-index"]) }));

/** Holds the marks; the page sets them with a `changedKey` meta. */
export const ChangedBlocks = Extension.create({
  name: "pageChangedBlocks",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: changedKey,
        state: {
          init: () => DecorationSet.empty,
          apply: (tr, set, { doc: was }) => {
            const next = tr.getMeta(changedKey) as DecorationSet | undefined;
            if (next || !tr.docChanged) return next ?? set;
            const moved = set.map(tr.mapping, tr.doc);
            const marked = markedBlocks(set);
            // Someone else's words in a live page replace the whole block they are in, and the marks in it with it.
            return moved.find().length === marked.length ? moved : changedDecorations(tr.doc, carryBlocks(marked, was, tr.doc));
          },
        },
        props: {
          decorations: (state) => changedKey.getState(state),
        },
      }),
    ];
  },
});
