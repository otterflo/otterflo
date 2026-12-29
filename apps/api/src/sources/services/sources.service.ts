import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DataSource, type EntityManager, In, type Repository } from 'typeorm';
import { AgentFilesNotifier } from '../../agent-files/services/agent-files-notifier.service.js';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { isSignedIn, KEY_CANT_LOOSEN, requireSignedIn } from '../../auth/lib/looser.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { AppError, conflict, forbidden, invalid, notFound, unavailable } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import type { WorkspaceRole } from '../../tokens/lib/access-token.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type {
  AudienceDto,
  ColumnRuleInputDto,
  CreateSourceDto,
  PatchRulesDto,
  PutAudiencesDto,
  QueryResultDto,
  QuerySourceDto,
  SourceCheckDto,
  SourceDto,
  UpdateSourceDto,
} from '../dto/sources.dto.js';
import { Source } from '../entities/source.entity.js';
import { looserRules, looserSettings } from '../lib/looser-rules.js';
import { nameRule } from '../lib/name-rules.js';
import { merged, newColumns, recommendedRule, withRule } from '../lib/recommended.js';
import { audienceFor, columnAccess, strictestTables, type TableRules, tableRulesFor, withNewAudience, withoutAudience } from '../lib/rules.js';
import { rulesFingerprint, type SetupInput, setupScript } from '../lib/setup-script.js';
import {
  type Audience,
  dbRoleFor,
  LEVELS,
  type Level,
  type RunnerCheck,
  type SourceCatalog,
  type SourceCheck,
  type SourceRules,
} from '../lib/source-types.js';
import { statusFrom } from '../lib/status.js';
import type { Runner } from '../../runners/entities/runner.entity.js';
import { isOnline } from '../../runners/lib/runner-types.js';
import { RunnersService } from '../../runners/services/runners.service.js';
import { suggest } from '../lib/suggestions.js';
import { SourceNoticesService } from './source-notices.service.js';
import { type RunnerError, SourceRunnerService, type SourceSpec } from './source-runner.service.js';
import { Keyring, type Sealer } from '../../encryption/lib/keyring.js';

/** How long the API waits for a runner's answer. */
export const QUERY_WAIT_MS = 25_000;
export const TEST_WAIT_MS = 30_000;
/** A query on a source whose last test is older runs the test again first. */
const RETEST_AFTER_MS = 60 * 60 * 1000;
export const DEFAULT_MAX_ROWS = 100;

interface TeamRow {
  id: string;
  name: string;
  rootId: string;
  key: string;
  isGeneral: boolean;
  member: boolean;
}

/** Who is asking, in the source's workspace: their role and teams. */
export interface Viewer {
  role: WorkspaceRole;
  teams: Map<string, TeamRow>;
  /** General and the teams they belong to (not every team an owner or admin can open). */
  teamIds: Set<string>;
}

/** A source as someone who may query it sees it: its team folder, and its tables with a column they see. */
export interface SeenSource {
  rootId: string;
  tables: Array<{ schema: string; name: string }>;
}

/** The team a task run is kept to, if any (src/mcp/lib/run-scope.ts). */
export interface SourceScope {
  rootId: string;
  name: string;
}

/** The settings a connection test has nothing to say about: changing one needs no new test. */
const UNTESTED_SETTINGS: ReadonlySet<string> = new Set(['name', 'teamId', 'newColumns']);
/** The settings a connection test is about. */
const testedSettings = (source: Source) => [source.connection, source.passwordSealed, source.runnerId, source.schemas, source.enforcement, source.defaultDbRole];

const canRead = (viewer: Viewer, teamId: string) => viewer.role !== 'member' || viewer.teamIds.has(teamId);
const DEFAULT_AUDIENCE = { id: null, name: 'Default' } as const;

/**
 * Data sources (contracts/data-sources.md): owners and admins connect and manage them; people who
 * can read a source's team folder query it, each as their audience. Queries run in a runner, never
 * here: this service sends it the asker's levels and the source's sealed-for-the-runner password.
 */
@Injectable()
export class SourcesService {
  private readonly logger = new Logger(SourcesService.name);
  private readonly sealer: Sealer;

  constructor(
    @InjectRepository(Source) private readonly sources: Repository<Source>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly runner: SourceRunnerService,
    private readonly runners: RunnersService,
    private readonly notices: SourceNoticesService,
    @InjectEnv() env: Env,
    keyring: Keyring,
    private readonly agentFiles: AgentFilesNotifier,
  ) {
    this.sealer = keyring.sealer('source-password');
  }

