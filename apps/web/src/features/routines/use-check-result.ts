import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { filesHomeKeys } from "@/features/files/home/api";
import { canFinish, finishTasks, putBack } from "@/features/tasks/mark-done";
import { taskKeys, taskQuery, useSendMove } from "@/features/tasks/queries";
import type { TaskSummary } from "@/features/tasks/types";
import { errorText, routineKeys, routinesApi } from "./api";
import type { Routine, RoutineResult } from "./types";

/*
 * "Looks good": what a routine made is checked by the one who was named for it, on the routine's page as in
 * the Inbox (contracts/routines.md, "Keeper"). The task it made is done with it, when the person may finish
 * that. Undo takes back both.
 */

export interface CheckContext {
  workspaceId: string;
  queryClient: QueryClient;
  /** Moves a task. */
  send: ReturnType<typeof useSendMove>;
  /** The app's own; tests pass fakes. */
  api?: Pick<typeof routinesApi, "checkResults" | "uncheckResult">;
  notify?: Pick<typeof toast, "success" | "error">;
}

/** The page's starts are read again before this is over, so that the button goes when the news is there. */
async function refresh({ queryClient, workspaceId }: CheckContext, routineId: string): Promise<void> {
  // The Inbox's results are read with the tasks.
  void queryClient.invalidateQueries({ queryKey: taskKeys.all(workspaceId) });
  void queryClient.invalidateQueries({ queryKey: filesHomeKeys.home(workspaceId) });
  await queryClient.invalidateQueries({ queryKey: routineKeys.firings(workspaceId, routineId) });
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

export async function checkResult(context: CheckContext, routine: Pick<Routine, "id" | "name">, { run, taskId }: Pick<RoutineResult, "run" | "taskId">): Promise<void> {
  const { workspaceId, send, api = routinesApi, notify = toast } = context;
  if (!run) return;
  let isMine: boolean;
  try {
    isMine = (await api.checkResults(workspaceId, [run.id])).runIds.includes(run.id);
  } catch (error) {
    notify.error("Couldn't mark it checked", { description: errorText(error) });
    return;
  }
  // Checked already, or somebody else's by now: the page says which.
  if (!isMine) return refresh(context, routine.id);

  const tasks = taskId ? finishItsTask(context, taskId) : Promise.resolve([]);
  const undo = async () => {
    try {
      await api.uncheckResult(workspaceId, run.id);
      await putBack(await tasks, send);
    } catch (error) {
      notify.error("Couldn't undo it", { description: errorText(error) });
    }
    await refresh(context, routine.id);
  };
  notify.success(`You checked ${routine.name}`, { action: { label: "Undo", onClick: () => void undo() } });
  await tasks;
  await refresh(context, routine.id);
}

/** `checking`: the results that are on their way, by id. */
export function useCheckResult(routine: Pick<Routine, "id" | "name">): { check: (result: RoutineResult) => void; checking: ReadonlySet<string> } {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const send = useSendMove(workspace.id);
  const [checking, setChecking] = useState<ReadonlySet<string>>(new Set());
  const { id, name } = routine;
  const check = useCallback(
    (result: RoutineResult) => {
      setChecking((now) => new Set(now).add(result.id));
      void checkResult({ workspaceId: workspace.id, queryClient, send }, { id, name }, result).finally(() => setChecking((now) => new Set([...now].filter((other) => other !== result.id))));
    },
    [workspace.id, queryClient, send, id, name],
  );
  return { check, checking };
}
