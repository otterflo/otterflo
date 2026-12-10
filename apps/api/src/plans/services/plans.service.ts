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
import { approvedText, CANCELED_TEXT, changeText, cleanPlan, expiredText, NOT_PLANNING_TEXT, PLAN_TOOL, planCardText, type PlanInput } from '../lib/plan-words.js';

/** How often the new rules are sent to the runner before giving up on it. */
const RULES_ATTEMPTS = 3;
const RULES_RETRY_MS = 250;

/** `RETURNING` rows from a `dataSource.query` UPDATE: Postgres answers `[rows, count]`. */
const returned = <T>(result: unknown[]): T[] => (Array.isArray(result[0]) ? (result[0] as T[]) : (result as T[]));

/**
 * Plan first (contracts/agent-runs.md, "Plan first"): `propose_plan` for a run token's run. A run
 * that plans holds the call on a plan card, as a call under Ask waits (McpApprovalsService.hold).
 * Approved, the run's plan status becomes `approved`, so the MCP server applies its mode's rules
 * from its next call, and the runner gets the new rules (`rules` on `otterflo:run-control`) for
 * the agent's sandbox tools and pushes. Change plan answers with the person's feedback; Cancel
 * answers that the run ends (ApprovalsService stops it).
 */
@Injectable()
export class PlansService {
  private readonly logger = new Logger(PlansService.name);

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
    // The mode it works in once approved, lowered to the workspace's highest mode now.
    const mode = await this.runs.modeIn(run.workspaceId, run.mode);
    let allowedBy: string | null = null;
    const refusal = await this.approvals.hold({
      run: { id: run.id, workspaceId: run.workspaceId, startedBy: run.startedBy, agentName: run.agent.name, harness: run.agent.harness },
      tool: PLAN_TOOL,
      args: { ...plan },
      signal,
      card: { ...planCardText(run.agent.name, plan.summary), card: { kind: 'plan', plan, mode } },
      onAllowed: ({ by }) => {
        allowedBy = by;
      },
      denied: async ({ approvalId, message }) =>
        (await this.answerOf(approvalId)) === 'canceled'
          ? { content: [{ type: 'text', text: CANCELED_TEXT }], structuredContent: { status: 'canceled' } }
          : { content: [{ type: 'text', text: changeText(message) }], structuredContent: { status: 'changes_requested', feedback: message } },
      expired: (seconds) => ({ isError: true, content: [{ type: 'text', text: expiredText(seconds) }] }),
    });
    if (refusal) return refusal;
    await this.approve(run, plan.steps, mode, allowedBy ?? run.startedBy);
    return { content: [{ type: 'text', text: approvedText(plan.steps) }], structuredContent: { status: 'approved', mode, steps: plan.steps } };
  }

  /**
   * The plan stands: the run leaves planning (once, whichever request gets there first), the runner
   * gets the run's new rules, and the run's events say so, with the steps as its checklist.
   */
  private async approve(run: Run, steps: readonly string[], mode: RunMode, by: string): Promise<void> {
    const updated = returned<{ id: string }>(
      await this.dataSource.query(`UPDATE "runs" SET "plan_status" = 'approved', "updated_at" = now() WHERE "id" = $1 AND "plan_status" = 'planning' RETURNING "id"`, [run.id]),
    );
    if (!updated.length) return;
    const rules = await this.runs.rulesFor({ ...run, planStatus: 'approved' });
    if (!(await this.sendRules(run.id, rules))) {
      this.logger.error(`Run ${run.id}: its plan was approved, but its new rules could not reach the runner; its sandbox tools stay as they were while it plans.`);
    }
    const person = await this.personOf(by);
    await this.streams
      .appendEvent(run.id, 'run.plan_approved', { mode, by: person })
      .catch((error: unknown) => this.logger.warn(`Run ${run.id}: could not record that its plan was approved: ${String(error)}`));
    // The steps become the run's checklist (contracts/agent-runs.md, "Events": plan.updated); an agent that keeps one replaces it.
    await this.streams
      .appendEvent(run.id, 'plan.updated', { entries: steps.map((content) => ({ content, status: 'pending' })) })
      .catch((error: unknown) => this.logger.warn(`Run ${run.id}: could not record its plan's steps: ${String(error)}`));
  }

  /** Sends the run's new rules to its runner, trying a few times. False when they never got through. */
  private async sendRules(runId: string, rules: Record<string, string>): Promise<boolean> {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.streams.rules(runId, rules);
        return true;
      } catch (error) {
        this.logger.warn(`Run ${runId}: could not send its new rules (attempt ${attempt} of ${RULES_ATTEMPTS}): ${String(error)}`);
        if (attempt >= RULES_ATTEMPTS) return false;
        await sleep(RULES_RETRY_MS);
      }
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
