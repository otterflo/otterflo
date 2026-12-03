import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { CheckListIcon, CheckmarkSquare02Icon, Folder02Icon, FolderAddIcon, HugeiconsIcon, TaskAdd01Icon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { matchText, rankByMatch, type CommandEntry, type CommandSource } from "@/shell/commands";
import { at } from "@/lib/links";
import { tasksQuery } from "./queries";
import { useComposerDefaults } from "./quick-create";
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
    const defaults = useComposerDefaults(workspace.id);
    const trimmed = query.trim();
    const settled = useSettled(trimmed);
    const search = useQuery({
      ...tasksQuery(workspace.id, { q: settled }),
      enabled: settled.length >= 2,
      staleTime: 10_000,
    });
    if (!trimmed) return [];

    // The task dialogs are on every screen (the shell's overlays), so they open in place.
    const actions: CommandEntry[] = [
      {
        id: "task:new",
        label: "New task",
        icon: <HugeiconsIcon icon={TaskAdd01Icon} strokeWidth={1.5} />,
        meta: "C",
        run: () => tasksUi.openQuickCreate(defaults()),
      },
      {
        id: "task:new-project",
        label: "New project",
        icon: <HugeiconsIcon icon={FolderAddIcon} strokeWidth={1.5} />,
        run: () => tasksUi.openCreateProject({ teamId: defaults().teamId }),
      },
      {
        id: "task:mine",
        label: "My tasks",
        icon: <HugeiconsIcon icon={CheckmarkSquare02Icon} strokeWidth={1.5} />,
        run: () => void navigate(at.tasks()),
      },
      {
        id: "task:all",
        label: "All tasks",
        icon: <HugeiconsIcon icon={CheckListIcon} strokeWidth={1.5} />,
        run: () => void navigate(at.allTasks()),
      },
      {
        id: "task:all-projects",
        label: "All projects",
        icon: <HugeiconsIcon icon={Folder02Icon} strokeWidth={1.5} />,
        run: () => void navigate(at.allProjects()),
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
            run: () => void navigate(at.task({ id: task.id!, title: task.title })),
          }))
      : [];

    return [{ heading: "Tasks", entries: [...matchedActions, ...tasks] }];
  },
};
