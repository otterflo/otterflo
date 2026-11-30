import { Injectable, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AgentFilesNotifier } from '../../agent-files/services/agent-files-notifier.service.js';
import { InstructionLayers } from '../../agent-files/services/instruction-layers.service.js';
import type { InstructionScope as LayersScope, InstructionSet } from '../../agent-files/lib/instructions.js';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { AppError, conflict, forbidden, invalid, notFound, storageUnavailable } from '../../common/lib/errors.js';
import { decodeText } from '../../mcp/lib/paths.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { Author, StorageNode } from '../../storage/lib/storage.types.js';
import { type StorageSession, StoragePublicClient } from '../../storage/services/storage-public.client.js';
import type { ActingAgent } from '../../tokens/lib/access-token.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import { primaryRole, WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { applyChange, ChangeError, type InstructionScope, layerName, limitProblem, LIMITS, staleMessage, type StoredScope } from '../lib/instruction-rules.js';
import type { ApplyInput, InstructionAuthor, LayerState, LayerVersion, TeamRef } from '../lib/instruction-types.js';
import { TEAM_FILE, teamFilePath } from '../lib/team-file.js';

/** The most of a team's AGENTS.md read back: notes are read up to 256 KiB too (contracts/workspace-map.md). */
const MAX_TEAM_FILE_BYTES = 256 * 1024;
/** Changes to one layer take turns on this advisory lock (two-key form, "ofin"). */
const LAYER_LOCK = 0x6f66_696e;

interface VersionRow {
  version: number;
  content: string;
  reason: string | null;
  restored_from: number | null;
  created_at: Date;
  created_by: string | null;
  created_by_name: string;
  agent: { id: string; name: string } | null;
  device: string | null;
  run_id: string | null;
  connection_id: string | null;
  approved_by: string | null;
  approved_by_name: string | null;
}

const authorOf = (row: VersionRow): InstructionAuthor => ({
  userId: row.created_by,
  name: row.created_by_name,
  agent: row.agent,
  device: row.device,
  runId: row.run_id,
  connectionId: row.connection_id,
});

/** A version's author as storage records it ("Claude Code for Alex Morgan"). */
const storageAuthor = (author: Author | undefined): InstructionAuthor | null =>
  author
    ? { userId: author.userId, name: author.name, agent: author.agent ? { id: author.agent.id, name: author.agent.name } : null, device: author.device ?? null, runId: author.runId ?? null, connectionId: null }
    : null;

/** Storage being down is a 503; anything else it refuses passes through. */
function storageProblem(error: unknown): never {
  if (error instanceof StorageError && (error.unavailable || error.status >= 500)) throw storageUnavailable();
  throw error;
}

/** A person's actor, for reading or writing as them outside a request (an approved change, a run's files). */
export interface PersonRow {
  id: string;
  name: string;
  email: string;
  image: string | null;
}

/**
 * The instruction layers (contracts/agents-anywhere.md, "Instructions"): the workspace's and each
 * person's own, stored with every version in `agent_instructions`, and each team's, which is its
 * team folder's own AGENTS.md in storage, read and written as the person it is for. It fills the
 * generated files' InstructionLayers.
 */
