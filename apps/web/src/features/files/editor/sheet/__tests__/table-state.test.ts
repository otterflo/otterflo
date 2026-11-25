import { describe, expect, it } from "vitest";
import { readSheet, writeSheet } from "../document";
import { single } from "../selection";
import { fileRow, historyLimit, initialTable, rangeCells, rowCells, tableReducer, viewRow, type TableAction, type TableState } from "../table-state";

const TEXT = "name,stage,value\nElena Petrova,Proposal,9200\nFarah Siddiqui,Lead,3600\nGus Whitman,Qualified,15000\n";

function table(text = TEXT): TableState {
  return initialTable(readSheet(text, ","));
}

function run(state: TableState, ...actions: TableAction[]): TableState {
  return actions.reduce(tableReducer, state);
}

const text = (state: TableState) => writeSheet(state.doc);

describe("tableReducer", () => {
  it("selects without touching the file or the history", () => {
    const start = table();
    const next = run(start, { type: "select", selection: single({ row: 1, column: 1 }) });
    expect(next.doc).toBe(start.doc);
    expect(next.past).toEqual([]);
  });

  it("sets a cell, and undo and redo walk the table's own history", () => {
    const edited = run(table(), { type: "set", edits: [{ row: 2, column: 1, value: "Won" }] });
    expect(text(edited)).toBe(TEXT.replace("Farah Siddiqui,Lead", "Farah Siddiqui,Won"));
    const undone = run(edited, { type: "undo" });
    expect(text(undone)).toBe(TEXT);
    expect(text(run(undone, { type: "redo" }))).toBe(text(edited));
    // A new edit clears what could be redone.
    expect(run(undone, { type: "set", edits: [{ row: 1, column: 0, value: "x" }] }).future).toEqual([]);
  });

  it("keeps no history for an edit that changes nothing", () => {
    const start = table();
    const next = run(start, { type: "set", edits: [{ row: 1, column: 1, value: "Proposal" }] });
    expect(next.doc).toBe(start.doc);
    expect(next.past).toEqual([]);
  });

  it("clears a range", () => {
    const next = run(table(), { type: "clear", range: { top: 1, left: 1, bottom: 2, right: 2 } });
    expect(text(next)).toBe("name,stage,value\nElena Petrova,,\nFarah Siddiqui,,\nGus Whitman,Qualified,15000\n");
  });

  it("pastes a block at the selection, growing the table, and selects what it pasted", () => {
    const next = run(
      table(),
      { type: "select", selection: single({ row: 3, column: 1 }) },
      { type: "paste", block: [["Won", "1"], ["Lost", "2"], ["Lead", "3", "extra"]] },
    );
    expect(text(next)).toBe(
      "name,stage,value\nElena Petrova,Proposal,9200\nFarah Siddiqui,Lead,3600\nGus Whitman,Won,1\n,Lost,2\n,Lead,3,extra\n",
    );
    expect(next.selection).toEqual({ anchor: { row: 3, column: 1 }, focus: { row: 5, column: 3 } });
    expect(text(run(next, { type: "undo" }))).toBe(TEXT);
  });

  it("fills a range with one pasted cell", () => {
    const next = run(
      table(),
      { type: "select", selection: { anchor: { row: 1, column: 1 }, focus: { row: 3, column: 1 } } },
      { type: "paste", block: [["Won"]] },
    );
    expect(rangeCells(next, { top: 1, left: 1, bottom: 3, right: 1 })).toEqual([["Won"], ["Won"], ["Won"]]);
  });

  it("inserts, duplicates and deletes rows", () => {
    let state = run(table(), { type: "select", selection: single({ row: 2, column: 1 }) });
    state = run(state, { type: "insertRow", row: 2, where: "above" });
    expect(text(state).split("\n")[2]).toBe(",,");
    expect(state.selection).toEqual(single({ row: 2, column: 1 }));
    state = run(table(), { type: "insertRow", row: 2, where: "below" });
    expect(text(state).split("\n")[3]).toBe(",,");
    state = run(table(), { type: "duplicateRow", row: 1 });
    expect(text(state).split("\n").slice(1, 3)).toEqual(["Elena Petrova,Proposal,9200", "Elena Petrova,Proposal,9200"]);
    state = run(table(), { type: "deleteRow", row: 1 });
    expect(text(state)).toBe("name,stage,value\nFarah Siddiqui,Lead,3600\nGus Whitman,Qualified,15000\n");
    state = run(table(), { type: "appendRow" });
    expect(text(state).endsWith("15000\n,,\n")).toBe(true);
    expect(state.selection).toEqual(single({ row: 4, column: 0 }));
  });

  it("inserts and deletes columns", () => {
    expect(text(run(table(), { type: "insertColumn", column: 3 })).split("\n")[0]).toBe("name,stage,value,");
    expect(text(run(table(), { type: "deleteColumn", column: 0 })).split("\n")[1]).toBe("Proposal,9200");
  });

  it("sorts only the view from the column menu, and edits land on the right rows", () => {
    const start = table();
    const sorted = run(start, { type: "sortView", sort: { column: 2, direction: "desc" } });
    expect(sorted.doc).toBe(start.doc);
    expect(sorted.past).toEqual([]);
    expect(text(sorted)).toBe(TEXT);
    expect([1, 2, 3].map((row) => rowCells(sorted, row)?.[0])).toEqual(["Gus Whitman", "Elena Petrova", "Farah Siddiqui"]);
    // View row 1 is Gus, the file's row 3.
    expect(fileRow(sorted, 1)).toBe(3);
    expect(viewRow(sorted, 3)).toBe(1);
    const edited = run(sorted, { type: "set", edits: [{ row: 1, column: 1, value: "Won" }] });
    expect(text(edited)).toBe(TEXT.replace("Gus Whitman,Qualified", "Gus Whitman,Won"));
    // Rows inserted and deleted in a sorted view stay where they show.
    const inserted = run(sorted, { type: "insertRow", row: 1, where: "below" });
    expect(rowCells(inserted, 2)).toEqual(["", "", ""]);
    expect(rowCells(inserted, 3)?.[0]).toBe("Elena Petrova");
    expect(text(inserted)).toBe("name,stage,value\nElena Petrova,Proposal,9200\nFarah Siddiqui,Lead,3600\nGus Whitman,Qualified,15000\n,,\n");
    const deleted = run(sorted, { type: "deleteRow", row: 2 });
    expect([1, 2].map((row) => rowCells(deleted, row)?.[0])).toEqual(["Gus Whitman", "Farah Siddiqui"]);
    // Back to the file's order.
    expect(run(sorted, { type: "sortView", sort: null }).order).toBeNull();
  });

  it("pastes past the end of a sorted view onto new rows at the end of the file", () => {
    const sorted = run(
      table(),
      { type: "sortView", sort: { column: 2, direction: "desc" } },
      { type: "select", selection: single({ row: 3, column: 0 }) },
      { type: "paste", block: [["a"], ["b"]] },
    );
    expect(rowCells(sorted, 3)?.[0]).toBe("a");
    expect(rowCells(sorted, 4)?.[0]).toBe("b");
    expect(text(sorted).endsWith("\nb,,\n")).toBe(true);
  });

  it("sorts the file, keeping the header row first", () => {
    const next = run(table(), { type: "sortFile", sort: { column: 0, direction: "desc" } });
    expect(text(next)).toBe("name,stage,value\nGus Whitman,Qualified,15000\nFarah Siddiqui,Lead,3600\nElena Petrova,Proposal,9200\n");
    expect(text(run(next, { type: "undo" }))).toBe(TEXT);
  });

  it("reloads an outside change, keeping the selection where it still fits and dropping the history", () => {
    const edited = run(
      table(),
      { type: "set", edits: [{ row: 1, column: 0, value: "x" }] },
      { type: "select", selection: single({ row: 3, column: 2 }) },
    );
    const reloaded = run(edited, { type: "reload", doc: readSheet("name,stage\nOnly One,Lead\n", ",") });
    expect(reloaded.selection).toEqual(single({ row: 1, column: 1 }));
    expect(reloaded.past).toEqual([]);
    expect(run(reloaded, { type: "undo" })).toBe(reloaded);
  });

  it("keeps fewer undo steps for big files", () => {
    expect(historyLimit(30)).toBe(100);
    expect(historyLimit(50_000)).toBe(40);
    expect(historyLimit(1_000_000)).toBe(10);
  });
});
