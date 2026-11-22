// Shapes from contracts/agent-runs.md, shared by the run entities, DTOs and services.
// Framework-free with relative imports only, so entity files can use it.

export const RUN_KINDS = ['chat', 'task'] as const;
export type RunKind = (typeof RUN_KINDS)[number];

export const RUN_STATUSES = ['queued', 'running', 'waiting_approval', 'finished', 'failed', 'stopped'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

/** A run in one of these is still going: the agent may act, and its MCP token works. */
export const ACTIVE_RUN_STATUSES: readonly RunStatus[] = ['queued', 'running', 'waiting_approval'];

export function isActiveStatus(status: string): boolean {
  return (ACTIVE_RUN_STATUSES as readonly string[]).includes(status);
}

export const SANDBOX_KINDS = ['docker', 'runner', 'desktop', 'hosted'] as const;
export type SandboxKind = (typeof SANDBOX_KINDS)[number];

/**
 * How much a run may do without asking, on top of the workspace's tool rules: Ask before
 * changes (the default), Accept edits or Full access. The sandbox's approval presets
 * (packages/sandbox) use the same names with dashes.
 */
export const RUN_MODES = ['ask_before_changes', 'accept_edits', 'full_access'] as const;
export type RunMode = (typeof RUN_MODES)[number];
export const DEFAULT_RUN_MODE: RunMode = 'ask_before_changes';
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

/** `costCents` is null when the model has no price in the worker's price table. */
export interface RunUsage {
  inputTokens: number;
  outputTokens: number;
  costCents: number | null;
}

export interface RunSandbox {
  kind: SandboxKind;
}

/** A person, as shown next to a run or an approval. */
export interface PersonRef {
  userId: string;
  name: string;
}

export const DEFAULT_BUDGET: RunBudget = { maxCostCents: 500, maxMinutes: 30 };
export const BUDGET_LIMITS = { maxCostCents: 100_000, maxMinutes: 24 * 60 } as const;
export const EMPTY_USAGE: RunUsage = { inputTokens: 0, outputTokens: 0, costCents: 0 };
