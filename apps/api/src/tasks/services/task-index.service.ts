import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { type DataSource, QueryFailedError } from 'typeorm';
import { isUuid } from '../../common/lib/ids.js';
import { decodeText } from '../../mcp/lib/paths.js';
import { type ParsedProjectFile, parseProjectFile } from '../lib/project-file.js';
import { ACTIVE_RUN_STATUSES } from '../../runs/lib/run-types.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { Author, StorageNode } from '../../storage/lib/storage.types.js';
import { TeamsService } from '../../teams/services/teams.service.js';
import type { IndexedAuthor } from '../entities/task-index-row.entity.js';
import { isRank, rankBetween } from '../lib/rank.js';
import { type ParsedTaskFile, parseTaskFile, parseTaskId, TASK_PRIORITIES, TASK_STATUSES } from '../lib/task-file.js';
import {
  basename,
  dirname,
  folderKey,
  isAtOrInside,
  isIndexedPath,
  isProjectFilePath,
  isTaskPath,
  projectKeyOfTask,
} from '../lib/task-paths.js';
import { TaskStorageService, type TaskStorage } from './task-storage.js';

/** A storage change event (contracts/change-events.md), as the index reads it. */
export interface StorageChangeEvent {
  seq: number;
  workspaceId: string;
  nodeId: string;
  rootId: string;
  parentId: string | null;
  kind: 'create' | 'update' | 'rename' | 'move' | 'delete' | 'restore';
  nodeKind: 'folder' | 'file';
  path: string;
  version: number | null;
  by?: Author | null;
  at?: string;
}

/** What the index knows about a file before reading it. */
export interface FileRef {
  workspaceId: string;
  nodeId: string;
  rootId: string;
  parentId: string | null;
  path: string;
  /** The version the caller saw; null when unknown. */
  version: number | null;
  updatedAt: Date | string;
  updatedBy: Author | null;
  /** Known when the file was just created. */
  createdAt?: Date | string | null;
  createdBy?: Author | null;
}

/** A task_index row joined with its team and project, as the queries return it. */
export interface TaskRow {
  node_id: string;
  workspace_id: string;
  root_id: string;
  parent_id: string | null;
  path: string;
  version: number;
  task_id: string | null;
  task_number: number | null;
  title: string;
  status: string | null;
  priority: string | null;
  assignee: string | null;
  started_by: string | null;
  labels: string[];
  due: string | null;
  rank: string | null;
  description: string;
  error: string | null;
  created_at: Date | null;
  created_by: IndexedAuthor | null;
  updated_at: Date;
  updated_by: IndexedAuthor | null;
  team_id: string | null;
  project_id: string | null;
  /** The earlier file that has the same ID, if any. */
  duplicate_of: string | null;
  /** The task's active agent run (queued, running or waiting for approval), if any. */
  running_run_id: string | null;
  running_agent_name: string | null;
  running_person_name: string | null;
  running_person_email: string | null;
  running_created_at: Date | null;
}

/** A run on a task, as the activity reads it: the `runs` row and the name of its person. */
export interface TaskRunRow extends Record<string, unknown> {
  person_name: string | null;
  person_email: string | null;
}

export interface ProjectRow {
  id: string;
  workspace_id: string;
  root_id: string;
  file_node_id: string;
  folder_node_id: string | null;
  path: string;
  folder_key: string;
  version: number;
  name: string;
  status: string | null;
  lead: string | null;
  target_date: string | null;
  error: string | null;
  updated_at: Date;
  team_id: string | null;
  done: number;
  total: number;
}

export interface TaskQuery {
  workspaceId: string;
  /** The team folders the caller can see; null for every one. */
  rootIds: string[] | null;
  rootId?: string;
  projectKey?: string;
  statuses?: string[];
  /** "user:<id>", "agent:<id>", or "none". */
  assignee?: string;
  startedBy?: string;
  q?: string;
  /** Only files that have an ID. */
  withId?: boolean;
  /** Only tasks without an agent run going on them (queued, running or waiting for approval). */
  idle?: boolean;
  /** "board" (default): by column, then rank. "next": what an agent should pick up first. */
  order?: 'board' | 'next';
  limit?: number;
}

