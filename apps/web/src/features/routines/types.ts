/*
 * Routines as the API sends them (contracts/routines.md): the Routine, its triggers, its firings
 * and the Inbox's `routine_paused` notices. Times are ISO 8601 strings.
 */
import type { Effort } from "@/lib/effort";

export type RunMode = "ask_before_changes" | "accept_edits" | "auto" | "full_access";

export interface PersonRef {
  userId: string;
  name: string;
}

export type RoutineState = "active" | "paused";

export type PausedReason = "manual" | "failures" | "owner_left" | "lost_access" | "taken_over" | "plugin_disconnected" | "combined";

export type EventKind = "file.created" | "file.updated" | "file.deleted" | "task.created" | "task.status_changed";

export const EVENT_KINDS: readonly EventKind[] = ["file.created", "file.updated", "file.deleted", "task.created", "task.status_changed"];

export type TriggerKind = "schedule" | "event" | "webhook" | "plugin";

export interface ScheduleTrigger {
  id: string;
  kind: "schedule";
  cron: string;
  timeZone: string;
  /** The next slot; null while paused. */
  nextAt: string | null;
}

export interface EventTrigger {
  id: string;
  kind: "event";
  on: EventKind[];
  /** A glob relative to the routine's folder; null: anything in it. */
  path: string | null;
  /** For task events: the new status must be one of these; null: any. */
  status: string[] | null;
}

export interface WebhookTrigger {
  id: string;
  kind: "webhook";
  hookId: string;
  /** Where to send it: `POST`, signed. */
  url: string;
}

/**
 * What happens in a plugin account (contracts/routines.md, "Plugin"): new mail in a mailbox. A
 * routine saved before other providers' events were taken away may still name one of theirs.
 */
export type PluginEvent = "email.received" | "email.reply";

export type ConditionField = "from" | "to" | "subject" | "text" | "has_file";
export type ConditionOp = "is" | "is_not" | "at" | "not_at" | "has_any" | "has_none" | "yes" | "no";

/** One "Only if" line; all of a trigger's must hold. */
export interface PluginCondition {
  field: ConditionField;
  op: ConditionOp;
  values: string[];
}

export interface PluginTrigger {
  id: string;
  kind: "plugin";
  accountId: string;
  /** The account as it is now; null once it was removed. */
  account: { id: string; handle: string; provider: string; providerName: string; status: string } | null;
  event: PluginEvent;
  conditions: PluginCondition[];
}

export type Trigger = ScheduleTrigger | EventTrigger | WebhookTrigger | PluginTrigger;

/** What a trigger is sent as, in a create or a change. An `id` of the same kind keeps it. */
export type TriggerInput =
  | { id?: string; kind: "schedule"; cron: string; timeZone?: string }
  | { id?: string; kind: "event"; on: EventKind[]; path?: string | null; status?: string[] | null }
  | { id?: string; kind: "webhook" }
  | { id?: string; kind: "plugin"; accountId: string; event: PluginEvent; conditions: PluginCondition[] };

export type RoutineAction =
  | { kind: "chat"; chatId?: string | null }
  | { kind: "task"; title: string; description: string; status: string };

export type RoutineActionInput = { kind: "chat" } | { kind: "task"; title: string; description?: string; status?: string };

export interface RoutineFolder {
  teamId: string;
  projectId: string | null;
  /** The folder's name: the team's, or the project's. */
  name: string;
  /** `/Marketing`, `/Marketing/Spring launch`. */
  path: string;
}

export interface RoutineAgent {
  id: string;
  name: string;
  /** May be Auto, `{ provider: "auto", id: "auto" }` (contracts/model-routing.md). */
  model: { provider: string; id: string };
  where?: string | null;
  /** How hard its runs think; null or left out: the defaults (contracts/model-routing.md). */
  effort?: Effort | null;
}

export interface RoutineBudget {
  /** null: the workspace's default. */
  maxCostCents: number | null;
  maxMinutes: number | null;
}

export type FiringKind = "schedule" | "event" | "webhook" | "manual" | "plugin";
export type FiringStatus = "starting" | "started" | "skipped" | "failed_to_start";
export type SkipReason = "still_running" | "daily_limit" | "budget_spent" | "paused" | "missed" | "lost_access" | "suspended";

