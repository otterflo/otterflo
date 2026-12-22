import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { type LookupEntry, type LookupPrice, LOOKUPS, lookupById, lookupCategoryById, lookupsInCategory } from '@otterflo/lookups';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { CloudService } from '../../cloud/services/cloud.service.js';
import { type AccessEntry, providerName, seesWhole } from '../../plugins/services/plugin-accounts.service.js';
import { LedgerService } from '../../spend/services/ledger.service.js';
import { fakeWebResolve } from '../../web-tools/lib/fake-cloud-web.js';
import { resolveAll } from '../../web-tools/lib/web-address.js';
import { SEARCH_PRICE_PER } from '../../web-tools/lib/web-wire.js';
import { WebToolsService } from '../../web-tools/services/web-tools.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type {
  AnsweredByViewDto,
  AnswererDto,
  AnswerersDto,
  BackendReason,
  LookupCategoryPageDto,
  LookupRowDto,
  LookupSettingsDto,
  LookupsBackendDto,
  LookupsPageDto,
  TeamLookupDto,
  TeamRowDto,
  TeamTargetClearedDto,
} from '../dto/lookups.dto.js';
import { DEFAULT_MONTHLY_CAP_CENTS } from '../entities/lookup-setting.entity.js';
import { FakeCloudLookups, type FakeCloudLookupsSeed } from '../lib/fake-cloud-lookups.js';
import type { LookupBackend } from '../lib/lookup-client.js';
import { answeredLine, categoryCard, categoryCards, type LookupState, lookupList, lookupRow, type NamedSwitch, offLine, type PageInputs, teamRow } from '../lib/lookup-pages.js';
import { LOOKUP_ENTRIES, type LookupToolset } from '../lib/lookup-tools.js';
import { createLookupToolset, type LookupSpend } from '../lib/lookup-toolset.js';
import { centsOf } from '../lib/lookup-wire.js';
import { startNewTeamFolder } from '../lib/new-team-folders.js';
import { ALL_TARGET, categoryTarget, lookupOn, lookupTarget, parseTarget, workspaceLookupRow } from '../lib/switches.js';
import { LookupAvailabilityService } from './lookup-availability.service.js';
import { LookupSpendService, monthResetsAt, usageMonth } from './lookup-spend.service.js';

/** The team id the unique index reads for "no team". */
const NO_TEAM = '00000000-0000-0000-0000-000000000000';
const PEOPLE_ONLY = 'Lookups are changed signed in, in Otterflo: not with an API key or by an agent.';

/** Who a lookup call or a listing is for: a run's person in its run, or a connected agent's or a key's owner. */
export interface LookupCaller {
  workspaceId: string;
  userId: string;
  /** The run, for a run token's calls: its team folder, limit and budgets. Null outside a run. */
  runId: (() => Promise<string>) | null;
  signal?: AbortSignal;
}

/** What one request's MCP server gets: the lookups it lists, the lines for its instructions, and the toolset. */
export interface ListedLookups {
  listed: LookupEntry[];
  instructions: string[];
  toolset: () => LookupToolset;
}

interface AccountLite {
  id: string;
  provider: string;
  name: string;
  handle: string;
  owner_kind: 'workspace' | 'person';
  owner_user_id: string | null;
  status: string;
  created_by: string | null;
  created_by_name: string | null;
}

interface SwitchRow {
  team_id: string | null;
  target: string;
  on: boolean;
  answered_by_account_id: string | null;
  set_by: string | null;
  set_by_name: string | null;
  set_at: Date | null;
}

/**
 * The built-in lookups' side of the server (contracts/lookups.md, "The product API"): which lookups
 * a caller has (switches × availability × team folder), each caller's toolset with its spend, the
 * Lookups pages' data and their settings. The lookup service is the web service's (WebToolsService).
 */
