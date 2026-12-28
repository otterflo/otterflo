import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { notInDeletedChat } from '../../chats/lib/deleted-chats.js';
import { notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { type ChatReadAccess, opensRun } from '../../runs/lib/active-runs.js';
import { ACTIVE_RUN_STATUSES } from '../../runs/lib/run-types.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { type AbilityId, abilityLabel, groupOf, isAbility } from '../lib/abilities.js';
import { openPlaces, whereOf } from '../lib/action-places.js';
import { rankAsked } from '../lib/asked.js';
import {
  branchStep,
  type LatelyItem,
  type LatelyOutcome,
  LATELY_DAYS,
  LATELY_LIMIT,
  LATELY_MAX,
  pageOf,
  type PluginLately,
  utcDayStart,
} from '../lib/lately.js';
import { type AccountRow, PluginAccountsService, providerName, seesWhole } from './plugin-accounts.service.js';
import { PluginsListService } from './plugins-list.service.js';

type Json = Record<string, unknown>;
type Role = 'owner' | 'admin' | 'member';

/** The plugins a person sees, for Lately: accounts whole, databases and GitHub's repos by team folder. */
interface Visible {
  accounts: AccountRow[];
  databases: Array<{ id: string; name: string; kind: string }>;
  github: { id: string; name: string } | null;
  /** The team folders they can read (General included), or null for every one (owners and admins). */
  teamIds: string[] | null;
}

/** Each source's rows for the page: one more than asked, so the page knows whether there is a next. */
interface Window {
  before: Date | null;
  take: number;
}

const ACTIVE = [...ACTIVE_RUN_STATUSES];

/** What an action's row carries, as `PluginCallsService.actions` reads it, plus whether its run is still going. */
const CALL_SELECT = `SELECT c."id", c."account_id", c."account_handle", c."provider", c."ability", c."writes", c."items", c."summary", c."outcome", c."agent",
         c."user_id", u."name" AS "person_name", c."routine_id", ro."name" AS "routine_name", c."task_id", c."chat_id",
         c."decided_by", d."name" AS "decided_by_name", c."approval_id", a."requested_for" AS "waiting_for", w."name" AS "waiting_for_name",
         c."run_id", (r."status" = ANY($2::text[])) AS "live", c."created_at"
    FROM "plugin_calls" c
    LEFT JOIN "users" u ON u."id" = c."user_id"
    LEFT JOIN "users" d ON d."id" = c."decided_by"
    LEFT JOIN "routines" ro ON ro."id" = c."routine_id"
    LEFT JOIN "approvals" a ON a."id" = c."approval_id"
    LEFT JOIN "users" w ON w."id" = a."requested_for"
    LEFT JOIN "runs" r ON r."id" = c."run_id"`;

/** A database's runs: one item per run, at its first call to the source tools. */
const QUERY_SELECT = `SELECT q."run_id", q."source_id", q."at", r."agent", r."started_by", u."name" AS "person_name", r."routine_id", ro."name" AS "routine_name",
         r."task_id", r."chat_id", (r."status" = ANY($2::text[])) AS "live"
    FROM (SELECT "run_id", "source_id", min("created_at") AS "at" FROM "run_source_calls" WHERE "source_id" = ANY($1::uuid[]) GROUP BY "run_id", "source_id") q
    JOIN "runs" r ON r."id" = q."run_id"
    LEFT JOIN "users" u ON u."id" = r."started_by"
    LEFT JOIN "routines" ro ON ro."id" = r."routine_id"`;

/** A workspace's conversation branches that reached GitHub, in repos of the team folders asked for (`$3`, null for all). */
const BRANCH_SELECT = `SELECT b."id", b."branch", b."pushed_at", b."pr_number", b."pr_title", b."merged_at", b."task_id", b."chat_id", b."started_by",
         u."name" AS "person_name", b."last_run_id", r."agent", r."routine_id", ro."name" AS "routine_name", (r."status" = ANY($2::text[])) AS "live",
         m."repo", COALESCE(b."merged_at", b."pushed_at") AS "at"
    FROM "github_task_branches" b
    JOIN "repo_mounts" m ON m."id" = b."mount_id"
    LEFT JOIN "runs" r ON r."id" = b."last_run_id"
    LEFT JOIN "routines" ro ON ro."id" = r."routine_id"
    LEFT JOIN "users" u ON u."id" = b."started_by"
   WHERE b."workspace_id" = $1 AND ($3::uuid[] IS NULL OR m."team_id" = ANY($3::uuid[])) AND COALESCE(b."merged_at", b."pushed_at") IS NOT NULL`;

const iso = (value: Date | string): string => new Date(value).toISOString();
const agentOf = (value: unknown): { id: string; name: string } | null => {
  const agent = value as { id?: unknown; name?: unknown } | null;
  return agent && typeof agent.id === 'string' ? { id: agent.id, name: typeof agent.name === 'string' ? agent.name : agent.id } : null;
};

/**
 * The Plugins home's data (contracts/plugins.md, "The Plugins activity"): Lately, what agents and
 * people read and changed through each plugin the caller sees, and the providers agents asked for.
 */
@Injectable()
export class PluginsHomeService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly accounts: PluginAccountsService,
    private readonly list: PluginsListService,
    private readonly tasks: TasksService,
  ) {}

  // --- who sees what ----------------------------------------------------------------------------

  private async visible(actor: Actor, workspaceId: string, role: Role): Promise<Visible> {
    const manager = role !== 'member';
    const rows = await this.accounts.rows(workspaceId);
    const entries = await this.accounts.entries(rows.map((row) => row.id));
    const reach = await this.accounts.personReach(workspaceId, actor.userId, role);
    const accounts = rows.filter((row) => seesWhole(row, entries.get(row.id) ?? [], reach));
    const teamIds = manager
      ? null
      : (
          (await this.db.query(
            `SELECT t."id" FROM "teams" t WHERE t."workspace_id" = $1
               AND (t."is_general" OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = $2))`,
            [workspaceId, actor.userId],
          )) as Array<{ id: string }>
        ).map((row) => row.id);
    const databases: Visible['databases'] = await this.db.query(
      `SELECT s."id", s."name", s."kind" FROM "sources" s WHERE s."workspace_id" = $1 AND ($2::uuid[] IS NULL OR s."team_id" = ANY($2::uuid[])) ORDER BY lower(s."name")`,
      [workspaceId, teamIds],
    );
    const installs: Array<{ id: string; account_login: string }> = await this.db.query(
      `SELECT "id", "account_login" FROM "github_installations" WHERE "workspace_id" = $1 ORDER BY "created_at" LIMIT 1`,
      [workspaceId],
    );
    const github = installs[0] ? { id: installs[0].id, name: `github.com/${installs[0].account_login}` } : null;
    return { accounts, databases, github, teamIds };
  }

  // --- Lately -----------------------------------------------------------------------------------

  /** `GET …/plugins/activity`: each visible plugin's last 7 days and newest item, and a page of items. */
  async activity(actor: Actor, workspaceId: string, query: { plugin?: string; limit?: number; before?: string }) {
    const membership = await this.access.membership(actor, workspaceId);
    const visible = await this.visible(actor, workspaceId, membership.role);
    let { accounts, databases, github } = visible;
    if (query.plugin !== undefined) {
      const id = query.plugin;
      if (!isUuid(id)) throw notFound('Plugin not found.');
      accounts = accounts.filter((account) => account.id === id);
      databases = databases.filter((database) => database.id === id);
      github = github?.id === id ? github : null;
      if (!accounts.length && !databases.length && !github) throw notFound('Plugin not found.');
    }
    const limit = Math.min(Math.max(Number(query.limit) || LATELY_LIMIT, 1), LATELY_MAX);
    const before = query.before ? new Date(query.before) : null;
    const window: Window = { before: before && !Number.isNaN(before.getTime()) ? before : null, take: limit + 1 };
    const now = new Date();
    const since = utcDayStart(now, LATELY_DAYS - 1);
    const accountIds = accounts.map((account) => account.id);
    const databaseIds = databases.map((database) => database.id);
    const names = new Map(databases.map((database) => [database.id, database]));

    const [calls, queries, branches, callDays, queryDays, branchDays, latestCalls, latestQueries, latestBranch] = await Promise.all([
      accountIds.length ? this.callItems(accountIds, window) : [],
      databaseIds.length ? this.queryItems(databaseIds, names, window) : [],
      github ? this.branchItems(workspaceId, github, visible.teamIds, window) : [],
      accountIds.length
        ? this.dayRows(`SELECT "account_id" AS "id", "created_at" AS "at" FROM "plugin_calls" WHERE "account_id" = ANY($1::uuid[]) AND "created_at" >= $2`, [accountIds, since], since)
        : new Map<string, number[]>(),
      databaseIds.length
        ? this.dayRows(
            `SELECT "source_id" AS "id", min("created_at") AS "at" FROM "run_source_calls" WHERE "source_id" = ANY($1::uuid[]) GROUP BY "run_id", "source_id" HAVING min("created_at") >= $2`,
            [databaseIds, since],
            since,
          )
        : new Map<string, number[]>(),
      github
        ? this.dayRows(
            `SELECT $3::uuid AS "id", COALESCE(b."merged_at", b."pushed_at") AS "at" FROM "github_task_branches" b JOIN "repo_mounts" m ON m."id" = b."mount_id"
              WHERE b."workspace_id" = $1 AND COALESCE(b."merged_at", b."pushed_at") >= $2 AND ($4::uuid[] IS NULL OR m."team_id" = ANY($4::uuid[]))`,
            [workspaceId, since, github.id, visible.teamIds],
            since,
          )
        : new Map<string, number[]>(),
      accountIds.length ? this.latestCalls(accountIds) : new Map<string, LatelyItem>(),
      databaseIds.length ? this.latestQueries(databaseIds, names) : new Map<string, LatelyItem>(),
      github ? this.branchItems(workspaceId, github, visible.teamIds, { before: null, take: 1 }) : [],
    ]);

    // Who sees the plugin sees what was done with it; where, only who can open that chat, task or routine.
    const found = [...calls, ...queries, ...branches, ...latestCalls.values(), ...latestQueries.values(), ...latestBranch];
    const reader = { workspaceId, userId: actor.userId, role: membership.role, teamIds: new Set(visible.teamIds) };
    const shown = await openPlaces((sql, params) => this.db.query(sql, params), reader, found.map((item) => item.where));
    for (const item of found) item.where = shown(item.where);

    const live = await this.liveSets(accountIds, databaseIds);
    const empty = () => Array.from({ length: LATELY_DAYS }, () => 0);
    const summary = (id: string, kind: PluginLately['kind'], days: number[] | undefined, latest: LatelyItem | null, isLive: boolean): PluginLately => {
      const counts = days ?? empty();
      return { id, kind, days: counts, total: counts.reduce((sum, count) => sum + count, 0), live: isLive, latest };
    };
    const plugins: PluginLately[] = [
      ...accounts.map((account) => summary(account.id, 'account', callDays.get(account.id), latestCalls.get(account.id) ?? null, live.accounts.has(account.id))),
      ...(github ? [summary(github.id, 'github', branchDays.get(github.id), latestBranch[0] ?? null, latestBranch[0]?.live ?? false)] : []),
      ...databases.map((database) => summary(database.id, 'database', queryDays.get(database.id), latestQueries.get(database.id) ?? null, live.databases.has(database.id))),
    ];
    return { plugins, ...pageOf([...calls, ...queries, ...branches], limit) };
  }

  /** Counts by plugin and UTC day since `since`, from rows of `{ id, at }`. */
  private async dayRows(sql: string, params: unknown[], since: Date): Promise<Map<string, number[]>> {
    const rows: Array<{ id: string; at: Date }> = await this.db.query(sql, params);
    const map = new Map<string, number[]>();
    const first = since.getTime();
    for (const row of rows) {
      const day = Math.floor((new Date(row.at).getTime() - first) / 86_400_000);
      if (day < 0 || day >= LATELY_DAYS) continue;
      const days = map.get(row.id) ?? Array.from({ length: LATELY_DAYS }, () => 0);
      days[day]! += 1;
      map.set(row.id, days);
    }
    return map;
  }

  /** The accounts and databases a run still going has used. */
  private async liveSets(accountIds: string[], databaseIds: string[]): Promise<{ accounts: Set<string>; databases: Set<string> }> {
    const [accounts, databases] = await Promise.all([
      accountIds.length
        ? (this.db.query(
            `SELECT DISTINCT c."account_id" AS "id" FROM "plugin_calls" c JOIN "runs" r ON r."id" = c."run_id" WHERE c."account_id" = ANY($1::uuid[]) AND r."status" = ANY($2::text[])`,
            [accountIds, ACTIVE],
          ) as Promise<Array<{ id: string }>>)
        : [],
      databaseIds.length
        ? (this.db.query(
            `SELECT DISTINCT s."source_id" AS "id" FROM "run_source_calls" s JOIN "runs" r ON r."id" = s."run_id" WHERE s."source_id" = ANY($1::uuid[]) AND r."status" = ANY($2::text[])`,
            [databaseIds, ACTIVE],
          ) as Promise<Array<{ id: string }>>)
        : [],
    ]);
    return { accounts: new Set(accounts.map((row) => row.id)), databases: new Set(databases.map((row) => row.id)) };
  }

  private callItem(row: Json): LatelyItem {
    const ability = String(row.ability);
    const outcome = row.outcome as LatelyOutcome;
    return {
      id: `call:${row.id as string}`,
      plugin: { id: row.account_id as string, kind: 'account', provider: row.provider as string, name: row.account_handle as string },
      summary: row.summary as string,
      effect: ability === 'read' ? 'read' : 'change',
      ability: isAbility(ability) ? { id: ability, label: abilityLabel(row.provider as string, ability as AbilityId) } : null,
      outcome,
      live: row.live === true,
      agent: agentOf(row.agent),
      person: { userId: row.user_id as string, name: (row.person_name as string | null) ?? '' },
      where: whereOf(row),
      decidedBy: row.decided_by ? { userId: row.decided_by as string, name: (row.decided_by_name as string | null) ?? '' } : null,
      waitingFor: outcome === 'waiting' && row.waiting_for ? { userId: row.waiting_for as string, name: (row.waiting_for_name as string | null) ?? '' } : null,
      runId: (row.run_id as string | null) ?? null,
      approvalId: (row.approval_id as string | null) ?? null,
      items: Number(row.items) || 1,
      at: iso(row.created_at as Date),
    };
  }

  private async callItems(accountIds: string[], window: Window): Promise<LatelyItem[]> {
    const rows: Json[] = await this.db.query(
      `${CALL_SELECT} WHERE c."account_id" = ANY($1::uuid[]) AND ($3::timestamptz IS NULL OR c."created_at" < $3) ORDER BY c."created_at" DESC LIMIT $4`,
      [accountIds, ACTIVE, window.before, window.take],
    );
    return rows.map((row) => this.callItem(row));
  }

  private async latestCalls(accountIds: string[]): Promise<Map<string, LatelyItem>> {
    const rows: Json[] = await this.db.query(
      `SELECT DISTINCT ON (x."account_id") x.* FROM (${CALL_SELECT} WHERE c."account_id" = ANY($1::uuid[])) x ORDER BY x."account_id", x."created_at" DESC`,
      [accountIds, ACTIVE],
    );
    return new Map(rows.map((row) => [row.account_id as string, this.callItem(row)]));
  }

  private queryItem(row: Json, names: Map<string, { name: string; kind: string }>): LatelyItem {
    const database = names.get(row.source_id as string);
    return {
      id: `query:${row.run_id as string}:${row.source_id as string}`,
      plugin: { id: row.source_id as string, kind: 'database', provider: database?.kind ?? 'postgres', name: database?.name ?? '' },
      summary: `Read ${database?.name ?? 'the database'}`,
      effect: 'read',
      ability: { id: 'read', label: 'Query tables' },
      outcome: 'ran',
      live: row.live === true,
      agent: agentOf(row.agent),
      person: row.started_by ? { userId: row.started_by as string, name: (row.person_name as string | null) ?? '' } : null,
      where: whereOf(row),
      decidedBy: null,
      waitingFor: null,
      runId: row.run_id as string,
      approvalId: null,
      items: 1,
      at: iso(row.at as Date),
    };
  }

  private async queryItems(databaseIds: string[], names: Map<string, { name: string; kind: string }>, window: Window): Promise<LatelyItem[]> {
    const rows: Json[] = await this.db.query(
      `${QUERY_SELECT} WHERE ($3::timestamptz IS NULL OR q."at" < $3) ORDER BY q."at" DESC LIMIT $4`,
      [databaseIds, ACTIVE, window.before, window.take],
    );
    return rows.map((row) => this.queryItem(row, names));
  }

  private async latestQueries(databaseIds: string[], names: Map<string, { name: string; kind: string }>): Promise<Map<string, LatelyItem>> {
    const rows: Json[] = await this.db.query(
      `SELECT DISTINCT ON (x."source_id") x.* FROM (${QUERY_SELECT}) x ORDER BY x."source_id", x."at" DESC`,
      [databaseIds, ACTIVE],
    );
    return new Map(rows.map((row) => [row.source_id as string, this.queryItem(row, names)]));
  }

  private async branchItems(workspaceId: string, github: { id: string; name: string }, teamIds: string[] | null, window: Window): Promise<LatelyItem[]> {
    const rows: Json[] = await this.db.query(
      `${BRANCH_SELECT} AND ($4::timestamptz IS NULL OR COALESCE(b."merged_at", b."pushed_at") < $4) ORDER BY "at" DESC LIMIT $5`,
      [workspaceId, ACTIVE, teamIds, window.before, window.take],
    );
    return rows.flatMap((row) => {
      const step = branchStep({
        branch: row.branch as string,
        repo: row.repo as string,
        pushedAt: row.pushed_at ? new Date(row.pushed_at as Date) : null,
        prNumber: row.pr_number === null || row.pr_number === undefined ? null : Number(row.pr_number),
        prTitle: (row.pr_title as string | null) ?? null,
        mergedAt: row.merged_at ? new Date(row.merged_at as Date) : null,
      });
      if (!step) return [];
      const item: LatelyItem = {
        id: `branch:${row.id as string}`,
        plugin: { id: github.id, kind: 'github', provider: 'github', name: github.name },
        summary: step.summary,
        effect: 'change',
        ability: { id: 'push', label: 'Push to GitHub' },
        outcome: 'ran',
        live: row.live === true,
        agent: agentOf(row.agent),
        person: row.started_by ? { userId: row.started_by as string, name: (row.person_name as string | null) ?? '' } : null,
        where: row.routine_id
          ? { kind: 'routine', routineId: row.routine_id as string, name: (row.routine_name as string | null) ?? '' }
          : row.task_id
            ? { kind: 'task', taskId: row.task_id as string, title: null }
            : row.chat_id
              ? { kind: 'chat', chatId: row.chat_id as string }
              : null,
        decidedBy: null,
        waitingFor: null,
        runId: (row.last_run_id as string | null) ?? null,
        approvalId: null,
        items: 1,
        at: step.at.toISOString(),
      };
      return [item];
    });
  }

  // --- Agents asked for -------------------------------------------------------------------------

  /** `GET …/plugins/asked`: providers runs needed and the caller has no plugin of, ranked, each with the newest run they can open. */
  async asked(actor: Actor, workspaceId: string) {
    const membership = await this.access.membership(actor, workspaceId);
    const now = new Date();
    const rows: Array<{ provider: string; run_id: string; last_at: Date }> = await this.db.query(
      `SELECT a."provider", a."run_id", a."last_at" FROM "plugin_asks" a WHERE a."workspace_id" = $1 AND a."last_at" >= $2`,
      [workspaceId, new Date(now.getTime() - 30 * 86_400_000)],
    );
    if (!rows.length) return { asked: [] };
    const { plugins } = await this.list.list(actor, workspaceId);
    const connected = new Set(plugins.filter((plugin) => plugin.status !== 'disconnected').map((plugin) => plugin.provider));
    const ranked = rankAsked(
      rows.map((row) => ({ provider: row.provider, runId: row.run_id, lastAt: new Date(row.last_at) })),
      { connected, now, nameOf: providerName },
    );
    if (!ranked.length) return { asked: [] };
    const places = await this.openable(actor, workspaceId, membership.role, ranked.flatMap((entry) => entry.asks.slice(0, 20).map((ask) => ask.runId)));
    return {
      asked: ranked.map((entry) => {
        const ask = entry.asks.slice(0, 20).find((candidate) => places.has(candidate.runId));
        const place = ask ? places.get(ask.runId)! : null;
        return {
          provider: entry.provider,
          providerName: providerName(entry.provider),
          group: groupOf(entry.provider),
          runs: entry.runs,
          lastAt: entry.lastAt.toISOString(),
          latest: ask && place ? { runId: ask.runId, agent: place.agent, person: place.person, where: place.where, at: ask.lastAt.toISOString() } : null,
        };
      }),
    };
  }

  /**
   * The runs among `runIds` the caller may open with their content (`RunsService.findForActor`:
   * their own, a chat they read, a task whose team they reach), each with its agent, person and
   * place, titled. A deleted chat's runs are nobody's to open.
   */
  private async openable(
    actor: Actor,
    workspaceId: string,
    role: Role,
    runIds: string[],
  ): Promise<Map<string, { agent: { id: string; name: string } | null; person: { userId: string; name: string }; where: Json | null }>> {
    const ids = [...new Set(runIds)].filter(isUuid);
    const open = new Map<string, { agent: { id: string; name: string } | null; person: { userId: string; name: string }; where: Json | null }>();
    if (!ids.length) return open;
    const runs: Array<{
      id: string;
      kind: 'chat' | 'task' | 'fix';
      task_id: string | null;
      chat_id: string | null;
      routine_id: string | null;
      started_by: string;
      agent: unknown;
      person_name: string | null;
      chat_title: string | null;
      chat_access: ChatReadAccess | null;
      routine_name: string | null;
    }> = await this.db.query(
      `SELECT r."id", r."kind", r."task_id", r."chat_id", r."routine_id", r."started_by", r."agent", u."name" AS "person_name",
              c."title" AS "chat_title",
              CASE WHEN c."id" IS NULL THEN NULL WHEN c."created_by" = $3 THEN 'owner' ELSE m."access" END AS "chat_access",
              ro."name" AS "routine_name"
         FROM "runs" r
         LEFT JOIN "users" u ON u."id" = r."started_by"
         LEFT JOIN "chats" c ON c."id" = r."chat_id"
         LEFT JOIN "chat_members" m ON m."chat_id" = r."chat_id" AND m."user_id" = $3
         LEFT JOIN "routines" ro ON ro."id" = r."routine_id"
        WHERE r."id" = ANY($1::uuid[]) AND r."workspace_id" = $2 AND ${notInDeletedChat('r."chat_id"')}`,
      [ids, workspaceId, actor.userId],
    );
    const viewer = { userId: actor.userId, role };
    const taskIds = [...new Set(runs.filter((run) => run.kind === 'task' && run.task_id && run.started_by !== actor.userId).map((run) => run.task_id!))];
    const reached = new Set<string>();
    if (role === 'member') {
      for (const taskId of taskIds) if (await this.tasks.canSeeRuns(actor, workspaceId, taskId)) reached.add(taskId);
    }
    const visible = runs.filter((run) => opensRun({ kind: run.kind, taskId: run.task_id, startedBy: run.started_by }, viewer, { chatAccess: run.chat_access, reachesTask: run.task_id ? reached.has(run.task_id) : false }));
    const titles = await this.taskTitles(workspaceId, [...new Set(visible.map((run) => run.task_id).filter((id): id is string => !!id))]);
    for (const run of visible) {
      const where = run.routine_id
        ? { kind: 'routine', routineId: run.routine_id, name: run.routine_name ?? '' }
        : run.kind === 'task' && run.task_id
          ? { kind: 'task', taskId: run.task_id, title: titles.get(run.task_id) ?? null }
          : run.chat_id
            ? { kind: 'chat', chatId: run.chat_id, title: run.chat_title }
            : null;
      open.set(run.id, { agent: agentOf(run.agent), person: { userId: run.started_by, name: run.person_name ?? '' }, where });
    }
    return open;
  }

  /** The tasks' titles, from the file that owns each readable ID (as the Running list reads them). */
  private async taskTitles(workspaceId: string, taskIds: string[]): Promise<Map<string, string>> {
    if (!taskIds.length) return new Map();
    const rows: Array<{ task_id: string; title: string }> = await this.db.query(
      `SELECT ti."task_id", own."title" FROM "task_ids" ti
         JOIN LATERAL (
           SELECT o."title" FROM "task_index" o
            WHERE o."workspace_id" = ti."workspace_id" AND o."task_id" = ti."task_id" AND o."root_id" = ti."root_id"
            ORDER BY (o."node_id" = ti."node_id") DESC NULLS LAST, o."id_claimed_at" NULLS LAST, o."node_id"
            LIMIT 1
         ) own ON true
        WHERE ti."workspace_id" = $1 AND ti."task_id" = ANY($2::text[])`,
      [workspaceId, taskIds],
    );
    return new Map(rows.map((row) => [row.task_id, row.title]));
  }
}
