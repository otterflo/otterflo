import { randomUUID } from 'node:crypto';
import type { ExpiredApproval } from './api-client.js';
import type { EventSink } from './events.js';
import type { SegmentMode, Segment, StopReason } from './kinds/types.js';
import { addStep, type StepUsage, sumUsage } from './models/cost.js';
import { ratesFor } from './models/prices.js';
import type { Decision, RunContext, StepStartedData, Usage } from './protocol.js';
import { redactInput } from './otterflo/redact.js';
import type { RunState } from './state.js';

const ZERO: Usage = { inputTokens: 0, outputTokens: 0, costCents: 0 };
/**
 * The MCP server holds a call for at most 9 minutes (MCP_APPROVAL_TIMEOUT_SECONDS). A `hold`
 * whose `release` never came (the API stopped meanwhile) stops the clock for no longer than this.
 */
export const MAX_HOLD_MS = 10 * 60_000;
/** How long a coding agent's approval waits when the context doesn't say (MCP_APPROVAL_TIMEOUT_SECONDS). */
export const DEFAULT_APPROVAL_TIMEOUT_SECONDS = 300;
/** After this many of a run's approvals expired, its asks are refused at once, as the MCP server does. */
export const MAX_EXPIRED_APPROVALS = 2;
/**
 * The most of one message the worker keeps and sends on, in UTF-16 code units. An agent's
 * message can be streamed without end; the worker holds it in memory and saves it to the chat.
 */
export const MAX_MESSAGE_CHARS = 200_000;
export const MESSAGE_CUT_NOTE = `[Otterflo cut this message here: it was longer than ${MAX_MESSAGE_CHARS.toLocaleString('en-US')} characters.]`;

/** What a run's save-back did not do: the files someone else saved, the ones not saved and why, the deleted ones kept. */
export interface SaveReport {
  conflicts: string[];
  skipped: { path: string; reason: string }[];
  deleted: string[];
  saveError: string | null;
}

export interface ApprovalWaiter {
  /** Waits for the resume that answers `approvalId`. Rejects when `signal` aborts. */
  wait(approvalId: string, signal: AbortSignal): Promise<{ decision: Decision; message: string | null }>;
  /** Expires an approval nobody answered in time; the person's decision, when it landed first. */
  expire(approvalId: string): Promise<ExpiredApproval>;
}

/** "5 minutes", "90 seconds". */
export function duration(seconds: number): string {
  if (seconds % 60 === 0) {
    const minutes = seconds / 60;
    return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  }
  return `${seconds} second${seconds === 1 ? '' : 's'}`;
}

/** What the agent hears when nobody answered its approval: the MCP server's words. */
export function expiredMessage(tool: string, seconds: number): string {
  return (
    `Nobody answered the approval for ${tool} within ${duration(seconds)}, so it did not run. ` +
    "Don't wait for it: carry on without it, or say what you need in your last message."
  );
}

const REFUSED_MESSAGE =
  `${MAX_EXPIRED_APPROVALS} approvals in this run went unanswered, so tools that need an approval are refused for the rest of it. ` +
  'Finish what you can without them, and say what you need in your last message.';

const TIMED_OUT = Symbol('timed out');

/**
 * One segment of a run, from its start (or a resume) until it ends or suspends: the events it
 * sends, the tokens and cost so far, the time budget, and the files it changed.
 */
export class RunSegment implements Segment {
  readonly signal: AbortSignal;
  private readonly controller = new AbortController();
  private committed: Usage;
  private pending: Usage | null;
  /** On a resume, the first finished model call is the one that was paused. */
  private pausedOpen: boolean;
  private readonly files: Set<string>;
  private readonly conflictPaths = new Set<string>();
  private readonly skippedFiles = new Map<string, string>();
  private readonly deletedFiles = new Set<string>();
  private saveFailure: string | null = null;
  private readonly summaryNotes: string[] = [];
  private message = '';
  /** The message reached MAX_MESSAGE_CHARS: the rest of it is dropped. */
  private messageCut = false;
  private lastText = '';
  private startedAt = Date.now();
  private pausedAt: number | null = null;
  /** What the clock is stopped for: approvals this process waits on, and calls the MCP server holds. */
  private readonly pauses = new Set<string>();
  private readonly holds = new Map<string, NodeJS.Timeout>();
  private elapsedBefore = 0;
  private timer: NodeJS.Timeout | null = null;
  private readonly provider: string;
  private readonly modelId: string;
  /** The run's approvals that expired, as far as this segment knows. */
  private expiredApprovals = 0;

