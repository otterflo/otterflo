import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";
import type {
  ActivityItem,
  Approval,
  ApprovalDecision,
  Comment,
  CreateProjectInput,
  CreateTaskInput,
  Project,
  Run,
  StartRunInput,
  Task,
  TaskCheck,
  TaskFilters,
  TaskSummary,
  UpdateProjectInput,
  UpdateTaskInput,
} from "./types";

/*
 * The tasks API (contracts/tasks-api.md) and the run endpoints the task screens use
 * (contracts/agent-runs.md), on the app's API client. Task routes always name the workspace,
 * since task IDs are unique within a workspace only.
 */

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;
const task = (workspaceId: string, taskId: string, rest = "") =>
  `/v1/tasks/${encodeURIComponent(taskId)}${rest}?workspaceId=${encodeURIComponent(workspaceId)}`;

/** The query string for task filters. */
export function taskFilterQuery(filters: TaskFilters): string {
  const params = new URLSearchParams();
  if (filters.teamId) params.set("teamId", filters.teamId);
  if (filters.projectId) params.set("projectId", filters.projectId);
  if (filters.status) params.set("status", typeof filters.status === "string" ? filters.status : filters.status.join(","));
  if (filters.assignee) params.set("assignee", filters.assignee);
  if (filters.startedBy) params.set("startedBy", filters.startedBy);
  if (filters.reviewer) params.set("reviewer", filters.reviewer);
  if (filters.dueBy) params.set("dueBy", filters.dueBy);
  if (filters.include) params.set("include", filters.include);
  if (filters.q?.trim()) params.set("q", filters.q.trim());
  const query = params.toString();
  return query ? `?${query}` : "";
}

export const tasksApi = {
  listTasks: (workspaceId: string, filters: TaskFilters = {}) =>
    api.request<TaskSummary[]>("GET", `${ws(workspaceId)}/tasks${taskFilterQuery(filters)}`),
  /** Every task the person can see, with its linked designs. A server from before those came with the list refuses the word, so it is asked without. */
  allTasks: async (workspaceId: string): Promise<TaskSummary[]> => {
    try {
      return await tasksApi.listTasks(workspaceId, { include: "designs" });
    } catch (error) {
      if (!isApiError(error) || error.status !== 400) throw error;
      return tasksApi.listTasks(workspaceId);
    }
  },
  createTask: (workspaceId: string, input: CreateTaskInput) => api.request<Task>("POST", `${ws(workspaceId)}/tasks`, input),
  getTask: (workspaceId: string, taskId: string) => api.request<Task>("GET", task(workspaceId, taskId)),
  updateTask: (workspaceId: string, taskId: string, input: UpdateTaskInput) =>
    api.request<Task>("PATCH", task(workspaceId, taskId), input),
  addComment: (workspaceId: string, taskId: string, content: string) =>
    api.request<Comment>("POST", task(workspaceId, taskId, "/comments"), { content }),
  activity: (workspaceId: string, taskId: string) =>
    api.request<ActivityItem[]>("GET", task(workspaceId, taskId, "/activity")),
  startRun: (workspaceId: string, taskId: string, input: StartRunInput) =>
    api.request<Run>("POST", task(workspaceId, taskId, "/runs"), input),
  /** Rewrites a task file that doesn't read cleanly, as the person (a new version). */
  repairTask: (workspaceId: string, nodeId: string, baseVersion?: number) =>
    api.request<Task>("POST", `${ws(workspaceId)}/tasks/repair`, baseVersion === undefined ? { nodeId } : { nodeId, baseVersion }),
  /** Reads `text` as the index would read a file at `path`, without saving. */
  checkTask: (workspaceId: string, path: string, text: string) =>
    api.request<TaskCheck>("POST", `${ws(workspaceId)}/tasks/check`, { path, text }),

  listProjects: (workspaceId: string, teamId?: string) =>
    api.request<Project[]>(
      "GET",
      `${ws(workspaceId)}/projects${teamId ? `?teamId=${encodeURIComponent(teamId)}` : ""}`,
    ),
  getProject: (projectId: string) => api.request<Project>("GET", `/v1/projects/${encodeURIComponent(projectId)}`),
  createProject: (workspaceId: string, input: CreateProjectInput) =>
    api.request<Project>("POST", `${ws(workspaceId)}/projects`, input),
  updateProject: (projectId: string, input: UpdateProjectInput) =>
    api.request<Project>("PATCH", `/v1/projects/${encodeURIComponent(projectId)}`, input),

  getRun: (runId: string) => api.request<Run>("GET", `/v1/runs/${encodeURIComponent(runId)}`),
  stopRun: (runId: string) => api.request<void>("POST", `/v1/runs/${encodeURIComponent(runId)}/stop`),
  pendingApprovals: (workspaceId: string) => api.request<Approval[]>("GET", `${ws(workspaceId)}/approvals?status=pending`),
  /**
   * `inputs`: a write card's edited calls, one per item, null for one taken out (contracts/plugins.md, "Answers").
   * `cancel`: a plan card's Cancel, with `deny`: it ends the run (features/chats/plan.ts).
   */
  answerApproval: (approvalId: string, decision: ApprovalDecision, message?: string, inputs?: Array<Record<string, unknown> | null>, options: { cancel?: boolean } = {}) =>
    api.request<unknown>("POST", `/v1/approvals/${encodeURIComponent(approvalId)}`, {
      decision,
      ...(message ? { message } : {}),
      ...(inputs ? { inputs } : {}),
      ...(options.cancel ? { cancel: true } : {}),
    }),
};

/** The current task a stale `baseVersion` came back with (`409`, `error.current`), or null. */
export function conflictingTask(error: unknown): Task | null {
  if (!isApiError(error) || error.status !== 409) return null;
  const body = error.body as { error?: { current?: unknown } } | undefined;
  const current = body?.error?.current;
  return current && typeof current === "object" && "id" in current && "version" in current ? (current as Task) : null;
}

/** The run already on a task (`409` from a start, `error.runId`), or null. */
export function conflictingRunId(error: unknown): string | null {
  if (!isApiError(error) || error.status !== 409) return null;
  const body = error.body as { error?: { runId?: unknown } } | undefined;
  return typeof body?.error?.runId === "string" ? body.error.runId : null;
}

/** The API's own words for a failure, or a plain fallback. */
export function errorMessage(error: unknown, fallback = "Something went wrong. Try again."): string {
  if (isApiError(error)) return error.message || fallback;
  return error instanceof Error && error.message ? error.message : fallback;
}
