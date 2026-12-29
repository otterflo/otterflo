import { useQuery } from "@tanstack/react-query";
import { toolName } from "@/features/chats/approval-text";
import { parseApprovals, type Approval } from "@/features/chats/run-types";
import { useRunsStore } from "@/features/chats/use-runs";
import type { PullPage } from "@/features/github/pull/types";
import type { RunningRow } from "@/features/runs/running";
import { readAskToMerge } from "@/features/swarms/parse";
import { pendingApprovalsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { workWords, type WorkWords } from "./working-on";

/*
 * An agent that asks its person to merge a change waits for the same yes as the change's own page. So
 * Merge on the page answers it, and the page doesn't ask a second time.
 */

/** An agent's question whether to merge this very change, while it waits for the reader. */
export interface AskedMerge {
  approvalId: string;
  runId: string;
  /** The commit it asked about. */
  headSha: string | null;
  /** What else the same run asks the reader. */
  alsoAsks: string | null;
}

export function askedToMerge(approvals: readonly Approval[], page: Pick<PullPage, "repo" | "number">, me: string): AskedMerge | null {
  const waiting = approvals.filter((approval) => approval.status === "pending" && approval.requestedFor.userId === me);
  for (const { id, runId, tool, ...asks } of waiting) {
    if (toolName(tool) !== "ask_to_merge") continue;
    const merge = readAskToMerge(asks);
    if (merge?.number !== page.number || merge.repo?.toLowerCase() !== page.repo.toLowerCase()) continue;
    return { approvalId: id, runId, headSha: merge.headSha, alsoAsks: waiting.find((other) => other.runId === runId && other.id !== id)?.title ?? null };
  }
  return null;
}

/** What the page still says about the agent at work once its Merge answers `asked`: nothing, unless that agent asks something else too. */
export function besideMerge(run: RunningRow, asked: AskedMerge, me: string): WorkWords | null {
  if (run.id !== asked.runId) return workWords(run, me);
  return asked.alsoAsks === null ? null : { state: "asks", text: asked.alsoAsks };
}

/**
 * The question that waits, and its yes: the one the card in the chat gives, so the agent hears it and the
 * card folds. No yes when somebody pushed since it asked: that code it didn't ask about.
 */
export function useAskedToMerge(page: PullPage, workspaceId: string): { asked: AskedMerge | null; yes: (() => Promise<void>) | null } {
  const { me } = useActiveWorkspace();
  const store = useRunsStore();
  // The app reads these for the number at the Inbox already: no clock of its own.
  const approvals = useQuery({ ...pendingApprovalsQuery(workspaceId), refetchInterval: false, select: parseApprovals }).data;
  const asked = page.state === "open" && approvals ? askedToMerge(approvals, page, page.viewer.userId) : null;
  return {
    asked,
    yes: asked && asked.headSha?.toLowerCase() === page.headSha.toLowerCase() ? () => store.decide(asked.runId, asked.approvalId, "allow_once", { by: { userId: me.user.id, name: me.user.name } }) : null,
  };
}
