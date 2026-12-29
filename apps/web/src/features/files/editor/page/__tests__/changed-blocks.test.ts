import { describe, expect, it } from "vitest";
import { EditorState } from "@tiptap/pm/state";
import { carryBlocks, changedBlocks, ChangedBlocks, changedDecorations, changedKey, markedBlocks } from "../changed-blocks";
import { createPageKit } from "../extensions";
import { parsePage, pageContent } from "../markdown-model";

const kit = createPageKit();

const docOf = (text: string) => kit.schema.nodeFromJSON(pageContent(parsePage(text, kit)));

function blocksFor(text: string, hunks: Array<{ start: number; lines: number }>) {
  const doc = docOf(text);
  return { doc, blocks: changedBlocks(doc, parsePage(text, kit), hunks.map((hunk) => ({ ...hunk, added: hunk.lines, removed: 0 }))) };
}

function marksFor(text: string, hunks: Array<{ start: number; lines: number }>) {
  const { doc, blocks } = blocksFor(text, hunks);
  return blocks.map((block) => ({ node: doc.nodeAt(block.from)?.type.name, text: doc.nodeAt(block.from)?.textContent, hunk: block.hunk }));
}

describe("what changed last, in the page", () => {
  const text = "# Plan\n\n- a\n- b changed\n- c\n\n| h | i |\n| - | - |\n| 1 | 2 |\n| 3 | 4 new |\n\nLast paragraph.\n";

  it("marks the list item, the table row and the block that changed, not their neighbors", () => {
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

  it("marks nothing without changed lines", () => {
    expect(marksFor(text, [])).toEqual([]);
  });

  it("marks only the line that changed in a list with lists in it", () => {
    const list = "- Before\n  - Write the email\n  - Ask Riley\n    1. about prices\n    2. about photos\n- After\n";
    const lines = (start: number, count = 1) => marksFor(list, [{ start, lines: count }]).map(({ node, text }) => [node, text]);
    expect(lines(1)).toEqual([["paragraph", "Before"]]);
    expect(lines(2)).toEqual([["listItem", "Write the email"]]);
    expect(lines(3)).toEqual([["paragraph", "Ask Riley"]]);
    expect(lines(5)).toEqual([["listItem", "about photos"]]);
    expect(lines(1, 3)).toEqual([["paragraph", "Before"], ["listItem", "Write the email"], ["paragraph", "Ask Riley"]]);
    // A to-do with to-dos under it, and items whose lines can't be told apart.
    expect(marksFor("- [ ] Launch\n  - [x] Email\n  - [ ] Post\n", [{ start: 3, lines: 1 }])).toMatchObject([{ node: "taskItem", text: "Post" }]);
    expect(marksFor("- Two lists\n  - one\n\n  Words between.\n\n  - two\n", [{ start: 6, lines: 1 }])).toMatchObject([{ node: "listItem", text: "Two listsoneWords between.two" }]);
  });

  it("marks every block of a stretch, with the stretch it is in", () => {
    const { doc, blocks } = blocksFor("# Plan\n\nFirst.\n\nSecond.\n\n- a\n- b\n", [{ start: 3, lines: 3 }, { start: 8, lines: 1 }]);
    expect(blocks.map(({ from, hunk }) => [doc.nodeAt(from)?.textContent, hunk])).toEqual([["First.", 0], ["Second.", 0], ["b", 1]]);
    expect(markedBlocks(changedDecorations(doc, blocks))).toEqual(blocks);
  });
});

describe("what is marked, while somebody writes in the page", () => {
  const PAGE = "# Plan\n\nFirst.\n\nSecond.\n\n- Write\n- Ask Riley\n  - about prices\n  - about photos\n\nLast.\n";
  /** What is marked in the page after someone else's words are in it: they arrive as whole blocks. */
  const after = (line: number, now: string, lines = 1) => {
    const { doc, blocks } = blocksFor(PAGE, [{ start: line, lines }]);
    const next = docOf(now);
    return carryBlocks(blocks, doc, next).map(({ from, to }) => next.nodeAt(from)?.nodeSize === to - from && next.nodeAt(from)?.textContent);
  };

  it("stays beside the same words above and below what they write", () => {
    const more = PAGE.replace("Second.", "Second.\n\nNew.\n\nNewer.");
    expect(after(3, more)).toEqual(["First."]);
    expect(after(5, more)).toEqual(["Second."]);
    expect(after(10, more)).toEqual(["about photos"]);
    expect(after(12, more)).toEqual(["Last."]);
    expect(after(12, PAGE.replace("First.\n\n", ""))).toEqual(["Last."]);
    expect(after(10, PAGE.replace("  - about prices\n", ""))).toEqual(["about photos"]);
  });

  it("stays beside the words they write in", () => {
    expect(after(5, PAGE.replace("Second.", "Second, and more."))).toEqual(["Second, and more."]);
    expect(after(10, PAGE.replace("about photos", "about photos\n  - about music"))).toEqual(["about photos"]);
    expect(after(9, PAGE.replace("about prices", "about all prices").replace("photos", "photos and videos"))).toEqual(["about all prices"]);
  });

  it("goes with the words they take out", () => {
    expect(after(5, PAGE.replace("Second.\n\n", ""))).toEqual([]);
    expect(after(9, PAGE.replace("  - about prices\n", ""))).toEqual([]);
    expect(after(3, PAGE.replace("Second.\n\n", ""), 3)).toEqual(["First."]);
  });

  it("is never gone for a moment when their words replace the block it is in", () => {
    const { doc, blocks } = blocksFor(PAGE, [{ start: 10, lines: 1 }]);
    const [plugin] = ChangedBlocks.config.addProseMirrorPlugins!.call({} as never);
    let state = EditorState.create({ doc, plugins: [plugin!] });
    state = state.apply(state.tr.setMeta(changedKey, changedDecorations(doc, blocks)));
    const marked = () => markedBlocks(changedKey.getState(state)).map(({ from }) => state.doc.nodeAt(from)?.textContent);
    expect(marked()).toEqual(["about photos"]);
    // The reader's own words above it.
    state = state.apply(state.tr.insertText("My ", 1));
    expect(marked()).toEqual(["about photos"]);
    // Someone else's, as a live page gets them: the list is another list.
    const list = docOf(PAGE.replace("about photos", "about photos and videos")).child(3);
    const start = [0, 1, 2].reduce((sum, index) => sum + state.doc.child(index).nodeSize, 0);
    state = state.apply(state.tr.replaceWith(start, start + state.doc.child(3).nodeSize, list));
    expect(marked()).toEqual(["about photos and videos"]);
    state = state.apply(state.tr.setMeta(changedKey, changedDecorations(state.doc, [])));
    expect(marked()).toEqual([]);
  });
});
