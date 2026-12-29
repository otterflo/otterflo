import type { Editor, EditorEvents } from "@tiptap/core";
import { isChangeOrigin } from "@tiptap/extension-collaboration";
import { useLayoutEffect, type RefObject } from "react";

/** Where a person was in a page: how far down, and their cursor while it was in the text. */
export interface Spot {
  top: number;
  cursor: { from: number; to: number } | null;
}

/** How long the text of a page that goes live may come after its editor. */
const TEXT_MS = 1_500;

/**
 * Keeps the person's place when one editor of a page makes room for another: the page goes live while
 * they read or write in it. The new editor's text can come a moment after it, so the place is found
 * again as soon as there is enough of it, unless the person does something first.
 */
export function useKeptSpot(editor: Editor | null, scroller: RefObject<HTMLElement | null>, spot: RefObject<Spot | null>): void {
  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed) return;
    let waiting = spot.current;
    spot.current = null;

    function settle() {
      const area = scroller.current;
      if (!waiting || !area || !editor || editor.isDestroyed) return;
      const { top, cursor } = waiting;
      const fits = !cursor || cursor.to < editor.state.doc.content.size;
      if (cursor && fits) editor.commands.setTextSelection(cursor);
      area.scrollTop = top;
      if (fits && Math.abs(area.scrollTop - top) < 2) waiting = null;
    }
    function onTransaction({ transaction }: EditorEvents["transaction"]) {
      if (transaction.docChanged && isChangeOrigin(transaction)) settle();
      else if (transaction.docChanged) waiting = null;
    }

    let late: ReturnType<typeof setTimeout> | undefined;
    if (waiting) {
      if (waiting.cursor) editor.commands.focus(null, { scrollIntoView: false });
      settle();
      editor.on("transaction", onTransaction);
      late = setTimeout(() => (waiting = null), TEXT_MS);
    }
    return () => {
      clearTimeout(late);
      editor.off("transaction", onTransaction);
      const { from, to } = editor.state.selection;
      spot.current = waiting ?? { top: scroller.current?.scrollTop ?? 0, cursor: editor.view.hasFocus() ? { from, to } : null };
    };
  }, [editor, scroller, spot]);
}
