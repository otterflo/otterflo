import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { RedisService } from '../../redis/services/redis.service.js';
import type { Run } from '../entities/run.entity.js';
import { HELD_WORKSPACES_KEY, heldKey, holdsSandbox, personSandboxLimitOf, sandboxLimitOf } from '../lib/run-holds.js';
import { RunHooks } from './run-hooks.js';
import { RunStreamsService } from './run-streams.service.js';

/** How often held runs are looked at, besides each run's end. */
export const RELEASE_EVERY_MS = 10_000;

/**
 * The per-workspace sandbox limit (WORKSPACE_SANDBOX_LIMIT; contracts/agent-runs.md, "Sandboxes per
 * workspace"): a workspace's runs on this server's own runners take at most that many sandboxes at
 * once, so one busy workspace can't hold every place the sandbox provider gives. A run past it is
 * held: `queued`, but not on `otterflo:runs` yet. When one of the workspace's runs ends (and every
 * RELEASE_EVERY_MS), the oldest held runs go on the queue as places free up. A held run kept in
 * Redis is lost with Redis, as the queue itself is.
 *
 * PERSON_SANDBOX_LIMIT counts one person's runs across their workspaces the same way, so making
 * more workspaces gives no more places. Every decision takes one Postgres advisory lock, so two
 * instances never count the same free place twice.
 */
