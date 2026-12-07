import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DataSource, In, type Repository } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { CLOUD_NAME } from '../../run-locations/services/places.service.js';
import { RunLocationsService } from '../../run-locations/services/run-locations.service.js';
import { taskRunsHiddenFrom } from '../../sharing/lib/plugin-uses.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import { User } from '../../users/entities/user.entity.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { ActiveRunDto } from '../dto/active-runs.dto.js';
import { Run } from '../entities/run.entity.js';
import { type ActiveRunHelpers, type ChatReadAccess, helperCounts, opensRun, type RunAccessFacts, type RunViewer, stopsRun, toActiveRun } from '../lib/active-runs.js';
import { GOING_RUN_STATUSES } from '../lib/run-types.js';
import { notInDeletedChat } from '../../chats/lib/deleted-chats.js';

/** The newest active runs read before access is checked, and the most the list returns. */
const SCAN = 300;
const LIMIT = 100;

/**
 * The runs still going that a person can open (the web app's "Running" list): their own, their
 * chats' (shared ones included), their teams' task runs (every task run for owners and admins),
 * and routine runs among those, leads waiting for the agents they started included, each lead
 * with how many of its agents are going. Access is `RunsService.findForActor`'s, read in bulk;
 * someone else's chat or fix run that an owner or admin can only see exists is left out.
 */
