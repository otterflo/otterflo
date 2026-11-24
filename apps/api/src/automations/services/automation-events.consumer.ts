import { hostname } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { CHANGES_STREAM, parseChangeEntry, type StreamEntry } from '../../activity/lib/change-events.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { AutomationEventsService, type StreamChange } from './automation-events.service.js';

/** Automations' own consumer group on `otterflo:changes`, beside `api`, `api-tasks` and `api-search`. */
export const AUTOMATIONS_GROUP = 'api-automations';

const BATCH = 100;
const BLOCK_MS = 5_000;
/** An event that failed is retried after this long. */
const RETRY_IDLE_MS = 15_000;
const CLAIM_EVERY_MS = 10_000;
/** After this many failures that say something about the event itself, it is skipped. */
export const MAX_FAILURES = 8;
const FAILURES_TTL_SECONDS = 24 * 60 * 60;
export const failuresKey = (entryId: string) => `otterflo:automations:failures:${entryId}`;

/** Postgres and network errors that pass when the service comes back. */
const TRANSIENT_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', '57P01', '57P03', '08001', '08006', '40P01']);

const codeOf = (error: unknown) =>
  (error as { code?: unknown; driverError?: { code?: unknown } } | null)?.driverError?.code ?? (error as { code?: unknown } | null)?.code;

function isTransient(error: unknown): boolean {
  const code = codeOf(error);
  return typeof code === 'string' && TRANSIENT_CODES.has(code);
}

/** No automations table yet (the migration hasn't run): no automation can hear the change. */
const noTable = (error: unknown) => codeOf(error) === '42P01';

/**
 * Feeds file changes to the automations' event triggers (AutomationEventsService): reads
 * `otterflo:changes` with the group `api-automations`. The group starts at the stream's end, not
 * its start, so an automation never fires for changes from before the group existed (when
 * Redis lost its data, say). An event is acknowledged once applied; a failed one is retried later
 * and skipped after MAX_FAILURES failures that aren't Postgres being down.
 */
@Injectable()
export class AutomationEventsConsumer implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(AutomationEventsConsumer.name);
  private readonly consumer = `${AUTOMATIONS_GROUP}-${hostname()}`;
  private redis: Redis | null = null;
  private running = false;
  private loop: Promise<void> | null = null;

  constructor(
    private readonly redisService: RedisService,
    private readonly events: AutomationEventsService,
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
        this.logger.warn(`Automation events: ${error instanceof Error ? error.message : String(error)}; retrying`);
        await sleep(2_000);
      }
    }
  }

  private async ensureGroup(): Promise<boolean> {
    try {
      await this.redis!.xgroup('CREATE', CHANGES_STREAM, AUTOMATIONS_GROUP, '$', 'MKSTREAM');
    } catch (error) {
      if (!String(error).includes('BUSYGROUP')) throw error;
    }
    return true;
  }

  private async read(from: '0' | '>'): Promise<{ read: number; acked: number }> {
    const redis = this.redis!;
    const reply = (
      from === '>'
        ? await redis.xreadgroup('GROUP', AUTOMATIONS_GROUP, this.consumer, 'COUNT', BATCH, 'BLOCK', BLOCK_MS, 'STREAMS', CHANGES_STREAM, from)
        : await redis.xreadgroup('GROUP', AUTOMATIONS_GROUP, this.consumer, 'COUNT', BATCH, 'STREAMS', CHANGES_STREAM, from)
    ) as Array<[string, StreamEntry[]]> | null;
    return this.apply(reply?.[0]?.[1] ?? []);
  }

  private async retryIdle(): Promise<void> {
    let cursor = '0-0';
    do {
      const [next, entries] = (await this.redis!.xautoclaim(CHANGES_STREAM, AUTOMATIONS_GROUP, this.consumer, RETRY_IDLE_MS, cursor, 'COUNT', BATCH)) as [
        string,
        StreamEntry[],
      ];
      await this.apply(entries);
      cursor = next;
    } while (cursor !== '0-0' && this.running);
  }

  /** Applies a batch in order and acknowledges what is done. */
  private async apply(entries: StreamEntry[]): Promise<{ read: number; acked: number }> {
    // Entries trimmed from the stream come back from XAUTOCLAIM without fields.
    const live = entries.filter((entry): entry is StreamEntry => Array.isArray(entry?.[1]));
    const done: string[] = [];
    for (const [id, fields] of live) {
      const event = parseChangeEntry(fields) as StreamChange | null;
      if (!event) {
        done.push(id);
        continue;
      }
      try {
        await this.events.streamChanged(event);
        done.push(id);
      } catch (error) {
        if (noTable(error)) {
          done.push(id);
          continue;
        }
        const reason = error instanceof Error ? error.message : String(error);
        const failures = isTransient(error) ? 0 : await this.countFailure(id);
        if (failures >= MAX_FAILURES) {
          this.logger.error(`Skipping change event ${id} for automations after ${failures} failures: ${reason}`);
          done.push(id);
        } else {
          this.logger.warn(`Change event ${id} not applied to automations yet: ${reason}`);
        }
      }
    }
    if (done.length) {
      await this.redis!.xack(CHANGES_STREAM, AUTOMATIONS_GROUP, ...done);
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
