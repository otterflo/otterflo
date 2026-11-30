import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import type { DataSource } from 'typeorm';
import { AgentSettingsService } from '../../agent-settings/services/agent-settings.service.js';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import type { Auth } from '../../auth/lib/auth.options.js';
import { AUTH } from '../../auth/lib/auth.tokens.js';
import { AppError, forbidden, invalid, notFound, unauthorized } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { normalizeDevice } from '../../desktop/lib/desktop-sign-in.js';
import { modeRank } from '../../runs/lib/run-modes.js';
import type { RunMode } from '../../runs/lib/run-types.js';
import { MeEventsHub } from '../../agent-files/services/me-events.hub.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type {
  AgentConnectionDto,
  ConnectionScope,
  ConsentInfoDto,
  ConsentWorkspaceDto,
  PrepareConsentDto,
  PreparedConsentDto,
  UpdateAgentConnectionDto,
} from '../dto/agent-connections.dto.js';
import { agentOfClient, type ClientRow, kindOfClient } from '../lib/agents.js';
import { type ClientKind, PENDING_CONSENT_SECONDS } from '../lib/connection-types.js';
import { parseResource } from '../lib/mcp-resources.js';
import { metadataHost, type OAuthRequestView, readOAuthQuery, redirectHost } from '../lib/oauth-query.js';

const INVALID_LINK = "This sign-in link isn't valid. Start again from your agent.";

interface ConnectionRow {
  id: string;
  workspace_id: string;
  user_id: string;
  client_id: string;
  agent: string | null;
  agent_name: string;
  device: string | null;
  client_kind: ClientKind;
  client_host: string | null;
  mode: RunMode;
  created_at: Date;
  last_used_at: Date | null;
  person_name: string | null;
  person_email: string;
}

interface AppClientRow {
  user_id: string;
  workspace_id: string;
  agent: string;
  device: string;
  owner_name: string | null;
  owner_email: string;
}

/** What the consent page is about, read from the signed query and the client. */
interface ConsentSubject {
  query: OAuthRequestView;
  client: ClientRow;
  app: AppClientRow | null;
  /** The workspace the address names, or null for `/mcp`. */
  workspaceId: string | null;
}

const MODE_NAMES: Record<RunMode, string> = {
  ask_before_changes: 'Ask before changes',
  accept_edits: 'Accept edits',
  full_access: 'Full access',
};

/**
 * Connected agents (contracts/agents-anywhere.md, "Connected agents" and "The consent page"):
 * the consent page's preparation of a connection, and the Settings list. A connection is one
 * sign-in of one agent for one person in one workspace; deleting it ends its consent and tokens.
 */
