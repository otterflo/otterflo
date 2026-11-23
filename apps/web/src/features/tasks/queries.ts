import { queryOptions, useMutation, useQueryClient, type QueryClient, type QueryKey } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { agentSettingsQuery, modelProvidersQuery, workspaceAgentsQuery } from "@/features/settings/api";
import { pendingApprovalsQuery } from "@/lib/api/queries";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { conflictingTask, errorMessage, tasksApi } from "./api";
import { patchTask, replaceTask, type DropPlan } from "./board";
import { baseVersionOf, conflictMessage, sendMove, settleMove } from "./move";
import type {
  ActivityItem,
  Approval,
  ApprovalDecision,
  CreateProjectInput,
  CreateTaskInput,
  Project,
  StartRunInput,
  Task,
  TaskFilters,
  TaskSummary,
  UpdateProjectInput,
  UpdateTaskInput,
} from "./types";

/*
 * Queries and changes for the task screens. Everything about tasks and projects sits under
 * ["workspaces", id, "tasks"], so one invalidation refreshes boards, lists, details and
 * activity when a task file changes. The agent picker reads the agents list, the agent settings
 * and the model providers through the settings screens' own queries (features/settings/api.ts),
 * so a change made there refreshes it.
 */

export const taskKeys = {
  all: (workspaceId: string) => ["workspaces", workspaceId, "tasks"] as const,
  lists: (workspaceId: string) => ["workspaces", workspaceId, "tasks", "list"] as const,
  list: (workspaceId: string, filters: TaskFilters) => ["workspaces", workspaceId, "tasks", "list", filters] as const,
  detail: (workspaceId: string, taskId: string) => ["workspaces", workspaceId, "tasks", "detail", taskId] as const,
  activity: (workspaceId: string, taskId: string) => ["workspaces", workspaceId, "tasks", "activity", taskId] as const,
  projects: (workspaceId: string) => ["workspaces", workspaceId, "tasks", "projects"] as const,
};

// Versions --------------------------------------------------------------------------------

/** The newest file version the API answered for each task, to send as `baseVersion`. */
const knownVersions = new Map<string, number>();

function rememberVersion(workspaceId: string, task: Pick<Task, "id" | "version"> | null | undefined): void {
  if (!task?.id || typeof task.version !== "number") return;
  const key = `${workspaceId}:${task.id}`;
  if ((knownVersions.get(key) ?? 0) < task.version) knownVersions.set(key, task.version);
}

/** The version a change to a task should be based on: the file tree's or the API's, whichever is newer. */
export function useBaseVersion(workspaceId: string): (task: Pick<TaskSummary, "id" | "path"> & { version?: number }) => number | undefined {
  const session = useWorkspaceStorage();
  return (task) => {
    const tree = session?.tree.getState();
    const node = tree?.loaded ? nodeAtPath(tree, task.path) : undefined;
    const known = task.id ? knownVersions.get(`${workspaceId}:${task.id}`) : undefined;
    return baseVersionOf(node?.version ?? null, Math.max(known ?? 0, task.version ?? 0) || undefined);
  };
}

// Queries ----------------------------------------------------------------------------------

/** Lists poll while an agent works on one of their tasks, so the strip ends when the run does. */
const pollWhileRunning = (tasks: readonly TaskSummary[] | undefined) =>
  tasks?.some((task) => task.running) ? 10_000 : 60_000;

export const tasksQuery = (workspaceId: string, filters: TaskFilters) =>
  queryOptions({
    queryKey: taskKeys.list(workspaceId, filters),
    queryFn: () => tasksApi.listTasks(workspaceId, filters),
    refetchInterval: (query) => pollWhileRunning(query.state.data),
  });

export const taskQuery = (workspaceId: string, taskId: string) =>
  queryOptions({
    queryKey: taskKeys.detail(workspaceId, taskId),
    queryFn: async () => {
      const task = await tasksApi.getTask(workspaceId, taskId);
      rememberVersion(workspaceId, task);
      return task;
    },
    refetchInterval: (query) => (query.state.data?.running ? 10_000 : false),
  });

export const activityQuery = (workspaceId: string, taskId: string) =>
  queryOptions({
    queryKey: taskKeys.activity(workspaceId, taskId),
    queryFn: () => tasksApi.activity(workspaceId, taskId),
  });

export const projectsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: taskKeys.projects(workspaceId),
    queryFn: () => tasksApi.listProjects(workspaceId),
  });

