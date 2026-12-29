import type { RunFileChanges } from "@/features/chats/run-types";
import type { PluginApproval } from "@/features/plugins/types";
import type { RunLocationFields } from "@/features/run-locations/types";
import type { Effort } from "@/lib/effort";
import type { RunStatus, TaskAssignee, TaskPriority, TaskStatus } from "@otterflo/ui/lib/tasks";

/*
 * Tasks API and agent runs, as contracts/tasks-api.md and contracts/agent-runs.md describe them.
 * Times are ISO 8601 strings; dates (`due`, `targetDate`) are YYYY-MM-DD.
 */

export type { RunStatus, TaskPriority, TaskStatus };

export type ProjectStatus = "backlog" | "planned" | "in_progress" | "paused" | "completed" | "canceled";

/** How much a run may do without asking. */
export type RunMode = "ask_before_changes" | "accept_edits" | "auto" | "full_access";

/** Where a coding agent runs. The built-in agent always runs on the server's own runner and takes none. */
/** `mac`: the person's own Mac, with their own Claude Code (contracts/remote-runners.md, "A person's Mac"). */
export type SandboxKind = "docker" | "runner" | "desktop" | "hosted" | "mac";

/** A person or an agent: an assignee, a project's lead, who started a task's latest run. */
export type Ref = TaskAssignee;

/** Who made a change, as the storage service records it: a person, or an agent for a person. */
export interface AuthorRef {
  userId: string;
  name: string;
  agent: { id: string; name: string } | null;
}

/**
 * Who did an activity item or wrote a comment (contracts/tasks-api.md, "Shapes"): the run behind it,
 * and, when that run is an agent another run started, its lead's agent ("OpenCode, started by
 * Claude Code for Alex"). Servers from before 2026-12-06 send neither.
 */
export interface ActivityAuthor extends AuthorRef {
  runId?: string | null;
  lead?: { agent: { id: string; name: string } } | null;
}

/** The agent run on a task while it is queued, running or waiting for an approval. */
export interface TaskRunning {
  runId: string;
  agentName: string;
  /** The person the run acts for: "<agentName> for <startedFor>". */
  startedFor: string;
  startedAt: string;
}

/** The task's newest agent run, of any status, from the list's own query (contracts/tasks-api.md). */
export interface TaskLastRun {
  status: RunStatus;
  /** How many files the run changed. */
  changedFiles: number;
  /** The agent that ran, or null when the run doesn't say. Older servers leave it out. */
  agent?: { id: string; name: string } | null;
}

/** The newest run on a task that another agent started (contracts/agent-swarms.md, "Task"): the task is a subagent's. */
export interface TaskHelperOf {
  runId: string | null;
  swarmId?: string;
  /** Older servers send its name alone. */
  leadAgent: { id: string; name: string } | string;
  /** The lead's task, or null when a chat led it. */
  leadTaskId: string | null;
  startedFor: string;
}

export interface TaskSummary {
  /** `MKT-12`. Null only for a file without an ID (see `error`). */
  id: string | null;
  title: string;
  /** The task's own icon (front matter `icon`: contracts/icons-and-design-links.md), or null. Older servers leave it out. */
  icon?: string | null;
  status: TaskStatus | null;
  priority: TaskPriority | null;
  assignee: Ref | null;
  labels: string[];
  due: string | null;
  /** A fractional index, ordering the task within its column. */
  rank: string | null;
  teamId: string | null;
  projectId: string | null;
  /** Workspace path of the task file. */
  path: string;
  updatedAt: string;
  /** Why the file is not a valid task, in plain words, or null. */
  error: string | null;
  /**
   * The task file's node. Optional, like the three fields after it, only while servers from
   * before "Files that don't read cleanly" (contracts/tasks-api.md) may answer.
   */
  nodeId?: string | null;
  /** The file had slips the API read past (a colon in a title, `status: Doing`); it reads as valid. */
  recovered?: boolean;
  /** The file version the fields in `unreadFields` come from; null when the file never read cleanly. */
  lastGoodVersion?: number | null;
  /** Fields shown from `lastGoodVersion` because the file's own can't be read now, such as `["status"]`. */
  unreadFields?: string[];
  running: TaskRunning | null;
  /** The newest agent run on the task, or null when it has none. Only the file that owns the ID has one. */
  lastRun: TaskLastRun | null;
  /** When the task file was made. Optional only while servers from before lists had it may answer. */
  createdAt?: string | null;
  /** Who made the task: its file's first author, with `agent` when an agent made it for them. */
  createdBy?: AuthorRef | null;
  /** Who looks at the work before it is done: a person. Older servers leave it out, like the ones below. */
  reviewer?: Ref | null;
  /** Who started the newest run, so the person it worked for. It can be set without a run: `lastRun` says whether there was one. */
  startedBy?: Ref | null;
  /** The design the task itself names (front matter `design`): its folder's path. */
  design?: string | null;
  /** The task whose agent started this one's agent. */
  parent?: { id: string; title: string | null } | null;
  helperOf?: TaskHelperOf | null;
  /** The designs linked to it that the person can open, by their folders' ids. Only the whole list has them. */
  designs?: string[];
}