/** Rows a list returns at most. */
export const MAX_TASKS = 5000;
const READ_CONCURRENCY = 8;

const STATUS_ORDER = `array_position(ARRAY[${TASK_STATUSES.map((s) => `'${s}'`).join(',')}]::text[], t.status)`;
const PRIORITY_ORDER = `array_position(ARRAY[${TASK_PRIORITIES.map((p) => `'${p}'`).join(',')}]::text[], t.priority)`;

const TASK_COLUMNS = `t.node_id, t.workspace_id, t.root_id, t.parent_id, t.path, t.version, t.task_id, t.task_number,
  t.title, t.status, t.priority, t.assignee, t.started_by, t.labels, t.due, t.rank, t.description, t.error,
  t.created_at, t.created_by, t.updated_at, t.updated_by, tm.id AS team_id, p.id AS project_id,
  (SELECT o.path FROM task_index o
    WHERE o.workspace_id = t.workspace_id AND o.task_id = t.task_id AND o.node_id <> t.node_id
      AND (COALESCE(o.created_at, 'infinity'), o.node_id) < (COALESCE(t.created_at, 'infinity'), t.node_id)
    ORDER BY COALESCE(o.created_at, 'infinity'), o.node_id LIMIT 1) AS duplicate_of,
  ar.id AS running_run_id, ar.agent_name AS running_agent_name, ar.person_name AS running_person_name,
  ar.person_email AS running_person_email, ar.created_at AS running_created_at`;

const ACTIVE_STATUSES = `ARRAY[${ACTIVE_RUN_STATUSES.map((s) => `'${s}'`).join(',')}]::text[]`;

// Runs live in the runs module's table. Tasks read them for `running` and the activity; a run
// names its task by readable ID, so only the file that owns the ID (not a copy) shows it.
const TASK_JOINS = `LEFT JOIN teams tm ON tm.root_id = t.root_id AND tm.workspace_id = t.workspace_id
  LEFT JOIN project_index p ON p.workspace_id = t.workspace_id AND p.folder_key = t.project_key
  LEFT JOIN LATERAL (
    SELECT r.id, r.agent->>'name' AS agent_name, r.created_at, u.name AS person_name, u.email AS person_email
    FROM runs r JOIN users u ON u.id = r.started_by
    WHERE t.task_id IS NOT NULL AND r.workspace_id = t.workspace_id AND r.task_id = t.task_id
      AND r.status = ANY(${ACTIVE_STATUSES})
    ORDER BY r.created_at DESC LIMIT 1
  ) ar ON true`;

/** Runs a task's activity shows at most: the newest ones. */
const ACTIVITY_RUNS = 200;

const toAuthor = (author: Author | null | undefined): IndexedAuthor | null =>
  author ? { userId: author.userId, name: author.name, agent: author.agent ?? null } : null;

/** An author as a jsonb parameter. */
const authorJson = (author: Author | null | undefined) => (author ? JSON.stringify(toAuthor(author)) : null);

export const fileRefOf = (workspaceId: string, node: StorageNode): FileRef => ({
  workspaceId,
  nodeId: node.id,
  rootId: node.rootId,
  parentId: node.parentId,
  path: node.path,
  version: node.version ?? null,
  updatedAt: node.updatedAt,
  updatedBy: node.updatedBy ?? null,
  createdAt: node.createdAt ?? null,
});

/** Runs `work` over `items`, a few at a time. */
async function inBatches<T>(items: T[], size: number, work: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(work));
}

const isGone = (error: unknown) => error instanceof StorageError && (error.status === 404 || error.status === 403);

/** The workspace was deleted here while its events were still on their way. */
const isMissingWorkspace = (error: unknown) =>
  error instanceof QueryFailedError && (error.driverError as { code?: string } | undefined)?.code === '23503';

/**
 * The index of task files and project.md files, for boards and filters. The files are the
 * truth; rows follow them from storage change events (milliseconds behind), from the API's own
 * writes, and from a reindex. A row never goes back to an older file version.
 */
