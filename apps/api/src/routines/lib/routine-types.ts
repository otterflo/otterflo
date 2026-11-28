// Shapes from contracts/routines.md, shared by the entities, DTOs and services.
// Framework-free with relative imports only, so entity files can use it.
import type { GithubFiring, GithubTrigger } from '../../github/lib/github-types.js';
import type { RunModel } from '../../runs/lib/run-types.js';

export const ROUTINE_STATES = ['active', 'paused'] as const;
export type RoutineState = (typeof ROUTINE_STATES)[number];

export const PAUSED_REASONS = ['manual', 'failures', 'owner_left', 'lost_access', 'taken_over', 'plugin_disconnected'] as const;
export type PausedReason = (typeof PAUSED_REASONS)[number];

export const TRIGGER_KINDS = ['schedule', 'event', 'webhook', 'github'] as const;
export type TriggerKind = (typeof TRIGGER_KINDS)[number];

/** What a firing came from: a trigger, or the owner's "Run now". */
export const FIRING_KINDS = ['schedule', 'event', 'webhook', 'manual', 'github'] as const;
export type FiringKind = (typeof FIRING_KINDS)[number];

export const FIRING_STATUSES = ['starting', 'started', 'skipped', 'failed_to_start'] as const;
export type FiringStatus = (typeof FIRING_STATUSES)[number];

export const SKIP_REASONS = ['still_running', 'daily_limit', 'budget_spent', 'paused', 'missed', 'lost_access'] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

export const EVENT_KINDS = ['file.created', 'file.updated', 'file.deleted', 'task.created', 'task.status_changed'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export const ACTION_KINDS = ['chat', 'task'] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

export const LIMITS = {
  /** Routines a workspace may have. */
  perWorkspace: 100,
  triggers: 5,
  instruction: 8_000,
  name: 100,
  description: 2_000,
  title: 200,
  taskDescription: 20_000,
  glob: 200,
  maxRunsPerDay: 288,
  defaultRunsPerDay: 24,
  /** A schedule may fire at most every this many minutes. */
  scheduleMinutes: 5,
  /** Firings kept per routine. */
  firingsKept: 500,
  /** A webhook's body, and what of it is stored and given to the agent. */
  hookBodyBytes: 256 * 1024,
  hookStoredBytes: 64 * 1024,
  /** Changes one debounce window lists (`total` counts all). */
  changesListed: 50,
  /** Older slots recorded as missed after downtime. */
  missedRecorded: 20,
} as const;

/** How long changes to one routine coalesce into one firing. */
export const DEBOUNCE_MS = 60_000;
/** The latest slot that passed fires after downtime only if it is at most this old. */
export const CATCH_UP_MS = 60 * 60 * 1000;
/** Three firings in a row that fail pause the routine. */
export const FAILURES_TO_PAUSE = 3;
/** The agent id the routine's own writes carry: "<routine> for <owner>". */
export const ROUTINE_AGENT_ID = 'routine';

export interface ScheduleTrigger {
  id: string;
  kind: 'schedule';
  cron: string;
  timeZone: string;
  /** The next slot, ISO 8601; null while paused. */
  nextAt: string | null;
}

export interface EventTrigger {
  id: string;
  kind: 'event';
  on: EventKind[];
  path: string | null;
  status: string[] | null;
}

export interface WebhookTrigger {
  id: string;
  kind: 'webhook';
}

export type { GithubFiring, GithubTrigger };

/** A comment on a task's pull request, or a failed check (contracts/routines.md, "GitHub"). */
export type Trigger = ScheduleTrigger | EventTrigger | WebhookTrigger | GithubTrigger;

export interface ChatAction {
  kind: 'chat';
}

export interface TaskAction {
  kind: 'task';
  title: string;
  description: string;
  status: string;
}

export type Action = ChatAction | TaskAction;

export interface RoutineAgent {
  id: string;
  name: string;
  model: RunModel;
  /** A remote runner its runs go to, `runner:<id>` (contracts/remote-runners.md); absent: the deployment's runners. */
  where?: `runner:${string}` | null;
}

/** The budget as set: null fields take the workspace's default. */
export interface RoutineBudget {
  maxCostCents: number | null;
  maxMinutes: number | null;
}

/** One change a firing lists, as the agent gets it. */
export interface FiringChange {
  /** Dedupes a change delivered twice. Not shown. */
  key?: string;
  kind: EventKind;
  path: string;
  taskId?: string;
  title?: string;
  from?: string | null;
  to?: string | null;
  by: string | null;
  at: string;
}

export interface FiringPayload {
  contentType: string | null;
  bytes: number;
  truncated: boolean;
  text: string;
}
