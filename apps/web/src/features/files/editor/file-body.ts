import type { TreeNode } from "@/lib/tree/tree-state";
import type { LivePage } from "@/features/live/use-live-page";

/*
 * What the editor panel gives a file's body: the page editor for Markdown (./markdown-body) and the
 * table for CSV and TSV (./sheet-body).
 *
 * Saving is the panel's: a body reports every change with the whole file's new text, and the
 * panel saves it a moment after the person stops (autosave), or at once on ⌘S. A body never
 * saves by itself and never talks to storage.
 */

/**
 * How a file shows, the two sides of the bar's view switch: the rich view (page, task, table, or a
 * text file read only), or its raw text in the editor.
 */
export type BodyMode = "rich" | "source";

export interface FileBodyProps {
  node: TreeNode;
  /**
   * The text as the person sees it: their unsaved draft, else the file's version in view. It
   * changes from outside too (an agent's save, "Show theirs", an undo): a body that keeps its own
   * model reloads when `value` differs from the text it last reported through `onChange`.
   */
  value: string;
  /** The whole file's new text after an edit. Called on each edit; the panel debounces saving. */
  onChange: (text: string) => void;
  /** Saves now (⌘S, Ctrl S elsewhere). */
  onSaveNow: () => void;
  /** False for an old version, a file too large to edit, or a folder the person can only read. */
  editable: boolean;
  /**
   * The page's live room once it is ready (contracts/live.md): the page binds its editor to the
   * room's document and saving is the room's, so `onChange` isn't called. Null on versions.
   */
  live?: LivePage | null;
}
