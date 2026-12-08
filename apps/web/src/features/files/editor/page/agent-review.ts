import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { TextHunk } from "../../diff";
import type { PageSource, SourceSpan } from "./markdown-model";

/*
 * An agent's edits in the page (W66a): the blocks, list items and table rows that overlap the
 * review's hunks (line ranges in the file) take a dotted blue underline and the sparkle (page.css). Each carries
 * `data-hunk-index`, which the Keep bar's ↑ ↓ step through.
 */

export interface ReviewMark {
  from: number;
  to: number;
  hunk: number;
}

export const reviewKey = new PluginKey<DecorationSet>("pageReview");

/** The first hunk that touches these lines, or -1. */
function hunkFor(hunks: readonly TextHunk[], span: Pick<SourceSpan, "startLine" | "endLine">): number {
  return hunks.findIndex((hunk) => {
    const last = hunk.start + Math.max(hunk.lines, 1) - 1;
    return hunk.start <= span.endLine && last >= span.startLine;
  });
}

/**
 * The nodes to mark. The document must still be the one loaded from `source` (it is while a
 * review shows: there's no draft); otherwise nothing is marked.
 */
export function reviewMarks(doc: PMNode, source: PageSource, hunks: readonly TextHunk[]): ReviewMark[] {
  if (!hunks.length) return [];
  const blockOfNode: number[] = [];
  source.blocks.forEach((block, index) => block.nodes.forEach(() => blockOfNode.push(index)));
  if (doc.childCount !== blockOfNode.length) return [];
  const marks: ReviewMark[] = [];
  doc.forEach((node, offset, index) => {
    const block = source.blocks[blockOfNode[index]!]!;
    const parts = block.nodes.length === 1 ? (block.items?.spans ?? block.rows) : undefined;
    if (parts && parts.length === node.childCount) {
      node.forEach((child, childOffset, childIndex) => {
        const hunk = hunkFor(hunks, parts[childIndex]!);
        const from = offset + 1 + childOffset;
        if (hunk >= 0) marks.push({ from, to: from + child.nodeSize, hunk });
      });
      return;
    }
    const hunk = hunkFor(hunks, block);
    if (hunk >= 0) marks.push({ from: offset, to: offset + node.nodeSize, hunk });
  });
  return marks;
}

export function reviewDecorations(doc: PMNode, marks: readonly ReviewMark[]): DecorationSet {
  return DecorationSet.create(
    doc,
    marks.map((mark) => Decoration.node(mark.from, mark.to, { class: "page-agent-change", "data-hunk-index": String(mark.hunk) })),
  );
}

/** Holds the review's decorations; the page sets them with a `reviewKey` meta. */
export const AgentReview = Extension.create({
  name: "pageAgentReview",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: reviewKey,
        state: {
          init: () => DecorationSet.empty,
          apply: (tr, set) => {
            const next = tr.getMeta(reviewKey) as DecorationSet | undefined;
            return next ?? set.map(tr.mapping, tr.doc);
          },
        },
        props: {
          decorations: (state) => reviewKey.getState(state),
        },
      }),
    ];
  },
});
