import { hostname } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Redis } from 'ioredis';
import type { DataSource } from 'typeorm';
import { safeJson } from '../../common/lib/safe-text.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { CHANGES_GROUP, CHANGES_STREAM, type ChangeEvent, parseChangeEntry, type StreamEntry } from '../lib/change-events.js';
import { SeatsService } from '../../seats/services/seats.service.js';

const BATCH = 100;
const BLOCK_MS = 5_000;
/** Entries another consumer read but never acknowledged for this long are taken over. */
const CLAIM_IDLE_MS = 60_000;
const CLAIM_EVERY_MS = 30_000;

/**
 * Reads the storage service's change events from the Redis Stream `otterflo:changes`
 * (consumer group `api`) into the `activity` table. Delivery is at least once; the table's
 * (workspace_id, seq) key makes a redelivered event a no-op. An entry is acknowledged only
 * after it is stored, so nothing is lost while Postgres is down.
 */
@Injectable()
export class ChangeEventsConsumer implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(ChangeEventsConsumer.name);
  private readonly consumer = `api-${hostname()}`;
  private redis: Redis | null = null;
  private running = false;
  private loop: Promise<void> | null = null;

  constructor(
    private readonly redisService: RedisService,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly seats: SeatsService,
  ) {}

  onApplicationBootstrap(): void {
    // A dedicated connection: XREADGROUP BLOCK holds it.
    this.redis = this.redisService.client.duplicate({ maxRetriesPerRequest: null });
    this.redis.on('error', () => undefined);
    this.running = true;
    this.loop = this.run();
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.running = false;
    this.redis?.disconnect();
    await this.loop;
  }

  private async run(): Promise<void> {
    let lastClaim = 0;
    let groupReady = false;
    let ownPendingDone = false;
    while (this.running) {
      try {
        if (!groupReady) groupReady = await this.ensureGroup();
        if (!ownPendingDone) {
          // After a restart, first finish what this consumer read but didn't acknowledge.
          ownPendingDone = (await this.read('0')) === 0;
          continue;
        }
        if (Date.now() - lastClaim > CLAIM_EVERY_MS) {
          lastClaim = Date.now();
          await this.claimStale();
        }
        await this.read('>');
      } catch (error) {
        if (!this.running) break;
        // The stream or the group is gone (Redis lost its data): make the group again.
        if (String(error).includes('NOGROUP')) {
          groupReady = false;
          ownPendingDone = false;
        }
        this.logger.warn(`Change events: ${error instanceof Error ? error.message : String(error)}; retrying`);
        await sleep(2_000);
      }
    }
  }

  private async ensureGroup(): Promise<boolean> {
    try {
      await this.redis!.xgroup('CREATE', CHANGES_STREAM, CHANGES_GROUP, '0', 'MKSTREAM');
    } catch (error) {
      if (!String(error).includes('BUSYGROUP')) throw error;
    }
    return true;
  }

  /** Reads and stores one batch. `0` re-reads this consumer's pending entries; `>` reads new ones. */
  private async read(from: '0' | '>'): Promise<number> {
    const redis = this.redis!;
    const reply = (
      from === '>'
        ? await redis.xreadgroup('GROUP', CHANGES_GROUP, this.consumer, 'COUNT', BATCH, 'BLOCK', BLOCK_MS, 'STREAMS', CHANGES_STREAM, from)
        : await redis.xreadgroup('GROUP', CHANGES_GROUP, this.consumer, 'COUNT', BATCH, 'STREAMS', CHANGES_STREAM, from)
    ) as Array<[string, StreamEntry[]]> | null;
    const entries = reply?.[0]?.[1] ?? [];
    await this.store(entries);
    return entries.length;
  }

  private async claimStale(): Promise<void> {
    let cursor = '0-0';
    do {
      const [next, entries] = (await this.redis!.xautoclaim(
        CHANGES_STREAM,
        CHANGES_GROUP,
        this.consumer,
        CLAIM_IDLE_MS,
        cursor,
        'COUNT',
        BATCH,
      )) as [string, StreamEntry[]];
      await this.store(entries);
      cursor = next;
    } while (cursor !== '0-0' && this.running);
  }

  private async store(entries: StreamEntry[]): Promise<void> {
    // Entries trimmed from the stream come back from XAUTOCLAIM without fields.
    const live = entries.filter((entry): entry is StreamEntry => Array.isArray(entry?.[1]));
    if (!live.length) return;
    const events: ChangeEvent[] = [];
    for (const [id, fields] of live) {
      const event = parseChangeEntry(fields);
      if (event) events.push(event);
      else this.logger.warn(`Skipping stream entry ${id}: not a change event`);
    }
    if (events.length) {
      const values = events.map((_, i) => `($${i * 3 + 1}::uuid, $${i * 3 + 2}::bigint, $${i * 3 + 3}::jsonb)`);
      await this.dataSource.query(
        `INSERT INTO activity (workspace_id, seq, event) VALUES ${values.join(', ')}
         ON CONFLICT (workspace_id, seq) DO NOTHING`,
        // jsonb refuses NUL and half an emoji: one such name would stop the log for everyone.
        events.flatMap((event) => [event.workspaceId, event.seq, JSON.stringify(safeJson(event))]),
      );
      // A file a person changed themselves makes them an editor that day (contracts/plans-and-billing.md, "Counting editors").
      await this.seats.recordChanges(events);
    }
    await this.redis!.xack(CHANGES_STREAM, CHANGES_GROUP, ...live.map(([id]) => id));
  }
}
