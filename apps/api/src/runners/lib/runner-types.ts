// Remote runners (contracts/remote-runners.md): shapes, limits and messages. Framework-free.

/** What a runner said it can do in its last heartbeat. */
export interface RunnerServes {
  /** A person's Mac: its Claude Code, as Claude Code reports it. */
  claudeCode?: MacClaudeCode | null;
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

/** What a person's Mac said about its Claude Code in its last heartbeat: never a credential. */
export interface MacClaudeCode {
  version: string | null;
  /** The plan Claude Code's own `claude auth status` reports, such as "max". */
  plan: string | null;
  email: string | null;
}

/** A Mac's "If this Mac sleeps" (D19): offer "Finish in Otterflo cloud", or only wait. */
export const RUNNER_WHEN_AWAY = ['ask', 'wait'] as const;
export type RunnerWhenAway = (typeof RUNNER_WHEN_AWAY)[number];
export const DEFAULT_WHEN_AWAY: RunnerWhenAway = 'ask';

export const HEARTBEAT_SECONDS = 15;
/** A runner with no heartbeat or poll for this long is offline. */
export const ONLINE_SECONDS = 60;
/** A queued run its runner didn't claim, and a claimed run whose runner is offline, end after this. */
export const RUNNER_GRACE_MINUTES = 10;
/** A claimed run a heartbeat doesn't list after this long is lost. */
export const LOST_RUN_SECONDS = 30;
export const MAX_RUNNERS = 50;
/** A person's Macs in one workspace. */
export const MAX_MACS = 10;
/** A Mac's runs wait for it this long, asleep or offline: the life of a run's MCP token. */
export const MAC_GRACE_HOURS = 24;
/** The harness a Mac runs: the person's own Claude Code. */
export const MAC_HARNESS = 'claude-code';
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

// A person's Mac says it in its own words (contracts/remote-runners.md, "When the Mac is away").
export const macAwayMessage = (name: string) => `${name} was away for a day, so this run ended. Start it again, or run it in Otterflo cloud.`;
export const macTurnedOffMessage = (name: string) => `Run my tasks on this Mac was turned off on ${name}, so this run ended.`;
export const macLostRunMessage = (name: string) => `The Otterflo app on ${name} restarted or lost this run. Start the run again.`;
export const ROUTINES_NEVER_ON_A_MAC = "Routines never run on someone's Mac. They run in Otterflo cloud or on one of the workspace's runners.";
export const ONLY_YOUR_OWN_MAC = 'You can send work only to your own Mac.';
export const MACS_ARE_STARTED_BY_PEOPLE = 'Only you can send work to your Mac, from Otterflo itself: not with an API key, and not from an agent.';
export const MACS_NEED_THE_APP = 'Turn on Run my tasks on this Mac in the Otterflo app on that Mac.';

const CLAUDE_VERSION = /^[\w.+-]{1,40}$/;
const CLAUDE_PLAN = /^[A-Za-z0-9 ._-]{1,40}$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,189}$/;

/** A Mac heartbeat's `claudeCode`, cleaned: each field a short string of its shape, or null. */
export function cleanClaudeCode(value: unknown): MacClaudeCode | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const sent = value as Record<string, unknown>;
  const pick = (field: string, pattern: RegExp, max: number) => {
    const text = typeof sent[field] === 'string' ? (sent[field] as string).trim() : '';
    return text && text.length <= max && pattern.test(text) ? text : null;
  };
  return { version: pick('version', CLAUDE_VERSION, 40), plan: pick('plan', CLAUDE_PLAN, 40), email: pick('email', EMAIL, 254) };
}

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

/** A stored `serves`' Claude Code (a Mac's), read defensively. */
export function claudeCodeOf(value: unknown): MacClaudeCode | null {
  const serves = (value && typeof value === 'object' ? value : {}) as Partial<RunnerServes>;
  return cleanClaudeCode(serves.claudeCode);
}

/** Whether a runner seen at `lastSeenAt` counts as online at `now`. */
export function isOnline(lastSeenAt: Date | null, now = Date.now()): boolean {
  return !!lastSeenAt && now - lastSeenAt.getTime() <= ONLINE_SECONDS * 1000;
}
