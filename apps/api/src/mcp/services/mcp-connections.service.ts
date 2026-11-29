import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { oauthIssuer } from '../../agent-connections/lib/mcp-resources.js';
import type { Actor, ConnectionContext } from '../../auth/lib/actor.js';
import { AppError, rateLimited } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { MeEventsHub } from '../../agent-files/services/me-events.hub.js';
import { type JwksKey, type TokenProblem, verifyAccessToken } from '../lib/jwt.js';
import { agentLabel } from '../lib/local-session.js';

/** The signing keys are read again after this long, or at once for a key id not seen yet. */
const KEYS_TTL_MS = 60_000;
/** A connection is read again after this long: revoking works within it. */
const CONNECTION_TTL_MS = 5_000;
/** `last_used_at` is written at most this often per connection. */
const LAST_USED_EVERY_SECONDS = 60;
/** A connection's own budget, as a key's (contracts/agents-anywhere.md, "Tokens"). */
export const CONNECTION_REQUESTS_PER_MINUTE = 600;

/** A token the server can't take: `401` with `error="invalid_token"`, so the client refreshes or signs in again. */
export class TokenRejected extends Error {
  constructor(readonly problem: TokenProblem | 'connection' | 'membership') {
    super(`The access token doesn't work here (${problem}). Sign in to Otterflo again from your agent.`);
  }
}

interface ConnectionRow {
  id: string;
  user_id: string;
  workspace_id: string;
  agent: string | null;
  agent_name: string;
  device: string | null;
  mode: ConnectionContext['mode'];
  name: string | null;
  email: string;
  image: string | null;
}

/**
 * OAuth access tokens on the MCP server (contracts/agents-anywhere.md, "Tokens"): every request
 * checks, in order, the signature, `exp`, that `aud` is the address the request came to, the
 * connection (live, the token's person and workspace), and the person's membership. Revoking a
 * connection works within seconds, though a JWT can't be recalled.
 */
