import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "@otterflo/ui/components/sonner";
import { useCallback, useMemo } from "react";
import { useTaskTeams } from "@/lib/api/use-teams";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { ancestorsOf, getNode, listFiles, nodeAtPath, type TreeNode } from "@/lib/tree/tree-state";
import { at } from "@/lib/links";
import { currentPath, isProjectFilePath, isTaskFilePath } from "@/features/files/display-name";
import { fileTextQuery } from "@/features/files/content";
import { filesStore } from "@/features/files/files-store";
import { nodeDelta } from "@/features/files/tree-ops";
import { useCanWrite } from "@/features/files/use-teams";
import { projectsQuery, useWorkspaceTasks } from "./queries";
import type { TaskSummary } from "./types";

/*
 * Task files seen from Files: which task row a file is, for its status icon in the tree and tabs
 * (W74) and its properties when it opens (W71a). The list is asked for only when the workspace
 * has task files, and it stays current as they change.
 */

export interface TaskFiles {
  /** The task row for a file, matched by node, else by path. */
  taskOf: (node: Pick<TreeNode, "id" | "path">) => TaskSummary | undefined;
  /** The list hasn't answered yet. */
  loading: boolean;
  /** The list couldn't be read (the API is down): files still open, without their properties. */
  failed: boolean;
  /** Another file has this task's ID: a change by ID could land on that file instead. */
  sharesId: (task: Pick<TaskSummary, "id" | "path">) => boolean;
}

export function useTaskFiles(): TaskFiles {
  const { workspace } = useActiveWorkspace();
  const tree = useTreeState();
  const hasTaskFiles = useMemo(() => tree.loaded && listFiles(tree).some((entry) => isTaskFilePath(entry.path)), [tree]);
  const tasks = useWorkspaceTasks(workspace.id, { enabled: hasTaskFiles });

  const index = useMemo(() => {
    const byNode = new Map<string, TaskSummary>();
    const byPath = new Map<string, TaskSummary>();
    const filesById = new Map<string, number>();
    for (const task of tasks.data ?? []) {
      if (task.nodeId) byNode.set(task.nodeId, task);
      byPath.set(task.path.toLowerCase(), task);
      if (task.id) filesById.set(task.id, (filesById.get(task.id) ?? 0) + 1);
    }
    return { byNode, byPath, filesById };
  }, [tasks.data]);

  const taskOf = useCallback(
    (node: Pick<TreeNode, "id" | "path">) => index.byNode.get(node.id) ?? index.byPath.get(currentPath(node, tree).toLowerCase()),
    [index, tree],
  );

  const sharesId = useCallback((task: Pick<TaskSummary, "id" | "path">) => Boolean(task.id && (index.filesById.get(task.id) ?? 0) > 1), [index]);

  return { taskOf, loading: hasTaskFiles && tasks.isPending, failed: tasks.isError, sharesId };
}

/**
 * After the tasks API writes a file (a property change, a repair), the tree takes the file's new
 * version from storage at once, instead of waiting for the change event: an open editor then
 * reads the new text, and a draft started next is based on it.
 */
export function useSyncTaskNode(): (nodeId: string) => Promise<void> {
  const session = useWorkspaceStorage();
  const queryClient = useQueryClient();
  const { workspace } = useActiveWorkspace();
  return useCallback(
    async (nodeId: string) => {
      if (!session) return;
      try {
        const node = await session.storage.getNode(nodeId);
        // The text first, so an open editor moves to the new version without a loading flash.
        if (node.version) await queryClient.prefetchQuery(fileTextQuery(session.storage, workspace.id, nodeId, node.version));
        const delta = nodeDelta(session.tree.getState(), node);
        if (delta) session.tree.load(delta);
      } catch {
        // The change event brings it a moment later.
      }
    },
    [session, queryClient, workspace.id],
  );
}

/** A task file's node: the row's own, else the file at its path. */
export function useTaskNode(task: Pick<TaskSummary, "nodeId" | "path"> | null | undefined): TreeNode | undefined {
  const tree = useTreeState();
  if (!task) return undefined;
  return (task.nodeId ? getNode(tree, task.nodeId) : undefined) ?? nodeAtPath(tree, task.path);
}

/**
 * Whether the person may change a task: move it, start an agent on it, mark it done. It is the right to
 * change its file. What can't be known yet counts as yes, and the API has the last word.
 */
export function useCanChangeTask(): (task: Pick<TaskSummary, "teamId" | "nodeId" | "path">) => boolean {
  const tree = useTreeState();
  const canWrite = useCanWrite();
  const { byId } = useTaskTeams();
  return useCallback(
    (task) => {
      const node = (task.nodeId ? getNode(tree, task.nodeId) : undefined) ?? nodeAtPath(tree, task.path);
      const rootId = node?.rootId ?? (task.teamId ? byId.get(task.teamId)?.rootId : undefined);
      return rootId ? canWrite(rootId, node?.id) : true;
    },
    [tree, canWrite, byId],
  );
}

/** Whether the person may add tasks to a team folder, or to any of theirs where the page is of all of them. */
export function useCanAddTasks(): (teamId?: string) => boolean {
  const canWrite = useCanWrite();
  const { teams, byId, loading } = useTaskTeams();
  return useCallback(
    (teamId) => {
      if (loading) return true;
      if (!teamId) return teams.some((team) => canWrite(team.rootId));
      const team = byId.get(teamId);
      return team ? canWrite(team.rootId) : false;
    },
    [canWrite, teams, byId, loading],
  );
}

/** A project's progress by its folder, for the project.md row in the files tree ("8/14"). Asked for only when the tree has a project.md. */
export function useProjectProgress(): (folderId: string | null) => { done: number; total: number } | undefined {
  const { workspace } = useActiveWorkspace();
  const tree = useTreeState();
  const hasProjects = useMemo(() => tree.loaded && listFiles(tree).some((entry) => isProjectFilePath(entry.path)), [tree]);
  const projects = useQuery({ ...projectsQuery(workspace.id), enabled: hasProjects });
  const byFolder = useMemo(() => new Map((projects.data ?? []).filter((project) => project.nodeId).map((project) => [project.nodeId!, project.progress])), [projects.data]);
  return useCallback((folderId) => (folderId ? byFolder.get(folderId) : undefined), [byFolder]);
}

/** Opens a task's file in Files, its folders opened: W71's view, with the problem banner when it needs fixing. */
export function useOpenTaskFile(): (task: Pick<TaskSummary, "nodeId" | "path">) => void {
  const navigate = useNavigate();
  const tree = useTreeState();
  const { workspace } = useActiveWorkspace();
  return useCallback(
    (task) => {
      const node = (task.nodeId ? getNode(tree, task.nodeId) : undefined) ?? nodeAtPath(tree, task.path);
      if (!node) {
        toast.error("That file is gone.");
        return;
      }
      filesStore(workspace.id).openFile(node.id, { reveal: ancestorsOf(tree, node.id).map((ancestor) => ancestor.id) });
      void navigate(at.file(node));
    },
    [navigate, tree, workspace.id],
  );
}
