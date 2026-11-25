/*
 * Routines as the API sends them (contracts/routines.md): the Routine, its triggers, its firings
 * and the Inbox's `routine_paused` notices. Times are ISO 8601 strings.
 */

export type RunMode = "ask_before_changes" | "accept_edits" | "full_access";

export interface PersonRef {
  userId: string;
  name: string;
}

export type RoutineState = "active" | "paused";

export type PausedReason = "manual" | "failures" | "owner_left" | "lost_access" | "taken_over";

export type EventKind = "file.created" | "file.updated" | "file.deleted" | "task.created" | "task.status_changed";

export const EVENT_KINDS: readonly EventKind[] = ["file.created", "file.updated", "file.deleted", "task.created", "task.status_changed"];

export type TriggerKind = "schedule" | "event" | "webhook";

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

export type Trigger = ScheduleTrigger | EventTrigger | WebhookTrigger;

/** What a trigger is sent as, in a create or a change. An `id` of the same kind keeps it. */
export type TriggerInput =
  | { id?: string; kind: "schedule"; cron: string; timeZone?: string }
  | { id?: string; kind: "event"; on: EventKind[]; path?: string | null; status?: string[] | null }
  | { id?: string; kind: "webhook" };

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
  model: { provider: string; id: string };
  where?: string | null;
}

export interface RoutineBudget {
  /** null: the workspace's default. */
  maxCostCents: number | null;
  maxMinutes: number | null;
}

export type FiringKind = "schedule" | "event" | "webhook" | "manual";
export type FiringStatus = "starting" | "started" | "skipped" | "failed_to_start";
export type SkipReason = "still_running" | "daily_limit" | "budget_spent" | "paused" | "missed" | "lost_access";

export interface LastFiring {
  id: string;
  kind: FiringKind;
  status: FiringStatus;
  reason: SkipReason | null;
  at: string;
  runId: string | null;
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
  budget: RoutineBudget;
  instruction: string;
  action: RoutineAction;
  triggers: Trigger[];
  limits: { maxRunsPerDay: number };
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
  agent?: { id: string; model?: { provider: string; id: string }; where?: `runner:${string}` | null };
  mode?: RunMode;
  budget?: { maxCostCents?: number | null; maxMinutes?: number | null };
  instruction: string;
  action?: RoutineActionInput;
  triggers: TriggerInput[];
  limits?: { maxRunsPerDay?: number };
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
  createdAt: string;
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
