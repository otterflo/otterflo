import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { readStored, writeStored } from "@/lib/local-storage";
import { personKey } from "@/lib/person-storage";
import { workingText } from "@/features/chats/working-words";
import { taskKeys } from "./queries";
import type { Run, RunMode, StartRunInput } from "./types";

/*
 * Running several at once (contracts/github.md, "Running several at once"): runs on up to 20 tasks
 * with one agent, mode and place, the group they make on the board, and moving several of them
 * to another place together. The API has no group of its own: this device remembers the groups it
 * started, and reads each run's state from the API.
 */

/** `POST /v1/workspaces/:id/task-runs` takes at most this many tasks. */
export const MAX_TASK_RUNS = 20;

export interface TaskRunsInput {
  taskIds: string[];
  agent?: string;
  mode?: RunMode;
  /** Each run plans first (contracts/agent-runs.md, "Plan first"). */
  planFirst?: boolean;
  where?: StartRunInput["where"];
}

/** Each start as `POST /v1/tasks/:taskId/runs` would make it; a skip says why in the start's own words. */
export interface TaskRunsResult {
  started: Array<{ taskId: string; run: Run }>;
  skipped: Array<{ taskId: string; reason: string }>;
}

export interface RunsMoveResult {
  moved: Array<{ runId: string; run: Run }>;
  skipped: Array<{ runId: string; reason: string }>;
}

export type Requester = <T>(method: string, path: string, body?: unknown) => Promise<T>;

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;

export function createBatchRunsApi(request: Requester) {
  return {
    startTaskRuns: (workspaceId: string, input: TaskRunsInput) => request<TaskRunsResult>("POST", `${ws(workspaceId)}/task-runs`, input),
    moveRuns: (workspaceId: string, input: { runIds: string[]; where: string }) => request<RunsMoveResult>("POST", `${ws(workspaceId)}/runs/move`, input),
  };
}

export const batchRunsApi = createBatchRunsApi((method, path, body) => api.request(method, path, body));

/** The batch's body from one picker's start: the agent, mode, plan first and place it would give one task. */
export function taskRunsInput(taskIds: readonly string[], start: StartRunInput): TaskRunsInput {
  return {
    taskIds: taskIds.slice(0, MAX_TASK_RUNS),
    agent: start.agent,
    ...(start.mode ? { mode: start.mode } : {}),
    ...(start.planFirst ? { planFirst: true } : {}),
    ...(start.where ? { where: start.where } : {}),
  };
}

/** "The first 20 of 24 run: at most 20 at once.", or null within the cap. */
export function capNote(count: number): string | null {
  return count > MAX_TASK_RUNS ? `The first ${MAX_TASK_RUNS} of ${count} run: at most ${MAX_TASK_RUNS} at once.` : null;
}

const runs = (count: number) => `${count.toLocaleString("en-US")} ${count === 1 ? "run" : "runs"}`;

/** "8 runs started · 2 skipped". */
export function startedText(result: Pick<TaskRunsResult, "started" | "skipped">): string {
  const started = result.started.length ? `${runs(result.started.length)} started` : "No runs started";
  return result.skipped.length ? `${started} · ${result.skipped.length.toLocaleString("en-US")} skipped` : started;
}

/** "3 runs moved · 1 skipped". */
export function movedText(result: Pick<RunsMoveResult, "moved" | "skipped">): string {
  const moved = result.moved.length ? `${runs(result.moved.length)} moved` : "No runs moved";
  return result.skipped.length ? `${moved} · ${result.skipped.length.toLocaleString("en-US")} skipped` : moved;
}

type PlacedRun = Pick<Run, "location" | "sandbox" | "waiting">;

/** Where a run is: its place's name, and whether it is Otterflo's cloud ("in") or a computer ("on"). */
export function placeOf(run: PlacedRun): { name: string; cloud: boolean } | null {
  if (run.location) return { name: run.location.name, cloud: run.location.where === "cloud" || run.location.kind === "cloud" };
  if (run.waiting) return { name: run.waiting.for.name, cloud: run.waiting.for.where === "cloud" };
  if (run.sandbox?.name) return { name: run.sandbox.name, cloud: false };
  return null;
}

export const placePhrase = (place: { name: string; cloud: boolean }) => `${place.cloud ? "in" : "on"} ${place.name}`;

