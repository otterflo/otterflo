// The seam between Otterflo and whatever talks to GitHub for it (contracts/github.md,
// "Providers"). Three things go through it: (a) how the runner's git proxy reaches upstream,
// (b) GitHub's REST calls, (c) webhook intake. `direct` is this server's own GitHub App
// (self-hosting); `cloud` is Otterflo's App through Otterflo Cloud (contracts/cloud-services.md,
// "GitHub"); `fake` is in memory, for tests and development. Framework-free.
import type { IncomingHttpHeaders } from 'node:http';
import type { AppError } from '../../common/lib/errors.js';
import type { RequestedBy } from '../../plugins/lib/connect-client.js';

export const GITHUB_PROVIDERS = ['direct', 'cloud', 'fake'] as const;
export type GithubProviderId = (typeof GITHUB_PROVIDERS)[number];

/** What `GITHUB_PROVIDER` may say: a provider, or `auto` (the default). */
export const GITHUB_PROVIDER_SETTINGS = ['auto', 'direct', 'cloud', 'fake'] as const;

/**
 * The provider `GITHUB_PROVIDER` names (contracts/github.md, "Providers"). `auto`: `direct` when
 * this server has a GitHub App of its own (`GITHUB_APP_ID`), else `cloud` (on while the server is
 * linked to Otterflo Cloud with `github` on), else, with `OTTERFLO_CLOUD=off`, `direct`, which is
 * off without an App.
 */
export function resolveGithubProvider(env: { GITHUB_PROVIDER?: string; GITHUB_APP_ID?: string; OTTERFLO_CLOUD?: string }): GithubProviderId {
  const setting = env.GITHUB_PROVIDER ?? 'auto';
  if (setting === 'direct' || setting === 'cloud' || setting === 'fake') return setting;
  if (env.GITHUB_APP_ID) return 'direct';
  return env.OTTERFLO_CLOUD === 'off' ? 'direct' : 'cloud';
}

/** Nest's injection token for the configured provider. */
export const GITHUB_PROVIDER = Symbol('GITHUB_PROVIDER');

/**
 * Who pushes, pull requests and comments show as on GitHub:
 * - `app`: the provider's App, as its bot (`<slug>[bot]`): installation tokens.
 * - `person`: the person whose connection serves the call: user-to-server tokens.
 * Commits are authored as "<agent> for <person>" either way.
 */
export type ActsAs = 'app' | 'person';

/** A workspace's link to GitHub through a provider: its installation of the provider's App. */
export interface GithubLink {
  /** GitHub's id of the installation. */
  installationId: string;
  workspaceId: string;
}

/** Who a call acts for: the run's person (a person-acting provider uses their connection). */
export interface ActingFor {
  userId: string;
}

export interface LinkInfo {
  installationId: string;
  account: { login: string; type: string };
  repositorySelection: string;
  suspended: boolean;
}

export interface RepoInfo {
  id: string;
  repo: string;
  private: boolean;
  defaultBranch: string;
  /** For the repo picker (contracts/github.md, "REST"): null or absent when GitHub doesn't say. */
  description?: string | null;
  language?: string | null;
  pushedAt?: string | null;
}

export interface PullInfo {
  number: number;
  url: string;
  title: string;
  state: 'open' | 'closed';
  draft: boolean;
  merged: boolean;
  mergedAt: string | null;
  headRef: string;
  headSha: string;
  baseRef: string;
}

/**
 * One pull request with what merging it needs (contracts/agent-swarms.md, "Asking the person":
 * `ask_to_merge`): GitHub's `mergeable_state` (`clean`, `unstable` and `has_hooks` merge; `blocked`
 * by a required check or review, `behind`, `dirty` with conflicts and `draft` don't now; `unknown`
 * while GitHub works it out) and its size.
 */
export interface PullState extends PullInfo {
  mergeableState: string | null;
  /** Its author's GitHub login, or null. */
  author: string | null;
  /** The repos of its head and base (`owner/name`): another head repo is a fork's; null when GitHub doesn't say (a deleted fork). */
  headRepo: string | null;
  baseRepo: string | null;
  additions: number | null;
  deletions: number | null;
  changedFiles: number | null;
  /** When it last changed there (ISO 8601): a push to it, a comment, a review. Null when GitHub doesn't say. */
  updatedAt?: string | null;
}

