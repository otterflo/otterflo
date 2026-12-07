import { Injectable } from '@nestjs/common';
import type { HelperResult } from '../lib/swarm-types.js';

/**
 * A routine's `limits.maxHelpers` (contracts/agent-swarms.md, "Routines"): the routines module
 * (stream SW9) sets it. Until it does, every routine's is 0, the decided default: a routine-led run
 * starts no helpers until its owner lets it.
 */
@Injectable()
export class RoutineHelperLimits {
  private reader: ((routineId: string) => Promise<number | null>) | null = null;

  set(reader: (routineId: string) => Promise<number | null>): void {
    this.reader = reader;
  }

  async maxHelpers(routineId: string): Promise<number> {
    const value = this.reader ? await this.reader(routineId) : null;
    return value ?? 0;
  }
}

/** What a helper's repos brought back: its branches and pull requests. */
export type HelperRepoResult = Pick<HelperResult, 'branches' | 'pullRequests'>;

/**
 * A helper's branches and pull requests for its result (contracts/agent-swarms.md, "Repos"): the
 * GitHub module (stream SW6) sets it. Until it does, results list none.
 */
@Injectable()
export class HelperRepoResults {
  private reader: ((runId: string) => Promise<HelperRepoResult>) | null = null;

  set(reader: (runId: string) => Promise<HelperRepoResult>): void {
    this.reader = reader;
  }

  async of(runId: string): Promise<HelperRepoResult> {
    return this.reader ? this.reader(runId) : { branches: [], pullRequests: [] };
  }
}
