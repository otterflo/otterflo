import { setTimeout as sleep } from 'node:timers/promises';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { type AppError, conflict, forbidden, invalid, notFound, unavailable } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { MCP_APPROVALS_CHANNEL } from '../../runs/lib/run-events.js';
import { ALWAYS_ALLOW_IN_ASK, ALWAYS_ALLOW_IN_ASK_REASON } from '../../runs/lib/permission-mode.js';
import { RunStreamsService } from '../../runs/services/run-streams.service.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { ToolRulesService } from '../../tool-rules/services/tool-rules.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { toApprovalDto } from '../lib/approval-mapper.js';
import type { ApprovalDto, DecideApprovalDto } from '../dto/approvals.dto.js';
import { Approval, APPROVAL_STATUSES, type ApprovalStatus } from '../entities/approval.entity.js';
import { PluginDecisions } from './plugin-decisions.service.js';
import { DecisionHooks } from './decision-hooks.service.js';
import { isDecisionCard, isForcedStartCard } from '../lib/decision-cards.js';
import { isPlanCard, planAnswerOf, planDecisionRefusal } from '../lib/plan-cards.js';
import { notInDeletedChat } from '../../chats/lib/deleted-chats.js';
import { SAVE_SHARED_TOOL } from '../../sharing/lib/shared-writes.js';

/** `?status=` for approval lists: `pending` (the default), `all`, or statuses separated by commas. Null: every status. */
export function parseApprovalStatuses(value: string | undefined): ApprovalStatus[] | null {
  const text = value?.trim() || 'pending';
  if (text === 'all') return null;
  const statuses = [...new Set(text.split(',').map((status) => status.trim()))];
  const unknown = statuses.filter((status) => !(APPROVAL_STATUSES as readonly string[]).includes(status));
  if (unknown.length) throw invalid(`status must be all, or one or more of ${APPROVAL_STATUSES.join(', ')}, separated by commas.`);
  return statuses as ApprovalStatus[];
}

/** How often a decision is sent to the runner before the person is told it hasn't arrived. */
const RESUME_ATTEMPTS = 3;
const RESUME_RETRY_MS = 250;

/**
 * Approval cards: tool calls waiting for the person a run acts for. Only that person can decide,
 * signed in. A decision resumes the run through `otterflo:run-control`.
 */
@Injectable()
export class ApprovalsService {
  private readonly logger = new Logger(ApprovalsService.name);

  constructor(
    @InjectRepository(Approval) private readonly approvals: Repository<Approval>,
    private readonly access: WorkspaceAccessService,
    private readonly toolRules: ToolRulesService,
    private readonly streams: RunStreamsService,
    private readonly redis: RedisService,
    private readonly pluginDecisions: PluginDecisions,
    private readonly decisionHooks: DecisionHooks,
    private readonly runs: RunsService,
  ) {}

  /**
   * The caller's approvals in a workspace, newest first: pending ones by default (the Inbox), or
   * those in the statuses asked for, such as `allowed,denied,expired` for what they handled.
   * "Newest" is when it was answered or ended, else when it was asked; `since` keeps the ones from
   * then on (Handled today).
   */
  async list(actor: Actor, workspaceId: string, query: { status?: string; since?: string; limit?: number } = {}): Promise<ApprovalDto[]> {
    await this.access.membership(actor, workspaceId);
    const statuses = parseApprovalStatuses(query.status);
    const at = 'COALESCE(a.decided_at, a.created_at)';
    const rows = this.approvals
      .createQueryBuilder('a')
      // A run's cards, and local sessions' (contracts/agents-anywhere.md, "Asking").
      .leftJoinAndSelect('a.run', 'run')
      .where('a.workspace_id = :workspaceId AND a.requested_for = :userId', { workspaceId, userId: actor.userId })
      // A deleted chat's runs' cards leave the Inbox with it (contracts/product-api.md, "Pin, archive and delete").
      .andWhere(notInDeletedChat('run.chat_id'))
      .orderBy(at, 'DESC')
      .addOrderBy('a.created_at', 'DESC')
      .addOrderBy('a.id', 'DESC')
      // One run per approval, so a plain LIMIT is right (and `take` would mangle the ORDER BY).
      .limit(Math.min(Math.max(query.limit ?? 200, 1), 200));
    if (statuses) rows.andWhere('a.status IN (:...statuses)', { statuses });
    if (query.since) rows.andWhere(`${at} >= :since`, { since: new Date(query.since) });
    const name = displayName(actor);
    const shown = (await rows.getMany()).filter((row) => row.run || !row.runId);
    // Merge cards show their pull request as it is now (contracts/agent-swarms.md, "Asking the person").
    if (this.decisionHooks.refresh && shown.some((row) => row.status === 'pending' && isDecisionCard(row))) {
      await this.decisionHooks.refresh(shown.filter((row) => row.status === 'pending' && isDecisionCard(row)));
    }
    const leads = await this.leadsOf(shown.flatMap((row) => (row.run?.swarmId ? [row.run.id] : [])));
    return shown.map((row) => ({ ...toApprovalDto(row, row.run ?? null, name), lead: (row.runId && leads.get(row.runId)) || null }));
  }

