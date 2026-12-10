import { Injectable } from '@nestjs/common';
import { RedisService } from '../../redis/services/redis.service.js';
import { RUN_CONTROL_STREAM, RUN_EVENTS_STREAM, type RunEventType, RUNS_STREAM } from '../lib/run-events.js';

/** Streams are trimmed to about this many entries (approximate trimming, so it stays cheap). */
const MAX_STREAM_LENGTH = 100_000;

export interface ResumeControl {
  approvalId: string;
  decision: string;
  message: string | null;
  by: { userId: string; name: string };
}

/** A message for a run at work, as the runner hears it (the context's `messages` carry the same). */
export interface RunMessageControl {
  messageId: string;
  /** The message's words, with a line naming its attached files. */
  text: string;
  /** Who sent it. */
  name: string;
  delivery: 'steer' | 'follow_up';
}

/** Writes to the runner protocol's Redis streams. */
@Injectable()
export class RunStreamsService {
  constructor(private readonly redis: RedisService) {}

  /** Queues a run for the runner. */
  async enqueue(runId: string): Promise<void> {
    await this.redis.client.xadd(RUNS_STREAM, 'MAXLEN', '~', MAX_STREAM_LENGTH, '*', 'runId', runId);
  }

  /**
   * Adds an event the API itself produces (`approval.resolved`, `run.stopped`, …) to the same
   * stream as the runner's, so every event of a run is numbered and stored in one order.
   */
  async appendEvent(runId: string, type: RunEventType, data: Record<string, unknown>): Promise<void> {
    await this.redis.client.xadd(RUN_EVENTS_STREAM, 'MAXLEN', '~', MAX_STREAM_LENGTH, '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data));
  }

  async resume(runId: string, control: ResumeControl): Promise<void> {
    await this.redis.client.xadd(
      RUN_CONTROL_STREAM,
      'MAXLEN',
      '~',
      MAX_STREAM_LENGTH,
      '*',
      'runId',
      runId,
      'type',
      'resume',
      'approvalId',
      control.approvalId,
      'decision',
      control.decision,
      'message',
      control.message ?? '',
      'by',
      JSON.stringify(control.by),
    );
  }

  /**
   * Stops a run. `moved`: a move's stop to a place that can still answer: it commits and pushes its
   * conversation's branches first, as "WIP: moved from <from>", and reports them on `run.finished`
   * (contracts/github.md, "Moving keeps the code").
   */
  async stop(runId: string, moved?: { from: string }): Promise<void> {
    const extra = moved ? ['reason', 'moved', 'from', moved.from] : [];
    await this.redis.client.xadd(RUN_CONTROL_STREAM, 'MAXLEN', '~', MAX_STREAM_LENGTH, '*', 'runId', runId, 'type', 'stop', ...extra);
  }

  /**
   * Tells the runner a lead was told to end its turn (`yield`, a run's `wait_for_helpers`): it ends
   * the agent's turn after HELPERS_YIELD_SECONDS of working time if it hasn't ended
   * (contracts/agent-swarms.md, "Runner protocol").
   */
  async yieldTurn(runId: string): Promise<void> {
    await this.redis.client.xadd(RUN_CONTROL_STREAM, 'MAXLEN', '~', MAX_STREAM_LENGTH, '*', 'runId', runId, 'type', 'yield');
  }

  /**
   * Tells the runner a helper has a message that interrupts its turn (`steer`, a lead's
   * `message_helper` with `interrupt`): it cancels the turn, then calls `turn-ended`, which answers
   * the message as the next prompt.
   */
  async steer(runId: string): Promise<void> {
    await this.redis.client.xadd(RUN_CONTROL_STREAM, 'MAXLEN', '~', MAX_STREAM_LENGTH, '*', 'runId', runId, 'type', 'steer');
  }

  /**
   * A person's message for a run at work (`message`, contracts/agent-runs.md, "Messages while a run
   * works"): the runner gives it to an agent that steers (ACP `_otterflo/steer`), or sends it as the
   * agent's next prompt when its current one ends. Not the swarm `steer`, which ends a helper's turn.
   */
  async message(runId: string, message: RunMessageControl): Promise<void> {
    await this.redis.client.xadd(
      RUN_CONTROL_STREAM,
      'MAXLEN',
      '~',
      MAX_STREAM_LENGTH,
      '*',
      'runId',
      runId,
      'type',
      'message',
      'messageId',
      message.messageId,
      'text',
      message.text,
      'name',
      message.name,
      'delivery',
      message.delivery,
    );
  }

  /** Its sender took a queued message back (`drop_message`): the runner drops it if the agent doesn't have it yet. */
  async dropMessage(runId: string, messageId: string): Promise<void> {
    await this.redis.client.xadd(RUN_CONTROL_STREAM, 'MAXLEN', '~', MAX_STREAM_LENGTH, '*', 'runId', runId, 'type', 'drop_message', 'messageId', messageId);
  }

  /**
   * Tells the runner a running run's rules changed (`rules`, with the new rules as JSON): it
   * applies them to the agent's sandbox tools and pushes from then on, without restarting the
   * agent. Sent when a plan-first run's plan is approved (contracts/agent-runs.md, "Plan first").
   */
  async rules(runId: string, rules: Record<string, string>): Promise<void> {
    await this.redis.client.xadd(RUN_CONTROL_STREAM, 'MAXLEN', '~', MAX_STREAM_LENGTH, '*', 'runId', runId, 'type', 'rules', 'rules', JSON.stringify(rules));
  }

  /**
   * Tells the runner that the MCP server holds one of the run's tool calls for an approval
   * (`hold`), or no longer does (`release`), so time spent waiting doesn't count against the
   * run's time budget.
   */
  async hold(runId: string, approvalId: string, type: 'hold' | 'release'): Promise<void> {
    await this.redis.client.xadd(RUN_CONTROL_STREAM, 'MAXLEN', '~', MAX_STREAM_LENGTH, '*', 'runId', runId, 'type', type, 'approvalId', approvalId);
  }
}
