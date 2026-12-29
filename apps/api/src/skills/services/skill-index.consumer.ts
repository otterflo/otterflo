import { hostname } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { CHANGES_STREAM, parseChangeEntry, type StreamEntry } from '../../activity/lib/change-events.js';
import { BackgroundPass } from '../../common/lib/background-pass.js';
import { RedisService } from '../../redis/services/redis.service.js';
import type { StorageChangeEvent } from '../../tasks/services/task-index.service.js';
import { isTransient, MAX_FAILURES } from '../../tasks/services/task-index.consumer.js';
import { SkillIndexService } from './skill-index.service.js';

/** The skills index's own consumer group on `otterflo:changes` (contracts/skills.md, "Kept current"). */
export const SKILLS_GROUP = 'api-skills';

const BATCH = 100;
const BLOCK_MS = 5_000;
/** An event that failed (say, while the storage service restarts) is retried after this long. */
const RETRY_IDLE_MS = 15_000;
const CLAIM_EVERY_MS = 10_000;
/** How long a count of failures is kept when nothing acknowledges its event: well past its retries. */
const FAILURES_TTL_SECONDS = 24 * 60 * 60;
/** An event's failures so far: `otterflo:skills-index:failures:<entry id>`. */
export const failuresKey = (entryId: string) => `otterflo:skills-index:failures:${entryId}`;

/**
 * Keeps the skills index in step with the files (contracts/skills.md, "Kept current"): reads
 * storage change events from `otterflo:changes` with the consumer group `api-skills`, the task
 * index's pattern (TaskIndexConsumer): an event is acknowledged once applied, a failed one is
 * retried later, waits while storage or Postgres is down, and is skipped after MAX_FAILURES other
 * failures, counted in Redis. A reindex repairs anything missed.
 */
@Injectable()
export class SkillIndexConsumer implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(SkillIndexConsumer.name);
  private readonly consumer = `${SKILLS_GROUP}-${hostname()}`;
  private redis: Redis | null = null;
  private running = false;
  private loop: Promise<void> | null = null;
  private readonly pass = new BackgroundPass(
    () => this.backfill(),
    (error) => this.logger.warn(`Skills backfill: ${error instanceof Error ? error.message : String(error)}`),
  );

  constructor(
    private readonly redisService: RedisService,
    private readonly index: SkillIndexService,
  ) {}

  onApplicationBootstrap(): void {
    // A dedicated connection: XREADGROUP BLOCK holds it.
    this.redis = this.redisService.client.duplicate({ maxRetriesPerRequest: null });
    this.redis.on('error', () => undefined);
    this.running = true;
    this.loop = this.run();
    // Each workspace not yet read whole with SKILLS_INDEX_VERSION is, once, in the background.
    if (process.env.NODE_ENV !== 'test' || process.env.SKILLS_BACKFILL_ON_BOOT === 'true') this.pass.start(3_000);
  }

  /**
   * Reads every workspace the index hasn't, one at a time, each under a lease so instances never both do.
   * False while there are some left: reading one failed, or another instance is at it.
   */
  private async backfill(): Promise<boolean> {
    for (const workspaceId of await this.index.pendingWorkspaces()) {
      if (!this.running) return false;
      const lease = `otterflo:skills-index:backfill:${workspaceId}`;
      const taken = await this.redisService.client.set(lease, this.consumer, 'EX', 600, 'NX');
      if (!taken) continue;
      try {
        await this.index.reindex(workspaceId);
      } catch (error) {
        this.logger.warn(`Skills backfill of ${workspaceId}: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        await this.redisService.client.del(lease).catch(() => undefined);
      }
    }
    return !(await this.index.pendingWorkspaces()).length;
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.running = false;
    void this.pass.stop();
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
        this.logger.warn(`Skills index: ${error instanceof Error ? error.message : String(error)}; retrying`);
        await sleep(2_000);
      }
    }
  }

  private async ensureGroup(): Promise<boolean> {
    try {
      // From the start of the stream, so files changed before the group existed are indexed too.
      await this.redis!.xgroup('CREATE', CHANGES_STREAM, SKILLS_GROUP, '0', 'MKSTREAM');
    } catch (error) {
      if (!String(error).includes('BUSYGROUP')) throw error;
    }
    return true;
  }

  private async read(from: '0' | '>'): Promise<{ read: number; acked: number }> {
    const redis = this.redis!;
    const reply = (
      from === '>'
        ? await redis.xreadgroup('GROUP', SKILLS_GROUP, this.consumer, 'COUNT', BATCH, 'BLOCK', BLOCK_MS, 'STREAMS', CHANGES_STREAM, from)
        : await redis.xreadgroup('GROUP', SKILLS_GROUP, this.consumer, 'COUNT', BATCH, 'STREAMS', CHANGES_STREAM, from)
    ) as Array<[string, StreamEntry[]]> | null;
    return this.apply(reply?.[0]?.[1] ?? []);
  }

  /** Takes over entries that failed, or that a stopped consumer never acknowledged. */
  private async retryIdle(): Promise<void> {
    let cursor = '0-0';
    do {
      const [next, entries] = (await this.redis!.xautoclaim(
        CHANGES_STREAM,
        SKILLS_GROUP,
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
      await this.redis!.xack(CHANGES_STREAM, SKILLS_GROUP, ...done);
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
