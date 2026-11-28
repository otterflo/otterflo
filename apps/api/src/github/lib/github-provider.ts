// The seam between Otterflo and whatever talks to GitHub for it (contracts/github.md,
// "Providers"). Three things go through it: (a) how the runner's git proxy reaches upstream,
// (b) GitHub's REST calls, (c) webhook intake. `direct` is our own GitHub App (self-hosting);
// `fake` is in memory, for tests and development; `primaryapi` is a placeholder for PrimaryAPI's
// GitHub connection, which acts as the person who connected. Framework-free.
import type { IncomingHttpHeaders } from 'node:http';

export const GITHUB_PROVIDERS = ['direct', 'fake', 'primaryapi'] as const;
export type GithubProviderId = (typeof GITHUB_PROVIDERS)[number];

/** Nest's injection token for the configured provider. */
export const GITHUB_PROVIDER = Symbol('GITHUB_PROVIDER');

/**
 * Who pushes, pull requests and comments show as on GitHub:
 * - `app`: the provider's App, as its bot (`<slug>[bot]`): installation tokens.
 * - `person`: the person whose connection serves the call: user-to-server tokens.
 * Commits are authored as "<agent> for <person>" either way.
 */
export type ActsAs = 'app' | 'person';

/** A workspace's link to GitHub through a provider: its installation (direct) or connection (PrimaryAPI). */
export interface GithubLink {
  /** The provider's id for it: GitHub's installation id, or a connection id. */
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

export interface CheckInfo {
  name: string;
  status: string;
  conclusion: string | null;
  url: string | null;
  /** When it completed (ISO 8601), if it has. */
  completedAt?: string | null;
  /** Its output's title and summary, from outside Otterflo: at most 400 characters. */
  summary?: string | null;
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
 * Optional on a provider: one without them (PrimaryAPI's placeholder) leaves the reads to mirrors.
 * Every call throws ProviderError: 404 when the repo, ref or path isn't there.
 */
export interface GithubReads {
  /** The commit a branch, tag or sha is at. */
  commitOf(link: GithubLink, repo: string, ref: string): Promise<string>;
  branches(link: GithubLink, repo: string, max: number): Promise<BranchInfo[]>;
  listPulls(link: GithubLink, repo: string, state: 'open' | 'closed' | 'all', max: number): Promise<PullDetails[]>;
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
 * way out. Direct: GitHub, with an installation token for that repo alone, as Basic auth.
 * PrimaryAPI: its own git proxy, with a credential for this run, so GitHub tokens never leave it.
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

export interface GithubProvider {
  readonly id: GithubProviderId;
  readonly actsAs: ActsAs;
  /** It can serve workspaces now (its settings are there). */
  readonly configured: boolean;

  // --- linking a workspace --------------------------------------------------------------------
  /** Where an owner or admin goes to link the workspace; `state` comes back with them. */
  installUrl(state: string): string;
  /**
   * What came back from that page, checked: the person (`code`, when the provider proves who
   * installed it) can open the installation, and what it is. Throws ProviderError otherwise.
   */
  confirmLink(input: { installationId: string; code?: string }): Promise<LinkInfo & { verifiedPerson: boolean }>;

  // --- (a) git ---------------------------------------------------------------------------------
  gitUpstream(link: GithubLink, repo: string, access: 'read' | 'write', actingFor: ActingFor): Promise<GitUpstream>;

  // --- (b) REST --------------------------------------------------------------------------------
  repositories(link: GithubLink, max: number): Promise<RepoInfo[]>;
  repository(link: GithubLink, repo: string): Promise<RepoInfo>;
  branchExists(link: GithubLink, repo: string, branch: string): Promise<boolean>;
  openPullFrom(link: GithubLink, repo: string, branch: string): Promise<PullInfo | null>;
  openPull(link: GithubLink, repo: string, input: { title: string; head: string; base: string; body: string; draft: boolean }, actingFor: ActingFor): Promise<PullInfo>;
  checks(link: GithubLink, repo: string, ref: string): Promise<CheckInfo[]>;
  comment(link: GithubLink, repo: string, number: number, body: string, actingFor: ActingFor): Promise<void>;

  // --- (c) webhooks ----------------------------------------------------------------------------
  /** The delivery, when the request is signed as the provider signs; null when it isn't. */
  readWebhook(headers: IncomingHttpHeaders, body: Buffer): WebhookDelivery | null;
}

/** A provider's call failed: `status` 0 when it couldn't be reached, else the HTTP status. */
export class ProviderError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }

  /** Worth trying again later. */
  get transient(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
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
  pull: Parameters<typeof pullFromGithub>[0] & { user?: { login?: string } | null; created_at?: string | null; updated_at?: string | null },
): PullDetails {
  return { ...pullFromGithub(pull), author: pull.user?.login ?? null, createdAt: pull.created_at ?? null, updatedAt: pull.updated_at ?? null };
}

/** At most this many characters of a check's output reach Otterflo (contracts/github.md, "Reads"). */
export const CHECK_SUMMARY_CHARS = 400;

/** A check run as GitHub's REST answers it. */
export function checkFromGithub(run: {
  name: string;
  status: string;
  conclusion: string | null;
  html_url: string | null;
  completed_at?: string | null;
  output?: { title?: string | null; summary?: string | null } | null;
}): CheckInfo {
  const text = [run.output?.title, run.output?.summary]
    .map((part) => (typeof part === 'string' ? part.trim() : ''))
    .filter(Boolean)
    .join('\n');
  return {
    name: run.name,
    status: run.status,
    conclusion: run.conclusion,
    url: run.html_url,
    completedAt: run.completed_at ?? null,
    summary: text ? (text.length > CHECK_SUMMARY_CHARS ? `${text.slice(0, CHECK_SUMMARY_CHARS - 1)}…` : text) : null,
  };
}
