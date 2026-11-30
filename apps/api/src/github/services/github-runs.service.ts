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
import type { PushApprovalDto, PushApprovalRequestDto, RemoteGitRunDto, RunGithubPushDto, RunGitUpstreamDto } from '../dto/github.dto.js';
import { McpApprovalsService } from '../../mcp/services/mcp-approvals.service.js';
import { GithubTaskBranch } from '../entities/github-task-branch.entity.js';
import { taskBranch } from '../lib/branch-names.js';
import { GITHUB_PROVIDER, type GithubProvider, ProviderError } from '../lib/github-provider.js';
import { gitProxyToken } from '../lib/github-tokens.js';
import type { RunRepo } from '../lib/github-types.js';
import type { MountEntry } from '../lib/mount-entries.js';
import { providerProblem } from '../lib/provider-errors.js';
import { GithubInstallationsService, linkOf } from './github-installations.service.js';
import { RepoMirrorClient } from './repo-mirror.client.js';
import { RepoMountsService } from './repo-mounts.service.js';
import { gitProxyUrl } from '../lib/git-proxy-url.js';

/** The built-in agent works through MCP only: it never gets a checkout. */
const BUILT_IN_HARNESS = 'otterflo';

/**
 * GitHub in runs (contracts/github.md, "Runs"): a task run's repos in its context, the upstream
 * the runner's git proxy reaches for each, the pushes it reports, and the pull request that opens
 * when the run ends.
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
  ) {}

  onModuleInit(): void {
    this.contextParts.set('repos', (run, options) => this.reposFor(run, options));
    this.runsService.onRunEnded((event) => this.ended(event));
  }

  // --- the context -----------------------------------------------------------------------------

  /**
   * A task run's repos: the mounts at or inside its folder, each with the task's branch (made the
   * first time) and the run's token for the git proxy. None for chat runs, the built-in agent, a
   * person's Mac (its folder's repos are their own clones), or a workspace without a connected
   * link. A server's run reaches the deployment's own git proxy at its public address
   * (contracts/run-locations.md, "Repos on a server"); without one, a task with repos is refused there.
   */
  async reposFor(run: Run, options: { remote: boolean }): Promise<RunRepo[]> {
    if (run.kind !== 'task' || !run.taskId || run.agent.harness === BUILT_IN_HARNESS) return [];
    if (options.remote && (await this.onMac(run))) return [];
    if (!this.env.AGENTS_SERVICE_TOKEN || !(await this.provider.isConfigured())) return [];
    const installation = await this.installations.forWorkspace(run.workspaceId);
    if (!installation || installation.suspendedAt) return [];
    const folder = await this.tasks.folderOf(run.workspaceId, run.taskId);
    if (!folder) return [];
    const mounts = (await this.mounts.inFolder(run.workspaceId, folder.rootId, folder.path)).filter((mount) => mount.installationId === installation.installationId);
    if (!mounts.length) return [];
    const proxy = options.remote ? this.env.GIT_PROXY_PUBLIC_URL : this.env.GIT_PROXY_URL;
    if (!proxy) {
      throw invalid(`${(await this.runnerName(run)) ?? 'This server'} can't check repos out: this Otterflo server's git proxy has no public address.`);
    }
    const [title, person] = await Promise.all([this.taskTitle(run.workspaceId, run.taskId), this.personName(run.startedBy)]);
    const repos: RunRepo[] = [];
    for (const mount of mounts) {
      const branch = await this.branchFor(run, mount, title);
      repos.push({
        mountId: mount.id,
        path: mount.path,
        repo: mount.repo,
        baseBranch: branch.baseBranch,
        branch: branch.branch,
        gitProxyUrl: gitProxyUrl(proxy, run.id, mount.repo),
        gitToken: gitProxyToken(this.env.AGENTS_SERVICE_TOKEN, run.id, mount.id),
        author: { name: `${run.agent.name} for ${person}`, email: this.env.GIT_COMMIT_EMAIL },
        commitMessage: `${run.taskId} ${title}`.trim(),
      });
    }
    return repos;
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

  /** The task's branch in the repo, made the first time a run works on it; this run is its newest. */
  private async branchFor(run: Run, mount: MountEntry, title: string): Promise<{ branch: string; baseBranch: string }> {
    const rows: Array<{ branch: string; base_branch: string }> = await this.dataSource.query(
      `INSERT INTO "github_task_branches" ("workspace_id", "mount_id", "task_id", "branch", "base_branch", "started_by", "last_run_id")
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT ("mount_id", "task_id") DO UPDATE SET "last_run_id" = EXCLUDED."last_run_id", "updated_at" = now()
       RETURNING "branch", "base_branch"`,
      [run.workspaceId, mount.id, run.taskId, taskBranch(run.taskId!, title), mount.defaultBranch, run.startedBy, run.id],
    );
    return { branch: rows[0]!.branch, baseBranch: rows[0]!.base_branch };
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

  /** A run's repo, while the run goes and its person still reaches the repo's folder. */
  private async runRepo(runId: string, mountId: string): Promise<{ run: Run; mount: MountEntry }> {
    const run = isUuid(runId) ? await this.runs.findOneBy({ id: runId }) : null;
    if (!run) throw notFound('Run not found.');
    if (run.finishedAt) throw conflict('This run has ended, so it gets no more GitHub access.');
    if (run.kind !== 'task' || !run.taskId) throw invalid('Only task runs work on repos.');
    const folder = await this.tasks.folderOf(run.workspaceId, run.taskId);
    const mount = folder ? (await this.mounts.inFolder(run.workspaceId, folder.rootId, folder.path)).find((entry) => entry.id === mountId) : undefined;
    if (!mount) throw notFound("This run's folder holds no such repo.");
    if (!(await this.reaches(run.workspaceId, run.startedBy, mount.teamId))) {
      throw forbidden("The person this run works for can no longer open the repo's folder.");
    }
    return { run, mount };
  }

  /** Whether a person may still use a mount: a member who reads its team folder. */
  private async reaches(workspaceId: string, userId: string, teamId: string): Promise<boolean> {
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
    const { run, mount } = await this.runRepo(runId, mountId);
    const installation = await this.installations.requireConnected(run.workspaceId);
    if (installation.installationId !== mount.installationId) throw invalid(`${mount.repo} was mounted through another GitHub installation. Mount it again.`);
    // The run's branch for this repo: through Otterflo Cloud, a write token pushes only it.
    const branch = await this.branches.findOne({ where: { mountId: mount.id, taskId: run.taskId! }, select: { id: true, branch: true } });
    if (!branch) throw conflict(`This run has no branch of ${mount.repo} yet. Read the run's context first.`);
    try {
      const upstream = await this.provider.gitUpstream(linkOf(installation), mount.repo, 'write', { userId: run.startedBy }, { runId: run.id, branch: branch.branch });
      return { repo: mount.repo, upstreamUrl: upstream.url, authorization: upstream.authorization, expiresAt: upstream.expiresAt };
    } catch (error) {
      throw providerProblem(error, `GitHub refused access to ${mount.repo}. Check that the App can still see it.`);
    }
  }

  /** The runner's proxy pushed the run's branch. */
  async pushed(runId: string, input: RunGithubPushDto): Promise<void> {
    const { run, mount } = await this.runRepo(runId, input.mountId);
    await this.branches.update(
      { mountId: mount.id, taskId: run.taskId!, branch: input.branch },
      { pushedSha: input.after, pushedAt: new Date(), lastRunId: run.id, headSha: input.after },
    );
    // Other runners' mirrors fetch the push at their next read.
    await this.mirror.stale(run.workspaceId, mount.repo);
  }

  // --- run end ---------------------------------------------------------------------------------

  /**
   * When a task run ends, each branch it worked on that is on GitHub and has no open pull request
   * gets one, opened through the provider as the run's person (contracts/github.md, "Branches and
   * pull requests"). A draft when the run failed or was stopped. Tried again until it succeeds.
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
      if (!row.mount || row.prState === 'open') continue;
      const repo = row.mount.repo;
      try {
        if (!(await this.provider.branchExists(link, repo, row.branch))) continue;
        const pull =
          (await this.provider.openPullFrom(link, repo, row.branch)) ??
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
        await this.branches.update(
          { id: row.id },
          { prNumber: pull.number, prUrl: pull.url, prTitle: pull.title, prState: 'open', prDraft: pull.draft, headSha: pull.headSha, mergedAt: null },
        );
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
