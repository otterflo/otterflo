import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { readableChats } from '../../chats/lib/readable-chats.js';
import { AppError, invalid, notFound, unavailable } from '../../common/lib/errors.js';
import type { RepoMountDto, TaskBranchDto } from '../dto/github.dto.js';
import type {
  CheckDto,
  MadeByDto,
  RepoBranchDto,
  RepoEntryDto,
  RepoFileDto,
  RepoPullDto,
  RepoPullRequestDto,
  RepoTreeDto,
  ChatRefDto,
  TaskRefDto,
} from '../dto/repo-reads.dto.js';
import { taskIdFromBranch } from '../lib/branch-names.js';
import {
  addedLines,
  changeOf,
  cursorOffset,
  eachAtMost,
  isBinary,
  isGitRef,
  type MirrorBranch,
  type MirrorCompare,
  type MirrorFile,
  type MirrorOp,
  type MirrorRequest,
  type MirrorTree,
  nextCursor,
  READ_LIMITS,
  repoPath,
  sortEntries,
  summarizeChecks,
  textOf,
} from '../lib/git-reads.js';
import { type CheckInfo, GITHUB_PROVIDER, type GithubLink, type GithubProvider, type GithubReads, ProviderError, type PullDetails, readsOf } from '../lib/github-provider.js';
import type { PullRequestState } from '../lib/github-types.js';
import { fromFork } from '../lib/merge-cards.js';
import { providerProblem } from '../lib/provider-errors.js';
import { GithubInstallationsService, linkOf } from './github-installations.service.js';
import { RepoMirrorClient } from './repo-mirror.client.js';
import { RepoMountsService } from './repo-mounts.service.js';

/** What every read of one mount works with. */
interface Ctx {
  actor: Actor;
  mount: RepoMountDto;
  link: GithubLink;
}

/** A task's or a chat's branch row, with who started it and the agent of its newest run. */
interface TaskRow {
  branch: string;
  /** Null for a chat's. */
  taskId: string | null;
  /** A chat's branch: the chat, and its owner (who alone sees its title here). */
  chat: { id: string; title: string | null; ownerId: string | null } | null;
  title: string | null;
  starter: string | null;
  agent: { id: string; name: string } | null;
  createdAt: Date;
  /** It reached GitHub, though it may be gone from there since. */
  pushed: boolean;
  pr: RepoPullRequestDto | null;
}

/** How long the mounts list waits for GitHub's count of open pull requests. */
const COUNT_WAIT_MS = 1500;

const checkDto = (check: CheckInfo): CheckDto => ({
  name: check.name,
  status: check.status,
  conclusion: check.conclusion,
  url: check.url,
  completedAt: check.completedAt ?? null,
  summary: check.summary ?? null,
});

const pullState = (pull: PullDetails): PullRequestState => (pull.merged ? 'merged' : pull.state);

const withTimeout = <T>(work: Promise<T>, ms: number, fallback: T): Promise<T> =>
  Promise.race([work.catch(() => fallback), new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms).unref?.())]);

/**
 * The reads of a mounted repo (contracts/github.md, "Reads"): its branches, pull requests, files
 * and code, for whoever can read its folder. Branches, trees and files come from a runner's mirror
 * when one answers, else from the provider's REST calls (cached by the provider); pull requests
 * and checks always come from the provider.
 */
@Injectable()
export class RepoReadsService {
  private readonly logger = new Logger(RepoReadsService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly mounts: RepoMountsService,
    private readonly installations: GithubInstallationsService,
    private readonly mirror: RepoMirrorClient,
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
  ) {}

  // --- the routes --------------------------------------------------------------------------------

