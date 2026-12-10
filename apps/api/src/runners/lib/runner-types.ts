// Remote runners (contracts/remote-runners.md): shapes, limits and messages. Framework-free.
import type { MacPower, MacState, RunnerHealth } from './runner-heartbeat.js';

/** What a runner said it can do in its last heartbeat. */
export interface RunnerServes {
  /** A person's Mac: each agent's account, as its own CLI reports it, by harness. */
  accounts?: MacAccounts | null;
  /** A person's Mac, from an app before 2026-11-28: its Claude Code, as Claude Code reports it. */
  claudeCode?: MacClaudeCode | null;
  /** Harness ids whose image is on the machine (`otterflo` for the built-in agent). */
  agents: string[];
  /** Model providers it has keys or an address for. */
  models: string[];
  /** Docker answers there. */
  sandbox: boolean;
  /** Ids of the workspace's sources it has settings for. */
  sources: string[];
  /** A Mac: `awake`, `sleeping` or `quitting` (contracts/run-locations.md, "When a place counts as away"). */
  state?: MacState | null;
  /** A Mac: its power, and whether it is keeping itself awake. */
  power?: MacPower | null;
  /** A Mac: the runs that changed files in a repo folder there. */
  repoRuns?: string[];
  /** A server, a team server: Docker, its runtime, the view, free space and images. */
  health?: RunnerHealth | null;
  /** It mounts the workspace view, and keeps sessions (stream 3). */
  view?: boolean;
  sessions?: boolean;
}

export const EMPTY_SERVES: RunnerServes = { agents: [], models: [], sandbox: false, sources: [] };

/** What a person's Mac said about its Claude Code in its last heartbeat: never a credential. */
export interface MacClaudeCode {
  version: string | null;
  /** The plan Claude Code's own `claude auth status` reports, such as "max". */
  plan: string | null;
  email: string | null;
}

/** What a Mac said about one agent's account (its own CLI's report): never a credential. */
export interface MacAccount extends MacClaudeCode {
  /** How its CLI says it is signed in: Codex's `chatgpt` or `apiKey`, Claude Code's `authMethod`, Antigravity's `oauth-personal`. */
  method: string | null;
}

/** A Mac's agents' accounts, by harness (`claude-code`, `codex`, `antigravity`). */
export type MacAccounts = Record<string, MacAccount>;

/**
 * An agent a person's Mac runs (contracts/remote-runners.md, "A person's Mac"): the person's own
 * CLI, signed in on their own plan. One more agent is one more entry.
 */
export interface MacAgent {
  harness: string;
  name: string;
  /** What a run records as its model: the person's own CLI picks the real one. */
  model: { provider: string; id: string };
  /** What clients show instead of a cost. */
  plan: string;
  /**
   * What clients show instead of `plan` when the Mac's last heartbeat says the agent is signed in
   * this way (`accounts[harness].method`): Codex on the person's own OpenAI API key.
   */
  planByMethod?: Readonly<Record<string, string>>;
  /** The kinds of runs it takes on a Mac. Without `task`: only chats the person types themselves. */
  kinds: readonly ('task' | 'chat')[];
  /**
   * At most this many seconds the MCP server holds its run's tool call under Ask: its own MCP
   * client gives up on a call sooner than MCP_APPROVAL_TIMEOUT_SECONDS (Antigravity: 3 minutes).
   */
  mcpHoldSeconds?: number;
  /** `false`: Otterflo cloud never runs it on the person's sign-in, so its waiting run never finishes there. */
  cloud?: false;
}

export const MAC_AGENTS: readonly MacAgent[] = [
  { harness: 'claude-code', name: 'Claude Code', model: { provider: 'anthropic', id: 'default' }, plan: 'Your Claude plan', kinds: ['task', 'chat'] },
  {
    harness: 'codex',
    name: 'Codex',
    model: { provider: 'openai', id: 'default' },
    plan: 'Your ChatGPT plan',
    planByMethod: { apiKey: 'Your OpenAI API key' },
    kinds: ['task', 'chat'],
  },
  // Google's `agy acp`, on the person's own Google sign-in (added 2026-11-28, stream AG): chats they
  // type only. `agy` gives an MCP tool call 3 minutes, so a call under Ask is held 150 seconds.
  {
    harness: 'antigravity',
    name: 'Antigravity',
    model: { provider: 'google', id: 'default' },
    plan: 'Your Google plan',
    kinds: ['chat'],
    mcpHoldSeconds: 150,
    cloud: false,
  },
];

/** The harnesses a Mac runs. */
export const MAC_HARNESSES: readonly string[] = MAC_AGENTS.map((agent) => agent.harness);

