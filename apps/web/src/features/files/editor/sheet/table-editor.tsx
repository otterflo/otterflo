import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type FocusEvent, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Button } from "@otterflo/ui/components/button";
import { Kbd, useKbdPlatform } from "@otterflo/ui/components/kbd";
import { HugeiconsIcon, TaskDone01Icon, Undo02Icon } from "@otterflo/ui/lib/icons";
import { columnLetter } from "../../delimited";
import type { SheetChanges } from "../../diff";
import { moveCell, tableCommand, type Cell } from "../sheet-keys";
import { changedCellsInView, stepChange } from "./changes";
import { formatClipboard, parseClipboard } from "./clipboard";
import { cellValue, columnCount, readSheet, writeSheet, type Delimiter, type SortDirection } from "./document";
import { FormulaBar } from "./formula-bar";
import { pageRows } from "./layout";
import { cellName, isSingle, rangeOf, rangeSize, single } from "./selection";
import { SheetFooter, type SheetReview } from "./sheet-footer";
import { SheetGrid } from "./sheet-grid";
import { ColumnMenuItems, RowMenuItems } from "./table-menus";
import { fileRow, initialTable, rangeCells, rowCells, tableReducer, viewRow, type TableAction, type TableState } from "./table-state";

/*
 * A CSV or TSV file as an editable table (W67, W68a, W68b).
 *
 * Click selects; typing replaces the cell; Enter, a double-click or F2 edits it, and Esc cancels.
 * Enter commits and moves down, Tab and ⇧Tab across. The formula bar edits the same value.
 * Shift-click, dragging or ⇧ with the arrows select a range: ⌘C copies it as tab-separated text,
 * ⌘V pastes a block from Excel or Google Sheets (growing the table), Delete empties it.
 * ⌘Z and ⇧⌘Z are the table's own undo, separate from the file's versions.
 *
 * Every change reports the whole file's new text; only the rows that changed are rewritten
 * (./document). Opening a file and not changing it reports nothing.
 *
 * The footer under it says its size, and while an agent's changes wait, steps through them and
 * holds Rewind and Keep (./sheet-footer).
 */

interface Editing {
  row: number;
  column: number;
  draft: string;
  /** Typed over (the arrows leave the cell), or opened with Enter, F2 or a double-click (the arrows move the caret). */
  mode: "replace" | "edit";
}

const ARROW_MOVES: Record<string, { rows: number; columns: number }> = {
  ArrowUp: { rows: -1, columns: 0 },
  ArrowDown: { rows: 1, columns: 0 },
  ArrowLeft: { rows: 0, columns: -1 },
  ArrowRight: { rows: 0, columns: 1 },
};