  async branches(actor: Actor, mountId: string): Promise<RepoBranchDto[]> {
    const ctx = await this.open(actor, mountId);
    const { mount } = ctx;
    const [mirrored, rows, waiting, open] = await Promise.all([
      this.fromMirror<MirrorBranch[]>(ctx, 'branches', {}),
      this.taskRows(mount),
      this.waitingPushes(mount),
      this.openPulls(ctx).catch(() => [] as PullDetails[]),
    ]);
    const rowOf = new Map(rows.map((row) => [row.branch, row]));
    const pullOf = new Map(open.filter((pull) => !fromFork(pull)).map((pull) => [pull.headRef, pull]));
    // The branch of a chat the caller can't open is here as GitHub has it: not which chat, and not what waits to go there.
    const readable = await readableChats((sql, params) => this.dataSource.query(sql, params), mount.workspaceId, actor.userId, rows.flatMap((row) => row.chat?.id ?? []));
    const closed = (row: TaskRow | undefined) => !!row?.chat && !readable.has(row.chat.id);
    let listed: MirrorBranch[];
    if (mirrored) listed = mirrored;
    else {
      const reads = this.reads();
      let rest;
      try {
        rest = await reads.branches(ctx.link, mount.repo, 1000);
      } catch (error) {
        throw this.problem(error, `${mount.repo} can't be found on GitHub.`);
      }
      listed = rest.map((branch) => ({ ...branch, date: null, author: null, ahead: branch.name === mount.defaultBranch ? 0 : null, behind: branch.name === mount.defaultBranch ? 0 : null }));
      // Ahead and behind cost a compare each over REST: only for the branches the screens mark.
      const marked = listed.filter((branch) => branch.ahead === null && (rowOf.has(branch.name) || taskIdFromBranch(branch.name) || pullOf.has(branch.name))).slice(0, READ_LIMITS.restCompares);
      await eachAtMost(marked, READ_LIMITS.checksAtOnce, async (branch) => {
        const compared = await reads.compare(ctx.link, mount.repo, mount.defaultBranch, branch.sha).catch(() => null);
        if (compared) Object.assign(branch, { ahead: compared.aheadBy, behind: compared.behindBy });
      });
    }
    const named = new Set(listed.map((branch) => branch.name));
    const titles = await this.taskTitles(mount, [...rows.flatMap((row) => row.taskId ?? []), ...listed.flatMap((branch) => taskIdFromBranch(branch.name) ?? [])]);

    const out: Array<RepoBranchDto & { order: number; at: number }> = [];
    for (const branch of listed) {
      const row = rowOf.get(branch.name);
      const pull = pullOf.get(branch.name);
      const isDefault = branch.name === mount.defaultBranch;
      const task = this.taskOf(row, branch.name, titles);
      out.push({
        name: branch.name,
        default: isDefault,
        sha: branch.sha,
        ahead: isDefault ? 0 : branch.ahead,
        behind: isDefault ? 0 : branch.behind,
        updatedAt: branch.date,
        waitingPush: !closed(row) && waiting.has(branch.name),
        waitingCommits: closed(row) ? null : (waiting.get(branch.name) ?? null),
        task,
        chat: closed(row) ? null : this.chatOf(row, actor),
        by: row ? this.madeBy(row) : pull?.author ? { name: pull.author, agent: null } : branch.author ? { name: branch.author, agent: null } : null,
        pullRequest: pull ? this.pullRequestOf(pull) : (row?.pr ?? null),
        order: isDefault ? 0 : task || row?.chat ? 1 : 2,
        at: branch.date ? Date.parse(branch.date) : (row?.createdAt.getTime() ?? 0),
      });
    }
    // A task's or a chat's branch that isn't on GitHub yet: its first push may be waiting for a person.
    for (const row of rows) {
      if (named.has(row.branch) || (closed(row) && !row.pushed)) continue;
      const waits = closed(row) ? null : (waiting.get(row.branch) ?? null);
      out.push({
        name: row.branch,
        default: false,
        sha: null,
        ahead: waits,
        behind: null,
        updatedAt: null,
        waitingPush: !closed(row) && waiting.has(row.branch),
        waitingCommits: waits,
        task: row.taskId ? { id: row.taskId, title: row.title ?? titles.get(row.taskId.toUpperCase()) ?? '' } : null,
        chat: closed(row) ? null : this.chatOf(row, actor),
        by: this.madeBy(row),
        pullRequest: row.pr,
        order: 1,
        at: row.createdAt.getTime(),
      });
    }
    return out
      .sort((a, b) => a.order - b.order || b.at - a.at || a.name.localeCompare(b.name))
      .slice(0, READ_LIMITS.branches)
      .map(({ order: _order, at: _at, ...branch }) => branch);
  }

