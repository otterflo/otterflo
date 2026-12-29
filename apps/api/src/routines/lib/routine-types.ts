// Shapes from contracts/routines.md, shared by the entities, DTOs and services.
// Framework-free with relative imports only, so entity files can use it.
import type { Effort } from '../../runs/lib/effort.js';
import type { GithubFiring, GithubTrigger } from '../../github/lib/github-types.js';
import { GOING_RUN_STATUSES, type RunModel } from '../../runs/lib/run-types.js';
import { HELPERS_SETTINGS_RANGE } from '../../swarms/lib/limits.js';

export const ROUTINE_STATES = ['active', 'paused'] as const;
export type RoutineState = (typeof ROUTINE_STATES)[number];

export const PAUSED_REASONS = ['manual', 'failures', 'owner_left', 'lost_access', 'taken_over', 'plugin_disconnected', 'combined'] as const;
export type PausedReason = (typeof PAUSED_REASONS)[number];
/** What Otterflo pauses one for by itself; the other reasons are a person's. */
export const OWN_PAUSES: readonly PausedReason[] = ['failures', 'owner_left', 'lost_access', 'plugin_disconnected'];

/**
 * What a `routine_paused` Inbox item can say (`routine_notices.reason`): every reason to pause but
 * `combined`, which tells nobody (contracts/routines.md, "Pausing"). The table's check holds these.
 */
export const NOTICE_REASONS = ['manual', 'failures', 'owner_left', 'lost_access', 'taken_over', 'plugin_disconnected'] as const satisfies readonly PausedReason[];
export type NoticeReason = (typeof NOTICE_REASONS)[number];

export const TRIGGER_KINDS = ['schedule', 'event', 'webhook', 'github', 'plugin'] as const;
export type TriggerKind = (typeof TRIGGER_KINDS)[number];

/** What a firing came from: a trigger, or the owner's "Run now". */
export const FIRING_KINDS = ['schedule', 'event', 'webhook', 'manual', 'github', 'plugin'] as const;
export type FiringKind = (typeof FIRING_KINDS)[number];

export const FIRING_STATUSES = ['starting', 'started', 'skipped', 'failed_to_start'] as const;
export type FiringStatus = (typeof FIRING_STATUSES)[number];

/** `suspended`: the server's admins suspended the workspace (contracts/product-api.md, "Suspended workspaces"). */
export const SKIP_REASONS = ['still_running', 'daily_limit', 'budget_spent', 'paused', 'missed', 'lost_access', 'suspended'] as const;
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
  /** Changes kept per routine (contracts/routines.md, "Changes"). */
  versionsKept: 200,
  /** A webhook's body, and what of it is stored and given to the agent. */
  hookBodyBytes: 256 * 1024,
  hookStoredBytes: 64 * 1024,
  /** Changes one debounce window lists (`total` counts all). */
  changesListed: 50,
  /** Older slots recorded as missed after downtime. */
  missedRecorded: 20,
  /** Lanes a routine may have (contracts/routines.md, "Lanes"), and their parts. */
  lanes: 50,
  laneName: 60,
  laneInputs: 10,
  laneInputName: 40,
  laneInputValue: 2_000,
  /** Lane runs of one routine going at once: at most, and by default. */
  maxLanesAtOnce: 10,
  defaultLanesAtOnce: 3,
  /**
   * Agents each of its runs may start (contracts/routines.md, "Agents its runs start"): 0, the
   * default, turns them off. The workspace's `helpers.routines.maxPerLead` caps it below this.
   */
  maxHelpers: HELPERS_SETTINGS_RANGE.routines.maxPerLead.max,
} as const;

/**
 * A run still going, as SQL: queued, running, waiting for an approval, or waiting for the agents it
 * started (contracts/routines.md, "Limits and firings"). A routine's helpers carry its `routineId`,
 * so a tree counts as going until its last run ended.
 */
export const GOING_RUN_SQL = `(${GOING_RUN_STATUSES.map((status) => `'${status}'`).join(', ')})`;

/**
 * Where a result's start stands (`routine_results.status`, contracts/routines.md, "Results"):
 * `queued` waits for a free slot, `starting` is being started, then `started`, `skipped` or
 * `failed_to_start`. What people see (`state`) is worked out from it and the run.
 */
export const RESULT_STATUSES = ['queued', 'starting', 'started', 'skipped', 'failed_to_start'] as const;
export type ResultStatus = (typeof RESULT_STATUSES)[number];

/** A result as people see it (contracts/routines.md, "Results"). */
export const RESULT_STATES = ['queued', 'running', 'review', 'done', 'failed', 'skipped'] as const;
export type ResultState = (typeof RESULT_STATES)[number];

/** Why a result went to someone other than its keeper: they couldn't take it, or its deadline passed. */
export const HANDED_REASONS = ['away', 'late'] as const;
export type HandedReason = (typeof HANDED_REASONS)[number];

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

/** Something that happens in a plugin account (contracts/routines.md, "Plugin"). */
export interface PluginTrigger {
  id: string;
  kind: 'plugin';
  accountId: string;
  event: PluginEvent;
  conditions: PluginCondition[];
}

