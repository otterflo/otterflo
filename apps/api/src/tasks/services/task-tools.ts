import { Injectable } from '@nestjs/common';
import { AGENTS } from '@otterflo/agent-registry';
import type { Actor } from '../../auth/lib/actor.js';
import { linksFrom, type WorkspaceLinks, type WorkspaceLinksSource } from '../../common/lib/app-links.js';
import { AppError } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { ToolError } from '../../mcp/lib/paths.js';
import { once } from '../../mcp/lib/run-scope.js';
import { describeAuthor } from '../../mcp/lib/workspace-files.js';
import type { ProjectDto } from '../dto/projects.dto.js';
import { ProjectsService } from './projects.service.js';
import type { ActingAgent } from '../../tokens/lib/access-token.js';
import { TaskAccessService, type TeamRef } from './task-access.service.js';
import { parseRef } from '../lib/fields.js';
import { findPerson, type NamedPerson, personYouWorkFor, shownError, shownPerson } from '../lib/person-name.js';
import type { TaskPriority, TaskStatus } from '../lib/task-file.js';
import type { ActivityItemDto, RefDto, TaskDto, TaskSummaryDto } from '../dto/tasks.dto.js';
import type { StorageSession } from '../../storage/services/storage-public.client.js';
import { TaskDesignLinks } from './task-design-links.js';
import { TasksService } from './tasks.service.js';
import { type ActionNotice, createdTaskNotice, updatedTaskNotice } from '../../runs/lib/action-notices.js';

/** Activity items get_task shows. */
const RECENT_ACTIVITY = 10;
const DEFAULT_LIST_LIMIT = 50;

export interface ListTasksInput {
  team?: string;
  project?: string;
  status?: TaskStatus[];
  /** "me" (the agent), "none", "user:<id>", "agent:<id>" or a member's name. */
  assignee?: string;
  /** YYYY-MM-DD: due on that day or before it. */
  dueBy?: string;
  query?: string;
  limit?: number;
}

export interface CreateTaskInput {
  team: string;
  project?: string;
  title: string;
  description?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  /** "me" (the agent), "user:<id>", "agent:<id>" or a member's name. */
  assignee?: string | null;
  /** Who approves: "user:<id>" or a member's name. */
  reviewer?: string | null;
  labels?: string[];
  due?: string | null;
  /** A design folder's path. */
  design?: string | null;
}

export interface UpdateTaskInput {
  id: string;
  status?: TaskStatus;
  assignee?: string | null;
  priority?: TaskPriority;
  title?: string;
  description?: string;
  labels?: string[];
  due?: string | null;
  reviewer?: string | null;
  design?: string | null;
  /** Design folders' paths to link (contracts/icons-and-design-links.md, "Agents"). */
  linkDesigns?: string[];
  unlinkDesigns?: string[];
  comment?: string;
  baseVersion?: number;
}

/** A name as agents read it: never the email the app shows people for someone without a name (contracts/tasks-api.md, "People by name"). */
const nameOf = (value: RefDto) => (value.type === 'user' ? shownPerson(value.name) : value.name);

const ref = (value: RefDto | null) => (value ? { id: `${value.type}:${value.id}`, name: nameOf(value) } : null);

const who = (by: { name: string; agent: { id: string; name: string } | null } | null) =>
  by ? describeAuthor({ userId: '', name: shownPerson(by.name), agent: by.agent }) : null;

const RUN_STATUS_TEXT: Record<string, string> = {
  queued: 'waiting to start',
  running: 'working',
  waiting_approval: 'waiting for an approval',
  waiting_helpers: 'waiting for the agents it started',
  finished: 'finished',
  failed: 'failed',
  stopped: 'stopped',
};

function describeActivity(item: ActivityItemDto): string {
  if (item.type === 'comment') return item.comment!.content;
  if (item.type === 'run') {
    const run = item.run!;
    const changed = run.changedFiles.length ? ` Changed: ${run.changedFiles.join(', ')}.` : '';
    const outcome = run.status === 'failed' ? shownError(run.error ?? '') : (run.summary ?? '');
    return `Agent run, ${RUN_STATUS_TEXT[run.status] ?? run.status}.${outcome ? ` ${outcome}` : ''}${changed}`;
  }
  if (item.restoredFrom) return `Went back to version ${item.restoredFrom}.`;
  if (!item.changes) return `Saved version ${item.version}.`;
  if (!item.changes.length) return 'Created the task.';
  return item.changes
    .map((change) => {
      if (change.field === 'description') return 'description changed';
      const show = (value: unknown) =>
        value === null || value === undefined ? 'none' : typeof value === 'object' && 'name' in value ? nameOf(value as RefDto) : JSON.stringify(value);
      return `${change.field}: ${show(change.from)} → ${show(change.to)}`;
    })
    .join('; ');
}

