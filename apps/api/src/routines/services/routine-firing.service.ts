import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { AgentSettingsService } from '../../agent-settings/services/agent-settings.service.js';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { ChatMessage } from '../../chats/entities/chat-message.entity.js';
import { Chat } from '../../chats/entities/chat.entity.js';
import { AppError } from '../../common/lib/errors.js';
import { cappedMode } from '../../runs/lib/run-modes.js';
import type { RunBudget } from '../../runs/lib/run-types.js';
import type { RunEndedEvent } from '../../runs/services/run-hooks.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { TaskRunsService } from '../../runs/services/task-runs.service.js';
import { SearchIndexService } from '../../search/services/search-index.service.js';
import type { TaskStatus } from '../../tasks/lib/task-file.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import { User } from '../../users/entities/user.entity.js';
import { RoutineFiring } from '../entities/routine-firing.entity.js';
import { Routine } from '../entities/routine.entity.js';
import {
  ROUTINE_AGENT_ID,
  FAILURES_TO_PAUSE,
  type FiringChange,
  type FiringKind,
  type FiringPayload,
  type FiringStatus,
  type GithubFiring,
  LIMITS,
  type PausedReason,
  type SkipReason,
} from '../lib/routine-types.js';
import { routineInstruction, type FiringContext, firingSummary, renderTemplate, taskTitle, whatFiredIt } from '../lib/trigger-text.js';
import { isAtOrInside } from '../../github/lib/mount-paths.js';
import { RoutineFoldersService, type FolderRef } from './routine-folders.service.js';
import { RoutineNoticesService } from './routine-notices.service.js';
import { actorFor, RoutinesService, lockRoutine } from './routines.service.js';

/** A firing to record: what fired, and when. */
export interface NewFiring {
  routine: Pick<Routine, 'id' | 'workspaceId' | 'name'>;
  kind: FiringKind;
  triggerId: string | null;
  receivedAt: Date;
  scheduledFor?: Date | null;
  cron?: string | null;
  timeZone?: string | null;
  changes?: FiringChange[] | null;
  total?: number | null;
  payload?: FiringPayload | null;
  byUserId?: string | null;
  byName?: string | null;
  /** The folder's path, for an event's summary. */
  folderPath?: string;
  /** Record it as already skipped (missed slots). */
  skipped?: SkipReason;
  /** For a GitHub trigger: the event, its pull request and task (`payload` holds a comment's text). */
  github?: GithubFiring | null;
}

/** What became of a firing. */
interface Outcome {
  status: Exclude<FiringStatus, 'starting'>;
  reason?: SkipReason | null;
  error?: string | null;
  runId?: string | null;
}

/** A firing that can't start yet, for a reason the firing records. */
class Skip extends Error {
  constructor(
    readonly reason: SkipReason,
    message = '',
  ) {
    super(message);
  }
}

/** The firing's slot of the RoutineFiring row as the agent's text needs it. */
function contextOf(firing: RoutineFiring, routine: Routine, byName: string | null): FiringContext {
  const schedule = firing.triggerId ? routine.triggers.find((trigger) => trigger.id === firing.triggerId && trigger.kind === 'schedule') : undefined;
  return {
    kind: firing.triggerKind,
    routineName: routine.name,
    receivedAt: firing.receivedAt,
    scheduledFor: firing.scheduledFor,
    cron: schedule?.kind === 'schedule' ? schedule.cron : null,
    timeZone: schedule?.kind === 'schedule' ? schedule.timeZone : null,
    changes: firing.changes,
    total: firing.total,
    by: byName,
    payload: firing.payload,
    github: firing.github,
  };
}

/**
 * Firing routines (contracts/routines.md): recording a firing, then, one firing of a
 * routine at a time, the checks and the run, which acts for the owner as any run they start.
 * Also counts how its runs end, and pauses one that fails three times in a row.
 */
@Injectable()
export class RoutineFiringService implements OnModuleInit {
  private readonly logger = new Logger(RoutineFiringService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly runs: RunsService,
    private readonly taskRuns: TaskRunsService,
    private readonly tasks: TasksService,
    private readonly settings: AgentSettingsService,
    private readonly folders: RoutineFoldersService,
    private readonly notices: RoutineNoticesService,
    private readonly routines: RoutinesService,
    private readonly searchIndex: SearchIndexService,
  ) {}

  onModuleInit(): void {
    this.runs.onRunEnded((event) => this.runEnded(event));
  }

  // --- recording -------------------------------------------------------------------------------

