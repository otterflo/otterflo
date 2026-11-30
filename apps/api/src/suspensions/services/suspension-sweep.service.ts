import { randomUUID } from 'node:crypto';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { RedisService } from '../../redis/services/redis.service.js';
import { SuspensionsService } from './suspensions.service.js';

/** How often suspended workspaces are applied again. */
export const SUSPENSION_SWEEP_MS = 30_000;
const LOCK_KEY = 'otterflo:suspensions:sweep';
const LOCK_MS = 25_000;

/** Postgres's "no such table": the migration hasn't run yet. */
const missingTable = (error: unknown) => (error as { driverError?: { code?: string }; code?: string })?.driverError?.code === '42P01';

/**
 * Applies every suspension again each SUSPENSION_SWEEP_MS, on one API instance at a time: a
 * suspension the host's command made reaches the running API this way, and a run that started as a
 * suspension was made is stopped too (contracts/product-api.md, "Suspended workspaces").
 */
@Injectable()
export class SuspensionSweepService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(SuspensionSweepService.name);
  private readonly instance = randomUUID();
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;

  constructor(
    private readonly suspensions: SuspensionsService,
    private readonly redis: RedisService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = this.runIfFree()
        .catch((error: unknown) => {
          if (!missingTable(error)) this.logger.warn(`Suspensions sweep: ${error instanceof Error ? error.message : String(error)}`);
        })
        .finally(() => {
          this.running = null;
        });
    }, SUSPENSION_SWEEP_MS);
    this.timer.unref?.();
  }

  async beforeApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }

  /** Sweeps unless another instance is: null then, or while Redis is away. */
  async runIfFree(): Promise<Awaited<ReturnType<SuspensionsService['applyAll']>> | null> {
    let taken: string | null;
    try {
      taken = await this.redis.client.set(LOCK_KEY, this.instance, 'PX', LOCK_MS, 'NX');
    } catch {
      return null;
    }
    if (taken !== 'OK') return null;
    return this.suspensions.applyAll();
  }
}
