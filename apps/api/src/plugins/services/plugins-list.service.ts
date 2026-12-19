import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { CloudService } from '../../cloud/services/cloud.service.js';
import { type GithubProviderId, resolveGithubProvider } from '../../github/lib/github-provider.js';
import { ruleForTool } from '../../tool-rules/lib/tool-catalog.js';
import type { ToolRuleValue } from '../../tool-rules/entities/tool-rule.entity.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { groupOf, groupOrder, PLUGIN_GROUPS, type PluginGroup } from '../lib/abilities.js';
import { type AbilityCounts, countsOf, DATABASE_COUNTS, GITHUB_COUNTS } from '../lib/catalog-counts.js';
import type { ConnectApi, ConnectProvider } from '../lib/connect-client.js';
import { countsAsConnected } from '../lib/marketplace.js';
import { MAIL_APIS } from '../lib/mail/mail-client.js';
import { eventsFor } from '../../routines/lib/plugin-triggers.js';
import { ConnectService } from './connect.service.js';
import { MailClientService } from './mail-client.service.js';
import { PluginAccountsService, type PluginView, providerName } from './plugin-accounts.service.js';

/** A row of W120 for GitHub or a database (accounts use PluginView). */
interface OtherPlugin {
  kind: 'github' | 'database';
  id: string;
  provider: string;
  providerName: string;
  group: PluginGroup;
  name: string;
  owner: { kind: 'workspace' };
  usedBy: Array<{ teamId: string; name: string; folder: string | null }> | null;
  status: string;
  statusMessage: string | null;
  rules: { reads: 'allowed'; changes: { ability: string; label: string; rule: ToolRuleValue } | null; readOnly: boolean };
  detail: Record<string, unknown>;
  /** `cloud` for GitHub through Otterflo Cloud's App. */
  via: 'direct' | 'cloud';
  createdBy: { userId: string; name: string } | null;
  createdAt: string;
  lastUsedAt: string | null;
}

export type CatalogReason = 'not_linked' | 'service_off' | 'plan_limit' | 'in_review' | 'cloud_unreachable' | 'github_not_set_up' | 'off';

export interface CatalogEntry {
  kind: 'account' | 'github' | 'database';
  provider: string;
  name: string;
  group: PluginGroup;
  via: 'cloud' | 'direct';
  available: boolean;
  reason: CatalogReason | null;
  authMethods: string[];
  connected: number;
  /** How many of its APIs read and change, and its triggers: the home's cards. Null when the connect service can't be asked. */
  counts: AbilityCounts | null;
}

/** The connect service's auth methods this server connects with, in Otterflo's words; any other is left out. */
const METHOD: Record<string, string> = { oauth2: 'oauth', api_key: 'api_key', credentials: 'credentials' };

/**
 * What W132 shows gray when the server can't ask the connect service (not linked, `plugins` off,
 * out of reach): the providers the connect service offers, as it connects them.
 */
const KNOWN_PROVIDERS: Array<{ id: string; authMethods: string[] }> = [{ id: 'notion', authMethods: ['oauth2'] }];

/** A provider's group: W120's table, else the one the connect service gives, else More. */
const groupFor = (provider: string, given: string | null): PluginGroup => {
  const known = groupOf(provider);
  if (known !== 'more' || !given) return known;
  return PLUGIN_GROUPS.some((group) => group.id === given) ? (given as PluginGroup) : 'more';
};

/**
 * The umbrella list and the catalog (contracts/plugins.md, "The plugin list", "The catalog"):
 * every plugin a person can see, by group, and what can be connected here.
 */
