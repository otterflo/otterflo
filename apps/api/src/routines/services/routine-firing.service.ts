import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { AgentSettingsService } from '../../agent-settings/services/agent-settings.service.js';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { ChatMessage } from '../../chats/entities/chat-message.entity.js';
import { Chat } from '../../chats/entities/chat.entity.js';
import { AppError, unavailable } from '../../common/lib/errors.js';
import { cappedMode } from '../../runs/lib/run-modes.js';
import type { RunBudget } from '../../runs/lib/run-types.js';
import type { RunEndedEvent } from '../../runs/services/run-hooks.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { TaskRunsService } from '../../runs/services/task-runs.service.js';
import { SearchIndexService } from '../../search/services/search-index.service.js';
import { readerFor } from '../../sharing/lib/hidden-parts.js';
import type { TaskStatus } from '../../tasks/lib/task-file.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import { User } from '../../users/entities/user.entity.js';
import { RoutineFiring } from '../entities/routine-firing.entity.js';
import { Routine } from '../entities/routine.entity.js';
import { OF_THE_FOLDER } from '../lib/fired-in.js';
import { lockRoutine } from '../lib/routine-lock.js';
import {
  ROUTINE_AGENT_ID,
  FAILURES_TO_PAUSE,
  type FiringChange,
  type FiringKind,
  type FiringPayload,
  type FiringPlugin,
  type FiringStatus,
  type GithubFiring,
  GOING_RUN_SQL,
  LIMITS,
  type NoticeReason,
  type SkipReason,
} from '../lib/routine-types.js';
import { BY_OTTERFLO, recordVersion } from '../lib/routine-versions.js';
import { routineInstruction, type FiringContext, firingContext, firingSummary, renderTemplate, taskTitle, whatFiredIt } from '../lib/trigger-text.js';
import { CHAT_BUSY, CHAT_WAIT_MS, waitsUntil } from '../lib/waiting-starts.js';
import { isAtOrInside } from '../../github/lib/mount-paths.js';
import { RoutineFoldersService, type FolderRef } from './routine-folders.service.js';
import { RoutineNoticesService } from './routine-notices.service.js';
import { RunStreamsService } from '../../runs/services/run-streams.service.js';
import { RoutineListeningService } from './routine-listening.service.js';
import { RoutineLaneRunsService } from './routine-lane-runs.service.js';
import { RoutinePluginsService } from './routine-plugins.service.js';
import { actorFor, RoutinesService } from './routines.service.js';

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
  /** For a plugin trigger: its events, what Otterflo read of them and why they matched. */
  plugin?: FiringPlugin | null;
  /** Record it as already failed to start, with this reason (a plugin event that couldn't be checked). */
  failed?: string;
}

/** What became of a firing. */
interface Outcome {
  status: Exclude<FiringStatus, 'starting'>;
  reason?: SkipReason | null;
  error?: string | null;
  runId?: string | null;
  /** Skipped for now: until when it is tried again. */
  retryUntil?: Date | null;
}

/** The routine's chat was deleted between the check and its lock. */
class ChatGone extends Error {}

/** A firing that can't start yet, for a reason the firing records. */
class Skip extends Error {
  constructor(
    readonly reason: SkipReason,
    message = '',
  ) {
    super(message);
  }
}

