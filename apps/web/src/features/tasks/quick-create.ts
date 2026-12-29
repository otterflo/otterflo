import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useCallback, useEffect } from "react";
import { isEditableTarget } from "@otterflo/ui/lib/shortcuts";
import { onRoutinesPage } from "@/lib/links";
import { todayIso } from "./format";
import { taskKeys } from "./queries";
import { parseTasksPath, type TasksLocation } from "./task-paths";
import { tasksUi, type ComposerDefaults } from "./tasks-ui";
import type { Project, Task } from "./types";

/*
 * Quick create (C): the composer opens on the team, project or column in view, from any screen.
 */

/**
 * What a new task starts with: the team folder and project in view (a board's, a project's, a task's), and
 * on My tasks the person themselves and on Due this week today's date, or it would be gone from the page at
 * once. Nothing elsewhere: the composer asks.
 */
export function newTaskDefaults(
  location: TasksLocation,
  known: { project?: Pick<Project, "id" | "teamId"> | null; task?: { teamId: string | null; projectId: string | null } | null },
  now: Date = new Date(),
): ComposerDefaults {
  const from = (teamId: string | null | undefined, projectId?: string | null): ComposerDefaults => ({
    ...(teamId ? { teamId } : {}),
    ...(projectId ? { projectId } : {}),
  });
  switch (location.view) {
    case "my-tasks":
      return { mine: true };
    case "due":
      return { due: todayIso(now) };
    case "team":
    case "team-projects":
      return from(location.teamId);
    case "project":
      return known.project ? from(known.project.teamId, location.projectId) : {};
    case "task":
      return from(known.task?.teamId, known.task?.projectId);
    default:
      return {};
  }
}

/** What a new task starts with on the screen in view, asked for when it is made. */
export function useComposerDefaults(workspaceId: string): () => ComposerDefaults {
  const router = useRouter();
  const queryClient = useQueryClient();
  return useCallback(() => {
    const location = parseTasksPath(router.state.location.pathname);
    return newTaskDefaults(location, {
      project: location.view === "project" ? queryClient.getQueryData<Project[]>(taskKeys.projects(workspaceId))?.find((item) => item.id === location.projectId) : null,
      task: location.view === "task" ? queryClient.getQueryData<Task>(taskKeys.detail(workspaceId, location.taskId)) : null,
    });
  }, [router, queryClient, workspaceId]);
}

/** Something modal is open: a dialog, a menu, a popover or the palette. Keys belong to it. */
function somethingOpen(): boolean {
  return Boolean(document.querySelector('[data-shortcut-scope="modal"][data-open], [role="dialog"], [role="menu"], [role="listbox"]'));
}

/**
 * C opens the composer on every screen, unless the person is typing or a dialog, menu or the
 * palette is open. On Routines pages C makes a routine instead (features/routines/activity.tsx), and
 * on an open design it is the canvas's, for a comment (features/design/canvas/keys.ts).
 */
export function useQuickCreateKey(workspaceId: string): void {
  const defaults = useComposerDefaults(workspaceId);
  const router = useRouter();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing) return;
      if (event.key.toLowerCase() !== "c" || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (isEditableTarget(event.target) || somethingOpen()) return;
      if (onRoutinesPage(router.state.location.pathname) || document.querySelector("[data-canvas-keys]")) return;
      event.preventDefault();
      tasksUi.openQuickCreate(defaults());
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [defaults, router]);
}
