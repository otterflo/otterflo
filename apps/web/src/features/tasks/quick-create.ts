import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useCallback, useEffect } from "react";
import { isEditableTarget } from "@otterflo/ui/lib/shortcuts";
import { onRoutinesPage } from "@/lib/links";
import { taskKeys } from "./queries";
import { parseTasksPath } from "./task-paths";
import { tasksUi, type ComposerDefaults } from "./tasks-ui";
import type { Project, Task } from "./types";

/*
 * Quick create (C): the composer opens on the team, project or column in view, from any screen.
 */

/** Where a new task goes from the screen in view: its team and project. */
export function useComposerDefaults(workspaceId: string): () => ComposerDefaults {
  const router = useRouter();
  const queryClient = useQueryClient();
  return useCallback(() => {
    const location = parseTasksPath(router.state.location.pathname);
    switch (location.view) {
      case "team":
      case "team-projects":
        return { teamId: location.teamId };
      case "project": {
        const project = queryClient.getQueryData<Project[]>(taskKeys.projects(workspaceId))?.find((item) => item.id === location.projectId);
        return project ? { teamId: project.teamId ?? undefined, projectId: project.id } : {};
      }
      case "task": {
        const task = queryClient.getQueryData<Task>(taskKeys.detail(workspaceId, location.taskId));
        return task ? { teamId: task.teamId ?? undefined, projectId: task.projectId ?? undefined } : {};
      }
      default:
        return {};
    }
  }, [router, queryClient, workspaceId]);
}

/** Something modal is open: a dialog, a menu, a popover or the palette. Keys belong to it. */
function somethingOpen(): boolean {
  return Boolean(document.querySelector('[data-shortcut-scope="modal"][data-open], [role="dialog"], [role="menu"], [role="listbox"]'));
}

/**
 * C opens the composer on every screen, unless the person is typing or a dialog, menu or the
 * palette is open. On Routines pages C makes a routine instead (features/routines/activity.tsx).
 */
export function useQuickCreateKey(workspaceId: string): void {
  const defaults = useComposerDefaults(workspaceId);
  const router = useRouter();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing) return;
      if (event.key.toLowerCase() !== "c" || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (isEditableTarget(event.target) || somethingOpen()) return;
      if (onRoutinesPage(router.state.location.pathname)) return;
      event.preventDefault();
      tasksUi.openQuickCreate(defaults());
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [defaults, router]);
}