@Injectable()
export class ActiveRunsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(Run) private readonly runs: Repository<Run>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly access: WorkspaceAccessService,
    private readonly tasks: TasksService,
    private readonly runLocations: RunLocationsService,
  ) {}

  async list(actor: Actor, workspaceId: string): Promise<ActiveRunDto[]> {
    const membership = await this.access.membership(actor, workspaceId);
    const viewer: RunViewer = { userId: actor.userId, role: membership.role };

    // Only runs the caller might open: their own, task runs, and runs in chats they read.
    const candidates = await this.runs
      .createQueryBuilder('r')
      .where('r.workspaceId = :workspaceId AND r.status IN (:...statuses)', { workspaceId, statuses: [...GOING_RUN_STATUSES] })
      .andWhere(
        `(r.startedBy = :userId OR (r.kind = 'task' AND r.taskId IS NOT NULL) OR r.chat_id IN (
           SELECT c."id" FROM "chats" c WHERE c."workspace_id" = :workspaceId AND c."created_by" = :userId
           UNION SELECT m."chat_id" FROM "chat_members" m WHERE m."user_id" = :userId))`,
        { userId: actor.userId },
      )
      // A deleted chat's runs are stopped as it is deleted, and nobody opens them (contracts/product-api.md, "Pin, archive and delete").
      .andWhere(notInDeletedChat('r.chat_id'))
      .orderBy('r.createdAt', 'DESC')
      .addOrderBy('r.id', 'DESC')
      .take(SCAN)
      .getMany();
    if (!candidates.length) return [];

    const chats = await this.chatsOf(candidates, actor.userId);
    const reach = await this.taskReach(actor, workspaceId, viewer, candidates);
    const factsOf = (run: Run): RunAccessFacts => ({
      chatAccess: run.chatId ? (chats.get(run.chatId)?.access ?? null) : null,
      reachesTask: run.taskId ? reach.has(run.taskId) : false,
    });
    const visible = candidates.filter((run) => opensRun(run, viewer, factsOf(run))).slice(0, LIMIT);
    if (!visible.length) return [];

    const ids = visible.map((run) => run.id);
    const [names, taskTitles, routineNames, approvals, steps, placed, hidden, helpers] = await Promise.all([
      this.namesOf(visible, actor),
      this.taskTitles(workspaceId, visible),
      this.routineNames(workspaceId, visible),
      this.approvalsFor(ids, actor.userId),
      this.newestSteps(ids),
      this.runLocations.fieldsFor(visible),
      taskRunsHiddenFrom((sql, params) => this.dataSource.query(sql, params), actor.userId, visible),
      this.helpersOf(ids),
    ]);

    return visible.map((run) => {
      const fields = placed.get(run.id);
      return toActiveRun(
        { ...run, usage: run.usage ?? null },
        {
          viewerId: actor.userId,
          startedByName: names.get(run.startedBy) ?? '',
          chatTitle: run.chatId ? (chats.get(run.chatId)?.title ?? null) : null,
          taskTitle: run.taskId ? (taskTitles.get(run.taskId) ?? null) : null,
          routineName: run.routineId ? (routineNames.get(run.routineId) ?? null) : null,
          approvalForViewer: approvals.get(run.id) ?? null,
          waitsForPlace: !!fields?.waiting,
          location: fields?.location ?? null,
          step: steps.get(run.id) ?? null,
          // A shared chat's steps can name folders the reader can't open: those come masked, through its events.
          showsSteps: run.startedBy === actor.userId || (run.kind === 'task' && !hidden.has(run.id)),
          canStop: stopsRun(run, viewer, factsOf(run)),
          helpers: helpers.get(run.id) ?? null,
        },
        CLOUD_NAME,
      );
    });
  }

  /** The runs' chats: each one's title and the caller's access (`ChatReadersService.accessOf`, in bulk). */
  private async chatsOf(runs: Run[], userId: string): Promise<Map<string, { title: string | null; access: ChatReadAccess | null }>> {
    const chatIds = [...new Set(runs.map((run) => run.chatId).filter((id): id is string => !!id))];
    if (!chatIds.length) return new Map();
    const rows: Array<{ id: string; title: string | null; created_by: string; access: 'reply' | 'view' | null }> = await this.dataSource.query(
      `SELECT c."id", c."title", c."created_by", m."access" FROM "chats" c
         LEFT JOIN "chat_members" m ON m."chat_id" = c."id" AND m."user_id" = $2
        WHERE c."id" = ANY($1::uuid[])`,
      [chatIds, userId],
    );
    return new Map(rows.map((row) => [row.id, { title: row.title, access: row.created_by === userId ? 'owner' : (row.access ?? null) }]));
  }

  /** The task runs' tasks a member reaches (`TasksService.canSeeRuns`); owners and admins reach every one. */
  private async taskReach(actor: Actor, workspaceId: string, viewer: RunViewer, runs: Run[]): Promise<Set<string>> {
    if (viewer.role !== 'member') return new Set();
    const taskIds = [...new Set(runs.filter((run) => run.kind === 'task' && run.taskId && run.startedBy !== actor.userId).map((run) => run.taskId!))];
    const reached = await Promise.all(taskIds.map(async (taskId) => ((await this.tasks.canSeeRuns(actor, workspaceId, taskId)) ? taskId : null)));
    return new Set(reached.filter((taskId): taskId is string => taskId !== null));
  }

  /** Display names of the people the runs act for. */
  private async namesOf(runs: Run[], actor: Actor): Promise<Map<string, string>> {
    const others = [...new Set(runs.map((run) => run.startedBy))].filter((userId) => userId !== actor.userId);
    const users = others.length ? await this.users.findBy({ id: In(others) }) : [];
    return new Map<string, string>([[actor.userId, displayName(actor)], ...users.map((user) => [user.id, displayName(user)] as [string, string])]);
  }

  /** The tasks' titles, from the file that owns each readable ID (a copy claiming it elsewhere doesn't count). */
  private async taskTitles(workspaceId: string, runs: Run[]): Promise<Map<string, string>> {
    const taskIds = [...new Set(runs.map((run) => run.taskId).filter((id): id is string => !!id))];
    if (!taskIds.length) return new Map();
    const rows: Array<{ task_id: string; title: string }> = await this.dataSource.query(
      `SELECT ti."task_id", own."title" FROM "task_ids" ti
         JOIN LATERAL (
           SELECT o."title" FROM "task_index" o
            WHERE o."workspace_id" = ti."workspace_id" AND o."task_id" = ti."task_id" AND o."root_id" = ti."root_id"
            ORDER BY (o."node_id" = ti."node_id") DESC NULLS LAST, o."id_claimed_at" NULLS LAST, o."node_id"
            LIMIT 1
         ) own ON true
        WHERE ti."workspace_id" = $1 AND ti."task_id" = ANY($2::text[])`,
      [workspaceId, taskIds],
    );
    return new Map(rows.map((row) => [row.task_id, row.title]));
  }

  private async routineNames(workspaceId: string, runs: Run[]): Promise<Map<string, string>> {
    const routineIds = [...new Set(runs.map((run) => run.routineId).filter((id): id is string => !!id))];
    if (!routineIds.length) return new Map();
    const rows: Array<{ id: string; name: string }> = await this.dataSource.query(
      `SELECT "id", "name" FROM "routines" WHERE "workspace_id" = $1 AND "id" = ANY($2::uuid[])`,
      [workspaceId, routineIds],
    );
    return new Map(rows.map((row) => [row.id, row.name]));
  }

  /** The newest card on each run that waits for this person's answer, by its title. */
  private async approvalsFor(runIds: string[], userId: string): Promise<Map<string, string>> {
    const rows: Array<{ run_id: string; title: string }> = await this.dataSource.query(
      `SELECT DISTINCT ON ("run_id") "run_id", "title" FROM "approvals"
        WHERE "run_id" = ANY($1::uuid[]) AND "requested_for" = $2 AND "status" = 'pending' AND ("expires_at" IS NULL OR "expires_at" > now())
        ORDER BY "run_id", "created_at" DESC`,
      [runIds, userId],
    );
    return new Map(rows.map((row) => [row.run_id, row.title]));
  }

  /**
   * The agents each lead started (contracts/agent-swarms.md, "Run"): how many are going (waiting
   * for a place, starting, working or needing their person) and in all, by the lead's run.
   */
  private async helpersOf(runIds: string[]): Promise<Map<string, ActiveRunHelpers>> {
    const rows: Array<{ run_id: string; total: number; going: number }> = await this.dataSource.query(
      `SELECT s."lead_run_id" AS "run_id", count(h."id")::int AS "total",
         (count(h."id") FILTER (WHERE h."state" NOT IN ('finished', 'failed', 'stopped')))::int AS "going"
       FROM "swarms" s JOIN "swarm_helpers" h ON h."swarm_id" = s."id"
       WHERE s."lead_run_id" = ANY($1::uuid[]) GROUP BY s."lead_run_id"`,
      [runIds],
    );
    return helperCounts(rows);
  }

  /** Each run's newest `step.started` event. */
  private async newestSteps(runIds: string[]): Promise<Map<string, Record<string, unknown>>> {
    const rows: Array<{ run_id: string; data: Record<string, unknown> }> = await this.dataSource.query(
      `SELECT DISTINCT ON ("run_id") "run_id", "data" FROM "run_events"
        WHERE "run_id" = ANY($1::uuid[]) AND "type" = 'step.started'
        ORDER BY "run_id", "seq" DESC`,
      [runIds],
    );
    return new Map(rows.map((row) => [row.run_id, row.data]));
  }
}