  async pulls(actor: Actor, mountId: string, state: 'open' | 'closed' | 'all' = 'open'): Promise<RepoPullDto[]> {
    const ctx = await this.open(actor, mountId);
    const { mount } = ctx;
    let pulls: PullDetails[];
    try {
      pulls = state === 'open' ? await this.openPulls(ctx) : await this.reads().listPulls(ctx.link, mount.repo, state, 100);
    } catch (error) {
      throw this.problem(error, `${mount.repo} can't be found on GitHub.`);
    }
    pulls = pulls.slice(0, READ_LIMITS.pulls);
    const rows = await this.taskRows(mount);
    const rowOf = new Map(rows.map((row) => [row.branch, row]));
    // A fork's is nobody's here, whatever its branch is called.
    const branchOf = (pull: PullDetails) => (fromFork(pull) ? '' : pull.headRef);
    const titles = await this.taskTitles(mount, pulls.flatMap((pull) => taskIdFromBranch(branchOf(pull)) ?? []));
    const checks = await eachAtMost(pulls, READ_LIMITS.checksAtOnce, async (pull) => {
      if (pull.state !== 'open' || !pull.headSha) return null;
      try {
        return (await this.provider.checks(ctx.link, mount.repo, pull.headSha)).map(checkDto);
      } catch {
        return null;
      }
    });
    return pulls.map((pull, index) => {
      const row = rowOf.get(branchOf(pull));
      const read = checks[index];
      return {
        number: pull.number,
        url: pull.url,
        title: pull.title,
        state: pullState(pull),
        draft: pull.draft,
        branch: pull.headRef,
        baseBranch: pull.baseRef,
        headSha: pull.headSha || null,
        by: row ? this.madeBy(row) : pull.author ? { name: pull.author, agent: null } : null,
        task: this.taskOf(row, branchOf(pull), titles),
        checks: read ?? [],
        checkSummary: read ? summarizeChecks(read) : null,
        createdAt: pull.createdAt,
        updatedAt: pull.updatedAt,
      };
    });
  }

  async tree(actor: Actor, mountId: string, query: { ref?: string; path?: string; cursor?: string; limit?: string }): Promise<RepoTreeDto> {
    const ctx = await this.open(actor, mountId);
    const { mount } = ctx;
    const ref = this.ref(query.ref, mount);
    const path = repoPath(query.path);
    if (path === null) throw invalid('Name a folder of the repo from its top, such as src/export.');
    const offset = cursorOffset(query.cursor);
    if (offset === null) throw invalid('That cursor is not one this list gave.');
    const limit = query.limit === undefined ? READ_LIMITS.treePage : Number(query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > READ_LIMITS.treePageMax) throw invalid(`limit is a whole number from 1 to ${READ_LIMITS.treePageMax}.`);

    const mirrored = await this.fromMirror<MirrorTree>(ctx, 'tree', { ref, path, offset, limit });
    if (mirrored) return { ref, path, ...mirrored, nextCursor: nextCursor(offset, mirrored.entries.length, mirrored.total) };

    const reads = this.reads();
    const sha = await this.commitOf(ctx, reads, ref);
    let listed;
    try {
      listed = sortEntries(await reads.folder(ctx.link, mount.repo, sha, path));
    } catch (error) {
      throw this.problem(error, path ? `${path} isn't in ${mount.repo} at ${ref}.` : `${mount.repo} can't be read at ${ref}.`);
    }
    const page = listed.slice(offset, offset + limit);
    const [lastCommit, changes] = await Promise.all([
      reads.lastCommit(ctx.link, mount.repo, sha, path).catch(() => null),
      ref === mount.defaultBranch ? Promise.resolve(null) : this.changes(ctx, reads, sha),
    ]);
    const entries: RepoEntryDto[] = page.map((entry) => ({
      ...entry,
      lastCommit: null,
      change: entry.kind === 'file' ? changeOf(changes?.get(entry.path)?.status) : null,
    }));
    return { ref, sha, path, lastCommit, entries, total: listed.length, nextCursor: nextCursor(offset, page.length, listed.length) };
  }

