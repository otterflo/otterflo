import { randomUUID } from 'node:crypto';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { RedisService } from '../../redis/services/redis.service.js';
import { GithubWatchService } from './github-watch.service.js';

/** How often an instance looks; one at a time wakes, the one that takes the lock. */
export const WATCH_SWEEP_EVERY_MS = 15_000;
const SWEEP_LOCK_KEY = 'otterflo:github:watch-sweep';
const SWEEP_LOCK_MS = 14_000;

/** Postgres's "no such column": the migration hasn't run yet. */
const missingColumn = (error: unknown) => ['42P01', '42703'].includes((error as { driverError?: { code?: string } })?.driverError?.code ?? '');

/**
 * Wakes watched pull requests' conversations whose events are due (GithubWatchService.sweep),
 * every 15 seconds, on one API instance at a time.
 */
@Injectable()
export class GithubWatchSweepService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(GithubWatchSweepService.name);
  private readonly instance = randomUUID();
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;

  constructor(
    private readonly watch: GithubWatchService,
    private readonly redis: RedisService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = this.runIfFree()
        .catch((error: unknown) => {
          if (!missingColumn(error)) this.logger.warn(`Watch sweep: ${error instanceof Error ? error.message : String(error)}`);
        })
        .finally(() => {
          this.running = null;
        });
    }, WATCH_SWEEP_EVERY_MS);
    this.timer.unref?.();
  }

  async beforeApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }

  /** Sweeps unless another instance is: null then (or while Redis is away). */
  async runIfFree(): Promise<string[] | null> {
    let taken: string | null;
    try {
      taken = await this.redis.client.set(SWEEP_LOCK_KEY, this.instance, 'PX', SWEEP_LOCK_MS, 'NX');
    } catch {
      return null;
    }
    if (taken !== 'OK') return null;
    return this.watch.sweep();
  }
}
