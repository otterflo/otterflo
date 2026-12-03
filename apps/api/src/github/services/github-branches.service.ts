import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, Repository } from 'typeorm';
import { MeEventsHub } from '../../agent-files/services/me-events.hub.js';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { chatUrl } from '../../common/lib/app-links.js';
import { conflict, forbidden, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { Chat } from '../../chats/entities/chat.entity.js';
import { ChatsService } from '../../chats/services/chats.service.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { ChatBranchDto, OpenChatPullRequestDto, OpenedPullRequestDto, WatchDto } from '../dto/github.dto.js';
import { GithubTaskBranch } from '../entities/github-task-branch.entity.js';
import { GITHUB_PROVIDER, type GithubProvider, type PullInfo } from '../lib/github-provider.js';
import { providerProblem } from '../lib/provider-errors.js';
import { checksState, watchView } from '../lib/watch.js';
import { GithubInstallationsService, linkOf } from './github-installations.service.js';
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
    private readonly reads: RepoReadsService,
    private readonly chatsService: ChatsService,
    private readonly tasks: TasksService,
    private readonly access: WorkspaceAccessService,
    private readonly hub: MeEventsHub,
    @InjectEnv() private readonly env: Env,
  ) {}

  // --- change events ---------------------------------------------------------------------------

  /**
   * `github.branch.updated { workspaceId, mountId, taskId?, chatId?, branch }` (contracts/github.md,
   * "REST for repo work"), on each person's event stream: for a chat's branch its person and the
   * people it is shared with; for a task's, whoever reads the repo's team folder. Never throws.
   */
  async updated(row: BranchRef): Promise<void> {
    try {
      const people = row.chatId ? await this.chatPeople(row.chatId) : await this.folderPeople(row.workspaceId, row.mountId);
      const data = { workspaceId: row.workspaceId, mountId: row.mountId, ...(row.taskId ? { taskId: row.taskId } : {}), ...(row.chatId ? { chatId: row.chatId } : {}), branch: row.branch };
      await this.hub.publish(
        'github.branch.updated',
        people.map((userId) => ({ userId, data })),
      );
    } catch (error) {
      this.logger.warn(`github.branch.updated for ${row.branch}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** `updated` for a branch row by its id. */
  async updatedById(id: string): Promise<void> {
    const row = await this.branches.findOne({ where: { id }, select: { id: true, workspaceId: true, mountId: true, taskId: true, chatId: true, branch: true } });
    if (row) await this.updated(row);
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

  // --- a chat's branches -----------------------------------------------------------------------

  /** `GET /v1/chats/:chatId/branches`: whoever can read the chat, by path. */
  async chatBranches(actor: Actor, chatId: string): Promise<ChatBranchDto[]> {
    await this.chatsService.get(actor, chatId);
    const rows = await this.branches.find({ where: { chatId }, relations: { mount: true } });
    if (!rows.length) return [];
    const workspaceId = rows[0]!.workspaceId;
    const paths = await this.mountPaths(workspaceId);
    const configured = await this.provider.isConfigured();
    const installation = configured ? await this.installations.forWorkspace(workspaceId) : null;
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
            link && head && row.prNumber !== null ? this.provider.checks(link, mount.repo, head).catch(() => null) : Promise.resolve(null),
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
          };
        }),
    );
    return views.sort((a, b) => a.path.localeCompare(b.path));
  }

  private async mountPaths(workspaceId: string): Promise<Map<string, string>> {
    const rows: Array<{ id: string; team_name: string; subpath: string }> = await this.dataSource.query(
      `SELECT m."id", t."name" AS "team_name", m."subpath" FROM "repo_mounts" m JOIN "teams" t ON t."id" = m."team_id" WHERE m."workspace_id" = $1`,
      [workspaceId],
    );
    return new Map(rows.map((row) => [row.id, `/${row.team_name}/${row.subpath}`]));
  }

  /**
   * `POST /v1/chats/:chatId/pull-requests`: the chat's person, owners and admins. Opens the chat's
   * branch as `open_pull_request` does, watched from then on; the one open already when there is
   * one (`alreadyOpen`); 409 while the branch isn't on GitHub.
   */
  async openChatPull(actor: Actor, chatId: string, input: OpenChatPullRequestDto): Promise<{ status: 200 | 201; body: OpenedPullRequestDto }> {
    await this.chatsService.get(actor, chatId);
    const chat = await this.chats.findOneByOrFail({ id: chatId });
    const { role } = await this.access.membership(actor, chat.workspaceId);
    if (chat.createdBy !== actor.userId && role === 'member') throw forbidden("Only the chat's person, or an owner or admin, opens its pull requests.");
    const row = isUuid(input.mountId) ? await this.branches.findOne({ where: { chatId, mountId: input.mountId }, relations: { mount: true } }) : null;
    if (!row?.mount) throw notFound('This chat has no branch in that repo.');
    const mount = row.mount;
    const installation = await this.installations.requireConnected(chat.workspaceId);
    if (!this.installations.connected(installation, mount.installationId)) throw conflict(`GitHub isn't connected for ${mount.repo} right now. An owner or admin installs the App again in Settings › Plugins.`);
    const link = linkOf(installation);
    try {
      if (!(await this.provider.branchExists(link, mount.repo, row.branch))) throw conflict(`Push ${row.branch} first: it isn't on GitHub yet.`);
      const open = await this.provider.openPullFrom(link, mount.repo, row.branch);
      if (open) {
        await this.linkPull(row, open, { opened: false });
        return { status: 200, body: { number: open.number, url: open.url, alreadyOpen: true } };
      }
      const slug = await this.workspaceSlug(chat.workspaceId);
      const pull = await this.provider.openPull(
        link,
        mount.repo,
        {
          title: (input.title?.trim() || chat.title?.trim() || 'Changes from an Otterflo chat').slice(0, 250),
          head: row.branch,
          base: row.baseBranch,
          body: input.body?.trim() ? `${input.body.trim().slice(0, 60_000)}\n\n---\nOpened by Otterflo for ${displayName(actor)}.` : await this.chatPullBody(chat, slug, displayName(actor)),
          draft: input.draft ?? false,
        },
        { userId: actor.userId },
      );
      await this.linkPull(row, pull, { opened: true });
      return { status: 201, body: { number: pull.number, url: pull.url } };
    } catch (error) {
      throw providerProblem(error, `GitHub refused the pull request for ${row.branch}.`);
    }
  }

  /** The body of a chat's pull request: the latest run's summary and a link to the chat. */
  private async chatPullBody(chat: Chat, slug: string | null, person: string): Promise<string> {
    const rows: Array<{ summary: string | null }> = await this.dataSource.query(
      `SELECT "summary" FROM "runs" WHERE "chat_id" = $1 AND "summary" IS NOT NULL ORDER BY "created_at" DESC LIMIT 1`,
      [chat.id],
    );
    const summary = rows[0]?.summary?.trim() || 'The agent left no summary.';
    const link = slug ? `[${chat.title?.trim() || 'the chat'}](${chatUrl(this.env.WEB_URL, slug, chat)})` : `"${chat.title?.trim() || 'New chat'}"`;
    return `${summary.slice(0, 60_000)}\n\n---\nFrom the Otterflo chat ${link}. Opened by Otterflo for ${person}.`;
  }

  private async workspaceSlug(workspaceId: string): Promise<string | null> {
    const rows: Array<{ slug: string | null }> = await this.dataSource.query(`SELECT "slug" FROM "workspaces" WHERE "id" = $1`, [workspaceId]);
    return rows[0]?.slug ?? null;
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
