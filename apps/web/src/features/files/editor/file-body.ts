import type { ReactNode } from "react";
import type { TreeNode } from "@/lib/tree/tree-state";
import type { LivePage } from "@/features/live/use-live-page";
import type { AgentReview } from "./use-review";

/*
 * What the editor panel gives a file's body (Paper "Web app · Editing in place", W64–W70): the
 * page editor for Markdown (./markdown-body) and the table for CSV and TSV (./sheet-body).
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
   * changes from outside too (an agent's save, "Show theirs", a rewind): a body that keeps its own
   * model reloads when `value` differs from the text it last reported through `onChange`.
   */
  value: string;
  /** The whole file's new text after an edit. Called on each edit; the panel debounces saving. */
  onChange: (text: string) => void;
  /** Saves now (⌘S, Ctrl S elsewhere). */
  onSaveNow: () => void;
  /** False for an old version, a file too large to edit, or a folder the person can only read. */
  editable: boolean;
  /** An agent's changes waiting for review (Keep / Rewind), or null. */
  review: AgentReview | null;
  /** True while those changes are shown: there's a review and no unsaved draft. */
  reviewing: boolean;
  /** Keep and Rewind for the review, so a page can offer them under a change (page/review-layer.tsx). */
  reviewControls?: ReviewControls;
  /**
   * The page's live room once it is ready (contracts/live.md): the page binds its editor to the
   * room's document and saving is the room's, so `onChange` isn't called. Null on versions.
   */
  live?: LivePage | null;
}

/** The review's Keep and Rewind, as the Keep bar has them. */
export interface ReviewControls {
  keep: () => void;
  rewind: () => void;
  keeping: boolean;
  rewinding: boolean;
  /** After them, past a hairline: "Keep all 4" when the same agent's changes wait in other files. */
  extra?: ReactNode;
}