  // --- who may see what --------------------------------------------------------------------

  /** The caller's role and teams in a workspace; 404 when they aren't in it. */
  async viewer(actor: Actor, workspaceId: string): Promise<Viewer> {
    const { role } = await this.access.membership(actor, workspaceId);
    return this.viewerAs(workspaceId, actor.userId, role);
  }

  private async viewerAs(workspaceId: string, userId: string, role: WorkspaceRole): Promise<Viewer> {
    const rows: Array<{ id: string; name: string; root_id: string; key: string; is_general: boolean; member: boolean }> = await this.dataSource.query(
      `SELECT t.id, t.name, t.root_id, t.key, t.is_general,
              (t.is_general OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = t.id AND tm.user_id = $2)) AS member
       FROM teams t WHERE t.workspace_id = $1`,
      [workspaceId, userId],
    );
    const teams = new Map<string, TeamRow>();
    for (const row of rows) {
      teams.set(row.id, { id: row.id, name: row.name, rootId: row.root_id, key: row.key, isGeneral: row.is_general, member: row.member });
    }
    return { role, teams, teamIds: new Set(rows.filter((row) => row.member).map((row) => row.id)) };
  }

  /** The asker's audience on a source: null for the default audience. */
  audienceOf(source: Source, viewer: Viewer): Audience | null {
    return audienceFor(source.audiences, viewer.teamIds);
  }

  private async load(actor: Actor, sourceId: string): Promise<{ source: Source; viewer: Viewer }> {
    const missing = notFound('Source not found.');
    if (!isUuid(sourceId)) throw missing;
    const source = await this.sources.findOne({ where: { id: sourceId }, relations: { creator: true, runner: true } });
    if (!source) throw missing;
    const viewer = await this.viewer(actor, source.workspaceId).catch(() => {
      throw missing;
    });
    return { source, viewer };
  }

  /** A source the caller may query: 403 when they can't read its folder. */
  async readable(actor: Actor, sourceId: string): Promise<{ source: Source; viewer: Viewer }> {
    const loaded = await this.load(actor, sourceId);
    if (!canRead(loaded.viewer, loaded.source.teamId)) {
      const folder = loaded.viewer.teams.get(loaded.source.teamId)?.name ?? 'this';
      throw forbidden(`You can't open the ${folder} folder, so you can't query sources in it.`);
    }
    return loaded;
  }

  /**
   * Of these sources, the ones a person may query now, by id, each with its team folder and the
   * tables their audience sees: `readable`'s rule and `schema`'s tables, in one look for them all.
   */
  async seen(workspaceId: string, userId: string, sourceIds: readonly string[]): Promise<Map<string, SeenSource>> {
    const seen = new Map<string, SeenSource>();
    const ids = [...new Set(sourceIds.filter(isUuid))];
    const role = ids.length ? await this.access.roleOf(workspaceId, userId) : null;
    if (!role) return seen;
    const [viewer, rows] = await Promise.all([this.viewerAs(workspaceId, userId, role), this.sources.findBy({ id: In(ids), workspaceId })]);
    for (const row of rows) {
      const team = viewer.teams.get(row.teamId);
      if (team && canRead(viewer, row.teamId)) seen.set(row.id, { rootId: team.rootId, tables: this.describe(row, this.audienceOf(row, viewer)).tables });
    }
    return seen;
  }

  /** A source the caller manages: 403 for members. */
  async managed(actor: Actor, sourceId: string): Promise<{ source: Source; viewer: Viewer }> {
    const loaded = await this.load(actor, sourceId);
    if (loaded.viewer.role === 'member') throw forbidden('Only owners and admins can manage data sources.');
    return loaded;
  }

  // --- sources -----------------------------------------------------------------------------

  async list(actor: Actor, workspaceId: string, teamId?: string): Promise<SourceDto[]> {
    const viewer = await this.viewer(actor, workspaceId);
    if (teamId !== undefined && !isUuid(teamId)) throw invalid('teamId must be a team id.');
    const rows = await this.sources.find({
      where: { workspaceId, ...(teamId ? { teamId } : {}) },
      relations: { creator: true, runner: true },
      order: { name: 'ASC' },
    });
    return rows.filter((row) => canRead(viewer, row.teamId)).map((row) => this.toDto(row, viewer));
  }

