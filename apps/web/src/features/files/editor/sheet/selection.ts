import { columnLetter } from "../../delimited";
import type { Cell } from "../sheet-keys";

/*
 * What's selected in a table (W67, W68b): one cell, or a range from the anchor (the active cell,
 * shown in the formula bar) to the focus (the corner that shift and dragging move).
 */

export interface Selection {
  anchor: Cell;
  focus: Cell;
}

/** A rectangle of cells, inclusive at both ends. */
export interface Range {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export function single(cell: Cell): Selection {
  return { anchor: cell, focus: cell };
}

export function rangeOf(selection: Selection): Range {
  const { anchor, focus } = selection;
  return {
    top: Math.min(anchor.row, focus.row),
    left: Math.min(anchor.column, focus.column),
    bottom: Math.max(anchor.row, focus.row),
    right: Math.max(anchor.column, focus.column),
  };
}

export function isSingle(selection: Selection): boolean {
  return selection.anchor.row === selection.focus.row && selection.anchor.column === selection.focus.column;
}

export function inRange(range: Range, row: number, column: number): boolean {
  return row >= range.top && row <= range.bottom && column >= range.left && column <= range.right;
}

/** The range's size, columns by rows. */
export function rangeSize(range: Range): { columns: number; rows: number } {
  return { columns: range.right - range.left + 1, rows: range.bottom - range.top + 1 };
}

/** "B14", for the formula bar. */
export function cellName(cell: Cell): string {
  return `${columnLetter(cell.column)}${cell.row + 1}`;
}

/** Keeps a selection inside a table of this size, or null when the table is empty. */
export function clampSelection(selection: Selection | null, size: { rows: number; columns: number }): Selection | null {
  if (!selection || size.rows <= 0 || size.columns <= 0) return null;
  const clamp = (cell: Cell): Cell => ({
    row: Math.min(Math.max(cell.row, 0), size.rows - 1),
    column: Math.min(Math.max(cell.column, 0), size.columns - 1),
  });
  return { anchor: clamp(selection.anchor), focus: clamp(selection.focus) };
}

/** Every cell of a whole row, or of a whole column. */
export function rowSelection(row: number, columns: number): Selection {
  return { anchor: { row, column: 0 }, focus: { row, column: Math.max(0, columns - 1) } };
}

export function columnSelection(column: number, rows: number): Selection {
  return { anchor: { row: 0, column }, focus: { row: Math.max(0, rows - 1), column } };
}