export interface LastFiring {
  id: string;
  kind: FiringKind;
  status: FiringStatus;
  reason: SkipReason | null;
  at: string;
  runId: string | null;
}

/** One folder a routine works for (contracts/routines.md, "Lanes"): a team folder, its run kept to it. */
export interface RoutineLane {
  id: string;
  name: string;
  /** Null once its team folder is gone. */
  folder: { teamId: string; projectId: null; name: string; path: string } | null;
  /** Its own keeper; null: the routine's. */
  keeper: PersonRef | null;
  inputs: Array<{ name: string; value: string }>;
}

export type Weekday = "sunday" | "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday";

/** By when a keeper keeps a firing's results: the first such moment after the firing. */
export interface RoutineDeadline {
  /** `HH:MM`. */
  time: string;
  /** Null: any day. */
  day: Weekday | null;
  timeZone: string;
}

/** Who keeps what a routine makes, by when, and who gets it otherwise (contracts/routines.md, "Keeper"). */
export interface RoutineKeeper extends PersonRef {
  backup: PersonRef | null;
  deadline: RoutineDeadline | null;
}

export type ResultState = "queued" | "running" | "review" | "done" | "failed" | "skipped";

/** What one firing made for one lane (contracts/routines.md, "Results"). */
export interface RoutineResult {
  id: string;
  firingId: string;
  /** Null for a routine without lanes. */
  lane: { id: string; name: string } | null;
  folder: { teamId: string | null; name: string; path: string } | null;
  state: ResultState;
  /** Its deadline passed before it was handled. */
  late: boolean;
  reason: SkipReason | null;
  error: string | null;
  run: { id: string; status: string } | null;
  taskId: string | null;
  keeper: PersonRef | null;
  /** Who has it in their Inbox now. */
  holder: PersonRef | null;
  handedOver: { at: string; why: "away" | "late" } | null;
  dueAt: string | null;
  review: { files: number; kept: number | null; rewound: number | null; handledAt: string | null } | null;
  createdAt: string;
}

/** Copies of one routine, one per team folder, that can become one routine with lanes. */
export interface CopyGroup {
  name: string;
  routineIds: string[];
  lanes: Array<{ routineId: string; name: string; folder: { teamId: string; projectId: null; name: string; path: string } }>;
  instruction: string;
}

export interface Routine {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  folder: RoutineFolder;
  owner: PersonRef;
  agent: RoutineAgent;
  mode: RunMode;
  /**
   * Its runs plan first (contracts/agent-runs.md, "Plan first"): each researches, proposes a plan
   * and changes nothing until the owner approves it, then works in `mode`. Older servers leave it out.
   */
  planFirst?: boolean;
  budget: RoutineBudget;
  instruction: string;
  action: RoutineAction;
  triggers: Trigger[];
  /** `maxHelpers`: agents each of its runs may start (contracts/agent-swarms.md, "Routines"); 0 or left out: none. */
  limits: { maxLanesAtOnce: number; maxRunsPerDay: number; maxHelpers?: number };
  /** `[]` for a routine without lanes. */
  lanes: RoutineLane[];
  keeper: RoutineKeeper | null;
  /** The routine with lanes this copy was combined into; `name` null when the caller can't see it. */
  combinedInto: { id: string; name: string | null } | null;
  state: RoutineState;
  pausedReason: PausedReason | null;
  pausedAt: string | null;
  pausedBy: PersonRef | null;
  runsToday: number;
  nextRunAt: string | null;
  lastFiring: LastFiring | null;
  /** The caller owns it: they may change it, run it now and rotate its secret. */
  canEdit: boolean;
  /** The caller may pause, resume and delete it: its owner, or an owner or admin. */
  canManage: boolean;
  createdAt: string;
  updatedAt: string;
  /** Shown once: on a create or change that adds a webhook, a rotation, a take-over. */
  webhookSecret?: string;
}

