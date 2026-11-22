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
 * In-process listeners for ended runs. They are called on the API instance that stores the run's
 * last event, at least once: if that instance stops before they finish, the next one calls them
 * again. Listeners should be safe to repeat.
 */
@Injectable()
export class RunHooks {
  private readonly logger = new Logger(RunHooks.name);
  private readonly listeners = new Set<RunEndedListener>();

  add(listener: RunEndedListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Calls every listener; a failing listener is logged and doesn't stop the others. */
  async ended(event: RunEndedEvent): Promise<void> {
    for (const listener of [...this.listeners]) {
      try {
        await listener(event);
      } catch (error) {
        this.logger.error(`A run-ended listener failed for run ${event.runId}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
      }
    }
  }
}