/**
 * What the agent picker reads: the settings screens' own queries, under settingsKeys, so turning
 * an agent off, adding a model provider or changing a default there refreshes the picker.
 */
export const pickerQueries = (workspaceId: string) => ({
  agents: workspaceAgentsQuery(workspaceId),
  settings: agentSettingsQuery(workspaceId),
  providers: modelProvidersQuery(workspaceId),
});

/** The caller's pending approvals: the same cache as the Inbox count. */
export const approvalsQuery = (workspaceId: string) =>
  queryOptions({
    ...pendingApprovalsQuery(workspaceId),
    select: (approvals: unknown) => approvals as Approval[],
  });

// Keeping lists current -------------------------------------------------------------------

const TASK_FILE = /\/tasks\/[^/]+\.md$/i;
const PROJECT_FILE = /\/project\.md$/i;

/**
 * Refreshes boards, lists and details when a task or project file changes: the API's index
 * runs milliseconds behind the files, and the storage feed says when they change. Folder
 * renames, moves and deletes count too, since tasks move with their folders.
 */
export function useTaskFileUpdates(workspaceId: string): void {
  const session = useWorkspaceStorage();
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!session) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = session.sync.subscribeEvents((event) => {
      const relevant =
        TASK_FILE.test(event.path) ||
        PROJECT_FILE.test(event.path) ||
        (event.nodeKind === "folder" && (event.kind === "rename" || event.kind === "move" || event.kind === "delete"));
      if (!relevant) return;
      if (timer) clearTimeout(timer);
      // A beat for the index to catch up, and one refetch for a burst of changes.
      timer = setTimeout(() => {
        timer = null;
        void queryClient.invalidateQueries({ queryKey: taskKeys.all(workspaceId) });
      }, 350);
    });
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, [session, queryClient, workspaceId]);
}

// Changes ----------------------------------------------------------------------------------

/** Puts a task the API answered into every cache that shows it. */
export function storeTask(queryClient: QueryClient, workspaceId: string, task: Task): void {
  rememberVersion(workspaceId, task);
  if (!task.id) return;
  queryClient.setQueryData(taskKeys.detail(workspaceId, task.id), task);
  queryClient.setQueriesData<TaskSummary[]>({ queryKey: taskKeys.lists(workspaceId) }, (list) =>
    list && list.some((item) => item.id === task.id) ? replaceTask(list, task) : list,
  );
}

function refreshTasks(queryClient: QueryClient, workspaceId: string, taskId?: string | null) {
  void queryClient.invalidateQueries({ queryKey: taskKeys.lists(workspaceId) });
  void queryClient.invalidateQueries({ queryKey: taskKeys.projects(workspaceId) });
  if (taskId) void queryClient.invalidateQueries({ queryKey: taskKeys.activity(workspaceId, taskId) });
}

export function useCreateTask(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateTaskInput) => tasksApi.createTask(workspaceId, input),
    onSuccess: (task) => {
      storeTask(queryClient, workspaceId, task);
      refreshTasks(queryClient, workspaceId);
    },
  });
}

/**
 * Changes a task's fields with the version it was based on: the version the person was looking
 * at (a task page shows one), or `baseVersion` when an edit started earlier (the description).
 * A stale version (409) takes the current task into the caches and says so; nothing changes.
 */
export function useUpdateTask(workspaceId: string) {
  const queryClient = useQueryClient();
  const latestVersion = useBaseVersion(workspaceId);
  return useMutation({
    mutationFn: ({ task, input, baseVersion }: { task: Task | TaskSummary; input: UpdateTaskInput; baseVersion?: number }) => {
      if (!task.id) throw new Error("This file has no task ID yet, so it can't be changed here.");
      const base = baseVersion ?? ("version" in task ? task.version : latestVersion(task));
      return tasksApi.updateTask(workspaceId, task.id, base === undefined ? input : { ...input, baseVersion: base });
    },
    onSuccess: (task) => {
      storeTask(queryClient, workspaceId, task);
      refreshTasks(queryClient, workspaceId, task.id);
    },
    onError: (error, { task }) => {
      const current = conflictingTask(error);
      if (current) {
        storeTask(queryClient, workspaceId, current);
        const message = conflictMessage(current);
        toast.error(message.title, { description: "Your change wasn't saved. The task now shows the latest version." });
        refreshTasks(queryClient, workspaceId, task.id);
        return;
      }
      toast.error(`Couldn't change ${task.id ?? "the task"}`, { description: errorMessage(error) });
    },
  });
}

