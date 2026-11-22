import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { isUuid } from '../../common/lib/ids.js';
import { RedisService } from '../../redis/services/redis.service.js';
import type { McpClientInfo } from '../lib/agent.js';

/** An MCP session: which key opened it and which client (agent) it is. */
export interface McpSession {
  id: string;
  apiKeyId: string;
  userId: string;
  workspaceId: string;
  client: McpClientInfo | null;
  createdAt: string;
}

/** Sessions idle this long are forgotten; the client then starts a new one. */
const TTL_SECONDS = 7 * 24 * 60 * 60;
const key = (id: string) => `otterflo:mcp:session:${id}`;

/**
 * MCP sessions live in Redis, not in the process, so they survive restarts and any API
 * instance can serve any request. The transport itself runs stateless per request.
 */
@Injectable()
export class McpSessionsService {
  private readonly logger = new Logger(McpSessionsService.name);

  constructor(private readonly redis: RedisService) {}

  /** Records a new session. Returns null when Redis is unavailable (the client then works without one). */
  async create(session: Omit<McpSession, 'id' | 'createdAt'>): Promise<McpSession | null> {
    const record: McpSession = { ...session, id: randomUUID(), createdAt: new Date().toISOString() };
    try {
      await this.redis.client.set(key(record.id), JSON.stringify(record), 'EX', TTL_SECONDS);
      return record;
    } catch (error) {
      this.logger.warn(`Could not store an MCP session: ${String(error)}`);
      return null;
    }
  }

  /** The session, refreshing its expiry; null when unknown, expired or unreadable. */
  async get(id: string): Promise<McpSession | null> {
    if (!isUuid(id)) return null;
    try {
      const raw = await this.redis.client.getex(key(id), 'EX', TTL_SECONDS);
      return raw ? (JSON.parse(raw) as McpSession) : null;
    } catch (error) {
      this.logger.warn(`Could not read MCP session ${id}: ${String(error)}`);
      return null;
    }
  }

  async delete(id: string): Promise<void> {
    if (!isUuid(id)) return;
    await this.redis.client.del(key(id)).catch(() => undefined);
  }
}
