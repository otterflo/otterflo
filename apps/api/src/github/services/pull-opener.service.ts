import { setTimeout as sleep } from 'node:timers/promises';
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
import { readBranchCommits, repoName } from '../../chats/lib/branch-work.js';
import { ChatsService } from '../../chats/services/chats.service.js';
import { changeTitle } from '../../files-home/lib/repo-changes.js';
import { Run } from '../../runs/entities/run.entity.js';
import type { RunEndedEvent } from '../../runs/services/run-hooks.js';
import { SwarmsService } from '../../swarms/services/swarms.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { OpenChatPullRequestDto, OpenedPullRequestDto } from '../dto/github.dto.js';
import { GithubTaskBranch } from '../entities/github-task-branch.entity.js';
import { GITHUB_PROVIDER, type GithubLink, type GithubProvider, ProviderError, readsOf } from '../lib/github-provider.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { type CombinedHelper, combinedLines } from '../lib/helper-repos.js';
import { providerProblem } from '../lib/provider-errors.js';
import type { FileWords } from '../../pull-requests/lib/file-words.js';
import type { OpenText, OpenWritten, PullDescriptionWriter } from '../../pull-requests/services/pull-description.service.js';
import { GithubBranchesService } from './github-branches.service.js';
import { GithubInstallationsService, linkOf } from './github-installations.service.js';

/** How long one opening may take (its description alone up to 30 seconds), and how often another looks whether it is done. */
const OPENING_SECONDS = 90;
const OPENING_LOOK_MS = 200;

/**
 * Opening the pull requests Otterflo opens for a conversation (contracts/github.md, "Branches and
 * pull requests"; contracts/pull-request-review.md, "The title and description at open"): a task
 * run's at its end (GithubRunsService's run-end listener calls `openAtRunEnd`, and tries again), and
 * a chat's Open pull request (`openForChat`, through GithubBranchesService). Each new one gets a
 * title and description written by AI from the run and the diff (PullRequestsModule hands the
 * writer over when it starts), with Otterflo's own lines after it; when the call fails, the budget
 * is out or 30 seconds pass, it opens with the run's summary as before. Nothing about it blocks.
 */
/** How a pull request's description was written at open (`github_pull_bodies`). */
export interface OpenedBody {
  branchId: string;
  mountId: string;
  number: number;
  source: 'opened' | 'summary' | 'person';
  runId: string | null;
  userId: string;
  body: string;
  /** What AI said of each file. */
  files?: FileWords[];
}

