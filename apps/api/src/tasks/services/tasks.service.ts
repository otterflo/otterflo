import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { type Actor, actorAgent, displayName } from '../../auth/lib/actor.js';
import { User } from '../../users/entities/user.entity.js';
import { conflict, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { decodeText, mediaTypeFor } from '../../mcp/lib/paths.js';
import { rowToRun, toRunDto } from '../../runs/lib/run-mapper.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { Author, StorageNode, StorageVersion } from '../../storage/lib/storage.types.js';
import type { ActingAgent } from '../../tokens/lib/access-token.js';
import { TeamsService } from '../../teams/services/teams.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { TaskComment } from '../entities/task-comment.entity.js';
import { parseRef } from '../lib/fields.js';
import { readFrontMatter } from '../lib/front-matter.js';
import { type RefResolver, TaskAccessService, type TaskScope, type TeamRef } from './task-access.service.js';
import {
  DEFAULT_TASK_PRIORITY,
  DEFAULT_TASK_STATUS,
  type ParsedTaskFile,
  parseTaskFile,
  parseTaskId,
  readTaskFileName,
  renderTaskFile,
  type TaskChanges,
  taskFileName,
  type TaskStatus,
  updateTaskFile,
} from '../lib/task-file.js';
import { commentTimeAfter } from '../lib/comment-time.js';
import { fileRefOf, type ProjectRow, TaskIndexService, type TaskRow } from './task-index.service.js';
import { dirname, segmentsOf, TASKS_FOLDER } from '../lib/task-paths.js';
import { storageProblem, type TaskStorage, TaskStorageService } from './task-storage.js';
import type {
  ActivityItemDto,
  AuthorDto,
  ChangeDto,
  CommentDto,
  CreateTaskDto,
  ListTasksQueryDto,
  TaskDto,
  TaskRunningDto,
  TaskSummaryDto,
  UpdateTaskDto,
} from '../dto/tasks.dto.js';

/** Who is acting: a person, and the agent acting for them (MCP, agent runs), if any. */
export interface Acting {
  actor: Actor;
  agent?: ActingAgent | null;
}

/**
 * A change to a task, as the API applies it. `startedBy`, `onlyFrom` and `assigneeIf` are set by
 * agent runs, not by clients: `onlyFrom` applies the change only while the status is one of
 * those, and `assigneeIf` changes the assignee only while it is still that (`agent:<id>`, or
 * null for nobody).
 */
interface Change extends Omit<UpdateTaskDto, 'baseVersion'> {
  startedBy?: string | null;
  onlyFrom?: TaskStatus[];
  assigneeIf?: string | null;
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
const DIFF_FIELDS = ['id', 'title', 'status', 'priority', 'assignee', 'labels', 'due', 'rank'] as const;

const toAuthorDto = (author: Author | null | undefined): AuthorDto | null =>
  author ? { userId: author.userId, name: author.name, agent: author.agent ?? null } : null;

const toCommentDto = (comment: TaskComment): CommentDto => ({
  id: comment.id,
  taskId: comment.taskId,
  content: comment.content,
  author: { userId: comment.authorUserId ?? '', name: comment.authorName, agent: comment.authorAgent },
  createdAt: comment.createdAt,
});

/** The error shown for a row: its own, and whether an older file already has its ID. */
function rowError(row: TaskRow): string | null {
  const duplicate = row.duplicate_of ? `${row.task_id} is also the ID of ${row.duplicate_of}. Give this file another id.` : null;
  return [row.error, duplicate].filter(Boolean).join(' ') || null;
}

const personName = (name: unknown, email: unknown) => String(name ?? '').trim() || String(email ?? '');

/**
 * The row's active agent run. Runs name their task by readable ID, so a file that only copies
 * another file's ID never shows one.
 */
function runningOf(row: Partial<TaskRow>): TaskRunningDto | null {
  if (row.duplicate_of || !row.running_run_id) return null;
  return {
    runId: row.running_run_id,
    agentName: row.running_agent_name ?? '',
    startedFor: personName(row.running_person_name, row.running_person_email),
    startedAt: new Date(row.running_created_at!),
  };
}

/** Where a task's agent works: the project folder, or the team folder for a task without a project. */
export interface TaskFolder {
  path: string;
  kind: 'project' | 'team' | 'folder';
}

export function toTaskSummary(row: TaskRow, refs: RefResolver): TaskSummaryDto {
  return {
    id: row.task_id,
    title: row.title,
    status: row.status as TaskSummaryDto['status'],
    priority: row.priority as TaskSummaryDto['priority'],
    assignee: refs(row.assignee),
    labels: row.labels ?? [],
    due: row.due,
    rank: row.rank,
    teamId: row.team_id,
    projectId: row.project_id,
    path: row.path,
    updatedAt: row.updated_at,
    error: rowError(row),
    running: runningOf(row),
  };
}

/** A file read from storage, with the version its text belongs to. */
interface ReadFile {
  node: StorageNode;
  text: string | null;
  version: number;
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
  ) {}

  // --- reading ---------------------------------------------------------------------------------

  /** Tasks from the index, with the contract's filters. */
  async list(actor: Actor, workspaceId: string, query: ListTasksQueryDto): Promise<TaskSummaryDto[]> {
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
      startedBy: query.startedBy === 'me' ? `user:${actor.userId}` : query.startedBy,
      q: query.q,
    });
    return this.summaries(rows);
  }

  /** One task, read from its file. */
  async get(actor: Actor, taskId: string, workspaceId?: string): Promise<TaskDto> {
    const scope = await this.access.scope(actor, this.workspaceOf(actor, workspaceId));
    const row = await this.findRow(scope, taskId);
    const storage = await this.files.as(actor, scope.workspaceId);
    try {
      const read = await this.read(storage, row);
      return await this.taskFromFile(scope.workspaceId, read, row);
    } catch (error) {
      throw storageProblem(error, row.task_id!);
    }
  }

  /**
   * A task's comments, file versions and agent runs, oldest first. Versions say what changed; a
   * run is one item, at the time it started, with its status, summary and changed files.
   */
  async activity(actor: Actor, taskId: string, workspaceId?: string): Promise<ActivityItemDto[]> {
    const scope = await this.access.scope(actor, this.workspaceOf(actor, workspaceId));
    const row = await this.findRow(scope, taskId);
    const storage = await this.files.as(actor, scope.workspaceId);
    try {
      const [versions, comments, runs] = await Promise.all([
        storage.files.versions(row.node_id),
        this.comments.find({ where: { workspaceId: scope.workspaceId, taskId: row.task_id! }, order: { createdAt: 'ASC', id: 'ASC' } }),
        // A copy that claims another file's ID doesn't get that task's runs.
        row.duplicate_of ? Promise.resolve([]) : this.index.taskRuns(scope.workspaceId, row.task_id!),
      ]);
      const changes = await this.versionChanges(storage, row.node_id, versions);
      const items: ActivityItemDto[] = [
        ...versions.map((v) => ({
          type: 'version' as const,
          at: new Date(v.createdAt),
          by: toAuthorDto(v.createdBy)!,
          version: v.version,
          restoredFrom: v.restoredFrom ?? null,
          changes: changes.get(v.version) ?? null,
        })),
        ...comments.map((c) => ({ type: 'comment' as const, at: c.createdAt, by: toCommentDto(c).author, comment: toCommentDto(c) })),
        ...runs.map((found) => {
          const run = rowToRun(found);
          const name = personName(found.person_name, found.person_email);
          return {
            type: 'run' as const,
            at: new Date(run.createdAt),
            by: { userId: run.startedBy, name, agent: { id: run.agent.id, name: run.agent.name } },
            run: toRunDto(run, name),
          };
        }),
      ];
      return items.sort((a, b) => a.at.getTime() - b.at.getTime() || (a.version ?? 0) - (b.version ?? 0));
    } catch (error) {
      throw storageProblem(error, row.task_id!);
    }
  }

  /**
   * The task an agent should work on next: its In progress task, else its most urgent Todo,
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
      withId: true,
      idle: true,
      order: 'next',
      limit: 1,
    });
    return row ? this.get(acting.actor, row.task_id!, workspaceId) : null;
  }

  // --- changing --------------------------------------------------------------------------------

  /** Writes a new task file, tasks/<KEY>-<n> <Title>.md, and gives the task its ID. */
  async create(acting: Acting, workspaceId: string, input: CreateTaskDto): Promise<TaskDto> {
    const scope = await this.access.scope(acting.actor, workspaceId);
    const team = await this.access.team(scope, input.teamId);
    const project = input.projectId ? await this.projectIn(scope, input.projectId, team) : null;
    const assignee = (await this.assigneeRef(scope, input.assignee)) ?? null;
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
          startedBy: null,
          labels: input.labels ?? [],
          due: input.due ?? null,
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
    return this.change(acting, this.workspaceOf(acting.actor, workspaceId), taskId, change, baseVersion);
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
    const scope = await this.access.scope(acting.actor, this.workspaceOf(acting.actor, workspaceId));
    const row = await this.findRow(scope, taskId);
    const createdAt = commentTimeAfter(options.after);
    const comment = await this.comments.save(
      this.comments.create({
        workspaceId: scope.workspaceId,
        taskId: row.task_id!,
        content,
        authorUserId: acting.actor.userId,
        authorName: displayName(acting.actor),
        authorAgent: acting.agent ?? actorAgent(acting.actor),
        ...(createdAt ? { createdAt } : {}),
      }),
    );
    return toCommentDto(comment);
  }

  /** Rebuilds the workspace's index from the files, in the background (owners and admins). */
  async reindex(actor: Actor, workspaceId: string): Promise<void> {
    await this.workspaces.requireAdmin(actor, workspaceId, 'rebuild the task index');
    void this.index.reindex(workspaceId).catch((error: unknown) => {
      this.logger.error(`Reindex of workspace ${workspaceId} failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  // --- for agent runs --------------------------------------------------------------------------

  /**
   * Changes a task's status as a given person (and the agent acting for them), the way agent
   * runs move a task to In progress and then In review. `startedBy` records who started the
   * run (the person's user id); leave it out to keep the current value. With `onlyFrom`, the
   * task changes only while its status is one of those; otherwise it is returned as it is.
   * `assignee` (`user:<id>`, `agent:<id>` or null) changes the assignee too; with `assigneeIf`,
   * only while the assignee is still that. Leave out `status` to change only the assignee.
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
  }): Promise<TaskDto> {
    const actor = await this.personAs(input.userId, input.workspaceId);
    const startedBy = input.startedBy === undefined ? undefined : input.startedBy === null ? null : `user:${input.startedBy}`;
    return this.change({ actor, agent: input.agent ?? null }, input.workspaceId, input.taskId, {
      status: input.status,
      startedBy,
      onlyFrom: input.onlyFrom,
      ...(input.assignee !== undefined ? { assignee: input.assignee } : {}),
      ...(input.assigneeIf !== undefined ? { assigneeIf: input.assigneeIf } : {}),
    });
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
    const scope = await this.access.scope(actor, this.workspaceOf(actor, workspaceId));
    const row = await this.findRow(scope, taskId);
    if (row.duplicate_of) {
      throw invalid(`${row.task_id} is also the ID of ${row.duplicate_of}. Give this file another id, then start the agent again.`);
    }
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
    const row = id ? await this.index.findTask(workspaceId, id, null) : null;
    return row ? { ...folderOfTask(row.path, row.project_id), rootId: row.root_id } : null;
  }

  /**
   * Whether someone can see a task's agent runs: they reach the team of the file that owns the
   * task's ID. (A copy that claims the ID in another team doesn't count.)
   */
  async canSeeRuns(actor: Actor, workspaceId: string, taskId: string): Promise<boolean> {
    const id = parseTaskId(taskId)?.id;
    if (!id) return false;
    const [scope, row] = await Promise.all([
      this.access.scope(actor, workspaceId).catch(() => null),
      this.index.findTask(workspaceId, id, null),
    ]);
    return !!scope && !!row && this.access.canReach(scope, row.root_id);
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
    return this.summaries(rows);
  }

  // --- helpers ---------------------------------------------------------------------------------

  private async change(acting: Acting, workspaceId: string, taskId: string, input: Change, baseVersion?: number): Promise<TaskDto> {
    const scope = await this.access.scope(acting.actor, workspaceId);
    const row = await this.findRow(scope, taskId);
    const assignee = await this.assigneeRef(scope, input.assignee);
    const storage = await this.files.as(acting.actor, workspaceId, acting.agent);
    try {
      for (let attempt = 1; ; attempt++) {
        const read = await this.read(storage, row);
        if (read.text === null) throw invalid(`${read.node.path} is not a text file.`);
        const problem = readFrontMatter(read.text).error;
        if (problem) throw invalid(`${row.task_id} can't be changed until its file is fixed. ${problem}`);
        if (baseVersion !== undefined && baseVersion !== read.version) throw await this.stale(workspaceId, read, row, baseVersion);

        const current = parseTaskFile(read.text, read.node.name);
        if (input.onlyFrom && !(current.status && input.onlyFrom.includes(current.status))) {
          return await this.taskFromFile(workspaceId, read, row);
        }
        // Someone else changed the assignee while the run worked: their choice stays.
        const keepAssignee = input.assigneeIf !== undefined && (current.assignee ?? null) !== input.assigneeIf;
        const changes: TaskChanges = {
          title: input.title,
          description: input.description,
          status: input.status,
          priority: input.priority,
          assignee: keepAssignee ? undefined : assignee,
          labels: input.labels,
          due: input.due,
          rank: input.rank,
          startedBy: input.startedBy,
        };
        // A task moved to another column without a rank goes to the end of that column.
        if (input.rank === undefined && input.status !== undefined && input.status !== current.status) {
          changes.rank = await this.index.rankAtEnd(workspaceId, read.node.rootId, input.status);
        }
        const next = updateTaskFile(read.text, changes);
        if (next === read.text) return await this.taskFromFile(workspaceId, read, row);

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
  private async stale(workspaceId: string, read: ReadFile, row: TaskRow, baseVersion: number) {
    const current = await this.taskFromFile(workspaceId, read, row);
    return conflict(
      `${row.task_id} changed after version ${baseVersion}: it is now at version ${read.version}. Apply your change to the current task and send baseVersion ${read.version}.`,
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

  private async read(storage: TaskStorage, row: TaskRow): Promise<ReadFile> {
    const content = await storage.files.readContent(row.node_id).catch((error: unknown) => {
      if (error instanceof StorageError && error.status === 404) throw this.missing(row);
      throw error;
    });
    const node = await storage.node(row.node_id);
    if (!node) throw this.missing(row);
    return { node, text: decodeText(content.bytes), version: content.version ?? node.version ?? 1 };
  }

  private missing(row: TaskRow) {
    // The index is behind the files; forget the row so lists stop showing it.
    void this.index.removeFile(row.node_id).catch(() => undefined);
    return notFound(`${row.task_id}'s file was not found. It may have been moved out of tasks/ or deleted.`);
  }

  /**
   * The Task for a file just read, refreshing the index row when it is behind. `running` comes
   * from the row, read in the same request.
   */
  private async taskFromFile(
    workspaceId: string,
    read: ReadFile,
    row: Pick<TaskRow, 'created_at' | 'created_by'> & Partial<TaskRow>,
  ): Promise<TaskDto> {
    const parsed = read.text === null ? { ...parseTaskFile('', read.node.name), error: 'Not a text file.' } : parseTaskFile(read.text, read.node.name);
    if (row.version !== undefined && (row.version < read.version || row.path !== read.node.path)) {
      await this.index.writeTask({ ...fileRefOf(workspaceId, read.node), version: read.version }, parsed);
    }
    const [place, refs] = await Promise.all([
      this.index.placeOf(workspaceId, read.node.rootId, read.node.path),
      this.access.refs([parsed.assignee, parsed.startedBy]),
    ]);
    return {
      id: parsed.id,
      title: parsed.title,
      status: parsed.status,
      priority: parsed.priority,
      assignee: refs(parsed.assignee),
      labels: parsed.labels,
      due: parsed.due,
      rank: parsed.rank,
      teamId: place.teamId,
      projectId: place.projectId,
      path: read.node.path,
      updatedAt: new Date(read.node.updatedAt),
      error: parsed.error,
      running: runningOf(row),
      description: parsed.description,
      nodeId: read.node.id,
      version: read.version,
      startedBy: refs(parsed.startedBy),
      createdAt: row.created_at ? new Date(row.created_at) : null,
      createdBy: toAuthorDto(row.created_by),
      updatedBy: toAuthorDto(read.node.updatedBy),
    };
  }

  private async summaries(rows: TaskRow[]): Promise<TaskSummaryDto[]> {
    const refs = await this.access.refs(rows.map((row) => row.assignee));
    return rows.map((row) => toTaskSummary(row, refs));
  }

  /** What changed in each of the newest versions, by comparing each with the one before. */
  private async versionChanges(storage: TaskStorage, nodeId: string, versions: StorageVersion[]): Promise<Map<number, ChangeDto[]>> {
    const ascending = [...versions].sort((a, b) => a.version - b.version);
    const window = ascending.slice(-(COMPARED_VERSIONS + 1));
    const parsed = new Map<number, ParsedTaskFile>();
    for (let i = 0; i < window.length; i += 5) {
      await Promise.all(
        window.slice(i, i + 5).map(async (v) => {
          const content = await storage.files.readContent(nodeId, v.version).catch(() => null);
          const text = content ? decodeText(content.bytes) : null;
          if (text !== null) parsed.set(v.version, parseTaskFile(text, ''));
        }),
      );
    }
    const refs = await this.access.refs([...parsed.values()].map((p) => p.assignee));
    const changes = new Map<number, ChangeDto[]>();
    for (const [i, v] of window.entries()) {
      const after = parsed.get(v.version);
      if (!after) continue;
      if (v.version === ascending[0]!.version) {
        changes.set(v.version, []);
        continue;
      }
      const before = i > 0 ? parsed.get(window[i - 1]!.version) : undefined;
      if (!before) continue;
      const list: ChangeDto[] = [];
      for (const field of DIFF_FIELDS) {
        if (JSON.stringify(before[field]) === JSON.stringify(after[field])) continue;
        list.push(
          field === 'assignee'
            ? { field, from: refs(before.assignee), to: refs(after.assignee) }
            : { field, from: before[field], to: after[field] },
        );
      }
      if (before.description !== after.description) list.push({ field: 'description' });
      changes.set(v.version, list);
    }
    return changes;
  }

  /** The task's row in the index, in a team the caller reaches. */
  private async findRow(scope: TaskScope, taskId: string): Promise<TaskRow> {
    const id = parseTaskId(taskId)?.id;
    const row = id ? await this.index.findTask(scope.workspaceId, id, scope.rootIds) : null;
    if (!row) throw notFound(`Task ${id ?? taskId} not found.`);
    return row;
  }

  /** Tasks are addressed by readable ID, so the workspace comes from the query or the session. */
  private workspaceOf(actor: Actor, workspaceId?: string): string {
    const id = workspaceId ?? actor.activeWorkspaceId;
    if (!id) throw notFound('Task not found. Pass workspaceId, or choose an active workspace.');
    return id;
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

  /** The tasks/ folder of the project, or of the team folder, created when it's missing. */
  private async tasksFolder(storage: TaskStorage, team: TeamRef, project: ProjectRow | null): Promise<StorageNode> {
    const base = project
      ? ((project.folder_node_id ? await storage.node(project.folder_node_id) : null) ?? (await storage.files.resolve(project.path)))
      : await storage.node(team.rootId);
    if (!base) throw notFound(project ? `The project folder ${project.path} was not found.` : `The ${team.name} team folder was not found.`);
    return storage.folderIn(base, TASKS_FOLDER);
  }

  /** The team's next free ID. A number a file already uses (written by hand) is skipped. */
  private async newTaskId(workspaceId: string, team: TeamRef): Promise<string> {
    for (let attempt = 0; attempt < 100; attempt++) {
      const { key, number } = await this.teams.nextTaskNumber(workspaceId, team.id);
      const id = `${key}-${number}`;
      if (!(await this.index.idTaken(workspaceId, id))) return id;
    }
    throw conflict(`Could not find a free ID for a new ${team.name} task. Try again.`);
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
