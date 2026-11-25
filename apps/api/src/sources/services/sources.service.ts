import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, Repository } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { AppError, conflict, forbidden, invalid, notFound, unavailable } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import type { WorkspaceRole } from '../../tokens/lib/access-token.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type {
  AudienceDto,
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
import { deriveSourcePasswordKek, openSourcePassword, sealSourcePassword } from '../lib/password-crypto.js';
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
} from '../lib/source-types.js';
import { statusFrom } from '../lib/status.js';
import type { Runner } from '../../runners/entities/runner.entity.js';
import { isOnline } from '../../runners/lib/runner-types.js';
import { RunnersService } from '../../runners/services/runners.service.js';
import { suggest } from '../lib/suggestions.js';
import { type RunnerError, SourceRunnerService, type SourceSpec } from './source-runner.service.js';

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

/** The team a task run is kept to, if any (src/mcp/lib/run-scope.ts). */
export interface SourceScope {
  rootId: string;
  name: string;
}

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
  private readonly kek: Buffer;

  constructor(
    @InjectRepository(Source) private readonly sources: Repository<Source>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly runner: SourceRunnerService,
    private readonly runners: RunnersService,
    @InjectEnv() env: Env,
  ) {
    this.kek = deriveSourcePasswordKek(env.BETTER_AUTH_SECRET);
  }

  // --- who may see what --------------------------------------------------------------------

  /** The caller's role and teams in a workspace; 404 when they aren't in it. */
  async viewer(actor: Actor, workspaceId: string): Promise<Viewer> {
    const { role } = await this.access.membership(actor, workspaceId);
    const rows: Array<{ id: string; name: string; root_id: string; key: string; is_general: boolean; member: boolean }> = await this.dataSource.query(
      `SELECT t.id, t.name, t.root_id, t.key, t.is_general,
              (t.is_general OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = t.id AND tm.user_id = $2)) AS member
       FROM teams t WHERE t.workspace_id = $1`,
      [workspaceId, actor.userId],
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

  private async managed(actor: Actor, sourceId: string): Promise<{ source: Source; viewer: Viewer }> {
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
      passwordSealed: !runner && password ? sealSourcePassword(password, this.kek, id) : null,
      schemas: [...new Set(input.schemas ?? ['public'])],
      enforcement: 'checker',
      defaultDbRole: 'otterflo_default',
      audiences: [],
      rules: {},
      catalog: null,
      status: 'untested',
      lastCheck: null,
      checkedAt: null,
      createdBy: actor.userId,
    });
    const saved = await this.sources.save(row);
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
    let retest = false;
    if (input.name !== undefined && input.name.toLowerCase() !== source.name.toLowerCase()) {
      await this.assertNameFree(source.workspaceId, input.name, source.id);
    }
    if (input.name !== undefined) source.name = input.name;
    if (input.teamId !== undefined) {
      if (!viewer.teams.has(input.teamId)) throw invalid('That team folder is not in this workspace.');
      source.teamId = input.teamId;
    }
    if (input.runnerId !== undefined && input.runnerId !== source.runnerId) {
      if (input.runnerId === null) {
        // Back to a connection of the deployment's: it comes whole, in the same change.
        const given = input.connection;
        if (!given?.host || !given.database || !given.user) {
          throw invalid('Give the source a connection (host, database and user) when it no longer has a runner.');
        }
        source.connection = { host: given.host, port: given.port ?? 5432, database: given.database, user: given.user, sslMode: given.sslMode ?? 'prefer' };
        source.passwordSealed = null;
        source.runnerId = null;
        source.runner = undefined;
      } else {
        if (input.connection) throw invalid('A source a runner serves has no connection here: its settings live on that runner.');
        const runner = await this.servingRunner(source.workspaceId, input.runnerId, false);
        // The runner has the settings now: nothing of the connection stays here.
        source.connection = null;
        source.passwordSealed = null;
        source.runnerId = runner!.id;
        source.runner = runner!;
      }
      retest = true;
    } else if (input.connection && source.runnerId) {
      throw invalid('A source a runner serves has no connection here: its settings live on that runner.');
    }
    if (input.connection && source.connection) {
      const { password, ...rest } = input.connection;
      const next = { ...source.connection, ...Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined)) };
      if (JSON.stringify(next) !== JSON.stringify(source.connection)) retest = true;
      source.connection = next;
      if (password !== undefined) {
        source.passwordSealed = password === null ? null : sealSourcePassword(password, this.kek, source.id);
        retest = true;
      }
    }
    if (input.schemas !== undefined) {
      const schemas = [...new Set(input.schemas)];
      if (JSON.stringify(schemas) !== JSON.stringify(source.schemas)) retest = true;
      source.schemas = schemas;
    }
    if (input.enforcement !== undefined && input.enforcement !== source.enforcement) {
      source.enforcement = input.enforcement;
      retest = true;
    }
    if (input.defaultDbRole !== undefined && input.defaultDbRole !== source.defaultDbRole) {
      if (source.audiences.some((audience) => audience.dbRole === input.defaultDbRole)) throw invalid(`${input.defaultDbRole} is an audience's role already.`);
      source.defaultDbRole = input.defaultDbRole;
      retest = true;
    }
    if (source.enforcement === 'database' && source.schemas.length !== 1) {
      throw invalid('Under database roles a source reads one schema: the audiences’ views are made from it.');
    }
    if (retest) {
      // Nothing is queried until a test passes again.
      source.status = 'untested';
      source.lastCheck = null;
      source.checkedAt = null;
    }
    const saved = await this.sources.save(source);
    return this.toDto(saved, viewer);
  }

  async remove(actor: Actor, sourceId: string): Promise<void> {
    const { source } = await this.managed(actor, sourceId);
    await this.sources.delete({ id: source.id });
  }

  /** Tests the connection and introspects the schemas through a runner. */
  async test(actor: Actor, sourceId: string): Promise<{ source: SourceDto; check: SourceCheckDto }> {
    const { source, viewer } = await this.managed(actor, sourceId);
    const check = await this.runTest(source);
    return { source: this.toDto(source, viewer), check };
  }

  private async runTest(source: Source): Promise<SourceCheck> {
    const spec = this.spec(source);
    const roles = source.enforcement === 'database' ? this.dbRoles(source) : [];
    const tested = await this.runner.request<RunnerCheck>({ op: 'test', source: spec, roles }, TEST_WAIT_MS, source.name, source.runnerId);
    let check: SourceCheck;
    if (!tested.ok) {
      check = this.unreachable(source, tested.error);
    } else {
      const introspected = await this.runner.request<SourceCatalog>({ op: 'introspect', source: spec }, TEST_WAIT_MS, source.name, source.runnerId);
      if (!introspected.ok) {
        check = this.unreachable(source, introspected.error);
      } else {
        source.catalog = introspected.result;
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
    await this.sources.update(
      { id: source.id },
      { status: source.status, lastCheck: check, checkedAt: source.checkedAt, catalog: source.catalog },
    );
    return check;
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

  private rulesView(source: Source) {
    return {
      audiences: source.audiences.map(toAudienceDto),
      defaultAudience: { dbRole: source.defaultDbRole },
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
            suggestion: suggest(column.name),
          };
        }),
      })),
    };
  }

  async putAudiences(actor: Actor, sourceId: string, input: PutAudiencesDto): Promise<AudienceDto[]> {
    const { source, viewer } = await this.managed(actor, sourceId);
    const known = new Map(source.audiences.map((audience) => [audience.id, audience]));
    const names = new Set<string>();
    const roles = new Set<string>([source.defaultDbRole]);
    const next: Audience[] = [];
    let rules = source.rules;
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
      if (!item.id) rules = withNewAudience(rules, id);
      next.push({ id, name: item.name, teamIds: [...new Set(item.teamIds)], dbRole });
    }
    for (const old of source.audiences) {
      if (!next.some((audience) => audience.id === old.id)) rules = withoutAudience(rules, old.id);
    }
    source.audiences = next;
    source.rules = rules;
    await this.sources.save(source);
    return next.map(toAudienceDto);
  }

  async patchRules(actor: Actor, sourceId: string, input: PatchRulesDto) {
    const { source } = await this.managed(actor, sourceId);
    const rules = structuredClone(source.rules);
    const audienceIds = new Set(source.audiences.map((audience) => audience.id));
    for (const entry of input.columns) {
      const where = `${entry.schema}.${entry.table}.${entry.column}`;
      const table = source.catalog?.tables.find((t) => t.schema === entry.schema && t.name === entry.table);
      if (!table?.columns.some((column) => column.name === entry.column)) {
        throw invalid(`The last introspection found no column ${where}. Test the connection to read the schema again.`);
      }
      if (entry.default === 'masked') {
        throw invalid('The default audience sees visible columns only: set it to visible or hidden.');
      }
      for (const [audienceId, level] of Object.entries(entry.audiences ?? {})) {
        if (!audienceIds.has(audienceId)) throw invalid(`No audience ${audienceId} on this source.`);
        if (!LEVELS.includes(level as Level)) throw invalid(`${level} is not a level: use visible, masked or hidden.`);
      }
      rules[entry.schema] ??= {};
      rules[entry.schema]![entry.table] ??= {};
      const rule = (rules[entry.schema]![entry.table]![entry.column] ??= {});
      if (entry.default !== undefined) rule.default = entry.default as 'visible' | 'hidden';
      if (entry.audiences) rule.audiences = { ...rule.audiences, ...entry.audiences };
      if (entry.mask !== undefined) rule.mask = entry.mask;
    }
    source.rules = rules;
    await this.sources.save(source);
    return this.rulesView(source);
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
        password = openSourcePassword(source.passwordSealed, this.kek, source.id);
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
