import type { EditorState, Transaction } from "@tiptap/pm/state";
import {
  addColumnAfter,
  addColumnBefore,
  addRowAfter,
  addRowBefore,
  deleteColumn,
  deleteRow,
  deleteTable,
  isInTable,
  selectedRect,
  tableNodeTypes,
} from "@tiptap/pm/tables";

/*
 * A page table's cell menu (table-controls.tsx): insert and delete rows and columns, or the
 * table. Markdown has one header row and no empty tables, so every change keeps that: the first
 * row is always header cells (a row added above the header, or the next row once the header goes,
 * becomes it), and deleting the last row or column deletes the table. Plain ProseMirror commands,
 * so the tests run them on an EditorState without a view.
 */

export type TableAction = "rowAbove" | "rowBelow" | "columnLeft" | "columnRight" | "deleteRow" | "deleteColumn" | "deleteTable";

type Command = (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean;

const COMMANDS: Record<Exclude<TableAction, "deleteTable">, Command> = {
  rowAbove: addRowBefore,
  rowBelow: addRowAfter,
  columnLeft: addColumnBefore,
  columnRight: addColumnAfter,
  deleteRow,
  deleteColumn,
};

/** Runs `action` on the table holding the selection. False when the selection isn't in a table. */
export function runTableAction(state: EditorState, action: TableAction, dispatch?: (tr: Transaction) => void): boolean {
  if (!isInTable(state)) return false;
  const rect = selectedRect(state);
  const everyRow = rect.top === 0 && rect.bottom >= rect.map.height;
  const everyColumn = rect.left === 0 && rect.right >= rect.map.width;
  if (action === "deleteTable" || (action === "deleteRow" && everyRow) || (action === "deleteColumn" && everyColumn)) {
    return deleteTable(state, dispatch);
  }
  let result: Transaction | null = null;
  if (!COMMANDS[action](state, (tr) => (result = tr))) return false;
  if (dispatch && result) dispatch(withOneHeaderRow(result, rect.tableStart - 1));
  return true;
}

/** The table at `tablePos` with header cells in its first row and plain cells below it. */
export function withOneHeaderRow(tr: Transaction, tablePos: number): Transaction {
  const table = tr.doc.nodeAt(tablePos);
  if (!table || table.type.spec.tableRole !== "table") return tr;
  const types = tableNodeTypes(tr.doc.type.schema);
  table.forEach((row, rowOffset, rowIndex) => {
    const want = rowIndex === 0 ? types.header_cell : types.cell;
    row.forEach((cell, cellOffset) => {
      // Same size either way, so the positions found before stay right.
      if (cell.type !== want) tr.setNodeMarkup(tablePos + 1 + rowOffset + 1 + cellOffset, want, cell.attrs, cell.marks);
    });
  });
  return tr;
}
