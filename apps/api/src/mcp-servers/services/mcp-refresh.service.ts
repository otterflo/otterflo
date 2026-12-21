import { randomUUID } from 'node:crypto';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { RedisService } from '../../redis/services/redis.service.js';
import { McpConnectionsService } from './mcp-connections.service.js';

const HOUR_MS = 60 * 60 * 1000;
/** The first check after a start, so a restart doesn't list every server at once. */
const FIRST_CHECK_MS = 5 * 60 * 1000;
const LOCK_KEY = 'otterflo:mcp-servers:refresh';
/** Servers one sweep lists, oldest listing first; the rest wait for the next hour. */
const BATCH = 200;

/**
 * Every hour, custom plugins' tools are listed again with their connections (contracts: custom
 * plugins, "Tools"), so a server that changed its tools has them held for a review. Like the
 * plugins sweep: every instance checks each hour, the one that takes the Redis lock lists.
 */
@Injectable()
export class McpRefreshService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(McpRefreshService.name);
  private readonly instance = randomUUID();
  private first: NodeJS.Timeout | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly redis: RedisService,
    private readonly connections: McpConnectionsService,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.NODE_ENV === 'test') return;
    const check = () => {
      if (this.running) return;
      this.running = this.runIfDue()
        .catch((error: unknown) => this.logger.warn(`Custom plugins' refresh: ${error instanceof Error ? error.message : String(error)}`))
        .finally(() => {
          this.running = null;
        });
    };
    this.first = setTimeout(check, FIRST_CHECK_MS);
    this.first.unref?.();
    this.timer = setInterval(check, HOUR_MS);
    this.timer.unref?.();
  }

  async beforeApplicationShutdown(): Promise<void> {
    if (this.first) clearTimeout(this.first);
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }

  async runIfDue(): Promise<{ servers: number; listings: number; failed: number } | null> {
    const taken = await this.redis.client.set(LOCK_KEY, this.instance, 'PX', 50 * 60 * 1000, 'NX').catch(() => null);
    return taken === 'OK' ? this.refreshAll() : null;
  }

  /** Lists the tools of every active server listed more than an hour ago (or never) that has something to list with. */
  async refreshAll(): Promise<{ servers: number; listings: number; failed: number }> {
    const rows: Array<{ id: string }> = await this.db.query(
      `SELECT s."id" FROM "mcp_servers" s
        WHERE s."status" = 'active' AND (s."tools_refreshed_at" IS NULL OR s."tools_refreshed_at" < now() - interval '55 minutes')
          AND (s."auth" = 'none' OR EXISTS (SELECT 1 FROM "mcp_server_connections" k WHERE k."server_id" = s."id" AND k."status" = 'connected'))
        ORDER BY s."tools_refreshed_at" NULLS FIRST LIMIT $1`,
      [BATCH],
    );
    let listings = 0;
    let failed = 0;
    for (const row of rows) {
      const result = await this.connections.refreshServer(row.id).catch(() => ({ listings: 0, failed: 1 }));
      listings += result.listings;
      failed += result.failed;
    }
    await this.connections.sweepSignIns().catch(() => 0);
    if (rows.length) this.logger.log(`Custom plugins' refresh: ${rows.length} servers, ${listings} listings, ${failed} failed.`);
    return { servers: rows.length, listings, failed };
  }
}
