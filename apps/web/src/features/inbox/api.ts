import { api } from "@/lib/api";
import type { RunKind, RunStatus } from "@/features/chats/run-types";

/*
 * The Inbox's own endpoints (contracts/product-api.md, "Inbox"): the person's reviews, one per run
 * of theirs that changed files or put a task in review, and Mark all done with its undo. Their
 * approvals come from the approvals list (features/chats/api.ts).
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
    kind: data.kind === "task" ? "task" : "chat",
    taskId: str(data.taskId),
    chatId: str(data.chatId),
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
  };
}

export function parseInboxReviews(value: unknown): InboxReview[] {
  if (!Array.isArray(value)) return [];
  return value.map(parseInboxReview).filter((item): item is InboxReview => item !== null);
}

export const inboxApi = {
  /** The person's reviews, newest first: open (Needs you), handled, or all; handled at or after `since`. */
  listReviews: async (workspaceId: string, query: { status?: ReviewStatus; since?: string; limit?: number } = {}): Promise<InboxReview[]> => {
    const params = new URLSearchParams({ status: query.status ?? "all" });
    if (query.since) params.set("since", query.since);
    if (query.limit) params.set("limit", String(query.limit));
    return parseInboxReviews(await api.request<unknown>("GET", `${ws(workspaceId)}/inbox/reviews?${params}`));
  },
  /** Marks reviews done: these runs, or `all` still open. Answers the runs it marked. */
  markDone: async (workspaceId: string, which: { runIds: string[] } | { all: true }): Promise<string[]> => {
    const answer = await api.request<{ runIds?: unknown }>("POST", `${ws(workspaceId)}/inbox/done`, which);
    return Array.isArray(answer?.runIds) ? answer.runIds.filter((id): id is string => typeof id === "string") : [];
  },
  /** Back to open (unless every file is reviewed). */
  undoDone: (workspaceId: string, runId: string) => api.request<void>("DELETE", `${ws(workspaceId)}/inbox/done/${encodeURIComponent(runId)}`),
};

/** Local midnight, as the API's `since`: "Handled today". */
export function startOfToday(now: Date = new Date()): string {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  return today.toISOString();
}

/** How a handled review ended, from the person's side: "You kept 2 of 3 files", "Marked done". */
export function reviewOutcome(review: Pick<InboxReview, "files" | "kept" | "rewound">): string {
  const files = review.files ?? 0;
  const kept = review.kept ?? 0;
  const rewound = review.rewound ?? 0;
  const of = (done: number) => (files > done ? ` of ${files} files` : done === 1 ? " file" : " files");
  if (kept && rewound) return `You kept ${kept}, rewound ${rewound}${of(kept + rewound)}`;
  if (kept) return `You kept ${kept}${of(kept)}`;
  if (rewound) return `You rewound ${rewound}${of(rewound)}`;
  return "Marked done";
}
