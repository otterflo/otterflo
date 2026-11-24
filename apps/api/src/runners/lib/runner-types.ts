// Remote runners (contracts/remote-runners.md): shapes, limits and messages. Framework-free.

/** What a runner said it can do in its last heartbeat. */
export interface RunnerServes {
  /** Harness ids whose image is on the machine (`otterflo` for the built-in agent). */
  agents: string[];
  /** Model providers it has keys or an address for. */
  models: string[];
  /** Docker answers there. */
  sandbox: boolean;
  /** Ids of the workspace's sources it has settings for. */
  sources: string[];
}

export const EMPTY_SERVES: RunnerServes = { agents: [], models: [], sandbox: false, sources: [] };

export const HEARTBEAT_SECONDS = 15;
/** A runner with no heartbeat or poll for this long is offline. */
export const ONLINE_SECONDS = 60;
/** A queued run its runner didn't claim, and a claimed run whose runner is offline, end after this. */
export const RUNNER_GRACE_MINUTES = 10;
/** A claimed run a heartbeat doesn't list after this long is lost. */
export const LOST_RUN_SECONDS = 30;
export const MAX_RUNNERS = 50;
/** The work poll waits at most this long. */
export const MAX_WAIT_SECONDS = 30;
export const DEFAULT_WAIT_SECONDS = 25;
/** Source requests and control messages wait for a runner this long at most. */
export const INBOX_TTL_SECONDS = 24 * 3600;
export const INBOX_MAX_LENGTH = 1_000;

/**
 * What one runner may do in a minute (contracts/remote-runners.md, "Rate limits"). `run` counts
 * every call with one of its runs' leases: context, events, storage tokens, approvals and slices.
 */
export const RUNNER_RATE_LIMITS = { heartbeat: 30, poll: 120, claim: 60, reply: 600, run: 3_000 } as const;
export type RunnerRateKind = keyof typeof RUNNER_RATE_LIMITS;
export const RATE_WINDOW_MS = 60_000;
export const rateKey = (runnerId: string, kind: RunnerRateKind, window: number) => `otterflo:runner-rate:${runnerId}:${kind}:${window}`;

/** A runner's inbox: run wake-ups, source requests (sealed), control messages and `revoked`. */
export const inboxKey = (runnerId: string) => `otterflo:runner-inbox:${runnerId}`;
/** Which runner a source request went to, until its reply lands or it expires. */
export const pendingSourceKey = (requestId: string) => `otterflo:runner-source:${requestId}`;
/** One API instance at a time sweeps runners' runs. */
export const SWEEP_LOCK_KEY = 'otterflo:runners:sweep';
/** The API's consumer group on `otterflo:run-control` that passes runner runs' messages on. */
export const CONTROL_BRIDGE_GROUP = 'api-runners';

export type InboxItem =
  | { type: 'run'; runId: string }
  | { type: 'source'; id: string; sealed: string }
  | { type: 'control'; control: RunnerControl }
  | { type: 'revoked' };

export interface RunnerControl {
  runId: string;
  type: 'stop' | 'resume' | 'hold' | 'release';
  approvalId?: string;
  decision?: string;
  message?: string | null;
  by?: { userId: string; name: string } | null;
}

export const offlineMessage = (name: string) => `The runner ${name} is offline.`;
export const notPickedUpMessage = (name: string) => `The runner ${name} didn't pick up this run within ${RUNNER_GRACE_MINUTES} minutes.`;
export const revokedRunMessage = (name: string) => `The runner ${name} was removed, so this run ended.`;
export const lostRunMessage = (name: string) => `The runner ${name} restarted or lost this run. Start the run again.`;

/** A heartbeat's lists, cleaned: short strings, at most `max` of them, no duplicates. */
export function cleanList(value: unknown, max: number, pattern: RegExp): string[] {
  if (!Array.isArray(value)) return [];
  const items = value.filter((item): item is string => typeof item === 'string' && pattern.test(item));
  return [...new Set(items)].slice(0, max);
}

/** A stored `serves`, read defensively. */
export function servesOf(value: unknown): RunnerServes {
  const serves = (value && typeof value === 'object' ? value : {}) as Partial<RunnerServes>;
  return {
    agents: Array.isArray(serves.agents) ? serves.agents : [],
    models: Array.isArray(serves.models) ? serves.models : [],
    sandbox: serves.sandbox === true,
    sources: Array.isArray(serves.sources) ? serves.sources : [],
  };
}

/** Whether a runner seen at `lastSeenAt` counts as online at `now`. */
export function isOnline(lastSeenAt: Date | null, now = Date.now()): boolean {
  return !!lastSeenAt && now - lastSeenAt.getTime() <= ONLINE_SECONDS * 1000;
}
