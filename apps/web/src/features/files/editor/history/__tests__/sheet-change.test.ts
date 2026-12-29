import { describe, expect, it } from "vitest";
import { openSheet } from "@/features/changes/sheet-match";
import { isFold, sheetChange, wholeSheet, type SheetChange } from "../sheet-change";

const sheet = (text: string) => openSheet(text, ",");
const change = (before: string, after: string) => sheetChange(sheet(before), sheet(after));
const said = (result: SheetChange | null) =>
  result?.rows.map((row) =>
    isFold(row)
      ? `(${row.folded.length})`
      : `${row.change === "added" ? "+" : row.change === "removed" ? "-" : " "}${row.number ?? ""} ${row.cells.map((cell) => (typeof cell === "string" ? cell : `${cell.before}>${cell.after}`)).join("|")}`,
  );

const rows = (count: number) => Array.from({ length: count }, (_, index) => `item ${index + 1},${index + 1}`).join("\n");

describe("a change to a sheet", () => {
  it("has the old value and the new one in the cell", () => {
    const result = change("Name,Stock\nTowels,24\nMugs,60", "Name,Stock\nTowels,24\nMugs,80");
    expect(result?.head?.cells).toEqual(["Name", "Stock"]);
    expect(said(result)).toEqual([" 2 Towels|24", " 3 Mugs|60>80"]);
  });

  it("keeps a row that went where it stood, without a number", () => {
    expect(said(change("Name,Stock\nTowels,24\nMugs,60\nCaps,5", "Name,Stock\nTowels,24\nCaps,5\nBags,9"))).toEqual([" 2 Towels|24", "- Mugs|60", " 3 Caps|5", "+4 Bags|9"]);
  });

  it("folds the rows nobody changed, with a neighbor at each side of what changed", () => {
    const before = `Name,Stock\n${rows(20)}`;
    expect(said(change(before, before.replace("item 10,10", "item 10,100")))).toEqual(["(8)", " 10 item 9|9", " 11 item 10|10>100", " 12 item 11|11", "(9)"]);
  });

  it("shows a column that came, and one that went, in every row", () => {
    const result = change("Name,Color,Stock\nTowels,blue,24", "Name,Stock,Price\nTowels,24,9");
    expect(result?.columns).toEqual([null, "removed", null, "added"]);
    expect(result?.head?.cells).toEqual(["Name", "Color", "Stock", "Price"]);
    expect(said(result)).toEqual([" 2 Towels|blue|24|9"]);
  });

  it("has the old name of a column that got another", () => {
    expect(change("Name,Stock\nTowels,24", "Name,On hand\nTowels,24")?.head?.cells).toEqual(["Name", { before: "Stock", after: "On hand" }]);
  });

  it("is all new when the two have nothing in common", () => {
    expect(said(change("a,b\n1,2", "x\n9"))).toEqual(["+2 9"]);
  });

  it("is nothing when only the quotes differ", () => {
    expect(change('Name,Stock\n"Towels",24', "Name,Stock\nTowels,24")).toBeNull();
  });

  it("shows a new sheet as it is", () => {
    const whole = wholeSheet(sheet("Name,Stock\nTowels,24"));
    expect(whole.head?.cells).toEqual(["Name", "Stock"]);
    expect(said(whole)).toEqual([" 2 Towels|24"]);
    expect(wholeSheet(sheet(""))).toEqual({ head: null, columns: [], rows: [] });
  });
});
