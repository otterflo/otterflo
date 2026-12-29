import type { Editor } from "@tiptap/core";
import type { Node as PMNode, Slice } from "@tiptap/pm/model";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { useEffect, useRef, useState, type RefObject } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Kbd } from "@otterflo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { DragDropVerticalIcon, HugeiconsIcon, PlusSignIcon } from "@otterflo/ui/lib/icons";

/*
 * A block's + and ⋮⋮, at its first line, 50px left of it: + adds a block below and opens
 * the "/" menu, ⋮⋮ selects the block and drags it somewhere else. List items get their own, left of
 * their bullet or number. They stand where the bar beside a change does (./changed-bars.tsx), and hide it on their line.
 */

interface Target {
  pos: number;
  node: PMNode;
  top: number;
  left: number;
  /** The first line's height, which they fill. */
  height: number;
  /** A list item's box, for its hover tint (W64's "Bullet / hover"). */
  item: { top: number; left: number; width: number; height: number } | null;
  /** A narrow page's margin: the ⋮⋮ alone (blocks are still added with / or Enter). */
  compact: boolean;
}

const ITEM_TYPES = new Set(["listItem", "taskItem"]);

/** The block under a point: the innermost list item, else the top-level block. */
function blockAt(editor: Editor, x: number, y: number): { pos: number; node: PMNode } | null {
  const { view } = editor;
  const found = view.posAtCoords({ left: x, top: y });
  if (!found) return null;
  const $pos = view.state.doc.resolve(found.inside >= 0 ? found.inside : found.pos);
  for (let depth = $pos.depth; depth > 1; depth--) {
    if (ITEM_TYPES.has($pos.node(depth).type.name)) return { pos: $pos.before(depth), node: $pos.node(depth) };
  }
  if ($pos.depth >= 1) return { pos: $pos.before(1), node: $pos.node(1) };
  // On an atom at the top level (a divider, a raw block): `inside` is its own position.
  const node = found.inside >= 0 ? view.state.doc.nodeAt(found.inside) : null;
  return node ? { pos: found.inside, node } : null;
}

