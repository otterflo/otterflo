import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DataSource, In, type Repository } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { chatUrl } from '../../common/lib/app-links.js';
import { conflict, forbidden, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { Chat } from '../../chats/entities/chat.entity.js';
import { ChatsService } from '../../chats/services/chats.service.js';
import { Run } from '../../runs/entities/run.entity.js';
import type { RunEndedEvent } from '../../runs/services/run-hooks.js';
import { SwarmsService } from '../../swarms/services/swarms.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { OpenChatPullRequestDto, OpenedPullRequestDto } from '../dto/github.dto.js';
import { GithubTaskBranch } from '../entities/github-task-branch.entity.js';
import { GITHUB_PROVIDER, type GithubProvider, ProviderError } from '../lib/github-provider.js';
import { type CombinedHelper, combinedLines } from '../lib/helper-repos.js';
import { providerProblem } from '../lib/provider-errors.js';
import { GithubBranchesService } from './github-branches.service.js';
import { GithubInstallationsService, linkOf } from './github-installations.service.js';

/**
 * Opening the pull requests Otterflo opens for a conversation (contracts/github.md, "Branches and
 * pull requests"; contracts/pull-request-review.md, "The title and description at open"): a task
 * run's at its end (GithubRunsService's run-end listener calls `openAtRunEnd`, and tries again), and
 * a chat's Open pull request (`openForChat`, through GithubBranchesService). Moved here unchanged
 * from those two services; stream R writes the title and description with AI here.
 */
@Injectable()
export class PullOpenerService implements OnModuleInit {
  private readonly logger = new Logger(PullOpenerService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(Run) private readonly runs: Repository<Run>,
    @InjectRepository(GithubTaskBranch) private readonly branches: Repository<GithubTaskBranch>,
    @InjectRepository(Chat) private readonly chats: Repository<Chat>,
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
    private readonly installations: GithubInstallationsService,
    private readonly conversationBranches: GithubBranchesService,
    private readonly chatsService: ChatsService,
    private readonly access: WorkspaceAccessService,
    private readonly swarms: SwarmsService,
    @InjectEnv() private readonly env: Env,
  ) {}

  onModuleInit(): void {
    // A chat's Open pull request comes in through GithubBranchesService, which this service depends on.
    this.conversationBranches.useChatPullOpener(this);
  }

  // --- a task run's end ------------------------------------------------------------------------

  /** Opens the pull requests a task run's end opens. Safe to repeat: one open already is linked, not opened again. */
  async openAtRunEnd(event: RunEndedEvent): Promise<void> {
    if (!event.taskId) return;
    const rows = await this.branches.find({ where: { workspaceId: event.workspaceId, lastRunId: event.runId }, relations: { mount: true } });
    if (!rows.length) return;
    const installation = await this.installations.forWorkspace(event.workspaceId);
    if (!installation || installation.suspendedAt) return;
    const link = linkOf(installation);
    const title = await this.taskTitle(event.workspaceId, event.taskId);
    for (const row of rows) {
      if (!row.mount || !row.taskId || row.prState === 'open') continue;
      const repo = row.mount.repo;
      try {
        if (!(await this.provider.branchExists(link, repo, row.branch))) continue;
        const open = await this.provider.openPullFrom(link, repo, row.branch);
        const pull =
          open ??
          (await this.provider.openPull(
            link,
            repo,
            {
              title: `${event.taskId} ${title}`.trim().slice(0, 250),
              head: row.branch,
              base: row.baseBranch,
              body: await this.pullBody(event, row.mountId),
              draft: event.status !== 'finished',
            },
            { userId: event.startedBy.userId },
          ));
        await this.conversationBranches.linkPull(row, pull, { opened: !open });
      } catch (error) {
        if (error instanceof ProviderError && error.transient) throw error;
        this.logger.warn(`Run ${event.runId}: no pull request for ${repo} ${row.branch}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  /**
   * The summary, a draft's reason, the agents the task's runs combined on its branch in that repo
   * (contracts/github.md, "Agents a run starts"), and where it came from.
   */
  private async pullBody(event: RunEndedEvent, mountId: string): Promise<string> {
    const summary = event.summary?.trim() || 'The agent left no summary.';
    const status = event.status === 'finished' ? '' : `\n\nThe run ${event.status === 'failed' ? 'failed' : 'was stopped'}, so this is a draft.`;
    const run = await this.runs.findOneBy({ id: event.runId });
    const helpers = combinedLines(run?.agent.name ?? 'Otterflo', await this.combinedIn(event.workspaceId, event.taskId!, mountId));
    return `${summary.slice(0, 60_000)}${status}${helpers ? `\n\n${helpers}` : ''}\n\n---\nOtterflo task ${event.taskId}. Opened by Otterflo for ${event.startedBy.name}.`;
  }

  private async taskTitle(workspaceId: string, taskId: string): Promise<string> {
    const rows: Array<{ title: string }> = await this.dataSource.query(
      `SELECT "title" FROM "task_index" WHERE "workspace_id" = $1 AND upper("task_id") = upper($2) ORDER BY "created_at" ASC NULLS LAST LIMIT 1`,
      [workspaceId, taskId],
    );
    return rows[0]?.title ?? '';
  }

  /** The agents a task's runs started that combined on its branch, with their branches in one repo, in start order. */
  private async combinedIn(workspaceId: string, taskId: string, mountId: string): Promise<CombinedHelper[]> {
    const helpers = await this.swarms.combinedOnTask(workspaceId, taskId);
    if (!helpers.length) return [];
    const rows = await this.branches.find({ where: { workspaceId, mountId, taskId: In(helpers.map((helper) => helper.taskId)) } });
    return helpers.flatMap((helper) => {
      const row = rows.find((candidate) => candidate.taskId === helper.taskId);
      return row ? [{ taskId: helper.taskId, title: helper.title, agent: helper.agent.name, state: helper.state, branch: row.branch }] : [];
    });
  }

  // --- a chat's Open pull request --------------------------------------------------------------

  /**
   * `POST /v1/chats/:chatId/pull-requests`: the chat's person, owners and admins. Opens the chat's
   * branch as `open_pull_request` does, watched from then on; the one open already when there is
   * one (`alreadyOpen`); 409 while the branch isn't on GitHub.
   */
  async openForChat(actor: Actor, chatId: string, input: OpenChatPullRequestDto): Promise<{ status: 200 | 201; body: OpenedPullRequestDto }> {
    await this.chatsService.get(actor, chatId);
    const chat = await this.chats.findOneByOrFail({ id: chatId });
    const { role } = await this.access.membership(actor, chat.workspaceId);
    if (chat.createdBy !== actor.userId && role === 'member') throw forbidden("Only the chat's person, or an owner or admin, opens its pull requests.");
    const row = isUuid(input.mountId) ? await this.branches.findOne({ where: { chatId, mountId: input.mountId }, relations: { mount: true } }) : null;
    if (!row?.mount) throw notFound('This chat has no branch in that repo.');
    const mount = row.mount;
    const installation = await this.installations.requireConnected(chat.workspaceId);
    if (!this.installations.connected(installation, mount.installationId)) throw conflict(`GitHub isn't connected for ${mount.repo} right now. An owner or admin installs the App again in Plugins.`);
    const link = linkOf(installation);
    try {
      if (!(await this.provider.branchExists(link, mount.repo, row.branch))) throw conflict(`Push ${row.branch} first: it isn't on GitHub yet.`);
      const open = await this.provider.openPullFrom(link, mount.repo, row.branch);
      if (open) {
        await this.conversationBranches.linkPull(row, open, { opened: false });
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
      await this.conversationBranches.linkPull(row, pull, { opened: true });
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
}
