import { api } from "@/lib/api";
import type { Run } from "@/features/tasks/types";
import type { CodeChanges, ListState } from "./list";

/*
 * What the Code section asks of the API besides GitHub's own things, which are in features/github.
 */

export const codeKeys = {
  /** Every list there is of the workspace's changes. */
  changes: (workspaceId: string) => ["workspaces", workspaceId, "code-changes"] as const,
  list: (workspaceId: string, state: ListState, mountId: string | null) => [...codeKeys.changes(workspaceId), state, mountId ?? "all"] as const,
};

export const codeApi = {
  /** What is open, or was merged, in every repository the reader can open, or in one of them. Newest first. */
  changes: (workspaceId: string, { state, mountId, limit, cursor }: { state: ListState; mountId?: string | null; limit: number; cursor?: string | null }) => {
    const query = new URLSearchParams({ state, limit: String(limit) });
    if (mountId) query.set("mountId", mountId);
    if (cursor) query.set("cursor", cursor);
    return api.request<CodeChanges>("GET", `/v1/workspaces/${encodeURIComponent(workspaceId)}/code-changes?${query.toString()}`);
  },
  /** The task's agent goes on, with these words as the person's comment on the task. One at work already is a 409, and nothing is kept. */
  goOn: (workspaceId: string, taskId: string, input: { agent: string; note: string }) =>
    api.request<Run>("POST", `/v1/tasks/${encodeURIComponent(taskId)}/runs?workspaceId=${encodeURIComponent(workspaceId)}`, input),
};
