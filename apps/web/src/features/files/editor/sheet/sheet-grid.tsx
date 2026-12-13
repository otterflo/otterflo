import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Add01Icon, ArrowDown01Icon, HugeiconsIcon, SortingAZ01Icon, SortingZA01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentFace } from "@/lib/agents";
import type { AgentRef } from "@/lib/storage/types";
import { columnLetter } from "../../delimited";
import type { SheetChanges } from "../../diff";
import type { Cell } from "../sheet-keys";
import { changedColumns as columnsChanged } from "./changes";
import {
  ADD_COLUMN_WIDTH,
  columnLefts,
  columnWidth,
  numericColumns,
  ROW_HEIGHT,
  ROW_NUMBER_WIDTH,
  rowTop,
  scrollLeftFor,
  scrollTopFor,
  visibleRows,
} from "./layout";
import { columnSelection, inRange, isSingle, rangeOf, rowSelection, single, type Selection } from "./selection";
import type { ViewSort } from "./table-state";

/*
 * The table (W05, W67, W68a, W68b, W70b): column letters on the sidebar gray, then the header row
 * in semibold, both sticky, then 28px rows with row numbers. Only the rows in view are drawn.
 *
 * - One selected cell has a 2px blue outline; a range is tinted, with the outline round it.
 * - The cell being typed in floats a little, with a blue caret.
 * - Cells an agent changed show their values in the agent blue, semibold, over a dotted underline
 *   (no fill), and their column header carries the agent's face (First Light, "Chat + CSV").
 * - Editable tables add a menu on each header cell and row number, "+" after the last column and
 *   "+ New row" under the last row.
 */

/** The cell being typed in, and its text box's handlers. */
export interface GridEditor {
  row: number;
  column: number;
  draft: string;
  ref: Ref<HTMLTextAreaElement>;
  onChange: (draft: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onBlur: (event: FocusEvent<HTMLTextAreaElement>) => void;
}

export interface SheetGridProps {
  label: string;
  /** Rows as they show; the header row is 0. */
  rowCount: number;
  columnCount: number;
  row: (index: number) => readonly string[] | undefined;
  /** For a sorted view: the file row a view row shows, and back. Agent changes are by file row. */
  fileRow?: (index: number) => number;
  viewRow?: (file: number) => number;
  changes?: SheetChanges | null;
  /** The agent the changes are from: its face on the changed columns' headers. */
  agent?: AgentRef | null;
  selection: Selection | null;
  onSelect: (selection: Selection) => void;
  gridRef: RefObject<HTMLDivElement | null>;
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  onCopy?: (event: ClipboardEvent<HTMLDivElement>) => void;
  onCut?: (event: ClipboardEvent<HTMLDivElement>) => void;
  onPaste?: (event: ClipboardEvent<HTMLDivElement>) => void;
  /** Editable tables: */
  editor?: GridEditor | null;
  onEditCell?: (cell: Cell) => void;
  onAddRow?: () => void;
  onAddColumn?: () => void;
  /** A header cell's menu items (W68a). */
  columnMenu?: (column: number) => ReactNode;
  /** A row number's menu items (W68a). */
  rowMenu?: (row: number) => ReactNode;
  sort?: ViewSort | null;
  /** Read-only sheets show at least this many rows, like a spreadsheet. */
  minRows?: number;
}

const identity = (index: number) => index;

export function SheetGrid({
  label,
  rowCount,
  columnCount,
  row,
  fileRow = identity,
  viewRow = identity,
  changes,
  agent,
  selection,
  onSelect,
  gridRef,
  onKeyDown,
  onCopy,
  onCut,
  onPaste,
  editor,
  onEditCell,
  onAddRow,
  onAddColumn,
  columnMenu,
  rowMenu,
  sort,
  minRows = 0,
}: SheetGridProps) {
  const gridId = useId();
  const cellId = (rowIndex: number, column: number) => `${gridId}-${rowIndex}-${column}`;

  const changedColumns = useMemo(() => columnsChanged(changes), [changes]);
  const widths = useMemo(
    () => Array.from({ length: columnCount }, (_, column) => columnWidth(row, rowCount, column, changedColumns.has(column))),
    [row, rowCount, columnCount, changedColumns],
  );
  const lefts = useMemo(() => columnLefts(widths), [widths]);
  const numeric = useMemo(() => numericColumns(row, rowCount, columnCount), [row, rowCount, columnCount]);
  const rowWidth = ROW_NUMBER_WIDTH + widths.reduce((sum, width) => sum + width, 0);

  // Which rows are in view.
  const [viewport, setViewport] = useState({ top: 0, height: 800 });
  useLayoutEffect(() => {
    const element = gridRef.current;
    if (!element) return;
    const update = () =>
      setViewport((current) =>
        current.top === element.scrollTop && current.height === element.clientHeight
          ? current
          : { top: element.scrollTop, height: element.clientHeight },
      );
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    element.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", update);
    };
  }, [gridRef]);
  const visible = visibleRows(viewport.top, viewport.height, rowCount);
  const last = visible.last;
  // Scrolled past the end (rows just went): draw from the end.
  const first = Math.min(visible.first, Math.max(1, rowCount));