/**
 * The task tools for one MCP session: one person, one agent, one workspace. Teams and projects
 * can be named the way an agent sees them in paths (Marketing, Spring launch) or by key (MKT).
 * Problems come back as ToolErrors the agent can act on.
 */
export class TaskTools {
  private teamsCache: Promise<TeamRef[]> | null = null;

  /** Hears a task made or changed, for a run's "Done · Undo" line (`action.done`). Set by the MCP controller for runs. */
  onDone: ActionNotice | null = null;

  constructor(
    private readonly tasks: TasksService,
    private readonly projects: ProjectsService,
    private readonly access: TaskAccessService,
    private readonly actor: Actor,
    readonly agent: ActingAgent,
    readonly workspaceId: string,
    /** Each task's link in the app (`url`), so an agent can link the tasks it mentions. */
    private readonly links?: WorkspaceLinksSource,
    /** Task design links, when the design links module serves them. */
    private readonly designLinks?: TaskDesignLinks,
    /** The agent's file token, which get_task's linked designs are checked with. */
    private readonly storage?: () => Promise<StorageSession>,
  ) {}

  private get acting() {
    return { actor: this.actor, agent: this.agent };
  }

  async list(input: ListTasksInput) {
    return this.explain(async () => {
      const team = input.team ? await this.team(input.team) : null;
      const project = input.project ? await this.project(input.project, team) : null;
      const limit = input.limit ?? DEFAULT_LIST_LIMIT;
      const { assignee } = await this.meant({ assignee: input.assignee });
      // The database stops at the limit, and counts the rest.
      const { tasks, total } = await this.tasks.page(
        this.actor,
        this.workspaceId,
        {
          teamId: team?.id,
          projectId: project?.id,
          status: input.status?.length ? input.status.join(',') : undefined,
          // "none" is nobody, as null is where a task is changed.
          assignee: assignee === null ? 'none' : assignee,
          dueBy: input.dueBy,
          q: input.query,
        },
        limit,
      );
      const names = await this.names();
      return {
        tasks: tasks.map((task) => this.summary(task, names)),
        total,
        truncated: total > limit,
      };
    });
  }

  async get(input: { id: string }) {
    return this.explain(async () => {
      const task = await this.tasks.get(this.actor, input.id, this.workspaceId);
      // Only the newest items: only their versions are read and compared.
      const activity = await this.tasks.activity(this.actor, input.id, this.workspaceId, { limit: RECENT_ACTIVITY });
      const designs = task.id ? await this.designLinks?.current?.designPathsOf(this.acting, this.workspaceId, task.id, this.storage) : undefined;
      return {
        ...(await this.detail(task)),
        ...(designs?.length ? { designs } : {}),
        recentActivity: activity.map((item) => ({
          at: item.at,
          by: who(item.by),
          type: item.type,
          text: describeActivity(item),
        })),
      };
    });
  }

  async create(input: CreateTaskInput) {
    return this.explain(async () => {
      const team = await this.team(input.team);
      const project = input.project ? await this.project(input.project, team) : null;
      const { assignee, reviewer } = await this.meant(input);
      const task = await this.tasks.create(this.acting, this.workspaceId, {
        teamId: team.id,
        projectId: project?.id,
        title: input.title,
        description: input.description,
        status: input.status,
        priority: input.priority,
        assignee,
        reviewer,
        labels: input.labels,
        due: input.due,
        design: input.design,
      });
      this.onDone?.(createdTaskNotice(task));
      return this.detail(task);
    });
  }