/** Someone else's run is going in the routine's chat: the start waits for it (contracts/routines.md, "A start that waits for its chat"). */
class ChatBusy extends Skip {
  constructor() {
    super('still_running', CHAT_BUSY);
  }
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
    private readonly streams: RunStreamsService,
    private readonly listening: RoutineListeningService,
    private readonly laneRuns: RoutineLaneRunsService,
    private readonly plugins: RoutinePluginsService,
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
      plugin: input.plugin ?? null,
    };
    const rows: Array<{ id: string }> = await manager.query(
      `INSERT INTO "routine_firings" ("routine_id", "workspace_id", "trigger_id", "trigger_kind", "scheduled_for", "received_at",
         "status", "reason", "summary", "changes", "total", "payload", "by_user_id", "github", "plugin", "error", "created_at")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, clock_timestamp())
       ON CONFLICT ("routine_id", "trigger_id", "scheduled_for") DO NOTHING
       RETURNING "id"`,
      [
        input.routine.id,
        input.routine.workspaceId,
        input.triggerId,
        input.kind,
        input.scheduledFor ?? null,
        input.receivedAt,
        input.failed ? 'failed_to_start' : input.skipped ? 'skipped' : 'starting',
        input.failed ? null : (input.skipped ?? null),
        firingSummary(ctx, input.folderPath ?? ''),
        input.changes ? JSON.stringify(input.changes) : null,
        input.total ?? null,
        input.payload ? JSON.stringify(input.payload) : null,
        input.byUserId ?? null,
        input.github ? JSON.stringify(input.github) : null,
        input.plugin ? JSON.stringify(input.plugin) : null,
        input.failed ?? null,
      ],
    );
    if (rows[0]) await this.prune(input.routine.id, manager);
    // A firing that failed before any run counts toward the three that pause the routine.
    if (rows[0] && input.failed) {
      await this.dataSource.transaction(async (tx) => {
        await lockRoutine(tx, input.routine.id);
        await this.countFailure(tx, input.routine.id, input.failed!);
      });
    }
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
  start(firingId: string, now: Date = new Date()): Promise<RoutineFiring | null> {
    return this.inTurn(firingId, async (tx, routine, firing) => {
      if (firing.status === 'starting') await this.settle(tx, routine, firing, await this.tryStart(tx, routine, firing, now));
    });
  }

  /**
   * Tries a start that waits for its routine's chat again, from its skipped row as it is: of several
   * servers the first one starts it, and nothing is lost when that one stops in the middle. Over
   * once its hour passed, its routine was paused, or a newer start went ahead.
   */
  startWaiting(firingId: string, now: Date = new Date()): Promise<RoutineFiring | null> {
    return this.inTurn(firingId, async (tx, routine, firing) => {
      if (firing.status !== 'skipped' || !firing.retryUntil) return;
      const made = await this.runOf(firing);
      if (made) await this.settle(tx, routine, firing, { status: 'started', runId: made });
      else if (waitsUntil(firing, routine, now) && !(await this.overtaken(firing))) await this.settle(tx, routine, firing, await this.tryStart(tx, routine, firing, now));
      else await tx.update(RoutineFiring, { id: firing.id }, { retryUntil: null });
    });
  }

  /** Does something with a firing in its routine's turn, and answers the firing as it is after. */
  private async inTurn(firingId: string, start: (tx: EntityManager, routine: Routine, firing: RoutineFiring) => Promise<void>): Promise<RoutineFiring | null> {
    const started = await this.dataSource.transaction(async (tx) => {
      const pending = await tx.findOneBy(RoutineFiring, { id: firingId });
      if (!pending) return null;
      await lockRoutine(tx, pending.routineId);
      const firing = await tx.findOneBy(RoutineFiring, { id: firingId });
      const routine = await tx.findOneBy(Routine, { id: pending.routineId });
      if (!firing || !routine) return firing;
      await start(tx, routine, firing);
      return tx.findOneBy(RoutineFiring, { id: firing.id });
    });
    // A firing with lanes recorded them; as many as fit start now (contracts/routines.md, "A firing with lanes").
    if (started?.status !== 'started' || started.runId) return started;
    await this.startLanes(started.routineId);
    return this.dataSource.manager.findOneBy(RoutineFiring, { id: firingId });
  }

  private async tryStart(tx: EntityManager, routine: Routine, firing: RoutineFiring, now: Date): Promise<Outcome> {
    try {
      return { status: 'started', runId: await this.startRun(tx, routine, firing) };
    } catch (error) {
      return this.outcomeOf(error, firing, now);
    }
  }

  /** Saves what became of a firing. The caller holds the routine's lock. */
  private async settle(tx: EntityManager, routine: Routine, firing: RoutineFiring, outcome: Outcome): Promise<void> {
    await tx.update(
      RoutineFiring,
      { id: firing.id, status: firing.status },
      { status: outcome.status, reason: outcome.reason ?? null, error: outcome.error ?? null, runId: outcome.runId ?? null, retryUntil: outcome.retryUntil ?? null },
    );
    if (outcome.status === 'failed_to_start') await this.countFailure(tx, routine.id, outcome.error ?? null);
    // A routine with a keeper and no lanes: its run is the keeper's result (contracts/routines.md, "Keeper").
    if (outcome.runId) await this.laneRuns.recordKept(tx, routine, firing, outcome.runId);
    // Only the newest start waits, and none is due any more once one went ahead. (A GitHub trigger's
    // follow-up is on its pull request's task: it does nothing the one that waits would.)
    if (outcome.retryUntil || (outcome.status === 'started' && firing.triggerKind !== 'github')) {
      await tx.query(
        `UPDATE "routine_firings" SET "retry_until" = NULL WHERE "routine_id" = $1 AND "retry_until" IS NOT NULL AND ($2 OR "id" <> (
           SELECT "id" FROM "routine_firings" WHERE "routine_id" = $1 AND "retry_until" IS NOT NULL ORDER BY "created_at" DESC, "id" DESC LIMIT 1))`,
        [routine.id, outcome.status === 'started'],
      );
    }
  }

  /** Starts a routine's queued lanes while it has free slots; each one that fails to start counts toward the three failures. */
  async startLanes(routineId: string): Promise<void> {
    const failures = await this.laneRuns.startQueued(routineId);
    if (!failures.length) return;
    await this.dataSource.transaction(async (tx) => {
      await lockRoutine(tx, routineId);
      for (const failure of failures) await this.countFailure(tx, routineId, failure.error);
    });
  }

  /** A failed start: skipped for a reason, or failed with the API's words. */
  private async outcomeOf(error: unknown, firing: RoutineFiring, now: Date): Promise<Outcome> {
    if (error instanceof Skip) {
      const retryUntil = error instanceof ChatBusy ? (firing.retryUntil ?? new Date(now.getTime() + CHAT_WAIT_MS)) : null;
      return { status: 'skipped', reason: error.reason, error: error.message || null, retryUntil };
    }
    if (error instanceof AppError && error.code === 'budget_spent') return { status: 'skipped', reason: 'budget_spent', error: error.message };
    // A suspended workspace's firings are skipped, never failures: the routine isn't turned off for them.
    if (error instanceof AppError && error.code === 'workspace_suspended') return { status: 'skipped', reason: 'suspended', error: error.message };
    // A run that was made but couldn't be queued failed already; the firing names it.
    const runId = await this.runOf(firing);
    if (error instanceof AppError) return { status: 'failed_to_start', error: error.message, runId };
    this.logger.error(`Firing ${firing.id} could not start: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    return { status: 'failed_to_start', error: 'Something went wrong while starting the run.', runId };
  }

  /** The run a firing made, if it did: it is saved before the firing says so. */
  private async runOf(firing: Pick<RoutineFiring, 'id' | 'routineId' | 'createdAt'>): Promise<string | null> {
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT "id" FROM "runs" WHERE "routine_id" = $1 AND "created_at" >= $2 AND "firing_id" = $3 AND "parent_run_id" IS NULL LIMIT 1`,
      [firing.routineId, firing.createdAt, firing.id],
    );
    return rows[0]?.id ?? null;
  }

  /**
   * Whether the routine started another run since a firing came. `settle` ends a wait when that happens,
   * unless the other start's server stopped right after it saved its run.
   */
  private async overtaken(firing: Pick<RoutineFiring, 'routineId' | 'createdAt'>): Promise<boolean> {
    const rows: unknown[] = await this.dataSource.query(
      `SELECT 1 FROM "runs" u JOIN "routine_firings" f ON f."id" = u."firing_id"
       WHERE u."routine_id" = $1 AND u."created_at" >= $2 AND u."parent_run_id" IS NULL AND f."trigger_kind" <> 'github' LIMIT 1`,
      [firing.routineId, firing.createdAt],
    );
    return rows.length > 0;
  }

  /** The checks, in order, then the run. Returns the run's id (null for a firing with lanes); throws Skip or the start's error. */
  private async startRun(tx: EntityManager, routine: Routine, firing: RoutineFiring): Promise<string | null> {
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
    // A routine with lanes is one run at a time per lane (RoutineLaneRunsService.fanOut).
    if (!routine.lanes.length) {
      // A GitHub trigger's follow-up works on its task, so it needs no free chat.
      const chatId = routine.action.kind === 'chat' && firing.triggerKind !== 'github' ? routine.chatId : null;
      const [going]: Array<{ own: boolean; chat: boolean }> = await tx.query(
        `SELECT EXISTS (SELECT 1 FROM "runs" WHERE "routine_id" = $1 AND "status" IN ${GOING_RUN_SQL}) AS "own",
                EXISTS (SELECT 1 FROM "runs" WHERE "chat_id" = $2::uuid AND "status" IN ${GOING_RUN_SQL}) AS "chat"`,
        [routine.id, chatId],
      );
      // One that waits already finds a run of its routine only when a GitHub trigger started it: it waits on.
      if (going!.own && !firing.retryUntil) throw new Skip('still_running');
      if (going!.own || going!.chat) throw new ChatBusy();
    }
    // The runs its firings started: the agents they started count toward `maxHelpers` instead.
    const today: Array<{ count: number }> = await tx.query(
      `SELECT count(*)::int AS "count" FROM "runs"
       WHERE "routine_id" = $1 AND "parent_run_id" IS NULL AND "created_at" >= (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')`,
      [routine.id],
    );
    // Every lane's run counts, and the lanes still waiting to start: all of a firing's lanes fit, or none start.
    const lanes = routine.lanes.length ? routine.lanes.length + (await this.laneRuns.waitingToStart(tx, routine.id)) : 1;
    if ((today[0]?.count ?? 0) + lanes > routine.maxRunsPerDay) throw new Skip('daily_limit');
    if (routine.lanes.length) {
      // One that waited for its chat can find lanes there now. They work in folders of their own, and what is in this one isn't told there.
      if (OF_THE_FOLDER.has(firing.triggerKind)) throw new Skip('lost_access', 'It has lanes now, and lanes start on a schedule, a webhook or Run now.');
      // One result per lane; they start once this firing is saved (start, above).
      const { skipped } = await this.laneRuns.fanOut(tx, routine, firing);
      if (skipped) throw new Skip(skipped.reason, skipped.reason === 'still_running' ? '' : skipped.error);
      return null;
    }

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
    const ctx = firingContext(firing, routine, byName);
    const origin = { routineId: routine.id, firingId: firing.id };
    // A GitHub trigger follows up on its pull request's task, whatever the action (contracts/routines.md, "GitHub").
    if (firing.triggerKind === 'github') return this.startFollowUp(routine, actor, folder, firing, ctx, { mode, budget, origin });
    return routine.action.kind === 'chat'
      ? this.startChat(tx, routine, actor, folder, ctx, { mode, budget, origin })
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
      {
        agent: routine.agent.id,
        model: routine.agent.model,
        effort: routine.agent.effort ?? undefined,
        budget: options.budget,
        mode: options.mode,
        // Plan first (contracts/routines.md): its runs propose a plan before they change anything.
        planFirst: routine.planFirst === true,
        ...(routine.agent.where ? { where: routine.agent.where } : {}),
      },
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
    folder: FolderRef,
    ctx: FiringContext,
    options: { mode: Routine['mode']; budget: Partial<RunBudget>; origin: { routineId: string; firingId: string } },
  ): Promise<string> {
    // The owner's chat; a new one when it was deleted, or isn't theirs. The routine takes a new chat
    // only once its message and run are saved: pointing at the chat from this transaction first
    // would hold a key lock on it that the message's own lock waits on.
    const newChat = async () => {
      const made = await this.dataSource.transaction((chatTx) => this.routines.newChat(chatTx, routine.workspaceId, owner.userId, routine.name, routine.agent.id));
      this.searchIndex.chatChanged(made);
      return made;
    };
    let chatId = (await this.routines.ownChat(tx, routine.chatId, owner.userId)) ? routine.chatId! : await newChat();
    const content = routineInstruction(routine.instruction, ctx);
    // Readers of a shared chat who can't open the folder see neither what changed there nor what the run says of it (contracts/routines.md, "Event").
    const tellsOfRoots = ctx.kind === 'event' ? await this.rootsOfChanges(routine.workspaceId, folder, ctx.changes ?? []) : null;
    const post = () => this.dataSource.transaction(async (chatTx) => {
      // Messages in one chat take turns, as people's do: one run at a time per chat; a deletion too.
      const locked = await chatTx.findOne(Chat, { where: { id: chatId }, lock: { mode: 'pessimistic_write' } });
      // Deleted since it was checked (contracts/product-api.md, "Pin, archive and delete").
      if (!locked || locked.deletedAt) throw new ChatGone();
      if (await this.runs.activeInChat(chatId, chatTx)) throw new ChatBusy();
      const saved = await chatTx.save(
        chatTx.create(ChatMessage, {
          chatId,
          role: 'user',
          content,
          attachments: [],
          authorUserId: owner.userId,
          authorName: displayName(owner),
          authorAgent: { id: ROUTINE_AGENT_ID, name: routine.name },
          sourceRoots: tellsOfRoots,
          // Readers of a shared chat who couldn't use these accounts don't see what started it (contracts/routines.md, "Plugin").
          pluginUses: pluginAccounts(ctx),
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
          effort: routine.agent.effort ?? null,
          where: routine.agent.where ?? null,
          budget: options.budget,
          mode: options.mode,
          planFirst: routine.planFirst === true,
          chatId,
          messageId: saved.id,
          tellsOfRoots,
          routine: options.origin,
        },
        chatTx,
      );
      await chatTx.update(ChatMessage, { id: saved.id }, { runId: created.id });
      await chatTx.update(Chat, { id: chatId }, { updatedAt: () => 'now()', agentId: routine.agent.id });
      return { message: saved, run: created };
    });
    let posted: Awaited<ReturnType<typeof post>>;
    try {
      posted = await post();
    } catch (error) {
      // Its chat was deleted as it fired: in a new chat, as for one deleted before.
      if (!(error instanceof ChatGone)) throw error;
      chatId = await newChat();
      posted = await post();
    }
    if (chatId !== routine.chatId) await tx.update(Routine, { id: routine.id }, { chatId });
    const { message, run } = posted;
    this.searchIndex.messagePosted(message.id);
    await this.noteUses(run.id, pluginAccounts(ctx));
    // When Redis is down the run fails at once and this throws: the firing fails to start, naming the run.
    await this.runs.enqueue(run);
    return run.id;
  }

  /**
   * The share roots a firing's changes are in: its folder's, and that of the folder the routine
   * was moved from while they were on their way.
   */
  private async rootsOfChanges(workspaceId: string, folder: FolderRef, changes: readonly FiringChange[]): Promise<string[]> {
    const teams = await this.folders.teams(workspaceId);
    const { rootsOfPath } = readerFor([...teams.values()], { all: true, roots: new Set() });
    return [...new Set([folder.rootId, ...changes.flatMap((change) => rootsOfPath(change.path))])];
  }

  /**
   * A plugin firing's run used its accounts from its first moment: `plugin.used` before anything
   * else, so a shared chat hides what follows from readers who couldn't use them, and a task run
   * what follows someone's own account from everyone but its person (contracts/routines.md, "Plugin").
   */
  private async noteUses(runId: string, accounts: string[]): Promise<void> {
    if (!accounts.length) return;
    try {
      await this.streams.appendEvent(runId, 'plugin.used', { accounts });
    } catch (error) {
      // Fails closed, as a plugin call that can't be recorded doesn't run: the run doesn't start.
      this.logger.error(`Run ${runId}: could not record its plugin accounts: ${String(error)}`);
      await this.dataSource.query(`UPDATE "runs" SET "status" = 'failed', "error" = $2, "finished_at" = now() WHERE "id" = $1 AND "status" = 'queued'`, [
        runId,
        'Otterflo could not record the plugin event that started this run, so it did not start. Try again in a moment.',
      ]);
      throw unavailable('The agent queue is unavailable. Try again in a moment.');
    }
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
    fired: FiringContext,
    options: { mode: Routine['mode']; budget: Partial<RunBudget>; origin: { routineId: string; firingId: string } },
  ): Promise<string> {
    if (routine.action.kind !== 'task') throw new Error('Not a task action.');
    const action = routine.action;
    const ctx = await this.toldInTask(routine, folder, fired);
    await this.runs.prepare({
      workspaceId: routine.workspaceId,
      kind: 'task',
      startedBy: owner,
      instruction: routine.instruction,
      agent: routine.agent.id,
      model: routine.agent.model,
      effort: routine.agent.effort ?? null,
      where: routine.agent.where ?? null,
      budget: options.budget,
      mode: options.mode,
      planFirst: routine.planFirst === true,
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
      {
        agent: routine.agent.id,
        model: routine.agent.model,
        effort: routine.agent.effort ?? undefined,
        budget: options.budget,
        mode: options.mode,
        // Plan first (contracts/routines.md): its runs propose a plan before they change anything.
        planFirst: routine.planFirst === true,
        ...(routine.agent.where ? { where: routine.agent.where } : {}),
      },
      routine.workspaceId,
      {
        routine: options.origin,
        extraInstruction: `The routine ${JSON.stringify(routine.name)} made this task, and asks:\n\n${routine.instruction.trim()}\n\n${whatFiredIt(ctx)}`,
      },
    );
    await this.noteUses(run.id, pluginAccounts(ctx)).catch((error: unknown) => this.logger.warn(`Run ${run.id}: could not record its plugin accounts: ${String(error)}`));
    return run.id;
  }

  /**
   * What fired it, as the run of its task is told: everyone who opens the folder reads that run. So
   * nothing of a folder the routine left since it fired, nor of an app account its runs here can't use.
   */
  private async toldInTask(routine: Routine, folder: FolderRef, ctx: FiringContext): Promise<FiringContext> {
    const heard = (ctx.plugin?.events ?? []).map(({ triggerId, event, account }) => ({ id: triggerId, kind: 'plugin' as const, accountId: account.id, event, conditions: [] }));
    await this.plugins.checkTriggers(routine.workspaceId, routine.ownerId, folder, 'task', heard);
    if (!ctx.changes) return ctx;
    const changes = ctx.changes.filter((change) => !change.rootId || change.rootId === folder.rootId);
    if (!changes.length) throw new Skip('lost_access', 'What changed is in the folder it was in before.');
    return { ...ctx, changes, total: (ctx.total ?? ctx.changes.length) - (ctx.changes.length - changes.length) };
  }

  // --- pausing and failures --------------------------------------------------------------------

  /**
   * Pauses a routine for a reason other than `manual`, with its Inbox item and its version. A routine
   * whose owner left is paused for that even when it was paused already. The caller holds its lock.
   */
  async pause(manager: EntityManager, routine: Pick<Routine, 'id' | 'workspaceId' | 'ownerId'>, reason: Exclude<NoticeReason, 'manual'>, message: string): Promise<boolean> {
    const rows: Array<{ team_id: string }> = await manager.query(
      `UPDATE "routines" SET "state" = 'paused', "paused_reason" = $2, "paused_at" = now(), "paused_by" = NULL, "updated_at" = now()
       WHERE "id" = $1 AND ("state" = 'active' OR ($2 = 'owner_left' AND "paused_reason" IS DISTINCT FROM 'owner_left'))
       RETURNING "team_id"`,
      [routine.id, reason],
    ).then((result: unknown[]) => (Array.isArray(result[0]) ? (result[0] as Array<{ team_id: string }>) : (result as Array<{ team_id: string }>)));
    if (!rows[0]) return false;
    await recordVersion(manager, { routine: { id: routine.id, workspaceId: routine.workspaceId, teamId: rows[0].team_id }, kind: 'paused', reason, by: BY_OTTERFLO });
    // A routine that stops listening may change what the server listens for (plugin triggers).
    this.listening.changed();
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
   * changes nothing. An agent a run started (it carries the run's routine and firing) is its
   * lead's to judge: only the lead's end counts (contracts/routines.md, "Agents its runs start").
   */
  private async runEnded(event: RunEndedEvent): Promise<void> {
    const runs: Array<{ routine_id: string | null; firing_id: string | null; error: string | null; parent_run_id: string | null }> = await this.dataSource.query(
      `SELECT "routine_id", "firing_id", "error", "parent_run_id" FROM "runs" WHERE "id" = $1`,
      [event.runId],
    );
    const run = runs[0];
    if (!run?.routine_id || !run.firing_id || run.parent_run_id) return;
    let lane = false;
    await this.dataSource.transaction(async (tx) => {
      await lockRoutine(tx, run.routine_id!);
      // A lane's run is noted on its lane's result; any other on its firing (contracts/routines.md, "A firing with lanes").
      const laneMark = await this.laneRuns.markEnded(tx, event.runId, event.status);
      lane = laneMark !== null;
      const marked: unknown[] = lane
        ? laneMark === 'marked'
          ? [event.runId]
          : []
        : await tx
            .query(`UPDATE "routine_firings" SET "run_status" = $2 WHERE "id" = $1 AND "run_status" IS NULL RETURNING "id"`, [run.firing_id, event.status])
            .then((result: unknown[]) => (Array.isArray(result[0]) ? (result[0] as unknown[]) : result));
      if (!marked.length) return;
      if (event.status === 'finished') {
        await tx.query(`UPDATE "routines" SET "consecutive_failures" = 0 WHERE "id" = $1`, [run.routine_id]);
      } else if (event.status === 'failed') {
        await this.countFailure(tx, run.routine_id!, run.error ?? event.summary);
      }
    });
    // Its slot is free: the routine's next queued lane starts.
    if (lane) await this.startLanes(run.routine_id);
  }
}

/** The accounts a plugin firing's events came from, each once. */
function pluginAccounts(ctx: FiringContext): string[] {
  return [...new Set((ctx.plugin?.events ?? []).map((event) => event.account.id))];
}
