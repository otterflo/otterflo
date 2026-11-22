import type { RunStatus, TaskAssignee, TaskPriority, TaskStatus } from "@otterflo/ui/lib/tasks";

/*
 * Tasks API and agent runs, as contracts/tasks-api.md and contracts/agent-runs.md describe them.
 * Times are ISO 8601 strings; dates (`due`, `targetDate`) are YYYY-MM-DD.
 */

export type { RunStatus, TaskPriority, TaskStatus };

export type ProjectStatus = "backlog" | "planned" | "in_progress" | "paused" | "completed" | "canceled";

/** How much a run may do without asking. */
export type RunMode = "ask_before_changes" | "accept_edits" | "full_access";

/** Where a coding agent runs. The built-in agent runs in the agent worker and takes none. */
export type SandboxKind = "docker" | "runner" | "desktop" | "hosted";

/** A person or an agent: an assignee, a project's lead, who started a task's latest run. */
export type Ref = TaskAssignee;

/** Who made a change, as the storage service records it: a person, or an agent for a person. */
export interface AuthorRef {
  userId: string;
  name: string;
  agent: { id: string; name: string } | null;
}

/** The agent run on a task while it is queued, running or waiting for an approval. */
export interface TaskRunning {
  runId: string;
  agentName: string;
  /** The person the run acts for: "<agentName> for <startedFor>". */
  startedFor: string;
  startedAt: string;
}

export interface TaskSummary {
  /** `MKT-12`. Null only for a file without an ID (see `error`). */
  id: string | null;
  title: string;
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
  /** Why the file is not a valid task, or null. */
  error: string | null;
  running: TaskRunning | null;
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
  /** `done` counts tasks in Done; `total` every task but canceled ones. */
  progress: { done: number; total: number };
  error: string | null;
}

export interface Comment {
  id: string;
  taskId: string;
  content: string;
  author: AuthorRef;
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
  by: AuthorRef;
  comment?: Comment;
  version?: number;
  restoredFrom?: number | null;
  /** Empty for the first version; null for versions too old to compare. */
  changes?: Change[] | null;
  run?: Run;
}

export interface RunAgent {
  id: string;
  name: string;
  harness: string;
}

export interface Run {
  id: string;
  workspaceId: string;
  kind: "chat" | "task";
  chatId: string | null;
  taskId: string | null;
  agent: RunAgent;
  model: { provider: string; id: string };
  startedBy: { userId: string; name: string };
  status: RunStatus;
  mode: RunMode;
  budget: { maxCostCents: number; maxMinutes: number };
  usage: { inputTokens: number; outputTokens: number; costCents: number | null };
  sandbox: { kind: SandboxKind } | null;
  summary: string | null;
  error: string | null;
  changedFiles: string[];
  conflicts: string[];
  contentHidden: boolean;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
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
}

/** An agent from `packages/agent-registry`, with `enabled` as this server has it now. */
export interface AgentOption {
  id: string;
  name: string;
  harness: string;
  builtIn: boolean;
  enabled: boolean;
}

export interface AgentSettings {
  defaultAgent: string | null;
  defaultModel: { provider: string; id: string };
  defaultBudget: { maxCostCents: number; maxMinutes: number };
  /** The highest mode a run may start in. */
  maxRunMode: RunMode;
  agents: AgentOption[];
}

export interface ModelProvider {
  id: string;
  provider: string;
  label: string;
  baseUrl: string | null;
  models: string[];
  isDefault: boolean;
  hasKey: boolean;
  createdAt: string;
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
  where?: SandboxKind;
  budget?: { maxCostCents?: number; maxMinutes?: number };
  mode?: RunMode;
}
