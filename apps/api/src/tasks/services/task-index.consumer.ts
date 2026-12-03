import { hostname } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { CHANGES_STREAM, parseChangeEntry, type StreamEntry } from '../../activity/lib/change-events.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import { type StorageChangeEvent, TaskIndexService } from './task-index.service.js';

/** The index's own consumer group on `otterflo:changes`, separate from the activity log's `api`. */
export const TASKS_GROUP = 'api-tasks';

const BATCH = 100;
const BLOCK_MS = 5_000;
/** An event that failed (say, while the storage service restarts) is retried after this long. */
const RETRY_IDLE_MS = 15_000;
const CLAIM_EVERY_MS = 10_000;
/**
 * After this many failures that say something about the event (not storage or Postgres being
 * down), it is skipped, so one bad event can't hold the index back. The count is kept in Redis,
 * so it survives restarts and is shared by every API instance.
 */
export const MAX_FAILURES = 8;
/** How long a count of failures is kept when nothing acknowledges its event: well past its retries. */
const FAILURES_TTL_SECONDS = 24 * 60 * 60;
/** An event's failures so far: `otterflo:tasks-index:failures:<entry id>`. */
export const failuresKey = (entryId: string) => `otterflo:tasks-index:failures:${entryId}`;

/** Postgres and network errors that pass when the service comes back. */
const TRANSIENT_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', '57P01', '57P03', '08001', '08006']);

/** Failures that say nothing about the event itself (storage or Postgres being down): the event is retried until they pass. */
export function isTransient(error: unknown): boolean {
  if (error instanceof StorageError) return error.unavailable || error.status === 401;
  const code = (error as { code?: unknown; driverError?: { code?: unknown } } | null)?.driverError?.code ?? (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && TRANSIENT_CODES.has(code);
}

/**
 * Keeps the task index in step with the files: reads storage change events from the Redis
 * Stream `otterflo:changes` with the consumer group `api-tasks`, and applies the ones for task
 * files, project.md files and their folders. An event is acknowledged once it is applied; a
 * failed one is retried later without holding up newer events. While the storage service or
 * Postgres is down, events wait for it, however often they are delivered meanwhile; any other
 * failure counts, and the event is skipped after MAX_FAILURES of them. A reindex repairs anything
 * missed. When the stream or the group disappears (Redis lost its data), the group is made again.
 */
@Injectable()
export class TaskIndexConsumer implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(TaskIndexConsumer.name);
  private readonly consumer = `${TASKS_GROUP}-${hostname()}`;
  private redis: Redis | null = null;
  private running = false;
  private loop: Promise<void> | null = null;

  constructor(
    private readonly redisService: RedisService,
    private readonly index: TaskIndexService,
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
          // Entries that still fail are left for the retry pass.
          const { read, acked } = await this.read('0');
          ownPendingDone = read === 0 || acked === 0;
          continue;
        }
        if (Date.now() - lastClaim > CLAIM_EVERY_MS) {
          lastClaim = Date.now();
          await this.retryIdle();
        }
        await this.read('>');
      } catch (error) {
        if (!this.running) break;
        // The stream or the group is gone (Redis lost its data): make the group again.
        if (String(error).includes('NOGROUP')) {
          groupReady = false;
          ownPendingDone = false;
        }
        this.logger.warn(`Task index: ${error instanceof Error ? error.message : String(error)}; retrying`);
        await sleep(2_000);
      }
    }
  }

  private async ensureGroup(): Promise<boolean> {
    try {
      // From the start of the stream, so files changed before the group existed are indexed too.
      await this.redis!.xgroup('CREATE', CHANGES_STREAM, TASKS_GROUP, '0', 'MKSTREAM');
    } catch (error) {
      if (!String(error).includes('BUSYGROUP')) throw error;
    }
    return true;
  }

  private async read(from: '0' | '>'): Promise<{ read: number; acked: number }> {
    const redis = this.redis!;
    const reply = (
      from === '>'
        ? await redis.xreadgroup('GROUP', TASKS_GROUP, this.consumer, 'COUNT', BATCH, 'BLOCK', BLOCK_MS, 'STREAMS', CHANGES_STREAM, from)
        : await redis.xreadgroup('GROUP', TASKS_GROUP, this.consumer, 'COUNT', BATCH, 'STREAMS', CHANGES_STREAM, from)
    ) as Array<[string, StreamEntry[]]> | null;
    return this.apply(reply?.[0]?.[1] ?? []);
  }

  /** Takes over entries that failed, or that a stopped consumer never acknowledged. */
  private async retryIdle(): Promise<void> {
    let cursor = '0-0';
    do {
      const [next, entries] = (await this.redis!.xautoclaim(
        CHANGES_STREAM,
        TASKS_GROUP,
        this.consumer,
        RETRY_IDLE_MS,
        cursor,
        'COUNT',
        BATCH,
      )) as [string, StreamEntry[]];
      await this.apply(entries);
      cursor = next;
    } while (cursor !== '0-0' && this.running);
  }

  /** Applies a batch in order and acknowledges what is done. */
  private async apply(entries: StreamEntry[]): Promise<{ read: number; acked: number }> {
    // Entries trimmed from the stream come back from XAUTOCLAIM without fields.
    const live = entries.filter((entry): entry is StreamEntry => Array.isArray(entry?.[1]));
    const events = live.map(([, fields]) => parseChangeEntry(fields) as StorageChangeEvent | null);
    // A file's content is read when its event is applied, so only its last event in a batch matters.
    const lastForFile = new Map<string, number>();
    events.forEach((event, i) => {
      if (event?.nodeKind === 'file' && typeof event.nodeId === 'string') lastForFile.set(event.nodeId, i);
    });

    const done: string[] = [];
    for (const [i, [id]] of live.entries()) {
      const event = events[i];
      if (!event || (event.nodeKind === 'file' && lastForFile.get(event.nodeId) !== i)) {
        done.push(id);
        continue;
      }
      try {
        await this.index.applyEvent(event);
        done.push(id);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        // Storage or Postgres being down says nothing about the event: it waits, however long,
        // and the re-deliveries meanwhile don't count against it.
        const failures = isTransient(error) ? 0 : await this.countFailure(id);
        if (failures >= MAX_FAILURES) {
          this.logger.error(`Skipping change event ${id} (${event.path}) after ${failures} failures: ${reason}`);
          done.push(id);
        } else {
          this.logger.warn(`Change event ${id} (${event.path}) not indexed yet: ${reason}`);
        }
      }
    }
    if (done.length) {
      await this.redis!.xack(CHANGES_STREAM, TASKS_GROUP, ...done);
      // Applied or skipped: their counts of failures are done with.
      await this.redis!.del(...done.map(failuresKey));
    }
    return { read: live.length, acked: done.length };
  }

  /** Counts a failure of an entry that wasn't transient; returns its failures so far. */
  private async countFailure(id: string): Promise<number> {
    const key = failuresKey(id);
    const failures = await this.redis!.incr(key);
    await this.redis!.expire(key, FAILURES_TTL_SECONDS);
    return failures;
  }
}
