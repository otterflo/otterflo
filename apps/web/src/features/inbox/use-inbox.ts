import { useQueries, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { agentDisplayName, type AgentLogoProps } from "@/lib/agents";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { chatKeys, chatsApi, chatsListQuery } from "@/features/chats/api";
import type { Approval } from "@/features/chats/run-types";
import { workspaceAgentsQuery } from "@/features/settings/api";
import { taskKeys } from "@/features/tasks/queries";

/*
 * What the Inbox lists (W24): the person's pending approvals and the tasks they started that wait
 * in review ("Needs you"), and the approvals they answered ("Handled today", Done). Everything
 * comes from the API as it is; nothing is made up for parts it doesn't serve yet.
 */

/** A task as `GET /v1/workspaces/:id/tasks` lists it: only what the Inbox reads. */
export interface InboxTask {
  id: string | null;
  title: string;
  status: string | null;
  path: string;
  updatedAt: string;
}

/** A task's latest run, from its activity: who did the work and how many files it changed. */
interface TaskRunInfo {
  agent: { id: string; name: string } | null;
  status: string | null;
  changedFiles: number;
  finishedAt: string | null;
}

export type InboxItem =
  | {
      kind: "approval";
      key: string;
      at: string;
      agentId: string;
      agentName: string;
      /** The agents list's entry, for its logo (logos go by the list's `logo`, not the id). */
      agent: AgentLogoProps["agent"];
      approval: Approval;
      /** Where the run came from: the task (`MKT-12` and its title) or the chat's title. */
      context: { id: string | null; title: string | null } | null;
    }
  | {
      kind: "review";
      key: string;
      at: string;
      agentId: string | null;
      agentName: string | null;
      agent: AgentLogoProps["agent"];
      task: InboxTask;
      run: TaskRunInfo | null;
    };

const taskPath = (workspaceId: string, taskId: string, rest = "") =>
  `/v1/tasks/${encodeURIComponent(taskId)}${rest}?workspaceId=${encodeURIComponent(workspaceId)}`;

/**
 * The Inbox's task queries sit under the tasks' own key (`taskKeys.all`), so whatever refreshes
 * tasks (a move out of review, a new title) refreshes the Inbox too.
 */
export function inboxKeys(workspaceId: string) {
  const tasks = taskKeys.all(workspaceId);
  return {
    reviews: [...tasks, "inbox", "reviews"] as const,
    task: (taskId: string) => [...tasks, "inbox", "task", taskId] as const,
    taskRun: (taskId: string) => [...tasks, "inbox", "task-run", taskId] as const,
  };
}

/**
 * The Inbox's items. `history` also loads answered approvals (Handled today, Done); `details`
 * loads task titles and who worked on each task in review, for the page (the badge needs neither).
 */
export function useInboxItems(options: { history?: boolean; live?: boolean; details?: boolean } = {}) {
  const { workspace } = useActiveWorkspace();
  const ws = workspace.id;
  const keys = inboxKeys(ws);

  const pending = useQuery({
    queryKey: queryKeys.pendingApprovals(ws),
    queryFn: () => chatsApi.listApprovals(ws, "pending"),
    refetchInterval: options.live ? 10_000 : 30_000,
  });
  const reviews = useQuery({
    queryKey: keys.reviews,
    queryFn: () =>
      api.request<InboxTask[]>("GET", `/v1/workspaces/${encodeURIComponent(ws)}/tasks?status=in_review&startedBy=me`),
    refetchInterval: options.live ? 30_000 : 60_000,
    retry: false,
  });
  const answered = useQuery({
    queryKey: chatKeys.approvals(ws, "all"),
    queryFn: () => chatsApi.listApprovals(ws, "all"),
    enabled: Boolean(options.history),
    refetchInterval: options.live ? 30_000 : false,
  });
  const chats = useQuery({ ...chatsListQuery(ws), enabled: Boolean(options.history) || (pending.data ?? []).some((item) => item.run?.chatId) });
  // The same list the composer and the settings read: names and logos.
  const agentList = useQuery({ ...workspaceAgentsQuery(ws), staleTime: 60_000, retry: false });
  const agentFor = (id: string | null | undefined): AgentLogoProps["agent"] =>
    agentList.data?.find((entry) => entry.id === id) ?? (id ? { id } : null);

  // Task titles for approvals that came from task runs.
  const approvalTaskIds = useMemo(() => {
    const ids = new Set<string>();
    if (!options.details) return [];
    for (const approval of [...(pending.data ?? []), ...(options.history ? (answered.data ?? []) : [])]) {
      if (approval.run?.taskId) ids.add(approval.run.taskId);
    }
    return [...ids];
  }, [pending.data, answered.data, options.history, options.details]);
  const tasks = useQueries({
    queries: approvalTaskIds.map((taskId) => ({
      queryKey: keys.task(taskId),
      queryFn: () => api.request<InboxTask>("GET", taskPath(ws, taskId)),
      staleTime: 60_000,
      retry: false,
    })),
  });
  const taskTitles = new Map<string, string>();
  tasks.forEach((result, index) => {
    if (result.data) taskTitles.set(approvalTaskIds[index]!, result.data.title);
  });

  // Who worked on each task in review, from its activity.
  const reviewIds = options.details ? (reviews.data ?? []).map((task) => task.id).filter((id): id is string => Boolean(id)) : [];
  const runs = useQueries({
    queries: reviewIds.map((taskId) => ({
      queryKey: keys.taskRun(taskId),
      queryFn: async (): Promise<TaskRunInfo | null> => {
        const items = await api.request<Array<{ type: string; at: string; run?: { agent: { id: string; name: string }; status: string; changedFiles: string[]; finishedAt: string | null } }>>(
          "GET",
          taskPath(ws, taskId, "/activity"),
        );
        const last = [...items].reverse().find((item) => item.type === "run" && item.run);
        return last?.run
          ? { agent: last.run.agent, status: last.run.status, changedFiles: last.run.changedFiles.length, finishedAt: last.run.finishedAt }
          : null;
      },
      staleTime: 60_000,
      retry: false,
    })),
  });
  const runByTask = new Map<string, TaskRunInfo | null>();
  runs.forEach((result, index) => runByTask.set(reviewIds[index]!, result.data ?? null));

  const chatTitles = new Map((chats.data ?? []).map((chat) => [chat.id, chat.title]));
  const approvalItem = (approval: Approval): InboxItem => {
    const agentId = approval.run?.agent.id ?? "";
    const taskId = approval.run?.taskId ?? null;
    const chatId = approval.run?.chatId ?? null;
    return {
      kind: "approval",
      key: `approval:${approval.id}`,
      at: approval.status === "pending" ? approval.createdAt : (approval.decidedAt ?? approval.createdAt),
      agentId,
      agentName: agentDisplayName({ id: agentId, name: approval.run?.agent.name }, { list: true }),
      agent: agentFor(agentId),
      approval,
      context: taskId
        ? { id: taskId, title: taskTitles.get(taskId) ?? null }
        : chatId
          ? { id: null, title: chatTitles.get(chatId) ?? null }
          : null,
    };
  };

  const needsYou: InboxItem[] = [
    ...(pending.data ?? []).filter((approval) => approval.status === "pending").map(approvalItem),
    ...(reviews.data ?? [])
      .filter((task) => task.id)
      .map((task): InboxItem => {
        const run = runByTask.get(task.id!) ?? null;
        return {
          kind: "review",
          key: `review:${task.id}`,
          at: run?.finishedAt ?? task.updatedAt,
          agentId: run?.agent?.id ?? null,
          agentName: run?.agent ? agentDisplayName(run.agent, { list: true }) : null,
          agent: agentFor(run?.agent?.id),
          task,
          run,
        };
      }),
  ].sort((a, b) => b.at.localeCompare(a.at));

  const handled: InboxItem[] = (answered.data ?? [])
    .filter((approval) => approval.status === "allowed" || approval.status === "denied")
    .map(approvalItem)
    .sort((a, b) => b.at.localeCompare(a.at));

  return {
    loaded: pending.isSuccess,
    needsYou,
    handled,
    /** False while the server can't list answered approvals: Handled today and Done stay hidden. */
    historyAvailable: answered.isSuccess,
    reviewsAvailable: reviews.isSuccess,
    error: pending.error,
    refetch: () => {
      void pending.refetch();
      void reviews.refetch();
      if (options.history) void answered.refetch();
    },
  };
}
