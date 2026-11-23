import type { StepUsage } from '../models/cost.js';
import type { Decision, RunContext, StepStartedData, Usage } from '../protocol.js';
import type { PendingApproval } from '../state.js';

/** How a segment of a run begins: the run's start, or the answer to an approval it waited on. */
export type SegmentMode =
  | { type: 'start' }
  | { type: 'resume'; approval: PendingApproval; decision: Decision; message: string | null };

/** Why a run was stopped before it finished. */
export type StopReason = { kind: 'stop' } | { kind: 'budget'; limit: 'cost' | 'time' } | { kind: 'shutdown' };

/** What an agent kind uses while it works on one segment of a run. The worker owns the rest. */
export interface Segment {
  readonly ctx: RunContext;
  readonly mode: SegmentMode;
  /** Aborts when the run is stopped or out of budget. `signal.reason` is a StopReason. */
  readonly signal: AbortSignal;
  /** Streamed assistant text. */
  text(delta: string): void;
  /** A tool call starts. `input`: where it works (see StepStartedData), for the API's hidden parts. */
  stepStarted(step: StepStartedData): void;
  stepFinished(step: { stepId: string; status: 'ok' | 'error' | 'denied'; summary: string }): void;
  /**
   * A finished model call's tokens. Stops the run when its cost reaches the budget. `modelId`: the
   * model that made the call, when it isn't the run's (a fast model call).
   */
  modelStep(usage: StepUsage | undefined, modelId?: string): void;
  /** The tokens of a model call that is paused for an approval; they are counted when it finishes. */
  pausedStep(usage: StepUsage | undefined): void;
  /** Usage a harness reports for its whole session. */
  harnessUsage(usage: { inputTokens: number; outputTokens: number; costCents: number | null }): void;
  /** Workspace paths the agent changed. */
  changed(paths: string[]): void;
  /** Workspace paths someone else saved during the run, so the agent's version was not saved. */
  conflicted(paths: string[]): void;
  /**
   * What a harness's save-back did not do: files it didn't save and why, files the agent deleted
   * that were kept, and why nothing more could be saved. They go into the run's summary.
   */
  notSaved(report: { skipped?: { path: string; reason: string }[]; deleted?: string[]; saveError?: string }): void;
  /**
   * What the run's summary says after the agent's words, however the run ends, such as that it
   * stopped at its limit for one turn (a harness's `notes`).
   */
  noted(notes: string[]): void;
  /** Stops the run at its spending limit: its next model call could pass it. */
  stopAtCostLimit(): void;
  /** True while the run waits for a person (an approval here, or a call the MCP server holds). */
  readonly waiting: boolean;
  /** Whether the run's cost has reached its budget. */
  overBudget(): boolean;
  /** The run's tokens and cost so far. `costCents` is null once a call's model had no price. */
  usage(): Usage;
  /**
   * For kinds that wait in their own process (coding harnesses): asks the person and waits for
   * the answer, up to the approval timeout. `expired`: nobody answered in time, and `message`
   * tells the agent to carry on. Time spent waiting doesn't count against the budget. Rejects
   * when the run stops.
   */
  requestApproval(request: {
    tool: string;
    title: string;
    details: string;
    input: unknown;
  }): Promise<{ decision: Decision; message?: string; expired?: boolean }>;
}

/** A tool call the run is suspended on, durably, until the person answers. */
export interface SuspendedCall {
  toolCallId: string;
  toolName: string;
  title: string;
  details: string;
  input: Record<string, unknown>;
}

export type SegmentResult =
  | { type: 'suspended'; call: SuspendedCall }
  | { type: 'finished'; summary?: string }
  | { type: 'stopped' }
  | { type: 'failed'; error: string };

/**
 * A kind of agent the worker can run, by harness id (`otterflo`, or a coding agent's id from the
 * agent registry). The built-in agent suspends durably for approvals; a harness may instead wait
 * in its own process with `segment.requestApproval`.
 */
export interface AgentKind {
  readonly harness: string;
  run(segment: Segment): Promise<SegmentResult>;
}