export interface CreateRoutineInput {
  name: string;
  description?: string;
  folder: { teamId: string; projectId?: string | null };
  agent?: { id: string; model?: { provider: string; id: string }; where?: `runner:${string}` | "auto" | null; effort?: Effort | null };
  mode?: RunMode;
  /** Default false. */
  planFirst?: boolean;
  budget?: { maxCostCents?: number | null; maxMinutes?: number | null };
  instruction: string;
  action?: RoutineActionInput;
  triggers: TriggerInput[];
  limits?: { maxLanesAtOnce?: number; maxRunsPerDay?: number; maxHelpers?: number };
  lanes?: LaneInput[];
  keeper?: KeeperInput | null;
}

/** A lane as a create or a change sends it: an `id` it has keeps it. */
export interface LaneInput {
  id?: string;
  name: string;
  folder: { teamId: string };
  keeperId?: string | null;
  inputs?: Array<{ name: string; value: string }>;
}

export interface KeeperInput {
  userId: string;
  backupUserId?: string | null;
  deadline?: { time: string; day?: Weekday | null; timeZone?: string } | null;
}

export type UpdateRoutineInput = Partial<Omit<CreateRoutineInput, "description">> & { description?: string | null };

export interface FiringChange {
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

export interface Firing {
  id: string;
  routineId: string;
  trigger: { id: string | null; kind: FiringKind };
  scheduledFor: string | null;
  receivedAt: string;
  status: FiringStatus;
  reason: SkipReason | null;
  error: string | null;
  /** The run it started, as the run is now. */
  run: { id: string; status: string } | null;
  /** One plain line: "Schedule, Monday 23 November 09:00 (Europe/London)". */
  summary: string;
  changes: FiringChange[] | null;
  total: number | null;
  /** A webhook's body, to the owner only. */
  payload: FiringPayload | null;
  by: PersonRef | null;
  /** A plugin event's firing: what Otterflo read of each event, and why it matched, to the owner only. */
  plugin?: FiringPlugin | null;
  /** One per lane (then `run` is null), or one for a routine with a keeper; null otherwise. */
  results?: RoutineResult[] | null;
  createdAt: string;
}

/** What Otterflo read of an item to check a trigger's conditions. */
export interface PluginItem {
  from: string | null;
  to: string[];
  subject: string | null;
  text: string | null;
  /** Where to open it at the provider, when it gave one. */
  url?: string | null;
}

export interface FiringPluginEvent {
  triggerId: string;
  event: PluginEvent;
  account: { id: string; handle: string; provider: string };
  resource: { kind: string; id: string };
  at: string;
  /** The owner's only, and only when Otterflo read it. */
  item: PluginItem | null;
  matched: string[] | null;
  /** Held back from this reader: "sender and subject for Alex only". */
  hidden: boolean;
}

export interface FiringPlugin {
  events: FiringPluginEvent[];
  total: number;
  problem: { code: "reconnect" | "read_off" | "not_usable" | "unreachable" | "unreadable"; account: string } | null;
}

/** An account W152's picker offers, with whether a routine in the folder could start on it. */
export interface PluginTriggerAccount {
  id: string;
  provider: string;
  providerName: string;
  group: string;
  /** Its own name ("Acme support inbox"); older servers send none. */
  name?: string;
  handle: string;
  owner: "you" | "workspace";
  status: string;
  usable: boolean;
  why: string | null;
  /** "Email (IMAP) · hello@acme.example · Acme’s · Sales can use it". */
  line: string;
  events: Array<{ event: PluginEvent; label: string; hint: string }>;
}

export interface PluginTriggerAccounts {
  folder: { name: string; path: string };
  /** The server can use Otterflo Cloud's plugins now. */
  cloud: boolean;
  accounts: PluginTriggerAccount[];
}

/** W153's "9 emails from the last 7 days match". */
export interface PluginPreview {
  supported: boolean;
  days?: number;
  matches?: number;
  checked?: number;
  items?: Array<{ at: string | null; from: string | null; subject: string | null }>;
}

export interface WebhookSecret {
  hookId: string;
  url: string;
  secret: string;
}

export interface RoutineNotice {
  id: string;
  kind: "routine_paused";
  reason: PausedReason;
  /** One plain sentence. */
  message: string;
  routine: { id: string; name: string; owner: PersonRef };
  createdAt: string;
  doneAt: string | null;
}
