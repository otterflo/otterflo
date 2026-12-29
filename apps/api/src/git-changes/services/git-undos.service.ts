import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DataSource, In, Not, type Repository } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { repoName } from '../../chats/lib/branch-work.js';
import { chatUrl, taskUrl } from '../../common/lib/app-links.js';
import { AppError, conflict, forbidden, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { changeTitle } from '../../files-home/lib/repo-changes.js';
import { GithubTaskBranch } from '../../github/entities/github-task-branch.entity.js';
import { undoAsk } from '../../github/lib/ask-texts.js';
import { GITHUB_PROVIDER, type GithubProvider } from '../../github/lib/github-provider.js';
import { ConversationAskService } from '../../github/services/conversation-ask.service.js';
import { GithubBranchesService } from '../../github/services/github-branches.service.js';
import { GithubInstallationsService, linkOf } from '../../github/services/github-installations.service.js';
import { GithubRunsService } from '../../github/services/github-runs.service.js';
import { RepoMountsService } from '../../github/services/repo-mounts.service.js';
import { Run } from '../../runs/entities/run.entity.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { GitTurnChange } from '../entities/git-turn-change.entity.js';
import { GitTurnUndo } from '../entities/git-turn-undo.entity.js';
import type { ReportCommit, TurnUndoView, UndoAbility, UndoState } from '../lib/change-types.js';
import type { RevertResult } from '../lib/git-jobs.js';
import { currentUndo, UNDO_WORDS, type UndoFacts, undoAbility, undoMode, undoRefusal, undoView, worse } from '../lib/undo.js';
import { GitJobError, GitJobsClient } from './git-jobs.client.js';

/** A drop the session's next run applies first (contracts/git-changes.md, "Drop"). */
export interface ContextDrop {
  undoId: string;
  runId: string;
  turn: number;
  startSha: string;
  endSha: string;
  /** What the "Undo: <title>" commit and the agent's note call the turn (`undoneAs`). */
  title: string;
}

/** A runner's report of a drop it applied: `POST /internal/runs/:runId/github/undos/:undoId`. */
export interface UndoReport {
  state: 'done' | 'conflict' | 'moot' | 'failed';
  sha?: string | null;
  files?: string[] | null;
  message?: string | null;
}

const UNDO_REPORT_STATES = new Set(['done', 'conflict', 'moot', 'failed']);

/**
 * What the commit that undoes a turn calls it: a task's turn by what was asked. That commit reaches
 * GitHub, and what a person said in a chat is for the chat's own people, so a chat's turn goes by
 * its newest commit, as anyone else sees the chat's work.
 */
function undoneAs(turn: { chatId: string | null; title: string; commits: readonly ReportCommit[]; branch: string; repo: string }, chatTitle: string | null): string {
  if (!turn.chatId) return turn.title;
  const subjects = turn.commits.map((commit) => commit.subject).reverse();
  return changeTitle({ pullTitle: null, subjects, branch: turn.branch, repoName: repoName(turn.repo), owner: { kind: 'theirs', chatTitle } });
}

/**
 * Undo this turn (contracts/git-changes.md, "Undo this turn"): a turn not pushed is dropped from
 * its session's checkout at that session's next run; a pushed one is reversed by a new commit a
 * server runner makes in its mirror and pushes (a git job). History on GitHub is never rewritten.
 * Only the run's person, signed in, undoes; once per turn and repo.
 */
@Injectable()
export class GitUndosService {
  private readonly logger = new Logger(GitUndosService.name);
  /** Reverts waiting on a runner, by undo id: tests wait for them. */
  readonly settling = new Map<string, Promise<void>>();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(GitTurnUndo) private readonly undos: Repository<GitTurnUndo>,
    @InjectRepository(GitTurnChange) private readonly turns: Repository<GitTurnChange>,
    @InjectRepository(GithubTaskBranch) private readonly branches: Repository<GithubTaskBranch>,
    @InjectRepository(Run) private readonly runs: Repository<Run>,
    private readonly runsService: RunsService,
    private readonly githubRuns: GithubRunsService,
    private readonly conversationBranches: GithubBranchesService,
    private readonly installations: GithubInstallationsService,
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
    private readonly mounts: RepoMountsService,
    private readonly jobs: GitJobsClient,
    private readonly ask: ConversationAskService,
    @InjectEnv() private readonly env: Env,
  ) {}

  // --- reading ---------------------------------------------------------------------------------

  /** The undos of some turns, by `<runId>:<turn>:<mountId>`: the one that counts for each. */
  async current(keys: ReadonlyArray<{ runId: string; turn: number; mountId: string }>): Promise<Map<string, GitTurnUndo>> {
    if (!keys.length) return new Map();
    const rows = await this.undos.find({ where: { runId: In([...new Set(keys.map((key) => key.runId))]) } });
    const grouped = new Map<string, GitTurnUndo[]>();
    for (const row of rows) {
      const key = `${row.runId}:${row.turn}:${row.mountId}`;
      grouped.set(key, [...(grouped.get(key) ?? []), row]);
    }
    const out = new Map<string, GitTurnUndo>();
    for (const [key, list] of grouped) {
      const found = currentUndo(list);
      if (found) out.set(key, found);
    }
    return out;
  }

  /** An undo as the screens show it. */
  async view(row: GitTurnUndo | null | undefined): Promise<TurnUndoView | null> {
    if (!row) return null;
    return undoView(row, row.requestedBy ? await this.runsService.personName({ startedBy: row.requestedBy }) : 'Someone');
  }

  /** Whether the caller may undo a kept turn now, and how. */
  async ability(actor: Actor | null, run: Run, turn: GitTurnChange, undo: GitTurnUndo | null): Promise<UndoAbility> {
    return undoAbility(await this.facts(actor, run, turn, undo));
  }

  private async facts(actor: Actor | null, run: Run, turn: GitTurnChange, undo: GitTurnUndo | null): Promise<UndoFacts> {
    const isPerson = !!actor && !actor.apiKey && !actor.run && actor.userId === run.startedBy;
    const [personName, conversationWorks, copyKept, maybePartlyPushed, patchKept] = await Promise.all([
      this.runsService.personName(run),
      this.conversationWorks(run),
      this.copyKept(run),
      this.maybePartlyPushed(turn),
      turn.patchBytes > 0 ? this.patchKept(turn.id) : Promise.resolve(false),
    ]);
    return {
      isPerson,
      personName,
      conversationWorks,
      undo,
      turn: { files: turn.files, moreFiles: turn.moreFiles, commitCount: turn.commitCount, startClean: turn.startClean, pushed: !!turn.pushedAt, patchKept },
      maybePartlyPushed,
      copyKept,
    };
  }

  private async patchKept(turnId: string): Promise<boolean> {
    const rows: Array<{ kept: boolean }> = await this.dataSource.query(`SELECT "patch" IS NOT NULL AS "kept" FROM "git_turn_changes" WHERE "id" = $1`, [turnId]);
    return rows[0]?.kept ?? false;
  }

  /** A run going in the conversation for its person (a lead waiting for its helpers too). */
  private async conversationWorks(run: Run): Promise<boolean> {
    if (run.chatId) return !!(await this.runsService.goingInChat(run.chatId));
    if (run.taskId) {
      const going = await this.runsService.activeOnTask(run.workspaceId, run.taskId);
      return !!going && going.startedBy === run.startedBy;
    }
    return false;
  }

  /** The checkout that holds the run's unpushed turns is still there: its session is live. */
  private async copyKept(run: Run): Promise<boolean> {
    if (!run.sessionId) return false;
    const rows: unknown[] = await this.dataSource.query(`SELECT 1 FROM "agent_sessions" WHERE "id" = $1 AND "ended_at" IS NULL`, [run.sessionId]);
    return rows.length > 0;
  }

  /**
   * GitHub may hold part of a turn it isn't marked as having: the branch was pushed from somewhere
   * past the turn's start that no kept turn ends at (the agent pushed during the turn).
   */
  private async maybePartlyPushed(turn: GitTurnChange): Promise<boolean> {
    if (turn.pushedAt) return false;
    const branch = await this.branches.findOne({ where: { id: turn.branchId }, select: { id: true, pushedSha: true } });
    const pushed = branch?.pushedSha;
    if (!pushed || pushed === turn.startSha) return false;
    const ends: unknown[] = await this.dataSource.query(`SELECT 1 FROM "git_turn_changes" WHERE "branch_id" = $1 AND "end_sha" = $2 AND "id" <> $3 LIMIT 1`, [turn.branchId, pushed, turn.id]);
    if (ends.length) return false;
    // A push before the turn started: its start is the pushed head, or later.
    const before: unknown[] = await this.dataSource.query(
      `SELECT 1 FROM "git_turn_changes" WHERE "branch_id" = $1 AND "created_at" < $2 AND "start_sha" = $3 LIMIT 1`,
      [turn.branchId, turn.createdAt, pushed],
    );
    return before.length === 0;
  }

  // --- REST ------------------------------------------------------------------------------------

  /** `GET /v1/runs/:runId/turns/:turn/undo?mountId=`: who can see the run and read the mount's folder. */
  async get(actor: Actor, runId: string, turn: number, mountId: string): Promise<{ undo: TurnUndoView | null }> {
    await this.turnFor(actor, runId, turn, mountId, 'see');
    return { undo: await this.view((await this.current([{ runId, turn, mountId }])).get(`${runId}:${turn}:${mountId}`)) };
  }

  /** `POST /v1/runs/:runId/turns/:turn/undo` `{ mountId }`: the run's person, signed in. */
  async undo(actor: Actor, runId: string, turnNumber: number, mountId: string): Promise<{ undo: TurnUndoView }> {
    if (actor.apiKey || actor.run) throw forbidden('Undo this turn is for the run’s person, signed in: not an API key or a run.');
    const { run, row: turn } = await this.turnFor(actor, runId, turnNumber, mountId, 'see');
    const existing = (await this.current([{ runId, turn: turnNumber, mountId }])).get(`${runId}:${turnNumber}:${mountId}`) ?? null;
    const facts = await this.facts(actor, run, turn, existing);
    const refusal = undoRefusal(facts);
    if (refusal) {
      if (refusal.code === 'forbidden') throw forbidden(refusal.message);
      throw new AppError(refusal.code, refusal.message, 409, refusal.reason ? { details: { reason: refusal.reason } } : undefined);
    }
    const mode = undoMode(facts);
    if (mode === 'revert' && !(await this.jobs.available())) {
      throw new AppError('undo_unavailable', UNDO_WORDS.noRunner, 409, { details: { reason: 'no_runner' } });
    }
    let saved: GitTurnUndo;
    try {
      saved = await this.undos.save(
        this.undos.create({
          workspaceId: turn.workspaceId,
          runId,
          turn: turnNumber,
          mountId,
          branchId: turn.branchId,
          mode,
          state: 'pending',
          requestedBy: actor.userId,
          sessionId: mode === 'drop' ? run.sessionId : null,
        }),
      );
    } catch (error) {
      // Two presses at once: the unique index keeps one.
      if ((error as { driverError?: { code?: string } }).driverError?.code === '23505') throw new AppError('already_undone', UNDO_WORDS.alreadyUndone, 409);
      throw error;
    }
    await this.tell(turn, 'undo');
    if (mode === 'revert') this.startRevert(saved, run, turn);
    return { undo: (await this.view(saved))! };
  }

  /** `POST /v1/runs/:runId/turns/:turn/undo/fix` `{ mountId }`: "Ask Otterflo to fix" an undo in `conflict`. */
  async fix(actor: Actor, runId: string, turnNumber: number, mountId: string): Promise<{ runId: string | null; delivered: 'new_run' | 'message' }> {
    if (actor.apiKey || actor.run) throw forbidden('Ask Otterflo to fix is for the run’s person, signed in.');
    const { run, row: turn } = await this.turnFor(actor, runId, turnNumber, mountId, 'see');
    if (actor.userId !== run.startedBy) throw forbidden(UNDO_WORDS.notPerson(await this.runsService.personName(run)));
    const undo = (await this.current([{ runId, turn: turnNumber, mountId }])).get(`${runId}:${turnNumber}:${mountId}`);
    if (!undo || undo.state !== 'conflict') throw conflict('Only an undo that met later changes asks Otterflo to fix it.');
    const person = { userId: actor.userId, name: await this.runsService.personName(run, actor), apiKey: null };
    const files = turn.files.map((file) => `${file.status} ${file.path} (+${file.additions} −${file.deletions})`);
    const answer = await this.ask.ask({
      branchId: turn.branchId,
      person,
      kind: 'undo_conflict',
      text: undoAsk(turn.title, turn.repo),
      data: { files, commits: turn.commits.map((commit) => `${commit.sha.slice(0, 7)} ${commit.subject}`), conflicts: undo.conflictFiles },
    });
    return { runId: answer.runId, delivered: answer.delivered };
  }

  // --- the run's context and the runner's reports -------------------------------------------------

  /**
   * The drops a run's checkout of one repo applies before its agent starts: its session's pending
   * drops there, oldest first. A drop whose session ended first is moot.
   */
  async dropsFor(run: Run, mountIds: readonly string[]): Promise<Map<string, ContextDrop[]>> {
    const out = new Map<string, ContextDrop[]>();
    if (!run.sessionId || !mountIds.length) return out;
    const rows: Array<{
      id: string;
      run_id: string;
      turn: number;
      mount_id: string;
      start_sha: string;
      end_sha: string;
      title: string;
      chat_id: string | null;
      chat_title: string | null;
      commits: ReportCommit[];
      branch: string;
      repo: string;
    }> = await this.dataSource.query(
      `SELECT u."id", u."run_id", u."turn", u."mount_id", t."start_sha", t."end_sha", t."title", t."chat_id", c."title" AS "chat_title", t."commits", t."branch", t."repo"
       FROM "git_turn_undos" u JOIN "git_turn_changes" t ON t."run_id" = u."run_id" AND t."turn" = u."turn" AND t."mount_id" = u."mount_id"
       LEFT JOIN "chats" c ON c."id" = t."chat_id"
       WHERE u."session_id" = $1 AND u."state" = 'pending' AND u."mount_id" = ANY($2::uuid[])
       ORDER BY u."created_at"`,
      [run.sessionId, [...mountIds]],
    );
    for (const row of rows) {
      const list = out.get(row.mount_id) ?? [];
      list.push({ undoId: row.id, runId: row.run_id, turn: row.turn, startSha: row.start_sha, endSha: row.end_sha, title: undoneAs({ ...row, chatId: row.chat_id }, row.chat_title) });
      out.set(row.mount_id, list);
    }
    return out;
  }

  /**
   * A runner applied a drop at a run's start (contracts/git-changes.md, "Drop"): `404` for an undo
   * that isn't this run's conversation's. A partly pushed turn's undo takes the worse of its revert
   * and this drop.
   */
  async reported(runId: string, undoId: string, report: UndoReport): Promise<void> {
    if (!UNDO_REPORT_STATES.has(report?.state)) throw new AppError('invalid', 'state must be done, conflict, moot or failed.', 400);
    const run = isUuid(runId) ? await this.runs.findOneBy({ id: runId }) : null;
    const undo = isUuid(undoId) ? await this.undos.findOneBy({ id: undoId }) : null;
    if (!run || !undo) throw notFound('No such undo for this run.');
    const turn = await this.turns.findOneBy({ runId: undo.runId, turn: undo.turn, mountId: undo.mountId });
    const sameConversation = !!turn && ((turn.chatId && turn.chatId === run.chatId) || (turn.taskId && run.taskId && turn.taskId.toUpperCase() === run.taskId.toUpperCase()));
    if (!sameConversation || turn.workspaceId !== run.workspaceId) throw notFound('No such undo for this run.');
    if (undo.state !== 'pending') return;
    const files = Array.isArray(report.files) ? report.files.filter((file): file is string => typeof file === 'string').slice(0, 100) : [];
    const partial = undo.mode === 'revert';
    const state: UndoState = partial ? worse('done', report.state) : report.state;
    await this.settle(undo, {
      state,
      sha: partial ? undo.sha : (report.sha ?? null),
      conflictFiles: report.state === 'conflict' ? files : undo.conflictFiles,
      message: report.state === 'moot' ? UNDO_WORDS.copyGone : report.state === 'failed' ? (report.message?.slice(0, 500) ?? UNDO_WORDS.failed) : undo.message,
    });
    await this.tell(turn, 'undo');
  }

  /** Pending drops whose session ended first: moot ("These changes were never pushed, and the copy that held them is gone."). */
  async mootGoneDrops(): Promise<number> {
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `UPDATE "git_turn_undos" u SET "state" = CASE WHEN u."mode" = 'revert' THEN 'done' ELSE 'moot' END,
              "message" = CASE WHEN u."mode" = 'revert' THEN u."message" ELSE $1 END, "settled_at" = now()
       WHERE u."state" = 'pending' AND u."session_id" IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM "agent_sessions" s WHERE s."id" = u."session_id" AND s."ended_at" IS NULL)
       RETURNING u."id"`,
      [UNDO_WORDS.copyGone],
    );
    const ids = (Array.isArray(rows[0]) ? (rows[0] as Array<{ id: string }>) : rows).map((row) => row.id);
    for (const id of ids) {
      const undo = await this.undos.findOneBy({ id });
      const turn = undo ? await this.turns.findOneBy({ runId: undo.runId, turn: undo.turn, mountId: undo.mountId }) : null;
      if (turn) await this.tell(turn, 'undo');
    }
    return ids.length;
  }

  // --- reverts ---------------------------------------------------------------------------------

  private startRevert(undo: GitTurnUndo, run: Run, turn: GitTurnChange): void {
    const work = this.revert(undo, run, turn)
      .catch((error: unknown) => {
        this.logger.warn(`Undo ${undo.id}: ${error instanceof Error ? error.message : String(error)}`);
        return this.settle(undo, { state: 'failed', message: UNDO_WORDS.failed }).then(() => this.tell(turn, 'undo'));
      })
      .finally(() => this.settling.delete(undo.id));
    this.settling.set(undo.id, work);
  }

  /** Waits for the reverts going now (tests). */
  async idle(): Promise<void> {
    await Promise.all([...this.settling.values()]);
  }

  /**
   * The revert, through a git job (contracts/git-changes.md, "Revert (pushed)"): with write access
   * to the branch for the run's person, the runner reverses the turn on the branch's tip in its
   * mirror, commits as Otterflo for the person and pushes with a lease. What GitHub never had
   * becomes a drop; a push is recorded as any push.
   */
  private async revert(undo: GitTurnUndo, run: Run, turn: GitTurnChange): Promise<void> {
    const branch = await this.branches.findOneByOrFail({ id: turn.branchId });
    const mount = (await this.mounts.forWorkspace(turn.workspaceId)).find((entry) => entry.id === turn.mountId);
    if (!mount) throw new Error('the mount is gone');
    const installation = await this.installations.forWorkspace(turn.workspaceId);
    if (!this.installations.connected(installation, mount.installationId)) throw new Error('GitHub is not connected for the repo');
    const link = linkOf(installation!);
    const upstream = await this.provider.gitUpstream(link, mount.repo, 'write', { userId: run.startedBy }, { runId: run.id, branch: branch.branch });
    const person = await this.runsService.personName(run);
    const chats: Array<{ title: string | null }> = turn.chatId ? await this.dataSource.query(`SELECT "title" FROM "chats" WHERE "id" = $1`, [turn.chatId]) : [];
    const patch = turn.startClean ? undefined : ((await this.turns.findOne({ where: { id: turn.id }, select: { id: true, patch: true } }))?.patch ?? undefined);
    let reply;
    try {
      reply = await this.jobs.run<RevertResult>({
        op: 'revert_turn',
        runId: run.id,
        workspaceId: turn.workspaceId,
        repo: mount.repo,
        defaultBranch: mount.defaultBranch,
        branch: branch.branch,
        upstream: { url: upstream.url, authorization: upstream.authorization },
        startSha: turn.startSha,
        endSha: turn.endSha,
        ...(patch ? { patch } : {}),
        author: { name: `Otterflo for ${person}`, email: this.env.GIT_COMMIT_EMAIL },
        message: `Undo "${undoneAs(turn, chats[0]?.title ?? null) || 'this turn'}"\n\nReverts the changes ${run.agent.name} made for ${person} in ${await this.runLink(run)}.`,
      });
    } catch (error) {
      if (error instanceof GitJobError) {
        await this.settle(undo, { state: 'failed', message: UNDO_WORDS.failed });
        await this.tell(turn, 'undo');
        return;
      }
      throw error;
    }
    if (!reply.ok) {
      this.logger.warn(`Undo ${undo.id}: the runner said ${reply.error.code}: ${reply.error.message}`);
      await this.settle(undo, { state: 'failed', message: UNDO_WORDS.failed });
      await this.tell(turn, 'undo');
      return;
    }
    const result = reply.result;
    if (result.state === 'conflict') {
      await this.settle(undo, { state: 'conflict', conflictFiles: result.files.slice(0, 100) });
    } else if (result.state === 'not_pushed') {
      // GitHub never had it: a drop, applied by the session's next run, if its checkout is still there.
      const kept = await this.copyKept(run);
      await this.undos.update({ id: undo.id }, { mode: 'drop', sessionId: kept ? run.sessionId : null });
      if (!kept) await this.settle(undo, { state: 'moot', message: UNDO_WORDS.copyGone });
    } else {
      const before = branch.pushedSha ?? turn.endSha;
      if (result.sha !== before) await this.githubRuns.pushedForUndo(run, branch, mount.repo, { before, after: result.sha });
      if (result.partial && (await this.copyKept(run))) {
        // What GitHub had is reversed; the rest is dropped from the checkout at its next run.
        await this.undos.update({ id: undo.id }, { sha: result.sha, sessionId: run.sessionId });
      } else {
        await this.settle(undo, { state: 'done', sha: result.sha });
      }
    }
    await this.tell(turn, 'undo');
  }

  private async runLink(run: Run): Promise<string> {
    const rows: Array<{ slug: string | null }> = await this.dataSource.query(`SELECT "slug" FROM "workspaces" WHERE "id" = $1`, [run.workspaceId]);
    const slug = rows[0]?.slug;
    if (!slug) return 'Otterflo';
    // For whoever reads GitHub: which chat, not what it is called.
    if (run.chatId) return chatUrl(this.env.WEB_URL, slug, { id: run.chatId, title: null });
    return run.taskId ? taskUrl(this.env.WEB_URL, slug, { id: run.taskId, title: null }) : 'Otterflo';
  }

  private async settle(undo: GitTurnUndo, change: Partial<Pick<GitTurnUndo, 'state' | 'sha' | 'conflictFiles' | 'message'>>): Promise<void> {
    await this.undos.update({ id: undo.id, state: 'pending' }, { ...change, settledAt: change.state && change.state !== 'pending' ? new Date() : null });
  }

  private async tell(turn: GitTurnChange, what: 'undo'): Promise<void> {
    const branch = await this.branches.findOne({ where: { id: turn.branchId }, select: { id: true, workspaceId: true, mountId: true, taskId: true, chatId: true, branch: true } });
    if (branch) await this.conversationBranches.changesUpdated(branch, { what, runId: turn.runId, turn: turn.turn });
  }

  /** A kept turn the caller can see, with its run, while they read the mount's folder. */
  private async turnFor(actor: Actor, runId: string, turn: number, mountId: string, access: 'see'): Promise<{ run: Run; row: GitTurnChange }> {
    if (!Number.isInteger(turn) || turn < 1 || !isUuid(mountId)) throw notFound('No such turn.');
    const view = await this.runsService.findForActor(actor, runId, access);
    if (view.contentHidden) throw notFound('No such turn.');
    await this.mounts.get(actor, mountId);
    const row = await this.turns.findOneBy({ runId: view.run.id, turn, mountId });
    if (!row) throw notFound('This turn changed nothing kept in that repo.');
    return { run: view.run, row };
  }

  /** The branch's turns dropped (or being dropped) before a push, as `<runId>:<turn>`: Whole branch leaves them out. */
  async droppedTurns(branchId: string): Promise<Set<string>> {
    const rows = await this.undos.find({ where: { branchId, state: Not('failed'), mode: 'drop' }, select: { runId: true, turn: true, mountId: true, state: true } });
    return new Set(rows.filter((row) => row.state === 'pending' || row.state === 'done' || row.state === 'moot').map((row) => `${row.runId}:${row.turn}`));
  }
}