export interface Task extends TaskSummary {
  /** Markdown, the body of the task file. */
  description: string;
  nodeId: string;
  /** The file version: send it back as `baseVersion`. */
  version: number;
  startedBy: Ref | null;
  createdAt: string | null;
  createdBy: AuthorRef | null;
  updatedBy: AuthorRef | null;
}

export interface Project {
  id: string;
  teamId: string | null;
  /** The folder's name. */
  name: string;
  status: ProjectStatus | null;
  lead: Ref | null;
  targetDate: string | null;
  /** The project's folder, such as `/Marketing/Spring launch`. */
  path: string;
  nodeId: string | null;
  /** The project's own icon (project.md's `icon`), or null. Older servers leave it out. */
  icon?: string | null;
  /** `done` counts tasks in Done; `total` every task but canceled ones. */
  progress: { done: number; total: number };
  error: string | null;
}

export interface Comment {
  id: string;
  taskId: string;
  content: string;
  author: ActivityAuthor;
  createdAt: string;
}

/** One field a version changed. `from` and `to` are left out for the description. */
export interface Change {
  field: string;
  from?: unknown;
  to?: unknown;
}

export interface ActivityItem {
  type: "comment" | "version" | "run";
  at: string;
  /** For runs: the person the run acts for, with its agent. */
  by: ActivityAuthor;
  comment?: Comment;
  version?: number;
  restoredFrom?: number | null;
  /** Empty for the first version; null for versions too old to compare. */
  changes?: Change[] | null;
  /** For versions a Fix with agent run saved (contracts/agent-runs.md, "Fix with agent"). */
  fixed?: boolean;
  run?: Run;
}

export interface RunAgent {
  id: string;
  name: string;
  harness: string;
}

/** With where it is, why it isn't where it was sent, and what it waits for (contracts/run-locations.md). */
export interface Run extends RunLocationFields {
  id: string;
  workspaceId: string;
  /** `fix`: the built-in agent repairing one file that reads as broken (contracts/agent-runs.md, "Fix with agent"). */
  kind: "chat" | "task" | "fix";
  chatId: string | null;
  taskId: string | null;
  agent: RunAgent;
  model: { provider: string; id: string };
  startedBy: { userId: string; name: string };
  status: RunStatus;
  mode: RunMode;
  budget: { maxCostCents: number; maxMinutes: number };
  usage: { inputTokens: number; outputTokens: number; costCents: number | null };
  /** `runnerId` with `kind: "runner"`: the remote runner the run was sent to (contracts/remote-runners.md). */
  /** `name` with `kind: "mac"`: the Mac's name when the run started (W119's "on Alex's Mac"). */
  /** `plan` for a place on the person's own plan: the words shown instead of a cost ("Your Claude plan"). */
  sandbox: { kind: SandboxKind; runnerId?: string; name?: string; plan?: string } | null;
  summary: string | null;
  error: string | null;
  changedFiles: string[];
  /** What it changed in each, from which version to which. Only a run asked for by itself has it, a moment after it ended. */
  fileChanges?: RunFileChanges | null;
  conflicts: string[];
  contentHidden: boolean;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  /**
   * The routine and its firing that started the run (contracts/routines.md), or null. A routine's
   * run is an ordinary chat or task run acting for the routine's owner. Older servers leave them out.
   */
  routineId?: string | null;
  firingId?: string | null;
  /** How hard the agent thinks (contracts/model-routing.md). Older servers leave it out. */
  effort?: Effort;
  /** The run is on Auto: the built-in agent picked a model for each action. */
  auto?: boolean;
  /** Plan first (features/chats/plan.ts): `planning` until its plan is approved, then `approved`; null otherwise. Older servers leave them out. */
  planFirst?: boolean;
  planStatus?: "planning" | "approved" | null;
  /** `ask`: every change asks first in this run (contracts/agent-runs.md, "Ask"). Null otherwise; older servers leave it out. */
  permissionMode?: "ask" | null;
}