@Injectable()
export class RunHoldsService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(RunHoldsService.name);
  readonly limit: number | null;
  readonly personLimit: number | null;
  private timer: NodeJS.Timeout | null = null;
  private releasing: Promise<unknown> | null = null;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly redis: RedisService,
    private readonly streams: RunStreamsService,
    hooks: RunHooks,
    @InjectEnv() env: Env,
  ) {
    this.limit = sandboxLimitOf(env);
    this.personLimit = personSandboxLimitOf(env);
    // A run that ended frees its places: the next held run of its workspace goes on the queue, and
    // with a limit per person, a held run of that person's in another workspace.
    if (this.on) {
      hooks.add((event) =>
        (this.personLimit !== null ? this.releaseAll() : this.release(event.workspaceId))
          .then(() => undefined)
          .catch((error: unknown) => this.logger.warn(`Held runs of ${event.workspaceId} wait for the next sweep: ${String(error)}`)),
      );
    }
  }

  /** Whether either limit is set. */
  get on(): boolean {
    return this.limit !== null || this.personLimit !== null;
  }

  onApplicationBootstrap(): void {
    if (!this.on) return;
    this.timer = setInterval(() => {
      if (this.releasing) return;
      this.releasing = this.releaseAll()
        .catch((error: unknown) => this.logger.warn(`Held runs: ${error instanceof Error ? error.message : String(error)}`))
        .finally(() => {
          this.releasing = null;
        });
    }, RELEASE_EVERY_MS);
    this.timer.unref?.();
  }

  async beforeApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.releasing;
  }

  /**
   * Whether a run just made goes on the queue now. False: it is held, behind the workspace's other
   * held runs (first come, first served), until a place frees up: one of its workspace's (under
   * WORKSPACE_SANDBOX_LIMIT) and one of its person's, across their workspaces (under
   * PERSON_SANDBOX_LIMIT). Runs on remote runners and cloud machines are never held: they take no
   * sandbox of this server's own provider, or one the person has.
   */
  async admit(run: Pick<Run, 'id' | 'workspaceId' | 'runnerId' | 'sandbox' | 'createdAt' | 'startedBy'>): Promise<boolean> {
    if (!this.on || !holdsSandbox(run)) return true;
    return this.locked(async (tx) => {
      const line = await this.redis.client.zrange(heldKey(run.workspaceId), '0', '-1');
      const besides = [...(await this.allHeld()), run.id];
      const fits =
        !line.length &&
        (this.limit === null || (await this.running(tx, { workspaceId: run.workspaceId }, besides)) < this.limit) &&
        (this.personLimit === null || (await this.running(tx, { startedBy: run.startedBy }, besides)) < this.personLimit);
      if (fits) return true;
      await this.redis.client
        .multi()
        .zadd(heldKey(run.workspaceId), new Date(run.createdAt ?? Date.now()).getTime(), run.id)
        .sadd(HELD_WORKSPACES_KEY, run.workspaceId)
        .exec();
      return false;
    });
  }

  /**
   * Puts a workspace's oldest held runs on the queue while places are free: its own, and each
   * run's person's. A run whose person has no place now waits on, and the next one goes. Returns
   * the ids it queued.
   */
  async release(workspaceId: string): Promise<string[]> {
    if (!this.on) return [];
    return this.locked(async (tx) => {
      const key = heldKey(workspaceId);
      const held = await this.redis.client.zrange(key, '0', '-1');
      if (!held.length) {
        await this.redis.client.srem(HELD_WORKSPACES_KEY, workspaceId);
        return [];
      }
      // Runs stopped, or gone, while held leave the line.
      const waiting: Array<{ id: string; started_by: string }> = await tx.query(
        `SELECT "id", "started_by" FROM "runs" WHERE "id" = ANY($1::uuid[]) AND "status" = 'queued' AND "claimed_at" IS NULL AND "finished_at" IS NULL`,
        [held],
      );
      const personOf = new Map(waiting.map((row) => [row.id, row.started_by]));
      const gone = held.filter((id) => !personOf.has(id));
      if (gone.length) await this.redis.client.zrem(key, ...gone);
      const line = held.filter((id) => personOf.has(id));
      const allHeld = await this.allHeld();
      let workspaceRunning = this.limit === null ? 0 : await this.running(tx, { workspaceId }, allHeld);
      const personRunning = new Map<string, number>();
      const released: string[] = [];
      for (const id of line) {
        if (this.limit !== null && workspaceRunning >= this.limit) break;
        const person = personOf.get(id)!;
        if (this.personLimit !== null) {
          if (!personRunning.has(person)) personRunning.set(person, await this.running(tx, { startedBy: person }, allHeld));
          if (personRunning.get(person)! >= this.personLimit) continue;
          personRunning.set(person, personRunning.get(person)! + 1);
        }
        await this.streams.enqueue(id);
        await this.redis.client.zrem(key, id);
        workspaceRunning += 1;
        released.push(id);
      }
      if (line.length === released.length) await this.redis.client.srem(HELD_WORKSPACES_KEY, workspaceId);
      return released;
    });
  }

  /** Every workspace with held runs, once. */
  async releaseAll(): Promise<number> {
    let released = 0;
    for (const workspaceId of await this.redis.client.smembers(HELD_WORKSPACES_KEY)) released += (await this.release(workspaceId)).length;
    return released;
  }

  /** Every held run, in every workspace: queued, but taking no place yet. */
  private async allHeld(): Promise<string[]> {
    const ids: string[] = [];
    for (const workspaceId of await this.redis.client.smembers(HELD_WORKSPACES_KEY)) ids.push(...(await this.redis.client.zrange(heldKey(workspaceId), '0', '-1')));
    return ids;
  }

  /**
   * Runs on this server's own runners that take a sandbox now or soon (queued on the queue,
   * working, waiting for a person), of one workspace or of one person in every workspace.
   */
  private async running(tx: EntityManager, of: { workspaceId: string } | { startedBy: string }, besides: string[]): Promise<number> {
    const [column, value] = 'workspaceId' in of ? ['workspace_id', of.workspaceId] : ['started_by', of.startedBy];
    const rows: Array<{ count: number }> = await tx.query(
      `SELECT count(*)::int AS "count" FROM "runs"
       WHERE "${column}" = $1 AND "runner_id" IS NULL AND "finished_at" IS NULL
         AND "status" IN ('queued', 'running', 'waiting_approval')
         AND COALESCE("sandbox"->>'kind', '') <> 'machine'
         AND NOT ("id" = ANY($2::uuid[]))`,
      [value, besides],
    );
    return rows[0]?.count ?? 0;
  }

  /** One lock for every decision: a person's places span their workspaces. */
  private locked<T>(work: (tx: EntityManager) => Promise<T>): Promise<T> {
    return this.dataSource.transaction(async (tx) => {
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, ['otterflo:sandbox-limits']);
      return work(tx);
    });
  }
}
