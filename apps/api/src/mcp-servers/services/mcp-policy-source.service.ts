import { Injectable, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { PLUGIN_RULES } from '../../plugins/lib/abilities.js';
import { recordRuleChanges } from '../../plugins/lib/rule-log.js';
import type { PolicyTool } from '../../plugin-policy/lib/policy.js';
import { type PolicyKeySource, PluginPolicyService, type PolicyRequest, type PolicySourceApp, type PolicyToolsChange } from '../../plugin-policy/services/plugin-policy.service.js';
import { policyKey } from '../lib/policy-gate.js';
import { toolRuleChanges } from '../lib/tools.js';
import { McpServersService } from './mcp-servers.service.js';
import { McpToolsService } from './mcp-tools.service.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idOf = (key: string): string | null => {
  const id = key.startsWith('mcp:') ? key.slice(4) : '';
  return UUID.test(id) ? id : null;
};

/**
 * Custom plugins on the workspace's policy page (contracts: workspace policy): their keys are
 * `mcp:<serverId>`. Servers in use (active) stay allowed when the workspace switches to only
 * approved plugins; a member's server that waits for approval is a request under "Asked for", and
 * approving it there makes it active.
 */
@Injectable()
export class McpPolicySource implements PolicyKeySource, OnModuleInit {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly policy: PluginPolicyService,
    private readonly servers: McpServersService,
    private readonly tools: McpToolsService,
  ) {}

  onModuleInit(): void {
    this.policy.register(this);
  }

  owns(key: string): boolean {
    return key.startsWith('mcp:');
  }

  async inUse(workspaceId: string): Promise<string[]> {
    const rows: Array<{ id: string }> = await this.db.query(`SELECT "id" FROM "mcp_servers" WHERE "workspace_id" = $1 AND "status" = 'active'`, [workspaceId]);
    return rows.map((row) => policyKey(row.id));
  }

  async apps(workspaceId: string, keys: readonly string[]): Promise<PolicySourceApp[]> {
    const ids = keys.map(idOf).filter((id): id is string => id !== null);
    if (!ids.length) return [];
    const rows: Array<{ id: string; name: string; connections: number }> = await this.db.query(
      `SELECT s."id", s."name", (SELECT count(*)::int FROM "mcp_server_connections" c WHERE c."server_id" = s."id") AS "connections"
         FROM "mcp_servers" s WHERE s."workspace_id" = $1 AND s."id" = ANY($2::uuid[]) AND s."status" <> 'declined'`,
      [workspaceId, ids],
    );
    const teams: Array<{ server_id: string; name: string }> = await this.db.query(
      `SELECT DISTINCT a."server_id", t."name", t."is_general" FROM "mcp_server_access" a JOIN "teams" t ON t."id" = a."team_id"
        WHERE a."server_id" = ANY($1::uuid[]) ORDER BY t."is_general" DESC, t."name"`,
      [ids],
    );
    return rows.map((row) => ({
      key: policyKey(row.id),
      name: row.name,
      kind: 'custom' as const,
      accounts: row.connections,
      teams: teams.filter((team) => team.server_id === row.id).map((team) => team.name),
    }));
  }

  async describe(workspaceId: string, key: string): Promise<{ name: string; kind: 'custom'; tools: PolicyTool[] | null } | null> {
    const id = idOf(key);
    if (!id) return null;
    const rows: Array<{ name: string }> = await this.db.query(`SELECT "name" FROM "mcp_servers" WHERE "workspace_id" = $1 AND "id" = $2`, [workspaceId, id]);
    if (!rows[0]) return null;
    const tools: Array<{ name: string; title: string | null }> = await this.db.query(`SELECT "name", "title" FROM "mcp_server_tools" WHERE "server_id" = $1 ORDER BY "name"`, [id]);
    return { name: rows[0].name, kind: 'custom', tools: tools.map((tool) => ({ api: tool.name, title: tool.title || tool.name, takes: [...PLUGIN_RULES] })) };
  }

  /** Members' servers waiting for approval, shaped like the catalog's requests ("Asked for"). */
  async requests(_actor: Actor, workspaceId: string): Promise<PolicyRequest[]> {
    const rows: Array<{ id: string; name: string; created_at: Date; created_by: string | null; creator: string | null }> = await this.db.query(
      `SELECT s."id", s."name", s."created_at", s."created_by", u."name" AS "creator"
         FROM "mcp_servers" s LEFT JOIN "users" u ON u."id" = s."created_by"
        WHERE s."workspace_id" = $1 AND s."status" = 'pending_approval' ORDER BY s."created_at"`,
      [workspaceId],
    );
    return rows.map((row) => ({
      id: row.id,
      key: policyKey(row.id),
      provider: policyKey(row.id),
      providerName: row.name,
      group: 'more',
      kind: 'custom',
      requestedBy: { userId: row.created_by, name: row.creator ?? '' },
      team: null,
      reason: null,
      createdAt: new Date(row.created_at).toISOString(),
    }));
  }

  async requestKey(_actor: Actor, workspaceId: string, requestId: string): Promise<string | null> {
    if (!UUID.test(requestId)) return null;
    const rows: Array<{ id: string }> = await this.db.query(
      `SELECT "id" FROM "mcp_servers" WHERE "workspace_id" = $1 AND "id" = $2 AND "status" = 'pending_approval'`,
      [workspaceId, requestId],
    );
    return rows[0] ? policyKey(rows[0].id) : null;
  }

  /** Approved on the policy page: the server goes active (its key is allowed already). */
  async approved(actor: Actor, _workspaceId: string, key: string): Promise<void> {
    const id = idOf(key);
    if (id) await this.servers.setApproval(id, 'active', actor.userId);
  }

  /** What a plugin's new locks and floors changed for its tools ("What changed"), its row held, so a save of its own rules at the same moment comes before it or after it. */
  async toolsChanged(manager: EntityManager, { workspaceId, key, before, after, userId }: PolicyToolsChange): Promise<void> {
    const id = idOf(key);
    if (!id) return;
    await this.tools.hold(manager, id);
    const rows = await this.tools.rows(id, manager);
    const lines = toolRuleChanges(rows, rows, { before, after }).map((change) => ({ ...change, mcpServerId: id }));
    await recordRuleChanges(manager, workspaceId, lines, { userId, policy: true });
  }
}
