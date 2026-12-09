import { randomUUID } from 'node:crypto';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { RedisService } from '../../redis/services/redis.service.js';
import {
  BATCH,
  CHECK_EVERY_MS,
  changedRows,
  cutoff,
  FIRST_CHECK_MS,
  RETENTION,
  SWEEP_LOCK_KEY,
  SWEEP_LOCK_MS,
  SWEEP_MARGIN_DAYS,
  type SweepResult,
} from '../lib/retention.js';

/**
 * The daily retention sweep (contracts/product-api.md, "Data retention"), so Otterflo keeps what
 * its Privacy Policy says and no longer:
 * - sign-in session records are deleted within 90 days after they end (Better Auth deletes one at
 *   sign-out; an expired one stays until this);
 * - company lookups keep their email address and client address up to 30 days: then a lookup a
 *   workspace was made from keeps its row, without them, and any other is deleted;
 * - plugin actions (contracts/plugins.md, "Actions") are deleted 90 days after their call.
 * Each step takes what is a day short of its limit (SWEEP_MARGIN_DAYS), so a sweep a day keeps it.
 *
 * Every API instance checks each hour; one a day sweeps, the one that takes the Redis lock. Each
 * statement changes at most BATCH rows, chosen `FOR UPDATE SKIP LOCKED`, so a sweep never waits on
 * another's rows. A step that fails is tried again the next day; the other still runs.
 */