  constructor(
    readonly ctx: RunContext,
    readonly mode: SegmentMode,
    private readonly state: RunState,
    private readonly events: EventSink,
    private readonly approvals: ApprovalWaiter,
  ) {
    this.signal = this.controller.signal;
    // A model with no price has no known cost; only the time budget applies to it.
    this.committed = ratesFor(ctx.model.provider, ctx.model.id, 0) ? { ...state.usage } : { ...state.usage, costCents: null };
    this.pending = state.pendingUsage;
    this.pausedOpen = mode.type === 'resume' && state.pendingUsage !== null;
    this.files = new Set(state.changedFiles);
    this.provider = ctx.model.provider;
    this.modelId = ctx.model.id;
    this.armTimer();
  }

  // --- what agent kinds call -------------------------------------------------------------------

  /**
   * Streamed assistant text, kept for the message (up to MAX_MESSAGE_CHARS) and sent on. Past the
   * limit it says once that the message was cut, and sends nothing more of it.
   */
  text(delta: string): void {
    if (!delta || this.messageCut) return;
    const room = MAX_MESSAGE_CHARS - this.message.length;
    if (delta.length <= room) {
      this.message += delta;
      this.events.delta(delta);
      return;
    }
    // Cut between characters: never the first half of a surrogate pair at the end.
    let kept = delta.slice(0, Math.max(0, room));
    if (/[\uD800-\uDBFF]$/.test(kept)) kept = kept.slice(0, -1);
    const note = `\n\n${MESSAGE_CUT_NOTE}`;
    this.message += kept + note;
    this.events.delta(kept + note);
    this.messageCut = true;
  }

  stepStarted(step: StepStartedData): void {
    void this.events.send('step.started', step);
  }

  stepFinished(step: { stepId: string; status: 'ok' | 'error' | 'denied'; summary: string }): void {
    void this.events.send('step.finished', step);
  }

  modelStep(usage: StepUsage | undefined, modelId = this.modelId): void {
    if (this.pausedOpen) {
      // This call was paused for an approval and is now finished: count it once, here.
      this.pending = null;
      this.pausedOpen = false;
    }
    if (usage) this.committed = addStep(this.committed, this.provider, modelId, usage);
    this.checkCost();
  }

  pausedStep(usage: StepUsage | undefined): void {
    this.pending = usage ? addStep(ZERO, this.provider, this.modelId, usage) : null;
  }

  harnessUsage(usage: { inputTokens: number; outputTokens: number; costCents: number | null }): void {
    this.committed = sumUsage(this.committed, usage);
    this.checkCost();
  }

  changed(paths: string[]): void {
    for (const path of paths) if (path.startsWith('/')) this.files.add(path);
  }

  conflicted(paths: string[]): void {
    for (const path of paths) if (path.startsWith('/')) this.conflictPaths.add(path);
  }

  notSaved(report: { skipped?: { path: string; reason: string }[]; deleted?: string[]; saveError?: string }): void {
    for (const item of report.skipped ?? []) if (item.path.startsWith('/')) this.skippedFiles.set(item.path, item.reason);
    for (const path of report.deleted ?? []) if (path.startsWith('/')) this.deletedFiles.add(path);
    if (report.saveError) this.saveFailure = report.saveError;
  }

  noted(notes: string[]): void {
    for (const note of notes) if (note.trim() && !this.summaryNotes.includes(note.trim())) this.summaryNotes.push(note.trim());
  }

  stopAtCostLimit(): void {
    this.abort({ kind: 'budget', limit: 'cost' });
  }

  /**
   * Asks the person, and waits up to the approval timeout (MCP_APPROVAL_TIMEOUT_SECONDS). When
   * nobody answers in time, the card expires and the agent is told to carry on without the tool,
   * as the MCP server does; after two of the run's approvals expired, it is told at once.
   */
  async requestApproval(request: {
    tool: string;
    title: string;
    details: string;
    input: unknown;
  }): Promise<{ decision: Decision; message?: string; expired?: boolean }> {
    if (this.expiredApprovals >= MAX_EXPIRED_APPROVALS) return { decision: 'deny', message: REFUSED_MESSAGE, expired: true };
    const id = randomUUID();
    const seconds = this.ctx.approvalTimeoutSeconds ?? DEFAULT_APPROVAL_TIMEOUT_SECONDS;
    await this.completeMessage();
    this.pauseClock(id);
    try {
      await this.events.send('approval.requested', {
        approval: {
          id,
          runId: this.ctx.run.id,
          tool: request.tool,
          title: request.title,
          details: request.details,
          input: redactInput(request.input),
          requestedFor: this.ctx.person.userId,
          createdAt: new Date().toISOString(),
          status: 'pending',
          expiresAt: new Date(Date.now() + seconds * 1000).toISOString(),
        },
      });
      return await this.answerOrExpire(id, request.tool, seconds);
    } finally {
      this.resumeClock(id);
    }
  }

