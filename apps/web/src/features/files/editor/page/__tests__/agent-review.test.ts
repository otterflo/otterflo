import { describe, expect, it } from "vitest";
import { clampPassage, reviewDecorations, reviewMarks, reviewPassages, stepPassage } from "../agent-review";
import { createPageKit } from "../extensions";
import { parsePage, pageContent } from "../markdown-model";

const kit = createPageKit();

function rawMarksFor(text: string, hunks: Array<{ start: number; lines: number }>) {
  const source = parsePage(text, kit);
  const doc = kit.schema.nodeFromJSON(pageContent(source));
  const marks = reviewMarks(
    doc,
    source,
    hunks.map((hunk) => ({ ...hunk, added: hunk.lines, removed: 0 })),
  );
  return { doc, marks };
}

function marksFor(text: string, hunks: Array<{ start: number; lines: number }>) {
  const { doc, marks } = rawMarksFor(text, hunks);
  return marks.map((mark) => ({ node: doc.nodeAt(mark.from)?.type.name, text: doc.nodeAt(mark.from)?.textContent, hunk: mark.hunk }));
}

describe("an agent's changes in the page (W66a)", () => {
  const text = "# Plan\n\n- a\n- b changed\n- c\n\n| h | i |\n| - | - |\n| 1 | 2 |\n| 3 | 4 new |\n\nLast paragraph.\n";

  it("marks the list item, the table row and the block an agent changed, not their neighbors", () => {
    expect(marksFor(text, [{ start: 4, lines: 1 }, { start: 10, lines: 1 }, { start: 12, lines: 1 }])).toEqual([
      { node: "listItem", text: "b changed", hunk: 0 },
      { node: "tableRow", text: "34 new", hunk: 1 },
      { node: "paragraph", text: "Last paragraph.", hunk: 2 },
    ]);
  });

  it("counts lines from the top of the file, front matter included", () => {
    expect(marksFor("---\na: 1\n---\n# Title\n\nChanged.\n", [{ start: 6, lines: 1 }])).toEqual([
      { node: "paragraph", text: "Changed.", hunk: 0 },
    ]);
  });

  it("marks the block after a removal", () => {
    expect(marksFor("A\n\nB\n", [{ start: 3, lines: 0 }])).toEqual([{ node: "paragraph", text: "B", hunk: 0 }]);
  });

  it("marks nothing without hunks", () => {
    expect(marksFor(text, [])).toEqual([]);
  });
});

describe("passages: an agent's changes one hunk at a time (First Light, \"File + chat\")", () => {
  const text = "# Plan\n\nFirst.\n\nSecond.\n\n- a\n- b changed\n- c\n\n| h | i |\n| - | - |\n| 1 | 2 |\n| 3 | 4 new |\n";

  it("puts a row under its list item, and a table row's under its table", () => {
    const { doc, marks } = rawMarksFor(text, [{ start: 8, lines: 1 }, { start: 14, lines: 1 }]);
    const anchors = marks.map((mark) => doc.nodeAt(mark.anchor.from)?.type.name);
    expect(anchors).toEqual(["listItem", "table"]);
  });

  it("groups one hunk's blocks into one passage, in the page's order", () => {
    const { marks } = rawMarksFor(text, [{ start: 3, lines: 3 }, { start: 8, lines: 1 }]);
    const passages = reviewPassages(marks);
    expect(passages.map((passage) => ({ hunk: passage.hunk, marks: passage.marks.length }))).toEqual([
      { hunk: 0, marks: 2 },
      { hunk: 1, marks: 1 },
    ]);
    // The row goes under the passage's last block.
    expect(passages[0]!.anchor).toEqual(passages[0]!.marks[1]!.anchor);
  });

  it("makes room under the reviewer's current passage, and under every passage for anyone else", () => {
    const { doc, marks } = rawMarksFor(text, [{ start: 3, lines: 1 }, { start: 13, lines: 2 }]);
    const passages = reviewPassages(marks);
    const attrs = (set: ReturnType<typeof reviewDecorations>) =>
      set
        .find()
        .map((decoration) => (decoration as unknown as { type: { attrs: Record<string, string> } }).type.attrs)
        .filter((attrs) => !attrs.class);
    expect(attrs(reviewDecorations(doc, marks, { passages: passages.slice(1, 2), kind: "row" }))).toEqual([{ "data-review-row": "1" }]);
    // Two rows of one table changed in one hunk: one line under the table.
    expect(attrs(reviewDecorations(doc, marks, { passages, kind: "note" }))).toEqual([{ "data-review-note": "0" }, { "data-review-note": "1" }]);
    expect(attrs(reviewDecorations(doc, marks))).toEqual([]);
  });

  it("one line under a table when rows of separate hunks changed", () => {
    const { doc, marks } = rawMarksFor(text, [{ start: 13, lines: 1 }, { start: 14, lines: 1 }]);
    const passages = reviewPassages(marks);
    expect(passages).toHaveLength(2);
    const notes = reviewDecorations(doc, marks, { passages, kind: "note" })
      .find()
      .map((decoration) => (decoration as unknown as { type: { attrs: Record<string, string> } }).type.attrs)
      .filter((attrs) => !attrs.class);
    expect(notes).toEqual([{ "data-review-note": "0" }]);
  });

  it("keeps the current passage in range, and steps around the ends", () => {
    expect(clampPassage(4, 3)).toBe(2);
    expect(clampPassage(-1, 3)).toBe(0);
    expect(clampPassage(2, 0)).toBe(0);
    expect(stepPassage(0, 1, 3)).toBe(1);
    expect(stepPassage(2, 1, 3)).toBe(0);
    expect(stepPassage(0, -1, 3)).toBe(2);
    expect(stepPassage(5, -1, 3)).toBe(1);
    expect(stepPassage(0, 1, 0)).toBe(0);
  });
});