/**
 * Moves a card on the board (W13): the list shows the move at once, then takes the API's answer.
 * A 409 puts the current task on the card and tells the person; any other failure puts it back.
 */
export function useMoveTask(workspaceId: string) {
  const queryClient = useQueryClient();
  const baseVersion = useBaseVersion(workspaceId);
  return useMutation({
    mutationFn: async ({ task, plan }: { task: TaskSummary; plan: DropPlan }) => {
      const taskId = task.id!;
      const listsKey = taskKeys.lists(workspaceId);
      await queryClient.cancelQueries({ queryKey: listsKey });
      const before = queryClient.getQueriesData<TaskSummary[]>({ queryKey: listsKey });
      queryClient.setQueriesData<TaskSummary[]>({ queryKey: listsKey }, (list) =>
        list && list.some((item) => item.id === taskId) ? patchTask(list, taskId, plan) : list,
      );
      const outcome = await sendMove(
        (input) => tasksApi.updateTask(workspaceId, taskId, input),
        plan,
        baseVersion(task),
      );
      for (const [key, previous] of before) {
        queryClient.setQueryData<TaskSummary[]>(key as QueryKey, (list) =>
          list && previous ? settleMove(list, previous, taskId, outcome) : list,
        );
      }
      if (outcome.kind === "moved") storeTask(queryClient, workspaceId, outcome.task);
      if (outcome.kind === "conflict") {
        storeTask(queryClient, workspaceId, outcome.current);
        const message = conflictMessage(outcome.current);
        toast.error(message.title, { description: message.description });
      }
      if (outcome.kind === "failed") {
        toast.error(`Couldn't move ${taskId}`, { description: errorMessage(outcome.error) });
      }
      refreshTasks(queryClient, workspaceId, taskId);
      return outcome;
    },
  });
}

export function useAddComment(workspaceId: string, taskId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (content: string) => tasksApi.addComment(workspaceId, taskId, content),
    onSuccess: (comment) => {
      queryClient.setQueryData<ActivityItem[]>(taskKeys.activity(workspaceId, taskId), (items) =>
        items && !items.some((item) => item.comment?.id === comment.id)
          ? [...items, { type: "comment", at: comment.createdAt, by: comment.author, comment }]
          : items,
      );
      void queryClient.invalidateQueries({ queryKey: taskKeys.activity(workspaceId, taskId) });
    },
    onError: (error) => toast.error("Couldn't post the comment", { description: errorMessage(error) }),
  });
}

export function useStartRun(workspaceId: string, taskId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: StartRunInput) => tasksApi.startRun(workspaceId, taskId, input),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: taskKeys.detail(workspaceId, taskId) });
      refreshTasks(queryClient, workspaceId, taskId);
    },
  });
}

export function useStopRun(workspaceId: string, taskId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) => tasksApi.stopRun(runId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: taskKeys.detail(workspaceId, taskId) });
      refreshTasks(queryClient, workspaceId, taskId);
    },
    onError: (error) => toast.error("Couldn't stop the agent", { description: errorMessage(error) }),
  });
}

export function useAnswerApproval(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ approvalId, decision, message }: { approvalId: string; decision: ApprovalDecision; message?: string }) =>
      tasksApi.answerApproval(approvalId, decision, message),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: pendingApprovalsQuery(workspaceId).queryKey }),
    onError: (error) => toast.error("Couldn't answer", { description: errorMessage(error) }),
  });
}

export function useCreateProject(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateProjectInput) => tasksApi.createProject(workspaceId, input),
    onSuccess: (project) => {
      queryClient.setQueryData<Project[]>(taskKeys.projects(workspaceId), (projects) =>
        projects && !projects.some((item) => item.id === project.id) ? [...projects, project] : projects,
      );
      void queryClient.invalidateQueries({ queryKey: taskKeys.projects(workspaceId) });
    },
  });
}

export function useUpdateProject(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ projectId, input }: { projectId: string; input: UpdateProjectInput }) => tasksApi.updateProject(projectId, input),
    onSuccess: (project) => {
      queryClient.setQueryData<Project[]>(taskKeys.projects(workspaceId), (projects) =>
        projects?.map((item) => (item.id === project.id ? project : item)),
      );
      void queryClient.invalidateQueries({ queryKey: taskKeys.all(workspaceId) });
    },
    onError: (error) => toast.error("Couldn't change the project", { description: errorMessage(error) }),
  });
}
