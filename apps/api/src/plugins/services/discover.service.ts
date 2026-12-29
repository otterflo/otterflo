import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { forbidden, notFound, rateLimited } from '../../common/lib/errors.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { abilityOf, abilityTakes, defaultAbilityRule } from '../lib/abilities.js';
import { type PolicyMode, type PolicyTools, toolCounts } from '../../plugin-policy/lib/policy.js';
import { PluginPolicyService } from '../../plugin-policy/services/plugin-policy.service.js';
import { MAIL_APIS } from '../lib/mail/mail-client.js';
import {
  answerableLookups,
  type ApiGroup,
  type ApiItem,
  apiGroups,
  builtInApis,
  type ConnectedStatus,
  connectedStatus,
  connectWays,
  type ConnectMode,
  countsAsConnected,
  LOOKUP_COUNT,
  LOOKUPS_CATEGORY,
  lookupsAnsweredBy,
  lookupTitle,
  MARKETPLACE_CATEGORIES,
  type MarketplaceCategory,
  marketplaceCategoryOf,
  popularProviders,
  providerMadeBy,
  providerSummary,
  type SignIn,
} from '../lib/marketplace.js';
import { ConnectService } from './connect.service.js';
import { providerName } from './plugin-accounts.service.js';
import { isOpenRequest, type PluginRequestView, PluginRequestsService } from './plugin-requests.service.js';
import { type CatalogEntry, PluginsListService } from './plugins-list.service.js';

/** A catalog entry with Discover's additions (contracts/lookups.md, "The catalog's additions"). */
export interface DiscoverEntry extends CatalogEntry {
  category: MarketplaceCategory;
  /** Reads and changes together; null without counts. */
  toolCount: number | null;
  /** Built-in lookups its account can answer instead. */
  canAnswer: string[];
  /** Open requests the caller can see. */
  requested: { open: number; teams: Array<{ teamId: string; name: string }>; mine: boolean; by: Array<{ userId: string; name: string }> };
  /** Whether the workspace's teams can use it (contracts/plugins.md, "Workspace policy"): not allowed, nobody connects it. */
  allowed: boolean;
}

export interface DiscoverCatalog {
  cloud: { mode: string; ready: boolean; canLink: boolean };
  entries: DiscoverEntry[];
  categories: Array<{ id: string; title: string; count: number }>;
  popular: string[];
}

export interface ConnectedRow {
  provider: string;
  providerName: string;
  who:
    | { mode: 'each_person'; signedIn: number; needSignIn: number }
    | { mode: 'shared'; account: { accountId: string; name: string; handle: string | null; ownerName: string | null } };
  teams: Array<{ teamId: string; name: string }>;
  allTeams: boolean;
  weekCalls: number;
  status: ConnectedStatus;
  /** Lookups switched to this account (`lookup_switches.answered_by_account_id`). */
  answers: Array<{ lookup: string; title: string }>;
  accountIds: string[];
  /** GitHub and databases have no account page of their own here: the web opens their pages. */
  kind: 'account' | 'github' | 'database';
}

export interface AppPage {
  entry: DiscoverEntry;
  summary: string;
  madeBy: string | null;
  connect: { modes: ConnectMode[]; signIn: SignIn };
  apis: { reads: ApiGroup; changes: ApiGroup };
  canAnswer: Array<{ lookup: string; title: string; category: string }>;
  requests: PluginRequestView[];
  connectedSummary: ConnectedRow | null;
  /** The workspace's policy for the app, for owners and admins (P18); null for members. */
  policy: AppPolicy | null;
}

/** P18's "Workspace policy" panel: the mode, whether teams can use the app, its tools' locks and floors, and its accounts. */
export interface AppPolicy {
  mode: PolicyMode;
  allowed: boolean;
  tools: PolicyTools;
  accounts: number;
  locked: number;
  floors: number;
}

