import { useCallback, useEffect, useMemo, useState, type KeyboardEvent, type MouseEvent } from "react";
import { needsFixing } from "./board";
import type { TaskSummary } from "./types";

/*
 * Selecting several tasks on a board or a list (contracts/github.md, "Running several at once"):
 * shift-click selects from the last task picked to this one, X picks the focused task, ⌘A (Ctrl+A)
 * takes every task in the focused card's column or group, and Escape clears. A plain click still
 * opens the task, and ⌘-click still opens it in a new tab.
 */

export interface Selection {
  ids: ReadonlySet<string>;
  /** Where the next shift-click range starts: the task picked last. */
  anchor: string | null;
}

export const EMPTY_SELECTION: Selection = { ids: new Set(), anchor: null };

/** Picks a task, or leaves it out again. */
export function toggleSelected(selection: Selection, id: string): Selection {
  const ids = new Set(selection.ids);
  if (ids.has(id)) ids.delete(id);
  else ids.add(id);
  return { ids, anchor: id };
}

/**
 * A shift-click: everything from the anchor to `id`, in the order the screen shows them, added to
 * what is picked. Without an anchor (or one no longer shown) it picks `id` alone.
 */
export function selectRange(selection: Selection, id: string, order: readonly string[]): Selection {
  const from = selection.anchor ? order.indexOf(selection.anchor) : -1;
  const to = order.indexOf(id);
  if (from < 0 || to < 0) return toggleSelected(selection, id);
  const [start, end] = from <= to ? [from, to] : [to, from];
  const ids = new Set(selection.ids);
  for (const each of order.slice(start, end + 1)) ids.add(each);
  return { ids, anchor: selection.anchor };
}

/** ⌘A in a column or group: all of its tasks, added to what is picked. */
export function selectAll(selection: Selection, ids: readonly string[]): Selection {
  if (ids.length === 0) return selection;
  return { ids: new Set([...selection.ids, ...ids]), anchor: ids[ids.length - 1] ?? selection.anchor };
}

/** Only the tasks still shown stay picked (a filter or a refresh can take some away). */
export function keepShown(selection: Selection, shown: readonly string[]): Selection {
  const visible = new Set(shown);
  const ids = [...selection.ids].filter((id) => visible.has(id));
  if (ids.length === selection.ids.size) return selection;
  return { ids: new Set(ids), anchor: selection.anchor && visible.has(selection.anchor) ? selection.anchor : null };
}

/** The tasks a selection can take: ones that read as tasks. */
export function selectableIds(tasks: readonly TaskSummary[]): string[] {
  return tasks.flatMap((task) => (task.id && !needsFixing(task) ? [task.id] : []));
}

/** Run all: a column's tasks that read as tasks and no agent works on yet. */
export function runnableIds(tasks: readonly TaskSummary[]): string[] {
  return tasks.flatMap((task) => (task.id && !needsFixing(task) && !task.running ? [task.id] : []));
}

/** The picked tasks in the order the screen shows them. */
export function selectedInOrder(selection: Selection, order: readonly string[]): string[] {
  return order.filter((id) => selection.ids.has(id));
}

const isMod = (event: { metaKey: boolean; ctrlKey: boolean }) => event.metaKey || event.ctrlKey;

/** Typing in a field keeps its own keys. */
function inField(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  return Boolean(element?.closest?.("input, textarea, select, [contenteditable='true']"));
}

/** What a key on a task card means for the selection, or null to leave it alone. */
export function selectionKey(event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"> & { target: EventTarget | null }): "toggle" | "all" | "clear" | null {
  if (inField(event.target) || event.altKey) return null;
  if (event.key === "Escape") return "clear";
  if (isMod(event) && !event.shiftKey && event.key.toLowerCase() === "a") return "all";
  if (!isMod(event) && !event.shiftKey && event.key.toLowerCase() === "x") return "toggle";
  return null;
}

/**
 * The selection on one board or list. `order` is every selectable task as the screen shows it;
 * `groupOf` names the column or group a task is in, for ⌘A.
 */
export function useTaskSelection(order: readonly string[], groupOf: (id: string) => readonly string[]) {
  const [selection, setSelection] = useState<Selection>(EMPTY_SELECTION);
  // Read through its text, so a new array with the same tasks changes nothing.
  const orderKey = order.join("\n");
  const shown = useMemo(() => (orderKey ? orderKey.split("\n") : []), [orderKey]);
  // A task that left the screen leaves the selection.
  useEffect(() => setSelection((current) => keepShown(current, shown)), [shown]);

  const clear = useCallback(() => setSelection(EMPTY_SELECTION), []);
  const replace = useCallback((ids: readonly string[]) => setSelection({ ids: new Set(ids), anchor: ids[ids.length - 1] ?? null }), []);

  /** A click on a task: shift-click picks a range, and doesn't open the task. */
  const onTaskClick = useCallback(
    (event: MouseEvent, id: string) => {
      if (!event.shiftKey || isMod(event)) return;
      event.preventDefault();
      setSelection((current) => selectRange(current, id, shown));
    },
    [shown],
  );

  const picked = selection.ids.size > 0;
  /** Keys on a task card (bubbling from its link): X, ⌘A, Escape. */
  const onTaskKeyDown = useCallback(
    (event: KeyboardEvent, id: string) => {
      const action = selectionKey(event);
      // Escape with nothing picked is the page's own (closing a panel, say).
      if (!action || (action === "clear" && !picked)) return;
      event.preventDefault();
      if (action === "clear") setSelection(EMPTY_SELECTION);
      else if (action === "toggle") setSelection((current) => toggleSelected(current, id));
      else setSelection((current) => selectAll(current, groupOf(id)));
    },
    [groupOf, picked],
  );

  const ids = useMemo(() => selectedInOrder(selection, shown), [selection, shown]);
  return { selection, ids, clear, replace, onTaskClick, onTaskKeyDown, isSelected: (id: string) => selection.ids.has(id) };
}
