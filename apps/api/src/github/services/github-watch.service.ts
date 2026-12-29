import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DataSource, type EntityManager, IsNull, type Repository } from 'typeorm';
import { type Actor, actorAgent } from '../../auth/lib/actor.js';
import { AppError } from '../../common/lib/errors.js';
import { Chat } from '../../chats/entities/chat.entity.js';
import { ChatMessage } from '../../chats/entities/chat-message.entity.js';
import { ChatEventsService } from '../../chats/services/chat-events.service.js';
import { Run } from '../../runs/entities/run.entity.js';
import type { CheckLog, RunFixesCheck } from '../../runs/lib/check-fix.js';
import { type RunWhere, whereOf } from '../../runs/lib/run-types.js';
import type { RunEndedEvent } from '../../runs/services/run-hooks.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { TaskRunsService } from '../../runs/services/task-runs.service.js';
import { GithubTaskBranch } from '../entities/github-task-branch.entity.js';
import { GITHUB_AGENT, WATCH_LIMITS, type WatchEvent, type WatchStop } from '../lib/github-types.js';
import { failedCheckOf, macAwayNote, wakeInstruction, withEvents } from '../lib/watch.js';
import { GithubBranchesService } from './github-branches.service.js';
import { GithubCheckLogsService } from './github-check-logs.service.js';
import { GithubInstallationsService, linkOf } from './github-installations.service.js';

/** A run of the conversation that is still going: a lead waiting for the agents it started too. */
const ACTIVE = ['queued', 'running', 'waiting_approval', 'waiting_helpers'];

/** How a conversation's run ran: a new one in it runs the same way. */
type StartLike = { agent: string | null; model: Run['model'] | null; mode: Run['mode'] | null; where: RunWhere | null };

/** Why a wake didn't start a run now: it waits, or it was dropped (with a note), or watching stopped. */
type WakeOutcome = { started: string } | { waiting: 'busy' | 'not_due' | 'retry' } | { dropped: string } | { stopped: WatchStop } | { skipped: true };

/**
 * Watching a pull request (contracts/github.md, "Watching a pull request"): GitHub's events on a
 * watched pull request (a failed check, someone else's review or review comment, a conflict) wait
 * 2 minutes for more, then wake the conversation once with all of them: a new run where its last
 * run ran, as its person, in its mode. A conversation already running gets them when that run
 * ends, as its next message. Watching stops when the pull request is merged or closed, after 10
 * wakes in a row with no new commits pushed, when a person turns it off, or when the person can no
 * longer reach the repo's folder. A wake for a person's Mac waits there, queued, up to a day
 * (contracts/remote-runners.md, "When the Mac is away"); one that never started leaves a note.
 */
@Injectable()
export class GithubWatchService implements OnModuleInit {
  private readonly logger = new Logger(GithubWatchService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(GithubTaskBranch) private readonly branches: Repository<GithubTaskBranch>,
    @InjectRepository(Run) private readonly runs: Repository<Run>,
    private readonly runsService: RunsService,
    private readonly taskRuns: TaskRunsService,
    private readonly conversationBranches: GithubBranchesService,
    private readonly installations: GithubInstallationsService,
    private readonly checkLogs: GithubCheckLogsService,
    private readonly chatEvents: ChatEventsService,
  ) {}

  onModuleInit(): void {
    this.runsService.onRunEnded((event) => this.runEnded(event));
  }

  // --- what GitHub says ------------------------------------------------------------------------

  /**
   * Keeps GitHub's events for a watched branch's next wake: the first starts a 2-minute window,
   * the others join it. Nothing for a branch that isn't watched. True when kept.
   */
  async note(rowId: string, events: readonly WatchEvent[], now = new Date()): Promise<boolean> {
    if (!events.length) return false;
    const kept = await this.dataSource.transaction(async (tx) => {
      const row = await tx.findOne(GithubTaskBranch, { where: { id: rowId }, lock: { mode: 'pessimistic_write' } });
      if (!row?.watch) return false;
      await tx.update(
        GithubTaskBranch,
        { id: rowId },
        { watchPending: withEvents(row.watchPending, events), watchDueAt: row.watchDueAt ?? new Date(now.getTime() + WATCH_LIMITS.coalesceMs) },
      );
      return true;
    });
    return kept;
  }

