import { setTimeout as sleep } from 'node:timers/promises';
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { DataSource } from 'typeorm';
import type { PlanAnswer } from '../../approvals/lib/plan-cards.js';
import { McpApprovalsService } from '../../mcp/services/mcp-approvals.service.js';
import type { Run } from '../../runs/entities/run.entity.js';
import type { PersonRef, PlanStatus, RunMode } from '../../runs/lib/run-types.js';
import { RunStreamsService } from '../../runs/services/run-streams.service.js';
import { RunsService } from '../../runs/services/runs.service.js';
import type { PlanToolset } from '../lib/plan-tools.js';
import {
  approvedText,
  CANCELED_TEXT,
  changeText,
  cleanPlan,
  expiredText,
  NOT_PLANNING_TEXT,
  PLAN_TOOL,
  planCardText,
  planHoldSeconds,
  type PlanInput,
} from '../lib/plan-words.js';
import { ASK_AFTER_PLAN } from '../../runs/lib/permission-mode.js';

/** The first wait before the new rules are sent again, doubled each time up to RULES_RETRY_MAX_MS. */
const RULES_RETRY_MS = 500;
const RULES_RETRY_MAX_MS = 30_000;

/** `RETURNING` rows from a `dataSource.query` UPDATE: Postgres answers `[rows, count]`. */
const returned = <T>(result: unknown[]): T[] => (Array.isArray(result[0]) ? (result[0] as T[]) : (result as T[]));

/**
 * Plan first (contracts/agent-runs.md, "Plan first"): `propose_plan` for a run token's run. A run
 * that plans holds the call on a plan card, as a call under Ask waits (McpApprovalsService.hold).
 * Approved, the run's plan status becomes `approved`, so the MCP server applies its mode's rules
 * from its next call, and the runner gets the new rules (`rules` on `otterflo:run-control`) for
 * the agent's sandbox tools and pushes, sent again until they go or the run ends. Change plan
 * answers with the person's feedback; Cancel answers that the run ends (ApprovalsService stops it).
 */