  async file(actor: Actor, mountId: string, query: { ref?: string; path?: string }): Promise<RepoFileDto> {
    const ctx = await this.open(actor, mountId);
    const { mount } = ctx;
    const ref = this.ref(query.ref, mount);
    const path = repoPath(query.path);
    if (!path) throw invalid('Name a file of the repo from its top, such as src/export/csv.ts.');

    const mirrored = await this.fromMirror<MirrorFile>(ctx, 'file', { ref, path });
    if (mirrored) return { ref, path, ...mirrored };

    const reads = this.reads();
    const sha = await this.commitOf(ctx, reads, ref);
    let read;
    try {
      read = await reads.file(ctx.link, mount.repo, sha, path, READ_LIMITS.fileBytes);
    } catch (error) {
      throw this.problem(error, `${path} isn't in ${mount.repo} at ${ref}.`);
    }
    const binary = isBinary(read.bytes);
    const changed = ref === mount.defaultBranch ? null : (await this.changes(ctx, reads, sha))?.get(path);
    return {
      ref,
      sha,
      path,
      size: read.size,
      binary,
      text: binary ? null : textOf(read.bytes, read.truncated),
      truncated: read.truncated,
      change: changeOf(changed?.status),
      addedLines: changed && !binary ? addedLines(changed.patch) : [],
    };
  }

  /**
   * A file's bytes at `ref`, up to `maxBytes` (`truncated` past them), for read_file as base64 in a
   * repo folder (contracts/github.md, "Agents' file tools in a repo folder"). From GitHub, never a
   * runner's mirror, which keeps a file's text only.
   */
  async fileBytes(actor: Actor, mountId: string, query: { ref?: string; path?: string }, maxBytes: number): Promise<{ ref: string; sha: string; path: string; size: number; bytes: Buffer; truncated: boolean }> {
    const ctx = await this.open(actor, mountId);
    const { mount } = ctx;
    const ref = this.ref(query.ref, mount);
    const path = repoPath(query.path);
    if (!path) throw invalid('Name a file of the repo from its top, such as src/export/csv.ts.');
    const reads = this.reads();
    const sha = await this.commitOf(ctx, reads, ref);
    try {
      const read = await reads.file(ctx.link, mount.repo, sha, path, maxBytes);
      return { ref, sha, path, size: read.size, bytes: read.bytes, truncated: read.truncated };
    } catch (error) {
      throw this.problem(error, `${path} isn't in ${mount.repo} at ${ref}.`);
    }
  }

