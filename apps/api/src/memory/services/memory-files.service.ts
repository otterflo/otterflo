import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { AgentFilesNotifier } from '../../agent-files/services/agent-files-notifier.service.js';
import { AppError, conflict, forbidden, invalid, notFound, storageUnavailable } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { MyFilesService } from '../../my-files/services/my-files.service.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import { type MemoryEdit, MemoryEditError, applyMemoryEdits, parseMemoryFile, type ParsedFact } from '../lib/memory-file.js';
import { newMemoryId } from '../lib/memory-ids.js';
import { MAX_CURRENT, MAX_CURRENT_WORKSPACE, MAX_FILE_BYTES } from '../lib/memory-limits.js';
import { type MemoryScope, type ScopeRef, scopeKey, sourceText } from '../lib/memory-scope.js';
import { decodeMemoryText, type IndexedAuthor, type MemoryFilePlace, MemoryIndexService } from './memory-index.service.js';
import { type MemoryAuthor, MemoryStorageService } from './memory-storage.service.js';

/** Writes to one file take turns on this advisory lock (two-key form, "ofmm"). */
const FILE_LOCK = 0x6f66_6d6d;
/** A write that meets someone's save in between reads again and tries this many times in all. */
const WRITE_TRIES = 3;

/** A memory file's place, with what screens and messages call it. */
export interface MemoryTarget extends MemoryFilePlace {
  /** "Fernway", "Spring launch", "Acme Studio" (the workspace), "you". */
  name: string;
  /** For a project: its teamspace's name. */
  teamName: string | null;
  /** Where the file goes when it is made: the team folder, the project's folder, the person root. Null for the workspace's. */
  folderNodeId: string | null;
}

/** A file as it is now: its text and version (0 and '' when there is none yet). */
export interface MemoryFileState {
  text: string;
  version: number;
  nodeId: string | null;
}

/** One version of the workspace's file. */
export interface WorkspaceMemoryVersion {
  version: number;
  content: string;
  reason: string | null;
  restoredFrom: number | null;
  createdAt: string;
  createdBy: { userId: string | null; name: string; agent: { id: string; name: string } | null; runId: string | null };
}

/** Why a write failed in a way the caller explains. */
export class MemoryFullError extends AppError {
  constructor(name: string) {
    super('memory_full', `${name}'s memory is full. Forget something first, or move old facts to Past.`, 409);
  }
}

const today = () => new Date().toISOString().slice(0, 10);

/** The memory files: finding a scope's file, reading it, and writing line changes to it by id. */
@Injectable()
export class MemoryFilesService {
  private readonly logger = new Logger(MemoryFilesService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly index: MemoryIndexService,
    private readonly storage: MemoryStorageService,
    private readonly myFiles: MyFilesService,
    private readonly agentFiles: AgentFilesNotifier,
  ) {}