/** "3 on Alex's MacBook Pro, 5 in Otterflo cloud": the most first; runs not placed yet last. */
export function placesText(list: readonly PlacedRun[]): string {
  const counts = new Map<string, { place: { name: string; cloud: boolean }; count: number }>();
  let unplaced = 0;
  for (const run of list) {
    const place = placeOf(run);
    if (!place) {
      unplaced += 1;
      continue;
    }
    const key = `${place.cloud ? "cloud" : "on"}:${place.name}`;
    const known = counts.get(key);
    if (known) known.count += 1;
    else counts.set(key, { place, count: 1 });
  }
  const parts = [...counts.values()]
    .sort((a, b) => b.count - a.count || a.place.name.localeCompare(b.place.name))
    .map(({ place, count }) => `${count.toLocaleString("en-US")} ${placePhrase(place)}`);
  if (unplaced) parts.push(`${unplaced.toLocaleString("en-US")} finding a place`);
  return parts.join(", ");
}

/** The group's line: "8 runs started · 3 on Alex's MacBook Pro, 5 in Otterflo cloud". */
export function groupLine(list: readonly PlacedRun[], count = list.length): string {
  const places = placesText(list);
  return places ? `${runs(count)} started · ${places}` : `${runs(count)} started`;
}

export type RunStateTone = "working" | "waiting" | "done" | "failed" | "stopped";

/** A run's state in a word or two, and its tone for the dot. A working run says its otter word ("Paddling"), which screen readers hear as `spoken`. */
export function runState(run: Pick<Run, "id" | "status" | "waiting">): { label: string; tone: RunStateTone; spoken?: string } {
  switch (run.status) {
    case "queued":
      // The place it waits for is in the row already.
      return run.waiting ? { label: "Waiting", tone: "waiting" } : { label: "Queued", tone: "waiting" };
    case "running": {
      const word = workingText(run.id);
      return { label: word.text, tone: "working", spoken: word.spoken };
    }
    case "waiting_approval":
      return { label: "Waiting for you", tone: "waiting" };
    case "finished":
      return { label: "Done", tone: "done" };
    case "failed":
      return { label: "Failed", tone: "failed" };
    default:
      return { label: "Stopped", tone: "stopped" };
  }
}

/** Working or waiting: the runs "Move to…" takes. */
export function isMovable(run: Pick<Run, "status">): boolean {
  return run.status === "queued" || run.status === "running" || run.status === "waiting_approval";
}

/** "5 working · 3 done": how the group is doing, busiest first. */
export function progressText(list: ReadonlyArray<Pick<Run, "id" | "status" | "waiting">>): string {
  const order: RunStateTone[] = ["working", "waiting", "done", "failed", "stopped"];
  const words: Record<RunStateTone, string> = { working: "working", waiting: "waiting", done: "done", failed: "failed", stopped: "stopped" };
  const counts = new Map<RunStateTone, number>();
  for (const run of list) {
    const { tone } = runState(run);
    counts.set(tone, (counts.get(tone) ?? 0) + 1);
  }
  return order
    .filter((tone) => counts.has(tone))
    .map((tone) => `${counts.get(tone)!.toLocaleString("en-US")} ${words[tone]}`)
    .join(" · ");
}

/**
 * What a page of tasks says in one line about the agents started together: how many are at work, what
 * waits for the person, what hasn't begun, and once nothing goes on anymore how it ended. The runs are
 * the person's own, so an agent that asks something asks them.
 */
