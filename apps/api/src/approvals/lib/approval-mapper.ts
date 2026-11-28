import type { Run } from '../../runs/entities/run.entity.js';
import type { ApprovalDto } from '../dto/approvals.dto.js';
import type { Approval } from '../entities/approval.entity.js';

export function toApprovalDto(approval: Approval, run: Pick<Run, 'kind' | 'chatId' | 'taskId' | 'agent'>, requestedForName: string): ApprovalDto {
  return {
    id: approval.id,
    runId: approval.runId,
    tool: approval.tool,
    title: approval.title,
    details: approval.details,
    input: approval.input ?? {},
    requestedFor: { userId: approval.requestedFor, name: requestedForName },
    createdAt: approval.createdAt,
    status: approval.status,
    decision: approval.decision,
    message: approval.message,
    decidedAt: approval.decidedAt,
    expiresAt: approval.expiresAt ?? null,
    plugin: approval.plugin ?? null,
    run: { kind: run.kind, chatId: run.chatId, taskId: run.taskId, agent: { id: run.agent.id, name: run.agent.name } },
  };
}

/** An `approvals` row read with plain SQL, as the entity. */
export function rowToApproval(row: Record<string, unknown>): Approval {
  return {
    id: row.id,
    tool: row.tool,
    title: row.title,
    details: row.details,
    input: row.input ?? {},
    status: row.status,
    decision: row.decision ?? null,
    message: row.message ?? null,
    decidedAt: row.decided_at ?? null,
    source: row.source ?? 'worker',
    expiresAt: row.expires_at ?? null,
    usedAt: row.used_at ?? null,
    plugin: row.plugin ?? null,
    createdAt: row.created_at,
    runId: row.run_id,
    workspaceId: row.workspace_id,
    requestedFor: row.requested_for,
    decidedBy: row.decided_by ?? null,
  } as Approval;
}
