import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, EntityManager, Repository } from 'typeorm';
import { AgentAvailabilityService } from '../../agent-settings/services/agent-availability.service.js';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { AppError, conflict, invalid } from '../../common/lib/errors.js';
import { oneLine } from '../../common/lib/quoted-text.js';
import type { TaskDto } from '../../tasks/dto/tasks.dto.js';
import { TaskComment } from '../../tasks/entities/task-comment.entity.js';
import { type TaskFolder, TasksService } from '../../tasks/services/tasks.service.js';
import { Run } from '../entities/run.entity.js';
import type { RunEndedEvent } from './run-hooks.js';
import { toRunDto } from '../lib/run-mapper.js';
import { macIdOf, runnerIdOf, type RunTree } from '../lib/run-types.js';
import type { RunDto } from '../dto/runs.dto.js';
import { RunsService } from './runs.service.js';
import { CheckFixes } from './check-fixes.js';
import { checkFixInstruction, type RunFixesCheck } from '../lib/check-fix.js';
import type { StartedTaskRunsDto, StartTaskRunDto, StartTaskRunsDto } from '../dto/task-runs.dto.js';
import { AgentSettingsService } from '../../agent-settings/services/agent-settings.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { BUILT_IN_AGENT_ID } from '../lib/agents-catalog.js';

/**
 * Starts on one task take turns on a Postgres advisory lock, and a run-ended hook takes it to
 * check for a newer run (never across a storage call). This is the first key of the two-key
 * form ("ofrt"), so it never meets the run-events leader lock.
 */
const TASK_LOCK = 0x6f66_7274;

/** How many of a person's newest comments on a task are looked at for the words they started a run with. */
const COMMENTS_READ = 200;

function lockTask(manager: EntityManager, workspaceId: string, taskId: string): Promise<unknown> {
  return manager.query('SELECT pg_advisory_xact_lock($1::int, hashtext($2))', [TASK_LOCK, `${workspaceId}:${taskId}`]);
}

/**
 * Saves a run's storage narrowing as its task's folder's root alone, before anything asks for it
 * (RunStorageService.narrowingFor keeps the first one stored): its tokens then list, read and
 * write that root only. Shared, as a task's run is seen by its team. Its app accounts are worked
 * out at its first plugin call, as for any task run.
 */
async function keepToOwnFolder(tx: EntityManager, runId: string, workspaceId: string, taskId: string, tasks: TasksService): Promise<void> {
  const folder = await tasks.folderOf(workspaceId, taskId);
  if (!folder) throw invalid(`${taskId}'s file was not found, so the run has no folder to work in.`);
  await tx.query(`INSERT INTO "run_storage_scopes" ("run_id", "shared", "roots") VALUES ($1, true, $2) ON CONFLICT DO NOTHING`, [runId, [folder.rootId]]);
}

/** What a task run is asked to do: the task, its file, and the folder to work in. */
export function taskInstruction(task: Pick<TaskDto, 'title' | 'description' | 'path'> & { id: string }, folder: TaskFolder): string {
  const where = folder.kind === 'project' ? 'the project folder' : folder.kind === 'team' ? 'the team folder' : 'the folder';
  const parts = [`Work on the task ${task.id}: ${task.title}`];
  if (task.description.trim()) parts.push(task.description.trim());
  parts.push(
    `The task's file is ${task.path}. Work in ${where} ${folder.path}, and save what you make there. ` +
      "Don't change the task's status: it moves to In review when you finish.",
  );
  return parts.join('\n\n');
}

/**
 * What someone asks of the task's agent as they start it (contracts/tasks-api.md, "Words for the agent"),
 * after the task's own instruction: whose words they are, then the words, as their comment has them.
 */
export function noteInstruction(note: Pick<TaskComment, 'content' | 'authorName' | 'authorAgent'>): string {
  const who = note.authorAgent ? `${note.authorAgent.name}, for ${note.authorName},` : note.authorName;
  return `${oneLine(who)} asks for this now. Where the task was worked on before, change what is there instead of starting over:\n\n${note.content}`;
}

/**
 * Agents working on tasks (docs/specs/tasks-and-projects.md, "Agents working on tasks"). A run
 * moves its task to In progress as "<agent> for <person>", and to In review when it finishes.
 * One run at a time per task.
 */
