import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, EntityManager, Repository } from 'typeorm';
import { AgentFilesNotifier } from '../../agent-files/services/agent-files-notifier.service.js';
import type { Actor } from '../../auth/lib/actor.js';
import { isSignedIn, requireSignedIn } from '../../auth/lib/looser.js';
import { readableChats } from '../../chats/lib/readable-chats.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { conflict, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { CreateSecretDto, SecretDto, SecretScopeInputDto, SecretUseDto, UpdateSecretDto } from '../dto/secrets.dto.js';
import { Secret } from '../entities/secret.entity.js';
import { reachesFurther } from '../lib/secret-reach.js';
import {
  folderPath,
  nameProblem,
  orderedUses,
  parseFolderPath,
  type ScopedSecret,
  type ScopeKind,
  ScopePathError,
  scopeKey,
  type SecretUse,
  tidyValue,
  usesProblem,
  valueProblem,
} from '../lib/secret-rules.js';
import { Keyring, type Sealer } from '../../encryption/lib/keyring.js';

/** A secret's row with where it works now and who set it, as one query reads it. */
export interface SecretRow extends ScopedSecret {
  workspaceId: string;
  uses: SecretUse[];
  routineIds: string[] | null;
  repo: string | null;
  valueSealed: string;
  createdBy: { userId: string; name: string } | null;
  updatedBy: { userId: string; name: string } | null;
  createdAt: Date;
  updatedAt: Date;
  lastUsedAt: Date | null;
}

/** The scope a body asked for, checked against the workspace: what is stored. */
interface StoredScope {
  kind: ScopeKind;
  teamId: string | null;
  subpath: string | null;
  mountId: string | null;
  repo: string | null;
}

const UNIQUE_VIOLATION = '23505';
/** API keys that change one workspace's secrets take turns: what one leaves decides what the next may do (two-key form, "ofsk"). */
const KEY_LOCK = 0x6f66_736b;

const personOf = (id: unknown, name: unknown, email: unknown): { userId: string; name: string } | null =>
  typeof id === 'string' ? { userId: id, name: (typeof name === 'string' && name.trim()) || (typeof email === 'string' ? email : 'Former member') } : null;

/**
 * Secrets (contracts/secrets.md): owners and admins add, change and delete them; members list
 * them. Values are sealed at rest and never returned or logged: they leave the API only to a
 * server runner, for one run (SecretRunsService).
 */
