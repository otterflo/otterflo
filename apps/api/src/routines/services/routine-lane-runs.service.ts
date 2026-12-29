import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { AgentSettingsService } from '../../agent-settings/services/agent-settings.service.js';
import { displayName } from '../../auth/lib/actor.js';
import { AppError } from '../../common/lib/errors.js';
import { cappedMode } from '../../runs/lib/run-modes.js';
import type { RunBudget } from '../../runs/lib/run-types.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { TaskRunsService } from '../../runs/services/task-runs.service.js';
import type { TaskStatus } from '../../tasks/lib/task-file.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import { User } from '../../users/entities/user.entity.js';
import { RoutineFiring } from '../entities/routine-firing.entity.js';
import { RoutineResult } from '../entities/routine-result.entity.js';
import { Routine } from '../entities/routine.entity.js';
import { dueAt, freeSlots, laneInstruction, pickToStart, planLanes, renderLane } from '../lib/lanes.js';
import { lockRoutine } from '../lib/routine-lock.js';
import { GOING_RUN_SQL, LIMITS, ROUTINE_AGENT_ID, type ResultStatus, type SkipReason } from '../lib/routine-types.js';
import { firingContext, renderTemplate, taskTitle, whatFiredIt } from '../lib/trigger-text.js';
import { type Reach, RoutineFoldersService } from './routine-folders.service.js';
import { RoutineLanesService } from './routine-lanes.service.js';
import { actorFor } from './routines.service.js';

/**
 * A run that is still going: queued, running, waiting for an approval, or waiting for the agents
 * it started (a lane's run waiting for them holds its lane and its slot).
 */
const ACTIVE_RUN = GOING_RUN_SQL;
/** A start left `starting` this long belongs to an instance that stopped in the middle. */
const STALE_STARTING = "interval '5 minutes'";
/** Results looked at per tick, at their deadline. */
const DUE_BATCH = 100;

/** A lane that failed to start, for the firing service to count toward the three failures. */
export interface LaneStartFailure {
  routineId: string;
  error: string;
}

/** A lane that can't start, for a reason its result records. */
class LaneSkip extends Error {
  constructor(
    readonly reason: SkipReason,
    message: string,
  ) {
    super(message);
  }
}

interface Outcome {
  status: Extract<ResultStatus, 'started' | 'skipped' | 'failed_to_start'>;
  reason?: SkipReason | null;
  error?: string | null;
  runId?: string | null;
}

/** A lane the budgets can't fund now: it waits (`queued`) for runs going to end or give back what they hold. */
const WAIT = 'wait' as const;

/** A start refused only while other runs hold the money (contracts/spend.md, "Sizing holds"). */
const waitsForMoney = (error: unknown): boolean =>
  error instanceof AppError && (error.code === 'budget_spent' || error.code === 'included_spent') && error.details?.retryable === true;

/** Postgres' UPDATE … RETURNING through TypeORM answers `[rows, count]`. */
const returned = <T>(result: unknown[]): T[] => (Array.isArray(result[0]) ? (result[0] as T[]) : (result as T[]));

/**
 * Running a routine's lanes (contracts/routines.md, "A firing with lanes"): a firing records one
 * result per lane, and the lanes start as slots free up (`maxLanesAtOnce`), each a task run on a
 * task in its lane's folder, kept to that folder. Also the keeper's side of the scheduler's tick:
 * deadlines that come (late results go to the backup) and starts an instance left. The firing
 * service counts failures and pauses.
 */
@Injectable()
export class RoutineLaneRunsService {
  private readonly logger = new Logger(RoutineLaneRunsService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly folders: RoutineFoldersService,
    private readonly lanes: RoutineLanesService,
    private readonly settings: AgentSettingsService,
    private readonly runs: RunsService,
    private readonly taskRuns: TaskRunsService,
    private readonly tasks: TasksService,
  ) {}

  // --- a firing fans out -----------------------------------------------------------------------

  /** Results of the routine that wait to start: they will be runs today too (the daily limit). */
  async waitingToStart(manager: EntityManager, routineId: string): Promise<number> {
    const rows: Array<{ count: number }> = await manager.query(
      `SELECT count(*)::int AS "count" FROM "routine_results" WHERE "routine_id" = $1 AND "status" IN ('queued', 'starting')`,
      [routineId],
    );
    return rows[0]?.count ?? 0;
  }

