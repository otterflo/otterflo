import { hostname } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { CHANGES_STREAM, parseChangeEntry, type StreamEntry } from '../../activity/lib/change-events.js';
import { AgentFilesNotifier } from '../../agent-files/services/agent-files-notifier.service.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { WorkspaceMapCache } from './workspace-map-cache.service.js';

/** The map's own consumer group on `otterflo:changes`, beside `api`, `api-tasks`, `api-search` and `api-routines`. */
export const WORKSPACE_MAP_GROUP = 'api-workspace-map';

const BATCH = 500;
const BLOCK_MS = 5_000;
/** Entries a stopped consumer read but never acknowledged are taken over after this long. */
const RETRY_IDLE_MS = 15_000;
const CLAIM_EVERY_MS = 10_000;

/**
 * Marks maps out of date as storage changes (contracts/workspace-map.md, "Change events"): reads
 * `otterflo:changes` with the group `api-workspace-map`, raises the generation of each workspace a
 * batch touches, and acknowledges the batch. The group starts at the stream's end: a map built
 * later reads the tree as it is then. When the stream or the group disappears, it is made again.
 */
@Injectable()
export class WorkspaceMapChangesConsumer implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(WorkspaceMapChangesConsumer.name);
  private readonly consumer = `${WORKSPACE_MAP_GROUP}-${hostname()}`;
  private redis: Redis | null = null;
  private running = false;
  private loop: Promise<void> | null = null;

  constructor(
    private readonly redisService: RedisService,
    private readonly cache: WorkspaceMapCache,
    private readonly agentFiles: AgentFilesNotifier,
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
        this.logger.warn(`Workspace map changes: ${error instanceof Error ? error.message : String(error)}; retrying`);
        await sleep(2_000);
      }
    }
  }

  private async ensureGroup(): Promise<boolean> {
    try {
      await this.redis!.xgroup('CREATE', CHANGES_STREAM, WORKSPACE_MAP_GROUP, '$', 'MKSTREAM');
    } catch (error) {
      if (!String(error).includes('BUSYGROUP')) throw error;
    }
    return true;
  }

  private async read(from: '0' | '>'): Promise<number> {
    const redis = this.redis!;
    const reply = (
      from === '>'
        ? await redis.xreadgroup('GROUP', WORKSPACE_MAP_GROUP, this.consumer, 'COUNT', BATCH, 'BLOCK', BLOCK_MS, 'STREAMS', CHANGES_STREAM, from)
        : await redis.xreadgroup('GROUP', WORKSPACE_MAP_GROUP, this.consumer, 'COUNT', BATCH, 'STREAMS', CHANGES_STREAM, from)
    ) as Array<[string, StreamEntry[]]> | null;
    return this.apply(reply?.[0]?.[1] ?? []);
  }

  private async claimIdle(): Promise<void> {
    let cursor = '0-0';
    do {
      const [next, entries] = (await this.redis!.xautoclaim(CHANGES_STREAM, WORKSPACE_MAP_GROUP, this.consumer, RETRY_IDLE_MS, cursor, 'COUNT', BATCH)) as [
        string,
        StreamEntry[],
      ];
      await this.apply(entries);
      cursor = next;
    } while (cursor !== '0-0' && this.running);
  }

  /** Marks the batch's workspaces, then acknowledges every entry. A failure leaves the batch for a retry. */
  private async apply(entries: StreamEntry[]): Promise<number> {
    if (!entries.length) return 0;
    const workspaces = new Set<string>();
    for (const entry of entries) {
      // Entries trimmed from the stream come back from XAUTOCLAIM without fields.
      const event = Array.isArray(entry?.[1]) ? parseChangeEntry(entry[1]) : null;
      if (event) workspaces.add(event.workspaceId.toLowerCase());
    }
    await this.cache.changed(workspaces);
    // A team folder's top AGENTS.md is its team's instructions (contracts/agents-anywhere.md).
    await this.agentFiles.teamNotesChanged(entries);
    await this.redis!.xack(CHANGES_STREAM, WORKSPACE_MAP_GROUP, ...entries.map(([id]) => id));
    return entries.length;
  }
}
