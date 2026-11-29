import { randomUUID } from 'node:crypto';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { RedisService } from '../../redis/services/redis.service.js';
import { BATCH, CHECK_EVERY_MS, changedRows, FIRST_CHECK_MS, SWEEP_LOCK_MS } from '../../retention/lib/retention.js';
import { before, OAUTH_CLEANUP_LOCK_KEY, OAUTH_CLEANUP_STEPS } from '../lib/oauth-cleanup.js';

/**
 * Once a day, what the OAuth server's tables no longer need (lib/oauth-cleanup.ts): expired and
 * revoked tokens, connections nobody allowed or nobody used for 90 days, and clients left with no
 * connection. Like the retention sweep: every instance checks each hour, the one that takes the
 * Redis lock cleans, a statement at a time in batches, and a step that fails waits for tomorrow.
 */
@Injectable()
export class OAuthCleanupService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(OAuthCleanupService.name);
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
        .catch((error: unknown) => this.logger.warn(`OAuth cleanup: ${error instanceof Error ? error.message : String(error)}`))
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

  async runIfDue(now: Date = new Date()): Promise<Record<string, number> | null> {
    const taken = await this.redis.client.set(OAUTH_CLEANUP_LOCK_KEY, this.instance, 'PX', SWEEP_LOCK_MS, 'NX');
    return taken === 'OK' ? this.clean(now) : null;
  }

  /** Every step, each on its own; how many rows each deleted. */
  async clean(now: Date = new Date()): Promise<Record<string, number>> {
    const result: Record<string, number> = {};
    for (const step of OAUTH_CLEANUP_STEPS) {
      try {
        let total = 0;
        for (;;) {
          const changed = changedRows(await this.dataSource.query(step.sql, [before(now, step.days), BATCH]));
          total += changed;
          if (changed < BATCH) break;
        }
        result[step.name] = total;
      } catch (error) {
        this.logger.warn(`OAuth cleanup, ${step.name}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const deleted = Object.entries(result).filter(([, count]) => count > 0);
    if (deleted.length) this.logger.log(`OAuth cleanup: ${deleted.map(([name, count]) => `${count} ${name}`).join(', ')} deleted.`);
    return result;
  }
}
