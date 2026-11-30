// Shapes and limits from contracts/github.md, shared by entities, DTOs and services.
// Framework-free with relative imports only, so entity files can use it.

export const MOUNT_STATUSES = ['connected', 'disconnected'] as const;
export type MountStatus = (typeof MOUNT_STATUSES)[number];

export const PR_STATES = ['open', 'closed', 'merged'] as const;
export type PullRequestState = (typeof PR_STATES)[number];

/** What a GitHub trigger of a routine listens to (contracts/routines.md, "GitHub"). */
export const GITHUB_TRIGGER_EVENTS = ['pull_request.comment', 'check.failed'] as const;
export type GithubTriggerEvent = (typeof GITHUB_TRIGGER_EVENTS)[number];

/** Check conclusions that count as failed. */
export const FAILED_CONCLUSIONS: ReadonlySet<string> = new Set(['failure', 'timed_out']);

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

/** One repo in a run's context (contracts/github.md, "Runs"). */
export interface RunRepo {
  mountId: string;
  /** The mount's workspace path. */
  path: string;
  repo: string;
  baseBranch: string;
  branch: string;
  gitProxyUrl: string;
  gitToken: string;
  author: { name: string; email: string };
  commitMessage: string;
}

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