@Injectable()
export class PluginsListService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly accounts: PluginAccountsService,
    private readonly connect: ConnectService,
    private readonly cloud: CloudService,
    private readonly mail: MailClientService,
    @InjectEnv() private readonly env: Env,
  ) {}

  /**
   * GitHub on this server (contracts/github.md, "Providers"): the provider GITHUB_PROVIDER names,
   * whether a workspace can connect it now, and why not. Through Otterflo Cloud it needs the link
   * with `github` on; a plan limit stops only GitHub's REST calls, never linking or git.
   */
  private async github(): Promise<{ provider: GithubProviderId; available: boolean; reason: CatalogReason | null }> {
    const provider = resolveGithubProvider(this.env);
    if (provider === 'fake') return { provider, available: true, reason: null };
    if (provider === 'direct') return { provider, available: !!this.env.GITHUB_APP_ID, reason: this.env.GITHUB_APP_ID ? null : 'github_not_set_up' };
    const block = await this.cloud.block('github');
    if (block === null || block === 'plan_limit') return { provider, available: true, reason: null };
    if (block === 'service_off' || block === 'cloud_unreachable') return { provider, available: false, reason: block };
    return { provider, available: false, reason: 'github_not_set_up' };
  }

  async list(actor: Actor, workspaceId: string): Promise<{ plugins: Array<PluginView | OtherPlugin> }> {
    const membership = await this.access.membership(actor, workspaceId);
    const manager = membership.role !== 'member';
    const plugins: Array<PluginView | OtherPlugin> = (await this.accounts.list(actor, workspaceId)).map((view) => {
      const { handle: _handle, accountKind: _kind, abilities: _abilities, apis: _apis, triggers: _triggers, canManage: _manage, cantSee: _cantSee, routinesUsing: _routines, connectedAt: _connected, mail: _mail, ...plugin } = view;
      return plugin;
    });

    const github = await this.github();
    if (github.available || github.provider === 'cloud') {
      const rows: Array<{ id: string; account_login: string; suspended_at: Date | null; installed_by: string | null; installer: string | null; created_at: Date; mounted: number }> =
        await this.db.query(
          `SELECT g."id", g."account_login", g."suspended_at", g."installed_by", u."name" AS "installer", g."created_at",
                  (SELECT count(*)::int FROM "repo_mounts" m WHERE m."workspace_id" = g."workspace_id") AS "mounted"
           FROM "github_installations" g LEFT JOIN "users" u ON u."id" = g."installed_by" WHERE g."workspace_id" = $1 AND g."provider" = $2`,
          [workspaceId, github.provider],
        );
      const row = rows[0];
      if (row) {
        plugins.push({
          kind: 'github',
          id: row.id,
          provider: 'github',
          providerName: 'GitHub',
          group: 'dev_and_chat',
          name: `github.com/${row.account_login}`,
          owner: { kind: 'workspace' },
          usedBy: null,
          status: row.suspended_at ? 'suspended' : 'connected',
          statusMessage: row.suspended_at ? 'The GitHub App is suspended on GitHub.' : null,
          rules: { reads: 'allowed', changes: { ability: 'push', label: 'pushing', rule: await this.gitPushRule(workspaceId) }, readOnly: false },
          // How many repos the App sees needs GitHub: the GitHub section reads them (…/plugins/github/repositories).
          detail: { repos: null, mounted: row.mounted },
          via: github.provider === 'cloud' ? 'cloud' : 'direct',
          createdBy: row.installed_by ? { userId: row.installed_by, name: row.installer ?? '' } : null,
          createdAt: new Date(row.created_at).toISOString(),
          lastUsedAt: null,
        });
      }
    }

    const sources: Array<{
      id: string;
      name: string;
      kind: string;
      team_id: string;
      team_name: string;
      is_general: boolean;
      status: string;
      last_check: { message?: string | null } | null;
      catalog: { tables?: unknown[] } | null;
      runner_id: string | null;
      runner_name: string | null;
      runner_seen: Date | null;
      created_by: string | null;
      creator: string | null;
      created_at: Date;
    }> = await this.db.query(
      `SELECT s."id", s."name", s."kind", s."team_id", t."name" AS "team_name", t."is_general", s."status", s."last_check", s."catalog", s."runner_id",
              r."name" AS "runner_name", r."last_seen_at" AS "runner_seen", s."created_by", u."name" AS "creator", s."created_at"
       FROM "sources" s JOIN "teams" t ON t."id" = s."team_id"
       LEFT JOIN "runners" r ON r."id" = s."runner_id"
       LEFT JOIN "users" u ON u."id" = s."created_by"
       WHERE s."workspace_id" = $1
         AND ($2 OR t."is_general" OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = $3))
       ORDER BY lower(s."name")`,
      [workspaceId, manager, actor.userId],
    ).catch(() => this.sourcesWithoutRunners(workspaceId, manager, actor.userId));
    for (const source of sources) {
      plugins.push({
        kind: 'database',
        id: source.id,
        provider: source.kind,
        providerName: source.kind === 'postgres' ? 'Postgres' : providerName(source.kind),
        group: 'files_and_data',
        name: source.name,
        owner: { kind: 'workspace' },
        usedBy: [{ teamId: source.team_id, name: source.team_name, folder: null }],
        status: source.status,
        statusMessage: source.last_check?.message ?? null,
        rules: { reads: 'allowed', changes: null, readOnly: true },
        detail: {
          tables: Array.isArray(source.catalog?.tables) ? source.catalog!.tables!.length : 0,
          runner: source.runner_id
            ? { id: source.runner_id, name: source.runner_name ?? '', status: source.runner_seen && Date.now() - new Date(source.runner_seen).getTime() < 60_000 ? 'online' : 'offline' }
            : null,
        },
        via: 'direct',
        createdBy: source.created_by ? { userId: source.created_by, name: source.creator ?? '' } : null,
        createdAt: new Date(source.created_at).toISOString(),
        lastUsedAt: null,
      });
    }
    plugins.sort((a, b) => groupOrder(a.group) - groupOrder(b.group) || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
    return { plugins };
  }

  /** Without the runners table's columns this reads (a server older than remote runners). */
  private sourcesWithoutRunners(workspaceId: string, manager: boolean, userId: string) {
    return this.db.query(
      `SELECT s."id", s."name", s."kind", s."team_id", t."name" AS "team_name", t."is_general", s."status", s."last_check", s."catalog", s."runner_id",
              NULL AS "runner_name", NULL AS "runner_seen", s."created_by", NULL AS "creator", s."created_at"
       FROM "sources" s JOIN "teams" t ON t."id" = s."team_id"
       WHERE s."workspace_id" = $1 AND ($2 OR t."is_general" OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = $3))`,
      [workspaceId, manager, userId],
    );
  }

  /** The workspace's rule for pushes (`git_push`): GitHub's headline change. */
  private async gitPushRule(workspaceId: string): Promise<ToolRuleValue> {
    const rows: Array<{ tool: string; rule: ToolRuleValue }> = await this.db.query(
      `SELECT "tool", "rule" FROM "tool_rules" WHERE "workspace_id" = $1 AND "user_id" IS NULL AND "tool" IN ('git_push', '*')`,
      [workspaceId],
    );
    return ruleForTool('git_push', Object.fromEntries(rows.map((row) => [row.tool, row.rule])), false);
  }

  /**
   * `GET …/plugins/catalog` (contracts/plugins.md, "The catalog"): the connect service's providers
   * this server can connect now (gray, with why, when it can't ask), IMAP on this server, GitHub
   * and Postgres, and the link's state for the not-linked line.
   */
  async catalog(actor: Actor, workspaceId: string): Promise<{ cloud: { mode: string; ready: boolean; canLink: boolean }; entries: CatalogEntry[] }> {
    const { plugins } = await this.list(actor, workspaceId);
    // A disconnected account isn't connected: the umbrella list still shows it, as Disconnected.
    const count = (provider: string) => plugins.filter((plugin) => plugin.provider === provider && countsAsConnected(plugin)).length;
    const mode = this.connect.mode;
    const canLink = mode === 'self_hosted' && !actor.apiKey && (await this.cloud.isServerAdmin(actor));
    let block = await this.connect.block();
    let providers: ConnectProvider[] = [];
    let apis: ConnectApi[] | null = null;
    if (!block) {
      try {
        providers = await this.connect.client.providers(workspaceId);
      } catch {
        block = 'cloud_unreachable';
      }
    }
    // Counts for the home's cards: the API list is cached like the providers; without it, no counts.
    if (!block) apis = await this.connect.client.apis(workspaceId).catch(() => null);
    const imapHere = this.mail.direct || this.env.IMAP_PLUGIN === 'off';
    const entries: CatalogEntry[] = [];
    if (mode !== 'off') {
      const account = (id: string, group: PluginGroup, authMethods: string[], available: boolean, reason: CatalogReason | null): CatalogEntry => ({
        kind: 'account',
        provider: id,
        name: providerName(id),
        group,
        via: 'cloud',
        available,
        reason,
        authMethods: authMethods.flatMap((method) => (METHOD[method] ? [METHOD[method]] : [])),
        connected: count(id),
        counts: apis ? countsOf(apis, id, eventsFor(id).length) : null,
      });
      if (block) {
        for (const known of KNOWN_PROVIDERS) entries.push(account(known.id, groupOf(known.id), known.authMethods, false, block));
      } else {
        for (const provider of providers) {
          // The cloud lists a provider in its review with no auth methods yet: shown gray, as the ones Otterflo knows say.
          const inReview = !provider.available && provider.reason === 'in_review';
          const supported = provider.authMethods.filter((method) => METHOD[method]);
          const methods = supported.length ? supported : inReview ? (KNOWN_PROVIDERS.find((known) => known.id === provider.id)?.authMethods ?? ['oauth2']) : [];
          if (!methods.length || provider.id === 'github') continue;
          if (provider.id === 'imap' && imapHere) continue;
          if (!provider.available && provider.reason !== 'in_review' && provider.reason !== 'plan_limit') continue;
          entries.push(account(provider.id, groupFor(provider.id, provider.group), methods, provider.available, provider.available ? null : (provider.reason as CatalogReason)));
        }
      }
    }
    if (this.mail.direct) {
      // This server's own mail client sends no events, so no triggers.
      const counts = countsOf(MAIL_APIS.map((api) => ({ provider: 'imap', writes: api.writes })), 'imap', 0);
      entries.push({ kind: 'account', provider: 'imap', name: providerName('imap'), group: 'email', via: 'direct', available: true, reason: null, authMethods: ['credentials'], connected: count('imap'), counts });
    }
    const github = await this.github();
    entries.push({
      kind: 'github',
      provider: 'github',
      name: 'GitHub',
      group: 'dev_and_chat',
      via: github.provider === 'cloud' ? 'cloud' : 'direct',
      available: github.available,
      reason: github.reason,
      authMethods: ['install'],
      connected: count('github'),
      counts: GITHUB_COUNTS,
    });
    entries.push({ kind: 'database', provider: 'postgres', name: 'Postgres', group: 'files_and_data', via: 'direct', available: true, reason: null, authMethods: ['credentials'], connected: count('postgres'), counts: DATABASE_COUNTS });
    entries.sort((a, b) => groupOrder(a.group) - groupOrder(b.group));
    return { cloud: { mode, ready: mode !== 'off' && !block, canLink }, entries };
  }
}
