import { Extension, type Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { useEditorState } from "@tiptap/react";
import { useEffect, useLayoutEffect, useState, type RefObject } from "react";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  Delete02Icon,
  HugeiconsIcon,
  InsertColumnLeftIcon,
  InsertColumnRightIcon,
  InsertRowDownIcon,
  InsertRowUpIcon,
  MoreHorizontalIcon,
  PlusSignIcon,
} from "@otterflo/ui/lib/icons";
import { runTableAction, type TableAction } from "./table-ops";

/*
 * A table being edited (W66c): the cell with the caret on the accent gray, and "+" bars at the
 * table's right and bottom that add a column and a row. The cell's menu (a ··· at the caret's
 * cell, or a right click on any cell) inserts and deletes rows and columns, or the table
 * (./table-ops.ts keeps it a valid Markdown table).
 */

const CELL_TYPES = new Set(["tableCell", "tableHeader"]);

/** Marks the cell that holds the caret. */
export const ActiveCell = Extension.create({
  name: "pageActiveCell",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("pageActiveCell"),
        props: {
          decorations: (state) => {
            const { $from, empty } = state.selection;
            if (!empty) return null;
            for (let depth = $from.depth; depth > 0; depth--) {
              if (CELL_TYPES.has($from.node(depth).type.name)) {
                const from = $from.before(depth);
                return DecorationSet.create(state.doc, [
                  Decoration.node(from, from + $from.node(depth).nodeSize, { class: "page-cell-active" }),
                ]);
              }
            }
            return null;
          },
        },
      }),
    ];
  },
});

/** The table around the selection: its position. */
function tableAt(editor: Editor): number | null {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    if ($from.node(depth).type.name === "table") return $from.before(depth);
  }
  return null;
}

/** A position inside the first paragraph of the cell at `row`, `column`. */
function cellPosition(table: PMNode, tablePos: number, row: number, column: number): number {
  let pos = tablePos + 1;
  for (let r = 0; r < row; r++) pos += table.child(r).nodeSize;
  const tableRow = table.child(row);
  pos += 1;
  for (let c = 0; c < column; c++) pos += tableRow.child(c).nodeSize;
  return pos + 2;
}

/** The editor's view, or null before Tiptap has mounted it (or after it's gone): `editor.view` throws then. */
function viewOf(editor: Editor): Editor["view"] | null {
  if (editor.isDestroyed) return null;
  try {
    return editor.view;
  } catch {
    return null;
  }
}

/**
 * Counts the times Tiptap has mounted the editor's view, so what measures the view's DOM measures
 * again once it's there: a page can open (or come back from Markdown) with the caret already in a
 * table, before the view exists.
 */
function useViewMounts(editor: Editor): number {
  const [mounts, setMounts] = useState(0);
  useEffect(() => {
    const onMount = () => setMounts((count) => count + 1);
    editor.on("mount", onMount);
    if (viewOf(editor)) onMount();
    return () => {
      editor.off("mount", onMount);
    };
  }, [editor]);
  return mounts;
}

/** The cell around the selection: its position, or null outside a table. */
function cellAt(editor: Editor): number | null {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    if (CELL_TYPES.has($from.node(depth).type.name)) return $from.before(depth);
  }
  return null;
}