/** How a merge went: GitHub refuses one whose head moved past `sha` (409) or that it can't merge now (405). */
export interface MergeResult {
  merged: boolean;
  /** The merge commit. */
  sha: string | null;
  message: string;
}

/** A pull request's merge as the App (contracts/agent-swarms.md, "Asking the person"): optional on a provider. */
export interface GithubMerges {
  /** With `spare`, for a read nobody waits for: refused (429) once much of the installation's rate limit is used up. */
  pull(link: GithubLink, repo: string, number: number, options?: { spare?: boolean }): Promise<PullState>;
  merge(link: GithubLink, repo: string, number: number, input: { sha: string; message: string }, actingFor: ActingFor): Promise<MergeResult>;
}

/** The provider's merges, when it has them. */
export function mergesOf(provider: GithubProvider): GithubMerges | null {
  const candidate = provider as Partial<GithubMerges>;
  return typeof candidate.pull === 'function' && typeof candidate.merge === 'function' ? (candidate as GithubMerges) : null;
}

export interface CheckInfo {
  name: string;
  status: string;
  conclusion: string | null;
  url: string | null;
  /** When it completed (ISO 8601), if it has. */
  completedAt?: string | null;
  /** Its output's title and summary, from outside Otterflo: at most 400 characters. */
  summary?: string | null;
  /**
   * Where GitHub keeps it (contracts/github.md, "Reads", Check): a check run, or a commit status
   * read as a check. Absent: a check run.
   */
  source?: 'check_run' | 'status';
  /** A check run GitHub Actions made: its job's id (the check run's own), whose log can be read. Else null or absent. */
  jobId?: string | null;
}

/** The end of a GitHub Actions job's log, as read (contracts/github.md, "Logs of failing checks"). */
export interface JobLog {
  /** The log's last bytes, as GitHub keeps them (secrets masked as GitHub masks them). */
  text: string;
  /** The log was longer than `text`. */
  truncated: boolean;
}

// --- reads (contracts/github.md, "Reads") ---------------------------------------------------------

export interface BranchInfo {
  name: string;
  sha: string;
}

