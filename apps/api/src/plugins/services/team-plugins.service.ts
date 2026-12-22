import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { groupOf, groupOrder, type PluginGroup } from '../lib/abilities.js';
import { TEAM_PLUGIN_MODES, type TeamPluginMode } from '../lib/team-plugins.js';
import { type AccountRow, entryPath, PluginAccountsService, type PluginView, providerName } from './plugin-accounts.service.js';
import { PluginsListService } from './plugins-list.service.js';

type Person = { userId: string; name: string };

export interface TeamPluginYou {
  status: 'connected' | 'needs_reconnect' | 'not_connected';
  accountId: string | null;
  /** Your account's own name. */
  name: string | null;
  handle: string | null;
}

export interface TeamPluginAccount {
  id: string;
  /** Its own name ("Acme LinkedIn"). */
  name: string;
  handle: string;
  status: string;
  folder: string | null;
  connectedBy: Person | null;
}

export interface TeamPluginView {
  provider: string;
  providerName: string;
  group: PluginGroup;
  mode: TeamPluginMode;
  available: boolean;
  yourStatus: TeamPluginYou | null;
  connectedCount: number | null;
  memberCount: number;
  connectedMembers: Person[];
  rules: PluginView['rules'];
  accounts: TeamPluginAccount[];
  connectedBy: Person | null;
  setBy: Person | null;
  setAt: string | null;
}

export interface TeamPluginNudge {
  provider: string;
  providerName: string;
  teamId: string;
  teamName: string;
  /** Your own account of it that needs signing in again, when an owner or admin reminded you (P15's Remind); left out otherwise. */
  accountId?: string | null;
  /** Who reminded you to sign in again, and when (contracts/lookups.md, "The Connected tab"). */
  reminder?: { by: { userId: string; name: string } | null; at: string } | null;
}

/** How long a reminder to sign in again shows as a nudge. */
const REMINDER_DAYS = 7;

export interface TeamPluginsView {
  teamId: string;
  memberCount: number;
  canManage: boolean;
  plugins: TeamPluginView[];
  nudges: TeamPluginNudge[];
}

interface TeamRow {
  id: string;
  workspace_id: string;
  name: string;
  is_general: boolean;
  root_id: string;
}

const nameOf = (name: string | null, email: string | null) => name?.trim() || email || 'Someone';

/**
 * Teamspace plugins (contracts/plugins.md, "Teamspace plugins"): how each team uses each provider,
 * `shared` (workspace accounts its `usedBy` gives the team) or `each_person` (every member's own),
 * for the teamspace page's Plugins and the nudges. Owners and admins set it.
 */
