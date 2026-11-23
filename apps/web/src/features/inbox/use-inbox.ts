import { queryOptions, useQueries, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { agentDisplayName, type AgentLogoProps } from "@/lib/agents";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { chatKeys, chatsApi, chatsListQuery } from "@/features/chats/api";
import { parseApprovals, type Approval, type ApprovalStatus } from "@/features/chats/run-types";
import { workspaceAgentsQuery } from "@/features/settings/api";
import { taskKeys } from "@/features/tasks/queries";
import { inboxApi, startOfToday, type InboxReview, type ReviewStatus } from "./api";

/*
 * What the Inbox lists (W24): the person's pending approvals and open reviews ("Needs you"), and
 * what they handled ("Handled today", or everything under Done): approvals they answered or that
 * expired, and reviews they finished or marked done. Everything comes from the API as it is.
 */

/** A task as `GET /v1/tasks/:id` answers: only what the Inbox reads. */
export interface InboxTask {
  id: string | null;
  title: string;
}

/** The answered approvals the Inbox lists as handled. */
const HANDLED_APPROVALS: readonly ApprovalStatus[] = ["allowed", "denied", "expired"];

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
      review: InboxReview;
      /** The task it put in review (`MKT-9` and its title), or the chat it ran in. */
      context: { id: string | null; title: string | null } | null;
    };

const taskPath = (workspaceId: string, taskId: string) =>
  `/v1/tasks/${encodeURIComponent(taskId)}?workspaceId=${encodeURIComponent(workspaceId)}`;

/**
 * The Inbox's queries about tasks and reviews sit under the tasks' own key (`taskKeys.all`), so
 * whatever refreshes tasks (a move out of review, a new title) refreshes the Inbox too.
 */
export function inboxKeys(workspaceId: string) {
  const tasks = taskKeys.all(workspaceId);
  return {
    reviews: [...tasks, "inbox", "reviews"] as const,
    reviewList: (status: ReviewStatus, since: string | null) => [...tasks, "inbox", "reviews", status, since ?? "all"] as const,
    task: (taskId: string) => [...tasks, "inbox", "task", taskId] as const,
  };
}

/**
 * The person's approvals: pending, or handled (answered or expired) at or after `since`. The
 * pending list shares its cache with the count other screens read (`pendingApprovalsQuery`), which
 * keeps the API's rows as they are, so the Inbox reads every row through `parseApprovals`
 * (`select`): a cut input is marked and a hidden card kept, whoever loaded it.
 */
export function inboxApprovalsQuery(workspaceId: string, status: "pending" | "all" | "handled", since: string | null = null) {
  return queryOptions({
    queryKey:
      status === "pending" ? queryKeys.pendingApprovals(workspaceId) : chatKeys.approvals(workspaceId, status, since ?? undefined),
    queryFn: (): Promise<unknown> =>
      chatsApi.listApprovals(workspaceId, status === "handled" ? HANDLED_APPROVALS : status, since ? { since } : {}),
    select: parseApprovals,
  });
}

/** The person's reviews: open (Needs you), or handled at or after `since` (null: all of them). */
export function inboxReviewsQuery(workspaceId: string, status: ReviewStatus, since: string | null = null) {
  return queryOptions({
    queryKey: inboxKeys(workspaceId).reviewList(status, since),
    queryFn: () => inboxApi.listReviews(workspaceId, { status, ...(since ? { since } : {}) }),
  });
}

/** When a handled approval was handled: answered, or ended. */
const approvalAt = (approval: Approval) => (approval.status === "pending" ? approval.createdAt : (approval.decidedAt ?? approval.createdAt));
/** When a review entered the Inbox (its run ended) or left it (handled). */
const reviewAt = (review: InboxReview) => review.handledAt ?? review.finishedAt ?? "";

/**
 * The Inbox's items. `handled` loads what the person handled, today or ever (Done); `details`
 * loads task titles, for the page (the badge needs none of it).
 */
