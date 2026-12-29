import { Injectable, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { isUuid } from '../../common/lib/ids.js';
import type { PolicyTool } from '../../plugin-policy/lib/policy.js';
import { type PolicyKeySource, PluginPolicyService, type PolicyRequest, type PolicySourceApp, type PolicyToolsChange } from '../../plugin-policy/services/plugin-policy.service.js';
import { abilityOf, abilityTakes, type AccountRules } from '../lib/abilities.js';
import type { ConnectApi } from '../lib/connect-client.js';
import { MAIL_APIS } from '../lib/mail/mail-client.js';
import { accountRuleChanges, recordRuleChanges } from '../lib/rule-log.js';
import { ConnectService } from './connect.service.js';
import { providerName } from './plugin-accounts.service.js';
import { isOpenRequest, PluginRequestsService } from './plugin-requests.service.js';

/** A tool as the policy names it, with the rules its ability takes. */
const policyToolOf = (api: Pick<ConnectApi, 'api' | 'title' | 'ability' | 'writes'>): PolicyTool => ({ api: api.api, title: api.title, takes: abilityTakes(abilityOf(api)), ability: abilityOf(api) });

/**
 * The catalog's providers as policy keys (contracts/plugins.md, "Workspace policy"): their accounts,
 * the teams that use them, their tools (the connect service's, or this server's mail client's) and
 * members' requests to connect one.
 */
@Injectable()
export class CatalogPolicySource implements PolicyKeySource, OnModuleInit {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly policy: PluginPolicyService,
    private readonly connect: ConnectService,
    private readonly requestsService: PluginRequestsService,
  ) {}

  onModuleInit(): void {
    this.policy.register(this);
  }

  owns(key: string): boolean {
    return !key.startsWith('mcp:');
  }

  async inUse(workspaceId: string): Promise<string[]> {
    const rows: Array<{ provider: string }> = await this.db.query(
      `SELECT DISTINCT "provider" FROM "plugin_accounts" WHERE "workspace_id" = $1 AND "status" <> 'disconnected'`,
      [workspaceId],
    );
    return rows.map((row) => row.provider);
  }

  async apps(workspaceId: string, keys: readonly string[]): Promise<PolicySourceApp[]> {
    const counts: Array<{ provider: string; accounts: number }> = await this.db.query(
      `SELECT "provider", count(*)::int AS "accounts" FROM "plugin_accounts" WHERE "workspace_id" = $1 AND "status" <> 'disconnected' AND "provider" = ANY($2::text[]) GROUP BY "provider"`,
      [workspaceId, keys],
    );
    // The teams a workspace account names, and those that use the provider each person's way.
    const teams: Array<{ provider: string; name: string }> = await this.db.query(
      `SELECT DISTINCT x."provider", x."name", x."is_general" FROM (
         SELECT a."provider", t."name", t."is_general" FROM "plugin_accounts" a
           JOIN "plugin_account_access" pa ON pa."account_id" = a."id" JOIN "teams" t ON t."id" = pa."team_id"
          WHERE a."workspace_id" = $1 AND a."status" <> 'disconnected' AND a."provider" = ANY($2::text[])
         UNION SELECT tp."provider", t."name", t."is_general" FROM "team_plugins" tp JOIN "teams" t ON t."id" = tp."team_id"
          WHERE tp."workspace_id" = $1 AND tp."mode" = 'each_person' AND tp."provider" = ANY($2::text[])
       ) x ORDER BY x."is_general" DESC, x."name"`,
      [workspaceId, keys],
    );
    return keys.map((key) => ({
      key,
      name: providerName(key),
      kind: 'app' as const,
      accounts: counts.find((row) => row.provider === key)?.accounts ?? 0,
      teams: teams.filter((row) => row.provider === key).map((row) => row.name),
    }));
  }

  async describe(workspaceId: string, key: string): Promise<{ name: string; kind: 'app'; tools: PolicyTool[] | null } | null> {
    if (key === 'imap') return { name: providerName(key), kind: 'app', tools: MAIL_APIS.map((api) => policyToolOf({ api: api.sku, title: api.title, ability: api.ability, writes: api.writes ? 'always' : 'never' })) };
    if (await this.connect.block()) return { name: providerName(key), kind: 'app', tools: null };
    try {
      const [providers, apis] = await Promise.all([this.connect.client.providers(workspaceId), this.connect.client.apis(workspaceId, { provider: key })]);
      if (!providers.some((provider) => provider.id === key)) return null;
      return { name: providerName(key), kind: 'app', tools: apis.filter((api) => api.provider === key).map(policyToolOf) };
    } catch {
      // Out of reach: the shapes are still checked, the tools' ids not.
      return { name: providerName(key), kind: 'app', tools: null };
    }
  }

  async requests(actor: Actor, workspaceId: string): Promise<PolicyRequest[]> {
    return (await this.requestsService.visible(actor, workspaceId, { manager: true })).filter(isOpenRequest).map((request) => ({ ...request, key: request.provider }));
  }

  async requestKey(actor: Actor, workspaceId: string, requestId: string): Promise<string | null> {
    if (!isUuid(requestId)) return null;
    const found = (await this.requestsService.visible(actor, workspaceId, { manager: true })).find((request) => request.id === requestId);
    return found ? found.provider : null;
  }

  /**
   * What an app's new locks and floors changed for each of its accounts ("What changed"), each held
   * so a save of its own rules at the same moment comes before it or after it. Which rule a tool has
   * is its ability's to say: without the app's tools, only the policy itself knows.
   */
  async toolsChanged(manager: EntityManager, { workspaceId, key, before, after, tools, userId }: PolicyToolsChange): Promise<void> {
    const known = (tools ?? []).flatMap(({ api, title, ability }) => (ability ? [{ api, title, ability }] : []));
    if (!known.length) return;
    const accounts: Array<AccountRules & { id: string }> = await manager.query(
      `SELECT "id", "rules", "api_rules" FROM "plugin_accounts" WHERE "workspace_id" = $1 AND "provider" = $2 ORDER BY "id" FOR SHARE`,
      [workspaceId, key],
    );
    const lines = accounts.flatMap((account) => accountRuleChanges(key, { ...account, policy: before }, { ...account, policy: after }, known).map((change) => ({ ...change, accountId: account.id })));
    await recordRuleChanges(manager, workspaceId, lines, { userId, policy: true });
  }
}
