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
import { AutomationFiring } from '../entities/automation-firing.entity.js';
import { Automation } from '../entities/automation.entity.js';
import {
  AUTOMATION_AGENT_ID,
  FAILURES_TO_PAUSE,
  type FiringChange,
  type FiringKind,
  type FiringPayload,
  type FiringStatus,
  LIMITS,
  type PausedReason,
  type SkipReason,
} from '../lib/automation-types.js';
import { automationInstruction, type FiringContext, firingSummary, renderTemplate, taskTitle, whatFiredIt } from '../lib/trigger-text.js';
import { AutomationFoldersService, type FolderRef } from './automation-folders.service.js';
import { AutomationNoticesService } from './automation-notices.service.js';
import { actorFor, AutomationsService, lockAutomation } from './automations.service.js';

/** A firing to record: what fired, and when. */
export interface NewFiring {
  automation: Pick<Automation, 'id' | 'workspaceId' | 'name'>;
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

/** The firing's slot of the AutomationFiring row as the agent's text needs it. */
function contextOf(firing: AutomationFiring, automation: Automation, byName: string | null): FiringContext {
  const schedule = firing.triggerId ? automation.triggers.find((trigger) => trigger.id === firing.triggerId && trigger.kind === 'schedule') : undefined;
  return {
    kind: firing.triggerKind,
    automationName: automation.name,
    receivedAt: firing.receivedAt,
    scheduledFor: firing.scheduledFor,
    cron: schedule?.kind === 'schedule' ? schedule.cron : null,
    timeZone: schedule?.kind === 'schedule' ? schedule.timeZone : null,
    changes: firing.changes,
    total: firing.total,
    by: byName,
    payload: firing.payload,
  };
}

/**
 * Firing automations (contracts/automations.md): recording a firing, then, one firing of an
 * automation at a time, the checks and the run, which acts for the owner as any run they start.
 * Also counts how its runs end, and pauses one that fails three times in a row.
 */
@Injectable()
export class AutomationFiringService implements OnModuleInit {
  private readonly logger = new Logger(AutomationFiringService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly runs: RunsService,
    private readonly taskRuns: TaskRunsService,
    private readonly tasks: TasksService,
    private readonly settings: AgentSettingsService,
    private readonly folders: AutomationFoldersService,
    private readonly notices: AutomationNoticesService,
    private readonly automations: AutomationsService,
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
      automationName: input.automation.name,
      receivedAt: input.receivedAt,
      scheduledFor: input.scheduledFor ?? null,
      cron: input.cron ?? null,
      timeZone: input.timeZone ?? null,
      changes: input.changes ?? null,
      total: input.total ?? null,
      by: input.byName ?? null,
      payload: input.payload ?? null,
    };
    const rows: Array<{ id: string }> = await manager.query(
      `INSERT INTO "automation_firings" ("automation_id", "workspace_id", "trigger_id", "trigger_kind", "scheduled_for", "received_at",
         "status", "reason", "summary", "changes", "total", "payload", "by_user_id", "created_at")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, clock_timestamp())
       ON CONFLICT ("automation_id", "trigger_id", "scheduled_for") DO NOTHING
       RETURNING "id"`,
      [
        input.automation.id,
        input.automation.workspaceId,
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
      ],
    );
    if (rows[0]) await this.prune(input.automation.id, manager);
    return rows[0]?.id ?? null;
  }

  /** Keeps an automation's newest LIMITS.firingsKept firings. */
  private async prune(automationId: string, manager: EntityManager): Promise<void> {
    await manager.query(
      `DELETE FROM "automation_firings" WHERE "id" IN (
         SELECT "id" FROM "automation_firings" WHERE "automation_id" = $1 ORDER BY "created_at" DESC, "id" DESC OFFSET $2)`,
      [automationId, LIMITS.firingsKept],
    );
  }

  /** Records a firing and starts it at once: webhooks and run now. */
  async fire(input: NewFiring): Promise<AutomationFiring | null> {
    const id = await this.record(input);
    return id ? this.start(id) : null;
  }

  // --- starting --------------------------------------------------------------------------------