  /** A task's branches (TaskBranch), with `commitsAhead` of their base and the checks on their head. */
  async taskBranches(actor: Actor, taskId: string, workspaceId?: string): Promise<TaskBranchDto[]> {
    const branches = await this.mounts.taskBranches(actor, taskId, workspaceId);
    if (!branches.length) return branches;
    const configured = await this.provider.isConfigured();
    const reads = configured ? readsOf(this.provider) : null;
    const mounts: Array<{ id: string; workspace_id: string; repo: string; default_branch: string; installation_id: string }> = await this.dataSource.query(
      `SELECT "id", "workspace_id", "repo", "default_branch", "installation_id" FROM "repo_mounts" WHERE "id" = ANY($1::uuid[])`,
      [[...new Set(branches.map((branch) => branch.mountId))]],
    );
    const installation = mounts[0] && configured ? await this.installations.forWorkspace(mounts[0].workspace_id) : null;
    return Promise.all(
      branches.map(async (branch) => {
        const mount = mounts.find((each) => each.id === branch.mountId);
        if (!mount || !this.installations.connected(installation, mount.installation_id)) return { ...branch, commitsAhead: null, checks: null };
        const link = linkOf(installation!);
        const head = branch.pullRequest?.headSha ?? branch.pushedSha;
        const [commitsAhead, checks] = await Promise.all([
          this.aheadOf(actor, link, mount, branch, reads),
          head
            ? this.provider
                .checks(link, mount.repo, head)
                .then((found) => found.map(checkDto))
                .catch(() => null)
            : Promise.resolve(null),
        ]);
        return { ...branch, commitsAhead, checks };
      }),
    );
  }

  /** Each mount's open pull requests, or null when GitHub can't be read now; at most 1.5 seconds. */
  async withOpenPullRequests(mounts: RepoMountDto[]): Promise<RepoMountDto[]> {
    if (!mounts.length) return mounts;
    const reads = (await this.provider.isConfigured()) ? readsOf(this.provider) : null;
    const installations = new Map<string, Awaited<ReturnType<GithubInstallationsService['forWorkspace']>>>();
    for (const workspaceId of new Set(mounts.map((mount) => mount.workspaceId))) {
      installations.set(workspaceId, reads ? await this.installations.forWorkspace(workspaceId) : null);
    }
    return Promise.all(
      mounts.map(async (mount) => {
        const installation = installations.get(mount.workspaceId) ?? null;
        if (!reads || !this.installations.connected(installation, mount.installationId)) return { ...mount, openPullRequests: null };
        const count = await withTimeout(
          reads.listPulls(linkOf(installation!), mount.repo, 'open', 100).then((pulls) => pulls.length),
          COUNT_WAIT_MS,
          null,
        );
        return { ...mount, openPullRequests: count };
      }),
    );
  }

  /** How many pull requests are open on a mount's repo (the cached list), or null when GitHub can't say now. */
  async openPullRequestCount(workspaceId: string, mountId: string): Promise<number | null> {
    const mount = (await this.mounts.forWorkspace(workspaceId)).find((candidate) => candidate.id === mountId);
    if (!mount || !(await this.provider.isConfigured())) return null;
    const reads = readsOf(this.provider);
    const installation = await this.installations.forWorkspace(workspaceId);
    if (!reads || !this.installations.connected(installation, mount.installationId)) return null;
    return withTimeout(
      reads.listPulls(linkOf(installation!), mount.repo, 'open', 100).then((pulls) => pulls.length),
      COUNT_WAIT_MS,
      null,
    );
  }

  /** Whether the person can read the mount's folder (the reads' own check), without reading anything. */
  async canRead(actor: Actor, mountId: string): Promise<boolean> {
    return this.mounts.get(actor, mountId).then(
      () => true,
      () => false,
    );
  }

  // --- where reads come from ---------------------------------------------------------------------

  /** The mount, when the caller can read its folder and its link serves it. */
  private async open(actor: Actor, mountId: string): Promise<Ctx> {
    const mount = await this.mounts.get(actor, mountId);
    await this.installations.requireConfigured();
    const installation = await this.installations.forWorkspace(mount.workspaceId);
    if (!this.installations.connected(installation, mount.installationId)) {
      throw unavailable(`GitHub isn't connected for ${mount.repo} right now. An owner or admin installs the App again in Plugins.`);
    }
    return { actor, mount, link: linkOf(installation!) };
  }

  private reads(): GithubReads {
    const reads = readsOf(this.provider);
    if (!reads) throw unavailable(`The ${this.provider.id} GitHub provider can't read repos yet.`);
    return reads;
  }

