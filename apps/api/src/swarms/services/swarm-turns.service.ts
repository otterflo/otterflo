import { Injectable } from '@nestjs/common';
import type { Run } from '../../runs/entities/run.entity.js';
import type { TurnAnswer } from '../../runs/lib/run-types.js';
import { notBuilt } from '../lib/helper-errors.js';
import type { SwarmContext, TurnEndedInput, WakeReason } from '../lib/swarm-types.js';

/**
 * A lead's turns (contracts/agent-swarms.md, "Waiting and waking"): `turn-ended` answers the runner
 * at the end of every prompt of a run whose context has `swarm` (finish, prompt again, or park), the
 * API wakes a parked lead when its helpers are done, a message comes, or it waited too long, and the
 * run context gets its `swarm` part.
 */
@Injectable()
export class SwarmTurnsService {
  /**
   * `POST /internal/runs/:runId/turn-ended` and the remote runner's: `{ next: "finish" }`,
   * `{ next: "prompt", text }` (a queued message, or a lead whose helpers all ended during its turn)
   * or `{ next: "park" }` (helpers still going). The same `turn` again answers the same.
   */
  async turnEnded(_runId: string, _input: TurnEndedInput): Promise<TurnAnswer> {
    // Until the supervisor is built, every run ends as it did before.
    return { next: 'finish' };
  }

  /**
   * Wakes a lead waiting for its helpers: back to `queued`, `run.woken`, and queued where it ran.
   * Safe to repeat: only a lead still `waiting_helpers` is woken, once. Returns whether it woke it.
   */
  async wake(_leadRunId: string, _reason: WakeReason): Promise<boolean> {
    throw notBuilt('Waking a lead');
  }

  /** The run context's `swarm`, or null for a run that neither leads nor helps. */
  async contextOf(_run: Run): Promise<SwarmContext | null> {
    return null;
  }
}
