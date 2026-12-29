import { queryOptions, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useEffect } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { agentSettingsQuery, modelProvidersQuery, workspaceAgentsQuery } from "@/features/settings/api";
import { pendingApprovalsQuery } from "@/lib/api/queries";
import { postOnce } from "@/lib/http/post-once";
import { storagePerson } from "@/lib/person-storage";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { conflictingTask, errorMessage, tasksApi } from "./api";
import { patchTask, replaceTask, sameTask, type DropPlan } from "./board";
import { baseVersionOf, conflictMessage, sendMove, settleMove, type MoveOutcome } from "./move";
import { inTurn, isMoving, withMoves } from "./moving";
import type {
  ActivityItem,
  Approval,
  ApprovalDecision,
  CreateProjectInput,
  CreateTaskInput,
  Project,
  Run,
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
  return useCallback(
    (task) => {
      const tree = session?.tree.getState();
      const node = tree?.loaded ? nodeAtPath(tree, task.path) : undefined;
      const known = task.id ? knownVersions.get(`${workspaceId}:${task.id}`) : undefined;
      return baseVersionOf(node?.version ?? null, Math.max(known ?? 0, task.version ?? 0) || undefined);
    },
    [session, workspaceId],
  );
}

// Queries ----------------------------------------------------------------------------------

/** Lists poll while an agent works on one of their tasks, so the strip ends when the run does. */
const pollWhileRunning = (tasks: readonly TaskSummary[] | undefined) =>
  tasks?.some((task) => task.running) ? 10_000 : 60_000;