/** A pull request as the repo's list has it. */
export interface PullDetails extends PullInfo {
  /** Its author's GitHub login, or null. */
  author: string | null;
  /** The repos of its head and its base, as GitHub calls them now (`fromFork`); the head's null when a fork is gone. */
  headRepo?: string | null;
  baseRepo?: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

/** One entry of a folder at a commit. */
export interface FolderEntryInfo {
  name: string;
  /** From the repo's top. */
  path: string;
  kind: 'folder' | 'file';
  /** Bytes; null for a folder or a submodule. */
  size: number | null;
}

export interface CommitInfo {
  sha: string;
  message: string;
  author: string;
  date: string;
}

export interface CompareInfo {
  /** Commits `head` has that `base` doesn't, and the reverse. */
  aheadBy: number;
  behindBy: number;
  /** What changed from where `head` left `base` (at most 300 files, as GitHub lists them). */
  files: Array<{ path: string; status: 'added' | 'modified' | 'removed' | 'renamed'; patch: string | null }>;
}

/** A file's first bytes at a ref. */
export interface FileBytes {
  size: number;
  bytes: Buffer;
  /** `bytes` holds less than the whole file. */
  truncated: boolean;
}

/**
 * The reads' REST fallback (contracts/github.md, "Reads"), for when no runner's mirror answers.
 * Optional on a provider: one without them leaves the reads to mirrors.
 * Every call throws ProviderError: 404 when the repo, ref or path isn't there.
 */
export interface GithubReads {
  /** The commit a branch, tag or sha is at. */
  commitOf(link: GithubLink, repo: string, ref: string): Promise<string>;
  branches(link: GithubLink, repo: string, max: number): Promise<BranchInfo[]>;
  /**
   * With `now`, as GitHub has them now: a kept answer only when GitHub says it still holds (its
   * ETag), and an error when GitHub can't be asked, where the other reads fall back on what is kept.
   */
  listPulls(link: GithubLink, repo: string, state: 'open' | 'closed' | 'all', max: number, options?: { now?: boolean }): Promise<PullDetails[]>;
  /** One folder's entries at a commit. Throws 404 for a path that isn't a folder there. */
  folder(link: GithubLink, repo: string, sha: string, path: string): Promise<FolderEntryInfo[]>;
  /** The newest commit at or before `sha` that changed `path` ("" for any). */
  lastCommit(link: GithubLink, repo: string, sha: string, path: string): Promise<CommitInfo | null>;
  /** A file's first `maxBytes`. Throws 404 for a path that isn't a file there. */
  file(link: GithubLink, repo: string, sha: string, path: string, maxBytes: number): Promise<FileBytes>;
  compare(link: GithubLink, repo: string, base: string, head: string): Promise<CompareInfo>;
}

/** The provider's reads, when it has them. */
export function readsOf(provider: GithubProvider): GithubReads | null {
  const candidate = provider as Partial<GithubReads>;
  return typeof candidate.commitOf === 'function' &&
    typeof candidate.branches === 'function' &&
    typeof candidate.listPulls === 'function' &&
    typeof candidate.folder === 'function' &&
    typeof candidate.lastCommit === 'function' &&
    typeof candidate.file === 'function' &&
    typeof candidate.compare === 'function'
    ? (candidate as GithubReads)
    : null;
}

/**
 * (a) Where the runner's git proxy fetches from and pushes to, and the one header it adds on the
 * way out. Direct: GitHub, with an installation token for that repo alone, as Basic auth. Cloud:
 * Otterflo Cloud's git proxy, with a git token for this run, repo and branch (`ofcg_…`), so
 * GitHub tokens never leave the cloud (hosted: GitHub itself, as direct).
 */
export interface GitUpstream {
  url: string;
  /** The `Authorization` header's value for `url`. Never logged, never stored. */
  authorization: string;
  /** When it stops working (ISO 8601): the runner asks again before then. */
  expiresAt: string;
}

/** (c) A webhook delivery the provider vouched for, in GitHub's own shape. */
export interface WebhookDelivery {
  /** Unique per delivery: duplicates are ignored. */
  deliveryId: string;
  /** GitHub's event name: `pull_request`, `issue_comment`, `check_suite`, … */
  event: string;
  payload: Record<string, unknown>;
}

/** The run a git upstream is for: a write pushes only its branch (the cloud's fence). A mirror's read has none. */
export interface UpstreamRun {
  runId: string;
  branch: string;
}

export interface GithubProvider {
  readonly id: GithubProviderId;
  readonly actsAs: ActsAs;
  /**
   * It can serve workspaces now: its settings are there (direct, fake), or the server is linked to
   * Otterflo Cloud with `github` on (cloud).
   */
  isConfigured(): Promise<boolean>;

  // --- linking a workspace --------------------------------------------------------------------
  /**
   * Where an owner or admin goes to link the workspace; `state` comes back with them, to
   * `GET /v1/github/setup`. Async: the cloud makes an install session first.
   */
  /** `requestedBy`: who asked (the signed-in person), named on Otterflo Cloud's confirmation page; others ignore it. */
  installUrl(input: { state: string; workspaceId: string; requestedBy?: RequestedBy }): Promise<string>;
  /**
   * What came back from that page, checked: the person (`code`, when the provider proves who
   * installed it; the cloud's `cloudSession`, which says so) can open the installation, and what
   * it is. Throws ProviderError otherwise.
   */
  confirmLink(input: { installationId: string; workspaceId: string; code?: string; cloudSession?: string }): Promise<LinkInfo & { verifiedPerson: boolean }>;
  /**
   * The workspace let go of its link, or this server refused an install the provider had bound
   * already: the cloud unbinds the installation, so another workspace may install it. Optional.
   */
  forget?(link: GithubLink): Promise<void>;

  // --- (a) git ---------------------------------------------------------------------------------
  gitUpstream(link: GithubLink, repo: string, access: 'read' | 'write', actingFor: ActingFor, run?: UpstreamRun): Promise<GitUpstream>;