  /**
   * The leads of helpers' runs, by run (contracts/agent-swarms.md, "Approvals"): the lead run (or a
   * local agent), its agent, and its chat or task with its title. The cards are their person's own,
   * so the chat may be named here.
   */
  private async leadsOf(runIds: string[]): Promise<Map<string, ApprovalDto['lead']>> {
    if (!runIds.length) return new Map();
    const rows: Array<{
      run_id: string;
      lead_run_id: string | null;
      lead_connection_id: string | null;
      lead_agent: { id: string; name: string };
      kind: string | null;
      chat_id: string | null;
      task_id: string | null;
      title: string | null;
    }> = await this.approvals.manager.query(
      `SELECT r."id" AS "run_id", s."lead_run_id", s."lead_connection_id", s."lead_agent", l."kind", l."chat_id", l."task_id",
         COALESCE(c."title", (SELECT ti."title" FROM "task_index" ti WHERE ti."workspace_id" = l."workspace_id" AND ti."task_id" = l."task_id" LIMIT 1)) AS "title"
       FROM "runs" r JOIN "swarms" s ON s."id" = r."swarm_id"
       LEFT JOIN "runs" l ON l."id" = s."lead_run_id"
       LEFT JOIN "chats" c ON c."id" = l."chat_id"
       WHERE r."id" = ANY($1::uuid[])`,
      [[...new Set(runIds)]],
    );
    return new Map(
      rows.map((row) => [
        row.run_id,
        {
          runId: row.lead_run_id,
          connectionId: row.lead_connection_id,
          agent: { id: row.lead_agent.id, name: row.lead_agent.name },
          kind: row.lead_run_id ? (row.kind === 'task' ? 'task' : 'chat') : 'local',
          chatId: row.chat_id,
          taskId: row.kind === 'task' ? row.task_id : null,
          title: row.title,
        },
      ]),
    );
  }

  /**
   * One approval, for its own page (`<WEB_URL>/w/<slug>/approvals/<id>`, the link an agent's
   * terminal shows for URL elicitation): only the person it asks may know of it.
   */
  async get(actor: Actor, approvalId: string): Promise<ApprovalDto> {
    const approval = isUuid(approvalId) ? await this.approvals.findOne({ where: { id: approvalId }, relations: { run: true } }) : null;
    if (!approval || (approval.runId && !approval.run) || approval.requestedFor !== actor.userId) throw notFound('Approval not found.');
    await this.access.membership(actor, approval.workspaceId).catch(() => {
      throw notFound('Approval not found.');
    });
    // A deleted chat's runs are no one's to open (contracts/product-api.md, "Pin, archive and delete").
    if (approval.run?.chatId && (await this.inDeletedChat(approval.run.chatId))) throw notFound('Approval not found.');
    if (this.decisionHooks.refresh && approval.status === 'pending' && isDecisionCard(approval)) await this.decisionHooks.refresh([approval]);
    const leads = approval.run?.swarmId ? await this.leadsOf([approval.run.id]) : new Map<string, ApprovalDto['lead']>();
    return { ...toApprovalDto(approval, approval.run ?? null, displayName(actor)), lead: (approval.runId && leads.get(approval.runId)) || null };
  }

  private async inDeletedChat(chatId: string): Promise<boolean> {
    const rows: unknown[] = await this.approvals.manager.query(`SELECT 1 FROM "chats" WHERE "id" = $1 AND "deleted_at" IS NOT NULL`, [chatId]);
    return rows.length > 0;
  }

