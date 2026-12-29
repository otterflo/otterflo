import type { Run } from '../entities/run.entity.js';
import { DEFAULT_RUN_MODE } from './run-types.js';
import { DEFAULT_EFFORT } from './effort.js';
import type { RunDto } from '../dto/runs.dto.js';
import type { RunLocationFields } from '../../run-locations/services/run-locations.service.js';

/**
 * The run as clients see it. `startedByName` is the person's display name. With `contentHidden`
 * (an owner or admin looking at someone else's chat run), what the run said and did is left out:
 * they see that it exists, its agent, status and cost.
 */
export function toRunDto(run: Run, startedByName: string, options: { contentHidden?: boolean } = {}): RunDto {
  const hidden = options.contentHidden === true;
  return {
    id: run.id,
    workspaceId: run.workspaceId,
    kind: run.kind,
    chatId: run.chatId,
    taskId: run.taskId,
    agent: { id: run.agent.id, name: run.agent.name, harness: run.agent.harness },
    model: { provider: run.model.provider, id: run.model.id },
    startedBy: { userId: run.startedBy, name: startedByName },
    status: run.status,
    mode: run.mode ?? DEFAULT_RUN_MODE,
    effort: run.effort ?? DEFAULT_EFFORT,
    auto: !!run.routing,
    // Plan first (contracts/agent-runs.md, "Plan first"): `mode` is the mode it works in once its plan is approved.
    planFirst: !!run.planStatus,
    planStatus: run.planStatus ?? null,
    // Ask (contracts/agent-runs.md, "Ask"): every change asks, on top of `mode`.
    permissionMode: run.permissionMode ?? null,
    budget: { maxCostCents: run.budget.maxCostCents, maxMinutes: run.budget.maxMinutes },
    usage: {
      inputTokens: run.usage?.inputTokens ?? 0,
      outputTokens: run.usage?.outputTokens ?? 0,
      costCents: run.usage?.costCents ?? null,
    },
    sandbox: run.sandbox,
    summary: hidden ? null : run.summary,
    error: hidden ? null : run.error,
    changedFiles: hidden ? [] : (run.changedFiles ?? []),
    conflicts: hidden ? [] : (run.conflicts ?? []),
    contentHidden: hidden,
    path: !hidden && run.kind === 'fix' ? (run.writeScope?.path ?? null) : null,
    routineId: run.routineId ?? null,
    firingId: run.firingId ?? null,
    posts: run.posts === true,
    sessionId: run.sessionId ?? null,
    // Runs that start runs (contracts/agent-swarms.md, "Run"); `helper`, `swarm` and `helpersWait` are filled in by RunFields.
    parentRunId: run.parentRunId ?? null,
    rootRunId: run.rootRunId ?? null,
    depth: run.depth ?? 0,
    swarmId: run.swarmId ?? null,
    helper: null,
    swarm: null,
    helpersWait: null,
    createdAt: run.createdAt,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
  };
}

/**
 * What placing adds to a run whose content is hidden (`contentHidden`): where it is, why it moved
 * and who pays. The repos a move left changes in are what it worked on, so they are left out.
 */
export function withoutWork(placed: RunLocationFields | undefined): RunLocationFields | undefined {
  return placed?.fallback?.notPushed?.length ? { ...placed, fallback: { ...placed.fallback, notPushed: [] } } : placed;
}

/** A `runs` row read with plain SQL (`SELECT * FROM runs`), as the entity. */
export function rowToRun(row: Record<string, unknown>): Run {
  return {
    id: row.id,
    kind: row.kind,
    taskId: row.task_id ?? null,
    agent: row.agent,
    model: row.model,
    status: row.status,
    mode: row.mode ?? DEFAULT_RUN_MODE,
    effort: row.effort ?? DEFAULT_EFFORT,
    routing: row.routing ?? null,
    planStatus: row.plan_status ?? null,
    permissionMode: row.permission_mode ?? null,
    budget: row.budget,
    usage: row.usage,
    sandbox: row.sandbox ?? null,
    runnerId: row.runner_id ?? null,
    writeScope: row.write_scope ?? null,
    instruction: row.instruction,
    summary: row.summary ?? null,
    error: row.error ?? null,
    changedFiles: row.changed_files ?? [],
    conflicts: row.conflicts ?? [],
    fileChanges: row.file_changes ?? null,
    reviewDoneAt: row.review_done_at ?? null,
    stoppedBy: row.stopped_by ?? null,
    lastSeq: row.last_seq,
    createdAt: row.created_at,
    startedAt: row.started_at ?? null,
    finishedAt: row.finished_at ?? null,
    endedHookAt: row.ended_hook_at ?? null,
    endedHookAttempts: row.ended_hook_attempts ?? 0,
    endedHookNextAt: row.ended_hook_next_at ?? null,
    claimedAt: row.claimed_at ?? null,
    updatedAt: row.updated_at,
    routineId: row.routine_id ?? null,
    firingId: row.firing_id ?? null,
    fixesCheck: row.fixes_check ?? null,
    posts: row.posts === true,
    postCount: Number(row.post_count ?? 0),
    sessionId: row.session_id ?? null,
    parentRunId: row.parent_run_id ?? null,
    rootRunId: row.root_run_id ?? null,
    depth: Number(row.depth ?? 0),
    swarmId: row.swarm_id ?? null,
    wokenAt: row.woken_at ?? null,
    turnEnded: row.turn_ended ?? null,
    workspaceId: row.workspace_id,
    chatId: row.chat_id ?? null,
    messageId: row.message_id ?? null,
    startedBy: row.started_by,
    // Whether the person let this chat run reach their own files (and what others shared with
    // them): where its steps work, so what they read there stays hidden in a shared chat.
    myFiles: row.my_files === true,
  } as Run;
}
