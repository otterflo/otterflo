import { forwardRef, Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, Repository } from 'typeorm';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { conflict, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { Run } from '../../runs/entities/run.entity.js';
import { RunContextParts } from '../../runs/services/run-context-parts.js';
import type { RunEndedEvent } from '../../runs/services/run-hooks.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import type { LeaseContext } from '../../runners/services/runners.service.js';
import type { PushApprovalDto, PushApprovalRequestDto, RemoteGitRunDto, RunGithubPushDto, RunGitUpstreamDto } from '../dto/github.dto.js';
import { McpApprovalsService } from '../../mcp/services/mcp-approvals.service.js';
import { GithubTaskBranch } from '../entities/github-task-branch.entity.js';
import { CHAT_ID_CHARS, chatBranch, taskBranch } from '../lib/branch-names.js';
import { GITHUB_PROVIDER, type GithubProvider, ProviderError } from '../lib/github-provider.js';
import { gitProxyToken } from '../lib/github-tokens.js';
import { CHAT_REPOS, type RunRepo } from '../lib/github-types.js';
import type { MountEntry } from '../lib/mount-entries.js';
import { providerProblem } from '../lib/provider-errors.js';
import { GithubBranchesService } from './github-branches.service.js';
import { GithubInstallationsService, linkOf } from './github-installations.service.js';
import { GithubWatchService } from './github-watch.service.js';
import { RepoMirrorClient } from './repo-mirror.client.js';
import { RepoMountsService } from './repo-mounts.service.js';
import { gitProxyUrl } from '../lib/git-proxy-url.js';

/** The built-in agent works through MCP only: it never gets a checkout. */
const BUILT_IN_HARNESS = 'otterflo';

/** The repos a run gets, and, for a chat, those it can read but didn't get. */
interface RunMounts {
  mounts: MountEntry[];
  others: MountEntry[];
  mac: boolean;
}

/**
 * GitHub in runs (contracts/github.md, "Runs" and "Repo work in every conversation"): a task's or
 * a chat's repos in its context, the upstream the runner's git proxy reaches for each, the pushes
 * it (or a person's Mac) reports, and the pull request that opens when a task run ends.
 */
@Injectable()
export class GithubRunsService implements OnModuleInit {
  private readonly logger = new Logger(GithubRunsService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(Run) private readonly runs: Repository<Run>,
    @InjectRepository(GithubTaskBranch) private readonly branches: Repository<GithubTaskBranch>,
    private readonly contextParts: RunContextParts,
    private readonly runsService: RunsService,
    private readonly tasks: TasksService,
    private readonly mounts: RepoMountsService,
    private readonly installations: GithubInstallationsService,
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
    @InjectEnv() private readonly env: Env,
    private readonly mirror: RepoMirrorClient,
    @Inject(forwardRef(() => McpApprovalsService)) private readonly approvals: McpApprovalsService,
    private readonly conversationBranches: GithubBranchesService,
    private readonly watch: GithubWatchService,
  ) {}

  onModuleInit(): void {
    this.contextParts.set('repos', (run, options) => this.reposFor(run, options));
    this.contextParts.addNotes((run, options) => this.notesFor(run, options));
    this.runsService.onRunEnded((event) => this.ended(event));
  }

  // --- the context -----------------------------------------------------------------------------

  /**
   * A task's or a chat's repos (contracts/github.md, "Runs" and "Chats"): a task run's are the
   * mounts at or inside its folder; a chat run's, the mounts its person can read, at most 8. Each
   * with the conversation's branch (made the first time) and the run's token for the git proxy. A
   * run on its person's Mac gets them with no proxy address or token: the app pushes with the
   * person's own git ("On a Mac"). None for the built-in agent or a workspace without a connected
   * link. A server's run reaches the deployment's own git proxy at its public address
   * (contracts/run-locations.md, "Repos on a server"); without one, a run with repos is refused there.
   */
  async reposFor(run: Run, options: { remote: boolean }): Promise<RunRepo[]> {
    const target = await this.mountsFor(run, options);
    if (!target?.mounts.length) return [];
    const proxy = target.mac ? null : options.remote ? this.env.GIT_PROXY_PUBLIC_URL : this.env.GIT_PROXY_URL;
    if (!target.mac && !proxy) {
      throw invalid(`${(await this.runnerName(run)) ?? 'This server'} can't check repos out: this Otterflo server's git proxy has no public address.`);
    }
    const [title, person] = await Promise.all([this.conversationTitle(run), this.personName(run.startedBy)]);
    const repos: RunRepo[] = [];
    for (const mount of target.mounts) {
      const branch = await this.branchFor(run, mount, title);
      repos.push({
        mountId: mount.id,
        path: mount.path,
        repo: mount.repo,
        baseBranch: branch.baseBranch,
        branch: branch.branch,
        gitProxyUrl: proxy ? gitProxyUrl(proxy, run.id, mount.repo) : null,
        gitToken: proxy ? gitProxyToken(this.env.AGENTS_SERVICE_TOKEN!, run.id, mount.id) : null,
        author: { name: `${run.agent.name} for ${person}`, email: this.env.GIT_COMMIT_EMAIL },
        commitMessage: this.commitMessage(run, title),
      });
    }
    return repos;
  }

  /** A chat run's repos it didn't get, by path, for its instruction: "Ask for <path> to work in it." */
  async notesFor(run: Run, options: { remote: boolean }): Promise<string[]> {
    if (run.kind !== 'chat') return [];
    const target = await this.mountsFor(run, options).catch(() => null);
    if (!target?.others.length) return [];
    return [
      [
        `More GitHub repos ${run.agent.name} can work in for this chat, not checked out in this run (a chat run gets ${CHAT_REPOS} at most). If the work needs one, tell the person what to ask for:`,
        ...target.others.map((mount) => `- ${mount.path} (${mount.repo}): "Ask for ${mount.path} to work in it."`),
      ].join('\n'),
    ];
  }

  /** The mounts a run gets (and a chat run's others), or null for a run that gets no repos. */
  private async mountsFor(run: Run, options: { remote: boolean }): Promise<RunMounts | null> {
    if (run.agent.harness === BUILT_IN_HARNESS) return null;
    if (run.kind === 'task' ? !run.taskId : run.kind !== 'chat' || !run.chatId) return null;
    const mac = options.remote && (await this.onMac(run));
    if (!mac && !this.env.AGENTS_SERVICE_TOKEN) return null;
    if (!(await this.provider.isConfigured())) return null;
    const installation = await this.installations.forWorkspace(run.workspaceId);
    if (!installation || installation.suspendedAt) return null;
    const linked = (mount: MountEntry) => mount.installationId === installation.installationId;
    if (run.kind === 'task') {
      const folder = await this.tasks.folderOf(run.workspaceId, run.taskId!);
      if (!folder) return null;
      return { mounts: (await this.mounts.inFolder(run.workspaceId, folder.rootId, folder.path)).filter(linked), others: [], mac };
    }
    const readable = (await this.readableMounts(run.workspaceId, run.startedBy)).filter(linked);
    const ordered = await this.chatOrder(run, readable);
    return { mounts: ordered.slice(0, CHAT_REPOS), others: ordered.slice(CHAT_REPOS), mac };
  }

  /** Every mount whose folder the person can read, by path. */
  private async readableMounts(workspaceId: string, userId: string): Promise<MountEntry[]> {
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT t."id" FROM "workspace_members" m JOIN "teams" t ON t."workspace_id" = m."workspace_id"
       WHERE m."workspace_id" = $1 AND m."user_id" = $2
         AND (m."role" LIKE '%owner%' OR m."role" LIKE '%admin%' OR t."is_general"
              OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = m."user_id"))`,
      [workspaceId, userId],
    );
    const teams = new Set(rows.map((row) => row.id));
    return (await this.mounts.forWorkspace(workspaceId)).filter((mount) => teams.has(mount.teamId));
  }

  /**
   * A chat run's mounts in the order it gets them (contracts/github.md, "Chats"): those its
   * instruction names (the person asked for them), then those the chat has a branch in already,
   * then those in the chat's folder (a routine's team folder), then the rest, each by path.
   */
  private async chatOrder(run: Run, mounts: MountEntry[]): Promise<MountEntry[]> {
    const branched: Array<{ mount_id: string }> = await this.dataSource.query(`SELECT "mount_id" FROM "github_task_branches" WHERE "chat_id" = $1`, [run.chatId]);
    const has = new Set(branched.map((row) => row.mount_id));
    const routineTeam: Array<{ team_id: string }> = run.routineId ? await this.dataSource.query(`SELECT "team_id" FROM "routines" WHERE "id" = $1`, [run.routineId]) : [];
    const team = routineTeam[0]?.team_id ?? null;
    const asked = run.instruction.toLowerCase();
    const rank = (mount: MountEntry) =>
      asked.includes(mount.path.toLowerCase()) || asked.includes(mount.repo.toLowerCase()) ? 0 : has.has(mount.id) ? 1 : mount.teamId === team ? 2 : 3;
    return [...mounts].sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path));
  }

  /** Whether a remote run went to its person's own Mac. */
  private async onMac(run: Run): Promise<boolean> {
    const rows: Array<{ kind: string | null; personal_user_id: string | null }> = run.runnerId
      ? await this.dataSource.query(`SELECT "kind", "personal_user_id" FROM "runners" WHERE "id" = $1`, [run.runnerId])
      : [];
    const row = rows[0];
    return !row || (row.kind ?? (row.personal_user_id ? 'mac' : 'workspace')) === 'mac';
  }

  private async runnerName(run: Run): Promise<string | null> {
    if (!run.runnerId) return null;
    const rows: Array<{ name: string }> = await this.dataSource.query(`SELECT "name" FROM "runners" WHERE "id" = $1`, [run.runnerId]);
    return rows[0]?.name ?? null;
  }

  /**
   * For the deployment's git proxy (`GET /internal/runs/:runId/github/remote`, contracts/run-locations.md,
   * "Repos on a server"): a server's run, while it goes and a lease of the runner it went to holds it,
   * with what the proxy needs to take its tokens: the repos (each `gitToken`), its rules for
   * `git_push`, and who it works for. `404` for any other run; `409` once it ended.
   */
  async remoteRun(runId: string): Promise<RemoteGitRunDto> {
    const run = isUuid(runId) ? await this.runs.findOneBy({ id: runId }) : null;
    if (!run || !run.runnerId) throw notFound('Run not found.');
    if (run.finishedAt) throw conflict('This run has ended, so it gets no more GitHub access.');
    const leased: unknown[] = await this.dataSource.query(
      `SELECT 1 FROM "runner_leases" l JOIN "runners" n ON n."id" = l."runner_id" WHERE l."run_id" = $1 AND l."runner_id" = $2 AND n."revoked_at" IS NULL`,
      [run.id, run.runnerId],
    );
    if (!leased.length || (await this.onMac(run))) throw notFound('Run not found.');
    const [repos, rules, person] = await Promise.all([this.reposFor(run, { remote: true }), this.runsService.rulesFor(run), this.personName(run.startedBy)]);
    return {
      runId: run.id,
      runnerId: run.runnerId,
      workspaceId: run.workspaceId,
      agent: { id: run.agent.id, name: run.agent.name },
      person: { userId: run.startedBy, name: person },
      // No rule: the runner's default, Allowed (contracts/github.md, "The push rule").
      gitPush: rules.git_push ?? rules['*'] ?? null,
      repos,
    };
  }

  /**
   * A push of a server's run (`POST /internal/runs/:runId/github/push-approval`): the deployment's
   * git proxy holds it, and the API makes the same `git_push` card a run's push gets, held as the
   * MCP server holds a call (McpApprovalsService), so the run's starter answers it in their Inbox.
   */
  async pushApproval(runId: string, input: PushApprovalRequestDto, signal: AbortSignal): Promise<PushApprovalDto> {
    const remote = await this.remoteRun(runId);
    const run = (await this.runs.findOneBy({ id: remote.runId }))!;
    const held = await this.approvals.hold({
      run: { id: run.id, workspaceId: run.workspaceId, startedBy: run.startedBy, agentName: run.agent.name, harness: run.agent.harness },
      tool: 'git_push',
      args: input.input,
      signal,
      card: { title: input.title, details: input.details },
    });
    if (!held) {
      const rows: Array<{ decision: string | null }> = await this.dataSource.query(
        `SELECT "decision" FROM "approvals" WHERE "run_id" = $1 AND "tool" = 'git_push' AND "status" = 'allowed' ORDER BY "decided_at" DESC NULLS LAST LIMIT 1`,
        [run.id],
      );
      return { decision: rows[0]?.decision === 'always_allow' ? 'always_allow' : 'allow_once', message: null, expired: false };
    }
    const refusal = (held._meta as { otterflo?: { approval?: string } } | undefined)?.otterflo?.approval;
    const rows: Array<{ message: string | null }> =
      refusal === 'denied'
        ? await this.dataSource.query(
            `SELECT "message" FROM "approvals" WHERE "run_id" = $1 AND "tool" = 'git_push' AND "status" = 'denied' ORDER BY "decided_at" DESC NULLS LAST LIMIT 1`,
            [run.id],
          )
        : [];
    return { decision: 'deny', message: rows[0]?.message ?? null, expired: refusal === 'expired' };
  }

  /** The conversation's branch in the repo, made the first time a run of it works on it; this run is its newest. */
  private async branchFor(run: Run, mount: MountEntry, title: string): Promise<{ branch: string; baseBranch: string }> {
    const chat = run.kind === 'chat';
    const rows: Array<{ branch: string; base_branch: string }> = await this.dataSource.query(
      `INSERT INTO "github_task_branches" ("workspace_id", "mount_id", "${chat ? 'chat_id' : 'task_id'}", "branch", "base_branch", "started_by", "last_run_id")
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT ("mount_id", "${chat ? 'chat_id' : 'task_id'}") DO UPDATE SET "last_run_id" = EXCLUDED."last_run_id", "updated_at" = now()
       RETURNING "branch", "base_branch"`,
      [
        run.workspaceId,
        mount.id,
        chat ? run.chatId : run.taskId,
        chat ? chatBranch(run.chatId!, title) : taskBranch(run.taskId!, title),
        mount.defaultBranch,
        run.startedBy,
        run.id,
      ],
    );
    return { branch: rows[0]!.branch, baseBranch: rows[0]!.base_branch };
  }

  /** The task's title, or the chat's (null while it has none). */
  private async conversationTitle(run: Run): Promise<string> {
    if (run.kind === 'chat') {
      const rows: Array<{ title: string | null }> = await this.dataSource.query(`SELECT "title" FROM "chats" WHERE "id" = $1`, [run.chatId]);
      return rows[0]?.title?.trim() ?? '';
    }
    return this.taskTitle(run.workspaceId, run.taskId!);
  }

  /** For the commit the runner makes of uncommitted work at the end: `<TASK-ID> <task title>`, or the chat's title. */
  private commitMessage(run: Run, title: string): string {
    if (run.kind === 'chat') return title || `Otterflo chat ${run.chatId!.slice(0, CHAT_ID_CHARS)}`;
    return `${run.taskId} ${title}`.trim();
  }

  private async taskTitle(workspaceId: string, taskId: string): Promise<string> {
    const rows: Array<{ title: string }> = await this.dataSource.query(
      `SELECT "title" FROM "task_index" WHERE "workspace_id" = $1 AND upper("task_id") = upper($2) ORDER BY "created_at" ASC NULLS LAST LIMIT 1`,
      [workspaceId, taskId],
    );
    return rows[0]?.title ?? '';
  }

  private async personName(userId: string): Promise<string> {
    const rows: Array<{ name: string | null; email: string }> = await this.dataSource.query(`SELECT "name", "email" FROM "users" WHERE "id" = $1`, [userId]);
    return rows[0]?.name?.trim() || rows[0]?.email || 'Former member';
  }

  // --- the runner's routes ---------------------------------------------------------------------

  /**
   * A run's repo, while the run goes and its person still reaches the repo's folder: a task run's
   * in its folder; a chat run's, one the chat has a branch in (its context made it).
   */
  private async runRepo(runId: string, mountId: string): Promise<{ run: Run; mount: MountEntry; branch: GithubTaskBranch | null }> {
    const run = isUuid(runId) ? await this.runs.findOneBy({ id: runId }) : null;
    if (!run) throw notFound('Run not found.');
    if (run.finishedAt) throw conflict('This run has ended, so it gets no more GitHub access.');
    let mount: MountEntry | undefined;
    if (run.kind === 'task' && run.taskId) {
      const folder = await this.tasks.folderOf(run.workspaceId, run.taskId);
      mount = folder ? (await this.mounts.inFolder(run.workspaceId, folder.rootId, folder.path)).find((entry) => entry.id === mountId) : undefined;
    } else if (run.kind === 'chat' && run.chatId && isUuid(mountId)) {
      const has = await this.branches.existsBy({ chatId: run.chatId, mountId });
      mount = has ? (await this.mounts.forWorkspace(run.workspaceId)).find((entry) => entry.id === mountId) : undefined;
    } else {
      throw invalid('Only task and chat runs work on repos.');
    }
    if (!mount) throw notFound("This run's conversation holds no such repo.");
    if (!(await this.reaches(run.workspaceId, run.startedBy, mount.teamId))) {
      throw forbidden("The person this run works for can no longer open the repo's folder.");
    }
    const branch = await this.branches.findOne({ where: run.kind === 'chat' ? { mountId: mount.id, chatId: run.chatId! } : { mountId: mount.id, taskId: run.taskId! } });
    return { run, mount, branch };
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

  /**
   * Where the runner's git proxy fetches from and pushes to for one repo, and the header it adds
   * (contracts/github.md, "Providers", (a)). Never a token the sandbox sees.
   */
  async upstream(runId: string, mountId: string): Promise<RunGitUpstreamDto> {
    const { run, mount, branch } = await this.runRepo(runId, mountId);
    const installation = await this.installations.requireConnected(run.workspaceId);
    if (installation.installationId !== mount.installationId) throw invalid(`${mount.repo} was mounted through another GitHub installation. Mount it again.`);
    // The run's branch for this repo: through Otterflo Cloud, a write token pushes only it.
    if (!branch) throw conflict(`This run has no branch of ${mount.repo} yet. Read the run's context first.`);
    try {
      const upstream = await this.provider.gitUpstream(linkOf(installation), mount.repo, 'write', { userId: run.startedBy }, { runId: run.id, branch: branch.branch });
      return { repo: mount.repo, upstreamUrl: upstream.url, authorization: upstream.authorization, expiresAt: upstream.expiresAt };
    } catch (error) {
      throw providerProblem(error, `GitHub refused access to ${mount.repo}. Check that the App can still see it.`);
    }
  }

  /**
   * The runner's proxy pushed the run's branch, or, from a person's Mac, the app did
   * (`POST /v1/runner/runs/:runId/github/pushes`): the branch's `pushedSha` and `pushedAt`. New
   * commits count as progress for its watch.
   */
  async pushed(runId: string, input: RunGithubPushDto): Promise<void> {
    const { run, mount, branch } = await this.runRepo(runId, input.mountId);
    if (!branch || branch.branch !== input.branch) return;
    await this.branches.update({ id: branch.id }, { pushedSha: input.after, pushedAt: new Date(), lastRunId: run.id, headSha: input.after });
    if (input.after !== branch.pushedSha) await this.watch.progress(branch.id);
    // Other runners' mirrors fetch the push at their next read.
    await this.mirror.stale(run.workspaceId, mount.repo);
    await this.conversationBranches.updated(branch);
  }

  /** The Mac's twin of the internal pushes route: its run's lease, for that run only. */
  async pushedFromMac(lease: LeaseContext, input: RunGithubPushDto): Promise<void> {
    if (!lease.mac) throw forbidden("Only a run on a person's Mac reports its pushes here: a server's runner reports them through the git proxy.");
    if (lease.ended) throw conflict('This run has ended, so it gets no more GitHub access.');
    await this.pushed(lease.runId, input);
  }

  // --- run end ---------------------------------------------------------------------------------

  /**
   * When a task run ends, each branch it worked on that is on GitHub and has no open pull request
   * gets one, opened through the provider as the run's person (contracts/github.md, "Branches and
   * pull requests"), and watched from then on. A draft when the run failed or was stopped. Tried
   * again until it succeeds. A chat run opens nothing: its pull request opens when someone asks.
   */
  async ended(event: RunEndedEvent): Promise<void> {
    if (event.kind !== 'task' || !event.taskId || !(await this.provider.isConfigured())) return;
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
              body: this.pullBody(event),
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

  private pullBody(event: RunEndedEvent): string {
    const summary = event.summary?.trim() || 'The agent left no summary.';
    const status = event.status === 'finished' ? '' : `\n\nThe run ${event.status === 'failed' ? 'failed' : 'was stopped'}, so this is a draft.`;
    return `${summary.slice(0, 60_000)}${status}\n\n---\nOtterflo task ${event.taskId}. Opened by Otterflo for ${event.startedBy.name}.`;
  }
}