@Injectable()
export class LookupsService {
  private readonly logger = new Logger(LookupsService.name);
  /** The fake lookup service, when `OTTERFLO_CLOUD=fake`: tests read its calls. */
  readonly fake: FakeCloudLookups | null;
  private readonly resolve;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly cloud: CloudService,
    private readonly web: WebToolsService,
    private readonly availability: LookupAvailabilityService,
    private readonly spend: LookupSpendService,
    private readonly ledger: LedgerService,
    private readonly access: WorkspaceAccessService,
    @InjectEnv() private readonly env: Env,
  ) {
    if (cloud.fake) {
      this.fake = new FakeCloudLookups(cloud.fake, (cloud.seed().cloud?.lookups ?? {}) as FakeCloudLookupsSeed);
      this.fake.attach();
    } else {
      this.fake = null;
    }
    this.resolve = cloud.fake ? fakeWebResolve(resolveAll) : resolveAll;
  }

  // --- what a caller has ------------------------------------------------------------------------

  /** The lookup service now, or null: chosen as the web service is. */
  backend(): Promise<LookupBackend | null> {
    return this.web.lookupBackend();
  }

  /** Every lookup's state on a backend: the lookup service's availability, and the web tools' own condition. */
  private async states(backend: LookupBackend | null, workspaceId: string | null): Promise<Map<string, LookupState>> {
    const states = new Map<string, LookupState>();
    const known = backend ? await this.availability.of(backend, workspaceId) : null;
    for (const entry of LOOKUPS) {
      if (entry.webTool) {
        states.set(entry.id, { available: backend !== null, reason: backend ? null : 'not_offered', price: this.webPrice(entry.id) });
        continue;
      }
      const state = known?.lookups.get(entry.id);
      states.set(entry.id, state ? { ...state, price: state.price ?? null } : { available: false, reason: 'not_offered', price: null });
    }
    return states;
  }

  /** web_search's and web_fetch's prices, as the web tools charge them: a search per 10 results (from its limit), a page per call. */
  private webPrice(id: string): LookupPrice {
    if (id === 'web_search') {
      const micros = Math.round(this.env.WEB_SEARCH_PRICE_CENTS * 10_000);
      return { unit: 'results', micros, fromMicros: micros, per: SEARCH_PRICE_PER, unitsFrom: 'limit', missesCharged: false };
    }
    const micros = Math.round(this.env.WEB_FETCH_PRICE_CENTS * 10_000);
    return { unit: 'call', micros, fromMicros: micros, missesCharged: false };
  }

  private async switches(workspaceId: string): Promise<NamedSwitch[]> {
    const rows: SwitchRow[] = await this.db.query(
      `SELECT s."team_id", s."target", s."on", s."answered_by_account_id", s."set_by", u."name" AS "set_by_name", s."set_at"
       FROM "lookup_switches" s LEFT JOIN "users" u ON u."id" = s."set_by" WHERE s."workspace_id" = $1`,
      [workspaceId],
    );
    return rows.map((row) => ({
      teamId: row.team_id,
      target: row.target,
      on: row.on,
      answeredByAccountId: row.answered_by_account_id,
      setBy: row.set_by,
      setByName: row.set_by_name,
      setAt: row.set_at,
    }));
  }

  private async roleOf(workspaceId: string, userId: string): Promise<'owner' | 'admin' | 'member' | null> {
    const rows: Array<{ role: string }> = await this.db.query(`SELECT "role" FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2`, [workspaceId, userId]);
    if (!rows[0]) return null;
    const roles = rows[0].role.split(',').map((role) => role.trim());
    return roles.includes('owner') ? 'owner' : roles.includes('admin') ? 'admin' : 'member';
  }

  /** A person's teams in a workspace, General included. */
  private async teamIdsOf(workspaceId: string, userId: string): Promise<Set<string>> {
    const rows: Array<{ id: string }> = await this.db.query(
      `SELECT t."id" FROM "teams" t WHERE t."workspace_id" = $1 AND (t."is_general" OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = $2))`,
      [workspaceId, userId],
    );
    return new Set(rows.map((row) => row.id));
  }

  /** The workspace's own plugin accounts a person can see (contracts/plugins.md, "Who sees which plugin"). */
  private async visibleAccounts(workspaceId: string, userId: string, role: 'owner' | 'admin' | 'member', ids?: readonly string[]): Promise<AccountLite[]> {
    const accounts: AccountLite[] = await this.db.query(
      `SELECT a."id", a."provider", a."name", a."handle", a."owner_kind", a."owner_user_id", a."status", a."created_by", c."name" AS "created_by_name"
       FROM "plugin_accounts" a LEFT JOIN "users" c ON c."id" = a."created_by"
       WHERE a."workspace_id" = $1 AND a."owner_kind" = 'workspace' AND a."status" <> 'disconnected' AND ($2::uuid[] IS NULL OR a."id" = ANY($2::uuid[]))
       ORDER BY lower(a."name"), a."id"`,
      [workspaceId, ids ? [...ids] : null],
    );
    if (!accounts.length) return [];
    const entries = await this.entries(accounts.map((account) => account.id));
    const reach = { workspaceId, userId, role, teamIds: await this.teamIdsOf(workspaceId, userId), kind: 'chat' as const, folder: null };
    return accounts.filter((account) => seesWhole(account, entries.get(account.id) ?? [], reach));
  }

  private async entries(accountIds: readonly string[]): Promise<Map<string, AccessEntry[]>> {
    const map = new Map<string, AccessEntry[]>();
    if (!accountIds.length) return map;
    const rows: Array<{ account_id: string; team_id: string; name: string; root_id: string; is_general: boolean; subpath: string | null }> = await this.db.query(
      `SELECT x."account_id", x."team_id", t."name", t."root_id", t."is_general", x."subpath" FROM "plugin_account_access" x JOIN "teams" t ON t."id" = x."team_id" WHERE x."account_id" = ANY($1::uuid[])`,
      [accountIds],
    );
    for (const row of rows) {
      const list = map.get(row.account_id) ?? [];
      list.push({ teamId: row.team_id, name: row.name, rootId: row.root_id, isGeneral: row.is_general, subpath: row.subpath });
      map.set(row.account_id, list);
    }
    return map;
  }

  /**
   * The lookups one caller has now (contracts/lookups.md, "Which lookups a caller has"), and the
   * lines its MCP server's instructions gain for the ones turned off. Null when the server has no
   * lookup service. The tool rules are the gate's, as for every tool.
   */
  async listedFor(caller: LookupCaller): Promise<ListedLookups | null> {
    const backend = await this.backend();
    if (!backend) return null;
    const [states, switches, teamId] = await Promise.all([
      this.states(backend, caller.workspaceId),
      this.switches(caller.workspaceId),
      (async () => this.spend.teamOfRun(caller.runId ? await caller.runId() : null))(),
    ]);
    const listed: LookupEntry[] = [];
    const off: string[] = [];
    const answered: Array<{ entry: LookupEntry; accountId: string }> = [];
    for (const entry of LOOKUP_ENTRIES) {
      if (!states.get(entry.id)?.available) continue;
      if (lookupOn(switches, entry, teamId)) {
        listed.push(entry);
        continue;
      }
      const row = workspaceLookupRow(switches, entry.id);
      if (row && !row.on && row.answeredByAccountId) answered.push({ entry, accountId: row.answeredByAccountId });
      else off.push(entry.title);
    }
    const instructions: string[] = [];
    if (answered.length) {
      const role = (await this.roleOf(caller.workspaceId, caller.userId)) ?? 'member';
      const accounts = new Map((await this.visibleAccounts(caller.workspaceId, caller.userId, role, answered.map((one) => one.accountId))).map((account) => [account.id, account]));
      for (const one of answered) {
        const account = accounts.get(one.accountId);
        if (account) instructions.push(answeredLine(one.entry, { providerName: providerName(account.provider), name: account.name }));
        else off.push(one.entry.title);
      }
    }
    const line = offLine(off);
    if (line) instructions.push(line);
    const listedIds = new Set(listed.map((entry) => entry.id));
    return {
      listed,
      instructions,
      toolset: () => this.toolsetFor(caller, backend, states, listedIds, teamId),
    };
  }

  private toolsetFor(caller: LookupCaller, backend: LookupBackend, states: Map<string, LookupState>, listed: ReadonlySet<string>, teamId: string | null): LookupToolset {
    const spend: LookupSpend = {
      hold: async (entry, holdMicros) => {
        const holdCents = centsOf(holdMicros);
        const runId = caller.runId ? await caller.runId() : null;
        const usage = { workspaceId: caller.workspaceId, lookup: entry.id, teamId };
        // The monthly cap first, then the budgets, as the web tools hold theirs.
        const month = await this.spend.hold({ ...usage, holdCents });
        const charge = { runId, workspaceId: caller.workspaceId, userId: caller.userId, teamId: null, ownPlanToo: true };
        let ledgerMonth: string;
        try {
          ledgerMonth = await this.ledger.pluginHold({ ...charge, cents: holdCents });
        } catch (error) {
          await this.spend.settle({ ...usage, month, heldCents: holdCents, spentCents: 0, answered: false }).catch(() => undefined);
          throw error;
        }
        return {
          settle: async (spentMicros) => {
            const spentCents = spentMicros === null ? 0 : Math.min(centsOf(spentMicros), holdCents);
            await this.spend
              .settle({ ...usage, month, heldCents: holdCents, spentCents, answered: spentMicros !== null })
              .catch((error: unknown) => this.logger.warn(`A ${entry.id} call's lookup usage wasn't settled: ${error instanceof Error ? error.message : String(error)}`));
            await this.ledger.pluginSettle({ ...charge, month: ledgerMonth, heldCents: holdCents, spentCents });
          },
        };
      },
    };
    return createLookupToolset({
      backend,
      workspaceId: caller.workspaceId,
      userId: caller.userId,
      // Only hosted Otterflo names its person, and only to its own cloud.
      hosted: this.cloud.mode === 'hosted' && backend.kind === 'cloud',
      listed,
      priceOf: (entry) => states.get(entry.id)?.price ?? entry.price,
      spend,
      resolve: this.resolve,
      signal: caller.signal,
      onPriceChanged: () => this.availability.invalidate(),
      onProblem: (message) => this.logger.warn(message),
    });
  }

  /** A team folder made now starts off when the workspace says so (TeamsService.create calls the lib in its transaction). */
  async onTeamCreated(workspaceId: string, teamId: string): Promise<void> {
    await startNewTeamFolder(this.db, workspaceId, teamId);
  }

  // --- the pages --------------------------------------------------------------------------------

  private async backendView(actor: Actor): Promise<{ view: LookupsBackendDto; backend: LookupBackend | null }> {
    const canLink = this.cloud.mode === 'self_hosted' && !actor.apiKey && (await this.cloud.isServerAdmin(actor).catch(() => false));
    const backend = await this.backend();
    if (backend?.kind === 'own') return { view: { kind: 'own', ready: true, reason: null, canLink }, backend };
    if (this.cloud.mode === 'off') return { view: { kind: 'none', ready: false, reason: 'off', canLink }, backend: null };
    const block = await this.cloud.block('models');
    if (!block) return { view: { kind: 'cloud', ready: true, reason: null, canLink }, backend };
    const reason = block as BackendReason;
    return { view: { kind: backend ? 'cloud' : 'none', ready: false, reason, canLink }, backend };
  }

  private async inputs(workspaceId: string, backend: LookupBackend | null): Promise<PageInputs> {
    const [states, switches, usage] = await Promise.all([this.states(backend, workspaceId), this.switches(workspaceId), this.spend.usage(workspaceId)]);
    return { states, switches, usage };
  }

  private async settingsOf(workspaceId: string): Promise<LookupSettingsDto> {
    const rows: Array<{ monthly_cap_cents: string | null; new_team_folders_on: boolean }> = await this.db.query(
      `SELECT "monthly_cap_cents", "new_team_folders_on" FROM "lookup_settings" WHERE "workspace_id" = $1`,
      [workspaceId],
    );
    const row = rows[0];
    if (!row) return { monthlyCapCents: DEFAULT_MONTHLY_CAP_CENTS, newTeamFoldersOn: true };
    return { monthlyCapCents: row.monthly_cap_cents === null ? null : Number(row.monthly_cap_cents), newTeamFoldersOn: row.new_team_folders_on };
  }

  /** `GET /v1/workspaces/:id/lookups` (P9). */
  async page(actor: Actor, workspaceId: string): Promise<LookupsPageDto> {
    const membership = await this.access.membership(actor, workspaceId);
    const ws = membership.workspace.id;
    const { view, backend } = await this.backendView(actor);
    const [inputs, settings] = await Promise.all([this.inputs(ws, backend), this.settingsOf(ws)]);
    const totals = inputs.usage.reduce((sum, line) => ({ cents: sum.cents + line.spentCents, calls: sum.calls + line.calls }), { cents: 0, calls: 0 });
    return {
      backend: view,
      month: usageMonth(),
      resetsAt: monthResetsAt().toISOString(),
      cap: { monthlyCapCents: settings.monthlyCapCents, spentCents: Math.round(totals.cents * 10_000) / 10_000, calls: totals.calls },
      newTeamFoldersOn: settings.newTeamFoldersOn,
      canManage: this.canManage(actor, membership.role),
      categories: categoryCards(inputs),
      lookups: lookupList(inputs),
    };
  }

  private canManage(actor: Actor, role: string): boolean {
    return !actor.apiKey && !actor.run && role !== 'member';
  }

  /** `GET /v1/workspaces/:id/lookups/categories/:category` (P10). */
  async categoryPage(actor: Actor, workspaceId: string, categoryId: string): Promise<LookupCategoryPageDto> {
    const membership = await this.access.membership(actor, workspaceId);
    const category = lookupCategoryById(categoryId);
    if (!category) throw notFound('No such category of lookups.');
    const ws = membership.workspace.id;
    const backend = await this.backend();
    const [inputs, settings, teams] = await Promise.all([
      this.inputs(ws, backend),
      this.settingsOf(ws),
      this.db.query(`SELECT "id", "name" FROM "teams" WHERE "workspace_id" = $1 ORDER BY "is_general" DESC, lower("name"), "created_at"`, [ws]) as Promise<Array<{ id: string; name: string }>>,
    ]);
    const card = categoryCard(category, inputs);
    const answeredBy = await this.answeredByViews(ws, actor.userId, membership.role, inputs);
    return {
      category: card,
      teams: teams.map((team) => teamRow(team, category.id, inputs)),
      newTeamFoldersOn: settings.newTeamFoldersOn,
      canManage: this.canManage(actor, membership.role),
      lookups: lookupsInCategory(category.id).map((entry) => lookupRow(entry, inputs, answeredBy.get(entry.id) ?? null)),
    };
  }

  /** What answers each lookup turned off, for the accounts the person can see. */
  private async answeredByViews(workspaceId: string, userId: string, role: 'owner' | 'admin' | 'member', inputs: PageInputs): Promise<Map<string, AnsweredByViewDto>> {
    const rows = inputs.switches.filter((row) => row.teamId === null && row.target.startsWith('lookup:') && !row.on && row.answeredByAccountId);
    const views = new Map<string, AnsweredByViewDto>();
    if (!rows.length) return views;
    const accounts = new Map((await this.visibleAccounts(workspaceId, userId, role, rows.map((row) => row.answeredByAccountId!))).map((account) => [account.id, account]));
    for (const row of rows) {
      const account = accounts.get(row.answeredByAccountId!);
      if (!account) continue;
      views.set(row.target.slice('lookup:'.length), {
        accountId: account.id,
        provider: account.provider,
        providerName: providerName(account.provider),
        name: account.name,
        handle: account.handle,
        owner: { kind: 'workspace' },
        setBy: row.setBy ? { userId: row.setBy, name: row.setByName ?? 'Someone' } : null,
      });
    }
    return views;
  }

  /** `GET /v1/workspaces/:id/lookups/:lookup/answerers` (P11's menu). */
  async answerers(actor: Actor, workspaceId: string, lookupId: string): Promise<AnswerersDto> {
    const membership = await this.access.membership(actor, workspaceId);
    const entry = lookupById(lookupId);
    if (!entry) throw notFound('No such lookup.');
    const ws = membership.workspace.id;
    const accounts = await this.visibleAccounts(ws, actor.userId, membership.role);
    const view = (account: AccountLite): AnswererDto => ({
      accountId: account.id,
      provider: account.provider,
      providerName: providerName(account.provider),
      name: account.name,
      handle: account.handle,
      owner: { kind: 'workspace' },
      createdBy: account.created_by ? { userId: account.created_by, name: account.created_by_name ?? 'Someone' } : null,
    });
    const suggested = accounts.filter((account) => entry.answerProviders.includes(account.provider)).map(view);
    const others = accounts.filter((account) => !entry.answerProviders.includes(account.provider)).map(view);
    const connected: Array<{ provider: string }> = await this.db.query(`SELECT DISTINCT "provider" FROM "plugin_accounts" WHERE "workspace_id" = $1 AND "status" <> 'disconnected'`, [ws]);
    const have = new Set(connected.map((row) => row.provider));
    return { suggested, others, connectProviders: entry.answerProviders.filter((provider) => !have.has(provider)) };
  }

  // --- changes ---------------------------------------------------------------------------------

  /** An owner's or admin's change, signed in: members, API keys and agents get 403. */
  private async manager(actor: Actor, workspaceId: string): Promise<{ workspaceId: string; role: 'owner' | 'admin' }> {
    if (actor.apiKey || actor.run) throw forbidden(PEOPLE_ONLY);
    const membership = await this.access.requireAdmin(actor, workspaceId, 'change lookups');
    return { workspaceId: membership.workspace.id, role: membership.role === 'owner' ? 'owner' : 'admin' };
  }

  private async upsertSwitch(input: { workspaceId: string; teamId: string | null; target: string; on: boolean; answeredBy: string | null; setBy: string }): Promise<void> {
    await this.db.query(
      `INSERT INTO "lookup_switches" ("workspace_id", "team_id", "target", "on", "answered_by_account_id", "set_by", "set_at") VALUES ($1, $2, $3, $4, $5, $6, now())
       ON CONFLICT ("workspace_id", (COALESCE("team_id", '${NO_TEAM}'::uuid)), "target") DO UPDATE SET
         "on" = EXCLUDED."on", "answered_by_account_id" = EXCLUDED."answered_by_account_id", "set_by" = EXCLUDED."set_by", "set_at" = now()`,
      [input.workspaceId, input.teamId, input.target, input.on, input.answeredBy, input.setBy],
    );
  }

  /** `PUT /v1/workspaces/:id/lookups/categories/:category`: answers the category page. */
  async setCategory(actor: Actor, workspaceId: string, categoryId: string, on: boolean): Promise<LookupCategoryPageDto> {
    const { workspaceId: ws } = await this.manager(actor, workspaceId);
    if (!lookupCategoryById(categoryId)) throw notFound('No such category of lookups.');
    await this.upsertSwitch({ workspaceId: ws, teamId: null, target: categoryTarget(categoryId), on, answeredBy: null, setBy: actor.userId });
    return this.categoryPage(actor, ws, categoryId);
  }

  /** `PUT /v1/workspaces/:id/lookups/:lookup`: answers the lookup's row. */
  async setLookup(actor: Actor, workspaceId: string, lookupId: string, input: { on?: boolean; answeredBy?: { accountId: string } | null }): Promise<LookupRowDto> {
    const { workspaceId: ws, role } = await this.manager(actor, workspaceId);
    const entry = lookupById(lookupId);
    if (!entry) throw notFound('No such lookup.');
    if (input.on === undefined && input.answeredBy === undefined) throw invalid('Say on, or what answers it instead.');
    if (entry.webTool && input.answeredBy !== undefined) throw invalid(`${entry.title} takes on or off only.`);
    const switches = await this.switches(ws);
    const row = workspaceLookupRow(switches, entry.id);
    const on = input.on ?? row?.on ?? true;
    let answeredBy: string | null = row?.answeredByAccountId ?? null;
    if (input.answeredBy !== undefined) {
      if (input.answeredBy === null) answeredBy = null;
      else {
        if (on) throw invalid('Only a lookup that is off can be answered by a plugin.');
        const accountId = input.answeredBy.accountId;
        if (!isUuid(accountId)) throw invalid("That plugin account isn't one of this workspace's.");
        const [account] = await this.visibleAccounts(ws, actor.userId, role, [accountId]);
        if (!account) throw invalid("That plugin account isn't one of this workspace's shared accounts you can see.");
        answeredBy = account.id;
      }
    }
    // Turning a lookup on clears what answered it instead.
    if (on) answeredBy = null;
    await this.upsertSwitch({ workspaceId: ws, teamId: null, target: lookupTarget(entry.id), on, answeredBy, setBy: actor.userId });
    const inputs = await this.inputs(ws, await this.backend());
    const views = await this.answeredByViews(ws, actor.userId, role, inputs);
    return lookupRow(entry, inputs, views.get(entry.id) ?? null);
  }

  private async team(workspaceId: string, teamId: string): Promise<{ id: string; name: string }> {
    if (!isUuid(teamId)) throw notFound('Team not found.');
    const rows: Array<{ id: string; name: string }> = await this.db.query(`SELECT "id", "name" FROM "teams" WHERE "workspace_id" = $1 AND "id" = $2`, [workspaceId, teamId]);
    if (!rows[0]) throw notFound('Team not found.');
    return rows[0];
  }

  /** `PUT /v1/workspaces/:id/teams/:teamId/lookups/categories/:category`: answers the team's row. */
  async setTeamCategory(actor: Actor, workspaceId: string, teamId: string, categoryId: string, on: boolean): Promise<TeamRowDto> {
    const { workspaceId: ws } = await this.manager(actor, workspaceId);
    const team = await this.team(ws, teamId);
    if (!lookupCategoryById(categoryId)) throw notFound('No such category of lookups.');
    await this.upsertSwitch({ workspaceId: ws, teamId: team.id, target: categoryTarget(categoryId), on, answeredBy: null, setBy: actor.userId });
    const inputs = await this.inputs(ws, null);
    return teamRow(team, categoryId, inputs);
  }

  /** `PUT /v1/workspaces/:id/teams/:teamId/lookups/:lookup` (API only in v1). */
  async setTeamLookup(actor: Actor, workspaceId: string, teamId: string, lookupId: string, on: boolean): Promise<TeamLookupDto> {
    const { workspaceId: ws } = await this.manager(actor, workspaceId);
    const team = await this.team(ws, teamId);
    if (!lookupById(lookupId)) throw notFound('No such lookup.');
    await this.upsertSwitch({ workspaceId: ws, teamId: team.id, target: lookupTarget(lookupId), on, answeredBy: null, setBy: actor.userId });
    return { teamId: team.id, lookup: lookupId, on };
  }

  /** `DELETE /v1/workspaces/:id/teams/:teamId/lookups/:target`: back to the default. */
  async clearTeamTarget(actor: Actor, workspaceId: string, teamId: string, target: string): Promise<TeamTargetClearedDto> {
    const { workspaceId: ws } = await this.manager(actor, workspaceId);
    const team = await this.team(ws, teamId);
    const parsed = parseTarget(target);
    if (!parsed) throw invalid('target is all, category:<id> or lookup:<id>.');
    if (parsed.kind === 'category' && !lookupCategoryById(parsed.id)) throw notFound('No such category of lookups.');
    if (parsed.kind === 'lookup' && !lookupById(parsed.id)) throw notFound('No such lookup.');
    await this.db.query(`DELETE FROM "lookup_switches" WHERE "workspace_id" = $1 AND "team_id" = $2 AND "target" = $3`, [ws, team.id, parsed.kind === 'all' ? ALL_TARGET : target]);
    return { teamId: team.id, target };
  }

  /** `PATCH /v1/workspaces/:id/lookups/settings`: only owners change the cap; admins change newTeamFoldersOn. */
  async patchSettings(actor: Actor, workspaceId: string, input: { monthlyCapCents?: number | null; newTeamFoldersOn?: boolean }): Promise<LookupSettingsDto> {
    const { workspaceId: ws, role } = await this.manager(actor, workspaceId);
    if (input.monthlyCapCents !== undefined && role !== 'owner') throw forbidden("Only owners change the lookups' monthly cap.");
    const now = await this.settingsOf(ws);
    const next: LookupSettingsDto = {
      monthlyCapCents: input.monthlyCapCents === undefined ? now.monthlyCapCents : input.monthlyCapCents,
      newTeamFoldersOn: input.newTeamFoldersOn ?? now.newTeamFoldersOn,
    };
    await this.db.query(
      `INSERT INTO "lookup_settings" ("workspace_id", "monthly_cap_cents", "new_team_folders_on", "updated_by", "updated_at") VALUES ($1, $2, $3, $4, now())
       ON CONFLICT ("workspace_id") DO UPDATE SET "monthly_cap_cents" = EXCLUDED."monthly_cap_cents", "new_team_folders_on" = EXCLUDED."new_team_folders_on", "updated_by" = EXCLUDED."updated_by", "updated_at" = now()`,
      [ws, next.monthlyCapCents, next.newTeamFoldersOn, actor.userId],
    );
    return next;
  }
}
