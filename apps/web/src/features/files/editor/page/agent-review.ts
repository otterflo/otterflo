import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { TextHunk } from "../../diff";
import type { PageSource, SourceSpan } from "./markdown-model";

/*
 * An agent's edits in the page (W66a; First Light, "First Light · References" and "File + chat"):
 * the blocks, list items and table rows that overlap the review's hunks (line ranges in the file)
 * carry `data-hunk-index`. The nodes of one hunk make a passage, which takes the tint
 * (review-layer.tsx). The reviewer's Keep / Rewind row goes under the current passage, and
 * anyone else's "Suggested by" line under every passage: the node it goes under carries
 * `data-review-row` or `data-review-note`, and page.css makes room for it there.
 */

export interface ReviewMark {
  from: number;
  to: number;
  hunk: number;
  /** The node a row under this mark makes room after: the mark itself, or a table row's table. */
  anchor: { from: number; to: number };
}

/** One hunk's marks, in the page's order: a passage the person steps through. */
export interface ReviewPassage {
  hunk: number;
  marks: ReviewMark[];
  /** Where its row or line goes: under its last mark (a table row's under the table). */
  anchor: { from: number; to: number };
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
      // A row can't make room under itself: its row or line goes under the table.
      const table = node.type.name === "table" ? { from: offset, to: offset + node.nodeSize } : null;
      node.forEach((child, childOffset, childIndex) => {
        const hunk = hunkFor(hunks, parts[childIndex]!);
        const from = offset + 1 + childOffset;
        const to = from + child.nodeSize;
        if (hunk >= 0) marks.push({ from, to, hunk, anchor: table ?? { from, to } });
      });
      return;
    }
    const hunk = hunkFor(hunks, block);
    const from = offset;
    const to = offset + node.nodeSize;
    if (hunk >= 0) marks.push({ from, to, hunk, anchor: { from, to } });
  });
  return marks;
}

/** The marks grouped by hunk, in the page's order. */
export function reviewPassages(marks: readonly ReviewMark[]): ReviewPassage[] {
  const passages: ReviewPassage[] = [];
  const byHunk = new Map<number, ReviewPassage>();
  for (const mark of marks) {
    const passage = byHunk.get(mark.hunk);
    if (passage) {
      passage.marks.push(mark);
      passage.anchor = mark.anchor;
    } else {
      const next = { hunk: mark.hunk, marks: [mark], anchor: mark.anchor };
      byHunk.set(mark.hunk, next);
      passages.push(next);
    }
  }
  return passages;
}

/** The current passage, kept in range as passages come and go: the first one by default. */
export function clampPassage(index: number, count: number): number {
  if (count <= 0) return 0;
  return Math.min(Math.max(index, 0), count - 1);
}

/** The passage before or after, around the ends as the Keep bar's arrows go. */
export function stepPassage(index: number, direction: 1 | -1, count: number): number {
  if (count <= 0) return 0;
  return (clampPassage(index, count) + direction + count) % count;
}

/**
 * The page's review: each mark's node gets the passage look, and the passages in `rows` make room
 * under their anchor for the reviewer's row (`row`) or anyone else's line (`note`).
 */
export function reviewDecorations(
  doc: PMNode,
  marks: readonly ReviewMark[],
  rows: { passages: readonly ReviewPassage[]; kind: "row" | "note" } | null = null,
): DecorationSet {
  const decorations = marks.map((mark) =>
    Decoration.node(mark.from, mark.to, { class: "page-agent-change", "data-hunk-index": String(mark.hunk) }),
  );
  const anchored = new Set<number>();
  for (const passage of rows?.passages ?? []) {
    // Two rows of one table share it: one line under it is enough.
    if (anchored.has(passage.anchor.from)) continue;
    anchored.add(passage.anchor.from);
    decorations.push(Decoration.node(passage.anchor.from, passage.anchor.to, { [`data-review-${rows!.kind}`]: String(passage.hunk) }));
  }
  return DecorationSet.create(doc, decorations);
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