  /** The file of a scope, made known (not made: that's the first write). Throws `404` for a team or project that isn't there. */
  async target(workspaceId: string, ref: Pick<ScopeRef, 'scope' | 'teamId' | 'projectId' | 'userId'>, person?: { userId: string; name: string }): Promise<MemoryTarget> {
    if (ref.scope === 'workspace') {
      const rows: Array<{ name: string }> = await this.db.query(`SELECT "name" FROM "workspaces" WHERE "id" = $1`, [workspaceId]);
      if (!rows[0]) throw notFound('Workspace not found.');
      return { workspaceId, nodeId: null, rootId: null, scope: 'workspace', teamId: null, projectId: null, userId: null, path: '/MEMORY.md', name: rows[0].name, teamName: null, folderNodeId: null };
    }
    if (ref.scope === 'team') {
      const rows: Array<{ id: string; name: string; root_id: string }> = isUuid(ref.teamId ?? '')
        ? await this.db.query(`SELECT "id", "name", "root_id" FROM "teams" WHERE "workspace_id" = $1 AND "id" = $2`, [workspaceId, ref.teamId])
        : [];
      const team = rows[0];
      if (!team) throw notFound('That team folder was not found.');
      const known = await this.index.fileOf(workspaceId, { scope: 'team', teamId: team.id });
      return {
        workspaceId,
        nodeId: known?.node_id ?? null,
        rootId: team.root_id,
        scope: 'team',
        teamId: team.id,
        projectId: null,
        userId: null,
        path: known?.path ?? `/${team.name}/MEMORY.md`,
        name: team.name,
        teamName: team.name,
        folderNodeId: team.root_id,
      };
    }
    if (ref.scope === 'project') {
      const rows: Array<{ id: string; name: string; root_id: string; path: string; folder_node_id: string | null; team_id: string | null; team_name: string | null }> = isUuid(ref.projectId ?? '')
        ? await this.db.query(
            `SELECT p."id", p."name", p."root_id", p."path", p."folder_node_id", t."id" AS "team_id", t."name" AS "team_name"
             FROM "project_index" p LEFT JOIN "teams" t ON t."root_id" = p."root_id" AND t."workspace_id" = p."workspace_id"
             WHERE p."workspace_id" = $1 AND p."id" = $2`,
            [workspaceId, ref.projectId],
          )
        : [];
      const project = rows[0];
      if (!project || !project.team_id) throw notFound('That project was not found.');
      const known = await this.index.fileOf(workspaceId, { scope: 'project', projectId: project.id });
      return {
        workspaceId,
        nodeId: known?.node_id ?? null,
        rootId: project.root_id,
        scope: 'project',
        teamId: project.team_id,
        projectId: project.id,
        userId: null,
        path: known?.path ?? `${project.path}/MEMORY.md`,
        name: project.name,
        teamName: project.team_name,
        folderNodeId: project.folder_node_id,
      };
    }
    const userId = ref.userId ?? person?.userId ?? null;
    if (!userId || !isUuid(userId)) throw invalid('A personal memory names its person.');
    let rootId = await this.myFiles.rootOf(workspaceId, userId);
    if (!rootId && person) rootId = await this.myFiles.ensure(workspaceId, person);
    if (!rootId) throw notFound("That person's Private isn't there yet.");
    const known = await this.index.fileOf(workspaceId, { scope: 'personal', userId });
    const rootName = await this.myFiles.rootName(workspaceId);
    return { workspaceId, nodeId: known?.node_id ?? null, rootId, scope: 'personal', teamId: null, projectId: null, userId, path: known?.path ?? `/${rootName}/MEMORY.md`, name: 'you', teamName: null, folderNodeId: rootId };
  }

  // --- reading ---------------------------------------------------------------------------------

  /** A file's text now, as storage (or the workspace's store) has it. */
  async read(target: MemoryTarget): Promise<MemoryFileState> {
    if (target.scope === 'workspace') {
      const current = await this.workspaceCurrent(target.workspaceId);
      return { text: current.content, version: current.version, nodeId: null };
    }
    const reader = await this.storage.reader(target.workspaceId, target.rootId!);
    let node = target.nodeId ? await reader.node(target.nodeId) : null;
    if (!node || node.kind !== 'file') {
      const found = await reader.files.resolve(target.path).catch((error: unknown) => {
        if (error instanceof StorageError && error.status === 404) return null;
        throw error;
      });
      node = found?.kind === 'file' ? found : null;
    }
    if (!node) return { text: '', version: 0, nodeId: null };
    const content = await reader.files.readContent(node.id, undefined, { maxBytes: 1024 * 1024 });
    const text = decodeMemoryText(content.bytes);
    if (text === null) throw invalid(`${node.path} isn't a text file, so Otterflo can't change its memories. Make it Markdown text.`);
    return { text, version: content.version ?? node.version ?? 0, nodeId: node.id };
  }

  /** A file's text at a version (for Restore of a forgotten fact). */
  async readVersion(target: MemoryTarget, nodeId: string | null, version: number): Promise<string | null> {
    if (target.scope === 'workspace') {
      const rows: Array<{ content: string }> = await this.db.query(`SELECT "content" FROM "workspace_memory" WHERE "workspace_id" = $1 AND "version" = $2`, [target.workspaceId, version]);
      return rows[0]?.content ?? null;
    }
    if (!nodeId) return null;
    try {
      const reader = await this.storage.reader(target.workspaceId, target.rootId!);
      const content = await reader.files.readContent(nodeId, version, { maxBytes: 1024 * 1024 });
      return decodeMemoryText(content.bytes);
    } catch (error) {
      if (error instanceof StorageError && error.status < 500) return null;
      throw error;
    }
  }

