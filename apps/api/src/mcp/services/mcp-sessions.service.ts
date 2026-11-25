import { randomUUID } from 'node:crypto';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { isUuid } from '../../common/lib/ids.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { RunsService } from '../../runs/services/runs.service.js';
import type { McpClientInfo } from '../lib/agent.js';

/** An MCP session: which key (or run token) opened it and which client (agent) it is. */
export interface McpSession {
  id: string;
  /** The key's id, or `run:<runId>` for a run token. */
  apiKeyId: string;
  userId: string;
  workspaceId: string;
  client: McpClientInfo | null;
  createdAt: string;
}

/** Sessions idle this long are forgotten; the client then starts a new one. */
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
/** Open sessions per key or run token. A new one past this ends the one used least recently. */
export const MAX_SESSIONS = 50;

const key = (id: string) => `otterflo:mcp:session:${id}`;
/** The sessions of one key or run token, scored by when each was last used. */
const indexKey = (owner: string) => `otterflo:mcp:sessions:${owner}`;

/**
 * MCP sessions live in Redis, not in the process, so they survive restarts and any API
 * instance can serve any request. The transport itself runs stateless per request.
 *
 * Each key or run token keeps at most MAX_SESSIONS. A run token's sessions last no longer than
 * the token, and end with the run.
 */
@Injectable()
export class McpSessionsService implements OnModuleInit {
  private readonly logger = new Logger(McpSessionsService.name);

  constructor(
    private readonly redis: RedisService,
    private readonly runs: RunsService,
  ) {}

  onModuleInit(): void {
    // Safe to repeat: listeners may be called more than once for a run.
    this.runs.onRunEnded((event) => this.endRun(event.runId));
  }

  /**
   * Records a new session for `apiKeyId`, living `ttlSeconds` past each use. Returns null when
   * Redis is unavailable (the client then works without one).
   */
  async create(session: Omit<McpSession, 'id' | 'createdAt'>, ttlSeconds: number): Promise<McpSession | null> {
    const record: McpSession = { ...session, id: randomUUID(), createdAt: new Date().toISOString() };
    const index = indexKey(record.apiKeyId);
    const ttl = Math.max(1, Math.floor(ttlSeconds));
    try {
      const results = await this.redis.client
        .multi()
        .set(key(record.id), JSON.stringify(record), 'EX', ttl)
        .zadd(index, Date.now(), record.id)
        .expire(index, ttl)
        // The ones beyond the newest MAX_SESSIONS.
        .zrange(index, 0, String(-(MAX_SESSIONS + 1)))
        .exec();
      const overflow = (results?.[3]?.[1] as string[] | undefined) ?? [];
      if (overflow.length) {
        await this.redis.client
          .multi()
          .zrem(index, ...overflow)
          .del(...overflow.map(key))
          .exec();
      }
      return record;
    } catch (error) {
      this.logger.warn(`Could not store an MCP session: ${String(error)}`);
      return null;
    }
  }

  /**
   * The session, if `apiKeyId` opened it; null when unknown, expired, unreadable or someone
   * else's. Using it keeps it `ttlSeconds` longer.
   */
  async get(id: string, apiKeyId: string, ttlSeconds: number): Promise<McpSession | null> {
    if (!isUuid(id)) return null;
    const ttl = Math.max(1, Math.floor(ttlSeconds));
    const index = indexKey(apiKeyId);
    try {
      const results = await this.redis.client
        .multi()
        .getex(key(id), 'EX', ttl)
        // XX: only marks it used when it is one of this key's.
        .zadd(index, 'XX', Date.now(), id)
        .expire(index, ttl)
        .exec();
      const raw = results?.[0]?.[1] as string | null | undefined;
      const session = raw ? (JSON.parse(raw) as McpSession) : null;
      return session?.apiKeyId === apiKeyId ? session : null;
    } catch (error) {
      this.logger.warn(`Could not read MCP session ${id}: ${String(error)}`);
      return null;
    }
  }

  async delete(id: string, apiKeyId: string): Promise<void> {
    if (!isUuid(id)) return;
    await this.redis.client
      .multi()
      .del(key(id))
      .zrem(indexKey(apiKeyId), id)
      .exec()
      .catch(() => undefined);
  }

  /** Ends every session of a run's token. Never throws. */
  async endRun(runId: string): Promise<void> {
    const index = indexKey(`run:${runId}`);
    try {
      const ids = await this.redis.client.zrange(index, 0, '-1');
      await this.redis.client
        .multi()
        .del(index, ...ids.map(key))
        .exec();
    } catch (error) {
      this.logger.warn(`Could not end the MCP sessions of run ${runId}: ${String(error)}`);
    }
  }
}
