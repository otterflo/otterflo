import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { RedisService } from '../../redis/services/redis.service.js';
import { notPickedUpMessage, offlineMessage, ONLINE_SECONDS, RUNNER_GRACE_MINUTES, SWEEP_LOCK_KEY } from '../lib/runner-types.js';
import { RunnersService } from './runners.service.js';

const SWEEP_EVERY_MS = 15_000;

/**
 * Ends remote runners' runs that would otherwise wait forever (contracts/remote-runners.md,
 * "Offline"): a queued run its runner didn't claim within 10 minutes, and a claimed run whose
 * runner has been offline for 10 minutes. One API instance at a time sweeps (a Redis lock).
 * The run-events consumer leaves runner runs' queue timeout to this.
 */
@Injectable()
export class RunnerSweepsService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(RunnerSweepsService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly redis: RedisService,
    private readonly runners: RunnersService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      void this.sweepOnce().catch((error: unknown) => this.logger.warn(`Sweeping remote runners' runs: ${String(error)}`));
    }, SWEEP_EVERY_MS);
    this.timer.unref();
  }

  beforeApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Sweeps when no other instance is: the lock lasts a little less than the period. */
  private async sweepOnce(): Promise<void> {
    const locked = await this.redis.client.set(SWEEP_LOCK_KEY, '1', 'PX', SWEEP_EVERY_MS - 1_000, 'NX');
    if (locked) await this.sweep();
  }

  /** Ends the runs that waited too long for their runner. Returns the runs it ended. */
  async sweep(): Promise<string[]> {
    const ended: string[] = [];
    const queued: Array<{ id: string; name: string; online: boolean }> = await this.dataSource.query(
      `SELECT r."id", n."name", COALESCE(n."last_seen_at" > now() - make_interval(secs => $2), false) AS "online"
       FROM "runs" r JOIN "runners" n ON n."id" = r."runner_id"
       WHERE r."runner_id" IS NOT NULL AND r."status" = 'queued' AND r."claimed_at" IS NULL AND r."finished_at" IS NULL
         AND r."created_at" < now() - make_interval(mins => $1)
       LIMIT 100`,
      [RUNNER_GRACE_MINUTES, ONLINE_SECONDS],
    );
    for (const run of queued) {
      await this.runners.failRun(run.id, run.online ? notPickedUpMessage(run.name) : offlineMessage(run.name));
      ended.push(run.id);
    }
    const stranded: Array<{ id: string; name: string }> = await this.dataSource.query(
      `SELECT r."id", n."name"
       FROM "runs" r JOIN "runners" n ON n."id" = r."runner_id"
       WHERE r."runner_id" IS NOT NULL AND r."claimed_at" IS NOT NULL AND r."finished_at" IS NULL
         AND r."status" IN ('queued', 'running', 'waiting_approval', 'stopped')
         AND COALESCE(n."last_seen_at", r."claimed_at") < now() - make_interval(secs => $2) - make_interval(mins => $1)
       LIMIT 100`,
      [RUNNER_GRACE_MINUTES, ONLINE_SECONDS],
    );
    for (const run of stranded) {
      await this.runners.failRun(run.id, offlineMessage(run.name));
      ended.push(run.id);
    }
    return ended;
  }
}
