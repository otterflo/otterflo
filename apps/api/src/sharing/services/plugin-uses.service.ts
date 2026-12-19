import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { isUuid } from '../../common/lib/ids.js';
import { primaryRole } from '../../workspaces/services/workspace-access.service.js';
import {
  type AccountFacts,
  accountsNamed,
  type PluginPerson,
  type PluginReader,
  pluginReaderFor,
  ownAccountsAmong,
  pluginStepTarget,
  type TaskAccountFacts,
  taskRunAccounts,
  taskRunPluginReader,
  taskStepAccounts,
  usableAccounts,
} from '../lib/plugin-uses.js';

/**
 * An entry (`x`, of account `a`) that still reaches anyone: not one for a team that uses the
 * account's provider `each_person` (contracts/plugins.md, "Teamspace plugins").
 */
const LIVE_ENTRY = `NOT EXISTS (SELECT 1 FROM "team_plugins" tp WHERE tp."team_id" = x."team_id" AND tp."provider" = a."provider" AND tp."mode" = 'each_person')`;

/** The accounts a plugin call's step used, as the API records them when it stores the event. */
export interface StepAccounts {
  accounts: string[];
  /** The step's input didn't say which account: `accounts` is every one its person could use. */
  unplaced: boolean;
}

/**
 * App accounts in shared chats (contracts/chat-sharing.md, "Plugins"): who could use which account
 * in a chat run of their own, and which account a plugin call's step used. Raw SQL on the plugin
 * tables, so sharing needs no import of the plugins module.
 */