@Injectable()
export class TeamPluginsService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly accounts: PluginAccountsService,
    private readonly list: PluginsListService,
  ) {}

  /** The team, for someone who can open it (its members, everyone for General, owners and admins); `404` otherwise. */
  private async teamFor(actor: Actor, workspaceId: string, teamId: string): Promise<{ team: TeamRow; workspaceId: string; manager: boolean; member: boolean }> {
    const membership = await this.access.membership(actor, workspaceId);
    const ws = membership.workspace.id;
    const rows: TeamRow[] = isUuid(teamId) ? await this.db.query(`SELECT "id", "workspace_id", "name", "is_general", "root_id" FROM "teams" WHERE "id" = $1 AND "workspace_id" = $2`, [teamId, ws]) : [];
    const team = rows[0];
    if (!team) throw notFound('Team not found.');
    const manager = membership.role !== 'member';
    const member =
      team.is_general ||
      ((await this.db.query(`SELECT 1 FROM "team_members" WHERE "team_id" = $1 AND "user_id" = $2`, [team.id, actor.userId])) as unknown[]).length > 0;
    if (!member && !manager) throw notFound('Team not found.');
    return { team, workspaceId: ws, manager, member };
  }

  /** The team's members, each still in the workspace (General: every member). */
  private async members(team: TeamRow): Promise<string[]> {
    const rows: Array<{ user_id: string }> = team.is_general
      ? await this.db.query(`SELECT "user_id" FROM "workspace_members" WHERE "workspace_id" = $1`, [team.workspace_id])
      : await this.db.query(
          `SELECT tm."user_id" FROM "team_members" tm JOIN "workspace_members" m ON m."workspace_id" = $2 AND m."user_id" = tm."user_id" WHERE tm."team_id" = $1`,
          [team.id, team.workspace_id],
        );
    return rows.map((row) => row.user_id);
  }

  /** The account providers the catalog offers here, available or not, by provider. */
  private async offered(actor: Actor, workspaceId: string): Promise<Map<string, boolean>> {
    const catalog = await this.list.catalog(actor, workspaceId);
    return new Map(catalog.entries.filter((entry) => entry.kind === 'account').map((entry) => [entry.provider, entry.available]));
  }

  /** The default rules of a provider, for a card with no account of the caller's. */
  private defaultRules(workspaceId: string, provider: string): PluginView['rules'] {
    const blank = { id: '', workspace_id: workspaceId, provider, via: 'cloud', owner_kind: 'person', owner_user_id: null, rules: {} } as unknown as AccountRow;
    return this.accounts.summary(blank, this.accounts.abilities(blank, null));
  }

  async get(actor: Actor, workspaceId: string, teamId: string): Promise<TeamPluginsView> {
    const { team, workspaceId: ws, manager, member } = await this.teamFor(actor, workspaceId, teamId);
    const members = await this.members(team);
    const settings: Array<{ provider: string; mode: TeamPluginMode; set_by: string | null; set_at: Date; setter_name: string | null; setter_email: string | null }> =
      await this.db.query(
        `SELECT tp."provider", tp."mode", tp."set_by", tp."set_at", u."name" AS "setter_name", u."email" AS "setter_email"
           FROM "team_plugins" tp LEFT JOIN "users" u ON u."id" = tp."set_by" WHERE tp."team_id" = $1`,
        [team.id],
      );
    const shared = await this.accounts.rows(
      ws,
      `a."owner_kind" = 'workspace' AND EXISTS (SELECT 1 FROM "plugin_account_access" x WHERE x."account_id" = a."id" AND x."team_id" = $2)`,
      [team.id],
    );
    const entries = await this.accounts.entries(shared.map((account) => account.id));
    const eachProviders = settings.filter((row) => row.mode === 'each_person').map((row) => row.provider);
    const own: AccountRow[] = eachProviders.length
      ? await this.accounts.rows(ws, `a."owner_kind" = 'person' AND a."status" <> 'disconnected' AND a."provider" = ANY($2::text[])`, [eachProviders])
      : [];
    const people = new Map<string, string>();
    if (own.length) {
      const rows: Array<{ id: string; name: string | null; email: string | null }> = await this.db.query(`SELECT "id", "name", "email" FROM "users" WHERE "id" = ANY($1::uuid[])`, [
        [...new Set(own.map((account) => account.owner_user_id!))],
      ]);
      for (const row of rows) people.set(row.id, nameOf(row.name, row.email));
    }
    const offered = await this.offered(actor, ws);
    const inTeam = new Set(members);

    const providers = new Set([...settings.map((row) => row.provider), ...shared.map((account) => account.provider)]);
    const plugins: TeamPluginView[] = [...providers].map((provider) => {
      const setting = settings.find((row) => row.provider === provider) ?? null;
      const mode: TeamPluginMode = setting?.mode ?? 'shared';
      const workspaceAccounts = shared.filter((account) => account.provider === provider);
      const accounts: TeamPluginAccount[] = workspaceAccounts.map((account) => {
        const entry = (entries.get(account.id) ?? []).find((candidate) => candidate.teamId === team.id);
        return {
          id: account.id,
          name: account.name,
          handle: account.handle,
          status: account.status,
          folder: entry?.subpath ? entryPath(entry) : null,
          connectedBy: account.created_by ? { userId: account.created_by, name: account.created_by_name ?? '' } : null,
        };
      });
      const base = {
        provider,
        providerName: providerName(provider),
        group: groupOf(provider),
        mode,
        available: offered.get(provider) ?? false,
        memberCount: members.length,
        accounts,
        setBy: setting?.set_by ? { userId: setting.set_by, name: nameOf(setting.setter_name, setting.setter_email) } : null,
        setAt: setting ? new Date(setting.set_at).toISOString() : null,
      };
      if (mode === 'shared') {
        const first = workspaceAccounts[0];
        return {
          ...base,
          yourStatus: null,
          connectedCount: null,
          connectedMembers: [],
          rules: first ? this.accounts.summary(first, this.accounts.abilities(first, null)) : this.defaultRules(ws, provider),
          connectedBy: accounts[0]?.connectedBy ?? null,
        };
      }
      const ofProvider = own.filter((account) => account.provider === provider);
      const mine = ofProvider
        .filter((account) => account.owner_user_id === actor.userId)
        .sort((a, b) => Number(b.status === 'connected') - Number(a.status === 'connected') || new Date(b.connected_at).getTime() - new Date(a.connected_at).getTime())[0];
      const connected = [...new Set(ofProvider.map((account) => account.owner_user_id!).filter((userId) => inTeam.has(userId)))];
      return {
        ...base,
        yourStatus: mine
          ? { status: mine.status === 'needs_reconnect' ? 'needs_reconnect' : 'connected', accountId: mine.id, name: mine.name, handle: mine.handle }
          : { status: 'not_connected', accountId: null, name: null, handle: null },
        connectedCount: connected.length,
        connectedMembers: connected.map((userId) => ({ userId, name: people.get(userId) ?? 'Someone' })).sort((a, b) => a.name.localeCompare(b.name)),
        rules: mine ? this.accounts.summary(mine, this.accounts.abilities(mine, null)) : this.defaultRules(ws, provider),
        connectedBy: null,
      };
    });
    plugins.sort(
      (a, b) =>
        Number(b.mode === 'each_person') - Number(a.mode === 'each_person') ||
        groupOrder(a.group) - groupOrder(b.group) ||
        a.providerName.localeCompare(b.providerName, 'en', { sensitivity: 'base' }),
    );
    const nudges = member && inTeam.has(actor.userId)
      ? plugins
          .filter((plugin) => plugin.mode === 'each_person' && plugin.yourStatus?.status === 'not_connected')
          .map((plugin) => ({ provider: plugin.provider, providerName: plugin.providerName, teamId: team.id, teamName: team.name }))
      : [];
    return { teamId: team.id, memberCount: members.length, canManage: manager, plugins, nudges };
  }

  private async managerFor(actor: Actor, workspaceId: string, teamId: string) {
    const found = await this.teamFor(actor, workspaceId, teamId);
    if (actor.apiKey || actor.run || actor.connection) throw forbidden('Only a signed-in owner or admin changes how a team uses a plugin.');
    if (!found.manager) throw forbidden('Only owners and admins change how a team uses a plugin.');
    return found;
  }

  /** Sets how the team uses a provider. */
  async set(actor: Actor, workspaceId: string, teamId: string, provider: string, mode: string): Promise<TeamPluginView> {
    const { team, workspaceId: ws } = await this.managerFor(actor, workspaceId, teamId);
    if (!(TEAM_PLUGIN_MODES as readonly string[]).includes(mode)) throw invalid(`mode is one of: ${TEAM_PLUGIN_MODES.join(', ')}.`);
    if (!(await this.offered(actor, ws)).has(provider)) throw invalid(`${providerName(provider)} isn't an app account this server can connect.`);
    await this.db.query(
      `INSERT INTO "team_plugins" ("team_id", "provider", "workspace_id", "mode", "set_by", "set_at") VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT ("team_id", "provider") DO UPDATE SET "mode" = EXCLUDED."mode", "set_by" = EXCLUDED."set_by", "set_at" = now()`,
      [team.id, provider, ws, mode, actor.userId],
    );
    const view = await this.get(actor, ws, team.id);
    return view.plugins.find((plugin) => plugin.provider === provider)!;
  }

  /** Turns a provider off for the team: its setting, and the team's entries on workspace accounts of it. */
  async remove(actor: Actor, workspaceId: string, teamId: string, provider: string): Promise<{ removedEntries: number }> {
    const { team, workspaceId: ws } = await this.managerFor(actor, workspaceId, teamId);
    return this.db.transaction(async (manager) => {
      await manager.query(`DELETE FROM "team_plugins" WHERE "team_id" = $1 AND "provider" = $2`, [team.id, provider]);
      const removed: unknown[] = await manager.query(
        `DELETE FROM "plugin_account_access" x USING "plugin_accounts" a
          WHERE x."account_id" = a."id" AND x."team_id" = $1 AND a."workspace_id" = $2 AND a."provider" = $3 AND a."owner_kind" = 'workspace'
          RETURNING x."id"`,
        [team.id, ws, provider],
      );
      return { removedEntries: (Array.isArray(removed[0]) ? removed[0] : removed).length };
    });
  }

  /** Every `each_person` provider of the caller's teams they have no own account of: the Plugins home's nudges. */
  async nudges(actor: Actor, workspaceId: string): Promise<{ nudges: TeamPluginNudge[] }> {
    const { workspace } = await this.access.membership(actor, workspaceId);
    if (actor.apiKey || actor.run || actor.connection) return { nudges: [] };
    const rows: Array<{ provider: string; team_id: string; team_name: string }> = await this.db.query(
      `SELECT tp."provider", t."id" AS "team_id", t."name" AS "team_name"
         FROM "team_plugins" tp JOIN "teams" t ON t."id" = tp."team_id"
        WHERE t."workspace_id" = $1 AND tp."mode" = 'each_person'
          AND (t."is_general" OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = $2))
          AND NOT EXISTS (SELECT 1 FROM "plugin_accounts" a WHERE a."workspace_id" = $1 AND a."owner_kind" = 'person' AND a."owner_user_id" = $2
                            AND a."provider" = tp."provider" AND a."status" <> 'disconnected')
        ORDER BY t."is_general" DESC, lower(t."name"), tp."provider"`,
      [workspace.id, actor.userId],
    );
    const seen = new Set<string>();
    const nudges: TeamPluginNudge[] = [];
    for (const row of rows) {
      if (seen.has(row.provider)) continue;
      seen.add(row.provider);
      nudges.push({ provider: row.provider, providerName: providerName(row.provider), teamId: row.team_id, teamName: row.team_name });
    }
    // Reminders to sign in again (P15's Remind): the newest of each provider whose own account still needs it.
    const reminders: Array<{ provider: string; account_id: string; reminded_by: string | null; by_name: string | null; by_email: string | null; reminded_at: Date; team_id: string | null; team_name: string | null }> =
      await this.db.query(
        `SELECT DISTINCT ON (r."provider") r."provider", a."id" AS "account_id", r."reminded_by", u."name" AS "by_name", u."email" AS "by_email", r."reminded_at",
                tm."id" AS "team_id", tm."name" AS "team_name"
           FROM "plugin_reminders" r
           JOIN "plugin_accounts" a ON a."workspace_id" = r."workspace_id" AND a."owner_kind" = 'person' AND a."owner_user_id" = r."user_id"
                                   AND a."provider" = r."provider" AND a."status" = 'needs_reconnect'
           LEFT JOIN "users" u ON u."id" = r."reminded_by"
           LEFT JOIN LATERAL (
             SELECT t."id", t."name" FROM "team_plugins" tp JOIN "teams" t ON t."id" = tp."team_id"
              WHERE tp."workspace_id" = r."workspace_id" AND tp."provider" = r."provider" AND tp."mode" = 'each_person'
                AND (t."is_general" OR EXISTS (SELECT 1 FROM "team_members" m WHERE m."team_id" = t."id" AND m."user_id" = r."user_id"))
              ORDER BY t."is_general" DESC, lower(t."name") LIMIT 1
           ) tm ON TRUE
          WHERE r."workspace_id" = $1 AND r."user_id" = $2 AND r."reminded_at" > now() - make_interval(days => $3)
          ORDER BY r."provider", r."reminded_at" DESC`,
        [workspace.id, actor.userId, REMINDER_DAYS],
      );
    for (const row of reminders) {
      if (!row.team_id || seen.has(row.provider)) continue;
      seen.add(row.provider);
      nudges.push({
        provider: row.provider,
        providerName: providerName(row.provider),
        teamId: row.team_id,
        teamName: row.team_name ?? '',
        accountId: row.account_id,
        reminder: { by: row.reminded_by ? { userId: row.reminded_by, name: nameOf(row.by_name, row.by_email) } : null, at: new Date(row.reminded_at).toISOString() },
      });
    }
    return { nudges };
  }
}
