import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { Automation } from '../entities/automation.entity.js';
import { CATCH_UP_MS, type FiringChange, type ScheduleTrigger, type Trigger } from '../lib/automation-types.js';
import { dueSlots, nextSlot } from '../lib/cron.js';
import { nextRunOf } from '../lib/triggers.js';
import { AutomationFiringService } from './automation-firing.service.js';
import { lockAutomation } from './automations.service.js';

/** How often each API instance's scheduler looks for work. */
export const TICK_MS = 15_000;
/** Automations claimed, and windows closed, per tick. */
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
 * The automations' scheduler (contracts/automations.md, "Schedule"), on every API instance,
 * every TICK_MS. Each tick:
 * - claims automations whose next slot has come (`FOR UPDATE SKIP LOCKED`, so instances never
 *   claim the same one) and records their slots: the latest one fires if it is less than an hour
 *   old, older ones are recorded as missed;
 * - closes debounce windows that are due, in one firing each;
 * - finishes firings an instance left `starting`, and pauses automations whose owner left.
 * `tick(now)` is public, so tests drive the clock.
 */
@Injectable()
export class AutomationSchedulerService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(AutomationSchedulerService.name);
  private timer: NodeJS.Timeout | null = null;
  private ticking: Promise<unknown> | null = null;
  private warnedMissing = false;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly firing: AutomationFiringService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      if (this.ticking) return;
      this.ticking = this.tick()
        .catch((error: unknown) => {
          if (missingTable(error)) {
            if (!this.warnedMissing) this.logger.warn('Automations: the tables are not there yet; run the migrations.');
            this.warnedMissing = true;
            return;
          }
          this.logger.warn(`Automations scheduler: ${error instanceof Error ? error.message : String(error)}`);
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
    const firings = [...(await this.claimSchedules(now)), ...(await this.closeWindows(now))];
    for (const id of firings) {
      await this.firing.start(id).catch((error: unknown) => this.logger.warn(`Firing ${id} could not start: ${error instanceof Error ? error.message : String(error)}`));
    }
    return { firings };
  }

  /** Records the slots that are due, in one transaction per batch of claimed automations. */
  private async claimSchedules(now: Date): Promise<string[]> {
    return this.dataSource.transaction(async (tx) => {
      const claimed: Array<{ id: string }> = await tx.query(
        `SELECT "id" FROM "automations" WHERE "state" = 'active' AND "next_run_at" <= $1
         ORDER BY "next_run_at" LIMIT $2 FOR UPDATE SKIP LOCKED`,
        [now, CLAIM_BATCH],
      );
      const firings: string[] = [];
      for (const { id } of claimed) {
        const automation = await tx.findOneBy(Automation, { id });
        if (!automation) continue;
        const triggers: Trigger[] = [];
        for (const trigger of automation.triggers) {
          if (trigger.kind !== 'schedule' || !trigger.nextAt || new Date(trigger.nextAt).getTime() > now.getTime()) {
            triggers.push(trigger);
            continue;
          }
          firings.push(...(await this.recordSlots(tx, automation, trigger, now)));
          triggers.push({ ...trigger, nextAt: nextSlot(trigger.cron, trigger.timeZone, now)?.toISOString() ?? null });
        }
        await tx.update(Automation, { id }, { triggers, nextRunAt: nextRunOf(triggers) });
      }
      return firings;
    });
  }

  /** A schedule's slots from its `nextAt` to now: the latest fires when it is recent; the others are missed. */
  private async recordSlots(tx: EntityManager, automation: Automation, trigger: ScheduleTrigger, now: Date): Promise<string[]> {
    const { latest, older } = dueSlots(trigger.cron, trigger.timeZone, new Date(trigger.nextAt!), now);
    const fire = latest && now.getTime() - latest.getTime() <= CATCH_UP_MS ? latest : null;
    const missed = fire ? older : [...(latest ? [latest] : []), ...older];
    const base = { automation, kind: 'schedule' as const, triggerId: trigger.id, receivedAt: now, cron: trigger.cron, timeZone: trigger.timeZone };
    for (const slot of missed.reverse()) await this.firing.record({ ...base, scheduledFor: slot, skipped: 'missed' }, tx);
    const id = fire ? await this.firing.record({ ...base, scheduledFor: fire }, tx) : null;
    return id ? [id] : [];
  }

  /** Closes the debounce windows that are due: each becomes one firing that lists its changes. */
  private async closeWindows(now: Date): Promise<string[]> {
    return this.dataSource.transaction(async (tx) => {
      const closed: Array<{ automation_id: string; trigger_id: string; opened_at: Date; changes: FiringChange[]; total: number }> = await tx
        .query(
          `DELETE FROM "automation_pending" WHERE "automation_id" IN (
             SELECT "automation_id" FROM "automation_pending" WHERE "fire_at" <= $1 ORDER BY "fire_at" LIMIT $2 FOR UPDATE SKIP LOCKED)
           RETURNING "automation_id", "trigger_id", "opened_at", "changes", "total"`,
          [now, CLAIM_BATCH],
        )
        .then((result: unknown[]) => (Array.isArray(result[0]) ? (result[0] as never) : (result as never)));
      const firings: string[] = [];
      for (const window of closed) {
        const rows: Array<{ id: string; workspace_id: string; name: string; team_name: string; project_path: string | null }> = await tx.query(
          `SELECT a."id", a."workspace_id", a."name", t."name" AS "team_name", p."path" AS "project_path"
           FROM "automations" a JOIN "teams" t ON t."id" = a."team_id" LEFT JOIN "project_index" p ON p."id" = a."project_id"
           WHERE a."id" = $1`,
          [window.automation_id],
        );
        const automation = rows[0];
        if (!automation) continue;
        const id = await this.firing.record(
          {
            automation: { id: automation.id, workspaceId: automation.workspace_id, name: automation.name },
            kind: 'event',
            triggerId: window.trigger_id,
            receivedAt: window.opened_at,
            changes: window.changes,
            total: window.total,
            folderPath: automation.project_path ?? `/${automation.team_name}`,
          },
          tx,
        );
        if (id) firings.push(id);
      }
      return firings;
    });
  }

  /**
   * Firings an instance left `starting` (it stopped in the middle): `started` when their run was
   * made, else `failed_to_start`.
   */
  private async staleStarting(): Promise<void> {
    const stale: Array<{ id: string; automation_id: string }> = await this.dataSource.query(
      `SELECT "id", "automation_id" FROM "automation_firings" WHERE "status" = 'starting' AND "created_at" < now() - ${STALE_STARTING} LIMIT 50`,
    );
    for (const firing of stale) {
      await this.dataSource.transaction(async (tx) => {
        await lockAutomation(tx, firing.automation_id);
        const runs: Array<{ id: string }> = await tx.query(`SELECT "id" FROM "runs" WHERE "firing_id" = $1 LIMIT 1`, [firing.id]);
        const run = runs[0];
        await tx.query(
          `UPDATE "automation_firings" SET "status" = $2, "run_id" = $3, "error" = $4 WHERE "id" = $1 AND "status" = 'starting'`,
          [firing.id, run ? 'started' : 'failed_to_start', run?.id ?? null, run ? null : 'Otterflo stopped before this firing’s run could start.'],
        );
      });
    }
  }

  /** Automations whose owner is no longer a member of the workspace: paused, for the owners and admins to take over. */
  private async ownersLeft(): Promise<void> {
    const gone: Array<{ id: string; workspace_id: string; owner_id: string; owner_name: string | null }> = await this.dataSource.query(
      `SELECT a."id", a."workspace_id", a."owner_id", COALESCE(NULLIF(u."name", ''), u."email") AS "owner_name"
       FROM "automations" a LEFT JOIN "users" u ON u."id" = a."owner_id"
       WHERE a."paused_reason" IS DISTINCT FROM 'owner_left'
         AND NOT EXISTS (SELECT 1 FROM "workspace_members" m WHERE m."workspace_id" = a."workspace_id" AND m."user_id" = a."owner_id")
       LIMIT 100`,
    );
    for (const automation of gone) {
      await this.dataSource.transaction(async (tx) => {
        await lockAutomation(tx, automation.id);
        await this.firing.pause(
          tx,
          { id: automation.id, workspaceId: automation.workspace_id, ownerId: automation.owner_id },
          'owner_left',
          `Paused: ${automation.owner_name ?? 'Its owner'} left the workspace. Take it over to keep it running, or delete it.`,
        );
      });
    }
  }
}
