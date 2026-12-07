import { Injectable, Logger } from '@nestjs/common';

/** A sweep another module adds to the run-events leader's: called every 30 seconds, on one API instance. */
export type RunSweep = () => Promise<void>;

/**
 * Lets modules that depend on RunsModule sweep with the run-events leader (every 30 seconds, one
 * API instance) without RunsModule depending on them: the swarms module wakes lost wakes and starts
 * pending helpers (contracts/agent-swarms.md, "Stuck helpers"). A failing sweep is logged and the
 * others still run; each must be safe to repeat.
 */
@Injectable()
export class RunSweeps {
  private readonly logger = new Logger(RunSweeps.name);
  private readonly sweeps = new Map<string, RunSweep>();

  add(name: string, sweep: RunSweep): () => void {
    this.sweeps.set(name, sweep);
    return () => this.sweeps.delete(name);
  }

  async run(): Promise<void> {
    for (const [name, sweep] of [...this.sweeps]) {
      try {
        await sweep();
      } catch (error) {
        this.logger.warn(`The ${name} sweep failed; it runs again with the next one: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
}
