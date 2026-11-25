/**
 * Remote runners as the product API serves them (contracts/remote-runners.md, "Managing runners").
 * Times are ISO 8601 strings.
 */

/** What a runner said it can do in its last heartbeat. */
export interface RunnerServes {
  /** Harness ids whose image is on the machine: `otterflo` for the built-in agent, a coding agent's own id otherwise. */
  agents: string[];
  /** Model providers it has keys or an address for. */
  models: string[];
  /** Docker answers on the machine. */
  sandbox: boolean;
  /** The workspace's sources it serves that it has settings for. */
  sources: Array<{ id: string; name: string }>;
}

export interface Runner {
  id: string;
  workspaceId: string;
  name: string;
  /** `ofrn_` and the next 7 characters. */
  tokenStart: string;
  /** Online: a heartbeat or a poll in the last 60 seconds. */
  status: "online" | "offline";
  /** Null before it first connected. */
  lastSeenAt: string | null;
  version: string | null;
  serves: RunnerServes;
  /** Its runs that are queued, running or waiting for an approval. */
  activeRuns: number;
  createdBy: { userId: string; name: string } | null;
  createdAt: string;
}

/** A runner just added: its token is shown this once. */
export interface CreatedRunner extends Runner {
  token: string;
}

/** Where a run goes: the deployment's own runners, or a named remote runner. */
export type Where = "cloud" | `runner:${string}`;

/** A runner that never connected, one that did and is gone quiet, or one at work. */
export type RunnerPresence = "online" | "offline" | "never";

/** The most runners a workspace may have. */
export const MAX_RUNNERS = 50;
/** A queued run its runner doesn't claim, and a claimed run whose runner is offline, end after this. */
export const RUNNER_GRACE_MINUTES = 10;
/** A runner with no heartbeat or poll for this long is offline. */
export const ONLINE_SECONDS = 60;
