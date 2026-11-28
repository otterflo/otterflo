import { queryOptions } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { pollInterval } from "./session-state";

/*
 * A person's session in a chat or on a task (contracts/agent-runs.md, "Sessions"): where the
 * agent's runs pick up from, paused between them. The screens call it the agent's desk (W118);
 * they never name what it runs in.
 */

export type SessionState = "resuming" | "ready" | "paused" | "gone";

export interface AgentSession {
  id: string;
  workspaceId: string;
  kind: "chat" | "task";
  chatId: string | null;
  taskId: string | null;
  person: { userId: string; name: string };
  state: SessionState;
  agent: { id: string; name: string };
  folder: string | null;
  lastRunId: string | null;
  lastUsedAt: string;
  /** When its state began. Servers from before it leave it out. */
  stateSince?: string;
  expiresAt: string | null;
  createdAt: string;
  endedAt: string | null;
  endReason: string | null;
}

/** Whose session: the caller's own, in a chat or on a task. */
export type SessionTarget = { kind: "chat"; chatId: string } | { kind: "task"; workspaceId: string; taskId: string };

const path = (target: SessionTarget): string =>
  target.kind === "chat"
    ? `/v1/chats/${encodeURIComponent(target.chatId)}/session`
    : `/v1/tasks/${encodeURIComponent(target.taskId)}/session?workspaceId=${encodeURIComponent(target.workspaceId)}`;

export const sessionsApi = {
  /** The caller's live session there, or null. */
  get: async (target: SessionTarget): Promise<AgentSession | null> =>
    (await api.request<{ session: AgentSession | null }>("GET", path(target))).session,
  /** Start fresh: `409` while a run is still going in it. */
  startFresh: (target: SessionTarget): Promise<void> => api.request<void>("DELETE", path(target)),
};

export const sessionKeys = {
  /** A task's sits under the task keys, so whatever refreshes the task refreshes it too. */
  of: (target: SessionTarget) =>
    target.kind === "chat"
      ? (["chats", target.chatId, "session"] as const)
      : (["workspaces", target.workspaceId, "tasks", "session", target.taskId] as const),
};

export const sessionQuery = (target: SessionTarget) =>
  queryOptions({
    queryKey: sessionKeys.of(target),
    queryFn: () => sessionsApi.get(target),
    retry: false,
    // Gently: quickly while it wakes, now and then while it waits, so Ready turns Paused.
    refetchInterval: (query) => pollInterval(query.state.data),
  });