export type ApprovalDecision = "allow_once" | "always_allow" | "deny";

export interface Approval {
  id: string;
  runId: string;
  tool: string;
  title: string;
  /** One plain sentence. */
  details: string;
  input: unknown;
  requestedFor: { userId: string; name: string };
  createdAt: string;
  status: "pending" | "allowed" | "denied" | "canceled" | "expired";
  expiresAt: string | null;
  decision?: ApprovalDecision | null;
  message?: string | null;
  decidedAt?: string | null;
  run?: { kind: "chat" | "task"; chatId: string | null; taskId: string | null; agent: RunAgent };
  /** A write to an app account (contracts/plugins.md, W125): what goes out. Null on other cards. */
  plugin?: PluginApproval | null;
  /** A plan the agent proposes, as the API sends it (features/chats/plan.ts reads it). Null on other cards. */
  plan?: unknown;
}

/** What `POST /v1/workspaces/:id/tasks/check` read from a task file's text (contracts/tasks-api.md). */
export interface TaskCheckFields {
  id: string | null;
  title: string | null;
  status: TaskStatus | null;
  priority: TaskPriority | null;
  /** As written in the file: `user:<id>` or `agent:<id>`. */
  assignee: string | null;
  labels: string[] | null;
  due: string | null;
}

/** `task` is false for a path that isn't a task file; then the rest is null. */
export interface TaskCheck {
  task: boolean;
  error: string | null;
  recovered: boolean | null;
  fields: TaskCheckFields | null;
}

// Requests ---------------------------------------------------------------------------------

/** `GET /v1/workspaces/:id/tasks` filters. */
export interface TaskFilters {
  teamId?: string;
  projectId?: string;
  /** One status or several. */
  status?: TaskStatus | readonly TaskStatus[];
  /** `me`, `none`, `user:<id>` or `agent:<id>`. */
  assignee?: string;
  /** `me` or `user:<id>`: whose latest run it was. */
  startedBy?: string;
  /** The tasks the person looks at before they are done. */
  reviewer?: "me";
  /** Due on that day (YYYY-MM-DD) or before it, whatever the status. */
  dueBy?: string;
  /** Adds each task's linked designs. */
  include?: "designs";
  q?: string;
}

export interface CreateTaskInput {
  teamId: string;
  projectId?: string;
  title: string;
  description?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  /** `me`, `user:<id>` or `agent:<id>`. */
  assignee?: string | null;
  labels?: string[];
  due?: string | null;
}

export interface UpdateTaskInput {
  title?: string;
  description?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  /** `me`, `user:<id>`, `agent:<id>`, or null to unassign. */
  assignee?: string | null;
  /** `me` or `user:<id>`, or null for nobody. */
  reviewer?: string | null;
  labels?: string[];
  due?: string | null;
  rank?: string;
  baseVersion?: number;
}

export interface CreateProjectInput {
  teamId: string;
  name: string;
  /** A member's user id. */
  lead?: string | null;
  targetDate?: string | null;
  status?: ProjectStatus;
}

export interface UpdateProjectInput {
  name?: string;
  lead?: string | null;
  status?: ProjectStatus;
  targetDate?: string | null;
}

export interface StartRunInput {
  agent: string;
  model?: { provider: string; id: string };
  /** A sandbox kind, or a remote runner as `runner:<id>` (contracts/remote-runners.md, "Where a run goes"). */
  where?: SandboxKind | "auto" | "cloud" | "machine" | `runner:${string}` | `mac:${string}` | `server:${string}`;
  budget?: { maxCostCents?: number; maxMinutes?: number };
  /** The mode it works in, once its plan is approved when it plans first. */
  mode?: RunMode;
  /** How hard the built-in agent thinks (contracts/model-routing.md); left out: the defaults. */
  effort?: Effort;
  /** It plans first: no changes until the person approves its plan (contracts/agent-runs.md, "Plan first"). Sent only when on. */
  planFirst?: boolean;
  /** What should change in work that is finished: it becomes a comment of the person's, and the first thing the run reads. */
  note?: string;
}