@Injectable()
export class TaskRunsService implements OnModuleInit {
  private readonly logger = new Logger(TaskRunsService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(Run) private readonly runRows: Repository<Run>,
    private readonly runs: RunsService,
    private readonly tasks: TasksService,
    private readonly availability: AgentAvailabilityService,
    private readonly checkFixes: CheckFixes,
    private readonly agentSettings: AgentSettingsService,
    private readonly access: WorkspaceAccessService,
  ) {}

  /**
   * Starts several tasks with one agent, mode and place (contracts/github.md, "Running several at
   * once"): each exactly as `start` would, one after another, so each is placed on its own under
   * the person's rules, budgets and order. A task that can't start now is skipped with the start's
   * own words; nothing else stops the others.
   */
  async startMany(actor: Actor, workspaceId: string, input: StartTaskRunsDto): Promise<StartedTaskRunsDto> {
    // Someone outside the workspace gets its answer once, not a skip per task.
    await this.access.membership(actor, workspaceId);
    const agent = input.agent ?? (await this.agentSettings.resolved(workspaceId)).defaultAgent ?? BUILT_IN_AGENT_ID;
    const result: StartedTaskRunsDto = { started: [], skipped: [] };
    for (const taskId of input.taskIds) {
      try {
        const run = await this.start(actor, taskId, { agent, mode: input.mode, planFirst: input.planFirst, permissionMode: input.permissionMode, where: input.where }, workspaceId);
        result.started.push({ taskId: run.taskId ?? taskId, run });
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        result.skipped.push({ taskId, reason: error.message });
      }
    }
    return result;
  }

  onModuleInit(): void {
    this.runs.onRunEnded((event) => this.ended(event));
  }

