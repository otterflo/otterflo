import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DiffFile, type DiffFileStatus, parsePatch, statsOf } from '@otterflo/diff';
import { type DataSource, In, type Repository } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { ChatsService } from '../../chats/services/chats.service.js';
import { AppError, conflict, invalid, notFound, unavailable } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { GithubTaskBranch } from '../../github/entities/github-task-branch.entity.js';
import type { MirrorDiff, MirrorLog } from '../../github/lib/git-reads.js';
import { GITHUB_PROVIDER, type GithubLink, type GithubProvider, readsOf } from '../../github/lib/github-provider.js';
import { GithubBranchesService } from '../../github/services/github-branches.service.js';
import { GithubInstallationsService, linkOf } from '../../github/services/github-installations.service.js';
import { type BranchPush, GithubRunsService } from '../../github/services/github-runs.service.js';
import { RepoMountsService } from '../../github/services/repo-mounts.service.js';
import { RepoReadsService } from '../../github/services/repo-reads.service.js';
import { Run } from '../../runs/entities/run.entity.js';
import { isRunEventType, type RunEventType } from '../../runs/lib/run-events.js';
import type { RunRepo } from '../../github/lib/github-types.js';
import { RunStreamsService } from '../../runs/services/run-streams.service.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { TaskRemovals } from '../../tasks/services/task-removals.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import { GitBranchSnapshot } from '../entities/git-branch-snapshot.entity.js';
import { GitTurnChange } from '../entities/git-turn-change.entity.js';
import type { GitTurnUndo } from '../entities/git-turn-undo.entity.js';
import {
  type BranchCommitView,
  type ChangeSetView,
  type ChangeSource,
  type KeptFile,
  type MoreFiles,
  NO_MORE_FILES,
  type TurnInfoView,
  type TurnRepoChangesView,
} from '../lib/change-types.js';
import { asReport, diffFiles, diffFilesOfReport, keep, keepSnapshot, keptCommits, REPORT_MAX_BYTES, reportProblem, turnTitle } from '../lib/turn-report.js';
import { GitUndosService } from './git-undos.service.js';
import { GitViewsService } from './git-views.service.js';

/** A conversation whose branches are read: a chat's, or a task's in a workspace. */
export type Conversation = { kind: 'chat'; chatId: string } | { kind: 'task'; taskId: string; workspaceId?: string };

export type ChangesQuery = { scope?: string; runId?: string; turn?: string; sha?: string; path?: string };

/** Files in `git.changes`, and in a run's list per repo. */
const EVENT_FILES = 20;
const LIST_FILES = 50;
const MAX_TURNS = 200;
const MAX_LOG = 250;
/** The run event this module adds (contracts/git-changes.md, "Events"): sent once the run protocol lists it. */
const GIT_CHANGES_EVENT = 'git.changes';

interface Opened {
  actor: Actor | null;
  mount: { id: string; workspaceId: string; repo: string; path: string; defaultBranch: string; installationId: string };
  row: GithubTaskBranch;
}

/** A list cut to `max` files, the rest counted with what it already left out. */
function cut<T extends { additions: number; deletions: number }>(files: readonly T[], more: MoreFiles, max: number): { files: T[]; moreFiles: MoreFiles } {
  const rest = files.slice(max);
  return {
    files: files.slice(0, max),
    moreFiles: {
      count: more.count + rest.length,
      additions: more.additions + rest.reduce((sum, file) => sum + file.additions, 0),
      deletions: more.deletions + rest.reduce((sum, file) => sum + file.deletions, 0),
    },
  };
}

const summary = (file: KeptFile) => ({
  path: file.path,
  oldPath: file.oldPath,
  status: file.status,
  additions: file.additions,
  deletions: file.deletions,
  binary: file.binary,
  generated: file.generated,
});

/** What a run was asked, as a title: the first line of its instruction. */
const askedTitle = (run: Pick<Run, 'instruction'>) => turnTitle(run.instruction.split('\n').find((line) => line.trim()) ?? run.instruction);

const STATUS_OF_COMPARE: Record<string, DiffFileStatus> = { added: 'added', modified: 'modified', removed: 'deleted', renamed: 'renamed' };

/**
 * What an agent changed in a repo (contracts/git-changes.md): each turn's changes as the runner
 * sent them, kept so they outlive the sandbox; the whole branch (its latest turn's snapshot before
 * a push, a mirror's diff or GitHub's compare after); its commits; and which turns GitHub has.
 */
@Injectable()
export class GitChangesService implements OnModuleInit {
  private readonly logger = new Logger(GitChangesService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(GitTurnChange) private readonly turns: Repository<GitTurnChange>,
    @InjectRepository(GitBranchSnapshot) private readonly snapshots: Repository<GitBranchSnapshot>,
    @InjectRepository(GithubTaskBranch) private readonly branches: Repository<GithubTaskBranch>,
    @InjectRepository(Run) private readonly runs: Repository<Run>,
    private readonly runsService: RunsService,
    private readonly streams: RunStreamsService,
    private readonly githubRuns: GithubRunsService,
    private readonly conversationBranches: GithubBranchesService,
    private readonly mounts: RepoMountsService,
    private readonly reads: RepoReadsService,
    private readonly installations: GithubInstallationsService,
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
    private readonly chats: ChatsService,
    private readonly tasks: TasksService,
    private readonly taskRemovals: TaskRemovals,
    private readonly views: GitViewsService,
    private readonly undos: GitUndosService,
  ) {}

