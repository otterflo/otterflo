import { isPlanTool, stepName, type NamePart } from "@otterflo/agent-registry/step-names";
import { parseApproval, type Approval } from "@/features/chats/run-types";
import { planText, workedLine, type TurnLine } from "@/features/chats/work-lines";
import { workingText } from "@/features/chats/working-words";
import type { PlanLimit } from "@/features/machines/plan-limit";
import type { RunLocationFields } from "@/features/run-locations/types";
import { macOfRun } from "@/features/runners/macs";
import { isRunEnd } from "./activity-lines";
import { dollars } from "./format";
import { furthestStatus, isGoing, WAITING_HELPERS, type RunStep, type RunView } from "./run-events";
import { shortName } from "./task-display";
import type { ActivityItem, Run, RunStatus, SandboxKind, TaskSummary } from "./types";

/*
 * What a task's page says about an agent's work on it, as plain data: how its run is now, when it stands
 * above the description, the line beside the agent's name, what it did, where that was and what it cost.
 * ./task-run.tsx and ./run-details.tsx draw it.
 */

/** How a run is now: as its events say while they are followed, else as the activity has it. */
export interface RunNow {
  status: RunStatus;
  summary: string | null;
  error: string | null;
  /** A run on the person's own Claude plan that hit its limit: which window, and when it resets. */
  planLimit: PlanLimit | null;
  changedFiles: string[];
  conflicts: string[];
  usage: Run["usage"];
}

export function runNow(run: Run, view: RunView | null | undefined): RunNow {
  const ended = view?.ended ? view : null;
  return {
    status: furthestStatus(view?.status, run.status),
    summary: ended?.summary ?? run.summary,
    error: ended?.error ?? run.error,
    planLimit: ended?.planLimit ?? null,
    changedFiles: ended?.changedFiles ?? run.changedFiles,
    conflicts: ended?.conflicts ?? run.conflicts,
    usage: view?.usage ?? run.usage,
  };
}

/** Why an agent stands above the description: it goes on, it asks something, it is done and someone looks at that, or it ended before it was done. */
export type RunAbove = "going" | "asks" | "review" | "failed" | "stopped";

/** Whether all of its end is told up there. Beside a question of one that has ended, only that question is. */
export const isTold = (why: RunAbove | null): boolean => why !== null && why !== "asks";

/**
 * What stands above the description, or null. A failed run stands there for as long as the task says "Run
 * failed". One that was stopped goes once anything else happens on the task: someone stopped it on purpose.
 */
export function runAbove({
  task,
  run,
  status,
  asks,
  items,
}: {
  task: Pick<TaskSummary, "status" | "running">;
  /** The newest run, or the one at work. */
  run: Run;
  status: RunStatus;
  /** A question of its agent's waits for an answer. */
  asks: boolean;
  items: readonly ActivityItem[];
}): RunAbove | null {
  // Its events say that it ended a moment before the task does. Until then it stays where it is.
  if (isGoing(status) || task.running?.runId === run.id) return "going";
  if (status === "finished" && task.status === "in_review") return "review";
  if (task.status !== "done" && task.status !== "canceled") {
    if (status === "failed") return "failed";
    if (status === "stopped" && !items.some((item) => Date.parse(item.at) > Date.parse(run.finishedAt ?? "") && !isRunEnd(item, run))) return "stopped";
  }
  return asks ? "asks" : null;
}

/**
 * The questions that wait for an answer. A write to an app's account goes on waiting after its run has
 * ended, and the run's events don't say what became of it: then only those that are among the reader's own
 * open questions (`open`) count, once these are known.
 */
export function cardsOf(view: Pick<RunView, "approvals"> | null, going: boolean, open: ReadonlySet<string> | null): Approval[] {
  return (view?.approvals ?? []).flatMap((raw) => {
    const card = raw.resolved || !(going || open?.has(raw.id)) ? null : parseApproval(raw);
    return card ? [card] : [];
  });
}

