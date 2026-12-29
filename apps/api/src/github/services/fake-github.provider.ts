import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { IncomingHttpHeaders } from 'node:http';
import { Injectable, Logger } from '@nestjs/common';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import {
  type ActingFor,
  type ActsAs,
  type BranchInfo,
  type CheckInfo,
  type CommitInfo,
  type CompareInfo,
  type FileBytes,
  type FolderEntryInfo,
  type GithubLink,
  type GithubProvider,
  type GithubReads,
  type GitUpstream,
  type JobLog,
  type LinkInfo,
  type MergeResult,
  ProviderError,
  type PullDetails,
  type PullInfo,
  type PullState,
  type RepoInfo,
  type UpstreamRun,
  type WebhookDelivery,
} from '../lib/github-provider.js';
import { readGithubWebhook } from './direct-github.provider.js';
import { fakePulls, handle as handleFakeRoute, headOf, mergeStateOf } from '../lib/fake-github-api.js';
import type { GithubActor, PersonActor } from '../lib/github-actor.js';
import {
  type GithubRequest,
  type GithubUserOAuth,
  type GithubUserProfile,
  type GithubUserTokens,
  type PersonCredential,
  ProviderCalls,
  type RawGithubAnswer,
  type RawGithubRequest,
  repoOfPath,
} from '../lib/github-calls.js';

/** The fake's webhook secret when GITHUB_WEBHOOK_SECRET isn't set. */
export const FAKE_WEBHOOK_SECRET = 'fake-github-webhook-secret';

/** A branch in the fake: its files, and how far it is from the default branch. */
export interface FakeBranch {
  sha: string;
  files: Map<string, string | Buffer>;
  ahead: number;
  behind: number;
  date: string;
  author: string;
  message: string;
}

export interface FakeRepo extends RepoInfo {
  installationId: string;
  branches: Map<string, FakeBranch>;
  checks: Map<string, CheckInfo[]>;
  /** The upstream the runner fetches from, when it is a real repo (a local bare repo in development). */
  gitUrl?: string;
  /** Bytes of code per language, as `GET /repos/{repo}/languages` answers; null: the main language alone. */
  languages?: Record<string, number> | null;
}

export interface FakePull extends PullDetails {
  repo: string;
  body: string;
  /** Whom it was opened for: the run's person. */
  actingFor: string;
  /** A fork's repo (`owner/name`) its head is in; absent: the same repo. */
  headRepo?: string;
}

/** What `GITHUB_FAKE_SEED` holds (contracts/github.md, "Providers"); also the fake cloud's `github` seed. */
export interface FakeSeed {
  installations?: Array<{ id: string; login?: string }>;
  repos?: Array<{
    installationId: string;
    repo: string;
    defaultBranch?: string;
    private?: boolean;
    description?: string;
    language?: string;
    gitUrl?: string;
    branches?: Record<string, { files?: Record<string, string>; ahead?: number; date?: string; author?: string; message?: string }>;
    pulls?: Array<{ title: string; head: string; base?: string; author?: string; draft?: boolean }>;
    checks?: Record<string, CheckInfo[]>;
  }>;
}

const sha = (...parts: string[]) => createHash('sha1').update(parts.join('\0')).digest('hex');
const s256 = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');
const notFound = () => new ProviderError(404, 'GitHub answered 404: Not Found');

export type FakeMergeMethod = 'merge' | 'squash' | 'rebase';
/** GitHub's 405 for a merge method a repo doesn't take. */
const METHOD_NOT_TAKEN: Record<FakeMergeMethod, string> = {
  merge: 'Merge commits are not allowed on this repository.',
  squash: 'Squash merges are not allowed on this repository.',
  rebase: 'Rebase merges are not allowed on this repository.',
};

/**
 * The fake provider (contracts/github.md, "Providers"): GitHub in memory, for the e2e suites and
 * development, with `GITHUB_PROVIDER=fake`. Tests seed installations, repos, branches with their
 * files, pull requests and checks, and read the pull requests and comments it was asked for. In
 * development `GITHUB_FAKE_SEED` names a JSON file it starts with. It signs and reads webhooks as
 * GitHub does, with GITHUB_WEBHOOK_SECRET (or FAKE_WEBHOOK_SECRET). Never in production.
 */
