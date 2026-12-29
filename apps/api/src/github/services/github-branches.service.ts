import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, Repository } from 'typeorm';
import { MeEventsHub } from '../../agent-files/services/me-events.hub.js';
import type { Actor } from '../../auth/lib/actor.js';
import { forbidden, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { Chat } from '../../chats/entities/chat.entity.js';
import { ChatsService } from '../../chats/services/chats.service.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { ChatBranchDto, OpenChatPullRequestDto, OpenedPullRequestDto, WatchDto } from '../dto/github.dto.js';
import { GithubTaskBranch } from '../entities/github-task-branch.entity.js';
import { GITHUB_PROVIDER, type GithubProvider, type PullInfo } from '../lib/github-provider.js';
import { checksState, watchView } from '../lib/watch.js';
import { GithubInstallationsService, linkOf } from './github-installations.service.js';
import { mergeShaOf } from './merge-states.service.js';
import type { PullOpenerService } from './pull-opener.service.js';
import { RepoMountsService } from './repo-mounts.service.js';
import { RepoReadsService } from './repo-reads.service.js';

/** A branch row as `github.branch.updated` names it. */
type BranchRef = Pick<GithubTaskBranch, 'workspaceId' | 'mountId' | 'taskId' | 'chatId' | 'branch'>;

/**
 * Repo work in every conversation (contracts/github.md, "Repo work in every conversation"): a
 * chat's branches and its pull requests, the watch toggle of a task's or a chat's branch, linking
 * a pull request Otterflo opened to its conversation's branch (watched from then on), and
 * `github.branch.updated` when a branch's push, pull request or watch changes.
 */
@Injectable()
export class GithubBranchesService {
  private readonly logger = new Logger(GithubBranchesService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(GithubTaskBranch) private readonly branches: Repository<GithubTaskBranch>,
    @InjectRepository(Chat) private readonly chats: Repository<Chat>,
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
    private readonly installations: GithubInstallationsService,
    private readonly mounts: RepoMountsService,
    private readonly reads: RepoReadsService,
    private readonly chatsService: ChatsService,
    private readonly tasks: TasksService,
    private readonly access: WorkspaceAccessService,
    private readonly hub: MeEventsHub,
  ) {}

  // --- change events ---------------------------------------------------------------------------

  /**
   * `github.branch.updated { workspaceId, mountId, taskId?, chatId?, branch }` (contracts/github.md,
   * "REST for repo work"), on each person's event stream: for a task's branch whoever reads the
   * repo's team folder; for a chat's, those of them who read the chat. Never throws.
   */
  async updated(row: BranchRef): Promise<void> {
    try {
      const people = await this.peopleOf(row);
      const data = { workspaceId: row.workspaceId, mountId: row.mountId, ...(row.taskId ? { taskId: row.taskId } : {}), ...(row.chatId ? { chatId: row.chatId } : {}), branch: row.branch };
      await this.hub.publish(
        'github.branch.updated',
        people.map((userId) => ({ userId, data })),
      );
    } catch (error) {
      this.logger.warn(`github.branch.updated for ${row.branch}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * `github.changes.updated { workspaceId, mountId, taskId?, chatId?, branch, runId?, turn?, what }`
   * (contracts/git-changes.md, "Events"): a turn's changes were saved, an undo moved, or a push
   * marked turns pushed. To whoever `github.branch.updated` goes to. Never throws.
   */
  async changesUpdated(row: BranchRef, change: { what: 'turn' | 'undo' | 'push'; runId?: string; turn?: number }): Promise<void> {
    try {
      const people = await this.peopleOf(row);
      const data = {
        workspaceId: row.workspaceId,
        mountId: row.mountId,
        ...(row.taskId ? { taskId: row.taskId } : {}),
        ...(row.chatId ? { chatId: row.chatId } : {}),
        branch: row.branch,
        ...(change.runId ? { runId: change.runId } : {}),
        ...(change.turn !== undefined ? { turn: change.turn } : {}),
        what: change.what,
      };
      await this.hub.publish(
        'github.changes.updated',
        people.map((userId) => ({ userId, data })),
      );
    } catch (error) {
      this.logger.warn(`github.changes.updated for ${row.branch}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** `updated` for a branch row by its id. */
  async updatedById(id: string): Promise<void> {
    const row = await this.branches.findOne({ where: { id }, select: { id: true, workspaceId: true, mountId: true, taskId: true, chatId: true, branch: true } });
    if (row) await this.updated(row);
  }

  /** Whoever hears of a branch. A chat may be shared with people who can't open the repo's folder: they don't. */
  private async peopleOf(row: BranchRef): Promise<string[]> {
    const readers = await this.folderPeople(row.workspaceId, row.mountId);
    if (!row.chatId) return readers;
    const chat = new Set(await this.chatPeople(row.chatId));
    return readers.filter((userId) => chat.has(userId));
  }

  private async chatPeople(chatId: string): Promise<string[]> {
    const rows: Array<{ user_id: string }> = await this.dataSource.query(
      `SELECT "created_by" AS "user_id" FROM "chats" WHERE "id" = $1 UNION SELECT "user_id" FROM "chat_members" WHERE "chat_id" = $1`,
      [chatId],
    );
    return rows.map((row) => row.user_id);
  }

  private async folderPeople(workspaceId: string, mountId: string): Promise<string[]> {
    const rows: Array<{ user_id: string }> = await this.dataSource.query(
      `SELECT m."user_id" FROM "workspace_members" m JOIN "repo_mounts" r ON r."id" = $2 AND r."workspace_id" = m."workspace_id" JOIN "teams" t ON t."id" = r."team_id"
       WHERE m."workspace_id" = $1
         AND (m."role" LIKE '%owner%' OR m."role" LIKE '%admin%' OR t."is_general"
              OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = m."user_id"))`,
      [workspaceId, mountId],
    );
    return rows.map((row) => row.user_id);
  }

  // --- pull requests Otterflo opened ------------------------------------------------------------

  /**
   * Links a pull request Otterflo opened (or found open) to its branch row, and watches it when
   * Otterflo opened it (contracts/github.md, "Watching a pull request": on by default).
   */
  async linkPull(row: Pick<GithubTaskBranch, 'id'>, pull: Pick<PullInfo, 'number' | 'url' | 'title' | 'draft' | 'headSha'>, options: { opened: boolean }): Promise<void> {
    await this.branches.update(
      { id: row.id },
      {
        prNumber: pull.number,
        prUrl: pull.url,
        prTitle: pull.title,
        prState: 'open',
        prDraft: pull.draft,
        headSha: pull.headSha,
        mergedAt: null,
        mergeStateSha: mergeShaOf(pull.number),
        ...(options.opened ? { watch: true, watchStoppedReason: null, watchIdleWakes: 0, watchNote: null } : {}),
      },
    );
    await this.updatedById(row.id);
  }

  /** The branch row of a pull request an agent opened with open_pull_request, if the branch is a conversation's. */
  async linkOpenedByTool(mountId: string, branch: string, pull: Pick<PullInfo, 'number' | 'url' | 'title' | 'draft' | 'headSha'>, opened: boolean): Promise<void> {
    const row = await this.branches.findOne({ where: { mountId, branch }, select: { id: true } });
    if (row) await this.linkPull(row, pull, { opened });
  }

  /**
   * Otterflo merged a pull request: its branch says so at once, as it does of one Otterflo opened.
   * GitHub's webhook, which tells the rest, comes seconds later, or never on a server it can't
   * reach. Never throws: it is merged all the same.
   */
  async pullMerged(mountId: string, number: number, headSha: string): Promise<void> {
    try {
      const row = await this.branches.findOne({ where: { mountId, prNumber: number, prState: 'open' }, select: { id: true } });
      if (!row) return;
      await this.branches.update({ id: row.id, prState: 'open' }, { prState: 'merged', headSha, mergedAt: () => 'now()' });
      await this.updatedById(row.id);
    } catch (error) {
      this.logger.warn(`#${number} was merged, and its branch doesn't say so yet: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // --- a chat's branches -----------------------------------------------------------------------

  /** `GET /v1/chats/:chatId/branches`: whoever can read the chat, by path; of its repos, those whose folder they read. */
  async chatBranches(actor: Actor, chatId: string): Promise<ChatBranchDto[]> {
    await this.chatsService.get(actor, chatId);
    const all = await this.branches.find({ where: { chatId }, relations: { mount: true } });
    if (!all.length) return [];
    const workspaceId = all[0]!.workspaceId;
    const open = new Set((await this.mounts.list(actor, workspaceId)).map((mount) => mount.id));
    const rows = all.filter((row) => open.has(row.mountId));
    if (!rows.length) return [];
    const paths = await this.mountPaths(workspaceId);
    const configured = await this.provider.isConfigured();
    const installation = configured ? await this.installations.forWorkspace(workspaceId) : null;
    const waiting = await this.waitingPushes(chatId);
    const views = await Promise.all(
      rows
        .filter((row) => row.mount)
        .map(async (row): Promise<ChatBranchDto> => {
          const mount = row.mount!;
          const linked = this.installations.connected(installation, mount.installationId);
          const link = linked ? linkOf(installation!) : null;
          const onGithub = !!row.pushedSha || row.prNumber !== null;
          const head = row.headSha ?? row.pushedSha;
          const [counts, checks] = await Promise.all([
            link && onGithub ? this.reads.aheadBehind(actor, link, { workspaceId, repo: mount.repo, defaultBranch: mount.defaultBranch }, row.baseBranch, row.branch) : Promise.resolve(null),
            // With a pull request its checks; before one, the checks on the pushed head (contracts/git-changes.md, "Web surfaces").
            link && head ? this.provider.checks(link, mount.repo, head).catch(() => null) : Promise.resolve(null),
          ]);
          return {
            mountId: row.mountId,
            repo: mount.repo,
            path: paths.get(row.mountId) ?? '',
            branch: row.branch,
            baseBranch: row.baseBranch,
            ahead: counts?.ahead ?? null,
            behind: counts?.behind ?? null,
            pushedSha: row.pushedSha,
            pushedAt: row.pushedAt,
            pullRequest:
              row.prNumber !== null && row.prState
                ? { number: row.prNumber, url: row.prUrl ?? '', title: row.prTitle ?? '', state: row.prState, draft: row.prDraft, checks: checksState(checks) }
                : null,
            watch: watchView(row),
            headChecks: row.prNumber === null ? checksState(checks) : null,
            waitingPush: waiting.has(`${row.mountId}:${row.branch}`),
          };
        }),
    );
    return views.sort((a, b) => a.path.localeCompare(b.path));
  }

  /** The chat's branches a run's `git_push` card waits on, as `<mountId>:<branch>`. */
  private async waitingPushes(chatId: string): Promise<Set<string>> {
    const rows: Array<{ mount_id: string; branch: string }> = await this.dataSource.query(
      `SELECT b."mount_id", b."branch" FROM "approvals" a
       JOIN "runs" r ON r."id" = a."run_id" AND r."chat_id" = $1
       JOIN "repo_mounts" m ON m."workspace_id" = a."workspace_id" AND lower(m."repo") = lower(a."input"->>'repo')
       JOIN "github_task_branches" b ON b."chat_id" = $1 AND b."mount_id" = m."id" AND b."branch" = a."input"->>'branch'
       WHERE a."tool" = 'git_push' AND a."status" = 'pending' AND (a."expires_at" IS NULL OR a."expires_at" > now())`,
      [chatId],
    );
    return new Set(rows.map((row) => `${row.mount_id}:${row.branch}`));
  }

  private async mountPaths(workspaceId: string): Promise<Map<string, string>> {
    const rows: Array<{ id: string; team_name: string; subpath: string }> = await this.dataSource.query(
      `SELECT m."id", t."name" AS "team_name", m."subpath" FROM "repo_mounts" m JOIN "teams" t ON t."id" = m."team_id" WHERE m."workspace_id" = $1`,
      [workspaceId],
    );
    return new Map(rows.map((row) => [row.id, `/${row.team_name}/${row.subpath}`]));
  }

  /** The chat's Open pull request: PullOpenerService's, which hands itself over when it starts (it depends on this service). */
  private chatPullOpener: Pick<PullOpenerService, 'openForChat'> | null = null;

  useChatPullOpener(opener: Pick<PullOpenerService, 'openForChat'>): void {
    this.chatPullOpener = opener;
  }

  /**
   * `POST /v1/chats/:chatId/pull-requests`: the chat's person, owners and admins. Opens the chat's
   * branch as `open_pull_request` does, watched from then on (PullOpenerService.openForChat).
   */
  async openChatPull(actor: Actor, chatId: string, input: OpenChatPullRequestDto): Promise<{ status: 200 | 201; body: OpenedPullRequestDto }> {
    return this.chatPullOpener!.openForChat(actor, chatId, input);
  }

  // --- the watch toggle ------------------------------------------------------------------------

  /** `PUT /v1/chats/:chatId/branches/:mountId/watch`: the chat's person, owners and admins. */
  async watchChat(actor: Actor, chatId: string, mountId: string, on: boolean): Promise<WatchDto> {
    await this.chatsService.get(actor, chatId);
    const chat = await this.chats.findOneByOrFail({ id: chatId });
    const { role } = await this.access.membership(actor, chat.workspaceId);
    if (chat.createdBy !== actor.userId && role === 'member') throw forbidden("Only the chat's person, or an owner or admin, watches its pull requests.");
    const row = isUuid(mountId) ? await this.branches.findOneBy({ chatId, mountId }) : null;
    if (!row) throw notFound('This chat has no branch in that repo.');
    return this.setWatch(row, on);
  }

  /** `PUT /v1/tasks/:taskId/branches/:mountId/watch`: the task's person (who started its branch, or its latest run), owners and admins. */
  async watchTask(actor: Actor, taskId: string, mountId: string, on: boolean, workspaceId?: string): Promise<WatchDto> {
    const task = await this.tasks.get(actor, taskId, workspaceId);
    const teams: Array<{ workspace_id: string }> = task.teamId ? await this.dataSource.query(`SELECT "workspace_id" FROM "teams" WHERE "id" = $1`, [task.teamId]) : [];
    const ws = teams[0]?.workspace_id;
    const row = ws && task.id && isUuid(mountId) ? await this.taskRow(ws, task.id, mountId) : null;
    if (!row) throw notFound('This task has no branch in that repo.');
    const { role } = await this.access.membership(actor, ws!);
    if (role === 'member') {
      const latest: Array<{ started_by: string }> = await this.dataSource.query(
        `SELECT "started_by" FROM "runs" WHERE "workspace_id" = $1 AND upper("task_id") = upper($2) ORDER BY "created_at" DESC LIMIT 1`,
        [ws, task.id],
      );
      if (row.startedBy !== actor.userId && latest[0]?.started_by !== actor.userId) throw forbidden("Only the task's person, or an owner or admin, watches its pull requests.");
    }
    return this.setWatch(row, on);
  }

  private async taskRow(workspaceId: string, taskId: string, mountId: string): Promise<GithubTaskBranch | null> {
    const rows = await this.branches
      .createQueryBuilder('b')
      .where('b.workspaceId = :workspaceId AND b.mountId = :mountId AND upper(b.taskId) = upper(:taskId)', { workspaceId, mountId, taskId })
      .getMany();
    return rows[0] ?? null;
  }

  /** Turns watching on (fresh: no stop, no wakes in a row) or off ("turned_off", what waits dropped). */
  async setWatch(row: GithubTaskBranch, on: boolean): Promise<WatchDto> {
    const changes: Partial<GithubTaskBranch> = on
      ? { watch: true, watchStoppedReason: null, watchIdleWakes: 0, watchNote: null }
      : { watch: false, watchStoppedReason: row.watch ? 'turned_off' : (row.watchStoppedReason ?? 'turned_off'), watchPending: null, watchDueAt: null };
    await this.branches.update({ id: row.id }, changes);
    const fresh = await this.branches.findOneByOrFail({ id: row.id });
    await this.updated(fresh);
    return watchView(fresh);
  }
}