/** What it did, without the steps that only moved its checklist along. */
export const stepsOf = (view: Pick<RunView, "steps"> | null): RunStep[] => (view?.steps ?? []).filter((step) => step.hidden || !step.tool || !isPlanTool(step.tool));

/** A step in words, with its files as links: "Reading brand.md", then "Read brand.md". A hidden one says where it was, and no more. */
export function stepWords(step: RunStep): NamePart[] {
  if (step.hidden || !step.tool) return [step.title];
  return stepName({ tool: step.tool, title: step.title, paths: step.paths, summary: step.summary, status: step.status }, step.status === "running" ? "live" : "done");
}

/** "Waiting for you", or for whom: the reader first, where several are asked. */
function waitingWords(run: Run, cards: readonly Approval[], me: string): string {
  const whom = cards.find((card) => card.requestedFor.userId === me)?.requestedFor ?? cards[0]?.requestedFor ?? run.startedBy;
  return whom.userId === me ? "Waiting for you" : `Waiting for ${shortName(whom.name)}`;
}

/**
 * The line beside the agent's name: what it does now, whom it waits for, or how long it worked. Null for
 * a run that never began, and while a note under it says what it waits for (`noted`).
 */
export function runLine({
  run,
  status,
  view,
  cards,
  me,
  waitsAt = null,
  noted = false,
}: {
  run: Run;
  status: RunStatus;
  view: RunView | null;
  cards: readonly Approval[];
  me: string;
  /** The computer that is to start it, by name, where it isn't Otterflo's own. */
  waitsAt?: string | null;
  noted?: boolean;
}): TurnLine | null {
  switch (status) {
    case "queued":
      return noted ? null : { state: "waiting", parts: [waitsAt ? `Waiting for ${waitsAt} to start it` : "Waiting for its turn"] };
    case "waiting_approval":
      return { state: "waiting", parts: [waitingWords(run, cards, me)] };
    case WAITING_HELPERS:
      return { state: "waiting", parts: ["Waiting for its subagents"] };
    case "running": {
      const step = stepsOf(view).findLast(({ status }) => status === "running");
      if (step) return { state: "working", parts: stepWords(step) };
      if (view?.thinking) return { state: "working", parts: ["Thinking"] };
      if (view?.streaming) return { state: "working", parts: ["Writing"] };
      const word = workingText(run.id);
      return { state: "working", parts: [word.text], spoken: word.spoken };
    }
    default:
      return run.startedAt ? { state: "done", parts: [workedLine(run)] } : null;
  }
}

const SANDBOXES: Record<SandboxKind, string | null> = {
  docker: "on this server",
  runner: "on a team server",
  desktop: "in the desktop app",
  hosted: "in Otterflo cloud",
  mac: null,
};

/** Where it worked: "on Alex's MacBook Pro", "in Otterflo cloud". Null when nothing says. */
export function placeText(run: Run, place: RunLocationFields, runnerName: string | null = null): string | null {
  const computer = macOfRun(run)?.name ?? (place.location && place.location.kind !== "cloud" ? place.location.name : runnerName);
  if (computer) return `on ${computer}`;
  return place.location ? `in ${place.location.name}` : run.sandbox ? SANDBOXES[run.sandbox.kind] : null;
}

/** What it cost: "$0.12 of $5", "Your Claude plan" or whose plan it was. While that isn't known, how long it may work. */
export function spentText(run: Run, place: RunLocationFields, { status, usage }: Pick<RunNow, "status" | "usage">, me: string): string | null {
  const plan = planText({ ...run, location: place.location });
  if (plan) return run.startedBy.userId === me ? plan : `${shortName(run.startedBy.name)}'s own plan`;
  if (typeof usage.costCents === "number") return `${dollars(Math.round(usage.costCents))} of ${dollars(run.budget.maxCostCents)}`;
  return isGoing(status) ? `${run.budget.maxMinutes} min budget` : null;
}
