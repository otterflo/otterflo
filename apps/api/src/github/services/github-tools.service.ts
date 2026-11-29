import { Inject, Injectable } from '@nestjs/common';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { AppError } from '../../common/lib/errors.js';
import { ToolError } from '../../mcp/lib/paths.js';
import type { RunTeam } from '../../mcp/lib/run-scope.js';
import type { Run } from '../../runs/entities/run.entity.js';
import type { RepoMountDto } from '../dto/github.dto.js';
import type { RepoPullDto } from '../dto/repo-reads.dto.js';
import { taskIdFromBranch } from '../lib/branch-names.js';
import { isGitRef } from '../lib/git-reads.js';
import { GITHUB_PROVIDER, type GithubLink, type GithubProvider, ProviderError } from '../lib/github-provider.js';
import { type GithubToolset, type RepoTarget } from '../lib/mcp-tools.js';
import { GithubInstallationsService, linkOf } from './github-installations.service.js';
import { RepoMountsService } from './repo-mounts.service.js';
import { RepoReadsService } from './repo-reads.service.js';

/** At most this many pull requests in a list. */
const MAX_PULLS = 50;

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
 * caller can read; opening and commenting as the App, with a footer naming the agent and person.
 * The rules (Allowed reads, Ask for the two writes) are the MCP server's gate.
 */
@Injectable()
export class GithubToolsService {
  constructor(
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
    private readonly installations: GithubInstallationsService,
    private readonly mounts: RepoMountsService,
    private readonly reads: RepoReadsService,
  ) {}

  for(caller: GithubCaller): GithubToolset {
    return {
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
        if (run?.kind === 'task' && taskIdFromBranch(branch) !== run.taskId) {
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
          if (open) return { number: open.number, url: open.url, alreadyOpen: true };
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
          return { number: pull.number, url: pull.url };
        });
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
      throw new ToolError(`GitHub isn't connected for ${mount.repo} right now. An owner or admin installs the App again in Settings › Plugins.`);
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