  private async answerOrExpire(id: string, tool: string, seconds: number): Promise<{ decision: Decision; message?: string; expired?: boolean }> {
    const giveUp = new AbortController();
    const waited = this.approvals.wait(id, AbortSignal.any([this.signal, giveUp.signal]));
    // Abandoned when it times out: the rejection is expected then.
    waited.catch(() => undefined);
    let timer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<typeof TIMED_OUT>((resolve) => {
      timer = setTimeout(() => resolve(TIMED_OUT), seconds * 1000);
      timer.unref?.();
    });
    try {
      const answer = await Promise.race([waited, timedOut]);
      if (answer !== TIMED_OUT) return { decision: answer.decision, ...(answer.message ? { message: answer.message } : {}) };
      // A decision that landed at the last moment still counts.
      const outcome = await this.approvals.expire(id).catch(() => null);
      if (outcome && outcome.status !== 'expired' && outcome.decision) {
        return { decision: outcome.decision, ...(outcome.message ? { message: outcome.message } : {}) };
      }
      this.expiredApprovals = Math.max(this.expiredApprovals + 1, outcome?.expired ?? 0);
      return { decision: 'deny', message: expiredMessage(tool, seconds), expired: true };
    } finally {
      clearTimeout(timer);
      giveUp.abort();
    }
  }

  /** The MCP server holds one of the run's tool calls for an approval (`hold`), or no longer does. */
  held(approvalId: string, held: boolean): void {
    const key = `held:${approvalId}`;
    clearTimeout(this.holds.get(key));
    this.holds.delete(key);
    if (!held) return this.resumeClock(key);
    this.pauseClock(key);
    const limit = setTimeout(() => {
      this.holds.delete(key);
      this.resumeClock(key);
    }, MAX_HOLD_MS);
    limit.unref?.();
    this.holds.set(key, limit);
  }

  /** True while the run waits for a person: its clock is stopped. */
  get waiting(): boolean {
    return this.pauses.size > 0;
  }

  // --- what the worker uses --------------------------------------------------------------------

  /** Stops the segment. The first reason wins. */
  abort(reason: StopReason): void {
    if (!this.controller.signal.aborted) this.controller.abort(reason);
  }

  stopReason(): StopReason | null {
    return this.signal.aborted ? ((this.signal.reason as StopReason | undefined) ?? { kind: 'stop' }) : null;
  }

  /** Sends the text written since the last message as `message.completed`. */
  async completeMessage(): Promise<void> {
    const text = this.message;
    this.message = '';
    this.messageCut = false;
    if (!text.trim()) return;
    this.lastText = text.trim();
    await this.events.send('message.completed', { text });
  }

  /** The last message the agent wrote in this segment. */
  get lastMessage(): string {
    return this.lastText;
  }

  usage(): Usage {
    return sumUsage(this.committed, this.pending);
  }

  committedUsage(): Usage {
    return this.committed;
  }

  pendingUsage(): Usage | null {
    return this.pending;
  }

  changedFiles(): string[] {
    return [...this.files];
  }

  /** Workspace paths someone else saved during the run, so the agent's version was not saved. */
  conflicts(): string[] {
    return [...this.conflictPaths];
  }

  /** What the run's summary says after the agent's words (`noted`). */
  notes(): string[] {
    return [...this.summaryNotes];
  }

  /** What the run's save-back did not do, for its summary. */
  saveReport(): SaveReport {
    return {
      conflicts: this.conflicts(),
      skipped: [...this.skippedFiles].map(([path, reason]) => ({ path, reason })),
      deleted: [...this.deletedFiles],
      saveError: this.saveFailure,
    };
  }

  /** Working time so far, across segments. */
  activeMs(): number {
    return this.state.activeMs + this.elapsedBefore + (this.pausedAt === null ? Date.now() - this.startedAt : 0);
  }

  overBudget(): boolean {
    const cost = this.usage().costCents;
    return cost !== null && cost >= this.ctx.budget.maxCostCents;
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const limit of this.holds.values()) clearTimeout(limit);
    this.holds.clear();
  }

  // --- budget ----------------------------------------------------------------------------------

  private checkCost(): void {
    if (this.overBudget()) this.abort({ kind: 'budget', limit: 'cost' });
  }

  private armTimer(): void {
    const remaining = this.ctx.budget.maxMinutes * 60_000 - this.activeMs();
    if (remaining <= 0) {
      this.abort({ kind: 'budget', limit: 'time' });
      return;
    }
    this.timer = setTimeout(() => this.abort({ kind: 'budget', limit: 'time' }), remaining);
    this.timer.unref?.();
  }

  /** Stops the clock for `reason`. It runs again once every reason is gone. */
  private pauseClock(reason: string): void {
    this.pauses.add(reason);
    if (this.pausedAt !== null) return;
    this.pausedAt = Date.now();
    this.elapsedBefore += this.pausedAt - this.startedAt;
    // The time budget waits; the limits on held calls keep running.
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private resumeClock(reason: string): void {
    if (!this.pauses.delete(reason) || this.pauses.size > 0 || this.pausedAt === null) return;
    this.pausedAt = null;
    this.startedAt = Date.now();
    if (!this.signal.aborted) this.armTimer();
  }
}
