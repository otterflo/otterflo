import { randomUUID } from 'node:crypto';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { RedisService } from '../../redis/services/redis.service.js';
import { ChatsService } from './chats.service.js';

/** How often an instance looks; one at a time sweeps, the one that takes the lock. */
export const CHAT_SWEEP_EVERY_MS = 60_000;
const SWEEP_LOCK_KEY = 'otterflo:chats:deleted-sweep';
const SWEEP_LOCK_MS = 50_000;

/** Postgres's "no such column" or "no such table": the migration hasn't run yet. */
const notMigrated = (error: unknown) => ['42703', '42P01'].includes((error as { driverError?: { code?: string } })?.driverError?.code ?? '');

/**
 * Finishes what a chat's deletion couldn't (contracts/product-api.md, "Pin, archive and delete"):
 * stops runs still at work in deleted chats, and archives their files roots in storage
 * (`ChatsService.sweepDeleted`), every minute, on one API instance at a time.
 */
@Injectable()
export class ChatSweepService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(ChatSweepService.name);
  private readonly instance = randomUUID();
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;

  constructor(
    private readonly chats: ChatsService,
    private readonly redis: RedisService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = this.runIfFree()
        .catch((error: unknown) => {
          if (!notMigrated(error)) this.logger.warn(`Deleted chats sweep: ${error instanceof Error ? error.message : String(error)}`);
        })
        .finally(() => {
          this.running = null;
        });
    }, CHAT_SWEEP_EVERY_MS);
    this.timer.unref?.();
  }

  async beforeApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }

  /** Sweeps unless another instance is: null then (or while Redis is away). */
  async runIfFree(): Promise<{ runs: number; roots: number } | null> {
    let taken: string | null;
    try {
      taken = await this.redis.client.set(SWEEP_LOCK_KEY, this.instance, 'PX', SWEEP_LOCK_MS, 'NX');
    } catch {
      return null;
    }
    if (taken !== 'OK') return null;
    const swept = await this.chats.sweepDeleted();
    if (swept.runs || swept.roots) {
      this.logger.log(`Deleted chats sweep: asked ${swept.runs} runs still at work to stop, tried to archive ${swept.roots} files roots.`);
    }
    return swept;
  }
}