  // --- writing ---------------------------------------------------------------------------------

  /**
   * Applies line changes to a scope's file as `author` (contracts/memory.md, "Round trip"): it reads
   * the file, changes only the lines the edits are about (adopting lines without a comment), and
   * saves with the version it read; when someone saved in between, it reads again and applies the
   * same changes by id, up to 3 times. The index is updated at once. `edits` may be a function of
   * the file as read, for changes that depend on it.
   */
  async write(
    target: MemoryTarget,
    edits: MemoryEdit[] | ((state: MemoryFileState, facts: ParsedFact[]) => MemoryEdit[]),
    author: MemoryAuthor,
    options: { reason?: string | null; baseVersion?: number; allowFull?: boolean } = {},
  ): Promise<{ before: MemoryFileState; text: string; version: number; nodeId: string | null; changed: boolean }> {
    for (let attempt = 1; ; attempt++) {
      const before = await this.read(target);
      if (options.baseVersion !== undefined && options.baseVersion !== before.version) {
        throw conflict(`${target.path} changed since you opened it (now version ${before.version}). Reload it and try again.`, { version: before.version });
      }
      const facts = parseMemoryFile(before.text).facts;
      const list = typeof edits === 'function' ? edits(before, facts) : edits;
      if (!list.length) return { before, text: before.text, version: before.version, nodeId: before.nodeId, changed: false };
      const { text, renamed } = await this.applied(target, before, list);
      this.checkLimits(target, before.text, text, options.allowFull ?? false);
      if (text === before.text) return { before, text, version: before.version, nodeId: before.nodeId, changed: false };
      try {
        const saved = await this.save(target, before, text, author, options.reason ?? null);
        await this.reindexAfterWrite(target, saved.nodeId, text, saved.version, author, renamed);
        await this.touchAgentFiles(target);
        return { before, text, version: saved.version, nodeId: saved.nodeId, changed: true };
      } catch (error) {
        const stale = (error instanceof StorageError && error.status === 409) || (error instanceof StaleStore);
        if (stale && attempt < WRITE_TRIES && options.baseVersion === undefined) continue;
        if (stale) throw storageUnavailable(`${target.path} kept changing while Otterflo saved it. Try again.`);
        if (error instanceof StorageError && error.status === 403) throw forbidden(`${author.name} can't change ${target.path}.`);
        if (error instanceof StorageError && (error.unavailable || error.status >= 500)) throw storageUnavailable();
        throw error;
      }
    }
  }

  /** The edits applied to the text, adopting lines without a comment with what the index knows of them. */
  private async applied(target: MemoryTarget, before: MemoryFileState, edits: MemoryEdit[]): Promise<{ text: string; renamed: Map<string, string> }> {
    const file = await this.index.fileOf(target.workspaceId, target);
    const rows = file && (target.scope === 'workspace' || file.node_id === before.nodeId) ? await this.index.factsOfFile(file.id) : [];
    const known = new Map(rows.map((row) => [row.memory_id, row]));
    const renamed = new Map<string, string>();
    const day = today();
    try {
      const result = applyMemoryEdits(before.text, edits, {
        today: day,
        adopt: (fact) => {
          const row = known.get(fact.id);
          const id = newMemoryId();
          renamed.set(fact.id, id);
          return {
            id,
            since: row?.since ?? fact.meta.since ?? day,
            source: row?.source ? sourceText(row.source) : before.nodeId ? `file:${before.nodeId}@${before.version}` : null,
            confirmedBy: row?.confirmed_by ?? fact.meta.confirmedBy,
          };
        },
      });
      return { text: result.text, renamed };
    } catch (error) {
      if (error instanceof MemoryEditError) {
        if (error.code === 'not_found') throw notFound(`That memory isn't in ${target.path} any more.`);
        throw conflict(error.message);
      }
      throw error;
    }
  }

