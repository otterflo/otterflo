import { useEffect, useRef, useState } from "react";
import { env } from "@/env";
import { hiddenNames, hiddenStepsLead } from "@/features/chats/hidden-text";
import { parsePlanEntries, type PlanEntry } from "@/features/chats/run-types";
import { readPluginApproval } from "@/features/plugins/approval";
import { placeAfterEvent } from "@/features/run-locations/place-events";
import type { RunLocationFields } from "@/features/run-locations/types";
import type { Approval, Run, RunStatus } from "./types";
import { type PlanLimit, planLimitOf } from "@/features/machines/plan-limit";
import { parseDoneAction, withDoneAction, type DoneAction } from "@/features/runs/done-actions";
import { parseRunNotice, type RunNotice } from "@/features/runs/run-notice";

/*
 * A run's server-sent events (contracts/agent-runs.md, "Events"), folded into what the run
 * card shows: its status, steps, approval cards, the agent's latest words and how it ended.
 */

export interface RunStep {
  stepId: string;
  title: string;
  tool: { name: string; server: string } | null;
  status: "running" | "ok" | "error" | "denied";
  summary: string | null;
  /** The workspace paths it acts on, when the runner said (only those the reader can open). */
  paths?: string[];
  /** Hidden from this reader: its title names only where it worked. */
  hidden?: boolean;
}

export interface RunApproval extends Approval {
  /** Set once someone answered it, the run ended or it expired. */
  resolved: { status: string; decision: string | null } | null;
}

export interface RunView {
  status: RunStatus | null;
  run: Run | null;
  steps: RunStep[];
  approvals: RunApproval[];
  /** What the agent did on its own that can be undone (`action.done`), in order. */
  done: DoneAction[];
  /** The text since the last completed message, while it streams. */
  streaming: string;
  /** The agent is thinking (`thought.delta`), and has done nothing else since. */
  thinking: boolean;
  /** The agent's plan as it last said (`plan.updated`); null before one, or when it is hidden from the reader. */
  plan: PlanEntry[] | null;
  /** The last complete message from the agent. */
  lastMessage: string | null;
  summary: string | null;
  error: string | null;
  /** A run on the person's own Claude plan that hit its limit (`run.failed`'s `planLimit`). */
  planLimit: PlanLimit | null;
  usage: Run["usage"] | null;
  changedFiles: string[];
  conflicts: string[];
  stoppedBy: string | null;
  /** The same person, by their id. Null too when it wasn't a person. */
  stoppedById: string | null;
  ended: boolean;
  lastSeq: number;
  /**
   * Where it is and what it waits for, as `run.waiting`, `run.rerouted` and `run.started` said
   * since the card loaded (contracts/run-locations.md), over the Run's own fields. Null: nothing yet.
   */
  place: RunLocationFields | null;
  /** Why it got no repo checkouts, as its last `run.notice` said (features/runs/run-notice.ts); null without one. */
  notice: RunNotice | null;
}

export const emptyRunView: RunView = {
  status: null,
  run: null,
  steps: [],
  approvals: [],
  done: [],
  streaming: "",
  thinking: false,
  plan: null,
  lastMessage: null,
  summary: null,
  error: null,
  planLimit: null,
  usage: null,
  changedFiles: [],
  conflicts: [],
  stoppedBy: null,
  stoppedById: null,
  ended: false,
  lastSeq: 0,
  place: null,
  notice: null,
};

export const RUN_EVENT_TYPES = [
  "run.started",
  "message.delta",
  "message.completed",
  "thought.delta",
  "plan.updated",
  "step.started",
  "step.finished",
  "approval.requested",
  "approval.resolved",
  "run.finished",
  "run.failed",
  "run.stopped",
  "run.waiting",
  "run.rerouted",
  // A lead waiting for the agents it started, and woken again (contracts/agent-swarms.md).
  "run.waiting_helpers",
  "run.woken",
  // What the agent did on its own that can be undone (features/runs/done-actions.ts).
  "action.done",
  // The API's: why a run that would have had repo checkouts got none (features/runs/run-notice.ts).
  "run.notice",
] as const;

