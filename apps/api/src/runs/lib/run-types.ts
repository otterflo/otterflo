// Shapes from contracts/agent-runs.md, shared by the run entities, DTOs and services.
// Framework-free with relative imports only, so entity files can use it.
import { macAgentOf } from '../../runners/lib/runner-types.js';

/**
 * `fix`: the built-in agent repairing one file that reads as broken, for the person who asked
 * (contracts/agent-runs.md, "Fix with agent"). It has no chat and no task.
 */
export const RUN_KINDS = ['chat', 'task', 'fix'] as const;
export type RunKind = (typeof RUN_KINDS)[number];

/**
 * How a run reads the workspace: a task run in its task's folder, any other run as its person
 * does, as a chat run. A fix run has no chat, so it reads as a chat run that nobody else reads.
 */
export function runShape(kind: RunKind): 'chat' | 'task' {
  return kind === 'task' ? 'task' : 'chat';
}

/**
 * `waiting_helpers`: a lead whose turn ended while the agents it started still work
 * (contracts/agent-swarms.md, "Waiting and waking"). No runner holds it until it is woken.
 */
export const RUN_STATUSES = ['queued', 'running', 'waiting_approval', 'waiting_helpers', 'finished', 'failed', 'stopped'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

/** A run in one of these is at work: the agent may act, and its MCP token works. */
export const ACTIVE_RUN_STATUSES: readonly RunStatus[] = ['queued', 'running', 'waiting_approval'];

export function isActiveStatus(status: string): boolean {
  return (ACTIVE_RUN_STATUSES as readonly string[]).includes(status);
}

/**
 * A run in one of these is still going: at work, or a lead waiting for the agents it started. It
 * counts wherever "a run is still going" matters (a task's `running`, one run at a time on a task or
 * in a chat, `?status=active`, stopping), but it isn't at work: it takes no runner place, and its
 * token is refused until it is woken (contracts/agent-swarms.md, "Run").
 */
export const GOING_RUN_STATUSES: readonly RunStatus[] = [...ACTIVE_RUN_STATUSES, 'waiting_helpers'];

export function isGoingStatus(status: string): boolean {
  return (GOING_RUN_STATUSES as readonly string[]).includes(status);
}

export const SANDBOX_KINDS = ['docker', 'runner', 'desktop', 'hosted'] as const;
export type SandboxKind = (typeof SANDBOX_KINDS)[number];

/**
 * Where a run goes: a sandbox kind as before, a named remote runner, `runner:<runnerId>`
 * (contracts/remote-runners.md, "Where a run goes"), or the starting person's own Mac,
 * `mac:<runnerId>` ("A person's Mac").
 */
export type RunWhere = SandboxKind | `runner:${string}` | `mac:${string}` | `server:${string}` | 'auto' | 'cloud' | 'machine';
export const RUN_WHERE_PATTERN = /^(docker|runner|desktop|hosted|auto|cloud|machine|server:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|runner:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|mac:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const NAMED_RUNNER = /^runner:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const NAMED_MAC = /^mac:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const NAMED_SERVER = /^server:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
/** A `where` that names a remote runner, and nothing else. */
export const REMOTE_RUNNER_WHERE = NAMED_RUNNER;
/** A `where` that names a remote runner or a person's Mac: what chat messages and routines take (routines refuse a Mac with 403). */
export const NAMED_WHERE = /^(auto|cloud|machine|(runner|mac|server):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** The remote runner a `where` names, or null. */
export function runnerIdOf(where: string | null | undefined): string | null {
  const match = where ? NAMED_RUNNER.exec(where) : null;
  return match ? match[1]!.toLowerCase() : null;
}

/** The person's Mac a `where` names (`mac:<runnerId>`), or null. */
export function macIdOf(where: string | null | undefined): string | null {
  const match = where ? NAMED_MAC.exec(where) : null;
  return match ? match[1]!.toLowerCase() : null;
}

/** Whether a `where` is the starting person's own cloud machine (contracts/agent-runs.md, "A person's cloud machine"). */
export function isMachineWhere(where: string | null | undefined): boolean {
  return where?.toLowerCase() === 'machine';
}

/** The person's own server a `where` names (`server:<runnerId>`, contracts/run-locations.md), or null. */
export function serverIdOf(where: string | null | undefined): string | null {
  const match = where ? NAMED_SERVER.exec(where) : null;
  return match ? match[1]!.toLowerCase() : null;
}

/** A run's `where` again, from its sandbox: what a carried-on run starts with. */
export function whereOf(sandbox: RunSandbox | null | undefined): RunWhere | null {
  if (!sandbox) return null;
  if (sandbox.kind === 'mac') return sandbox.runnerId ? `mac:${sandbox.runnerId}` : null;
  if (sandbox.kind === 'server') return sandbox.runnerId ? `server:${sandbox.runnerId}` : null;
  if (sandbox.kind === 'machine') return 'machine';
  return sandbox.kind === 'runner' && sandbox.runnerId ? `runner:${sandbox.runnerId}` : sandbox.kind;
}

/**
 * A Mac's Claude Code run uses the model the person's own Claude Code picks: recorded as this
 * (contracts/remote-runners.md, "A person's Mac"). Every Mac agent's is `macModelFor`.
 */
export const MAC_MODEL: RunModel = { provider: 'anthropic', id: 'default' };

/**
 * The model a Mac's run records for its agent's harness: `{ provider: "openai", id: "default" }`
 * for Codex, `{ provider: "google", id: "default" }` for Antigravity. The person's own CLI picks
 * the real one.
 */
export function macModelFor(harness: string | null | undefined): RunModel {
  const agent = macAgentOf(harness);
  return agent ? { provider: agent.model.provider, id: agent.model.id } : MAC_MODEL;
}

/**
 * How much a run may do without asking, on top of the workspace's tool rules, from least to
 * most: Ask before changes (asks before every change), Accept edits (file, task and code edits
 * run), Auto (the default: changes that can be undone run, the rest asks) or Full access
 * (contracts/agent-runs.md, "Run modes"). A workspace's cap compares modes in this order.
 */
export const RUN_MODES = ['ask_before_changes', 'accept_edits', 'auto', 'full_access'] as const;
export type RunMode = (typeof RUN_MODES)[number];
export const DEFAULT_RUN_MODE: RunMode = 'auto';
/** How screens and errors name each mode. */
export const MODE_NAMES: Record<RunMode, string> = {
  ask_before_changes: 'Ask before changes',
  accept_edits: 'Accept edits',
  auto: 'Auto',
  full_access: 'Full access',
};
/**
 * Plan first (contracts/agent-runs.md, "Plan first"): a run that plans before it changes anything.
 * `planning` until a person approves its plan with `propose_plan`'s card, then `approved`, and its
 * rules are its `mode`'s from then on. Null: a run that doesn't plan first.
 */
export const PLAN_STATUSES = ['planning', 'approved'] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];
/**
 * A run's permission mode (contracts/agent-runs.md, "Ask"), on top of its `mode`: `ask`, every tool
 * that changes something asks for the run; reads keep their rules and Off stays Off. Null: the
 * mode's rules as they are (Auto, for a chat). Auto is never sent: it is no permission mode.
 */
export const PERMISSION_MODES = ['ask'] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];
/**
 * The permission modes a run takes on this server, as clients offer them (`permissionModes` in the
 * agent settings): Auto, which is sent as none, then each PERMISSION_MODES value. Plan first is
 * `planFirst`, not one of them.
 */
export const SERVER_PERMISSION_MODES = ['auto', ...PERMISSION_MODES] as const;
export type ServerPermissionMode = (typeof SERVER_PERMISSION_MODES)[number];
/** The highest mode a workspace allows unless an owner or admin lowers it (`maxRunMode`). */
export const MAX_RUN_MODE: RunMode = 'full_access';

/**
 * The agent a run uses. Agent and harness ids are plain strings, checked against the agent
 * registry (packages/agent-registry), so a new agent needs no migration.
 */
export interface RunAgent {
  id: string;
  name: string;
  harness: string;
}

export interface RunModel {
  provider: string;
  id: string;
}

export interface RunBudget {
  maxCostCents: number;
  maxMinutes: number;
}

/** `costCents` is null when the model has no price in the runner's price table. */
export interface RunUsage {
  inputTokens: number;
  outputTokens: number;
  costCents: number | null;
  /** Seconds of Otterflo's standard sandbox, for runs on its time (contracts/run-locations.md); with SANDBOX_TIME on only. */
  sandboxSeconds?: number | null;
}

export interface RunSandbox {
  /** `mac`: the person's own Mac (`where: "mac:<id>"`), with their own agent and no sandbox. */
  kind: SandboxKind | 'mac' | 'server' | 'machine';
  /** With `kind: "runner"` or `"mac"`: the remote runner or Mac the run was sent to (contracts/remote-runners.md). */
  runnerId?: string;
  /** With `kind: "machine"`: the person's cloud machine (`where: "machine"`). */
  machineId?: string;
  /** With `kind: "mac"`: the Mac's name when the run started ("on Alex's Mac"). */
  name?: string;
  /**
   * With `kind: "mac"`: what clients show instead of a cost, fixed at start ("Your Claude plan",
   * "Your OpenAI API key"). Absent on a Mac run started before 2026-11-28.
   */
  plan?: string;
}

/** One file a run changed, as counted once the run ended (`Run.fileChanges`). */
export interface RunFileChange {
  /** The workspace path the run changed. */
  path: string;
  nodeId: string;
  /** The run's last version of the file. */
  version: number;
  /** The version before the run's first save of it; 0 when the run created the file. */
  baseVersion: number;
  /** Lines added and removed from `baseVersion` to `version`; null when the file isn't text or is too large to compare. */
  added: number | null;
  removed: number | null;
}

/** What a run changed, file by file, with line counts: the Inbox's review rows. */
export interface RunFileChanges {
  files: RunFileChange[];
  /** Changed paths that could not be counted: moved or deleted since, or never saved by the run. */
  missing: string[];
  /** The files that were at the missing paths while the run went, by path, as far as the log says. Counts from before this was kept don't say. */
  missingIds?: Record<string, string>;
  /** Lines added and removed across the files that could be compared. */
  added: number;
  removed: number;
  countedAt: string;
  /**
   * The workspace's newest change by then (storage's cursor), so later than every save of the run: a
   * search index that has it knows each of these files. Counts from before this was kept don't say.
   */
  cursor?: number;
}

/** A person, as shown next to a run or an approval. */
export interface PersonRef {
  userId: string;
  name: string;
}

/**
 * What `turn-ended` answers the runner when an agent's prompt ends (contracts/agent-swarms.md,
 * "Runner protocol"): finish the run, prompt the agent again with `text` (a queued message, or a
 * lead whose helpers all ended during its turn), or park it while its helpers work.
 */
export type TurnAnswer = { next: 'finish' } | { next: 'prompt'; text: string } | { next: 'park' };

/** A run's last `turn-ended` and its answer, so a repeat of the same turn is answered the same. */
export interface RunTurnEnded {
  turn: number;
  answer: TurnAnswer;
  at: string;
  /** The run's working time so far, all turns together, as the runner reported it. */
  workingSeconds?: number;
}

/** Where a run sits in a tree of runs started by runs (contracts/agent-swarms.md, "Run"). */
export interface RunTree {
  parentRunId: string | null;
  rootRunId: string | null;
  depth: number;
  swarmId: string | null;
  /** A helper on its person's own plan: the Mac's and the cloud machine's check 2 let it through. */
  plan?: RunPlanHelper | null;
}

/**
 * A helper on its person's own plan (contracts/agent-swarms.md, "Plans"): started from a
 * `start_helpers` card its person answered (`answeredBy`), for its lead run (`leadRunId`), which
 * runs at the same Mac or cloud machine. The place's check 2 checks the lead again at that moment.
 */
export interface RunPlanHelper {
  leadRunId: string;
  answeredBy: string;
}

export const DEFAULT_BUDGET: RunBudget = { maxCostCents: 500, maxMinutes: 30 };
export const BUDGET_LIMITS = { maxCostCents: 100_000, maxMinutes: 24 * 60 } as const;
export const EMPTY_USAGE: RunUsage = { inputTokens: 0, outputTokens: 0, costCents: 0 };