  // --- (b) REST --------------------------------------------------------------------------------
  repositories(link: GithubLink, max: number): Promise<RepoInfo[]>;
  repository(link: GithubLink, repo: string): Promise<RepoInfo>;
  /** Bytes of code per language (`GET /repos/{repo}/languages`), where the provider serves it ("Repo info"). */
  languages?(link: GithubLink, repo: string): Promise<Record<string, number>>;
  branchExists(link: GithubLink, repo: string, branch: string): Promise<boolean>;
  openPullFrom(link: GithubLink, repo: string, branch: string): Promise<PullInfo | null>;
  openPull(link: GithubLink, repo: string, input: { title: string; head: string; base: string; body: string; draft: boolean }, actingFor: ActingFor): Promise<PullInfo>;
  /** The check runs and the commit statuses on a commit, as one list ("Reads", Check). */
  checks(link: GithubLink, repo: string, ref: string): Promise<CheckInfo[]>;
  /**
   * The end of a GitHub Actions job's log (`GET /repos/{repo}/actions/jobs/{job_id}/logs`, with
   * `actions: read`), or null when it can't be read (the permission not granted yet, the log gone).
   * Optional on a provider.
   */
  jobLog?(link: GithubLink, repo: string, jobId: string): Promise<JobLog | null>;
  comment(link: GithubLink, repo: string, number: number, body: string, actingFor: ActingFor): Promise<void>;

  // --- (c) webhooks ----------------------------------------------------------------------------
  /** The delivery, when the request is signed as the provider signs; null when it isn't. */
  readWebhook(headers: IncomingHttpHeaders, body: Buffer): WebhookDelivery | null;
}

/** What else a refusal said, for callers that word it themselves (the repo page's list). */
export interface ProviderErrorDetail {
  /** Otterflo Cloud's code and reason: `missing_capability` and `permission_not_granted`, `unavailable` and `installation_forbidden`. */
  code?: string;
  reason?: string;
  /** How long GitHub, or the cloud, said to wait (`Retry-After`). */
  retryAfterSeconds?: number;
  /** GitHub's `x-ratelimit-remaining`, as it said it. */
  rateRemaining?: string;
  /** When GitHub's limit resets (ms), from `x-ratelimit-reset`. */
  resetAt?: number;
  /** A GraphQL error's type: `FORBIDDEN`, `RATE_LIMITED`. */
  graphqlType?: string;
  /** GitHub's GraphQL errors, as it wrote them (at most 20): what refused, where. */
  graphqlErrors?: Array<{ type?: string; message?: string; path?: Array<string | number> }>;
  /** The GraphQL operation GitHub refused (`RepoPullRequests`), for error reports. */
  operation?: string;
  /** Otterflo Cloud's `Otterflo-Request-Id`, to find the same refusal on its side. */
  requestId?: string;
}

/** A provider's call failed: `status` 0 when it couldn't be reached, else the HTTP status. */
export class ProviderError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The API's answer for it, when the provider knows better than the caller's words (Otterflo Cloud's refusals). */
    readonly problem: AppError | null = null,
    readonly detail: ProviderErrorDetail = {},
  ) {
    super(message);
  }

  /** Worth trying again later. */
  get transient(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }

  /**
   * What an error report carries beside the message, which holds GitHub's own words (error-reports;
   * contracts/product-api.md, "Error tracking"): scalars only, GitHub's GraphQL errors one per line.
   */
  reportFacts(): Record<string, unknown> {
    const { graphqlErrors, graphqlType, code, reason, requestId, ...rest } = this.detail;
    const first = graphqlErrors?.[0];
    return {
      githubStatus: this.status,
      problemCode: this.problem?.code ?? null,
      ...rest,
      ...(code ? { cloudCode: code } : {}),
      ...(reason ? { cloudReason: reason } : {}),
      ...(requestId ? { cloudRequestId: requestId } : {}),
      ...(graphqlType ? { githubErrorType: graphqlType } : {}),
      ...(first?.path ? { githubErrorPath: first.path } : {}),
      ...(graphqlErrors?.length
        ? { githubErrors: graphqlErrors.map((error) => `${error.type ?? 'error'}${error.path ? ` at ${error.path.join('.')}` : ''}: ${error.message ?? ''}`).join('\n') }
        : {}),
    };
  }
}