  async update(input: UpdateTaskInput) {
    return this.explain(async () => {
      const { id, comment, baseVersion, linkDesigns, unlinkDesigns, ...fields } = input;
      // First of all, as a name that fits nobody or two fails the whole call.
      const changes = Object.fromEntries(Object.entries({ ...fields, ...(await this.meant(fields)) }).filter(([, value]) => value !== undefined));
      const relinks = !!(linkDesigns?.length || unlinkDesigns?.length);
      if (!Object.keys(changes).length && !comment && !relinks) {
        throw new ToolError(
          'Nothing to change. Give a status, assignee, priority, title, description, labels, due date, reviewer, design, designs to link or unlink, or a comment.',
        );
      }
      if (relinks) {
        const linker = this.designLinks?.current;
        if (!linker) throw new ToolError('Linking designs isn\'t available on this server.');
        // Checked before anything else is saved: a path that isn't a design fails the whole call.
        await linker.change(this.acting, this.workspaceId, id, linkDesigns ?? [], unlinkDesigns ?? [], this.storage);
      }
      let task: TaskDto | null = null;
      if (Object.keys(changes).length) {
        // The version a "Done · Undo" brings back: the one this change is based on.
        const before = this.onDone ? (baseVersion ?? (await this.tasks.get(this.actor, id, this.workspaceId).then((current) => current.version, () => null))) : null;
        task = await this.tasks.update(
          this.acting,
          id,
          { ...changes, baseVersion },
          this.workspaceId,
        );
        // One moved to where it was already changed nothing, so there is nothing to undo.
        if (task.version !== before) this.onDone?.(updatedTaskNotice(task, Object.keys(changes), typeof changes.status === 'string' ? changes.status : undefined, before));
      }
      // A comment sent with a change comes after that change in the task's activity.
      const added = comment ? await this.tasks.addComment(this.acting, id, comment, this.workspaceId, { after: task?.updatedAt }) : null;
      task ??= await this.tasks.get(this.actor, id, this.workspaceId);
      return { ...(await this.detail(task)), ...(added ? { comment: { id: added.id, createdAt: added.createdAt } } : {}) };
    });
  }

  async next(input: { team?: string; project?: string }) {
    return this.explain(async () => {
      const team = input.team ? await this.team(input.team) : null;
      const project = input.project ? await this.project(input.project, team) : null;
      const task = await this.tasks.next(this.acting, this.workspaceId, { teamId: team?.id, projectId: project?.id });
      if (!task) {
        return {
          task: null,
          you: `agent:${this.agent.id}`,
          message: `Nothing is assigned to you (agent:${this.agent.id}) in To do or In progress, apart from tasks an agent run is already working on. Use list_tasks to find work.`,
        };
      }
      return { task: await this.detail(task), you: `agent:${this.agent.id}` };
    });
  }

  // --- helpers -------------------------------------------------------------------------------

  /**
   * Who the agent means by `assignee` and `reviewer`, as "user:<id>" or "agent:<id>": "me" is this
   * agent, "none" is nobody (null), and what isn't an ID is a member's name (lib/person-name.ts).
   * The workspace's people are read once, and only for a name.
   */
  private async meant(input: { assignee?: string | null; reviewer?: string | null }) {
    const people = once(async () => this.access.people(await this.access.scope(this.actor, this.workspaceId)));
    return {
      assignee: await this.assignee(input.assignee, people),
      reviewer: await this.reviewer(input.reviewer, people),
    };
  }

  private async assignee(value: string | null | undefined, people: () => Promise<NamedPerson[]>): Promise<string | null | undefined> {
    const given = value?.trim();
    if (!given) return value;
    if (/^none$/i.test(given)) return null;
    if (/^me$/i.test(given)) return `agent:${this.agent.id}`;
    return parseRef(given) ? given : this.called(given, await people(), [this.agent, ...AGENTS.filter((agent) => agent.id !== this.agent.id)]);
  }

  /** A person: the agent itself can't review. */
  private async reviewer(value: string | null | undefined, people: () => Promise<NamedPerson[]>): Promise<string | null | undefined> {
    const given = value?.trim();
    if (!given) return value;
    if (/^none$/i.test(given)) return null;
    const id = parseRef(given);
    if (id?.type === 'user') return given;
    if (id || /^me$/i.test(given)) throw new ToolError(`A person reviews, not an agent: name them, or use user:<id>. ${personYouWorkFor(this.person)}`);
    return this.called(given, await people(), []);
  }

  private called(name: string, people: NamedPerson[], agents: ReadonlyArray<{ id: string; name: string }>): string {
    const found = findPerson(name, people, { person: this.person, agents });
    if ('problem' in found) throw new ToolError(found.problem);
    return `user:${found.id}`;
  }

  /** The person this agent works for. */
  private get person(): NamedPerson {
    return { id: this.actor.userId, name: this.actor.name };
  }

  private allTeams(): Promise<TeamRef[]> {
    this.teamsCache ??= this.access.scope(this.actor, this.workspaceId).then((scope) => this.access.reachableTeams(scope));
    return this.teamsCache;
  }

