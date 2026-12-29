import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { Routine } from '../entities/routine.entity.js';
import { CATCH_UP_MS, type FiringChange, GOING_RUN_SQL, type ScheduleTrigger, type Trigger } from '../lib/routine-types.js';
import { dueSlots, nextSlot } from '../lib/cron.js';
import { jitterSeconds, jitterSql } from '../lib/jitter.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { nextRunOf } from '../lib/triggers.js';
import { nodeOf, RoutineChangesService } from './routine-changes.service.js';
import { RoutineFiringService } from './routine-firing.service.js';
import { RoutinePluginEventsService } from './routine-plugin-events.service.js';
import { RoutineLaneRunsService } from './routine-lane-runs.service.js';
import { lockRoutine } from '../lib/routine-lock.js';

/** How often each API instance's scheduler looks for work. */
export const TICK_MS = 15_000;
/** Routines claimed, and windows closed, per tick. */
const CLAIM_BATCH = 20;
/** A firing left `starting` this long belongs to an instance that stopped in the middle. */
const STALE_STARTING = "interval '5 minutes'";

/** Postgres's "no such table": the migration hasn't run yet. */
const missingTable = (error: unknown) => (error as { driverError?: { code?: string }; code?: string })?.driverError?.code === '42P01';

export interface TickResult {
  /** Firings recorded this tick and then started (or skipped). */
  firings: string[];
}

/**
 * The routines' scheduler (contracts/routines.md, "Schedule"), on every API instance,
 * every TICK_MS. Each tick:
 * - claims routines whose next slot has come, plus the routine's own delay (ROUTINE_JITTER_SECONDS,
 *   lib/jitter.ts), with `FOR UPDATE SKIP LOCKED`, so instances never claim the same one, and
 *   records their slots: the latest one fires if it is less than an hour old, older ones are
 *   recorded as missed;
 * - closes debounce windows that are due, in one firing each, and plugin events' windows
 *   (RoutinePluginEventsService), in one firing of the events that match;
 * - finishes firings an instance left `starting`, and pauses routines whose owner left;
 * - tries the starts that wait for their routine's chat again, once it is free or their hour is over
 *   (contracts/routines.md, "A start that waits for its chat");
 * - starts lanes waiting for a free slot, finishes lane starts an instance left, and passes the
 *   keepers' deadlines that came (RoutineLaneRunsService, contracts/routines.md, "Lanes" and "Keeper").
 * `tick(now)` is public, so tests drive the clock.
 */