@Injectable()
export class PlansService {
  private readonly logger = new Logger(PlansService.name);
  /** The first wait before the new rules are sent again (tests shorten it). */
  retryMs = RULES_RETRY_MS;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly approvals: McpApprovalsService,
    private readonly runs: RunsService,
    private readonly streams: RunStreamsService,
  ) {}

  /** propose_plan for one request of a run token: `signal` aborts when the agent hangs up. */
  for(input: { run: () => Promise<Run>; signal: AbortSignal }): PlanToolset {
    return { propose: async (plan) => this.propose(await input.run(), plan, input.signal) };
  }

  async propose(run: Run, input: PlanInput, signal: AbortSignal): Promise<CallToolResult> {
    // As the run is now: an approval through another request applies at once.
    if ((await this.statusOf(run.id)) !== 'planning') {
      return { content: [{ type: 'text', text: NOT_PLANNING_TEXT }], structuredContent: { status: 'not_planning' } };
    }
    const plan = cleanPlan(input);
    // The mode the card shows: the run's, lowered to the workspace's highest mode now. Read again at approval.
    const shown = await this.runs.modeIn(run.workspaceId, run.mode);
    // Plan first wins while the run plans; once approved, a run in Ask asks before each change (contracts/agent-runs.md, "Ask").
    const asks = run.permissionMode === 'ask' ? { permissionMode: 'ask' as const } : {};
    const answered: { by: string; approvalId: string }[] = [];
    const refusal = await this.approvals.hold({
      run: { id: run.id, workspaceId: run.workspaceId, startedBy: run.startedBy, agentName: run.agent.name, harness: run.agent.harness },
      tool: PLAN_TOOL,
      args: { ...plan },
      signal,
      // Less than an agent's own MCP timeout, so it hears how the plan ended (Codex: planHoldSeconds).
      seconds: planHoldSeconds(run.agent.harness, this.approvals.timeoutSeconds),
      card: { ...planCardText(run.agent.name, plan.summary), card: { kind: 'plan', plan, mode: shown, ...asks } },
      onAllowed: (allowed) => {
        answered.push(allowed);
      },
      denied: async ({ approvalId, message }) =>
        (await this.answerOf(approvalId)) === 'canceled'
          ? { content: [{ type: 'text', text: CANCELED_TEXT }], structuredContent: { status: 'canceled' } }
          : { content: [{ type: 'text', text: changeText(message) }], structuredContent: { status: 'changes_requested', feedback: message } },
      expired: (seconds) => ({ isError: true, content: [{ type: 'text', text: expiredText(seconds) }] }),
    });
    if (refusal) return refusal;
    const mode = await this.approve(run, plan.steps, answered[0] ?? null);
    const text = asks.permissionMode ? `${approvedText(plan.steps)}\n\n${ASK_AFTER_PLAN}` : approvedText(plan.steps);
    return { content: [{ type: 'text', text }], structuredContent: { status: 'approved', mode, ...asks, steps: plan.steps } };
  }

  /**
   * The plan stands: the run leaves planning (once, whichever request gets there first), the runner
   * gets the run's new rules, and the run's events say so, with the steps as its checklist. Answers
   * the mode it works in from now on, read now: the workspace's cap may have changed while the card
   * waited, and the card says the same from now on.
   */
  private async approve(run: Run, steps: readonly string[], answered: { by: string; approvalId: string } | null): Promise<RunMode> {
    const mode = await this.runs.modeIn(run.workspaceId, run.mode);
    if (answered) {
      await this.dataSource.query(`UPDATE "approvals" SET "card" = jsonb_set("card", '{mode}', to_jsonb($2::text)) WHERE "id" = $1 AND "card"->>'kind' = 'plan'`, [
        answered.approvalId,
        mode,
      ]);
    }
    const updated = returned<{ id: string }>(
      await this.dataSource.query(`UPDATE "runs" SET "plan_status" = 'approved', "updated_at" = now() WHERE "id" = $1 AND "plan_status" = 'planning' RETURNING "id"`, [run.id]),
    );
    if (!updated.length) return mode;
    // Sent before the call answers; if it can't go now, again and again in the background until it does or the run ends.
    if (!(await this.sendRules(run))) void this.keepSending(run);
    const person = await this.personOf(answered?.by ?? run.startedBy);
    await this.streams
      .appendEvent(run.id, 'run.plan_approved', { mode, ...(run.permissionMode === 'ask' ? { permissionMode: 'ask' } : {}), by: person })
      .catch((error: unknown) => this.logger.warn(`Run ${run.id}: could not record that its plan was approved: ${String(error)}`));
    // The steps become the run's checklist (contracts/agent-runs.md, "Events": plan.updated); an agent that keeps one replaces it.
    await this.streams
      .appendEvent(run.id, 'plan.updated', { entries: steps.map((content) => ({ content, status: 'pending' })) })
      .catch((error: unknown) => this.logger.warn(`Run ${run.id}: could not record its plan's steps: ${String(error)}`));
    return mode;
  }

  /** Sends the run's rules once its plan is approved, as they are now. False when they didn't go. */
  private async sendRules(run: Run): Promise<boolean> {
    try {
      await this.streams.rules(run.id, await this.runs.rulesFor({ ...run, planStatus: 'approved' }));
      return true;
    } catch (error) {
      this.logger.warn(`Run ${run.id}: its approved plan's rules didn't reach its runner yet: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  /**
   * Sends the rules again, waiting twice as long each time (up to 30 seconds), until they go or the
   * run ends. Until then its runner keeps the planning rules: the agent's changes wait (it is told so).
   */
  async keepSending(run: Run): Promise<void> {
    for (let wait = this.retryMs; ; wait = Math.min(wait * 2, RULES_RETRY_MAX_MS)) {
      await sleep(wait, undefined, { ref: false });
      if (await this.runs.hasEnded(run.id).catch(() => false)) return;
      if (await this.sendRules(run)) return;
    }
  }

  private async statusOf(runId: string): Promise<PlanStatus | null> {
    const rows: Array<{ plan_status: PlanStatus | null }> = await this.dataSource.query(`SELECT "plan_status" FROM "runs" WHERE "id" = $1`, [runId]);
    return rows[0]?.plan_status ?? null;
  }

  /** How the person answered a plan card, as ApprovalsService kept it on the card. */
  private async answerOf(approvalId: string): Promise<PlanAnswer | null> {
    const rows: Array<{ answer: PlanAnswer | null }> = await this.dataSource.query(`SELECT "card"->>'answer' AS "answer" FROM "approvals" WHERE "id" = $1`, [approvalId]);
    return rows[0]?.answer ?? null;
  }

  private async personOf(userId: string): Promise<PersonRef> {
    const rows: Array<{ name: string | null; email: string | null }> = await this.dataSource.query(`SELECT "name", "email" FROM "users" WHERE "id" = $1`, [userId]);
    return { userId, name: rows[0]?.name || rows[0]?.email || '' };
  }
}
