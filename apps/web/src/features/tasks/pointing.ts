import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { usePointedAt, type About } from "@/features/chats/beside/about";
import { bringChat } from "@/features/chats/beside/moves";
import { taskKey } from "./board";
import { pageOf } from "./page-keys";
import type { TaskSummary } from "./types";
import { aboutTask } from "./work-about";

/** What the message box calls a task: the task, or its file when that never read as one. */
export function aboutOf(task: TaskSummary): About | null {
  if (task.id) return aboutTask({ ...task, id: task.id });
  return task.nodeId ? { kind: "node", id: task.nodeId, label: task.title, placeholder: "Ask about this file" } : null;
}

export interface Pointed<T> {
  /** The key of the one with the ring. */
  key: string | null;
  /** "Ask about this": the ring goes round it and the cursor into the message box. On the one that has the ring it takes it away. */
  ask: (item: T) => void;
  /** Takes the ring away. True when there was one. */
  clear: () => boolean;
}

export type PointedTask = Pointed<TaskSummary>;

/** "Ask about this" on a board or in a list of tasks. */
export const usePointedTask = (tasks: readonly TaskSummary[], area: RefObject<HTMLElement | null>, view: string): PointedTask => usePointed(tasks, taskKey, aboutOf, area, view);

/**
 * "Ask about this" for what stands in a list. The ring stays when a message went out, so "make it shorter"
 * is about the same one. It ends with × on the message box, Escape (./page-keys.ts), a click anywhere
 * else on the page, or when the page is left. `keyOf` and `aboutOf` stay the same between draws.
 */
export function usePointed<T>(items: readonly T[], keyOf: (item: T) => string, aboutOf: (item: T) => About | null, area: RefObject<HTMLElement | null>, view: string): Pointed<T> {
  const [key, setKey] = useState<string | null>(null);
  const item = key === null ? undefined : items.find((each) => keyOf(each) === key);
  const about = item ? aboutOf(item) : null;
  usePointedAt(about && { ...about, onClear: () => setKey(null) });
  const shown = item ? key : null;
  const latest = useRef(shown);
  useEffect(() => {
    latest.current = shown;
  });

  useEffect(() => {
    const page = area.current && pageOf(area.current);
    if (!page || shown === null) return;
    // Not on pointer down: a drag and the scroll bar leave the ring where it is.
    const onClick = ({ target }: MouseEvent) => {
      if (target instanceof Element && !target.closest("[data-pointed], [data-slot=ask-button]")) setKey(null);
    };
    page.addEventListener("click", onClick);
    // As the page gets narrower for a chat beside it, and as it changes from a board to a list, the task it is about stays in view. The first call comes by itself.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => page.querySelector("[data-pointed]")?.scrollIntoView({ block: "nearest", inline: "nearest" }));
    observer?.observe(page);
    return () => {
      page.removeEventListener("click", onClick);
      observer?.disconnect();
    };
  }, [shown, area, view]);

  return {
    key: shown,
    ask: useCallback((next: T) => {
      const same = latest.current === keyOf(next);
      setKey(same ? null : keyOf(next));
      if (!same) bringChat();
    }, [keyOf]),
    clear: useCallback(() => {
      if (latest.current === null) return false;
      setKey(null);
      return true;
    }, []),
  };
}