/** The agent doing something else, which ends its thinking. */
const ENDS_THINKING = new Set(["message.delta", "message.completed", "step.started", "approval.requested", "run.finished", "run.failed", "run.stopped"]);

type Data = Record<string, unknown>;
const text = (value: unknown): string | null => (typeof value === "string" ? value : null);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

/**
 * Queued, then working (running or waiting for an answer), then ended: finished, failed or
 * stopped. A run's status only moves forward, so a stopped run never shows as running again,
 * whatever comes after `run.stopped` (features/chats/run-state.ts keeps the same order).
 */
function rank(status: RunStatus | null): number {
  if (status === null) return -1;
  if (status === "queued") return 0;
  // A lead waiting for the agents it started is still going (features/swarms).
  if (status === "running" || status === "waiting_approval" || (status as string) === WAITING_HELPERS) return 1;
  return 2;
}

/** `waiting_helpers`: a lead whose turn ended while the agents it started work. The tasks' run statuses predate it. */
export const WAITING_HELPERS = "waiting_helpers" as RunStatus;

/** Whether a run still goes: its turn hasn't come, the agent works, or it waits for someone. */
export const isGoing = (status: RunStatus | null): boolean => rank(status) < 2;

/**
 * The status further along: what a run's events say, or what the API has stored, if that is
 * later. Between two end states, stopped wins: the API keeps a stopped run stopped whatever its
 * last event says (contracts/agent-runs.md, "Events").
 */
export function furthestStatus(live: RunStatus | null | undefined, stored: RunStatus): RunStatus {
  if (!live || rank(live) < rank(stored)) return stored;
  if (rank(live) > rank(stored)) return live;
  return rank(live) === 2 && (live === "stopped" || stored === "stopped") ? "stopped" : live;
}

/** How a run ended: as its last event says, unless someone stopped it first, which it stays. */
function endStatus(view: RunView, said: "finished" | "failed" | "stopped"): RunStatus {
  return view.status === "stopped" ? "stopped" : said;
}

const CANCELED = { status: "canceled", decision: null } as const;

/**
 * Cards nobody answered are canceled once the run stops or ends, except writes to app accounts:
 * those wait for their person until they expire (contracts/plugins.md, "Waiting actions").
 */
function cancelPending(approvals: RunApproval[]): RunApproval[] {
  const ends = (approval: RunApproval) => !approval.resolved && !approval.plugin;
  return approvals.some(ends) ? approvals.map((approval) => (ends(approval) ? { ...approval, resolved: CANCELED } : approval)) : approvals;
}

/** A card the run waits on: unanswered, and not a write that waits past its call's hold (`plugin.waiting`). */
const holdsRun = (approval: RunApproval) => !approval.resolved && !approval.plugin?.waiting;

/** Working, and waiting for an answer while a card still holds the run. */
function workingStatus(approvals: readonly RunApproval[]): RunStatus {
  return approvals.some(holdsRun) ? "waiting_approval" : "running";
}

/**
 * A hidden step's line (contracts/plugins.md, "Task runs"): a task run's part drawn from someone's
 * own app account reaches only that person, so everyone else gets the step's place, in W28's words:
 * "A step in sam@acme.example", or "A step Otterflo couldn't place".
 */
function hiddenStepTitle(data: Data): string {
  if (data.unplaced === true) return hiddenStepsLead(1, { kind: "unplaced" });
  const place = text(data.plugin) ?? text(data.dataSource) ?? text(data.source);
  return place ? `${hiddenStepsLead(1)} ${place}` : hiddenStepsLead(1, { kind: "unplaced" });
}

/** What a hidden card asks, for its line ("Asks to use sam@acme.example"): only the places that hide it. */
function hiddenCardTitle(approval: Data): string {
  const names = hiddenNames(strings(approval.sources), strings(approval.dataSources), strings(approval.plugins));
  return names ? `Use ${names}` : "Do something you can't see";
}

