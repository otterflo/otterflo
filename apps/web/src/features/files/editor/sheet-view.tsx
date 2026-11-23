import { memo, useId, useMemo, useState } from "react";
import { HugeiconsIcon, MagicWand01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { columnLetter } from "../delimited";
import type { SheetChanges } from "../diff";
import { moveCell } from "./sheet-keys";

/*
 * A sheet (W05): a formula bar, column letters on the sidebar grey, 28px rows with row numbers,
 * the first row in semibold. Cells an agent changed are on the agent tint, and their column
 * header carries the wand. The selected cell has a 2px indigo outline.
 *
 * Keys: Tab reaches the grid, and the selected cell moves with the arrows, Home, End and
 * Page Up or Down (⌘ or Ctrl jumps to the edge), as in a spreadsheet.
 */

const MAX_ROWS = 1_000;
const MIN_ROWS = 30;
const NUMERIC = /^[-+]?(\d[\d,]*\.?\d*|\.\d+)(%|e[-+]?\d+)?$/i;

/** Wide enough for the longest of the first 200 cells: about 7.5px a character at 13px, 8px in the bold first row, plus padding. */
function columnWidth(rows: readonly (readonly string[])[], column: number, marked: boolean): number {
  let width = 0;
  for (let row = 0; row < Math.min(rows.length, 200); row++) {
    const length = (rows[row]?.[column] ?? "").length;
    width = Math.max(width, length * (row === 0 ? 8.2 : 7.6));
  }
  // The changed column's header also holds the 16px wand.
  return Math.round(Math.min(280, Math.max(60, width + 24 + (marked ? 22 : 0))));
}

export const SheetView = memo(function SheetView({
  rows,
  changes,
}: {
  rows: readonly (readonly string[])[];
  changes?: SheetChanges | null;
}) {
  const [selected, setSelected] = useState<{ row: number; column: number } | null>(null);
  const gridId = useId();
  const cellId = (row: number, column: number) => `${gridId}-${row}-${column}`;
  const columns = Math.max(1, ...rows.slice(0, MAX_ROWS).map((row) => row.length));
  const changedColumns = useMemo(() => {
    const set = new Set<number>();
    for (const key of changes?.cells ?? []) set.add(Number(key.split(":")[1]));
    return set;
  }, [changes]);
  const widths = useMemo(
    () => Array.from({ length: columns }, (_, column) => columnWidth(rows, column, changedColumns.has(column))),
    [rows, columns, changedColumns],
  );
  const hunkRows = useMemo(() => new Map((changes?.hunks ?? []).map((hunk, index) => [hunk.row, index])), [changes]);

  const shown = rows.length > MAX_ROWS ? rows.slice(0, MAX_ROWS) : rows;
  const total = Math.max(shown.length, MIN_ROWS);
  const template = `32px minmax(${widths[0]}px, 1fr) ${widths
    .slice(1)
    .map((width) => `${width}px`)
    .join(" ")}`;
  const value = selected ? (rows[selected.row]?.[selected.column] ?? "") : "";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-7 shrink-0 items-center border-y border-border">
        <div className="flex h-full w-12 shrink-0 items-center justify-center border-r border-border text-xs font-semibold">
          {selected ? `${columnLetter(selected.column)}${selected.row + 1}` : ""}
        </div>
        <span className="pr-2 pl-2.5 text-xs text-muted-foreground italic">fx</span>
        <span className="min-w-0 flex-1 truncate font-mono text-xs whitespace-pre">{value}</span>
      </div>
      <div
        className="min-h-0 flex-1 overflow-auto text-sm"
        role="grid"
        tabIndex={0}
        aria-label="Sheet"
        aria-rowcount={shown.length}
        aria-colcount={columns}
        aria-activedescendant={selected ? cellId(selected.row, selected.column) : undefined}
        onFocus={(event) => {
          // Reached with the keyboard: start on the first cell, so focus shows.
          const keyboard = event.target === event.currentTarget && event.currentTarget.matches(":focus-visible");
          if (keyboard && !selected && shown.length > 0) setSelected({ row: 0, column: 0 });
        }}
        onKeyDown={(event) => {
          if (event.altKey || event.shiftKey) return;
          const next = moveCell(selected, event.key, { rows: shown.length, columns }, { jump: event.metaKey || event.ctrlKey });
          if (!next) return;
          event.preventDefault();
          setSelected(next);
          const grid = event.currentTarget;
          requestAnimationFrame(() =>
            grid.ownerDocument.getElementById(cellId(next.row, next.column))?.scrollIntoView({ block: "nearest", inline: "nearest" }),
          );
        }}
      >
        <div className="grid min-w-fit" style={{ gridTemplateColumns: template }}>
          <div className="sticky top-0 z-10 col-span-full grid h-[22px] grid-cols-subgrid border-b border-border bg-sidebar text-xs text-muted-foreground">
            <span className="sticky left-0 border-r border-border bg-sidebar" />
            {widths.map((_, column) => (
              <span key={column} className="flex items-center justify-center border-r border-border last:border-r-0">
                {columnLetter(column)}
              </span>
            ))}
          </div>
          {Array.from({ length: total }, (_, row) => {
            const cells = shown[row];
            const rowSelected = selected?.row === row;
            return (
              <div
                key={row}
                role="row"
                data-hunk-index={hunkRows.get(row)}
                className="col-span-full grid h-7 scroll-my-16 grid-cols-subgrid border-b border-border"
              >
                <span
                  className={cn(
                    "sticky left-0 flex items-center justify-center border-r border-border bg-sidebar text-xs text-muted-foreground",
                    rowSelected && "bg-tint font-semibold text-tint-foreground",
                  )}
                >
                  {row + 1}
                </span>
                {widths.map((_, column) => {
                  const text = cells?.[column] ?? "";
                  const changed = changes?.cells.has(`${row}:${column}`) ?? false;
                  const isSelected = rowSelected && selected?.column === column;
                  const header = row === 0 && cells !== undefined;
                  const numeric = !header && NUMERIC.test(text.trim());
                  return (
                    <span
                      key={column}
                      id={cells ? cellId(row, column) : undefined}
                      role="gridcell"
                      aria-selected={isSelected}
                      onClick={cells ? () => setSelected({ row, column }) : undefined}
                      className={cn(
                        // Scrolled to clear the sticky column letters and row numbers.
                        "flex min-w-0 scroll-mt-[22px] scroll-ml-8 items-center gap-1 border-r border-border px-2.5 last:border-r-0",
                        numeric && "justify-end",
                        header && "font-semibold",
                        changed && "bg-agent-tint",
                        header && changedColumns.has(column) && "justify-between bg-agent-tint pr-2",
                        isSelected && "outline-2 -outline-offset-2 outline-primary",
                      )}
                    >
                      <span className="truncate">{text}</span>
                      {header && changedColumns.has(column) ? (
                        <span className="flex size-4 shrink-0 items-center justify-center rounded-[4px] bg-background text-agent">
                          <HugeiconsIcon icon={MagicWand01Icon} strokeWidth={1.75} aria-label="Changed by an agent" className="size-2.5" />
                        </span>
                      ) : null}
                    </span>
                  );
                })}
              </div>
            );
          })}
        </div>
        {rows.length > MAX_ROWS ? (
          <div className="px-4 py-3 text-xs text-muted-foreground">
            Showing the first {MAX_ROWS.toLocaleString()} rows. Download the file to see the rest.
          </div>
        ) : null}
      </div>
    </div>
  );
});