export function togetherFacts(list: ReadonlyArray<Pick<Run, "status">>, count: number): { text: string; waits?: boolean }[] {
  const many = (...statuses: Run["status"][]) => list.filter((run) => statuses.includes(run.status)).length;
  const agents = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "agent" : "agents"}`;
  if (list.length === 0) return [{ text: `${agents(count)} started` }];
  const [working, asks, queued, done, failed] = [many("running"), many("waiting_approval"), many("queued"), many("finished"), many("failed")];
  const stopped = list.length - working - asks - queued - done - failed;
  const going = working + asks + queued > 0;
  return [
    ...(working ? [{ text: `${agents(working)} at work` }] : []),
    ...(asks ? [{ text: `${working ? asks.toLocaleString("en-US") : agents(asks)} ${asks === 1 ? "waits" : "wait"} for you`, waits: true }] : []),
    ...(queued ? [{ text: `${working + asks ? queued.toLocaleString("en-US") : agents(queued)} ${queued === 1 ? "hasn't" : "haven't"} started yet` }] : []),
    ...(done && !going ? [{ text: `${agents(done)} ${done === 1 ? "is" : "are"} done` }] : []),
    ...(failed ? [{ text: `${failed.toLocaleString("en-US")} failed` }] : []),
    ...(stopped && !going ? [{ text: `${stopped.toLocaleString("en-US")} stopped` }] : []),
  ];
}

// --- the groups this device started -----------------------------------------------------------

export interface RunGroupEntry {
  runId: string;
  taskId: string;
  title: string;
}

export interface RunGroup {
  id: string;
  startedAt: string;
  entries: RunGroupEntry[];
  skipped: Array<{ taskId: string; title: string; reason: string }>;
}

/** The group a batch made, with each task's title as the board showed it. */
export function groupFromResult(result: TaskRunsResult, titles: ReadonlyMap<string, string>, startedAt: string, id = `group-${startedAt}`): RunGroup {
  return {
    id,
    startedAt,
    entries: result.started.map(({ taskId, run }) => ({ runId: run.id, taskId, title: titles.get(taskId) ?? taskId })),
    skipped: result.skipped.map(({ taskId, reason }) => ({ taskId, title: titles.get(taskId) ?? taskId, reason })),
  };
}

/** A move stops each run and starts a new one: the group follows the new runs. */
export function applyMoves(group: RunGroup, moved: RunsMoveResult["moved"]): RunGroup {
  if (moved.length === 0) return group;
  const next = new Map(moved.map(({ runId, run }) => [runId, run.id]));
  return { ...group, entries: group.entries.map((entry) => (next.has(entry.runId) ? { ...entry, runId: next.get(entry.runId)! } : entry)) };
}

/** The groups kept on the board: the newest few. */
export const MAX_RUN_GROUPS = 3;

const isEntry = (value: unknown): value is RunGroupEntry =>
  Boolean(value) && typeof value === "object" && ["runId", "taskId", "title"].every((key) => typeof (value as Record<string, unknown>)[key] === "string");

function isGroups(value: unknown): value is RunGroup[] {
  return (
    Array.isArray(value) &&
    value.every(
      (group) =>
        group &&
        typeof group === "object" &&
        typeof group.id === "string" &&
        typeof group.startedAt === "string" &&
        Array.isArray(group.entries) &&
        group.entries.every(isEntry) &&
        Array.isArray(group.skipped),
    )
  );
}

type Listener = () => void;

/** One workspace's groups on this device, newest first, kept across reloads. */
export class RunGroups {
  readonly #key: string;
  readonly #stored: boolean;
  readonly #listeners = new Set<Listener>();
  #groups: RunGroup[];

  constructor(workspaceId: string, options: { stored?: boolean } = {}) {
    // Per person: the groups name tasks by their titles (lib/person-storage.ts).
    this.#key = personKey(`otterflo.tasks.${workspaceId}.runGroups`);
    this.#stored = options.stored !== false;
    this.#groups = this.#stored ? readStored<RunGroup[]>(this.#key, [], isGroups) : [];
  }

  get = (): readonly RunGroup[] => this.#groups;

  subscribe = (listener: Listener): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  add(group: RunGroup): void {
    if (group.entries.length === 0) return;
    this.#set([group, ...this.#groups.filter((each) => each.id !== group.id)].slice(0, MAX_RUN_GROUPS));
  }

  moved(groupId: string, moved: RunsMoveResult["moved"]): void {
    this.#set(this.#groups.map((group) => (group.id === groupId ? applyMoves(group, moved) : group)));
  }

  dismiss(groupId: string): void {
    this.#set(this.#groups.filter((group) => group.id !== groupId));
  }

  #set(groups: RunGroup[]): void {
    this.#groups = groups;
    if (this.#stored) writeStored(this.#key, groups);
    for (const listener of this.#listeners) listener();
  }
}

const stores = new Map<string, RunGroups>();

export function runGroups(workspaceId: string): RunGroups {
  // One store per person and workspace: someone else signing in on this device gets their own.
  const key = personKey(workspaceId);
  let store = stores.get(key);
  if (!store) {
    store = new RunGroups(workspaceId);
    stores.set(key, store);
  }
  return store;
}

// --- reads and changes ------------------------------------------------------------------------------

export const runKeys = {
  all: (workspaceId: string) => ["workspaces", workspaceId, "group-runs"] as const,
  run: (workspaceId: string, runId: string) => ["workspaces", workspaceId, "group-runs", runId] as const,
};

export function useStartTaskRuns(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: TaskRunsInput) => batchRunsApi.startTaskRuns(workspaceId, input),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: taskKeys.all(workspaceId) }),
  });
}

export function useMoveRuns(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { runIds: string[]; where: string }) => batchRunsApi.moveRuns(workspaceId, input),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: taskKeys.all(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: runKeys.all(workspaceId) });
    },
  });
}
