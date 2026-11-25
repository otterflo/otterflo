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

/** The keys of a key press that the table looks at. */
export interface KeyPress {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/**
 * What a key does in a table that isn't being typed in (W69c, "Table keys"). ⌘ on a Mac is Ctrl
 * elsewhere. Copy, cut and paste aren't here: they come as clipboard events.
 */
export type TableCommand =
  /** Arrows, Home, End, Page Up and Down; ⌘ jumps to the edge, ⇧ stretches the selection. */
  | { kind: "move"; key: string; jump: boolean; extend: boolean }
  /** Tab and ⇧Tab: the next or previous cell in the row. */
  | { kind: "tab"; back: boolean }
  /** Enter and F2 edit the cell. */
  | { kind: "edit" }
  /** A character starts typing over the cell. */
  | { kind: "type" }
  /** Delete and Backspace empty the selected cells. */
  | { kind: "clear" }
  | { kind: "undo" }
  | { kind: "redo" }
  | { kind: "duplicate" }
  | { kind: "selectAll" }
  | { kind: "save" }
  /** Esc: back to one cell. */
  | { kind: "collapse" };

export function tableCommand(press: KeyPress, platform: "mac" | "other"): TableCommand | null {
  const mod = platform === "mac" ? press.metaKey : press.ctrlKey;
  // The other platform modifier (Ctrl on a Mac) isn't ours.
  const other = platform === "mac" ? press.ctrlKey : press.metaKey;
  const { key, shiftKey, altKey } = press;
  if (other) return null;
  if (MOVES.has(key) && !altKey) return { kind: "move", key, jump: mod, extend: shiftKey };
  if (mod && !altKey) {
    const letter = key.toLowerCase();
    if (letter === "z") return shiftKey ? { kind: "redo" } : { kind: "undo" };
    if (letter === "y" && platform === "other" && !shiftKey) return { kind: "redo" };
    if (letter === "d" && !shiftKey) return { kind: "duplicate" };
    if (letter === "a" && !shiftKey) return { kind: "selectAll" };
    if (letter === "s" && !shiftKey) return { kind: "save" };
    return null;
  }
  if (mod) return null;
  // A printable character, Option characters included: one code point, not a named key such as
  // "Shift". "Process" starts an input method's composition (Japanese, Chinese, Korean).
  if ([...key].length === 1 || key === "Process") return { kind: "type" };
  if (altKey) return null;
  if (key === "Tab") return { kind: "tab", back: shiftKey };
  if (key === "Enter" || key === "F2") return shiftKey && key === "Enter" ? null : { kind: "edit" };
  if (key === "Delete" || key === "Backspace") return { kind: "clear" };
  if (key === "Escape") return { kind: "collapse" };
  return null;
}
