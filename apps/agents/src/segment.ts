import { randomUUID } from 'node:crypto';
import type { EventSink } from './events.js';
import type { SegmentMode, Segment, StopReason } from './kinds/types.js';
import { addStep, type StepUsage, sumUsage } from './models/cost.js';
import { ratesFor } from './models/prices.js';
import type { Decision, RunContext, Usage } from './protocol.js';
import { redactInput } from './otterflo/redact.js';
import type { RunState } from './state.js';

const ZERO: Usage = { inputTokens: 0, outputTokens: 0, costCents: 0 };
/**
 * The MCP server holds a call for at most 9 minutes (MCP_APPROVAL_TIMEOUT_SECONDS). A `hold`
 * whose `release` never came (the API stopped meanwhile) stops the clock for no longer than this.
 */
export const MAX_HOLD_MS = 10 * 60_000;

export interface ApprovalWaiter {
  /** Waits for the resume that answers `approvalId`. Rejects when `signal` aborts. */
  wait(approvalId: string, signal: AbortSignal): Promise<{ decision: Decision; message: string | null }>;
}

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
  private message = '';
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

  text(delta: string): void {
    if (!delta) return;
    this.message += delta;
    this.events.delta(delta);
  }

  stepStarted(step: { stepId: string; tool: { name: string; server: string }; title: string }): void {
    void this.events.send('step.started', step);
  }

  stepFinished(step: { stepId: string; status: 'ok' | 'error' | 'denied'; summary: string }): void {
    void this.events.send('step.finished', step);
  }

  modelStep(usage: StepUsage | undefined): void {
    if (this.pausedOpen) {
      // This call was paused for an approval and is now finished: count it once, here.
      this.pending = null;
      this.pausedOpen = false;
    }
    if (usage) this.committed = addStep(this.committed, this.provider, this.modelId, usage);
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

  async requestApproval(request: { tool: string; title: string; details: string; input: unknown }): Promise<{ decision: Decision; message?: string }> {
    const id = randomUUID();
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
        },
      });
      const answer = await this.approvals.wait(id, this.signal);
      return { decision: answer.decision, ...(answer.message ? { message: answer.message } : {}) };
    } finally {
      this.resumeClock(id);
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