@Injectable()
export class RoutineSchedulerService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(RoutineSchedulerService.name);
  private timer: NodeJS.Timeout | null = null;
  private ticking: Promise<unknown> | null = null;
  private warnedMissing = false;
  /** Firings start up to this many seconds after their slot, a fixed delay per routine. */
  private readonly jitterWindow: number;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly firing: RoutineFiringService,
    @InjectEnv() env: Env,
    private readonly pluginEvents: RoutinePluginEventsService,
    private readonly laneRuns: RoutineLaneRunsService,
    private readonly changes: RoutineChangesService,
  ) {
    this.jitterWindow = env.ROUTINE_JITTER_SECONDS;
  }

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      if (this.ticking) return;
      this.ticking = this.tick()
        .catch((error: unknown) => {
          if (missingTable(error)) {
            if (!this.warnedMissing) this.logger.warn('Routines: the tables are not there yet; run the migrations.');
            this.warnedMissing = true;
            return;
          }
          this.logger.warn(`Routines scheduler: ${error instanceof Error ? error.message : String(error)}`);
        })
        .finally(() => {
          this.ticking = null;
        });
    }, TICK_MS);
    this.timer.unref?.();
  }

  async beforeApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.ticking;
  }

  async tick(now: Date = new Date()): Promise<TickResult> {
    await this.ownersLeft();
    await this.staleStarting();
    const firings = [...(await this.claimSchedules(now)), ...(await this.closeWindows(now)), ...(await this.pluginEvents.closeWindows(now))];
    for (const id of firings) {
      await this.firing.start(id, now).catch((error: unknown) => this.logger.warn(`Firing ${id} could not start: ${error instanceof Error ? error.message : String(error)}`));
    }
    await this.waitingStarts(now);
    await this.lanes(now);
    return { firings };
  }

  /**
   * Starts that wait for their routine's chat, once there is something to do with them: the chat is
   * free, their time is over, their routine was paused, or an instance made their run and stopped
   * before it said so. After this tick's own firings: a newer start goes first, and ends the wait.
   */
  private async waitingStarts(now: Date): Promise<void> {
    // The limit keeps each look to one chat's runs: with many waiting, NOT EXISTS would read every run there is.
    const waiting: Array<{ id: string }> = await this.dataSource.query(
      `SELECT f."id" FROM "routine_firings" f JOIN "routines" r ON r."id" = f."routine_id"
       WHERE f."retry_until" IS NOT NULL
         AND (f."retry_until" <= $1 OR r."state" = 'paused' OR r."action"->>'kind' <> 'chat'
           OR (SELECT 1 FROM "runs" WHERE "chat_id" = r."chat_id" AND "status" IN ${GOING_RUN_SQL} LIMIT 1) IS NULL
           OR EXISTS (SELECT 1 FROM "runs" WHERE "routine_id" = f."routine_id" AND "created_at" >= f."created_at" AND "firing_id" = f."id"))
       ORDER BY f."created_at" DESC LIMIT 100`,
      [now],
    );
    for (const { id } of waiting) {
      await this.firing.startWaiting(id, now).catch((error: unknown) => this.logger.warn(`Firing ${id} still waits: ${error instanceof Error ? error.message : String(error)}`));
    }
  }

  /** Lanes waiting for a free slot start, lane starts an instance left finish, and the keepers' deadlines that came pass. */
  private async lanes(now: Date): Promise<void> {
    await this.laneRuns.staleStarting();
    for (const routineId of await this.laneRuns.routinesWithQueued()) {
      await this.firing.startLanes(routineId).catch((error: unknown) => this.logger.warn(`Lanes of ${routineId} could not start: ${error instanceof Error ? error.message : String(error)}`));
    }
    await this.laneRuns.passDeadlines(now);
  }

  /** Records the slots that are due, in one transaction per batch of claimed routines. */
  private async claimSchedules(now: Date): Promise<string[]> {
    return this.dataSource.transaction(async (tx) => {
      // A slot is due once its routine's delay has passed too; routines still waiting for theirs
      // aren't claimed, so they never fill a batch.
      const claimed: Array<{ id: string }> = await tx.query(
        `SELECT "id" FROM "routines" WHERE "state" = 'active' AND "next_run_at" <= $1
           AND "next_run_at" + make_interval(secs => ${jitterSql('"id"', this.jitterWindow)}) <= $1
         ORDER BY "next_run_at" LIMIT $2 FOR UPDATE SKIP LOCKED`,
        [now, CLAIM_BATCH],
      );
      const firings: string[] = [];
      for (const { id } of claimed) {
        const routine = await tx.findOneBy(Routine, { id });
        if (!routine) continue;
        // Slots count as come once the routine's delay has passed: each starts that much after it.
        const due = new Date(now.getTime() - jitterSeconds(routine.id, this.jitterWindow) * 1000);
        const triggers: Trigger[] = [];
        for (const trigger of routine.triggers) {
          if (trigger.kind !== 'schedule' || !trigger.nextAt || new Date(trigger.nextAt).getTime() > due.getTime()) {
            triggers.push(trigger);
            continue;
          }
          firings.push(...(await this.recordSlots(tx, routine, trigger, now, due)));
          triggers.push({ ...trigger, nextAt: nextSlot(trigger.cron, trigger.timeZone, due)?.toISOString() ?? null });
        }
        await tx.update(Routine, { id }, { triggers, nextRunAt: nextRunOf(triggers) });
      }
      return firings;
    });
  }

  /**
   * A schedule's slots from its `nextAt` to `due` (now, less the routine's delay): the latest fires
   * when it is recent; the others are missed.
   */
  private async recordSlots(tx: EntityManager, routine: Routine, trigger: ScheduleTrigger, now: Date, due: Date): Promise<string[]> {
    const { latest, older } = dueSlots(trigger.cron, trigger.timeZone, new Date(trigger.nextAt!), due);
    const fire = latest && due.getTime() - latest.getTime() <= CATCH_UP_MS ? latest : null;
    const missed = fire ? older : [...(latest ? [latest] : []), ...older];
    const base = { routine, kind: 'schedule' as const, triggerId: trigger.id, receivedAt: now, cron: trigger.cron, timeZone: trigger.timeZone };
    for (const slot of missed.reverse()) await this.firing.record({ ...base, scheduledFor: slot, skipped: 'missed' }, tx);
    const id = fire ? await this.firing.record({ ...base, scheduledFor: fire }, tx) : null;
    return id ? [id] : [];
  }

  /**
   * Closes the debounce windows that are due: each becomes one firing that lists its changes, without
   * those of files that have left the team folder since. With none left, nothing fires.
   */
  private async closeWindows(now: Date): Promise<string[]> {
    const gone = await this.goneSince(now);
    return this.dataSource.transaction(async (tx) => {
      const closed: Array<{ routine_id: string; trigger_id: string; opened_at: Date; changes: FiringChange[]; total: number }> = await tx
        .query(
          `DELETE FROM "routine_pending" WHERE "routine_id" IN (
             SELECT "routine_id" FROM "routine_pending" WHERE "fire_at" <= $1 ORDER BY "fire_at" LIMIT $2 FOR UPDATE SKIP LOCKED)
           RETURNING "routine_id", "trigger_id", "opened_at", "changes", "total"`,
          [now, CLAIM_BATCH],
        )
        .then((result: unknown[]) => (Array.isArray(result[0]) ? (result[0] as never) : (result as never)));
      const firings: string[] = [];
      for (const window of closed) {
        const rows: Array<{ id: string; workspace_id: string; name: string; project_id: string | null; team_name: string; project_path: string | null }> = await tx.query(
          `SELECT a."id", a."workspace_id", a."name", a."project_id", t."name" AS "team_name", p."path" AS "project_path"
           FROM "routines" a JOIN "teams" t ON t."id" = a."team_id" LEFT JOIN "project_index" p ON p."id" = a."project_id" AND p."root_id" = t."root_id"
           WHERE a."id" = $1`,
          [window.routine_id],
        );
        const routine = rows[0];
        if (!routine) continue;
        const changes = window.changes.filter((change) => !gone.get(routine.id)?.has(nodeOf(change)));
        const total = window.total - (window.changes.length - changes.length);
        // When its own project went, it still fires: that pauses it, and tells its owner.
        if (!total && !(routine.project_id && !routine.project_path)) continue;
        const id = await this.firing.record(
          {
            routine: { id: routine.id, workspaceId: routine.workspace_id, name: routine.name },
            kind: 'event',
            triggerId: window.trigger_id,
            receivedAt: window.opened_at,
            changes,
            total,
            folderPath: routine.project_path ?? `/${routine.team_name}`,
          },
          tx,
        );
        if (id) firings.push(id);
      }
      return firings;
    });
  }

  /** Of each routine whose window is due, the files that have left its team folder since they changed. */
  private async goneSince(now: Date): Promise<Map<string, Set<string>>> {
    const due: Array<{ id: string; workspaceId: string; teamId: string; changes: FiringChange[] }> = await this.dataSource.query(
      `SELECT a."id", a."workspace_id" AS "workspaceId", a."team_id" AS "teamId", w."changes"
       FROM "routine_pending" w JOIN "routines" a ON a."id" = w."routine_id" WHERE w."fire_at" <= $1`,
      [now],
    );
    const gone = new Map<string, Set<string>>();
    for (const { id, changes, ...routine } of due) gone.set(id, await this.changes.goneFrom(routine, changes));
    return gone;
  }

  /**
   * Firings an instance left `starting` (it stopped in the middle): `started` when their run was
   * made, else `failed_to_start`.
   */
  private async staleStarting(): Promise<void> {
    const stale: Array<{ id: string; routine_id: string }> = await this.dataSource.query(
      `SELECT "id", "routine_id" FROM "routine_firings" WHERE "status" = 'starting' AND "created_at" < now() - ${STALE_STARTING} LIMIT 50`,
    );
    for (const firing of stale) {
      await this.dataSource.transaction(async (tx) => {
        await lockRoutine(tx, firing.routine_id);
        const runs: Array<{ id: string }> = await tx.query(`SELECT "id" FROM "runs" WHERE "firing_id" = $1 AND "parent_run_id" IS NULL LIMIT 1`, [firing.id]);
        const run = runs[0];
        await tx.query(
          `UPDATE "routine_firings" SET "status" = $2, "run_id" = $3, "error" = $4 WHERE "id" = $1 AND "status" = 'starting'`,
          [firing.id, run ? 'started' : 'failed_to_start', run?.id ?? null, run ? null : 'Otterflo stopped before this firing’s run could start.'],
        );
      });
    }
  }

  /** Routines whose owner is no longer a member of the workspace: paused, for the owners and admins to take over. */
  private async ownersLeft(): Promise<void> {
    const gone: Array<{ id: string; workspace_id: string; owner_id: string; owner_name: string | null }> = await this.dataSource.query(
      `SELECT a."id", a."workspace_id", a."owner_id", COALESCE(NULLIF(u."name", ''), u."email") AS "owner_name"
       FROM "routines" a LEFT JOIN "users" u ON u."id" = a."owner_id"
       WHERE a."paused_reason" IS DISTINCT FROM 'owner_left'
         AND NOT EXISTS (SELECT 1 FROM "workspace_members" m WHERE m."workspace_id" = a."workspace_id" AND m."user_id" = a."owner_id")
       LIMIT 100`,
    );
    for (const routine of gone) {
      await this.dataSource.transaction(async (tx) => {
        await lockRoutine(tx, routine.id);
        await this.firing.pause(
          tx,
          { id: routine.id, workspaceId: routine.workspace_id, ownerId: routine.owner_id },
          'owner_left',
          `Paused: ${routine.owner_name ?? 'Its owner'} left the workspace. Take it over to keep it running, or delete it.`,
        );
      });
    }
  }
}