@Injectable()
export class TaskIndexService {
  private readonly logger = new Logger(TaskIndexService.name);
  private readonly reindexing = new Set<string>();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly storage: TaskStorageService,
    private readonly teams: TeamsService,
  ) {}

  // --- writes --------------------------------------------------------------------------------

  /** Stores a parsed task file. Ignored when the row already holds a newer version. */
  async writeTask(file: FileRef & { version: number }, parsed: ParsedTaskFile): Promise<void> {
    const id = parsed.id ? parseTaskId(parsed.id) : null;
    await this.dataSource.query(
      `INSERT INTO task_index (node_id, workspace_id, root_id, parent_id, path, project_key, version, task_id, task_number,
         title, status, priority, assignee, started_by, labels, due, rank, description, error,
         created_at, created_by, updated_at, updated_by, indexed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, now())
       ON CONFLICT (node_id) DO UPDATE SET
         root_id = EXCLUDED.root_id, parent_id = EXCLUDED.parent_id, path = EXCLUDED.path,
         project_key = EXCLUDED.project_key, version = EXCLUDED.version, task_id = EXCLUDED.task_id,
         task_number = EXCLUDED.task_number, title = EXCLUDED.title, status = EXCLUDED.status,
         priority = EXCLUDED.priority, assignee = EXCLUDED.assignee, started_by = EXCLUDED.started_by,
         labels = EXCLUDED.labels, due = EXCLUDED.due, rank = EXCLUDED.rank, description = EXCLUDED.description,
         error = EXCLUDED.error, created_at = COALESCE(task_index.created_at, EXCLUDED.created_at),
         created_by = COALESCE(task_index.created_by, EXCLUDED.created_by),
         updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by, indexed_at = now()
       WHERE task_index.version <= EXCLUDED.version`,
      [
        file.nodeId,
        file.workspaceId,
        file.rootId,
        file.parentId,
        file.path,
        projectKeyOfTask(file.path),
        file.version,
        id?.id ?? null,
        id?.number ?? null,
        parsed.title,
        parsed.status,
        parsed.priority,
        parsed.assignee,
        parsed.startedBy,
        parsed.labels,
        parsed.due,
        parsed.rank,
        parsed.description,
        parsed.error,
        file.createdAt ?? null,
        authorJson(file.createdBy),
        file.updatedAt,
        authorJson(file.updatedBy),
      ],
    );
    // A file numbered past the counter (written without the API) moves the counter on.
    if (id) await this.teams.noteTaskNumber(file.rootId, id.key, id.number);
  }

  /** Stores a parsed project.md and returns the project's id. */
  async writeProject(file: FileRef & { version: number }, parsed: ParsedProjectFile): Promise<string | null> {
    const folder = dirname(file.path);
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `INSERT INTO project_index (workspace_id, root_id, file_node_id, folder_node_id, path, folder_key, version, name,
         status, lead, target_date, error, updated_at, updated_by, indexed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, now())
       ON CONFLICT (file_node_id) DO UPDATE SET
         root_id = EXCLUDED.root_id, folder_node_id = EXCLUDED.folder_node_id, path = EXCLUDED.path,
         folder_key = EXCLUDED.folder_key, version = EXCLUDED.version, name = EXCLUDED.name, status = EXCLUDED.status,
         lead = EXCLUDED.lead, target_date = EXCLUDED.target_date, error = EXCLUDED.error,
         updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by, indexed_at = now()
       WHERE project_index.version <= EXCLUDED.version
       RETURNING id`,
      [
        file.workspaceId,
        file.rootId,
        file.nodeId,
        file.parentId,
        folder,
        folderKey(folder),
        file.version,
        basename(folder),
        parsed.status,
        parsed.lead,
        parsed.targetDate,
        parsed.error,
        file.updatedAt,
        authorJson(file.updatedBy),
      ],
    );
    if (rows[0]) return rows[0].id;
    const existing: Array<{ id: string }> = await this.dataSource.query(`SELECT id FROM project_index WHERE file_node_id = $1`, [file.nodeId]);
    return existing[0]?.id ?? null;
  }

  /** Forgets a file (a task file or a project.md). */
  async removeFile(nodeId: string): Promise<void> {
    await this.dataSource.query(`DELETE FROM task_index WHERE node_id = $1`, [nodeId]);
    await this.dataSource.query(`DELETE FROM project_index WHERE file_node_id = $1`, [nodeId]);
  }

  /** Records a new path for a file whose content didn't change (a rename or a move). */
  private async movePath(nodeId: string, path: string, parentId: string | null, rootId: string): Promise<void> {
    if (isTaskPath(path)) {
      await this.dataSource.query(
        `UPDATE task_index SET path = $2, parent_id = $3, root_id = $4, project_key = $5, indexed_at = now() WHERE node_id = $1`,
        [nodeId, path, parentId, rootId, projectKeyOfTask(path)],
      );
    } else {
      const folder = dirname(path);
      await this.dataSource.query(
        `UPDATE project_index SET path = $2, folder_key = $3, name = $4, folder_node_id = $5, root_id = $6, indexed_at = now()
         WHERE file_node_id = $1`,
        [nodeId, folder, folderKey(folder), basename(folder), parentId, rootId],
      );
    }
  }

  /**
   * Reads a file and stores what it says. Skips the read when the row already has this version
   * (the file was only renamed or moved). A file that is gone is forgotten.
   */
  async indexFile(storage: TaskStorage, file: FileRef, options: { force?: boolean } = {}): Promise<void> {
    const task = isTaskPath(file.path);
    const project = !task && isProjectFilePath(file.path);
    if (!task && !project) {
      await this.removeFile(file.nodeId);
      return;
    }
    const known = await this.knownVersion(file.nodeId, task);
    if (!options.force && known !== null && file.version !== null && known >= file.version) {
      await this.movePath(file.nodeId, file.path, file.parentId, file.rootId);
      return;
    }
    // A file that changed from a task to a project.md (or back) loses its old row.
    if (known === null) await this.removeFile(file.nodeId);

    let content;
    try {
      content = await storage.files.readContent(file.nodeId);
    } catch (error) {
      if (isGone(error)) {
        await this.removeFile(file.nodeId);
        return;
      }
      throw error;
    }
    const version = content.version ?? file.version ?? 1;
    const text = decodeText(content.bytes);
    if (task) {
      const parsed = text === null ? binaryTask(basename(file.path)) : parseTaskFile(text, basename(file.path));
      const created = known === null && !file.createdBy ? await this.firstVersion(storage, file.nodeId) : null;
      await this.writeTask(
        { ...file, version, createdAt: created?.at ?? file.createdAt, createdBy: created?.by ?? file.createdBy },
        parsed,
      );
    } else {
      const parsed = text === null ? binaryProject() : parseProjectFile(text);
      await this.writeProject({ ...file, version }, parsed);
    }
  }

  private async knownVersion(nodeId: string, task: boolean): Promise<number | null> {
    const rows: Array<{ version: number }> = await this.dataSource.query(
      task ? `SELECT version FROM task_index WHERE node_id = $1` : `SELECT version FROM project_index WHERE file_node_id = $1`,
      [nodeId],
    );
    return rows[0]?.version ?? null;
  }

  /** Who created a file and when: its first version. */
  private async firstVersion(storage: TaskStorage, nodeId: string): Promise<{ at: string; by: Author } | null> {
    try {
      const versions = await storage.files.versions(nodeId);
      const first = versions.at(-1);
      return first ? { at: first.createdAt, by: first.createdBy } : null;
    } catch (error) {
      if (isGone(error)) return null;
      throw error;
    }
  }

  // --- change events -------------------------------------------------------------------------

  /** Applies one storage change event. Events for other files are ignored cheaply. */
  async applyEvent(event: StorageChangeEvent): Promise<void> {
    if (!isUuid(event.nodeId) || typeof event.path !== 'string') return;
    try {
      if (event.nodeKind === 'folder') {
        // A folder's files move or go with it, without events of their own.
        if (event.kind === 'rename' || event.kind === 'move') await this.reconcile(event.workspaceId, event.rootId, event.path);
        if (event.kind === 'delete') await this.reconcile(event.workspaceId, event.rootId, null);
        return;
      }
      if (event.kind === 'delete') {
        await this.removeFile(event.nodeId);
        return;
      }
      if (!isIndexedPath(event.path)) {
        if (event.kind === 'rename' || event.kind === 'move') await this.removeFile(event.nodeId);
        return;
      }
      const storage = await this.storage.forIndex(event.workspaceId);
      await this.indexFile(storage, {
        workspaceId: event.workspaceId,
        nodeId: event.nodeId,
        rootId: event.rootId,
        parentId: event.parentId,
        path: event.path,
        version: event.version,
        updatedAt: event.at ?? new Date(),
        updatedBy: event.by ?? null,
        ...(event.kind === 'create' ? { createdAt: event.at ?? null, createdBy: event.by ?? null } : {}),
      });
    } catch (error) {
      // The workspace or file is gone: nothing to index.
      if (isGone(error) || isMissingWorkspace(error)) return;
      throw error;
    }
  }

  /**
   * Brings one team folder's rows in line with the tree after a folder was renamed, moved or
   * deleted: new paths, rows for files that are gone, and files that are now in a tasks/ folder.
   * `under` is the folder's new path (null after a delete).
   */
  async reconcile(workspaceId: string, rootId: string, under: string | null): Promise<void> {
    const storage = await this.storage.forIndex(workspaceId);
    const { nodes } = await storage.files.tree();
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const rows: Array<{ node_id: string; path: string; task: boolean }> = await this.dataSource.query(
      `SELECT node_id, path, true AS task FROM task_index WHERE workspace_id = $1 AND root_id = $2
       UNION ALL SELECT file_node_id, path, false FROM project_index WHERE workspace_id = $1 AND root_id = $2`,
      [workspaceId, rootId],
    );
    const indexed = new Set<string>();
    for (const row of rows) {
      const node = byId.get(row.node_id);
      if (!node || node.kind !== 'file' || !isIndexedPath(node.path) || isTaskPath(node.path) !== row.task) {
        await this.removeFile(row.node_id);
        if (node?.kind === 'file' && isIndexedPath(node.path)) await this.indexFile(storage, fileRefOf(workspaceId, node));
        continue;
      }
      indexed.add(node.id);
      const current = row.task ? node.path : dirname(node.path);
      if (current !== row.path) await this.movePath(node.id, node.path, node.parentId, node.rootId);
    }
    if (under === null) return;
    const found = nodes.filter(
      (node) =>
        node.kind === 'file' && node.rootId === rootId && !indexed.has(node.id) && isIndexedPath(node.path) && isAtOrInside(node.path, under),
    );
    await inBatches(found, READ_CONCURRENCY, (node) => this.indexFile(storage, fileRefOf(workspaceId, node)));
  }

  /** Rebuilds a workspace's rows from the files. Runs once at a time per workspace. */
  async reindex(workspaceId: string): Promise<{ tasks: number; projects: number; removed: number } | null> {
    if (this.reindexing.has(workspaceId)) return null;
    this.reindexing.add(workspaceId);
    try {
      const storage = await this.storage.forIndex(workspaceId);
      const { nodes } = await storage.files.tree();
      const files = nodes.filter((node) => node.kind === 'file' && isIndexedPath(node.path));
      await inBatches(files, READ_CONCURRENCY, (node) => this.indexFile(storage, fileRefOf(workspaceId, node), { force: true }));
      const keep = files.map((node) => node.id);
      const removedTasks = await this.dataSource.query(
        `DELETE FROM task_index WHERE workspace_id = $1 AND NOT (node_id = ANY($2::uuid[]))`,
        [workspaceId, keep],
      );
      const removedProjects = await this.dataSource.query(
        `DELETE FROM project_index WHERE workspace_id = $1 AND NOT (file_node_id = ANY($2::uuid[]))`,
        [workspaceId, keep],
      );
      const tasks = files.filter((node) => isTaskPath(node.path)).length;
      const removed = Number(removedTasks[1] ?? 0) + Number(removedProjects[1] ?? 0);
      this.logger.log(`Reindexed workspace ${workspaceId}: ${tasks} tasks, ${files.length - tasks} projects, ${removed} rows removed`);
      return { tasks, projects: files.length - tasks, removed };
    } finally {
      this.reindexing.delete(workspaceId);
    }
  }

  // --- reads ---------------------------------------------------------------------------------

  async listTasks(query: TaskQuery): Promise<TaskRow[]> {
    const where = ['t.workspace_id = $1'];
    const params: unknown[] = [query.workspaceId];
    const add = (clause: string, ...values: unknown[]) => {
      const base = params.length;
      params.push(...values);
      where.push(clause.replace(/\$(\d+)/g, (_, n: string) => `$${base + Number(n)}`));
    };
    if (query.rootIds) add('t.root_id = ANY($1::uuid[])', query.rootIds);
    if (query.rootId) add('t.root_id = $1', query.rootId);
    if (query.projectKey !== undefined) add('t.project_key = $1', query.projectKey);
    if (query.statuses?.length) add('t.status = ANY($1::text[])', query.statuses);
    if (query.assignee === 'none') add('t.assignee IS NULL');
    else if (query.assignee) add('t.assignee = $1', query.assignee);
    if (query.startedBy) add('t.started_by = $1', query.startedBy);
    if (query.withId) add('t.task_id IS NOT NULL');
    if (query.idle) add('ar.id IS NULL');
    if (query.q?.trim()) {
      add(
        `(t.task_id ILIKE $1 OR t.title ILIKE $1 OR t.description ILIKE $1)`,
        `%${query.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`,
      );
    }
    const order =
      query.order === 'next'
        ? `(t.status = 'in_progress') DESC, ${PRIORITY_ORDER} NULLS LAST, t.rank COLLATE "C" NULLS LAST, t.task_number NULLS LAST`
        : `${STATUS_ORDER} NULLS LAST, t.rank COLLATE "C" NULLS LAST, t.task_number NULLS LAST, t.path`;
    params.push(Math.min(query.limit ?? MAX_TASKS, MAX_TASKS));
    return this.dataSource.query(
      `SELECT ${TASK_COLUMNS} FROM task_index t ${TASK_JOINS}
       WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT $${params.length}`,
      params,
    );
  }

  /** The task with a readable ID. When several files claim it, the oldest wins. */
  async findTask(workspaceId: string, taskId: string, rootIds: string[] | null): Promise<TaskRow | null> {
    const rows: TaskRow[] = await this.dataSource.query(
      `SELECT ${TASK_COLUMNS} FROM task_index t ${TASK_JOINS}
       WHERE t.workspace_id = $1 AND t.task_id = $2 AND ($3::uuid[] IS NULL OR t.root_id = ANY($3::uuid[]))
       ORDER BY COALESCE(t.created_at, 'infinity'), t.node_id LIMIT 1`,
      [workspaceId, taskId, rootIds],
    );
    return rows[0] ?? null;
  }

  /** The agent runs on a task, oldest first, with the name of the person each acts for. */
  async taskRuns(workspaceId: string, taskId: string): Promise<TaskRunRow[]> {
    const rows: TaskRunRow[] = await this.dataSource.query(
      `SELECT r.*, u.name AS person_name, u.email AS person_email FROM runs r JOIN users u ON u.id = r.started_by
       WHERE r.workspace_id = $1 AND r.task_id = $2 ORDER BY r.created_at DESC, r.id LIMIT $3`,
      [workspaceId, taskId, ACTIVITY_RUNS],
    );
    return rows.reverse();
  }

  /** The team and project of a task file at `path`. */
  async placeOf(workspaceId: string, rootId: string, path: string): Promise<{ teamId: string | null; projectId: string | null }> {
    const rows: Array<{ team_id: string | null; project_id: string | null }> = await this.dataSource.query(
      `SELECT (SELECT id FROM teams WHERE workspace_id = $1 AND root_id = $2) AS team_id,
              (SELECT id FROM project_index WHERE workspace_id = $1 AND folder_key = $3 LIMIT 1) AS project_id`,
      [workspaceId, rootId, projectKeyOfTask(path)],
    );
    return { teamId: rows[0]?.team_id ?? null, projectId: rows[0]?.project_id ?? null };
  }

  /** Whether any file in the workspace uses this ID. */
  async idTaken(workspaceId: string, taskId: string): Promise<boolean> {
    const rows = await this.dataSource.query(`SELECT 1 FROM task_index WHERE workspace_id = $1 AND task_id = $2 LIMIT 1`, [
      workspaceId,
      taskId,
    ]);
    return rows.length > 0;
  }

  /** A rank after every task in the column. */
  async rankAtEnd(workspaceId: string, rootId: string, status: string): Promise<string> {
    const rows: Array<{ rank: string | null }> = await this.dataSource.query(
      `SELECT max(rank COLLATE "C") AS rank FROM task_index WHERE workspace_id = $1 AND root_id = $2 AND status = $3`,
      [workspaceId, rootId, status],
    );
    const last = rows[0]?.rank ?? null;
    return rankBetween(last && isRank(last) ? last : null, null);
  }

  async listProjects(workspaceId: string, rootIds: string[] | null, rootId?: string): Promise<ProjectRow[]> {
    return this.dataSource.query(
      `${PROJECT_SELECT}
       WHERE p.workspace_id = $1 AND ($2::uuid[] IS NULL OR p.root_id = ANY($2::uuid[])) AND ($3::uuid IS NULL OR p.root_id = $3::uuid)
       ORDER BY lower(p.name), p.path`,
      [workspaceId, rootIds, rootId ?? null],
    );
  }

  async findProject(projectId: string): Promise<ProjectRow | null> {
    if (!isUuid(projectId)) return null;
    const rows: ProjectRow[] = await this.dataSource.query(`${PROJECT_SELECT} WHERE p.id = $1`, [projectId]);
    return rows[0] ?? null;
  }

  async projectByFolder(workspaceId: string, folderPath: string): Promise<ProjectRow | null> {
    const rows: ProjectRow[] = await this.dataSource.query(`${PROJECT_SELECT} WHERE p.workspace_id = $1 AND p.folder_key = $2`, [
      workspaceId,
      folderKey(folderPath),
    ]);
    return rows[0] ?? null;
  }

  /**
   * Moves the task rows under a folder the API just renamed, so the board and the project's
   * tasks are right at once. The folder's change event does the same moments later.
   */
  async renameFolder(workspaceId: string, from: string, to: string): Promise<void> {
    const rows: Array<{ node_id: string; path: string }> = await this.dataSource.query(
      `SELECT node_id, path FROM task_index WHERE workspace_id = $1 AND starts_with(lower(path), $2)`,
      [workspaceId, `${from.toLowerCase()}/`],
    );
    for (const row of rows) {
      const path = to + row.path.slice(from.length);
      await this.dataSource.query(`UPDATE task_index SET path = $2, project_key = $3 WHERE node_id = $1`, [
        row.node_id,
        path,
        projectKeyOfTask(path),
      ]);
    }
  }
}

const PROJECT_SELECT = `SELECT p.id, p.workspace_id, p.root_id, p.file_node_id, p.folder_node_id, p.path, p.folder_key, p.version,
    p.name, p.status, p.lead, p.target_date, p.error, p.updated_at, tm.id AS team_id,
    COALESCE(pr.done, 0)::int AS done, COALESCE(pr.total, 0)::int AS total
  FROM project_index p
  LEFT JOIN teams tm ON tm.root_id = p.root_id AND tm.workspace_id = p.workspace_id
  LEFT JOIN LATERAL (
    SELECT count(*) FILTER (WHERE t.status = 'done') AS done,
           count(*) FILTER (WHERE t.status IS DISTINCT FROM 'canceled') AS total
    FROM task_index t WHERE t.workspace_id = p.workspace_id AND t.project_key = p.folder_key
  ) pr ON true`;

function binaryTask(name: string): ParsedTaskFile {
  return { ...parseTaskFile('', name), error: 'Not a text file. Task files are Markdown.' };
}

function binaryProject(): ParsedProjectFile {
  return { name: null, status: null, lead: null, targetDate: null, error: 'project.md is not a text file.' };
}
