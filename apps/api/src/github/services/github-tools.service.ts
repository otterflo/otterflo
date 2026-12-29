import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, Repository } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { AppError } from '../../common/lib/errors.js';
import { ToolError } from '../../mcp/lib/paths.js';
import type { RunTeam } from '../../mcp/lib/run-scope.js';
import type { Run } from '../../runs/entities/run.entity.js';
import type { RepoMountDto } from '../dto/github.dto.js';
import type { RepoPullDto } from '../dto/repo-reads.dto.js';
import { taskIdFromBranch } from '../lib/branch-names.js';
import { isGitRef } from '../lib/git-reads.js';
import { GITHUB_PROVIDER, type GithubLink, type GithubProvider, mergesOf, ProviderError, type PullState } from '../lib/github-provider.js';
import { checksState } from '../lib/watch.js';
import { fromFork, mergeBlock, type MergeCardPull } from '../lib/merge-cards.js';
import { type GithubToolset, type RepoTarget } from '../lib/mcp-tools.js';
import { GithubTaskBranch } from '../entities/github-task-branch.entity.js';
import { GithubBranchesService } from './github-branches.service.js';
import { GithubInstallationsService, linkOf } from './github-installations.service.js';
import { RepoMountsService } from './repo-mounts.service.js';
import { RepoReadsService } from './repo-reads.service.js';

/** At most this many pull requests in a list. */
const MAX_PULLS = 50;

/** Whether a branch row is the run's own conversation's: its task's or its chat's. */
function ownsRow(run: Pick<Run, 'kind' | 'taskId' | 'chatId' | 'workspaceId'>, row: Pick<GithubTaskBranch, 'taskId' | 'chatId' | 'workspaceId'>): boolean {
  if (row.workspaceId !== run.workspaceId) return false;
  if (run.kind === 'chat') return !!run.chatId && row.chatId === run.chatId;
  return !!run.taskId && !!row.taskId && row.taskId.toUpperCase() === run.taskId.toUpperCase();
}

/**
 * The review tools' implementations (contracts/pull-request-review.md, "Agent tools"), which
 * PullRequestsModule hands over when it starts (PullReviewToolsService): this service finds the repo.
 */
export interface ReviewTools {
  listThreads(caller: GithubCaller, mount: RepoMountDto, link: GithubLink, input: { number: number; state?: 'unresolved' | 'all' }): Promise<unknown>;
  reply(caller: GithubCaller, mount: RepoMountDto, link: GithubLink, input: { number: number; threadId?: string; commentId?: string | number; body: string }): Promise<unknown>;
  resolve(caller: GithubCaller, mount: RepoMountDto, link: GithubLink, input: { number: number; threadId: string; resolved?: boolean }): Promise<unknown>;
  update(caller: GithubCaller, mount: RepoMountDto, link: GithubLink, input: { number: number; title?: string; body?: string }): Promise<unknown>;
  updateBranch(caller: GithubCaller, mount: RepoMountDto, link: GithubLink, input: { number: number; method?: 'merge' | 'rebase' }): Promise<unknown>;
  /**
   * An ask_to_merge card's Merge as its person on GitHub, when they connected their own account
   * (contracts/pull-request-review.md, "Merging"); null when the App merges it, as before.
   */
  mergeAsPerson(actor: Actor, mount: RepoMountDto, link: GithubLink, input: { number: number; sha: string; message: string }): Promise<{ merged: boolean; message: string } | null>;
}

/** Who calls the GitHub tools, and what they reach: a task run its team's folder only. */
export interface GithubCaller {
  actor: Actor;
  workspaceId: string;
  agent: { id: string; name: string };
  /** A connection's device: "Opened by Claude Code on Alex's Mac". */
  device: string | null;
  run: (() => Promise<Run>) | null;
  team: () => Promise<RunTeam | null>;
}

/**
 * The GitHub tools (contracts/agents-anywhere.md, "GitHub tools"), for every caller, through the
 * workspace's GitHub provider: pull requests and checks of the mounted repos whose folders the
 * caller can read; opening and commenting as the App, with a footer naming the agent and person;
 * and watching a conversation's pull request (contracts/github.md, "Watching a pull request"). The
 * rules (Allowed reads and watching, Ask for commenting, and for opening one from a branch that
 * isn't the run's own conversation's) are the MCP server's gate.
 */
@Injectable()
export class GithubToolsService {
  private reviewTools: ReviewTools | null = null;

