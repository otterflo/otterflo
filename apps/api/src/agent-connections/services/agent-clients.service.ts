import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { findAgent } from '@otterflo/agent-registry';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { fromAuthError } from '../../auth/lib/auth-call.js';
import type { Auth } from '../../auth/lib/auth.options.js';
import { AUTH } from '../../auth/lib/auth.tokens.js';
import { forbidden, invalid, notFound, rateLimited } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { normalizeDevice } from '../../desktop/lib/desktop-sign-in.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { isUniqueViolation } from '../../workspaces/services/workspaces.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { AgentClientDto, AgentClientTokenDto, CreateAgentClientDto } from '../dto/agent-connections.dto.js';
import { appClientRedirects, callbackPortFor, isAppClientAgent } from '../lib/app-clients.js';
import { APP_TOKENS_PER_MINUTE, appAccessTokenClaims, appTokenRateKey } from '../lib/app-tokens.js';
import { OAUTH_SCOPES, WORKSPACE_SCOPE } from '../lib/connection-types.js';
import { workspaceResource } from '../lib/mcp-resources.js';

interface AgentClientRow {
  client_id: string;
  agent: string;
  device: string;
  redirect_uris: string[];
  signed_in: boolean;
}

/** The port a client's callback uses, from its first loopback redirect address; null for a fixed one. */
function portOf(agent: string, redirectUris: string[]): number | null {
  if (agent === 'cursor' || agent === 'github-copilot' || agent === 'antigravity') return null;
  const first = redirectUris.find((uri) => uri.startsWith('http://'));
  if (!first) return null;
  const port = Number(new URL(first).port);
  return Number.isInteger(port) && port > 0 ? port : null;
}

const toDto = (row: AgentClientRow): AgentClientDto => ({
  clientId: row.client_id,
  agent: row.agent,
  device: row.device,
  redirectUris: row.redirect_uris,
  callbackPort: portOf(row.agent, row.redirect_uris),
  state: row.signed_in ? 'signedIn' : 'waiting',
});

/**
 * Clients the Otterflo app makes when the person turns an agent's Connect on
 * (contracts/agents-anywhere.md, "Registering a client"): one public client per person,
 * workspace, agent and device, owned by the person (Better Auth's `adminCreateOAuthClient` with
 * their own desktop session), so the consent page knows the agent and the device for certain.
 */
@Injectable()
export class AgentClientsService {
  private readonly logger = new Logger(AgentClientsService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(AUTH) private readonly auth: Auth,
    @InjectEnv() private readonly env: Env,
    private readonly access: WorkspaceAccessService,
    private readonly redis: RedisService,
  ) {}

  /** The client for this agent on this device, made the first time: `created` says which. */
  async create(req: Request, actor: Actor, workspaceId: string, input: CreateAgentClientDto): Promise<{ client: AgentClientDto; created: boolean }> {
    desktopOnly(actor);
    const { workspace } = await this.access.membership(actor, workspaceId);
    if (!isAppClientAgent(input.agent)) throw invalid('This agent has no pointer file Otterflo writes.');
    const device = normalizeDevice(input.device);
    if (!device) throw invalid('device must be 1 to 64 characters, without control characters.');

    const serverUrl = workspaceResource(this.env.API_PUBLIC_URL, workspace.id);
    const port = callbackPortFor(`${actor.userId}:${workspace.id}:${input.agent}:${device}`);
    const { redirectUris } = appClientRedirects(input.agent, port, serverUrl);
    const existing = await this.find(workspace.id, actor.userId, { agent: input.agent, device });
    if (existing) {
      // A client made before its agent's callbacks changed (VS Code's on the shared .mcp.json client) gets them now.
      const current: string[] = existing.redirect_uris ?? [];
      if (redirectUris.some((uri) => !current.includes(uri))) {
        await this.dataSource.query(`UPDATE "oauth_clients" SET "redirect_uris" = $2::jsonb, "updated_at" = now() WHERE "client_id" = $1`, [
          existing.client_id,
          JSON.stringify(redirectUris),
        ]);
        return { client: toDto({ ...existing, redirect_uris: redirectUris }), created: false };
      }
      return { client: toDto(existing), created: false };
    }

    const agentName = findAgent(input.agent)?.name ?? input.agent;
    let clientId: string;
    try {
      const made = await this.auth.api.adminCreateOAuthClient({
        headers: fromNodeHeaders(req.headers),
        body: {
          client_name: `${agentName} on ${device}`,
          redirect_uris: redirectUris,
          token_endpoint_auth_method: 'none',
          application_type: 'native',
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          scope: OAUTH_SCOPES.join(' '),
          software_id: input.agent,
          metadata: { agent: input.agent, device, workspaceId: workspace.id, madeBy: 'desktop' },
        },
      });
      clientId = made.client_id;
    } catch (error) {
      throw fromAuthError(error);
    }
    try {
      await this.dataSource.query(
        `INSERT INTO "agent_clients" ("workspace_id", "user_id", "client_id", "agent", "device") VALUES ($1, $2, $3, $4, $5)`,
        [workspace.id, actor.userId, clientId, input.agent, device],
      );
    } catch (error) {
      // The same Connect, twice at once: keep the first, drop this one's client.
      await this.dataSource.query(`DELETE FROM "oauth_clients" WHERE "client_id" = $1`, [clientId]);
      if (!isUniqueViolation(error)) throw error;
      const first = await this.find(workspace.id, actor.userId, { agent: input.agent, device });
      if (first) return { client: toDto(first), created: false };
      throw error;
    }
    const made = await this.find(workspace.id, actor.userId, { clientId });
    if (!made) {
      this.logger.warn(`Agent client ${clientId} vanished right after it was made.`);
      throw notFound('Agent client not found.');
    }
    return { client: toDto(made), created: true };
  }