@Injectable()
export class FakeGithubProvider implements GithubProvider, GithubReads {
  readonly id = 'fake' as const;
  /** Tests may flip it to `person`, as a person-acting provider would act. */
  actsAs: ActsAs = 'app';
  readonly installations = new Map<string, LinkInfo>();
  readonly repos = new Map<string, FakeRepo>();
  readonly pulls: FakePull[] = [];
  readonly comments: Array<{ repo: string; number: number; body: string; actingFor: string }> = [];
  readonly upstreams: Array<{ repo: string; access: 'read' | 'write'; actingFor: string; run?: UpstreamRun }> = [];
  /** Every read call, `<method> <repo>`, for tests that count them. */
  readonly reads: string[] = [];
  /** Pull requests merged as the App, for tests that read them. */
  readonly merges: Array<{ repo: string; number: number; sha: string; message: string; method: FakeMergeMethod; actingFor: string }> = [];
  /** A pull request's `mergeable_state` (`<repo>#<number>`), as tests set it; else from its draft, checks, reviews and base. */
  readonly mergeableStates = new Map<string, string>();
  /** The merge methods a repo takes (`<repo>`), as tests set them; else all three. */
  readonly mergeMethods = new Map<string, FakeMergeMethod[]>();
  /** A pull request's size (`<repo>#<number>`), as tests set it. */
  readonly sizes = new Map<string, { additions: number; deletions: number; changedFiles: number }>();
  /** GitHub Actions jobs' logs (`<repo>#<job id>`), as tests set them; others answer null. */
  readonly jobLogs = new Map<string, string>();
  /** The next call fails with this, once. */
  failNext: ProviderError | null = null;
  /** People's own sign-ins through the App's user authorization, in memory (contracts/github-accounts.md, "The `fake` provider"). */
  readonly people = new FakeGithubPeople();
  /** Calls as a person or the App (contracts/github-accounts.md, "Calls as a person or the App"). */
  readonly calls: FakeGithubCalls = new FakeGithubCalls(this);
  /** Writes made through `calls`, each with who made it: `app` or the person's login. */
  readonly callLog: Array<{ method: string; path: string; body: unknown; by: string }> = [];
  /**
   * How GitHub refuses a person on a repo (`<login> <owner/name>`, lower case), as tests set it:
   * `no_access` (404), `sso` (403 with `X-GitHub-SSO`).
   */
  readonly personRefusals = new Map<string, 'no_access' | 'sso'>();
  private tokens = 0;
  private commits = 0;

