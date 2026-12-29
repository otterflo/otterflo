import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { type DataSource, QueryFailedError } from 'typeorm';
import { isPrivateRootId } from '../../chats/lib/chat-files.js';
import { isUuid } from '../../common/lib/ids.js';
import { safeJson, safeText } from '../../common/lib/safe-text.js';
import { decodeText } from '../../mcp/lib/paths.js';
import { type ParsedProjectFile, parseProjectFile } from '../lib/project-file.js';
import { GOING_RUN_STATUSES } from '../../runs/lib/run-types.js';
import { FileTooLargeError, StorageError } from '../../storage/lib/storage-http.js';
import type { Author, StorageNode } from '../../storage/lib/storage.types.js';
import { TeamsService } from '../../teams/services/teams.service.js';
import type { IndexedAuthor } from '../entities/task-index-row.entity.js';
import { isRank, rankBetween } from '../lib/rank.js';
import { lastGoodFrom, showTask, type TaskView } from '../lib/last-good.js';
import { NOT_TEXT, type ParsedTaskFile, parseTaskFile, parseTaskId, TASK_PRIORITIES, TASK_STATUSES, unreadableTask } from '../lib/task-file.js';
import {
  basename,
  dirname,
  folderKey,
  isIndexedPath,
  isProjectFilePath,
  isTaskPath,
  MAX_TASK_FILE_BYTES,
  projectKeyOfTask,
  tooLargeMessage,
} from '../lib/task-paths.js';
import { TaskChangeHooks } from './task-change-hooks.js';
import { TaskRemovals } from './task-removals.js';
import { TaskStorageService, type TaskStorage } from './task-storage.js';

/** A storage change event (contracts/change-events.md), as the index reads it. */
export interface StorageChangeEvent {
  seq: number;
  workspaceId: string;
  nodeId: string;
  rootId: string;
  /** On a move into another share root, the root the node left; null on every other event. */
  fromRootId?: string | null;
  parentId: string | null;
  kind: 'create' | 'update' | 'rename' | 'move' | 'delete' | 'restore';
  nodeKind: 'folder' | 'file';
  path: string;
  version: number | null;
  size?: number | null;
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
  /** The file's size in bytes, when known: a file over MAX_TASK_FILE_BYTES is never read. */
  size?: number | null;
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
  reviewer: string | null;
  started_by: string | null;
  labels: string[];
  due: string | null;
  design: string | null;
  /** The front matter's `parent`: the task whose run started this one's agent. */
  parent: string | null;
  rank: string | null;
  /** The front matter's `icon` (contracts/icons-and-design-links.md), or null. */
  icon: string | null;
  error: string | null;
  /** The file read only by recovering a slip. */
  recovered: boolean;
  /** The version the last good read comes from, or null. */
  last_good_version: number | null;
  /** The fields shown from the last good read. */
  unread_fields: string[];
  /** The last good read's fields: with `findTask` and `taskByNode` only. */
  last_good?: unknown;
  created_at: Date | null;
  created_by: IndexedAuthor | null;
  updated_at: Date;
  updated_by: IndexedAuthor | null;
  team_id: string | null;
  project_id: string | null;
  /**
   * The file owns its ID: it is in the team folder the ID is bound to (`task_ids`), and it is the
   * ID's file there. Comments, runs and the activity's runs belong to it alone.
   */
  owns_id: boolean;
  /** The file in the same team folder that owns this file's ID instead, if any. */
  duplicate_of: string | null;
  /** The task's active agent run (queued, running or waiting for approval), if any. */
  running_run_id: string | null;
  running_agent_name: string | null;
  running_person_name: string | null;
  running_person_email: string | null;
  running_created_at: Date | null;
  /** The task's newest agent run, of any status, its agent and how many files it changed. */
  last_run_status: string | null;
  last_run_changed_files: number | string | null;
  last_run_agent_id: string | null;
  last_run_agent_name: string | null;
  /** The parent task's title and team folder, from the file that owns its ID (the caller checks it may see it). */
  parent_title: string | null;
  parent_root_id: string | null;
  /** The task's newest run that a lead started (contracts/agent-swarms.md, "Task"), if any. */
  helper_run_id: string | null;
  helper_swarm_id: string | null;
  helper_lead_agent: { id?: string; name?: string } | null;
  helper_lead_task_id: string | null;
  helper_person_name: string | null;
  helper_person_email: string | null;
  /** With `withTotal`: how many rows match, before the limit. */
  total_count?: number | string;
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
  icon: string | null;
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
  /** "user:<id>". */
  reviewer?: string;
  /** YYYY-MM-DD: only tasks due on that day or before it, so none without a date. */
  dueBy?: string;
  startedBy?: string;
  q?: string;
  /** A task ID: only the tasks whose front matter names it as `parent` (a task lead's helper tasks). */
  parent?: string;
  /** Only files that own their ID (not files without one, nor copies of another file's). */
  ownsId?: boolean;
  /** Only tasks without an agent run going on them (queued, running or waiting for approval). */
  idle?: boolean;
  /** "board" (default): by column, then rank. "next": what an agent should pick up first. */
  order?: 'board' | 'next';
  limit?: number;
  /** Adds `total_count`: how many rows match before the limit. */
  withTotal?: boolean;
}

/** What a task row shows, as writeTask stored it. */
export type StoredTask = TaskView & { recovered: boolean };

/** Rows a list returns at most. */
export const MAX_TASKS = 5000;
/** Tries at storing a row with the last good read it was merged with (see writeTask). */
const WRITE_ATTEMPTS = 3;
const READ_CONCURRENCY = 8;

const STATUS_ORDER = `array_position(ARRAY[${TASK_STATUSES.map((s) => `'${s}'`).join(',')}]::text[], t.status)`;
const PRIORITY_ORDER = `array_position(ARRAY[${TASK_PRIORITIES.map((p) => `'${p}'`).join(',')}]::text[], t.priority)`;

