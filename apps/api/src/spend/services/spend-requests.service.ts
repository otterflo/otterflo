import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AgentSettingsService } from '../../agent-settings/services/agent-settings.service.js';
import type { Actor } from '../../auth/lib/actor.js';
import type { MessageAboutInput } from '../../chats/lib/message-about.js';
import { ChatsService } from '../../chats/services/chats.service.js';
import { conflict, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { safeJson } from '../../common/lib/safe-text.js';
import { type PermissionMode, type RunBudget, type RunMode, type RunModel, type RunSandbox, type RunWhere, whereOf } from '../../runs/lib/run-types.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { TaskRunsService } from '../../runs/services/task-runs.service.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import { primaryRole, WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type {
  AskChatRunDto,
  AskSpendRequestDto,
  AskTaskRunDto,
  DecideSpendRequestDto,
  ListSpendRequestsQueryDto,
  MarkSpendRequestsDoneDto,
  RunSpendStateDto,
  SpendRequestDto,
} from '../dto/spend-requests.dto.js';
import { monthKey, monthOf } from '../lib/budget-math.js';
import { CARRY_ON, DECIDING_MS, REQUEST_DAYS, type RequestStart, shownStatus, startModel, type StoredRequestStatus } from '../lib/spend-requests.js';
import type { Effort } from '../../runs/lib/effort.js';
import type { BudgetRef, BudgetScope, CapRole } from '../lib/spend-types.js';
import { BudgetsService } from './budgets.service.js';
import { LedgerService, type StartRefusal } from './ledger.service.js';

interface RequestRow {
  id: string;
  workspace_id: string;
  asked_by: string;
  asker_name: string | null;
  budget_id: string;
  /** Every budget Allow this run lets the run go past, `budget_id` first. */
  budget_ids: string[];
  /** `YYYY-MM-DD`. */
  month: string;
  kind: 'task' | 'chat';
  task_id: string | null;
  chat_id: string | null;
  stopped_run_id: string | null;
  start: RequestStart;
  status: StoredRequestStatus;
  expires_at: Date;
  decided_by: string | null;
  decider_name: string | null;
  decided_at: Date | null;
  allowed_cents: number | null;
  raised_cents: number | null;
  started_run_id: string | null;
  start_error: string | null;
  done_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

interface BudgetNow {
  id: string;
  scope: BudgetScope;
  name: string;
  teamId: string | null;
  userId: string | null;
  limitCents: number;
  raisedCents: number;
  spentCents: number;
  heldCents: number;
}

/** What a request's run asks to do, before it is checked. */
type Draft =
  | {
      kind: 'task';
      taskId: string;
      agent: string;
      model: RunModel | null;
      effort: Effort | null;
      budget: Partial<RunBudget> | null;
      mode: RunMode | null;
      where: RunWhere | null;
      planFirst: boolean;
      permissionMode: PermissionMode | null;
      note: string | null;
    }
  | {
      kind: 'chat';
      chatId: string;
      content: string;
      attachments: Array<{ nodeId: string }>;
      about?: MessageAboutInput;
      agent: string | null;
      model: RunModel | null;
      effort: Effort | null;
      planFirst: boolean;
      permissionMode: PermissionMode | null;
    };

const REQUEST_COLUMNS = `r."id", r."workspace_id", r."asked_by", COALESCE(NULLIF(au."name", ''), au."email") AS "asker_name", r."budget_id", r."budget_ids",
  r."month"::text AS "month", r."kind", r."task_id", r."chat_id", r."stopped_run_id", r."start", r."status", r."expires_at", r."decided_by",
  COALESCE(NULLIF(du."name", ''), du."email") AS "decider_name", r."decided_at", r."allowed_cents", r."raised_cents", r."started_run_id",
  r."start_error", r."done_at", r."created_at", r."updated_at"`;

const REQUEST_FROM = `"spend_requests" r
  LEFT JOIN "users" au ON au."id" = r."asked_by"
  LEFT JOIN "users" du ON du."id" = r."decided_by"`;

const num = (value: string | number | null | undefined): number => (value === null || value === undefined ? 0 : Number(value));

/** `UPDATE … RETURNING` through TypeORM answers `[rows, count]`. */
const returned = <T>(result: unknown[]): T[] => (Array.isArray(result[0]) ? (result[0] as T[]) : (result as T[]));

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : 'The run could not start.');

/**
 * Asking to go over a monthly budget (contracts/spend.md, "Asking to go over"). A person whose run
 * a budget refused (at its start, or at a slice) asks; an owner or admin answers with Allow this
 * run (the one run may go past the budget by up to its person's single-run cap), Raise the budget
 * (for this month), or Deny. Allowing or raising starts the run, as its person. Every grant is
 * recorded in `spend_grants`.
 */
@Injectable()
export class SpendRequestsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly ledger: LedgerService,
    private readonly budgets: BudgetsService,
    private readonly settings: AgentSettingsService,
    private readonly runs: RunsService,
    private readonly taskRuns: TaskRunsService,
    private readonly tasks: TasksService,
    private readonly chats: ChatsService,
  ) {}

  // --- asking ----------------------------------------------------------------------------------

  /**
   * Asks to go over the budget that refuses a run: one refused at its start (`task` or `chat`, as it
   * was sent), or one a budget stopped (`runId`). The run is checked again as it would start now:
   * only a monthly budget may stop it. The same person's pending request for the same task or chat
   * is answered again (`created: false`).
   */
  async ask(actor: Actor, workspaceId: string, input: AskSpendRequestDto): Promise<{ request: SpendRequestDto; created: boolean }> {
    await this.access.membership(actor, workspaceId);
    const given = [input.task, input.chat, input.runId].filter((value) => value !== undefined).length;
    if (given !== 1) throw invalid('Send one of task, chat or runId.');

    let draft: Draft;
    let stoppedRunId: string | null = null;
    if (input.runId) {
      ({ draft, stoppedRunId } = await this.carryOn(actor, workspaceId, input.runId));
    } else if (input.task) {
      draft = taskDraft(input.task);
    } else {
      draft = await this.chatDraft(actor, workspaceId, input.chat!);
    }
    const { start, refusal } = await this.check(actor, workspaceId, draft);
    if (actor.apiKey) start.apiKey = { id: actor.apiKey.id, name: actor.apiKey.name };
    if (!refusal) throw conflict('No budget stops this run now, so there is nothing to ask for. Start it again.');

    const result = await this.dataSource.transaction(async (tx) => {
      // One person's asks take turns, so the same request isn't made twice.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`spend-request:${workspaceId}:${actor.userId}`]);
      const existing: Array<{ id: string }> = await tx.query(
        `SELECT "id" FROM "spend_requests"
         WHERE "workspace_id" = $1 AND "asked_by" = $2 AND "kind" = $3 AND "task_id" IS NOT DISTINCT FROM $4 AND "chat_id" IS NOT DISTINCT FROM $5::uuid
           AND "status" IN ('pending', 'deciding') AND "expires_at" > now()
         ORDER BY "created_at" DESC LIMIT 1`,
        [workspaceId, actor.userId, start.kind, start.kind === 'task' ? start.taskId : null, start.kind === 'chat' ? start.chatId : null],
      );
      if (existing[0]) return { id: existing[0].id, created: false };
      const rows: Array<{ id: string }> = await tx.query(
        `INSERT INTO "spend_requests" ("workspace_id", "asked_by", "budget_id", "month", "kind", "task_id", "chat_id", "stopped_run_id", "start", "expires_at", "budget_ids")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now() + make_interval(days => $10), $11::uuid[]) RETURNING "id"`,
        [
          workspaceId,
          actor.userId,
          refusal.budget.id,
          refusal.month,
          start.kind,
          start.kind === 'task' ? start.taskId : null,
          start.kind === 'chat' ? start.chatId : null,
          stoppedRunId,
          JSON.stringify(start),
          REQUEST_DAYS,
          refusal.spent.map((budget) => budget.id),
        ],
      );
      return { id: rows[0]!.id, created: true };
    });
    return { request: await this.get(actor, workspaceId, result.id), created: result.created };
  }

  /** A run of the caller that a budget stopped, as a request to carry it on. */
  private async carryOn(actor: Actor, workspaceId: string, runId: string): Promise<{ draft: Draft; stoppedRunId: string }> {
    const missing = notFound('Run not found.');
    if (!isUuid(runId)) throw missing;
    const rows: Array<{
      id: string;
      kind: 'task' | 'chat';
      status: string;
      started_by: string;
      task_id: string | null;
      chat_id: string | null;
      agent: { id: string };
      model: RunModel;
      effort: Effort;
      auto: boolean;
      budget: RunBudget;
      mode: RunMode;
      sandbox: RunSandbox | null;
      plan_status: string | null;
      permission_mode: PermissionMode | null;
      refused: { budget?: BudgetRef } | null;
    }> = await this.dataSource.query(
      `SELECT r."id", r."kind", r."status", r."started_by", r."task_id", r."chat_id", r."agent", r."model", r."effort", r."routing" IS NOT NULL AS "auto",
         r."budget", r."mode", r."sandbox", r."plan_status", r."permission_mode", s."refused"
       FROM "runs" r LEFT JOIN "run_spend" s ON s."run_id" = r."id" WHERE r."id" = $1 AND r."workspace_id" = $2`,
      [runId, workspaceId],
    );
    const run = rows[0];
    if (!run || run.started_by !== actor.userId) throw missing;
    if (run.status !== 'stopped' || !run.refused?.budget?.id) throw invalid("A budget didn't stop this run, so there is nothing to ask for.");
    // A run stopped while it planned carries on planning: its plan was never approved (contracts/agent-runs.md, "Plan first").
    const planFirst = run.plan_status === 'planning';
    // And one in Ask goes on asking (contracts/agent-runs.md, "Ask").
    const permissionMode = run.permission_mode === 'ask' ? 'ask' : null;
    if (run.kind === 'task') {
      if (!run.task_id) throw invalid('This run has no task to carry on.');
      return {
        stoppedRunId: run.id,
        // On Auto again when it was, at its effort (contracts/model-routing.md). What it was asked for goes on with it (`startRun`).
        draft: { kind: 'task', taskId: run.task_id, agent: run.agent.id, model: startModel(run), effort: run.effort, budget: run.budget, mode: run.mode, where: whereOf(run.sandbox), planFirst, permissionMode, note: null },
      };
    }
    if (!run.chat_id) throw invalid('This run has no chat to carry on.');
    await this.replyable(actor, workspaceId, run.chat_id);
    return {
      stoppedRunId: run.id,
      draft: { kind: 'chat', chatId: run.chat_id, content: CARRY_ON, attachments: [], agent: run.agent.id, model: startModel(run), effort: run.effort, planFirst, permissionMode },
    };
  }

  private async chatDraft(actor: Actor, workspaceId: string, input: AskChatRunDto): Promise<Draft> {
    await this.replyable(actor, workspaceId, input.chatId);
    return {
      kind: 'chat',
      chatId: input.chatId,
      content: input.content,
      attachments: (input.attachments ?? []).map((attachment) => ({ nodeId: attachment.nodeId })),
      // As plain JSON, for the request's `jsonb`.
      ...(input.about ? { about: safeJson(JSON.parse(JSON.stringify(input.about)) as MessageAboutInput) } : {}),
      agent: input.agent?.id ?? null,
      model: input.agent?.model ?? null,
      effort: input.agent?.effort ?? null,
      planFirst: input.agent?.planFirst === true,
      permissionMode: input.agent?.permissionMode ?? null,
    };
  }

  /** The chat, when the caller may send messages in it: 404 for another workspace's, 403 to read only. */
  private async replyable(actor: Actor, workspaceId: string, chatId: string) {
    const chat = await this.chats.get(actor, chatId);
    if (chat.workspaceId !== workspaceId) throw notFound('Chat not found.');
    if (chat.access === 'view') throw forbidden("You can read this chat but not send messages in it, so you can't start its agent.");
    return chat;
  }

  /**
   * Checks the run as it would start now, as the caller (RunsService.prepare, saving nothing), with
   * a monthly budget's refusal reported instead of thrown. Answers what to start once allowed.
   */
  private async check(actor: Actor, workspaceId: string, draft: Draft): Promise<{ start: RequestStart; refusal: StartRefusal | null }> {
    if (draft.kind === 'task') {
      const target = await this.tasks.forRun(actor, draft.taskId, workspaceId);
      const { result: prepared, refusal } = await this.ledger.probeStart(() =>
        this.runs.prepare({
          workspaceId,
          kind: 'task',
          startedBy: actor,
          instruction: target.task.title || target.task.id,
          agent: draft.agent,
          model: draft.model,
          effort: draft.effort,
          budget: draft.budget,
          mode: draft.mode,
          // Checked as the start will be: plan first isn't for a person's own Mac, server or cloud machine.
          planFirst: draft.planFirst,
          permissionMode: draft.permissionMode,
          where: draft.where,
          taskId: target.task.id,
        }),
      );
      return {
        refusal,
        start: {
          kind: 'task',
          taskId: target.task.id,
          title: target.task.title,
          folder: target.folder.path,
          agent: { id: prepared.agent.id, name: prepared.agent.name },
          model: prepared.model,
          ...(prepared.routing ? { auto: true } : {}),
          effort: prepared.effort,
          budget: prepared.budget,
          mode: prepared.mode,
          where: draft.where,
          ...(draft.planFirst ? { planFirst: true } : {}),
          ...(draft.permissionMode ? { permissionMode: draft.permissionMode } : {}),
          ...(draft.note ? { note: draft.note } : {}),
        },
      };
    }
    const chat = await this.replyable(actor, workspaceId, draft.chatId);
    const agentId = draft.agent ?? chat.agentId ?? (await this.settings.resolved(workspaceId)).defaultAgent;
    if (!agentId) throw invalid('No agent answers in this chat, so no run needs a budget.');
    const { result: prepared, refusal } = await this.ledger.probeStart(() =>
      // The chat's last effort when the message names none, as sending it would (contracts/model-routing.md, "Effort").
      this.runs.prepare({ workspaceId, kind: 'chat', startedBy: actor, instruction: draft.content, agent: agentId, model: draft.model, effort: draft.effort ?? chat.effort, chatId: chat.id, planFirst: draft.planFirst, permissionMode: draft.permissionMode }),
    );
    return {
      refusal,
      start: {
        kind: 'chat',
        chatId: chat.id,
        title: chat.title,
        content: draft.content,
        attachments: draft.attachments,
        ...(draft.about ? { about: draft.about } : {}),
        agent: { id: prepared.agent.id, name: prepared.agent.name },
        model: prepared.model,
        ...(prepared.routing ? { auto: true } : {}),
        effort: prepared.effort,
        budget: prepared.budget,
        ...(draft.planFirst ? { planFirst: true } : {}),
        ...(draft.permissionMode ? { permissionMode: draft.permissionMode } : {}),
      },
    };
  }

  // --- answering -------------------------------------------------------------------------------

  /**
   * Allow this run, Raise the budget, or Deny: owners and admins, signed in, and never the asker.
   * Allowing starts the run with an allowance past the budget; when it can't start, nothing is
   * granted and the request stays pending. Raising keeps the raise even when the run can't start
   * then, and says why in `startError`.
   */
  async decide(actor: Actor, workspaceId: string, requestId: string, input: DecideSpendRequestDto): Promise<SpendRequestDto> {
    if (actor.apiKey || actor.run) throw forbidden('Answer requests to go over a budget signed in, not with an API key.');
    const membership = await this.access.membership(actor, workspaceId);
    const row = await this.row(workspaceId, requestId);
    if (!row) throw notFound('Request not found.');
    if (row.asked_by === actor.userId) throw forbidden("You can't answer your own request. Another owner or admin can.");
    if (membership.role === 'member') throw notFound('Request not found.');
    if (input.decision === 'raise' && !input.amountCents) throw invalid('Raise the budget needs amountCents.');
    if (input.decision !== 'raise' && input.amountCents !== undefined) throw invalid('amountCents goes only with raise.');

    // Claims it, so two answers at once can't both start the run.
    const claimed = returned<{ id: string }>(
      await this.dataSource.query(
        `UPDATE "spend_requests" SET "status" = 'deciding', "updated_at" = now()
         WHERE "id" = $1 AND "expires_at" > now()
           AND ("status" = 'pending' OR ("status" = 'deciding' AND "updated_at" <= now() - make_interval(secs => $2)))
         RETURNING "id"`,
        [row.id, DECIDING_MS / 1000],
      ),
    );
    if (!claimed.length) {
      const status = shownStatus(row.status, row.expires_at);
      throw conflict(status === 'expired' ? 'This request expired.' : status === 'pending' ? 'Someone is answering this request now.' : 'This request was answered already.');
    }

    if (input.decision === 'deny') {
      await this.dataSource.query(`UPDATE "spend_requests" SET "status" = 'denied', "decided_by" = $2, "decided_at" = now(), "updated_at" = now() WHERE "id" = $1`, [
        row.id,
        actor.userId,
      ]);
    } else if (input.decision === 'raise') {
      try {
        await this.budgets.raise(actor, workspaceId, { budgetId: row.budget_id, amountCents: input.amountCents!, requestId: row.id });
      } catch (error) {
        await this.release(row.id);
        throw error;
      }
      let startedRunId: string | null = null;
      let startError: string | null = null;
      try {
        startedRunId = await this.startRun(row);
      } catch (error) {
        startError = errorMessage(error);
      }
      await this.dataSource.query(
        `UPDATE "spend_requests" SET "status" = 'raised', "decided_by" = $2, "decided_at" = now(), "raised_cents" = $3, "started_run_id" = $4, "start_error" = $5, "updated_at" = now()
         WHERE "id" = $1`,
        [row.id, actor.userId, input.amountCents, startedRunId, startError],
      );
    } else {
      const allowCents = await this.capOf(workspaceId, row.asked_by);
      const month = monthOf(new Date());
      // One grant for each budget that was spent when the person asked (and still exists), each
      // by the same cap: the run's spend charges them all at once.
      const grants: Array<{ id: string; budget_id: string }> = await this.dataSource.query(
        `INSERT INTO "spend_grants" ("workspace_id", "budget_id", "month", "kind", "amount_cents", "request_id", "granted_by")
         SELECT $1, b."id", $3, 'allow_run', $4, $5, $6 FROM "spend_budgets" b WHERE b."workspace_id" = $1 AND b."id" = ANY($2::uuid[])
         RETURNING "id", "budget_id"`,
        [workspaceId, requestBudgets(row), month, allowCents, row.id, actor.userId],
      );
      const grantIds = grants.map((grant) => grant.id);
      let startedRunId: string;
      try {
        startedRunId = await this.ledger.withAllowance(
          { grantIds, workspaceId, budgetIds: grants.map((grant) => grant.budget_id), userId: row.asked_by, extraCents: allowCents },
          () => this.startRun(row),
        );
      } catch (error) {
        // Nothing is granted for a run that didn't start; the request waits for another answer.
        await this.dataSource.query(`DELETE FROM "spend_grants" WHERE "id" = ANY($1::uuid[])`, [grantIds]);
        await this.release(row.id);
        throw error;
      }
      await this.dataSource.query(
        `UPDATE "spend_requests" SET "status" = 'allowed', "decided_by" = $2, "decided_at" = now(), "allowed_cents" = $3, "started_run_id" = $4, "updated_at" = now()
         WHERE "id" = $1`,
        [row.id, actor.userId, allowCents, startedRunId],
      );
    }
    return this.get(actor, workspaceId, row.id);
  }

  /** Puts a claimed request back to pending. */
  private async release(requestId: string): Promise<void> {
    await this.dataSource.query(`UPDATE "spend_requests" SET "status" = 'pending', "updated_at" = now() WHERE "id" = $1 AND "status" = 'deciding'`, [requestId]);
  }

  /** The single-run cap of the asker's role now: what Allow this run lets their run go over by. */
  private async capOf(workspaceId: string, userId: string): Promise<number> {
    const [settings, rows] = await Promise.all([
      this.settings.resolved(workspaceId),
      this.dataSource.query(`SELECT "role" FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2`, [workspaceId, userId]) as Promise<
        Array<{ role: string }>
      >,
    ]);
    if (!rows[0]) throw conflict('The person who asked is no longer in this workspace.');
    return settings.runBudgetCaps[primaryRole(rows[0].role) as CapRole];
  }

  /** Starts the request's run as its person: the task run, or the chat message that starts one. */
  private async startRun(row: RequestRow): Promise<string> {
    const users: Array<{ id: string; name: string; email: string; image: string | null }> = await this.dataSource.query(
      `SELECT "id", "name", "email", "image" FROM "users" WHERE "id" = $1`,
      [row.asked_by],
    );
    const user = users[0];
    if (!user) throw conflict('The person who asked is no longer in this workspace.');
    const start = row.start;
    // Asked for with an API key, it stays the key's: its message isn't what the person typed, and it goes nowhere only a person may send a run.
    const apiKey = start.apiKey ? { ...start.apiKey, workspaceId: row.workspace_id } : null;
    const asker: Actor = { userId: user.id, name: user.name, email: user.email, image: user.image, apiKey, activeWorkspaceId: row.workspace_id };
    if (start.kind === 'task') {
      const run = await this.taskRuns.start(
        asker,
        start.taskId,
        {
          agent: start.agent.id,
          model: startModel(start),
          ...(start.effort ? { effort: start.effort } : {}),
          budget: start.budget,
          mode: start.mode,
          planFirst: start.planFirst === true,
          ...(start.permissionMode ? { permissionMode: start.permissionMode } : {}),
          ...(start.where ? { where: start.where } : {}),
          ...(start.note ? { note: start.note } : {}),
        },
        row.workspace_id,
        row.stopped_run_id ? { carriesOn: row.stopped_run_id } : {},
      );
      return run.id;
    }
    const message = await this.chats.postMessage(asker, start.chatId, {
      content: start.content,
      attachments: start.attachments,
      ...(start.about ? { about: start.about } : {}),
      agent: { id: start.agent.id, model: startModel(start), ...(start.effort ? { effort: start.effort } : {}), ...(start.planFirst ? { planFirst: true } : {}),
        ...(start.permissionMode ? { permissionMode: start.permissionMode } : {}),
      },
    });
    if (!message.runId) throw conflict('The message was sent, but no agent started on it.');
    return message.runId;
  }

  // --- reading ---------------------------------------------------------------------------------

  /** One request: for its asker, and for the workspace's owners and admins. */
  async get(actor: Actor, workspaceId: string, requestId: string): Promise<SpendRequestDto> {
    const membership = await this.access.membership(actor, workspaceId);
    const row = await this.row(workspaceId, requestId);
    if (!row || (row.asked_by !== actor.userId && membership.role === 'member')) throw notFound('Request not found.');
    return (await this.toDtos(workspaceId, actor.userId, [row]))[0]!;
  }

  /**
   * The caller's requests for the Inbox, newest first. Owners and admins: others' requests waiting
   * for an answer (open) and those they answered (handled). Everyone: their own requests, open
   * until they mark the outcome done (pending ones included, for the screens that show "Asked").
   */
  async inbox(actor: Actor, workspaceId: string, query: ListSpendRequestsQueryDto = {}): Promise<SpendRequestDto[]> {
    const membership = await this.access.membership(actor, workspaceId);
    const approver = membership.role !== 'member';
    const status = query.status ?? 'all';
    const since = query.since ? new Date(query.since) : null;
    const rows: RequestRow[] = await this.dataSource.query(
      `SELECT ${REQUEST_COLUMNS} FROM ${REQUEST_FROM}
       WHERE r."workspace_id" = $1
         AND (
           (r."asked_by" = $2
             AND ($3 = 'all' OR ($3 = 'open' AND r."done_at" IS NULL) OR ($3 = 'handled' AND r."done_at" IS NOT NULL))
             AND ($4::timestamptz IS NULL OR COALESCE(r."done_at", r."decided_at", r."created_at") >= $4::timestamptz))
           OR ($5 AND r."asked_by" <> $2
             AND (($3 IN ('all', 'open') AND r."status" IN ('pending', 'deciding') AND r."expires_at" > now())
               OR ($3 IN ('all', 'handled') AND r."decided_by" = $2))
             AND ($4::timestamptz IS NULL OR COALESCE(r."decided_at", r."created_at") >= $4::timestamptz))
         )
       ORDER BY COALESCE(CASE WHEN r."asked_by" = $2 THEN r."done_at" END, r."decided_at", r."created_at") DESC, r."id" DESC
       LIMIT $6`,
      [workspaceId, actor.userId, status, since, approver, Math.min(Math.max(query.limit ?? 100, 1), 200)],
    );
    return this.toDtos(workspaceId, actor.userId, rows);
  }

  /** The caller marks outcomes of their own requests done: answered or expired ones. */
  async markDone(actor: Actor, workspaceId: string, input: MarkSpendRequestsDoneDto): Promise<{ requestIds: string[] }> {
    await this.access.membership(actor, workspaceId);
    if (!input.all && !input.requestIds?.length) throw invalid('Send the requestIds to mark done, or all: true.');
    const rows = returned<{ id: string }>(
      await this.dataSource.query(
        `UPDATE "spend_requests" SET "done_at" = now(), "updated_at" = now(),
           "status" = CASE WHEN "status" = 'pending' AND "expires_at" <= now() THEN 'expired' ELSE "status" END
         WHERE "workspace_id" = $1 AND "asked_by" = $2 AND "done_at" IS NULL
           AND ("status" IN ('allowed', 'raised', 'denied', 'expired') OR ("status" = 'pending' AND "expires_at" <= now()))
           AND ($3 OR "id" = ANY($4::uuid[]))
         RETURNING "id"`,
        [workspaceId, actor.userId, Boolean(input.all), input.all ? [] : [...new Set(input.requestIds)]],
      ),
    );
    return { requestIds: rows.map((row) => row.id) };
  }

  /** Whether a budget stopped one of the caller's runs, and their latest request to carry it on. */
  async runState(actor: Actor, workspaceId: string, runId: string): Promise<RunSpendStateDto> {
    await this.access.membership(actor, workspaceId);
    const missing = notFound('Run not found.');
    if (!isUuid(runId)) throw missing;
    const rows: Array<{ id: string; kind: 'task' | 'chat'; status: string; started_by: string; refused: { budget?: BudgetRef } | null; budget_exists: boolean }> =
      await this.dataSource.query(
        `SELECT r."id", r."kind", r."status", r."started_by", s."refused",
                EXISTS (SELECT 1 FROM "spend_budgets" b WHERE b."id"::text = s."refused"->'budget'->>'id') AS "budget_exists"
         FROM "runs" r LEFT JOIN "run_spend" s ON s."run_id" = r."id" WHERE r."id" = $1 AND r."workspace_id" = $2`,
        [runId, workspaceId],
      );
    const run = rows[0];
    if (!run || run.started_by !== actor.userId) throw missing;
    const refused = run.refused?.budget ?? null;
    const requests: RequestRow[] = await this.dataSource.query(
      `SELECT ${REQUEST_COLUMNS} FROM ${REQUEST_FROM} WHERE r."workspace_id" = $1 AND r."stopped_run_id" = $2 AND r."asked_by" = $3 ORDER BY r."created_at" DESC LIMIT 1`,
      [workspaceId, runId, actor.userId],
    );
    return {
      runId: run.id,
      kind: run.kind,
      refusedBy: refused ? { id: refused.id, scope: refused.scope, name: refused.name, teamId: refused.teamId ?? null, userId: refused.userId ?? null } : null,
      requestable: run.status === 'stopped' && refused !== null && run.budget_exists,
      request: requests[0] ? (await this.toDtos(workspaceId, actor.userId, requests))[0]! : null,
    };
  }

  private async row(workspaceId: string, requestId: string): Promise<RequestRow | null> {
    if (!isUuid(requestId)) return null;
    const rows: RequestRow[] = await this.dataSource.query(`SELECT ${REQUEST_COLUMNS} FROM ${REQUEST_FROM} WHERE r."id" = $1 AND r."workspace_id" = $2`, [
      requestId,
      workspaceId,
    ]);
    return rows[0] ?? null;
  }

  /** Requests as the caller sees them, with their budgets as they stand this month. */
  private async toDtos(workspaceId: string, viewerId: string, rows: RequestRow[]): Promise<SpendRequestDto[]> {
    if (!rows.length) return [];
    const month = monthOf(new Date());
    const budgetIds = [...new Set(rows.flatMap((row) => requestBudgets(row)))];
    const budgets = await this.budgetsNow(workspaceId, month, budgetIds);
    const approverBudgets = [...new Set(rows.filter((row) => row.asked_by !== viewerId).map((row) => row.budget_id))];
    const spenders = new Map(
      await Promise.all(approverBudgets.map(async (budgetId) => [budgetId, await this.spenders(workspaceId, month, budgets.get(budgetId))] as const)),
    );
    const pendingAskers = [...new Set(rows.filter((row) => row.allowed_cents === null).map((row) => row.asked_by))];
    const caps = new Map(await Promise.all(pendingAskers.map(async (userId) => [userId, await this.capOf(workspaceId, userId).catch(() => 0)] as const)));
    const now = new Date();
    return rows.map((row) => {
      const asker = row.asked_by === viewerId;
      const budget = budgets.get(row.budget_id);
      const start = row.start;
      const hidden = !asker && start.kind === 'chat';
      return {
        id: row.id,
        status: shownStatus(row.status, new Date(row.expires_at), now),
        role: asker ? 'asker' : 'approver',
        budget: {
          id: row.budget_id,
          scope: budget?.scope ?? 'workspace',
          name: budget?.name ?? 'Budget',
          teamId: budget?.teamId ?? null,
          userId: budget?.userId ?? null,
          month: monthKey(month),
          limitCents: budget?.limitCents ?? 0,
          raisedCents: budget?.raisedCents ?? 0,
          spentCents: budget?.spentCents ?? 0,
          heldCents: budget?.heldCents ?? 0,
        },
        budgets: requestBudgets(row).flatMap((id) => {
          const found = budgets.get(id);
          return found ? [{ id: found.id, scope: found.scope, name: found.name, teamId: found.teamId, userId: found.userId }] : [];
        }),
        month: monthKey(row.month),
        askedBy: { userId: row.asked_by, name: row.asker_name ?? 'Former member' },
        run: {
          kind: start.kind,
          taskId: start.kind === 'task' ? start.taskId : null,
          chatId: start.kind === 'chat' && !hidden ? start.chatId : null,
          title: hidden ? null : start.title,
          folder: start.kind === 'task' ? start.folder : null,
          agent: start.agent,
          model: start.model,
          maxCostCents: start.budget.maxCostCents,
          maxMinutes: start.budget.maxMinutes,
          stoppedRunId: row.stopped_run_id,
          planFirst: start.planFirst === true,
          permissionMode: start.permissionMode ?? null,
          // What it says once allowed, in the chat or on the task: the asker's own.
          content: !asker ? null : start.kind === 'chat' ? start.content : (start.note ?? null),
        },
        allowCents: row.allowed_cents ?? caps.get(row.asked_by) ?? 0,
        spenders: asker ? [] : (spenders.get(row.budget_id) ?? []),
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        decidedBy: row.decided_by ? { userId: row.decided_by, name: row.decider_name ?? 'Former member' } : null,
        decidedAt: row.decided_at,
        raisedCents: row.raised_cents,
        startedRunId: row.started_run_id,
        startError: row.start_error,
        doneAt: row.done_at,
      };
    });
  }

  /** Budgets this month: the limit with its raises, and what was spent and held. */
  private async budgetsNow(workspaceId: string, month: string, budgetIds: string[]): Promise<Map<string, BudgetNow>> {
    const rows: Array<{
      id: string;
      scope: BudgetScope;
      team_id: string | null;
      user_id: string | null;
      name: string | null;
      limit_cents: number;
      raised: string | null;
      spent: string | null;
      held: string | null;
    }> = await this.dataSource.query(
      `SELECT b."id", b."scope", b."team_id", b."user_id", b."limit_cents",
              CASE b."scope" WHEN 'workspace' THEN w."name" WHEN 'team' THEN tm."name" ELSE COALESCE(NULLIF(u."name", ''), u."email") END AS "name",
              (SELECT SUM(g."amount_cents") FROM "spend_grants" g WHERE g."budget_id" = b."id" AND g."month" = $2 AND g."kind" = 'raise') AS "raised",
              t."spent_cents" AS "spent", t."held_cents" AS "held"
       FROM "spend_budgets" b
       JOIN "workspaces" w ON w."id" = b."workspace_id"
       LEFT JOIN "teams" tm ON tm."id" = b."team_id"
       LEFT JOIN "users" u ON u."id" = b."user_id"
       LEFT JOIN "spend_totals" t ON t."workspace_id" = b."workspace_id" AND t."month" = $2 AND t."scope" = b."scope"
         AND t."subject_id" = COALESCE(b."team_id", b."user_id", b."workspace_id")
       WHERE b."workspace_id" = $1 AND b."id" = ANY($3::uuid[])`,
      [workspaceId, month, budgetIds],
    );
    return new Map(
      rows.map((row) => [
        row.id,
        {
          id: row.id,
          scope: row.scope,
          name: row.name ?? 'Former member',
          teamId: row.team_id,
          userId: row.user_id,
          limitCents: row.limit_cents + num(row.raised),
          raisedCents: num(row.raised),
          spentCents: num(row.spent),
          heldCents: num(row.held),
        },
      ]),
    );
  }

  /** Who spent a budget this month, most first: the approver's card. */
  private async spenders(workspaceId: string, month: string, budget: BudgetNow | undefined): Promise<Array<{ userId: string; name: string; spentCents: number }>> {
    if (!budget) return [];
    const rows: Array<{ user_id: string; name: string | null; spent: string }> = await this.dataSource.query(
      `SELECT s."user_id", COALESCE(NULLIF(u."name", ''), u."email") AS "name", SUM(s."spent_cents") AS "spent"
       FROM "run_spend" s LEFT JOIN "users" u ON u."id" = s."user_id"
       WHERE s."workspace_id" = $1 AND s."month" = $2 AND s."money"
         AND ($3 = 'workspace' OR ($3 = 'team' AND s."team_id" = $4::uuid) OR ($3 = 'person' AND s."user_id" = $5::uuid))
       GROUP BY s."user_id", u."name", u."email"
       HAVING SUM(s."spent_cents") > 0
       ORDER BY SUM(s."spent_cents") DESC, s."user_id" ASC
       LIMIT 3`,
      [workspaceId, month, budget.scope, budget.teamId, budget.userId],
    );
    return rows.map((row) => ({ userId: row.user_id, name: row.name ?? 'Former member', spentCents: num(row.spent) }));
  }
}

/** The budgets a request covers: those spent when it was asked, its named budget first. */
function requestBudgets(row: Pick<RequestRow, 'budget_id' | 'budget_ids'>): string[] {
  return [...new Set([row.budget_id, ...(row.budget_ids ?? [])])];
}

function taskDraft(input: AskTaskRunDto): Draft {
  return {
    kind: 'task',
    taskId: input.taskId,
    agent: input.agent,
    model: input.model ?? null,
    effort: input.effort ?? null,
    budget: input.budget ?? null,
    mode: input.mode ?? null,
    where: input.where ?? null,
    planFirst: input.planFirst === true,
    permissionMode: input.permissionMode ?? null,
    note: input.note ?? null,
  };
}