  /**
   * Starts an agent on a task: a run with `kind: "task"`, then the task moves to In progress as
   * the agent for the person, assigned to the agent, then the run is queued. 409 while another
   * run is on the task. When the run can't be queued, the task goes back to where it was. What the
   * person asks for now (`note`) is their comment, saved with the run and gone when it can't start.
   */
  async start(
    actor: Actor,
    taskId: string,
    input: StartTaskRunDto,
    workspaceId?: string,
    /**
     * For a routine's run (contracts/routines.md): the routine and firing it records,
     * and what to tell the agent after the task's own instruction.
     */
    options: {
      routine?: { routineId: string; firingId: string };
      extraInstruction?: string;
      /**
       * A failed check the API read from GitHub itself (a watched pull request's wake,
       * contracts/github.md, "Watching a pull request"): the run is a check fix, and
       * `extraInstruction` says what to fix.
       */
      checkedFix?: RunFixesCheck;
      /**
       * Keep the run to its task's own folder (a routine lane's run, contracts/routines.md, "What a
       * lane's run reaches"): its storage narrowing is that folder's root alone, saved with the run.
       */
      ownFolderOnly?: boolean;
      /**
       * A helper a lead started (contracts/agent-swarms.md): its place in the tree, acting for the
       * lead's person. Its lines (`extraInstruction`) come after its task's instruction.
       */
      helper?: RunTree;
      /** The run `extraInstruction` tells of: the one a move carries on, or whose card was answered (contracts/chat-sharing.md, "Moved runs"). */
      tellsOf?: string;
      /** The run this one goes on for: what its person asked for as they started it is told again. */
      carriesOn?: string;
    } = {},
  ): Promise<RunDto> {
    const target = await this.tasks.forRun(actor, taskId, workspaceId);
    const { task } = target;
    const agent = await this.availability.find(input.agent);
    if (!agent) {
      throw invalid(`There is no agent "${input.agent}". To hand the task to an assistant that works over MCP, assign it to them instead.`);
    }
    if (agent.kind === 'mcp') {
      throw invalid(`${agent.name} works over MCP, so Otterflo can't start it. Assign the task to ${agent.name} instead: it picks the task up with next_task.`);
    }
    // A run sent to a remote runner or the person's Mac needs the agent there, not on this server's runners: prepare checks it.
    if (!agent.available && !runnerIdOf(input.where) && !macIdOf(input.where) && !/^(auto|server:)/i.test(input.where ?? '')) {
      throw invalid(
        `${agent.name} can't run tasks on this server yet. Pick another agent, or assign the task to ${agent.name} so it picks the task up over MCP.`,
      );
    }
    // "Fix the failing check": the pull request must be the task's, and the check must have failed.
    const verified = input.fixesCheck ? await this.checkFixes.verify({ workspaceId: target.workspaceId, taskId: task.id }, input.fixesCheck) : null;
    // The failing job's log goes in the instruction only; the run keeps the claim (contracts/github.md, "Logs of failing checks").
    const { logs, ...claimedFix } = verified ?? { logs: undefined };
    const claimed = verified ? (claimedFix as RunFixesCheck) : null;
    const fix = options.checkedFix ?? claimed;
    const comment = input.note ? this.tasks.draftComment({ actor }, target.workspaceId, task.id, input.note) : null;
    // Without words of its own, a run that goes on for another hears that one's, and so does a plain start after one that failed.
    const goesOn = Boolean(options.carriesOn) || !(input.fixesCheck || options.extraInstruction || options.routine || options.helper);
    const words = comment ? noteInstruction(comment) : goesOn ? await this.askedBefore(actor, target.workspaceId, task.id, options.carriesOn) : null;
    const prepared = await this.runs.prepare({
      workspaceId: target.workspaceId,
      kind: 'task',
      startedBy: actor,
      instruction: [taskInstruction(task, target.folder), words, options.extraInstruction, claimed ? checkFixInstruction(claimed, logs) : null].filter(Boolean).join('\n\n'),
      fixesCheck: fix,
      agent: agent.id,
      model: input.model ?? null,
      effort: input.effort ?? null,
      budget: input.budget ?? null,
      mode: input.mode ?? null,
      planFirst: input.planFirst === true,
      permissionMode: input.permissionMode ?? null,
      where: input.where ?? null,
      taskId: task.id,
      routine: options.routine ?? null,
      tree: options.helper ?? null,
      tellsOf: options.tellsOf ?? null,
    });

    // Starts on one task take turns, so two at once can't both pass the check.
    const outcome = await this.dataSource.transaction(async (tx): Promise<{ created: Run } | { busy: Run }> => {
      await lockTask(tx, target.workspaceId, task.id);
      const active = await this.runs.activeOnTask(target.workspaceId, task.id, tx);
      if (active) return { busy: active };
      const created = await this.runs.insert(prepared, tx);
      if (comment) await tx.save(comment);
      if (options.ownFolderOnly) await keepToOwnFolder(tx, created.id, target.workspaceId, task.id, this.tasks);
      return { created };
    });
    if ('busy' in outcome) {
      const { busy } = outcome;
      const person = await this.runs.personName(busy, actor);
      throw conflict(`${busy.agent.name} is already working on ${task.id} for ${person}. Wait for it to finish, or stop it.`, { runId: busy.id });
    }
    const run = outcome.created;
    const acting = { id: agent.id, name: agent.name };

    try {
      await this.tasks.setStatusAs({
        workspaceId: target.workspaceId,
        taskId: task.id,
        userId: actor.userId,
        status: 'in_progress',
        agent: acting,
        startedBy: actor.userId,
        // The agent works on it now, so the board and "assigned to" show the agent.
        assignee: `agent:${agent.id}`,
      });
    } catch (error) {
      // The run never started: take it back, with what was asked of it, so the task shows neither.
      await this.dataSource
        .transaction(async (tx) => {
          if (comment) await tx.delete(TaskComment, { id: comment.id });
          await tx.delete(Run, { id: run.id });
        })
        .catch(() => undefined);
      throw error;
    }
    try {
      await this.runs.enqueue(run);
    } catch (error) {
      // No agent will work on it: the task goes back to its status and assignee from before. A
      // person who moved it meanwhile keeps the status; the assignee still goes back.
      await this.tasks
        .setStatusAs({
          workspaceId: target.workspaceId,
          taskId: task.id,
          userId: actor.userId,
          status: task.status ?? 'todo',
          agent: acting,
          onlyFrom: ['in_progress'],
          assignee: task.assignee ? `${task.assignee.type}:${task.assignee.id}` : null,
          assigneeIf: `agent:${agent.id}`,
          guard: async () => !(await this.newerRun(target.workspaceId, task.id, run.id)),
        })
        .catch((revertError: unknown) =>
          this.logger.error(`Run ${run.id} could not be queued, and ${task.id} could not go back to ${task.status}: ${String(revertError)}`),
        );
      // Nobody was asked for it, so it isn't on the task either: the person asks again.
      if (comment) {
        await this.dataSource.manager
          .delete(TaskComment, { id: comment.id })
          .catch((deleteError: unknown) => this.logger.error(`Run ${run.id} could not be queued, and its comment on ${task.id} stays: ${String(deleteError)}`));
      }
      throw error;
    }
    if (comment) this.tasks.commented(comment);
    return toRunDto(run, displayName(actor));
  }