  /**
   * Answers an approval. Only the person the run acts for, signed in: not an API key. A card
   * past its `expiresAt` is expired, whatever its status says.
   */
  async decide(actor: Actor, approvalId: string, input: DecideApprovalDto): Promise<ApprovalDto> {
    const approval = isUuid(approvalId) ? await this.approvals.findOne({ where: { id: approvalId }, relations: { run: true } }) : null;
    // Someone else's approval is "not found": only the person the run acts for may know of it.
    if (!approval || (approval.runId && !approval.run) || approval.requestedFor !== actor.userId) throw notFound('Approval not found.');
    await this.access.membership(actor, approval.workspaceId).catch(() => {
      throw notFound('Approval not found.');
    });
    // A deleted chat's runs' cards can't be answered (contracts/product-api.md, "Pin, archive and delete").
    if (approval.run?.chatId && (await this.inDeletedChat(approval.run.chatId))) throw notFound('Approval not found.');
    // A key works for scripts and agents; an approval is the person's own say.
    if (actor.apiKey) throw forbidden('Approvals are answered by a signed-in person, not an API key.');
    if (approval.status !== 'pending') throw this.answered(approval.status);
    if (approval.expiresAt && approval.expiresAt.getTime() <= Date.now()) throw this.answered('expired');
    // A decision card's answer goes back to its run as the person's message (contracts/agent-swarms.md, "Asking the person").
    if (isDecisionCard(approval)) {
      if (!this.decisionHooks.decide) throw unavailable("Decision cards can't be answered on this server.");
      return this.decisionHooks.decide(actor, approval, input);
    }
    // A run in Ask asks before each change for the whole run: its cards take Allow once or Deny, never Always allow,
    // which would let a tool skip its cards (contracts/agent-runs.md, "Ask"). Clients don't offer it; this refuses one that sends it.
    if (input.decision === 'always_allow' && approval.run?.permissionMode === 'ask') throw invalid(ALWAYS_ALLOW_IN_ASK, ALWAYS_ALLOW_IN_ASK_REASON);
    // A start that asks whatever its rule says (a private chat's, a plan helper's) is allowed once at a time (contracts/agent-swarms.md, "Approvals").
    if (input.decision === 'always_allow' && isForcedStartCard(approval)) input = { ...input, decision: 'allow_once' };
    // A plan card (contracts/agent-runs.md, "Plan first"): Approve plan is once (no rule is saved), Change plan
    // needs what to change, and Cancel (deny with cancel) ends the run. Only a plan card takes cancel.
    const planCard = isPlanCard(approval) ? approval.card : null;
    if (input.cancel && !planCard) throw invalid('Only a plan card takes cancel.');
    if (planCard) {
      if (input.decision === 'always_allow') input = { ...input, decision: 'allow_once' };
      const refusal = planDecisionRefusal(input);
      if (refusal) throw invalid(refusal);
    }
    const planAnswer = planCard ? planAnswerOf(input.decision, input.cancel === true) : null;

    const message = input.message?.trim() || null;
    const status: ApprovalStatus = input.decision === 'deny' ? 'denied' : 'allowed';
    // A write to an app account (contracts/plugins.md, "Approval cards for writes"): no Always allow, whatever its
    // card holds (an account's rules change in its rules), and edits are checked before the answer is saved.
    const plugin = approval.plugin;
    if (input.inputs !== undefined && (!plugin || input.decision === 'deny')) throw invalid('Only an allowed write to an app account takes edited inputs.');
    if ((plugin || approval.tool === 'run_plugin_api') && input.decision === 'always_allow') input = { ...input, decision: 'allow_once' };
    if (plugin && input.inputs && !this.pluginDecisions.check) throw invalid('Edits can’t be checked on this server.');
    if (plugin && status === 'allowed') await this.pluginDecisions.check?.(approval.id, plugin, input.inputs ?? null);
    // Only one decision counts, even when two arrive at once, and none once the card expired.
    const decided = await this.approvals
      .createQueryBuilder()
      .update()
      .set({
        status,
        decision: input.decision,
        message,
        decidedAt: () => 'now()',
        decidedBy: actor.userId,
        ...(plugin && input.inputs ? { plugin: { ...plugin, edited: input.inputs } } : {}),
        ...(planCard && planAnswer ? { card: { ...planCard, answer: planAnswer } } : {}),
      })
      .where(`"id" = :id AND "status" = 'pending' AND ("expires_at" IS NULL OR "expires_at" > now())`, { id: approval.id })
      .execute();
    if (!decided.affected) {
      const now = await this.approvals.findOne({ where: { id: approval.id }, select: { id: true, status: true } });
      if (!now) throw notFound('Approval not found.');
      // Still pending: it expired just now.
      throw this.answered(now.status === 'pending' ? 'expired' : now.status);
    }

    const by = { userId: actor.userId, name: displayName(actor) };
    if (approval.source === 'mcp') {
      // The MCP server holds the agent's tool call: wake it on whichever API instance holds it.
      // It also reads the approval every few seconds, so the decision stands even when these fail.
      await this.redis.client
        .publish(MCP_APPROVALS_CHANNEL, JSON.stringify({ approvalId: approval.id, status, decision: input.decision, message }))
        .catch((error: unknown) => this.logger.warn(`Could not announce the decision on approval ${approval.id}: ${String(error)}`));
      // A local session's card has no run: the held call or check_approval reads the answer.
      if (approval.runId) {
        await this.streams
          .appendEvent(approval.runId, 'approval.resolved', { approvalId: approval.id, decision: input.decision, by, message, ...(planAnswer ? { planAnswer } : {}) })
          .catch((error: unknown) => this.logger.warn(`Could not record the decision on approval ${approval.id}: ${String(error)}`));
      }
      if (input.decision === 'always_allow') await this.toolRules.allowForPerson(approval.workspaceId, actor.userId, approval.tool);
      if (plugin && this.pluginDecisions.decided) {
        await this.pluginDecisions
          .decided({ approvalId: approval.id, status: status === 'denied' ? 'denied' : 'allowed', by, inputs: input.inputs ?? null })
          .catch((error: unknown) => this.logger.error(`Approval ${approval.id}: the plugin call after the decision failed: ${String(error)}`));
      }
      // A plan card's Cancel ends the run (contracts/agent-runs.md, "Plan first"), as its person's Stop does, whichever instance holds the call.
      if (planAnswer === 'canceled' && approval.run) {
        await this.runs.stopFor(approval.run, by).catch((error: unknown) => this.logger.error(`Approval ${approval.id}: could not stop run ${approval.runId} after its plan was canceled: ${String(error)}`));
      }
      return this.view(approval, by.name);
    }

    // The runner waits for `resume`. approval.resolved goes first, so it comes before whatever the
    // agent does next in the run's events. Only runs' cards come from the runner.
    if (!approval.runId) throw notFound('Approval not found.');
    try {
      await this.streams.appendEvent(approval.runId, 'approval.resolved', { approvalId: approval.id, decision: input.decision, by, message });
    } catch (error) {
      // Nothing reached the run: put the card back so the person can try again.
      this.logger.error(`Could not record the decision on approval ${approval.id}: ${String(error)}`);
      await this.revert(approval.id, status);
      throw unavailable('The agent queue is unavailable. Try again in a moment.');
    }
    // From here the decision stands: it is in the run's events.
    const resumed = await this.resume(approval.runId, { approvalId: approval.id, decision: input.decision, message, by });
    // On a person's Mac, Always allow lasts the run (the app keeps it): a saved rule would let every
    // later run there use the tool with no card, and there it acts on the real machine (security review 2026-12-08).
    // A save-back's card for a run that used its person's own account is for that run's changes only (sharing/lib/shared-writes.ts).
    if (input.decision === 'always_allow' && approval.tool !== SAVE_SHARED_TOOL && !(await this.onMac(approval.runId))) {
      await this.toolRules.allowForPerson(approval.workspaceId, actor.userId, approval.tool);
    }
    if (!resumed) {
      throw unavailable('Your answer is saved, but the agent queue is unavailable, so the agent has not heard it yet.');
    }
    return this.view(approval, by.name);
  }