  // The moving corner of the selection stays in view.
  const focus = selection?.focus;
  useLayoutEffect(() => {
    const element = gridRef.current;
    if (!element || !focus) return;
    const top = scrollTopFor(focus.row, element.scrollTop, element.clientHeight);
    const left = scrollLeftFor(focus.column, widths, element.scrollLeft, element.clientWidth);
    if (top !== null) element.scrollTop = top;
    if (left !== null) element.scrollLeft = left;
    // Only when the selection moves, not when columns resize.
  }, [focus?.row, focus?.column]);

  // Dragging across cells stretches the selection.
  const dragging = useRef(false);
  useEffect(() => {
    const stop = () => (dragging.current = false);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    return () => {
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
  }, []);

  function cellFrom(target: EventTarget | null): Cell | null {
    const element = target instanceof Element ? target.closest<HTMLElement>("[data-row][data-column]") : null;
    if (!element) return null;
    return { row: Number(element.dataset.row), column: Number(element.dataset.column) };
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest("button, textarea")) return;
    const cell = cellFrom(target);
    if (!cell) return;
    onSelect(event.shiftKey && selection ? { anchor: selection.anchor, focus: cell } : single(cell));
    dragging.current = true;
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!dragging.current || !(event.buttons & 1) || !selection) return;
    const cell = cellFrom(event.target);
    if (!cell || (cell.row === selection.focus.row && cell.column === selection.focus.column)) return;
    onSelect({ anchor: selection.anchor, focus: cell });
  }

  const range = selection ? rangeOf(selection) : null;
  const isRange = selection ? !isSingle(selection) : false;
  const anchor = selection?.anchor;

  function renderCell(rowIndex: number, column: number, cells: readonly string[] | undefined) {
    const text = cells?.[column] ?? "";
    const header = rowIndex === 0;
    const changed = changes?.cells.has(`${fileRow(rowIndex)}:${column}`) ?? false;
    const selected = Boolean(range && inRange(range, rowIndex, column));
    const active = anchor?.row === rowIndex && anchor.column === column;
    const editing = editor && editor.row === rowIndex && editor.column === column ? editor : null;
    const right = numeric.has(column);
    const face = header && changedColumns.has(column);
    const sorted = header && sort?.column === column;
    return (
      <div
        key={column}
        id={cellId(rowIndex, column)}
        role="gridcell"
        aria-selected={selected}
        data-row={rowIndex}
        data-column={column}
        style={{ width: widths[column] }}
        className={cn(
          "group/cell relative flex h-full min-w-0 shrink-0 items-center gap-1 border-r border-border px-2.5",
          right && "justify-end",
          header && "font-semibold",
          selected && isRange && "bg-primary/6",
          active && !isRange && !editing && "outline-2 -outline-offset-2 outline-primary",
          header && "has-data-popup-open:bg-muted",
        )}
      >
        {editing ? (
          <textarea
            ref={editing.ref}
            data-sheet-editor=""
            aria-label={`Edit ${columnLetter(column)}${rowIndex + 1}`}
            value={editing.draft}
            rows={1}
            wrap="off"
            spellCheck={false}
            onChange={(event) => editing.onChange(event.target.value)}
            onKeyDown={editing.onKeyDown}
            onBlur={editing.onBlur}
            className="absolute inset-0 z-[1] resize-none overflow-hidden bg-background px-2.5 py-[4px] text-sm leading-5 whitespace-pre text-foreground caret-tint-foreground shadow-[0_4px_12px_#0e0f121f] outline-2 -outline-offset-2 outline-primary dark:bg-card dark:shadow-[0_4px_12px_#00000080]"
          />
        ) : null}
        {face ? (
          <span role="img" aria-label={`Changed by ${agent?.name ?? "an agent"}`} className="flex shrink-0">
            <AgentFace agent={agent} size={16} />
          </span>
        ) : null}
        <span
          className={cn(
            "truncate",
            changed && "font-semibold text-agent-foreground underline decoration-current decoration-dotted decoration-[1.5px] underline-offset-4",
          )}
        >
          {text}
        </span>
        {sorted ? (
          <HugeiconsIcon
            icon={sort.direction === "asc" ? SortingAZ01Icon : SortingZA01Icon}
            strokeWidth={1.75}
            aria-label={sort.direction === "asc" ? "Sorted A to Z" : "Sorted Z to A"}
            className="size-3.5 shrink-0 text-muted-foreground"
          />
        ) : null}
        {header && columnMenu && !editing ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={`Column ${columnLetter(column)} menu`}
                  className={cn(
                    // Floats over the cell's end, so it never squeezes the header's text.
                    "absolute top-1/2 right-1 z-[2] flex size-5 -translate-y-1/2 items-center justify-center rounded-[4px] bg-accent text-foreground opacity-0 outline-none group-hover/cell:opacity-100 hover:bg-secondary-hover data-popup-open:opacity-100",
                    active && "opacity-100",
                  )}
                />
              }
            >
              <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} className="size-3" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              alignOffset={-((widths[column] ?? 60) - 24)}
              finalFocus={gridRef}
              className="w-51"
            >
              {columnMenu(column)}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    );
  }

  function renderRowNumber(rowIndex: number) {
    const selected = Boolean(range && rowIndex >= range.top && rowIndex <= range.bottom);
    const className = cn(
      "sticky left-0 z-[2] flex h-full w-8 shrink-0 items-center justify-center border-r border-border bg-sidebar text-xs text-muted-foreground dark:bg-card",
      selected && "bg-tint font-semibold text-tint-foreground dark:bg-tint",
    );
    if (!rowMenu) {
      return (
        <span className={className} onClick={() => onSelect(rowSelection(rowIndex, columnCount))}>
          {rowIndex + 1}
        </span>
      );
    }
    return (
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              tabIndex={-1}
              aria-label={`Row ${rowIndex + 1} menu`}
              onClick={() => onSelect(rowSelection(rowIndex, columnCount))}
              className={cn(className, "outline-none hover:text-foreground data-popup-open:bg-accent data-popup-open:font-semibold data-popup-open:text-foreground")}
            />
          }
        >
          {rowIndex + 1}
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="start" sideOffset={4} finalFocus={gridRef} className="w-49">
          {rowMenu(rowIndex)}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  function renderRow(rowIndex: number) {
    const cells = row(rowIndex);
    return (
      <div key={rowIndex} role="row" aria-rowindex={rowIndex + 1} className="flex h-7 shrink-0 border-b border-border" style={{ width: rowWidth }}>
        {renderRowNumber(rowIndex)}
        {widths.map((_, column) => renderCell(rowIndex, column, cells))}
      </div>
    );
  }

  const fillers = Math.max(0, minRows - rowCount);

  return (
    <div
      ref={gridRef}
      role="grid"
      tabIndex={0}
      aria-label={label}
      aria-rowcount={rowCount}
      aria-colcount={columnCount}
      aria-multiselectable
      aria-activedescendant={anchor && anchor.row < rowCount ? cellId(anchor.row, anchor.column) : undefined}
      onKeyDown={onKeyDown}
      onCopy={onCopy}
      onCut={onCut}
      onPaste={onPaste}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onDoubleClick={(event) => {
        if (!onEditCell || (event.target instanceof Element && event.target.closest("button, textarea"))) return;
        const cell = cellFrom(event.target);
        if (cell) onEditCell(cell);
      }}
      onFocus={(event) => {
        // Reached with the keyboard: start on the first cell, so focus shows.
        const keyboard = event.target === event.currentTarget && event.currentTarget.matches(":focus-visible");
        if (keyboard && !selection && rowCount > 0) onSelect(single({ row: 0, column: 0 }));
      }}
      className="relative min-h-0 flex-1 overflow-auto text-sm outline-none select-none"
    >
      <div className="relative min-w-full" style={{ width: rowWidth + (onAddColumn ? ADD_COLUMN_WIDTH : 0) }}>
        {/* Column letters. */}
        <div className="sticky top-0 z-[4] flex h-[22px] border-b border-border bg-sidebar text-xs text-muted-foreground dark:bg-card">
          <span className="sticky left-0 z-[1] w-8 shrink-0 border-r border-border bg-sidebar dark:bg-card" />
          {widths.map((width, column) => {
            const selected = Boolean(range && column >= range.left && column <= range.right);
            return (
              <span
                key={column}
                style={{ width }}
                onClick={() => onSelect(columnSelection(column, rowCount))}
                className={cn(
                  "flex shrink-0 items-center justify-center border-r border-border",
                  selected && "bg-tint font-semibold text-tint-foreground",
                )}
              >
                {columnLetter(column)}
              </span>
            );
          })}
          <span className="flex-1" />
        </div>

        {rowCount > 0 ? (
          // The header row.
          <div
            role="row"
            aria-rowindex={1}
            className={cn(
              "sticky top-[22px] z-[3] flex h-7 border-b border-border bg-background",
              viewport.top > 0 && "shadow-[0_4px_8px_-4px_#0e0f1224] dark:shadow-[0_4px_8px_-4px_#00000080]",
            )}
          >
            {renderRowNumber(0)}
            {widths.map((_, column) => renderCell(0, column, row(0)))}
            {onAddColumn ? (
              <button
                type="button"
                aria-label="Add a column"
                onClick={onAddColumn}
                className="flex w-9 shrink-0 items-center justify-center border-r border-border text-muted-foreground outline-none hover:bg-accent hover:text-foreground"
              >
                <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} className="size-3.5" />
              </button>
            ) : null}
            <span className="flex-1" />
          </div>
        ) : null}

        {first > 1 ? <div aria-hidden style={{ height: (first - 1) * ROW_HEIGHT }} /> : null}
        {first <= last ? Array.from({ length: last - first + 1 }, (_, index) => renderRow(first + index)) : null}
        {Math.max(last, first - 1) < rowCount - 1 ? (
          <div aria-hidden style={{ height: (rowCount - 1 - Math.max(last, first - 1)) * ROW_HEIGHT }} />
        ) : null}

        {Array.from({ length: fillers }, (_, index) => (
          <div key={`filler-${index}`} aria-hidden className="flex h-7 border-b border-border" style={{ width: rowWidth }}>
            <span className="sticky left-0 flex w-8 shrink-0 items-center justify-center border-r border-border bg-sidebar text-xs text-muted-foreground dark:bg-card">
              {rowCount + index + 1}
            </span>
            {widths.map((width, column) => (
              <span key={column} style={{ width }} className="shrink-0 border-r border-border" />
            ))}
          </div>
        ))}

        {onAddRow ? (
          <button
            type="button"
            onClick={onAddRow}
            style={{ width: rowWidth }}
            className="flex h-7.5 items-center gap-1.5 border-b border-border pl-[41px] text-sm text-muted-foreground outline-none hover:bg-accent/60 hover:text-foreground"
          >
            <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} className="size-3.5" />
            New row
          </button>
        ) : null}

        {range && isRange ? (
          <div
            aria-hidden
            className="pointer-events-none absolute z-[1] border-2 border-primary"
            style={{
              top: rowTop(range.top),
              left: lefts[range.left],
              width: widths.slice(range.left, range.right + 1).reduce((sum, width) => sum + width, 0),
              height: (range.bottom - range.top + 1) * ROW_HEIGHT,
            }}
          />
        ) : null}

        {/* Where each agent change starts, for the Keep bar's previous and next (rows out of view aren't drawn). */}
        {(changes?.hunks ?? []).map((hunk, index) => (
          <div
            key={index}
            aria-hidden
            data-hunk-index={index}
            className="pointer-events-none absolute left-0 w-px scroll-my-16"
            style={{ top: rowTop(Math.max(0, viewRow(hunk.row))), height: ROW_HEIGHT }}
          />
        ))}
      </div>
    </div>
  );
}
