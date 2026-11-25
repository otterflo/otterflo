import {
  cellValue,
  columnCount,
  deleteColumn,
  deleteRows,
  duplicateRow,
  insertColumn,
  insertRows,
  reorderRows,
  setCells,
  sortedOrder,
  type CellEdit,
  type SheetDoc,
  type SortDirection,
} from "./document";
import { clampSelection, rangeOf, single, type Range, type Selection } from "./selection";

/*
 * The editable table's state (W67, W68a, W68b): the file's rows, how they show, what's selected,
 * and the table's own undo history (separate from the file's versions).
 *
 * Cells and rows in actions are in view coordinates: the row as it shows. Sorting from the column
 * menu sorts only the view (the founder's default), so view row r is file row `order[r]`; the
 * header row stays first. "Sort the file…" rewrites the file in that order instead.
 */

export interface ViewSort {
  column: number;
  direction: SortDirection;
}

interface Snapshot {
  doc: SheetDoc;
  order: readonly number[] | null;
  sort: ViewSort | null;
  selection: Selection | null;
}

export interface TableState extends Snapshot {
  past: readonly Snapshot[];
  future: readonly Snapshot[];
}

export type TableAction =
  | { type: "select"; selection: Selection | null }
  /** Sets cells, then selects `select` when given. */
  | { type: "set"; edits: readonly CellEdit[]; select?: Selection }
  /** Empties every cell in the range. */
  | { type: "clear"; range: Range }
  /** A block from the clipboard at the selection's top left; one cell fills the whole selection. */
  | { type: "paste"; block: readonly (readonly string[])[] }
  | { type: "insertRow"; row: number; where: "above" | "below" }
  | { type: "appendRow" }
  | { type: "duplicateRow"; row: number }
  | { type: "deleteRow"; row: number }
  | { type: "insertColumn"; column: number }
  | { type: "deleteColumn"; column: number }
  | { type: "sortView"; sort: ViewSort | null }
  | { type: "sortFile"; sort: ViewSort }
  | { type: "undo" }
  | { type: "redo" }
  /** The file changed outside the table (an agent's save, "Show theirs", a rewind). */
  | { type: "reload"; doc: SheetDoc };

/** How much history to keep: fewer steps for big files, as each step holds the row list. */
export function historyLimit(rows: number): number {
  return Math.max(10, Math.min(100, Math.floor(2_000_000 / Math.max(rows, 1))));
}

export function initialTable(doc: SheetDoc): TableState {
  return { doc, order: null, sort: null, selection: null, past: [], future: [] };
}

export function viewRowCount(state: Pick<TableState, "doc">): number {
  return state.doc.rows.length;
}

/** The file row that shows at view row `row`. Rows past the end map past the end. */
export function fileRow(state: Pick<TableState, "doc" | "order">, row: number): number {
  const { order, doc } = state;
  if (!order) return row;
  return row < order.length ? order[row]! : doc.rows.length + (row - order.length);
}

/** The view row that shows file row `row`. */
export function viewRow(state: Pick<TableState, "order">, row: number): number {
  return state.order ? state.order.indexOf(row) : row;
}

/** The cells of a view row. */
export function rowCells(state: Pick<TableState, "doc" | "order">, row: number): readonly string[] | undefined {
  return state.doc.rows[fileRow(state, row)]?.cells;
}

function snapshot(state: TableState): Snapshot {
  return { doc: state.doc, order: state.order, sort: state.sort, selection: state.selection };
}

/** A change to the file: remembered for undo, unless nothing changed. */
function commit(state: TableState, next: Snapshot): TableState {
  if (next.doc === state.doc) return { ...state, selection: next.selection };
  const past = [...state.past, snapshot(state)];
  const limit = historyLimit(next.doc.rows.length);
  return { ...next, past: past.length > limit ? past.slice(past.length - limit) : past, future: [] };
}

/** View rows → file rows for edits, growing the view order when edits add rows at the end. */
function toFile(state: TableState, edits: readonly CellEdit[]): { edits: CellEdit[]; order: readonly number[] | null } {
  const mapped = edits.map((edit) => ({ ...edit, row: fileRow(state, edit.row) }));
  if (!state.order) return { edits: mapped, order: null };
  let last = state.doc.rows.length - 1;
  for (const edit of mapped) if (edit.value !== "") last = Math.max(last, edit.row);
  const order = [...state.order];
  for (let row = state.doc.rows.length; row <= last; row++) order.push(row);
  return { edits: mapped, order };
}

/** After inserting a file row at `at`, shown at view row `shownAt`. */
function orderWithInsert(order: readonly number[] | null, at: number, shownAt: number): number[] | null {
  if (!order) return null;
  const shifted = order.map((row) => (row >= at ? row + 1 : row));
  shifted.splice(shownAt, 0, at);
  return shifted;
}

/** After removing file row `at`, shown at view row `shownAt`. */
function orderWithDelete(order: readonly number[] | null, at: number, shownAt: number): number[] | null {
  if (!order) return null;
  const rest = order.filter((_, index) => index !== shownAt);
  return rest.map((row) => (row > at ? row - 1 : row));
}

function size(doc: SheetDoc) {
  return { rows: doc.rows.length, columns: Math.max(1, columnCount(doc)) };
}

