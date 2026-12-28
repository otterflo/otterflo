import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { BackgroundPass } from '../../common/lib/background-pass.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { SearchFilesService } from '../../search/services/search-files.service.js';
import { SkillIndexService } from '../../skills/services/skill-index.service.js';
import { isTransient } from '../../tasks/services/task-index.consumer.js';
import { type StorageChangeEvent, TaskIndexService } from '../../tasks/services/task-index.service.js';

/** The moves up to this time, by the database's clock, have had their second look. */
export const LOOKED_KEY = 'otterflo:folder-moves:looked';
/** How long after a start the look is: a server from before an update is gone by then. */
export const LOOK_AFTER_MS = 30 * 60_000;

/**
 * An update can leave the server from before it running beside this one for a while, and people may
 * go back to it and forward again. It then reads some of the changes, and it keeps what was in a
 * folder that went into someone's Private in search, among the team's tasks and among its skills.
 * So a while after each start, the folders that moved from one share root into another since the
 * last such look are applied once more. Where all is right already, that changes nothing.
 */
@Injectable()
export class SecondLookService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(SecondLookService.name);
  private running = true;
  private readonly pass = new BackgroundPass(
    () => this.look(),
    (error) => this.warn(error),
  );

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly redis: RedisService,
    private readonly search: SearchFilesService,
    private readonly tasks: TaskIndexService,
    private readonly skills: SkillIndexService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    this.pass.start(LOOK_AFTER_MS);
    // The first start looks from here on: each index cleans up once what an older version had left before.
    try {
      await this.redis.client.set(LOOKED_KEY, await this.now(), 'NX');
    } catch (error) {
      this.warn(error);
    }
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.running = false;
    await this.pass.stop();
  }

  /** Applies the moves since the last look once more. False when it was stopped before the last one. */
  async look(): Promise<boolean> {
    const [since, now] = [await this.redis.client.get(LOOKED_KEY), await this.now()];
    const moves: Array<{ event: StorageChangeEvent }> = await this.dataSource.query(
      `SELECT "event" FROM "activity" WHERE "received_at" >= COALESCE($1::timestamptz, now() - interval '1 hour')
         AND "event"->>'kind' = 'move' AND "event"->>'nodeKind' = 'folder' AND "event"->>'fromRootId' IS NOT NULL
       ORDER BY "workspace_id", "seq"`,
      [since],
    );
    for (const { event } of moves) {
      for (const index of [this.search, this.tasks, this.skills]) {
        if (!this.running) return false;
        try {
          await index.applyEvent(event);
        } catch (error) {
          // Storage or the database is away: all of it is looked at again later. Anything else is about this folder.
          if (isTransient(error)) throw error;
          this.warn(error);
        }
      }
    }
    await this.redis.client.set(LOOKED_KEY, now);
    return true;
  }

  /** A moment ago: a change that is being written down right now is for the next look too. */
  private async now(): Promise<string> {
    const [{ now }] = (await this.dataSource.query(`SELECT (now() - interval '1 minute')::text AS "now"`)) as [{ now: string }];
    return now;
  }

  private warn(error: unknown): void {
    this.logger.warn(`Second look at folders that moved: ${error instanceof Error ? error.message : String(error)}`);
  }
}
