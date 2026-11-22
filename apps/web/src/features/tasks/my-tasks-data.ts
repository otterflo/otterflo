import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { OPEN_STATUSES, sortTasks } from "./board";
import { approvalsQuery, tasksQuery } from "./queries";
import type { Approval, TaskFilters, TaskSummary } from "./types";

/*
 * My tasks (W20): agents the person started that are still at work or wait for their review,
 * then the open tasks assigned to them. The sidebar counts the same lists.
 */

export const STARTED_BY_ME: TaskFilters = { startedBy: "me", status: ["in_progress", "in_review"] };
export const ASSIGNED_TO_ME: TaskFilters = { assignee: "me", status: OPEN_STATUSES };

export interface MyTasks {
  /** Agents the person started: waiting for them first, then ready to review, then at work. */
  agents: TaskSummary[];
  /** Open tasks assigned to the person, without the ones above. */
  assigned: TaskSummary[];
  /** The person's pending approvals by task ID. */
  waiting: ReadonlyMap<string, Approval>;
  count: number;
  loading: boolean;
  error: unknown;
}

function attention(task: TaskSummary, waiting: ReadonlyMap<string, Approval>): number {
  if (task.id && waiting.has(task.id)) return 0;
  if (task.status === "in_review") return 1;
  if (task.running) return 2;
  return 3;
}

export function useMyTasks(workspaceId: string): MyTasks {
  const started = useQuery(tasksQuery(workspaceId, STARTED_BY_ME));
  const assigned = useQuery(tasksQuery(workspaceId, ASSIGNED_TO_ME));
  const approvals = useQuery(approvalsQuery(workspaceId));

  return useMemo(() => {
    const waiting = new Map<string, Approval>();
    for (const approval of approvals.data ?? []) {
      const taskId = approval.run?.taskId;
      if (approval.status === "pending" && taskId && !waiting.has(taskId)) waiting.set(taskId, approval);
    }
    const agents = sortTasks((started.data ?? []).filter((task) => task.id)).sort(
      (a, b) => attention(a, waiting) - attention(b, waiting),
    );
    const agentIds = new Set(agents.map((task) => task.id));
    const mine = sortTasks((assigned.data ?? []).filter((task) => task.id && !agentIds.has(task.id)));
    return {
      agents,
      assigned: mine,
      waiting,
      count: agents.length + mine.length,
      loading: started.isPending || assigned.isPending,
      error: started.error ?? assigned.error,
    };
  }, [started.data, assigned.data, approvals.data, started.isPending, assigned.isPending, started.error, assigned.error]);
}
