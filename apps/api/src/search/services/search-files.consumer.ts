import { hostname } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { CHANGES_STREAM, parseChangeEntry, type StreamEntry } from '../../activity/lib/change-events.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { ChangeEventRef } from '../lib/files.js';
import { SearchFilesService } from './search-files.service.js';
import { SearchIndexService } from './search-index.service.js';

/** Search's own consumer group on `otterflo:changes`, beside the activity log's `api` and the task index's `api-tasks`. */
export const SEARCH_GROUP = 'api-search';

const BATCH = 100;
const BLOCK_MS = 5_000;
/** An event that failed is retried after this long. */
const RETRY_IDLE_MS = 15_000;
const CLAIM_EVERY_MS = 10_000;
/** After this many failures that say something about the event itself, it is skipped. */
export const MAX_FAILURES = 8;
const FAILURES_TTL_SECONDS = 24 * 60 * 60;
/** An event's failures so far, shared by every API instance. */
export const failuresKey = (entryId: string) => `otterflo:search-index:failures:${entryId}`;

/**
 * Postgres and network errors that pass when the service comes back, and a missing table (the
 * migration hasn't run yet): the event waits for them, however often it is delivered.
 */
const TRANSIENT_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', '57P01', '57P03', '08001', '08006', '42P01', '40P01']);

function isTransient(error: unknown): boolean {
  if (error instanceof StorageError) return error.unavailable || error.status === 401;
  const code = (error as { code?: unknown; driverError?: { code?: unknown } } | null)?.driverError?.code ?? (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && TRANSIENT_CODES.has(code);
}

/**
 * Keeps the search index's files in step with storage: reads `otterflo:changes` with the group
 * `api-search` and applies each event (SearchFilesService). An event is acknowledged once
 * applied; a failed one is retried later without holding newer ones up, and skipped after
 * MAX_FAILURES failures that aren't storage or Postgres being down. A backfill repairs anything
 * missed. When the stream or the group disappears, the group is made again. Before acknowledging,
 * it moves each workspace's grep watermark past the events it applied (contracts/search.md,
 * "grep_files and the index"); a folder's event given up on holds the watermark back.
 */
@Injectable()
export class SearchFilesConsumer implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(SearchFilesConsumer.name);
  private readonly consumer = `${SEARCH_GROUP}-${hostname()}`;
  private redis: Redis | null = null;
  private running = false;
  private loop: Promise<void> | null = null;

  constructor(
    private readonly redisService: RedisService,
    private readonly files: SearchFilesService,
    private readonly index: SearchIndexService,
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
        if (String(error).includes('NOGROUP')) {
          groupReady = false;
          ownPendingDone = false;
        }
        this.logger.warn(`Search index: ${error instanceof Error ? error.message : String(error)}; retrying`);
        await sleep(2_000);
      }
    }
  }

  private async ensureGroup(): Promise<boolean> {
    try {
      // From the start of what the stream holds; a backfill covers what was trimmed before.
      await this.redis!.xgroup('CREATE', CHANGES_STREAM, SEARCH_GROUP, '0', 'MKSTREAM');
    } catch (error) {
      if (!String(error).includes('BUSYGROUP')) throw error;
    }
    return true;
  }

  private async read(from: '0' | '>'): Promise<{ read: number; acked: number }> {
    const redis = this.redis!;
    const reply = (
      from === '>'
        ? await redis.xreadgroup('GROUP', SEARCH_GROUP, this.consumer, 'COUNT', BATCH, 'BLOCK', BLOCK_MS, 'STREAMS', CHANGES_STREAM, from)
        : await redis.xreadgroup('GROUP', SEARCH_GROUP, this.consumer, 'COUNT', BATCH, 'STREAMS', CHANGES_STREAM, from)
    ) as Array<[string, StreamEntry[]]> | null;
    return this.apply(reply?.[0]?.[1] ?? []);
  }

  /** Takes over entries that failed, or that a stopped consumer never acknowledged. */
  private async retryIdle(): Promise<void> {
    let cursor = '0-0';
    do {
      const [next, entries] = (await this.redis!.xautoclaim(
        CHANGES_STREAM,
        SEARCH_GROUP,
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
    const events = live.map(([, fields]) => parseChangeEntry(fields) as ChangeEventRef | null);
    // A file is indexed as storage has it now, so only its last event in a batch matters.
    const lastForFile = new Map<string, number>();
    events.forEach((event, i) => {
      if (event?.nodeKind === 'file' && typeof event.nodeId === 'string') lastForFile.set(event.nodeId, i);
    });

    const done: string[] = [];
    // Each workspace's events applied in this batch (or covered by a later one for the same file).
    const applied = new Map<string, number[]>();
    const record = (event: ChangeEventRef) => {
      if (typeof event.workspaceId !== 'string' || !Number.isSafeInteger(event.seq)) return;
      applied.set(event.workspaceId, [...(applied.get(event.workspaceId) ?? []), event.seq]);
    };
    for (const [i, [id]] of live.entries()) {
      const event = events[i];
      if (!event || (event.nodeKind === 'file' && lastForFile.get(event.nodeId) !== i)) {
        done.push(id);
        if (event) record(event);
        continue;
      }
      try {
        await this.files.applyEvent(event);
        done.push(id);
        record(event);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        const failures = isTransient(error) ? 0 : await this.countFailure(id);
        if (failures >= MAX_FAILURES) {
          this.logger.error(`Skipping change event ${id} for search after ${failures} failures: ${reason}`);
          done.push(id);
          // grep reads the file until it is indexed again; a folder's event stays a gap.
          if (event.nodeKind === 'file') {
            const marked = await this.files.giveUp(event).then(
              () => true,
              (markError: unknown) => {
                this.logger.warn(`Change event ${id} holds grep's watermark back: ${markError instanceof Error ? markError.message : String(markError)}`);
                return false;
              },
            );
            if (marked) record(event);
          }
        } else {
          this.logger.warn(`Change event ${id} not in search yet: ${reason}`);
        }
      }
    }
    // Before the acknowledgment: if this fails, the batch comes back and is applied again.
    for (const [workspaceId, seqs] of applied) await this.index.markApplied(workspaceId, seqs);
    if (done.length) {
      await this.redis!.xack(CHANGES_STREAM, SEARCH_GROUP, ...done);
      await this.redis!.del(...done.map(failuresKey));
    }
    return { read: live.length, acked: done.length };
  }

  private async countFailure(id: string): Promise<number> {
    const key = failuresKey(id);
    const failures = await this.redis!.incr(key);
    await this.redis!.expire(key, FAILURES_TTL_SECONDS);
    return failures;
  }
}