@Injectable()
export class PluginUsesService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** The workspace's app accounts: handles, whose they are, and the teams whose whole folder may use them. */
  async accounts(workspaceId: string): Promise<AccountFacts[]> {
    if (!isUuid(workspaceId)) return [];
    const rows: Array<{ id: string; name: string; handle: string; owner_kind: string; owner_user_id: string | null; team_ids: string[] | null; general: boolean }> =
      await this.dataSource.query(
        // An entry for a team that uses the account's provider each person's way reaches no one
        // (contracts/plugins.md, "Teamspace plugins").
        `SELECT a."id", a."name", a."handle", a."owner_kind", a."owner_user_id",
           (SELECT array_agg(x."team_id") FROM "plugin_account_access" x WHERE x."account_id" = a."id" AND x."subpath" IS NULL AND ${LIVE_ENTRY}) AS "team_ids",
           EXISTS (SELECT 1 FROM "plugin_account_access" x JOIN "teams" t ON t."id" = x."team_id" WHERE x."account_id" = a."id" AND x."subpath" IS NULL AND t."is_general" AND ${LIVE_ENTRY}) AS "general"
         FROM "plugin_accounts" a WHERE a."workspace_id" = $1 ORDER BY lower(a."handle"), a."id"`,
        [workspaceId],
      );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      handle: row.handle,
      ownerKind: row.owner_kind === 'person' ? 'person' : 'workspace',
      ownerUserId: row.owner_user_id,
      teamIds: row.team_ids ?? [],
      general: row.general,
    }));
  }

  /** A member of the workspace as the rule needs them; null when they aren't one. */
  async person(workspaceId: string, userId: string | null): Promise<PluginPerson | null> {
    if (!isUuid(workspaceId) || !userId || !isUuid(userId)) return null;
    const members: Array<{ role: string }> = await this.dataSource.query(
      `SELECT "role" FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2`,
      [workspaceId, userId],
    );
    if (!members.length) return null;
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT t."id" FROM "teams" t
       WHERE t."workspace_id" = $1
         AND (t."is_general" OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = $2))`,
      [workspaceId, userId],
    );
    return { userId, manager: primaryRole(members[0]!.role) !== 'member', teamIds: new Set(rows.map((row) => row.id)) };
  }

  /** One reader's view of the workspace's accounts, as their teams and the accounts' entries are now. */
  async reader(workspaceId: string, userId: string, accounts?: readonly AccountFacts[]): Promise<PluginReader> {
    const [all, person] = await Promise.all([accounts ? Promise.resolve(accounts) : this.accounts(workspaceId), this.person(workspaceId, userId)]);
    return pluginReaderFor(all, person);
  }

  /** The accounts a person could use now in a chat run of theirs, by id: what search may show them. */
  async usable(workspaceId: string, userId: string, accounts?: readonly AccountFacts[]): Promise<string[]> {
    const [all, person] = await Promise.all([accounts ? Promise.resolve(accounts) : this.accounts(workspaceId), this.person(workspaceId, userId)]);
    return usableAccounts(all, person);
  }

  /**
   * The accounts a task run may use (contracts/plugins.md, "Task runs"): those every one of
   * `members` (the run's person and its task's team's members) could use in a run of their own on
   * the task in `folder`, as the accounts and their entries are now. Disconnected ones count: each
   * call checks status. `personId` is the run's person, whose own accounts the team's Each person
   * providers use: always named by the caller, never taken from the order of `members`.
   */
  async forTaskRun(workspaceId: string, folder: { rootId: string; path: string }, members: readonly string[], personId: string | null): Promise<string[]> {
    if (!isUuid(workspaceId)) return [];
    const rows: Array<{ id: string; owner_kind: string; owner_user_id: string | null; provider: string; entries: Array<{ rootId: string; team: string; subpath: string | null }> | null }> =
      await this.dataSource.query(
        `SELECT a."id", a."owner_kind", a."owner_user_id", a."provider",
           (SELECT json_agg(json_build_object('rootId', t."root_id", 'team', t."name", 'subpath', x."subpath"))
              FROM "plugin_account_access" x JOIN "teams" t ON t."id" = x."team_id" WHERE x."account_id" = a."id" AND ${LIVE_ENTRY}) AS "entries"
         FROM "plugin_accounts" a WHERE a."workspace_id" = $1 ORDER BY lower(a."handle"), a."id"`,
        [workspaceId],
      );
    const accounts: TaskAccountFacts[] = rows.map((row) => ({
      id: row.id,
      ownerKind: row.owner_kind === 'person' ? 'person' : 'workspace',
      ownerUserId: row.owner_user_id,
      provider: row.provider,
      entries: (row.entries ?? []).map((entry) => ({ rootId: entry.rootId, folder: entry.subpath ? `/${entry.team}/${entry.subpath}` : null })),
    }));
    const providers = personId ? await this.eachPersonProviders(workspaceId, folder.rootId) : new Set<string>();
    return taskRunAccounts(accounts, folder, members, personId && providers.size ? { personId, providers } : null);
  }

  /**
   * The providers the team whose folder is `rootId` uses `each_person` now (contracts/plugins.md,
   * "Teamspace plugins"): a task run there may use its person's own account of them.
   */
  async eachPersonProviders(workspaceId: string, rootId: string): Promise<Set<string>> {
    if (!isUuid(workspaceId) || !isUuid(rootId)) return new Set();
    const rows: Array<{ provider: string }> = await this.dataSource.query(
      `SELECT tp."provider" FROM "team_plugins" tp JOIN "teams" t ON t."id" = tp."team_id"
        WHERE t."workspace_id" = $1 AND t."root_id" = $2 AND tp."mode" = 'each_person'`,
      [workspaceId, rootId],
    );
    return new Set(rows.map((row) => row.provider));
  }

  /**
   * One reader's view of a task run's parts (contracts/plugins.md, "Task runs", "What people
   * see"): what the run drew from someone's own account shows only to that person.
   */
  async taskReader(workspaceId: string, readerId: string, runPersonId: string, accounts?: readonly AccountFacts[]): Promise<PluginReader> {
    return taskRunPluginReader(accounts ?? (await this.accounts(workspaceId)), readerId, runPersonId);
  }

  /** The ids among `ids` of someone's own accounts in the workspace. */
  async ownAmong(workspaceId: string, ids: readonly string[]): Promise<string[]> {
    return ids.length ? ownAccountsAmong(await this.accounts(workspaceId), ids) : [];
  }

  /**
   * The accounts a task run's `run_plugin_api` or `get_plugin_result` step drew from that hide it
   * from others: someone's own accounts among the run's set (`setIds`), from its input as for a
   * chat run's step. Null when it hides nothing (contracts/plugins.md, "Task runs").
   */
  async forTaskStep(run: { workspaceId: string; startedBy: string }, setIds: readonly string[], tool: { name: string }, input: unknown): Promise<StepAccounts | null> {
    if (!setIds.length) return null;
    const accounts = await this.accounts(run.workspaceId);
    if (!ownAccountsAmong(accounts, setIds).length) return null;
    const target = pluginStepTarget(tool, input);
    let requestAccount: string | null = null;
    if (target.kind === 'request') {
      const rows: Array<{ account_id: string | null }> = await this.dataSource.query(
        `SELECT "account_id" FROM "plugin_calls" WHERE "workspace_id" = $1 AND "user_id" = $2 AND $3 = ANY("request_ids") AND "account_id" IS NOT NULL LIMIT 1`,
        [run.workspaceId, run.startedBy, target.requestId],
      );
      requestAccount = rows[0]?.account_id ?? null;
    }
    return taskStepAccounts(accounts, setIds, target, requestAccount);
  }

  /**
   * The accounts a chat run's `run_plugin_api` or `get_plugin_result` step uses, from its input:
   * the one `plugin` names among those its person can use, or the account of the call that made
   * `requestId`. When the input doesn't say, every account its person could use, `unplaced`.
   */
  async forStep(run: { workspaceId: string; startedBy: string }, tool: { name: string }, input: unknown): Promise<StepAccounts> {
    const accounts = await this.accounts(run.workspaceId);
    const usable = new Set(usableAccounts(accounts, await this.person(run.workspaceId, run.startedBy)));
    const everything: StepAccounts = { accounts: [...usable], unplaced: true };
    const target = pluginStepTarget(tool, input);
    if (target.kind === 'plugin') {
      const named = accountsNamed(
        accounts.filter((account) => usable.has(account.id)),
        target.name,
      );
      return named.length ? { accounts: named, unplaced: false } : everything;
    }
    if (target.kind === 'request') {
      const rows: Array<{ account_id: string | null }> = await this.dataSource.query(
        `SELECT "account_id" FROM "plugin_calls" WHERE "workspace_id" = $1 AND "user_id" = $2 AND $3 = ANY("request_ids") AND "account_id" IS NOT NULL LIMIT 1`,
        [run.workspaceId, run.startedBy, target.requestId],
      );
      const accountId = rows[0]?.account_id;
      return accountId ? { accounts: [accountId], unplaced: false } : everything;
    }
    return everything;
  }
}