/** The Mac agent of a harness, or undefined for one a Mac doesn't run. */
export function macAgentOf(harness: string | null | undefined): MacAgent | undefined {
  return MAC_AGENTS.find((agent) => agent.harness === harness);
}

/** Whether a Mac agent runs only for chats the person types themselves (Antigravity). */
export function macChatsOnly(agent: MacAgent): boolean {
  return !agent.kinds.includes('task');
}

/** A start a chats-only Mac agent refuses: a task run, a routine's, or one made with an API key or by an agent. */
export const macChatsOnlyMessage = (agentName: string) => `${agentName} runs on your Mac only for chats you type yourself.`;

/** "Claude Code, Codex or Antigravity": the agents a Mac runs, for a refusal. */
export function macAgentNames(): string {
  const names = MAC_AGENTS.map((agent) => agent.name);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : (names[0] ?? '');
}

/**
 * The words a Mac's run shows instead of a cost, fixed at its start: the agent's `planByMethod`
 * for the sign-in method the Mac's last heartbeat reports for it, else its `plan`. Null for a
 * harness a Mac doesn't run.
 */
export function macPlanFor(harness: string | null | undefined, accounts: MacAccounts | null | undefined): string | null {
  const agent = macAgentOf(harness);
  if (!agent) return null;
  const method = accounts && harness && Object.hasOwn(accounts, harness) ? accounts[harness]?.method : null;
  const byMethod = agent.planByMethod;
  return method && byMethod && Object.hasOwn(byMethod, method) ? byMethod[method]! : agent.plan;
}

/**
 * How long the MCP server holds a run's tool call under Ask, in seconds: `defaultSeconds`
 * (MCP_APPROVAL_TIMEOUT_SECONDS), or the agent's `mcpHoldSeconds` when that is shorter.
 */
export function macHoldSeconds(harness: string | null | undefined, defaultSeconds: number): number {
  const most = macAgentOf(harness)?.mcpHoldSeconds;
  return most && most > 0 ? Math.min(most, defaultSeconds) : defaultSeconds;
}

/** A Mac's "If this Mac sleeps" (D19): offer "Finish in Otterflo cloud", or only wait. */
export const RUNNER_WHEN_AWAY = ['ask', 'wait'] as const;
export type RunnerWhenAway = (typeof RUNNER_WHEN_AWAY)[number];
export const DEFAULT_WHEN_AWAY: RunnerWhenAway = 'ask';

/**
 * A Mac's "Keep this Mac awake for runs" (contracts/run-locations.md, "Keeping a Mac awake"): while a
 * run goes and it is plugged in (the default), while a run goes (on battery too, down to 20%),
 * whenever it is plugged in, or never.
 */
export const RUNNER_KEEP_AWAKE = ['running_on_power', 'running', 'on_power', 'never'] as const;
export type RunnerKeepAwake = (typeof RUNNER_KEEP_AWAKE)[number];
export const DEFAULT_KEEP_AWAKE: RunnerKeepAwake = 'running_on_power';

/** A runner's `keepAwake` as clients see it: a Mac's setting, the default on a Mac from before it, null for anything else. */
export function keepAwakeOf(kind: 'workspace' | 'mac' | 'server', value: string | null | undefined): RunnerKeepAwake | null {
  if (kind !== 'mac') return null;
  return (RUNNER_KEEP_AWAKE as readonly string[]).includes(value ?? '') ? (value as RunnerKeepAwake) : DEFAULT_KEEP_AWAKE;
}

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
/** @deprecated A Mac runs every harness of `MAC_AGENTS`; this is Claude Code's. */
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
 * `session` counts its sessions' state reports and eviction tokens (contracts/run-locations.md,
 * "Sessions on a server").
 */
export const RUNNER_RATE_LIMITS = { heartbeat: 30, poll: 120, claim: 60, reply: 600, run: 3_000, session: 600 } as const;
export type RunnerRateKind = keyof typeof RUNNER_RATE_LIMITS;
export const RATE_WINDOW_MS = 60_000;
export const rateKey = (runnerId: string, kind: RunnerRateKind, window: number) => `otterflo:runner-rate:${runnerId}:${kind}:${window}`;

/** A runner's inbox: run wake-ups, source requests (sealed), control messages, sessions the API ended and `revoked`. */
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
  | { type: 'session'; session: RunnerSessionItem }
  | { type: 'revoked' };

/** A session of the runner's that the API ended (contracts/run-locations.md, "Sessions on a server"): its sandbox goes. */
export interface RunnerSessionItem {
  id: string;
  action: 'end';
  /** Why, as the session's `endReason`: for the runner's log. */
  reason: string | null;
}

