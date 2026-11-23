import { Injectable, Logger } from '@nestjs/common';
import type { PersonRef, RunKind, RunStatus } from '../lib/run-types.js';

/** What `RunsService.onRunEnded` listeners get when a run's last event is stored. */
export interface RunEndedEvent {
  runId: string;
  workspaceId: string;
  kind: RunKind;
  chatId?: string;
  taskId?: string;
  /** `finished`, `failed` or `stopped`. */
  status: RunStatus;
  summary: string | null;
  changedFiles: string[];
  startedBy: PersonRef;
}

export type RunEndedListener = (event: RunEndedEvent) => void | Promise<void>;

/**
 * In-process listeners for ended runs. The run-events leader calls them beside its event loop,
 * at least once: if they fail, or the instance stops before they finish, they are all called
 * again later, until every one succeeds. Listeners must be safe to repeat, and should throw only
 * for what another try can fix (a service that is down).
 */
@Injectable()
export class RunHooks {
  private readonly logger = new Logger(RunHooks.name);
  private readonly listeners = new Set<RunEndedListener>();

  add(listener: RunEndedListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Calls every listener. A failing listener is logged and doesn't stop the others; then this
   * throws, so the run's listeners are called again later.
   */
  async ended(event: RunEndedEvent): Promise<void> {
    let failed = 0;
    for (const listener of [...this.listeners]) {
      try {
        await listener(event);
      } catch (error) {
        failed++;
        this.logger.error(`A run-ended listener failed for run ${event.runId}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
      }
    }
    if (failed) throw new Error(`${failed} run-ended listener${failed === 1 ? '' : 's'} failed for run ${event.runId}.`);
  }
}