  /**
   * Records a firing's lanes, in the firing's transaction (the routine's lock is held): one result
   * per lane, in order, `queued`, or skipped while the lane's run from an earlier firing still goes
   * or its earlier result still waits. Each has its keeper, holder and deadline. Returns how many wait,
   * and the first lane's skip when none does (the firing is skipped for it).
   */
  async fanOut(tx: EntityManager, routine: Routine, firing: RoutineFiring): Promise<{ queued: number; skipped: { reason: SkipReason; error: string } | null }> {
    const busyRows: Array<{ lane_id: string }> = await tx.query(
      `SELECT DISTINCT rr."lane_id" FROM "routine_results" rr LEFT JOIN "runs" r ON r."id" = rr."run_id"
       WHERE rr."routine_id" = $1 AND rr."lane_id" IS NOT NULL
         AND (rr."status" IN ('queued', 'starting') OR (rr."status" = 'started' AND r."status" IN ${ACTIVE_RUN}))`,
      [routine.id],
    );
    const teams = await this.folders.teams(routine.workspaceId, tx);
    const due = dueAt(routine.keeper?.deadline ?? null, firing.scheduledFor ?? firing.receivedAt);
    let queued = 0;
    let skipped: { reason: SkipReason; error: string } | null = null;
    const reaches = new Map<string, Reach>();
    for (const [position, { lane, status }] of planLanes(routine.lanes, new Set(busyRows.map((row) => row.lane_id))).entries()) {
      const team = teams.get(lane.teamId);
      const skip: { reason: SkipReason; error: string } | null =
        status === 'skipped'
          ? { reason: 'still_running', error: `${lane.name}'s run from an earlier firing is still going.` }
          : !team
            ? { reason: 'lost_access', error: `${lane.name}'s folder is gone.` }
            : null;
      const people = await this.lanes.holderFor(tx, {
        workspaceId: routine.workspaceId,
        ownerId: routine.ownerId,
        teamId: lane.teamId,
        keeperId: lane.keeperId ?? routine.keeper?.userId ?? null,
        backupId: routine.keeper?.backupUserId ?? null,
      }, reaches);
      await this.insert(tx, {
        routine,
        firingId: firing.id,
        lane: { id: lane.id, name: lane.name, position },
        teamId: lane.teamId,
        folderPath: team ? `/${team.name}` : '',
        status: skip ? 'skipped' : 'queued',
        reason: skip?.reason ?? null,
        error: skip?.error ?? null,
        runId: null,
        people,
        dueAt: due,
      });
      if (!skip) queued++;
      skipped ??= skip;
    }
    return { queued, skipped: queued ? null : skipped };
  }

  /**
   * The result of a routine with a keeper and no lanes, once its firing's run started (in the
   * firing's transaction): its keeper holds it, by its deadline (contracts/routines.md, "Keeper").
   */
  async recordKept(tx: EntityManager, routine: Routine, firing: RoutineFiring, runId: string): Promise<void> {
    if (!routine.keeper || routine.lanes.length) return;
    const folder = await this.folders.folder(routine.workspaceId, routine.teamId, routine.projectId);
    const people = await this.lanes.holderFor(tx, {
      workspaceId: routine.workspaceId,
      ownerId: routine.ownerId,
      teamId: routine.teamId,
      keeperId: routine.keeper.userId,
      backupId: routine.keeper.backupUserId,
    });
    await this.insert(tx, {
      routine,
      firingId: firing.id,
      lane: null,
      teamId: routine.teamId,
      folderPath: folder?.path ?? '',
      status: 'started',
      reason: null,
      error: null,
      runId,
      people,
      dueAt: dueAt(routine.keeper.deadline, firing.scheduledFor ?? firing.receivedAt),
    });
  }

