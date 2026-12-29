import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { errorText, plural } from "@/features/chats/format";
import { filesHomeKeys } from "@/features/files/home/api";
import { canFinish, finishTasks, putBack } from "@/features/tasks/mark-done";
import { taskKeys, taskQuery, useSendMove } from "@/features/tasks/queries";
import type { TaskSummary } from "@/features/tasks/types";
import { answeredItems } from "./answered";
import { inboxApi, type InboxReview } from "./api";
import { resultKeyOf } from "./result-rows";
import { inboxKeys } from "./use-inbox";

/*
 * "Looks good": the results of routines the person was named to check are checked, one of them or all
 * that wait. A task such a result put in review is done with it, when the person may move it. Undo puts
 * back both.
 */

export interface CheckContext {
  workspaceId: string;
  queryClient: QueryClient;
  /** Moves a task (`useSendMove`). */
  send: ReturnType<typeof useSendMove>;
  /** Default: the app's own; tests pass fakes. */
  api?: Pick<typeof inboxApi, "markDone" | "undoDone">;
  notify?: Pick<typeof toast, "success" | "error">;
}

/** The tasks that were done with a result, as they were before, for its Undo wherever that is pressed. */
const movedWith = new Map<string, Promise<TaskSummary[]>>();

/** The Inbox's results, and Home's runs, which say where the same ones stand. */
function refresh({ queryClient, workspaceId }: CheckContext): void {
  void queryClient.invalidateQueries({ queryKey: inboxKeys(workspaceId).reviews });
  void queryClient.invalidateQueries({ queryKey: filesHomeKeys.home(workspaceId) });
}

/** A task the person can't move, or that is somewhere else by now, stays where it is: the result is checked all the same. */
async function finishItsTask({ queryClient, workspaceId, send }: CheckContext, taskId: string): Promise<TaskSummary[]> {
  try {
    const task = await queryClient.fetchQuery({ ...taskQuery(workspaceId, taskId), staleTime: 0, retry: false });
    if (task.status !== "in_review" || !canFinish(task)) return [];
    return (await finishTasks([task], queryClient.getQueryData<TaskSummary[]>(taskKeys.list(workspaceId, {})) ?? [], send)).done;
  } catch {
    return [];
  }
}

/** Checks these results and says so, with Undo. Throws when the server doesn't take it. */
export async function checkResults(context: CheckContext, results: readonly InboxReview[]): Promise<void> {
  const { api = inboxApi, notify = toast } = context;
  if (!results.length) return;
  await api.markDone(
    context.workspaceId,
    results.map((result) => result.runId),
  );
  for (const { runId, taskId } of results) if (taskId) movedWith.set(runId, finishItsTask(context, taskId));
  refresh(context);
  const [first] = results;
  notify.success(results.length === 1 ? `You checked ${first!.routine?.name ?? first!.title ?? "it"}` : `You checked ${results.length} results`, {
    action: { label: "Undo", onClick: () => void uncheckResults(context, results) },
  });
}

/** They wait again, and so do their tasks. Whether all of them went back. */
export async function uncheckResults(context: CheckContext, results: readonly InboxReview[]): Promise<boolean> {
  const { api = inboxApi, notify = toast, send } = context;
  const back = async ({ runId }: InboxReview) => {
    await api.undoDone(context.workspaceId, runId);
    answeredItems.back(resultKeyOf(runId));
    const tasks = await movedWith.get(runId);
    movedWith.delete(runId);
    if (tasks?.length) await putBack(tasks, send);
  };
  const outcomes = await Promise.allSettled(results.map(back));
  refresh(context);
  const failed = outcomes.filter((outcome) => outcome.status === "rejected");
  if (failed.length) notify.error(results.length === 1 ? "Couldn't undo it" : `Couldn't put back ${plural(failed.length, "result", "results")}`, { description: errorText(failed[0]!.reason) });
  return failed.length === 0;
}

export function useCheckResults() {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const send = useSendMove(workspace.id);
  return useMemo(() => {
    const context: CheckContext = { workspaceId: workspace.id, queryClient, send };
    return {
      check: (results: readonly InboxReview[]) => checkResults(context, results),
      uncheck: (results: readonly InboxReview[]) => uncheckResults(context, results),
    };
  }, [workspace.id, queryClient, send]);
}
