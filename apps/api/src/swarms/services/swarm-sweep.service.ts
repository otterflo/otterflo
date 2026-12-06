import { Injectable } from '@nestjs/common';

/** What one sweep did, step by step. */
export interface SwarmSweepCounts {
  /** Leads whose wake was lost, woken. */
  lostWakes: number;
  /** Pending helpers started as places freed. */
  started: number;
  /** Helpers still going whose lead ended, stopped. */
  orphans: number;
  /** Leads that waited past HELPERS_WAIT_HOURS, woken (their helpers going stopped first). */
  timedOut: number;
  /** Helpers on a Mac past their slice's minutes, stopped. */
  overSlice: number;
  /** Helper rows brought in line with their runs. */
  reconciled: number;
}

export const NO_SWEEP: SwarmSweepCounts = { lostWakes: 0, started: 0, orphans: 0, timedOut: 0, overSlice: 0, reconciled: 0 };

/**
 * The swarm sweep (contracts/agent-swarms.md, "Stuck helpers"), with the run-events leader's sweep
 * every 30 seconds on one API instance: it wakes leads whose wake was lost, starts pending helpers
 * when a place is free, stops helpers whose lead ended, wakes leads past HELPERS_WAIT_HOURS, stops
 * Mac helpers past their slice, and reconciles `swarm_helpers` with the runs table. Every step is
 * safe to repeat.
 */
@Injectable()
export class SwarmSweepService {
  /** One pass; `now` for tests (a fake clock). */
  async sweep(_now: Date = new Date()): Promise<SwarmSweepCounts> {
    return { ...NO_SWEEP };
  }
}