/** The view after one event. Events at or before `lastSeq` (a replay) change nothing. */
export function applyRunEvent(view: RunView, type: string, data: Data): RunView {
  const seq = typeof data.seq === "number" ? data.seq : null;
  if (seq !== null && seq <= view.lastSeq) return view;
  const next: RunView = { ...view, lastSeq: seq ?? view.lastSeq, thinking: view.thinking && !ENDS_THINKING.has(type) };
  const working = rank(view.status) < 1 ? "running" : view.status;
  switch (type) {
    case "thought.delta":
      // Hidden thinking (a part of a shared run) still says the agent thinks, never what.
      return { ...next, status: working, thinking: true };
    case "plan.updated":
      return { ...next, plan: data.hidden === true ? null : parsePlanEntries(data.entries) };
    case "run.started": {
      const run = data.run as Run | undefined;
      // A run that started waits for nothing.
      return { ...next, run: run ?? next.run, status: working, place: { ...next.place, waiting: null } };
    }
    case "run.waiting":
    case "run.rerouted":
      return { ...next, place: placeAfterEvent(next.place ?? {}, type, data) };
    case "run.waiting_helpers":
      return rank(next.status) === 2 ? next : { ...next, status: WAITING_HELPERS };
    case "run.woken":
      return next.status === WAITING_HELPERS ? { ...next, status: "queued" } : next;
    case "action.done": {
      const action = seq === null ? null : parseDoneAction(seq, data);
      return action ? { ...next, done: withDoneAction(next.done, action) } : next;
    }
    case "run.notice": {
      // One line per run: the last notice says it.
      const notice = parseRunNotice(data);
      return notice ? { ...next, notice } : next;
    }
    case "message.delta":
      return { ...next, status: working, streaming: next.streaming + (text(data.text) ?? "") };
    case "message.completed":
      return { ...next, streaming: "", lastMessage: text(data.text) ?? (next.streaming || next.lastMessage) };
    case "step.started": {
      const stepId = text(data.stepId);
      if (!stepId) return next;
      const tool = data.tool && typeof data.tool === "object" ? (data.tool as RunStep["tool"]) : null;
      const hidden = data.hidden === true;
      const title = hidden ? hiddenStepTitle(data) : (text(data.title) ?? tool?.name ?? "Working");
      const paths = !hidden && Array.isArray(data.paths) ? strings(data.paths).filter((path) => path.startsWith("/")) : null;
      const step: RunStep = { stepId, title, tool: hidden ? null : tool, status: "running", summary: null, ...(paths ? { paths } : {}), ...(hidden ? { hidden } : {}) };
      return { ...next, status: working, steps: [...next.steps.filter((item) => item.stepId !== stepId), step] };
    }
    case "step.finished": {
      const stepId = text(data.stepId);
      const status = text(data.status);
      return {
        ...next,
        steps: next.steps.map((step) =>
          step.stepId === stepId
            ? {
                ...step,
                status: status === "error" || status === "denied" ? status : "ok",
                summary: text(data.summary),
                ...(!step.hidden && Array.isArray(data.paths) ? { paths: strings(data.paths).filter((path) => path.startsWith("/")) } : {}),
              }
            : step,
        ),
      };
    }
    case "approval.requested": {
      const sent = data.approval as (Approval & { hidden?: boolean }) | undefined;
      if (!sent?.id) return next;
      // A card hidden from this reader comes without what it asks: its line names only what hides it.
      const approval: Approval = sent.hidden === true ? { ...sent, tool: sent.tool ?? "", title: hiddenCardTitle(sent as unknown as Data), details: "", input: {} } : sent;
      // A card asked for after the run stopped or ended is stored as canceled; one already
      // answered comes with its answer. Only a pending card on a working run waits for someone.
      const over = rank(next.status) === 2;
      const pending = (approval.status ?? "pending") === "pending" && !over;
      const resolved: RunApproval["resolved"] = pending
        ? null
        : over && approval.status === "pending"
          ? CANCELED
          : { status: approval.status, decision: approval.decision ?? null };
      const plugin = readPluginApproval(approval.plugin);
      const approvals = [...next.approvals.filter((item) => item.id !== approval.id), { ...approval, plugin, resolved }];
      return { ...next, approvals, status: over ? next.status : workingStatus(approvals) };
    }
    case "approval.resolved": {
      const id = text(data.approvalId);
      // `waiting`: nobody answered while the call was held. The card stays open for its person, and the run goes on.
      const waiting = text(data.status) === "waiting";
      const approvals = next.approvals.map((approval) =>
        approval.id !== id
          ? approval
          : waiting
            ? { ...approval, plugin: approval.plugin ? { ...approval.plugin, waiting: true } : approval.plugin }
            : { ...approval, resolved: { status: text(data.status) ?? "resolved", decision: text(data.decision) } },
      );
      return { ...next, approvals, status: rank(next.status) === 2 ? next.status : workingStatus(approvals) };
    }
    case "run.stopped": {
      const by = data.by && typeof data.by === "object" ? (data.by as Data) : null;
      return {
        ...next,
        stoppedBy: text(by?.name) ?? next.stoppedBy,
        stoppedById: text(by?.userId) || next.stoppedById,
        approvals: cancelPending(next.approvals),
        status: rank(next.status) === 2 ? next.status : "stopped",
      };
    }
    case "run.finished": {
      // After run.stopped the API keeps the run stopped, even when the agent finished as the stop came.
      return {
        ...next,
        status: endStatus(next, text(data.status) === "stopped" ? "stopped" : "finished"),
        ended: true,
        summary: text(data.summary),
        usage: (data.usage as Run["usage"] | undefined) ?? next.usage,
        changedFiles: strings(data.changedFiles),
        conflicts: strings(data.conflicts),
        approvals: cancelPending(next.approvals),
      };
    }
    case "run.failed":
      // A stop that aborts a coding agent can end its run with run.failed: it stays stopped, with the error.
      return {
        ...next,
        status: endStatus(next, "failed"),
        ended: true,
        error: text(data.error),
        planLimit: planLimitOf(data),
        usage: (data.usage as Run["usage"] | undefined) ?? next.usage,
        changedFiles: data.changedFiles ? strings(data.changedFiles) : next.changedFiles,
        conflicts: data.conflicts ? strings(data.conflicts) : next.conflicts,
        approvals: cancelPending(next.approvals),
      };
    default:
      return next;
  }
}

