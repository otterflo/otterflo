import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { conflict, invalid } from '../../common/lib/errors.js';
import type { Run, RunWriteScope } from '../../runs/entities/run.entity.js';
import type { RunBudget, RunTree } from '../../runs/lib/run-types.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { cantMoveWords } from '../lib/moves.js';
import { SwarmsService } from './swarms.service.js';

/** Places of a person's own: an agent a run starts reaches none of them by a move (contracts/run-locations.md, "Guards"). */
const PERSONAL_PLACES = new Set(['mac', 'server', 'machine']);

/**
 * What a moved run's next run carries, beside its instruction, mode and model (contracts/run-locations.md,
 * "What a move carries"): the budget it started with (a helper: what its slice has left), what holds it
 * (its routine, a lane's own folder, a fix's one file, My files as its person chose) and a helper's
 * place in its tree, whose scope its helper row keeps.
 */
export interface MoveCarry {
  budget: RunBudget;
  routine: { routineId: string; firingId: string } | null;
  /** A routine lane's run: kept to its task's own folder (contracts/routines.md, "What a lane's run reaches"). */
  ownFolderOnly: boolean;
  writeScope: RunWriteScope | null;
  myFiles: boolean;
  /** A helper's place in its tree; null for any other run. */
  tree: RunTree | null;
}

/**
 * Carries a run through a move (Finish in Otterflo cloud, `POST /v1/runs/:runId/move`, the API's own
 * moves) with what holds it, so a move never frees a run from its tree, budget, scope or folder. A
 * helper the move can't carry stops instead (contracts/agent-swarms.md, "Where helpers run").
 */
@Injectable()
export class MoveCarryService {
  private readonly logger = new Logger(MoveCarryService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly runs: RunsService,
    private readonly swarms: SwarmsService,
  ) {}

  /** What `run` carries now, or why a helper can't be carried. Checked before anything changes, and again once the old run stopped. */
  async of(run: Run): Promise<{ carry: MoveCarry } | { cannot: string }> {
    const helper = await this.swarms.moveOf(run);
    if (helper && 'cannot' in helper) return helper;
    return {
      carry: {
        budget: helper?.budget ?? { ...run.budget },
        routine: run.routineId && run.firingId ? { routineId: run.routineId, firingId: run.firingId } : null,
        ownFolderOnly: await this.laneRun(run),
        writeScope: run.writeScope ?? null,
        myFiles: run.myFiles === true,
        tree: helper?.tree ?? null,
      },
    };
  }

  /**
   * After the old run stopped: what it carries now (a helper's slice counts its whole spend), with a
   * helper's next slice reserved from its lead's pool. Throws 409 with why when a helper can't go on.
   */
  async afterStop(old: Run, placeName: string): Promise<MoveCarry> {
    const fresh = (await this.runs.byId(old.id)) ?? old;
    const now = await this.of(fresh);
    if ('cannot' in now) throw conflict(cantMoveWords(old.agent.name, placeName, now.cannot));
    if (now.carry.tree && !(await this.swarms.reserveMove(fresh, now.carry.budget))) {
      throw conflict(cantMoveWords(old.agent.name, placeName, 'its share of the budget is spent'));
    }
    return now.carry;
  }

  /** A helper goes only to places an agent's start may reach: never a person's own (400, nothing changes). */
  checkPlace(run: Run, placeKind: string): void {
    if (run.swarmId && PERSONAL_PLACES.has(placeKind)) {
      throw invalid(`${run.agent.name} was started by another run, so it can't move to a place of a person's own. Move it to Otterflo cloud or a team's server.`);
    }
  }

  /** Stops a helper the move can't carry, as stopped by its move (its lead may start it again), and answers 409 saying why. */
  async stopInstead(actor: Actor, run: Run, placeName: string, why: string): Promise<never> {
    await this.swarms.stoppingForMove(run);
    await this.runs.stop(actor, run.id);
    throw conflict(cantMoveWords(run.agent.name, placeName, why));
  }

  /** The new run started: a helper's row names it now. A helper that ended meanwhile (its lead stopped it): the new run stops too. */
  async started(actor: Actor, old: Run, created: { id: string }): Promise<void> {
    if (!old.swarmId) return;
    if (await this.swarms.helperMoved(old.id, created.id)) return;
    await this.runs.stop(actor, created.id).catch((error: unknown) => this.logger.warn(`Run ${created.id} didn't stop after its helper ended: ${String(error)}`));
    throw conflict(`${old.agent.name} was stopped by the run that started it while it moved, so it didn't carry on.`);
  }

  /** The new run couldn't start (or the old one couldn't be carried after it stopped): a helper ends, and its lead hears. */
  async failed(old: Run, carried: MoveCarry | null): Promise<void> {
    if (!old.swarmId) return;
    if (carried?.tree) await this.swarms.unreserveMove(old, carried.budget).catch(() => undefined);
    await this.swarms.helperNotMoved(old.id).catch((error: unknown) => this.logger.warn(`Helper run ${old.id} didn't end after its move failed: ${String(error)}`));
  }

  /** Whether a run is a routine lane's: its firing's lane result made its task (routine-lane-runs.service.ts starts those kept to their folder). */
  private async laneRun(run: Run): Promise<boolean> {
    if (run.kind !== 'task' || !run.taskId || !run.firingId) return false;
    const rows: unknown[] = await this.dataSource.query(
      `SELECT 1 FROM "routine_results" WHERE "firing_id" = $1 AND "task_id" IS NOT NULL AND upper("task_id") = upper($2) LIMIT 1`,
      [run.firingId, run.taskId],
    );
    return rows.length > 0;
  }
}