  constructor(@InjectEnv() private readonly env: Env) {
    if (env.API_PUBLIC_URL) this.people.authorizePage = `${env.API_PUBLIC_URL.replace(/\/+$/, '')}/v1/github/fake/authorize`;
    if (env.GITHUB_PROVIDER === 'fake' && env.GITHUB_FAKE_SEED) {
      try {
        this.seed(JSON.parse(readFileSync(env.GITHUB_FAKE_SEED, 'utf8')) as FakeSeed);
      } catch (error) {
        new Logger(FakeGithubProvider.name).warn(`GITHUB_FAKE_SEED can't be read: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  get configured(): boolean {
    return this.env.GITHUB_PROVIDER === 'fake';
  }

  async isConfigured(): Promise<boolean> {
    return this.configured;
  }

  get webhookSecret(): string {
    return this.env.GITHUB_WEBHOOK_SECRET ?? FAKE_WEBHOOK_SECRET;
  }

  // --- seeding, for tests and development -----------------------------------------------------

  addInstallation(installationId: string, login = 'acme'): void {
    this.installations.set(installationId, { installationId, account: { login, type: 'Organization' }, repositorySelection: 'selected', suspended: false });
  }

  addRepo(
    installationId: string,
    repo: string,
    options: {
      defaultBranch?: string;
      private?: boolean;
      description?: string;
      language?: string;
      languages?: Record<string, number>;
      pushedAt?: string;
      gitUrl?: string;
      files?: Record<string, string | Buffer>;
    } = {},
  ): void {
    const defaultBranch = options.defaultBranch ?? 'main';
    const files = new Map(Object.entries(options.files ?? { 'README.md': `# ${repo.split('/')[1]}\n` }));
    this.repos.set(repo.toLowerCase(), {
      id: String(1000 + this.repos.size),
      repo,
      private: options.private ?? true,
      defaultBranch,
      description: options.description ?? null,
      language: options.language ?? null,
      languages: options.languages ?? null,
      pushedAt: options.pushedAt ?? null,
      installationId,
      branches: new Map([[defaultBranch, this.commit(repo, defaultBranch, files, 0, {})]]),
      checks: new Map(),
      ...(options.gitUrl ? { gitUrl: options.gitUrl } : {}),
    });
  }

  /**
   * A branch pushed to GitHub: the default branch's files with `files` over them, `ahead` commits
   * ahead of it (1 unless said). Pushing a branch again moves it to a new commit.
   */
  pushBranch(repo: string, branch: string, options: { files?: Record<string, string | Buffer>; ahead?: number; author?: string; message?: string } = {}): FakeBranch {
    const found = this.repoOf(repo);
    const base = found.branches.get(found.defaultBranch)!;
    const files = new Map(branch === found.defaultBranch ? base.files : (found.branches.get(branch)?.files ?? base.files));
    for (const [path, content] of Object.entries(options.files ?? {})) files.set(path, content);
    const made = this.commit(found.repo, branch, files, branch === found.defaultBranch ? 0 : (options.ahead ?? 1), options);
    found.branches.set(branch, made);
    return made;
  }

  /** A pull request someone opened on GitHub. */
  addPull(repo: string, input: { title: string; head: string; base?: string; author?: string; draft?: boolean; headRepo?: string }): FakePull {
    const found = this.repoOf(repo);
    const head = found.branches.get(input.head);
    if (!head) throw notFound();
    const number = this.pulls.length + 1;
    const now = new Date().toISOString();
    const pull: FakePull = {
      number,
      url: `${this.env.GITHUB_URL}/${found.repo}/pull/${number}`,
      title: input.title,
      state: 'open',
      draft: input.draft ?? false,
      merged: false,
      mergedAt: null,
      headRef: input.head,
      headSha: head.sha,
      baseRef: input.base ?? found.defaultBranch,
      author: input.author ?? 'sam-taylor',
      createdAt: now,
      updatedAt: now,
      repo: found.repo,
      body: '',
      actingFor: '',
      ...(input.headRepo ? { headRepo: input.headRepo } : {}),
    };
    this.pulls.push(pull);
    return pull;
  }

  /** Check runs on a commit (or a branch's name, for its head). */
  setChecks(repo: string, ref: string, checks: CheckInfo[]): void {
    const found = this.repoOf(repo);
    found.checks.set(found.branches.get(ref)?.sha ?? ref, checks);
  }

  /** A GitHub Actions job's log (its check run's `jobId`). */
  setJobLog(repo: string, jobId: string, text: string): void {
    this.jobLogs.set(`${this.repoOf(repo).repo}#${jobId}`, text);
  }

  /** Installations, repos, branches, pull requests and checks from a seed (GITHUB_FAKE_SEED's shape). */
  seed(seed: FakeSeed): void {
    for (const installation of seed.installations ?? []) this.addInstallation(String(installation.id), installation.login);
    for (const repo of seed.repos ?? []) {
      const branches = repo.branches ?? {};
      const defaultBranch = repo.defaultBranch ?? 'main';
      this.addRepo(String(repo.installationId), repo.repo, {
        defaultBranch,
        private: repo.private,
        description: repo.description,
        language: repo.language,
        pushedAt: new Date().toISOString(),
        gitUrl: repo.gitUrl,
        files: branches[defaultBranch]?.files,
      });
      for (const [name, branch] of Object.entries(branches)) {
        if (name !== defaultBranch) this.pushBranch(repo.repo, name, { files: branch.files, ahead: branch.ahead, author: branch.author, message: branch.message });
      }
      for (const pull of repo.pulls ?? []) this.addPull(repo.repo, pull);
      for (const [ref, checks] of Object.entries(repo.checks ?? {})) this.setChecks(repo.repo, ref, checks);
    }
  }

  private commit(repo: string, branch: string, files: Map<string, string | Buffer>, ahead: number, options: { author?: string; message?: string }): FakeBranch {
    this.commits += 1;
    return {
      sha: sha(repo, branch, String(this.commits)),
      files,
      ahead,
      behind: 0,
      date: new Date().toISOString(),
      author: options.author ?? 'Sam Taylor',
      message: options.message ?? (ahead ? `Work on ${branch}` : 'First commit'),
    };
  }

  // --- the provider ----------------------------------------------------------------------------

  async installUrl(input: { state: string }): Promise<string> {
    return `${this.env.GITHUB_URL}/apps/otterflo-fake/installations/new?state=${encodeURIComponent(input.state)}`;
  }

  async confirmLink(input: { installationId: string; code?: string }): Promise<LinkInfo & { verifiedPerson: boolean }> {
    this.failing();
    const found = this.installations.get(input.installationId);
    if (!found) throw notFound();
    return { ...found, verifiedPerson: input.code === `fake-code:${input.installationId}` };
  }

  async gitUpstream(link: GithubLink, repo: string, access: 'read' | 'write', actingFor: ActingFor, run?: UpstreamRun): Promise<GitUpstream> {
    this.failing();
    const found = this.visible(link, repo);
    this.upstreams.push({ repo, access, actingFor: actingFor.userId, ...(run ? { run } : {}) });
    this.tokens += 1;
    return {
      url: found.gitUrl ?? `${this.env.GITHUB_URL}/${repo}.git`,
      authorization: `Bearer fake-token-${this.tokens}`,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    };
  }

  async repositories(link: GithubLink, max: number): Promise<RepoInfo[]> {
    this.failing();
    return [...this.repos.values()]
      .filter((repo) => repo.installationId === link.installationId)
      .slice(0, max)
      .map((repo) => this.info(repo))
      .sort((a, b) => a.repo.localeCompare(b.repo));
  }

  async repository(link: GithubLink, repo: string): Promise<RepoInfo> {
    this.failing();
    return this.info(this.visible(link, repo));
  }

  async languages(link: GithubLink, repo: string): Promise<Record<string, number>> {
    this.failing();
    const found = this.visible(link, repo);
    return found.languages ?? (found.language ? { [found.language]: 1 } : {});
  }

  async branchExists(link: GithubLink, repo: string, branch: string): Promise<boolean> {
    this.failing();
    return this.visible(link, repo).branches.has(branch);
  }

  async openPullFrom(link: GithubLink, repo: string, branch: string): Promise<PullInfo | null> {
    this.failing();
    this.visible(link, repo);
    // As GitHub's `head=owner:branch`: a fork's branch of the same name is another one.
    return this.pulls.find((pull) => pull.repo.toLowerCase() === repo.toLowerCase() && !pull.headRepo && pull.headRef === branch && pull.state === 'open') ?? null;
  }

  async openPull(
    link: GithubLink,
    repo: string,
    input: { title: string; head: string; base: string; body: string; draft: boolean },
    actingFor: ActingFor,
  ): Promise<PullInfo> {
    this.failing();
    const found = this.visible(link, repo);
    const head = found.branches.get(input.head);
    if (!head) throw new ProviderError(422, 'GitHub answered 422: Validation Failed');
    const number = this.pulls.length + 1;
    const now = new Date().toISOString();
    const pull: FakePull = {
      number,
      url: `${this.env.GITHUB_URL}/${found.repo}/pull/${number}`,
      title: input.title,
      state: 'open',
      draft: input.draft,
      merged: false,
      mergedAt: null,
      headRef: input.head,
      // Its branch's head, as GitHub's answer has it, so checks on that commit are its checks.
      headSha: head.sha,
      baseRef: input.base,
      author: 'otterflo-fake[bot]',
      createdAt: now,
      updatedAt: now,
      repo: found.repo,
      body: input.body,
      actingFor: actingFor.userId,
    };
    this.pulls.push(pull);
    return pull;
  }

  async checks(link: GithubLink, repo: string, ref: string): Promise<CheckInfo[]> {
    this.failing();
    const found = this.visible(link, repo);
    return found.checks.get(ref) ?? found.checks.get(found.branches.get(ref)?.sha ?? '') ?? [];
  }

  /** A job's log as set, its last 64 KiB, as the providers read it. */
  async jobLog(link: GithubLink, repo: string, jobId: string): Promise<JobLog | null> {
    const found = this.read('jobLog', link, repo);
    const text = this.jobLogs.get(`${found.repo}#${jobId}`);
    if (text === undefined) return null;
    const bytes = Buffer.from(text);
    const max = 64 * 1024;
    return { text: bytes.subarray(Math.max(0, bytes.length - max)).toString('utf8'), truncated: bytes.length > max };
  }

  async comment(link: GithubLink, repo: string, number: number, body: string, actingFor: ActingFor): Promise<void> {
    this.failing();
    this.visible(link, repo);
    this.comments.push({ repo, number, body, actingFor: actingFor.userId });
  }

  readWebhook(headers: IncomingHttpHeaders, body: Buffer): WebhookDelivery | null {
    return readGithubWebhook(this.webhookSecret, headers, body);
  }

  // --- merging (contracts/agent-swarms.md, "Asking the person": ask_to_merge) --------------------

  /** One pull request, its head as its branch is now (GitHub's follows the branch's pushes). */
  async pull(link: GithubLink, repo: string, number: number): Promise<PullState> {
    const found = this.read('pull', link, repo);
    const pull = this.pulls.find((one) => one.repo === found.repo && one.number === number);
    if (!pull) throw notFound();
    const key = `${found.repo}#${number}`;
    const size = this.sizes.get(key);
    const { repo: _repo, body: _body, actingFor: _actingFor, author, createdAt: _createdAt, updatedAt, headRepo, ...info } = pull;
    return {
      ...info,
      author,
      headRepo: headRepo ?? found.repo,
      baseRepo: found.repo,
      headSha: pull.state === 'open' ? (found.branches.get(pull.headRef)?.sha ?? pull.headSha) : pull.headSha,
      mergeableState: pull.merged ? null : mergeStateOf(this, fakePulls(this), pull).toLowerCase(),
      additions: size?.additions ?? null,
      deletions: size?.deletions ?? null,
      changedFiles: size?.changedFiles ?? null,
      updatedAt,
    };
  }

  /**
   * Merges as GitHub would: only an open pull request whose head is still `sha`, and only when it can
   * be merged now, by the first method the repo takes.
   */
  async merge(link: GithubLink, repo: string, number: number, input: { sha: string; message: string }, actingFor: ActingFor): Promise<MergeResult> {
    const method = this.mergeMethods.get(this.repos.get(repo.toLowerCase())?.repo ?? repo)?.[0] ?? 'merge';
    const answer = await this.mergeAnswer(link, repo, number, { ...input, method }, actingFor);
    return answer.status === 200 ? { merged: true, sha: answer.body.sha ?? null, message: answer.body.message } : { merged: false, sha: null, message: `GitHub answered ${answer.status}: ${answer.body.message}` };
  }

  /**
   * GitHub's answer to `PUT /repos/{repo}/pulls/{number}/merge`, as its REST API gives it: 200 when
   * merged; 405 when the repo doesn't take `method` (GitHub's default is merge), or the pull request
   * can't be merged now; 409 when its head moved past `sha`.
   */
  async mergeAnswer(
    link: GithubLink,
    repo: string,
    number: number,
    input: { sha: string; message: string; method?: FakeMergeMethod },
    actingFor: ActingFor,
  ): Promise<{ status: 200 | 405 | 409; body: { sha?: string; merged?: boolean; message: string } }> {
    this.failing();
    const now = await this.pull(link, repo, number);
    const pull = this.pulls.find((one) => one.repo.toLowerCase() === repo.toLowerCase() && one.number === number)!;
    const method = input.method ?? 'merge';
    if (!(this.mergeMethods.get(pull.repo) ?? ['merge', 'squash', 'rebase']).includes(method)) return { status: 405, body: { message: METHOD_NOT_TAKEN[method] } };
    if (now.merged || now.state !== 'open') return { status: 405, body: { message: 'Pull Request is not mergeable' } };
    if (now.headSha !== input.sha) return { status: 409, body: { message: 'Head branch was modified. Review and try the merge again.' } };
    if (now.mergeableState === 'blocked' || now.mergeableState === 'dirty' || now.mergeableState === 'draft') return { status: 405, body: { message: 'Pull Request is not mergeable' } };
    pull.state = 'closed';
    pull.merged = true;
    pull.mergedAt = new Date().toISOString();
    this.merges.push({ repo: pull.repo, number, sha: input.sha, message: input.message, method, actingFor: actingFor.userId });
    return { status: 200, body: { sha: sha(pull.repo, 'merge', String(number)), merged: true, message: 'Pull Request successfully merged' } };
  }

  // --- reads (contracts/github.md, "Reads") ------------------------------------------------------

  async commitOf(link: GithubLink, repo: string, ref: string): Promise<string> {
    return this.at(this.read('commitOf', link, repo), ref).sha;
  }

  async branches(link: GithubLink, repo: string, max: number): Promise<BranchInfo[]> {
    const found = this.read('branches', link, repo);
    return [...found.branches].slice(0, max).map(([name, branch]) => ({ name, sha: branch.sha }));
  }

  async listPulls(link: GithubLink, repo: string, state: 'open' | 'closed' | 'all', max: number): Promise<PullDetails[]> {
    const found = this.read('listPulls', link, repo);
    return this.pulls
      .filter((pull) => pull.repo === found.repo && (state === 'all' || pull.state === state))
      .sort((a, b) => b.number - a.number)
      .slice(0, max)
      .map((pull) => {
        const { repo: _repo, body: _body, actingFor: _actingFor, ...listed } = pull;
        // Its head is where its branch is now: GitHub's follows the branch's pushes.
        return { ...listed, headSha: headOf(this, pull), headRepo: pull.headRepo ?? found.repo, baseRepo: found.repo };
      });
  }

  async folder(link: GithubLink, repo: string, commit: string, path: string): Promise<FolderEntryInfo[]> {
    const branch = this.at(this.read('folder', link, repo), commit);
    if (path && branch.files.has(path)) throw new ProviderError(404, `${path} is a file, not a folder.`);
    const prefix = path ? `${path}/` : '';
    const entries = new Map<string, FolderEntryInfo>();
    for (const [file, content] of branch.files) {
      if (!file.startsWith(prefix)) continue;
      const [name, ...rest] = file.slice(prefix.length).split('/');
      if (!name || entries.has(name)) continue;
      entries.set(name, rest.length ? { name, path: `${prefix}${name}`, kind: 'folder', size: null } : { name, path: file, kind: 'file', size: Buffer.byteLength(content) });
    }
    if (path && !entries.size) throw notFound();
    return [...entries.values()];
  }

  async lastCommit(link: GithubLink, repo: string, commit: string): Promise<CommitInfo | null> {
    const branch = this.at(this.read('lastCommit', link, repo), commit);
    return { sha: branch.sha, message: branch.message, author: branch.author, date: branch.date };
  }

  async file(link: GithubLink, repo: string, commit: string, path: string, maxBytes: number): Promise<FileBytes> {
    const branch = this.at(this.read('file', link, repo), commit);
    const content = branch.files.get(path);
    if (content === undefined) {
      if ([...branch.files.keys()].some((file) => file.startsWith(`${path}/`))) throw new ProviderError(404, `${path} is a folder, not a file.`);
      throw notFound();
    }
    const bytes = Buffer.from(content);
    return { size: bytes.length, bytes: bytes.subarray(0, maxBytes), truncated: bytes.length > maxBytes };
  }

  async compare(link: GithubLink, repo: string, base: string, head: string): Promise<CompareInfo> {
    const found = this.read('compare', link, repo);
    const from = this.at(found, base);
    const to = this.at(found, head);
    const files: CompareInfo['files'] = [];
    for (const [path, content] of to.files) {
      const before = from.files.get(path);
      if (before === undefined) files.push({ path, status: 'added', patch: fakePatch('', String(content)) });
      else if (String(before) !== String(content)) files.push({ path, status: 'modified', patch: fakePatch(String(before), String(content)) });
    }
    for (const path of from.files.keys()) if (!to.files.has(path)) files.push({ path, status: 'removed', patch: null });
    const same = from.sha === to.sha;
    return { aheadBy: same ? 0 : to.ahead, behindBy: same ? 0 : from.ahead, files };
  }

  // --- helpers ---------------------------------------------------------------------------------

  private info(repo: FakeRepo): RepoInfo {
    return { id: repo.id, repo: repo.repo, private: repo.private, defaultBranch: repo.defaultBranch, description: repo.description, language: repo.language, pushedAt: repo.pushedAt };
  }

  private read(call: string, link: GithubLink, repo: string): FakeRepo {
    this.failing();
    this.reads.push(`${call} ${repo}`);
    return this.visible(link, repo);
  }

  /** The branch a name or a commit is. */
  private at(repo: FakeRepo, ref: string): FakeBranch {
    const named = repo.branches.get(ref);
    if (named) return named;
    for (const branch of repo.branches.values()) if (branch.sha === ref) return branch;
    throw notFound();
  }

  private failing(): void {
    const failure = this.failNext;
    this.failNext = null;
    if (failure) throw failure;
  }

  private repoOf(repo: string): FakeRepo {
    const found = this.repos.get(repo.toLowerCase());
    if (!found) throw notFound();
    return found;
  }

  /** The repo, when the installation can see it. */
  private visible(link: GithubLink, repo: string): FakeRepo {
    const found = this.repoOf(repo);
    if (found.installationId !== link.installationId) throw notFound();
    return found;
  }
}

/**
 * GitHub's user authorization of the App, in memory: people (by login), codes bound to their PKCE
 * challenge, access tokens (`ghu_fake…`, 8 hours) and refresh tokens (`ghr_fake…`, 6 months) that
 * rotate, and the tokens revoked. Tests read `revoked` (a token alone, never a grant) and may
 * shorten the lifetimes or turn expiry off.
 */
export class FakeGithubPeople implements GithubUserOAuth {
  readonly users = new Map<string, GithubUserProfile>();
  readonly codes = new Map<string, { login: string; challenge: string; redirectUri: string }>();
  readonly accessTokens = new Map<string, { login: string; expiresAt: number; revoked: boolean }>();
  readonly refreshTokens = new Map<string, { login: string; expiresAt: number; used: boolean }>();
  /** Access tokens revoked one by one (`DELETE /applications/:client_id/token`). */
  readonly revoked: string[] = [];
  /** Exchanges and refreshes made, for tests that count them. */
  readonly exchanges: string[] = [];
  readonly refreshes: string[] = [];
  /** The App's user tokens expire (User-to-server token expiration opted in). */
  expiring = true;
  accessSeconds = 8 * 3600;
  refreshSeconds = 182 * 24 * 3600;
  /** The next refresh is refused (`bad_refresh_token`), once. */
  refuseNextRefresh = false;
  /** The fake's authorize page: the API's own `/v1/github/fake/authorize` (set by the provider). */
  authorizePage: string | null = null;
  private serial = 0;

  /** A GitHub person, made the first time a login is named. */
  person(login: string, name?: string | null): GithubUserProfile {
    const key = login.toLowerCase();
    let found = this.users.get(key);
    if (!found) {
      found = { id: String(70_000 + this.users.size), login, name: name ?? null, avatarUrl: null };
      this.users.set(key, found);
    }
    return found;
  }

  /** The person authorized the App on GitHub's page: a code for the callback. */
  authorize(input: { login: string; challenge: string; redirectUri: string }): string {
    this.person(input.login);
    const code = `fake-person-code-${++this.serial}-${randomPart()}`;
    this.codes.set(code, { login: input.login, challenge: input.challenge, redirectUri: input.redirectUri });
    return code;
  }

  authorizeUrl(input: { state: string; challenge: string; redirectUri: string; login?: string }): string {
    const params = new URLSearchParams({ state: input.state, code_challenge: input.challenge, redirect_uri: input.redirectUri, login: input.login ?? 'alexmorgan' });
    return `${this.authorizePage ?? 'http://github.fake.invalid/login/oauth/authorize'}?${params.toString()}`;
  }

  async exchange(input: { code: string; verifier: string; redirectUri: string }): Promise<GithubUserTokens> {
    const found = this.codes.get(input.code);
    this.codes.delete(input.code);
    if (!found || found.redirectUri !== input.redirectUri || found.challenge !== s256(input.verifier)) throw new ProviderError(400, 'bad_verification_code');
    this.exchanges.push(found.login);
    return this.issue(found.login);
  }

  async refresh(refreshToken: string): Promise<GithubUserTokens> {
    const found = this.refreshTokens.get(refreshToken);
    const refuse = this.refuseNextRefresh;
    this.refuseNextRefresh = false;
    if (refuse || !found || found.used || found.expiresAt <= Date.now()) throw new ProviderError(400, 'bad_refresh_token');
    found.used = true;
    this.refreshes.push(found.login);
    return this.issue(found.login);
  }

  async user(accessToken: string): Promise<GithubUserProfile> {
    const login = this.loginOf(accessToken);
    if (!login) throw new ProviderError(401, 'GitHub answered 401: Bad credentials');
    return this.person(login);
  }

  async revoke(accessToken: string): Promise<void> {
    const found = this.accessTokens.get(accessToken);
    if (found) found.revoked = true;
    this.revoked.push(accessToken);
  }

  /** The person removed the App from their authorized apps: every token of theirs ends. */
  revokeAll(login: string): void {
    for (const token of this.accessTokens.values()) if (token.login.toLowerCase() === login.toLowerCase()) token.revoked = true;
    for (const token of this.refreshTokens.values()) if (token.login.toLowerCase() === login.toLowerCase()) token.used = true;
  }

  /** Ends an access token's life now, as 8 hours passing would. */
  expire(accessToken: string): void {
    const found = this.accessTokens.get(accessToken);
    if (found) found.expiresAt = Date.now() - 1;
  }

  /** The login a live access token is for, or null. */
  loginOf(accessToken: string): string | null {
    const found = this.accessTokens.get(accessToken);
    return found && !found.revoked && found.expiresAt > Date.now() ? found.login : null;
  }

  private issue(login: string): GithubUserTokens {
    const accessToken = `ghu_fake${++this.serial}${randomPart()}`;
    const now = Date.now();
    if (!this.expiring) {
      this.accessTokens.set(accessToken, { login, expiresAt: Number.MAX_SAFE_INTEGER, revoked: false });
      return { accessToken, refreshToken: null, accessExpiresAt: null, refreshExpiresAt: null };
    }
    const refreshToken = `ghr_fake${this.serial}${randomPart()}`;
    this.accessTokens.set(accessToken, { login, expiresAt: now + this.accessSeconds * 1000, revoked: false });
    this.refreshTokens.set(refreshToken, { login, expiresAt: now + this.refreshSeconds * 1000, used: false });
    return { accessToken, refreshToken, accessExpiresAt: new Date(now + this.accessSeconds * 1000), refreshExpiresAt: new Date(now + this.refreshSeconds * 1000) };
  }
}

const randomPart = () => createHash('sha256').update(`${Date.now()}:${Math.random()}`).digest('hex').slice(0, 20);

/**
 * The fake provider's GithubCalls: the pull request page's route table (lib/fake-github-api.ts,
 * stream R's), then the few routes the people's sign-in needs here (`GET /user`, a comment on an
 * issue or pull request); each write recorded in `callLog` with `by: "app"` or the person's login.
 * A person's token must be live (`401` otherwise), and `personRefusals` makes GitHub refuse them.
 */
export class FakeGithubCalls extends ProviderCalls {
  constructor(private readonly github: FakeGithubProvider) {
    super();
  }

  protected async sendAsApp(link: GithubLink, request: RawGithubRequest): Promise<RawGithubAnswer> {
    return this.route(link, { kind: 'app', userId: null, name: 'Otterflo', attribution: null, runId: null }, request);
  }

  protected async sendAsPerson(link: GithubLink, actor: PersonActor, credential: PersonCredential, request: RawGithubRequest): Promise<RawGithubAnswer> {
    if (credential.kind !== 'token') throw new ProviderError(500, 'A fake call as a person needs their token.');
    const login = this.github.people.loginOf(credential.token);
    if (!login) return answer(401, { message: 'Bad credentials' });
    return this.route(link, { ...actor, login }, request);
  }

  /** One call to the fake GitHub as the actor (Otterflo Cloud's fake passes its people's calls here too). */
  async route(link: GithubLink, actor: GithubActor, request: RawGithubRequest): Promise<RawGithubAnswer> {
    const by = actor.kind === 'person' ? actor.login : 'app';
    const repo = request.repo ?? repoOfPath(request.path);
    if (actor.kind === 'person' && repo) {
      const refusal = this.github.personRefusals.get(`${actor.login} ${repo}`.toLowerCase());
      if (refusal === 'sso') {
        const org = repo.split('/')[0]!;
        return answer(403, { message: `Resource protected by organization SAML enforcement. You must grant your OAuth token access to this organization.` }, {
          'x-github-sso': `required; url=https://github.com/orgs/${org}/sso?authorization_request=fake`,
        });
      }
      if (refusal === 'no_access') return answer(404, { message: 'Not Found' });
    }
    const [path, search] = request.path.split('?') as [string, string | undefined];
    const githubRequest: GithubRequest = {
      method: request.method,
      path,
      ...(search ? { query: Object.fromEntries(new URLSearchParams(search)) } : {}),
      ...(request.body !== undefined ? { body: request.body } : {}),
      permissions: request.permissions,
      ...(request.etag ? { etag: request.etag } : {}),
    };
    const handled = handleFakeRoute(this.github, actor, githubRequest);
    const found: { status: number; body: unknown; headers?: Record<string, string> } = handled ?? this.ownRoute(link, actor, githubRequest);
    if (request.method !== 'GET' && found.status < 400) this.github.callLog.push({ method: request.method, path: request.path, body: request.body ?? null, by });
    return answer(found.status, found.body, found.headers ?? {});
  }

  private ownRoute(link: GithubLink, actor: GithubActor, request: GithubRequest): { status: number; body: unknown } {
    if (request.method === 'GET' && request.path === '/user') {
      if (actor.kind !== 'person') return { status: 403, body: { message: 'Resource not accessible by integration' } };
      const user = this.github.people.person(actor.login);
      return { status: 200, body: { id: Number(user.id), login: user.login, name: user.name, avatar_url: user.avatarUrl } };
    }
    const comment = /^\/repos\/([^/]+)\/([^/]+)\/issues\/([1-9][0-9]{0,9})\/comments$/.exec(request.path);
    if (comment && request.method === 'POST') {
      const repo = `${decodeURIComponent(comment[1]!)}/${decodeURIComponent(comment[2]!)}`;
      const found = this.github.repos.get(repo.toLowerCase());
      if (!found || found.installationId !== link.installationId) return { status: 404, body: { message: 'Not Found' } };
      const body = String((request.body as { body?: unknown } | undefined)?.body ?? '');
      this.github.comments.push({ repo: found.repo, number: Number(comment[3]), body, actingFor: actor.kind === 'person' ? actor.userId : (actor.userId ?? '') });
      const login = actor.kind === 'person' ? actor.login : 'otterflo[bot]';
      return { status: 201, body: { id: this.github.comments.length, body, user: { login } } };
    }
    return { status: 404, body: { message: 'Not Found', documentation_url: 'https://docs.github.com/rest' } };
  }
}

const answer = (status: number, body: unknown, headers: Record<string, string> = {}): RawGithubAnswer => {
  const all = new Headers({ 'content-type': 'application/json', ...headers });
  return { status, headers: { get: (name: string) => all.get(name) }, text: body === undefined ? '' : JSON.stringify(body) };
};

/** A unified diff of two texts, line by line in place: enough for the fake's compares. */
function fakePatch(before: string, after: string): string {
  const old = before ? before.replace(/\n$/, '').split('\n') : [];
  const now = after.replace(/\n$/, '').split('\n');
  const lines: string[] = [];
  for (let index = 0; index < Math.max(old.length, now.length); index += 1) {
    if (old[index] === now[index]) lines.push(` ${now[index]}`);
    else {
      if (old[index] !== undefined) lines.push(`-${old[index]}`);
      if (now[index] !== undefined) lines.push(`+${now[index]}`);
    }
  }
  return `@@ -${old.length ? 1 : 0},${old.length} +1,${now.length} @@\n${lines.join('\n')}`;
}
