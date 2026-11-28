import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { ruleForTool } from '../../tool-rules/lib/tool-catalog.js';
import type { ToolRuleValue } from '../../tool-rules/entities/tool-rule.entity.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { groupOf, groupOrder, type PluginGroup } from '../lib/abilities.js';
import { MailClientService } from './mail-client.service.js';
import { PluginAccountsService, type PluginView, providerName } from './plugin-accounts.service.js';
import { PrimaryApiService } from './primaryapi.service.js';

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
  via: 'direct';
  createdBy: { userId: string; name: string } | null;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface CatalogEntry {
  kind: 'account' | 'github' | 'database';
  provider: string;
  name: string;
  group: PluginGroup;
  via: 'primaryapi' | 'direct';
  available: boolean;
  reason: 'needs_key' | 'primaryapi_unreachable' | 'github_not_set_up' | 'off' | null;
  authMethods: string[];
  connected: number;
}

/** PrimaryAPI's auth methods in Otterflo's words. */
const METHOD: Record<string, string> = { oauth2: 'oauth', api_key: 'api_key', credentials: 'credentials' };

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
    private readonly primaryapi: PrimaryApiService,
    private readonly mail: MailClientService,
    @InjectEnv() private readonly env: Env,
  ) {}

  private get githubConfigured(): boolean {
    if (this.env.GITHUB_PROVIDER === 'fake') return true;
    return this.env.GITHUB_PROVIDER === 'direct' && !!this.env.GITHUB_APP_ID;
  }

  async list(actor: Actor, workspaceId: string): Promise<{ plugins: Array<PluginView | OtherPlugin> }> {
    const membership = await this.access.membership(actor, workspaceId);
    const manager = membership.role !== 'member';
    const plugins: Array<PluginView | OtherPlugin> = (await this.accounts.list(actor, workspaceId)).map((view) => {
      const { handle: _handle, accountKind: _kind, abilities: _abilities, canManage: _manage, cantSee: _cantSee, routinesUsing: _routines, connectedAt: _connected, mail: _mail, ...plugin } = view;
      return plugin;
    });

    if (this.githubConfigured) {
      const rows: Array<{ id: string; account_login: string; suspended_at: Date | null; installed_by: string | null; installer: string | null; created_at: Date; mounted: number }> =
        await this.db.query(
          `SELECT g."id", g."account_login", g."suspended_at", g."installed_by", u."name" AS "installer", g."created_at",
                  (SELECT count(*)::int FROM "repo_mounts" m WHERE m."workspace_id" = g."workspace_id") AS "mounted"
           FROM "github_installations" g LEFT JOIN "users" u ON u."id" = g."installed_by" WHERE g."workspace_id" = $1 AND g."provider" = $2`,
          [workspaceId, this.env.GITHUB_PROVIDER],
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
          via: 'direct',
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

  async catalog(actor: Actor, workspaceId: string): Promise<{ primaryapi: { mode: string; ready: boolean }; entries: CatalogEntry[] }> {
    const { plugins } = await this.list(actor, workspaceId);
    const count = (provider: string) => plugins.filter((plugin) => plugin.provider === provider).length;
    const mode = this.primaryapi.mode;
    const key = mode === 'off' ? null : await this.primaryapi.keyFor(workspaceId);
    const entries: CatalogEntry[] = [];
    let unreachable = false;
    if (this.primaryapi.client) {
      const providers = await this.primaryapi.client.providers(null).catch(() => {
        unreachable = true;
        return [];
      });
      for (const provider of providers) {
        if (!provider.authMethods.length || provider.id === 'github') continue;
        if (provider.id === 'imap' && (this.mail.direct || this.env.IMAP_PLUGIN === 'off')) continue;
        entries.push({
          kind: 'account',
          provider: provider.id,
          name: providerName(provider.id),
          group: groupOf(provider.id),
          via: 'primaryapi',
          available: !!key,
          reason: key ? null : 'needs_key',
          authMethods: provider.authMethods.map((method) => METHOD[method] ?? method),
          connected: count(provider.id),
        });
      }
    }
    if (this.mail.direct) {
      entries.push({ kind: 'account', provider: 'imap', name: providerName('imap'), group: 'email', via: 'direct', available: true, reason: null, authMethods: ['credentials'], connected: count('imap') });
    }
    entries.push({
      kind: 'github',
      provider: 'github',
      name: 'GitHub',
      group: 'dev_and_chat',
      via: 'direct',
      available: this.githubConfigured,
      reason: this.githubConfigured ? null : 'github_not_set_up',
      authMethods: ['install'],
      connected: count('github'),
    });
    entries.push({ kind: 'database', provider: 'postgres', name: 'Postgres', group: 'files_and_data', via: 'direct', available: true, reason: null, authMethods: ['credentials'], connected: count('postgres') });
    entries.sort((a, b) => groupOrder(a.group) - groupOrder(b.group));
    return { primaryapi: { mode, ready: !!key && !unreachable }, entries: unreachable ? entries.map((entry) => (entry.via === 'primaryapi' ? { ...entry, available: false, reason: 'primaryapi_unreachable' as const } : entry)) : entries };
  }
}