  /** Whether a run works on a person's Mac. */
  private async onMac(runId: string): Promise<boolean> {
    const rows: Array<{ kind: string | null }> = await this.approvals.manager.query(`SELECT "sandbox"->>'kind' AS "kind" FROM "runs" WHERE "id" = $1`, [runId]);
    return rows[0]?.kind === 'mac';
  }

  /** Puts a decided card back to pending, unless something else changed it since. */
  private async revert(approvalId: string, decided: ApprovalStatus): Promise<void> {
    await this.approvals
      .createQueryBuilder()
      .update()
      .set({ status: 'pending', decision: null, message: null, decidedAt: null, decidedBy: null })
      .where('"id" = :id AND "status" = :decided', { id: approvalId, decided })
      .execute();
  }

  /** Sends the decision to the runner, trying a few times. False when it never got through. */
  private async resume(runId: string, control: Parameters<RunStreamsService['resume']>[1]): Promise<boolean> {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.streams.resume(runId, control);
        return true;
      } catch (error) {
        this.logger.error(`Could not resume run ${runId} (attempt ${attempt} of ${RESUME_ATTEMPTS}): ${String(error)}`);
        if (attempt >= RESUME_ATTEMPTS) return false;
        await sleep(RESUME_RETRY_MS);
      }
    }
  }

  private async view(approval: Approval, requestedForName: string): Promise<ApprovalDto> {
    const updated = await this.approvals.findOneByOrFail({ id: approval.id });
    return toApprovalDto(updated, approval.run ?? null, requestedForName);
  }

  private answered(status: ApprovalStatus): AppError {
    if (status === 'canceled') return conflict('This approval no longer applies: the run ended.');
    if (status === 'expired') return conflict('This approval timed out: nobody answered in time, so the agent was told it could not use the tool.');
    return conflict('This approval was already answered.');
  }
}