export const tasksQuery = (workspaceId: string, filters: TaskFilters) =>
  queryOptions({
    queryKey: taskKeys.list(workspaceId, filters),
    queryFn: async () => withMoves(workspaceId, await (Object.keys(filters).length ? tasksApi.listTasks(workspaceId, filters) : tasksApi.allTasks(workspaceId))),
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

/**
 * What a run changed is counted a moment after it ends, and nothing says when. So one that has just ended
 * is asked for again after 2, 6 and 15 seconds, as the chats do.
 */
const COUNTED_AFTER = [2_000, 4_000, 9_000];
const JUST_ENDED = 60_000;

const isCounted = (run: Run) => run.fileChanges !== null || !run.changedFiles.length || run.contentHidden;

/** An ended run by itself, for its files: which versions it changed them from and to. */
export const runFilesQuery = (runId: string) =>
  queryOptions({
    queryKey: ["runs", runId, "files"] as const,
    queryFn: () => tasksApi.getRun(runId),
    staleTime: ({ state: { data } }) => (data && isCounted(data) ? Infinity : 0),
    refetchInterval: ({ state: { data, dataUpdateCount } }) => {
      if (!data || isCounted(data) || !data.finishedAt || Date.now() - Date.parse(data.finishedAt) > JUST_ENDED) return false;
      return COUNTED_AFTER[dataUpdateCount - 1] ?? false;
    },
    refetchOnWindowFocus: false,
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

type Session = NonNullable<ReturnType<typeof useWorkspaceStorage>>;

/** One feed subscription per session and workspace, however many screens ask (tasks, the files tree, a task file). */
const fileUpdates = new Map<string, { users: number; stop: () => void }>();
const sessionIds = new WeakMap<object, number>();
let nextSessionId = 1;

/** Exported for tests: shares one feed subscription; the last screen to leave ends it. */
export function subscribeTaskFiles(session: Pick<Session, "sync">, queryClient: QueryClient, workspaceId: string): () => void {
  let sessionId = sessionIds.get(session);
  if (sessionId === undefined) {
    sessionId = nextSessionId++;
    sessionIds.set(session, sessionId);
  }
  const key = `${sessionId}:${workspaceId}`;
  const known = fileUpdates.get(key);
  if (known) known.users += 1;
  else {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = session.sync.subscribeEvents((event) => {
      const relevant =
        TASK_FILE.test(event.path) ||
        PROJECT_FILE.test(event.path) ||
        // Everything but a new folder, which is empty: its tasks move, go and come back with it.
        (event.nodeKind === "folder" && event.kind !== "create");
      if (!relevant) return;
      if (timer) clearTimeout(timer);
      // A beat for the index to catch up, and one refetch for a burst of changes.
      timer = setTimeout(() => {
        timer = null;
        void queryClient.invalidateQueries({ queryKey: taskKeys.all(workspaceId) });
      }, 350);
    });
    fileUpdates.set(key, {
      users: 1,
      stop: () => {
        unsubscribe();
        if (timer) clearTimeout(timer);
      },
    });
  }
  return () => {
    const entry = fileUpdates.get(key);
    if (!entry) return;
    entry.users -= 1;
    if (entry.users > 0) return;
    entry.stop();
    fileUpdates.delete(key);
  };
}

/**
 * Refreshes boards, lists and details when a task or project file changes: the API's index
 * runs milliseconds behind the files, and the storage feed says when they change. Folder
 * renames, moves, deletes and returns count too, since tasks go with their folders. Screens
 * share one subscription.
 */
export function useTaskFileUpdates(workspaceId: string, enabled = true): void {
  const session = useWorkspaceStorage();
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!session || !enabled) return;
    return subscribeTaskFiles(session, queryClient, workspaceId);
  }, [session, queryClient, workspaceId, enabled]);
}

/** Every task in the workspace the person can see, kept current as task files change: for the files tree and task files. */
export function useWorkspaceTasks(workspaceId: string, options: { enabled?: boolean } = {}) {
  const enabled = options.enabled ?? true;
  useTaskFileUpdates(workspaceId, enabled);
  return useQuery({ ...tasksQuery(workspaceId, {}), enabled });
}

// Changes ----------------------------------------------------------------------------------

/** Puts a task the API answered into every cache that shows it. */
export function storeTask(queryClient: QueryClient, workspaceId: string, task: Task): void {
  rememberVersion(workspaceId, task);
  if (!task.id) return;
  queryClient.setQueryData(taskKeys.detail(workspaceId, task.id), task);
  queryClient.setQueriesData<TaskSummary[]>({ queryKey: taskKeys.lists(workspaceId) }, (list) =>
    list && list.some((item) => sameTask(item, task)) ? replaceTask(list, task) : list,
  );
}

/** A task file the API rewrote or storage rewound: lists, details and its activity read again. */
export function refreshTaskFile(queryClient: QueryClient, workspaceId: string, taskId?: string | null): void {
  void queryClient.invalidateQueries({ queryKey: taskKeys.lists(workspaceId) });
  if (taskId) {
    void queryClient.invalidateQueries({ queryKey: taskKeys.detail(workspaceId, taskId) });
    void queryClient.invalidateQueries({ queryKey: taskKeys.activity(workspaceId, taskId) });
  }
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
    networkMode: "always",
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
 * Moves a task to another status or place: the lists show it at once, then take the API's answer. A 409
 * puts the current task there, and any other failure puts it back where it was. Never throws.
 */
export function useSendMove(workspaceId: string): (task: TaskSummary, plan: DropPlan) => Promise<MoveOutcome> {
  const queryClient = useQueryClient();
  const baseVersion = useBaseVersion(workspaceId);
  return useCallback(
    async (task, plan) => {
      const taskId = task.id!;
      const queryKey = taskKeys.lists(workspaceId);
      const change = (to: (list: TaskSummary[]) => TaskSummary[]) =>
        queryClient.setQueriesData<TaskSummary[]>({ queryKey }, (list) => (list?.some((item) => item.id === taskId) ? to(list) : list));
      // What is being asked for now was read before this move, so it would put the card back.
      void queryClient.cancelQueries({ queryKey });
      change((list) => patchTask(list, taskId, plan));
      const answerOf = (outcome: MoveOutcome) => (outcome.kind === "moved" ? outcome.task : outcome.kind === "conflict" ? outcome.current : null);
      const { outcome, last } = await inTurn(workspaceId, taskId, plan, async () => {
        const outcome = await sendMove((input) => tasksApi.updateTask(workspaceId, taskId, input), plan, baseVersion(task));
        // Before the next move of this card goes out, which is based on it.
        rememberVersion(workspaceId, answerOf(outcome));
        return outcome;
      });
      if (!last) return outcome;
      const answer = answerOf(outcome);
      void queryClient.cancelQueries({ queryKey });
      change((list) => settleMove(list, [task], taskId, outcome));
      if (answer) storeTask(queryClient, workspaceId, answer);
      // With another card still on its way, that one's answer refreshes the lists.
      if (isMoving(workspaceId)) void queryClient.invalidateQueries({ queryKey: taskKeys.activity(workspaceId, taskId) });
      else refreshTasks(queryClient, workspaceId, taskId);
      return outcome;
    },
    [queryClient, workspaceId, baseVersion],
  );
}

/** Moves a card on the board, and says why when it didn't go. */
export function useMoveTask(workspaceId: string) {
  const send = useSendMove(workspaceId);
  return useMutation({
    // Without a connection it fails at once and says so, in place of waiting without a word.
    networkMode: "always",
    mutationFn: async ({ task, plan }: { task: TaskSummary; plan: DropPlan }) => {
      const outcome = await send(task, plan);
      if (outcome.kind === "conflict") {
        const message = conflictMessage(outcome.current);
        toast.error(message.title, { description: message.description });
      }
      if (outcome.kind === "failed") toast.error(`Couldn't move ${task.id}`, { description: errorMessage(outcome.error) });
      return outcome;
    },
  });
}

/**
 * Puts a task file that doesn't read cleanly right (W73a's "Fix it"): the API rebuilds its front
 * matter from what reads now, else the last good read, else defaults, as a new version.
 */
export function useRepairTask(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ nodeId, baseVersion }: { nodeId: string; baseVersion?: number }) => tasksApi.repairTask(workspaceId, nodeId, baseVersion),
    onSuccess: (task) => {
      storeTask(queryClient, workspaceId, task);
      refreshTaskFile(queryClient, workspaceId, task.id);
    },
    onError: (error) => {
      const current = conflictingTask(error);
      if (current) {
        storeTask(queryClient, workspaceId, current);
        toast.error("Someone changed the file first", { description: "Nothing was fixed. It now shows the latest version." });
        refreshTaskFile(queryClient, workspaceId, current.id);
        return;
      }
      toast.error("Couldn't fix the file", { description: errorMessage(error) });
    },
  });
}

export function useAddComment(workspaceId: string, taskId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (content: string) => {
      const known = queryClient.getQueryData<ActivityItem[]>(taskKeys.activity(workspaceId, taskId));
      return postOnce({
        key: `comment.${taskId}`,
        words: content,
        after: known ? Math.max(0, ...known.map(({ at }) => Date.parse(at) || 0)) : null,
        post: () => tasksApi.addComment(workspaceId, taskId, content),
        find: async ({ words, after }) =>
          (await tasksApi.activity(workspaceId, taskId)).findLast(
            ({ comment, by, at }) => comment !== undefined && by.userId === storagePerson() && !by.agent && comment.content.trim() === words && Date.parse(at) > after,
          )?.comment ?? null,
      });
    },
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
    // Without a connection it fails at once and says so. Words that go with it are kept where they were written.
    networkMode: "always",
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
    // `cancel`: a plan card's Cancel, which ends the run.
    mutationFn: ({ approvalId, decision, message, inputs, cancel }: { approvalId: string; decision: ApprovalDecision; message?: string; inputs?: Array<Record<string, unknown> | null>; cancel?: boolean }) =>
      tasksApi.answerApproval(approvalId, decision, message, inputs, cancel ? { cancel } : undefined),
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
