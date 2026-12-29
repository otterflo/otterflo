import { api } from "@/lib/api";
import type { RunKind, RunStatus } from "@/features/chats/run-types";

/*
 * The Inbox's own endpoints (contracts/product-api.md, "Inbox"): the results of routines the person was
 * named to check, one per run, and that they checked them, with its undo. The API calls them reviews, and
 * keeps those of every other run of theirs too. Their approvals come from the approvals list
 * (features/chats/api.ts).
 */

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;

export type ReviewStatus = "open" | "handled" | "all";

/** `{ added, removed }` lines across the run's files; null until counted, or when nothing could be compared. */
export interface LineCounts {
  added: number;
  removed: number;
}

export interface InboxReview {
  runId: string;
  kind: RunKind;
  taskId: string | null;
  chatId: string | null;
  /** Its task's or chat's title as it is now; null when it has none, or the person can't open it any more. */
  title: string | null;
  /** A fix run's file (contracts/agent-runs.md, "Fix with agent"): it opens in the run sheet. Null for other runs. */
  path: string | null;
  agent: { id: string; name: string };
  status: RunStatus;
  finishedAt: string | null;
  /** Files the run changed; null until counted, and for a run that changed none. */
  files: number | null;
  /** Of those, the ones the person kept or rewound (at the run's version or later). */
  kept: number | null;
  rewound: number | null;
  lines: LineCounts | null;
  /** When the person marked it done. */
  doneAt: string | null;
  /** When the last of its files was kept or rewound, once every one has been. */
  reviewedAt: string | null;
  /** The earlier of the two; null while the review is open. */
  handledAt: string | null;
  /**
   * For a routine's result the person holds (contracts/routines.md, "Keeper"): the routine, its lane,
   * the deadline and the backup who gets it then. Null for every other review.
   */
  routine: InboxReviewRoutine | null;
}

export interface InboxReviewRoutine {
  id: string;
  name: string;
  lane: string | null;
  dueAt: string | null;
  late: boolean;
  /** Who holds it now: the backup, once the first person let the deadline pass. */
  holder: { userId: string; name: string } | null;
  backup: { userId: string; name: string } | null;
}

function parsePerson(value: unknown): { userId: string; name: string } | null {
  const data = value && typeof value === "object" ? (value as Data) : null;
  const userId = str(data?.userId);
  return userId ? { userId, name: str(data?.name) ?? "" } : null;
}

function parseReviewRoutine(value: unknown): InboxReviewRoutine | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Data;
  const id = str(data.id);
  const name = str(data.name);
  if (!id || !name) return null;
  return {
    id,
    name,
    lane: str(data.lane),
    dueAt: str(data.dueAt),
    late: data.late === true,
    holder: parsePerson(data.holder),
    backup: parsePerson(data.backup),
  };
}

type Data = Record<string, unknown>;
const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const count = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);

/** A review as the API sends it, or null when it has no run. */
export function parseInboxReview(value: unknown): InboxReview | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Data;
  const runId = str(data.runId);
  if (!runId) return null;
  const agent = data.agent && typeof data.agent === "object" ? (data.agent as Data) : {};
  const lines = data.lines && typeof data.lines === "object" ? (data.lines as Data) : null;
  const added = count(lines?.added);
  const removed = count(lines?.removed);
  return {
    runId,
    kind: data.kind === "task" ? "task" : data.kind === "fix" ? "fix" : "chat",
    taskId: str(data.taskId),
    chatId: str(data.chatId),
    title: str(data.title),
    path: str(data.path),
    agent: { id: str(agent.id) ?? "", name: str(agent.name) ?? "" },
    status: (str(data.status) ?? "finished") as RunStatus,
    finishedAt: str(data.finishedAt),
    files: count(data.files),
    kept: count(data.kept),
    rewound: count(data.rewound),
    lines: added !== null && removed !== null ? { added, removed } : null,
    doneAt: str(data.doneAt),
    reviewedAt: str(data.reviewedAt),
    handledAt: str(data.handledAt),
    routine: parseReviewRoutine(data.routine),
  };
}

export function parseInboxReviews(value: unknown): InboxReview[] {
  if (!Array.isArray(value)) return [];
  return value.map(parseInboxReview).filter((item): item is InboxReview => item !== null);
}

export const inboxApi = {
  /**
   * The person's reviews, newest first: open, handled, or all; handled at or after `since`. `only: "routines"`:
   * the results of routines they were named to check, without what else their agents changed.
   */
  listReviews: async (workspaceId: string, query: { status?: ReviewStatus; only?: "routines"; since?: string; limit?: number } = {}): Promise<InboxReview[]> => {
    const params = new URLSearchParams({ status: query.status ?? "all" });
    if (query.only) params.set("only", query.only);
    if (query.since) params.set("since", query.since);
    if (query.limit) params.set("limit", String(query.limit));
    return parseInboxReviews(await api.request<unknown>("GET", `${ws(workspaceId)}/inbox/reviews?${params}`));
  },
  /** Marks these runs' reviews done, and never "all" that are open: what an agent changed besides is among those. Answers the runs it marked. */
  markDone: async (workspaceId: string, runIds: readonly string[]): Promise<string[]> => {
    const answer = await api.request<{ runIds?: unknown }>("POST", `${ws(workspaceId)}/inbox/done`, { runIds });
    return Array.isArray(answer?.runIds) ? answer.runIds.filter((id): id is string => typeof id === "string") : [];
  },
  /** Back to open (unless every file is reviewed). */
  undoDone: (workspaceId: string, runId: string) => api.request<void>("DELETE", `${ws(workspaceId)}/inbox/done/${encodeURIComponent(runId)}`),
};
