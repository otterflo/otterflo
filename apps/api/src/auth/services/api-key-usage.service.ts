import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { isUuid } from '../../common/lib/ids.js';
import type { ActingAgent } from '../../tokens/lib/access-token.js';

/** How long this instance trusts what it last wrote for a key before it checks again. */
const RECHECK_MS = 60_000;

/** Past this many keys, the cache drops the entries it no longer trusts. */
const MAX_ENTRIES = 10_000;

/**
 * `api_keys.last_used_by`: the MCP client (agent) that last used a key, or null when that was
 * plain REST. Better Auth keeps the time (`last_request`). The database is written only when the
 * value changes; repeats within a minute skip it.
 */
@Injectable()
export class ApiKeyUsageService {
  private readonly logger = new Logger(ApiKeyUsageService.name);
  private readonly written = new Map<string, { value: string | null; at: number }>();

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** Notes who used the key: an agent for MCP, null for REST. Never throws. */
  async record(keyId: string, agent: ActingAgent | null): Promise<void> {
    // Run tokens carry `run:<id>`, not a key id.
    if (!isUuid(keyId)) return;
    const value = agent ? JSON.stringify({ id: agent.id, name: agent.name }) : null;
    const now = Date.now();
    const seen = this.written.get(keyId);
    if (seen && seen.value === value && now - seen.at < RECHECK_MS) return;
    if (!seen && this.written.size >= MAX_ENTRIES) this.prune(now);
    this.written.set(keyId, { value, at: now });
    try {
      await this.dataSource.query(
        `UPDATE "api_keys" SET "last_used_by" = $2::jsonb WHERE "id" = $1 AND "last_used_by" IS DISTINCT FROM $2::jsonb`,
        [keyId, value],
      );
    } catch (error) {
      this.written.delete(keyId);
      this.logger.warn(`Could not note the use of API key ${keyId}: ${String(error)}`);
    }
  }

  private prune(now: number): void {
    for (const [keyId, entry] of this.written) {
      if (now - entry.at >= RECHECK_MS) this.written.delete(keyId);
    }
    if (this.written.size >= MAX_ENTRIES) this.written.clear();
  }
}