  private async insert(
    tx: EntityManager,
    row: {
      routine: Pick<Routine, 'id' | 'workspaceId'>;
      firingId: string;
      lane: { id: string; name: string; position: number } | null;
      teamId: string;
      folderPath: string;
      status: ResultStatus;
      reason: SkipReason | null;
      error: string | null;
      runId: string | null;
      people: { keeperId: string | null; backupId: string | null; holderId: string; handed: 'away' | null };
      dueAt: Date | null;
    },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO "routine_results" ("routine_id", "firing_id", "workspace_id", "lane_id", "lane_name", "position", "team_id", "folder_path",
         "status", "reason", "error", "run_id", "keeper_id", "backup_id", "holder_id", "due_at", "handed_at", "handed_why", "created_at")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, clock_timestamp())`,
      [
        row.routine.id,
        row.firingId,
        row.routine.workspaceId,
        row.lane?.id ?? null,
        row.lane?.name ?? null,
        row.lane?.position ?? 0,
        row.teamId,
        row.folderPath,
        row.status,
        row.reason,
        row.error,
        row.runId,
        row.people.keeperId,
        row.people.backupId,
        row.people.holderId,
        row.dueAt,
        row.people.handed ? new Date() : null,
        row.people.handed,
      ],
    );
  }

  // --- starting queued lanes -------------------------------------------------------------------

  /**
   * Starts a routine's queued lanes while it has free slots: oldest firing first, then the lanes'
   * order. Each start is claimed under the routine's lock, then made outside it. Returns the lanes
   * that failed to start.
   */
  async startQueued(routineId: string): Promise<LaneStartFailure[]> {
    const failures: LaneStartFailure[] = [];
    // Bounded: each round starts at least one lane, and a routine has at most LIMITS.lanes per firing.
    for (let round = 0; round <= LIMITS.lanes; round++) {
      const claimed = await this.claim(routineId);
      if (!claimed.length) break;
      for (const [index, resultId] of claimed.entries()) {
        const failure = await this.startOne(resultId);
        if (failure === WAIT) {
          // The budgets can't fund another lane now: this one and those after it wait their turn (contracts/spend.md, "Sizing holds").
          await this.requeue(claimed.slice(index + 1));
          return failures;
        }
        if (failure) failures.push(failure);
      }
    }
    return failures;
  }

  /** Claimed lanes back to waiting, as they were. */
  private async requeue(resultIds: string[]): Promise<void> {
    if (!resultIds.length) return;
    await this.dataSource.query(`UPDATE "routine_results" SET "status" = 'queued', "started_at" = NULL WHERE "id" = ANY($1::uuid[]) AND "status" = 'starting'`, [resultIds]);
  }

  /** Routines with lanes waiting to start, for the scheduler's tick. */
  async routinesWithQueued(limit = 20): Promise<string[]> {
    const rows: Array<{ routine_id: string }> = await this.dataSource.query(
      `SELECT DISTINCT "routine_id" FROM "routine_results" WHERE "status" = 'queued' LIMIT $1`,
      [limit],
    );
    return rows.map((row) => row.routine_id);
  }

  /**
   * Claims the queued results that fit in the routine's free slots now (`queued` → `starting`).
   * While the routine is paused, its queued lanes are skipped (`paused`), except Run now's.
   */
  private async claim(routineId: string): Promise<string[]> {
    return this.dataSource.transaction(async (tx) => {
      await lockRoutine(tx, routineId);
      const routine = await tx.findOneBy(Routine, { id: routineId });
      if (!routine) return [];
      if (routine.state === 'paused') {
        await tx.query(
          `UPDATE "routine_results" rr SET "status" = 'skipped', "reason" = 'paused', "error" = 'The routine was paused before this lane started.'
           FROM "routine_firings" f WHERE f."id" = rr."firing_id" AND rr."routine_id" = $1 AND rr."status" = 'queued' AND f."trigger_kind" <> 'manual'`,
          [routineId],
        );
      }
      const active: Array<{ count: number }> = await tx.query(
        `SELECT count(*)::int AS "count" FROM "routine_results" rr LEFT JOIN "runs" r ON r."id" = rr."run_id"
         WHERE rr."routine_id" = $1 AND rr."lane_id" IS NOT NULL
           AND (rr."status" = 'starting' OR (rr."status" = 'started' AND r."status" IN ${ACTIVE_RUN}))`,
        [routineId],
      );
      const slots = freeSlots(routine.maxLanesAtOnce, active[0]?.count ?? 0);
      if (!slots) return [];
      const queued: Array<{ id: string; firing_created_at: Date; position: number }> = await tx.query(
        `SELECT rr."id", f."created_at" AS "firing_created_at", rr."position" FROM "routine_results" rr JOIN "routine_firings" f ON f."id" = rr."firing_id"
         WHERE rr."routine_id" = $1 AND rr."status" = 'queued' ORDER BY f."created_at", rr."position" LIMIT $2`,
        [routineId, slots],
      );
      const picked = pickToStart(
        queued.map((row) => ({ id: row.id, firingCreatedAt: row.firing_created_at, position: row.position })),
        slots,
      ).map((row) => row.id);
      if (!picked.length) return [];
      await tx.query(`UPDATE "routine_results" SET "status" = 'starting', "started_at" = clock_timestamp() WHERE "id" = ANY($1::uuid[]) AND "status" = 'queued'`, [picked]);
      return picked;
    });
  }

  /**
   * Starts one claimed lane, and records what became of it. Returns a failure to count, if it failed
   * to start, or `WAIT` when the budgets can't fund it now: it is queued again.
   */
  private async startOne(resultId: string): Promise<LaneStartFailure | typeof WAIT | null> {
    const manager = this.dataSource.manager;
    const result = await manager.findOneBy(RoutineResult, { id: resultId });
    if (!result || result.status !== 'starting') return null;
    const [routine, firing] = await Promise.all([manager.findOneBy(Routine, { id: result.routineId }), manager.findOneBy(RoutineFiring, { id: result.firingId })]);
    let outcome: Outcome;
    try {
      if (!routine || !firing) throw new LaneSkip('lost_access', 'Its routine or firing is gone.');
      outcome = { status: 'started', runId: await this.startLaneRun(result, routine, firing) };
    } catch (error) {
      if (waitsForMoney(error) && !(await this.runOfStart(result))) {
        await this.requeue([result.id]);
        return WAIT;
      }
      outcome = await this.outcomeOf(error, result);
    }
    await manager.query(
      `UPDATE "routine_results" SET "status" = $2, "reason" = $3, "error" = $4, "run_id" = COALESCE($5, "run_id") WHERE "id" = $1 AND "status" = 'starting'`,
      [result.id, outcome.status, outcome.reason ?? null, outcome.error ?? null, outcome.runId ?? null],
    );
    return outcome.status === 'failed_to_start' ? { routineId: result.routineId, error: outcome.error ?? 'The lane could not start.' } : null;
  }

  /**
   * A lane's run, as the owner (contracts/routines.md, "A firing with lanes"): the lane must still
   * be there, its folder too, and the owner must open it; budgets are checked before its task is
   * made on the lane folder's board; then a task run on it, kept to that folder.
   */
  private async startLaneRun(result: RoutineResult, routine: Routine, firing: RoutineFiring): Promise<string> {
    const lane = routine.lanes.find((candidate) => candidate.id === result.laneId);
    if (!lane) throw new LaneSkip('lost_access', result.laneName ? `The lane ${result.laneName} was taken out of the routine.` : 'Its lane was taken out of the routine.');
    if (routine.action.kind !== 'task') throw new LaneSkip('lost_access', 'The routine no longer makes tasks.');
    const action = routine.action;
    const owner = await this.dataSource.manager.findOneBy(User, { id: routine.ownerId });
    const reach = await this.folders.reach(routine.workspaceId, routine.ownerId);
    const ownerName = owner ? displayName(owner) : 'Its owner';
    if (!owner || !reach.role) throw new LaneSkip('lost_access', `${ownerName} is no longer a member of the workspace.`);
    const team = (await this.folders.teams(routine.workspaceId)).get(lane.teamId);
    if (!team) throw new LaneSkip('lost_access', `${lane.name}'s folder is gone.`);
    const path = `/${team.name}`;
    if (!this.folders.canRead(reach, team.id)) throw new LaneSkip('lost_access', `${ownerName} can no longer open ${path}.`);
    const busy: unknown[] = await this.dataSource.query(
      `SELECT 1 FROM "routine_results" rr JOIN "runs" r ON r."id" = rr."run_id"
       WHERE rr."routine_id" = $1 AND rr."lane_id" = $2 AND rr."id" <> $3 AND r."status" IN ${ACTIVE_RUN} LIMIT 1`,
      [routine.id, lane.id, result.id],
    );
    if (busy.length) throw new LaneSkip('still_running', `${lane.name}'s run from an earlier firing is still going.`);

