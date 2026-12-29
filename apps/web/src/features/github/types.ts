// GitHub in the web app (contracts/github.md, "REST", "Reads", "Web app" and "Repo work in every
// conversation"). The reads' fields
// are optional here: a server from before them leaves them out, and every reader copes.

export interface GithubPerson {
  userId: string;
  name: string;
}

export interface GithubInstallation {
  id: string;
  account: { login: string; type: string };
  repositorySelection: string;
  suspended: boolean;
  installedBy: GithubPerson | null;
  createdAt: string;
}

/** `GET /v1/workspaces/:id/plugins/github`. */
export interface GithubStatus {
  configured: boolean;
  /** `cloud`: Otterflo’s GitHub App through Otterflo Cloud (contracts/cloud-services.md, "GitHub"). */
  provider: "direct" | "fake" | "cloud" | "primaryapi";
  actsAs: "app" | "person";
  installation: GithubInstallation | null;
}

/** A repo the App can see (`GET …/plugins/github/repositories`). */
export interface GithubRepository {
  repo: string;
  private: boolean;
  defaultBranch: string;
  mounted: boolean;
  description?: string | null;
  /** GitHub's main language, `TypeScript`. */
  language?: string | null;
  /** The last push, ISO 8601. */
  pushedAt?: string | null;
}

/** A repo in Files (contracts/github.md, "Repo mounts"). */
export interface RepoMount {
  kind?: "repo";
  id: string;
  workspaceId?: string;
  teamId: string;
  /** `/Development/web`. */
  path: string;
  subpath?: string;
  /** `web`. */
  name: string;
  /** `acme/web`. */
  repo: string;
  /** What it is, in a sentence or two: somebody's own words, or Otterflo's from its files. */
  summary?: string | null;
  /** What GitHub says it is. */
  description?: string | null;
  defaultBranch?: string;
  installationId?: string;
  private?: boolean;
  status?: "connected" | "disconnected";
  /**
   * Why it is disconnected: the workspace's link is gone or another installation's
   * (`not_connected`), suspended on GitHub, or the repo was taken off the app's repositories on
   * GitHub (`removed_from_app`). Null while connected; older servers leave it out.
   */
  statusReason?: "not_connected" | "suspended" | "removed_from_app" | null;
  createdBy?: GithubPerson | null;
  createdAt?: string;
  /** Open pull requests on the repo; null when GitHub can't be read now. */
  openPullRequests?: number | null;
}

export type PullRequestState = "open" | "closed" | "merged";

export interface PullRequest {
  number: number;
  url: string;
  title: string;
  state: PullRequestState;
  draft: boolean;
  headSha: string | null;
  mergedAt: string | null;
}

/** A check on GitHub ("Reads"): a check run, or a commit status read as one. */
export interface Check {
  name: string;
  status: string;
  conclusion: string | null;
  url: string | null;
  completedAt?: string | null;
  summary?: string | null;
}

/** A task's branch in one repo (`GET /v1/tasks/:taskId/pull-requests`). */
export interface TaskBranch {
  mountId: string;
  repo: string;
  path: string;
  branch: string;
  baseBranch: string;
  pushedSha: string | null;
  pushedAt: string | null;
  pullRequest: PullRequest | null;
  /** Commits ahead of `baseBranch`; null while it isn't on GitHub or can't be read. */
  commitsAhead?: number | null;
  /** On the branch's head; null without a head or when GitHub can't be read. */
  checks?: Check[] | null;
  /** Whether its pull request is watched ("Watching a pull request"); servers before it leave it out. */
  watch?: Watch | null;
}

/** Why watching a pull request stopped (contracts/github.md, "Watching a pull request"). */
export type WatchStoppedReason = "merged" | "closed" | "no_progress" | "turned_off" | "no_access";

/** A pull request's watch: failed checks and review comments come back to the conversation. */
export interface Watch {
  on: boolean;
  stoppedReason: WatchStoppedReason | null;
  /** Times it woke the conversation. */
  wakes: number;
}

/** A chat's pull request, as its branch strip reads it: checks come as one word. */
export interface ChatPullRequest {
  number: number;
  url: string;
  title: string;
  state: PullRequestState;
  draft: boolean;
  checks: "passing" | "failing" | "pending" | null;
}

