import { describe, expect, it } from "vitest";
import { diffSheet } from "../../../diff";
import { changeCountLabel, changedCellsInView, changedColumns, sizeLabel, stepChange } from "../changes";

// Inventory.csv before and after the agent filled in three reorder quantities (First Light, "Chat + CSV").
const before = [
  ["SKU", "Item", "On hand", "Reorder"],
  ["DN-01", "Dinner plate", "16", "0"],
  ["DN-02", "Dinner plate", "56", "0"],
  ["PA-02", "Pasta bowl", "24", "0"],
  ["SR-03", "Serving platter", "28", "0"],
];
const after = [
  ["SKU", "Item", "On hand", "Reorder"],
  ["DN-01", "Dinner plate", "16", "24"],
  ["DN-02", "Dinner plate", "56", "0"],
  ["PA-02", "Pasta bowl", "24", "16"],
  ["SR-03", "Serving platter", "28", "12"],
];

describe("an agent's changes in a table", () => {
  const changes = diffSheet(before, after);

  it("marks the columns with a changed cell", () => {
    expect([...changedColumns(changes)]).toEqual([3]);
    expect(changedColumns(diffSheet(before, [...after.slice(0, 2), ["DN-02", "Side plate", "56", "0"], ...after.slice(3)]))).toEqual(new Set([1, 3]));
    expect(changedColumns(null).size).toBe(0);
  });

  it("lists the changed cells top to bottom, left to right, as a sorted view shows them", () => {
    expect(changedCellsInView(changes)).toEqual([
      { row: 1, column: 3 },
      { row: 3, column: 3 },
      { row: 4, column: 3 },
    ]);
    // A view sorted Z to A: file rows 1–4 show as rows 4–1.
    expect(changedCellsInView(changes, (file) => (file === 0 ? 0 : 5 - file))).toEqual([
      { row: 1, column: 3 },
      { row: 2, column: 3 },
      { row: 4, column: 3 },
    ]);
  });

  it("steps to the next changed cell after the selected one, round the end", () => {
    const cells = changedCellsInView(changes);
    expect(stepChange(cells, null, 1)).toEqual({ row: 1, column: 3 });
    expect(stepChange(cells, null, -1)).toEqual({ row: 4, column: 3 });
    expect(stepChange(cells, { row: 1, column: 3 }, 1)).toEqual({ row: 3, column: 3 });
    // From a cell that didn't change: the next one after it.
    expect(stepChange(cells, { row: 2, column: 0 }, 1)).toEqual({ row: 3, column: 3 });
    expect(stepChange(cells, { row: 4, column: 3 }, 1)).toEqual({ row: 1, column: 3 });
    expect(stepChange(cells, { row: 3, column: 3 }, -1)).toEqual({ row: 1, column: 3 });
    expect(stepChange(cells, { row: 1, column: 3 }, -1)).toEqual({ row: 4, column: 3 });
    expect(stepChange([], { row: 1, column: 1 }, 1)).toBeNull();
  });

  it("counts the changes, rows taken out included", () => {
    expect(changes.count).toBe(3);
    expect(changeCountLabel(changes.count)).toBe("3 changes");
    expect(changeCountLabel(1)).toBe("1 change");
    expect(diffSheet(before, after.slice(0, 4)).count).toBe(3);
  });

  it("says the table's size without the header row", () => {
    expect(sizeLabel(19, 5)).toEqual({ rows: "18 rows", columns: "5 columns" });
    expect(sizeLabel(2, 1)).toEqual({ rows: "1 row", columns: "1 column" });
    expect(sizeLabel(0, 1)).toEqual({ rows: "0 rows", columns: "1 column" });
    expect(sizeLabel(50_001, 12).rows).toBe("50,000 rows");
  });
});
