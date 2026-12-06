import { queryOptions } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { AgentRef, ChangeKind } from "@/lib/storage/types";

/*
 * Files Home's data (contracts/product-api.md, "Files Home"): Jump back in's suggestions, the
 * change events since the person's last visit with the runs and comments that go with them, and
 * saying the person saw Home. The API leaves out everything in folders they can't open.
 */

export type SuggestionReason = "agent_changed" | "commented" | "shared" | "edited";

/** Who a reason or a comment is about: a person, or an agent working for one. */
export interface HomePerson {
  userId: string | null;
  name: string;
  agent?: AgentRef | null;
}

export interface HomeSuggestion {
  nodeId: string;
  rootId: string;
  name: string;
  path: string;
  nodeKind: "file" | "folder";
  mediaType: string | null;
  version: number | null;
  reason: SuggestionReason;
  /** When what the reason says happened. */
  at: string;
  by: HomePerson | null;
  runId: string | null;
}

/** A change event (contracts/change-events.md), as the API's activity log holds it. */
export interface HomeChange {
  seq: number;
  nodeId: string;
  rootId: string;
  fromRootId: string | null;
  parentId: string | null;
  kind: ChangeKind;
  nodeKind: "file" | "folder";
  name: string;
  path: string;
  version: number | null;
  size: number | null;
  mediaType: string | null;
  by: { userId: string; name: string; agent: AgentRef | null; runId: string | null; device: string | null };
  at: string;
}

/** Where a run stands: at work, waiting for its person, or its person's review. */
export type HomeRunState = "working" | "waiting" | "open" | "kept" | "rewound" | "reviewed";

export interface HomeRun {
  id: string;
  status: string;
  state: HomeRunState | null;
  agent: AgentRef;
  /** Who it worked for. */
  person: { userId: string | null; name: string };
  /** Only on the person's own runs. */
  chatId: string | null;
  taskId: string | null;
  finishedAt: string | null;
}

export interface HomeComment {
  id: string;
  threadId: string;
  nodeId: string;
  rootId: string;
  name: string;
  path: string;
  nodeKind: "file" | "folder";
  mediaType: string | null;
  body: string;
  author: { userId: string | null; name: string };
  agent: AgentRef | null;
  at: string;
}

export interface FilesHome {
  /** When the person's previous visit ended; null before their first one is over (the last 7 days). */
  since: string | null;
  suggestions: HomeSuggestion[];
  changes: HomeChange[];
  runs: HomeRun[];
  comments: HomeComment[];
  /** Older changes since `since` were left out. */
  more: boolean;
}

const path = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}/files-home`;

export const filesHomeKeys = {
  home: (workspaceId: string) => ["workspaces", workspaceId, "files-home"] as const,
};

/** Home while it is on screen: read again every minute, so what the person saw is what the visit covers. */
export const filesHomeQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: filesHomeKeys.home(workspaceId),
    queryFn: () => api.request<FilesHome>("GET", path(workspaceId)),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });

/** The person saw Home: their visit goes on, or a new one starts (`since` stays put within one). */
export function markHomeSeen(workspaceId: string): Promise<{ since: string | null; lastSeenAt: string }> {
  return api.request("POST", `${path(workspaceId)}/seen`);
}
