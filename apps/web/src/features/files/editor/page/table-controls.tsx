import { Extension, type Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { useEditorState } from "@tiptap/react";
import { useLayoutEffect, useState, type RefObject } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { HugeiconsIcon, PlusSignIcon } from "@otterflo/ui/lib/icons";

/*
 * A table being edited (W66c): the cell with the caret on the accent grey, and "+" bars at the
 * table's right and bottom that add a column and a row.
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

export function TableControls({ editor, page }: { editor: Editor; page: RefObject<HTMLDivElement | null> }) {
  const tablePos = useEditorState({ editor, selector: ({ editor: current }) => (current.isEditable ? tableAt(current) : null) });
  const revision = useEditorState({ editor, selector: ({ editor: current }) => current.state.doc });
  const [box, setBox] = useState<{ top: number; left: number; width: number; height: number } | null>(null);

  useLayoutEffect(() => {
    if (tablePos === null || !page.current) {
      setBox(null);
      return;
    }
    const element = editor.view.nodeDOM(tablePos);
    const table = element instanceof HTMLElement ? (element.querySelector("table") ?? element) : null;
    if (!table) return setBox(null);
    const rect = table.getBoundingClientRect();
    const surface = page.current.getBoundingClientRect();
    setBox({ top: rect.top - surface.top, left: rect.left - surface.left, width: rect.width, height: rect.height });
  }, [editor, page, tablePos, revision]);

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

  return (
    <>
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