export function TableControls({ editor, page }: { editor: Editor; page: RefObject<HTMLDivElement | null> }) {
  const tablePos = useEditorState({ editor, selector: ({ editor: current }) => (current.isEditable ? tableAt(current) : null) });
  const cellPos = useEditorState({ editor, selector: ({ editor: current }) => (current.isEditable ? cellAt(current) : null) });
  const revision = useEditorState({ editor, selector: ({ editor: current }) => current.state.doc });
  const mounts = useViewMounts(editor);
  const [box, setBox] = useState<{ top: number; left: number; width: number; height: number } | null>(null);
  const [cell, setCell] = useState<{ top: number; right: number } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  useLayoutEffect(() => {
    const element = cellPos === null || !page.current ? null : viewOf(editor)?.nodeDOM(cellPos);
    if (!(element instanceof HTMLElement) || !page.current) return setCell(null);
    const rect = element.getBoundingClientRect();
    const surface = page.current.getBoundingClientRect();
    setCell({ top: rect.top - surface.top, right: rect.right - surface.left });
  }, [editor, page, cellPos, revision, mounts]);

  // A right click on a cell puts the caret there and opens its menu; so do the menu key and ⇧F10
  // with the caret in a cell.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const menuKey = event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);
      const view = viewOf(editor);
      if (!menuKey || !view || !editor.isEditable || !(event.target instanceof Node) || !view.dom.contains(event.target) || cellAt(editor) === null) return;
      event.preventDefault();
      setMenuOpen(true);
    };
    const onContextMenu = (event: MouseEvent) => {
      const view = viewOf(editor);
      if (!view || !editor.isEditable || !(event.target instanceof Element) || !view.dom.contains(event.target) || !event.target.closest("td, th")) return;
      const at = editor.view.posAtCoords({ left: event.clientX, top: event.clientY });
      if (!at) return;
      event.preventDefault();
      const { selection } = editor.state;
      const inside = selection.from <= at.pos && at.pos <= selection.to && cellAt(editor) !== null;
      if (!inside) editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(at.pos))));
      editor.view.focus();
      setMenuOpen(true);
    };
    // On the page around the editor, which stays put while Tiptap mounts (and remounts) its view.
    const surface = page.current;
    if (!surface) return;
    surface.addEventListener("contextmenu", onContextMenu);
    surface.addEventListener("keydown", onKeyDown);
    return () => {
      surface.removeEventListener("contextmenu", onContextMenu);
      surface.removeEventListener("keydown", onKeyDown);
    };
  }, [editor, page]);

  useLayoutEffect(() => {
    if (tablePos === null || !page.current) {
      setBox(null);
      return;
    }
    const element = viewOf(editor)?.nodeDOM(tablePos);
    const table = element instanceof HTMLElement ? (element.querySelector("table") ?? element) : null;
    if (!table) return setBox(null);
    const rect = table.getBoundingClientRect();
    const surface = page.current.getBoundingClientRect();
    setBox({ top: rect.top - surface.top, left: rect.left - surface.left, width: rect.width, height: rect.height });
  }, [editor, page, tablePos, revision, mounts]);

  if (tablePos === null || !box) return null;

  const add = (where: "row" | "column") => {
    const table = editor.state.doc.nodeAt(tablePos);
    if (!table) return;
    const lastRow = table.childCount - 1;
    const lastColumn = table.child(0).childCount - 1;
    const pos = where === "row" ? cellPosition(table, tablePos, lastRow, 0) : cellPosition(table, tablePos, 0, lastColumn);
    const tr = editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos));
    editor.view.dispatch(tr);
    if (where === "row") editor.chain().focus().addRowAfter().run();
    else editor.chain().focus().addColumnAfter().run();
  };

  const run = (action: TableAction) => {
    runTableAction(editor.state, action, (tr) => editor.view.dispatch(tr.scrollIntoView()));
    editor.view.focus();
  };

  return (
    <>
      {cell ? (
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Cell options"
                onMouseDown={(event) => event.preventDefault()}
                className="absolute z-10 size-5 rounded-[4px] text-muted-foreground hover:bg-sidebar-border hover:text-foreground"
                style={{ top: cell.top + 4, left: cell.right - 24 }}
              />
            }
          >
            <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} className="size-3.5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            // Back to the caret in the cell, as it was.
            finalFocus={() => {
              viewOf(editor)?.focus();
              return false;
            }}
          >
            <DropdownMenuItem onClick={() => run("rowAbove")}>
              <HugeiconsIcon icon={InsertRowUpIcon} strokeWidth={1.5} />
              Insert row above
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => run("rowBelow")}>
              <HugeiconsIcon icon={InsertRowDownIcon} strokeWidth={1.5} />
              Insert row below
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => run("columnLeft")}>
              <HugeiconsIcon icon={InsertColumnLeftIcon} strokeWidth={1.5} />
              Insert column left
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => run("columnRight")}>
              <HugeiconsIcon icon={InsertColumnRightIcon} strokeWidth={1.5} />
              Insert column right
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={() => run("deleteRow")}>
              <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
              Delete row
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={() => run("deleteColumn")}>
              <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
              Delete column
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={() => run("deleteTable")}>
              <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
              Delete table
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Add a column"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => add("column")}
              className="absolute z-10 w-4 rounded-[4px] bg-muted text-muted-foreground hover:bg-accent"
              style={{ top: box.top, left: box.left + box.width + 4, height: box.height }}
            />
          }
        >
          <HugeiconsIcon icon={PlusSignIcon} strokeWidth={2} className="size-3" />
        </TooltipTrigger>
        <TooltipContent side="right">Add a column</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Add a row"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => add("row")}
              className="absolute z-10 h-4 rounded-[4px] bg-muted text-muted-foreground hover:bg-accent"
              style={{ top: box.top + box.height + 4, left: box.left, width: box.width }}
            />
          }
        >
          <HugeiconsIcon icon={PlusSignIcon} strokeWidth={2} className="size-3" />
        </TooltipTrigger>
        <TooltipContent side="bottom">Add a row</TooltipContent>
      </Tooltip>
    </>
  );
}
