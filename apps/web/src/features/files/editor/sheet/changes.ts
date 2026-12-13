import type { SheetChanges } from "../../diff";
import type { Cell } from "../sheet-keys";

/*
 * An agent's changed cells in a table (First Light, "Chat + CSV"): which columns carry the
 * agent's face in their header, the changed cells in the order the footer steps through them,
 * and the footer's words ("18 rows · 5 columns", "3 changes").
 */

/** The columns with a changed cell: their header carries the agent's face. */
export function changedColumns(changes: SheetChanges | null | undefined): Set<number> {
  const columns = new Set<number>();
  for (const key of changes?.cells ?? []) columns.add(Number(key.split(":")[1]));
  return columns;
}

/**
 * The changed cells as the table shows them, top to bottom and left to right. Changes are by
 * file row; `viewRow` maps one to its row in a sorted view.
 */
export function changedCellsInView(changes: SheetChanges | null | undefined, viewRow: (file: number) => number = (file) => file): Cell[] {
  const cells: Cell[] = [];
  for (const key of changes?.cells ?? []) {
    const [row, column] = key.split(":").map(Number) as [number, number];
    cells.push({ row: viewRow(row), column });
  }
  return cells.sort((a, b) => a.row - b.row || a.column - b.column);
}

/**
 * The changed cell after `from` (or before it, going back), round the end to the start. With no
 * cell selected, the first (or the last). Null when nothing changed in a cell.
 */
export function stepChange(cells: readonly Cell[], from: Cell | null, direction: 1 | -1): Cell | null {
  if (cells.length === 0) return null;
  if (!from) return direction === 1 ? cells[0]! : cells[cells.length - 1]!;
  const order = (cell: Cell) => cell.row - from.row || cell.column - from.column;
  if (direction === 1) return cells.find((cell) => order(cell) > 0) ?? cells[0]!;
  for (let index = cells.length - 1; index >= 0; index--) if (order(cells[index]!) < 0) return cells[index]!;
  return cells[cells.length - 1]!;
}

const count = (value: number, one: string, many: string) => `${value.toLocaleString("en-US")} ${value === 1 ? one : many}`;

/** The footer's size: the rows under the header and the columns, "18 rows · 5 columns". */
export function sizeLabel(rowCount: number, columnCount: number): { rows: string; columns: string } {
  return { rows: count(Math.max(0, rowCount - 1), "row", "rows"), columns: count(columnCount, "column", "columns") };
}

/** "1 change", "3 changes". */
export function changeCountLabel(changes: number): string {
  return count(changes, "change", "changes");
}