  /** A team by name, key or id. */
  private async team(name: string): Promise<TeamRef> {
    const teams = await this.allTeams();
    const wanted = name.trim().replace(/^\/+|\/+$/g, '').toLowerCase();
    const team = teams.find((t) => t.name.toLowerCase() === wanted || t.key.toLowerCase() === wanted || t.id === name.trim());
    if (!team) {
      const list = teams.map((t) => `${t.name} (${t.key})`).join(', ');
      throw new ToolError(`No team "${name}" that you can use. Teams: ${list}.`);
    }
    return team;
  }

  /** A project by name or id, in `team` when given. */
  private async project(name: string, team: TeamRef | null): Promise<ProjectDto> {
    const projects = await this.projects.list(this.actor, this.workspaceId, team?.id);
    const wanted = name.trim().toLowerCase();
    const found = projects.filter((p) => p.id === name.trim() || p.name.toLowerCase() === wanted);
    if (found.length === 1) return found[0]!;
    if (found.length > 1) throw new ToolError(`More than one project is called "${name}". Give the team too.`);
    const where = team ? ` in ${team.name}` : '';
    const list = projects.map((p) => p.name).join(', ') || 'none yet';
    throw new ToolError(`No project "${name}"${where}. Projects: ${list}.`);
  }

  private async names() {
    const [teams, projects, links] = await Promise.all([
      this.allTeams().then((all) => new Map(all.map((team) => [team.id, team.name]))),
      this.projects.list(this.actor, this.workspaceId).then((all) => new Map(all.map((project) => [project.id, project.name]))),
      linksFrom(this.links),
    ]);
    return { teams, projects, links };
  }

  private summary(task: TaskSummaryDto, names: { teams: Map<string, string>; projects: Map<string, string>; links: WorkspaceLinks | null }) {
    return {
      id: task.id,
      title: task.title,
      status: task.status,
      priority: task.priority,
      assignee: ref(task.assignee),
      ...(task.reviewer ? { reviewer: ref(task.reviewer) } : {}),
      labels: task.labels,
      due: task.due,
      ...(task.design ? { design: task.design } : {}),
      // People set icons; agents only read them (contracts/icons-and-design-links.md).
      ...(task.icon ? { icon: task.icon } : {}),
      // The task whose run started this one's agent (contracts/agent-swarms.md, "Task").
      ...(task.parent ? { parent: task.parent.id } : {}),
      team: task.teamId ? (names.teams.get(task.teamId) ?? null) : null,
      project: task.projectId ? (names.projects.get(task.projectId) ?? null) : null,
      path: task.path,
      ...(task.error ? { error: task.error } : {}),
      ...(task.running ? { running: `${task.running.agentName} for ${shownPerson(task.running.startedFor)}` } : {}),
      // A file without an ID has no task page.
      ...(names.links && task.id ? { url: names.links.task({ id: task.id, title: task.title }) } : {}),
    };
  }

  private async detail(task: TaskDto) {
    const names = await this.names();
    return {
      ...this.summary(task, names),
      version: task.version,
      description: task.description,
      startedBy: ref(task.startedBy),
      createdBy: who(task.createdBy),
      updatedBy: who(task.updatedBy),
      updatedAt: task.updatedAt,
    };
  }

  /** Runs a tool body, turning API errors into messages an agent can act on. */
  private async explain<T>(body: () => Promise<T>): Promise<T> {
    try {
      return await body();
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      if (error.code === 'conflict' && error.details?.current) {
        const current = error.details.current as TaskDto;
        throw new ToolError(
          `Not saved: ${current.id} changed after the version you sent. It is now at version ${current.version} ` +
            `(saved by ${who(current.updatedBy) ?? 'someone'} at ${new Date(current.updatedAt).toISOString()}). ` +
            `Read it with get_task, then try again with baseVersion ${current.version}.`,
        );
      }
      if (error.code === 'not_found' && /^Task /.test(error.message)) {
        throw new ToolError(`${error.message} Use list_tasks to find tasks; IDs look like MKT-12.`);
      }
      throw new ToolError(error.message);
    }
  }
}

/** Makes the task tools for an MCP session. */
@Injectable()
export class TaskToolsFactory {
  constructor(
    private readonly tasks: TasksService,
    private readonly projects: ProjectsService,
    private readonly access: TaskAccessService,
    private readonly designLinks: TaskDesignLinks,
  ) {}

  for(actor: Actor, agent: ActingAgent, workspaceId: string, links?: WorkspaceLinksSource, storage?: () => Promise<StorageSession>): TaskTools {
    if (!isUuid(workspaceId)) throw new ToolError('This session has no workspace.');
    return new TaskTools(this.tasks, this.projects, this.access, actor, agent, workspaceId, links, this.designLinks, storage);
  }
}