  async create(actor: Actor, workspaceId: string, input: CreateSourceDto): Promise<SourceDto> {
    await this.access.requireAdmin(actor, workspaceId, 'add data sources');
    const viewer = await this.viewer(actor, workspaceId);
    if (!viewer.teams.has(input.teamId)) throw invalid('That team folder is not in this workspace.');
    await this.assertNameFree(workspaceId, input.name);
    // A source a remote runner serves keeps its connection on that runner only (contracts/remote-runners.md).
    const runner = await this.servingRunner(workspaceId, input.runnerId, !!input.connection);
    if (!runner && !input.connection) throw invalid('A source needs a connection, or a runnerId: the runner that has its settings.');
    const id = randomUUID();
    const password = input.connection?.password ?? null;
    const row = this.sources.create({
      id,
      workspaceId,
      teamId: input.teamId,
      kind: input.kind,
      name: input.name,
      runnerId: runner?.id ?? null,
      connection:
        runner || !input.connection
          ? null
          : {
              host: input.connection.host,
              port: input.connection.port ?? 5432,
              database: input.connection.database,
              user: input.connection.user,
              sslMode: input.connection.sslMode ?? 'prefer',
            },
      passwordSealed: !runner && password ? this.sealer.seal(password, id) : null,
      schemas: [...new Set(input.schemas ?? ['public'])],
      enforcement: 'checker',
      defaultDbRole: 'otterflo_default',
      audiences: [],
      rules: {},
      catalog: null,
      newColumns: input.newColumns ?? 'recommended',
      status: 'untested',
      lastCheck: null,
      checkedAt: null,
      createdBy: actor.userId,
    });
    const saved = await this.sources.save(row);
    await this.agentFiles.touch(workspaceId, { teams: [saved.teamId] }, 'source_added');
    saved.creator = { id: actor.userId, name: actor.name, email: actor.email } as Source['creator'];
    saved.runner = runner ?? undefined;
    return this.toDto(saved, viewer);
  }

  async get(actor: Actor, sourceId: string): Promise<SourceDto> {
    const { source, viewer } = await this.readable(actor, sourceId);
    return this.toDto(source, viewer);
  }

  async update(actor: Actor, sourceId: string, input: UpdateSourceDto): Promise<SourceDto> {
    const { source, viewer } = await this.managed(actor, sourceId);
    if (input.name !== undefined && input.name.toLowerCase() !== source.name.toLowerCase()) {
      await this.assertNameFree(source.workspaceId, input.name, source.id);
    }
    const runner = input.runnerId ? await this.runners.inWorkspace(source.workspaceId, input.runnerId) : null;
    await this.changeSource(source.id, 'source_changed', (row) => {
      const change = this.settingsChange(row, input, viewer, runner);
      if (looserSettings(change)) requireSignedIn(actor);
      // Nothing is queried until a test passes again.
      const retest = Object.keys(change).some((setting) => !UNTESTED_SETTINGS.has(setting));
      return retest ? { ...change, status: 'untested', lastCheck: null, checkedAt: null } : change;
    });
    return this.get(actor, source.id);
  }

