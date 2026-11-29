import { randomUUID } from 'node:crypto';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { RedisService } from '../../redis/services/redis.service.js';
import { MachinesService } from './machines.service.js';

/** How often an instance looks; one at a time sweeps, the one that takes the lock. */
export const SWEEP_EVERY_MS = 60_000;
const SWEEP_LOCK_KEY = 'otterflo:machines:sweep';
const SWEEP_LOCK_MS = 50_000;

/** Postgres's "no such table": the migration hasn't run yet. */
const missingTable = (error: unknown) => (error as { driverError?: { code?: string }; code?: string })?.driverError?.code === '42P01';

/**
 * Forgets the machines of people who left their workspace, and turns off, back on or, after 7
 * days off, forgets those of workspaces or a server that turned them off (`MachinesService.sweep`),
 * every minute, on one API instance at a time.
 */
@Injectable()
export class MachineSweepService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(MachineSweepService.name);
  private readonly instance = randomUUID();
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;

  constructor(
    private readonly machines: MachinesService,
    private readonly redis: RedisService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = this.runIfFree()
        .catch((error: unknown) => {
          if (!missingTable(error)) this.logger.warn(`Machines sweep: ${error instanceof Error ? error.message : String(error)}`);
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
  async runIfFree(): Promise<{ accessLost: number; turnedOff: number; turnedOn: number; forgotten: number } | null> {
    let taken: string | null;
    try {
      taken = await this.redis.client.set(SWEEP_LOCK_KEY, this.instance, 'PX', SWEEP_LOCK_MS, 'NX');
    } catch {
      return null;
    }
    if (taken !== 'OK') return null;
    const forgotten = await this.machines.sweep();
    if (Object.values(forgotten).some(Boolean)) {
      this.logger.log(
        `Machines sweep: forgot ${forgotten.accessLost} whose person left the workspace and ${forgotten.forgotten} off for 7 days; turned ${forgotten.turnedOff} off and ${forgotten.turnedOn} back on.`,
      );
    }
    return forgotten;
  }
}