export interface RunnerControl {
  runId: string;
  type: 'stop' | 'resume' | 'hold' | 'release' | 'message' | 'drop_message' | 'rules';
  approvalId?: string;
  /** `message` and `drop_message`: a person's message sent while the run works (contracts/agent-runs.md, "Messages while a run works"). */
  messageId?: string;
  /** `message`: its words, with a line naming its attached files. */
  text?: string;
  /** `message`: who sent it. */
  name?: string;
  /** `message`: `steer` (after the agent's current step) or `follow_up` (after its current work). */
  delivery?: 'steer' | 'follow_up';
  /** `rules`: the run's rules from now on (a plan approved: contracts/agent-runs.md, "Plan first"). */
  rules?: Record<string, string>;
  decision?: string;
  message?: string | null;
  by?: { userId: string; name: string } | null;
  /**
   * `moved` on a move's stop to a place that can still answer: it commits what is uncommitted as
   * "WIP: moved from <from>", pushes its conversation's branches under `git_push`, and reports
   * `pushed` and `unpushed` on its `run.finished` (contracts/github.md, "Moving keeps the code").
   */
  reason?: 'moved';
  /** The place the run moves from, as people know it ("Alex's MacBook Pro"). */
  from?: string | null;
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
const SIGN_IN_METHOD = /^[A-Za-z0-9._-]{1,40}$/;

function picker(value: unknown): ((field: string, pattern: RegExp, max: number) => string | null) | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const sent = value as Record<string, unknown>;
  return (field, pattern, max) => {
    const text = typeof sent[field] === 'string' ? (sent[field] as string).trim() : '';
    return text && text.length <= max && pattern.test(text) ? text : null;
  };
}

/** A Mac heartbeat's `claudeCode`, cleaned: each field a short string of its shape, or null. */
export function cleanClaudeCode(value: unknown): MacClaudeCode | null {
  const pick = picker(value);
  if (!pick) return null;
  return { version: pick('version', CLAUDE_VERSION, 40), plan: pick('plan', CLAUDE_PLAN, 40), email: pick('email', EMAIL, 254) };
}

/** One agent's account from a Mac heartbeat, cleaned as `claudeCode` is, with its sign-in method. */
export function cleanMacAccount(value: unknown): MacAccount | null {
  const pick = picker(value);
  const base = cleanClaudeCode(value);
  if (!pick || !base) return null;
  return { ...base, method: pick('method', SIGN_IN_METHOD, 40) };
}

/**
 * A Mac heartbeat's `accounts`, cleaned: only the harnesses a Mac runs that its `agents` lists,
 * each cleaned. An app from before 2026-11-28 sends `claudeCode` instead: it stands for Claude Code's.
 */
export function cleanMacAccounts(accounts: unknown, claudeCode: unknown, agents: readonly string[]): MacAccounts {
  const sent = accounts && typeof accounts === 'object' && !Array.isArray(accounts) ? (accounts as Record<string, unknown>) : {};
  const cleaned: MacAccounts = {};
  for (const harness of MAC_HARNESSES) {
    if (!agents.includes(harness)) continue;
    const account = Object.prototype.hasOwnProperty.call(sent, harness) ? cleanMacAccount(sent[harness]) : null;
    const legacy = harness === 'claude-code' && !account ? cleanClaudeCode(claudeCode) : null;
    if (account) cleaned[harness] = account;
    else if (legacy) cleaned[harness] = { ...legacy, method: null };
  }
  return cleaned;
}

/** A stored `serves`' accounts (a Mac's), read defensively; an older row's `claudeCode` included. */
export function macAccountsOf(value: unknown): MacAccounts | null {
  if (!value || typeof value !== 'object') return null;
  const serves = value as Partial<RunnerServes>;
  const agents = Array.isArray(serves.agents) ? serves.agents.filter((agent): agent is string => typeof agent === 'string') : [];
  // A row stored before 2026-11-28 has `claudeCode` and no `accounts`: whatever its agents said.
  const listed = serves.accounts ? agents : [...new Set([...agents, 'claude-code'])];
  return cleanMacAccounts(serves.accounts, serves.claudeCode, listed);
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

/** A stored `serves`' Claude Code (a Mac's), read defensively: `accounts["claude-code"]` without its method. */
export function claudeCodeOf(value: unknown): MacClaudeCode | null {
  const serves = (value && typeof value === 'object' ? value : {}) as Partial<RunnerServes>;
  const account = serves.accounts ? cleanMacAccount((serves.accounts as Record<string, unknown>)['claude-code']) : null;
  if (account) return { version: account.version, plan: account.plan, email: account.email };
  return cleanClaudeCode(serves.claudeCode);
}

/** Whether a runner seen at `lastSeenAt` counts as online at `now`. */
export function isOnline(lastSeenAt: Date | null, now = Date.now()): boolean {
  return !!lastSeenAt && now - lastSeenAt.getTime() <= ONLINE_SECONDS * 1000;
}