  /** What an update changes of a source as it is now: only the settings that get another value. */
  private settingsChange(row: Source, input: UpdateSourceDto, viewer: Viewer, runner: Runner | null): Partial<Source> {
    const change: Partial<Source> = {};
    if (input.name !== undefined && input.name !== row.name) change.name = input.name;
    if (input.teamId !== undefined && input.teamId !== row.teamId) {
      if (!viewer.teams.has(input.teamId)) throw invalid('That team folder is not in this workspace.');
      change.teamId = input.teamId;
    }
    if (input.runnerId !== undefined && input.runnerId !== row.runnerId) {
      if (input.runnerId === null) {
        // Back to a connection of the deployment's: it comes whole, in the same change.
        const given = input.connection;
        if (!given?.host || !given.database || !given.user) {
          throw invalid('Give the source a connection (host, database and user) when it no longer has a runner.');
        }
        change.connection = { host: given.host, port: given.port ?? 5432, database: given.database, user: given.user, sslMode: given.sslMode ?? 'prefer' };
        change.passwordSealed = null;
        change.runnerId = null;
      } else {
        if (input.connection) throw invalid('A source a runner serves has no connection here: its settings live on that runner.');
        if (!runner) throw invalid(`There is no runner ${input.runnerId} in this workspace.`);
        // The runner has the settings now: nothing of the connection stays here.
        change.connection = null;
        change.passwordSealed = null;
        change.runnerId = runner.id;
      }
    } else if (input.connection && row.runnerId) {
      throw invalid('A source a runner serves has no connection here: its settings live on that runner.');
    }
    const connection = change.connection ?? row.connection;
    if (input.connection && connection) {
      const { password, ...rest } = input.connection;
      const next = { ...connection, ...Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined)) };
      if (JSON.stringify(next) !== JSON.stringify(connection)) change.connection = next;
      if (password !== undefined) change.passwordSealed = password === null ? null : this.sealer.seal(password, row.id);
    }
    if (input.schemas !== undefined) {
      const schemas = [...new Set(input.schemas)];
      if (JSON.stringify(schemas) !== JSON.stringify(row.schemas)) change.schemas = schemas;
    }
    if (input.enforcement !== undefined && input.enforcement !== row.enforcement) change.enforcement = input.enforcement;
    if (input.defaultDbRole !== undefined && input.defaultDbRole !== row.defaultDbRole) {
      if (row.audiences.some((audience) => audience.dbRole === input.defaultDbRole)) throw invalid(`${input.defaultDbRole} is an audience's role already.`);
      change.defaultDbRole = input.defaultDbRole;
    }
    // What later columns get. Changes no rule already set.
    if (input.newColumns !== undefined && input.newColumns !== row.newColumns) change.newColumns = input.newColumns;
    if ((change.enforcement ?? row.enforcement) === 'database' && (change.schemas ?? row.schemas).length !== 1) {
      throw invalid('Under database roles a source reads one schema: the audiences’ views are made from it.');
    }
    return change;
  }

  async remove(actor: Actor, sourceId: string): Promise<void> {
    const { source } = await this.managed(actor, sourceId);
    await this.sources.delete({ id: source.id });
    await this.agentFiles.touch(source.workspaceId, { teams: [source.teamId] }, 'source_removed');
  }

  /** Tests the connection and introspects the schemas through a runner. */
  async test(actor: Actor, sourceId: string): Promise<{ source: SourceDto; check: SourceCheckDto }> {
    const { source } = await this.managed(actor, sourceId);
    const check = await this.runTest(source);
    return { source: await this.get(actor, sourceId), check };
  }

  private async runTest(source: Source): Promise<SourceCheck> {
    const spec = this.spec(source);
    const roles = source.enforcement === 'database' ? this.dbRoles(source) : [];
    const tested = await this.runner.request<RunnerCheck>({ op: 'test', source: spec, roles }, TEST_WAIT_MS, source.name, source.runnerId);
    let check: SourceCheck;
    let catalog: SourceCatalog | null = null;
    if (!tested.ok) {
      check = this.unreachable(source, tested.error);
    } else {
      const introspected = await this.runner.request<SourceCatalog>({ op: 'introspect', source: spec }, TEST_WAIT_MS, source.name, source.runnerId);
      if (!introspected.ok) {
        check = this.unreachable(source, introspected.error);
      } else {
        catalog = introspected.result;
        source.catalog = catalog;
        check = statusFrom(tested.result, {
          enforcement: source.enforcement,
          roles,
          fingerprint: source.enforcement === 'database' ? rulesFingerprint(this.setupInput(source)) : null,
          tables: introspected.result.tables.length,
        });
      }
    }
    source.status = check.status;
    source.lastCheck = check;
    source.checkedAt = new Date();
    const checkedAt = source.checkedAt;
    await this.dataSource.transaction(async (manager) => {
      const row = await this.lockedSource(manager, source.id);
      // Changed meanwhile, it stays untested: this tested the settings it had before.
      if (!row || !isDeepStrictEqual(testedSettings(row), testedSettings(source))) return;
      const change: Partial<Source> = { status: check.status, lastCheck: check, checkedAt };
      if (catalog) {
        change.catalog = catalog;
        const rules = this.withNewColumns(row, catalog);
        if (rules) {
          change.rules = rules.rules;
          source.rules = rules.rules;
          await this.notices.record(manager, row, row.newColumns, rules.columns);
        }
      }
      await manager.update(Source, { id: source.id }, change);
    });
    return check;
  }

  /**
   * New columns (contracts/data-sources.md, "New columns"): those this introspection found that
   * the last one didn't have and that have no rule, with the name rules under `recommended` and
   * no rule under `hidden`. Null when there are none (a source's first introspection has none).
   */
  private withNewColumns(row: Source, catalog: SourceCatalog) {
    const found = newColumns(row.catalog, catalog, row.rules);
    if (!found.length) return null;
    const rules: SourceRules = structuredClone(row.rules);
    const columns = found.map((at) => {
      if (row.newColumns !== 'recommended') return at;
      const rule = recommendedRule(nameRule(at.column.name, at.table), row.audiences);
      withRule(rules, { schema: at.schema, table: at.table, column: at.column.name }, rule);
      return { ...at, rule };
    });
    return { rules, columns };
  }

  /** The source's row, locked for this transaction: changes don't overwrite each other. */
  private lockedSource(manager: EntityManager, sourceId: string): Promise<Source | null> {
    return manager.findOne(Source, { where: { id: sourceId }, lock: { mode: 'pessimistic_write' } });
  }

  /**
   * Changes a source under its row's lock: `change` gets the row as it is now and returns what to
   * save (or throws). Only that is written, so what another save changed meanwhile stays: a rename
   * never brings back a column's old level. Returns the row as saved.
   */
  private async changeSource(sourceId: string, reason: 'source_changed' | 'source_rules', change: (row: Source) => Partial<Source>): Promise<Source> {
    const { saved, teamBefore } = await this.dataSource.transaction(async (manager) => {
      const row = await this.lockedSource(manager, sourceId);
      if (!row) throw notFound('Source not found.');
      const teamBefore = row.teamId;
      const changed = change(row);
      if (Object.keys(changed).length) await manager.update(Source, { id: sourceId }, changed);
      return { saved: Object.assign(row, changed), teamBefore };
    });
    await this.agentFiles.touch(saved.workspaceId, { teams: [teamBefore, saved.teamId] }, reason);
    return saved;
  }

  /**
   * Changes a source's rules under its row's lock, from what they are now: `change` gets the
   * locked row and returns the new rules (or throws). Rules that show anyone more need a person
   * signed in. Returns the row with them.
   */
  changeRules(actor: Actor, sourceId: string, change: (row: Source) => SourceRules): Promise<Source> {
    return this.changeSource(sourceId, 'source_rules', (row) => {
      const rules = change(row);
      if (!isSignedIn(actor) && looserRules(row.rules, rules, row.audiences)) throw forbidden(KEY_CANT_LOOSEN);
      return { rules };
    });
  }

  /**
   * A problem with an admin's column entry (PATCH …/rules, the recommended rules' overrides, bulk
   * rules), or null: a column the introspection doesn't know, `masked` for the default audience,
   * an audience or level that isn't one.
   */
  entryProblem(source: Source, entry: Pick<ColumnRuleInputDto, 'schema' | 'table' | 'column' | 'default' | 'audiences'>): string | null {
    const where = `${entry.schema}.${entry.table}.${entry.column}`;
    const table = source.catalog?.tables.find((t) => t.schema === entry.schema && t.name === entry.table);
    if (!table?.columns.some((column) => column.name === entry.column)) {
      return `The last introspection found no column ${where}. Test the connection to read the schema again.`;
    }
    return this.levelsProblem(source, entry);
  }

  /** A problem with levels: `masked` for the default audience, an audience or level that isn't one. */
  levelsProblem(source: Source, entry: { default?: string; audiences?: Record<string, string> }): string | null {
    if (entry.default === 'masked') return 'The default audience sees visible columns only: set it to visible or hidden.';
    const audienceIds = new Set(source.audiences.map((audience) => audience.id));
    for (const [audienceId, level] of Object.entries(entry.audiences ?? {})) {
      if (!audienceIds.has(audienceId)) return `No audience ${audienceId} on this source.`;
      if (!LEVELS.includes(level as Level)) return `${level} is not a level: use visible, masked or hidden.`;
    }
    return null;
  }

  private unreachable(source: Source, error: RunnerError): SourceCheck {
    return {
      status: 'unreachable',
      message: error.message,
      problems: [error.message],
      warnings: [],
      serverVersion: null,
      tables: source.catalog?.tables.length ?? 0,
    };
  }

  // --- schema, audiences and rules ---------------------------------------------------------

  /** The source's tables as the caller's audience sees them. */
  async schema(actor: Actor, sourceId: string) {
    const { source, viewer } = await this.readable(actor, sourceId);
    return this.describe(source, this.audienceOf(source, viewer));
  }

  /** Tables and columns an audience sees: hidden columns, and tables with none left, are left out. */
  describe(source: Source, audience: Audience | null) {
    const tables = (source.catalog?.tables ?? [])
      .map((table) => ({
        schema: table.schema,
        name: table.name,
        kind: table.kind,
        rows: table.rows,
        columns: table.columns
          .map((column) => {
            const seen = columnAccess(source.rules, audience?.id ?? null, table.schema, table.name, column.name);
            return {
              name: column.name,
              type: column.type,
              nullable: column.nullable,
              primaryKey: column.primaryKey,
              access: seen.access,
              ...(seen.access === 'masked' ? { mask: seen.mask } : {}),
            };
          })
          .filter((column) => column.access !== 'hidden'),
      }))
      .filter((table) => table.columns.length > 0);
    return { audience: audience ? { id: audience.id, name: audience.name } : DEFAULT_AUDIENCE, tables };
  }

  async rules(actor: Actor, sourceId: string) {
    const { source } = await this.managed(actor, sourceId);
    return this.rulesView(source);
  }

  /** The rules as `GET …/rules` returns them. */
  rulesView(source: Source) {
    let unset = 0;
    for (const table of source.catalog?.tables ?? []) {
      for (const column of table.columns) if (!source.rules[table.schema]?.[table.name]?.[column.name]) unset += 1;
    }
    return {
      audiences: source.audiences.map(toAudienceDto),
      defaultAudience: { dbRole: source.defaultDbRole },
      newColumns: source.newColumns,
      unset,
      tables: (source.catalog?.tables ?? []).map((table) => ({
        schema: table.schema,
        name: table.name,
        kind: table.kind,
        rows: table.rows,
        columns: table.columns.map((column) => {
          const rule = source.rules[table.schema]?.[table.name]?.[column.name];
          return {
            name: column.name,
            type: column.type,
            default: rule?.default === 'visible' ? 'visible' : 'hidden',
            audiences: Object.fromEntries(source.audiences.map((audience) => [audience.id, rule?.audiences?.[audience.id] ?? 'hidden'])),
            mask: rule?.mask ?? 'full',
            set: rule !== undefined,
            suggestion: suggest(column.name, table.name),
          };
        }),
      })),
    };
  }

  async putAudiences(actor: Actor, sourceId: string, input: PutAudiencesDto): Promise<AudienceDto[]> {
    const { source, viewer } = await this.managed(actor, sourceId);
    // The list, its order and its teams say which levels a person gets: any change of them can show someone more.
    requireSignedIn(actor);
    const saved = await this.changeSource(source.id, 'source_rules', (row) => {
      const known = new Map(row.audiences.map((audience) => [audience.id, audience]));
      const names = new Set<string>();
      const roles = new Set<string>([row.defaultDbRole]);
      const next: Audience[] = [];
      let rules = row.rules;
      for (const item of input.audiences) {
        const key = item.name.toLowerCase();
        if (names.has(key)) throw invalid(`Two audiences are named ${item.name}.`);
        names.add(key);
        if (item.id !== undefined && !known.has(item.id)) throw invalid(`No audience ${item.id} on this source. Leave out id for a new one.`);
        const unknownTeam = item.teamIds.find((teamId) => !viewer.teams.has(teamId));
        if (unknownTeam) throw invalid(`The team ${unknownTeam} is not in this workspace.`);
        let dbRole = item.dbRole ?? known.get(item.id ?? '')?.dbRole ?? dbRoleFor(item.name);
        if (roles.has(dbRole)) {
          if (item.dbRole) throw invalid(`${item.dbRole} is another audience's role.`);
          let n = 2;
          while (roles.has(`${dbRole}_${n}`)) n += 1;
          dbRole = `${dbRole}_${n}`;
        }
        roles.add(dbRole);
        const id = item.id ?? randomUUID();
        if (!item.id) rules = withNewAudience(rules, id, row.newColumns === 'recommended');
        next.push({ id, name: item.name, teamIds: [...new Set(item.teamIds)], dbRole });
      }
      for (const old of row.audiences) {
        if (!next.some((audience) => audience.id === old.id)) rules = withoutAudience(rules, old.id);
      }
      return { audiences: next, rules };
    });
    return saved.audiences.map(toAudienceDto);
  }

  async patchRules(actor: Actor, sourceId: string, input: PatchRulesDto) {
    await this.managed(actor, sourceId);
    // From the rules as they are now, under the source's lock: a new-column policy or another
    // admin's change in between isn't lost.
    const saved = await this.changeRules(actor, sourceId, (row) => {
      const rules = structuredClone(row.rules);
      for (const entry of input.columns) {
        const problem = this.entryProblem(row, entry);
        if (problem) throw invalid(problem);
        const at = { schema: entry.schema, table: entry.table, column: entry.column };
        withRule(rules, at, merged(rules[at.schema]?.[at.table]?.[at.column], { default: entry.default as 'visible' | 'hidden' | undefined, audiences: entry.audiences, mask: entry.mask }));
      }
      return rules;
    });
    return this.rulesView(saved);
  }

  async setupScriptFor(actor: Actor, sourceId: string): Promise<string> {
    const { source } = await this.managed(actor, sourceId);
    if (!source.catalog) throw conflict(`Test the connection of ${source.name} first: the script is made from its tables.`);
    return setupScript(this.setupInput(source));
  }

  private setupInput(source: Source): SetupInput {
    return {
      sourceName: source.name,
      // A runner's source keeps its login on the runner: the script uses the usual one.
      loginRole: source.connection?.user ?? 'otterflo_reader',
      schema: source.schemas[0] ?? 'public',
      catalog: source.catalog,
      rules: source.rules,
      audiences: [
        { id: null, name: 'Default', dbRole: source.defaultDbRole },
        ...source.audiences.map((audience) => ({ id: audience.id, name: audience.name, dbRole: audience.dbRole ?? dbRoleFor(audience.name) })),
      ],
    };
  }

  private dbRoles(source: Source): string[] {
    return this.setupInput(source).audiences.map((audience) => audience.dbRole);
  }

  // --- queries -----------------------------------------------------------------------------

  async query(actor: Actor, sourceId: string, input: QuerySourceDto): Promise<QueryResultDto> {
    const { source, viewer } = await this.readable(actor, sourceId);
    return this.run(source, this.audienceOf(source, viewer), input.sql, input.maxRows ?? DEFAULT_MAX_ROWS);
  }

  /**
   * Runs a query as an audience (null: the default audience), through a runner. `beforeSend` gets
   * the very column levels the runner is sent, and the query waits for it: a run's call records
   * them first (contracts/chat-sharing.md, "Hidden parts").
   *
   * `limitedTo` previews another person's view (contracts/design.md, "Preview as"): the query runs
   * as `audience` (its database role under `enforcement: "database"`), with each column at the
   * stricter of `audience`'s level and `limitedTo`'s, so it never shows more than either sees.
   */
  async run(
    source: Source,
    audience: Audience | null,
    sql: string,
    maxRows: number,
    beforeSend?: (tables: TableRules[]) => Promise<void>,
    limitedTo?: { audience: Audience | null },
  ): Promise<QueryResultDto> {
    if (source.status === 'ready' || source.status === 'warning') {
      if (!source.checkedAt || Date.now() - source.checkedAt.getTime() > RETEST_AFTER_MS) await this.runTest(source);
    }
    if (source.status !== 'ready' && source.status !== 'warning') {
      throw conflict(
        source.status === 'untested'
          ? `Test the connection of ${source.name} first.`
          : `${source.name} can't be queried: ${source.lastCheck?.message ?? 'its connection test failed.'}`,
      );
    }
    const dbRole = source.enforcement === 'database' ? (audience ? (audience.dbRole ?? dbRoleFor(audience.name)) : source.defaultDbRole) : null;
    const shown = audience ? { id: audience.id, name: audience.name } : DEFAULT_AUDIENCE;
    const own = tableRulesFor(source.catalog, source.rules, audience?.id ?? null);
    const tables = limitedTo ? strictestTables(own, tableRulesFor(source.catalog, source.rules, limitedTo.audience?.id ?? null)) : own;
    if (beforeSend) await beforeSend(tables);
    const reply = await this.runner.request<Omit<QueryResultDto, 'audience'>>(
      {
        op: 'query',
        source: this.spec(source),
        query: {
          sql,
          maxRows,
          audience: { ...shown, dbRole },
          tables,
        },
      },
      QUERY_WAIT_MS,
      source.name,
      source.runnerId,
    );
    if (!reply.ok) throw queryError(reply.error);
    const { columns, rows, rowCount, truncated, elapsedMs } = reply.result;
    return { columns, rows, rowCount, truncated, audience: shown, elapsedMs };
  }

  // --- what the runner gets ----------------------------------------------------------------

  /** The source as the runner needs it, with its password. It goes to the runner sealed only. */
  private spec(source: Source): SourceSpec {
    // A remote runner has the source's settings itself: the request carries none.
    if (source.runnerId || !source.connection) {
      return { id: source.id, workspaceId: source.workspaceId, kind: source.kind, schemas: source.schemas, enforcement: source.enforcement };
    }
    let password: string | null = null;
    if (source.passwordSealed) {
      try {
        password = this.sealer.openText(source.passwordSealed, source.id);
      } catch {
        // Never log the sealed value: only which source failed.
        this.logger.warn(`The password for source ${source.id} can't be decrypted (was BETTER_AUTH_SECRET changed?)`);
        throw unavailable(`The password saved for ${source.name} can't be read on this server. An owner or admin can save it again.`);
      }
    }
    return {
      id: source.id,
      workspaceId: source.workspaceId,
      kind: source.kind,
      connection: { ...source.connection, password },
      schemas: source.schemas,
      enforcement: source.enforcement,
    };
  }

  /** The runner a source names: the workspace's, not revoked. Null when none is named. */
  private async servingRunner(workspaceId: string, runnerId: string | null | undefined, withConnection: boolean): Promise<Runner | null> {
    if (!runnerId) return null;
    if (withConnection) throw invalid('A source a runner serves has no connection here: leave connection out, and put its settings in the runner\'s sources file.');
    const runner = await this.runners.inWorkspace(workspaceId, runnerId);
    if (!runner) throw invalid(`There is no runner ${runnerId} in this workspace.`);
    return runner;
  }

  private async assertNameFree(workspaceId: string, name: string, exceptId?: string): Promise<void> {
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT id FROM sources WHERE workspace_id = $1 AND lower(name) = lower($2) AND ($3::uuid IS NULL OR id <> $3::uuid)`,
      [workspaceId, name, exceptId ?? null],
    );
    if (rows.length) throw conflict(`A source named ${name} is in this workspace already.`);
  }

  toDto(source: Source, viewer: Viewer): SourceDto {
    const team = viewer.teams.get(source.teamId);
    const audience = this.audienceOf(source, viewer);
    return {
      id: source.id,
      workspaceId: source.workspaceId,
      kind: source.kind,
      name: source.name,
      teamId: source.teamId,
      folder: { teamId: source.teamId, name: team?.name ?? '', rootId: team?.rootId ?? '' },
      ...(viewer.role === 'member' ? {} : { connection: source.connection ? { ...source.connection, hasPassword: source.passwordSealed !== null } : null }),
      runner: source.runnerId
        ? { id: source.runnerId, name: source.runner?.name ?? '', status: source.runner && isOnline(source.runner.lastSeenAt) ? 'online' : 'offline' }
        : null,
      schemas: source.schemas,
      enforcement: source.enforcement,
      status: source.status,
      statusMessage: source.lastCheck?.message ?? null,
      checkedAt: source.checkedAt,
      tables: source.catalog?.tables.length ?? 0,
      newColumns: source.newColumns,
      audience: audience ? { id: audience.id, name: audience.name } : DEFAULT_AUDIENCE,
      createdBy: source.createdBy ? { userId: source.createdBy, name: source.creator ? displayName(source.creator) : 'Former member' } : null,
      createdAt: source.createdAt,
      updatedAt: source.updatedAt,
    };
  }

  // --- for the MCP tools -------------------------------------------------------------------

  /** The sources an MCP caller can query, kept to a task run's team folder. */
  async forTools(actor: Actor, workspaceId: string, scope: SourceScope | null): Promise<{ viewer: Viewer; sources: Source[] }> {
    const viewer = await this.viewer(actor, workspaceId);
    const rows = await this.sources.find({ where: { workspaceId }, order: { name: 'ASC' } });
    const sources = rows.filter(
      (row) => canRead(viewer, row.teamId) && (!scope || viewer.teams.get(row.teamId)?.rootId === scope.rootId),
    );
    return { viewer, sources };
  }
}

function toAudienceDto(audience: Audience): AudienceDto {
  return { id: audience.id, name: audience.name, teamIds: audience.teamIds, dbRole: audience.dbRole };
}

/** A runner's refusal as an API error (contracts/data-sources.md, "Errors"). */
export function queryError(error: RunnerError): AppError {
  switch (error.code) {
    case 'rejected':
      return invalid(error.message, { details: { reason: 'check' } });
    case 'query_failed':
      return invalid(error.message, { details: { reason: 'database', ...(error.sqlstate ? { sqlstate: error.sqlstate } : {}) } });
    case 'timeout':
      return invalid(error.message, { details: { reason: 'timeout' } });
    case 'unreachable':
      return unavailable(error.message);
    default:
      return new AppError('internal', error.message, 500);
  }
}
