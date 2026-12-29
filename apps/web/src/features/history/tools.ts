import { createContext, useContext, type RefObject } from "react";
import type { Change } from "@/features/changes/change";
import type { Places } from "@/features/files/home/place";
import type { TreeState } from "@/lib/tree/tree-state";
import type { Deeds } from "./deeds";
import type { Point } from "./pointing";
import type { LinkTo } from "./use-links";

/*
 * What every line of History needs from the page, the same objects for as long as they mean the same: a
 * list can have thousands of lines, and one that changes draws only itself.
 */

export interface LineTools {
  places: Places;
  linkTo: LinkTo;
  /** A line was read, or needs no reading: the list may be waiting for it before it shows. */
  wasRead: () => void;
  tree: () => TreeState;
  rootOfTeam: (teamId: string) => string | null;
  /** Whether the reader may change a folder, or this thing in it. */
  canWrite: (rootId: string, nodeId?: string | null) => boolean;
  /** Undoes changes, the newest first, and says what it did. */
  undo: (changes: readonly Change[]) => Promise<unknown>;
  /** Something was undone in another way: that is a change of its own, and the newest. */
  changed: () => void;
  point: Point;
  /** The small box at the line that was pointed at. */
  asked: () => void;
  clear: () => void;
  /** What can be done with each line that is drawn, by its id: the list has one menu for all. */
  lines: Map<string, RefObject<Deeds>>;
}

export const LineToolsContext = createContext<LineTools | null>(null);

export function useLineTools(): LineTools {
  const tools = useContext(LineToolsContext);
  if (!tools) throw new Error("A line of History is drawn in its list only.");
  return tools;
}
