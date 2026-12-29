import { hostname } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { CHANGES_STREAM, parseChangeEntry, type StreamEntry } from '../../activity/lib/change-events.js';
import { isUuid } from '../../common/lib/ids.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { designPathOfChange } from '../lib/design-index.js';
import { DesignIndexService } from './design-index.service.js';

/** Designs' own consumer group on `otterflo:changes`, beside `api`, `api-tasks`, `api-search`, `api-routines` and `api-workspace-map`. */
export const DESIGNS_GROUP = 'api-designs';

const BATCH = 500;
const BLOCK_MS = 5_000;
/** Entries a stopped consumer read but never acknowledged are taken over after this long. */
const RETRY_IDLE_MS = 15_000;
const CLAIM_EVERY_MS = 10_000;

/**
 * Hears changes to designs' files, whoever made them (a person in the web app, an agent through
 * the drive or a synced folder, the design tools), and has DesignIndexService refresh each design
 * they touch (contracts/design.md, "Marked by design.json"): reads `otterflo:changes` with the group
 * `api-designs`, and acknowledges each batch once scheduled. The group starts at the stream's end:
 * a design changed before is refreshed at its next change.
 */
@Injectable()
export class DesignChangesConsumer implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(DesignChangesConsumer.name);
  private readonly consumer = `${DESIGNS_GROUP}-${hostname()}`;
  private redis: Redis | null = null;
  private running = false;
  private loop: Promise<void> | null = null;

  constructor(
    private readonly redisService: RedisService,
    private readonly index: DesignIndexService,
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
          await this.claimIdle();
        }
        await this.read('>');
      } catch (error) {
        if (!this.running) break;
        if (String(error).includes('NOGROUP')) {
          groupReady = false;
          ownPendingDone = false;
        }
        this.logger.warn(`Design changes: ${error instanceof Error ? error.message : String(error)}; retrying`);
        await sleep(2_000);
      }
    }
  }

  private async ensureGroup(): Promise<boolean> {
    try {
      await this.redis!.xgroup('CREATE', CHANGES_STREAM, DESIGNS_GROUP, '$', 'MKSTREAM');
    } catch (error) {
      if (!String(error).includes('BUSYGROUP')) throw error;
    }
    return true;
  }

  private async read(from: '0' | '>'): Promise<number> {
    const redis = this.redis!;
    const reply = (
      from === '>'
        ? await redis.xreadgroup('GROUP', DESIGNS_GROUP, this.consumer, 'COUNT', BATCH, 'BLOCK', BLOCK_MS, 'STREAMS', CHANGES_STREAM, from)
        : await redis.xreadgroup('GROUP', DESIGNS_GROUP, this.consumer, 'COUNT', BATCH, 'STREAMS', CHANGES_STREAM, from)
    ) as Array<[string, StreamEntry[]]> | null;
    return this.apply(reply?.[0]?.[1] ?? []);
  }

  private async claimIdle(): Promise<void> {
    let cursor = '0-0';
    do {
      const [next, entries] = (await this.redis!.xautoclaim(CHANGES_STREAM, DESIGNS_GROUP, this.consumer, RETRY_IDLE_MS, cursor, 'COUNT', BATCH)) as [
        string,
        StreamEntry[],
      ];
      await this.apply(entries);
      cursor = next;
    } while (cursor !== '0-0' && this.running);
  }

  /** Schedules a refresh for each design the batch touches, then acknowledges every entry. */
  private async apply(entries: StreamEntry[]): Promise<number> {
    if (!entries.length) return 0;
    for (const entry of entries) {
      // Entries trimmed from the stream come back from XAUTOCLAIM without fields.
      const event = Array.isArray(entry?.[1]) ? parseChangeEntry(entry[1]) : null;
      if (!event || typeof event.path !== 'string' || (event.nodeKind !== 'file' && event.nodeKind !== 'folder')) continue;
      const userId = (event.by as { userId?: unknown } | undefined)?.userId;
      if (typeof userId !== 'string' || !isUuid(userId)) continue;
      if (event.kind === 'restore' && event.nodeKind === 'folder' && isUuid(event.nodeId)) void this.index.cameBack(event.workspaceId, event.nodeId, userId);
      const design = designPathOfChange({ path: event.path, nodeKind: event.nodeKind, kind: String(event.kind ?? '') });
      if (!design || this.index.isOwn({ nodeId: event.nodeId, version: event.version, kind: event.kind, name: event.name })) continue;
      this.index.schedule(event.workspaceId, design, userId);
    }
    await this.redis!.xack(CHANGES_STREAM, DESIGNS_GROUP, ...entries.map(([id]) => id));
    return entries.length;
  }
}
