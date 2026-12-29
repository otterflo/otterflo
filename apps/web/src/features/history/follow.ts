import type { RunsStore } from "@/features/chats/runs-store";
import { subscribeMeEvent } from "@/lib/live/me-events";
import type { TreeStore } from "@/lib/tree/tree-store";

/** From a change to asking for it: the server has it in its log by then. */
const SETTLE_MS = 2_000;
/** Between two such questions, while an agent keeps saving files. */
const APART_MS = 10_000;

export interface ChangeSignals {
  runs: Pick<RunsStore, "subscribeChanges">;
  /** Null while the workspace's files load. */
  tree: Pick<TreeStore, "getState" | "subscribe"> | null;
}

/** Calls `onChange` soon after a file changed, a run ended or an agent worked in a repo, once for many in a row. Returns how to stop. */
export function followChanges({ runs, tree }: ChangeSignals, onChange: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let last = Number.NEGATIVE_INFINITY;
  const soon = () => {
    timer ??= setTimeout(() => {
      timer = null;
      last = Date.now();
      onChange();
    }, Math.max(SETTLE_MS, last + APART_MS - Date.now()));
  };
  const stopRuns = runs.subscribeChanges((change) => {
    if (change.type === "ended") soon();
  });
  const stopRepos = subscribeMeEvent("github.changes.updated", soon);
  let cursor = tree?.getState().cursor ?? null;
  const stopFiles = tree?.subscribe(() => {
    const before = cursor;
    cursor = tree.getState().cursor;
    // The tree's own first load isn't a change.
    if (before !== null && cursor !== before) soon();
  });
  return () => {
    stopRuns();
    stopRepos();
    stopFiles?.();
    if (timer) clearTimeout(timer);
  };
}