/** The header GitHub's own clients send for a token, as `git` over HTTPS expects it. */
export function basicTokenAuthorization(token: string): string {
  return `Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
}

/** A GitHub pull request, as providers' REST answers have it. */
export function pullFromGithub(pull: {
  number: number;
  html_url: string;
  title: string;
  state: 'open' | 'closed';
  draft?: boolean;
  merged?: boolean;
  merged_at: string | null;
  head: { ref: string; sha: string };
  base: { ref: string };
}): PullInfo {
  return {
    number: pull.number,
    url: pull.html_url,
    title: pull.title,
    state: pull.state,
    draft: !!pull.draft,
    merged: !!pull.merged || !!pull.merged_at,
    mergedAt: pull.merged_at,
    headRef: pull.head.ref,
    headSha: pull.head.sha,
    baseRef: pull.base.ref,
  };
}

/** A pull request in GitHub's list of a repo's pull requests. */
export function pullDetailsFromGithub(
  pull: Parameters<typeof pullFromGithub>[0] & {
    user?: { login?: string } | null;
    head: { repo?: { full_name?: string } | null };
    base: { repo?: { full_name?: string } | null };
    created_at?: string | null;
    updated_at?: string | null;
  },
): PullDetails {
  return {
    ...pullFromGithub(pull),
    author: pull.user?.login ?? null,
    headRepo: pull.head.repo?.full_name ?? null,
    baseRepo: pull.base.repo?.full_name ?? null,
    createdAt: pull.created_at ?? null,
    updatedAt: pull.updated_at ?? null,
  };
}

/** At most this many characters of a check's output reach Otterflo (contracts/github.md, "Reads"). */
export const CHECK_SUMMARY_CHARS = 400;

/** GitHub Actions' app, whose check runs are jobs with logs. */
export const ACTIONS_APP_SLUG = 'github-actions';

const cutSummary = (text: string): string | null => (text ? (text.length > CHECK_SUMMARY_CHARS ? `${text.slice(0, CHECK_SUMMARY_CHARS - 1)}…` : text) : null);

/** A check run as GitHub's REST answers it (and as `check_run` webhooks carry it). */
export function checkFromGithub(run: {
  id?: number | string | null;
  name: string;
  status: string;
  conclusion: string | null;
  html_url: string | null;
  completed_at?: string | null;
  output?: { title?: string | null; summary?: string | null } | null;
  app?: { slug?: string | null } | null;
}): CheckInfo {
  const text = [run.output?.title, run.output?.summary]
    .map((part) => (typeof part === 'string' ? part.trim() : ''))
    .filter(Boolean)
    .join('\n');
  const id = run.id === undefined || run.id === null ? null : String(run.id);
  return {
    name: run.name,
    status: run.status,
    conclusion: run.conclusion,
    url: run.html_url,
    completedAt: run.completed_at ?? null,
    summary: cutSummary(text),
    source: 'check_run',
    // An Actions check run is its job: the same id (contracts/github.md, "Logs of failing checks").
    jobId: run.app?.slug === ACTIONS_APP_SLUG && id && /^[1-9][0-9]{0,18}$/.test(id) ? id : null,
  };
}

/**
 * A commit status (`GET /repos/{repo}/commits/{ref}/status`'s `statuses`, or a `status` webhook)
 * read as a check (contracts/github.md, "Reads", Check): its context is the name; `pending` is
 * `in_progress`; `success` passes; `failure` and `error` read as the conclusion `failure`.
 */
export function statusFromGithub(status: {
  context: string;
  state: string;
  target_url?: string | null;
  description?: string | null;
  updated_at?: string | null;
}): CheckInfo {
  const pending = status.state === 'pending';
  const conclusion = pending ? null : status.state === 'success' ? 'success' : status.state === 'failure' || status.state === 'error' ? 'failure' : status.state;
  return {
    name: status.context,
    status: pending ? 'in_progress' : 'completed',
    conclusion,
    url: status.target_url ?? null,
    completedAt: pending ? null : (status.updated_at ?? null),
    summary: cutSummary(typeof status.description === 'string' ? status.description.trim() : ''),
    source: 'status',
    jobId: null,
  };
}