@Injectable()
export class AgentConnectionsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(AUTH) private readonly auth: Auth,
    @InjectEnv() private readonly env: Env,
    private readonly access: WorkspaceAccessService,
    private readonly settings: AgentSettingsService,
    private readonly events: MeEventsHub,
  ) {}

  /** The caller's connections in a workspace, or with `all` (owners and admins) everyone's, newest use first. */
  async list(actor: Actor, workspaceId: string, scope: ConnectionScope): Promise<AgentConnectionDto[]> {
    const { workspace, role } = await this.access.membership(actor, workspaceId);
    if (scope === 'all' && role === 'member') throw forbidden("Only owners and admins can see everyone's connected agents.");
    const rows: ConnectionRow[] = await this.dataSource.query(
      `SELECT ac.*, u."name" AS person_name, u."email" AS person_email
       FROM "agent_connections" ac JOIN "users" u ON u."id" = ac."user_id"
       WHERE ac."workspace_id" = $1 AND ($2::uuid IS NULL OR ac."user_id" = $2)
         AND EXISTS (SELECT 1 FROM "oauth_consents" c WHERE c."reference_id" = ac."id")
       ORDER BY COALESCE(ac."last_used_at", ac."created_at") DESC`,
      [workspace.id, scope === 'all' ? null : actor.userId],
    );
    return rows.map(toDto);
  }

  /** The caller's own connection: its device label or its mode, at most the workspace's cap. */
  async update(actor: Actor, workspaceId: string, connectionId: string, input: UpdateAgentConnectionDto): Promise<AgentConnectionDto> {
    signedIn(actor);
    const { workspace } = await this.access.membership(actor, workspaceId);
    const row = await this.own(workspace.id, actor.userId, connectionId);
    const changes: { device?: string; mode?: RunMode } = {};
    if (input.device !== undefined) {
      const device = normalizeDevice(input.device);
      if (!device) throw invalid('device must be 1 to 64 characters, without control characters.');
      changes.device = device;
    }
    if (input.mode !== undefined) {
      const cap = await this.settings.maxRunMode(workspace.id);
      if (modeRank(input.mode) > modeRank(cap)) {
        throw forbidden(`This workspace lets agents go up to ${MODE_NAMES[cap]}. Pick a lower mode, or ask an owner or admin to allow it.`);
      }
      changes.mode = input.mode;
    }
    if (changes.device !== undefined || changes.mode !== undefined) {
      await this.dataSource.query(
        `UPDATE "agent_connections" SET "device" = COALESCE($2, "device"), "mode" = COALESCE($3, "mode") WHERE "id" = $1`,
        [row.id, changes.device ?? null, changes.mode ?? null],
      );
    }
    return toDto({ ...row, device: changes.device ?? row.device, mode: changes.mode ?? row.mode });
  }

  /** Revokes a connection: its person's, or anyone's for owners and admins. Its consent and tokens go with it. */
  async remove(actor: Actor, workspaceId: string, connectionId: string): Promise<void> {
    signedIn(actor);
    const { workspace, role } = await this.access.membership(actor, workspaceId);
    if (!isUuid(connectionId)) throw notFound('Connection not found.');
    const deleted: unknown[] = await this.dataSource.query(
      `DELETE FROM "agent_connections" WHERE "id" = $1 AND "workspace_id" = $2 AND ($3::uuid IS NULL OR "user_id" = $3) RETURNING "id", "user_id"`,
      [connectionId, workspace.id, role === 'member' ? actor.userId : null],
    );
    if (!changed(deleted)) throw notFound('Connection not found.');
    // The person's Otterflo app redraws its Connect rows (contracts/agents-anywhere.md, "Keeping them current").
    const rows = (Array.isArray(deleted[0]) ? deleted[0] : deleted) as Array<{ user_id: string }>;
    await this.events
      .publish('agent-connections', rows.map((row) => ({ userId: row.user_id, data: { workspaceId: workspace.id } })))
      .catch(() => undefined);
  }

  /** What the consent page shows, from Better Auth's signed query. Nothing is written. */
  async consentInfo(actor: Actor, oauthQuery: unknown): Promise<ConsentInfoDto> {
    signedIn(actor);
    const subject = await this.subject(actor, oauthQuery);
    const workspace = subject.workspaceId ? await this.workspaceFor(actor, subject.workspaceId) : null;
    const workspaces = subject.workspaceId ? [] : await this.workspacesOf(actor.userId);
    const existing = workspace
      ? ((await this.dataSource.query(`SELECT "device" FROM "agent_connections" WHERE "user_id" = $1 AND "workspace_id" = $2 AND "client_id" = $3`, [
          actor.userId,
          workspace.id,
          subject.client.client_id,
        ])) as Array<{ device: string | null }>)[0]
      : undefined;
    const suggestions: Array<{ desktop_device: string }> = await this.dataSource.query(
      `SELECT DISTINCT "desktop_device" FROM "sessions" WHERE "user_id" = $1 AND "desktop_device" IS NOT NULL AND "expires_at" > now() ORDER BY "desktop_device"`,
      [actor.userId],
    );
    const agent = agentOfClient(subject.client, subject.app?.agent ?? null, subject.query.redirectUri);
    const kind = kindOfClient(subject.client, !!subject.app);
    return {
      client: {
        id: subject.client.client_id,
        name: agent.name,
        agent: agent.id ? agent : null,
        kind,
        host: hostFor(kind, subject),
        redirectHost: redirectHost(subject.query.redirectUri),
        madeByAppOn: subject.app?.device ?? null,
      },
      workspace,
      workspaces,
      device: subject.app?.device ?? existing?.device ?? null,
      deviceSuggestions: suggestions.map((row) => row.desktop_device),
    };
  }

  /**
   * Makes or reuses the connection for this person, client and workspace, and marks it as the
   * one this browser session's consent is for (`postLogin.consentReferenceId` reads it). The page
   * then calls Better Auth's `/oauth2/continue` and `/oauth2/consent`.
   */
  async prepareConsent(req: Request, actor: Actor, input: PrepareConsentDto): Promise<PreparedConsentDto> {
    signedIn(actor);
    const subject = await this.subject(actor, input.oauthQuery);
    if (subject.workspaceId && input.workspaceId && subject.workspaceId.toLowerCase() !== input.workspaceId.toLowerCase()) {
      throw invalid('This sign-in is for another workspace.');
    }
    const workspaceId = subject.workspaceId ?? input.workspaceId;
    if (!workspaceId) throw invalid('Pick the workspace this agent works in.');
    const workspace = await this.workspaceFor(actor, workspaceId);
    if (subject.app && subject.app.workspace_id.toLowerCase() !== workspace.id.toLowerCase()) {
      throw invalid('This connection was set up for another workspace.');
    }

    let device: string | null = subject.app?.device ?? null;
    if (!device && input.device !== undefined) {
      device = normalizeDevice(input.device);
      if (!device) throw invalid('Name this computer in 1 to 64 characters, without control characters.');
    }
    if (!device) {
      const known = (await this.dataSource.query(
        `SELECT "device" FROM "agent_connections" WHERE "user_id" = $1 AND "workspace_id" = $2 AND "client_id" = $3`,
        [actor.userId, workspace.id, subject.client.client_id],
      )) as Array<{ device: string | null }>;
      device = known[0]?.device ?? null;
    }
    if (!device) throw invalid('Say which computer this is.');

    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session) throw unauthorized('Sign in again.');
    const agent = agentOfClient(subject.client, subject.app?.agent ?? null, subject.query.redirectUri);
    const kind = kindOfClient(subject.client, !!subject.app);
    const pendingUntil = new Date(Date.now() + PENDING_CONSENT_SECONDS * 1000);
    const id = await this.dataSource.transaction(async (tx) => {
      // One sign-in per browser session at a time: a newer one replaces any other.
      await tx.query(`UPDATE "agent_connections" SET "pending_session_id" = NULL, "pending_until" = NULL WHERE "pending_session_id" = $1`, [
        session.session.id,
      ]);
      const rows: Array<{ id: string }> = await tx.query(
        `INSERT INTO "agent_connections"
           ("workspace_id", "user_id", "client_id", "agent", "agent_name", "device", "client_kind", "client_host", "pending_session_id", "pending_until")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT ("user_id", "workspace_id", "client_id") DO UPDATE SET
           "agent" = EXCLUDED."agent", "agent_name" = EXCLUDED."agent_name", "device" = EXCLUDED."device",
           "client_kind" = EXCLUDED."client_kind", "client_host" = EXCLUDED."client_host",
           "pending_session_id" = EXCLUDED."pending_session_id", "pending_until" = EXCLUDED."pending_until"
         RETURNING "id"`,
        [workspace.id, actor.userId, subject.client.client_id, agent.id, agent.name, device, kind, hostFor(kind, subject), session.session.id, pendingUntil],
      );
      return rows[0]!.id;
    });
    return { connectionId: id };
  }

  /** The query, its client and the workspace its address names; refusals in the consent page's words. */
  private async subject(actor: Actor, oauthQuery: unknown): Promise<ConsentSubject> {
    const query = readOAuthQuery(oauthQuery);
    if (!query) throw invalid(INVALID_LINK);
    const resource = parseResource(this.env.API_PUBLIC_URL, query.resource);
    if (!resource) throw invalid(INVALID_LINK);
    const clients: ClientRow[] = await this.dataSource.query(
      `SELECT "client_id", "name", "software_id", "client_discovery_id" FROM "oauth_clients" WHERE "client_id" = $1 AND COALESCE("disabled", false) = false`,
      [query.clientId],
    );
    const client = clients[0];
    if (!client) throw invalid(INVALID_LINK);
    const apps: AppClientRow[] = await this.dataSource.query(
      `SELECT a."user_id", a."workspace_id", a."agent", a."device", u."name" AS owner_name, u."email" AS owner_email
       FROM "agent_clients" a JOIN "users" u ON u."id" = a."user_id" WHERE a."client_id" = $1`,
      [client.client_id],
    );
    const app = apps[0] ?? null;
    if (app && app.user_id.toLowerCase() !== actor.userId.toLowerCase()) {
      throw forbidden(`This connection was set up for ${app.owner_name?.trim() || app.owner_email}.`);
    }
    return { query, client, app, workspaceId: resource.workspaceId };
  }

  /** A workspace the person is in, or the consent page's refusal. */
  private async workspaceFor(actor: Actor, workspaceId: string): Promise<ConsentWorkspaceDto> {
    try {
      const { workspace } = await this.access.membership(actor, workspaceId);
      return { id: workspace.id, name: workspace.name, slug: workspace.slug };
    } catch (error) {
      if (error instanceof AppError && error.getStatus() === 404) throw forbidden("You're not in this workspace.");
      throw error;
    }
  }

  /** The person's workspaces, the last active first. */
  private async workspacesOf(userId: string): Promise<ConsentWorkspaceDto[]> {
    return this.dataSource.query(
      `SELECT w."id", w."name", w."slug" FROM "workspace_members" m JOIN "workspaces" w ON w."id" = m."workspace_id"
       WHERE m."user_id" = $1 ORDER BY m."last_active_at" DESC NULLS LAST, m."created_at" ASC`,
      [userId],
    );
  }

  private async own(workspaceId: string, userId: string, connectionId: string): Promise<ConnectionRow> {
    if (!isUuid(connectionId)) throw notFound('Connection not found.');
    const rows: ConnectionRow[] = await this.dataSource.query(
      `SELECT ac.*, u."name" AS person_name, u."email" AS person_email
       FROM "agent_connections" ac JOIN "users" u ON u."id" = ac."user_id"
       WHERE ac."id" = $1 AND ac."workspace_id" = $2 AND ac."user_id" = $3`,
      [connectionId, workspaceId, userId],
    );
    const row = rows[0];
    if (!row) throw notFound('Connection not found.');
    return row;
  }
}