/** A comment on a task's pull request, or a failed check (contracts/routines.md, "GitHub"); a plugin's event. */
export type Trigger = ScheduleTrigger | EventTrigger | WebhookTrigger | GithubTrigger | PluginTrigger;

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
  /** A real model, or Auto (`{ provider: "auto", id: "auto" }`, the built-in agent only: contracts/model-routing.md). */
  model: RunModel;
  /** The effort its runs start at (contracts/model-routing.md, "Effort"). Absent or null: its owner's default, else the workspace's. */
  effort?: Effort | null;
  /**
   * A remote runner its runs go to, `runner:<id>` (contracts/remote-runners.md), or `auto`: where the
   * workspace sends runs Otterflo starts, at each firing (contracts/run-locations.md). Absent: the deployment's runners.
   */
  where?: `runner:${string}` | 'auto' | null;
}

/** One input a lane's run gets after the instruction: "Project: Spring launch". */
export interface LaneInputValue {
  name: string;
  value: string;
}

/** One folder a routine with lanes works for (contracts/routines.md, "Lanes"), as `routines.lanes` stores it. */
export interface Lane {
  /** `ln_` and 10 characters, unique within the routine. */
  id: string;
  name: string;
  /** Its team folder: a share root, which the lane's run is kept to. */
  teamId: string;
  /** The lane's own keeper, or null for the routine's. */
  keeperId: string | null;
  inputs: LaneInputValue[];
}

export const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** By when a keeper keeps a firing's results: the first such moment after the firing (contracts/routines.md, "Keeper"). */
export interface Deadline {
  /** `HH:MM`, 24-hour. */
  time: string;
  /** Null: any day. */
  day: Weekday | null;
  timeZone: string;
}

/** Who keeps what a routine makes, by when, and who gets it otherwise (`routines.keeper`). */
export interface Keeper {
  userId: string;
  backupUserId: string | null;
  deadline: Deadline | null;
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
  /** The share root of the team folder it was in: the routine may have moved since. Not shown. */
  rootId?: string;
  kind: EventKind;
  path: string;
  taskId?: string;
  title?: string;
  from?: string | null;
  to?: string | null;
  by: string | null;
  at: string;
}

/** A change as the agent and the routine's readers get it. */
export function shownChange({ key: _key, rootId: _rootId, ...change }: FiringChange): Omit<FiringChange, 'key' | 'rootId'> {
  return change;
}

export interface FiringPayload {
  contentType: string | null;
  bytes: number;
  truncated: boolean;
  text: string;
}

// --- plugin triggers (contracts/routines.md, "Plugin") ------------------------------------------

/** The events a plugin trigger can start on: new mail, from the cloud's IMAP watcher (`provider.event` `email.received`). */
export const PLUGIN_EVENTS = ['email.received', 'email.reply'] as const;
export type PluginEvent = (typeof PLUGIN_EVENTS)[number];

export const CONDITION_FIELDS = ['from', 'to', 'subject', 'text', 'has_file'] as const;
export type ConditionField = (typeof CONDITION_FIELDS)[number];

export const CONDITION_OPS = ['is', 'is_not', 'at', 'not_at', 'has_any', 'has_none', 'yes', 'no'] as const;
export type ConditionOp = (typeof CONDITION_OPS)[number];

/** One "Only if" line: all of a trigger's must hold. */
export interface PluginCondition {
  field: ConditionField;
  op: ConditionOp;
  values: string[];
}

/** What Otterflo read of an item to check conditions: the owner's to see. */
export interface PluginItem {
  from: string | null;
  to: string[];
  subject: string | null;
  text: string | null;
  /** Where the person opens it at the provider, when the provider gives one. */
  url: string | null;
}

/** Why a plugin firing failed before any run. */
export const PLUGIN_PROBLEMS = ['reconnect', 'read_off', 'not_usable', 'unreachable', 'unreadable'] as const;
export type PluginProblemCode = (typeof PLUGIN_PROBLEMS)[number];

/** One event a plugin firing lists, as stored (`routine_firings.plugin`). */
export interface FiringPluginEvent {
  /** The cloud's event id: an event delivered twice is listed once. Not shown. */
  key: string;
  triggerId: string;
  event: PluginEvent;
  account: { id: string; handle: string; provider: string };
  resource: { kind: string; id: string };
  at: string;
  /** Read for the conditions; the owner's only. */
  item: PluginItem | null;
  /** Why it matched, in words; the owner's only. */
  matched: string[] | null;
}

export interface FiringPlugin {
  events: FiringPluginEvent[];
  total: number;
  problem: { code: PluginProblemCode; account: string } | null;
}

/** An event in a routine's open window of plugin events (`routine_plugin_pending.events`). */
export interface PendingPluginEvent {
  key: string;
  triggerId: string;
  accountId: string;
  type: string;
  resource: { kind: string; id: string };
  occurredAt: string;
  receivedAt: string;
}