  /**
   * Records a firing, `starting` unless it is `skipped`. A schedule's slot is recorded once:
   * null when it was already (another instance got there first).
   */
  async record(input: NewFiring, manager: EntityManager = this.dataSource.manager): Promise<string | null> {
    const ctx: FiringContext = {
      kind: input.kind,
      routineName: input.routine.name,
      receivedAt: input.receivedAt,
      scheduledFor: input.scheduledFor ?? null,
      cron: input.cron ?? null,
      timeZone: input.timeZone ?? null,
      changes: input.changes ?? null,
      total: input.total ?? null,
      by: input.byName ?? null,
      payload: input.payload ?? null,
      github: input.github ?? null,
    };
    const rows: Array<{ id: string }> = await manager.query(
      `INSERT INTO "routine_firings" ("routine_id", "workspace_id", "trigger_id", "trigger_kind", "scheduled_for", "received_at",
         "status", "reason", "summary", "changes", "total", "payload", "by_user_id", "github", "created_at")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, clock_timestamp())
       ON CONFLICT ("routine_id", "trigger_id", "scheduled_for") DO NOTHING
       RETURNING "id"`,
      [
        input.routine.id,
        input.routine.workspaceId,
        input.triggerId,
        input.kind,
        input.scheduledFor ?? null,
        input.receivedAt,
        input.skipped ? 'skipped' : 'starting',
        input.skipped ?? null,
        firingSummary(ctx, input.folderPath ?? ''),
        input.changes ? JSON.stringify(input.changes) : null,
        input.total ?? null,
        input.payload ? JSON.stringify(input.payload) : null,
        input.byUserId ?? null,
        input.github ? JSON.stringify(input.github) : null,
      ],
    );
    if (rows[0]) await this.prune(input.routine.id, manager);
    return rows[0]?.id ?? null;
  }

  /** Keeps a routine's newest LIMITS.firingsKept firings. */
  private async prune(routineId: string, manager: EntityManager): Promise<void> {
    await manager.query(
      `DELETE FROM "routine_firings" WHERE "id" IN (
         SELECT "id" FROM "routine_firings" WHERE "routine_id" = $1 ORDER BY "created_at" DESC, "id" DESC OFFSET $2)`,
      [routineId, LIMITS.firingsKept],
    );
  }

  /** Records a firing and starts it at once: webhooks and run now. */
  async fire(input: NewFiring): Promise<RoutineFiring | null> {
    const id = await this.record(input);
    return id ? this.start(id) : null;
  }

  // --- starting --------------------------------------------------------------------------------

  /**
   * Starts a recorded firing, if it is still `starting`. Firings of one routine take turns on
   * its advisory lock, so the daily limit and "still running" hold however many come at once.
   * The run is made, saved and queued before the lock goes.
   */
  async start(firingId: string): Promise<RoutineFiring | null> {
    return this.dataSource.transaction(async (tx) => {
      const pending = await tx.findOneBy(RoutineFiring, { id: firingId });
      if (!pending) return null;
      await lockRoutine(tx, pending.routineId);
      const firing = await tx.findOneBy(RoutineFiring, { id: firingId });
      const routine = await tx.findOneBy(Routine, { id: pending.routineId });
      if (!firing || !routine || firing.status !== 'starting') return firing;
      let outcome: Outcome;
      try {
        const runId = await this.startRun(tx, routine, firing);
        outcome = { status: 'started', runId };
      } catch (error) {
        outcome = await this.outcomeOf(error, firing.id);
      }
      await tx.update(
        RoutineFiring,
        { id: firing.id, status: 'starting' },
        { status: outcome.status, reason: outcome.reason ?? null, error: outcome.error ?? null, runId: outcome.runId ?? null },
      );
      if (outcome.status === 'failed_to_start') await this.countFailure(tx, routine.id, outcome.error ?? null);
      return tx.findOneBy(RoutineFiring, { id: firing.id });
    });
  }