/** Connections are managed by a signed-in person, never with an API key or a run's token. */
function signedIn(actor: Actor): void {
  if (actor.apiKey) throw forbidden('Connected agents are managed by a signed-in person, not an API key.');
}

function hostFor(kind: ClientKind, subject: ConsentSubject): string | null {
  if (kind === 'metadata') return metadataHost(subject.client.client_id);
  if (kind === 'registered') return redirectHost(subject.query.redirectUri);
  return null;
}

/** Rows a DELETE … RETURNING answered, whichever way the driver shapes it. */
function changed(result: unknown[]): number {
  if (result.length === 2 && Array.isArray(result[0]) && typeof result[1] === 'number') return result[1];
  return result.length;
}

function toDto(row: ConnectionRow): AgentConnectionDto {
  return {
    id: row.id,
    agent: { id: row.agent, name: row.agent_name, logo: row.agent ? agentLogo(row.agent) : null },
    device: row.device,
    client: { id: row.client_id, kind: row.client_kind, host: row.client_host },
    mode: row.mode,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    person: { userId: row.user_id, name: displayName({ name: row.person_name ?? '', email: row.person_email }) },
  };
}

function agentLogo(agent: string): string | null {
  return agentOfClient({ client_id: '', name: null, software_id: null, client_discovery_id: null }, agent).logo;
}