@Injectable()
export class RetentionService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(RetentionService.name);
  private readonly instance = randomUUID();
  private first: NodeJS.Timeout | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly redis: RedisService,
  ) {}

  onApplicationBootstrap(): void {
    const check = () => {
      if (this.running) return;
      this.running = this.runIfDue()
        .catch((error: unknown) => this.logger.warn(`Retention sweep: ${error instanceof Error ? error.message : String(error)}`))
        .finally(() => {
          this.running = null;
        });
    };
    this.first = setTimeout(check, FIRST_CHECK_MS);
    this.first.unref?.();
    this.timer = setInterval(check, CHECK_EVERY_MS);
    this.timer.unref?.();
  }

  async beforeApplicationShutdown(): Promise<void> {
    if (this.first) clearTimeout(this.first);
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }

  /** Sweeps when no instance has today: null when another has (or Redis is away: tried again in an hour). */
  async runIfDue(now: Date = new Date()): Promise<SweepResult | null> {
    let taken: string | null;
    try {
      taken = await this.redis.client.set(SWEEP_LOCK_KEY, this.instance, 'PX', SWEEP_LOCK_MS, 'NX');
    } catch (error) {
      this.logger.warn(`Retention sweep: Redis is unavailable, so it waits (${error instanceof Error ? error.message : String(error)}).`);
      return null;
    }
    return taken === 'OK' ? this.sweep(now) : null;
  }

  /** Every step, each on its own: one that fails leaves the others to run. */
  async sweep(now: Date = new Date()): Promise<SweepResult> {
    const result: SweepResult = { sessions: 0, lookupsDeleted: 0, lookupsCleared: 0, pluginActions: 0, pluginAsks: 0, memory: 0, skills: 0 };
    try {
      result.sessions = await this.deleteEndedSessions(now);
    } catch (error) {
      this.logger.warn(`Retention sweep, sessions: ${error instanceof Error ? error.message : String(error)}`);
    }
    try {
      Object.assign(result, await this.forgetLookups(now));
    } catch (error) {
      this.logger.warn(`Retention sweep, company lookups: ${error instanceof Error ? error.message : String(error)}`);
    }
    try {
      result.pluginActions = await this.deletePluginActions(now);
    } catch (error) {
      this.logger.warn(`Retention sweep, plugin actions: ${error instanceof Error ? error.message : String(error)}`);
    }
    try {
      result.pluginAsks = await this.deletePluginAsks(now);
    } catch (error) {
      this.logger.warn(`Retention sweep, plugin asks and requests: ${error instanceof Error ? error.message : String(error)}`);
    }
    try {
      result.memory = await this.deleteMemoryRecords(now);
    } catch (error) {
      this.logger.warn(`Retention sweep, memory: ${error instanceof Error ? error.message : String(error)}`);
    }
    try {
      result.skills = await this.deleteSkillRecords(now);
    } catch (error) {
      this.logger.warn(`Retention sweep, skills: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (result.sessions || result.lookupsDeleted || result.lookupsCleared || result.pluginActions || result.pluginAsks || result.memory || result.skills) {
      this.logger.log(
        `Retention sweep: ${result.sessions} sessions deleted, ${result.lookupsDeleted} lookups deleted, ${result.lookupsCleared} lookups cleared, ${result.pluginActions} plugin actions deleted, ${result.pluginAsks} plugin asks and requests deleted, ${result.memory} memory records deleted, ${result.skills} skill records deleted.`,
      );
    }
    return result;
  }

  /** Deletes the session records that ended (expired) 89 days or more before `now`. */
  async deleteEndedSessions(now: Date): Promise<number> {
    const before = cutoff(now, RETENTION.sessionDays - SWEEP_MARGIN_DAYS);
    return this.inBatches(() =>
      this.dataSource.query(
        `DELETE FROM "sessions" WHERE "id" IN (
           SELECT "id" FROM "sessions" WHERE "expires_at" < $1 LIMIT $2 FOR UPDATE SKIP LOCKED)
         RETURNING 1`,
        [before, BATCH],
      ),
    );
  }

  /**
   * Lookups made 29 days or more before `now`: those no workspace was made from are deleted
   * (nothing needs them); the others keep their row, for where the workspace's company came from,
   * with their email address and client address cleared.
   */
  async forgetLookups(now: Date): Promise<{ lookupsDeleted: number; lookupsCleared: number }> {
    const before = cutoff(now, RETENTION.lookupDays - SWEEP_MARGIN_DAYS);
    const lookupsDeleted = await this.inBatches(() =>
      this.dataSource.query(
        `DELETE FROM "onboarding_lookups" WHERE "id" IN (
           SELECT l."id" FROM "onboarding_lookups" l
           WHERE l."created_at" < $1 AND l."workspace_id" IS NULL
             AND NOT EXISTS (SELECT 1 FROM "workspace_onboarding" o WHERE o."lookup_id" = l."id")
           LIMIT $2 FOR UPDATE SKIP LOCKED)
         RETURNING 1`,
        [before, BATCH],
      ),
    );
    const lookupsCleared = await this.inBatches(() =>
      this.dataSource.query(
        `UPDATE "onboarding_lookups" SET "email" = NULL, "client_ip" = NULL WHERE "id" IN (
           SELECT "id" FROM "onboarding_lookups"
           WHERE "created_at" < $1 AND ("email" IS NOT NULL OR "client_ip" IS NOT NULL)
           LIMIT $2 FOR UPDATE SKIP LOCKED)
         RETURNING 1`,
        [before, BATCH],
      ),
    );
    return { lookupsDeleted, lookupsCleared };
  }

  /** Deletes the plugin actions whose call was made 89 days or more before `now` (contracts/plugins.md, "Actions"). */
  async deletePluginActions(now: Date): Promise<number> {
    const before = cutoff(now, RETENTION.pluginActionDays - SWEEP_MARGIN_DAYS);
    return this.inBatches(() =>
      this.dataSource.query(
        `DELETE FROM "plugin_calls" WHERE "id" IN (
           SELECT "id" FROM "plugin_calls" WHERE "created_at" < $1 LIMIT $2 FOR UPDATE SKIP LOCKED)
         RETURNING 1`,
        [before, BATCH],
      ),
    );
  }

  /**
   * Deletes agents' asks for plugins last made, and members' requests to an admin made, 89 days or
   * more before `now` (contracts/plugins.md, "Agents asked for", "Asking an admin").
   */
  async deletePluginAsks(now: Date): Promise<number> {
    const before = cutoff(now, RETENTION.pluginAskDays - SWEEP_MARGIN_DAYS);
    const asks = await this.inBatches(() =>
      this.dataSource.query(
        `DELETE FROM "plugin_asks" WHERE ("run_id", "provider") IN (
           SELECT "run_id", "provider" FROM "plugin_asks" WHERE "last_at" < $1 LIMIT $2 FOR UPDATE SKIP LOCKED)
         RETURNING 1`,
        [before, BATCH],
      ),
    );
    const requests = await this.inBatches(() =>
      this.dataSource.query(
        `DELETE FROM "plugin_requests" WHERE "id" IN (
           SELECT "id" FROM "plugin_requests" WHERE "created_at" < $1 LIMIT $2 FOR UPDATE SKIP LOCKED)
         RETURNING 1`,
        [before, BATCH],
      ),
    );
    return asks + requests;
  }

  /**
   * Memory's records past their time (contracts/memory.md, "What is stored"): notes 90 days, Not
   * nows 90, tombstones 180 (their fingerprints; Restore needs only 30), answered and expired
   * suggestions 90. Extraction calls are kept as search answers are.
   */
  async deleteMemoryRecords(now: Date): Promise<number> {
    const older = (days: number) => cutoff(now, days - SWEEP_MARGIN_DAYS);
    const steps: Array<[string, string, number]> = [
      ['memory_notes', `"created_at" < $1`, RETENTION.memoryNoteDays],
      ['memory_declined', `"declined_at" < $1`, RETENTION.memoryDeclinedDays],
      ['memory_forgotten', `"forgotten_at" < $1`, RETENTION.memoryForgottenDays],
      ['memory_suggestions', `"status" IN ('added', 'dismissed', 'expired') AND COALESCE("handled_at", "created_at") < $1`, RETENTION.memorySuggestionDays],
    ];
    let total = 0;
    for (const [table, where, days] of steps) {
      total += await this.inBatches(() =>
        this.dataSource.query(`DELETE FROM "${table}" WHERE "id" IN (SELECT "id" FROM "${table}" WHERE ${where} LIMIT $2 FOR UPDATE SKIP LOCKED) RETURNING 1`, [older(days), BATCH]),
      );
    }
    return total;
  }

  /**
   * Skills' records past their time (contracts/skills.md, "What is stored"): uses 13 months,
   * changes and imports 90 days, and the state and source of a skill gone for 30 days. Ask first's
   * cards past their 14 days are marked expired first.
   */
  async deleteSkillRecords(now: Date): Promise<number> {
    const older = (days: number) => cutoff(now, days - SWEEP_MARGIN_DAYS);
    await this.dataSource.query(`UPDATE "skill_changes" SET "status" = 'expired' WHERE "status" = 'pending' AND "expires_at" < $1`, [now]);
    const steps: Array<[string, string, string, number]> = [
      ['skill_uses', 'id', `"at" < $1`, RETENTION.skillUseDays],
      ['skill_changes', 'id', `"created_at" < $1`, RETENTION.skillChangeDays],
      ['skill_imports', 'id', `"created_at" < $1`, RETENTION.skillImportDays],
      ['skill_states', 'skill_id', `"gone_at" < $1`, RETENTION.skillGoneDays],
      ['skill_sources', 'skill_id', `"gone_at" < $1`, RETENTION.skillGoneDays],
    ];
    let total = 0;
    for (const [table, key, where, days] of steps) {
      total += await this.inBatches(() =>
        this.dataSource.query(`DELETE FROM "${table}" WHERE "${key}" IN (SELECT "${key}" FROM "${table}" WHERE ${where} LIMIT $2 FOR UPDATE SKIP LOCKED) RETURNING 1`, [older(days), BATCH]),
      );
    }
    return total;
  }

  /** Runs a statement until it changes fewer than BATCH rows; the rows it changed in all. */
  private async inBatches(statement: () => Promise<unknown>): Promise<number> {
    let total = 0;
    for (;;) {
      const changed = changedRows(await statement());
      total += changed;
      if (changed < BATCH) return total;
    }
  }
}
