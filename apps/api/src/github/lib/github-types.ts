// Shapes and limits from contracts/github.md, shared by entities, DTOs and services.
// Framework-free with relative imports only, so entity files can use it.

export const MOUNT_STATUSES = ['connected', 'disconnected'] as const;
export type MountStatus = (typeof MOUNT_STATUSES)[number];

/** Why a mount is disconnected (contracts/github.md, "Repo mounts"); null while it is connected. */
export const MOUNT_STATUS_REASONS = ['not_connected', 'suspended', 'removed_from_app'] as const;
export type MountStatusReason = (typeof MOUNT_STATUS_REASONS)[number];

export const PR_STATES = ['open', 'closed', 'merged'] as const;
export type PullRequestState = (typeof PR_STATES)[number];

/** What a GitHub trigger of a routine listens to (contracts/routines.md, "GitHub"). */
export const GITHUB_TRIGGER_EVENTS = ['pull_request.comment', 'check.failed'] as const;
export type GithubTriggerEvent = (typeof GITHUB_TRIGGER_EVENTS)[number];

/**
 * Check conclusions that count as failed (contracts/github.md, "Reads", Check): a check run's
 * `failure`, `timed_out` or `startup_failure`, and a commit status's `failure` or `error`, which
 * read as `failure`. `cancelled` doesn't: a newer push or a person stopped it, not the code.
 */
export const FAILED_CONCLUSIONS: ReadonlySet<string> = new Set(['failure', 'timed_out', 'startup_failure']);

export const GITHUB_LIMITS = {
  /** Names in a mount's path below its team folder. */
  subpathNames: 10,
  /** Bytes in one name, as the storage service allows. */
  nameBytes: 255,
  /** The slug in a task's branch name. */
  branchSlug: 40,
  /** A webhook's body: GitHub sends at most 25 MB. */
  webhookBytes: 25 * 1024 * 1024,
  /** How long a delivery id is remembered, for duplicates. */
  deliverySeconds: 24 * 60 * 60,
  /** How long an install link's state lasts. */
  stateSeconds: 10 * 60,
  /** Repositories listed for the mount picker. */
  repositoriesListed: 1000,
  /** A comment's text given to the agent, in characters. */
  commentChars: 20_000,
} as const;

/** The default address on agents' commits (contracts/github.md, "Runs"). */
export const DEFAULT_COMMIT_EMAIL = 'agents@otterflo.invalid';

/** The agent id the API's own task changes carry: "GitHub for <person>". */
export const GITHUB_AGENT = { id: 'github', name: 'GitHub' } as const;

/**
 * One repo in a run's context (contracts/github.md, "Runs"). A run on a person's Mac gets no git
 * proxy: `gitProxyUrl` and `gitToken` are null, and the app pushes with the person's own git
 * ("On a Mac").
 */
export interface RunRepo {
  mountId: string;
  /** The mount's workspace path. */
  path: string;
  repo: string;
  baseBranch: string;
  /** The conversation's branch in the repo: its name once made, else the name it gets when the run first changes the repo. */
  branch: string;
  /**
   * The conversation has its branch in the repo already. Else the run starts on `baseBranch`, and
   * the runner (or the Mac app) makes `branch` the first time the agent changes the repo, then says
   * so (`POST …/runs/:runId/github/branches`).
   */
  branchMade: boolean;
  gitProxyUrl: string | null;
  gitToken: string | null;
  author: { name: string; email: string };
  commitMessage: string;
  /**
   * A helper's only (contracts/github.md, "Agents a run starts"): the paths inside the repo it may
   * change, relative to its root, or `[]` for none. Left out for every other run, and for a helper
   * whose scope holds the whole repo. The git proxy refuses a push that changes any other file.
   */
  writePaths?: string[];
}

/**
 * The files of a helper's push the git proxy sends with its card (contracts/github.md, "Agents a run
 * starts"): at most `max` names, each at most `nameLength` characters. A push changing more is refused.
 */
export const PUSHED_FILES = { max: 20_000, nameLength: 4096 } as const;

/** At most this many repos in a chat run's context; the instructions list the others (contracts/github.md, "Chats"). */
export const CHAT_REPOS = 8;

/** Why watching a pull request stopped (contracts/github.md, "Watching a pull request"). */
export const WATCH_STOPS = ['merged', 'closed', 'no_progress', 'turned_off', 'no_access'] as const;
export type WatchStop = (typeof WATCH_STOPS)[number];

/** One thing GitHub said about a watched pull request, kept until it wakes the conversation. Data from outside Otterflo. */
export type WatchEvent =
  | { kind: 'check_failed'; at: string; name: string; conclusion: string; url: string | null; headSha: string | null }
  | { kind: 'review'; at: string; author: string; state: string; body: string; url: string | null }
  | { kind: 'review_comment'; at: string; author: string; body: string; path: string | null; line: number | null; url: string | null }
  | { kind: 'comment'; at: string; author: string; body: string; url: string | null }
  | { kind: 'conflict'; at: string; baseBranch: string; headSha: string | null };

export const WATCH_LIMITS = {
  /** Events within this long of the first wake the conversation once, with all of them. */
  coalesceMs: 2 * 60 * 1000,
  /** Wakes in a row with no new commits pushed before watching stops. */
  idleWakes: 10,
  /** Events kept for one wake; the oldest go first. */
  pendingEvents: 20,
  /** A review's or comment's text kept for the agent, in characters. */
  bodyChars: 4_000,
  /** How long a wake waits for a person's Mac that is offline before it is dropped with a note. */
  macHoldHours: 24,
} as const;

/** A GitHub firing's event, as a routine firing keeps it (contracts/routines.md, "GitHub"). */
export interface GithubFiring {
  event: GithubTriggerEvent;
  repo: string;
  pullRequest: { number: number; url: string; branch: string };
  taskId: string;
  headSha: string | null;
  check: { name: string; conclusion: string; url: string | null } | null;
  comment: { author: string; url: string | null } | null;
}

/** A routine's GitHub trigger. */
export interface GithubTrigger {
  id: string;
  kind: 'github';
  on: GithubTriggerEvent[];
}