  /**
   * Starts a recorded firing, if it is still `starting`. Firings of one automation take turns on
   * its advisory lock, so the daily limit and "still running" hold however many come at once.
   * The run is made, saved and queued before the lock goes.
   */
  async start(firingId: string): Promise<AutomationFiring | null> {
    return this.dataSource.transaction(async (tx) => {
      const pending = await tx.findOneBy(AutomationFiring, { id: firingId });
      if (!pending) return null;
      await lockAutomation(tx, pending.automationId);
      const firing = await tx.findOneBy(AutomationFiring, { id: firingId });
      const automation = await tx.findOneBy(Automation, { id: pending.automationId });
      if (!firing || !automation || firing.status !== 'starting') return firing;
      let outcome: Outcome;
      try {
        const runId = await this.startRun(tx, automation, firing);
        outcome = { status: 'started', runId };
      } catch (error) {
        outcome = await this.outcomeOf(error, firing.id);
      }
      await tx.update(
        AutomationFiring,
        { id: firing.id, status: 'starting' },
        { status: outcome.status, reason: outcome.reason ?? null, error: outcome.error ?? null, runId: outcome.runId ?? null },
      );
      if (outcome.status === 'failed_to_start') await this.countFailure(tx, automation.id, outcome.error ?? null);
      return tx.findOneBy(AutomationFiring, { id: firing.id });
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
  private async startRun(tx: EntityManager, automation: Automation, firing: AutomationFiring): Promise<string> {
    if (automation.state === 'paused' && firing.triggerKind !== 'manual') throw new Skip('paused');
    const owner = await tx.findOneBy(User, { id: automation.ownerId });
    const reach = await this.folders.reach(automation.workspaceId, automation.ownerId, tx);
    const ownerName = owner ? displayName(owner) : 'Its owner';
    if (!owner || !reach.role) {
      await this.pause(tx, automation, 'owner_left', `Paused: ${ownerName} left the workspace. Take it over to keep it running, or delete it.`);
      throw new Skip('lost_access', `${ownerName} is no longer a member of the workspace.`);
    }
    const folder = await this.folders.folder(automation.workspaceId, automation.teamId, automation.projectId);
    if (!folder) {
      await this.pause(tx, automation, 'lost_access', "Paused: the automation's project folder is gone. Move it to another folder, then resume it.");
      throw new Skip('lost_access', "The automation's folder is gone.");
    }
    if (!this.folders.canRead(reach, automation.teamId)) {
      await this.pause(tx, automation, 'lost_access', `Paused: ${ownerName} can no longer open ${folder.path}.`);
      throw new Skip('lost_access', `${ownerName} can no longer open ${folder.path}.`);
    }
    const busy: unknown[] = await tx.query(
      `SELECT 1 FROM "runs" WHERE "automation_id" = $1 AND "status" IN ('queued', 'running', 'waiting_approval')
       UNION ALL SELECT 1 FROM "runs" WHERE $2::uuid IS NOT NULL AND "chat_id" = $2 AND "status" IN ('queued', 'running', 'waiting_approval')
       LIMIT 1`,
      [automation.id, automation.action.kind === 'chat' ? automation.chatId : null],
    );
    if (busy.length) throw new Skip('still_running');
    const today: Array<{ count: number }> = await tx.query(
      `SELECT count(*)::int AS "count" FROM "runs"
       WHERE "automation_id" = $1 AND "created_at" >= (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')`,
      [automation.id],
    );
    if ((today[0]?.count ?? 0) >= automation.maxRunsPerDay) throw new Skip('daily_limit');

    const settings = await this.settings.resolved(automation.workspaceId);
    const mode = cappedMode(automation.mode, settings.maxRunMode);
    // Merged over the workspace's default and cut to the owner's role cap now (contracts/spend.md).
    const cap = settings.runBudgetCaps[reach.role];
    const budget: Partial<RunBudget> = {
      ...(automation.budget.maxCostCents !== null ? { maxCostCents: Math.min(automation.budget.maxCostCents, cap) } : {}),
      ...(automation.budget.maxMinutes !== null ? { maxMinutes: automation.budget.maxMinutes } : {}),
    };
    const actor = actorFor(owner, automation.workspaceId);
    const byName = firing.byUserId ? (firing.byUserId === owner.id ? ownerName : await this.nameOf(firing.byUserId)) : null;
    const ctx = contextOf(firing, automation, byName);
    const origin = { automationId: automation.id, firingId: firing.id };
    return automation.action.kind === 'chat'
      ? this.startChat(tx, automation, actor, ctx, { mode, budget, origin })
      : this.startTask(automation, actor, folder, ctx, { mode, budget, origin });
  }

  private async nameOf(userId: string): Promise<string | null> {
    const user = await this.dataSource.manager.findOneBy(User, { id: userId });
    return user ? displayName(user) : null;
  }

  /**
   * A chat action: a message from the automation for its owner in the automation's chat, and the
   * run that answers it. Saved in a transaction of its own, then queued.
   */
  private async startChat(
    tx: EntityManager,
    automation: Automation,
    owner: Actor,
    ctx: FiringContext,
    options: { mode: Automation['mode']; budget: Partial<RunBudget>; origin: { automationId: string; firingId: string } },
  ): Promise<string> {
    // The owner's chat; a new one when it was deleted, or isn't theirs.
    let chatId = automation.chatId;
    if (!(await this.automations.ownChat(tx, chatId, owner.userId))) {
      chatId = await this.dataSource.transaction((chatTx) => this.automations.newChat(chatTx, automation.workspaceId, owner.userId, automation.name, automation.agent.id));
      await tx.update(Automation, { id: automation.id }, { chatId });
      this.searchIndex.chatChanged(chatId);
    }
    const content = automationInstruction(automation.instruction, ctx);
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
          authorAgent: { id: AUTOMATION_AGENT_ID, name: automation.name },
        }),
      );
      const created = await this.runs.create(
        {
          workspaceId: automation.workspaceId,
          kind: 'chat',
          startedBy: owner,
          instruction: content,
          agent: automation.agent.id,
          model: automation.agent.model,
          where: automation.agent.where ?? null,
          budget: options.budget,
          mode: options.mode,
          chatId: chatId!,
          messageId: saved.id,
          automation: options.origin,
        },
        chatTx,
      );
      await chatTx.update(ChatMessage, { id: saved.id }, { runId: created.id });
      await chatTx.update(Chat, { id: chatId! }, { updatedAt: () => 'now()', agentId: automation.agent.id });
      return { message: saved, run: created };
    });
    this.searchIndex.messagePosted(message.id);
    // When Redis is down the run fails at once and this throws: the firing fails to start, naming the run.
    await this.runs.enqueue(run);
    return run.id;
  }

  /**
   * A task action: a task on the folder's board, made as "<automation> for <owner>", then a task
   * run on it. Whether a run can start (its agent, mode, cap, prices and budgets) is checked
   * first, so a spent budget leaves no task behind.
   */
  private async startTask(
    automation: Automation,
    owner: Actor,
    folder: FolderRef,
    ctx: FiringContext,
    options: { mode: Automation['mode']; budget: Partial<RunBudget>; origin: { automationId: string; firingId: string } },
  ): Promise<string> {
    if (automation.action.kind !== 'task') throw new Error('Not a task action.');
    const action = automation.action;
    await this.runs.prepare({
      workspaceId: automation.workspaceId,
      kind: 'task',
      startedBy: owner,
      instruction: automation.instruction,
      agent: automation.agent.id,
      model: automation.agent.model,
      where: automation.agent.where ?? null,
      budget: options.budget,
      mode: options.mode,
      chargeTeamId: folder.teamId,
    });
    const task = await this.tasks.create({ actor: owner, agent: { id: AUTOMATION_AGENT_ID, name: automation.name } }, automation.workspaceId, {
      teamId: folder.teamId,
      ...(folder.projectId ? { projectId: folder.projectId } : {}),
      title: taskTitle(action.title, ctx),
      description: renderTemplate(action.description, ctx),
      status: action.status as TaskStatus,
    });
    const run = await this.taskRuns.start(
      owner,
      task.id!,
      { agent: automation.agent.id, model: automation.agent.model, budget: options.budget, mode: options.mode, ...(automation.agent.where ? { where: automation.agent.where } : {}) },
      automation.workspaceId,
      {
        automation: options.origin,
        extraInstruction: `The automation ${JSON.stringify(automation.name)} made this task, and asks:\n\n${automation.instruction.trim()}\n\n${whatFiredIt(ctx)}`,
      },
    );
    return run.id;
  }

  // --- pausing and failures --------------------------------------------------------------------

  /**
   * Pauses an automation for a reason other than `manual`, with its Inbox item. An automation
   * whose owner left is paused for that even when it was paused already.
   */
  async pause(manager: EntityManager, automation: Pick<Automation, 'id' | 'workspaceId' | 'ownerId'>, reason: Exclude<PausedReason, 'manual'>, message: string): Promise<boolean> {
    const rows: Array<{ id: string }> = await manager.query(
      `UPDATE "automations" SET "state" = 'paused', "paused_reason" = $2, "paused_at" = now(), "paused_by" = NULL, "updated_at" = now()
       WHERE "id" = $1 AND ("state" = 'active' OR ($2 = 'owner_left' AND "paused_reason" IS DISTINCT FROM 'owner_left'))
       RETURNING "id"`,
      [automation.id, reason],
    ).then((result: unknown[]) => (Array.isArray(result[0]) ? (result[0] as Array<{ id: string }>) : (result as Array<{ id: string }>)));
    if (!rows.length) return false;
    await this.notices.add(
      { workspaceId: automation.workspaceId, automationId: automation.id, reason, message, recipients: [reason === 'owner_left' ? null : automation.ownerId] },
      manager,
    );
    return true;
  }

  /** One more firing in a row that failed; the third pauses the automation. */
  private async countFailure(manager: EntityManager, automationId: string, lastError: string | null): Promise<void> {
    const rows: Array<{ consecutive_failures: number; state: string; workspace_id: string; owner_id: string }> = await manager
      .query(
        `UPDATE "automations" SET "consecutive_failures" = "consecutive_failures" + 1 WHERE "id" = $1
         RETURNING "consecutive_failures", "state", "workspace_id", "owner_id"`,
        [automationId],
      )
      .then((result: unknown[]) => (Array.isArray(result[0]) ? (result[0] as never) : (result as never)));
    const row = rows[0];
    if (!row || row.state !== 'active' || row.consecutive_failures < FAILURES_TO_PAUSE) return;
    const said = lastError ? ` The last one said: ${lastError.length > 300 ? `${lastError.slice(0, 300)}…` : lastError}` : '';
    await this.pause(
      manager,
      { id: automationId, workspaceId: row.workspace_id, ownerId: row.owner_id },
      'failures',
      `Paused after ${FAILURES_TO_PAUSE} failed runs in a row.${said}`,
    );
  }

  /**
   * How an automation's run ended, counted once per run (the listener can be called again): a
   * finished run starts the count of failures over, a failed one adds to it, a stopped one
   * changes nothing.
   */
  private async runEnded(event: RunEndedEvent): Promise<void> {
    const runs: Array<{ automation_id: string | null; firing_id: string | null; error: string | null }> = await this.dataSource.query(
      `SELECT "automation_id", "firing_id", "error" FROM "runs" WHERE "id" = $1`,
      [event.runId],
    );
    const run = runs[0];
    if (!run?.automation_id || !run.firing_id) return;
    await this.dataSource.transaction(async (tx) => {
      await lockAutomation(tx, run.automation_id!);
      const marked: unknown[] = await tx
        .query(`UPDATE "automation_firings" SET "run_status" = $2 WHERE "id" = $1 AND "run_status" IS NULL RETURNING "id"`, [run.firing_id, event.status])
        .then((result: unknown[]) => (Array.isArray(result[0]) ? (result[0] as unknown[]) : result));
      if (!marked.length) return;
      if (event.status === 'finished') {
        await tx.query(`UPDATE "automations" SET "consecutive_failures" = 0 WHERE "id" = $1`, [run.automation_id]);
      } else if (event.status === 'failed') {
        await this.countFailure(tx, run.automation_id!, run.error ?? event.summary);
      }
    });
  }
}