export function tableReducer(state: TableState, action: TableAction): TableState {
  switch (action.type) {
    case "select":
      return { ...state, selection: action.selection };

    case "set": {
      const { edits, order } = toFile(state, action.edits);
      const doc = setCells(state.doc, edits);
      return commit(state, { doc, order: doc === state.doc ? state.order : order, sort: state.sort, selection: action.select ?? state.selection });
    }

    case "clear": {
      const { top, left, bottom, right } = action.range;
      const edits: CellEdit[] = [];
      for (let row = top; row <= Math.min(bottom, state.doc.rows.length - 1); row++) {
        for (let column = left; column <= right; column++) edits.push({ row, column, value: "" });
      }
      return tableReducer(state, { type: "set", edits });
    }

    case "paste": {
      const block = action.block;
      if (block.length === 0 || !state.selection) return state;
      const range = rangeOf(state.selection);
      const edits: CellEdit[] = [];
      let select: Selection;
      if (block.length === 1 && block[0]!.length === 1) {
        // One cell fills the selection.
        const value = block[0]![0]!;
        for (let row = range.top; row <= range.bottom; row++) {
          for (let column = range.left; column <= range.right; column++) edits.push({ row, column, value });
        }
        select = { anchor: { row: range.top, column: range.left }, focus: { row: range.bottom, column: range.right } };
      } else {
        let columns = 1;
        block.forEach((cells, i) => {
          columns = Math.max(columns, cells.length);
          cells.forEach((value, j) => edits.push({ row: range.top + i, column: range.left + j, value }));
        });
        select = {
          anchor: { row: range.top, column: range.left },
          focus: { row: range.top + block.length - 1, column: range.left + columns - 1 },
        };
      }
      return tableReducer(state, { type: "set", edits, select });
    }

    case "insertRow": {
      const at = action.where === "above" ? fileRow(state, action.row) : fileRow(state, action.row) + 1;
      const shownAt = action.where === "above" ? action.row : action.row + 1;
      const doc = insertRows(state.doc, Math.min(at, state.doc.rows.length));
      const column = state.selection?.anchor.column ?? 0;
      return commit(state, {
        doc,
        order: orderWithInsert(state.order, Math.min(at, state.doc.rows.length), shownAt),
        sort: state.sort,
        selection: single({ row: shownAt, column }),
      });
    }

    case "appendRow": {
      const doc = insertRows(state.doc, state.doc.rows.length);
      const last = doc.rows.length - 1;
      return commit(state, {
        doc,
        order: state.order ? [...state.order, last] : null,
        sort: state.sort,
        selection: single({ row: last, column: 0 }),
      });
    }

    case "duplicateRow": {
      const from = fileRow(state, action.row);
      const doc = duplicateRow(state.doc, from);
      const column = state.selection?.anchor.column ?? 0;
      return commit(state, {
        doc,
        order: orderWithInsert(state.order, from + 1, action.row + 1),
        sort: state.sort,
        selection: single({ row: action.row + 1, column }),
      });
    }

    case "deleteRow": {
      const at = fileRow(state, action.row);
      const doc = deleteRows(state.doc, [at]);
      const column = state.selection?.anchor.column ?? 0;
      return commit(state, {
        doc,
        order: orderWithDelete(state.order, at, action.row),
        sort: state.sort,
        selection: clampSelection(single({ row: action.row, column }), size(doc)),
      });
    }

    case "insertColumn": {
      const doc = insertColumn(state.doc, action.column);
      const row = state.selection?.anchor.row ?? 0;
      const sort = state.sort && state.sort.column >= action.column ? { ...state.sort, column: state.sort.column + 1 } : state.sort;
      return commit(state, { doc, order: state.order, sort, selection: single({ row, column: action.column }) });
    }

    case "deleteColumn": {
      const doc = deleteColumn(state.doc, action.column);
      const row = state.selection?.anchor.row ?? 0;
      // The rows stay where they show. Sorted by the deleted column, the view keeps its order
      // but no longer names a column.
      const sort =
        !state.sort || state.sort.column === action.column
          ? null
          : state.sort.column > action.column
            ? { ...state.sort, column: state.sort.column - 1 }
            : state.sort;
      return commit(state, {
        doc,
        order: state.order,
        sort,
        selection: clampSelection(single({ row, column: action.column }), size(doc)),
      });
    }

    case "sortView": {
      const order = action.sort ? sortedOrder(state.doc, action.sort.column, action.sort.direction) : null;
      const anchor = state.selection?.anchor;
      // The selected cell follows its row.
      const selection = anchor
        ? single({ row: viewRow({ order }, fileRow(state, anchor.row)), column: anchor.column })
        : state.selection;
      return { ...state, order, sort: action.sort, selection };
    }

    case "sortFile": {
      const order = sortedOrder(state.doc, action.sort.column, action.sort.direction);
      const doc = reorderRows(state.doc, order);
      return commit(state, { doc, order: null, sort: null, selection: state.selection });
    }

    case "undo": {
      const previous = state.past[state.past.length - 1];
      if (!previous) return state;
      return { ...previous, past: state.past.slice(0, -1), future: [snapshot(state), ...state.future] };
    }

    case "redo": {
      const next = state.future[0];
      if (!next) return state;
      return { ...next, past: [...state.past, snapshot(state)], future: state.future.slice(1) };
    }

    case "reload": {
      // The history goes: undoing past someone else's save would quietly drop it.
      const doc = action.doc;
      const sort = state.sort && state.sort.column < Math.max(1, columnCount(doc)) ? state.sort : null;
      const order = sort ? sortedOrder(doc, sort.column, sort.direction) : null;
      return { doc, order, sort, selection: clampSelection(state.selection, size(doc)), past: [], future: [] };
    }
  }
}

/** The cells of a view range, for copying. Cells past a row's end are empty. */
export function rangeCells(state: Pick<TableState, "doc" | "order">, range: Range): string[][] {
  const cells: string[][] = [];
  for (let row = range.top; row <= range.bottom; row++) {
    const file = fileRow(state, row);
    const line: string[] = [];
    for (let column = range.left; column <= range.right; column++) line.push(cellValue(state.doc, file, column));
    cells.push(line);
  }
  return cells;
}

