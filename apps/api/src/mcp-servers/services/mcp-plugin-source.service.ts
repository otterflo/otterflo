import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { customPluginUrl } from '../../common/lib/app-links.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { ToolError } from '../../mcp/lib/paths.js';
import type { PluginRule } from '../../plugins/lib/abilities.js';
import { CustomPluginError } from '../../plugins/lib/custom-plugin-error.js';
import { type McpPluginServer, type McpPluginSource, type McpPluginTool, PluginCallsService } from '../../plugins/services/plugin-calls.service.js';
import { entriesReach, type Reach } from '../../plugins/services/plugin-accounts.service.js';
import type { RunPluginScope } from '../../runs/services/run-storage.service.js';
import { type McpPolicyGate, MCP_POLICY_GATE, policyKey } from '../lib/policy-gate.js';
import type { ServerRow } from '../lib/servers.js';
import { ruleUnder, toolKind } from '../lib/tools.js';
import { ConnectionProblem, McpConnectionsService, SERVER_COLUMNS, SERVER_FROM } from './mcp-connections.service.js';
import { McpServersService } from './mcp-servers.service.js';
import { McpToolsService } from './mcp-tools.service.js';

/**
 * Custom plugins in the agent tools (contracts: custom plugins, "Agents"): which servers a run (or a
 * key's client) can use, with its person's connection, and their calls. Registered on
 * PluginCallsService, which applies the rules, cards and actions exactly as it does for accounts.
 */
@Injectable()
export class McpPluginSourceService implements McpPluginSource, OnModuleInit {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @InjectEnv() private readonly env: Env,
    private readonly calls: PluginCallsService,
    private readonly servers: McpServersService,
    private readonly connections: McpConnectionsService,
    private readonly tools: McpToolsService,
    @Inject(MCP_POLICY_GATE) private readonly gate: McpPolicyGate,
  ) {}

  onModuleInit(): void {
    this.calls.mcp = this;
  }

  /**
   * Whether a caller reaches a server: an only-me server its person (in a task run, only while the
   * task's team is that person alone); a shared or each-person one through its folders, as a
   * workspace account's entries reach (a task run by its task's folder).
   */
  private reaches(server: ServerRow, entries: Parameters<typeof entriesReach>[0], reach: Reach, task: RunPluginScope | null): boolean {
    if (server.sharing === 'only_me') return server.owner_user_id === reach.userId && (reach.kind !== 'task' || task?.shared === false);
    return entriesReach(entries, reach);
  }

  async usable(input: { workspaceId: string; userId: string; reach: Reach; task: RunPluginScope | null }): Promise<McpPluginServer[]> {
    const rows: ServerRow[] = await this.db.query(`SELECT ${SERVER_COLUMNS} FROM ${SERVER_FROM} WHERE s."workspace_id" = $1 AND s."status" = 'active' ORDER BY lower(s."name")`, [input.workspaceId]);
    if (!rows.length) return [];
    const entries = await this.servers.entries(rows.map((row) => row.id));
    const reached: ServerRow[] = [];
    for (const row of rows) {
      if (!this.reaches(row, entries.get(row.id) ?? [], input.reach, input.task)) continue;
      // Not allowed by the workspace's policy: paused, never offered.
      if (!(await this.gate.isAllowed(row.workspace_id, policyKey(row.id)))) continue;
      reached.push(row);
    }
    if (!reached.length) return [];
    const ids = reached.map((row) => row.id);
    const [tools, connections, slugs] = await Promise.all([
      this.tools.viewsOf(ids),
      this.connections.connections(ids),
      this.db.query(`SELECT "slug" FROM "workspaces" WHERE "id" = $1`, [input.workspaceId]) as Promise<Array<{ slug: string }>>,
    ]);
    const slug = slugs[0]?.slug ?? null;
    return reached.map((server) => {
      const mine = connections.find(
        (connection) => connection.server_id === server.id && (server.sharing === 'shared' ? connection.owner_kind === 'workspace' : connection.owner_kind === 'person' && connection.user_id === input.userId),
      );
      return {
        id: server.id,
        workspaceId: server.workspace_id,
        name: server.name,
        sharing: server.sharing,
        auth: server.auth,
        connected: server.auth === 'none' || mine?.status === 'connected',
        url: slug ? customPluginUrl(this.env.WEB_URL, slug, server) : null,
        tools: (tools.get(server.id) ?? []).map((tool) => ({
          name: tool.name,
          title: tool.title,
          description: tool.description,
          inputSchema: tool.inputSchema,
          kind: toolKind(tool.annotations),
          rule: tool.rule,
          ruleSet: tool.ruleSet,
          state: tool.state,
        })),
      };
    });
  }

  async policyRule(workspaceId: string, serverId: string, tool: Pick<McpPluginTool, 'name' | 'state' | 'rule'>): Promise<PluginRule> {
    return ruleUnder(tool, (await this.gate.apply(workspaceId, policyKey(serverId), tool.name, tool.rule)).policy);
  }

  /** Calls a tool with the person's connection (the shared one, or none); a refused sign-in says who must sign in again. */
  async call(serverId: string, userId: string, tool: string, input: Record<string, unknown>, signal?: AbortSignal) {
    const server = await this.connections.server(serverId);
    if (!server || server.status !== 'active') throw new CustomPluginError('not_found', 'This custom plugin is no longer there.');
    const connection = server.auth === 'none' ? null : await this.connections.connectionFor(server, userId);
    if (server.auth !== 'none' && (!connection || connection.status !== 'connected')) {
      throw new CustomPluginError('account_needs_reconnect', `Nobody is signed in to ${server.name} for this run. Sign in to it in Plugins.`);
    }
    try {
      const result = await this.connections.call(server, connection, tool, input, signal);
      return { isError: result.isError === true, content: Array.isArray(result.content) ? result.content : [], ...(result.structuredContent !== undefined ? { structuredContent: result.structuredContent } : {}) };
    } catch (error) {
      if (error instanceof ConnectionProblem && error.kind === 'needs_sign_in') {
        const who = server.sharing === 'shared' ? 'An owner or admin needs to' : 'The person you work for needs to';
        throw new CustomPluginError('account_needs_reconnect', `${error.message} ${who} sign in to ${server.name} again in Plugins. The call did not run.`);
      }
      if (error instanceof ConnectionProblem && error.kind !== 'unanswered') throw new CustomPluginError('plugin_unreachable', `${error.message} The call did not run. Try again shortly.`);
      if (error instanceof ConnectionProblem) throw new CustomPluginError('server_error', `${error.message} Try again shortly.`);
      // From before the tool was called: the call itself ends in one of the above.
      throw new CustomPluginError('failed', `${server.name} couldn’t run ${tool}: ${error instanceof Error ? error.message.slice(0, 300) : 'it failed'}.`);
    }
  }
}