  /** A failed start: skipped for a reason, or failed with the API's words. */
  private async outcomeOf(error: unknown, firingId: string): Promise<Outcome> {
    if (error instanceof Skip) return { status: 'skipped', reason: error.reason, error: error.message || null };
    if (error instanceof AppError && error.code === 'budget_spent') return { status: 'skipped', reason: 'budget_spent', error: error.message };
    // A run that was made but couldn't be queued failed already; the firing names it.
    const rows: Array<{ id: string }> = await this.dataSource.query(`SELECT "id" FROM "runs" WHERE "firing_id" = $1 LIMIT 1`, [firingId]);
    if (error instanceof AppError) return { status: 'failed_to_start', error: error.message, runId: rows[0]?.id ?? null };
    this.logger.error(`Firing ${firingId} could not start: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    return { status: 'failed_to_start', error: 'Something went wrong while starting the run.', runId: rows[0]?.id ?? null };
  }

  /** The checks, in order, then the run. Returns the run's id; throws Skip or the start's error. */
  private async startRun(tx: EntityManager, routine: Routine, firing: RoutineFiring): Promise<string> {
    if (routine.state === 'paused' && firing.triggerKind !== 'manual') throw new Skip('paused');
    const owner = await tx.findOneBy(User, { id: routine.ownerId });
    const reach = await this.folders.reach(routine.workspaceId, routine.ownerId, tx);
    const ownerName = owner ? displayName(owner) : 'Its owner';
    if (!owner || !reach.role) {
      await this.pause(tx, routine, 'owner_left', `Paused: ${ownerName} left the workspace. Take it over to keep it running, or delete it.`);
      throw new Skip('lost_access', `${ownerName} is no longer a member of the workspace.`);
    }
    const folder = await this.folders.folder(routine.workspaceId, routine.teamId, routine.projectId);
    if (!folder) {
      await this.pause(tx, routine, 'lost_access', "Paused: the routine's project folder is gone. Move it to another folder, then resume it.");
      throw new Skip('lost_access', "The routine's folder is gone.");
    }
    if (!this.folders.canRead(reach, routine.teamId)) {
      await this.pause(tx, routine, 'lost_access', `Paused: ${ownerName} can no longer open ${folder.path}.`);
      throw new Skip('lost_access', `${ownerName} can no longer open ${folder.path}.`);
    }
    const busy: unknown[] = await tx.query(
      `SELECT 1 FROM "runs" WHERE "routine_id" = $1 AND "status" IN ('queued', 'running', 'waiting_approval')
       UNION ALL SELECT 1 FROM "runs" WHERE $2::uuid IS NOT NULL AND "chat_id" = $2 AND "status" IN ('queued', 'running', 'waiting_approval')
       LIMIT 1`,
      [routine.id, routine.action.kind === 'chat' ? routine.chatId : null],
    );
    if (busy.length) throw new Skip('still_running');
    const today: Array<{ count: number }> = await tx.query(
      `SELECT count(*)::int AS "count" FROM "runs"
       WHERE "routine_id" = $1 AND "created_at" >= (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')`,
      [routine.id],
    );
    if ((today[0]?.count ?? 0) >= routine.maxRunsPerDay) throw new Skip('daily_limit');

    const settings = await this.settings.resolved(routine.workspaceId);
    const mode = cappedMode(routine.mode, settings.maxRunMode);
    // Merged over the workspace's default and cut to the owner's role cap now (contracts/spend.md).
    const cap = settings.runBudgetCaps[reach.role];
    const budget: Partial<RunBudget> = {
      ...(routine.budget.maxCostCents !== null ? { maxCostCents: Math.min(routine.budget.maxCostCents, cap) } : {}),
      ...(routine.budget.maxMinutes !== null ? { maxMinutes: routine.budget.maxMinutes } : {}),
    };
    const actor = actorFor(owner, routine.workspaceId);
    const byName = firing.byUserId ? (firing.byUserId === owner.id ? ownerName : await this.nameOf(firing.byUserId)) : null;
    const ctx = contextOf(firing, routine, byName);
    const origin = { routineId: routine.id, firingId: firing.id };
    // A GitHub trigger follows up on its pull request's task, whatever the action (contracts/routines.md, "GitHub").
    if (firing.triggerKind === 'github') return this.startFollowUp(routine, actor, folder, firing, ctx, { mode, budget, origin });
    return routine.action.kind === 'chat'
      ? this.startChat(tx, routine, actor, ctx, { mode, budget, origin })
      : this.startTask(routine, actor, folder, ctx, { mode, budget, origin });
  }

  /**
   * A GitHub trigger's run: a follow-up task run on the pull request's task, as the owner, so it
   * pushes to the task's branch. Skipped while a run is on the task, and when the task left the
   * routine's folder.
   */
  private async startFollowUp(
    routine: Routine,
    owner: Actor,
    folder: FolderRef,
    firing: RoutineFiring,
    ctx: FiringContext,
    options: { mode: Routine['mode']; budget: Partial<RunBudget>; origin: { routineId: string; firingId: string } },
  ): Promise<string> {
    const taskId = firing.github?.taskId;
    if (!taskId) throw new AppError('invalid', 'This GitHub firing names no task.', 400);
    const where = await this.tasks.folderOf(routine.workspaceId, taskId);
    if (!where || where.rootId !== folder.rootId || !isAtOrInside(where.path, folder.path)) {
      throw new Skip('lost_access', `${taskId} is no longer in ${folder.path}.`);
    }
    if (await this.runs.activeOnTask(routine.workspaceId, taskId)) throw new Skip('still_running');
    const run = await this.taskRuns.start(
      owner,
      taskId,
      { agent: routine.agent.id, model: routine.agent.model, budget: options.budget, mode: options.mode, ...(routine.agent.where ? { where: routine.agent.where } : {}) },
      routine.workspaceId,
      {
        routine: options.origin,
        extraInstruction: `The routine ${JSON.stringify(routine.name)} started this follow-up on the task's pull request, and asks:\n\n${routine.instruction.trim()}\n\n${whatFiredIt(ctx)}`,
      },
    );
    return run.id;
  }

  private async nameOf(userId: string): Promise<string | null> {
    const user = await this.dataSource.manager.findOneBy(User, { id: userId });
    return user ? displayName(user) : null;
  }

  /**
   * A chat action: a message from the routine for its owner in the routine's chat, and the
   * run that answers it. Saved in a transaction of its own, then queued.
   */
  private async startChat(
    tx: EntityManager,
    routine: Routine,
    owner: Actor,
    ctx: FiringContext,
    options: { mode: Routine['mode']; budget: Partial<RunBudget>; origin: { routineId: string; firingId: string } },
  ): Promise<string> {
    // The owner's chat; a new one when it was deleted, or isn't theirs.
    let chatId = routine.chatId;
    if (!(await this.routines.ownChat(tx, chatId, owner.userId))) {
      chatId = await this.dataSource.transaction((chatTx) => this.routines.newChat(chatTx, routine.workspaceId, owner.userId, routine.name, routine.agent.id));
      await tx.update(Routine, { id: routine.id }, { chatId });
      this.searchIndex.chatChanged(chatId);
    }
    const content = routineInstruction(routine.instruction, ctx);
    const { message, run } = await this.dataSource.transaction(async (chatTx) => {
      // Messages in one chat take turns, as people's do: one run at a time per chat.
      await chatTx.findOne(Chat, { where: { id: chatId! }, lock: { mode: 'pessimistic_write' } });
      if (await this.runs.activeInChat(chatId!, chatTx)) throw new Skip('still_running');
      const saved = await chatTx.save(
        chatTx.create(ChatMessage, {
          chatId: chatId!,
          role: 'user',
          content,
          attachments: [],
          authorUserId: owner.userId,
          authorName: displayName(owner),
          authorAgent: { id: ROUTINE_AGENT_ID, name: routine.name },
        }),
      );
      const created = await this.runs.create(
        {
          workspaceId: routine.workspaceId,
          kind: 'chat',
          startedBy: owner,
          instruction: content,
          agent: routine.agent.id,
          model: routine.agent.model,
          where: routine.agent.where ?? null,
          budget: options.budget,
          mode: options.mode,
          chatId: chatId!,
          messageId: saved.id,
          routine: options.origin,
        },
        chatTx,
      );
      await chatTx.update(ChatMessage, { id: saved.id }, { runId: created.id });
      await chatTx.update(Chat, { id: chatId! }, { updatedAt: () => 'now()', agentId: routine.agent.id });
      return { message: saved, run: created };
    });
    this.searchIndex.messagePosted(message.id);
    // When Redis is down the run fails at once and this throws: the firing fails to start, naming the run.
    await this.runs.enqueue(run);
    return run.id;
  }

  /**
   * A task action: a task on the folder's board, made as "<routine> for <owner>", then a task
   * run on it. Whether a run can start (its agent, mode, cap, prices and budgets) is checked
   * first, so a spent budget leaves no task behind.
   */
  private async startTask(
    routine: Routine,
    owner: Actor,
    folder: FolderRef,
    ctx: FiringContext,
    options: { mode: Routine['mode']; budget: Partial<RunBudget>; origin: { routineId: string; firingId: string } },
  ): Promise<string> {
    if (routine.action.kind !== 'task') throw new Error('Not a task action.');
    const action = routine.action;
    await this.runs.prepare({
      workspaceId: routine.workspaceId,
      kind: 'task',
      startedBy: owner,
      instruction: routine.instruction,
      agent: routine.agent.id,
      model: routine.agent.model,
      where: routine.agent.where ?? null,
      budget: options.budget,
      mode: options.mode,
      chargeTeamId: folder.teamId,
    });
    const task = await this.tasks.create({ actor: owner, agent: { id: ROUTINE_AGENT_ID, name: routine.name } }, routine.workspaceId, {
      teamId: folder.teamId,
      ...(folder.projectId ? { projectId: folder.projectId } : {}),
      title: taskTitle(action.title, ctx),
      description: renderTemplate(action.description, ctx),
      status: action.status as TaskStatus,
    });
    const run = await this.taskRuns.start(
      owner,
      task.id!,
      { agent: routine.agent.id, model: routine.agent.model, budget: options.budget, mode: options.mode, ...(routine.agent.where ? { where: routine.agent.where } : {}) },
      routine.workspaceId,
      {
        routine: options.origin,
        extraInstruction: `The routine ${JSON.stringify(routine.name)} made this task, and asks:\n\n${routine.instruction.trim()}\n\n${whatFiredIt(ctx)}`,
      },
    );
    return run.id;
  }

  // --- pausing and failures --------------------------------------------------------------------

  /**
   * Pauses a routine for a reason other than `manual`, with its Inbox item. A routine
   * whose owner left is paused for that even when it was paused already.
   */
  async pause(manager: EntityManager, routine: Pick<Routine, 'id' | 'workspaceId' | 'ownerId'>, reason: Exclude<PausedReason, 'manual'>, message: string): Promise<boolean> {
    const rows: Array<{ id: string }> = await manager.query(
      `UPDATE "routines" SET "state" = 'paused', "paused_reason" = $2, "paused_at" = now(), "paused_by" = NULL, "updated_at" = now()
       WHERE "id" = $1 AND ("state" = 'active' OR ($2 = 'owner_left' AND "paused_reason" IS DISTINCT FROM 'owner_left'))
       RETURNING "id"`,
      [routine.id, reason],
    ).then((result: unknown[]) => (Array.isArray(result[0]) ? (result[0] as Array<{ id: string }>) : (result as Array<{ id: string }>)));
    if (!rows.length) return false;
    await this.notices.add(
      { workspaceId: routine.workspaceId, routineId: routine.id, reason, message, recipients: [reason === 'owner_left' ? null : routine.ownerId] },
      manager,
    );
    return true;
  }

  /** One more firing in a row that failed; the third pauses the routine. */
  private async countFailure(manager: EntityManager, routineId: string, lastError: string | null): Promise<void> {
    const rows: Array<{ consecutive_failures: number; state: string; workspace_id: string; owner_id: string }> = await manager
      .query(
        `UPDATE "routines" SET "consecutive_failures" = "consecutive_failures" + 1 WHERE "id" = $1
         RETURNING "consecutive_failures", "state", "workspace_id", "owner_id"`,
        [routineId],
      )
      .then((result: unknown[]) => (Array.isArray(result[0]) ? (result[0] as never) : (result as never)));
    const row = rows[0];
    if (!row || row.state !== 'active' || row.consecutive_failures < FAILURES_TO_PAUSE) return;
    const said = lastError ? ` The last one said: ${lastError.length > 300 ? `${lastError.slice(0, 300)}…` : lastError}` : '';
    await this.pause(
      manager,
      { id: routineId, workspaceId: row.workspace_id, ownerId: row.owner_id },
      'failures',
      `Paused after ${FAILURES_TO_PAUSE} failed runs in a row.${said}`,
    );
  }

  /**
   * How a routine's run ended, counted once per run (the listener can be called again): a
   * finished run starts the count of failures over, a failed one adds to it, a stopped one
   * changes nothing.
   */
  private async runEnded(event: RunEndedEvent): Promise<void> {
    const runs: Array<{ routine_id: string | null; firing_id: string | null; error: string | null }> = await this.dataSource.query(
      `SELECT "routine_id", "firing_id", "error" FROM "runs" WHERE "id" = $1`,
      [event.runId],
    );
    const run = runs[0];
    if (!run?.routine_id || !run.firing_id) return;
    await this.dataSource.transaction(async (tx) => {
      await lockRoutine(tx, run.routine_id!);
      const marked: unknown[] = await tx
        .query(`UPDATE "routine_firings" SET "run_status" = $2 WHERE "id" = $1 AND "run_status" IS NULL RETURNING "id"`, [run.firing_id, event.status])
        .then((result: unknown[]) => (Array.isArray(result[0]) ? (result[0] as unknown[]) : result));
      if (!marked.length) return;
      if (event.status === 'finished') {
        await tx.query(`UPDATE "routines" SET "consecutive_failures" = 0 WHERE "id" = $1`, [run.routine_id]);
      } else if (event.status === 'failed') {
        await this.countFailure(tx, run.routine_id!, run.error ?? event.summary);
      }
    });
  }
}
