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

/** Writes to the worker protocol's Redis streams. */
@Injectable()
export class RunStreamsService {
  constructor(private readonly redis: RedisService) {}

  /** Queues a run for the agent worker. */
  async enqueue(runId: string): Promise<void> {
    await this.redis.client.xadd(RUNS_STREAM, 'MAXLEN', '~', MAX_STREAM_LENGTH, '*', 'runId', runId);
  }

  /**
   * Adds an event the API itself produces (`approval.resolved`, `run.stopped`, …) to the same
   * stream as the worker's, so every event of a run is numbered and stored in one order.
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

  async stop(runId: string): Promise<void> {
    await this.redis.client.xadd(RUN_CONTROL_STREAM, 'MAXLEN', '~', MAX_STREAM_LENGTH, '*', 'runId', runId, 'type', 'stop');
  }

  /**
   * Tells the worker that the MCP server holds one of the run's tool calls for an approval
   * (`hold`), or no longer does (`release`), so time spent waiting doesn't count against the
   * run's time budget.
   */
  async hold(runId: string, approvalId: string, type: 'hold' | 'release'): Promise<void> {
    await this.redis.client.xadd(RUN_CONTROL_STREAM, 'MAXLEN', '~', MAX_STREAM_LENGTH, '*', 'runId', runId, 'type', type, 'approvalId', approvalId);
  }
}