/** A chat's branch in one repo (`GET /v1/chats/:chatId/branches`, "REST for repo work"). */
export interface ChatBranch {
  mountId: string;
  repo: string;
  path: string;
  branch: string;
  baseBranch: string;
  /** Commits ahead of and behind `baseBranch`; null while GitHub can't be read. */
  ahead: number | null;
  behind: number | null;
  pushedSha: string | null;
  pushedAt: string | null;
  pullRequest: ChatPullRequest | null;
  watch: Watch;
  /**
   * Checks on the pushed head before there is a pull request (contracts/git-changes.md, "Web
   * surfaces"); null without any. Servers before it leave it out.
   */
  headChecks?: "passing" | "failing" | "pending" | null;
  /** A push card waits for the person's OK. Servers before it leave it out. */
  waitingPush?: boolean;
}

/** `POST /v1/chats/:chatId/pull-requests`: 201 opened it, 200 with `alreadyOpen` when one was open. */
export interface OpenedPullRequest {
  number: number;
  url: string;
  alreadyOpen?: boolean;
}

/** The `github.branch.updated` change event: a branch's push, pull request or watch changed. */
export interface GithubBranchUpdated {
  workspaceId: string;
  mountId: string;
  taskId?: string | null;
  chatId?: string | null;
  branch: string;
}

/** Who made a branch or a pull request: "Claude Code for Alex", or a person. */
export interface MadeBy {
  name: string;
  agent: { id: string; name: string } | null;
}

/** `GET /v1/plugins/repos/:mountId/branches`. */
export interface RepoBranch {
  name: string;
  default: boolean;
  /** Null for a task's branch that isn't on GitHub yet. */
  sha?: string | null;
  ahead?: number | null;
  behind?: number | null;
  /** Its newest commit's date. */
  updatedAt?: string | null;
  waitingPush?: boolean;
  /** The commits that waiting push holds: those not on GitHub yet. Null when no push waits or its card doesn't say. */
  waitingCommits?: number | null;
  task: { id: string; title: string } | null;
  /** A chat's branch (2026-12-18): its title for the chat's owner, else null. Servers before it leave it out. */
  chat?: { id: string; title: string | null } | null;
  by?: MadeBy | null;
  pullRequest: PullRequest | null;
}

/** `GET /v1/plugins/repos/:mountId/pull-requests`. */
export interface RepoPull {
  number: number;
  url: string;
  title: string;
  state?: PullRequestState;
  branch: string;
  baseBranch?: string;
  headSha?: string | null;
  draft?: boolean;
  by: MadeBy | null;
  task: { id: string; title: string } | null;
  checks: Check[];
  /** Null when the checks weren't read. */
  checkSummary?: { total: number; passed: number; failed: number; running: number } | null;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface RepoEntry {
  name: string;
  path: string;
  kind: "folder" | "file";
  /** Bytes; null for a folder or a submodule. */
  size?: number | null;
  lastCommit: { sha?: string; message: string; date: string } | null;
  change?: "added" | "modified" | null;
}

/** `GET /v1/plugins/repos/:mountId/tree`: one folder, a page at a time. */
export interface RepoTree {
  ref: string;
  /** The commit `ref` is at. */
  sha?: string;
  path: string;
  lastCommit: { sha?: string; message: string; author: string; date: string } | null;
  entries: RepoEntry[];
  /** Entries in the folder. */
  total?: number;
  /** Pass it as `cursor` for the next page; null after the last. */
  nextCursor?: string | null;
}

/** `GET /v1/plugins/repos/:mountId/file`. */
export interface RepoFile {
  ref: string;
  sha?: string;
  path: string;
  size: number;
  binary?: boolean;
  /** Null for a binary file. */
  text: string | null;
  truncated?: boolean;
  change?: "added" | "modified" | null;
  addedLines?: number[];
}

/** The runner's `git_push` approval input (contracts/agent-runs.md, "Git proxy"). */
export interface GitPushInput {
  repo: string;
  branch: string;
  commits: Array<{ sha: string; subject: string }>;
  commitCount: number;
  files: string[];
  fileCount: number;
  forced: boolean;
  /** Runners from 2026-11-27 on (contracts/github.md, "The `git_push` card"). */
  baseBranch?: string;
  /** Lines over the whole push. */
  additions?: number;
  deletions?: number;
  /** Each file's lines, at most 50. */
  fileChanges?: Array<{ path: string; additions: number; deletions: number; binary: boolean }>;
}
