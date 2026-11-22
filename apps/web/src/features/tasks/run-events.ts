import { useEffect, useRef, useState } from "react";
import { env } from "@/env";
import type { Approval, Run, RunStatus } from "./types";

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
  /** The text since the last completed message, while it streams. */
  streaming: string;
  /** The last complete message from the agent. */
  lastMessage: string | null;
  summary: string | null;
  error: string | null;
  usage: Run["usage"] | null;
  changedFiles: string[];
  conflicts: string[];
  stoppedBy: string | null;
  ended: boolean;
  lastSeq: number;
}

export const emptyRunView: RunView = {
  status: null,
  run: null,
  steps: [],
  approvals: [],
  streaming: "",
  lastMessage: null,
  summary: null,
  error: null,
  usage: null,
  changedFiles: [],
  conflicts: [],
  stoppedBy: null,
  ended: false,
  lastSeq: 0,
};

export const RUN_EVENT_TYPES = [
  "run.started",
  "message.delta",
  "message.completed",
  "step.started",
  "step.finished",
  "approval.requested",
  "approval.resolved",
  "run.finished",
  "run.failed",
  "run.stopped",
] as const;

type Data = Record<string, unknown>;
const text = (value: unknown): string | null => (typeof value === "string" ? value : null);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

/** The view after one event. Events at or before `lastSeq` (a replay) change nothing. */
export function applyRunEvent(view: RunView, type: string, data: Data): RunView {
  const seq = typeof data.seq === "number" ? data.seq : null;
  if (seq !== null && seq <= view.lastSeq) return view;
  const next: RunView = { ...view, lastSeq: seq ?? view.lastSeq };
  switch (type) {
    case "run.started": {
      const run = data.run as Run | undefined;
      return { ...next, run: run ?? next.run, status: next.ended ? next.status : "running" };
    }
    case "message.delta":
      return { ...next, streaming: next.streaming + (text(data.text) ?? "") };
    case "message.completed":
      return { ...next, streaming: "", lastMessage: text(data.text) ?? (next.streaming || next.lastMessage) };
    case "step.started": {
      const stepId = text(data.stepId);
      if (!stepId) return next;
      const tool = data.tool && typeof data.tool === "object" ? (data.tool as RunStep["tool"]) : null;
      const step: RunStep = { stepId, title: text(data.title) ?? tool?.name ?? "Working", tool, status: "running", summary: null };
      return { ...next, steps: [...next.steps.filter((item) => item.stepId !== stepId), step] };
    }
    case "step.finished": {
      const stepId = text(data.stepId);
      const status = text(data.status);
      return {
        ...next,
        steps: next.steps.map((step) =>
          step.stepId === stepId
            ? { ...step, status: status === "error" || status === "denied" ? status : "ok", summary: text(data.summary) }
            : step,
        ),
      };
    }
    case "approval.requested": {
      const approval = data.approval as Approval | undefined;
      if (!approval?.id) return next;
      return {
        ...next,
        status: next.ended ? next.status : "waiting_approval",
        approvals: [...next.approvals.filter((item) => item.id !== approval.id), { ...approval, resolved: null }],
      };
    }
    case "approval.resolved": {
      const id = text(data.approvalId);
      const approvals = next.approvals.map((approval) =>
        approval.id === id ? { ...approval, resolved: { status: text(data.status) ?? "resolved", decision: text(data.decision) } } : approval,
      );
      const waiting = approvals.some((approval) => !approval.resolved);
      return { ...next, approvals, status: next.ended ? next.status : waiting ? "waiting_approval" : "running" };
    }
    case "run.stopped": {
      const by = data.by && typeof data.by === "object" ? text((data.by as Data).name) : null;
      return { ...next, stoppedBy: by ?? next.stoppedBy, status: next.ended ? next.status : "stopped" };
    }
    case "run.finished": {
      const status = text(data.status) === "stopped" ? "stopped" : "finished";
      return {
        ...next,
        status,
        ended: true,
        summary: text(data.summary),
        usage: (data.usage as Run["usage"] | undefined) ?? next.usage,
        changedFiles: strings(data.changedFiles),
        conflicts: strings(data.conflicts),
        approvals: next.approvals.map((approval) => approval.resolved ? approval : { ...approval, resolved: { status: "canceled", decision: null } }),
      };
    }
    case "run.failed":
      return {
        ...next,
        status: "failed",
        ended: true,
        error: text(data.error),
        usage: (data.usage as Run["usage"] | undefined) ?? next.usage,
        changedFiles: data.changedFiles ? strings(data.changedFiles) : next.changedFiles,
        conflicts: data.conflicts ? strings(data.conflicts) : next.conflicts,
        approvals: next.approvals.map((approval) => approval.resolved ? approval : { ...approval, resolved: { status: "canceled", decision: null } }),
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
  const [view, setView] = useState<RunView>(emptyRunView);
  const endRef = useRef(onEnd);
  useEffect(() => {
    endRef.current = onEnd;
  });

  useEffect(() => {
    setView(emptyRunView);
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
        setView(next);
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

  return view;
}
