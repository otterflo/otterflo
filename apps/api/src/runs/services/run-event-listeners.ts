import { Injectable, Logger } from '@nestjs/common';
import type { StoredRunEvent } from '../lib/run-events.js';

/** Hears stored events of these types, on the run-events leader. */
export type RunEventListener = (event: StoredRunEvent) => Promise<void>;

/**
 * Lets a module that depends on RunsModule hear some events as the run-events leader stores them,
 * once each (at least once across a takeover), without RunsModule depending on it: the swarms module
 * hears a helper start, ask its person and stop, so its lead's events say so (`helper.updated`,
 * contracts/agent-swarms.md, "Events"). Listeners run beside the event loop and must be safe to
 * repeat; one that fails is logged and never holds up the events.
 */
@Injectable()
export class RunEventListeners {
  private readonly logger = new Logger(RunEventListeners.name);
  private readonly listeners: Array<{ types: ReadonlySet<string>; listener: RunEventListener }> = [];

  add(types: readonly string[], listener: RunEventListener): void {
    this.listeners.push({ types: new Set(types), listener });
  }

  /** Calls the listeners for an event just stored; never throws, never waits for them. */
  stored(event: StoredRunEvent): void {
    for (const { types, listener } of this.listeners) {
      if (!types.has(event.type)) continue;
      void listener(event).catch((error: unknown) =>
        this.logger.warn(`A listener for ${event.type} of run ${event.runId} failed: ${error instanceof Error ? error.message : String(error)}`),
      );
    }
  }
}