/**
 * Follows a run's events while `runId` is set. The stream replays every stored event, then the
 * new ones; it ends after the run's last event, and the hook stops then, so it doesn't reconnect.
 * `onEnd` runs once when the run ends (to refresh the task).
 */
export function useRunEvents(runId: string | null | undefined, onEnd?: () => void): RunView {
  // Kept with the run it is of: the next run never shows a moment of the last one's events.
  const [followed, setFollowed] = useState<{ runId: string | null | undefined; view: RunView }>({ runId, view: emptyRunView });
  const endRef = useRef(onEnd);
  useEffect(() => {
    endRef.current = onEnd;
  });

  useEffect(() => {
    setFollowed({ runId, view: emptyRunView });
    if (!runId || typeof EventSource === "undefined") return;
    let current = emptyRunView;
    let closed = false;
    const source = new EventSource(`${env.apiUrl}/v1/runs/${encodeURIComponent(runId)}/events`, { withCredentials: true });
    const listeners = RUN_EVENT_TYPES.map((type) => {
      const listener = (event: MessageEvent<string>) => {
        let data: Data;
        try {
          data = JSON.parse(event.data) as Data;
        } catch {
          return;
        }
        const next = applyRunEvent(current, type, data);
        if (next === current) return;
        const ended = !current.ended && next.ended;
        current = next;
        setFollowed({ runId, view: next });
        if (ended) {
          closed = true;
          source.close();
          endRef.current?.();
        }
      };
      source.addEventListener(type, listener as EventListener);
      return [type, listener] as const;
    });
    // A run someone can't see answers 403 or 404: stop instead of retrying forever.
    source.onerror = () => {
      if (closed || source.readyState === EventSource.CLOSED) closed = true;
    };
    return () => {
      closed = true;
      for (const [type, listener] of listeners) source.removeEventListener(type, listener as EventListener);
      source.close();
    };
  }, [runId]);

  return followed.runId === runId ? followed.view : emptyRunView;
}