  /** Over the limits: refused before anything is saved. A new current fact past the cap is `memory_full`. */
  private checkLimits(target: MemoryTarget, before: string, after: string, allowFull: boolean): void {
    if (Buffer.byteLength(after, 'utf8') > MAX_FILE_BYTES && Buffer.byteLength(after, 'utf8') > Buffer.byteLength(before, 'utf8')) {
      throw invalid(`${target.path} would be over 64 KB. Forget something first.`);
    }
    if (allowFull) return;
    const cap = target.scope === 'workspace' ? MAX_CURRENT_WORKSPACE : MAX_CURRENT;
    const count = (text: string) => parseMemoryFile(text).facts.filter((fact) => fact.section === 'current').length;
    const now = count(after);
    if (now > cap && now > count(before)) throw new MemoryFullError(target.scope === 'personal' ? 'Your' : target.name);
  }

  private async save(target: MemoryTarget, before: MemoryFileState, text: string, author: MemoryAuthor, reason: string | null): Promise<{ version: number; nodeId: string | null }> {
    if (target.scope === 'workspace') {
      const version = await this.saveWorkspace(target.workspaceId, text, before.version, author, reason);
      return { version, nodeId: null };
    }
    const writer = await this.storage.writer(target.workspaceId, target.rootId!, author);
    const bytes = Buffer.from(text, 'utf8');
    if (before.nodeId) {
      const saved = await writer.files.saveContent(before.nodeId, before.version, bytes, 'text/markdown');
      return { version: saved.version.version, nodeId: saved.node.id };
    }
    if (!target.folderNodeId) throw notFound(`There is no folder for ${target.path}.`);
    const created = await writer.files.createFile(target.folderNodeId, 'MEMORY.md', bytes, 'text/markdown');
    return { version: created.version.version, nodeId: created.node.id };
  }