@Injectable()
export class PullOpenerService implements OnModuleInit {
  private readonly logger = new Logger(PullOpenerService.name);
  private writer: (PullDescriptionWriter & { opened(input: OpenedBody): Promise<void> }) | null = null;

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
    private readonly redis: RedisService,
    @InjectEnv() private readonly env: Env,
  ) {}

  onModuleInit(): void {
    // A chat's Open pull request comes in through GithubBranchesService, which this service depends on.
    this.conversationBranches.useChatPullOpener(this);
  }

  /** PullRequestsModule's writer (pull-requests/services/pull-description.service.ts), set when it starts. */
  useDescriptionWriter(writer: PullDescriptionWriter & { opened(input: OpenedBody): Promise<void> }): void {
    this.writer = writer;
  }

  /** The AI's title and body, or null to open as before (no writer, or it fell back). Never throws. */
  private async written(input: Parameters<PullDescriptionWriter['write']>[0]): Promise<OpenText | null> {
    if (!this.writer) return null;
    let answer: OpenWritten;
    try {
      answer = await this.writer.write(input);
    } catch (error) {
      this.logger.warn(`The description at open for ${input.repo} ${input.branch} fell back: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
    return 'fallback' in answer ? null : answer;
  }

  /** How the description was written, kept for the page's line. Never throws. */
  private async opened(input: OpenedBody): Promise<void> {
    await this.writer?.opened(input).catch((error: unknown) => this.logger.warn(`How #${input.number}'s description was written wasn't kept: ${String(error)}`));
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
        // One opening per branch at a time: the run-end listeners of a run and of the lead that started it
        // may both come here, and the description is written (and charged) once. The second waits for the
        // first, so what it reads next has the pull request.
        const lock = `otterflo:github:pull-open:${row.id}`;
        let branch = row;
        if (!(await this.takesTurn(lock))) {
          await this.othersTurn(lock);
          branch = (await this.branches.findOneBy({ id: row.id })) ?? row;
          if (branch.prState === 'open' || !(await this.takesTurn(lock))) continue;
        }
        try {
          await this.openOne(event, branch, link, repo, title);
        } finally {
          await this.redis.client.del(lock).catch(() => undefined);
        }
      } catch (error) {
        if (error instanceof ProviderError && error.transient) throw error;
        this.logger.warn(`Run ${event.runId}: no pull request for ${repo} ${row.branch}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  private async takesTurn(lock: string): Promise<boolean> {
    return (await this.redis.client.set(lock, '1', 'EX', OPENING_SECONDS, 'NX').catch(() => 'OK')) === 'OK';
  }

  /** Until the one that opens it now is done, or has had all the time it may take. */
  private async othersTurn(lock: string): Promise<void> {
    const until = Date.now() + OPENING_SECONDS * 1000;
    while (Date.now() < until && (await this.redis.client.exists(lock).catch(() => 0))) await sleep(OPENING_LOOK_MS);
  }

  /** Opens one branch's pull request at a run's end, or links the one open already. */
  private async openOne(event: RunEndedEvent, row: GithubTaskBranch, link: GithubLink, repo: string, title: string): Promise<void> {
    const taskId = event.taskId!;
    const open = await this.provider.openPullFrom(link, repo, row.branch);
    if (open) {
      await this.conversationBranches.linkPull(row, open, { opened: false });
      return;
    }
    const written = await this.written({
      branchId: row.id,
      workspaceId: event.workspaceId,
      userId: event.startedBy.userId,
      teamId: await this.teamOf(event.runId),
      runId: event.runId,
      mountId: row.mountId,
      repo,
      link,
      baseBranch: row.baseBranch,
      branch: row.branch,
      conversation: { kind: 'task', title: title || taskId, description: await this.taskDescription(event.workspaceId, taskId) },
      runSummary: event.summary?.trim() || null,
      earlierSummaries: await this.earlierSummaries(event.workspaceId, { taskId: taskId }, event.runId),
    });
    const body = await this.pullBody(event, row.mountId, written?.body ?? null);
    const pull = await this.provider.openPull(
      link,
      repo,
      {
        title: (written?.title ?? `${taskId} ${title}`).trim().slice(0, 250),
        head: row.branch,
        base: row.baseBranch,
        body,
        draft: event.status !== 'finished',
      },
      { userId: event.startedBy.userId },
    );
    await this.conversationBranches.linkPull(row, pull, { opened: true });
    await this.opened({ branchId: row.id, mountId: row.mountId, number: pull.number, source: written ? 'opened' : 'summary', runId: event.runId, userId: event.startedBy.userId, body, files: written?.files });
  }

  /**
   * The summary, a draft's reason, the agents the task's runs combined on its branch in that repo
   * (contracts/github.md, "Agents a run starts"), and where it came from.
   */
  private async pullBody(event: RunEndedEvent, mountId: string, written: string | null = null): Promise<string> {
    const summary = written?.trim() || event.summary?.trim() || 'The agent left no summary.';
    const status = event.status === 'finished' ? '' : `\n\nThe run ${event.status === 'failed' ? 'failed' : 'was stopped'}, so this is a draft.`;
    const run = await this.runs.findOneBy({ id: event.runId });
    const helpers = combinedLines(run?.agent.name ?? 'Otterflo', await this.combinedIn(event.workspaceId, event.taskId!, mountId));
    return `${summary.slice(0, 60_000)}${status}${helpers ? `\n\n${helpers}` : ''}\n\n---\nOtterflo task ${event.taskId}. Opened by Otterflo for ${event.startedBy.name}.`;
  }

  private async taskDescription(workspaceId: string, taskId: string): Promise<string> {
    const rows: Array<{ description: string }> = await this.dataSource.query(
      `SELECT "description" FROM "task_index" WHERE "workspace_id" = $1 AND upper("task_id") = upper($2) ORDER BY "created_at" ASC NULLS LAST LIMIT 1`,
      [workspaceId, taskId],
    );
    return rows[0]?.description ?? '';
  }

  /** The team a task run was charged to. */
  private async teamOf(runId: string): Promise<string | null> {
    const rows: Array<{ team_id: string | null }> = await this.dataSource.query(`SELECT "team_id" FROM "run_spend" WHERE "run_id" = $1`, [runId]).catch(() => []);
    return rows[0]?.team_id ?? null;
  }

  /** The summaries of the conversation's two runs before this one, newest first. */
  private async earlierSummaries(workspaceId: string, conversation: { taskId: string } | { chatId: string }, runId: string | null): Promise<string[]> {
    const rows: Array<{ summary: string }> = await this.dataSource.query(
      `SELECT r."summary" FROM "runs" r
       WHERE r."workspace_id" = $1 AND r."summary" IS NOT NULL
         AND (($2::text IS NOT NULL AND upper(r."task_id") = upper($2::text)) OR ($3::uuid IS NOT NULL AND r."chat_id" = $3::uuid))
         AND ($4::uuid IS NULL OR (r."id" <> $4::uuid AND r."created_at" <= (SELECT "created_at" FROM "runs" WHERE "id" = $4::uuid)))
       ORDER BY r."created_at" DESC LIMIT 2`,
      [workspaceId, 'taskId' in conversation ? conversation.taskId : null, 'chatId' in conversation ? conversation.chatId : null, runId],
    );
    return rows.map((row) => row.summary);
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
   *
   * What a chat is called never goes to GitHub, whose readers aren't the chat's: not in the title,
   * not in the link, and the model that writes the description isn't told it.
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
      const typedTitle = input.title?.trim() || null;
      const typedBody = input.body?.trim() || null;
      // AI writes only what the person left empty.
      const latest = typedTitle && typedBody ? null : await this.latestChatRun(chat.id);
      const written =
        typedTitle && typedBody
          ? null
          : await this.written({
              branchId: row.id,
              workspaceId: chat.workspaceId,
              userId: actor.userId,
              teamId: null,
              runId: latest?.id ?? null,
              mountId: mount.id,
              repo: mount.repo,
              link,
              baseBranch: row.baseBranch,
              branch: row.branch,
              conversation: null,
              runSummary: latest?.summary ?? null,
              earlierSummaries: await this.earlierSummaries(chat.workspaceId, { chatId: chat.id }, latest?.id ?? null),
              typed: { title: typedTitle, body: typedBody },
            });
      const body = typedBody
        ? `${typedBody.slice(0, 60_000)}\n\n---\nOpened by Otterflo for ${displayName(actor)}.`
        : written
          ? `${written.body}\n\n---\n${this.chatFooter(chat.id, slug, displayName(actor))}`
          : await this.chatPullBody(chat.id, slug, displayName(actor));
      const pull = await this.provider.openPull(
        link,
        mount.repo,
        {
          title: (typedTitle || written?.title || (await this.chatPullTitle(row, chat.title, mount.repo, link))).slice(0, 250),
          head: row.branch,
          base: row.baseBranch,
          body,
          draft: input.draft ?? false,
        },
        { userId: actor.userId },
      );
      await this.conversationBranches.linkPull(row, pull, { opened: true });
      await this.opened({ branchId: row.id, mountId: mount.id, number: pull.number, source: typedBody ? 'person' : written ? 'opened' : 'summary', runId: latest?.id ?? null, userId: actor.userId, body, files: written?.files });
      return { status: 201, body: { number: pull.number, url: pull.url } };
    } catch (error) {
      throw providerProblem(error, `GitHub refused the pull request for ${row.branch}.`);
    }
  }

  /** What its changes are called for people who can't open the chat: its newest commit, else "Changes in api". */
  private async chatPullTitle(row: GithubTaskBranch, chatTitle: string | null, repo: string, link: GithubLink): Promise<string> {
    const commits = await readBranchCommits((sql, params) => this.dataSource.query(sql, params), [{ id: row.id, readable: false }]);
    let subjects = commits.get(row.id)?.subjects ?? [];
    // A run on a Mac reports no turns: the last commit, as GitHub has it.
    if (!subjects.length && row.pushedSha) {
      const last = await readsOf(this.provider)
        ?.lastCommit(link, repo, row.pushedSha, '')
        .catch(() => null);
      if (last) subjects = [last.message];
    }
    return changeTitle({ pullTitle: null, subjects, branch: row.branch, repoName: repoName(repo), owner: { kind: 'theirs', chatTitle } });
  }

  /** The body of a chat's pull request: the latest run's summary and a link to the chat. */
  private async chatPullBody(chatId: string, slug: string | null, person: string): Promise<string> {
    const rows: Array<{ summary: string | null }> = await this.dataSource.query(
      `SELECT "summary" FROM "runs" WHERE "chat_id" = $1 AND "summary" IS NOT NULL ORDER BY "created_at" DESC LIMIT 1`,
      [chatId],
    );
    const summary = rows[0]?.summary?.trim() || 'The agent left no summary.';
    return `${summary.slice(0, 60_000)}\n\n---\n${this.chatFooter(chatId, slug, person)}`;
  }

  /** "[From a chat in Otterflo](…). Opened by Otterflo for Alex Morgan." The link opens for the chat's own people. */
  private chatFooter(chatId: string, slug: string | null, person: string): string {
    const from = 'From a chat in Otterflo';
    return `${slug ? `[${from}](${chatUrl(this.env.WEB_URL, slug, { id: chatId, title: null })})` : from}. Opened by Otterflo for ${person}.`;
  }

  /** The chat's latest run with a summary. */
  private async latestChatRun(chatId: string): Promise<{ id: string; summary: string | null } | null> {
    const rows: Array<{ id: string; summary: string | null }> = await this.dataSource.query(
      `SELECT "id", "summary" FROM "runs" WHERE "chat_id" = $1 AND "summary" IS NOT NULL ORDER BY "created_at" DESC LIMIT 1`,
      [chatId],
    );
    return rows[0] ?? null;
  }

  private async workspaceSlug(workspaceId: string): Promise<string | null> {
    const rows: Array<{ slug: string | null }> = await this.dataSource.query(`SELECT "slug" FROM "workspaces" WHERE "id" = $1`, [workspaceId]);
    return rows[0]?.slug ?? null;
  }
}
