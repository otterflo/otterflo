import { Injectable } from '@nestjs/common';
import type { Run } from '../entities/run.entity.js';
import type { PersonRef } from '../lib/run-types.js';

/** Why a run was asked to stop, for a cascade: a person's (or a deletion's) stop, a move, a suspension. */
export type StopKind = 'stopped' | 'moved' | 'suspended';

/** Stops what hangs off a run that was asked to stop; returns how many runs it asked to stop with it. */
export type StopCascade = (run: Run, by: PersonRef, kind: StopKind) => Promise<number>;

/**
 * Lets a module that depends on RunsModule stop what a run started when the run is stopped, without
 * RunsModule depending on it: stopping a lead stops the agents it started, pending ones included
 * (contracts/agent-swarms.md, "Stopping"). Without it, nothing else stops.
 */
@Injectable()
export class RunCascades {
  private cascade: StopCascade | null = null;

  set(cascade: StopCascade): void {
    this.cascade = cascade;
  }

  /** Stops what hangs off `run`; 0 when nothing does. */
  async stopped(run: Run, by: PersonRef, kind: StopKind): Promise<number> {
    return this.cascade ? this.cascade(run, by, kind) : 0;
  }
}
