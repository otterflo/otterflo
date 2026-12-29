import { useSyncExternalStore } from "react";
import type { DesignApi } from "../extensions";
import type { CommentAnchor, ThreadFilter } from "./threads";

/*
 * What the comment pieces share for one open design: the thread in focus, the pin being written
 * (placed but not posted), and the panel's filter. The pins, the panel and the canvas click all
 * read and change it.
 */
export interface CommentsUi {
  active: string | null;
  draft: CommentAnchor | null;
  filter: ThreadFilter;
  /** Bumped to move focus to the active thread's reply field (R). */
  replyFocus: number;
}

const INITIAL: CommentsUi = { active: null, draft: null, filter: "all", replyFocus: 0 };
const states = new Map<string, CommentsUi>();
const listeners = new Set<() => void>();

export function commentsUi(nodeId: string): CommentsUi {
  return states.get(nodeId) ?? INITIAL;
}

export function updateCommentsUi(nodeId: string, patch: Partial<CommentsUi> | ((state: CommentsUi) => Partial<CommentsUi>)): void {
  const current = commentsUi(nodeId);
  const next = { ...current, ...(typeof patch === "function" ? patch(current) : patch) };
  states.set(nodeId, next);
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useCommentsUi(nodeId: string): CommentsUi {
  return useSyncExternalStore(subscribe, () => commentsUi(nodeId));
}

/** Puts the comments away again, with the tool that pins them. */
export function hideComments(api: Pick<DesignApi, "tool" | "setTool" | "setRightPanel">): void {
  if (api.tool === "comment") api.setTool("move");
  api.setRightPanel("inspector");
}
