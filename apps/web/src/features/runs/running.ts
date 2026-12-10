import { isPlanTool } from "@otterflo/agent-registry/step-names";
import { duration } from "@/features/chats/format";
import { pendingApprovalFor, type RunState, type StepView } from "@/features/chats/run-state";
import { stepNameOf, stepTextOf, type NamePart } from "@/features/chats/work-lines";
import { workingText } from "@/features/chats/working-words";
import { isActiveRunStatus, type RunKind, type RunStatus } from "@/features/chats/run-types";
import { displayNameOfPath } from "@/features/files/display-name";
import { liveRows } from "@/features/swarms/events";
import { goingCount, waitingLine } from "@/features/swarms/words";
import type { ActiveRunEntry, ActiveRunKind, ActiveRunStatus } from "./api";

/*
 * The Running list (the activity bar's "Running" item): each run the API lists, kept live by the
 * run's own events where this tab reads them. A run that ended here leaves the list at once,
 * before the next read. Plain TypeScript: the rows, the item's state and the labels are tested
 * without a browser.
 */

export interface RunningRow {
  id: string;
  kind: ActiveRunKind;
  /** "Draft launch emails", "Fixing Instagram feed ad 4:5", the routine's name. */
  title: string;
  /** A task run's key, `MKT-12`, shown before its title. */
  taskKey: string | null;
  target: ActiveRunEntry["target"];
  status: ActiveRunStatus;
  waiting: ActiveRunEntry["waiting"];
  /** The line saying what it is doing now. */
  step: string | null;
  /** The same in parts, from the run's events, so its files and tasks open; null when only the list said. */
  stepParts: NamePart[] | null;
  place: ActiveRunEntry["place"];
  startedAt: string;
  costUsd: number | null;
  agentName: string;
  startedBy: ActiveRunEntry["startedBy"];
  canStop: boolean;
  /** Stop was pressed here and the run hasn't ended yet. */
  stopping: boolean;
  /**
   * A run that started agents (contracts/agent-swarms.md): how many are going, of how many, from its
   * own events when this tab reads them, else the list. While it waits for them (`waiting_helpers`)
   * the row says "Waiting for 2 of 3 agents", and it isn't at work: the badge doesn't count it.
   */
  agents?: { going: number; total: number } | null;
}

/** Still going: at work, or a lead waiting for the agents it started. */
function isGoingStatus(status: string | null | undefined): boolean {
  return isActiveRunStatus(status) || status === "waiting_helpers";
}

/** A lead's agents: as its events tell when this tab reads them, else as the list said. */
function agentsOf(entry: Pick<ActiveRunEntry, "helpers">, live: RunState | null | undefined): RunningRow["agents"] {
  const rows = liveRows(live?.swarm);
  if (!rows.length) return entry.helpers;
  return { going: goingCount(rows), total: Math.max(rows.length, entry.helpers?.total ?? 0) };
}

/** The step the run is on: its newest running step, else its newest step (plan steps have no line). Null before its first. */
function currentStep(state: Pick<RunState, "blocks">): StepView | null {
  let newest: StepView | null = null;
  for (let block = state.blocks.length - 1; block >= 0; block--) {
    const candidate = state.blocks[block]!;
    if (candidate.kind !== "steps") continue;
    for (let index = candidate.steps.length - 1; index >= 0; index--) {
      const step = candidate.steps[index]!;
      if (step.hidden === undefined && isPlanTool(step.tool)) continue;
      if (step.status === "running") return step;
      newest ??= step;
    }
    if (newest) break;
  }
  return newest;
}

/**
 * What the run is doing now, named as the work line names it ("Reading brand.md"; "Read brand.md"
 * once that step is done), or a hidden step's place ("A step in Customer data"). Null before its first.
 */
export function currentStepOf(state: Pick<RunState, "blocks">): string | null {
  const step = currentStep(state);
  return step ? stepTextOf(step) : null;
}

/** The same in parts, its files and tasks as links; null for a hidden step or none. */
export function currentStepParts(state: Pick<RunState, "blocks">): NamePart[] | null {
  const step = currentStep(state);
  return step && step.hidden === undefined ? stepNameOf(step) : null;
}

/** Files whose folder is what people call them: a design's manifest, a project's file. */
const FOLDER_FILES = new Set(["design.json", "project.md"]);

/**
 * A fixed file as people say it: "Instagram feed ad 4:5" for `…/Instagram feed ad 4:5.html`, the
 * design's or project's name for its design.json or project.md.
 */
export function fileTitle(path: string): string {
  const parts = path.split("/").filter(Boolean);
  const name = parts.at(-1) ?? path;
  if (FOLDER_FILES.has(name.toLowerCase()) && parts.length > 1) return displayNameOfPath(`/${parts.slice(0, -1).join("/")}`);
  const shown = displayNameOfPath(path);
  return shown.replace(/\.[a-z0-9]{1,8}$/i, "") || shown;
}

