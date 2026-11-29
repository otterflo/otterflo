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
  /**
   * A person's own Mac (contracts/remote-runners.md, "A person's Mac"): whose it is. Null, or left
   * out by older servers, for a workspace runner.
   */
  person?: { userId: string; name: string } | null;
  /** A Mac's "If this Mac sleeps" (D19): ask to finish in the cloud, or wait. Null for a workspace runner. */
  whenAway?: WhenAway | null;
  /** A Mac's Claude Code, as its last heartbeat said: version, plan and email. Null for a workspace runner. */
  claudeCode?: RunnerClaudeCode | null;
  /**
   * A Mac's agents' accounts, by harness (`claude-code`, `codex`, `antigravity`), as each
   * agent's own CLI reports them. Null for a workspace runner; servers before 2026-11-28 leave it out.
   */
  accounts?: Record<string, RunnerAccount> | null;
  /** A team server, a person's Mac, or a person's own server (contracts/run-locations.md). Older servers leave it out. */
  kind?: "workspace" | "mac" | "server";
  /** A team server members may send runs to. */
  members?: boolean;
  /** A server's or a team server's health from its last heartbeat; null for a Mac. */
  health?: import("@/features/run-locations/types").RunnerHealth | null;
  /** A Mac's last word on being away: `awake`, `sleeping`, `quitting`. */
  state?: "awake" | "sleeping" | "quitting" | null;
  /** Its version is below the oldest release this server gives work to. */
  needsUpdate?: boolean;
  /** A Mac's "Keep this Mac awake for runs"; null for anything else. */
  keepAwake?: import("@/features/run-locations/types").KeepAwake | null;
}

/** A Mac's "If this Mac sleeps" (D19). */
export type WhenAway = "ask" | "wait";

/** What a Mac's Claude Code reports about itself (`claude auth status`): never a token. */
export interface RunnerClaudeCode {
  version: string | null;
  /** "max", "pro": the plan Claude Code says it is signed in with. */
  plan: string | null;
  email: string | null;
}

/** One agent's account on a Mac (its CLI's report): never a token. */
export interface RunnerAccount extends RunnerClaudeCode {
  /** How its CLI says it is signed in: Codex's `chatgpt` or `apiKey`, Claude Code's `authMethod`, Antigravity's `oauth-personal`. */
  method: string | null;
}

/** A runner just added: its token is shown this once. */
export interface CreatedRunner extends Runner {
  token: string;
}

/** Where a run goes: the deployment's own runners, a named remote runner, or the person's own Mac (W119). */
export type Where = "cloud" | `runner:${string}` | `mac:${string}`;

/** A runner that never connected, one that did and is gone quiet, or one at work. */
export type RunnerPresence = "online" | "offline" | "never";

/** The most runners a workspace may have. */
export const MAX_RUNNERS = 50;
/** A queued run its runner doesn't claim, and a claimed run whose runner is offline, end after this. */
export const RUNNER_GRACE_MINUTES = 10;
/** A runner with no heartbeat or poll for this long is offline. */
export const ONLINE_SECONDS = 60;
/** A run waits for an away Mac this long before the API ends it (contracts/remote-runners.md, "When the Mac is away"). */
export const MAC_WAIT_HOURS = 24;