  onModuleInit(): void {
    // A run's repos ask for its turns' changes, and carry its session's drops (contracts/git-changes.md, "Capturing", "Drop").
    this.githubRuns.useRepoExtras((run, repos) => this.contextExtras(run, repos));
    // A push marks the turns GitHub now has ("Pushed or not").
    this.githubRuns.onPushed((push) => this.markPushed(push));
    // A task's turns go with it ("What is stored", "Retention").
    this.taskRemovals.set(async ({ workspaceId, taskIds }) => {
      await this.forgetTasks(workspaceId, taskIds);
    });
  }

  // --- the run's context -------------------------------------------------------------------------

  private async contextExtras(run: Run, repos: readonly RunRepo[]): Promise<Map<string, Record<string, unknown>>> {
    const drops = await this.undos.dropsFor(
      run,
      repos.map((repo) => repo.mountId),
    );
    return new Map(repos.map((repo) => [repo.mountId, { changes: true, ...(drops.get(repo.mountId)?.length ? { drops: drops.get(repo.mountId) } : {}) }]));
  }

  // --- the runner's report -----------------------------------------------------------------------

  /**
   * `POST /internal/runs/:runId/turns/:turn/changes` (and the lease's twin): one turn's changes in
   * one of the run's checkouts. Saving the same run, turn and mount again replaces it.
   */
  async saveReport(runId: string, turnParam: string, body: unknown, bytes: number | null): Promise<void> {
    if (bytes !== null && bytes > REPORT_MAX_BYTES) throw new AppError('too_large', 'A turn’s changes are at most 4 MiB.', 413);
    const turn = Number(turnParam);
    if (!Number.isInteger(turn) || turn < 1 || turn > 1_000_000) throw invalid('turn must be a whole number from 1.');
    const problem = reportProblem(body);
    if (problem) throw invalid(problem);
    const report = asReport(body);
    const run = isUuid(runId) ? await this.runs.findOneBy({ id: runId }) : null;
    if (!run) throw notFound('Run not found.');
    if (await this.runsService.hasEnded(run.id)) throw conflict("This run's last event is stored: a turn's changes come before it.");
    if (run.kind === 'task' ? !run.taskId : !run.chatId) throw invalid('Only task and chat runs work on repos.');
    let row = await this.conversationRow(run, report.mountId);
    if (!row) {
      // The runner tells the API it made the branch first; a report that comes first makes it.
      try {
        await this.githubRuns.branchMade(run.id, { mountId: report.mountId, branch: report.branch });
      } catch (error) {
        if (error instanceof AppError && (error.getStatus() === 404 || error.getStatus() === 403)) throw invalid('This run has no such repo.');
        throw error;
      }
      row = await this.conversationRow(run, report.mountId);
    }
    if (!row) throw invalid('This run has no such repo.');
    if (row.branch !== report.branch) throw invalid(`The conversation's branch in that repo is ${row.branch}.`);
    const mount = (await this.mounts.forWorkspace(run.workspaceId)).find((entry) => entry.id === row.mountId);
    if (!mount) throw invalid('This run has no such repo.');

    const kept = keep(report.files);
    const title = await this.titleOf(run, turn);
    const pushedAt = row.pushedSha && row.pushedSha === report.endSha ? new Date() : null;
    await this.turns.upsert(
      {
        workspaceId: run.workspaceId,
        runId: run.id,
        turn,
        mountId: row.mountId,
        branchId: row.id,
        taskId: row.taskId,
        chatId: row.chatId,
        repo: mount.repo,
        branch: row.branch,
        baseBranch: report.baseBranch,
        startSha: report.startSha,
        endSha: report.endSha,
        startClean: report.startClean,
        endClean: report.endClean,
        startTree: null,
        commits: keptCommits(report.commits),
        commitCount: report.commitCount,
        files: kept.files,
        moreFiles: report.moreFiles,
        additions: report.additions,
        deletions: report.deletions,
        patch: kept.patch,
        patchBytes: kept.patchBytes,
        title,
        pushedAt,
      },
      { conflictPaths: ['runId', 'turn', 'mountId'] },
    );
    if (report.snapshot) await this.saveSnapshot(row.id, run.id, turn, report.endSha, report.snapshot);

    // G1's summary, live: the run's `git.changes` (its type is the run protocol's to list).
    const listed = cut(kept.files, report.moreFiles, EVENT_FILES);
    const data = {
      turn,
      mountId: row.mountId,
      repo: mount.repo,
      path: mount.path,
      branch: row.branch,
      baseBranch: report.baseBranch,
      stats: { files: kept.files.length + report.moreFiles.count, additions: report.additions, deletions: report.deletions },
      files: listed.files.map(summary),
      moreFiles: listed.moreFiles,
    };
    if (isRunEventType(GIT_CHANGES_EVENT)) {
      await this.streams.appendEvent(run.id, GIT_CHANGES_EVENT as RunEventType, data).catch((error: unknown) => {
        this.logger.warn(`Run ${run.id}: git.changes for turn ${turn} wasn't sent: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
    await this.conversationBranches.changesUpdated(row, { what: 'turn', runId: run.id, turn });
  }

  /** The branch's snapshot, replaced by each newer turn (a retry of an older one keeps the newer). */
  private async saveSnapshot(branchId: string, runId: string, turn: number, headSha: string, snapshot: NonNullable<ReturnType<typeof asReport>['snapshot']>): Promise<void> {
    const existing = await this.snapshots.findOne({ where: { branchId }, select: { branchId: true, runId: true, turn: true } });
    if (existing && existing.runId === runId && existing.turn > turn) return;
    if (existing && existing.runId !== runId) {
      // Another run's snapshot: keep it when that run is newer.
      const newer: unknown[] = await this.dataSource.query(`SELECT 1 FROM "runs" a, "runs" b WHERE a."id" = $1 AND b."id" = $2 AND a."created_at" > b."created_at"`, [existing.runId, runId]);
      if (newer.length) return;
    }
    const kept = keepSnapshot(snapshot);
    await this.snapshots.upsert(
      { branchId, runId, turn, mergeBase: kept.mergeBase, headSha, files: kept.files, moreFiles: kept.moreFiles, additions: kept.additions, deletions: kept.deletions, patch: kept.patch },
      { conflictPaths: ['branchId'] },
    );
  }

  /** A turn's title: the chat message, the task's title or the prompt `turn-ended` answered with. */
  private async titleOf(run: Run, turn: number): Promise<string> {
    if (turn > 1 && run.turnEnded && run.turnEnded.turn === turn - 1 && run.turnEnded.answer.next === 'prompt') return turnTitle(run.turnEnded.answer.text);
    if (turn === 1 && run.messageId) {
      const rows: Array<{ content: string }> = await this.dataSource.query(`SELECT "content" FROM "chat_messages" WHERE "id" = $1`, [run.messageId]);
      if (rows[0]?.content?.trim()) return turnTitle(rows[0].content);
    }
    if (turn === 1 && run.kind === 'task' && run.taskId) {
      const rows: Array<{ title: string | null }> = await this.dataSource.query(
        `SELECT "title" FROM "task_index" WHERE "workspace_id" = $1 AND upper("task_id") = upper($2) AND "title" IS NOT NULL ORDER BY "created_at" ASC NULLS LAST LIMIT 1`,
        [run.workspaceId, run.taskId],
      );
      if (rows[0]?.title?.trim()) return turnTitle(rows[0].title);
    }
    return askedTitle(run);
  }

  private async conversationRow(run: Pick<Run, 'workspaceId' | 'chatId' | 'taskId'>, mountId: string): Promise<GithubTaskBranch | null> {
    if (!isUuid(mountId)) return null;
    if (run.chatId) return this.branches.findOneBy({ chatId: run.chatId, mountId });
    if (!run.taskId) return null;
    return this.branches
      .createQueryBuilder('b')
      .where('b.workspaceId = :workspaceId AND b.mountId = :mountId AND upper(b.taskId) = upper(:taskId)', { workspaceId: run.workspaceId, mountId, taskId: run.taskId })
      .getOne();
  }

  // --- pushed or not -----------------------------------------------------------------------------

  /**
   * A push marks the turn that ends at it pushed, and every earlier unpushed turn of the branch
   * whose end is a pushed turn's start, back along the chain (contracts/git-changes.md, "Pushed or
   * not"). A forced push marks nothing before its own `after`.
   */
  async markPushed(push: BranchPush): Promise<void> {
    const rows = await this.turns.find({ where: { branchId: push.row.id }, select: { id: true, startSha: true, endSha: true, pushedAt: true, runId: true, turn: true }, order: { createdAt: 'DESC' } });
    const marked = new Set<string>();
    let frontier = rows.filter((row) => row.endSha === push.after);
    while (frontier.length) {
      const next: typeof rows = [];
      for (const row of frontier) {
        if (marked.has(row.id)) continue;
        marked.add(row.id);
        if (push.forced) continue;
        next.push(...rows.filter((earlier) => earlier.endSha === row.startSha && !marked.has(earlier.id)));
      }
      frontier = next;
    }
    const fresh = rows.filter((row) => marked.has(row.id) && !row.pushedAt).map((row) => row.id);
    if (!fresh.length) return;
    await this.turns.update({ id: In(fresh) }, { pushedAt: new Date() });
    await this.conversationBranches.changesUpdated(push.row, { what: 'push' });
  }

  // --- REST: a run's changes ---------------------------------------------------------------------

  /** `GET /v1/runs/:runId/changes`: who can see the run, and only mounts whose folder they read. */
  async ofRun(actor: Actor, runId: string): Promise<{ runId: string; workspaceId: string; chatId: string | null; taskId: string | null; turns: Array<{ turn: number; at: string; repos: TurnRepoChangesView[] }> }> {
    const view = await this.runsService.findForActor(actor, runId);
    if (view.contentHidden) throw notFound('Run not found.');
    const run = view.run;
    const rows = await this.turns.find({ where: { runId: run.id }, order: { turn: 'ASC', repo: 'ASC' } });
    const readable = await this.readableMounts(actor, rows.map((row) => row.mountId));
    const shown = rows.filter((row) => readable.has(row.mountId));
    const undos = await this.undos.current(shown.map((row) => ({ runId: row.runId, turn: row.turn, mountId: row.mountId })));
    const paths = await this.mountPaths(run.workspaceId);
    const byTurn = new Map<number, { turn: number; at: string; repos: TurnRepoChangesView[] }>();
    for (const row of shown) {
      const undo = undos.get(`${row.runId}:${row.turn}:${row.mountId}`) ?? null;
      const listed = cut(row.files, row.moreFiles, LIST_FILES);
      const entry = byTurn.get(row.turn) ?? { turn: row.turn, at: row.createdAt.toISOString(), repos: [] };
      entry.repos.push({
        mountId: row.mountId,
        repo: row.repo,
        path: paths.get(row.mountId) ?? '',
        branch: row.branch,
        baseBranch: row.baseBranch,
        stats: { files: row.files.length + row.moreFiles.count, additions: row.additions, deletions: row.deletions },
        files: listed.files.map(summary),
        moreFiles: listed.moreFiles,
        commitCount: row.commitCount,
        pushed: !!row.pushedAt,
        undo: await this.undos.view(undo),
        canUndo: await this.undos.ability(actor, run, row, undo),
      });
      byTurn.set(row.turn, entry);
    }
    return { runId: run.id, workspaceId: run.workspaceId, chatId: run.chatId, taskId: run.taskId, turns: [...byTurn.values()] };
  }

  private async readableMounts(actor: Actor, mountIds: readonly string[]): Promise<Set<string>> {
    const out = new Set<string>();
    for (const id of new Set(mountIds)) {
      if (await this.reads.canRead(actor, id)) out.add(id);
    }
    return out;
  }

  private async mountPaths(workspaceId: string): Promise<Map<string, string>> {
    const rows: Array<{ id: string; team_name: string; subpath: string }> = await this.dataSource.query(
      `SELECT m."id", t."name" AS "team_name", m."subpath" FROM "repo_mounts" m JOIN "teams" t ON t."id" = m."team_id" WHERE m."workspace_id" = $1`,
      [workspaceId],
    );
    return new Map(rows.map((row) => [row.id, `/${row.team_name}/${row.subpath}`]));
  }

  // --- REST: a conversation's branch ---------------------------------------------------------------

  /**
   * `GET /v1/chats/:chatId/branches/:mountId/changes` and the task's twin: one scope of the
   * conversation's branch in a repo.
   */
  async changes(actor: Actor, conversation: Conversation, mountId: string, query: ChangesQuery): Promise<unknown> {
    const opened = await this.open(actor, conversation, mountId);
    const path = this.pathOf(query.path);
    switch (query.scope ?? 'branch') {
      case 'turn': {
        const turn = Number(query.turn);
        if (!query.runId || !isUuid(query.runId) || !Number.isInteger(turn) || turn < 1) throw invalid('scope=turn needs runId and turn.');
        return this.turnScope(opened, query.runId, turn, path);
      }
      case 'turns':
        return { turns: await this.turnList(opened) };
      case 'branch':
        return this.branchScope(opened, path);
      case 'commits':
        if (query.sha !== undefined) {
          if (!/^[0-9a-f]{7,40}$/.test(query.sha)) throw invalid('sha must be a commit id.');
          return this.commitScope(opened, query.sha, path);
        }
        return this.commitList(opened);
      default:
        throw invalid('scope must be turn, turns, branch or commits.');
    }
  }

  /**
   * The whole branch as a ChangeSet, for the pull request's description at open and "Rewrite with
   * AI" (contracts/pull-request-review.md): no caller's marks. Null when the row is gone.
   */
  async branch(branchId: string): Promise<ChangeSetView | null> {
    const row = isUuid(branchId) ? await this.branches.findOneBy({ id: branchId }) : null;
    if (!row) return null;
    const mount = (await this.mounts.forWorkspace(row.workspaceId)).find((entry) => entry.id === row.mountId);
    if (!mount) return null;
    return this.branchScope({ actor: null, mount, row }, null);
  }

  private pathOf(path: string | undefined): string | null {
    if (path === undefined || path === '') return null;
    if (path.length > 4096 || path.startsWith('/') || path.split('/').some((part) => part === '..' || part === '.' || part === '')) throw invalid('path must be a path inside the repo.');
    return path;
  }

  private async open(actor: Actor, conversation: Conversation, mountId: string): Promise<Opened> {
    if (!isUuid(mountId)) throw notFound('This conversation has no branch in that repo.');
    let taskId: string | null = null;
    if (conversation.kind === 'chat') {
      await this.chats.get(actor, conversation.chatId);
    } else {
      const task = await this.tasks.get(actor, conversation.taskId, conversation.workspaceId);
      if (!task.id) throw notFound('Task not found.');
      taskId = task.id;
    }
    // A repo is one folder: its changes are all or nothing for the caller.
    const mount = await this.mounts.get(actor, mountId);
    const row =
      conversation.kind === 'chat'
        ? await this.branches.findOneBy({ chatId: conversation.chatId, mountId })
        : await this.conversationRow({ workspaceId: mount.workspaceId, chatId: null, taskId }, mountId);
    if (!row || row.workspaceId !== mount.workspaceId) throw notFound('This conversation has no branch in that repo.');
    return { actor, mount, row };
  }

  private async link(opened: Opened): Promise<GithubLink | null> {
    if (!(await this.provider.isConfigured())) return null;
    const installation = await this.installations.forWorkspace(opened.mount.workspaceId);
    return this.installations.connected(installation, opened.mount.installationId) ? linkOf(installation!) : null;
  }

  /** A mirror read for the opened repo, as the caller (or the branch's starter). Null when no mirror answered. */
  private async mirror<T>(opened: Opened, op: 'diff' | 'log', extra: Record<string, unknown>): Promise<T | null> {
    const link = await this.link(opened);
    if (!link) return null;
    const userId = opened.actor?.userId ?? opened.row.startedBy ?? '';
    try {
      return await this.reads.mirrorRead<T>(userId, link, opened.mount, op, extra);
    } catch (error) {
      // A ref or path the mirror doesn't have: as if it hadn't answered.
      if (error instanceof AppError && (error.getStatus() === 404 || error.getStatus() === 400)) return null;
      throw error;
    }
  }

  private empty(opened: Opened, scope: 'branch' | 'commit', source: ChangeSource): ChangeSetView {
    const { row, mount } = opened;
    return {
      scope,
      mountId: row.mountId,
      repo: mount.repo,
      path: mount.path,
      branch: row.branch,
      baseBranch: row.baseBranch,
      base: { ref: row.baseBranch, sha: '' },
      head: { ref: row.branch, sha: '' },
      pushed: false,
      source,
      stats: { files: 0, additions: 0, deletions: 0 },
      files: [],
      moreFiles: { ...NO_MORE_FILES },
      turn: null,
      commit: null,
      viewer: { viewed: {}, newToYou: [], seenSha: null },
    };
  }

  // --- scope=turn ----------------------------------------------------------------------------------

  private async keptTurn(branchId: string, runId: string, turn: number): Promise<(GitTurnChange & { patch: string | null }) | null> {
    return (await this.turns
      .createQueryBuilder('t')
      .addSelect('t.patch')
      .where('t.branchId = :branchId AND t.runId = :runId AND t.turn = :turn', { branchId, runId, turn })
      .getOne()) as (GitTurnChange & { patch: string | null }) | null;
  }

  private async turnScope(opened: Opened, runId: string, turn: number, path: string | null): Promise<ChangeSetView> {
    const kept = await this.keptTurn(opened.row.id, runId, turn);
    if (!kept) throw notFound('This branch has no such turn.');
    const run = await this.runs.findOneByOrFail({ id: kept.runId });
    const undo = (await this.undos.current([{ runId, turn, mountId: kept.mountId }])).get(`${runId}:${turn}:${kept.mountId}`) ?? null;
    const titles = await this.titlesFor(opened.actor, [kept], new Map([[run.id, run]]));
    const info = await this.turnInfo(opened.actor, run, kept, undo, titles.get(kept.id)!);
    let files: DiffFile[];
    let source: ChangeSource = 'turn';
    if (path) {
      files = [await this.turnFile(opened, kept, path)];
    } else if (kept.patch === null && kept.patchBytes > 0 && kept.pushedAt) {
      // Retention dropped the text: GitHub has the turn, so a mirror reads it by its shas.
      const mirrored = await this.mirror<MirrorDiff>(opened, 'diff', { base: kept.startSha, head: kept.endSha, threeDot: false });
      files = mirrored ? this.withKeptCounts(diffFilesOfReport(mirrored.files), kept.files) : diffFiles(kept.files, null);
      if (mirrored) source = 'mirror';
    } else {
      files = diffFiles(kept.files, kept.patch);
    }
    const viewer = await this.views.viewer(opened.actor?.userId ?? null, opened.row.mountId, opened.row.branch, files);
    return {
      scope: 'turn',
      mountId: opened.row.mountId,
      repo: opened.mount.repo,
      path: opened.mount.path,
      branch: opened.row.branch,
      baseBranch: kept.baseBranch,
      base: { ref: kept.startSha, sha: kept.startSha },
      head: { ref: kept.endSha, sha: kept.endSha },
      pushed: !!kept.pushedAt,
      source,
      stats: { files: kept.files.length + kept.moreFiles.count, additions: kept.additions, deletions: kept.deletions },
      files,
      moreFiles: kept.moreFiles,
      turn: info,
      commit: null,
      viewer,
    };
  }

  /** Files a mirror read, with the turn's own flags (lock, generated) where it kept the file. */
  private withKeptCounts(files: DiffFile[], kept: readonly KeptFile[]): DiffFile[] {
    const byPath = new Map(kept.map((file) => [file.path, file]));
    return files.map((file) => ({ ...file, generated: byPath.get(file.path)?.generated ?? file.generated }));
  }

  /** One file of a turn, whole: its kept hunks, else a mirror's diff of its shas once GitHub has them. */
  private async turnFile(opened: Opened, kept: GitTurnChange & { patch: string | null }, path: string): Promise<DiffFile> {
    const file = kept.files.find((entry) => entry.path === path);
    if (!file) throw notFound('This turn didn’t change that file.');
    const [withHunks] = diffFiles([file], kept.patch);
    if (withHunks && (withHunks.hunks.length || withHunks.omitted === null)) return withHunks;
    if (!kept.pushedAt) throw new AppError('not_pushed', 'This file is shown in full once the turn is on GitHub.', 409);
    const mirrored = await this.mirror<MirrorDiff>(opened, 'diff', { base: kept.startSha, head: kept.endSha, threeDot: false, path });
    const found = mirrored ? diffFilesOfReport(mirrored.files).find((entry) => entry.path === path) : undefined;
    if (!found) return { ...withHunks!, omitted: withHunks!.omitted ?? 'not_kept' };
    return { ...found, omitted: found.hunks.length ? null : found.omitted, generated: file.generated };
  }

  private async turnInfo(actor: Actor | null, run: Run, kept: GitTurnChange, undo: GitTurnUndo | null, title: string): Promise<TurnInfoView> {
    return {
      runId: run.id,
      turn: kept.turn,
      at: kept.createdAt.toISOString(),
      agent: { id: run.agent.id, name: run.agent.name },
      person: { userId: run.startedBy, name: await this.runsService.personName(run) },
      title,
      startSha: kept.startSha,
      endSha: kept.endSha,
      pushed: !!kept.pushedAt,
      commits: kept.commits.map((commit) => ({ sha: commit.sha, subject: commit.subject })),
      commitCount: kept.commitCount,
      undo: await this.undos.view(undo),
      canUndo: await this.undos.ability(actor, run, kept, undo),
    };
  }

  /**
   * Turns' titles as the caller may have them, by turn id. A later turn's is the prompt that started
   * it, which may tell of the agents its run started: '' for a reader who can't open their tasks, or
   * from whom the run's own words are hidden (contracts/chat-sharing.md, "Hidden parts"). So is a
   * title from a message no agent wrote that the chat hides from them.
   */
  private async titlesFor(actor: Actor | null, turns: readonly GitTurnChange[], runs: ReadonlyMap<string, Run>): Promise<Map<string, string>> {
    const asked = [...runs.values()].filter((run) => run.messageId);
    const hidden = actor && asked[0] ? await this.chats.hiddenNews(actor.userId, asked[0].workspaceId, asked.map((run) => run.messageId!)) : new Set<string>();
    const reads = new Map<string, boolean>();
    const titles = new Map<string, string>();
    for (const turn of turns) {
      const run = runs.get(turn.runId);
      if (!run) continue;
      const own = !actor || run.startedBy === actor.userId || turn.turn === 1 || turn.title === askedTitle(run);
      if (!own && !reads.has(run.id)) reads.set(run.id, await this.runsService.readsPrompts(run, actor.userId));
      titles.set(turn.id, (own || reads.get(run.id)) && !hidden.has(run.messageId ?? '') ? turn.title : '');
    }
    return titles;
  }

  // --- scope=turns ---------------------------------------------------------------------------------

  private async turnList(opened: Opened): Promise<TurnInfoView[]> {
    const rows = await this.turns.find({ where: { branchId: opened.row.id }, order: { createdAt: 'DESC' }, take: MAX_TURNS });
    const runs = new Map((await this.runs.findBy({ id: In([...new Set(rows.map((row) => row.runId))]) })).map((run) => [run.id, run]));
    const undos = await this.undos.current(rows.map((row) => ({ runId: row.runId, turn: row.turn, mountId: row.mountId })));
    const titles = await this.titlesFor(opened.actor, rows, runs);
    const out: TurnInfoView[] = [];
    for (const row of rows) {
      const run = runs.get(row.runId);
      if (run) out.push(await this.turnInfo(opened.actor, run, row, undos.get(`${row.runId}:${row.turn}:${row.mountId}`) ?? null, titles.get(row.id)!));
    }
    return out;
  }

  // --- scope=branch --------------------------------------------------------------------------------

  /**
   * The whole branch: its latest turn's snapshot while that turn isn't on GitHub (turns dropped
   * before a push left out); else a mirror's `base...head`, else GitHub's compare. Empty before
   * the branch is anywhere.
   */
  private async branchScope(opened: Opened, path: string | null): Promise<ChangeSetView> {
    const { row } = opened;
    const dropped = await this.undos.droppedTurns(row.id);
    const latest = (await this.turns.find({ where: { branchId: row.id }, order: { createdAt: 'DESC' }, take: 50 })).find((turn) => !dropped.has(`${turn.runId}:${turn.turn}`)) ?? null;
    if (latest && !latest.pushedAt) {
      const snapshot = (await this.snapshots
        .createQueryBuilder('s')
        .addSelect('s.patch')
        .where('s.branchId = :branchId', { branchId: row.id })
        .getOne()) as (GitBranchSnapshot & { patch: string | null }) | null;
      if (snapshot && snapshot.runId === latest.runId && snapshot.turn === latest.turn) {
        let files = diffFiles(snapshot.files, snapshot.patch);
        if (path) {
          files = files.filter((file) => file.path === path);
          if (!files.length) throw notFound('The branch doesn’t change that file.');
          if (!files[0]!.hunks.length && files[0]!.omitted) throw new AppError('not_pushed', 'This file is shown in full once the branch is on GitHub.', 409);
        }
        return {
          ...this.empty(opened, 'branch', 'snapshot'),
          base: { ref: row.baseBranch, sha: snapshot.mergeBase },
          head: { ref: row.branch, sha: snapshot.headSha },
          pushed: false,
          stats: { files: snapshot.files.length + snapshot.moreFiles.count, additions: snapshot.additions, deletions: snapshot.deletions },
          files,
          moreFiles: snapshot.moreFiles,
          viewer: await this.views.viewer(opened.actor?.userId ?? null, row.mountId, row.branch, files),
        };
      }
    }
    const head = row.pushedSha;
    if (!head) return this.empty(opened, 'branch', 'snapshot');
    const mirrored = await this.mirror<MirrorDiff>(opened, 'diff', { base: row.baseBranch, head, threeDot: true, ...(path ? { path } : {}) });
    let files: DiffFile[];
    let moreFiles: MoreFiles = { ...NO_MORE_FILES };
    let base = { ref: row.baseBranch, sha: '' };
    let source: ChangeSource;
    if (mirrored) {
      files = diffFilesOfReport(mirrored.files);
      moreFiles = mirrored.moreFiles;
      base = { ref: row.baseBranch, sha: mirrored.mergeBase ?? mirrored.baseSha };
      source = 'mirror';
    } else {
      files = await this.githubCompare(opened, row.baseBranch, head);
      if (path) files = files.filter((file) => file.path === path);
      source = 'github';
    }
    if (path && !files.length) throw notFound('The branch doesn’t change that file.');
    const newToYou = opened.actor ? await this.newToYou(opened, head) : [];
    return {
      ...this.empty(opened, 'branch', source),
      base,
      head: { ref: row.branch, sha: head },
      pushed: true,
      stats: statsOf(files, moreFiles),
      files,
      moreFiles,
      viewer: await this.views.viewer(opened.actor?.userId ?? null, row.mountId, row.branch, files, newToYou),
    };
  }

  /** GitHub's compare (at most 300 files; big files come without their patch). `503` when GitHub can't answer. */
  private async githubCompare(opened: Opened, base: string, head: string): Promise<DiffFile[]> {
    const link = await this.link(opened);
    const reads = readsOf(this.provider);
    if (!link || !reads) throw unavailable('Otterflo can’t read this branch right now: GitHub isn’t reachable and no runner has the repo.');
    try {
      const compared = await reads.compare(link, opened.mount.repo, base, head);
      return compared.files.map((file) => {
        const status = STATUS_OF_COMPARE[file.status] ?? 'modified';
        const [parsed] = parsePatch(file.patch ?? '', { path: file.path, status });
        return { ...parsed!, omitted: file.patch === null ? 'too_large' : parsed!.omitted };
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw unavailable('Otterflo can’t read this branch right now: GitHub didn’t answer.');
    }
  }

  /** Files that differ between the head the caller last saw and `head` now; none when they never saw it. */
  private async newToYou(opened: Opened, head: string): Promise<string[]> {
    const seen = await this.views.seenSha(opened.actor!.userId, opened.row.mountId, opened.row.branch);
    if (!seen || seen === head) return [];
    try {
      const mirrored = await this.mirror<MirrorDiff>(opened, 'diff', { base: seen, head, threeDot: false });
      if (mirrored) return mirrored.files.map((file) => file.path);
      const link = await this.link(opened);
      const reads = readsOf(this.provider);
      if (!link || !reads) return [];
      return (await reads.compare(link, opened.mount.repo, seen, head)).files.map((file) => file.path);
    } catch {
      return [];
    }
  }

  // --- scope=commits -------------------------------------------------------------------------------

  /** The branch's commits: GitHub's (a mirror's log) and, on top, its kept turns' commits not pushed yet. */
  private async commitList(opened: Opened): Promise<{ commits: BranchCommitView[]; total: number; pushed: boolean; source: ChangeSource }> {
    const { row } = opened;
    const dropped = await this.undos.droppedTurns(row.id);
    const kept = (await this.turns.find({ where: { branchId: row.id }, order: { createdAt: 'DESC' }, take: MAX_TURNS })).filter((turn) => !dropped.has(`${turn.runId}:${turn.turn}`));
    const runs = new Map((await this.runs.findBy({ id: In([...new Set(kept.map((turn) => turn.runId))]) })).map((run) => [run.id, run]));
    const names = new Map<string, string>();
    for (const run of runs.values()) names.set(run.id, await this.runsService.personName(run));
    const byCommit = new Map<string, { runId: string; turn: number; pushed: boolean }>();
    for (const turn of kept) for (const commit of turn.commits) byCommit.set(commit.sha, { runId: turn.runId, turn: turn.turn, pushed: !!turn.pushedAt });
    const authorOf = (sha: string, gitName: string): BranchCommitView['author'] => {
      const from = byCommit.get(sha);
      const run = from ? runs.get(from.runId) : undefined;
      return run ? { name: names.get(run.id) ?? gitName, agent: { id: run.agent.id, name: run.agent.name } } : { name: gitName, agent: null };
    };
    const unpushed: BranchCommitView[] = [];
    for (const turn of kept.filter((entry) => !entry.pushedAt)) {
      for (const commit of [...turn.commits].reverse()) {
        unpushed.push({ sha: commit.sha, subject: commit.subject, author: authorOf(commit.sha, commit.author), date: commit.date, pushed: false, turn: { runId: turn.runId, turn: turn.turn }, newToYou: false });
      }
    }
    let pushedCommits: BranchCommitView[] = [];
    let total = 0;
    let source: ChangeSource = 'turn';
    if (row.pushedSha) {
      const log = await this.mirror<MirrorLog>(opened, 'log', { base: row.baseBranch, head: row.pushedSha, max: MAX_LOG });
      if (log) {
        source = 'mirror';
        total = log.total;
        pushedCommits = log.commits.map((commit) => {
          const from = byCommit.get(commit.sha);
          return { sha: commit.sha, subject: commit.subject, author: authorOf(commit.sha, commit.author), date: commit.date, pushed: true, turn: from ? { runId: from.runId, turn: from.turn } : null, newToYou: false };
        });
      } else {
        // No mirror: the kept turns' commits GitHub has.
        for (const turn of kept.filter((entry) => entry.pushedAt)) {
          for (const commit of [...turn.commits].reverse()) {
            pushedCommits.push({ sha: commit.sha, subject: commit.subject, author: authorOf(commit.sha, commit.author), date: commit.date, pushed: true, turn: { runId: turn.runId, turn: turn.turn }, newToYou: false });
          }
        }
        total = pushedCommits.length;
      }
    }
    const seenShas = new Set(pushedCommits.map((commit) => commit.sha));
    const commits = [...unpushed.filter((commit) => !seenShas.has(commit.sha)), ...pushedCommits];
    // New to you: after the head the caller last saw, and not made for them.
    const userId = opened.actor?.userId;
    const seen = userId ? await this.views.seenSha(userId, row.mountId, row.branch) : null;
    const at = seen ? commits.findIndex((commit) => commit.sha === seen) : -1;
    if (at > 0) {
      for (const commit of commits.slice(0, at)) {
        const from = byCommit.get(commit.sha);
        const run = from ? runs.get(from.runId) : undefined;
        commit.newToYou = !run || run.startedBy !== userId;
      }
    }
    return { commits, total: total + (commits.length - pushedCommits.length), pushed: !!row.pushedSha && commits.every((commit) => commit.pushed), source };
  }

  /** One commit's diff: a mirror's `sha^..sha`. `409 not_pushed` for a commit only the sandbox has. */
  private async commitScope(opened: Opened, sha: string, path: string | null): Promise<ChangeSetView> {
    const { row } = opened;
    const kept = await this.turns.find({ where: { branchId: row.id }, select: { id: true, commits: true, pushedAt: true } });
    const unpushed = kept.some((turn) => !turn.pushedAt && turn.commits.some((commit) => commit.sha.startsWith(sha)));
    if (unpushed || !row.pushedSha) throw new AppError('not_pushed', 'This commit is shown once it is on GitHub.', 409);
    const log = await this.mirror<MirrorLog>(opened, 'log', { base: row.baseBranch, head: sha, max: 1 });
    const commit = log?.commits[0];
    if (!log) throw unavailable('Otterflo can’t read this commit right now: no runner has the repo.');
    if (!commit || !commit.parents[0]) throw notFound('That commit isn’t on this branch.');
    const mirrored = await this.mirror<MirrorDiff>(opened, 'diff', { base: commit.parents[0], head: commit.sha, threeDot: false, ...(path ? { path } : {}) });
    if (!mirrored) throw unavailable('Otterflo can’t read this commit right now: no runner has the repo.');
    const files = diffFilesOfReport(mirrored.files);
    return {
      ...this.empty(opened, 'commit', 'mirror'),
      base: { ref: commit.parents[0], sha: commit.parents[0] },
      head: { ref: commit.sha, sha: commit.sha },
      pushed: true,
      stats: statsOf(files, mirrored.moreFiles),
      files,
      moreFiles: mirrored.moreFiles,
      commit: { sha: commit.sha, subject: commit.subject, body: null, author: commit.author, date: commit.date },
      viewer: await this.views.viewer(opened.actor?.userId ?? null, row.mountId, row.branch, files),
    };
  }

  // --- retention -----------------------------------------------------------------------------------

  /** A task's turns, undos and snapshots go with it. */
  async forgetTasks(workspaceId: string, taskIds: readonly string[]): Promise<void> {
    const upper = [...new Set(taskIds.map((id) => id.toUpperCase()))];
    if (!upper.length) return;
    const rows: Array<{ id: string }> = await this.dataSource.query(`SELECT "id" FROM "github_task_branches" WHERE "workspace_id" = $1 AND upper("task_id") = ANY($2::text[])`, [workspaceId, upper]);
    await this.forgetBranches(rows.map((row) => row.id));
  }

  /** Deleted chats' turns, undos and snapshots (a chat deleted for everyone keeps its row). */
  async forgetDeletedChats(): Promise<number> {
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT DISTINCT b."id" FROM "github_task_branches" b JOIN "chats" c ON c."id" = b."chat_id"
       WHERE c."deleted_at" IS NOT NULL AND EXISTS (SELECT 1 FROM "git_turn_changes" t WHERE t."branch_id" = b."id")
       LIMIT 500`,
    );
    await this.forgetBranches(rows.map((row) => row.id));
    return rows.length;
  }

  private async forgetBranches(branchIds: readonly string[]): Promise<void> {
    if (!branchIds.length) return;
    await this.dataSource.transaction(async (manager) => {
      await manager.query(`DELETE FROM "git_turn_undos" WHERE "branch_id" = ANY($1::uuid[])`, [branchIds]);
      await manager.query(`DELETE FROM "git_branch_snapshots" WHERE "branch_id" = ANY($1::uuid[])`, [branchIds]);
      await manager.query(`DELETE FROM "git_turn_changes" WHERE "branch_id" = ANY($1::uuid[])`, [branchIds]);
    });
  }

  /**
   * Patches of turns whose branch's pull request was merged or closed more than 30 days ago are
   * dropped; their counts stay (contracts/git-changes.md, "Retention").
   */
  async dropOldPatches(): Promise<number> {
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `UPDATE "git_turn_changes" t SET "patch" = NULL
       FROM "github_task_branches" b
       WHERE b."id" = t."branch_id" AND t."patch" IS NOT NULL AND b."pr_state" IN ('merged', 'closed')
         AND COALESCE(b."merged_at", b."updated_at") < now() - interval '30 days'
       RETURNING t."id"`,
    );
    await this.dataSource.query(
      `UPDATE "git_branch_snapshots" s SET "patch" = NULL FROM "github_task_branches" b
       WHERE b."id" = s."branch_id" AND s."patch" IS NOT NULL AND b."pr_state" IN ('merged', 'closed')
         AND COALESCE(b."merged_at", b."updated_at") < now() - interval '30 days'`,
    );
    return (Array.isArray(rows[0]) ? (rows[0] as unknown[]) : rows).length;
  }
}
