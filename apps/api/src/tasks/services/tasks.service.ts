import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { type Actor, actorAgent, displayName } from '../../auth/lib/actor.js';
import { User } from '../../users/entities/user.entity.js';
import { conflict, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { decodeText, mediaTypeFor } from '../../mcp/lib/paths.js';
import { rowToRun, toRunDto } from '../../runs/lib/run-mapper.js';
import { filesThatLeft, withoutLeft } from '../../sharing/lib/left-files.js';
import { taskRunsHiddenFrom } from '../../sharing/lib/plugin-uses.js';
import { FileTooLargeError, StorageError } from '../../storage/lib/storage-http.js';
import type { Author, StorageNode, StorageVersion } from '../../storage/lib/storage.types.js';
import type { ActingAgent } from '../../tokens/lib/access-token.js';
import { TeamsService } from '../../teams/services/teams.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { TaskComment } from '../entities/task-comment.entity.js';
import { readDesignPath } from '../lib/design-path.js';
import { parseRef } from '../lib/fields.js';
import { lastGoodFrom, showTask, type TaskView } from '../lib/last-good.js';
import { checkTaskText, type TaskCheck } from '../lib/task-check.js';
import { parseTaskInclude } from '../lib/task-include.js';
import { type RefResolver, TaskAccessService, type TaskScope, type TeamRef } from './task-access.service.js';
import {
  DEFAULT_TASK_PRIORITY,
  DEFAULT_TASK_STATUS,
  NOT_TEXT,
  type ParsedTaskFile,
  parseTaskFile,
  parseTaskId,
  readTaskFileName,
  renderTaskFile,
  repairTaskFile,
  type TaskChanges,
  type TaskField,
  taskFileName,
  type TaskStatus,
  unreadableTask,
  updateTaskFile,
} from '../lib/task-file.js';
import { commentTimeAfter } from '../lib/comment-time.js';
import { namedTaskWorkspace, onlyWorkspace } from '../lib/task-workspace.js';
import { SearchIndexService } from '../../search/services/search-index.service.js';
import { RunLocationsService } from '../../run-locations/services/run-locations.service.js';
import { type RunLead, runLeads, withLead } from '../../runs/lib/run-leads.js';
import { fileRefOf, type ProjectRow, TaskIndexService, type TaskRow } from './task-index.service.js';
import { basename, dirname, isTaskPath, MAX_TASK_FILE_BYTES, segmentsOf, TASKS_FOLDER, tooLargeMessage } from '../lib/task-paths.js';
import { TaskDesignLinks } from './task-design-links.js';
import { storageProblem, type TaskStorage, TaskStorageService } from './task-storage.js';
import type {
  ActivityItemDto,
  AuthorDto,
  ChangeDto,
  CommentDto,
  CheckTaskDto,
  CreateTaskDto,
  ListTasksQueryDto,
  RepairTaskDto,
  TaskDto,
  TaskHelperOfDto,
  TaskLastRunDto,
  TaskParentDto,
  TaskRunningDto,
  TaskSummaryDto,
  UpdateTaskDto,
} from '../dto/tasks.dto.js';
import { memoryActivity } from '../../memory/lib/memory-activity.js';

/** Who is acting: a person, and the agent acting for them (MCP, agent runs), if any. */
export interface Acting {
  actor: Actor;
  agent?: ActingAgent | null;
}

/**
 * A change to a task, as the API applies it. `startedBy`, `onlyFrom` and `assigneeIf` are set by
 * agent runs, not by clients: `onlyFrom` changes the status (and its rank) only while it is one
 * of those, and `assigneeIf` changes the assignee only while it is still that (`agent:<id>`, or
 * null for nobody). Each applies on its own: a status that moved keeps the assignee change.
 */
interface Change extends Omit<UpdateTaskDto, 'baseVersion'> {
  startedBy?: string | null;
  onlyFrom?: TaskStatus[];
  assigneeIf?: string | null;
}

/** How a change finds its file, and what it checks before it saves. */
interface ChangeOptions {
  baseVersion?: number;
  /** Only the file that owns the ID (agent runs): a copy elsewhere is never changed for a run. */
  owner?: boolean;
  /**
   * Checked after each read of the file, just before saving: false leaves the task as it is.
   * The save is made on the version read, so whatever changed the file meanwhile is read and
   * checked again.
   */
  guard?: () => Promise<boolean>;
}

/** The folder that holds a task's tasks/ folder: a project folder, a team folder, or another folder. */
function folderOfTask(taskPath: string, projectId: string | null): TaskFolder {
  const path = dirname(dirname(taskPath));
  return { path, kind: projectId ? 'project' : segmentsOf(path).length === 1 ? 'team' : 'folder' };
}

const MARKDOWN = mediaTypeFor('task.md');
/** Saves retried when someone else saves the file at the same moment (without a baseVersion). */
const SAVE_ATTEMPTS = 3;
/** Versions compared to show what changed, newest first. Older ones are listed without changes. */
const COMPARED_VERSIONS = 30;
const DIFF_FIELDS = ['id', 'title', 'status', 'priority', 'assignee', 'reviewer', 'labels', 'due', 'design', 'parent', 'rank'] as const;
/** Fields that name someone: changes show them as { type, id, name }. */
const REF_FIELDS: ReadonlySet<string> = new Set(['assignee', 'reviewer']);

const toAuthorDto = (author: Author | null | undefined): AuthorDto | null =>
  author ? { userId: author.userId, name: author.name, agent: author.agent ?? null } : null;

/** A comment, its author with its run and that run's lead (`leads`: the leads of the runs in hand). */
const toCommentDto = (comment: TaskComment, leads: ReadonlyMap<string, RunLead> = new Map()): CommentDto => ({
  id: comment.id,
  taskId: comment.taskId,
  content: comment.content,
  author: withLead({ userId: comment.authorUserId ?? '', name: comment.authorName, agent: comment.authorAgent }, comment.runId, leads),
  createdAt: comment.createdAt,
});

/**
 * Why a file doesn't own the ID it claims. A file in another team folder is not named: the
 * person may not reach it.
 */
function idClaimProblem(row: Partial<Pick<TaskRow, 'task_id' | 'owns_id' | 'duplicate_of'>>): string | null {
  if (!row.task_id || row.owns_id !== false) return null;
  return row.duplicate_of ? `${row.task_id} is also the ID of ${row.duplicate_of}.` : `${row.task_id} belongs to a task in another team folder.`;
}

/** The error shown for a row: its own, and whether another file owns its ID. */
function rowError(row: Pick<TaskRow, 'error' | 'task_id' | 'owns_id' | 'duplicate_of'>): string | null {
  const claim = idClaimProblem(row);
  return [row.error, claim && `${claim} Give this file another id.`].filter(Boolean).join(' ') || null;
}

/** A design's path as given to the API (MCP agents may write it loosely), canonical; undefined leaves it alone. */
function designPath(value: string | null | undefined): string | null | undefined {
  if (value === undefined || value === null) return value;
  const path = readDesignPath(value);
  if (!path) throw invalid(`design must be the path of a design's folder, such as /Marketing/Projects/Spring launch/Social posts.`);
  return path;
}

const personName = (name: unknown, email: unknown) => String(name ?? '').trim() || String(email ?? '');

/**
 * The row's active agent run. Runs name their task by readable ID, so a file that only copies
 * another file's ID never shows one.
 */
function runningOf(row: Partial<TaskRow>): TaskRunningDto | null {
  if (!row.owns_id || !row.running_run_id) return null;
  return {
    runId: row.running_run_id,
    agentName: row.running_agent_name ?? '',
    startedFor: personName(row.running_person_name, row.running_person_email),
    startedAt: new Date(row.running_created_at!),
  };
}

/** The row's newest agent run, of any status, with its agent and how many files it changed. Only the file that owns the ID has one. */
function lastRunOf(row: Partial<TaskRow>): TaskLastRunDto | null {
  if (!row.owns_id || !row.last_run_status) return null;
  return {
    status: row.last_run_status as TaskLastRunDto['status'],
    changedFiles: Number(row.last_run_changed_files ?? 0),
    agent: row.last_run_agent_id && row.last_run_agent_name ? { id: row.last_run_agent_id, name: row.last_run_agent_name } : null,
  };
}

/** Whether the reader reaches a team folder (its share root), for the parent task's title. */
export type RootReach = (rootId: string) => boolean;

/**
 * The task whose run started this task's agent (the front matter's `parent`), with its title when
 * the reader reaches its team folder: by default only within the task's own team folder, where
 * whoever sees the task sees its parent too.
 */
function parentOf(
  parent: string | null | undefined,
  found: { title: string | null; rootId: string | null } | null,
  ownRootId: string,
  reach?: RootReach,
): TaskParentDto | null {
  if (!parent) return null;
  const reached = !!found?.rootId && (reach ? reach(found.rootId) : found.rootId === ownRootId);
  return { id: parent, title: reached ? (found?.title ?? null) : null };
}

/**
 * The task's newest run that a lead started (contracts/agent-swarms.md, "Task"). A chat lead's
 * chat is never named: `leadTaskId` is null for it, and for a local agent's.
 */
function helperOfRow(row: Partial<TaskRow>): TaskHelperOfDto | null {
  if (!row.owns_id || !row.helper_run_id || !row.helper_swarm_id) return null;
  const agent = row.helper_lead_agent ?? {};
  return {
    runId: row.helper_run_id,
    swarmId: row.helper_swarm_id,
    leadAgent: { id: String(agent.id ?? ''), name: String(agent.name ?? '') },
    leadTaskId: row.helper_lead_task_id ?? null,
    startedFor: personName(row.helper_person_name, row.helper_person_email),
  };
}

/** Where a task's agent works: the project folder, or the team folder for a task without a project. */
export interface TaskFolder {
  path: string;
  kind: 'project' | 'team' | 'folder';
}

export function toTaskSummary(row: TaskRow, refs: RefResolver, reach?: RootReach): TaskSummaryDto {
  return {
    id: row.task_id,
    title: row.title,
    status: row.status as TaskSummaryDto['status'],
    priority: row.priority as TaskSummaryDto['priority'],
    assignee: refs(row.assignee),
    reviewer: refs(row.reviewer),
    labels: row.labels ?? [],
    due: row.due,
    design: row.design ?? null,
    icon: row.icon ?? null,
    parent: parentOf(row.parent, { title: row.parent_title ?? null, rootId: row.parent_root_id ?? null }, row.root_id, reach),
    helperOf: helperOfRow(row),
    rank: row.rank,
    teamId: row.team_id,
    projectId: row.project_id,
    path: row.path,
    nodeId: row.node_id,
    updatedAt: row.updated_at,
    error: rowError(row),
    recovered: !!row.recovered,
    lastGoodVersion: row.last_good_version ?? null,
    unreadFields: (row.unread_fields ?? []) as TaskField[],
    running: runningOf(row),
    lastRun: lastRunOf(row),
    startedBy: refs(row.started_by),
    createdAt: row.created_at ? new Date(row.created_at) : null,
    createdBy: toAuthorDto(row.created_by),
  };
}

/** A row's last good read, when the query read it (findTask, taskByNode). */
const lastGoodOf = (row: Partial<TaskRow> | null | undefined) => (row ? lastGoodFrom(row.last_good, row.last_good_version) : null);

/** The fields a row needs for a Task, when there is no row yet (a file the index hasn't seen). */
const NO_ROW = { created_at: null, created_by: null, version: 0, path: '' } as const;

/** A file read from storage, with the version its text belongs to. */
interface ReadFile {
  node: StorageNode;
  /** Null for a binary file, or one over MAX_TASK_FILE_BYTES (`tooLarge`), which is never read. */
  text: string | null;
  version: number;
  tooLarge?: boolean;
}

/**
 * Tasks: Markdown files in tasks/ folders, read through the index and changed through the
 * storage service as the person acting, so every change is a version with their name on it
 * ("<agent> for <person>" when an agent acts). Comments live in the database.
 */
@Injectable()
export class TasksService {
  private readonly logger = new Logger(TasksService.name);

  constructor(
    private readonly index: TaskIndexService,
    private readonly files: TaskStorageService,
    private readonly access: TaskAccessService,
    private readonly workspaces: WorkspaceAccessService,
    private readonly teams: TeamsService,
    @InjectRepository(TaskComment) private readonly comments: Repository<TaskComment>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly searchIndex: SearchIndexService,
    private readonly runLocations: RunLocationsService,
    private readonly designLinks: TaskDesignLinks,
  ) {}

  // --- reading ---------------------------------------------------------------------------------

  /** Tasks from the index, with the contract's filters. */
  async list(actor: Actor, workspaceId: string, query: ListTasksQueryDto): Promise<TaskSummaryDto[]> {
    return (await this.page(actor, workspaceId, query)).tasks;
  }

  /** The first `limit` tasks (MCP's list_tasks), and how many match in all. */
  async page(actor: Actor, workspaceId: string, query: ListTasksQueryDto, limit?: number): Promise<{ tasks: TaskSummaryDto[]; total: number }> {
    const include = parseTaskInclude(query.include);
    const scope = await this.access.scope(actor, workspaceId);
    const team = query.teamId ? await this.access.team(scope, query.teamId) : null;
    const project = query.projectId ? await this.projectIn(scope, query.projectId, team) : null;
    const rows = await this.index.listTasks({
      workspaceId,
      rootIds: scope.rootIds,
      rootId: team?.rootId,
      projectKey: project?.folder_key,
      statuses: query.status?.split(','),
      assignee: query.assignee === 'me' ? `user:${actor.userId}` : query.assignee,
      reviewer: query.reviewer === 'me' ? `user:${actor.userId}` : undefined,
      dueBy: query.dueBy,
      startedBy: query.startedBy === 'me' ? `user:${actor.userId}` : query.startedBy,
      q: query.q,
      parent: query.parent === undefined ? undefined : this.parentFilter(query.parent),
      limit,
      withTotal: limit !== undefined,
    });
    const total = limit === undefined ? rows.length : Number(rows[0]?.total_count ?? 0);
    const [tasks, designs] = await Promise.all([this.summaries(rows, scope), include.has('designs') ? this.designsOf(rows, scope) : null]);
    return { tasks: designs ? tasks.map((task, i) => ({ ...task, designs: designs[i]! })) : tasks, total };
  }

  /**
   * The designs linked to each row's task that the caller can open now, in the rows' order. Links
   * name their task by ID, so a file that only copies another file's ID has none.
   */
  private async designsOf(rows: TaskRow[], scope: TaskScope): Promise<string[][]> {
    const ids = rows.map((row) => (row.owns_id ? row.task_id : null));
    const known = ids.filter((id) => id !== null);
    const linked = known.length ? await this.designLinks.current?.designIdsOf(scope.workspaceId, known, await this.access.openRoots(scope)) : undefined;
    return ids.map((id) => (id && linked?.get(id)) || []);
  }

  /** One task, read from its file. */
  async get(actor: Actor, taskId: string, workspaceId?: string): Promise<TaskDto> {
    const scope = await this.access.scope(actor, await this.workspaceOf(actor, workspaceId));
    const row = await this.findRow(scope, taskId);
    const storage = await this.files.as(actor, scope.workspaceId);
    try {
      const read = await this.read(storage, row);
      return await this.taskFromFile(scope.workspaceId, read, row, (rootId) => this.access.canReach(scope, rootId));
    } catch (error) {
      throw storageProblem(error, row.task_id!);
    }
  }

  /**
   * A task's comments, file versions and agent runs, oldest first. Versions say what changed; a
   * run is one item, at the time it started, with its status, summary and changed files. Only
   * the file that owns the task's ID has its comments and runs. `limit`: the newest items only,
   * and only their versions are compared.
   */
  async activity(actor: Actor, taskId: string, workspaceId?: string, options: { limit?: number } = {}): Promise<ActivityItemDto[]> {
    const scope = await this.access.scope(actor, await this.workspaceOf(actor, workspaceId));
    const row = await this.findRow(scope, taskId);
    const storage = await this.files.as(actor, scope.workspaceId);
    try {
      // A copy that claims another file's ID gets none of that task's comments or runs.
      const [versions, comments, runs] = await Promise.all([
        storage.files.versions(row.node_id),
        row.owns_id
          ? this.comments.find({ where: { workspaceId: scope.workspaceId, taskId: row.task_id! }, order: { createdAt: 'ASC', id: 'ASC' } })
          : Promise.resolve([]),
        row.owns_id ? this.index.taskRuns(scope.workspaceId, row.task_id!) : Promise.resolve([]),
      ]);
      // Someone else's run that used someone's own app account shows no summary or error (contracts/plugins.md, "Task runs").
      const ran = runs.map((found) => rowToRun(found));
      const hidden = await taskRunsHiddenFrom((sql, params) => this.comments.manager.query(sql, params), actor.userId, ran);
      // What they changed that has left the folder since isn't named.
      const open = new Set(ran.some((run) => run.startedBy !== actor.userId && run.fileChanges) ? await this.access.openRoots(scope) : []);
      const left = await filesThatLeft((sql, params) => this.comments.manager.query(sql, params), scope.workspaceId, actor.userId, (rootId) => open.has(rootId), ran);
      // Where each run is, why it isn't where it was sent, and what it waits for (contracts/run-locations.md).
      const placed = await this.runLocations.fieldsFor(ran);
      // Versions a fix run saved say so (contracts/agent-runs.md, "Fix with agent").
      const fixes = await this.fixRunsAmong(versions.map((v) => v.createdBy.runId));
      // Which runs another run started, for "OpenCode, started by Claude Code for Alex Morgan" (contracts/tasks-api.md, "Shapes").
      const leads = await runLeads(
        (sql, params) => this.comments.manager.query(sql, params),
        [...versions.map((v) => v.createdBy.runId), ...comments.map((c) => c.runId), ...ran.map((run) => run.id)],
      );
      const items: ActivityItemDto[] = [
        ...versions.map((v) => ({
          type: 'version' as const,
          at: new Date(v.createdAt),
          by: withLead(toAuthorDto(v.createdBy)!, v.createdBy.runId, leads),
          version: v.version,
          restoredFrom: v.restoredFrom ?? null,
          ...(v.createdBy.runId && fixes.has(v.createdBy.runId) ? { fixed: true } : {}),
          changes: null as ChangeDto[] | null,
        })),
        ...comments.map((c) => {
          const comment = toCommentDto(c, leads);
          return { type: 'comment' as const, at: c.createdAt, by: comment.author, comment };
        }),
        ...runs.map((found, index) => {
          const run = ran[index]!;
          const name = personName(found.person_name, found.person_email);
          const dto = { ...withoutLeft(toRunDto(run, name), left), ...placed.get(run.id) };
          return {
            type: 'run' as const,
            at: new Date(run.createdAt),
            by: withLead({ userId: run.startedBy, name, agent: { id: run.agent.id, name: run.agent.name } }, run.id, leads),
            run: hidden.has(run.id) ? { ...dto, summary: null, error: null } : dto,
          };
        }),
      ];
      items.sort((a, b) => a.at.getTime() - b.at.getTime() || (a.version ?? 0) - (b.version ?? 0));
      const shown = options.limit !== undefined ? items.slice(-options.limit) : items;
      const wanted = new Set(shown.flatMap((item) => (item.type === 'version' && item.version !== undefined ? [item.version] : [])));
      const changes = await this.versionChanges(storage, row, versions, wanted);
      for (const item of shown) if (item.type === 'version') item.changes = changes.get(item.version!) ?? null;
      return shown;
    } catch (error) {
      throw storageProblem(error, row.task_id!);
    }
  }

  /** Which of these runs are fix runs (contracts/agent-runs.md, "Fix with agent"). */
  private async fixRunsAmong(runIds: Array<string | null | undefined>): Promise<Set<string>> {
    const ids = [...new Set(runIds.filter((id): id is string => !!id && isUuid(id)))];
    if (!ids.length) return new Set();
    const rows: Array<{ id: string }> = await this.comments.manager.query(`SELECT "id" FROM "runs" WHERE "id" = ANY($1::uuid[]) AND "kind" = 'fix'`, [ids]);
    return new Set(rows.map((row) => row.id));
  }

  /**
   * The task an agent should work on next: its In progress task, else its most urgent To do,
   * by priority, then rank. Tasks an agent run is working on are skipped. Null when nothing is
   * assigned to it.
   */
  async next(acting: Acting & { agent: ActingAgent }, workspaceId: string, filter: { teamId?: string; projectId?: string } = {}) {
    const scope = await this.access.scope(acting.actor, workspaceId);
    const team = filter.teamId ? await this.access.team(scope, filter.teamId) : null;
    const project = filter.projectId ? await this.projectIn(scope, filter.projectId, team) : null;
    const [row] = await this.index.listTasks({
      workspaceId,
      rootIds: scope.rootIds,
      rootId: team?.rootId,
      projectKey: project?.folder_key,
      statuses: ['in_progress', 'todo'],
      assignee: `agent:${acting.agent.id}`,
      ownsId: true,
      idle: true,
      order: 'next',
      limit: 1,
    });
    return row ? this.get(acting.actor, row.task_id!, workspaceId) : null;
  }

  // --- changing --------------------------------------------------------------------------------

  /**
   * Writes a new task file, tasks/<KEY>-<n> <Title>.md, and gives the task its ID. `parent`: the
   * task whose run started this one's agent (start_helpers only: never a REST body field), written
   * in the front matter as `parent: DEV-12`.
   */
  async create(acting: Acting, workspaceId: string, input: CreateTaskDto, options: { parent?: string | null } = {}): Promise<TaskDto> {
    const parent = options.parent ? parseTaskId(options.parent)?.id : null;
    if (options.parent && !parent) throw invalid('parent must be a task ID such as DEV-12.');
    const scope = await this.access.scope(acting.actor, workspaceId);
    const team = await this.access.team(scope, input.teamId);
    const project = input.projectId ? await this.projectIn(scope, input.projectId, team) : null;
    const assignee = (await this.assigneeRef(scope, input.assignee)) ?? null;
    const reviewer = (await this.reviewerRef(scope, input.reviewer)) ?? null;
    const design = designPath(input.design) ?? null;
    const storage = await this.files.as(acting.actor, workspaceId, acting.agent);
    try {
      const folder = await this.tasksFolder(storage, team, project);
      const status = input.status ?? DEFAULT_TASK_STATUS;
      const rank = await this.index.rankAtEnd(workspaceId, team.rootId, status);
      const id = await this.newTaskId(workspaceId, team);
      const text = renderTaskFile(
        {
          id,
          title: input.title,
          status,
          priority: input.priority ?? DEFAULT_TASK_PRIORITY,
          assignee,
          reviewer,
          startedBy: null,
          labels: input.labels ?? [],
          due: input.due ?? null,
          design,
          parent: parent ?? null,
          rank,
        },
        input.description ?? '',
      );
      const created = await this.createFile(storage, folder, id, input.title, text);
      const parsed = parseTaskFile(text, created.node.name);
      const read: ReadFile = { node: created.node, text, version: created.version.version };
      const firstVersion = { createdAt: created.version.createdAt, createdBy: created.version.createdBy };
      await this.index.writeTask(
        { ...fileRefOf(workspaceId, created.node), version: read.version, updatedBy: created.version.createdBy, ...firstVersion },
        parsed,
      );
      return await this.taskFromFile(workspaceId, read, {
        created_at: new Date(firstVersion.createdAt),
        created_by: { ...firstVersion.createdBy, agent: firstVersion.createdBy.agent ?? null },
      });
    } catch (error) {
      throw storageProblem(error, `The task "${input.title}"`);
    }
  }

  /**
   * Rewrites a task file with the changes. With `baseVersion`, a file saved since answers 409
   * with the current task; without it, the change is applied to the latest version.
   */
  async update(acting: Acting, taskId: string, input: UpdateTaskDto, workspaceId?: string): Promise<TaskDto> {
    const { baseVersion, ...change } = input;
    return this.change(acting, await this.workspaceOf(acting.actor, workspaceId), taskId, change, { baseVersion });
  }

  /**
   * Adds a comment. `after` is the time of a version saved in the same action (update_task with a
   * comment): the comment is stamped after it, so the activity shows the change, then the comment.
   */
  async addComment(
    acting: Acting,
    taskId: string,
    content: string,
    workspaceId?: string,
    options: { after?: Date | null } = {},
  ): Promise<CommentDto> {
    const scope = await this.access.scope(acting.actor, await this.workspaceOf(acting.actor, workspaceId));
    const row = await this.findRow(scope, taskId);
    // Comments belong to the file that owns the ID: a copy elsewhere would write on that task.
    const claim = idClaimProblem(row);
    if (claim) throw invalid(`${claim} Comments go to the file that owns the ID: give this file another id.`);
    const comment = await this.comments.save(this.draftComment(acting, scope.workspaceId, row.task_id!, content, commentTimeAfter(options.after)));
    this.commented(comment);
    return toCommentDto(comment, await runLeads((sql, params) => this.comments.manager.query(sql, params), [comment.runId]));
  }

  /** A comment on a task the caller found as this person, not saved yet. */
  draftComment(acting: Acting, workspaceId: string, taskId: string, content: string, createdAt?: Date): TaskComment {
    return this.comments.create({
      workspaceId,
      taskId,
      content,
      authorUserId: acting.actor.userId,
      authorName: displayName(acting.actor),
      authorAgent: acting.agent ?? actorAgent(acting.actor),
      // The run whose token wrote it, if any (contracts/tasks-api.md, "Shapes").
      runId: acting.actor.run?.id ?? null,
      ...(createdAt ? { createdAt } : {}),
    });
  }

  /** What follows a comment that is saved, and stays: search has it, and the task's memory hears of it. */
  commented(comment: TaskComment): void {
    this.searchIndex.commentAdded(comment.id);
    // A comment opens or moves on the task's memory window (contracts/memory.md, "Extraction").
    memoryActivity.happened({ kind: 'comment', workspaceId: comment.workspaceId, taskId: comment.taskId });
  }

  /** Someone's newest comments on a task, for its runs. */
  commentsBy(userId: string, workspaceId: string, taskId: string, limit: number): Promise<TaskComment[]> {
    return this.comments.find({ where: { workspaceId, taskId, authorUserId: userId }, order: { createdAt: 'DESC' }, take: limit });
  }

  /** Rebuilds the workspace's index from the files, in the background (owners and admins). */
  async reindex(actor: Actor, workspaceId: string): Promise<void> {
    await this.workspaces.requireAdmin(actor, workspaceId, 'rebuild the task index');
    void this.index.reindex(workspaceId).catch((error: unknown) => {
      this.logger.error(`Reindex of workspace ${workspaceId} failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  /**
   * Rewrites a task file that doesn't read cleanly, as the person (a new version): the front
   * matter is rebuilt from the fields as its row shows them (what reads now, else the last good
   * read, else defaults), and the rest of the file is kept as it is. A file with no ID gets the
   * next one from its team's counter. A file that reads cleanly is rewritten only when it was
   * recovered, else returned as it is. Contract: "Files that don't read cleanly", "Repair".
   */
  async repair(acting: Acting, workspaceId: string, input: RepairTaskDto): Promise<TaskDto> {
    const scope = await this.access.scope(acting.actor, workspaceId);
    const storage = await this.files.as(acting.actor, workspaceId, acting.agent);
    let what = 'That file';
    let newId: string | null = null;
    try {
      for (let attempt = 1; ; attempt++) {
        const node = await storage.node(input.nodeId).catch((error: unknown) => {
          if (error instanceof StorageError && error.status === 403) return null;
          throw error;
        });
        if (!node || !this.access.canReach(scope, node.rootId)) throw notFound('That file was not found.');
        what = node.path;
        if (node.kind !== 'file' || !isTaskPath(node.path)) {
          throw invalid(`${node.path} isn't a task file. Task files are Markdown files in a tasks/ folder.`);
        }
        const read = await this.readNode(storage, node);
        if (read.text === null) {
          throw invalid(read.tooLarge ? tooLargeMessage(node.path) : `${node.path} is not a text file, so it can't be repaired.`);
        }
        const row = await this.index.taskByNode(workspaceId, node.id);
        const known = row ?? NO_ROW;
        if (input.baseVersion !== undefined && input.baseVersion !== read.version) {
          throw await this.stale(workspaceId, read, known, input.baseVersion);
        }

        const parsed = parseTaskFile(read.text, node.name);
        if (!parsed.error && !parsed.recovered) return await this.taskFromFile(workspaceId, read, known);
        const { view } = showTask(parsed, read.version, lastGoodOf(row));
        const id = view.id ?? (newId ??= await this.newTaskId(workspaceId, await this.teamOf(scope, node.rootId, node.path)));
        const next = repairTaskFile(read.text, {
          ...view,
          id,
          status: view.status ?? DEFAULT_TASK_STATUS,
          priority: view.priority ?? DEFAULT_TASK_PRIORITY,
        });
        if (next === read.text) return await this.taskFromFile(workspaceId, read, known);

        let saved;
        try {
          saved = await storage.files.saveContent(node.id, read.version, Buffer.from(next), MARKDOWN);
        } catch (error) {
          if (error instanceof StorageError && error.status === 409) {
            if (input.baseVersion !== undefined) throw await this.stale(workspaceId, await this.readNode(storage, node), known, input.baseVersion);
            if (attempt < SAVE_ATTEMPTS) continue;
          }
          throw error;
        }
        // The row is behind now (or missing), so this brings it up to date.
        return await this.taskFromFile(
          workspaceId,
          { node: { ...saved.node, updatedBy: saved.version.createdBy }, text: next, version: saved.version.version },
          row ?? NO_ROW,
        );
      }
    } catch (error) {
      throw storageProblem(error, what);
    }
  }

  /**
   * Reads `text` as the index would read a task file at `path`, and saves nothing. Any member of
   * the workspace may check; it reads no file.
   */
  async check(actor: Actor, workspaceId: string, input: CheckTaskDto): Promise<TaskCheck> {
    await this.access.scope(actor, workspaceId);
    return checkTaskText(input.path, input.text);
  }

  // --- for agent runs --------------------------------------------------------------------------

  /**
   * Changes a task's status as a given person (and the agent acting for them), the way agent
   * runs move a task to In progress and then In review. Only the file that owns the task's ID
   * changes. `startedBy` records who started the run (the person's user id); leave it out to
   * keep the current value. With `onlyFrom`, the status changes only while it is one of those.
   * `assignee` (`user:<id>`, `agent:<id>` or null) changes the assignee too; with `assigneeIf`,
   * only while the assignee is still that, whether or not the status changed. Leave out
   * `status` to change only the assignee. `guard` is checked before each save (see ChangeOptions).
   */
  async setStatusAs(input: {
    workspaceId: string;
    taskId: string;
    userId: string;
    status?: TaskStatus;
    agent?: ActingAgent | null;
    startedBy?: string | null;
    onlyFrom?: TaskStatus[];
    assignee?: string | null;
    assigneeIf?: string | null;
    guard?: () => Promise<boolean>;
  }): Promise<TaskDto> {
    const actor = await this.personAs(input.userId, input.workspaceId);
    const startedBy = input.startedBy === undefined ? undefined : input.startedBy === null ? null : `user:${input.startedBy}`;
    return this.change(
      { actor, agent: input.agent ?? null },
      input.workspaceId,
      input.taskId,
      {
        status: input.status,
        startedBy,
        onlyFrom: input.onlyFrom,
        ...(input.assignee !== undefined ? { assignee: input.assignee } : {}),
        ...(input.assigneeIf !== undefined ? { assigneeIf: input.assigneeIf } : {}),
      },
      { owner: true, guard: input.guard },
    );
  }

  /**
   * A task an agent run can start on, read from its file as the person. The file must own its
   * ID (not copy another file's) and must parse. `folder` is where the agent works.
   */
  async forRun(
    actor: Actor,
    taskId: string,
    workspaceId?: string,
  ): Promise<{ workspaceId: string; task: TaskDto & { id: string }; folder: TaskFolder }> {
    const scope = await this.access.scope(actor, await this.workspaceOf(actor, workspaceId));
    const row = await this.findRow(scope, taskId);
    const claim = idClaimProblem(row);
    if (claim) throw invalid(`${claim} Give this file another id, then start the agent again.`);
    const storage = await this.files.as(actor, scope.workspaceId);
    let task: TaskDto;
    try {
      task = await this.taskFromFile(scope.workspaceId, await this.read(storage, row), row);
    } catch (error) {
      throw storageProblem(error, row.task_id!);
    }
    if (task.error || !task.id) throw invalid(`${row.task_id}'s file has a problem: ${task.error ?? 'it has no ID.'} Fix it, then start the agent again.`);
    return { workspaceId: scope.workspaceId, task: { ...task, id: task.id }, folder: folderOfTask(task.path, task.projectId) };
  }

  /**
   * The folder an agent works in for a task (see forRun), with the share root it is in, or null
   * when the task is gone.
   */
  async folderOf(workspaceId: string, taskId: string): Promise<(TaskFolder & { rootId: string }) | null> {
    const id = parseTaskId(taskId)?.id;
    const row = id ? await this.index.findTask(workspaceId, id, null, { owner: true }) : null;
    return row ? { ...folderOfTask(row.path, row.project_id), rootId: row.root_id } : null;
  }

  /**
   * Whether someone can see a task's agent runs: they reach the team of the file that owns the
   * task's ID. (A copy that claims the ID in another team doesn't count.)
   */
  async canSeeRuns(actor: Actor, workspaceId: string, taskId: string): Promise<boolean> {
    return (await this.runsSeen(actor, workspaceId, [taskId])).has(taskId);
  }

  /** The same for several tasks: of `taskIds`, the ones whose runs they can see. */
  async runsSeen(actor: Actor, workspaceId: string, taskIds: readonly string[]): Promise<Set<string>> {
    const ids = new Map<string, string>();
    for (const taskId of taskIds) {
      const id = parseTaskId(taskId)?.id;
      if (id) ids.set(taskId, id);
    }
    if (!ids.size) return new Set();
    const [scope, roots] = await Promise.all([this.access.scope(actor, workspaceId).catch(() => null), this.index.ownerRoots(workspaceId, [...ids.values()])]);
    const reached = (id: string) => !!scope && roots.has(id) && this.access.canReach(scope, roots.get(id)!);
    return new Set([...ids].filter(([, id]) => reached(id)).map(([taskId]) => taskId));
  }

  /** The titles of the tasks among `taskIds` whose runs they can see (`runsSeen`), as the files say now. */
  async titlesSeen(actor: Actor, workspaceId: string, taskIds: readonly string[]): Promise<Map<string, string>> {
    const seen = [...(await this.runsSeen(actor, workspaceId, taskIds))];
    if (!seen.length) return new Map();
    const titles = await this.index.ownerTitles(workspaceId, seen.map((taskId) => parseTaskId(taskId)!.id));
    return new Map(seen.flatMap((taskId) => {
      const title = titles.get(parseTaskId(taskId)!.id);
      return title === undefined ? [] : [[taskId, title] as [string, string]];
    }));
  }

  /** The tasks in In review whose run a person started: their Inbox. */
  async listInReviewStartedBy(workspaceId: string, userId: string): Promise<TaskSummaryDto[]> {
    const scope = await this.access.scope(await this.personAs(userId, workspaceId), workspaceId);
    const rows = await this.index.listTasks({
      workspaceId,
      rootIds: scope.rootIds,
      statuses: ['in_review'],
      startedBy: `user:${userId}`,
    });
    return this.summaries(rows, scope);
  }

  // --- helpers ---------------------------------------------------------------------------------

  private async change(acting: Acting, workspaceId: string, taskId: string, input: Change, options: ChangeOptions = {}): Promise<TaskDto> {
    const { baseVersion } = options;
    const scope = await this.access.scope(acting.actor, workspaceId);
    const row = await this.findRow(scope, taskId, { owner: options.owner });
    const assignee = await this.assigneeRef(scope, input.assignee);
    const reviewer = await this.reviewerRef(scope, input.reviewer);
    const design = designPath(input.design);
    const storage = await this.files.as(acting.actor, workspaceId, acting.agent);
    try {
      for (let attempt = 1; ; attempt++) {
        const read = await this.read(storage, row);
        if (read.text === null) throw invalid(read.tooLarge ? tooLargeMessage(read.node.path) : `${read.node.path} is not a text file.`);
        if (baseVersion !== undefined && baseVersion !== read.version) throw await this.stale(workspaceId, read, row, baseVersion);

        // The task as people see it: a field the file can't read is shown from its last good read.
        // (Reading is forgiving, so a file that isn't valid YAML still changes: it is rewritten cleanly.)
        const current = showTask(parseTaskFile(read.text, read.node.name), read.version, lastGoodOf(row)).view;
        // A person moved the task meanwhile: the status (and its rank) stays where they put it;
        // the rest of the change, such as an agent run handing the task back, still applies.
        const statusMoves = !input.onlyFrom || (current.status !== null && input.onlyFrom.includes(current.status));
        const status = statusMoves ? input.status : undefined;
        const rank = statusMoves ? input.rank : undefined;
        // Someone else changed the assignee while the run worked: their choice stays.
        const keepAssignee = input.assigneeIf !== undefined && (current.assignee ?? null) !== input.assigneeIf;
        const changes: TaskChanges = {
          title: input.title,
          description: input.description,
          status,
          priority: input.priority,
          assignee: keepAssignee ? undefined : assignee,
          reviewer,
          labels: input.labels,
          due: input.due,
          design,
          rank,
          startedBy: input.startedBy,
        };
        // A task moved to another column without a rank goes to the end of that column.
        if (rank === undefined && status !== undefined && status !== current.status) {
          changes.rank = await this.index.rankAtEnd(workspaceId, read.node.rootId, status);
        }
        const next = updateTaskFile(read.text, changes, read.node.name);
        if (next === read.text) return await this.taskFromFile(workspaceId, read, row);
        if (options.guard && !(await options.guard())) return await this.taskFromFile(workspaceId, read, row);

        let saved;
        try {
          saved = await storage.files.saveContent(read.node.id, read.version, Buffer.from(next), MARKDOWN);
        } catch (error) {
          if (error instanceof StorageError && error.status === 409) {
            if (baseVersion !== undefined) throw await this.stale(workspaceId, await this.read(storage, row), row, baseVersion);
            if (attempt < SAVE_ATTEMPTS) continue;
          }
          throw error;
        }
        const node =
          input.title !== undefined ? await this.renameForTitle(storage, saved.node, parseTaskFile(next, saved.node.name), input.title) : saved.node;
        // The index row is behind now, so this also brings it up to date.
        return await this.taskFromFile(workspaceId, { node: { ...node, updatedBy: saved.version.createdBy }, text: next, version: saved.version.version }, row);
      }
    } catch (error) {
      throw storageProblem(error, row.task_id!);
    }
  }

  /** 409 with the current task. */
  private async stale(workspaceId: string, read: ReadFile, row: TaskRow | typeof NO_ROW, baseVersion: number) {
    const current = await this.taskFromFile(workspaceId, read, row);
    const name = ('task_id' in row ? row.task_id : null) ?? read.node.path;
    return conflict(
      `${name} changed after version ${baseVersion}: it is now at version ${read.version}. Apply your change to the current task and send baseVersion ${read.version}.`,
      { current },
    );
  }

  /** Renames the file to "<ID> <Title>.md" after a title change. Keeps the old name if the new one is taken. */
  private async renameForTitle(storage: TaskStorage, node: StorageNode, parsed: ParsedTaskFile, title: string): Promise<StorageNode> {
    const id = parsed.id ?? readTaskFileName(node.name).id;
    if (!id) return node;
    const name = taskFileName(id, title);
    if (name === node.name) return node;
    try {
      return await storage.rename(node.id, name);
    } catch (error) {
      if (error instanceof StorageError && error.status === 409) return node;
      throw error;
    }
  }

  /** Reads a task file. One over MAX_TASK_FILE_BYTES (by the node's size) is not read. */
  private async read(storage: TaskStorage, row: TaskRow): Promise<ReadFile> {
    const node = await storage.node(row.node_id);
    if (!node) throw this.missing(row);
    try {
      return await this.readNode(storage, node);
    } catch (error) {
      if (error instanceof StorageError && error.status === 404) throw this.missing(row);
      throw error;
    }
  }

  /** Reads a file's text. One over MAX_TASK_FILE_BYTES (by the node's size) is not read. */
  private async readNode(storage: TaskStorage, node: StorageNode): Promise<ReadFile> {
    const unread: ReadFile = { node, text: null, version: node.version ?? 1, tooLarge: true };
    if ((node.size ?? 0) > MAX_TASK_FILE_BYTES) return unread;
    try {
      const content = await storage.files.readContent(node.id, undefined, { maxBytes: MAX_TASK_FILE_BYTES });
      return { node, text: decodeText(content.bytes), version: content.version ?? node.version ?? 1 };
    } catch (error) {
      if (error instanceof FileTooLargeError) return unread;
      throw error;
    }
  }

  private missing(row: TaskRow) {
    // The index is behind the files; forget the row so lists stop showing it.
    void this.index.removeFile(row.node_id).catch(() => undefined);
    return notFound(`${row.task_id}'s file was not found. It may have been moved out of tasks/ or deleted.`);
  }

  /**
   * The Task for a file just read, refreshing the index row when it is behind. A field the file
   * can't read is shown from its last good read, as the row shows it. `running` comes from the
   * row, read in the same request.
   */
  private async taskFromFile(
    workspaceId: string,
    read: ReadFile,
    row: Pick<TaskRow, 'created_at' | 'created_by'> & Partial<TaskRow>,
    reach?: RootReach,
  ): Promise<TaskDto> {
    const parsed =
      read.text === null
        ? unreadableTask(read.node.name, read.tooLarge ? tooLargeMessage('This task file') : NOT_TEXT)
        : parseTaskFile(read.text, read.node.name);
    const claim = idClaimProblem(row);
    let view: TaskView | null = null;
    if (row.version !== undefined && (row.version < read.version || row.path !== read.node.path)) {
      view = await this.index.writeTask({ ...fileRefOf(workspaceId, read.node), version: read.version }, parsed);
    }
    view ??= showTask(parsed, read.version, lastGoodOf(row)).view;
    const [place, refs, parentRow] = await Promise.all([
      this.index.placeOf(workspaceId, read.node.rootId, read.node.path),
      this.access.refs(workspaceId, [view.assignee, view.reviewer, view.startedBy]),
      // The parent's title: from the row when it read the same parent, else from the parent's own row.
      view.parent && row.parent === view.parent && row.parent_root_id !== undefined
        ? Promise.resolve({ title: row.parent_title ?? null, rootId: row.parent_root_id ?? null })
        : view.parent
          ? this.index.findTask(workspaceId, view.parent, null, { owner: true }).then((found) => (found ? { title: found.title, rootId: found.root_id } : null))
          : Promise.resolve(null),
    ]);
    return {
      id: view.id,
      title: view.title,
      status: view.status,
      priority: view.priority,
      assignee: refs(view.assignee),
      reviewer: refs(view.reviewer),
      labels: view.labels,
      due: view.due,
      design: view.design,
      icon: parsed.icon,
      parent: parentOf(view.parent, parentRow, read.node.rootId, reach),
      helperOf: helperOfRow(row),
      rank: view.rank,
      teamId: place.teamId,
      projectId: place.projectId,
      path: read.node.path,
      nodeId: read.node.id,
      updatedAt: new Date(read.node.updatedAt),
      error: [parsed.error, claim && `${claim} Give this file another id.`].filter(Boolean).join(' ') || null,
      recovered: parsed.recovered,
      lastGoodVersion: view.lastGoodVersion,
      unreadFields: view.unreadFields,
      running: runningOf(row),
      lastRun: lastRunOf(row),
      startedBy: refs(view.startedBy),
      description: parsed.description,
      version: read.version,
      createdAt: row.created_at ? new Date(row.created_at) : null,
      createdBy: toAuthorDto(row.created_by),
      updatedBy: toAuthorDto(read.node.updatedBy),
    };
  }

  /** `rows`: of one workspace. */
  private async summaries(rows: TaskRow[], scope?: TaskScope): Promise<TaskSummaryDto[]> {
    if (!rows.length) return [];
    const refs = await this.access.refs(rows[0]!.workspace_id, rows.flatMap((row) => [row.assignee, row.reviewer, row.started_by]));
    const reach: RootReach | undefined = scope ? (rootId) => this.access.canReach(scope, rootId) : undefined;
    return rows.map((row) => toTaskSummary(row, refs, reach));
  }

  /** `?parent=`: a task ID, in its plain form. */
  private parentFilter(value: string): string {
    const id = parseTaskId(value)?.id;
    if (!id) throw invalid('parent must be a task ID such as DEV-12.');
    return id;
  }

  /**
   * What changed in each of the newest versions in `wanted`, by comparing each with the one
   * before. Only those versions and the ones before them are read; a version over
   * MAX_TASK_FILE_BYTES is not. A field a version can't read is no change (the task shows it
   * from its last good read); when it reads again, it is compared with the last version read
   * that could read it.
   */
  private async versionChanges(
    storage: TaskStorage,
    row: TaskRow,
    versions: StorageVersion[],
    wanted: Set<number>,
  ): Promise<Map<number, ChangeDto[]>> {
    const fileName = basename(row.path);
    const ascending = [...versions].sort((a, b) => a.version - b.version);
    const window = ascending.slice(-(COMPARED_VERSIONS + 1));
    const read = new Set<number>();
    for (const [i, v] of window.entries()) {
      if (!wanted.has(v.version) || (i === 0 && v.version !== ascending[0]!.version)) continue;
      read.add(v.version);
      if (i > 0) read.add(window[i - 1]!.version);
    }
    const toRead = window.filter((v) => read.has(v.version) && v.size <= MAX_TASK_FILE_BYTES);
    const parsed = new Map<number, ParsedTaskFile>();
    for (let i = 0; i < toRead.length; i += 5) {
      await Promise.all(
        toRead.slice(i, i + 5).map(async (v) => {
          const content = await storage.files.readContent(row.node_id, v.version, { maxBytes: MAX_TASK_FILE_BYTES }).catch(() => null);
          const text = content ? decodeText(content.bytes) : null;
          if (text !== null) parsed.set(v.version, parseTaskFile(text, fileName));
        }),
      );
    }
    const refs = await this.access.refs(row.workspace_id, [...parsed.values()].flatMap((p) => [p.assignee, p.reviewer]));
    const changes = new Map<number, ChangeDto[]>();
    for (const [i, v] of window.entries()) {
      if (!wanted.has(v.version)) continue;
      const after = parsed.get(v.version);
      if (!after) continue;
      if (v.version === ascending[0]!.version) {
        changes.set(v.version, []);
        continue;
      }
      const before = i > 0 ? parsed.get(window[i - 1]!.version) : undefined;
      if (!before) continue;
      /** The field as the last version read before this one that could read it had it. */
      const earlier = <F extends (typeof DIFF_FIELDS)[number]>(field: F): ParsedTaskFile[F] | null => {
        for (let j = i - 1; j >= 0; j--) {
          const older = parsed.get(window[j]!.version);
          if (older && !older.unreadable.includes(field)) return older[field];
        }
        return null;
      };
      const list: ChangeDto[] = [];
      for (const field of DIFF_FIELDS) {
        if (after.unreadable.includes(field)) continue;
        const from = before.unreadable.includes(field) ? earlier(field) : before[field];
        if (JSON.stringify(from) === JSON.stringify(after[field])) continue;
        list.push(REF_FIELDS.has(field) ? { field, from: refs(from as string | null), to: refs(after[field] as string | null) } : { field, from, to: after[field] });
      }
      if (before.description !== after.description) list.push({ field: 'description' });
      changes.set(v.version, list);
    }
    return changes;
  }

  /**
   * The task's row in the index, in a team the caller reaches: the file that owns the ID when
   * they reach it, else a copy they reach. `owner`: only the file that owns the ID.
   */
  private async findRow(scope: TaskScope, taskId: string, options: { owner?: boolean } = {}): Promise<TaskRow> {
    const id = parseTaskId(taskId)?.id;
    const row = id ? await this.index.findTask(scope.workspaceId, id, scope.rootIds, options) : null;
    if (!row) throw notFound(`Task ${id ?? taskId} not found.`);
    return row;
  }

  /**
   * Tasks are addressed by readable ID, so the workspace comes from the query, an API key's or run
   * token's own workspace, or a person's only workspace; never the session's active workspace
   * (lib/task-workspace.ts).
   */
  async workspaceOf(actor: Actor, workspaceId?: string): Promise<string> {
    return namedTaskWorkspace(actor, workspaceId) ?? onlyWorkspace(await this.workspaces.workspaceIdsOf(actor.userId, 2));
  }

  private async projectIn(scope: TaskScope, projectId: string, team: TeamRef | null): Promise<ProjectRow> {
    const project = await this.index.findProject(projectId);
    if (!project || project.workspace_id !== scope.workspaceId || !this.access.canReach(scope, project.root_id)) {
      throw notFound('Project not found.');
    }
    if (team && project.root_id !== team.rootId) throw invalid(`The project ${project.name} is not in the ${team.name} team.`);
    return project;
  }

  /** "me" is the caller; people must be members of the workspace. Undefined leaves it alone. */
  private async assigneeRef(scope: TaskScope, value: string | null | undefined): Promise<string | null | undefined> {
    if (value === undefined || value === null) return value;
    if (value === 'me') return `user:${scope.actor.userId}`;
    const ref = parseRef(value);
    if (!ref) throw invalid('assignee must be "me", "user:<id>" or "agent:<id>".');
    if (ref.type === 'user' && !(isUuid(ref.id) && (await this.access.isMember(scope.workspaceId, ref.id)))) {
      throw invalid(`${value} is not a member of this workspace.`);
    }
    return `${ref.type}:${ref.id}`;
  }

  /** A reviewer: "me" is the caller, and people must be members of the workspace. Undefined leaves it alone. */
  private async reviewerRef(scope: TaskScope, value: string | null | undefined): Promise<string | null | undefined> {
    if (value === undefined || value === null) return value;
    if (value === 'me') return `user:${scope.actor.userId}`;
    const ref = parseRef(value);
    if (ref?.type !== 'user') throw invalid('reviewer must be "me" or "user:<id>": a person approves.');
    if (!(isUuid(ref.id) && (await this.access.isMember(scope.workspaceId, ref.id)))) throw invalid(`${value} is not a member of this workspace.`);
    return `user:${ref.id}`;
  }

  /** The tasks/ folder of the project, or of the team folder, created when it's missing. */
  private async tasksFolder(storage: TaskStorage, team: TeamRef, project: ProjectRow | null): Promise<StorageNode> {
    const base = project
      ? ((project.folder_node_id ? await storage.node(project.folder_node_id) : null) ?? (await storage.files.resolve(project.path)))
      : await storage.node(team.rootId);
    if (!base) throw notFound(project ? `The project folder ${project.path} was not found.` : `The ${team.name} team folder was not found.`);
    return storage.folderIn(base, TASKS_FOLDER);
  }

  /**
   * The team's next free ID, bound to its team folder. A number a file already uses (written by
   * hand), or one given out before, is skipped.
   */
  private async newTaskId(workspaceId: string, team: TeamRef): Promise<string> {
    for (let attempt = 0; attempt < 100; attempt++) {
      const { key, number } = await this.teams.nextTaskNumber(workspaceId, team.id);
      const id = `${key}-${number}`;
      if (await this.index.claimTaskId(workspaceId, id, team.rootId)) return id;
    }
    throw conflict(`Could not find a free ID for a new ${team.name} task. Try again.`);
  }

  /** The team whose folder a file is in, for its counter. */
  private async teamOf(scope: TaskScope, rootId: string, path: string): Promise<TeamRef> {
    const team = (await this.access.reachableTeams(scope)).find((t) => t.rootId === rootId);
    if (!team) throw invalid(`${path} isn't in a team folder, so no team can give it an id.`);
    return team;
  }

  private async createFile(storage: TaskStorage, folder: StorageNode, id: string, title: string, text: string) {
    try {
      return await storage.files.createFile(folder.id, taskFileName(id, title), Buffer.from(text), MARKDOWN);
    } catch (error) {
      // "<ID> <Title>.md" is taken (a copy of an old file?): fall back to "<ID>.md".
      if (error instanceof StorageError && error.status === 409) {
        return storage.files.createFile(folder.id, `${id}.md`, Buffer.from(text), MARKDOWN);
      }
      throw error;
    }
  }

  /** A person, as an actor in a workspace (for changes made on their behalf, such as agent runs). */
  private async personAs(userId: string, workspaceId: string): Promise<Actor> {
    const user = isUuid(userId) ? await this.users.findOneBy({ id: userId }) : null;
    if (!user) throw notFound('That person was not found.');
    return { userId: user.id, name: user.name, email: user.email, image: user.image, apiKey: null, activeWorkspaceId: workspaceId };
  }
}