  /** New commits were pushed to the branch: wakes in a row without progress start again from 0. */
  async progress(rowId: string): Promise<void> {
    await this.branches.update({ id: rowId }, { watchIdleWakes: 0 });
  }

  /** Watching stops, saying why; what waited is dropped. */
  async stop(rowId: string, reason: WatchStop): Promise<void> {
    const result = await this.branches
      .createQueryBuilder()
      .update(GithubTaskBranch)
      .set({ watch: false, watchStoppedReason: reason, watchPending: null, watchDueAt: null })
      .where('id = :id AND watch = true', { id: rowId })
      .execute();
    if (result.affected) await this.conversationBranches.updatedById(rowId);
  }

  // --- wakes -----------------------------------------------------------------------------------

  /** Wakes every watched branch whose events are due (GithubWatchSweepService, every 15 seconds). Returns the runs started. */
  async sweep(now = new Date()): Promise<string[]> {
    const due: Array<{ id: string }> = await this.dataSource.query(
      `SELECT "id" FROM "github_task_branches" WHERE "watch_pending" IS NOT NULL AND "watch_due_at" <= $1 ORDER BY "watch_due_at" LIMIT 50`,
      [now],
    );
    const started: string[] = [];
    for (const { id } of due) {
      try {
        const outcome = await this.wake(id, now);
        if ('started' in outcome) started.push(outcome.started);
      } catch (error) {
        this.logger.warn(`Watch ${id}: the wake failed and is tried again: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return started;
  }

  /**
   * One wake of a branch's conversation with the events that wait, when they are due: claimed
   * first (its due time moves a minute on), so two instances never wake it twice.
   */
  async wake(rowId: string, now = new Date()): Promise<WakeOutcome> {
    // An UPDATE's raw answer is [rows, count].
    const [claimed] = (await this.dataSource.query(
      `UPDATE "github_task_branches" SET "watch_due_at" = now() + interval '1 minute'
       WHERE "id" = $1 AND "watch_pending" IS NOT NULL AND "watch_due_at" <= $2 RETURNING "id"`,
      [rowId, now],
    )) as [Array<{ id: string }>, number];
    const row = claimed.length ? await this.branches.findOneBy({ id: rowId }) : null;
    if (!row) return { waiting: 'not_due' };
    const events = row.watchPending ?? [];
    if (!row.watch || !events.length) {
      await this.branches.update({ id: row.id }, { watchPending: null, watchDueAt: null });
      return { skipped: true };
    }
    if (row.watchIdleWakes >= WATCH_LIMITS.idleWakes) {
      await this.stop(row.id, 'no_progress');
      return { stopped: 'no_progress' };
    }
    const mount: Array<{ repo: string; team_id: string; installation_id: string }> = await this.dataSource.query(
      `SELECT "repo", "team_id", "installation_id" FROM "repo_mounts" WHERE "id" = $1`,
      [row.mountId],
    );
    if (!mount[0]) return { skipped: true };
    const last = await this.lastRun(row);
    const personId = last?.startedBy ?? row.startedBy ?? (row.chatId ? (await this.dataSource.getRepository(Chat).findOneBy({ id: row.chatId }))?.createdBy : null) ?? null;
    if (!personId) return this.drop(row, "A wake couldn't start: nobody's run is on this branch yet.");
    if (!(await this.reaches(row.workspaceId, personId, mount[0].team_id))) {
      await this.stop(row.id, 'no_access');
      return { stopped: 'no_access' };
    }
    if (await this.running(row)) {
      // The conversation is busy: the events stay due, and become its next message when its run ends (runEnded).
      await this.branches.update({ id: row.id }, { watchDueAt: () => 'now()' });
      return { waiting: 'busy' };
    }
    const person = await this.actorOf(personId, row.workspaceId);
    if (!person) return this.drop(row, "A wake couldn't start: its person is no longer in the workspace.");
    const failed = failedCheckOf(events);
    // The end of each failing Actions job's log, so the agent sees the real error (contracts/github.md, "Logs of failing checks").
    const logs = failed ? await this.failedLogs(row, mount[0], events, failed.headSha) : [];
    const text = wakeInstruction({ repo: mount[0].repo, number: row.prNumber ?? 0, url: row.prUrl, branch: row.branch, events, logs });
    const fix: RunFixesCheck | null =
      failed && row.prNumber !== null
        ? {
            mountId: row.mountId,
            repo: mount[0].repo,
            branch: row.branch,
            pullRequest: row.prNumber,
            headSha: failed.headSha ?? row.headSha ?? row.pushedSha ?? '',
            check: { name: failed.name, conclusion: failed.conclusion, url: failed.url },
          }
        : null;
    const start = {
      agent: last?.agent.id ?? null,
      model: last?.model ?? null,
      mode: last?.mode ?? null,
      where: last ? whereOf(last.sandbox) : null,
    };
    let runId: string;
    try {
      runId = await this.startIn(row, person, { message: text, instruction: text, fix, start, fromGithub: true });
    } catch (error) {
      if (error instanceof AppError && error.getStatus() === 409) {
        await this.branches.update({ id: row.id }, { watchDueAt: () => 'now()' });
        return { waiting: 'busy' };
      }
      if (error instanceof AppError && error.getStatus() < 500) return this.drop(row, `A wake couldn't start: ${error.message}`);
      // Redis or a service down: the claim lapses in a minute, and the next sweep tries again.
      throw error;
    }
    await this.branches
      .createQueryBuilder()
      .update(GithubTaskBranch)
      .set({
        watchPending: null,
        watchDueAt: null,
        watchWakes: () => 'watch_wakes + 1',
        watchIdleWakes: () => 'watch_idle_wakes + 1',
        watchRunId: runId,
        watchNote: null,
      })
      .where('id = :id', { id: row.id })
      .execute();
    await this.conversationBranches.updatedById(row.id);
    return { started: runId };
  }

  /** The logs of the failed checks the events name, on their commit, while the workspace's link serves the repo; none otherwise. */
  private async failedLogs(row: GithubTaskBranch, mount: { repo: string; installation_id: string }, events: readonly WatchEvent[], headSha: string | null): Promise<CheckLog[]> {
    const sha = headSha ?? row.headSha ?? row.pushedSha;
    if (!sha) return [];
    const installation = await this.installations.forWorkspace(row.workspaceId).catch(() => null);
    if (!this.installations.connected(installation, mount.installation_id)) return [];
    const names = events.flatMap((event) => (event.kind === 'check_failed' ? [event.name] : []));
    return this.checkLogs.forFailed(linkOf(installation!), mount.repo, sha, names, { orAll: true });
  }

  /** What waited is dropped, with a note on the strip. */
  private async drop(row: GithubTaskBranch, note: string): Promise<WakeOutcome> {
    await this.branches.update({ id: row.id }, { watchPending: null, watchDueAt: null, watchNote: note.slice(0, 500) });
    await this.conversationBranches.updatedById(row.id);
    return { dropped: note };
  }

  /**
   * A new run in a branch's conversation, as its last run ran (its agent, model, mode and place):
   * a watched pull request's wake, and "Ask Otterflo to fix" (ConversationAskService, shared here,
   * contracts/pull-request-review.md, "Asking Otterflo"). In a chat, a message whose text is
   * `message`, from GitHub for a wake and from the person for an ask; a task's run gets
   * `instruction` after its task's own.
   */
  async startIn(
    row: GithubTaskBranch,
    person: Actor,
    input: { message: string; instruction: string; fix: RunFixesCheck | null; start?: StartLike; fromGithub: boolean },
  ): Promise<string> {
    const start = input.start ?? (await this.startOf(row));
    return row.taskId ? this.wakeTask(row, person, input.instruction, input.fix, start) : this.wakeChat(row, person, input, start);
  }

  /** How the conversation's newest run ran: a new one runs the same way. */
  async startOf(row: GithubTaskBranch): Promise<StartLike> {
    const last = await this.lastRun(row);
    return { agent: last?.agent.id ?? null, model: last?.model ?? null, mode: last?.mode ?? null, where: last ? whereOf(last.sandbox) : null };
  }

  private async wakeTask(row: GithubTaskBranch, person: Actor, text: string, fix: RunFixesCheck | null, start: StartLike): Promise<string> {
    if (!start.agent) throw new AppError('invalid', 'no run of the task to start again.', 400);
    const run = await this.taskRuns.start(
      person,
      row.taskId!,
      { agent: start.agent, model: start.model ?? undefined, mode: start.mode ?? undefined, where: start.where ?? undefined },
      row.workspaceId,
      { extraInstruction: text, checkedFix: fix ?? undefined },
    );
    return run.id;
  }

  /** A message in the chat (from GitHub for a wake, from the person for an ask), and the run that answers it: as a routine's chat message is. */
  private async wakeChat(
    row: GithubTaskBranch,
    person: Actor,
    input: { message: string; instruction: string; fix: RunFixesCheck | null; fromGithub: boolean },
    start: StartLike,
  ): Promise<string> {
    const { fix } = input;
    const chatId = row.chatId!;
    // A deleted chat is gone too (contracts/product-api.md, "Pin, archive and delete").
    const chat = await this.dataSource.getRepository(Chat).findOneBy({ id: chatId, deletedAt: IsNull() });
    if (!chat) throw new AppError('not_found', 'the chat is gone.', 404);
    const agent = start.agent ?? chat.agentId;
    if (!agent) throw new AppError('invalid', 'the chat has no agent to answer it.', 400);
    const created = await this.dataSource.transaction(async (tx) => {
      // Messages in one chat take turns: one run at a time per chat; a deletion too.
      const locked = await tx.findOne(Chat, { where: { id: chatId }, lock: { mode: 'pessimistic_write' } });
      // Deleted since it was read (contracts/product-api.md, "Pin, archive and delete").
      if (!locked || locked.deletedAt) throw new AppError('not_found', 'the chat is gone.', 404);
      if (await this.runsService.activeInChat(chatId, tx)) throw new AppError('conflict', 'the chat is busy.', 409);
      const tellsOfRoots = await this.folderOf(row, tx);
      const saved = await tx.save(
        tx.create(ChatMessage, {
          chatId,
          role: 'user',
          content: input.message,
          attachments: [],
          authorUserId: person.userId,
          authorName: person.name || person.email,
          authorAgent: input.fromGithub ? { ...GITHUB_AGENT } : actorAgent(person),
          sourceRoots: tellsOfRoots,
        }),
      );
      const run = await this.runsService.create(
        {
          workspaceId: row.workspaceId,
          kind: 'chat',
          startedBy: person,
          instruction: input.instruction,
          agent,
          model: start.model,
          mode: start.mode,
          where: start.where,
          chatId,
          messageId: saved.id,
          fixesCheck: fix,
          tellsOfRoots,
        },
        tx,
      );
      await tx.update(ChatMessage, { id: saved.id }, { runId: run.id });
      await tx.update(Chat, { id: chatId }, { updatedAt: () => 'now()' });
      return run;
    });
    // A person asked: the others in the chat hear it, as of any message of theirs.
    if (!input.fromGithub) this.chatEvents.messagesChanged(chat);
    await this.runsService.enqueue(created);
    return created.id;
  }

  /** The folder of a branch's repo: a shared chat hides what it is told of the repo, and what its run says after, from readers who can't open it. */
  async folderOf(row: GithubTaskBranch, db: Pick<EntityManager, 'query'> = this.dataSource): Promise<string[] | null> {
    const folder: Array<{ root_id: string }> = await db.query(`SELECT t."root_id" FROM "repo_mounts" m JOIN "teams" t ON t."id" = m."team_id" WHERE m."id" = $1`, [row.mountId]);
    return folder[0] ? [folder[0].root_id] : null;
  }

  /** The conversation's newest run: where a wake runs, as whom, in which mode. */
  async lastRun(row: GithubTaskBranch): Promise<Run | null> {
    return row.chatId
      ? this.runs.findOne({ where: { chatId: row.chatId }, order: { createdAt: 'DESC' } })
      : this.runs
          .createQueryBuilder('run')
          .where('run.workspaceId = :workspaceId AND upper(run.taskId) = upper(:taskId)', { workspaceId: row.workspaceId, taskId: row.taskId })
          .orderBy('run.createdAt', 'DESC')
          .getOne();
  }

  async running(row: GithubTaskBranch): Promise<boolean> {
    const rows: unknown[] = row.chatId
      ? await this.dataSource.query(`SELECT 1 FROM "runs" WHERE "chat_id" = $1 AND "status" = ANY($2) AND "finished_at" IS NULL LIMIT 1`, [row.chatId, ACTIVE])
      : await this.dataSource.query(`SELECT 1 FROM "runs" WHERE "workspace_id" = $1 AND upper("task_id") = upper($2) AND "status" = ANY($3) AND "finished_at" IS NULL LIMIT 1`, [
          row.workspaceId,
          row.taskId,
          ACTIVE,
        ]);
    return rows.length > 0;
  }

  /** Whether a person may still use a mount: a member who reads its team folder. */
  async reaches(workspaceId: string, userId: string, teamId: string): Promise<boolean> {
    const rows: unknown[] = await this.dataSource.query(
      `SELECT 1 FROM "workspace_members" m JOIN "teams" t ON t."id" = $3 AND t."workspace_id" = m."workspace_id"
       WHERE m."workspace_id" = $1 AND m."user_id" = $2
         AND (m."role" LIKE '%owner%' OR m."role" LIKE '%admin%' OR t."is_general"
              OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = m."user_id"))`,
      [workspaceId, userId, teamId],
    );
    return rows.length > 0;
  }

  async actorOf(userId: string, workspaceId: string): Promise<Actor | null> {
    const rows: Array<{ id: string; name: string | null; email: string; image: string | null }> = await this.dataSource.query(
      `SELECT u."id", u."name", u."email", u."image" FROM "users" u JOIN "workspace_members" m ON m."user_id" = u."id" AND m."workspace_id" = $2 WHERE u."id" = $1`,
      [userId, workspaceId],
    );
    const user = rows[0];
    return user ? { userId: user.id, name: user.name ?? '', email: user.email, image: user.image, apiKey: null, activeWorkspaceId: workspaceId } : null;
  }

  // --- runs that end ---------------------------------------------------------------------------

  /**
   * A conversation's run ended: events that waited for it wake the conversation now, as its next
   * message. A wake's own run that a person's Mac never picked up within its day leaves a note.
   */
  async runEnded(event: RunEndedEvent): Promise<void> {
    const conversation = event.chatId ? { chatId: event.chatId } : event.taskId ? { workspaceId: event.workspaceId, taskId: event.taskId } : null;
    if (!conversation) return;
    const rows = await this.branches.find({ where: conversation, select: { id: true, watchPending: true, watchDueAt: true, watchRunId: true } });
    for (const row of rows) {
      if (row.watchRunId === event.runId && event.status === 'failed') await this.noteMacAway(row.id, event.runId);
      if (!row.watchPending?.length || !row.watchDueAt) continue;
      // Within its 2-minute window it waits for the sweep; past it (it waited for this run), it wakes now.
      if (row.watchDueAt.getTime() > Date.now()) continue;
      await this.wake(row.id).catch((error: unknown) => this.logger.warn(`Watch ${row.id}: ${error instanceof Error ? error.message : String(error)}`));
    }
  }

  /** A wake's run on a person's Mac that never started: the Mac stayed offline its whole day. */
  private async noteMacAway(rowId: string, runId: string): Promise<void> {
    const rows: Array<{ claimed_at: Date | null; kind: string | null; name: string | null }> = await this.dataSource.query(
      `SELECT r."claimed_at", r."sandbox"->>'kind' AS "kind", n."name" FROM "runs" r LEFT JOIN "runners" n ON n."id" = r."runner_id" WHERE r."id" = $1`,
      [runId],
    );
    const run = rows[0];
    if (!run || run.claimed_at || run.kind !== 'mac') return;
    await this.branches.update({ id: rowId }, { watchNote: macAwayNote(run.name ?? 'the Mac') });
    await this.conversationBranches.updatedById(rowId);
  }
}