  /**
   * A read from a runner's mirror, or null when none answered. The request carries the provider's
   * upstream when the API hasn't seen the mirror fetched lately, so the runner fetches first (or
   * starts a mirror); without GitHub, the mirror answers from what it has.
   */
  private async fromMirror<T>(ctx: Ctx, op: MirrorOp, extra: Partial<MirrorRequest>): Promise<T | null> {
    if (!(await this.mirror.available())) return null;
    const { mount } = ctx;
    let upstream: MirrorRequest['upstream'];
    if (!(await this.mirror.fresh(mount.workspaceId, mount.repo))) {
      try {
        const found = await this.provider.gitUpstream(ctx.link, mount.repo, 'read', { userId: ctx.actor.userId });
        upstream = { url: found.url, authorization: found.authorization };
      } catch (error) {
        this.logger.debug(`${mount.repo}: no upstream for the mirror (${error instanceof Error ? error.message : String(error)})`);
      }
    }
    const answer = await this.mirror.read<T>({ op, workspaceId: mount.workspaceId, repo: mount.repo, defaultBranch: mount.defaultBranch, ...(upstream ? { upstream } : {}), ...extra });
    return answer?.result ?? null;
  }

  /**
   * A mirror read for a conversation's repo outside a person's request (contracts/git-changes.md,
   * "Serving changes"; the pull request page's files and commits): `userId` is whom the upstream
   * reads for. Null when no mirror answered; `404` and `400` as the mirror says.
   */
  async mirrorRead<T>(
    userId: string,
    link: GithubLink,
    mount: { workspaceId: string; repo: string; defaultBranch: string },
    op: MirrorOp,
    extra: Partial<MirrorRequest>,
  ): Promise<T | null> {
    const actor = { userId } as Actor;
    return this.fromMirror<T>({ actor, link, mount: { workspaceId: mount.workspaceId, repo: mount.repo, defaultBranch: mount.defaultBranch } as RepoMountDto }, op, extra);
  }

  private ref(ref: string | undefined, mount: RepoMountDto): string {
    const name = ref?.trim() || mount.defaultBranch;
    if (!isGitRef(name)) throw invalid('Name a branch, a tag or a commit of the repo.');
    return name;
  }

  private async commitOf(ctx: Ctx, reads: GithubReads, ref: string): Promise<string> {
    try {
      return await reads.commitOf(ctx.link, ctx.mount.repo, ref);
    } catch (error) {
      throw this.problem(error, `${ctx.mount.repo} has no branch, tag or commit ${ref}.`);
    }
  }

  /** What `sha` changed since it left the default branch, by path; null when GitHub can't say. */
  private async changes(ctx: Ctx, reads: GithubReads, sha: string): Promise<Map<string, { status: string; patch: string | null }> | null> {
    try {
      const compared = await reads.compare(ctx.link, ctx.mount.repo, ctx.mount.defaultBranch, sha);
      return new Map(compared.files.map((file) => [file.path, { status: file.status, patch: file.patch }]));
    } catch {
      return null;
    }
  }

  private async openPulls(ctx: Ctx): Promise<PullDetails[]> {
    return this.reads().listPulls(ctx.link, ctx.mount.repo, 'open', 100);
  }

  /** A task branch's commits ahead of its base: from a mirror, else one REST compare. */
  private async aheadOf(
    actor: Actor,
    link: GithubLink,
    mount: { workspace_id: string; repo: string; default_branch: string },
    branch: TaskBranchDto,
    reads: GithubReads | null,
  ): Promise<number | null> {
    if (!branch.pushedSha && !branch.pullRequest) return null;
    const ctx: Ctx = {
      actor,
      link,
      mount: { workspaceId: mount.workspace_id, repo: mount.repo, defaultBranch: mount.default_branch } as RepoMountDto,
    };
    try {
      const mirrored = await this.fromMirror<MirrorCompare>(ctx, 'compare', { base: branch.baseBranch, heads: [branch.branch] });
      if (mirrored) return mirrored[branch.branch]?.ahead ?? null;
    } catch {
      // A base the mirror doesn't have: REST says.
    }
    if (!reads) return null;
    try {
      return (await reads.compare(link, mount.repo, branch.baseBranch, branch.branch)).aheadBy;
    } catch {
      return null;
    }
  }