// Lists leave the description out: it can be long, and no list shows it (`q` still searches it).
const TASK_COLUMNS = `t.node_id, t.workspace_id, t.root_id, t.parent_id, t.path, t.version, t.task_id, t.task_number,
  t.title, t.status, t.priority, t.assignee, t.reviewer, t.started_by, t.labels, t.due, t.design, t.parent, t.rank, t.error, t.icon,
  t.recovered, t.last_good_version, t.unread_fields, t.created_at, t.created_by, t.updated_at, t.updated_by, tm.id AS team_id, p.id AS project_id,
  COALESCE(own.node_id = t.node_id, false) AS owns_id,
  CASE WHEN own.node_id IS DISTINCT FROM t.node_id AND ti.root_id = t.root_id THEN own.path END AS duplicate_of,
  ar.id AS running_run_id, ar.agent_name AS running_agent_name, ar.person_name AS running_person_name,
  ar.person_email AS running_person_email, ar.created_at AS running_created_at,
  lr.status AS last_run_status, lr.changed_files AS last_run_changed_files, lr.agent_id AS last_run_agent_id, lr.agent_name AS last_run_agent_name,
  pt.title AS parent_title, pt.root_id AS parent_root_id,
  hr.id AS helper_run_id, hr.swarm_id AS helper_swarm_id, hr.lead_agent AS helper_lead_agent, hr.lead_task_id AS helper_lead_task_id,
  hr.person_name AS helper_person_name, hr.person_email AS helper_person_email`;

// A lead waiting for the agents it started is still on its task (contracts/agent-swarms.md, "Run").
const ACTIVE_STATUSES = `ARRAY[${GOING_RUN_STATUSES.map((s) => `'${s}'`).join(',')}]::text[]`;

// An ID is bound to one team folder (`task_ids`): the one whose key issued it. The file that owns
// it there is its registered file, or, when that one is gone, the file there that claimed the ID
// first. Copies elsewhere own nothing, and moving an older file in claims the ID late.
// Runs live in the runs module's table. Tasks read them for `running`, `lastRun` and the
// activity; a run names its task by readable ID, so only the file that owns the ID shows it.
const TASK_JOINS = `LEFT JOIN teams tm ON tm.root_id = t.root_id AND tm.workspace_id = t.workspace_id
  LEFT JOIN project_index p ON p.workspace_id = t.workspace_id AND p.folder_key = t.project_key
  LEFT JOIN task_ids ti ON ti.workspace_id = t.workspace_id AND ti.task_id = t.task_id
  LEFT JOIN LATERAL (
    SELECT o.node_id, o.path FROM task_index o
    WHERE o.workspace_id = ti.workspace_id AND o.task_id = ti.task_id AND o.root_id = ti.root_id
    ORDER BY (o.node_id = ti.node_id) DESC NULLS LAST, o.id_claimed_at NULLS LAST, o.node_id
    LIMIT 1
  ) own ON true
  LEFT JOIN LATERAL (
    SELECT r.id, r.agent->>'name' AS agent_name, r.created_at, u.name AS person_name, u.email AS person_email
    FROM runs r JOIN users u ON u.id = r.started_by
    WHERE own.node_id = t.node_id AND r.workspace_id = t.workspace_id AND r.task_id = t.task_id
      AND r.status = ANY(${ACTIVE_STATUSES})
    ORDER BY r.created_at DESC LIMIT 1
  ) ar ON true
  LEFT JOIN LATERAL (
    SELECT r.status, r.agent->>'id' AS agent_id, r.agent->>'name' AS agent_name,
      CASE WHEN jsonb_typeof(r.changed_files) = 'array' THEN jsonb_array_length(r.changed_files) ELSE 0 END AS changed_files
    FROM runs r
    WHERE own.node_id = t.node_id AND r.workspace_id = t.workspace_id AND r.task_id = t.task_id
    ORDER BY r.created_at DESC, r.id DESC LIMIT 1
  ) lr ON true
  LEFT JOIN LATERAL (
    SELECT po.title, po.root_id FROM task_ids pi
    JOIN task_index po ON po.workspace_id = pi.workspace_id AND po.task_id = pi.task_id AND po.root_id = pi.root_id
    WHERE t.parent IS NOT NULL AND pi.workspace_id = t.workspace_id AND pi.task_id = t.parent
    ORDER BY (po.node_id = pi.node_id) DESC NULLS LAST, po.id_claimed_at NULLS LAST, po.node_id
    LIMIT 1
  ) pt ON true
  LEFT JOIN LATERAL (
    SELECT r.id, r.swarm_id, s.lead_agent, lead_run.task_id AS lead_task_id, u.name AS person_name, u.email AS person_email
    FROM runs r JOIN users u ON u.id = r.started_by
    JOIN swarms s ON s.id = r.swarm_id
    LEFT JOIN runs lead_run ON lead_run.id = s.lead_run_id
    WHERE own.node_id = t.node_id AND r.workspace_id = t.workspace_id AND r.task_id = t.task_id AND r.swarm_id IS NOT NULL
    ORDER BY r.created_at DESC, r.id DESC LIMIT 1
  ) hr ON true`;

/** Runs a task's activity shows at most: the newest ones. */
const ACTIVITY_RUNS = 200;

const toAuthor = (author: Author | null | undefined): IndexedAuthor | null =>
  author ? { userId: author.userId, name: author.name, agent: author.agent ?? null } : null;

/** An author as a jsonb parameter. */
const authorJson = (author: Author | null | undefined) => (author ? JSON.stringify(safeJson(toAuthor(author))) : null);

/** Text from a file, as Postgres stores it (no NUL, no half emoji). */
const clean = (value: string | null): string | null => (value === null ? null : safeText(value));

export const fileRefOf = (workspaceId: string, node: StorageNode): FileRef => ({
  workspaceId,
  nodeId: node.id,
  rootId: node.rootId,
  parentId: node.parentId,
  path: node.path,
  version: node.version ?? null,
  size: node.size ?? null,
  updatedAt: node.updatedAt,
  updatedBy: node.updatedBy ?? null,
  createdAt: node.createdAt ?? null,
});

/** Runs `work` over `items`, a few at a time. */
async function inBatches<T>(items: T[], size: number, work: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(work));
}

const isGone = (error: unknown) => error instanceof StorageError && (error.status === 404 || error.status === 403);

/** Whether a file was made before what it is in came back. Null when that can't be told, or nothing came back. */
const madeBefore = (createdAt: Date | string | null | undefined, backAt: string | null | undefined): boolean | null =>
  createdAt && backAt ? new Date(createdAt) < new Date(backAt) : null;

/** The workspace was deleted here while its events were still on their way. */
const isMissingWorkspace = (error: unknown) =>
  error instanceof QueryFailedError && (error.driverError as { code?: string } | undefined)?.code === '23503';

/**
 * The index of task files and project.md files, for boards and filters. The files are the
 * truth; rows follow them from storage change events (milliseconds behind), from the API's own
 * writes, and from a reindex. A row never goes back to an older file version, nor to an older
 * change event.
 */