export function useInboxItems(options: { handled?: "today" | "all" | null; live?: boolean; details?: boolean } = {}) {
  const { workspace } = useActiveWorkspace();
  const ws = workspace.id;
  const handled = options.handled ?? null;
  // Recomputed with each render, so "today" moves on at midnight with the next refetch.
  const since = handled === "today" ? startOfToday() : null;

  const pending = useQuery({ ...inboxApprovalsQuery(ws, "pending"), refetchInterval: options.live ? 10_000 : 30_000 });
  const openReviews = useQuery({ ...inboxReviewsQuery(ws, "open"), refetchInterval: options.live ? 30_000 : 60_000, retry: false });
  const answered = useQuery({
    ...inboxApprovalsQuery(ws, "handled", since),
    enabled: handled !== null,
    refetchInterval: options.live ? 30_000 : false,
  });
  const reviewed = useQuery({
    ...inboxReviewsQuery(ws, "handled", since),
    enabled: handled !== null,
    refetchInterval: options.live ? 30_000 : false,
    retry: false,
  });
  const chats = useQuery({ ...chatsListQuery(ws), enabled: Boolean(options.details) });
  // The same list the composer and the settings read: names and logos.
  const agentList = useQuery({ ...workspaceAgentsQuery(ws), staleTime: 60_000, retry: false });
  const agentFor = (id: string | null | undefined): AgentLogoProps["agent"] =>
    agentList.data?.find((entry) => entry.id === id) ?? (id ? { id } : null);

  // Task titles for the approvals and reviews that came from task runs.
  const taskIds = useMemo(() => {
    if (!options.details) return [];
    const ids = new Set<string>();
    for (const approval of [...(pending.data ?? []), ...(answered.data ?? [])]) if (approval.run?.taskId) ids.add(approval.run.taskId);
    for (const review of [...(openReviews.data ?? []), ...(reviewed.data ?? [])]) if (review.taskId) ids.add(review.taskId);
    return [...ids];
  }, [options.details, pending.data, answered.data, openReviews.data, reviewed.data]);
  const tasks = useQueries({
    queries: taskIds.map((taskId) => ({
      queryKey: inboxKeys(ws).task(taskId),
      queryFn: () => api.request<InboxTask>("GET", taskPath(ws, taskId)),
      staleTime: 60_000,
      retry: false,
    })),
  });
  const taskTitles = new Map<string, string>();
  tasks.forEach((result, index) => {
    if (result.data) taskTitles.set(taskIds[index]!, result.data.title);
  });
  const chatTitles = new Map((chats.data ?? []).map((chat) => [chat.id, chat.title]));
  const where = (taskId: string | null | undefined, chatId: string | null | undefined) =>
    taskId ? { id: taskId, title: taskTitles.get(taskId) ?? null } : chatId ? { id: null, title: chatTitles.get(chatId) ?? null } : null;

  const approvalItem = (approval: Approval): InboxItem => {
    const agentId = approval.run?.agent.id ?? "";
    return {
      kind: "approval",
      key: `approval:${approval.id}`,
      at: approvalAt(approval),
      agentId,
      agentName: agentDisplayName({ id: agentId, name: approval.run?.agent.name }, { list: true }),
      agent: agentFor(agentId),
      approval,
      context: where(approval.run?.taskId, approval.run?.chatId),
    };
  };
  const reviewItem = (review: InboxReview): InboxItem => ({
    kind: "review",
    key: `review:${review.runId}`,
    at: reviewAt(review),
    agentId: review.agent.id || null,
    agentName: review.agent.id ? agentDisplayName(review.agent, { list: true }) : null,
    agent: agentFor(review.agent.id),
    review,
    context: where(review.taskId, review.chatId),
  });
  const newestFirst = (a: InboxItem, b: InboxItem) => b.at.localeCompare(a.at);

  const needsYou: InboxItem[] = [
    ...(pending.data ?? []).filter((approval) => approval.status === "pending").map(approvalItem),
    ...(openReviews.data ?? []).map(reviewItem),
  ].sort(newestFirst);

  const handledItems: InboxItem[] = [
    ...(answered.data ?? []).filter((approval) => HANDLED_APPROVALS.includes(approval.status)).map(approvalItem),
    ...(reviewed.data ?? []).filter((review) => review.handledAt).map(reviewItem),
  ].sort(newestFirst);

  return {
    loaded: pending.isSuccess,
    needsYou,
    handled: handledItems,
    /** Open reviews that Mark all done would mark. */
    openReviewCount: openReviews.data?.length ?? 0,
    historyAvailable: answered.isSuccess,
    reviewsAvailable: openReviews.isSuccess,
    error: pending.error,
    refetch: () => {
      void pending.refetch();
      void openReviews.refetch();
      if (handled !== null) {
        void answered.refetch();
        void reviewed.refetch();
      }
    },
  };
}
