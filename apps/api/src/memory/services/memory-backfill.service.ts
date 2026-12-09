import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { RedisService } from '../../redis/services/redis.service.js';
import { MemoryFilesService } from './memory-files.service.js';
import { MEMORY_INDEX_VERSION, MemoryIndexService } from './memory-index.service.js';
import { MemorySettingsService } from './memory-settings.service.js';

/** A workspace's index version: `otterflo:memory-index:version:<workspace>`. */
export const versionKey = (workspaceId: string) => `otterflo:memory-index:version:${workspaceId}`;
/** Who reads a workspace now: `otterflo:memory-index:lease:<workspace>`, ten minutes. */
export const leaseKey = (workspaceId: string) => `otterflo:memory-index:lease:${workspaceId}`;
const LEASE_SECONDS = 600;
const START_DELAY_MS = 5_000;

/**
 * The memory index's backfill and reindex (contracts/memory.md, "Backfill and reindex"): at start,
 * each workspace not indexed with MEMORY_INDEX_VERSION is read once in the background, under a
 * lease, so API instances never read one twice at once; `POST …/memory/reindex` reads one again.
 * Reading is idempotent, so a lost lease or version only costs a second read.
 */
@Injectable()
export class MemoryBackfillService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(MemoryBackfillService.name);
  private timer: NodeJS.Timeout | null = null;
  private pass: Promise<void> | null = null;
  private running = true;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly index: MemoryIndexService,
    private readonly redis: RedisService,
    private readonly settings: MemorySettingsService,
    private readonly files: MemoryFilesService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.settings.serverEnabled) return;
    if (process.env.NODE_ENV === 'test' && process.env.MEMORY_BACKFILL_ON_BOOT !== 'true') return;
    this.timer = setTimeout(() => {
      this.pass = this.backfillPending().then(
        () => undefined,
        (error: unknown) => this.logger.warn(`Memory backfill: ${error instanceof Error ? error.message : String(error)}`),
      );
    }, START_DELAY_MS);
    this.timer.unref?.();
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    await this.pass;
  }

  /** Every workspace not read with this index version yet, one at a time. */
  async backfillPending(): Promise<number> {
    const rows: Array<{ id: string }> = await this.db.query(`SELECT "id" FROM "workspaces" ORDER BY "created_at"`);
    let done = 0;
    for (const { id } of rows) {
      if (!this.running) break;
      const version = Number((await this.redis.client.get(versionKey(id))) ?? 0);
      if (version >= MEMORY_INDEX_VERSION) continue;
      if (await this.run(id)) done++;
    }
    return done;
  }

  /** Reads one workspace again in the background. False when another instance holds it. */
  async reindex(workspaceId: string): Promise<boolean> {
    const taken = await this.redis.client.set(leaseKey(workspaceId), '1', 'EX', LEASE_SECONDS, 'NX');
    if (!taken) return false;
    void this.read(workspaceId).finally(() => this.redis.client.del(leaseKey(workspaceId)).catch(() => undefined));
    return true;
  }

  /** Reads one workspace now and waits for it (tests and tools). Null when another instance holds it. */
  async run(workspaceId: string): Promise<{ files: number; failed: number } | null> {
    const taken = await this.redis.client.set(leaseKey(workspaceId), '1', 'EX', LEASE_SECONDS, 'NX');
    if (!taken) return null;
    try {
      return await this.read(workspaceId);
    } finally {
      await this.redis.client.del(leaseKey(workspaceId)).catch(() => undefined);
    }
  }

  private async read(workspaceId: string): Promise<{ files: number; failed: number }> {
    const result = await this.index.reindex(workspaceId);
    // The workspace's own file, from its store.
    const store = await this.files.workspaceCurrent(workspaceId);
    if (store.version > 0) {
      await this.index.indexText(
        { workspaceId, nodeId: null, rootId: null, scope: 'workspace', teamId: null, projectId: null, userId: null, path: '/MEMORY.md' },
        store.content,
        { version: store.version, author: store.updatedBy ? { userId: store.updatedBy.userId, name: store.updatedBy.name, agent: store.updatedBy.agent } : null, bytes: Buffer.byteLength(store.content, 'utf8') },
      );
    }
    if (!result.failed) await this.redis.client.set(versionKey(workspaceId), String(MEMORY_INDEX_VERSION));
    else this.logger.warn(`Memory index of ${workspaceId}: ${result.failed} folders weren't read; they are tried again at the next start.`);
    return result;
  }
}
