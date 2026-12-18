import { randomUUID } from 'node:crypto';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { RedisService } from '../../redis/services/redis.service.js';
import { GitChangesService } from './git-changes.service.js';
import { GitUndosService } from './git-undos.service.js';

/** How often an instance looks; one at a time sweeps, the one that takes the lock. */
export const CHANGES_SWEEP_EVERY_MS = 60_000;
const SWEEP_LOCK_KEY = 'otterflo:git-changes:sweep';
const SWEEP_LOCK_MS = 55_000;
/** The daily part runs once a day, whichever instance gets there first. */
const DAILY_KEY = 'otterflo:git-changes:daily';
const DAY_SECONDS = 24 * 3600;

/** Postgres's "no such table or column": the migration hasn't run yet. */
const missingTable = (error: unknown) => ['42P01', '42703'].includes((error as { driverError?: { code?: string } })?.driverError?.code ?? '');

/**
 * Keeps what git-changes stores tidy (contracts/git-changes.md, "Drop", "Retention"): every
 * minute, pending drops whose session ended first become moot; once a day, patches of branches
 * whose pull request closed over 30 days ago are dropped (their counts stay), and deleted chats'
 * turns go.
 */
@Injectable()
export class GitChangesSweepService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(GitChangesSweepService.name);
  private readonly instance = randomUUID();
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;

  constructor(
    private readonly changes: GitChangesService,
    private readonly undos: GitUndosService,
    private readonly redis: RedisService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = this.runIfFree()
        .catch((error: unknown) => {
          if (!missingTable(error)) this.logger.warn(`Changes sweep: ${error instanceof Error ? error.message : String(error)}`);
        })
        .finally(() => {
          this.running = null;
        });
    }, CHANGES_SWEEP_EVERY_MS);
    this.timer.unref?.();
  }

  async beforeApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }

  /** Sweeps unless another instance is: false then (or while Redis is away). */
  async runIfFree(): Promise<boolean> {
    let taken: string | null;
    try {
      taken = await this.redis.client.set(SWEEP_LOCK_KEY, this.instance, 'PX', SWEEP_LOCK_MS, 'NX');
    } catch {
      return false;
    }
    if (taken !== 'OK') return false;
    await this.sweep();
    return true;
  }

  async sweep(): Promise<void> {
    await this.undos.mootGoneDrops();
    const daily = await this.redis.client.set(DAILY_KEY, this.instance, 'EX', DAY_SECONDS, 'NX').catch(() => null);
    if (daily !== 'OK') return;
    const dropped = await this.changes.dropOldPatches();
    const chats = await this.changes.forgetDeletedChats();
    if (dropped || chats) this.logger.log(`Changes sweep: dropped ${dropped} old turns' patches, and the turns of ${chats} deleted chats' branches.`);
  }
}