/** "Fixing Instagram feed ad 4:5": a fix run named by its file. */
export function fixTitle(path: string): string {
  return `Fixing ${fileTitle(path)}`;
}

/** The entry's title as the person reads it. */
export function entryTitle(entry: Pick<ActiveRunEntry, "kind" | "title" | "target">): string {
  if (entry.kind === "fix" && entry.target.path) return fixTitle(entry.target.path);
  return entry.title || (entry.kind === "task" ? (entry.target.taskId ?? "Task") : entry.kind === "routine" ? "Routine" : "Chat");
}

/**
 * One row: the API's entry, with what the run's events said since. Null once the run ended here,
 * so it leaves the list before the next read.
 */
export function runningRow(entry: ActiveRunEntry, live: RunState | null | undefined, viewerId: string): RunningRow | null {
  const loaded = Boolean(live && (live.lastSeq > 0 || live.run));
  if (live && loaded && (live.ended || (live.status !== null && !isGoingStatus(live.status)))) return null;
  const status: ActiveRunStatus = live && loaded && live.status && isGoingStatus(live.status) ? (live.status as ActiveRunStatus) : entry.status;
  // A lead waiting for its agents ended its turn: no step is going, and it waits for its agents, not the person.
  const parked = status === "waiting_helpers";
  const approval = live && live.lastSeq > 0 ? pendingApprovalFor(live, viewerId) : null;
  let waiting = entry.waiting;
  if (approval) waiting = { kind: "approval", label: approval.title || "Answer a request" };
  // Its events say the card was answered: it waits no more.
  else if (live && live.lastSeq > 0 && waiting?.kind === "approval") waiting = null;
  // It started: it no longer waits for a place.
  if (waiting?.kind === "place" && status !== "queued") waiting = null;
  // Its own card for the person (a decision card it asked before it parked) still waits; nothing else does.
  if (parked && waiting?.kind === "place") waiting = null;
  const cents = live?.usage?.costCents ?? live?.run?.usage.costCents;
  return {
    id: entry.id,
    kind: entry.kind,
    title: entryTitle(entry),
    taskKey: entry.kind === "task" || (entry.kind === "routine" && entry.target.taskId) ? (entry.target.taskId ?? null) : null,
    target: entry.target,
    status,
    waiting,
    step: parked ? null : ((live ? currentStepOf(live) : null) ?? entry.currentStep),
    stepParts: parked || !live ? null : currentStepParts(live),
    place: entry.place,
    startedAt: live?.run?.startedAt ?? entry.startedAt,
    costUsd: typeof cents === "number" && Number.isFinite(cents) && cents > 0 ? cents / 100 : entry.costUsd,
    agentName: entry.agent.name || "Agent",
    startedBy: entry.startedBy,
    canStop: entry.canStop,
    stopping: live?.stopping ?? false,
    agents: agentsOf(entry, live),
  };
}

/** Every listed run that is still at work, live. Waiting rows first, then newest first, as listed. */
export function runningRows(
  entries: readonly ActiveRunEntry[],
  live: (runId: string) => RunState | null | undefined,
  viewerId: string,
): RunningRow[] {
  const rows = entries.map((entry) => runningRow(entry, live(entry.id), viewerId)).filter((row): row is RunningRow => row !== null);
  return [...rows.filter((row) => row.waiting), ...rows.filter((row) => !row.waiting)];
}

/**
 * The runs at work, how many wait for the person, the changes waiting for review (shown in the
 * popover), and the leads waiting for the agents they started: listed, but not at work, so the
 * badge leaves them out (their agents count, each a run of its own).
 */
export interface RunningSummary {
  running: number;
  waiting: number;
  toReview: number;
  leads?: number;
}

export function runningSummary(rows: readonly Pick<RunningRow, "waiting" | "status">[], toReview = 0): RunningSummary {
  const leads = rows.filter((row) => row.status === "waiting_helpers").length;
  return { running: rows.length - leads, waiting: rows.filter((row) => row.waiting).length, toReview, ...(leads ? { leads } : {}) };
}

/**
 * What the activity bar's item is now: "running" while any run works (the sea and its count);
 * "review" when none works but changes wait for Keep (a review mark and their count); "hidden"
 * when there is neither, so nothing says "Running" while nothing runs.
 */
export type RunningItemKind = "running" | "review" | "hidden";

export function runningItemKind(summary: Pick<RunningSummary, "running" | "toReview" | "leads">): RunningItemKind {
  if (summary.running > 0 || (summary.leads ?? 0) > 0) return "running";
  if (summary.toReview > 0) return "review";
  return "hidden";
}

/** The Running item's one badge: how many runs are at work, on amber when any waits for the person. */
export interface RunningBadge {
  count: number;
  /** "3", or "99+" past 99. */
  text: string;
  /** A run waits for the person: the badge is amber. */
  waiting: boolean;
}

