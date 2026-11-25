import { describe, expect, it } from "vitest";
import { reviewMarks } from "../agent-review";
import { createPageKit } from "../extensions";
import { parsePage, pageContent } from "../markdown-model";

const kit = createPageKit();

function marksFor(text: string, hunks: Array<{ start: number; lines: number }>) {
  const source = parsePage(text, kit);
  const doc = kit.schema.nodeFromJSON(pageContent(source));
  return reviewMarks(
    doc,
    source,
    hunks.map((hunk) => ({ ...hunk, added: hunk.lines, removed: 0 })),
  ).map((mark) => ({ node: doc.nodeAt(mark.from)?.type.name, text: doc.nodeAt(mark.from)?.textContent, hunk: mark.hunk }));
}

describe("an agent's changes in the page (W66a)", () => {
  const text = "# Plan\n\n- a\n- b changed\n- c\n\n| h | i |\n| - | - |\n| 1 | 2 |\n| 3 | 4 new |\n\nLast paragraph.\n";

  it("marks the list item, the table row and the block an agent changed, not their neighbours", () => {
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
