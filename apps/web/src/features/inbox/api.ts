import { api } from "@/lib/api";
import type { RunKind, RunStatus } from "@/features/chats/run-types";

/*
 * The Inbox's own endpoints (contracts/product-api.md, "Inbox"): the person's reviews, one per run
 * of theirs that changed files (a fix run's included) or put a task in review, and Mark all done with its undo. Their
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
  backup: { userId: string; name: string } | null;
}

function parseReviewRoutine(value: unknown): InboxReviewRoutine | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Data;
  const id = str(data.id);
  const name = str(data.name);
  if (!id || !name) return null;
  const backup = data.backup && typeof data.backup === "object" ? (data.backup as Data) : null;
  const backupId = str(backup?.userId);
  return {
    id,
    name,
    lane: str(data.lane),
    dueAt: str(data.dueAt),
    late: data.late === true,
    backup: backupId ? { userId: backupId, name: str(backup?.name) ?? "" } : null,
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

/** The mark beside each part of a review's outcome (W30): ✓ kept, ↩ rewound, ✓✓ marked done. */
export type ReviewMark = "kept" | "rewound" | "done";

/**
 * How a handled review ended, from the person's side (W30): "You kept all 4", "2 kept" and
 * "1 rewound", "You rewound all 3"; marked done before every file was reviewed, "Done, kept 1 of 3"
 * or "Done, not reviewed".
 */
export function reviewOutcomeParts(review: Pick<InboxReview, "files" | "kept" | "rewound">): Array<{ mark: ReviewMark; text: string }> {
  const files = review.files ?? 0;
  const kept = review.kept ?? 0;
  const rewound = review.rewound ?? 0;
  if (files > 0 && kept + rewound >= files) {
    if (kept >= files) return [{ mark: "kept", text: files === 1 ? "You kept it" : `You kept all ${files}` }];
    if (rewound >= files) return [{ mark: "rewound", text: files === 1 ? "You rewound it" : `You rewound all ${files}` }];
    return [
      { mark: "kept", text: `${kept} kept` },
      { mark: "rewound", text: `${rewound} rewound` },
    ];
  }
  if (files === 0) return [{ mark: "done", text: "Marked done" }];
  if (kept && rewound) return [{ mark: "done", text: `Done, kept ${kept}, rewound ${rewound} of ${files}` }];
  if (kept) return [{ mark: "done", text: `Done, kept ${kept} of ${files}` }];
  if (rewound) return [{ mark: "done", text: `Done, rewound ${rewound} of ${files}` }];
  return [{ mark: "done", text: "Done, not reviewed" }];
}

/** The outcome in one line, for places with room for text only. */
export function reviewOutcome(review: Pick<InboxReview, "files" | "kept" | "rewound">): string {
  return reviewOutcomeParts(review)
    .map((part) => part.text)
    .join(", ");
}
