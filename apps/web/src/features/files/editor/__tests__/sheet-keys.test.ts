import { describe, expect, it } from "vitest";
import { moveCell, tableCommand, type KeyPress } from "../sheet-keys";

const size = { rows: 30, columns: 5 };

describe("moveCell", () => {
  it("selects the first cell on the first move key", () => {
    expect(moveCell(null, "ArrowDown", size)).toEqual({ row: 0, column: 0 });
    expect(moveCell(null, "End", size)).toEqual({ row: 0, column: 0 });
  });

  it("steps one cell with the arrows, and stops at the edges", () => {
    expect(moveCell({ row: 3, column: 2 }, "ArrowDown", size)).toEqual({ row: 4, column: 2 });
    expect(moveCell({ row: 3, column: 2 }, "ArrowRight", size)).toEqual({ row: 3, column: 3 });
    expect(moveCell({ row: 0, column: 0 }, "ArrowUp", size)).toEqual({ row: 0, column: 0 });
    expect(moveCell({ row: 29, column: 4 }, "ArrowRight", size)).toEqual({ row: 29, column: 4 });
  });

  it("jumps to the edge with ⌘ or Ctrl, and to the corners with Home and End", () => {
    expect(moveCell({ row: 3, column: 2 }, "ArrowDown", size, { jump: true })).toEqual({ row: 29, column: 2 });
    expect(moveCell({ row: 3, column: 2 }, "ArrowLeft", size, { jump: true })).toEqual({ row: 3, column: 0 });
    expect(moveCell({ row: 3, column: 2 }, "Home", size)).toEqual({ row: 3, column: 0 });
    expect(moveCell({ row: 3, column: 2 }, "End", size)).toEqual({ row: 3, column: 4 });
    expect(moveCell({ row: 3, column: 2 }, "End", size, { jump: true })).toEqual({ row: 29, column: 4 });
    expect(moveCell({ row: 3, column: 2 }, "Home", size, { jump: true })).toEqual({ row: 0, column: 0 });
  });

  it("moves a page with Page Up and Down", () => {
    expect(moveCell({ row: 3, column: 1 }, "PageDown", size, { page: 10 })).toEqual({ row: 13, column: 1 });
    expect(moveCell({ row: 3, column: 1 }, "PageUp", size, { page: 10 })).toEqual({ row: 0, column: 1 });
  });

  it("ignores other keys and empty sheets, and pulls a stale cell back into the sheet", () => {
    expect(moveCell({ row: 1, column: 1 }, "Enter", size)).toBeNull();
    expect(moveCell(null, "ArrowDown", { rows: 0, columns: 0 })).toBeNull();
    expect(moveCell({ row: 99, column: 9 }, "ArrowUp", size)).toEqual({ row: 28, column: 4 });
  });
});

describe("tableCommand", () => {
  const press = (key: string, modifiers: Partial<Omit<KeyPress, "key">> = {}): KeyPress => ({
    key,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...modifiers,
  });

  it("moves, jumps with ⌘ and stretches the selection with ⇧", () => {
    expect(tableCommand(press("ArrowDown"), "mac")).toEqual({ kind: "move", key: "ArrowDown", jump: false, extend: false });
    expect(tableCommand(press("ArrowUp", { metaKey: true }), "mac")).toEqual({ kind: "move", key: "ArrowUp", jump: true, extend: false });
    expect(tableCommand(press("ArrowRight", { shiftKey: true }), "mac")).toEqual({ kind: "move", key: "ArrowRight", jump: false, extend: true });
    expect(tableCommand(press("ArrowDown", { ctrlKey: true }), "other")).toMatchObject({ jump: true });
    // Ctrl on a Mac isn't the table's.
    expect(tableCommand(press("ArrowDown", { ctrlKey: true }), "mac")).toBeNull();
  });

  it("edits on Enter and F2, types over on a character, and clears on Delete or Backspace", () => {
    expect(tableCommand(press("Enter"), "mac")).toEqual({ kind: "edit" });
    expect(tableCommand(press("F2"), "mac")).toEqual({ kind: "edit" });
    expect(tableCommand(press("M"), "mac")).toEqual({ kind: "type" });
    expect(tableCommand(press("é"), "mac")).toEqual({ kind: "type" });
    expect(tableCommand(press(" "), "mac")).toEqual({ kind: "type" });
    expect(tableCommand(press("π", { altKey: true }), "mac")).toEqual({ kind: "type" });
    expect(tableCommand(press("Process"), "mac")).toEqual({ kind: "type" });
    expect(tableCommand(press("Delete"), "mac")).toEqual({ kind: "clear" });
    expect(tableCommand(press("Backspace"), "mac")).toEqual({ kind: "clear" });
    expect(tableCommand(press("Shift", { shiftKey: true }), "mac")).toBeNull();
  });

  it("moves across with Tab and ⇧Tab", () => {
    expect(tableCommand(press("Tab"), "mac")).toEqual({ kind: "tab", back: false });
    expect(tableCommand(press("Tab", { shiftKey: true }), "mac")).toEqual({ kind: "tab", back: true });
  });

  it("undoes, redoes, duplicates, selects all and saves with ⌘ (Ctrl elsewhere)", () => {
    expect(tableCommand(press("z", { metaKey: true }), "mac")).toEqual({ kind: "undo" });
    expect(tableCommand(press("z", { metaKey: true, shiftKey: true }), "mac")).toEqual({ kind: "redo" });
    expect(tableCommand(press("Z", { metaKey: true, shiftKey: true }), "mac")).toEqual({ kind: "redo" });
    expect(tableCommand(press("y", { ctrlKey: true }), "other")).toEqual({ kind: "redo" });
    expect(tableCommand(press("d", { metaKey: true }), "mac")).toEqual({ kind: "duplicate" });
    expect(tableCommand(press("a", { metaKey: true }), "mac")).toEqual({ kind: "selectAll" });
    expect(tableCommand(press("s", { ctrlKey: true }), "other")).toEqual({ kind: "save" });
    // Copy and paste come as clipboard events.
    expect(tableCommand(press("c", { metaKey: true }), "mac")).toBeNull();
    expect(tableCommand(press("v", { metaKey: true }), "mac")).toBeNull();
  });
});