  constructor(
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
    private readonly installations: GithubInstallationsService,
    private readonly mounts: RepoMountsService,
    private readonly reads: RepoReadsService,
    private readonly conversationBranches: GithubBranchesService,
    @InjectRepository(GithubTaskBranch) private readonly branches: Repository<GithubTaskBranch>,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /** PullRequestsModule's review tools, set when it starts. */
  useReviewTools(tools: ReviewTools): void {
    this.reviewTools = tools;
  }

  /** A review tool's call, on the repo the input names. */
  private async reviewing<T>(caller: GithubCaller, input: RepoTarget, call: (tools: ReviewTools, mount: RepoMountDto, link: GithubLink) => Promise<T>): Promise<T> {
    if (!this.reviewTools) throw new ToolError("This server can't review pull requests yet.");
    const mount = await this.mountFor(caller, input);
    const link = await this.linkFor(mount);
    return this.calling(mount, () => call(this.reviewTools!, mount, link));
  }

  for(caller: GithubCaller): GithubToolset {
    return {
      listReviewThreads: (input) => this.reviewing(caller, input, (tools, mount, link) => tools.listThreads(caller, mount, link, input)),
      replyToReviewComment: (input) => this.reviewing(caller, input, (tools, mount, link) => tools.reply(caller, mount, link, input)),
      resolveReviewThread: (input) => this.reviewing(caller, input, (tools, mount, link) => tools.resolve(caller, mount, link, input)),
      updatePullRequest: (input) => this.reviewing(caller, input, (tools, mount, link) => tools.update(caller, mount, link, input)),
      updatePullRequestBranch: (input) => this.reviewing(caller, input, (tools, mount, link) => tools.updateBranch(caller, mount, link, input)),
      listPulls: async (input) => {
        const mount = await this.mountFor(caller, input);
        const pulls = await this.pulls(caller, mount, input.state ?? 'open');
        return {
          repo: mount.repo,
          pullRequests: pulls
            .filter((pull) => !input.branch || pull.branch === input.branch)
            .slice(0, MAX_PULLS)
            .map((pull) => ({
              number: pull.number,
              title: pull.title,
              state: pull.state,
              draft: pull.draft,
              branch: pull.branch,
              baseBranch: pull.baseBranch,
              headSha: pull.headSha,
              url: pull.url,
              author: pull.by?.name ?? null,
              task: pull.task ?? null,
            })),
        };
      },
      getPull: async (input) => {
        const mount = await this.mountFor(caller, input);
        const pull = (await this.pulls(caller, mount, 'all')).find((one) => one.number === input.number);
        if (!pull) throw new ToolError(`${mount.repo} has no pull request #${input.number}.`);
        const checks = pull.headSha ? await this.checksOf(mount, pull.headSha) : [];
        return {
          repo: mount.repo,
          number: pull.number,
          title: pull.title,
          state: pull.state,
          draft: pull.draft,
          branch: pull.branch,
          baseBranch: pull.baseBranch,
          headSha: pull.headSha,
          url: pull.url,
          author: pull.by?.name ?? null,
          task: pull.task ?? null,
          checks,
        };
      },
      checks: async (input) => {
        const mount = await this.mountFor(caller, input);
        if (!isGitRef(input.ref)) throw new ToolError('Name a branch or a commit of the repo as ref.');
        return { repo: mount.repo, ref: input.ref, checks: await this.checksOf(mount, input.ref) };
      },
      openPull: async (input) => {
        const mount = await this.mountFor(caller, input);
        const branch = input.branch.trim();
        if (!isGitRef(branch)) throw new ToolError('Name the branch to open the pull request from.');
        if (branch === mount.defaultBranch) throw new ToolError(`${branch} is ${mount.repo}'s default branch: open a pull request from another branch.`);
        const run = caller.run ? await caller.run() : null;
        // A task run opens one only from its own task's branch.
        if (run?.kind === 'task' && taskIdFromBranch(branch) !== run.taskId?.toUpperCase()) {
          throw new ToolError(`A run on ${run.taskId ?? 'a task'} opens pull requests from its own task's branch only (otterflo/${run.taskId ?? '<TASK-ID>'}-…).`);
        }
        const base = input.base?.trim() || mount.defaultBranch;
        if (!isGitRef(base)) throw new ToolError('Name the branch the pull request goes into as base.');
        const link = await this.linkFor(mount);
        return this.calling(mount, async () => {
          if (!(await this.provider.branchExists(link, mount.repo, branch))) {
            throw new ToolError(`${branch} isn't on GitHub yet: push it first, then open the pull request.`);
          }
          const open = await this.provider.openPullFrom(link, mount.repo, branch);
          if (open) {
            // A conversation's branch keeps the link (contracts/github.md, "Repo work in every conversation").
            await this.conversationBranches.linkOpenedByTool(mount.id, branch, open, false);
            return { number: open.number, url: open.url, alreadyOpen: true };
          }
          const pull = await this.provider.openPull(
            link,
            mount.repo,
            {
              title: input.title.trim().slice(0, 250),
              head: branch,
              base,
              body: withFooter(input.body ?? '', `Opened by ${this.label(caller)} for ${displayName(caller.actor)}, through Otterflo.`),
              draft: input.draft ?? false,
            },
            { userId: caller.actor.userId },
          );
          // A conversation's branch links it, watched from now on (contracts/github.md, "Watching a pull request").
          await this.conversationBranches.linkOpenedByTool(mount.id, branch, pull, true);
          // Its description is the agent's own words (contracts/pull-request-review.md, "What is stored").
          await this.dataSource
            .query(
              `INSERT INTO "github_pull_bodies" ("mount_id", "pr_number", "source", "by_user_id", "run_id", "body_sha256", "at") VALUES ($1, $2, 'agent', $3, $4, NULL, now())
               ON CONFLICT ("mount_id", "pr_number") DO UPDATE SET "source" = 'agent', "by_user_id" = $3, "run_id" = $4, "body_sha256" = NULL, "at" = now()`,
              [mount.id, pull.number, caller.actor.userId, run?.id ?? null],
            )
            .catch(() => undefined);
          return { number: pull.number, url: pull.url };
        });
      },
      watch: async (input) => {
        const mount = await this.mountFor(caller, input);
        const row = await this.branches.findOneBy({ mountId: mount.id, prNumber: input.number });
        if (!row) throw new ToolError(`#${input.number} of ${mount.repo} isn't the pull request of an Otterflo task or chat, so there is nothing to watch.`);
        const run = caller.run ? await caller.run() : null;
        if (run ? !ownsRow(run, row) : !(await this.mayWatch(caller, row))) {
          throw new ToolError(
            run
              ? `#${input.number} of ${mount.repo} isn't your conversation's pull request: you can watch your own only.`
              : `#${input.number} of ${mount.repo} isn't yours to watch: its conversation's person, or an owner or admin, turns watching on or off.`,
          );
        }
        const watch = await this.conversationBranches.setWatch(row, input.on);
        return { repo: mount.repo, number: input.number, branch: row.branch, watch };
      },
      comment: async (input) => {
        const mount = await this.mountFor(caller, input);
        const link = await this.linkFor(mount);
        return this.calling(mount, async () => {
          await this.provider.comment(link, mount.repo, input.number, withFooter(input.body, `By ${this.label(caller)} for ${displayName(caller.actor)}, through Otterflo.`), {
            userId: caller.actor.userId,
          });
          return { repo: mount.repo, number: input.number, commented: true };
        });
      },
    };
  }

  /**
   * Whether `open_pull_request` names the run's own conversation's branch: its task's or its
   * chat's, in a repo it reaches. Then it runs with no rule set (contracts/github.md, "The push rule").
   */
  async isOwnBranch(run: Run, args: Record<string, unknown>): Promise<boolean> {
    const branch = typeof args.branch === 'string' ? args.branch.trim() : '';
    if (!branch || (run.kind === 'task' ? !run.taskId : !run.chatId)) return false;
    // The conversation's branch has the same name in each of its repos: the one the call names.
    const rows = (await this.branches.find({ where: { workspaceId: run.workspaceId, branch }, relations: { mount: true } })).filter((row) => row.mount && ownsRow(run, row));
    if (!rows.length) return false;
    const repo = typeof args.repo === 'string' ? args.repo.trim().toLowerCase() : null;
    if (repo) return rows.some((row) => row.mount!.repo.toLowerCase() === repo);
    const path = typeof args.path === 'string' ? `/${args.path.trim().replace(/^\/+|\/+$/g, '').toLowerCase()}` : null;
    if (!path) return false;
    const ids = new Set(rows.map((row) => row.mountId));
    return (await this.mounts.forWorkspace(run.workspaceId)).some(
      (mount) => ids.has(mount.id) && (path === mount.path.toLowerCase() || path.startsWith(`${mount.path.toLowerCase()}/`)),
    );
  }

  /**
   * Whether a comment_on_pull_request call names the pull request of the run's own task's or chat's
   * branch (contracts/github.md, "The push rule"): by its number, in the repo the call names (`repo`,
   * or a `path` in its folder). Such a comment runs with no rule set; any other asks.
   */
  async isOwnPullRequest(run: Run, args: Record<string, unknown>): Promise<boolean> {
    const number = typeof args.number === 'number' ? args.number : Number.NaN;
    if (!Number.isInteger(number) || (run.kind === 'task' ? !run.taskId : !run.chatId)) return false;
    const rows = (await this.branches.find({ where: { workspaceId: run.workspaceId, prNumber: number }, relations: { mount: true } })).filter(
      (row) => row.mount && ownsRow(run, row),
    );
    if (!rows.length) return false;
    const repo = typeof args.repo === 'string' ? args.repo.trim().toLowerCase() : null;
    if (repo) return rows.some((row) => row.mount!.repo.toLowerCase() === repo);
    const path = typeof args.path === 'string' ? `/${args.path.trim().replace(/^\/+|\/+$/g, '').toLowerCase()}` : null;
    if (!path) return false;
    const ids = new Set(rows.map((row) => row.mountId));
    return (await this.mounts.forWorkspace(run.workspaceId)).some(
      (mount) => ids.has(mount.id) && (path === mount.path.toLowerCase() || path.startsWith(`${mount.path.toLowerCase()}/`)),
    );
  }

  /**
   * The checks on pull requests' heads, for In flight (contracts/agent-swarms.md, "In flight"): by
   * the caller's key, null where GitHub isn't connected for the repo or doesn't answer.
   */
  async headChecks(workspaceId: string, heads: ReadonlyArray<{ key: string; repo: string; installationId: string; headSha: string | null }>): Promise<Map<string, 'passing' | 'failing' | 'pending' | null>> {
    const found = new Map<string, 'passing' | 'failing' | 'pending' | null>();
    const configured = heads.length ? await this.provider.isConfigured().catch(() => false) : false;
    const installation = configured ? await this.installations.forWorkspace(workspaceId) : null;
    await Promise.all(
      heads.map(async (head) => {
        if (!installation || !head.headSha || !this.installations.connected(installation, head.installationId)) return void found.set(head.key, null);
        const checks = await this.provider.checks(linkOf(installation), head.repo, head.headSha).catch(() => null);
        found.set(head.key, checksState(checks));
      }),
    );
    return found;
  }

  // --- merge cards (contracts/agent-swarms.md, "Asking the person": ask_to_merge) ------------------

  /** The repo an ask_to_merge call names, among the mounted repos whose folders the caller can read (a task run: its team's). */
  async mergeTarget(caller: GithubCaller, input: RepoTarget): Promise<{ mountId: string; repo: string }> {
    const mount = await this.mountFor(caller, input);
    if (!mergesOf(this.provider)) throw new ToolError("This server's GitHub connection can't merge pull requests.");
    return { mountId: mount.id, repo: mount.repo };
  }

  /** A merge card's pull request now, as the person sees it, held to the base it was asked with (`base`). Throws a tool error GitHub's way. */
  async mergeView(actor: Actor, mountId: string, number: number, headSha: string, base: string | null = null): Promise<MergeCardPull> {
    const { mount, pull, checks } = await this.readPull(actor, mountId, number);
    return this.view(mount.repo, pull, checks, headSha, base);
  }

  /**
   * Whether a pull request is the run's tree's own (contracts/agent-swarms.md, "Only the tree's own
   * pull requests"): one Otterflo linked to a branch, in this repo, of the run's conversation (its
   * task's or its chat's) or of an agent its conversation's runs started, their agents' agents included.
   */
  async isTreePull(run: Pick<Run, 'workspaceId' | 'kind' | 'chatId' | 'taskId'>, mountId: string, branch: string, number: number): Promise<boolean> {
    const chatId = run.kind === 'chat' ? run.chatId : null;
    const taskId = run.kind === 'task' ? run.taskId : null;
    if (!chatId && !taskId) return false;
    const rows: unknown[] = await this.dataSource.query(
      `WITH RECURSIVE "convo" AS (
         SELECT r."id" FROM "runs" r
         WHERE r."workspace_id" = $1 AND (($2::uuid IS NOT NULL AND r."kind" = 'chat' AND r."chat_id" = $2::uuid) OR ($3::text IS NOT NULL AND r."kind" = 'task' AND upper(r."task_id") = upper($3::text)))
       ), "helpers"("task_id") AS (
         SELECT h."task_id" FROM "swarm_helpers" h JOIN "swarms" s ON s."id" = h."swarm_id" WHERE s."lead_run_id" IN (SELECT "id" FROM "convo")
         UNION
         SELECT h."task_id" FROM "swarm_helpers" h JOIN "swarms" s ON s."id" = h."swarm_id" JOIN "runs" lr ON lr."id" = s."lead_run_id"
           JOIN "helpers" p ON lr."kind" = 'task' AND lr."workspace_id" = $1 AND upper(lr."task_id") = upper(p."task_id")
       )
       SELECT 1 FROM "github_task_branches" b
       WHERE b."workspace_id" = $1 AND b."mount_id" = $4 AND b."branch" = $5 AND b."pr_number" = $6
         AND ((b."chat_id" IS NOT NULL AND b."chat_id" = $2::uuid)
           OR (b."task_id" IS NOT NULL AND (upper(b."task_id") = upper($3::text) OR upper(b."task_id") IN (SELECT upper("task_id") FROM "helpers"))))
       LIMIT 1`,
      [run.workspaceId, chatId, taskId, mountId, branch, number],
    );
    return rows.length > 0;
  }

  /**
   * Merges a card's pull request as its person on GitHub when they connected their account, else as
   * the App for them (contracts/agent-swarms.md, "Asking the person"; contracts/pull-request-review.md, "Merging"): only while its head is still `headSha` (GitHub refuses a moved head too) and GitHub can
   * merge it. Answers the pull request after, and `merged`; refused, its `blocked` says why.
   */
  async mergeAsApp(actor: Actor, mountId: string, number: number, headSha: string, base: string | null = null): Promise<{ merged: boolean; pull: MergeCardPull }> {
    const { mount, pull, checks, link } = await this.readPull(actor, mountId, number);
    const before = this.view(mount.repo, pull, checks, headSha, base);
    if (before.blocked) return { merged: false, pull: before };
    const merges = mergesOf(this.provider)!;
    // As the person when they connected GitHub (actorFor(merge)), else through the App as before.
    const asPerson = this.reviewTools ? await this.calling(mount, () => this.reviewTools!.mergeAsPerson(actor, mount, link, { number, sha: headSha, message: `Merged by ${displayName(actor)} in Otterflo.` })) : null;
    const result =
      asPerson ??
      (await this.calling(mount, () => merges.merge(link, mount.repo, number, { sha: headSha, message: `Merged by Otterflo for ${displayName(actor)}.` }, { userId: actor.userId })));
    if (result.merged) {
      await this.conversationBranches.pullMerged(mountId, number, headSha);
      return { merged: true, pull: { ...before, state: 'merged', blocked: null } };
    }
    // GitHub said no: read it again for why, else its own words.
    const after = await this.readPull(actor, mountId, number).then((read) => this.view(mount.repo, read.pull, read.checks, headSha, base)).catch(() => before);
    return { merged: false, pull: { ...after, blocked: after.blocked ?? `GitHub didn't merge it: ${result.message.replace(/^GitHub answered \d+: /, '')}` } };
  }

  private async readPull(actor: Actor, mountId: string, number: number) {
    const mount = await this.mounts.get(actor, mountId).catch(() => {
      throw new ToolError("This pull request's repo isn't one you can open any more.");
    });
    const merges = mergesOf(this.provider);
    if (!merges) throw new ToolError("This server's GitHub connection can't merge pull requests.");
    const link = await this.linkFor(mount);
    const pull = await this.calling(mount, () => merges.pull(link, mount.repo, number));
    const checks = pull.state === 'open' ? await this.calling(mount, () => this.provider.checks(link, mount.repo, pull.headSha)).catch(() => []) : [];
    return { mount, pull, checks, link };
  }

  private view(repo: string, pull: PullState, checks: Awaited<ReturnType<GithubProvider['checks']>>, headSha: string, base: string | null): MergeCardPull {
    return {
      repo,
      number: pull.number,
      title: pull.title,
      url: pull.url,
      state: pull.merged ? 'merged' : pull.state === 'open' ? 'open' : 'closed',
      checks: checksState(checks),
      files: pull.changedFiles,
      lines: pull.additions !== null && pull.deletions !== null ? { added: pull.additions, removed: pull.deletions } : null,
      blocked: mergeBlock(pull, headSha, checks, { base }),
      headSha: pull.headSha,
      headBranch: pull.headRef,
      baseBranch: pull.baseRef,
      author: pull.author,
      fromFork: fromFork(pull),
    };
  }

  /** A caller other than a run: the conversation's person (who started the branch, or the chat's), or an owner or admin. */
  private async mayWatch(caller: GithubCaller, row: GithubTaskBranch): Promise<boolean> {
    const rows: Array<{ role: string; chat_owner: string | null; chat_deleted: boolean }> = await this.dataSource.query(
      `SELECT m."role", (SELECT c."created_by" FROM "chats" c WHERE c."id" = $3) AS "chat_owner",
              EXISTS (SELECT 1 FROM "chats" c WHERE c."id" = $3 AND c."deleted_at" IS NOT NULL) AS "chat_deleted"
       FROM "workspace_members" m WHERE m."workspace_id" = $1 AND m."user_id" = $2`,
      [row.workspaceId, caller.actor.userId, row.chatId],
    );
    const found = rows[0];
    // A deleted chat's pull request wakes nothing again (contracts/product-api.md, "Pin, archive and delete").
    if (!found || found.chat_deleted) return false;
    if (/owner|admin/.test(found.role)) return true;
    return row.startedBy === caller.actor.userId || found.chat_owner === caller.actor.userId;
  }

  /** "Claude Code on Alex's Mac", or the agent alone. */
  private label(caller: GithubCaller): string {
    return caller.device ? `${caller.agent.name} on ${caller.device}` : caller.agent.name;
  }

  /** The mounted repo the input names, among those whose folders the caller can read (a task run: its team's). */
  private async mountFor(caller: GithubCaller, input: RepoTarget): Promise<RepoMountDto> {
    const named = input.repo?.trim() || input.path?.trim();
    if (!named) throw new ToolError('Name the repo: repo as owner/name, or path as its folder.');
    const team = await caller.team();
    const mounts = await this.mounts.list(caller.actor, caller.workspaceId, team?.id);
    const repo = input.repo?.trim().toLowerCase();
    const path = input.path ? `/${input.path.trim().replace(/^\/+|\/+$/g, '')}` : null;
    const found = repo
      ? mounts.find((mount) => mount.repo.toLowerCase() === repo)
      : mounts.find((mount) => path === mount.path || (path !== null && path.startsWith(`${mount.path}/`)));
    if (!found) throw new ToolError(`${named} isn't a repo in a folder you can open.`);
    return found;
  }

  private async pulls(caller: GithubCaller, mount: RepoMountDto, state: 'open' | 'closed' | 'all'): Promise<RepoPullDto[]> {
    return this.calling(mount, () => this.reads.pulls(caller.actor, mount.id, state));
  }

  private async checksOf(mount: RepoMountDto, ref: string) {
    const link = await this.linkFor(mount);
    const checks = await this.calling(mount, () => this.provider.checks(link, mount.repo, ref));
    return checks.map((check) => ({ name: check.name, status: check.status, conclusion: check.conclusion, url: check.url, completedAt: check.completedAt ?? null }));
  }

  private async linkFor(mount: RepoMountDto): Promise<GithubLink> {
    await this.installations.requireConfigured();
    const installation = await this.installations.forWorkspace(mount.workspaceId);
    if (!installation || !this.installations.connected(installation, mount.installationId)) {
      throw new ToolError(`GitHub isn't connected for ${mount.repo} right now. An owner or admin installs the App again in Plugins.`);
    }
    return linkOf(installation);
  }

  /** A provider call: its refusals (a plan's limit, GitHub off) as the API says them, anything else as a tool error. */
  private async calling<T>(mount: RepoMountDto, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof ToolError || error instanceof AppError) throw error;
      if (error instanceof ProviderError) {
        if (error.problem) throw error.problem;
        if (error.status === 404) throw new ToolError(`GitHub found no such thing in ${mount.repo}.`);
        if (error.status === 422) throw new ToolError(`GitHub refused it: ${error.message}`);
        throw new ToolError(`GitHub didn't answer for ${mount.repo} just now. Try again in a moment.`);
      }
      throw error;
    }
  }
}

function withFooter(body: string, footer: string): string {
  const text = body.trim();
  return `${text ? `${text.slice(0, 60_000)}\n\n` : ''}---\n${footer}`;
}
