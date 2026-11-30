import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { RedisService } from '../../redis/services/redis.service.js';
import type { Run } from '../entities/run.entity.js';
import { HELD_WORKSPACES_KEY, heldKey, holdsSandbox, sandboxLimitOf } from '../lib/run-holds.js';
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
 * Every decision for a workspace takes a Postgres advisory lock on it, so two instances never count
 * the same free place twice.
 */
@Injectable()
export class RunHoldsService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(RunHoldsService.name);
  readonly limit: number | null;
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
    // A run that ended frees its place: the next held run of its workspace goes on the queue.
    if (this.limit !== null) {
      hooks.add((event) =>
        this.release(event.workspaceId)
          .then(() => undefined)
          .catch((error: unknown) => this.logger.warn(`Held runs of ${event.workspaceId} wait for the next sweep: ${String(error)}`)),
      );
    }
  }

  onApplicationBootstrap(): void {
    if (this.limit === null) return;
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
   * held runs (first come, first served), until a place frees up. Runs on remote runners and cloud
   * machines are never held: they take no sandbox of this server's own provider, or one the person has.
   */
  async admit(run: Pick<Run, 'id' | 'workspaceId' | 'runnerId' | 'sandbox' | 'createdAt'>): Promise<boolean> {
    if (this.limit === null || !holdsSandbox(run)) return true;
    const limit = this.limit;
    return this.locked(run.workspaceId, async (tx) => {
      const held = await this.redis.client.zrange(heldKey(run.workspaceId), '0', '-1');
      if (!held.length && (await this.running(tx, run.workspaceId, [run.id])) < limit) return true;
      await this.redis.client
        .multi()
        .zadd(heldKey(run.workspaceId), new Date(run.createdAt ?? Date.now()).getTime(), run.id)
        .sadd(HELD_WORKSPACES_KEY, run.workspaceId)
        .exec();
      return false;
    });
  }

  /** Puts a workspace's oldest held runs on the queue, as many as it has free places. Returns their ids. */
  async release(workspaceId: string): Promise<string[]> {
    if (this.limit === null) return [];
    const limit = this.limit;
    return this.locked(workspaceId, async (tx) => {
      const key = heldKey(workspaceId);
      const held = await this.redis.client.zrange(key, '0', '-1');
      if (!held.length) {
        await this.redis.client.srem(HELD_WORKSPACES_KEY, workspaceId);
        return [];
      }
      // Runs stopped, or gone, while held leave the line.
      const waiting: Array<{ id: string }> = await tx.query(
        `SELECT "id" FROM "runs" WHERE "id" = ANY($1::uuid[]) AND "status" = 'queued' AND "claimed_at" IS NULL AND "finished_at" IS NULL`,
        [held],
      );
      const still = new Set(waiting.map((row) => row.id));
      const gone = held.filter((id) => !still.has(id));
      if (gone.length) await this.redis.client.zrem(key, ...gone);
      const line = held.filter((id) => still.has(id));
      const free = limit - (await this.running(tx, workspaceId, line));
      const released: string[] = [];
      for (const id of line.slice(0, Math.max(0, free))) {
        await this.streams.enqueue(id);
        await this.redis.client.zrem(key, id);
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

  /** The workspace's runs on this server's own runners that take a sandbox now or soon: queued on the queue, working, waiting for a person. */
  private async running(tx: EntityManager, workspaceId: string, besides: string[]): Promise<number> {
    const rows: Array<{ count: number }> = await tx.query(
      `SELECT count(*)::int AS "count" FROM "runs"
       WHERE "workspace_id" = $1 AND "runner_id" IS NULL AND "finished_at" IS NULL
         AND "status" IN ('queued', 'running', 'waiting_approval')
         AND COALESCE("sandbox"->>'kind', '') <> 'machine'
         AND NOT ("id" = ANY($2::uuid[]))`,
      [workspaceId, besides],
    );
    return rows[0]?.count ?? 0;
  }

  private locked<T>(workspaceId: string, work: (tx: EntityManager) => Promise<T>): Promise<T> {
    return this.dataSource.transaction(async (tx) => {
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`otterflo:sandbox-limit:${workspaceId}`]);
      return work(tx);
    });
  }
}
