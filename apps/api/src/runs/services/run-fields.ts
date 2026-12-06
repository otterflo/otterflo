import { Injectable } from '@nestjs/common';
import type { RunDto } from '../dto/runs.dto.js';
import type { Run } from '../entities/run.entity.js';

/** Fields another module fills in on Run DTOs, by run id. */
export type RunFieldsPart = (runs: readonly Run[], viewer: { userId: string }) => Promise<Map<string, Partial<RunDto>>>;

/**
 * Lets a module that depends on RunsModule fill in Run fields without RunsModule depending on it:
 * the swarms module's `helper`, `swarm` and `helpersWait` (contracts/agent-swarms.md, "Run"). Without
 * it, those fields stay as `toRunDto` sets them (null).
 */
@Injectable()
export class RunFields {
  private part: RunFieldsPart | null = null;

  set(part: RunFieldsPart): void {
    this.part = part;
  }

  /** The extra fields for these runs, as `viewer` sees them; empty when no module fills any. */
  async for(runs: readonly Run[], viewer: { userId: string }): Promise<Map<string, Partial<RunDto>>> {
    if (!this.part || !runs.length) return new Map();
    return this.part(runs, viewer);
  }
}