@Injectable()
export class McpConnectionsService {
  private readonly logger = new Logger(McpConnectionsService.name);
  private keys: { at: number; rows: JwksKey[] } | null = null;
  private readonly connections = new Map<string, { at: number; row: Promise<ConnectionRow | null> }>();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly redis: RedisService,
    private readonly access: WorkspaceAccessService,
    private readonly events: MeEventsHub,
    @InjectEnv() private readonly env: Env,
  ) {}

  /** The person a token acts for, with its connection, at the address it came to (`resource`). */
  async authenticate(token: string, resource: { url: string; workspaceId: string | null }): Promise<Actor> {
    const expected = { issuer: oauthIssuer(this.env.API_PUBLIC_URL), audience: resource.url };
    let checked = verifyAccessToken(token, await this.signingKeys(false), expected);
    // A key made since the last read: read them once more.
    if (!checked.ok && checked.problem === 'signature') checked = verifyAccessToken(token, await this.signingKeys(true), expected);
    if (!checked.ok) throw new TokenRejected(checked.problem);
    const { payload } = checked;

    const row = payload.ofc ? await this.connection(payload.ofc) : null;
    if (
      !row ||
      row.user_id.toLowerCase() !== payload.sub.toLowerCase() ||
      (payload.ws && payload.ws.toLowerCase() !== row.workspace_id.toLowerCase()) ||
      (resource.workspaceId && resource.workspaceId.toLowerCase() !== row.workspace_id.toLowerCase())
    ) {
      throw new TokenRejected('connection');
    }

    const connection: ConnectionContext = {
      id: row.id,
      agent: { id: row.agent ?? 'mcp-client', name: row.agent_name },
      device: row.device,
      mode: row.mode,
    };
    const actor: Actor = {
      userId: row.user_id,
      name: row.name ?? '',
      email: row.email,
      image: row.image,
      apiKey: { id: `connection:${row.id}`, name: agentLabel({ name: row.agent_name, device: row.device }), workspaceId: row.workspace_id },
      activeWorkspaceId: row.workspace_id,
      run: null,
      connection,
    };
    await this.access.membership(actor, row.workspace_id).catch((error: unknown) => {
      if (error instanceof AppError && error.getStatus() === 404) throw new TokenRejected('membership');
      throw error;
    });
    await this.countRequest(connection, row);
    this.noteUse(row.id);
    return actor;
  }

  /** Forgets a connection read, so the next request reads it again (after a revoke on this instance). */
  forget(connectionId: string): void {
    this.connections.delete(connectionId);
  }

  private async signingKeys(fresh: boolean): Promise<JwksKey[]> {
    if (!fresh && this.keys && Date.now() - this.keys.at < KEYS_TTL_MS) return this.keys.rows;
    const rows = (await this.dataSource.query(`SELECT "id", "public_key", "alg", "expires_at" FROM "jwks"`)) as Array<{
      id: string;
      public_key: string;
      alg: string | null;
      expires_at: Date | null;
    }>;
    const keys = rows
      .filter((row) => !row.expires_at || row.expires_at.getTime() > Date.now())
      .map((row) => ({ id: row.id, publicKey: row.public_key, alg: row.alg, expiresAt: row.expires_at }));
    this.keys = { at: Date.now(), rows: keys };
    return keys;
  }

  private connection(id: string): Promise<ConnectionRow | null> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return Promise.resolve(null);
    const cached = this.connections.get(id);
    if (cached && Date.now() - cached.at < CONNECTION_TTL_MS) return cached.row;
    const row = this.dataSource
      .query(
        `SELECT c."id", c."user_id", c."workspace_id", c."agent", c."agent_name", c."device", c."mode", u."name", u."email", u."image"
         FROM "agent_connections" c JOIN "users" u ON u."id" = c."user_id" WHERE c."id" = $1`,
        [id],
      )
      .then((rows: ConnectionRow[]) => rows[0] ?? null);
    this.connections.set(id, { at: Date.now(), row });
    if (this.connections.size > 10_000) this.connections.delete(this.connections.keys().next().value!);
    row.catch(() => this.connections.delete(id));
    return row;
  }

  /** 600 requests a minute per connection; more answer `429` `rate_limited`. */
  private async countRequest(connection: ConnectionContext, row: ConnectionRow): Promise<void> {
    const key = `otterflo:mcp:connection-rate:${connection.id}:${Math.floor(Date.now() / 60_000)}`;
    const count = await this.redis.client
      .multi()
      .incr(key)
      .expire(key, 70)
      .exec()
      .then((results) => Number(results?.[0]?.[1] ?? 0))
      .catch(() => 0);
    if (count > CONNECTION_REQUESTS_PER_MINUTE) {
      throw rateLimited(`${agentLabel({ name: row.agent_name, device: row.device })} made more than ${CONNECTION_REQUESTS_PER_MINUTE} requests this minute. Wait a moment.`);
    }
  }

  /** `last_used_at`, at most once a minute. The first use tells the person's Otterflo app (its Connect row is signed in now). */
  private noteUse(connectionId: string): void {
    void this.dataSource
      .query(
        `WITH before AS (SELECT "last_used_at" FROM "agent_connections" WHERE "id" = $1)
         UPDATE "agent_connections" SET "last_used_at" = now()
         WHERE "id" = $1 AND ("last_used_at" IS NULL OR "last_used_at" < now() - make_interval(secs => $2))
         RETURNING "user_id", "workspace_id", (SELECT "last_used_at" IS NULL FROM before) AS "first"`,
        [connectionId, LAST_USED_EVERY_SECONDS],
      )
      .then(async (result: unknown[]) => {
        const rows = (Array.isArray(result[0]) ? result[0] : result) as Array<{ user_id: string; workspace_id: string; first: boolean }>;
        const first = rows.filter((row) => row.first);
        if (first.length) await this.events.publish('agent-connections', first.map((row) => ({ userId: row.user_id, data: { workspaceId: row.workspace_id } })));
      })
      .catch((error: unknown) => this.logger.warn(`Could not note the use of connection ${connectionId}: ${String(error)}`));
  }
}