export function TableEditor({
  name,
  value,
  delimiter,
  onChange,
  onSaveNow,
  changes,
  review,
}: {
  /** The file's name, for the "Sort the file…" question. */
  name: string;
  value: string;
  delimiter: Delimiter;
  onChange: (text: string) => void;
  onSaveNow: () => void;
  changes?: SheetChanges | null;
  /** The agent's changes, for the footer: shown while `changes` are. */
  review?: SheetReview | null;
}) {
  const platform = useKbdPlatform();
  const [state, setState] = useState<TableState>(() => initialTable(readSheet(value, delimiter)));
  const stateRef = useRef(state);
  // The text this table last reported, or was given: a different `value` is an outside change.
  const reported = useRef(value);
  const [editing, setEditingState] = useState<Editing | null>(null);
  const editingRef = useRef<Editing | null>(null);
  const [pasted, setPasted] = useState<{ columns: number; rows: number; at: number } | null>(null);
  const [sortingFile, setSortingFile] = useState<number | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const cellEditor = useRef<HTMLTextAreaElement>(null);
  const barEditor = useRef<HTMLTextAreaElement>(null);

  function setEditing(next: Editing | null) {
    editingRef.current = next;
    setEditingState(next);
  }

  /** Applies an action; a change to the file is reported with the file's whole new text. */
  function apply(action: TableAction): TableState {
    const previous = stateRef.current;
    const next = tableReducer(previous, action);
    if (next === previous) return previous;
    stateRef.current = next;
    setState(next);
    if (next.doc !== previous.doc) {
      const text = writeSheet(next.doc);
      reported.current = text;
      onChange(text);
    }
    return next;
  }

  // The file changed outside the table: read it again, keeping the selection where it still fits.
  useEffect(() => {
    if (value === reported.current) return;
    reported.current = value;
    const next = tableReducer(stateRef.current, { type: "reload", doc: readSheet(value, delimiter) });
    stateRef.current = next;
    setState(next);
    setPasted(null);
    const current = editingRef.current;
    if (current && current.row >= next.doc.rows.length) setEditing(null);
  }, [value, delimiter]);

  // The paste toast goes after a while.
  useEffect(() => {
    if (!pasted) return;
    const timer = setTimeout(() => setPasted(null), 6000);
    return () => clearTimeout(timer);
  }, [pasted]);

  const rowCount = state.doc.rows.length;
  const columns = Math.max(1, columnCount(state.doc));
  const { doc, order } = state;
  const row = useCallback((index: number) => rowCells({ doc, order }, index), [doc, order]);
  const toFile = useCallback((index: number) => fileRow({ doc, order }, index), [doc, order]);
  const toView = useCallback((file: number) => viewRow({ order }, file), [order]);
  const changedCells = useMemo(() => changedCellsInView(changes, toView), [changes, toView]);

  function sizeOf(table: TableState) {
    return { rows: table.doc.rows.length, columns: Math.max(1, columnCount(table.doc)) };
  }

  function textAt(cell: Cell): string {
    const table = stateRef.current;
    return cellValue(table.doc, fileRow(table, cell.row), cell.column);
  }

  function focusGrid() {
    gridRef.current?.focus({ preventScroll: true });
  }

  function startEditing(cell: Cell, mode: Editing["mode"], where: "cell" | "bar" = "cell") {
    const table = stateRef.current;
    const anchor = table.selection?.anchor;
    if (!anchor || anchor.row !== cell.row || anchor.column !== cell.column || !isSingle(table.selection!)) {
      apply({ type: "select", selection: single(cell) });
    }
    const draft = mode === "replace" ? "" : textAt(cell);
    // Drawn now, so the key that started typing lands in the cell.
    flushSync(() => setEditing({ row: cell.row, column: cell.column, draft, mode }));
    if (where === "bar") return;
    const input = cellEditor.current ?? barEditor.current;
    input?.focus({ preventScroll: true });
    if (input && mode === "edit") input.setSelectionRange(draft.length, draft.length);
  }

  /** Saves the typed value into the cell, then moves the selection when asked. */
  function commit(move?: { rows: number; columns: number }) {
    const current = editingRef.current;
    if (!current) return;
    setEditing(null);
    const cell = { row: current.row, column: current.column };
    const next = apply({ type: "set", edits: [{ ...cell, value: current.draft }] });
    if (move) {
      const size = sizeOf(next);
      apply({
        type: "select",
        selection: single({
          row: Math.min(Math.max(cell.row + move.rows, 0), size.rows - 1),
          column: Math.min(Math.max(cell.column + move.columns, 0), size.columns - 1),
        }),
      });
    }
    focusGrid();
  }

  function cancel() {
    setEditing(null);
    focusGrid();
  }

  function undo() {
    setPasted(null);
    apply({ type: "undo" });
  }

  function onGridKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget || editingRef.current) return;
    const command = tableCommand(event, platform);
    if (!command) return;
    const table = stateRef.current;
    const selection = table.selection;
    const size = sizeOf(table);
    switch (command.kind) {
      case "move": {
        const from = command.extend ? (selection?.focus ?? null) : (selection?.anchor ?? null);
        const to = moveCell(from, command.key, size, { jump: command.jump, page: pageRows(gridRef.current?.clientHeight ?? 600) });
        if (!to) return;
        event.preventDefault();
        apply({ type: "select", selection: command.extend && selection ? { anchor: selection.anchor, focus: to } : single(to) });
        return;
      }
      case "tab": {
        if (!selection) return;
        const column = selection.anchor.column + (command.back ? -1 : 1);
        // At the ends, Tab leaves the table.
        if (column < 0 || column >= size.columns) return;
        event.preventDefault();
        apply({ type: "select", selection: single({ row: selection.anchor.row, column }) });
        return;
      }
      case "edit":
        if (!selection) return;
        event.preventDefault();
        startEditing(selection.anchor, "edit");
        return;
      case "type":
        // The key itself is typed into the cell's text box, which takes focus now.
        if (selection) startEditing(selection.anchor, "replace");
        return;
      case "clear":
        if (!selection) return;
        event.preventDefault();
        apply({ type: "clear", range: rangeOf(selection) });
        return;
      case "undo":
        event.preventDefault();
        undo();
        return;
      case "redo":
        event.preventDefault();
        apply({ type: "redo" });
        return;
      case "duplicate":
        if (!selection) return;
        event.preventDefault();
        apply({ type: "duplicateRow", row: selection.anchor.row });
        return;
      case "selectAll":
        if (size.rows === 0) return;
        event.preventDefault();
        apply({ type: "select", selection: { anchor: { row: 0, column: 0 }, focus: { row: size.rows - 1, column: size.columns - 1 } } });
        return;
      case "save":
        event.preventDefault();
        onSaveNow();
        return;
      case "collapse":
        if (!selection || isSingle(selection)) return;
        event.preventDefault();
        apply({ type: "select", selection: single(selection.anchor) });
        return;
    }
  }

  function onEditorKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    const current = editingRef.current;
    if (!current || event.nativeEvent.isComposing) return;
    const mod = platform === "mac" ? event.metaKey : event.ctrlKey;
    if (event.key === "Enter") {
      event.preventDefault();
      if (event.altKey || (platform === "mac" && event.ctrlKey)) {
        // ⌥↵ puts a line break in the cell.
        const input = event.currentTarget;
        const start = input.selectionStart;
        const draft = `${current.draft.slice(0, start)}\n${current.draft.slice(input.selectionEnd)}`;
        flushSync(() => setEditing({ ...current, draft, mode: "edit" }));
        input.setSelectionRange(start + 1, start + 1);
        return;
      }
      commit(mod ? undefined : { rows: event.shiftKey ? -1 : 1, columns: 0 });
    } else if (event.key === "Tab") {
      event.preventDefault();
      commit({ rows: 0, columns: event.shiftKey ? -1 : 1 });
    } else if (event.key === "Escape") {
      event.preventDefault();
      cancel();
    } else if (mod && !event.altKey && event.key.toLowerCase() === "s") {
      event.preventDefault();
      commit();
      onSaveNow();
    } else if (current.mode === "replace" && !mod && !event.altKey && !event.shiftKey && ARROW_MOVES[event.key]) {
      event.preventDefault();
      commit(ARROW_MOVES[event.key]);
    }
  }

  function onEditorBlur(event: FocusEvent<HTMLTextAreaElement>) {
    // Moving between the cell and the formula bar keeps typing.
    if (event.relatedTarget instanceof Element && event.relatedTarget.hasAttribute("data-sheet-editor")) return;
    commit();
  }

  function onDraftChange(draft: string) {
    const current = editingRef.current;
    if (current) setEditing({ ...current, draft });
  }

  function onCopy(event: ClipboardEvent<HTMLDivElement>) {
    const table = stateRef.current;
    if (event.target !== event.currentTarget || editingRef.current || !table.selection) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", formatClipboard(rangeCells(table, rangeOf(table.selection))));
  }

  function onCut(event: ClipboardEvent<HTMLDivElement>) {
    const table = stateRef.current;
    if (event.target !== event.currentTarget || editingRef.current || !table.selection) return;
    onCopy(event);
    apply({ type: "clear", range: rangeOf(table.selection) });
  }

  function onPaste(event: ClipboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget || editingRef.current || !stateRef.current.selection) return;
    const block = parseClipboard(event.clipboardData.getData("text/plain"));
    if (block.length === 0) return;
    event.preventDefault();
    const before = stateRef.current;
    const next = apply({ type: "paste", block });
    if (next.doc !== before.doc && next.selection) setPasted({ ...rangeSize(rangeOf(next.selection)), at: Date.now() });
  }

  function addColumn() {
    const at = sizeOf(stateRef.current).columns;
    apply({ type: "insertColumn", column: at });
    startEditing({ row: 0, column: at }, "edit");
  }

  function addRow() {
    const next = apply({ type: "appendRow" });
    startEditing({ row: next.doc.rows.length - 1, column: 0 }, "edit");
  }

  /** The footer's arrows: the next (or previous) changed cell after the selected one. */
  function stepToChange(direction: 1 | -1) {
    const to = stepChange(changedCells, stateRef.current.selection?.anchor ?? null, direction);
    if (!to) return;
    apply({ type: "select", selection: single(to) });
    focusGrid();
  }

  function sortFile(direction: SortDirection) {
    if (sortingFile === null) return;
    apply({ type: "sortFile", sort: { column: sortingFile, direction } });
    setSortingFile(null);
  }

  const anchor = state.selection?.anchor ?? null;
  const editingAnchor = editing ? { row: editing.row, column: editing.column } : anchor;
  const sortingName = sortingFile === null ? "" : rowCells(state, 0)?.[sortingFile]?.trim() || columnLetter(sortingFile);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <FormulaBar
        name={editingAnchor ? cellName(editingAnchor) : ""}
        value={editing ? editing.draft : anchor ? textAt(anchor) : ""}
        editable
        editing={Boolean(editing)}
        inputRef={barEditor}
        onStartEditing={() => {
          if (anchor) startEditing(anchor, "edit", "bar");
        }}
        onChange={onDraftChange}
        onKeyDown={onEditorKeyDown}
        onBlur={onEditorBlur}
      />
      <SheetGrid
        label="Table"
        rowCount={rowCount}
        columnCount={columns}
        row={row}
        fileRow={toFile}
        viewRow={toView}
        changes={changes}
        agent={review?.agent}
        selection={state.selection}
        onSelect={(selection) => apply({ type: "select", selection })}
        gridRef={gridRef}
        onKeyDown={onGridKeyDown}
        onCopy={onCopy}
        onCut={onCut}
        onPaste={onPaste}
        editor={
          editing
            ? { row: editing.row, column: editing.column, draft: editing.draft, ref: cellEditor, onChange: onDraftChange, onKeyDown: onEditorKeyDown, onBlur: onEditorBlur }
            : null
        }
        onEditCell={(cell) => startEditing(cell, "edit")}
        onAddRow={addRow}
        onAddColumn={addColumn}
        sort={state.sort}
        columnMenu={(column) => (
          <ColumnMenuItems
            column={column}
            sort={state.sort}
            onInsert={(at) => apply({ type: "insertColumn", column: at })}
            onSort={(sort) => apply({ type: "sortView", sort })}
            onSortFile={() => setSortingFile(column)}
            onDelete={() => apply({ type: "deleteColumn", column })}
          />
        )}
        rowMenu={(index) => (
          <RowMenuItems
            onInsert={(where) => apply({ type: "insertRow", row: index, where })}
            onDuplicate={() => apply({ type: "duplicateRow", row: index })}
            onDelete={() => apply({ type: "deleteRow", row: index })}
          />
        )}
      />
      <SheetFooter
        rowCount={rowCount}
        columnCount={columns}
        review={changes ? review : null}
        steps={changedCells.length}
        onStep={stepToChange}
      />

      {pasted ? (
        <div
          role="status"
          className="absolute bottom-14 left-1/2 z-10 flex h-9 -translate-x-1/2 items-center gap-2 rounded-lg bg-popover pr-1 pl-2.5 shadow-toast"
        >
          <span className="flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-muted">
            <HugeiconsIcon icon={TaskDone01Icon} strokeWidth={1.75} aria-hidden className="size-3" />
          </span>
          <span className="text-sm font-medium whitespace-pre text-foreground">
            Pasted {pasted.columns} × {pasted.rows}
          </span>
          <span aria-hidden className="h-4 w-px shrink-0 bg-border" />
          <Button variant="ghost" size="sm" onClick={undo}>
            <HugeiconsIcon icon={Undo02Icon} strokeWidth={2} data-icon="inline-start" />
            Undo
            <Kbd variant="quiet" size="xs" keys="mod+z" aria-hidden />
          </Button>
        </div>
      ) : null}

      <AlertDialog open={sortingFile !== null} onOpenChange={(open) => (open ? null : setSortingFile(null))}>
        <AlertDialogContent finalFocus={gridRef}>
          <AlertDialogHeader>
            <AlertDialogTitle>Sort the file by “{sortingName}”?</AlertDialogTitle>
            <AlertDialogDescription>
              This rewrites {name} with its rows in order for everyone. The header row stays first.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button variant="outline" onClick={() => sortFile("desc")}>
              Sort Z→A
            </Button>
            <AlertDialogAction shortcut="mod+enter" onClick={() => sortFile("asc")}>
              Sort A→Z
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