    // The budgets fund a model call for each of the routine's lane runs going and this one, or it waits (contracts/spend.md, "Sizing holds").
    const going: Array<{ count: number }> = await this.dataSource.query(
      `SELECT count(*)::int AS "count" FROM "routine_results" rr JOIN "runs" r ON r."id" = rr."run_id"
       WHERE rr."routine_id" = $1 AND rr."lane_id" IS NOT NULL AND rr."id" <> $2 AND rr."status" = 'started' AND r."status" IN ${ACTIVE_RUN}`,
      [routine.id, result.id],
    );
    const fundCalls = (going[0]?.count ?? 0) + 1;

    const settings = await this.settings.resolved(routine.workspaceId);
    const mode = cappedMode(routine.mode, settings.maxRunMode);
    // Merged over the workspace's default and cut to the owner's role cap now (contracts/spend.md): each lane's run gets the whole budget.
    const cap = settings.runBudgetCaps[reach.role];
    const budget: Partial<RunBudget> = {
      ...(routine.budget.maxCostCents !== null ? { maxCostCents: Math.min(routine.budget.maxCostCents, cap) } : {}),
      ...(routine.budget.maxMinutes !== null ? { maxMinutes: routine.budget.maxMinutes } : {}),
    };
    const actor = actorFor(owner, routine.workspaceId);
    const byName = firing.byUserId ? (firing.byUserId === owner.id ? ownerName : ((await this.lanes.namesOf([firing.byUserId])).get(firing.byUserId) ?? null)) : null;
    const ctx = firingContext(firing, routine, byName);
    const where = routine.agent.where ? { where: routine.agent.where } : {};
    await this.runs.prepare({
      workspaceId: routine.workspaceId,
      kind: 'task',
      startedBy: actor,
      instruction: routine.instruction,
      agent: routine.agent.id,
      model: routine.agent.model,
      effort: routine.agent.effort ?? null,
      where: routine.agent.where ?? null,
      budget,
      mode,
      planFirst: routine.planFirst === true,
      chargeTeamId: team.id,
      fundCalls,
    });
    const task = await this.tasks.create({ actor, agent: { id: ROUTINE_AGENT_ID, name: routine.name } }, routine.workspaceId, {
      teamId: team.id,
      title: taskTitle(renderLane(action.title, lane.name), ctx),
      description: renderTemplate(renderLane(action.description, lane.name), ctx),
      status: action.status as TaskStatus,
    });
    await this.dataSource.query(`UPDATE "routine_results" SET "task_id" = $2 WHERE "id" = $1`, [result.id, task.id]);
    const run = await this.taskRuns.start(actor, task.id!, { agent: routine.agent.id, model: routine.agent.model, effort: routine.agent.effort ?? undefined, budget, mode, planFirst: routine.planFirst === true, ...where }, routine.workspaceId, {
      routine: { routineId: routine.id, firingId: firing.id },
      extraInstruction: laneInstruction({ routineName: routine.name, instruction: routine.instruction, lane, folderPath: path, fired: whatFiredIt(ctx) }),
      ownFolderOnly: true,
    });
    return run.id;
  }

  /** A failed start: skipped for a reason, or failed with the API's words (naming the run when one was made). */
  private async outcomeOf(error: unknown, result: RoutineResult): Promise<Outcome> {
    if (error instanceof LaneSkip) return { status: 'skipped', reason: error.reason, error: error.message };
    // Money spent, the included allowance's too, skips the lane: never a failure that pauses the routine.
    if (error instanceof AppError && (error.code === 'budget_spent' || error.code === 'included_spent')) return { status: 'skipped', reason: 'budget_spent', error: error.message };
    if (error instanceof AppError && error.code === 'workspace_suspended') return { status: 'skipped', reason: 'suspended', error: error.message };
    const runId = await this.runOfStart(result);
    if (error instanceof AppError) return { status: 'failed_to_start', error: error.message, runId };
    this.logger.error(`Lane ${result.id} could not start: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    return { status: 'failed_to_start', error: 'Something went wrong while starting the run.', runId };
  }

  /** The run a lane's start made, found by its firing and task. */
  private async runOfStart(result: Pick<RoutineResult, 'id' | 'firingId'>): Promise<string | null> {
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT r."id" FROM "runs" r JOIN "routine_results" rr ON rr."id" = $1
       WHERE r."firing_id" = $2 AND rr."task_id" IS NOT NULL AND r."task_id" = rr."task_id" ORDER BY r."created_at" DESC LIMIT 1`,
      [result.id, result.firingId],
    );
    return rows[0]?.id ?? null;
  }

  /**
   * Starts an instance left (it stopped in the middle): `started` when their run was made, else
   * `failed_to_start`.
   */
  async staleStarting(): Promise<void> {
    const stale: Array<{ id: string; firing_id: string }> = await this.dataSource.query(
      `SELECT "id", "firing_id" FROM "routine_results" WHERE "status" = 'starting' AND "started_at" < now() - ${STALE_STARTING} LIMIT 50`,
    );
    for (const row of stale) {
      const runId = await this.runOfStart({ id: row.id, firingId: row.firing_id });
      await this.dataSource.query(
        `UPDATE "routine_results" SET "status" = $2, "run_id" = $3, "error" = $4 WHERE "id" = $1 AND "status" = 'starting'`,
        [row.id, runId ? 'started' : 'failed_to_start', runId, runId ? null : 'Otterflo stopped before this lane’s run could start.'],
      );
    }
  }

  // --- runs that end ---------------------------------------------------------------------------

  /**
   * A routine's run ended: its result notes how, once. `marked` when the run is a lane's and this
   * call noted it, `seen` when it was noted already, null when it isn't a lane's run (the firing
   * counts its own run, a kept routine's included).
   */
  async markEnded(tx: EntityManager, runId: string, status: string): Promise<'marked' | 'seen' | null> {
    const rows: Array<{ id: string; lane_id: string | null }> = await tx.query(`SELECT "id", "lane_id" FROM "routine_results" WHERE "run_id" = $1`, [runId]);
    const row = rows[0];
    if (!row) return null;
    const marked = returned<{ id: string }>(
      await tx.query(`UPDATE "routine_results" SET "run_status" = $2 WHERE "id" = $1 AND "run_status" IS NULL RETURNING "id"`, [row.id, status]),
    );
    if (!row.lane_id) return null;
    return marked.length ? 'marked' : 'seen';
  }

  // --- deadlines -------------------------------------------------------------------------------

  /**
   * Results whose deadline has come (contracts/routines.md, "Keeper"), each looked at once: one its
   * holder handled is on time; one still going or waiting for review is late, and goes to the
   * backup when there is one who can still open its folder.
   */
  async passDeadlines(now: Date): Promise<void> {
    const due: Array<{ id: string; firing_id: string; workspace_id: string; team_id: string | null; holder_id: string | null; backup_id: string | null }> =
      await this.dataSource.query(
        `SELECT "id", "firing_id", "workspace_id", "team_id", "holder_id", "backup_id" FROM "routine_results"
         WHERE "due_checked_at" IS NULL AND "due_at" IS NOT NULL AND "due_at" <= $1 ORDER BY "due_at" LIMIT $2`,
        [now, DUE_BATCH],
      );
    if (!due.length) return;
    const results = await this.lanes.resultsOf([...new Set(due.map((row) => row.firing_id))], now);
    const byId = new Map([...results.values()].flat().map((result) => [result.id, result]));
    for (const row of due) {
      const result = byId.get(row.id);
      const keepable = result && (result.state === 'queued' || result.state === 'running' || result.state === 'review');
      if (!keepable) {
        await this.dataSource.query(`UPDATE "routine_results" SET "due_checked_at" = $2 WHERE "id" = $1 AND "due_checked_at" IS NULL`, [row.id, now]);
        continue;
      }
      const holder = result.holder?.userId ?? row.holder_id;
      const toBackup = !!row.backup_id && row.backup_id !== holder && (await this.lanes.canTake(row.workspace_id, row.backup_id, row.team_id));
      await this.dataSource.query(
        `UPDATE "routine_results" SET "due_checked_at" = $2, "late_at" = $2,
           "holder_id" = CASE WHEN $3::boolean THEN $4::uuid ELSE "holder_id" END,
           "handed_at" = CASE WHEN $3::boolean THEN $2 ELSE "handed_at" END,
           "handed_why" = CASE WHEN $3::boolean THEN 'late' ELSE "handed_why" END
         WHERE "id" = $1 AND "due_checked_at" IS NULL`,
        [row.id, now, toBackup, row.backup_id],
      );
    }
  }
}