type Row = { provider: string };
const byProvider = <T extends Row>(rows: readonly T[]): Map<string, T> => new Map(rows.map((row) => [row.provider, row]));

/**
 * Discover (contracts/lookups.md, "5. Discover"): the catalog as a marketplace (categories, what
 * each app's account answers instead, requests, Popular), an app's page, the Connected tab and its
 * Remind. Connecting stays with the routes it always used.
 */
@Injectable()
export class DiscoverService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly list: PluginsListService,
    private readonly requests: PluginRequestsService,
    private readonly connect: ConnectService,
    private readonly policy: PluginPolicyService,
  ) {}

  /** `GET …/plugins/catalog`: the catalog, its entries with Discover's fields, the categories and Popular. */
  async catalog(actor: Actor, workspaceId: string): Promise<DiscoverCatalog> {
    const membership = await this.access.membership(actor, workspaceId);
    const ws = membership.workspace.id;
    const manager = membership.role !== 'member';
    const [base, policy] = await Promise.all([this.list.catalog(actor, ws), this.policy.snapshot(ws)]);
    const open = (await this.requests.visible(actor, ws, { manager })).filter(isOpenRequest);
    const calls = byProvider<{ provider: string; calls: number }>(
      await this.db.query(
        `SELECT "provider", count(*)::int AS "calls" FROM "plugin_calls" WHERE "workspace_id" = $1 AND "created_at" > now() - interval '30 days' GROUP BY "provider"`,
        [ws],
      ),
    );
    const entries: DiscoverEntry[] = base.entries.map((entry) => {
      const mine = open.filter((request) => request.provider === entry.provider);
      const teams = new Map<string, string>();
      for (const request of mine) if (request.team) teams.set(request.team.teamId, request.team.name);
      return {
        ...entry,
        category: marketplaceCategoryOf(entry.provider),
        toolCount: entry.counts ? entry.counts.reads + entry.counts.changes : null,
        canAnswer: lookupsAnsweredBy(entry.provider),
        requested: {
          open: mine.length,
          teams: [...teams].map(([teamId, name]) => ({ teamId, name })),
          mine: mine.some((request) => request.requestedBy.userId === actor.userId),
          by: mine.map((request) => request.requestedBy),
        },
        allowed: policy.isAllowed(entry.provider),
      };
    });
    const categories = [
      { id: LOOKUPS_CATEGORY.id, title: LOOKUPS_CATEGORY.title, count: LOOKUP_COUNT },
      ...MARKETPLACE_CATEGORIES.map((category) => ({ id: category.id as string, title: category.title as string, count: entries.filter((entry) => entry.category === category.id).length })).filter(
        (category) => category.id !== 'other' || category.count > 0,
      ),
    ];
    const popular = popularProviders(
      entries.map((entry) => ({ provider: entry.provider, name: entry.name, connected: entry.connected, openRequests: entry.requested.open, calls30d: calls.get(entry.provider)?.calls ?? 0 })),
    );
    return { ...base, entries, categories, popular };
  }

  /** `GET …/plugins/catalog/:provider` (P13): `404` for a provider the catalog doesn't list. */
  async appPage(actor: Actor, workspaceId: string, provider: string, all: boolean): Promise<AppPage> {
    const membership = await this.access.membership(actor, workspaceId);
    const ws = membership.workspace.id;
    const manager = membership.role !== 'member';
    const catalog = await this.catalog(actor, ws);
    const entry = catalog.entries.find((candidate) => candidate.provider === provider);
    if (!entry) throw notFound(`${providerName(provider)} isn't something this workspace can connect.`);
    const requests = (await this.requests.visible(actor, ws, { provider, manager })).filter(
      (request) => !request.connectedAt && (!request.declinedAt || request.requestedBy.userId === actor.userId),
    );
    const connected = (await this.connected(actor, ws)).rows.find((row) => row.provider === provider) ?? null;
    const apis = await this.apiItems(ws, entry);
    let policy: AppPolicy | null = null;
    if (manager && entry.kind === 'account') {
      const snapshot = await this.policy.snapshot(ws);
      const counted: Array<{ count: number }> = await this.db.query(
        `SELECT count(*)::int AS "count" FROM "plugin_accounts" WHERE "workspace_id" = $1 AND "provider" = $2 AND "status" <> 'disconnected'`,
        [ws, provider],
      );
      // What holds, for a lock saved while the app's tools couldn't be listed: a tool that spends asks.
      const takes = new Map(apis.map((api) => [api.api, api.takes]));
      const tools = Object.fromEntries(
        Object.entries(snapshot.tools(provider)).map(([api, held]) => [api, takes.get(api)?.includes(held.rule) === false ? { ...held, rule: 'ask' as const } : held]),
      );
      policy = { mode: snapshot.mode, allowed: snapshot.isAllowed(provider), tools, accounts: counted[0]?.count ?? 0, ...toolCounts(tools) };
    }
    return {
      entry,
      summary: providerSummary(provider, entry.category),
      madeBy: providerMadeBy(provider, entry.name),
      connect: connectWays(entry),
      apis: apiGroups(apis, all),
      canAnswer: answerableLookups(provider),
      requests,
      connectedSummary: connected,
      policy,
    };
  }

  /** Each API of an entry with its default rule: the connect service's, this server's mail client's, or the built-in tools'. */
  private async apiItems(ws: string, entry: CatalogEntry): Promise<Array<ApiItem & { writes: boolean }>> {
    if (entry.kind !== 'account') return builtInApis(entry.kind);
    if (entry.via === 'direct' && entry.provider === 'imap') {
      return MAIL_APIS.map((api) => {
        const ability = abilityOf({ ability: api.ability, writes: api.writes ? 'always' : 'never' });
        return { api: api.sku, title: api.title, rule: defaultAbilityRule(ability), takes: abilityTakes(ability), writes: api.writes };
      });
    }
    if (!entry.available && entry.reason !== 'plan_limit') return [];
    const apis = await this.connect.client.apis(ws, { provider: entry.provider }).catch(() => []);
    return apis
      .filter((api) => api.provider === entry.provider)
      .map((api) => ({ api: api.api, title: api.title, rule: defaultAbilityRule(abilityOf(api)), takes: abilityTakes(abilityOf(api)), writes: api.writes !== 'never' }));
  }

  /** `GET …/plugins/connected` (P15): one row per provider the caller can see connected. */
  async connected(actor: Actor, workspaceId: string): Promise<{ rows: ConnectedRow[] }> {
    const membership = await this.access.membership(actor, workspaceId);
    const ws = membership.workspace.id;
    const { plugins } = await this.list.list(actor, ws);
    const eachPerson: Array<{ provider: string; team_id: string; name: string }> = await this.db.query(
      `SELECT tp."provider", t."id" AS "team_id", t."name" FROM "team_plugins" tp JOIN "teams" t ON t."id" = tp."team_id"
        WHERE tp."workspace_id" = $1 AND tp."mode" = 'each_person' ORDER BY t."is_general" DESC, lower(t."name")`,
      [ws],
    );
    const eachProviders = [...new Set(eachPerson.map((row) => row.provider))];
    const own: Array<{ provider: string; status: string; owner_user_id: string; created_at: Date }> = eachProviders.length
      ? await this.db.query(
          `SELECT a."provider", a."status", a."owner_user_id", a."created_at" FROM "plugin_accounts" a
             JOIN "workspace_members" m ON m."workspace_id" = a."workspace_id" AND m."user_id" = a."owner_user_id"
            WHERE a."workspace_id" = $1 AND a."owner_kind" = 'person' AND a."status" <> 'disconnected' AND a."provider" = ANY($2::text[])`,
          [ws, eachProviders],
        )
      : [];
    const accountCalls: Array<{ account_id: string; week: number; last_at: Date | null }> = await this.db.query(
      `SELECT "account_id", count(*) FILTER (WHERE "created_at" > now() - interval '7 days')::int AS "week", max("created_at") AS "last_at"
         FROM "plugin_calls" WHERE "workspace_id" = $1 AND "account_id" IS NOT NULL AND "created_at" > now() - interval '31 days' GROUP BY "account_id"`,
      [ws],
    );
    const providerCalls: Array<{ provider: string; week: number; last_at: Date | null }> = await this.db.query(
      `SELECT "provider", count(*) FILTER (WHERE "created_at" > now() - interval '7 days')::int AS "week", max("created_at") AS "last_at"
         FROM "plugin_calls" WHERE "workspace_id" = $1 AND "created_at" > now() - interval '31 days' GROUP BY "provider"`,
      [ws],
    );
    const allTeams: Array<{ id: string; is_general: boolean }> = await this.db.query(`SELECT "id", "is_general" FROM "teams" WHERE "workspace_id" = $1`, [ws]);
    const generalId = allTeams.find((team) => team.is_general)?.id ?? null;
    const byAccount = new Map(accountCalls.map((row) => [row.account_id, row]));
    const byProviderCalls = byProvider(providerCalls);
    // General reaches everyone; so does every team listed.
    const everyTeam = (teams: ReadonlyArray<{ teamId: string }>) => {
      const ids = new Set(teams.map((team) => team.teamId));
      return (generalId !== null && ids.has(generalId)) || (allTeams.length > 0 && allTeams.every((team) => ids.has(team.id)));
    };

    const rows: ConnectedRow[] = [];
    for (const provider of eachProviders) {
      const teams = eachPerson.filter((row) => row.provider === provider);
      const accounts = own.filter((row) => row.provider === provider);
      const signedIn = new Set(accounts.filter((row) => row.status === 'connected').map((row) => row.owner_user_id)).size;
      const needSignIn = new Set(accounts.filter((row) => row.status === 'needs_reconnect').map((row) => row.owner_user_id)).size;
      const firstAt = accounts.reduce<Date | null>((first, row) => (!first || new Date(row.created_at) < first ? new Date(row.created_at) : first), null);
      const calls = byProviderCalls.get(provider);
      const list = teams.map((row) => ({ teamId: row.team_id, name: row.name }));
      rows.push({
        kind: 'account',
        provider,
        providerName: providerName(provider),
        who: { mode: 'each_person', signedIn, needSignIn },
        teams: list,
        allTeams: everyTeam(list),
        weekCalls: calls?.week ?? 0,
        status: connectedStatus({ needsReconnect: needSignIn > 0, lastCallAt: calls?.last_at ? new Date(calls.last_at) : null, connectedAt: firstAt, tracksCalls: true }),
        answers: [],
        accountIds: plugins
          .filter((plugin) => plugin.kind === 'account' && plugin.provider === provider && plugin.owner.kind === 'person' && countsAsConnected(plugin))
          .map((plugin) => plugin.id),
      });
    }
    const each = new Set(eachProviders);
    for (const plugin of plugins) {
      // A disconnected account isn't connected; one that needs reconnecting shows, as needing attention.
      if (plugin.owner.kind !== 'workspace' || each.has(plugin.provider) || !countsAsConnected(plugin)) continue;
      const usedBy = plugin.usedBy ?? [];
      const teams = [...new Map(usedBy.map((entry) => [entry.teamId, entry.name])).entries()].map(([teamId, name]) => ({ teamId, name }));
      const calls = plugin.kind === 'account' ? byAccount.get(plugin.id) : undefined;
      const attention = plugin.kind === 'account' ? plugin.status === 'needs_reconnect' : plugin.kind === 'github' ? plugin.status === 'suspended' : plugin.status === 'refused' || plugin.status === 'unreachable';
      rows.push({
        kind: plugin.kind,
        provider: plugin.provider,
        providerName: plugin.providerName,
        who: { mode: 'shared', account: { accountId: plugin.id, name: plugin.name, handle: plugin.kind === 'account' ? plugin.handle : null, ownerName: plugin.createdBy?.name ?? null } },
        teams: plugin.kind === 'github' ? [] : teams,
        allTeams: plugin.kind === 'github' || everyTeam(usedBy.filter((entry) => !entry.folder)),
        weekCalls: calls?.week ?? 0,
        status: connectedStatus({
          needsReconnect: attention,
          lastCallAt: calls?.last_at ? new Date(calls.last_at) : null,
          connectedAt: new Date(plugin.createdAt),
          tracksCalls: plugin.kind === 'account',
        }),
        answers: [],
        accountIds: [plugin.id],
      });
    }
    // The lookups switched to each account (workspace `lookup:` rows that are off), in catalog-title order.
    const answering: Array<{ account_id: string; target: string }> = await this.db.query(
      `SELECT "answered_by_account_id" AS "account_id", "target" FROM "lookup_switches"
        WHERE "workspace_id" = $1 AND "team_id" IS NULL AND "on" = false AND "answered_by_account_id" IS NOT NULL AND "target" LIKE 'lookup:%'`,
      [ws],
    );
    const answersOf = new Map<string, Array<{ lookup: string; title: string }>>();
    for (const row of answering) {
      const lookup = row.target.slice('lookup:'.length);
      const list = answersOf.get(row.account_id) ?? [];
      list.push({ lookup, title: lookupTitle(lookup) });
      answersOf.set(row.account_id, list);
    }
    for (const row of rows) {
      row.answers = row.accountIds.flatMap((id) => answersOf.get(id) ?? []).sort((a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }));
    }
    const order: Record<ConnectedStatus, number> = { needs_attention: 0, connected: 1, unused: 2 };
    rows.sort((a, b) => order[a.status] - order[b.status] || b.weekCalls - a.weekCalls || a.providerName.localeCompare(b.providerName, 'en', { sensitivity: 'base' }));
    return { rows };
  }

  /**
   * `POST …/plugins/providers/:provider/remind` (owners and admins): a nudge for each member whose own
   * account of the provider needs signing in again; `429` when the provider was reminded in the last day.
   */
  async remind(actor: Actor, workspaceId: string, provider: string): Promise<{ reminded: number }> {
    const membership = await this.access.requireAdmin(actor, workspaceId, 'remind people to sign in again');
    if (actor.apiKey || actor.run || actor.connection) throw forbidden('Only a signed-in owner or admin sends reminders.');
    const ws = membership.workspace.id;
    return this.db.transaction(async (tx) => {
      await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`plugin-reminders:${ws}:${provider}`]);
      const recent: unknown[] = await tx.query(
        `SELECT 1 FROM "plugin_reminders" WHERE "workspace_id" = $1 AND "provider" = $2 AND "reminded_at" > now() - interval '1 day' LIMIT 1`,
        [ws, provider],
      );
      if (recent.length) throw rateLimited(`${providerName(provider)} was reminded in the last day. Try again tomorrow.`);
      const people: Array<{ user_id: string }> = await tx.query(
        `SELECT DISTINCT a."owner_user_id" AS "user_id" FROM "plugin_accounts" a
           JOIN "workspace_members" m ON m."workspace_id" = a."workspace_id" AND m."user_id" = a."owner_user_id"
          WHERE a."workspace_id" = $1 AND a."provider" = $2 AND a."owner_kind" = 'person' AND a."status" = 'needs_reconnect'`,
        [ws, provider],
      );
      if (!people.length) return { reminded: 0 };
      await tx.query(
        `INSERT INTO "plugin_reminders" ("workspace_id", "provider", "user_id", "reminded_by") SELECT $1, $2, unnest($3::uuid[]), $4`,
        [ws, provider, people.map((person) => person.user_id), actor.userId],
      );
      return { reminded: people.length };
    });
  }
}