  private async reindexAfterWrite(target: MemoryTarget, nodeId: string | null, text: string, version: number, author: MemoryAuthor, renamed: Map<string, string>): Promise<void> {
    const indexed: IndexedAuthor = { userId: author.userId, name: author.name, agent: author.agent ? { id: author.agent.id, name: author.agent.name } : null };
    const place: MemoryFilePlace = { ...target, nodeId };
    if (target.scope === 'workspace') return; // indexed in the store's own transaction
    try {
      await this.index.indexText(place, text, { version, author: indexed, bytes: Buffer.byteLength(text, 'utf8'), renamed });
    } catch (error) {
      // The change event that follows indexes it again.
      this.logger.warn(`Memory file ${target.path} wasn't indexed at once: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Whose generated files a change reaches (contracts/memory.md, "Changes reach Macs"). */
  private async touchAgentFiles(target: MemoryTarget): Promise<void> {
    try {
      if (target.scope === 'workspace') await this.agentFiles.touch(target.workspaceId, 'everyone', 'memory');
      else if (target.scope === 'personal') await this.agentFiles.touch(target.workspaceId, [target.userId!], 'memory');
      else await this.agentFiles.touch(target.workspaceId, { roots: [target.rootId!] }, 'memory');
    } catch (error) {
      this.logger.warn(`Agent files after a memory change: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // --- the workspace's store (contracts/memory.md, "The workspace's file") ---------------------

  async workspaceCurrent(workspaceId: string, manager: EntityManager = this.db.manager): Promise<{ content: string; version: number; updatedAt: string | null; updatedBy: WorkspaceMemoryVersion['createdBy'] | null }> {
    const rows = await this.workspaceRows(workspaceId, 1, undefined, manager);
    const row = rows[0];
    return row ? { content: row.content, version: row.version, updatedAt: row.createdAt, updatedBy: row.createdBy } : { content: '', version: 0, updatedAt: null, updatedBy: null };
  }

  async workspaceVersions(workspaceId: string, limit = 20): Promise<WorkspaceMemoryVersion[]> {
    return this.workspaceRows(workspaceId, limit);
  }

  async workspaceVersion(workspaceId: string, version: number): Promise<WorkspaceMemoryVersion | null> {
    return (await this.workspaceRows(workspaceId, 1, version))[0] ?? null;
  }

  private async workspaceRows(workspaceId: string, limit: number, version?: number, manager: EntityManager = this.db.manager): Promise<WorkspaceMemoryVersion[]> {
    const rows: Array<{ version: number; content: string; reason: string | null; restored_from: number | null; created_at: Date; created_by: string | null; created_by_name: string; agent: { id: string; name: string } | null; run_id: string | null }> =
      await manager.query(
        `SELECT "version", "content", "reason", "restored_from", "created_at", "created_by", "created_by_name", "agent", "run_id" FROM "workspace_memory"
         WHERE "workspace_id" = $1 AND ($3::int IS NULL OR "version" = $3) ORDER BY "version" DESC LIMIT $2`,
        [workspaceId, Math.min(Math.max(limit, 1), 100), version ?? null],
      );
    return rows.map((row) => ({
      version: row.version,
      content: row.content,
      reason: row.reason,
      restoredFrom: row.restored_from,
      createdAt: new Date(row.created_at).toISOString(),
      createdBy: { userId: row.created_by, name: row.created_by_name, agent: row.agent, runId: row.run_id },
    }));
  }

  /**
   * A new version of the workspace's file, under its lock, its index rows updated in the same
   * transaction. A stale base throws StaleStore (a write retries; a person's PUT is a 409).
   */
  async saveWorkspace(workspaceId: string, content: string, baseVersion: number, author: MemoryAuthor, reason: string | null, restoredFrom: number | null = null): Promise<number> {
    if (Buffer.byteLength(content, 'utf8') > MAX_FILE_BYTES) throw invalid('The workspace\'s memory would be over 64 KB. Forget something first.');
    return this.db.transaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock($1::int, hashtext($2))', [FILE_LOCK, `${workspaceId}:workspace`]);
      const current = await this.workspaceCurrent(workspaceId, tx);
      if (current.version !== baseVersion) throw new StaleStore(current.version);
      const version = current.version + 1;
      await tx.query(
        `INSERT INTO "workspace_memory" ("workspace_id", "version", "content", "reason", "restored_from", "created_by", "created_by_name", "agent", "run_id")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [workspaceId, version, content, reason, restoredFrom, isUuid(author.userId) ? author.userId : null, author.name, author.agent ? JSON.stringify(author.agent) : null, author.runId ?? null],
      );
      await this.index.indexText(
        { workspaceId, nodeId: null, rootId: null, scope: 'workspace', teamId: null, projectId: null, userId: null, path: '/MEMORY.md' },
        content,
        { version, author: { userId: author.userId, name: author.name, agent: author.agent ? { id: author.agent.id, name: author.agent.name } : null }, bytes: Buffer.byteLength(content, 'utf8') },
        tx,
      );
      return version;
    });
  }

  /** A person's PUT of the workspace's whole file (owners and admins; the route checks). */
  async putWorkspace(workspaceId: string, content: string, baseVersion: number, author: MemoryAuthor): Promise<number> {
    try {
      const version = await this.saveWorkspace(workspaceId, content, baseVersion, author, null);
      await this.agentFiles.touch(workspaceId, 'everyone', 'memory').catch(() => undefined);
      return version;
    } catch (error) {
      if (error instanceof StaleStore) throw conflict(`What Otterflo remembers changed since you opened it (now version ${error.current}). Reload it and try again.`, { version: error.current });
      throw error;
    }
  }

  /** The scope key of a target. */
  keyOf(target: Pick<MemoryTarget, 'scope' | 'teamId' | 'projectId' | 'userId'>): string {
    return scopeKey(target);
  }

  /** Whether a scope kind is shared (not one person's). */
  static shared(scope: MemoryScope): boolean {
    return scope !== 'personal';
  }
}

/** The workspace's store moved on since it was read. */
export class StaleStore extends Error {
  constructor(readonly current: number) {
    super('stale');
  }
}
