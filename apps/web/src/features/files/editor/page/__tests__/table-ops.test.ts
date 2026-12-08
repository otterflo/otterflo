import type { Node as PMNode } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { createPageKit } from "../extensions";
import { createBaseline, PageSync, serializePage } from "../markdown-model";
import { runTableAction, type TableAction } from "../table-ops";

/*
 * The table cell menu's actions, through the page's Markdown: after each one the file is still a
 * valid table (one header row, a delimiter row, as many cells in every row), or no table at all.
 */

const kit = createPageKit();
const TEXT = "Intro.\n\n| Goal | Owner |\n| --- | --- |\n| Signups | Sam |\n| Paid | Dana |\n";

/** The page with `action` run with the caret in the cell at `row`, `column` of its table. */
function after(action: TableAction, row: number, column: number, text = TEXT): string {
  const sync = new PageSync(kit, text);
  const doc = kit.schema.nodeFromJSON(sync.content);
  expect(sync.settle(doc)).toBe(true);
  let state = EditorState.create({ schema: kit.schema, doc, selection: TextSelection.create(doc, cellPos(doc, row, column)) });
  expect(runTableAction(state, action, (tr) => (state = state.apply(tr)))).toBe(true);
  const baseline = createBaseline(sync.source, doc);
  return serializePage(baseline!, state.doc, kit);
}

/** A position inside the cell at `row`, `column` of the document's first table. */
function cellPos(doc: PMNode, row: number, column: number): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found >= 0) return false;
    if (node.type.name !== "table") return true;
    let at = pos + 1;
    for (let r = 0; r < row; r++) at += node.child(r).nodeSize;
    at += 1;
    for (let c = 0; c < column; c++) at += node.child(row).child(c).nodeSize;
    found = at + 2;
    return false;
  });
  return found;
}

/** The table's lines, each split into trimmed cells. */
function cells(markdown: string): string[][] {
  return markdown
    .split("\n")
    .filter((line) => line.trim().startsWith("|"))
    .map((line) =>
      line
        .trim()
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((cell) => cell.trim()),
    );
}

function expectValidTable(markdown: string, rows: number, columns: number) {
  const lines = cells(markdown);
  expect(lines).toHaveLength(rows + 1);
  for (const line of lines) expect(line).toHaveLength(columns);
  expect(lines[1]!.every((cell) => /^:?-{3,}:?$/.test(cell))).toBe(true);
  // Read back, it is the same table.
  const sync = new PageSync(kit, markdown);
  const table = kit.schema.nodeFromJSON(sync.content).content.content.find((node) => node.type.name === "table");
  expect(table?.childCount).toBe(rows);
}

describe("the table cell menu", () => {
  it("inserts a row above and below a body row", () => {
    expectValidTable(after("rowAbove", 1, 0), 4, 2);
    const below = after("rowBelow", 1, 0);
    expectValidTable(below, 4, 2);
    expect(cells(below)[2]).toEqual(["Signups", "Sam"]);
  });

  it("keeps one header row when a row goes above the header", () => {
    const text = after("rowAbove", 0, 0);
    expectValidTable(text, 4, 2);
    expect(cells(text)[2]).toEqual(["Goal", "Owner"]);
  });

  it("inserts columns left and right", () => {
    expectValidTable(after("columnLeft", 1, 0), 3, 3);
    const right = after("columnRight", 1, 1);
    expectValidTable(right, 3, 3);
    expect(cells(right)[0]!.slice(0, 2)).toEqual(["Goal", "Owner"]);
  });

  it("deletes a body row and keeps the others as written", () => {
    expect(after("deleteRow", 1, 0)).toBe("Intro.\n\n| Goal | Owner |\n| --- | --- |\n| Paid | Dana |\n");
  });

  it("makes the next row the header when the header row goes", () => {
    const text = after("deleteRow", 0, 1);
    expectValidTable(text, 2, 2);
    expect(cells(text)[0]).toEqual(["Signups", "Sam"]);
    expect(cells(text)[2]).toEqual(["Paid", "Dana"]);
  });

  it("deletes a column", () => {
    const text = after("deleteColumn", 2, 0);
    expectValidTable(text, 3, 1);
    expect(cells(text).map((line) => line[0]).filter((cell, index) => index !== 1)).toEqual(["Owner", "Sam", "Dana"]);
  });

  it("deletes the table, and the table goes with its last row or column", () => {
    expect(after("deleteTable", 1, 1)).toBe("Intro.\n");
    expect(after("deleteRow", 0, 0, "Intro.\n\n| Only |\n| --- |\n")).toBe("Intro.\n");
    expect(after("deleteColumn", 1, 0, "Intro.\n\n| Only |\n| --- |\n| One |\n")).toBe("Intro.\n");
  });

  it("does nothing outside a table", () => {
    const doc = kit.schema.nodeFromJSON(new PageSync(kit, TEXT).content);
    const state = EditorState.create({ schema: kit.schema, doc, selection: TextSelection.create(doc, 2) });
    expect(runTableAction(state, "deleteRow")).toBe(false);
  });
});
