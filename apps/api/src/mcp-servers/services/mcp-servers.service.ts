import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { isSignedIn, requireSignedIn } from '../../auth/lib/looser.js';
import { slugWithId } from '../../common/lib/app-links.js';
import { conflict, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { policyOf } from '../../plugin-policy/lib/policy.js';
import type { PluginRule } from '../../plugins/lib/abilities.js';
import { openPlaces, whereOf } from '../../plugins/lib/action-places.js';
import { widerUse } from '../../plugins/lib/rule-changes.js';
import { recordRuleChanges, type RuleHistory, ruleChangesOf } from '../../plugins/lib/rule-log.js';
import { type AccessEntry, entryPath, PluginAccountsService, type Reach } from '../../plugins/services/plugin-accounts.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { type McpPolicyGate, MCP_POLICY_GATE, policyKey, type ToolPolicy } from '../lib/policy-gate.js';
import { RemoteError } from '../lib/remote-client.js';
import {
  type ConnectionRow,
  DEFAULT_KEY_HEADER,
  keyHeaders,
  parseKey,
  parseKeyHeader,
  parseServerName,
  parseServerUrl,
  SERVER_AUTHS,
  SERVER_SHARINGS,
  type ServerAuth,
  type ServerRow,
  type ServerSharing,
} from '../lib/servers.js';
import { checkTool } from '../lib/poisoning.js';
import { looserTool, ruleUnder, startingRule, toolKind, type ListedTool, type ToolAnnotations, type ToolKind, toolRuleChanges } from '../lib/tools.js';
import { ConnectionProblem, McpConnectionsService, SERVER_COLUMNS, SERVER_FROM } from './mcp-connections.service.js';
import { McpToolsService, parseToolRules, type ToolView } from './mcp-tools.service.js';

type Role = 'owner' | 'admin' | 'member';

/** A server as the list and its page give it (the web's `McpServer`). */
export interface ServerJson {
  id: string;
  workspaceId: string;
  name: string;
  /** `{name}-{id}`: its page's address in the web app. */
  slug: string;
  url: string;
  auth: ServerAuth;
  keyHeader: string | null;
  sharing: ServerSharing;
  ownerUserId: string | null;
  owner: { userId: string; name: string } | null;
  status: ServerRow['status'];
  /** The workspace's policy doesn't allow it now: agents can't use it, nobody can sign in. */
  paused: boolean;
  usedBy: Array<{ teamId: string; name: string; folder: string | null }> | null;
  createdBy: { userId: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
  toolsRefreshedAt: string | null;
}

/** A row of the list (the web's `McpServerListItem`). */
export interface ServerListItem extends ServerJson {
  /** Active tools. */
  toolCount: number;
  /** Tools waiting for a review (new, changed or suspicious). */
  pendingCount: number;
  /** The caller has a usable connection (theirs, or the team's for a shared server; always for a server without sign-ins). */
  connected: boolean;
  /** Sign-ins it has. */
  connections: number;
}

/** The caller's connection (the web's `McpConnection`). */
export interface ConnectionJson {
  id: string;
  ownerKind: 'workspace' | 'person';
  status: 'connected' | 'needs_reconnect';
  statusMessage: string | null;
  handle: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ToolJson extends ToolView {
  /** The workspace's lock or floor on it, if any. */
  policy: ToolPolicy | null;
}

/** `GET /v1/mcp-servers/:id` (the web's `McpServerPage`), with what changed in its tools' rules ("What changed"). */
export interface ServerPage extends RuleHistory {
  server: ServerJson;
  myConnection: ConnectionJson | null;
  connections: number;
  /** Each person: how many people its folders reach ("4 of 9"); only me: 1; shared: null. */
  people: number | null;
  tools: ToolJson[];
  /** Change its name, who uses it, its rules; remove it. */
  canManage: boolean;
  /** Review its new, changed and suspicious tools: owners and admins (and its person, for only me). */
  canReview: boolean;
}

/** A tool as Check server found it (the web's `McpTool`). */
export interface CheckedTool {
  name: string;
  title: string | null;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: ToolAnnotations;
  kind: ToolKind;
  startingRule: PluginRule;
  state: 'active' | 'suspicious';
  reason: string | null;
}

/** `POST …/mcp-servers/check` (the web's `McpCheckResult`). */
export interface CheckResult {
  reachable: boolean;
  /** The address as it will be kept. */
  url: string;
  name: string | null;
  auth: ServerAuth;
  needsSignInForTools: boolean;
  /** OAuth: whether Otterflo can register with the server's sign-in (false: it needs a key). */
  canSignIn: boolean;
  tools: CheckedTool[] | null;
  message: string | null;
}

const MAX_SERVERS = 200;

const iso = (value: Date | string | null): string | null => (value ? new Date(value).toISOString() : null);

export function checkedTool(tool: ListedTool): CheckedTool {
  const verdict = checkTool(tool);
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: tool.inputSchema,
    annotations: tool.annotations,
    kind: toolKind(tool.annotations),
    startingRule: startingRule(tool.annotations),
    state: verdict.suspicious ? 'suspicious' : 'active',
    reason: verdict.warning,
  };
}

function connectionJson(row: ConnectionRow): ConnectionJson {
  return {
    id: row.id,
    ownerKind: row.owner_kind,
    status: row.status,
    statusMessage: row.status_message,
    handle: row.handle,
    expiresAt: iso(row.expires_at),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

/**
 * Custom plugins (contracts: custom plugins): checking a server, adding one, who sees and manages
 * it, its page, changing it and removing it. Sign-ins and listings are McpConnectionsService's.
 */
@Injectable()
export class McpServersService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly accounts: PluginAccountsService,
    private readonly connections: McpConnectionsService,
    private readonly tools: McpToolsService,
    @Inject(MCP_POLICY_GATE) private readonly gate: McpPolicyGate,
  ) {}

  // --- who sees what ----------------------------------------------------------------------------

  async rows(workspaceId: string): Promise<ServerRow[]> {
    return this.db.query(`SELECT ${SERVER_COLUMNS} FROM ${SERVER_FROM} WHERE s."workspace_id" = $1 ORDER BY lower(s."name"), s."id"`, [workspaceId]);
  }

  async entries(serverIds: readonly string[], manager: EntityManager = this.db.manager): Promise<Map<string, AccessEntry[]>> {
    const map = new Map<string, AccessEntry[]>();
    if (!serverIds.length) return map;
    const rows: Array<{ server_id: string; team_id: string; name: string; root_id: string; is_general: boolean; subpath: string | null }> = await manager.query(
      `SELECT x."server_id", x."team_id", t."name", t."root_id", t."is_general", x."subpath"
         FROM "mcp_server_access" x JOIN "teams" t ON t."id" = x."team_id" WHERE x."server_id" = ANY($1::uuid[])
        ORDER BY t."is_general" DESC, lower(t."name"), x."subpath" NULLS FIRST`,
      [serverIds],
    );
    for (const row of rows) {
      const list = map.get(row.server_id) ?? [];
      list.push({ teamId: row.team_id, name: row.name, rootId: row.root_id, isGeneral: row.is_general, subpath: row.subpath });
      map.set(row.server_id, list);
    }
    return map;
  }

  /**
   * Whether a person sees a server: owners and admins every one; its person an only-me one; whoever
   * added it; members a shared or each-person one its folders reach (General, or a team of theirs),
   * once it is active.
   */
  sees(server: ServerRow, entries: readonly AccessEntry[], reach: Pick<Reach, 'userId' | 'role' | 'teamIds'>): boolean {
    if (reach.role !== 'member' || server.created_by === reach.userId) return true;
    if (server.sharing === 'only_me') return server.owner_user_id === reach.userId;
    if (server.status !== 'active') return false;
    return entries.some((entry) => entry.isGeneral || reach.teamIds.has(entry.teamId));
  }

  /** Owners and admins, and its person for an only-me server, review its tools. */
  reviews(server: ServerRow, reach: Pick<Reach, 'userId' | 'role'>): boolean {
    return reach.role !== 'member' || (server.sharing === 'only_me' && server.owner_user_id === reach.userId);
  }

  /**
   * Who may change and remove it: whoever reviews its tools, and the person who added it while
   * nobody else has signed in to it (the add page creates the server, signs in, then sets its
   * name, sharing and rules).
   */
  manages(server: ServerRow, reach: Pick<Reach, 'userId' | 'role'>, connections: readonly Pick<ConnectionRow, 'user_id' | 'owner_kind'>[]): boolean {
    if (this.reviews(server, reach)) return true;
    if (server.created_by !== reach.userId) return false;
    return connections.every((connection) => connection.user_id === reach.userId || (connection.owner_kind === 'workspace' && server.created_by === reach.userId));
  }

  /** A server the caller can see, with their reach: 404 otherwise. */
  async readable(actor: Actor, serverId: string): Promise<{ server: ServerRow; entries: AccessEntry[]; reach: Reach }> {
    const server = await this.connections.server(serverId);
    if (!server) throw notFound('Custom plugin not found.');
    const membership = await this.access.membership(actor, server.workspace_id).catch(() => {
      throw notFound('Custom plugin not found.');
    });
    const reach = await this.accounts.personReach(server.workspace_id, actor.userId, membership.role as Role);
    const entries = (await this.entries([server.id])).get(server.id) ?? [];
    if (!this.sees(server, entries, reach)) throw notFound('Custom plugin not found.');
    return { server, entries, reach };
  }

  // --- views ------------------------------------------------------------------------------------

  private async json(server: ServerRow, entries: readonly AccessEntry[]): Promise<ServerJson> {
    return {
      id: server.id,
      workspaceId: server.workspace_id,
      name: server.name,
      slug: slugWithId(server.name, server.id),
      url: server.url,
      auth: server.auth,
      keyHeader: server.auth === 'key' ? (server.key_header ?? DEFAULT_KEY_HEADER) : null,
      sharing: server.sharing,
      ownerUserId: server.owner_user_id,
      owner: server.owner_user_id ? { userId: server.owner_user_id, name: server.owner_name ?? '' } : null,
      status: server.status,
      paused: !(await this.gate.isAllowed(server.workspace_id, policyKey(server.id))),
      usedBy: server.sharing === 'only_me' ? null : entries.map((entry) => ({ teamId: entry.teamId, name: entry.name, folder: entry.subpath ? entryPath(entry) : null })),
      createdBy: server.created_by ? { userId: server.created_by, name: server.created_by_name ?? '' } : null,
      createdAt: new Date(server.created_at).toISOString(),
      updatedAt: new Date(server.updated_at).toISOString(),
      toolsRefreshedAt: iso(server.tools_refreshed_at),
    };
  }

  /** The connection agents use for this person: theirs, or the team's for a shared server. */
  private mine(server: ServerRow, connections: readonly ConnectionRow[], userId: string): ConnectionRow | null {
    return (
      connections.find((connection) => (server.sharing === 'shared' ? connection.owner_kind === 'workspace' : connection.owner_kind === 'person' && connection.user_id === userId)) ?? null
    );
  }

  /** How many people an each-person server's folders reach: everyone for General, else the teams' members. */
  private async people(server: ServerRow, entries: readonly AccessEntry[]): Promise<number | null> {
    if (server.sharing === 'only_me') return 1;
    if (server.sharing === 'shared') return null;
    if (entries.some((entry) => entry.isGeneral)) {
      return (await this.db.query(`SELECT count(*)::int AS "n" FROM "workspace_members" WHERE "workspace_id" = $1`, [server.workspace_id]))[0].n as number;
    }
    const teams = [...new Set(entries.map((entry) => entry.teamId))];
    if (!teams.length) return 0;
    return (await this.db.query(`SELECT count(DISTINCT "user_id")::int AS "n" FROM "team_members" WHERE "team_id" = ANY($1::uuid[])`, [teams]))[0].n as number;
  }

  async pageOf(server: ServerRow, entries: readonly AccessEntry[], reach: Reach): Promise<ServerPage> {
    const connections = await this.connections.connections([server.id]);
    const mine = this.mine(server, connections, reach.userId);
    const tools: ToolJson[] = [];
    // One look at the policy for all of its tools, where there is one.
    const held = await this.gate.tools?.(server.workspace_id, policyKey(server.id));
    for (const tool of await this.tools.views(server.id)) {
      const policy = held ? policyOf(held, tool.name) : (await this.gate.apply(server.workspace_id, policyKey(server.id), tool.name, tool.rule)).policy;
      tools.push({ ...tool, rule: ruleUnder(tool, policy), policy });
    }
    return {
      server: await this.json(server, entries),
      myConnection: mine ? connectionJson(mine) : null,
      connections: connections.length,
      people: await this.people(server, entries),
      tools,
      canManage: this.manages(server, reach, connections),
      canReview: this.reviews(server, reach),
      ...(await ruleChangesOf(this.db, { mcpServerId: server.id })),
    };
  }

  /** `GET /v1/workspaces/:id/mcp-servers`: every server the caller sees. */
  async list(actor: Actor, workspaceId: string): Promise<{ servers: ServerListItem[] }> {
    const membership = await this.access.membership(actor, workspaceId);
    const reach = await this.accounts.personReach(membership.workspace.id, actor.userId, membership.role as Role);
    const rows = await this.rows(membership.workspace.id);
    const entries = await this.entries(rows.map((row) => row.id));
    const visible = rows.filter((row) => this.sees(row, entries.get(row.id) ?? [], reach));
    const ids = visible.map((row) => row.id);
    const [counts, connections] = await Promise.all([this.tools.counts(ids), this.connections.connections(ids)]);
    const servers: ServerListItem[] = [];
    for (const server of visible) {
      const own = connections.filter((connection) => connection.server_id === server.id);
      const mine = this.mine(server, own, actor.userId);
      const count = counts.get(server.id) ?? { total: 0, active: 0, review: 0 };
      servers.push({
        ...(await this.json(server, entries.get(server.id) ?? [])),
        toolCount: count.active,
        pendingCount: count.review,
        connected: server.auth === 'none' || mine?.status === 'connected',
        connections: own.length,
      });
    }
    return { servers };
  }

  async get(actor: Actor, serverId: string): Promise<ServerPage> {
    const { server, entries, reach } = await this.readable(actor, serverId);
    return this.pageOf(server, entries, reach);
  }

  // --- check ------------------------------------------------------------------------------------

  /**
   * Check server (P21): whether the address answers as an MCP server, what it calls itself, how it
   * signs in, and its tools when it lists them without a sign-in (or with the key given).
   */
  async check(actor: Actor, workspaceId: string, input: { url?: unknown; auth?: unknown; key?: unknown; keyHeader?: unknown }): Promise<CheckResult> {
    await this.access.membership(actor, workspaceId);
    const url = parseServerUrl(input.url, this.connections.allowPrivate);
    const key = input.key === undefined || input.key === null || input.key === '' ? null : parseKey(input.key);
    const keyHeader = parseKeyHeader(input.keyHeader);
    const base = { url, name: null, canSignIn: false, tools: null, message: null };
    try {
      const listing = await this.connections.listWith(url, key ? keyHeaders(keyHeader, key) : {});
      // It listed without a sign-in: it may still offer one (its tools would then be the same for everyone).
      let auth: ServerAuth = key ? 'key' : 'none';
      let canSignIn = false;
      if (!key && input.auth === 'oauth') {
        const setup = await this.connections.discover(url, null).catch(() => null);
        if (setup) {
          auth = 'oauth';
          canSignIn = !!setup.metadata.registration_endpoint;
        }
      }
      return { ...base, reachable: true, name: listing.serverName, auth, needsSignInForTools: false, canSignIn, tools: listing.tools.map(checkedTool) };
    } catch (error) {
      if (!(error instanceof RemoteError)) throw error;
      if (error.kind === 'refused_address') throw invalid(error.message, { field: 'url', reason: 'private_address' });
      if (error.kind === 'unauthorized' || error.kind === 'forbidden') {
        if (key) return { ...base, reachable: true, auth: 'key', needsSignInForTools: true, message: 'The server refused this key.' };
        const setup = error.kind === 'unauthorized' ? await this.connections.discover(url, error.challenge) : null;
        if (setup) return { ...base, reachable: true, auth: 'oauth', needsSignInForTools: true, canSignIn: !!setup.metadata.registration_endpoint, message: setup.metadata.registration_endpoint ? null : 'This server’s sign-in doesn’t let new apps register. Use a key if it offers one.' };
        return { ...base, reachable: true, auth: 'key', needsSignInForTools: true, message: 'The server asks for a key before it lists its tools.' };
      }
      return { ...base, reachable: false, auth: 'none', needsSignInForTools: false, message: error.message };
    }
  }

  // --- adding -----------------------------------------------------------------------------------

  /** `usedBy` for a shared or each-person server: teams of the workspace; a member only their own (General included). */
  private async usedByOf(workspaceId: string, raw: unknown, reach: Reach): Promise<Array<{ teamId: string; subpath: string | null }>> {
    const usedBy = await this.accounts.parseUsedBy(workspaceId, raw);
    if (reach.role === 'member' && usedBy.some((entry) => !reach.teamIds.has(entry.teamId))) {
      throw forbidden('Pick folders of teams you are in.');
    }
    return usedBy;
  }

  private async replaceUsedBy(manager: EntityManager, serverId: string, usedBy: ReadonlyArray<{ teamId: string; subpath: string | null }>): Promise<void> {
    await manager.query(`DELETE FROM "mcp_server_access" WHERE "server_id" = $1`, [serverId]);
    for (const entry of usedBy) await manager.query(`INSERT INTO "mcp_server_access" ("server_id", "team_id", "subpath") VALUES ($1, $2, $3)`, [serverId, entry.teamId, entry.subpath]);
  }

  private nameTaken(name: string) {
    return conflict(`Another custom plugin here is already called “${name}”. Pick another name.`, { field: 'name', reason: 'name_taken' });
  }

  private isNameClash(error: unknown): boolean {
    const cause = error as { code?: string; constraint?: string; driverError?: { code?: string; constraint?: string } };
    return (cause?.driverError?.code ?? cause?.code) === '23505' && (cause?.driverError?.constraint ?? cause?.constraint) === 'uq_mcp_servers_name';
  }

  /**
   * `POST /v1/workspaces/:id/mcp-servers`: adds a server. Active, or `pending_approval` when the
   * workspace allows only approved plugins and the caller is a member. A server without sign-ins,
   * or one added with a key, lists its tools now: they start on their starting rules, or the rules
   * given (`tools`). A server that signs people in lists them at its first sign-in.
   */
  async add(
    actor: Actor,
    workspaceId: string,
    input: { url?: unknown; name?: unknown; auth?: unknown; key?: unknown; keyHeader?: unknown; sharing?: unknown; usedBy?: unknown; tools?: unknown },
  ): Promise<ServerListItem> {
    const membership = await this.access.membership(actor, workspaceId);
    // It gives agents tools they didn't have, from any server: a person adds it.
    requireSignedIn(actor);
    const ws = membership.workspace.id;
    const role = membership.role as Role;
    const reach = await this.accounts.personReach(ws, actor.userId, role);
    const url = parseServerUrl(input.url, this.connections.allowPrivate);
    const name = parseServerName(input.name);
    if (!SERVER_AUTHS.includes(input.auth as ServerAuth)) throw invalid('auth is none, key or oauth.', { field: 'auth' });
    if (!SERVER_SHARINGS.includes(input.sharing as ServerSharing)) throw invalid('sharing is shared, each_person or only_me.', { field: 'sharing' });
    const auth = input.auth as ServerAuth;
    const sharing = input.sharing as ServerSharing;
    const keyHeader = auth === 'key' ? parseKeyHeader(input.keyHeader) : null;
    const key = auth === 'key' ? parseKey(input.key) : null;
    if (auth !== 'key' && input.key !== undefined) throw invalid('Only a server that signs in with a key takes one.', { field: 'key' });
    let usedBy: Array<{ teamId: string; subpath: string | null }> = [];
    if (sharing === 'only_me') {
      if (input.usedBy !== undefined && !(Array.isArray(input.usedBy) && input.usedBy.length === 0)) throw invalid('Only you use it: leave usedBy out.', { field: 'usedBy' });
    } else {
      usedBy = await this.usedByOf(ws, input.usedBy, reach);
    }
    const rules = parseToolRules(input.tools, 'tools', false);
    const count = (await this.db.query(`SELECT count(*)::int AS "n" FROM "mcp_servers" WHERE "workspace_id" = $1`, [ws]))[0].n as number;
    if (count >= MAX_SERVERS) throw conflict(`A workspace has at most ${MAX_SERVERS} custom plugins.`);
    const status = role === 'member' && (await this.gate.mode(ws)) === 'approved' ? 'pending_approval' : 'active';

    // What the server says before anything is kept: its tools now (no sign-in, or the key), or how it signs in.
    let listing: ListedTool[] | null = null;
    let oauth = null;
    if (auth === 'none' || auth === 'key') {
      try {
        listing = (await this.connections.listWith(url, key ? keyHeaders(keyHeader!, key) : {})).tools;
      } catch (error) {
        if (key) throw this.connections.keyRefusal(error, name);
        if (error instanceof RemoteError && error.kind === 'refused_address') throw invalid(error.message, { field: 'url', reason: 'private_address' });
        if (error instanceof RemoteError && (error.kind === 'unauthorized' || error.kind === 'forbidden')) {
          throw invalid(`${name} asks for a sign-in. Add it with a key or a sign-in.`, { field: 'auth', reason: 'needs_sign_in' });
        }
        throw invalid(error instanceof Error ? error.message : `${name} couldn’t be reached.`, { field: 'url', reason: 'unreachable' });
      }
    } else {
      oauth = await this.connections.discover(url, await this.connections.challengeOf(url));
      if (!oauth) throw invalid(`${name} doesn’t say how to sign in to it. Try it with a key.`, { field: 'auth', reason: 'no_oauth' });
    }

    const owner = sharing === 'only_me' ? actor.userId : null;
    let serverId: string;
    try {
      serverId = await this.db.transaction(async (manager) => {
        const rows: Array<{ id: string }> = await manager.query(
          `INSERT INTO "mcp_servers" ("workspace_id", "name", "url", "auth", "key_header", "sharing", "owner_user_id", "status", "oauth", "created_by", "updated_by")
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10) RETURNING "id"`,
          [ws, name, url, auth, keyHeader, sharing, owner, status, oauth ? JSON.stringify(oauth) : null, actor.userId],
        );
        const id = rows[0]!.id;
        await this.replaceUsedBy(manager, id, usedBy);
        const server = { id, sharing };
        const connectionId = key ? await this.connections.upsertConnection(manager, server, { userId: actor.userId, credentials: { kind: 'key', key }, expiresAt: null, handle: null }) : null;
        if (listing) {
          // What the person adding it saw: its tools start on their starting rules, or the rules they set.
          // A suspicious one they turned on counts as read when they may review its tools.
          const reviewer = role !== 'member' || sharing === 'only_me' ? actor.userId : null;
          await this.tools.applyListing(manager, { serverId: id, connectionId, tools: listing, trusted: true, rules, reviewer });
        }
        return id;
      });
    } catch (error) {
      if (this.isNameClash(error)) throw this.nameTaken(name);
      throw error;
    }
    // Only approved plugins: one an owner or admin adds is approved by adding it (contracts: workspace policy).
    if (status === 'active' && role !== 'member' && (await this.gate.mode(ws)) === 'approved') await this.gate.allow?.(actor, ws, policyKey(serverId));
    const { servers } = await this.list(actor, ws);
    return servers.find((server) => server.id === serverId)!;
  }

  // --- changing ---------------------------------------------------------------------------------

  /** 403 unless the caller may change this server. */
  private async requireManager(actor: Actor, serverId: string) {
    const found = await this.readable(actor, serverId);
    const connections = await this.connections.connections([found.server.id]);
    if (!this.manages(found.server, found.reach, connections)) {
      throw forbidden(found.server.sharing === 'only_me' ? 'Only its person can change this plugin.' : 'Only owners and admins can change this plugin.');
    }
    return { ...found, connections };
  }

  /**
   * `PATCH /v1/mcp-servers/:id`: its name, who uses it, and its tools' rules (null: back to the
   * starting rule). Changing who uses it signs everyone out of it: a person's sign-in never becomes
   * the team's, nor the team's a person's. Someone who reviews its tools turning a waiting tool on
   * reviews it.
   */
  async update(actor: Actor, serverId: string, input: { name?: unknown; sharing?: unknown; usedBy?: unknown; toolRules?: unknown }): Promise<ServerPage> {
    const { server, reach } = await this.requireManager(actor, serverId);
    const name = input.name === undefined ? null : parseServerName(input.name);
    let sharing: ServerSharing = server.sharing;
    if (input.sharing !== undefined) {
      if (!SERVER_SHARINGS.includes(input.sharing as ServerSharing)) throw invalid('sharing is shared, each_person or only_me.', { field: 'sharing' });
      sharing = input.sharing as ServerSharing;
    }
    const sharingChanged = sharing !== server.sharing;
    // Whose plugin it is, and with whose sign-in agents use it, is for a person to change.
    if (sharingChanged) requireSignedIn(actor);
    let usedBy: Array<{ teamId: string; subpath: string | null }> | null = null;
    if (sharing === 'only_me') {
      if (input.usedBy !== undefined && !(Array.isArray(input.usedBy) && input.usedBy.length === 0)) throw invalid('Only one person uses it: leave usedBy out.', { field: 'usedBy' });
      if (sharingChanged) usedBy = [];
    } else if (input.usedBy !== undefined || server.sharing === 'only_me') {
      usedBy = await this.usedByOf(server.workspace_id, input.usedBy, reach);
    }
    const rules = parseToolRules(input.toolRules, 'toolRules', true);
    const owner = sharing === 'only_me' ? (server.owner_user_id ?? actor.userId) : null;
    const reviews = this.reviews({ ...server, sharing, owner_user_id: owner }, reach);
    let current: boolean;
    try {
      current = await this.db.transaction(async (manager) => {
        const now = await this.connections.server(server.id, manager, true);
        if (now?.sharing !== server.sharing || now.owner_user_id !== server.owner_user_id) return false;
        if (!isSignedIn(actor) && (await this.givesMore(manager, server.id, usedBy, rules, reviews))) requireSignedIn(actor);
        await manager.query(
          `UPDATE "mcp_servers" SET "name" = COALESCE($2, "name"), "sharing" = $3, "owner_user_id" = $4, "updated_by" = $5, "updated_at" = now() WHERE "id" = $1`,
          [server.id, name, sharing, owner, actor.userId],
        );
        if (usedBy) await this.replaceUsedBy(manager, server.id, usedBy);
        if (sharingChanged) {
          // Only me's person keeps their own sign-in, and each person keeps theirs; any other change starts over.
          const keep = server.sharing !== 'shared' && sharing !== 'shared';
          if (!keep) await manager.query(`DELETE FROM "mcp_server_connections" WHERE "server_id" = $1`, [server.id]);
          else if (sharing === 'only_me') {
            await manager.query(`DELETE FROM "mcp_server_connections" WHERE "server_id" = $1 AND "user_id" IS DISTINCT FROM $2`, [server.id, server.owner_user_id ?? actor.userId]);
          }
          await this.tools.settleSeenBy(manager, server.id);
          await this.cancelWaiting(manager, server.id, 'Who uses this plugin changed, so this no longer applies.');
        }
        if (rules.size) {
          await this.changingRules(manager, server, actor.userId, async () => {
            await this.tools.setRules(manager, server.id, rules);
            const turnedOn = reviews ? [...rules].filter(([, rule]) => rule !== null && rule !== 'off').map(([tool]) => tool) : [];
            if (!turnedOn.length) return;
            await manager.query(
              `UPDATE "mcp_server_tools" SET "state" = 'active', "reviewed_by" = $3, "reviewed_at" = now() WHERE "server_id" = $1 AND "name" = ANY($2::text[]) AND "state" <> 'active'`,
              [server.id, turnedOn, actor.userId],
            );
          });
        }
        return true;
      });
    } catch (error) {
      if (this.isNameClash(error)) throw this.nameTaken(name ?? server.name);
      throw error;
    }
    // It became someone else's, or the team's, meanwhile: answered as if it was asked now.
    return current ? this.get(actor, server.id) : this.update(actor, serverId, input);
  }

  /** A change of its tools' rules, its row held, with a line for each rule that changed (contracts/plugins.md, "What changed"). */
  private async changingRules(manager: EntityManager, server: Pick<ServerRow, 'id' | 'workspace_id'>, userId: string, change: () => Promise<void>): Promise<void> {
    await this.tools.hold(manager, server.id);
    const before = await this.tools.rows(server.id, manager);
    await change();
    const policy = (await this.gate.tools?.(server.workspace_id, policyKey(server.id), manager)) ?? {};
    const changes = toolRuleChanges(before, await this.tools.rows(server.id, manager), { before: policy, after: policy });
    await recordRuleChanges(
      manager,
      server.workspace_id,
      changes.map((one) => ({ ...one, mcpServerId: server.id })),
      { userId },
    );
  }

  /** Whether new teams or rules let agents do more with a plugin than they may now, its row held (contracts/plugins.md, "With an API key"). */
  private async givesMore(
    manager: EntityManager,
    serverId: string,
    usedBy: ReadonlyArray<{ teamId: string; subpath: string | null }> | null,
    rules: ReadonlyMap<string, PluginRule | null>,
    reviews: boolean,
  ): Promise<boolean> {
    if (usedBy && widerUse((await this.entries([serverId], manager)).get(serverId) ?? [], usedBy)) return true;
    const tools = rules.size ? await this.tools.rows(serverId, manager, true) : [];
    return tools.some((tool) => {
      const rule = rules.get(tool.name);
      if (rule === undefined) return false;
      // Turning on a tool that waits for a review reviews it.
      return looserTool(tool, { ...tool, rule, state: reviews && rule && rule !== 'off' ? 'active' : tool.state });
    });
  }

  /** `DELETE /v1/mcp-servers/:id`: removes it, its sign-ins and its tools; cards waiting on it are canceled. */
  async remove(actor: Actor, serverId: string): Promise<{ deleted: true }> {
    const { server } = await this.requireManager(actor, serverId);
    await this.db.transaction(async (manager) => {
      // Its row before its cards, as a change takes them: the two never block each other.
      await this.connections.server(server.id, manager, true);
      await this.cancelWaiting(manager, server.id, 'The plugin was removed, so this no longer applies.');
      await manager.query(`DELETE FROM "mcp_servers" WHERE "id" = $1`, [server.id]);
    });
    return { deleted: true };
  }

  /** Cancels a server's pending write cards (their calls never run). */
  async cancelWaiting(manager: EntityManager, serverId: string, why: string): Promise<void> {
    await manager.query(
      `UPDATE "approvals" SET "status" = 'canceled', "decided_at" = now(), "message" = $2
        WHERE "status" = 'pending' AND "plugin" IS NOT NULL AND "plugin"->'mcp'->>'serverId' = $1`,
      [serverId, why],
    );
    await manager.query(`UPDATE "plugin_calls" SET "outcome" = 'canceled', "finished_at" = now() WHERE "mcp_server_id" = $1 AND "outcome" = 'waiting'`, [serverId]);
  }

  /** `POST /v1/mcp-servers/:id/tools/review`: the named tools take their rules and are active (owners and admins). */
  async review(actor: Actor, serverId: string, input: { tools?: unknown }): Promise<ServerPage> {
    const { server, reach } = await this.readable(actor, serverId);
    if (!this.reviews(server, reach)) throw forbidden('Only owners and admins review a plugin’s tools.');
    // Reading what a tool says it does is what a review is for, so a person does it.
    requireSignedIn(actor);
    const rules = parseToolRules(input.tools, 'tools', false);
    if (!rules.size) throw invalid('Name the tools to review, each with its rule.', { field: 'tools' });
    await this.db.transaction((manager) => this.changingRules(manager, server, actor.userId, () => this.tools.review(manager, server.id, rules, actor.userId)));
    return this.get(actor, server.id);
  }

  /**
   * Approves or declines a member's server when the workspace allows only approved plugins (owners
   * and admins). The policy module's approval calls `setApproval` too.
   */
  async decide(actor: Actor, serverId: string, decision: unknown): Promise<ServerPage> {
    const { server, reach } = await this.readable(actor, serverId);
    if (reach.role === 'member') throw forbidden('Only owners and admins approve plugins.');
    requireSignedIn(actor);
    if (decision !== 'approve' && decision !== 'decline') throw invalid('decision is approve or decline.', { field: 'decision' });
    await this.setApproval(server.id, decision === 'approve' ? 'active' : 'declined', actor.userId);
    // Approving it allows it in the workspace's policy too, so it isn't paused there.
    if (decision === 'approve') await this.gate.allow?.(actor, server.workspace_id, policyKey(server.id));
    return this.get(actor, server.id);
  }

  async setApproval(serverId: string, status: 'active' | 'declined', by: string | null): Promise<void> {
    await this.db.query(`UPDATE "mcp_servers" SET "status" = $2, "decided_by" = $3, "decided_at" = now(), "updated_at" = now() WHERE "id" = $1`, [serverId, status, by]);
  }

  // --- sign-ins ---------------------------------------------------------------------------------

  /**
   * `POST /v1/mcp-servers/:id/connect`: a sign-in's address (OAuth: open it in a new tab), or a
   * key's connection made now. Shared: the workspace's one (owners, admins, or who added it);
   * otherwise the caller's own.
   */
  async connect(actor: Actor, serverId: string, input: { key?: unknown }): Promise<{ url: string | null; signInId: string | null; connection: ConnectionJson | null }> {
    const { server, reach } = await this.readable(actor, serverId);
    this.connections.assertMayConnect(server, reach.role, actor.userId);
    // A sign-in is what agents call its tools with: a person gives it.
    requireSignedIn(actor);
    if (server.status !== 'active') throw conflict(server.status === 'pending_approval' ? 'This plugin waits for an owner or admin to approve it.' : 'This plugin was declined.', { reason: server.status });
    if (!(await this.gate.isAllowed(server.workspace_id, policyKey(server.id)))) throw conflict('Your workspace’s policy doesn’t allow this plugin now.', { reason: 'policy' });
    if (server.auth === 'none') {
      if (input.key !== undefined) throw invalid('This server signs nobody in.', { field: 'key' });
      return { url: null, signInId: null, connection: null };
    }
    if (server.auth === 'key') {
      const key = parseKey(input.key);
      const id = await this.connections.connectWithKey(actor, server, key);
      const row = (await this.connections.connections([server.id])).find((connection) => connection.id === id)!;
      return { url: null, signInId: null, connection: connectionJson(row) };
    }
    if (input.key !== undefined) throw invalid('This server signs people in at its own page, not with a key.', { field: 'key' });
    const begun = await this.connections.beginForServer(server, actor.userId);
    return { url: begun.url, signInId: begun.signInId, connection: null };
  }

  /** `DELETE /v1/mcp-servers/:id/connection`: signs the caller out (a shared server's: owners and admins, or who added it). */
  async disconnect(actor: Actor, serverId: string): Promise<{ disconnected: boolean }> {
    const { server, reach } = await this.readable(actor, serverId);
    if (server.sharing === 'shared' && reach.role === 'member' && server.created_by !== actor.userId) throw forbidden('Only owners and admins sign the team out of this plugin.');
    return { disconnected: await this.connections.disconnect(server, actor.userId) };
  }

  /** `POST /v1/mcp-servers/:id/refresh`: lists its tools again now, with every connection. */
  async refresh(actor: Actor, serverId: string): Promise<ServerPage> {
    const { server, entries, reach } = await this.readable(actor, serverId);
    if (server.status !== 'active') throw conflict('This plugin isn’t active.', { reason: server.status });
    // The caller's own connection first, so a refusal of theirs says so.
    const mine = server.auth === 'none' ? null : await this.connections.connectionFor(server, actor.userId);
    if (server.auth !== 'none' && !mine && reach.role === 'member') throw conflict(`Sign in to ${server.name} first.`, { reason: 'not_connected' });
    try {
      await this.connections.refreshServer(server.id);
    } catch (error) {
      if (error instanceof ConnectionProblem) throw conflict(error.message, { reason: error.kind });
      throw error;
    }
    const fresh = (await this.connections.server(server.id))!;
    return this.pageOf(fresh, entries, reach);
  }

  /** The actions of a server (recent agent calls), newest first. Never their input or output. */
  async actions(actor: Actor, serverId: string, query: { limit?: number; before?: string }): Promise<Array<Record<string, unknown>>> {
    const { server, reach } = await this.readable(actor, serverId);
    const limit = Math.min(Math.max(Number(query.limit) || 20, 1), 100);
    const before = query.before && isUuid(query.before) ? query.before : null;
    const rows: Array<Record<string, unknown> & { created_at: Date }> = await this.db.query(
      `SELECT c.*, u."name" AS "person_name", d."name" AS "decided_by_name", r."name" AS "routine_name", a."requested_for" AS "waiting_for", w."name" AS "waiting_for_name"
         FROM "plugin_calls" c
         LEFT JOIN "users" u ON u."id" = c."user_id"
         LEFT JOIN "users" d ON d."id" = c."decided_by"
         LEFT JOIN "routines" r ON r."id" = c."routine_id"
         LEFT JOIN "approvals" a ON a."id" = c."approval_id"
         LEFT JOIN "users" w ON w."id" = a."requested_for"
        WHERE c."mcp_server_id" = $1 AND ($2::uuid IS NULL OR c."created_at" < (SELECT "created_at" FROM "plugin_calls" WHERE "id" = $2))
        ORDER BY c."created_at" DESC LIMIT $3`,
      [server.id, before, limit],
    );
    // Where each was made, only to who can open that chat, task or routine.
    const shown = await openPlaces((sql, params) => this.db.query(sql, params), reach, rows.map(whereOf));
    return rows.map((row) => ({
      id: row.id,
      summary: row.summary,
      tool: row.api,
      ability: row.ability,
      writes: row.writes,
      agent: row.agent,
      person: { userId: row.user_id, name: row.person_name ?? '' },
      where: shown(whereOf(row)),
      outcome: row.outcome,
      decidedBy: row.decided_by ? { userId: row.decided_by, name: row.decided_by_name ?? '' } : null,
      waitingFor: row.outcome === 'waiting' && row.waiting_for ? { userId: row.waiting_for, name: row.waiting_for_name ?? '' } : null,
      approvalId: row.approval_id,
      runId: row.run_id,
      items: row.items,
      errorCode: row.error_code,
      at: new Date(row.created_at).toISOString(),
    }));
  }
}
