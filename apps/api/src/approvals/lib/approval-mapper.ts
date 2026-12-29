import type { Run } from '../../runs/entities/run.entity.js';
import type { PermissionMode } from '../../runs/lib/run-types.js';
import type { ApprovalDto } from '../dto/approvals.dto.js';
import type { Approval } from '../entities/approval.entity.js';

/** A card for the API: a run's, with where the run came from, or a local session's, with its agent (`run` null). */
export function toApprovalDto(
  approval: Approval,
  run: (Pick<Run, 'kind' | 'chatId' | 'taskId' | 'agent'> & { permissionMode?: PermissionMode | null }) | null,
  requestedForName: string,
): ApprovalDto {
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
    // Its run's permission mode too: a client leaves Always allow off an Ask run's cards (contracts/agent-runs.md, "Ask").
    run: run
      ? { kind: run.kind, chatId: run.chatId, taskId: run.taskId, agent: { id: run.agent.id, name: run.agent.name }, permissionMode: run.permissionMode ?? null }
      : null,
    agent: run ? null : (approval.agent ?? null),
    // A helper's card is grouped under its lead in the Inbox: ApprovalsService fills it in.
    lead: null,
    // What a start card would start, and a merge card's pull request (contracts/agent-swarms.md, "Approvals", "Asking the person").
    start: approval.card?.kind === 'start' ? approval.card.start : null,
    pullRequest: approval.card?.kind === 'ask_to_merge' ? (approval.card.pullRequest ?? null) : null,
    // A plan-first run's plan (contracts/agent-runs.md, "Plan first").
    plan:
      approval.card?.kind === 'plan'
        ? {
            summary: approval.card.plan.summary,
            steps: approval.card.plan.steps,
            details: approval.card.plan.details ?? null,
            mode: approval.card.mode,
            permissionMode: approval.card.permissionMode ?? null,
            answer: approval.card.answer ?? null,
          }
        : null,
    // What a routine would get more of (contracts/routines.md, "A routine's own rules").
    routine: approval.card?.kind === 'routine' ? { id: approval.card.routineId, raises: approval.card.raises } : null,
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
    card: row.card ?? null,
    createdAt: row.created_at,
    runId: row.run_id ?? null,
    connectionId: row.connection_id ?? null,
    apiKeyId: row.api_key_id ?? null,
    agent: row.agent ?? null,
    workspaceId: row.workspace_id,
    requestedFor: row.requested_for,
    decidedBy: row.decided_by ?? null,
  } as Approval;
}
