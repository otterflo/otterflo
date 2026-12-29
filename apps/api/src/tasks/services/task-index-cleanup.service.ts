import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { BackgroundPass } from '../../common/lib/background-pass.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { TaskIndexService } from './task-index.service.js';

/** The workspaces that are cleaned up, a set of their ids. Without it they are cleaned up once more, which is harmless. */
export const CLEANED_KEY = 'otterflo:task-index:cleaned';
/** The first pass waits this long, so the API is up before it reads anything. */
const START_DELAY_MS = 5_000;

/**
 * Until this version, the tasks and the project of a folder that went into someone's Private stayed
 * in the index, and its team went on seeing them. Each workspace from before is cleaned up once, in
 * the background after the start: what its team folders no longer hold goes. Only their lists of
 * files are read.
 */
@Injectable()
export class TaskIndexCleanupService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(TaskIndexCleanupService.name);
  private running = true;
  private readonly pass = new BackgroundPass(
    () => this.cleanUp(),
    (error) => this.logger.warn(`Task index clean-up: ${error instanceof Error ? error.message : String(error)}`),
  );

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly index: TaskIndexService,
    private readonly redis: RedisService,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.NODE_ENV === 'test' && process.env.TASKS_CLEANUP_ON_BOOT !== 'true') return;
    this.pass.start(START_DELAY_MS);
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.running = false;
    await this.pass.stop();
  }

  /** Cleans up every workspace that isn't yet, one at a time. False while some are left: a team folder couldn't be read. */
  async cleanUp(): Promise<boolean> {
    const cleaned = new Set(await this.redis.client.smembers(CLEANED_KEY));
    const workspaces: Array<{ id: string }> = await this.dataSource.query(`SELECT id FROM workspaces ORDER BY created_at`);
    let left = 0;
    for (const { id } of workspaces) {
      if (cleaned.has(id)) continue;
      if (!this.running) return false;
      if (await this.index.forgetAllLeft(id)) await this.redis.client.sadd(CLEANED_KEY, id);
      else left++;
    }
    return left === 0;
  }
}
