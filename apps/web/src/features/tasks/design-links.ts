import { queryOptions, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "@otterflo/ui/components/sonner";
import { api } from "@/lib/api";
import { errorMessage } from "./api";
import { taskKeys } from "./queries";
import type { TaskStatus } from "./types";

/*
 * Task ↔ design links (contracts/icons-and-design-links.md, "Task design links"): a design lives
 * in a project's or a team's folder, as on disk, and tasks point at it. The API keeps the links by
 * task ID and design node id, so they follow renames and moves on both sides. Everything here sits
 * under the tasks key (queries.ts), so a task change refreshes its links too.
 */

/** A design linked to a task. `request` is the task's own `design:` line (a design request). */
export interface LinkedDesign {
  nodeId: string;
  path: string;
  name: string;
  kind: "link" | "request";
}

/** A task linked to a design. */
export interface LinkedTask {
  id: string;
  title: string;
  status: TaskStatus | null;
  nodeId: string;
  path: string;
  icon: string | null;
}

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;
const taskDesigns = (workspaceId: string, taskId: string, rest = "") =>
  `/v1/tasks/${encodeURIComponent(taskId)}/designs${rest}?workspaceId=${encodeURIComponent(workspaceId)}`;

export const designLinksApi = {
  taskDesigns: (workspaceId: string, taskId: string) =>
    api.request<{ designs: LinkedDesign[] }>("GET", taskDesigns(workspaceId, taskId)),
  /** `design` is a design folder's path or node id. */
  link: (workspaceId: string, taskId: string, design: string) =>
    api.request<{ designs: LinkedDesign[] }>("POST", taskDesigns(workspaceId, taskId), { design }),
  unlink: (workspaceId: string, taskId: string, designNodeId: string) =>
    api.request<{ designs: LinkedDesign[] }>("DELETE", taskDesigns(workspaceId, taskId, `/${encodeURIComponent(designNodeId)}`)),
  /** Makes a design at the top of the task's project folder (or its team folder) and links it. */
  createLinked: (workspaceId: string, taskId: string, input: { name: string; template?: string }) =>
    api.request<{ design: LinkedDesign; designs: LinkedDesign[] }>("POST", taskDesigns(workspaceId, taskId, "/new"), input),
  designTasks: (workspaceId: string, designNodeId: string) =>
    api.request<{ tasks: LinkedTask[] }>("GET", `${ws(workspaceId)}/designs/${encodeURIComponent(designNodeId)}/tasks`),
};

export const designLinkKeys = {
  /** Every task's linked designs. */
  taskDesignsAll: (workspaceId: string) => [...taskKeys.all(workspaceId), "designs"] as const,
  taskDesigns: (workspaceId: string, taskId: string) => [...taskKeys.all(workspaceId), "designs", taskId] as const,
  /** Every design's linked tasks. */
  designTasksAll: (workspaceId: string) => [...taskKeys.all(workspaceId), "design-tasks"] as const,
  designTasks: (workspaceId: string, designNodeId: string) => [...taskKeys.all(workspaceId), "design-tasks", designNodeId] as const,
};

export const taskDesignsQuery = (workspaceId: string, taskId: string) =>
  queryOptions({
    queryKey: designLinkKeys.taskDesigns(workspaceId, taskId),
    queryFn: async () => (await designLinksApi.taskDesigns(workspaceId, taskId)).designs,
  });

export const designTasksQuery = (workspaceId: string, designNodeId: string) =>
  queryOptions({
    queryKey: designLinkKeys.designTasks(workspaceId, designNodeId),
    queryFn: async () => (await designLinksApi.designTasks(workspaceId, designNodeId)).tasks,
  });

/** After a link changes: both directions, the task (unlinking a request clears its `design:` line) and the lists, whose cards show a task's design. */
function refreshLinks(queryClient: QueryClient, workspaceId: string, taskId: string): void {
  void queryClient.invalidateQueries({ queryKey: designLinkKeys.taskDesignsAll(workspaceId) });
  void queryClient.invalidateQueries({ queryKey: designLinkKeys.designTasksAll(workspaceId) });
  void queryClient.invalidateQueries({ queryKey: taskKeys.detail(workspaceId, taskId) });
  void queryClient.invalidateQueries({ queryKey: taskKeys.lists(workspaceId) });
}

/** Links and unlinks: `{ taskId, design }` links (a path or node id), `{ taskId, designNodeId, unlink: true }` unlinks. */
export function useLinkDesign(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { taskId: string; design: string }) => designLinksApi.link(workspaceId, input.taskId, input.design),
    onSuccess: (answer, { taskId }) => queryClient.setQueryData(designLinkKeys.taskDesigns(workspaceId, taskId), answer.designs),
    onError: (error, { taskId }) => toast.error(`Couldn't link the design to ${taskId}`, { description: errorMessage(error) }),
    onSettled: (_answer, _error, { taskId }) => refreshLinks(queryClient, workspaceId, taskId),
  });
}

export function useUnlinkDesign(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { taskId: string; designNodeId: string }) => designLinksApi.unlink(workspaceId, input.taskId, input.designNodeId),
    onSuccess: (answer, { taskId }) => queryClient.setQueryData(designLinkKeys.taskDesigns(workspaceId, taskId), answer.designs),
    onError: (error, { taskId }) => toast.error(`Couldn't unlink the design from ${taskId}`, { description: errorMessage(error) }),
    onSettled: (_answer, _error, { taskId }) => refreshLinks(queryClient, workspaceId, taskId),
  });
}

export function useCreateLinkedDesign(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { taskId: string; name: string }) => designLinksApi.createLinked(workspaceId, input.taskId, { name: input.name }),
    onSuccess: (answer, { taskId }) => queryClient.setQueryData(designLinkKeys.taskDesigns(workspaceId, taskId), answer.designs),
    onError: (error) => toast.error("Couldn't make the design", { description: errorMessage(error) }),
    onSettled: (_answer, _error, { taskId }) => refreshLinks(queryClient, workspaceId, taskId),
  });
}