export function BlockHandle({ editor, page }: { editor: Editor; page: RefObject<HTMLDivElement | null> }) {
  const [target, setTarget] = useState<Target | null>(null);
  const handle = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const surface = page.current;
    if (!surface) return;
    const hide = () => setTarget(null);

    function onMove(event: MouseEvent) {
      if (!editor.isEditable || !surface) return hide();
      if (handle.current?.contains(event.target as Node)) return;
      const content = editor.view.dom.getBoundingClientRect();
      // Read the row at the text's left edge, so the gutter where the handle sits still counts.
      const block = blockAt(editor, Math.max(event.clientX, content.left + 2), event.clientY);
      if (!block) return hide();
      const element = editor.view.nodeDOM(block.pos);
      if (!(element instanceof HTMLElement)) return hide();
      const rect = element.getBoundingClientRect();
      const box = surface.getBoundingClientRect();
      // Beside the block's first line.
      const line = element.matches("li") ? (element.querySelector("p") ?? element) : element;
      const style = getComputedStyle(line);
      const lineHeight = Number.parseFloat(style.lineHeight) || 22;
      const padding = Number.parseFloat(style.paddingTop) || 0;
      const top = rect.top - box.top + (line === element ? padding : line.getBoundingClientRect().top - rect.top + padding);
      // A list item's own lines (not its nested list) get the hover tint.
      const itemHeight = line === element ? rect.height : line.getBoundingClientRect().bottom - rect.top + padding;
      const isItem = ITEM_TYPES.has(block.node.type.name);
      const list = isItem ? element.parentElement : null;
      const marker = list ? Number.parseFloat(getComputedStyle(list).paddingLeft) || 0 : 0;
      const margin = rect.left - marker - box.left;
      const item = isItem ? { top: rect.top - box.top, left: margin - 6, width: rect.width + marker + 12, height: itemHeight } : null;
      // Beside a chat a page has too little at its left for both: only the ⋮⋮ is there, 24 left of the text.
      const compact = content.left - box.left < 50;
      setTarget({ pos: block.pos, node: block.node, top, left: margin - (compact ? 24 : 50), height: Math.max(22, lineHeight), item, compact });
    }

    surface.addEventListener("mousemove", onMove);
    surface.addEventListener("mouseleave", hide);
    editor.on("update", hide);
    return () => {
      surface.removeEventListener("mousemove", onMove);
      surface.removeEventListener("mouseleave", hide);
      editor.off("update", hide);
    };
  }, [editor, page]);

  if (!target || !editor.isEditable) return null;

  /** Adds an empty block (or item) under this one and opens "/". */
  function add() {
    if (!target) return;
    const { node, pos } = target;
    const { state } = editor;
    if (node.type.name === "paragraph" && node.content.size === 0) {
      editor.chain().focus().setTextSelection(pos + 1).insertContent("/").run();
      return;
    }
    const after = pos + node.nodeSize;
    const fresh = ITEM_TYPES.has(node.type.name)
      ? node.type.create(node.type.name === "taskItem" ? { checked: false } : null, state.schema.nodes.paragraph!.create())
      : state.schema.nodes.paragraph!.create();
    const tr = state.tr.insert(after, fresh);
    tr.setSelection(TextSelection.create(tr.doc, after + (ITEM_TYPES.has(node.type.name) ? 2 : 1)));
    editor.view.dispatch(tr.scrollIntoView());
    editor.chain().focus().insertContent("/").run();
  }

  function select() {
    if (!target) return;
    const { view } = editor;
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, target.pos)));
    view.focus();
  }

  function onDragStart(event: React.DragEvent) {
    if (!target) return;
    const { view } = editor;
    const selection = NodeSelection.create(view.state.doc, target.pos);
    view.dispatch(view.state.tr.setSelection(selection));
    const slice: Slice = selection.content();
    const { dom, text } = view.serializeForClipboard(slice);
    event.dataTransfer.clearData();
    event.dataTransfer.setData("text/html", dom.innerHTML);
    event.dataTransfer.setData("text/plain", text);
    event.dataTransfer.effectAllowed = "copyMove";
    const element = view.nodeDOM(target.pos);
    if (element instanceof HTMLElement) event.dataTransfer.setDragImage(element, 0, 0);
    // ProseMirror moves the dragged selection where it's dropped.
    (view as unknown as { dragging: { slice: Slice; move: boolean; node?: NodeSelection } | null }).dragging = {
      slice,
      move: true,
      node: selection,
    };
  }

  return (
    <>
      {target.item ? (
        <div
          aria-hidden
          className="pointer-events-none absolute z-0 rounded-sm bg-muted"
          style={{ top: target.item.top, left: target.item.left, width: target.item.width, height: target.item.height }}
        />
      ) : null}
      <div
        ref={handle}
        contentEditable={false}
        className="absolute z-10 flex items-center gap-0.5 bg-background"
        style={{ top: target.top, left: target.left, height: target.height }}
      >
        {target.compact ? null : (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Add a block below"
                  className="size-5.5 rounded-[4px]"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={add}
                />
              }
            >
              <HugeiconsIcon icon={PlusSignIcon} strokeWidth={1.75} />
            </TooltipTrigger>
            <TooltipContent>
              Add a block
              <Kbd>/</Kbd>
            </TooltipContent>
          </Tooltip>
        )}
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Drag to move, click to select"
                draggable
                className="h-5.5 w-4.5 cursor-grab rounded-[4px] active:cursor-grabbing"
                onClick={select}
                onDragStart={onDragStart}
              />
            }
          >
            <HugeiconsIcon icon={DragDropVerticalIcon} strokeWidth={1.75} />
          </TooltipTrigger>
          <TooltipContent>Drag to move</TooltipContent>
        </Tooltip>
      </div>
    </>
  );
}
