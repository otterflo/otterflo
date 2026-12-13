import { memo, useCallback, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { useKbdPlatform } from "@otterflo/ui/components/kbd";
import type { SheetChanges } from "../diff";
import { changedCellsInView, stepChange } from "./sheet/changes";
import { formatClipboard } from "./sheet/clipboard";
import { FormulaBar } from "./sheet/formula-bar";
import { pageRows } from "./sheet/layout";
import { cellName, rangeOf, single, isSingle, type Selection } from "./sheet/selection";
import { SheetFooter, type SheetReview } from "./sheet/sheet-footer";
import { SheetGrid } from "./sheet/sheet-grid";
import { moveCell, tableCommand } from "./sheet-keys";

/*
 * A sheet to read (W05, W69b): XLSX files, old versions, files too big to edit, and folders the
 * person can only read. The formula bar shows a lock. Cells an agent changed show their values in
 * the agent blue, their column header carries the agent's face, and the footer steps through them
 * (First Light, "Chat + CSV").
 *
 * Keys: Tab reaches the grid, and the selection moves with the arrows, Home, End and Page Up or
 * Down (⌘ or Ctrl jumps to the edge; ⇧ stretches it). ⌘C copies the selected cells.
 */

const MIN_ROWS = 30;

export const SheetView = memo(function SheetView({
  rows,
  changes,
  review,
}: {
  rows: readonly (readonly string[])[];
  changes?: SheetChanges | null;
  /** The agent's changes, for the footer: shown while `changes` are. */
  review?: SheetReview | null;
}) {
  const [selection, setSelection] = useState<Selection | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const platform = useKbdPlatform();
  const columns = useMemo(() => {
    let widest = 1;
    for (const row of rows) widest = Math.max(widest, row.length);
    return widest;
  }, [rows]);
  const row = useCallback((index: number) => rows[index], [rows]);
  const size = { rows: rows.length, columns };
  const changedCells = useMemo(() => changedCellsInView(changes), [changes]);

  function stepToChange(direction: 1 | -1) {
    const to = stepChange(changedCells, selection?.anchor ?? null, direction);
    if (!to) return;
    setSelection(single(to));
    gridRef.current?.focus({ preventScroll: true });
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return;
    const command = tableCommand(event, platform);
    if (!command) return;
    if (command.kind === "move") {
      const from = command.extend ? (selection?.focus ?? null) : (selection?.anchor ?? null);
      const page = pageRows(gridRef.current?.clientHeight ?? 600);
      const to = moveCell(from, command.key, size, { jump: command.jump, page });
      if (!to) return;
      event.preventDefault();
      setSelection(command.extend && selection ? { anchor: selection.anchor, focus: to } : single(to));
    } else if (command.kind === "selectAll" && rows.length > 0) {
      event.preventDefault();
      setSelection({ anchor: { row: 0, column: 0 }, focus: { row: rows.length - 1, column: columns - 1 } });
    } else if (command.kind === "collapse" && selection && !isSingle(selection)) {
      event.preventDefault();
      setSelection(single(selection.anchor));
    }
  }

  function onCopy(event: ClipboardEvent<HTMLDivElement>) {
    if (!selection || event.target !== event.currentTarget) return;
    const { top, left, bottom, right } = rangeOf(selection);
    const cells = rows.slice(top, bottom + 1).map((cells) => Array.from({ length: right - left + 1 }, (_, i) => cells[left + i] ?? ""));
    event.preventDefault();
    event.clipboardData.setData("text/plain", formatClipboard(cells));
  }

  const anchor = selection?.anchor;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <FormulaBar name={anchor ? cellName(anchor) : ""} value={anchor ? (rows[anchor.row]?.[anchor.column] ?? "") : ""} editable={false} />
      <SheetGrid
        label="Sheet"
        rowCount={rows.length}
        columnCount={columns}
        row={row}
        changes={changes}
        agent={review?.agent}
        selection={selection}
        onSelect={setSelection}
        gridRef={gridRef}
        onKeyDown={onKeyDown}
        onCopy={onCopy}
        minRows={MIN_ROWS}
      />
      <SheetFooter rowCount={rows.length} columnCount={columns} review={changes ? review : null} steps={changedCells.length} onStep={stepToChange} />
    </div>
  );
});