/**
 * The badge on the activity bar's Running item, or null when no run is at work. Only the runs at
 * work count; the changes waiting for review show in the popover, not here.
 */
export function runningBadge(summary: Pick<RunningSummary, "running" | "waiting">): RunningBadge | null {
  if (!(summary.running > 0)) return null;
  return { count: summary.running, text: summary.running > 99 ? "99+" : String(summary.running), waiting: summary.waiting > 0 };
}

/** The item's badge when nothing runs: the changes waiting for review, or null when none does. */
export function reviewBadge(summary: Pick<RunningSummary, "running" | "toReview" | "leads">): RunningBadge | null {
  if (runningItemKind(summary) !== "review") return null;
  return { count: summary.toReview, text: summary.toReview > 99 ? "99+" : String(summary.toReview), waiting: false };
}

/** "2 running · 5 to review", "Nothing running". */
export function summaryLine(summary: Pick<RunningSummary, "running" | "toReview">): string {
  const parts: string[] = [];
  if (summary.running > 0) parts.push(`${summary.running} running`);
  if (summary.toReview > 0) parts.push(`${summary.toReview} to review`);
  return parts.length ? parts.join(" · ") : "Nothing running";
}

/**
 * "Waiting for 2 of 3 subagents": a lead's line while it waits for the subagents it started,
 * whose clock is stopped. Null for any other row.
 */
export function leadWaitLine(row: Pick<RunningRow, "status" | "agents">): string | null {
  if (row.status !== "waiting_helpers") return null;
  const agents = row.agents;
  return agents && agents.total > 0 ? waitingLine(agents.going, agents.total) : "Waiting for its subagents";
}

/** "Just started", "40 s", "2 min". */
export function elapsedLabel(startedAt: string | null | undefined, now: number): string {
  const start = startedAt ? Date.parse(startedAt) : Number.NaN;
  if (!Number.isFinite(start)) return "";
  const ms = now - start;
  return ms < 1000 ? "Just started" : duration(ms);
}

/** "$0.74", "under $0.01", or nothing for a run that cost nothing or has no price. */
export function costLabel(usd: number | null | undefined): string | null {
  if (typeof usd !== "number" || !Number.isFinite(usd) || usd <= 0) return null;
  return usd < 0.01 ? "under $0.01" : `$${usd.toFixed(2)}`;
}

/** Where it runs: "Otterflo cloud", "Alex's MacBook Pro", a server's or runner's name. */
export function placeLabel(place: ActiveRunEntry["place"]): string {
  if (place.kind === "cloud") return place.name || "Otterflo cloud";
  return place.name || (place.kind === "mac" ? "A computer" : place.kind === "machine" ? "Your cloud machine" : "A server");
}

/** Where a row leads: a chat to its chat, a task to its task, anything else to the run sheet. */
export type RunningOpen =
  | { to: "chat"; chatId: string; title: string }
  | { to: "task"; taskId: string; title: string }
  | { to: "sheet"; runId: string; title: string; path?: string };

export function openOf(row: Pick<RunningRow, "id" | "kind" | "target" | "title">): RunningOpen {
  if (row.kind !== "fix" && row.target.taskId) return { to: "task", taskId: row.target.taskId, title: row.title };
  if (row.kind !== "fix" && row.target.chatId) return { to: "chat", chatId: row.target.chatId, title: row.title };
  return { to: "sheet", runId: row.id, title: row.title, ...(row.target.path ? { path: row.target.path } : {}) };
}

// The run sheet -------------------------------------------------------------------------------

export type RunOutcome = "working" | "fixed" | "unfixed" | "finished" | "failed" | "stopped";

/** How a run stands, in the words its sheet's status line uses. */
export function outcomeOf(
  kind: RunKind | ActiveRunKind | null | undefined,
  state: Pick<RunState, "status" | "ended" | "changedFiles">,
): RunOutcome {
  const status: RunStatus | null = state.status;
  if (!state.ended && (status === null || isActiveRunStatus(status))) return "working";
  if (status === "stopped") return "stopped";
  if (kind === "fix") return status === "finished" && state.changedFiles.length > 0 ? "fixed" : "unfixed";
  return status === "failed" ? "failed" : "finished";
}

/**
 * The sheet's line under its title: what it is doing now, or how it ended. While it works with
 * nothing more to say, the run's otter word ("Paddling"), which screen readers hear as `spoken`.
 */
export function outcomeLine(outcome: RunOutcome, step: string | null, waiting: RunningRow["waiting"], runId?: string | null): { text: string; spoken?: string } {
  switch (outcome) {
    case "working":
      if (waiting) return { text: `Waiting for you · ${waiting.label}` };
      return step !== null ? { text: step } : workingText(runId);
    case "fixed":
      return { text: "Fixed it" };
    case "unfixed":
      return { text: "Couldn't fix it" };
    case "finished":
      return { text: "Finished" };
    case "failed":
      return { text: "Failed" };
    case "stopped":
      return { text: "Stopped" };
  }
}
