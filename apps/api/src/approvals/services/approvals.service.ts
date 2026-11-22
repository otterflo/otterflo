import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { AppError, conflict, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { MCP_APPROVALS_CHANNEL } from '../../runs/lib/run-events.js';
import { RunStreamsService } from '../../runs/services/run-streams.service.js';
import { ToolRulesService } from '../../tool-rules/services/tool-rules.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { toApprovalDto } from '../lib/approval-mapper.js';
import type { ApprovalDto, DecideApprovalDto } from '../dto/approvals.dto.js';
import { Approval, type ApprovalStatus } from '../entities/approval.entity.js';

/**
 * Approval cards: tool calls waiting for the person a run acts for. Only that person can decide.
 * A decision resumes the run through `otterflo:run-control`.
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
  ) {}

  /** The caller's approvals in a workspace, newest first (pending ones by default, for the Inbox). */
  async list(actor: Actor, workspaceId: string, status: ApprovalStatus | 'all' = 'pending'): Promise<ApprovalDto[]> {
    await this.access.membership(actor, workspaceId);
    const rows = await this.approvals.find({
      where: { workspaceId, requestedFor: actor.userId, ...(status === 'all' ? {} : { status }) },
      relations: { run: true },
      order: { createdAt: 'DESC' },
      take: 200,
    });
    const name = displayName(actor);
    return rows.filter((row) => row.run).map((row) => toApprovalDto(row, row.run!, name));
  }

  async decide(actor: Actor, approvalId: string, input: DecideApprovalDto): Promise<ApprovalDto> {
    const approval = isUuid(approvalId) ? await this.approvals.findOne({ where: { id: approvalId }, relations: { run: true } }) : null;
    // Someone else's approval is "not found": only the person the run acts for may know of it.
    if (!approval?.run || approval.requestedFor !== actor.userId) throw notFound('Approval not found.');
    await this.access.membership(actor, approval.workspaceId).catch(() => {
      throw notFound('Approval not found.');
    });
    if (approval.status !== 'pending') throw this.answered(approval.status);

    const message = input.message?.trim() || null;
    const status: ApprovalStatus = input.decision === 'deny' ? 'denied' : 'allowed';
    // Only one decision counts, even when two arrive at once.
    const decided = await this.approvals
      .createQueryBuilder()
      .update()
      .set({ status, decision: input.decision, message, decidedAt: () => 'now()', decidedBy: actor.userId })
      .where('"id" = :id AND "status" = :pending', { id: approval.id, pending: 'pending' })
      .execute();
    if (!decided.affected) {
      const now = await this.approvals.findOne({ where: { id: approval.id }, select: { id: true, status: true } });
      throw this.answered(now?.status ?? 'allowed');
    }

    if (input.decision === 'always_allow') await this.toolRules.allowForPerson(approval.workspaceId, actor.userId, approval.tool);
    const by = { userId: actor.userId, name: displayName(actor) };
    if (approval.source === 'mcp') {
      // The MCP server holds the agent's tool call: wake it on whichever API instance holds it.
      // It also reads the approval every few seconds, so a lost message only slows it down.
      await this.redis.client
        .publish(MCP_APPROVALS_CHANNEL, JSON.stringify({ approvalId: approval.id, status, decision: input.decision, message }))
        .catch((error: unknown) => this.logger.warn(`Could not announce the decision on approval ${approval.id}: ${String(error)}`));
      await this.streams
        .appendEvent(approval.runId, 'approval.resolved', { approvalId: approval.id, decision: input.decision, by })
        .catch((error: unknown) => this.logger.warn(`Could not record the decision on approval ${approval.id}: ${String(error)}`));
      const updated = await this.approvals.findOneByOrFail({ id: approval.id });
      return toApprovalDto(updated, approval.run, by.name);
    }
    try {
      await this.streams.appendEvent(approval.runId, 'approval.resolved', { approvalId: approval.id, decision: input.decision, by });
      await this.streams.resume(approval.runId, { approvalId: approval.id, decision: input.decision, message, by });
    } catch (error) {
      // Without the resume the run would wait forever: put the card back so the person can try again.
      this.logger.error(`Could not resume run ${approval.runId}: ${String(error)}`);
      await this.approvals.update({ id: approval.id }, { status: 'pending', decision: null, message: null, decidedAt: null, decidedBy: null });
      throw new AppError('internal', 'The agent queue is unavailable. Try again in a moment.', 503);
    }
    const updated = await this.approvals.findOneByOrFail({ id: approval.id });
    return toApprovalDto(updated, approval.run, by.name);
  }

  private answered(status: ApprovalStatus): AppError {
    if (status === 'canceled') return conflict('This approval no longer applies: the run ended.');
    if (status === 'expired') return conflict('This approval timed out: nobody answered in time, so the agent was told it could not use the tool.');
    return conflict('This approval was already answered.');
  }
}