@Injectable()
export class TaskIndexService {
  private readonly logger = new Logger(TaskIndexService.name);
  private readonly reindexing = new Set<string>();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly storage: TaskStorageService,
    private readonly teams: TeamsService,
    private readonly changeHooks: TaskChangeHooks,
    private readonly removals: TaskRemovals,
  ) {}

  // --- writes --------------------------------------------------------------------------------

  /**
   * Stores a parsed task file, and returns what the row shows. Ignored (null) when the row
   * already holds a newer version. A field the file can't read is shown from the file's last
   * version that read cleanly (lib/last-good.ts); a version that reads cleanly becomes the last
   * good read. A new ID is bound to the team folder of the team whose key it has (else the
   * file's own), and the file becomes its owner when it is there and the ID has none. Unless
   * `notify` is false (a reindex), a row that is new, or a newer version with another status
   * that the file gives (not one shown from the last good read), is reported to the task change
   * listeners (TaskChangeHooks). `backAt` is when something deleted came back: a file made
   * before that came back with it and isn't new, one made since is. Else a row that was away
   * isn't new: the ID is the file's already.
   */
  async writeTask(
    file: FileRef & { version: number },
    parsed: ParsedTaskFile,
    seq: number | null = null,
    options: { notify?: boolean; backAt?: string | null } = {},
  ): Promise<StoredTask | null> {
    const notify = options.notify !== false && this.changeHooks.listening;
    for (let attempt = 1; ; attempt++) {
      const before: Array<{ version: number; status: string | null; last_good: unknown; last_good_version: number | null }> =
        await this.dataSource.query(`SELECT version, status, last_good, last_good_version FROM task_index WHERE node_id = $1`, [file.nodeId]);
      const prev = before[0];
      const { view, lastGood } = showTask(parsed, file.version, prev ? lastGoodFrom(prev.last_good, prev.last_good_version) : null);
      const id = view.id ? parseTaskId(view.id) : null;
      const wasAway = notify && !prev && (madeBefore(file.createdAt, options.backAt) ?? (id !== null && (await this.ownsId(file, id.id))));
      // The last good read used here must still be the row's when it is stored: another write
      // may have changed it meanwhile. The last attempt stores regardless.
      const checked = attempt < WRITE_ATTEMPTS;
      const stored: unknown = await this.dataSource.query(
        `WITH bound AS (
           INSERT INTO task_ids (workspace_id, task_id, root_id, node_id)
           SELECT $2::uuid, $8::text, b.root_id, CASE WHEN b.root_id = $3::uuid THEN $1::uuid END
           FROM (SELECT COALESCE((SELECT root_id FROM teams WHERE workspace_id = $2::uuid AND key = $24::text), $3::uuid) AS root_id) b
           WHERE $8::text IS NOT NULL
           ON CONFLICT (workspace_id, task_id) DO UPDATE SET node_id = $1::uuid
             WHERE task_ids.node_id IS NULL AND task_ids.root_id = $3::uuid
         )
         INSERT INTO task_index (node_id, workspace_id, root_id, parent_id, path, project_key, version, task_id, task_number,
           title, status, priority, assignee, started_by, labels, due, rank, description, error,
           created_at, created_by, updated_at, updated_by, indexed_at, id_claimed_at, event_seq,
           recovered, last_good, last_good_version, unread_fields, reviewer, design, parent, icon)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, now(),
           CASE WHEN $8::text IS NULL THEN NULL ELSE now() END, $25::bigint, $26, $27::jsonb, $28::int, $29::text[], $32::text, $33::text, $34::text, $35::text)
         ON CONFLICT (node_id) DO UPDATE SET
           root_id = EXCLUDED.root_id, parent_id = EXCLUDED.parent_id, path = EXCLUDED.path,
           project_key = EXCLUDED.project_key, version = EXCLUDED.version, task_id = EXCLUDED.task_id,
           task_number = EXCLUDED.task_number, title = EXCLUDED.title, status = EXCLUDED.status,
           priority = EXCLUDED.priority, assignee = EXCLUDED.assignee, started_by = EXCLUDED.started_by,
           labels = EXCLUDED.labels, due = EXCLUDED.due, rank = EXCLUDED.rank, description = EXCLUDED.description,
           error = EXCLUDED.error, created_at = COALESCE(task_index.created_at, EXCLUDED.created_at),
           created_by = COALESCE(task_index.created_by, EXCLUDED.created_by),
           updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by, indexed_at = now(),
           id_claimed_at = CASE WHEN task_index.task_id IS NOT DISTINCT FROM EXCLUDED.task_id
             THEN COALESCE(task_index.id_claimed_at, EXCLUDED.id_claimed_at) ELSE EXCLUDED.id_claimed_at END,
           event_seq = GREATEST(task_index.event_seq, EXCLUDED.event_seq),
           recovered = EXCLUDED.recovered, last_good = EXCLUDED.last_good, last_good_version = EXCLUDED.last_good_version,
           unread_fields = EXCLUDED.unread_fields, reviewer = EXCLUDED.reviewer, design = EXCLUDED.design, parent = EXCLUDED.parent, icon = EXCLUDED.icon
         WHERE task_index.version <= EXCLUDED.version
           AND (NOT $31::boolean OR task_index.last_good_version IS NOT DISTINCT FROM $30::int)
         RETURNING version`,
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
          safeText(view.title),
          clean(view.status),
          clean(view.priority),
          clean(view.assignee),
          clean(view.startedBy),
          view.labels.map((label) => safeText(label)),
          clean(view.due),
          clean(view.rank),
          safeText(parsed.description),
          clean(parsed.error),
          file.createdAt ?? null,
          authorJson(file.createdBy),
          file.updatedAt,
          authorJson(file.updatedBy),
          id?.key ?? null,
          seq,
          parsed.recovered,
          lastGood ? JSON.stringify(safeJson(lastGood.fields)) : null,
          lastGood?.version ?? null,
          view.unreadFields,
          prev?.last_good_version ?? null,
          checked,
          clean(view.reviewer),
          clean(view.design),
          clean(view.parent),
          parsed.icon,
        ],
      );
      if (!(Array.isArray(stored) && stored.length)) {
        // An older version than the row's: ignored. Else the last good read moved: read it again.
        const now: Array<{ version: number }> = await this.dataSource.query(`SELECT version FROM task_index WHERE node_id = $1`, [file.nodeId]);
        if (checked && !(now[0] && now[0].version > file.version)) continue;
        return null;
      }
      // A file numbered past the counter (written without the API) moves the counter on.
      if (id) await this.teams.noteTaskNumber(file.rootId, id.key, id.number);
      if (notify && !wasAway) this.reportChange(file, view, prev);
      return { ...view, recovered: parsed.recovered };
    }
  }

  /**
   * Whether the ID was bound to this very file before: the index had the task once, and forgot it
   * while its folder was in someone's Private, or as another folder left (`forgetLeft`).
   */
  private async ownsId(file: FileRef, taskId: string): Promise<boolean> {
    const rows: unknown[] = await this.dataSource.query(`SELECT 1 FROM task_ids WHERE workspace_id = $1 AND task_id = $2 AND node_id = $3`, [
      file.workspaceId,
      taskId,
      file.nodeId,
    ]);
    return rows.length > 0;
  }

  /**
   * Tells the task change listeners about a stored row: new to the index, or a newer version
   * whose status changed. A status shown from the last good read, or one that can't be read,
   * is no change: a file that breaks, or that reads only with recovery, never moves a task.
   */
  private reportChange(file: FileRef & { version: number }, view: TaskView, prev: { version: number; status: string | null } | undefined): void {
    const status = clean(view.status);
    const created = !prev;
    const fromFile = status !== null && !view.unreadFields.includes('status');
    if (!created && !(prev.version < file.version && fromFile && prev.status !== status)) return;
    this.changeHooks.changed({
      workspaceId: file.workspaceId,
      nodeId: file.nodeId,
      rootId: file.rootId,
      path: file.path,
      taskId: view.id ? (parseTaskId(view.id)?.id ?? null) : null,
      title: safeText(view.title),
      from: prev?.status ?? null,
      to: status,
      created,
      version: file.version,
      by: (created ? file.createdBy : null) ?? file.updatedBy ?? null,
      at: new Date(file.updatedAt).toISOString(),
    });
  }

  /**
   * Stores a parsed project.md and returns the project's id: the one it had, for a file whose row
   * went and that is back.
   */
  async writeProject(file: FileRef & { version: number }, parsed: ParsedProjectFile, seq: number | null = null): Promise<string | null> {
    const folder = dirname(file.path);
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `INSERT INTO project_index (id, workspace_id, root_id, file_node_id, folder_node_id, path, folder_key, version, name,
         status, lead, target_date, error, updated_at, updated_by, indexed_at, event_seq, icon)
       VALUES (COALESCE((SELECT project_id FROM project_ids WHERE file_node_id = $3 AND workspace_id = $1), gen_random_uuid()),
         $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, now(), $15::bigint, $16::text)
       ON CONFLICT (file_node_id) DO UPDATE SET
         root_id = EXCLUDED.root_id, folder_node_id = EXCLUDED.folder_node_id, path = EXCLUDED.path,
         folder_key = EXCLUDED.folder_key, version = EXCLUDED.version, name = EXCLUDED.name, status = EXCLUDED.status,
         lead = EXCLUDED.lead, target_date = EXCLUDED.target_date, error = EXCLUDED.error, icon = EXCLUDED.icon,
         updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by, indexed_at = now(),
         event_seq = GREATEST(project_index.event_seq, EXCLUDED.event_seq)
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
        clean(parsed.status),
        clean(parsed.lead),
        clean(parsed.targetDate),
        clean(parsed.error),
        file.updatedAt,
        authorJson(file.updatedBy),
        seq,
        parsed.icon,
      ],
    );
    if (rows[0]) return rows[0].id;
    const existing: Array<{ id: string }> = await this.dataSource.query(`SELECT id FROM project_index WHERE file_node_id = $1`, [file.nodeId]);
    return existing[0]?.id ?? null;
  }

  /**
   * Reserves a new task ID for a team folder, as the API creates a task. False when the ID is
   * taken: bound already (IDs are never given out twice), or claimed by a file.
   */
  async claimTaskId(workspaceId: string, taskId: string, rootId: string): Promise<boolean> {
    const rows: unknown[] = await this.dataSource.query(
      `INSERT INTO task_ids (workspace_id, task_id, root_id)
       SELECT $1, $2, $3 WHERE NOT EXISTS (SELECT 1 FROM task_index WHERE workspace_id = $1 AND task_id = $2)
       ON CONFLICT (workspace_id, task_id) DO NOTHING RETURNING task_id`,
      [workspaceId, taskId, rootId],
    );
    return rows.length > 0;
  }

  /** Forgets a file (a task file or a project.md). */
  async removeFile(nodeId: string): Promise<void> {
    await this.removeFiles([nodeId]);
  }

  private async removeFiles(nodeIds: string[]): Promise<void> {
    if (!nodeIds.length) return;
    await this.dataSource.query(`DELETE FROM task_index WHERE node_id = ANY($1::uuid[])`, [nodeIds]);
    await this.dropProjects('file_node_id = ANY($1::uuid[])', [nodeIds]);
  }

  /**
   * Forgets projects, by a condition on their rows, and keeps the id each had: a project.md that is
   * brought back is the project it was, so its routines, links and favorites find it. How many went.
   */
  private async dropProjects(where: string, params: unknown[]): Promise<number> {
    const rows: Array<{ count: number }> = await this.dataSource.query(
      `WITH gone AS (DELETE FROM project_index WHERE ${where} RETURNING id, file_node_id, workspace_id),
         kept AS (
           INSERT INTO project_ids (file_node_id, workspace_id, project_id) SELECT file_node_id, workspace_id, id FROM gone
           ON CONFLICT (file_node_id) DO UPDATE SET project_id = EXCLUDED.project_id)
       SELECT count(*)::int AS count FROM gone`,
      params,
    );
    return rows[0]?.count ?? 0;
  }

  /**
   * A file someone deleted: the task whose ID no other file holds is gone, and the runs going on
   * it stop first (TaskRemovals; contracts/agent-swarms.md, "Stopping"), then the file's row goes.
   * Stopping before forgetting the row means a stop that fails fails the event, which is applied again.
   * The row can be gone before: `forgetLeft` takes what a team folder no longer holds. Then the ID
   * bound to the file says which task it was.
   */
  private async fileDeleted(workspaceId: string, nodeId: string, path: string, by: Author | null): Promise<void> {
    const taskIds = await this.goneWith(workspaceId, [nodeId]);
    if (!taskIds.length && isTaskPath(path)) {
      const bound: Array<{ task_id: string }> = await this.dataSource.query(
        `SELECT i.task_id FROM task_ids i WHERE i.workspace_id = $1 AND i.node_id = $2
           AND NOT EXISTS (SELECT 1 FROM task_index o WHERE o.workspace_id = i.workspace_id AND o.task_id = i.task_id)`,
        [workspaceId, nodeId],
      );
      taskIds.push(...bound.map((row) => row.task_id));
    }
    await this.removals.removed({ workspaceId, taskIds, by });
    await this.removeFile(nodeId);
  }

  /** The task IDs these files' rows hold that no other file's row does: their tasks go with the files. */
  private async goneWith(workspaceId: string, nodeIds: string[]): Promise<string[]> {
    if (!nodeIds.length) return [];
    const rows: Array<{ task_id: string }> = await this.dataSource.query(
      `SELECT DISTINCT t.task_id FROM task_index t
       WHERE t.workspace_id = $1 AND t.node_id = ANY($2::uuid[]) AND t.task_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM task_index o WHERE o.workspace_id = t.workspace_id AND o.task_id = t.task_id AND NOT (o.node_id = ANY($2::uuid[])))
       ORDER BY t.task_id`,
      [workspaceId, nodeIds],
    );
    return rows.map((row) => row.task_id);
  }

  /** Records a new path for a file whose content didn't change (a rename or a move). False when it has no row any more. */
  private async movePath(node: Pick<FileRef, 'nodeId' | 'path' | 'parentId' | 'rootId'>, seq: number | null): Promise<boolean> {
    const moved = isTaskPath(node.path) ? await this.moveTaskRows([node], seq) : await this.moveProjectRows([node], seq);
    return moved.length > 0;
  }

  /** New paths for task rows, in one statement. Returns the files that have a row. */
  private async moveTaskRows(nodes: Array<Pick<FileRef, 'nodeId' | 'path' | 'parentId' | 'rootId'>>, seq: number | null): Promise<string[]> {
    if (!nodes.length) return [];
    const [rows]: [Array<{ node_id: string }>, number] = await this.dataSource.query(
      `UPDATE task_index t SET path = v.path, parent_id = v.parent_id, root_id = v.root_id, project_key = v.project_key,
         indexed_at = now(), event_seq = GREATEST(t.event_seq, $6::bigint)
       FROM unnest($1::uuid[], $2::text[], $3::uuid[], $4::uuid[], $5::text[]) AS v(node_id, path, parent_id, root_id, project_key)
       WHERE t.node_id = v.node_id RETURNING t.node_id`,
      [
        nodes.map((node) => node.nodeId),
        nodes.map((node) => node.path),
        nodes.map((node) => node.parentId),
        nodes.map((node) => node.rootId),
        nodes.map((node) => projectKeyOfTask(node.path)),
        seq,
      ],
    );
    return rows.map((row) => row.node_id);
  }

  /** New folders for project rows (a project.md that moved), in one statement. Returns the files that have a row. */
  private async moveProjectRows(nodes: Array<Pick<FileRef, 'nodeId' | 'path' | 'parentId' | 'rootId'>>, seq: number | null): Promise<string[]> {
    if (!nodes.length) return [];
    const folders = nodes.map((node) => dirname(node.path));
    const [rows]: [Array<{ file_node_id: string }>, number] = await this.dataSource.query(
      `UPDATE project_index p SET path = v.path, folder_key = v.folder_key, name = v.name, folder_node_id = v.folder_node_id,
         root_id = v.root_id, indexed_at = now(), event_seq = GREATEST(p.event_seq, $7::bigint)
       FROM unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::uuid[], $6::uuid[]) AS v(file_node_id, path, folder_key, name, folder_node_id, root_id)
       WHERE p.file_node_id = v.file_node_id RETURNING p.file_node_id`,
      [
        nodes.map((node) => node.nodeId),
        folders,
        folders.map((folder) => folderKey(folder)),
        folders.map((folder) => basename(folder)),
        nodes.map((node) => node.parentId),
        nodes.map((node) => node.rootId),
        seq,
      ],
    );
    return rows.map((row) => row.file_node_id);
  }

  /** Rows that are right as they are count as written now, so `forgetLeft` leaves them. Returns the files that have one. */
  private async seen(nodeIds: string[]): Promise<string[]> {
    if (!nodeIds.length) return [];
    const [tasks]: [Array<{ node_id: string }>, number] = await this.dataSource.query(
      `UPDATE task_index SET indexed_at = now() WHERE node_id = ANY($1::uuid[]) RETURNING node_id`,
      [nodeIds],
    );
    const [projects]: [Array<{ node_id: string }>, number] = await this.dataSource.query(
      `UPDATE project_index SET indexed_at = now() WHERE file_node_id = ANY($1::uuid[]) RETURNING file_node_id AS node_id`,
      [nodeIds],
    );
    return [...tasks, ...projects].map((row) => row.node_id);
  }

  /**
   * Reads a file and stores what it says. Skips the read when the row already has this version
   * (the file was only renamed or moved). A file that is gone is forgotten; one over
   * MAX_TASK_FILE_BYTES is listed with an error, unread.
   */
  async indexFile(storage: TaskStorage, file: FileRef, options: { force?: boolean; seq?: number | null; backAt?: string | null } = {}): Promise<void> {
    const seq = options.seq ?? null;
    // A reindex rebuilds rows: it reports no changes.
    const report = { notify: !options.force, backAt: options.backAt };
    const task = isTaskPath(file.path);
    const project = !task && isProjectFilePath(file.path);
    if (!task && !project) {
      await this.removeFile(file.nodeId);
      return;
    }
    let known = await this.knownVersion(file.nodeId, task);
    if (!options.force && known !== null && file.version !== null && known >= file.version) {
      if (await this.movePath(file, seq)) return;
      known = null;
    }
    // A file that changed from a task to a project.md (or back) loses its row of the other kind.
    // Never its own kind's: the API may have written that row since `known` was read (a task it
    // just created), and taking it away, even until the read below, makes the task vanish.
    if (known === null) await this.removeOtherKind(file.nodeId, task);

    let text: string | null;
    let version: number;
    try {
      if ((file.size ?? 0) > MAX_TASK_FILE_BYTES) throw new FileTooLargeError(file.size ?? null, MAX_TASK_FILE_BYTES);
      const content = await storage.files.readContent(file.nodeId, undefined, { maxBytes: MAX_TASK_FILE_BYTES });
      version = content.version ?? file.version ?? 1;
      text = decodeText(content.bytes);
    } catch (error) {
      if (isGone(error)) {
        await this.removeFile(file.nodeId);
        return;
      }
      if (!(error instanceof FileTooLargeError)) throw error;
      const unread = { ...file, version: file.version ?? 1 };
      if (task) {
        await this.writeTask(unread, unreadableTask(basename(file.path), tooLargeMessage('This task file')), seq, report);
      }
      else await this.writeProject(unread, { ...binaryProject(), error: tooLargeMessage('project.md') }, seq);
      return;
    }
    if (task) {
      const parsed = text === null ? unreadableTask(basename(file.path), NOT_TEXT) : parseTaskFile(text, basename(file.path));
      const created = known === null && !file.createdBy ? await this.firstVersion(storage, file.nodeId) : null;
      await this.writeTask(
        { ...file, version, createdAt: created?.at ?? file.createdAt, createdBy: created?.by ?? file.createdBy },
        parsed,
        seq,
        report,
      );
    } else {
      const parsed = text === null ? binaryProject() : parseProjectFile(text);
      await this.writeProject({ ...file, version }, parsed, seq);
    }
  }

  /** Forgets a file's row of the kind it no longer is: its project row when it is a task file, and back. */
  private async removeOtherKind(nodeId: string, task: boolean): Promise<void> {
    if (task) await this.dropProjects('file_node_id = $1', [nodeId]);
    else await this.dataSource.query(`DELETE FROM task_index WHERE node_id = $1`, [nodeId]);
  }

  private async knownVersion(nodeId: string, task: boolean): Promise<number | null> {
    const rows: Array<{ version: number }> = await this.dataSource.query(
      task ? `SELECT version FROM task_index WHERE node_id = $1` : `SELECT version FROM project_index WHERE file_node_id = $1`,
      [nodeId],
    );
    return rows[0]?.version ?? null;
  }

  /** Whether a row for this file already took this change event or a later one. */
  private async appliedSince(nodeId: string, seq: number): Promise<boolean> {
    const rows: unknown[] = await this.dataSource.query(
      `SELECT 1 FROM task_index WHERE node_id = $1 AND event_seq >= $2
       UNION ALL SELECT 1 FROM project_index WHERE file_node_id = $1 AND event_seq >= $2 LIMIT 1`,
      [nodeId, seq],
    );
    return rows.length > 0;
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

  /**
   * Applies one storage change event. Events for other files are ignored cheaply, and so are
   * events older than the last one a file's row took (they can come late, when one is retried).
   * A file is indexed as it is now in storage, not as the event says, so order can't matter.
   */
  async applyEvent(event: StorageChangeEvent): Promise<void> {
    if (!isUuid(event.nodeId) || typeof event.path !== 'string') return;
    const seq = Number.isSafeInteger(event.seq) ? event.seq : null;
    // Something deleted that came back isn't new (contracts/change-events.md, "Restores").
    const backAt = event.kind === 'restore' ? (event.at ?? null) : null;
    try {
      if (event.nodeKind === 'folder') {
        // A folder's files move, go or come back with it, without events of their own.
        if (event.kind === 'rename' || event.kind === 'move' || event.kind === 'restore') {
          try {
            await this.reconcile(event.workspaceId, event.rootId, event.nodeId, seq, backAt);
          } finally {
            // Also when it had gone on from there: the change that took it on is read next.
            await this.forgetLeft(event.workspaceId, event.fromRootId, seq);
          }
        }
        if (event.kind === 'delete') await this.folderDeleted(event.workspaceId, event.rootId, event.path, seq, event.by ?? null);
        return;
      }
      if (seq !== null && (await this.appliedSince(event.nodeId, seq))) return;
      if (event.kind === 'delete') {
        await this.fileDeleted(event.workspaceId, event.nodeId, event.path, event.by ?? null);
        return;
      }
      if (!isIndexedPath(event.path)) {
        if (event.kind === 'rename' || event.kind === 'move') await this.removeFile(event.nodeId);
        return;
      }
      const storage = await this.storage.forIndex(event.workspaceId);
      const node = await storage.node(event.nodeId);
      if (!node || node.kind !== 'file') {
        await this.removeFile(event.nodeId);
        return;
      }
      await this.indexFile(
        storage,
        {
          ...fileRefOf(event.workspaceId, node),
          ...(event.kind === 'create' ? { createdAt: event.at ?? node.createdAt ?? null, createdBy: event.by ?? null } : {}),
        },
        { seq, backAt },
      );
    } catch (error) {
      // The workspace or file is gone: nothing to index.
      if (isGone(error) || isMissingWorkspace(error)) return;
      throw error;
    }
  }

  /**
   * Brings the rows of a folder's files in line after the folder was renamed, moved or restored:
   * new paths, rows for files that are no longer tasks or projects, and files that now are. Only
   * that folder's subtree is read, with a token for its team folder alone; paths change in one
   * statement. `backAt` is when a deleted folder came back (see writeTask).
   */
  async reconcile(workspaceId: string, rootId: string, folderId: string, seq: number | null = null, backAt: string | null = null): Promise<string[]> {
    // The index can't list a private root, and its tasks aren't the workspace's (contracts/access-token.md, "Private roots").
    if (isPrivateRootId(rootId)) return [];
    const storage = await this.storage.forIndex(workspaceId, rootId);
    const { nodes } = await storage.files.list({ under: folderId });
    const files = nodes.filter((node) => node.kind === 'file');
    if (!files.length) return [];
    const rows: Array<{ node_id: string; path: string; task: boolean }> = await this.dataSource.query(
      `SELECT node_id, path, true AS task FROM task_index WHERE node_id = ANY($1::uuid[])
       UNION ALL SELECT file_node_id, path, false FROM project_index WHERE file_node_id = ANY($1::uuid[])`,
      [files.map((node) => node.id)],
    );
    const byId = new Map(files.map((node) => [node.id, node]));
    const gone: string[] = [];
    const right: string[] = [];
    const movedTasks: FileRef[] = [];
    const movedProjects: FileRef[] = [];
    for (const row of rows) {
      const node = byId.get(row.node_id)!;
      if (!isIndexedPath(node.path) || isTaskPath(node.path) !== row.task) {
        gone.push(row.node_id);
        continue;
      }
      const current = row.task ? node.path : dirname(node.path);
      // A path names its team folder, so a move to another one changes it too.
      if (current !== row.path) (row.task ? movedTasks : movedProjects).push(fileRefOf(workspaceId, node));
      else right.push(row.node_id);
    }
    await this.removeFiles(gone);
    // A moved row keeps its last event: its content wasn't read here, so an earlier change to it
    // that comes late still applies. Files read here are as new as this event.
    const kept = new Set([
      ...(await this.moveTaskRows(movedTasks, null)),
      ...(await this.moveProjectRows(movedProjects, null)),
      ...(await this.seen(right)),
    ]);
    // The others have no row: not yet, or not any more, when `forgetLeft` took it meanwhile.
    const unread = files.filter((node) => isIndexedPath(node.path) && !kept.has(node.id));
    await inBatches(unread, READ_CONCURRENCY, (node) => this.indexFile(storage, fileRefOf(workspaceId, node), { seq, backAt }));
    return files.map((node) => node.id);
  }

  /**
   * A folder's delete event, checked against storage as it is now: events can apply late (two
   * API instances, or a retry after a database blip). When a folder is at that path again (the
   * deleted one came back, or another was moved or renamed there) its files are live: it is
   * reconciled, and only the rows under the path that aren't its files go. Otherwise every row
   * under the path goes.
   */
  async folderDeleted(workspaceId: string, rootId: string, folderPath: string, seq: number | null = null, by: Author | null = null): Promise<void> {
    const storage = await this.storage.forIndex(workspaceId, rootId);
    const live = await storage.files.resolve(folderPath);
    const keep = live?.kind === 'folder' && live.rootId === rootId ? await this.reconcile(workspaceId, rootId, live.id, seq) : [];
    // The tasks whose files went with it stop their runs first, as a deleted task file's do.
    const going: Array<{ node_id: string }> = await this.dataSource.query(
      `SELECT node_id FROM task_index WHERE workspace_id = $1 AND root_id = $2 AND starts_with(lower(path), $3 || '/')
         AND ($4::bigint IS NULL OR event_seq IS NULL OR event_seq < $4::bigint) AND NOT (node_id = ANY($5::uuid[]))`,
      [workspaceId, rootId, folderPath.toLowerCase(), seq, keep],
    );
    await this.removals.removed({ workspaceId, taskIds: await this.goneWith(workspaceId, going.map((row) => row.node_id)), by });
    await this.removeUnder(workspaceId, rootId, folderPath, seq, keep);
  }

  /**
   * Forgets the rows of a deleted folder's files, by its path: they went with it. A row that a
   * later event wrote stays, and so do the rows of `keep`: files that are live there now.
   */
  async removeUnder(workspaceId: string, rootId: string, folderPath: string, seq: number | null = null, keep: string[] = []): Promise<void> {
    const params = [workspaceId, rootId, folderPath.toLowerCase(), seq, keep];
    const older = '($4::bigint IS NULL OR event_seq IS NULL OR event_seq < $4::bigint)';
    await this.dataSource.query(
      `DELETE FROM task_index WHERE workspace_id = $1 AND root_id = $2 AND starts_with(lower(path), $3 || '/') AND ${older}
         AND NOT (node_id = ANY($5::uuid[]))`,
      params,
    );
    await this.dropProjects(
      `workspace_id = $1 AND root_id = $2 AND (lower(path) = $3 OR starts_with(lower(path), $3 || '/')) AND ${older}
         AND NOT (file_node_id = ANY($5::uuid[]))`,
      params,
    );
  }

  /**
   * A folder that moved out of a team folder into another share root took its tasks and projects
   * along. They can't always be listed where they went: not in a private root, nor where the folder
   * has gone on from since. So what the team folder holds no more goes: nobody who opens the team
   * folder still finds them on its board.
   */
  private async forgetLeft(workspaceId: string, fromRootId: string | null | undefined, seq: number | null): Promise<void> {
    if (!isUuid(fromRootId) || isPrivateRootId(fromRootId)) return;
    const storage = await this.storage.forIndex(workspaceId, fromRootId);
    // The database's clock, as the rows' `indexed_at`: as text, since a Date would lose its microseconds.
    const [{ now: since }] = (await this.dataSource.query(`SELECT now()::text AS now`)) as [{ now: string }];
    const { nodes } = await storage.files.list({ under: fromRootId });
    const live = nodes.filter((node) => node.kind === 'file').map((node) => node.id);
    // Not what a later event wrote, nor anything since the list was asked for: files that came back
    // meanwhile, or a task that was just made there.
    const older = '($4::bigint IS NULL OR event_seq IS NULL OR event_seq < $4::bigint) AND indexed_at < $5';
    const params = [workspaceId, fromRootId, live, seq, since];
    await this.dataSource.query(`DELETE FROM task_index WHERE workspace_id = $1 AND root_id = $2 AND NOT (node_id = ANY($3::uuid[])) AND ${older}`, params);
    await this.dropProjects(`workspace_id = $1 AND root_id = $2 AND NOT (file_node_id = ANY($3::uuid[])) AND ${older}`, params);
  }

  /**
   * The same for every team folder of a workspace, whenever something left it. One that can't be read
   * now keeps its rows, and the others go on: false then.
   */
  async forgetAllLeft(workspaceId: string): Promise<boolean> {
    const roots: Array<{ root_id: string }> = await this.dataSource.query(
      `SELECT root_id FROM task_index WHERE workspace_id = $1 UNION SELECT root_id FROM project_index WHERE workspace_id = $1`,
      [workspaceId],
    );
    let all = true;
    for (const { root_id: rootId } of roots) {
      try {
        await this.forgetLeft(workspaceId, rootId, null);
      } catch (error) {
        if (isGone(error)) continue;
        all = false;
        this.logger.warn(`Workspace ${workspaceId}: the team folder ${rootId} was not cleaned up: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return all;
  }

  /**
   * Rebuilds a workspace's rows from the files. Runs once at a time per workspace. A file that
   * can't be indexed is logged and keeps its old row; the others go on.
   */
  async reindex(workspaceId: string): Promise<{ tasks: number; projects: number; removed: number; failed: number } | null> {
    if (this.reindexing.has(workspaceId)) return null;
    this.reindexing.add(workspaceId);
    try {
      const storage = await this.storage.forIndex(workspaceId);
      const { nodes } = await storage.files.tree();
      const files = nodes.filter((node) => node.kind === 'file' && isIndexedPath(node.path));
      let failed = 0;
      await inBatches(files, READ_CONCURRENCY, async (node) => {
        try {
          await this.indexFile(storage, fileRefOf(workspaceId, node), { force: true });
        } catch (error) {
          failed++;
          this.logger.warn(`Reindex of workspace ${workspaceId}: ${node.path} was not indexed: ${error instanceof Error ? error.message : String(error)}`);
        }
      });
      const keep = files.map((node) => node.id);
      const removedTasks = await this.dataSource.query(
        `DELETE FROM task_index WHERE workspace_id = $1 AND NOT (node_id = ANY($2::uuid[]))`,
        [workspaceId, keep],
      );
      const removedProjects = await this.dropProjects('workspace_id = $1 AND NOT (file_node_id = ANY($2::uuid[]))', [workspaceId, keep]);
      const tasks = files.filter((node) => isTaskPath(node.path)).length;
      const removed = Number(removedTasks[1] ?? 0) + removedProjects;
      this.logger.log(
        `Reindexed workspace ${workspaceId}: ${tasks} tasks, ${files.length - tasks} projects, ${removed} rows removed, ${failed} files failed`,
      );
      return { tasks, projects: files.length - tasks, removed, failed };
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
    if (query.reviewer) add('t.reviewer = $1', query.reviewer);
    // Stored as the file has it, YYYY-MM-DD: in text order the days are in order too.
    if (query.dueBy) add('t.due COLLATE "C" <= $1', query.dueBy);
    if (query.startedBy) add('t.started_by = $1', query.startedBy);
    if (query.parent) add('t.parent = $1', query.parent);
    if (query.ownsId) add('own.node_id = t.node_id');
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
      `SELECT ${TASK_COLUMNS}${query.withTotal ? ', count(*) OVER () AS total_count' : ''} FROM task_index t ${TASK_JOINS}
       WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT $${params.length}`,
      params,
    );
  }

  /**
   * The file with a readable ID, in the team folders given (null: any). The file that owns the
   * ID comes first; else the copy that claimed it first. `owner`: only the file that owns it.
   */
  async findTask(workspaceId: string, taskId: string, rootIds: string[] | null, options: { owner?: boolean } = {}): Promise<TaskRow | null> {
    const rows: TaskRow[] = await this.dataSource.query(
      `SELECT ${TASK_COLUMNS}, t.last_good FROM task_index t ${TASK_JOINS}
       WHERE t.workspace_id = $1 AND t.task_id = $2 AND ($3::uuid[] IS NULL OR t.root_id = ANY($3::uuid[]))
         ${options.owner ? 'AND own.node_id = t.node_id' : ''}
       ORDER BY (own.node_id = t.node_id) DESC NULLS LAST, t.id_claimed_at NULLS LAST, t.node_id LIMIT 1`,
      [workspaceId, taskId, rootIds],
    );
    return rows[0] ?? null;
  }

  /** The team folder of the file that owns each of these IDs (see TASK_JOINS); one whose file is gone is left out. */
  async ownerRoots(workspaceId: string, taskIds: readonly string[]): Promise<Map<string, string>> {
    const rows: Array<{ task_id: string; root_id: string }> = await this.dataSource.query(
      `SELECT ti.task_id, ti.root_id FROM task_ids ti
       WHERE ti.workspace_id = $1 AND ti.task_id = ANY($2::text[])
         AND EXISTS (SELECT 1 FROM task_index o WHERE o.workspace_id = ti.workspace_id AND o.task_id = ti.task_id AND o.root_id = ti.root_id)`,
      [workspaceId, [...new Set(taskIds)]],
    );
    return new Map(rows.map((row) => [row.task_id, row.root_id]));
  }

  /** The titles of these tasks, each by the file that owns its ID (the copy that claimed it first, when that file is gone from its folder). */
  async ownerTitles(workspaceId: string, taskIds: readonly string[]): Promise<Map<string, string>> {
    const rows: Array<{ task_id: string; title: string }> = await this.dataSource.query(
      `SELECT ti.task_id, own.title FROM task_ids ti
         JOIN LATERAL (
           SELECT o.title FROM task_index o
            WHERE o.workspace_id = ti.workspace_id AND o.task_id = ti.task_id AND o.root_id = ti.root_id
            ORDER BY (o.node_id = ti.node_id) DESC NULLS LAST, o.id_claimed_at NULLS LAST, o.node_id
            LIMIT 1
         ) own ON true
        WHERE ti.workspace_id = $1 AND ti.task_id = ANY($2::text[])`,
      [workspaceId, [...new Set(taskIds)]],
    );
    return new Map(rows.map((row) => [row.task_id, row.title]));
  }

  /** A task file's row, by its node, with its last good read. */
  async taskByNode(workspaceId: string, nodeId: string): Promise<TaskRow | null> {
    if (!isUuid(nodeId)) return null;
    const rows: TaskRow[] = await this.dataSource.query(
      `SELECT ${TASK_COLUMNS}, t.last_good FROM task_index t ${TASK_JOINS} WHERE t.workspace_id = $1 AND t.node_id = $2`,
      [workspaceId, nodeId],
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
   * Moves the task rows under a folder the API just renamed, in one statement, so the board and
   * the project's tasks are right at once. The folder's change event does the same moments later.
   */
  async renameFolder(workspaceId: string, from: string, to: string): Promise<void> {
    const rows: Array<{ node_id: string; path: string }> = await this.dataSource.query(
      `SELECT node_id, path FROM task_index WHERE workspace_id = $1 AND starts_with(lower(path), $2)`,
      [workspaceId, `${from.toLowerCase()}/`],
    );
    if (!rows.length) return;
    const paths = rows.map((row) => to + row.path.slice(from.length));
    await this.dataSource.query(
      `UPDATE task_index t SET path = v.path, project_key = v.project_key
       FROM unnest($1::uuid[], $2::text[], $3::text[]) AS v(node_id, path, project_key)
       WHERE t.node_id = v.node_id`,
      [rows.map((row) => row.node_id), paths, paths.map((path) => projectKeyOfTask(path))],
    );
  }
}

const PROJECT_SELECT = `SELECT p.id, p.workspace_id, p.root_id, p.file_node_id, p.folder_node_id, p.path, p.folder_key, p.version,
    p.name, p.status, p.lead, p.target_date, p.error, p.icon, p.updated_at, tm.id AS team_id,
    COALESCE(pr.done, 0)::int AS done, COALESCE(pr.total, 0)::int AS total
  FROM project_index p
  LEFT JOIN teams tm ON tm.root_id = p.root_id AND tm.workspace_id = p.workspace_id
  LEFT JOIN LATERAL (
    SELECT count(*) FILTER (WHERE t.status = 'done') AS done,
           count(*) FILTER (WHERE t.status IS DISTINCT FROM 'canceled') AS total
    FROM task_index t WHERE t.workspace_id = p.workspace_id AND t.project_key = p.folder_key
  ) pr ON true`;

function binaryProject(): ParsedProjectFile {
  return { name: null, icon: null, status: null, lead: null, targetDate: null, error: "project.md isn't a text file, so Otterflo can't read it. Make it Markdown text." };
}