@Injectable()
export class SecretsService {
  private readonly logger = new Logger(SecretsService.name);
  private readonly sealer: Sealer;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @InjectRepository(Secret) private readonly secrets: Repository<Secret>,
    private readonly access: WorkspaceAccessService,
    @InjectEnv() env: Env,
    keyring: Keyring,
    private readonly agentFiles: AgentFilesNotifier,
  ) {
    this.sealer = keyring.sealer('secret-value');
  }

  // --- the REST routes ---------------------------------------------------------------------------

  async list(actor: Actor, workspaceId: string): Promise<SecretDto[]> {
    await this.access.membership(actor, workspaceId);
    return this.toDtos(await this.rows(workspaceId));
  }

  async create(actor: Actor, workspaceId: string, input: CreateSecretDto): Promise<SecretDto> {
    await this.access.requireAdmin(actor, workspaceId, 'add secrets');
    // A new one is one more secret that runs get.
    requireSignedIn(actor);
    const name = this.checkName(input.name);
    const value = this.checkValue(input.value);
    const uses = this.checkUses(input.uses);
    const scope = await this.scopeFrom(workspaceId, input.scope);
    const routineIds = uses.includes('routines') ? await this.checkRoutines(workspaceId, input.routineIds ?? null) : null;
    const id = randomUUID();
    try {
      await this.secrets.insert({
        id,
        workspaceId,
        name,
        scopeKind: scope.kind,
        teamId: scope.teamId,
        subpath: scope.subpath,
        mountId: scope.mountId,
        repo: scope.repo,
        scopeKey: scopeKey(scope),
        uses,
        routineIds,
        valueSealed: this.sealer.seal(value, id),
        createdBy: actor.userId,
        updatedBy: actor.userId,
      });
    } catch (error) {
      throw await this.taken(error, name, scope);
    }
    this.logger.log(`Secret ${id} (${name}) added to workspace ${workspaceId}`);
    await this.agentFiles.touch(workspaceId, 'everyone', 'secret_added');
    return this.one(workspaceId, id);
  }

  async update(actor: Actor, workspaceId: string, secretId: string, input: UpdateSecretDto): Promise<SecretDto> {
    await this.access.requireAdmin(actor, workspaceId, 'change secrets');
    const found = await this.find(workspaceId, secretId);
    const sent: Partial<Secret> = {};
    const name = input.name !== undefined ? this.checkName(input.name) : found.name;
    if (input.name !== undefined) sent.name = name;
    let scope: StoredScope = { kind: found.scopeKind, teamId: found.teamId, subpath: found.subpath, mountId: found.mountId, repo: found.repo };
    if (input.scope) {
      scope = await this.scopeFrom(workspaceId, input.scope);
      Object.assign(sent, { scopeKind: scope.kind, teamId: scope.teamId, subpath: scope.subpath, mountId: scope.mountId, repo: scope.repo, scopeKey: scopeKey(scope) });
    }
    if (input.uses !== undefined) sent.uses = this.checkUses(input.uses);
    if (input.value !== undefined) {
      sent.valueSealed = this.sealer.seal(this.checkValue(input.value), found.id);
      sent.updatedAt = new Date();
      sent.updatedBy = actor.userId;
    }
    try {
      await this.change(actor, workspaceId, found.id, async (tx, row) => {
        const changes = { ...sent };
        if (sent.uses && !sent.uses.includes('routines')) changes.routineIds = null;
        else if (input.routineIds !== undefined && (sent.uses ?? row.uses).includes('routines')) {
          changes.routineIds = await this.checkRoutines(workspaceId, input.routineIds, tx);
        }
        if (Object.keys(changes).length) await tx.update(Secret, { id: row.id }, changes);
      });
    } catch (error) {
      throw await this.taken(error, name, scope);
    }
    this.logger.log(`Secret ${found.id} (${name}) changed in workspace ${workspaceId}${input.value !== undefined ? ': new value' : ''}`);
    await this.agentFiles.touch(workspaceId, 'everyone', 'secret_changed');
    return this.one(workspaceId, found.id);
  }

  async remove(actor: Actor, workspaceId: string, secretId: string): Promise<void> {
    await this.access.requireAdmin(actor, workspaceId, 'delete secrets');
    const row = await this.find(workspaceId, secretId);
    await this.change(actor, workspaceId, row.id, (tx) => tx.delete(Secret, { id: row.id }));
    this.logger.log(`Secret ${row.id} (${row.name}) deleted from workspace ${workspaceId}`);
    await this.agentFiles.touch(workspaceId, 'everyone', 'secret_removed');
  }

  /** The audit trail of one secret: the runs that got it, newest first. */
  async uses(actor: Actor, workspaceId: string, secretId: string, limit = 50): Promise<SecretUseDto[]> {
    await this.access.requireAdmin(actor, workspaceId, 'see which runs used a secret');
    const missing = notFound('Secret not found.');
    if (!isUuid(secretId)) throw missing;
    // A deleted secret's trail stays: its id is still in secret_uses.
    const rows: Array<Record<string, unknown>> = await this.db.query(
      // A deleted chat's runs stay in the trail, with no chat to open (contracts/product-api.md, "Pin, archive and delete").
      `SELECT su."run_id", su."use", su."approval_id", su."used_at", r."kind", r."agent",
              CASE WHEN dc."deleted_at" IS NULL THEN r."chat_id" END AS "chat_id", r."task_id", r."routine_id",
              r."started_by", u."name" AS "person_name", u."email" AS "person_email"
       FROM "secret_uses" su
       LEFT JOIN "runs" r ON r."id" = su."run_id"
       LEFT JOIN "chats" dc ON dc."id" = r."chat_id"
       LEFT JOIN "users" u ON u."id" = r."started_by"
       WHERE su."workspace_id" = $1 AND su."secret_id" = $2
       ORDER BY su."used_at" DESC
       LIMIT $3`,
      [workspaceId, secretId, Math.min(Math.max(limit, 1), 200)],
    );
    if (!rows.length && !(await this.secrets.existsBy({ id: secretId, workspaceId }))) throw missing;
    // Which chat, only to its readers: owners and admins don't open other people's chats.
    const chats = await readableChats((sql, params) => this.db.query(sql, params), workspaceId, actor.userId, rows.flatMap((row) => (row.chat_id ? [String(row.chat_id)] : [])));
    return rows.map((row) => {
      const agent = row.agent as { id?: string; name?: string } | null;
      return {
        runId: String(row.run_id),
        kind: row.kind === 'chat' || row.kind === 'task' ? row.kind : null,
        use: String(row.use),
        agent: agent?.id ? { id: agent.id, name: agent.name ?? agent.id } : null,
        startedBy: personOf(row.started_by, row.person_name, row.person_email),
        chatId: row.chat_id && chats.has(String(row.chat_id)) ? String(row.chat_id) : null,
        taskId: (row.task_id as string | null) ?? null,
        routineId: (row.routine_id as string | null) ?? null,
        approvalId: (row.approval_id as string | null) ?? null,
        usedAt: row.used_at as Date,
      };
    });
  }

  // --- for runs (SecretRunsService) --------------------------------------------------------------

  /** The workspace's secrets with where each works now, by name. Holds sealed values: never log a row. */
  async rows(workspaceId: string, ids?: readonly string[], manager: Pick<EntityManager, 'query'> = this.db): Promise<SecretRow[]> {
    if (!isUuid(workspaceId)) return [];
    const rows: Array<Record<string, unknown>> = await manager.query(
      `SELECT s.*, t."name" AS "team_name", m."id" AS "mount_found", m."team_id" AS "mount_team_id", m."subpath" AS "mount_subpath",
              mt."name" AS "mount_team_name",
              cu."name" AS "created_by_name", cu."email" AS "created_by_email", uu."name" AS "updated_by_name", uu."email" AS "updated_by_email"
       FROM "secrets" s
       LEFT JOIN "teams" t ON t."id" = s."team_id"
       LEFT JOIN "repo_mounts" m ON m."id" = s."mount_id" AND m."workspace_id" = s."workspace_id"
       LEFT JOIN "teams" mt ON mt."id" = m."team_id"
       LEFT JOIN "users" cu ON cu."id" = s."created_by"
       LEFT JOIN "users" uu ON uu."id" = s."updated_by"
       WHERE s."workspace_id" = $1 ${ids ? `AND s."id" = ANY($2::uuid[])` : ''}
       ORDER BY s."name", s."created_at"`,
      ids ? [workspaceId, ids.filter(isUuid)] : [workspaceId],
    );
    return rows.map((row) => this.toRow(row));
  }

  /** A row's value, or null when it can't be decrypted (another BETTER_AUTH_SECRET). */
  open(row: Pick<SecretRow, 'id' | 'valueSealed'>): string | null {
    try {
      return this.sealer.openText(row.valueSealed, row.id);
    } catch {
      this.logger.warn(`Secret ${row.id} can't be decrypted with this BETTER_AUTH_SECRET`);
      return null;
    }
  }

  // --- helpers -----------------------------------------------------------------------------------

  private toRow(row: Record<string, unknown>): SecretRow {
    const kind = row.scope_kind as ScopeKind;
    let path: string | null = null;
    let teamId = (row.team_id as string | null) ?? null;
    if (kind === 'folder' && typeof row.team_name === 'string') path = folderPath(row.team_name, String(row.subpath ?? ''));
    if (kind === 'repo' && row.mount_found && typeof row.mount_team_name === 'string') {
      path = folderPath(row.mount_team_name, String(row.mount_subpath ?? ''));
      teamId = row.mount_team_id as string;
    }
    return {
      id: row.id as string,
      workspaceId: row.workspace_id as string,
      name: row.name as string,
      kind,
      path,
      teamId,
      mountId: (row.mount_id as string | null) ?? null,
      repo: (row.repo as string | null) ?? null,
      uses: orderedUses((row.uses as string[]) ?? []),
      routineIds: (row.routine_ids as string[] | null) ?? null,
      valueSealed: row.value_sealed as string,
      createdBy: personOf(row.created_by, row.created_by_name, row.created_by_email),
      updatedBy: personOf(row.updated_by, row.updated_by_name, row.updated_by_email),
      createdAt: row.created_at as Date,
      updatedAt: row.updated_at as Date,
      lastUsedAt: (row.last_used_at as Date | null) ?? null,
    };
  }

  private async toDtos(rows: SecretRow[]): Promise<SecretDto[]> {
    const routineIds = [...new Set(rows.flatMap((row) => row.routineIds ?? []))];
    const names = new Map<string, string>();
    if (routineIds.length) {
      const found: Array<{ id: string; name: string }> = await this.db.query(`SELECT "id", "name" FROM "routines" WHERE "id" = ANY($1::uuid[])`, [routineIds]);
      for (const routine of found) names.set(routine.id, routine.name);
    }
    return rows
      .map((row) => ({
        id: row.id,
        workspaceId: row.workspaceId,
        name: row.name,
        scope:
          row.kind === 'workspace'
            ? { kind: row.kind, path: null }
            : row.kind === 'folder'
              ? { kind: row.kind, path: row.path, teamId: row.teamId! }
              : { kind: row.kind, path: row.path, teamId: row.teamId!, mountId: row.mountId!, repo: row.repo ?? '' },
        uses: row.uses,
        // A routine deleted since is left out.
        routines: row.routineIds ? row.routineIds.flatMap((id) => (names.has(id) ? [{ id, name: names.get(id)! }] : [])) : null,
        createdBy: row.createdBy,
        updatedBy: row.updatedBy,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        lastUsedAt: row.lastUsedAt,
      }))
      .sort((a, b) => a.name.localeCompare(b.name) || (a.scope.path ?? '').localeCompare(b.scope.path ?? ''));
  }

  private async one(workspaceId: string, id: string): Promise<SecretDto> {
    const [dto] = await this.toDtos(await this.rows(workspaceId, [id]));
    if (!dto) throw notFound('Secret not found.');
    return dto;
  }

  private async find(workspaceId: string, secretId: string): Promise<Secret> {
    const row = isUuid(secretId) ? await this.secrets.findOneBy({ id: secretId, workspaceId }) : null;
    if (!row) throw notFound('Secret not found.');
    return row;
  }

  /**
   * Changes a secret as it is at that moment, held until the change is saved. With an API key no run
   * gets one by it that it didn't get before (contracts/secrets.md, "With an API key").
   */
  private change(actor: Actor, workspaceId: string, secretId: string, save: (tx: EntityManager, row: Secret) => Promise<unknown>): Promise<void> {
    return this.db.transaction(async (tx) => {
      const byKey = !isSignedIn(actor);
      if (byKey) await tx.query('SELECT pg_advisory_xact_lock($1::int, hashtext(lower($2)))', [KEY_LOCK, workspaceId]);
      const row = await tx.findOne(Secret, { where: { id: secretId, workspaceId }, lock: { mode: 'pessimistic_write' } });
      if (!row) throw notFound('Secret not found.');
      const before = byKey ? await this.rows(workspaceId, undefined, tx) : [];
      await save(tx, row);
      if (!byKey) return;
      const [now] = await this.rows(workspaceId, [row.id], tx);
      const named = before.filter(({ name }) => name === row.name || name === now?.name);
      const after = [...named.filter(({ id }) => id !== row.id), ...(now ? [now] : [])].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      if (reachesFurther(named, after)) requireSignedIn(actor);
    });
  }

  private checkName(input: string): string {
    const name = input.trim();
    const problem = nameProblem(name);
    if (problem) throw invalid(problem, { field: 'name' });
    return name;
  }

  private checkValue(input: string): string {
    const value = tidyValue(input);
    const problem = valueProblem(value);
    if (problem) throw invalid(problem, { field: 'value' });
    return value;
  }

  private checkUses(input: readonly string[]): SecretUse[] {
    const problem = usesProblem(input);
    if (problem) throw invalid(problem, { field: 'uses' });
    return orderedUses(input);
  }

  /** The routines, all in this workspace; null for every routine. */
  private async checkRoutines(workspaceId: string, ids: readonly string[] | null, manager: Pick<EntityManager, 'query'> = this.db): Promise<string[] | null> {
    if (ids === null) return null;
    const unique = [...new Set(ids)];
    if (!unique.length) throw invalid('Pick at least one routine, or every routine.', { field: 'routineIds' });
    const found: Array<{ id: string }> = await manager.query(`SELECT "id" FROM "routines" WHERE "workspace_id" = $1 AND "id" = ANY($2::uuid[])`, [
      workspaceId,
      unique,
    ]);
    if (found.length !== unique.length) throw invalid("One of those routines isn't in this workspace.", { field: 'routineIds' });
    return unique;
  }

  /** A body's scope, checked against the workspace. */
  private async scopeFrom(workspaceId: string, input: SecretScopeInputDto): Promise<StoredScope> {
    if (input.kind === 'workspace') return { kind: 'workspace', teamId: null, subpath: null, mountId: null, repo: null };
    if (input.kind === 'repo') {
      if (!input.mountId) throw invalid('Pick the repo: scope.mountId.', { field: 'scope' });
      const rows: Array<{ id: string; team_id: string; subpath: string; repo: string }> = await this.db.query(
        `SELECT "id", "team_id", "subpath", "repo" FROM "repo_mounts" WHERE "id" = $1 AND "workspace_id" = $2`,
        [input.mountId, workspaceId],
      );
      const mount = rows[0];
      if (!mount) throw invalid("That repo isn't mounted in this workspace.", { field: 'scope' });
      return { kind: 'repo', teamId: mount.team_id, subpath: mount.subpath, mountId: mount.id, repo: mount.repo };
    }
    let parsed;
    try {
      parsed = parseFolderPath(input.path);
    } catch (error) {
      if (error instanceof ScopePathError) throw invalid(error.message, { field: 'scope' });
      throw error;
    }
    const teams: Array<{ id: string; name: string }> = await this.db.query(
      `SELECT "id", "name" FROM "teams" WHERE "workspace_id" = $1 AND lower("name") = lower($2)`,
      [workspaceId, parsed.teamName],
    );
    const team = teams[0];
    if (!team) throw invalid(`${parsed.teamName} isn't a team folder in this workspace.`, { field: 'scope' });
    return { kind: 'folder', teamId: team.id, subpath: parsed.subpath, mountId: null, repo: null };
  }

  /** 409 for a name set for that scope already; anything else as it is. */
  private async taken(error: unknown, name: string, scope: StoredScope): Promise<unknown> {
    if ((error as { code?: string } | null)?.code !== UNIQUE_VIOLATION) return error;
    let where = 'the whole workspace';
    if (scope.kind !== 'workspace') {
      const rows: Array<{ name: string }> = await this.db.query(`SELECT "name" FROM "teams" WHERE "id" = $1`, [scope.teamId]);
      where = folderPath(rows[0]?.name ?? '', scope.subpath ?? '');
    }
    return conflict(`${name} is already set for ${where}.`, { field: 'name' });
  }
}