  /**
   * A conversation's branch against its base: commits ahead and behind, from a mirror, else one
   * REST compare; null when it isn't on GitHub or can't be read now (contracts/github.md, "REST
   * for repo work", ChatBranch).
   */
  async aheadBehind(
    actor: Actor,
    link: GithubLink,
    mount: { workspaceId: string; repo: string; defaultBranch: string },
    base: string,
    branch: string,
  ): Promise<{ ahead: number; behind: number } | null> {
    const ctx: Ctx = { actor, link, mount: { workspaceId: mount.workspaceId, repo: mount.repo, defaultBranch: mount.defaultBranch } as RepoMountDto };
    try {
      const mirrored = await this.fromMirror<MirrorCompare>(ctx, 'compare', { base, heads: [branch] });
      const found = mirrored?.[branch];
      if (found) return { ahead: found.ahead, behind: found.behind };
    } catch {
      // A base the mirror doesn't have: REST says.
    }
    const reads = readsOf(this.provider);
    if (!reads) return null;
    try {
      const compared = await reads.compare(link, mount.repo, base, branch);
      return { ahead: compared.aheadBy, behind: compared.behindBy };
    } catch {
      return null;
    }
  }

  /** A provider's failure as the API's error: 404 says `missing`, a rate limit says when it resets. */
  private problem(error: unknown, missing: string): AppError {
    if (error instanceof AppError) return error;
    if (error instanceof ProviderError) {
      if (error.status === 404) return notFound(missing);
      if (error.status === 429) return unavailable(error.message);
    }
    return providerProblem(error, missing);
  }

  // --- what Otterflo knows about the branches ------------------------------------------------

  /**
   * The mount's task and chat branches, with their starters (a chat's: its owner), newest runs'
   * agents and linked pull requests. A deleted chat's branch is left out.
   */
  private async taskRows(mount: RepoMountDto): Promise<TaskRow[]> {
    const rows: Array<{
      branch: string;
      task_id: string | null;
      chat_id: string | null;
      chat_title: string | null;
      chat_owner: string | null;
      created_at: Date;
      pushed_at: Date | null;
      starter_name: string | null;
      starter_email: string | null;
      agent: { id?: string; name?: string } | null;
      pr_number: number | null;
      pr_url: string | null;
      pr_title: string | null;
      pr_state: PullRequestState | null;
      pr_draft: boolean;
      head_sha: string | null;
      merged_at: Date | null;
    }> = await this.dataSource.query(
      `SELECT b."branch", b."task_id", b."chat_id", c."title" AS "chat_title", c."created_by" AS "chat_owner", b."created_at", b."pushed_at",
              u."name" AS "starter_name", u."email" AS "starter_email", r."agent",
              b."pr_number", b."pr_url", b."pr_title", b."pr_state", b."pr_draft", b."head_sha", b."merged_at"
       FROM "github_task_branches" b
       LEFT JOIN "chats" c ON c."id" = b."chat_id" AND c."deleted_at" IS NULL
       LEFT JOIN "users" u ON u."id" = COALESCE(b."started_by", c."created_by")
       LEFT JOIN "runs" r ON r."id" = b."last_run_id"
       WHERE b."mount_id" = $1 AND (b."task_id" IS NOT NULL OR c."id" IS NOT NULL)`,
      [mount.id],
    );
    const titles = await this.taskTitles(
      mount,
      rows.flatMap((row) => row.task_id ?? []),
    );
    return rows.map((row) => ({
      branch: row.branch,
      taskId: row.task_id,
      chat: row.chat_id ? { id: row.chat_id, title: row.chat_title, ownerId: row.chat_owner } : null,
      title: row.task_id ? (titles.get(row.task_id.toUpperCase()) ?? null) : null,
      starter: row.starter_name?.trim() || row.starter_email || null,
      agent: row.agent?.name ? { id: row.agent.id ?? row.agent.name, name: row.agent.name } : null,
      createdAt: new Date(row.created_at),
      pushed: !!row.pushed_at || row.pr_number !== null,
      pr:
        row.pr_number !== null && row.pr_state
          ? { number: row.pr_number, url: row.pr_url ?? '', title: row.pr_title ?? '', state: row.pr_state, draft: row.pr_draft, headSha: row.head_sha, mergedAt: row.merged_at }
          : null,
    }));
  }

