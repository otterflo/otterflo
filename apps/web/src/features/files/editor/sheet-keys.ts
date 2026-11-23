/** A sheet cell, by row and column, from 0. */
export interface Cell {
  row: number;
  column: number;
}

const MOVES = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"]);

/**
 * Where the selected cell goes for a key, as in a spreadsheet: the arrows step one cell, and
 * with ⌘ or Ctrl (`jump`) go to the sheet's edge; Home and End go to the ends of the row, and
 * with ⌘ or Ctrl to the first and last cell; Page Up and Down move `page` rows. With no cell
 * selected, any of them selects the first. Null when the key isn't a move.
 */
export function moveCell(
  cell: Cell | null,
  key: string,
  size: { rows: number; columns: number },
  { jump = false, page = 20 }: { jump?: boolean; page?: number } = {},
): Cell | null {
  if (!MOVES.has(key) || size.rows <= 0 || size.columns <= 0) return null;
  const lastRow = size.rows - 1;
  const lastColumn = size.columns - 1;
  if (!cell) return { row: 0, column: 0 };
  const row = Math.min(Math.max(cell.row, 0), lastRow);
  const column = Math.min(Math.max(cell.column, 0), lastColumn);
  switch (key) {
    case "ArrowUp":
      return { row: jump ? 0 : Math.max(0, row - 1), column };
    case "ArrowDown":
      return { row: jump ? lastRow : Math.min(lastRow, row + 1), column };
    case "ArrowLeft":
      return { row, column: jump ? 0 : Math.max(0, column - 1) };
    case "ArrowRight":
      return { row, column: jump ? lastColumn : Math.min(lastColumn, column + 1) };
    case "Home":
      return jump ? { row: 0, column: 0 } : { row, column: 0 };
    case "End":
      return jump ? { row: lastRow, column: lastColumn } : { row, column: lastColumn };
    case "PageUp":
      return { row: Math.max(0, row - page), column };
    default:
      return { row: Math.min(lastRow, row + page), column };
  }
}
