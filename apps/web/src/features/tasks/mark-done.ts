import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { Turns } from "@/features/changes/in-turns";
import { errorMessage } from "./api";
import { needsFixing, type DropPlan } from "./board";
import type { MoveOutcome } from "./move";
import { taskKeys, useSendMove } from "./queries";
import { compareRanks, isRank, rankBetween } from "./rank";
import type { TaskSummary, UpdateTaskInput } from "./types";

/*
 * "Mark done": for one task, for several that are picked, and for a lead's task with the ones its
 * subagents finished. All of them go to the top of Done, where people look for what was just done, and
 * Undo puts each back in the place it had.
 */

type Send = (task: TaskSummary, plan: DropPlan) => Promise<MoveOutcome>;

/** What it can finish: a task that reads as one, isn't finished or canceled, and that no agent works on now. */
export const canFinish = (task: TaskSummary): boolean =>
  Boolean(task.id && task.status && !needsFixing(task) && !task.running && task.status !== "done" && task.status !== "canceled");

/** The parts a lead gave to its subagents that only wait to be looked at. They are done with the lead's own task. */
export const partsToFinish = (tasks: readonly TaskSummary[], leadId: string): TaskSummary[] => tasks.filter((task) => task.parent?.id === leadId && task.status === "in_review" && canFinish(task));

/** Places above everything a team has in Done, in the order of `tasks`. */
export function ranksOnTop(tasks: readonly TaskSummary[], all: readonly TaskSummary[]): Map<string, string> {
  const tops = new Map<string | null, string | null>();
  const ranks = new Map<string, string>();
  for (const task of [...tasks].reverse()) {
    if (!task.id) continue;
    if (!tops.has(task.teamId)) {
      const taken = all.filter((other) => other.status === "done" && other.teamId === task.teamId && isRank(other.rank)).map((other) => other.rank!);
      tops.set(task.teamId, taken.sort(compareRanks)[0] ?? null);
    }
    try {
      const rank = rankBetween(null, tops.get(task.teamId) ?? null);
      ranks.set(task.id, rank);
      tops.set(task.teamId, rank);
    } catch {
      // No place is left above them: the server puts it last.
    }
  }
  return ranks;
}

/** Four at a time, in the order they come. */
const inTurns = <In, Out>(items: readonly In[], work: (item: In) => Promise<Out>): Promise<Out[]> => {
  const turns = new Turns(4);
  return Promise.all(items.map((item) => turns.run(() => work(item))));
};

export interface Finished {
  /** As they were before, for Undo. */
  done: TaskSummary[];
  left: { task: TaskSummary; why: string }[];
}

const whyNot = (outcome: MoveOutcome): string | null =>
  outcome.kind === "moved" ? null : outcome.kind === "conflict" ? "Someone changed it a moment ago." : errorMessage(outcome.error);

const toDone = (task: TaskSummary, ranks: ReadonlyMap<string, string>) => {
  const rank = ranks.get(task.id!);
  return { status: "done" as const, ...(rank ? { rank } : {}) };
};

export async function finishTasks(tasks: readonly TaskSummary[], all: readonly TaskSummary[], send: Send, ranks: ReadonlyMap<string, string> = ranksOnTop(tasks, all)): Promise<Finished> {
  const outcomes = await inTurns(tasks, (task) => send(task, toDone(task, ranks)));
  const finished: Finished = { done: [], left: [] };
  tasks.forEach((task, index) => {
    const why = whyNot(outcomes[index]!);
    if (why === null) finished.done.push(task);
    else finished.left.push({ task, why });
  });
  return finished;
}

/** Each one back to the status and the place it had. Returns the ones that couldn't go back. */
export async function putBack(tasks: readonly TaskSummary[], send: Send): Promise<Finished["left"]> {
  const outcomes = await inTurns(tasks, (task) => send(task, { status: task.status!, ...(isRank(task.rank) ? { rank: task.rank } : {}) }));
  return tasks.flatMap((task, index) => {
    const why = whyNot(outcomes[index]!);
    return why === null ? [] : [{ task, why }];
  });
}

const parts = (count: number) => (count === 1 ? "a task its subagent did" : `${count} tasks its subagents did`);

/** "SAL-18 is done", "4 tasks are done", "DEV-12 is done, and 4 tasks its subagents did". */
export function doneText({ done }: Pick<Finished, "done">, leadId?: string): string {
  if (leadId && done.some((task) => task.id === leadId)) return done.length > 1 ? `${leadId} is done, and ${parts(done.length - 1)}` : `${leadId} is done`;
  return done.length === 1 ? `${done[0]!.id} is done` : `${done.length} tasks are done`;
}

const leftText = (left: Finished["left"]) => (left.length === 1 ? `${left[0]!.task.id}: ${left[0]!.why}` : left.map(({ task }) => task.id).join(", "));

/** From a task's own page, where its description may still be on its way. */
export interface FromPage {
  /** Saves the page's task, the first one, after the words that wait. It says by itself why it didn't go. */
  change: (input: UpdateTaskInput) => Promise<boolean>;
  /** What to say instead of "SAL-18 is done". */
  says?: string;
}

/**
 * Marks tasks done and says so, with Undo. With `leadId`, that task's subagents' parts are among them.
 * With `page`, the first task is the one that is open there: the others follow only once it is done.
 */
export function useMarkDone(workspaceId: string): (tasks: readonly TaskSummary[], leadId?: string, page?: FromPage) => Promise<void> {
  const send = useSendMove(workspaceId);
  const queryClient = useQueryClient();
  return useCallback(
    async (tasks, leadId, page) => {
      const all = queryClient.getQueryData<TaskSummary[]>(taskKeys.list(workspaceId, {})) ?? [];
      const ranks = ranksOnTop(tasks, all);
      const [open] = page ? tasks : [];
      if (page && !(open && (await page.change(toDone(open, ranks))))) return;
      const finished = await finishTasks(open ? tasks.slice(1) : tasks, all, send, ranks);
      if (open) finished.done.unshift(open);
      const { done, left } = finished;
      const undo = async () => {
        const stuck = await putBack(done, send);
        if (stuck.length > 0) toast.error(stuck.length === 1 ? `Couldn't put back ${stuck[0]!.task.id}` : `Couldn't put back ${stuck.length} tasks`, { description: leftText(stuck) });
      };
      if (left.length > 0) {
        toast.error(left.length === 1 ? `Couldn't finish ${left[0]!.task.id}` : `Couldn't finish ${left.length} tasks`, { description: left.length === 1 ? left[0]!.why : leftText(left) });
      }
      if (done.length > 0) toast.success((done.length === 1 && page?.says) || doneText(finished, leadId), { action: { label: "Undo", onClick: () => void undo() } });
    },
    [queryClient, workspaceId, send],
  );
}