  /**
   * What this person asked for as they started the run a new one goes on for: `carriesOn`, else the task's
   * newest, when that was theirs and failed, so what they asked for wasn't done. Its instruction has the
   * words, first hand or told again: the longest of their comments found in it, as a shorter one there is
   * only the start of them.
   */
  private async askedBefore(actor: Actor, workspaceId: string, taskId: string, carriesOn?: string): Promise<string | null> {
    const run = carriesOn
      ? await this.runRows.findOneBy({ id: carriesOn })
      : await this.runRows.findOne({ where: { workspaceId, taskId }, order: { createdAt: 'DESC' } });
    if (run?.startedBy !== actor.userId || (!carriesOn && run.status !== 'failed')) return null;
    const notes = (await this.tasks.commentsBy(actor.userId, workspaceId, taskId, COMMENTS_READ)).map(noteInstruction);
    return notes.filter((note) => run.instruction.includes(note)).sort((a, b) => b.length - a.length)[0] ?? null;
  }

  /**
   * When a run ends, its task goes back to the person who started it (unless someone assigned it
   * elsewhere meanwhile), so it shows in their My tasks. A finished run also moves the task to In
   * review, as the agent for the person, if it is still In progress; failed and stopped runs
   * leave its status where it is, and so does a person who moved it meanwhile. The hook fires at
   * least once, so this is safe to repeat. A newer run on the task has the say: that is checked
   * before each save, and the save is made on the version read, so a start that moves the task
   * in between is read and checked again. Storage being down throws, so the hook is tried again.
   */
  private async ended(event: RunEndedEvent): Promise<void> {
    if (event.kind !== 'task' || !event.taskId) return;
    const finished = event.status === 'finished';
    if (!finished && event.status !== 'failed' && event.status !== 'stopped') return;
    const taskId = event.taskId;
    const run = await this.runRows.findOneBy({ id: event.runId });
    if (!run) return;
    try {
      await this.tasks.setStatusAs({
        workspaceId: event.workspaceId,
        taskId,
        userId: event.startedBy.userId,
        ...(finished ? { status: 'in_review' as const, onlyFrom: ['in_progress' as const] } : {}),
        agent: { id: run.agent.id, name: run.agent.name },
        assignee: `user:${event.startedBy.userId}`,
        assigneeIf: `agent:${run.agent.id}`,
        guard: async () => !(await this.newerRun(event.workspaceId, taskId, event.runId)),
      });
    } catch (error) {
      // The person left, lost access to the team, or the file is gone or broken: another try
      // won't help. Storage being down will pass.
      if (!(error instanceof AppError) || error.code === 'storage_unavailable') throw error;
      const what = finished ? 'move to In review' : `go back to ${event.startedBy.name}`;
      this.logger.warn(`Run ${event.runId} ${event.status}, but ${taskId} could not ${what}: ${error.message}`);
    }
  }

  /**
   * Whether a run newer than `runId` was started on the task: it has the say over the task then.
   * Takes the task's lock, so a start creating a run right now is waited for.
   */
  private newerRun(workspaceId: string, taskId: string, runId: string): Promise<boolean> {
    return this.dataSource.transaction(async (tx) => {
      await lockTask(tx, workspaceId, taskId);
      const newer: unknown[] = await tx.query(
        `SELECT 1 FROM runs WHERE workspace_id = $1 AND task_id = $2 AND id <> $3
           AND created_at > (SELECT created_at FROM runs WHERE id = $3) LIMIT 1`,
        [workspaceId, taskId, runId],
      );
      return newer.length > 0;
    });
  }
}
