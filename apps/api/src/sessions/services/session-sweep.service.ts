import { randomUUID } from 'node:crypto';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { RedisService } from '../../redis/services/redis.service.js';
import { SessionsService } from './sessions.service.js';

/** How often an instance looks; one at a time sweeps, the one that takes the lock. */
export const SWEEP_EVERY_MS = 60_000;
const SWEEP_LOCK_KEY = 'otterflo:sessions:sweep';
const SWEEP_LOCK_MS = 50_000;

/** Postgres's "no such table": the migration hasn't run yet. */
const missingTable = (error: unknown) => (error as { driverError?: { code?: string }; code?: string })?.driverError?.code === '42P01';

/**
 * Ends sessions whose chat or task was deleted, whose person lost access to it, or whose remote
 * runner was removed (`SessionsService.sweep`), every minute, on one API instance at a time.
 */
@Injectable()
export class SessionSweepService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(SessionSweepService.name);
  private readonly instance = randomUUID();
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;

  constructor(
    private readonly sessions: SessionsService,
    private readonly redis: RedisService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = this.runIfFree()
        .catch((error: unknown) => {
          if (!missingTable(error)) this.logger.warn(`Sessions sweep: ${error instanceof Error ? error.message : String(error)}`);
        })
        .finally(() => {
          this.running = null;
        });
    }, SWEEP_EVERY_MS);
    this.timer.unref?.();
  }

  async beforeApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }

  /** Sweeps unless another instance is: null then (or while Redis is away). */
  async runIfFree(): Promise<{ deleted: number; accessLost: number; runnerGone: number } | null> {
    let taken: string | null;
    try {
      taken = await this.redis.client.set(SWEEP_LOCK_KEY, this.instance, 'PX', SWEEP_LOCK_MS, 'NX');
    } catch {
      return null;
    }
    if (taken !== 'OK') return null;
    const ended = await this.sessions.sweep();
    if (ended.deleted || ended.accessLost || ended.runnerGone) {
      this.logger.log(
        `Sessions sweep: ended ${ended.deleted} whose chat or task is gone, ${ended.accessLost} whose person lost access, ${ended.runnerGone} on a runner that was removed.`,
      );
    }
    return ended;
  }
}
