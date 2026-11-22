import { useQuery } from "@tanstack/react-query";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { CheckmarkSquare02Icon, FolderAddIcon, HugeiconsIcon, TaskAdd01Icon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { matchText, rankByMatch, type CommandEntry, type CommandSource } from "@/shell/commands";
import { tasksQuery } from "./queries";
import { useComposerDefaults } from "./quick-create";
import { parseTasksPath, taskPaths } from "./task-paths";
import { tasksUi } from "./tasks-ui";

const MAX_TASKS = 6;

/** The query after the person stops typing for a moment, so the palette doesn't search every key. */
function useSettled(value: string, delayMs = 180): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}

/**
 * Tasks in the ⌘K palette: New task (the C composer), New project and My tasks, then tasks whose
 * ID, title or description match. Only while typing, so an empty palette stays about files.
 */
export const taskCommands: CommandSource = {
  id: "tasks",
  order: 30,
  useGroups(query) {
    const { workspace } = useActiveWorkspace();
    const navigate = useNavigate();
    const pathname = useRouterState({ select: (state) => state.location.pathname });
    const defaults = useComposerDefaults(workspace.id);
    const trimmed = query.trim();
    const settled = useSettled(trimmed);
    const search = useQuery({
      ...tasksQuery(workspace.id, { q: settled }),
      enabled: settled.length >= 2,
      staleTime: 10_000,
    });
    if (!trimmed) return [];

    // The task dialogs live on the task screens: go there first when the palette opens elsewhere.
    const inTasks = parseTasksPath(pathname).view !== "elsewhere";
    const actions: CommandEntry[] = [
      {
        id: "task:new",
        label: "New task",
        icon: <HugeiconsIcon icon={TaskAdd01Icon} strokeWidth={1.5} />,
        meta: "C",
        run: () => {
          tasksUi.openQuickCreate(defaults());
          if (!inTasks) void navigate({ to: taskPaths.myTasks() });
        },
      },
      {
        id: "task:new-project",
        label: "New project",
        icon: <HugeiconsIcon icon={FolderAddIcon} strokeWidth={1.5} />,
        run: () => {
          tasksUi.openCreateProject({ teamId: defaults().teamId });
          if (!inTasks) void navigate({ to: taskPaths.myTasks() });
        },
      },
      {
        id: "task:mine",
        label: "My tasks",
        icon: <HugeiconsIcon icon={CheckmarkSquare02Icon} strokeWidth={1.5} />,
        run: () => void navigate({ to: taskPaths.myTasks() }),
      },
    ];
    const matchedActions = rankByMatch(actions, trimmed, (action) => action.label).map(({ item, match }) => ({
      ...item,
      highlight: match.ranges,
    }));

    const tasks: CommandEntry[] = settled === trimmed
      ? (search.data ?? [])
          .filter((task) => task.id && task.status)
          .slice(0, MAX_TASKS)
          .map((task) => ({
            id: `task:${task.id}`,
            label: task.title,
            highlight: matchText(trimmed, task.title)?.ranges ?? [],
            icon: <TaskStatusIcon status={task.status!} className="size-3.5" />,
            meta: task.id!,
            run: () => void navigate({ to: taskPaths.task(task.id!) }),
          }))
      : [];

    return [{ heading: "Tasks", entries: [...matchedActions, ...tasks] }];
  },
};