  /** Titles of tasks in the mount's team folder, by upper-cased task ID. */
  private async taskTitles(mount: RepoMountDto, taskIds: string[]): Promise<Map<string, string>> {
    const wanted = [...new Set(taskIds.map((id) => id.toUpperCase()))];
    if (!wanted.length) return new Map();
    const rows: Array<{ task_id: string; title: string }> = await this.dataSource.query(
      `SELECT DISTINCT ON (upper(ti."task_id")) upper(ti."task_id") AS "task_id", ti."title"
       FROM "task_index" ti JOIN "teams" t ON t."root_id" = ti."root_id"
       WHERE ti."workspace_id" = $1 AND t."id" = $2 AND upper(ti."task_id") = ANY($3::text[])
       ORDER BY upper(ti."task_id"), ti."created_at" ASC NULLS LAST`,
      [mount.workspaceId, mount.teamId, wanted],
    );
    return new Map(rows.map((row) => [row.task_id, row.title]));
  }

  /** Branches with a pending `git_push` card, and the commits it holds. */
  private async waitingPushes(mount: RepoMountDto): Promise<Map<string, number | null>> {
    const rows: Array<{ branch: string | null; commits: string | null }> = await this.dataSource.query(
      `SELECT a."input"->>'branch' AS "branch", a."input"->>'commitCount' AS "commits"
       FROM "approvals" a
       WHERE a."workspace_id" = $1 AND a."tool" = 'git_push' AND a."status" = 'pending'
         AND (a."expires_at" IS NULL OR a."expires_at" > now()) AND lower(a."input"->>'repo') = lower($2)`,
      [mount.workspaceId, mount.repo],
    );
    const waiting = new Map<string, number | null>();
    for (const row of rows) {
      if (!row.branch) continue;
      waiting.set(row.branch, row.commits !== null && /^[0-9]+$/.test(row.commits) ? Number(row.commits) : null);
    }
    return waiting;
  }

  private taskOf(row: TaskRow | undefined, branch: string, titles: Map<string, string>): TaskRefDto | null {
    if (row?.chat) return null;
    if (row?.taskId) return { id: row.taskId, title: row.title ?? titles.get(row.taskId.toUpperCase()) ?? '' };
    const id = taskIdFromBranch(branch);
    const title = id ? titles.get(id) : undefined;
    return id && title !== undefined ? { id, title } : null;
  }

  /** A chat's branch row: the chat, its title for its owner alone (chats are their own unless shared). */
  private chatOf(row: TaskRow | undefined, actor: Actor): ChatRefDto | null {
    if (!row?.chat) return null;
    return { id: row.chat.id, title: row.chat.ownerId && row.chat.ownerId === actor.userId ? (row.chat.title ?? 'New chat') : null };
  }

  private madeBy(row: TaskRow): MadeByDto | null {
    if (!row.starter && !row.agent) return null;
    return { name: row.starter ?? 'Former member', agent: row.agent };
  }

  private pullRequestOf(pull: PullDetails): RepoPullRequestDto {
    return { number: pull.number, url: pull.url, title: pull.title, state: pullState(pull), draft: pull.draft, headSha: pull.headSha || null, mergedAt: pull.mergedAt };
  }
}
