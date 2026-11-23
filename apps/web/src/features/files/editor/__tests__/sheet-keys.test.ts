import { describe, expect, it } from "vitest";
import { moveCell } from "../sheet-keys";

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