@Injectable()
export class InstructionsService implements OnModuleInit {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly storageAccess: StorageAccessService,
    private readonly storage: StoragePublicClient,
    private readonly layers: InstructionLayers,
    private readonly agentFiles: AgentFilesNotifier,
  ) {}

  onModuleInit(): void {
    this.layers.use({ read: (scope) => this.read(scope) });
  }

  // --- the people and teams --------------------------------------------------------------------

  async person(userId: string): Promise<Actor> {
    const rows: PersonRow[] = await this.db.query(`SELECT "id", "name", "email", "image" FROM "users" WHERE "id" = $1`, [userId]);
    const row = rows[0];
    if (!row) throw notFound('That person was not found.');
    return { userId: row.id, name: row.name, email: row.email, image: row.image, apiKey: null, activeWorkspaceId: null };
  }

  /** The workspace's teams, General first, and the person's role and own teams (General included). */
  async teams(workspaceId: string, userId: string): Promise<{ role: 'owner' | 'admin' | 'member' | null; all: TeamRef[]; mine: TeamRef[] }> {
    const [rows, members] = await Promise.all([
      this.db.query(
        `SELECT t."id", t."name", t."key", t."root_id", t."is_general",
                (t."is_general" OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = $2)) AS "member"
         FROM "teams" t WHERE t."workspace_id" = $1 ORDER BY t."is_general" DESC, lower(t."name"), t."id"`,
        [workspaceId, userId],
      ) as Promise<Array<{ id: string; name: string; key: string; root_id: string; is_general: boolean; member: boolean }>>,
      this.db.query(`SELECT "role" FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2`, [workspaceId, userId]) as Promise<Array<{ role: string }>>,
    ]);
    const all = rows.map((row) => ({ id: row.id, name: row.name, key: row.key, rootId: row.root_id, isGeneral: row.is_general, member: row.member }));
    return {
      role: members[0] ? primaryRole(members[0].role) : null,
      all: all.map(({ member: _member, ...team }) => team),
      mine: all.filter((team) => team.member).map(({ member: _member, ...team }) => team),
    };
  }

  /** A storage session as the person (and agent), kept to `onlyRoots` when given. */
  async sessionFor(actor: Actor, workspaceId: string, agent: ActingAgent | null, onlyRoots?: string[]): Promise<{ session: StorageSession; writes: (rootId: string) => boolean }> {
    const issued = await this.storageAccess.issue(actor, workspaceId, agent ?? undefined, onlyRoots ? { onlyRoots } : {});
    const writes = (rootId: string) => [rootId, '*'].some((key) => issued.roots[key]?.includes('write') ?? false);
    return { session: this.storage.withToken(issued.token), writes };
  }

  // --- stored layers ---------------------------------------------------------------------------

  async stored(workspaceId: string, scope: StoredScope, userId: string | null): Promise<LayerState> {
    const rows = await this.versionRows(workspaceId, scope, scope === 'personal' ? userId : null, 1);
    const row = rows[0];
    return {
      scope,
      team: null,
      content: row?.content ?? '',
      version: row?.version ?? 0,
      updatedAt: row ? new Date(row.created_at).toISOString() : null,
      updatedBy: row ? authorOf(row) : null,
    };
  }

  async versions(workspaceId: string, scope: StoredScope, userId: string | null, limit: number): Promise<LayerVersion[]> {
    const rows = await this.versionRows(workspaceId, scope, scope === 'personal' ? userId : null, limit);
    return rows.map((row) => ({
      version: row.version,
      content: row.content,
      reason: row.reason,
      restoredFrom: row.restored_from,
      createdAt: new Date(row.created_at).toISOString(),
      createdBy: authorOf(row),
      approvedBy: row.approved_by ? { userId: row.approved_by, name: row.approved_by_name ?? '' } : null,
    }));
  }

  private versionRows(workspaceId: string, scope: StoredScope, userId: string | null, limit: number, version?: number): Promise<VersionRow[]> {
    return this.db.query(
      `SELECT i."version", i."content", i."reason", i."restored_from", i."created_at", i."created_by", i."created_by_name", i."agent", i."device",
              i."run_id", i."connection_id", i."approved_by", a."name" AS "approved_by_name"
       FROM "agent_instructions" i LEFT JOIN "users" a ON a."id" = i."approved_by"
       WHERE i."workspace_id" = $1 AND i."scope" = $2 AND i."user_id" IS NOT DISTINCT FROM $3::uuid AND ($5::int IS NULL OR i."version" = $5)
       ORDER BY i."version" DESC LIMIT $4`,
      [workspaceId, scope, userId, Math.min(Math.max(limit, 1), 100), version ?? null],
    );
  }

  /**
   * A new version of a stored layer, with the change applied to the text as it is now, under the
   * layer's lock. Nothing is saved when the text stays the same.
   */
  private async saveStored(input: ApplyInput & { scope: StoredScope; restoredFrom?: number | null }): Promise<{ version: number; changed: boolean }> {
    const name = layerName(input.scope);
    const owner = input.scope === 'personal' ? input.userId : null;
    const result = await this.db.transaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock($1::int, hashtext($2))', [LAYER_LOCK, `${input.workspaceId}:${input.scope}:${owner ?? ''}`]);
      const rows: Array<{ version: number; content: string }> = await tx.query(
        `SELECT "version", "content" FROM "agent_instructions" WHERE "workspace_id" = $1 AND "scope" = $2 AND "user_id" IS NOT DISTINCT FROM $3::uuid ORDER BY "version" DESC LIMIT 1`,
        [input.workspaceId, input.scope, owner],
      );
      const current = rows[0] ?? { version: 0, content: '' };
      if (input.baseVersion !== undefined && input.baseVersion !== current.version) throw conflict(staleMessage(name, input.baseVersion, current.version), { version: current.version });
      const text = this.changed(current.content, input, name);
      if (text === current.content && input.restoredFrom == null) return { version: current.version, changed: false };
      const author = input.author;
      await tx.query(
        `INSERT INTO "agent_instructions" ("workspace_id", "scope", "user_id", "version", "content", "reason", "restored_from", "created_by", "created_by_name", "agent", "device", "run_id", "connection_id", "approved_by")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [
          input.workspaceId,
          input.scope,
          owner,
          current.version + 1,
          text,
          input.reason,
          input.restoredFrom ?? null,
          author.userId,
          author.name,
          author.agent ? JSON.stringify(author.agent) : null,
          author.device,
          author.runId,
          author.connectionId,
          input.approvedBy ?? null,
        ],
      );
      return { version: current.version + 1, changed: true };
    });
    if (result.changed) await this.agentFiles.touch(input.workspaceId, input.scope === 'workspace' ? 'everyone' : [owner!], 'instructions');
    return result;
  }

  /** The change applied to `current`, within the layer's limit. Throws a 400 for an agent's or a person's mistake. */
  private changed(current: string, input: Pick<ApplyInput, 'scope' | 'change'>, name: string): string {
    let text: string;
    try {
      text = applyChange(current, input.change, name);
    } catch (error) {
      if (error instanceof ChangeError) throw invalid(error.message);
      throw error;
    }
    const problem = limitProblem(input.scope, text, name);
    if (problem) throw invalid(problem, { limit: LIMITS[input.scope] });
    return text;
  }

  // --- team layers -----------------------------------------------------------------------------

  /** A team's instructions as `session` reads them: its folder's AGENTS.md, or nothing yet. */
  async teamLayer(session: StorageSession, team: TeamRef): Promise<LayerState & { node: StorageNode | null }> {
    const empty = { scope: 'team' as const, team: { id: team.id, name: team.name }, content: '', version: 0, updatedAt: null, updatedBy: null, node: null };
    const node = await session.resolve(teamFilePath(team.name)).catch(storageProblem);
    if (!node || node.kind !== 'file') return empty;
    const content = await session.readContent(node.id, undefined, { maxBytes: MAX_TEAM_FILE_BYTES }).catch(storageProblem);
    return {
      ...empty,
      content: decodeText(content.bytes) ?? '',
      version: content.version ?? node.version ?? 0,
      updatedAt: node.updatedAt,
      updatedBy: storageAuthor(node.updatedBy),
      node,
    };
  }

  /** Writes a team's AGENTS.md as `session`'s person (and agent): a new version, or the file made. */
  private async saveTeam(session: StorageSession, input: ApplyInput & { team: TeamRef }): Promise<{ version: number; changed: boolean }> {
    const name = layerName('team', input.team.name);
    const current = await this.teamLayer(session, input.team);
    if (input.baseVersion !== undefined && input.baseVersion !== current.version) throw conflict(staleMessage(name, input.baseVersion, current.version), { version: current.version });
    const text = this.changed(current.content, input, name);
    if (text === current.content) return { version: current.version, changed: false };
    const bytes = Buffer.from(text, 'utf8');
    try {
      if (current.node) {
        const saved = await session.saveContent(current.node.id, current.version, bytes, current.node.mediaType?.startsWith('text/') ? current.node.mediaType : 'text/markdown');
        return { version: saved.version.version, changed: true };
      }
      const folder = await session.resolve(`/${input.team.name}`);
      if (!folder) throw notFound(`There is no ${input.team.name} folder.`);
      const created = await session.createFile(folder.id, TEAM_FILE, bytes, 'text/markdown');
      return { version: created.version.version, changed: true };
    } catch (error) {
      if (error instanceof StorageError && error.status === 409) throw conflict(staleMessage(name, current.version, error.current?.version ?? current.version + 1));
      if (error instanceof StorageError && error.status === 403) throw forbidden(`${input.author.name} can't change ${teamFilePath(input.team.name)}.`);
      if (error instanceof AppError) throw error;
      return storageProblem(error);
    }
  }

  /**
   * Applies a change now: a stored layer's new version, or a team's file written with `session`
   * (as the person it is for). `changed` is false when the text stayed the same.
   */
  async apply(input: ApplyInput, session?: StorageSession): Promise<{ version: number; changed: boolean }> {
    // The workspace's layer changes only by an owner's or an admin's hand: their own change, or a request they approved.
    if (input.scope === 'workspace') await this.requireLayerAdmin(input.workspaceId, input.approvedBy ?? input.author.userId);
    if (input.scope === 'team') {
      if (!input.team || !session) throw invalid('A team change names its team.');
      return this.saveTeam(session, { ...input, team: input.team });
    }
    return this.saveStored({ ...input, scope: input.scope });
  }

  private async requireLayerAdmin(workspaceId: string, userId: string | null | undefined): Promise<void> {
    const rows: Array<{ role: string }> = userId
      ? await this.db.query(`SELECT "role" FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2`, [workspaceId, userId])
      : [];
    if (!rows[0] || primaryRole(rows[0].role) === 'member') {
      throw forbidden("Only owners and admins change the workspace's instructions. Ask for the change instead: one of them approves it.");
    }
  }

  // --- REST (contracts/agents-anywhere.md, "Instructions") -------------------------------------

  async get(actor: Actor, workspaceId: string): Promise<{ workspace: LayerState; personal: LayerState }> {
    const { workspace } = await this.access.membership(actor, workspaceId);
    const [shared, personal] = await Promise.all([this.stored(workspace.id, 'workspace', null), this.stored(workspace.id, 'personal', actor.userId)]);
    return { workspace: shared, personal };
  }

  /** Who may change a stored layer from Settings: owners and admins the workspace's, each person their own, signed in. */
  private async writable(actor: Actor, workspaceId: string, scope: InstructionScope, what: string): Promise<{ workspaceId: string; scope: StoredScope }> {
    if (actor.apiKey || actor.run) throw forbidden(`${what} signed in, in Otterflo. Agents change instructions with update_instructions.`);
    if (scope === 'team') throw invalid("A team's instructions are its folder's AGENTS.md: change it in Files, where its versions are too.");
    const membership = scope === 'workspace' ? await this.access.requireAdmin(actor, workspaceId, "change the workspace's instructions") : await this.access.membership(actor, workspaceId);
    return { workspaceId: membership.workspace.id, scope };
  }

  private settingsAuthor(actor: Actor): InstructionAuthor {
    return { userId: actor.userId, name: displayName(actor), agent: null, device: actor.desktop?.device ?? null, runId: null, connectionId: null };
  }

  async put(actor: Actor, workspaceId: string, scope: InstructionScope, input: { content: string; baseVersion?: number }): Promise<LayerState> {
    const target = await this.writable(actor, workspaceId, scope, 'Change instructions');
    const userId = target.scope === 'personal' ? actor.userId : null;
    await this.saveStored({ ...target, team: null, userId, change: { content: input.content }, baseVersion: input.baseVersion, reason: null, author: this.settingsAuthor(actor) });
    return this.stored(target.workspaceId, target.scope, userId);
  }

  async listVersions(actor: Actor, workspaceId: string, scope: InstructionScope, limit = 20): Promise<LayerVersion[]> {
    if (scope === 'team') throw invalid("A team's instructions are its folder's AGENTS.md: its versions are in Files.");
    const { workspace } = await this.access.membership(actor, workspaceId);
    return this.versions(workspace.id, scope, scope === 'personal' ? actor.userId : null, limit);
  }

  async restore(actor: Actor, workspaceId: string, scope: InstructionScope, version: number): Promise<LayerState> {
    const target = await this.writable(actor, workspaceId, scope, 'Restore instructions');
    const userId = target.scope === 'personal' ? actor.userId : null;
    const [old] = await this.versionRows(target.workspaceId, target.scope, userId, 1, version);
    if (!old) throw notFound(`${layerName(target.scope).replace(/^the /, 'The ').replace(/^your /, 'Your ')} have no version ${version}.`);
    await this.saveStored({ ...target, team: null, userId, change: { content: old.content }, reason: `Restored version ${version}.`, restoredFrom: version, author: this.settingsAuthor(actor) });
    return this.stored(target.workspaceId, target.scope, userId);
  }

  // --- the generated files' layers (InstructionLayers) -------------------------------------------

  /** The layers an AGENTS.md carries for a person (or a run of theirs): the workspace's, the scope's teams' and their own. */
  async read(scope: LayersScope): Promise<InstructionSet> {
    const [shared, personal] = await Promise.all([this.stored(scope.workspaceId, 'workspace', null), this.stored(scope.workspaceId, 'personal', scope.userId)]);
    const teams: InstructionSet['teams'] = [];
    if (scope.teams.length) {
      const known = new Map((await this.teams(scope.workspaceId, scope.userId)).all.map((team) => [team.id, team]));
      const { session } = await this.sessionFor(await this.person(scope.userId), scope.workspaceId, null);
      for (const wanted of scope.teams) {
        const team = known.get(wanted.id);
        if (!team) continue;
        const layer = await this.teamLayer(session, team);
        if (layer.content.trim()) teams.push({ teamId: team.id, name: team.name, path: teamFilePath(team.name), content: layer.content });
      }
    }
    return { workspace: shared.content || null, teams, personal: personal.content || null };
  }
}