  /** The person's app-made clients in a workspace, with whether each has signed in. */
  async list(actor: Actor, workspaceId: string): Promise<AgentClientDto[]> {
    desktopOnly(actor);
    const { workspace } = await this.access.membership(actor, workspaceId);
    const rows = await this.rows(workspace.id, actor.userId, null);
    return rows.map(toDto);
  }

  /** Turns Connect off: the client goes, and with it its connections, consents and tokens. */
  async remove(actor: Actor, workspaceId: string, clientId: string): Promise<void> {
    desktopOnly(actor);
    const { workspace } = await this.access.membership(actor, workspaceId);
    const row = await this.find(workspace.id, actor.userId, { clientId });
    if (!row) throw notFound('Agent client not found.');
    await this.dataSource.query(`DELETE FROM "oauth_clients" WHERE "client_id" = $1`, [row.client_id]);
  }

  /**
   * A short-lived access token for the person's own app-made client, for the Otterflo app's helper
   * (contracts/agents-anywhere.md, "Through the Otterflo app on this Mac"): it makes or reuses the
   * connection for the person, client and workspace and records the consent as Allow would (the
   * switch is the person's yes), then signs the token an OAuth sign-in gives. No refresh token.
   */
  async token(actor: Actor, workspaceId: string, clientId: string): Promise<AgentClientTokenDto> {
    desktopOnly(actor);
    const { workspace } = await this.access.membership(actor, workspaceId);
    const client = await this.find(workspace.id, actor.userId, { clientId });
    if (!client) throw notFound('Agent client not found.');
    await this.countToken(client.client_id);

    const resource = workspaceResource(this.env.API_PUBLIC_URL, workspace.id);
    const agentName = findAgent(client.agent)?.name ?? client.agent;
    const connection = await this.dataSource.transaction(async (tx) => {
      // A connection an OAuth sign-in made is the same one: its mode, history and any sign-in
      // waiting on it stay. The no-op update locks it, so two calls at once record one consent.
      const rows: Array<{ id: string; agent: string | null }> = await tx.query(
        `INSERT INTO "agent_connections" ("workspace_id", "user_id", "client_id", "agent", "agent_name", "device", "client_kind", "client_host")
         VALUES ($1, $2, $3, $4, $5, $6, 'app', NULL)
         ON CONFLICT ("user_id", "workspace_id", "client_id") DO UPDATE SET "client_kind" = "agent_connections"."client_kind"
         RETURNING "id", "agent"`,
        [workspace.id, actor.userId, client.client_id, client.agent, agentName, client.device],
      );
      const row = rows[0]!;
      await tx.query(
        `INSERT INTO "oauth_consents" ("client_id", "user_id", "reference_id", "resources", "scopes", "created_at", "updated_at")
         SELECT $1, $2, $3, $4::jsonb, $5::jsonb, now(), now()
         WHERE NOT EXISTS (SELECT 1 FROM "oauth_consents" WHERE "reference_id" = $3)`,
        [client.client_id, actor.userId, row.id, JSON.stringify([resource]), JSON.stringify([WORKSPACE_SCOPE])],
      );
      return row;
    });

    const payload = appAccessTokenClaims({
      apiPublicUrl: this.env.API_PUBLIC_URL,
      userId: actor.userId,
      workspaceId: workspace.id,
      clientId: client.client_id,
      connectionId: connection.id,
      agent: connection.agent,
    });
    try {
      const { token } = await this.auth.api.signJWT({ body: { payload: { ...payload } } });
      return { accessToken: token, expiresAt: payload.exp };
    } catch (error) {
      throw fromAuthError(error);
    }
  }

  /** 60 tokens a minute per client; Redis being down lets them through. */
  private async countToken(clientId: string): Promise<void> {
    const key = appTokenRateKey(clientId);
    const count = await this.redis.client
      .multi()
      .incr(key)
      .expire(key, 70)
      .exec()
      .then((results) => Number(results?.[0]?.[1] ?? 0))
      .catch(() => 0);
    if (count > APP_TOKENS_PER_MINUTE) throw rateLimited(`This agent asked for more than ${APP_TOKENS_PER_MINUTE} tokens this minute. Wait a moment.`);
  }

  private async find(
    workspaceId: string,
    userId: string,
    by: { agent: string; device: string } | { clientId: string },
  ): Promise<AgentClientRow | null> {
    return (await this.rows(workspaceId, userId, by))[0] ?? null;
  }

  private async rows(workspaceId: string, userId: string, by: { agent: string; device: string } | { clientId: string } | null): Promise<AgentClientRow[]> {
    return this.dataSource.query(
      `SELECT a."client_id", a."agent", a."device", c."redirect_uris",
         EXISTS (SELECT 1 FROM "agent_connections" ac JOIN "oauth_consents" oc ON oc."reference_id" = ac."id" WHERE ac."client_id" = a."client_id") AS signed_in
       FROM "agent_clients" a JOIN "oauth_clients" c ON c."client_id" = a."client_id"
       WHERE a."workspace_id" = $1 AND a."user_id" = $2
         AND ($3::text IS NULL OR a."client_id" = $3)
         AND ($4::text IS NULL OR (a."agent" = $4 AND a."device" = $5))
       ORDER BY a."created_at" ASC`,
      [
        workspaceId,
        userId,
        by && 'clientId' in by ? by.clientId : null,
        by && 'agent' in by ? by.agent : null,
        by && 'agent' in by ? by.device : null,
      ],
    );
  }
}

/** Only the Otterflo app makes these, with a desktop sign-in's session. */
function desktopOnly(actor: Actor): void {
  if (actor.apiKey || !actor.desktop) throw forbidden('Agent clients are made by the Otterflo app, signed in on this computer.');
}
